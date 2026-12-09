import { getLogger } from '@coko/logging'
import { setTimeout as delay } from 'node:timers/promises'
import { BROWSER_WINDOW_CLOSED_TEXT, browserSite, type BrowserDialog, type BrowserErrorCode, type BrowserImage, type SidecarBrowserCall } from '@coko/protocol'
import { isBlockedUrl } from '../../shared/browser-address.ts'
import type { PageConsoleMessage } from '../browser-guest.ts'
import { checkCdp } from './cdp-policy.ts'
import type { DebugSession } from './debug-session.ts'
import type { BrowserPages } from './pages.ts'
import { keyDefinition, MODIFIER_BITS, PagePerception, PerceptionError, type KeyModifier } from './perception/ax.ts'

// 主进程执行端：browser 工具的浏览器请求（Sidecar 已做权限判定）。每个 Session 一条串行队列；轮到请求时先复核目标网页的站点仍是 Sidecar 判定时
// 看到的（expectedSite），不同则不执行、以 site-changed 回答；读取类函数完成时再复核一次，变了则丢弃结果；导航类函数先过地址规则；网页容器由 surface.ts
// 经 host() 给出（未加载的网页先加载、等认领）；bu.* 与坐标、按键类动作由 perception/ 在网页容器的调试会话上执行，每个调试会话一个页面感知实例
// （保留 id 记录）；page.evaluate / waitFor / snapshot 直接发 CDP，截图与 console 取自容器；page.cdp 先过 cdp-policy.ts 的名单再发到同一调试会话。
// 每个函数有自己的上限（docs/subsystems/builtin-browser.md 各函数的说明）。结果是交给脚本的 JSON 值（截图另放 images）或带错误码的失败，
// message 为给模型的英文说明；函数执行期间网页弹出的对话框随结果交回。
const log = getLogger(['main', 'browser'])

/** 网页加载等待的上限；到时网页继续加载，结果带 loading: true。 */
const LOAD_WAIT_MS = 30_000
/** bu.state 的长度上限：缺省与最大。 */
const STATE_DEFAULT_MAX = 20_000
const STATE_MAX = 50_000
/** page.cdp 的限额：单条命令的应答时限、参数与结果的 JSON 长度。 */
const CDP_TIMEOUT_MS = 10_000
const CDP_PARAMS_MAX = 256 * 1024
const CDP_RESULT_MAX = 1024 * 1024
/** page.evaluate 单次上限（同步死循环由 V8 在此后中止）与结果大小上限（page.snapshot 同用）。 */
const EVALUATE_MS = 5_000
const RESULT_MAX_BYTES = 1024 * 1024
/** page.waitFor：缺省等待与求值间隔。 */
const WAIT_DEFAULT_MS = 10_000
const WAIT_POLL_MS = 100
/** 截图单张上限：网页零尺寸或不在视口时 capturePage 不返回（实测），只能自设超时。 */
const SCREENSHOT_MS = 5_000
/** 读焦点所在输入框类型（密码框限制）的上限。 */
const FOCUS_PROBE_MS = 5_000
/** 读取类函数：完成时再复核站点，执行期间网页跳到别的站点则丢弃结果（结果可能含新站点的内容）。 */
const READS = new Set<SidecarBrowserCall['fn']>(['page.info', 'page.snapshot', 'page.screenshot', 'page.console', 'bu.state'])
export const BLOCKED_ADDRESS_TEXT = "The built-in browser can't open this address."

/** 已认领的网页容器（Electron 实现在 surface.ts，单元测试用替身）。 */
export interface PageHost {
  readonly url: string
  readonly title: string
  /** 加载网址，至多等 timeoutMs：未完成时 loading，加载失败时 error 为 Chromium 的错误名。 */
  load(url: string, timeoutMs: number): Promise<{ loading?: true; error?: string }>
  /** 容器的调试会话（认领时已附着）。 */
  readonly debug: DebugSession
  /** 取出并清空网页弹出过的对话框（均已自动接受）。 */
  takeDialogs(): BrowserDialog[]
  /** 取出并清空网页的 console 输出。 */
  takeConsole(): PageConsoleMessage[]
  /** 截取可见区域：JPEG，长边不超过 1568 像素；网页不在可渲染的布局里时不返回。 */
  capture(): Promise<{ data: string; width: number; height: number }>
  /**
   * 当前焦点所在 input 的 type（小写），焦点不在 input 上时为空串。在网页里真正获得焦点的框架中读取（包括跨站 iframe，主框架的调试会话看不到它），
   * 供密码框限制使用。
   */
  focusedInputType(): Promise<string>
  /** 主机名与顶层网页不同的 iframe 的主机名，每个一项、按文档顺序；不含它们内部嵌套的框架（包括跨进程的 iframe）。 */
  otherFrameHosts(): string[]
}

export class BrowserCallError extends Error {
  readonly code: BrowserErrorCode
  /** site-changed：网页当前的站点。 */
  readonly site: string | null | undefined
  constructor(code: BrowserErrorCode, message: string, site?: string | null) {
    super(message)
    this.code = code
    this.site = site
  }
}

export type BrowserCallOutcome =
  | { ok: true; value: unknown; images?: BrowserImage[]; dialogs?: BrowserDialog[] }
  | { ok: false; error: { code: BrowserErrorCode; message: string; site?: string | null } }

/** 上限到时以 timeout 失败；被放弃的 promise 不再等待。 */
async function within<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_resolve, reject) => (timer = setTimeout(() => reject(new BrowserCallError('timeout', message)), ms)))
  try {
    return await Promise.race([promise, expired])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * page.evaluate：code 按 REPL 方式求值一次（表达式，或含语句与顶层 await，取最后一个值）；结果是函数时以 arg（JSON）调用这个已求出的函数，
 * 不再对 code 求值第二次。V8 在 EVALUATE_MS 后中止 Runtime.evaluate 的同步执行；函数调用（Runtime.callFunctionOn 没有时限参数）到时由这里
 * 发 Runtime.terminateExecution 中止；不返回的 promise 由计时器放弃。页面抛出的异常按 invalid-argument 报告。
 */
async function evaluateCode(debug: DebugSession, label: string, code: string, arg?: unknown): Promise<unknown> {
  const stopped = `${label}: the code did not finish within ${EVALUATE_MS / 1000} s and was stopped.`
  type Response = { result: { type: string; value?: unknown; objectId?: string }; exceptionDetails?: { text?: string; exception?: { description?: string } } }
  const answer = async (method: string, params: object): Promise<Response['result']> => {
    const started = Date.now()
    const sent = (debug.send(method, params) as Promise<Response>).catch((error: Error) => {
      // V8 到时中止同步执行后，Electron 的 sendCommand 以 “Internal error” 拒绝（实测），不带 exceptionDetails。
      if (Date.now() - started >= EVALUATE_MS) throw new BrowserCallError('timeout', stopped)
      throw error
    })
    let response: Response
    try {
      response = await within(sent, EVALUATE_MS + 500, stopped)
    } catch (error) {
      if (error instanceof BrowserCallError && error.code === 'timeout') await debug.send('Runtime.terminateExecution').catch(() => {})
      throw error
    }
    if (response.exceptionDetails) {
      const description = String(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text)
      if (/Execution was terminated/.test(description)) throw new BrowserCallError('timeout', stopped)
      throw new BrowserCallError('invalid-argument', `${label}: ${description}`)
    }
    return response.result
  }
  const first = await answer('Runtime.evaluate', {
    expression: code,
    replMode: true,
    awaitPromise: true,
    returnByValue: false,
    userGesture: true,
    timeout: EVALUATE_MS,
  })
  let value = first.value
  if (first.objectId) {
    // 对象与函数以引用返回：函数以 arg 调用，其他对象按值取回。
    try {
      const result = await answer('Runtime.callFunctionOn', {
        objectId: first.objectId,
        functionDeclaration: 'function (arg) { return typeof this === "function" ? this(arg) : this }',
        arguments: arg === undefined ? [] : [{ value: arg }],
        awaitPromise: true,
        returnByValue: true,
        userGesture: true,
      })
      value = result.value
    } finally {
      await debug.send('Runtime.releaseObject', { objectId: first.objectId }).catch(() => {})
    }
  }
  if ((JSON.stringify(value)?.length ?? 0) > RESULT_MAX_BYTES)
    throw new BrowserCallError('invalid-argument', `${label}: the result is larger than 1 MB; return less data.`)
  return value
}

/** 可访问性节点（Accessibility.getFullAXTree 中 page.snapshot 用到的字段）。 */
interface SnapshotNode {
  nodeId: string
  parentId?: string
  ignored?: boolean
  role?: { value?: unknown }
  name?: { value?: unknown }
  value?: { value?: unknown }
  properties?: { name: string; value: { value?: unknown } }[]
  backendDOMNodeId?: number
}

/** page.snapshot：略过被忽略的节点与 InlineTextBox；depth 为可见祖先的个数；id 与 bu.state 的 id 相同（backendDOMNodeId）。 */
async function snapshotNodes(debug: DebugSession): Promise<unknown[]> {
  const listed = await snapshotList(debug)
  if (JSON.stringify(listed).length > RESULT_MAX_BYTES)
    throw new BrowserCallError('invalid-argument', 'page.snapshot: the result is larger than 1 MB; use bu.state() or page.evaluate to read less.')
  return listed
}

async function snapshotList(debug: DebugSession): Promise<unknown[]> {
  const { nodes } = (await debug.send('Accessibility.getFullAXTree')) as { nodes: SnapshotNode[] }
  const byId = new Map(nodes.map((node) => [node.nodeId, node]))
  const shown = (node: SnapshotNode) => !node.ignored && node.role?.value !== 'InlineTextBox'
  const depths = new Map<string, number>()
  const depth = (node: SnapshotNode): number => {
    const known = depths.get(node.nodeId)
    if (known !== undefined) return known
    // 先登记，环状的父链不会无限递归。
    depths.set(node.nodeId, 0)
    const parent = node.parentId === undefined ? undefined : byId.get(node.parentId)
    const value = parent ? depth(parent) + (shown(parent) ? 1 : 0) : 0
    depths.set(node.nodeId, value)
    return value
  }
  return nodes.filter(shown).map((node) => {
    const name = node.name?.value
    const value = node.value?.value
    const properties = Object.fromEntries((node.properties ?? []).map((property) => [property.name, property.value.value]))
    return {
      depth: depth(node),
      role: String(node.role?.value ?? ''),
      ...(name === undefined || name === '' ? {} : { name }),
      ...(value === undefined || value === '' ? {} : { value }),
      ...(node.backendDOMNodeId === undefined ? {} : { id: node.backendDOMNodeId }),
      ...(Object.keys(properties).length === 0 ? {} : { properties }),
    }
  })
}

const finite = (fn: string, args: Record<string, unknown>, names: readonly string[]) =>
  names.map((name) => {
    const value = args[name]
    if (typeof value !== 'number' || !Number.isFinite(value)) throw new BrowserCallError('invalid-argument', `${fn}: ${name} must be a finite number`)
    return value
  })
const codeOf = (fn: string, args: Record<string, unknown>) => {
  if (typeof args.code !== 'string') throw new BrowserCallError('invalid-argument', `${fn}(code): code must be a string of JavaScript`)
  return args.code
}

/** 一次请求用到的网页容器与截图：容器第一次取得时丢弃之前积下的对话框（用户自己浏览时弹出的，不交给模型），结束时取出本次的。 */
interface Touched {
  host?: PageHost
  images?: BrowserImage[]
}

export interface BrowserExecutor {
  run(call: SidecarBrowserCall, signal: AbortSignal): Promise<BrowserCallOutcome>
}

export function createBrowserExecutor(options: {
  pages: BrowserPages
  /** 网页的容器：未加载的先标为已加载并等渲染层认领；超时或窗口关闭时以 BrowserCallError 拒绝。 */
  host: (sessionId: string, pageId: string, signal: AbortSignal) => Promise<PageHost>
  windowOpen: () => boolean
  sidecarPort: () => number | undefined
  /** 请求通过校验、即将作用于某个网页时调用（tabs.open 为新建的网页）：Agent 操作提示与首次使用的展开。 */
  onTarget?: (call: SidecarBrowserCall, pageId: string) => void
}): BrowserExecutor {
  const { pages } = options
  const queues = new Map<string, Promise<unknown>>()

  const address = (args: Record<string, unknown>) => {
    const url = args.url
    if (typeof url !== 'string') throw new BrowserCallError('invalid-argument', 'url must be a string')
    if (isBlockedUrl(url, options.sidecarPort())) throw new BrowserCallError('blocked-address', BLOCKED_ADDRESS_TEXT)
    return url
  }
  const existing = (call: SidecarBrowserCall) => {
    const page = call.pageId === undefined ? undefined : pages.get(call.sessionId, call.pageId)
    if (!page) throw new BrowserCallError('page-not-found', `No page ${call.pageId ?? ''} in this session.`)
    options.onTarget?.(call, page.id)
    return page
  }
  /** 判定与执行之间网页的站点变了：不执行，让 Sidecar 按当前站点重新判定。 */
  const sameSite = (call: SidecarBrowserCall, host: PageHost) => {
    const site = browserSite(host.url)
    if (call.expectedSite !== undefined && site !== call.expectedSite)
      throw new BrowserCallError(
        'site-changed',
        `The page is now on ${site ?? 'a page without a site'}, not ${call.expectedSite ?? 'a page without a site'}.`,
        site,
      )
    return host
  }
  const loadWait = (call: SidecarBrowserCall) => Math.min(LOAD_WAIT_MS, call.deadlineMs)
  const loaded = (url: string, result: { loading?: true; error?: string }) => ({ url, ...result })
  const perceptions = new WeakMap<DebugSession, PagePerception>()
  const hostOf = async (touched: Touched, sessionId: string, pageId: string, signal: AbortSignal) => {
    const host = await options.host(sessionId, pageId, signal)
    if (touched.host !== host) host.takeDialogs()
    touched.host = host
    return host
  }
  /** 目标网页的容器，站点已复核。 */
  const current = async (touched: Touched, call: SidecarBrowserCall, signal: AbortSignal) =>
    sameSite(call, await hostOf(touched, call.sessionId, existing(call).id, signal))
  const perceive = async (touched: Touched, call: SidecarBrowserCall, signal: AbortSignal) => {
    const host = await current(touched, call, signal)
    let perception = perceptions.get(host.debug)
    if (!perception) {
      perception = new PagePerception(host.debug, {
        focusedType: () => within(host.focusedInputType(), FOCUS_PROBE_MS, 'The page did not report its focused field in time.'),
        otherFrames: async () => host.otherFrameHosts(),
      })
      perceptions.set(host.debug, perception)
    }
    return perception
  }
  const elementId = (args: Record<string, unknown>) => {
    if (!Number.isSafeInteger(args.id) || (args.id as number) < 1) throw new BrowserCallError('invalid-argument', 'id must be an element id from bu.state()')
    return args.id as number
  }

  const execute = async (call: SidecarBrowserCall, signal: AbortSignal, touched: Touched): Promise<unknown> => {
    if (!options.windowOpen()) throw new BrowserCallError('window-closed', BROWSER_WINDOW_CLOSED_TEXT)
    const { args } = call
    const target = () => current(touched, call, signal)
    switch (call.fn) {
      case 'tabs.open': {
        const url = address(call.args)
        // 先建空白网页再加载：与 page.goto 同一条加载路径，等待与失败的报告一致。
        const page = pages.create(call.sessionId)
        log.info('browser page created', { sessionId: call.sessionId, pageId: page.id, by: 'agent' })
        options.onTarget?.(call, page.id)
        const host = await hostOf(touched, call.sessionId, page.id, signal)
        return { id: page.id, ...loaded(url, await host.load(url, loadWait(call))) }
      }
      case 'page.goto': {
        const url = address(call.args)
        const host = await target()
        return loaded(url, await host.load(url, loadWait(call)))
      }
      case 'page.info': {
        const host = await target()
        return { title: host.title, url: host.url }
      }
      case 'page.evaluate': {
        const code = codeOf('page.evaluate', args)
        return evaluateCode((await target()).debug, 'page.evaluate', code, args.arg)
      }
      case 'page.waitFor': {
        const code = codeOf('page.waitFor', args)
        const requested = args.timeoutMs ?? WAIT_DEFAULT_MS
        if (!Number.isSafeInteger(requested) || (requested as number) < 0)
          throw new BrowserCallError('invalid-argument', 'page.waitFor(code, { timeoutMs }): timeoutMs must be a non-negative integer')
        const waitMs = Math.min(requested as number, call.deadlineMs)
        const host = await target()
        const until = Date.now() + waitMs
        for (;;) {
          // 每次求值之前复核站点：网页跳到别的站点后不再在它上面执行条件代码。
          const { debug } = sameSite(call, host)
          try {
            if (await evaluateCode(debug, 'page.waitFor', code)) return true
          } catch (error) {
            // 条件里引用的元素还不存在等页面异常视为未成立；死循环等上限到时照常报告。
            if (!(error instanceof BrowserCallError) || error.code !== 'invalid-argument') throw error
          }
          if (Date.now() + WAIT_POLL_MS > until) throw new BrowserCallError('timeout', `page.waitFor: the condition was not met within ${waitMs} ms.`)
          if (signal.aborted) throw new BrowserCallError('internal', 'Cancelled')
          await delay(WAIT_POLL_MS)
        }
      }
      case 'page.snapshot':
        return snapshotNodes((await target()).debug)
      case 'page.clickAt': {
        const [x, y] = finite('page.clickAt(x, y)', args, ['x', 'y'])
        return (await perceive(touched, call, signal)).clickAt(x!, y!)
      }
      case 'page.typeText': {
        if (typeof args.text !== 'string') throw new BrowserCallError('invalid-argument', 'page.typeText(text): text must be a string')
        return (await perceive(touched, call, signal)).typeText(args.text)
      }
      case 'page.pressKey': {
        const { key } = args
        const modifiers = args.modifiers ?? []
        if (typeof key !== 'string' || !keyDefinition(key))
          throw new BrowserCallError(
            'invalid-argument',
            'page.pressKey(key, modifiers?): key must be one character or a key name such as Enter, Tab, Escape, Backspace, ArrowDown, PageDown',
          )
        if (!Array.isArray(modifiers) || !modifiers.every((name) => typeof name === 'string' && Object.hasOwn(MODIFIER_BITS, name)))
          throw new BrowserCallError('invalid-argument', 'page.pressKey(key, modifiers?): modifiers must be an array of Alt, Control, Meta, Shift')
        return (await perceive(touched, call, signal)).pressKey(key, modifiers as KeyModifier[])
      }
      case 'page.scroll': {
        const [x, y, dy] = finite('page.scroll(x, y, dy, dx?)', args, ['x', 'y', 'dy'])
        const [dx] = args.dx === undefined ? [0] : finite('page.scroll(x, y, dy, dx?)', args, ['dx'])
        return (await perceive(touched, call, signal)).scroll(x!, y!, dy!, dx!)
      }
      case 'page.screenshot': {
        const host = await target()
        const shot = await within(host.capture(), SCREENSHOT_MS, `page.screenshot: the page did not render a frame within ${SCREENSHOT_MS / 1000} s.`)
        touched.images = [{ data: shot.data, mimeType: 'image/jpeg', width: shot.width, height: shot.height }]
        return { width: shot.width, height: shot.height }
      }
      case 'page.console':
        return (await target()).takeConsole()
      case 'bu.state': {
        const max = call.args.max ?? STATE_DEFAULT_MAX
        if (!Number.isSafeInteger(max) || (max as number) < 1 || (max as number) > STATE_MAX)
          throw new BrowserCallError('invalid-argument', `bu.state(max): max must be an integer from 1 to ${STATE_MAX}`)
        return (await perceive(touched, call, signal)).state(max as number)
      }
      case 'bu.click': {
        const id = elementId(call.args)
        return (await perceive(touched, call, signal)).click(id)
      }
      case 'bu.type': {
        const id = elementId(call.args)
        const { text, enter } = call.args
        if (typeof text !== 'string') throw new BrowserCallError('invalid-argument', 'bu.type(id, text): text must be a string')
        if (enter !== undefined && typeof enter !== 'boolean')
          throw new BrowserCallError('invalid-argument', 'bu.type(id, text, { enter }): enter must be a boolean')
        return (await perceive(touched, call, signal)).type(id, text, { enter: enter === true })
      }
      case 'page.cdp':
        return cdp(call, signal, touched)
    }
  }

  /**
   * page.cdp：名单 → 导航的地址限制 → 站点复核 → 指定 frameId 时只能是与顶层网页同主机名的框架 → 发到该网页的调试会话。名单在取网页容器之前判定，
   * 被拒的命令不加载网页。
   */
  const cdp = async (call: SidecarBrowserCall, signal: AbortSignal, touched: Touched) => {
    const { method, params = {} } = call.args
    if (typeof method !== 'string' || !/^[A-Za-z]+\.[A-Za-z]+$/.test(method))
      throw new BrowserCallError('invalid-argument', 'page.cdp(method, params?): method must be a CDP method name such as "Runtime.evaluate"')
    if (typeof params !== 'object' || params === null || Array.isArray(params))
      throw new BrowserCallError('invalid-argument', 'page.cdp(method, params?): params must be an object')
    if (JSON.stringify(params).length > CDP_PARAMS_MAX)
      throw new BrowserCallError('invalid-argument', `page.cdp: params of ${method} are larger than ${CDP_PARAMS_MAX / 1024} KB.`)
    const verdict = checkCdp(method, params as Record<string, unknown>)
    if (!verdict.ok) {
      log.warn('browser cdp denied', { sessionId: call.sessionId, toolCallId: call.callId, pageId: call.pageId, method })
      throw new BrowserCallError('cdp-denied', `page.cdp: ${method} is not available in the built-in browser.`)
    }
    if ('navigation' in verdict) address({ url: verdict.navigation })
    const host = await current(touched, call, signal)
    if ('frameId' in params && !(await sameHostFrame(host, (params as { frameId?: unknown }).frameId))) {
      log.warn('browser cdp denied', { sessionId: call.sessionId, toolCallId: call.callId, pageId: call.pageId, method, reason: 'frame' })
      throw new BrowserCallError('cdp-denied', `page.cdp: ${method} can only target frames on ${browserSite(host.url) ?? 'this page'}.`)
    }
    // 不带 urls 的 getCookies 会带上页面里所有框架（含跨站 iframe）网址的 cookie，只取当前网页的网址。
    const sent = method === 'Network.getCookies' ? { urls: [host.url] } : params
    const result: unknown = await within(host.debug.send(method, sent), CDP_TIMEOUT_MS, `page.cdp: ${method} did not answer within ${CDP_TIMEOUT_MS / 1000} s.`)
    if ((JSON.stringify(result) ?? '').length > CDP_RESULT_MAX)
      throw new BrowserCallError('invalid-argument', `page.cdp: the result of ${method} is larger than ${CDP_RESULT_MAX / 1024 / 1024} MB.`)
    return result
  }

  /**
   * frameId 指向的框架与顶层网页同主机名，或没有自己的主机名（about:blank、srcdoc、data: 等，内容由所在网页写入）；不在框架树里的 id 不放行。
   * 主机名不同的框架另由按来源的进程隔离挡在这个调试会话之外（main/index.ts）；这里给出明确的拒绝。
   */
  const sameHostFrame = async (host: PageHost, frameId: unknown) => {
    type Tree = { frame: { id: string; url: string }; childFrames?: Tree[] }
    const { frameTree } = (await host.debug.send('Page.getFrameTree')) as { frameTree: Tree }
    const find = (tree: Tree): Tree['frame'] | undefined => (tree.frame.id === frameId ? tree.frame : tree.childFrames?.map(find).find(Boolean))
    const frame = find(frameTree)
    if (!frame) return false
    const site = browserSite(frame.url)
    return site === null || site === browserSite(host.url)
  }

  return {
    run(call, signal) {
      const previous = queues.get(call.sessionId) ?? Promise.resolve()
      const started = Date.now()
      const result = previous.then(async (): Promise<BrowserCallOutcome> => {
        try {
          if (signal.aborted) throw new BrowserCallError('internal', 'Cancelled')
          const touched: Touched = {}
          const value = await execute(call, signal, touched)
          if (READS.has(call.fn) && touched.host) sameSite(call, touched.host)
          const { images } = touched
          const dialogs = touched.host?.takeDialogs() ?? []
          log.info('browser call', {
            sessionId: call.sessionId,
            toolCallId: call.callId,
            pageId: call.pageId,
            fn: call.fn,
            ms: Date.now() - started,
            result: 'ok',
            ...(images ? { images: images.length } : {}),
            ...(dialogs.length ? { dialogs: dialogs.length } : {}),
          })
          return { ok: true, value, ...(images ? { images } : {}), ...(dialogs.length ? { dialogs } : {}) }
        } catch (error) {
          // 执行中窗口关闭（容器随渲染层销毁）：按窗口关闭报告，而不是容器自身的错误。
          const failure =
            error instanceof BrowserCallError
              ? error
              : error instanceof PerceptionError
                ? new BrowserCallError(error.code, error.message)
                : options.windowOpen()
                  ? new BrowserCallError('internal', (error as Error).message)
                  : new BrowserCallError('window-closed', BROWSER_WINDOW_CLOSED_TEXT)
          log.warn('browser call failed', {
            sessionId: call.sessionId,
            toolCallId: call.callId,
            pageId: call.pageId,
            fn: call.fn,
            ms: Date.now() - started,
            code: failure.code,
            message: failure.message,
          })
          return { ok: false, error: { code: failure.code, message: failure.message, ...(failure.site !== undefined ? { site: failure.site } : {}) } }
        }
      })
      queues.set(call.sessionId, result)
      void result.then(() => {
        if (queues.get(call.sessionId) === result) queues.delete(call.sessionId)
      })
      return result
    },
  }
}
