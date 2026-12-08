import { getLogger } from '@coko/logging'
import { browserSite, type BrowserErrorCode, type SidecarBrowserCall } from '@coko/protocol'
import { isBlockedUrl } from '../../shared/browser-address.ts'
import type { BrowserPages } from './pages.ts'

// 主进程执行端：browser 工具的浏览器请求（Sidecar 已做权限判定）。每个 Session 一条串行队列；轮到请求时先复核目标网页的站点仍是 Sidecar 判定时
// 看到的（expectedSite），不同则不执行、以 site-changed 回答；导航类函数先过地址规则；网页容器由 surface.ts
// 经 host() 给出（未加载的网页先加载、等认领）。结果是交给脚本的 JSON 值或带错误码的失败，message 为给模型的英文说明。
const log = getLogger(['main', 'browser'])

/** 网页加载等待的上限；到时网页继续加载，结果带 loading: true。 */
const LOAD_WAIT_MS = 30_000
export const WINDOW_CLOSED_TEXT = 'The app window is closed, so the built-in browser is unavailable.'
export const BLOCKED_ADDRESS_TEXT = "The built-in browser can't open this address."

/** 已认领的网页容器（Electron 实现在 surface.ts，单元测试用替身）。 */
export interface PageHost {
  readonly url: string
  readonly title: string
  /** 加载网址，至多等 timeoutMs：未完成时 loading，加载失败时 error 为 Chromium 的错误名。 */
  load(url: string, timeoutMs: number): Promise<{ loading?: true; error?: string }>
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

  const execute = async (call: SidecarBrowserCall, signal: AbortSignal): Promise<unknown> => {
    if (!options.windowOpen()) throw new BrowserCallError('window-closed', WINDOW_CLOSED_TEXT)
    switch (call.fn) {
      case 'tabs.open': {
        const url = address(call.args)
        // 先建空白网页再加载：与 page.goto 同一条加载路径，等待与失败的报告一致。
        const page = pages.create(call.sessionId)
        log.info('browser page created', { sessionId: call.sessionId, pageId: page.id, by: 'agent' })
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
