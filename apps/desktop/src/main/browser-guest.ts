import { getLogger } from '@coko/logging'
import { session, webContents, type WebContents } from 'electron'
import { IPC } from '../shared/bridge.ts'
import { BROWSER_PARTITION, isBlockedUrl } from '../shared/browser-address.ts'

// 内置浏览器的网页容器（右栏浏览器页的 <webview>）在主进程一侧的收紧：附着时覆盖配置，导航与请求按地址规则拦截。
const log = getLogger(['main', 'browser'])
/** 日志只记到路径为止：查询串与片段可能带令牌。 */
const withoutQuery = (url: string) => url.split(/[?#]/, 1)[0]!.slice(0, 200)

/**
 * 主窗口附着 <webview> 时：只放行浏览器页创建的容器（固定使用内置浏览器分区），并强制覆盖其配置，
 * 不信任 renderer 传来的任何 webPreferences。
 */
export function guardWebviewAttach(contents: WebContents): void {
  contents.on('will-attach-webview', (event, webPreferences, params) => {
    if (params.partition !== BROWSER_PARTITION) {
      log.warn('webview attach rejected', { partition: params.partition })
      event.preventDefault()
      return
    }
    delete webPreferences.preload
    webPreferences.partition = BROWSER_PARTITION
    webPreferences.nodeIntegration = false
    webPreferences.nodeIntegrationInSubFrames = false
    webPreferences.nodeIntegrationInWorker = false
    webPreferences.contextIsolation = true
    webPreferences.sandbox = true
    webPreferences.webSecurity = true
    webPreferences.allowRunningInsecureContent = false
    webPreferences.webviewTag = false
  })
}

/** 告诉浏览器页这个容器的一次导航被拦下，由它显示提示；被取消的主框架请求不触发 did-fail-load，renderer 自己看不到。 */
function reportBlocked(guest: WebContents, url: string): void {
  log.info('page navigation blocked', { webContentsId: guest.id, url: withoutQuery(url) })
  guest.hostWebContents?.send(IPC.browserBlocked, guest.id)
}

/**
 * 网页容器自身：页面发起的主框架跳转在 will-navigate 按地址规则拦下；新窗口不创建，放行的目标交给浏览器页在同一 Session 新开网页 tab。
 * 地址栏的导航与重定向、子框架、脚本请求不经过 will-navigate，由 guardBrowserRequests 在请求层拦截。
 * file: 由 Chromium 在网页进程里直接拒绝，不到达这里。
 */
export function hardenBrowserGuest(contents: WebContents, sidecarPort: () => number | undefined): void {
  // BR-16：新窗口一律不创建；目标是 http(s) 且不指向 Sidecar 端口时，通知浏览器页新开 tab，否则提示被拦截。
  contents.setWindowOpenHandler(({ url, disposition }) => {
    if (isBlockedUrl(url, sidecarPort())) reportBlocked(contents, url)
    else {
      log.info('page window opened as tab', { webContentsId: contents.id, disposition, url: withoutQuery(url) })
      contents.hostWebContents?.send(IPC.browserOpenWindow, contents.id, url)
    }
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (!isBlockedUrl(url, sidecarPort())) return
    event.preventDefault()
    reportBlocked(contents, url)
  })
}

/** 内置浏览器分区的全部 http(s) 与 WebSocket 请求：指向 Sidecar 监听端口的本机地址一律取消（页面看到 ERR_BLOCKED_BY_CLIENT）。 */
export function guardBrowserRequests(sidecarPort: () => number | undefined): void {
  session.fromPartition(BROWSER_PARTITION).webRequest.onBeforeRequest((details, callback) => {
    const cancel = /^(?:https?|wss?):/i.test(details.url) && isBlockedUrl(details.url.replace(/^ws/i, 'http'), sidecarPort())
    if (cancel) {
      log.warn('request to sidecar port blocked', { resourceType: details.resourceType, url: withoutQuery(details.url) })
      const guest = details.resourceType === 'mainFrame' && details.webContentsId !== undefined ? webContents.fromId(details.webContentsId) : undefined
      if (guest) reportBlocked(guest, details.url)
    }
    callback({ cancel })
  })
}
