import { getLogger } from '@coko/logging'
import type { ControlChannel } from '../control/channel.ts'

// 内置浏览器在 Sidecar 一侧的控制通道接口。网页列表的权威数据在 main（apps/desktop/src/main/browser/pages.ts）；
// 这里只告诉 main 哪些 Session 已被永久删除，并回答 main 的启动对账。
const log = getLogger(['adapters', 'browser'])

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
