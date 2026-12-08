import { getLogger } from '@coko/logging'
import { createRequestTracker, type SidecarToMainMessage } from '@coko/protocol'
import { ipcMain, session, webContents, type IpcMainInvokeEvent, type WebContents } from 'electron'
import { IPC, type BrowserPageView } from '../../shared/bridge.ts'
import { BROWSER_PARTITION } from '../../shared/browser-address.ts'
import type { SidecarControlChannel } from '../control-channel.ts'
import { handleDialogs } from '../browser-guest.ts'
import type { BrowserPages } from './pages.ts'

// 网页列表与渲染层网页容器之间的主进程一侧：renderer 的读取、新建、关闭、加载与认领（IPC），列表变化的推送，网页容器的地址与标题回写，
// Sidecar 的 Session 删除通知与启动对账。渲染层为每个已加载的网页挂载一个 <webview>，附着后经 claim 交给这里绑定，再由这里加载网页记录的网址。
const log = getLogger(['main', 'browser'])
/** 日志只记到路径为止：查询串与片段可能带令牌。 */
const withoutQuery = (url: string) => url.split(/[?#]/, 1)[0]!.slice(0, 200)
/** 附着之后没有被认领的网页容器在这么久后关闭（设计的限额表）。 */
const UNCLAIMED_MS = 10_000
const RECONCILE_TIMEOUT_MS = 10_000
/** 认领时等待对话框接管就绪的上限；超时照常加载，只是首个网页的 prompt 内容可能报告不出来。 */
const DIALOGS_READY_MS = 2_000

export interface BrowserSurface {
  /** web-contents-created 中类型为 webview 的容器：登记为未认领。 */
  trackGuest(guest: WebContents): void
  /** 已认领的容器请求开新窗口（已过地址规则）：在同一 Session 新建网页并加载该网址（BR-16）。 */
  openWindow(opener: WebContents, url: string): void
  /** Sidecar 每次就绪后调用：询问列表里的 Session 是否仍存在，删掉不存在的。 */
  reconcile(): void
}

export function serveBrowserSurface(options: {
  pages: BrowserPages
  /** 网页列表读入之后完成（启动时在日志就绪后读一次）；IPC 处理先等它。 */
  ready: Promise<void>
  /** 校验 IPC 来自主窗口的主框架，返回主窗口的 webContents；不是时抛错。 */
  assertMainFrame: (event: IpcMainInvokeEvent) => { webContents: WebContents }
  /** 主窗口的 webContents（推送用）；窗口已关闭时为 undefined。 */
  mainContents: () => WebContents | undefined
  channel: SidecarControlChannel
}): BrowserSurface {
  const { pages, channel } = options
  const unclaimed = new Map<number, ReturnType<typeof setTimeout>>()
  /** 网页 → 认领的容器；容器销毁时移除。 */
  const containers = new Map<string, WebContents>()
  const owners = new Map<number, { sessionId: string; pageId: string }>()
  const keyOf = (sessionId: string, pageId: string) => `${sessionId}\n${pageId}`

  pages.onChange((sessionId) => {
    const contents = options.mainContents()
    if (contents && !contents.isDestroyed()) contents.send(IPC.browserPages, sessionId, pages.list(sessionId) satisfies readonly BrowserPageView[])
  })

  const sessionIdOf = (value: unknown) => {
    if (typeof value !== 'string' || value === '' || value.length > 200) throw new Error('Invalid session id')
    return value
  }
  const pageIdOf = (value: unknown) => {
    if (typeof value !== 'string' || !/^[1-9][0-9]{0,15}$/.test(value)) throw new Error('Invalid page id')
    return value
  }

  ipcMain.handle(IPC.listBrowserPages, async (event) => {
    options.assertMainFrame(event)
    await options.ready
    return Object.fromEntries(pages.sessionIds().map((id) => [id, pages.list(id)]))
  })
  ipcMain.handle(IPC.createBrowserPage, async (event, sessionId: unknown) => {
    options.assertMainFrame(event)
    await options.ready
    const page = pages.create(sessionIdOf(sessionId))
    log.info('browser page created', { sessionId, pageId: page.id, by: 'user' })
    return page
  })
  ipcMain.handle(IPC.closeBrowserPage, async (event, sessionId: unknown, pageId: unknown) => {
    options.assertMainFrame(event)
    await options.ready
    const [session, page] = [sessionIdOf(sessionId), pageIdOf(pageId)]
    // 容器随渲染层卸载 <webview> 销毁；记录删除后推送的列表里不再有它。
    if (pages.close(session, page)) log.info('browser page closed', { sessionId: session, pageId: page })
  })
  ipcMain.handle(IPC.activateBrowserPage, async (event, sessionId: unknown, pageId: unknown) => {
    options.assertMainFrame(event)
    await options.ready
    pages.activate(sessionIdOf(sessionId), pageIdOf(pageId))
  })
  ipcMain.handle(IPC.claimBrowserPage, async (event, sessionId: unknown, pageId: unknown, webContentsId: unknown) => {
    const host = options.assertMainFrame(event).webContents
    await options.ready
    return claim(host, sessionIdOf(sessionId), pageIdOf(pageId), webContentsId)
  })

  /** 认领校验全部满足才绑定：容器是主窗口刚附着、尚未认领的内置浏览器容器；网页存在、已加载、还没有容器。 */
  async function claim(host: WebContents, sessionId: string, pageId: string, webContentsId: unknown): Promise<boolean> {
    const guest = typeof webContentsId === 'number' ? webContents.fromId(webContentsId) : undefined
    const page = pages.get(sessionId, pageId)
    const reason = !guest
      ? 'no-contents'
      : guest.getType() !== 'webview' || guest.hostWebContents !== host || guest.session !== session.fromPartition(BROWSER_PARTITION)
        ? 'not-browser-webview'
        : !unclaimed.has(guest.id)
          ? 'not-unclaimed'
          : !page || !page.loaded
            ? 'no-page'
            : containers.has(keyOf(sessionId, pageId))
              ? 'already-claimed'
              : undefined
    if (reason !== undefined || !guest || !page) {
      log.warn('webview claim rejected', { sessionId, pageId, webContentsId, reason })
      return false
    }
    clearTimeout(unclaimed.get(guest.id))
    unclaimed.delete(guest.id)
    const key = keyOf(sessionId, pageId)
    containers.set(key, guest)
    owners.set(guest.id, { sessionId, pageId })
    // 认领前容器停在的空白页不记为网页的网址：新开的网页在用户输入网址之前没有网址。
    const record = (fields: { url?: string; title?: string }) => fields.url !== 'about:blank' && pages.update(sessionId, pageId, fields)
    guest.on('did-navigate', (_event, url) => {
      // 认领前的空白页不留在历史里：第一个网页的“后退”不可用。
      if (url !== 'about:blank' && guest.navigationHistory.length() === 2 && guest.navigationHistory.getEntryAtIndex(0)?.url === 'about:blank')
        guest.navigationHistory.clear()
      record({ url })
    })
    guest.on('did-navigate-in-page', (_event, url, isMainFrame) => isMainFrame && record({ url }))
    guest.on('page-title-updated', (_event, title) => record({ title }))
    guest.once('destroyed', () => {
      if (containers.get(key) === guest) containers.delete(key)
      owners.delete(guest.id)
    })
    // 调试会话在认领时附着、常驻到网页销毁（设计 D3）；先于加载，首个网页的对话框也经它接受。
    await Promise.race([handleDialogs(guest), new Promise((resolve) => setTimeout(resolve, DIALOGS_READY_MS))])
    const url = pages.get(sessionId, pageId)?.url ?? ''
    if (guest.isDestroyed()) return false
    log.info('webview claimed', { sessionId, pageId, webContentsId: guest.id, url: withoutQuery(url) })
    if (url !== '') void guest.loadURL(url).catch(() => {})
    return true
  }

  // 启动对账：requestId 对应的回答由 onMessage 交付。
  const reconciles = createRequestTracker<string[]>({ timeoutMs: RECONCILE_TIMEOUT_MS })
  const forget = (sessionIds: readonly string[], why: string) => {
    const removed = pages.forget(sessionIds)
    for (const id of removed) for (const [key, guest] of containers) if (key.startsWith(`${id}\n`) && !guest.isDestroyed()) guest.close()
    if (removed.length > 0) log.info('browser sessions forgotten', { sessionIds: removed, why })
  }
  channel.onMessage((message: SidecarToMainMessage) => {
    if (message.type === 'browser.sessions-deleted') forget(message.sessionIds, 'deleted')
    else if (message.type === 'browser.sessions-exist.result') reconciles.resolve(message.requestId, message.missing)
  })
  channel.onUnavailable(() => reconciles.rejectAll(new Error('Sidecar unavailable')))

  return {
    trackGuest(guest) {
      unclaimed.set(
        guest.id,
        setTimeout(() => {
          unclaimed.delete(guest.id)
          if (guest.isDestroyed()) return
          log.warn('webview unclaimed', { webContentsId: guest.id })
          guest.close()
        }, UNCLAIMED_MS),
      )
      guest.once('destroyed', () => {
        clearTimeout(unclaimed.get(guest.id))
        unclaimed.delete(guest.id)
      })
    },
    openWindow(opener, url) {
      const owner = owners.get(opener.id)
      if (!owner) return void log.warn('page window from unclaimed webview', { webContentsId: opener.id })
      const page = pages.create(owner.sessionId, url)
      log.info('browser page created', { sessionId: owner.sessionId, pageId: page.id, by: 'window-open', url: withoutQuery(url) })
    },
    reconcile() {
      const sessionIds = pages.sessionIds()
      if (sessionIds.length === 0 || !channel.isReady()) return
      reconciles
        .request((requestId) => channel.send({ type: 'browser.sessions-exist', requestId, sessionIds }))
        .then((missing) => forget(missing, 'missing'))
        .catch((error: Error) => log.warn('browser sessions reconcile failed', { message: error.message }))
    },
  }
}
