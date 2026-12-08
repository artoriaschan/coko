import { getLogger } from '@coko/logging'
import { browserSite, type BrowserErrorCode, type SidecarBrowserCall } from '@coko/protocol'
import { isBlockedUrl } from '../../shared/browser-address.ts'
import { checkCdp } from './cdp-policy.ts'
import type { DebugSession } from './debug-session.ts'
import type { BrowserPages } from './pages.ts'
import { PagePerception, PerceptionError } from './perception/ax.ts'

// 主进程执行端：browser 工具的浏览器请求（Sidecar 已做权限判定）。每个 Session 一条串行队列；轮到请求时先复核目标网页的站点仍是 Sidecar 判定时
// 看到的（expectedSite），不同则不执行、以 site-changed 回答；导航类函数先过地址规则；网页容器由 surface.ts
// 经 host() 给出（未加载的网页先加载、等认领）；bu.* 由 perception/ 在网页容器的调试会话上执行，每个调试会话一个页面感知实例（保留 id 记录）；page.cdp 先过 cdp-policy.ts 的拒绝名单再发到同一调试会话。结果是交给脚本的 JSON 值或带错误码的失败，message 为给模型的英文说明。
const log = getLogger(['main', 'browser'])

/** 网页加载等待的上限；到时网页继续加载，结果带 loading: true。 */
const LOAD_WAIT_MS = 30_000
/** bu.state 的长度上限：缺省与最大（设计的限额表）。 */
const STATE_DEFAULT_MAX = 20_000
const STATE_MAX = 50_000
/** page.cdp 的限额：单条命令的应答时限、参数与结果的 JSON 长度（设计的限额表）。 */
const CDP_TIMEOUT_MS = 10_000
const CDP_PARAMS_MAX = 256 * 1024
const CDP_RESULT_MAX = 1024 * 1024
export const WINDOW_CLOSED_TEXT = 'The app window is closed, so the built-in browser is unavailable.'
export const BLOCKED_ADDRESS_TEXT = "The built-in browser can't open this address."

/** 已认领的网页容器（Electron 实现在 surface.ts，单元测试用替身）。 */
export interface PageHost {
  readonly url: string
  readonly title: string
  /** 加载网址，至多等 timeoutMs：未完成时 loading，加载失败时 error 为 Chromium 的错误名。 */
  load(url: string, timeoutMs: number): Promise<{ loading?: true; error?: string }>
  /** 容器的调试会话（认领时已附着）。 */
  readonly debug: DebugSession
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

export type BrowserCallOutcome = { ok: true; value: unknown } | { ok: false; error: { code: BrowserErrorCode; message: string; site?: string | null } }

export interface BrowserExecutor {
  run(call: SidecarBrowserCall, signal: AbortSignal): Promise<BrowserCallOutcome>
}

export function createBrowserExecutor(options: {
  pages: BrowserPages
  /** 网页的容器：未加载的先标为已加载并等渲染层认领；超时或窗口关闭时以 BrowserCallError 拒绝。 */
  host: (sessionId: string, pageId: string, signal: AbortSignal) => Promise<PageHost>
  windowOpen: () => boolean
  sidecarPort: () => number | undefined
  /** 请求通过校验、即将作用于某个网页时调用（tabs.open 为新建的网页）：Agent 操作提示与首次使用的展开（BR-13、BR-14）。 */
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
  const perceive = async (call: SidecarBrowserCall, signal: AbortSignal) => {
    const { debug } = sameSite(call, await options.host(call.sessionId, existing(call).id, signal))
    let perception = perceptions.get(debug)
    if (!perception) perceptions.set(debug, (perception = new PagePerception(debug)))
    return perception
  }
  const elementId = (args: Record<string, unknown>) => {
    if (!Number.isSafeInteger(args.id) || (args.id as number) < 1) throw new BrowserCallError('invalid-argument', 'id must be an element id from bu.state()')
    return args.id as number
  }

  const execute = async (call: SidecarBrowserCall, signal: AbortSignal): Promise<unknown> => {
    if (!options.windowOpen()) throw new BrowserCallError('window-closed', WINDOW_CLOSED_TEXT)
    switch (call.fn) {
      case 'tabs.open': {
        const url = address(call.args)
        // 先建空白网页再加载：与 page.goto 同一条加载路径，等待与失败的报告一致。
        const page = pages.create(call.sessionId)
        log.info('browser page created', { sessionId: call.sessionId, pageId: page.id, by: 'agent' })
        options.onTarget?.(call, page.id)
        const host = await options.host(call.sessionId, page.id, signal)
        return { id: page.id, ...loaded(url, await host.load(url, loadWait(call))) }
      }
      case 'page.goto': {
        const url = address(call.args)
        const host = sameSite(call, await options.host(call.sessionId, existing(call).id, signal))
        return loaded(url, await host.load(url, loadWait(call)))
      }
      case 'page.info': {
        const host = sameSite(call, await options.host(call.sessionId, existing(call).id, signal))
        return { title: host.title, url: host.url }
      }
      case 'bu.state': {
        const max = call.args.max ?? STATE_DEFAULT_MAX
        if (!Number.isSafeInteger(max) || (max as number) < 1 || (max as number) > STATE_MAX)
          throw new BrowserCallError('invalid-argument', `bu.state(max): max must be an integer from 1 to ${STATE_MAX}`)
        return (await perceive(call, signal)).state(max as number)
      }
      case 'bu.click': {
        const id = elementId(call.args)
        return (await perceive(call, signal)).click(id)
      }
      case 'bu.type': {
        const id = elementId(call.args)
        const { text, enter } = call.args
        if (typeof text !== 'string') throw new BrowserCallError('invalid-argument', 'bu.type(id, text): text must be a string')
        if (enter !== undefined && typeof enter !== 'boolean')
          throw new BrowserCallError('invalid-argument', 'bu.type(id, text, { enter }): enter must be a boolean')
        return (await perceive(call, signal)).type(id, text, { enter: enter === true })
      }
      case 'page.cdp':
        return cdp(call, signal)
    }
  }

  /** page.cdp：拒绝名单 → 导航的地址限制 → 发到该网页的调试会话（BR-48）。名单在取网页容器之前判定，被拒的命令不加载网页。 */
  const cdp = async (call: SidecarBrowserCall, signal: AbortSignal) => {
    const { method, params = {} } = call.args
    if (typeof method !== 'string' || !/^[A-Za-z]+\.[A-Za-z]+$/.test(method))
      throw new BrowserCallError('invalid-argument', 'page.cdp(method, params?): method must be a CDP method name such as "Runtime.evaluate"')
    if (typeof params !== 'object' || params === null || Array.isArray(params))
      throw new BrowserCallError('invalid-argument', 'page.cdp(method, params?): params must be an object')
    if (JSON.stringify(params).length > CDP_PARAMS_MAX)
      throw new BrowserCallError('invalid-argument', `page.cdp: params of ${method} are larger than ${CDP_PARAMS_MAX / 1024} KB.`)
    const verdict = checkCdp(method, params as Record<string, unknown>)
    if (!verdict.ok) {
      log.warn('browser cdp denied', { sessionId: call.sessionId, callId: call.callId, pageId: call.pageId, method })
      throw new BrowserCallError('cdp-denied', `page.cdp: ${method} is not available in the built-in browser.`)
    }
    if ('navigation' in verdict) address({ url: verdict.navigation })
    const host = sameSite(call, await options.host(call.sessionId, existing(call).id, signal))
    // 不带 urls 的 getCookies 会带上页面里所有框架（含跨站 iframe）网址的 cookie，只取当前网页的网址。
    const sent = method === 'Network.getCookies' ? { urls: [host.url] } : params
    let timer: ReturnType<typeof setTimeout> | undefined
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new BrowserCallError('internal', `page.cdp: ${method} did not answer within ${CDP_TIMEOUT_MS / 1000} s.`)),
        CDP_TIMEOUT_MS,
      )
    })
    try {
      const result: unknown = await Promise.race([host.debug.send(method, sent), timeout])
      if ((JSON.stringify(result) ?? '').length > CDP_RESULT_MAX)
        throw new BrowserCallError('invalid-argument', `page.cdp: the result of ${method} is larger than ${CDP_RESULT_MAX / 1024 / 1024} MB.`)
      return result
    } finally {
      clearTimeout(timer)
    }
  }

  return {
    run(call, signal) {
      const previous = queues.get(call.sessionId) ?? Promise.resolve()
      const started = Date.now()
      const result = previous.then(async (): Promise<BrowserCallOutcome> => {
        try {
          if (signal.aborted) throw new BrowserCallError('internal', 'Cancelled')
          const value = await execute(call, signal)
          log.info('browser call', { sessionId: call.sessionId, callId: call.callId, pageId: call.pageId, fn: call.fn, ms: Date.now() - started, result: 'ok' })
          return { ok: true, value }
        } catch (error) {
          // 执行中窗口关闭（容器随渲染层销毁）：按窗口关闭报告，而不是容器自身的错误。
          const failure =
            error instanceof BrowserCallError
              ? error
              : error instanceof PerceptionError
                ? new BrowserCallError(error.code, error.message)
                : options.windowOpen()
                  ? new BrowserCallError('internal', (error as Error).message)
                  : new BrowserCallError('window-closed', WINDOW_CLOSED_TEXT)
          log.warn('browser call failed', {
            sessionId: call.sessionId,
            callId: call.callId,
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
