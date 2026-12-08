import { BrowserSiteChangedError, type BrowserCallAnswer, type BrowserPageInfo, type BrowserPort } from '@coko/agent'
import { getLogger } from '@coko/logging'
import { createRequestTracker } from '@coko/protocol'
import type { ControlChannel } from '../control/channel.ts'

// 内置浏览器在 Sidecar 一侧的控制通道接口。网页列表的权威数据在 main（apps/desktop/src/main/browser/pages.ts）；
// 这里告诉 main 哪些 Session 已被永久删除、回答 main 的启动对账，保存 main 推送的网页镜像，并把 browser 工具的浏览器函数发给 main 执行。
const log = getLogger(['adapters', 'browser'])
/** 控制通道上等待一次浏览器请求的余量：主进程按剩余时限执行，这里多等这么久再放弃。 */
const CALL_GRACE_MS = 2_000

/** browser 工具的端口：只在 IPC 模式（有 main）下存在。 */
export function serveBrowserPort(control: ControlChannel): BrowserPort | undefined {
  if (control.mode !== 'ipc') return undefined
  const mirror = new Map<string, { pages: BrowserPageInfo[]; selected?: string }>()
  // 每个请求的等待上限不同：tracker 的上限取最长时限，较短的由各请求的 AbortSignal.timeout 结束。
  const calls = createRequestTracker<BrowserCallAnswer>({ timeoutMs: 2 ** 31 - 1 })
  control.onMessage((message) => {
    if (message.type === 'browser.pages') {
      mirror.set(message.sessionId, { pages: message.pages, ...(message.selected ? { selected: message.selected } : {}) })
    } else if (message.type === 'browser.call.result') {
      if (message.ok)
        calls.resolve(message.requestId, {
          value: message.value,
          ...(message.images ? { images: message.images } : {}),
          ...(message.dialogs ? { dialogs: message.dialogs } : {}),
        })
      else if (message.error.code === 'site-changed')
        calls.reject(message.requestId, new BrowserSiteChangedError(message.error.message, message.error.site ?? null))
      else calls.reject(message.requestId, new Error(message.error.message))
    }
  })
  control.onDisconnect(() => calls.rejectAll(new Error('The app window is closed, so the built-in browser is unavailable.')))
  return {
    pages: (sessionId) => mirror.get(sessionId) ?? { pages: [] },
    activity(request) {
      void control.send({ type: 'browser.activity', ...request }).catch(() => undefined)
    },
    async call(request, signal) {
      const started = Date.now()
      const wait = AbortSignal.timeout(request.deadlineMs + CALL_GRACE_MS)
      let requestId = 0
      try {
        const answer = await calls.request(
          (id) => {
            requestId = id
            void control.send({ type: 'browser.call', requestId: id, ...request })
          },
          { signal: signal ? AbortSignal.any([signal, wait]) : wait },
        )
        log.info('browser call', { sessionId: request.sessionId, callId: request.callId, fn: request.fn, pageId: request.pageId, ms: Date.now() - started })
        return answer
      } catch (error) {
        // 中止（脚本超时、Run 中断）或放弃等待：告诉 main 不再继续这个请求。
        if (requestId > 0 && (signal?.aborted || wait.aborted)) void control.send({ type: 'browser.call.cancel', requestId }).catch(() => undefined)
        log.warn('browser call failed', { sessionId: request.sessionId, callId: request.callId, fn: request.fn, message: (error as Error).message })
        if (wait.aborted && !signal?.aborted) throw new Error(`${request.fn}: the browser did not answer in time`)
        throw error
      }
    },
  }
}

export interface BrowserSessions {
  /** Session 树被永久删除后调用（SessionLifecycle.forget，含子 Session）。 */
  forget(sessionIds: string[]): void
}

/** 只在 IPC 模式下有对端；独立运行（无界面）时没有 main，也没有网页。 */
export function serveBrowserSessions(options: { control: ControlChannel; exists: (sessionId: string) => Promise<boolean> }): BrowserSessions {
  const { control, exists } = options
  if (control.mode !== 'ipc') return { forget: () => {} }
  control.onMessage((message) => {
    if (message.type !== 'browser.sessions-exist') return
    void (async () => {
      const found = await Promise.all(message.sessionIds.map(exists))
      const missing = message.sessionIds.filter((_id, index) => !found[index])
      log.info('browser sessions reconciled', { checked: message.sessionIds.length, missing: missing.length })
      await control.send({ type: 'browser.sessions-exist.result', requestId: message.requestId, missing })
    })().catch((error: unknown) => log.error('browser sessions reconcile failed', { message: String(error) }))
  })
  return {
    forget(sessionIds) {
      void control.send({ type: 'browser.sessions-deleted', sessionIds }).catch(() => undefined)
    },
  }
}
