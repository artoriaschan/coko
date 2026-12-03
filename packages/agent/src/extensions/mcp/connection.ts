// 一个 MCP Server 的连接（docs/subsystems/mcp.md）：pi-mcp McpClient，传输由宿主注入（createTransport）。状态 idle / connecting / connected /
// failed；连接超时 30 秒；连接后意外断开时按 1、2、4 秒退避自动重连至多 3 次，之后停在 failed，需手动 reconnect()。
// 失败原因带 stderr 最后 20 行，经宿主给出的 redact 脱敏。tools/list_changed 时刷新工具；prompts / resources 的 list_changed 与每次
// 建立连接时使 listRevision 前进（缓存列表的宿主据此刷新）。
// 认证：HTTP 传输由宿主装配 authProvider（createTransport 的参数），401（或 403 insufficient_scope）时 onUnauthorized 立即结束该请求；
// 连接或任一请求因此失败时状态为 auth-required，不按退避重连（修改配置或手动 reconnect() 后重试）。错误文本固定，不含响应体与
// WWW-Authenticate（其中可能有令牌）。
// Connection handling adapted in part from pi coding-agent 1.4.0 extensions/mcp/runtime.ts (MIT, Copyright (c) 2025 Mario Zechner). See THIRD_PARTY_NOTICES.md.
import { pathToFileURL } from 'node:url'
import { basename } from 'node:path'
import {
  McpAuthRequiredError,
  McpClient,
  McpHttpError,
  type AuthProvider,
  type CallToolResult,
  type McpRequestOptions,
  type McpTransport,
  type ServerCapabilities,
  type Tool,
} from '@earendil-works/pi-mcp'

export const MCP_CONNECT_TIMEOUT_MS = 30_000
export const MCP_RECONNECT_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000]
export const MCP_STDERR_TAIL_LINES = 20

export type McpConnectionStatus = 'idle' | 'connecting' | 'connected' | 'failed' | 'auth-required'

/** Lists the server can change (`notifications/<kind>/list_changed`). */
export type McpListKind = 'prompts' | 'resources'

/** What the host's transport factory returns: the transport, and for stdio its stderr and process id. */
export interface McpTransportHandle {
  transport: McpTransport
  stderr?: () => string
  pid?: () => number | undefined
}

/** What the connection hands the host's transport factory. */
export interface McpTransportContext {
  /** No token of its own (credentials come from the configured headers); a 401 rejects the request with McpAuthRequiredError. */
  authProvider: AuthProvider
}

/** A 401, or a 403 whose challenge asks for more scope: the server wants (other) credentials. */
export function isMcpAuthError(error: unknown): boolean {
  if (error instanceof McpAuthRequiredError) return true
  if (error instanceof McpHttpError) return error.status === 401
  return false
}

/** 退避重连计时用的时钟：同宿主 ClockPort 的 now / setTimer（在 UTC 毫秒 at 调用 fire，返回取消函数）。 */
export interface McpClock {
  now(): number
  setTimer(at: number, fire: () => void): () => void
}

const systemClock: McpClock = {
  now: () => Date.now(),
  setTimer(at, fire) {
    const handle = setTimeout(fire, Math.max(0, at - Date.now()))
    handle.unref?.()
    return () => clearTimeout(handle)
  },
}

export interface McpConnectionOptions {
  /** Server name (diagnostics, tool names). */
  name: string
  /** Workspace directory, declared to the server as the only root. */
  root: string
  /**
   * Build the transport; may reject (for example a Secret is not registered), which fails the connection without retry. An HTTP transport
   * passes `authProvider` on, so a 401 ends the connection in auth-required at once (stdio ignores it).
   */
  createTransport: (context: McpTransportContext) => McpTransportHandle | Promise<McpTransportHandle>
  /** Default 30 000. */
  connectTimeoutMs?: number
  /** Default 1, 2, 4 seconds. */
  reconnectDelaysMs?: readonly number[]
  /** 退避重连的时钟（宿主的 ClockPort；测试构建可为可控时钟）。缺省为系统时钟（setTimeout，unref）。 */
  clock?: McpClock
  /** Per-request default timeout in milliseconds (the server's `timeout`). */
  requestTimeoutMs?: number
  /** Applied to every error text and stderr tail kept by the connection (Secret values, credentials). */
  redact?: (text: string) => string
  clientInfo?: { name: string; version: string }
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error))
const authMessage = (name: string) => `MCP server "${name}" requires authentication (HTTP 401)`

function tail(text: string, lines: number): string | undefined {
  const trimmed = text.trimEnd()
  if (trimmed === '') return undefined
  return trimmed.split('\n').slice(-lines).join('\n')
}

export class McpConnection {
  readonly name: string
  #status: McpConnectionStatus = 'idle'
  #error: string | undefined
  #stderrTail: string | undefined
  #tools: Tool[] = []
  #capabilities: ServerCapabilities | undefined
  #pid: number | undefined
  #client: McpClient | undefined
  #opening: Promise<void> | undefined
  #closedByUs = new WeakSet<McpClient>()
  #cancelRetry: (() => void) | undefined
  #reconnectAttempts = 0
  #shutdown = false
  readonly #listRevisions: Record<McpListKind, number> = { prompts: 0, resources: 0 }
  readonly #listeners = new Set<() => void>()
  readonly #options: McpConnectionOptions

  constructor(options: McpConnectionOptions) {
    this.name = options.name
    this.#options = options
  }

  get status(): McpConnectionStatus {
    return this.#status
  }
  get error(): string | undefined {
    return this.#error
  }
  get stderrTail(): string | undefined {
    return this.#stderrTail
  }
  get tools(): readonly Tool[] {
    return this.#tools
  }
  get capabilities(): ServerCapabilities | undefined {
    return this.#capabilities
  }
  /** Process id of the current stdio server (tests check it exited). */
  get pid(): number | undefined {
    return this.#pid
  }
  /** Automatic reconnect attempts since the last established connection. */
  get reconnectAttempts(): number {
    return this.#reconnectAttempts
  }

  /** Advances when the server reports the list changed and on every new connection; a cache of the list is stale when it differs. */
  listRevision(kind: McpListKind): number {
    return this.#listRevisions[kind]
  }

  /** Called after status, error, tools or a list revision change. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener)
    return () => this.#listeners.delete(listener)
  }

  #changed(): void {
    for (const listener of this.#listeners) listener()
  }

  #redact(text: string): string {
    return this.#options.redact ? this.#options.redact(text) : text
  }

  /** Connect unless connected or connecting. Never rejects: failures end in status failed. */
  connect(): Promise<void> {
    if (this.#status === 'connected') return Promise.resolve()
    this.#shutdown = false
    this.#opening ??= this.#open().finally(() => {
      this.#opening = undefined
    })
    return this.#opening
  }

  /** Close and connect again (manual reconnect; also resets the automatic attempts). */
  async reconnect(): Promise<void> {
    await this.close()
    this.#reconnectAttempts = 0
    await this.connect()
  }

  /** Close the connection (stdio: stdin closed, then SIGTERM, then SIGKILL by the transport). Status becomes idle. */
  async close(): Promise<void> {
    this.#shutdown = true
    this.#cancelRetry?.()
    this.#cancelRetry = undefined
    await this.#opening?.catch(() => undefined)
    const client = this.#client
    this.#client = undefined
    if (client) {
      this.#closedByUs.add(client)
      await client.close().catch(() => undefined)
    }
    this.#tools = []
    this.#pid = undefined
    if (this.#status !== 'idle') {
      this.#status = 'idle'
      this.#changed()
    }
  }

  /** tools/call with `_meta` (idempotencyKey); rejects when not connected. */
  async callTool(name: string, args: Record<string, unknown>, options: McpRequestOptions & { meta?: Record<string, unknown> } = {}): Promise<CallToolResult> {
    const client = this.#client
    if (!client || this.#status !== 'connected') throw new Error(`MCP server "${this.name}" is not connected (${this.#status})`)
    const { meta, ...requestOptions } = options
    const result = await this.#guard(client, () =>
      client.request<unknown>('tools/call', { name, arguments: args, ...(meta ? { _meta: meta } : {}) }, requestOptions),
    )
    if (typeof result !== 'object' || result === null || ('content' in result && !Array.isArray((result as { content: unknown }).content)))
      throw new Error(`MCP server "${this.name}" returned an invalid tools/call result`)
    const value = result as Partial<CallToolResult>
    return { ...value, content: value.content ?? [] } as CallToolResult
  }

  /** Any request through the current client (resources, prompts); rejects when not connected. */
  async request<T = unknown>(method: string, params?: Record<string, unknown>, options: McpRequestOptions = {}): Promise<T> {
    const client = this.#client
    if (!client || this.#status !== 'connected') throw new Error(`MCP server "${this.name}" is not connected (${this.#status})`)
    return this.#guard(client, () => client.request<T>(method, params, options))
  }

  /** A request rejected for authentication puts the connection in auth-required; the caller sees a fixed message (no response text). */
  async #guard<T>(client: McpClient, run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      if (!isMcpAuthError(error)) throw error
      void this.#authRequired(client)
      throw new Error(authMessage(this.name))
    }
  }

  /** The server asked for credentials while connected: close this client (no retry) and report auth-required. */
  async #authRequired(client: McpClient): Promise<void> {
    if (this.#client !== client) return
    this.#client = undefined
    this.#closedByUs.add(client)
    this.#tools = []
    this.#pid = undefined
    this.#status = 'auth-required'
    this.#error = authMessage(this.name)
    this.#stderrTail = undefined
    this.#changed()
    await client.close().catch(() => undefined)
  }

  #bumpList(client: McpClient, kind: McpListKind): void {
    if (this.#client !== client) return
    this.#listRevisions[kind]++
    this.#changed()
  }

  async #open(): Promise<void> {
    this.#status = 'connecting'
    this.#changed()
    let handle: McpTransportHandle | undefined
    const client = new McpClient({
      name: this.#options.clientInfo?.name ?? 'coko',
      version: this.#options.clientInfo?.version ?? '0.0.0',
      ...(this.#options.requestTimeoutMs ? { requestTimeoutMs: this.#options.requestTimeoutMs } : {}),
      roots: [{ uri: pathToFileURL(this.#options.root).href, name: basename(this.#options.root) }],
    })
    const timeoutMs = this.#options.connectTimeoutMs ?? MCP_CONNECT_TIMEOUT_MS
    let timer: NodeJS.Timeout | undefined
    // onUnauthorized ends the rejected request at once (no second attempt with the same headers). While connected, a request's rejection
    // reaches #guard first; requests without a caller (the server-to-client stream) close the client on the next tick.
    const authProvider: AuthProvider = {
      token: async () => undefined,
      onUnauthorized: async ({ response }) => {
        if (this.#client === client) setTimeout(() => void this.#authRequired(client), 0).unref?.()
        throw new McpAuthRequiredError(response)
      },
    }
    try {
      handle = await this.#options.createTransport({ authProvider })
      const opened = (async () => {
        await client.connect(handle.transport)
        const tools = client.serverCapabilities?.tools ? await client.listTools() : []
        return tools
      })()
      const timeout = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`MCP server "${this.name}" connection timed out after ${timeoutMs} ms`)), timeoutMs)
      })
      opened.catch(() => undefined)
      const tools = await Promise.race([opened, timeout])
      if (this.#shutdown) throw new Error('closed while connecting')
      if (client.connectionState !== 'connected') throw new Error('connection closed during setup')
      this.#client = client
      this.#tools = tools
      this.#capabilities = client.serverCapabilities
      this.#pid = handle.pid?.()
      this.#status = 'connected'
      this.#error = undefined
      this.#stderrTail = undefined
      this.#reconnectAttempts = 0
      this.#listRevisions.prompts++
      this.#listRevisions.resources++
      client.onClose(() => this.#unexpectedClose(client, handle!))
      client.onNotification('notifications/tools/list_changed', () => void this.#refreshTools(client))
      client.onNotification('notifications/prompts/list_changed', () => this.#bumpList(client, 'prompts'))
      client.onNotification('notifications/resources/list_changed', () => this.#bumpList(client, 'resources'))
      this.#changed()
    } catch (error) {
      this.#closedByUs.add(client)
      await client.close().catch(() => undefined)
      if (this.#shutdown) return
      if (isMcpAuthError(error)) this.#authFailed()
      else this.#fail(`${message(error)}`, handle)
    } finally {
      clearTimeout(timer)
    }
  }

  /** Connecting was rejected for authentication: auth-required, no retry. */
  #authFailed(): void {
    this.#client = undefined
    this.#tools = []
    this.#pid = undefined
    this.#status = 'auth-required'
    this.#error = authMessage(this.name)
    this.#stderrTail = undefined
    this.#changed()
  }

  #fail(reason: string, handle: McpTransportHandle | undefined): void {
    this.#client = undefined
    this.#tools = []
    this.#pid = undefined
    this.#status = 'failed'
    this.#error = this.#redact(reason)
    const stderr = handle?.stderr ? tail(handle.stderr(), MCP_STDERR_TAIL_LINES) : undefined
    this.#stderrTail = stderr === undefined ? undefined : this.#redact(stderr)
    this.#changed()
  }

  /** The transport dropped while connected: record why, then retry with backoff. */
  #unexpectedClose(client: McpClient, handle: McpTransportHandle): void {
    if (this.#closedByUs.has(client) || this.#client !== client || this.#shutdown) return
    this.#fail('Connection closed', handle)
    this.#scheduleRetry()
  }

  #scheduleRetry(): void {
    const delays = this.#options.reconnectDelaysMs ?? MCP_RECONNECT_DELAYS_MS
    const delay = delays[this.#reconnectAttempts]
    if (delay === undefined || this.#shutdown) return
    const clock = this.#options.clock ?? systemClock
    this.#cancelRetry = clock.setTimer(clock.now() + delay, () => {
      this.#cancelRetry = undefined
      if (this.#shutdown) return
      this.#reconnectAttempts++
      const attempt = this.#reconnectAttempts
      void this.connect().then(() => {
        // A failed attempt keeps counting; a success reset the counter in #open.
        if (this.#status === 'failed' && this.#reconnectAttempts === attempt) this.#scheduleRetry()
      })
    })
  }

  async #refreshTools(client: McpClient): Promise<void> {
    try {
      const tools = await client.listTools()
      if (this.#client !== client) return
      this.#tools = tools
    } catch (error) {
      this.#error = this.#redact(`Failed to refresh tools: ${message(error)}`)
    }
    this.#changed()
  }
}
