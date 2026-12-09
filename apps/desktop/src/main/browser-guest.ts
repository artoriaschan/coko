import { getLogger } from '@coko/logging'
import { browserSite, type BrowserDialog } from '@coko/protocol'
import { session, webContents, type WebContents } from 'electron'
import { IPC, type BrowserBlockedKind } from '../shared/bridge.ts'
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
    // 容器只加载经认领（main/browser/surface.ts）之后由主进程给出的网址；未认领的容器停在空白页，10 秒后关闭。
    params.src = 'about:blank'
    // 后台 Session 的网页照常运行：计时器、动画帧不因不可见而节流。
    webPreferences.backgroundThrottling = false
    // Electron 自己的对话框（原生消息框）一律不弹；对话框由 handleDialogs 经调试会话接受。
    webPreferences.disableDialogs = true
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
  guest.hostWebContents?.send(IPC.browserBlocked, guest.id, 'address' satisfies BrowserBlockedKind)
}

/** 按网页容器记录的对话框（均已自动接受），供 Agent 的函数回执取用；容器销毁时丢弃。 */
const dialogs = new Map<number, BrowserDialog[]>()
/** 每个网页的对话框缓冲上限，超出时丢最早的。 */
const MAX_DIALOGS = 50

/** 取出并清空这个网页容器记录的对话框。 */
export function takePageDialogs(webContentsId: number): BrowserDialog[] {
  const taken = dialogs.get(webContentsId) ?? []
  dialogs.delete(webContentsId)
  return taken
}

function recordDialog(guest: WebContents, dialog: BrowserDialog): void {
  // 对话框的内容来自网页，不进日志。
  log.info('page dialog accepted', { webContentsId: guest.id, type: dialog.type })
  const list = [...(dialogs.get(guest.id) ?? []), dialog].slice(-MAX_DIALOGS)
  dialogs.set(guest.id, list)
}

/** 网页的一条 console 输出（level 为 Electron 的 debug / info / warning / error）。 */
export interface PageConsoleMessage {
  level: string
  text: string
}
/** 按网页容器缓冲的 console 输出（1000 条或 256 KB，单条 4 KB，超出时丢最早的），供 page.console() 取用；容器销毁时丢弃。 */
const consoles = new Map<number, { entries: PageConsoleMessage[]; bytes: number }>()
const MAX_CONSOLE_ENTRIES = 1000
const MAX_CONSOLE_BYTES = 256 * 1024
const MAX_CONSOLE_TEXT = 4 * 1024

/** 取出并清空这个网页容器缓冲的 console 输出。 */
export function takePageConsole(webContentsId: number): PageConsoleMessage[] {
  const taken = consoles.get(webContentsId)?.entries ?? []
  consoles.delete(webContentsId)
  return taken
}

function recordConsole(id: number, level: string, message: string): void {
  const text = message.length > MAX_CONSOLE_TEXT ? `${message.slice(0, MAX_CONSOLE_TEXT)}…` : message
  const buffer = consoles.get(id) ?? { entries: [], bytes: 0 }
  buffer.entries.push({ level, text })
  buffer.bytes += text.length
  while (buffer.entries.length > MAX_CONSOLE_ENTRIES || buffer.bytes > MAX_CONSOLE_BYTES) buffer.bytes -= buffer.entries.shift()!.text.length
  consoles.set(id, buffer)
}

/**
 * 页面主世界里 prompt 的替身：Electron 让 prompt 直接抛错，这里改为取默认值，并经调试会话的绑定报告内容。替身在文档的任何脚本之前运行，
 * 把绑定收进闭包后从全局遮住：页面脚本拿不到绑定，不能绕过 prompt 往 Agent 的回执里写对话框（页面自己调用 prompt 报告的是真实的对话框）。
 * 绑定已被收走时（重新附着后再次登记的替身在新文档里第二次运行）保留已有的替身。
 */
const PROMPT_BINDING = '__cokoPrompt'
const PROMPT_OVERRIDE = `(() => {
  const report = globalThis.${PROMPT_BINDING};
  if (typeof report !== 'function') return;
  // 删掉之后调试会话还会再装一次绑定（实测）：改为不可配置、读出 undefined 的访问器，再装不进去。
  Object.defineProperty(globalThis, '${PROMPT_BINDING}', { get: () => undefined, set: () => {}, configurable: false });
  window.prompt = function prompt(message = '', defaultValue = '') { report(JSON.stringify([String(message), String(defaultValue)])); return String(defaultValue) };
})()`

/**
 * 经网页容器的调试会话接管 JS 对话框（容器被认领时调用，之后常驻附着到网页销毁）：alert、confirm、离开确认一律接受，prompt 取默认值，内容记入 dialogs。
 * 同源子框架共用主框架的替身；跨站子框架的 prompt 不受 Electron 的限制，以默认值接受。
 * 认领发生在容器的初始空白页加载之后（已有网页进程），返回的 Promise 在三条命令都有应答后完成；调用方等它再加载网页，
 * 否则首个网页可能早于 Runtime.addBinding 生效，prompt 的内容报告不出来。
 */
export function handleDialogs(guest: WebContents): Promise<void> {
  const cdp = guest.debugger
  try {
    // 分离后由页面感知的调试会话再次调用（main/browser/debug-session.ts）：已附着时不重复附着。
    if (!cdp.isAttached()) cdp.attach('1.3')
  } catch (error) {
    log.warn('page dialog handling unavailable', { webContentsId: guest.id, message: (error as Error).message })
    return Promise.resolve()
  }
  if (!listening.has(guest)) {
    listening.add(guest)
    listenDialogs(guest)
  }
  const commands = [
    ['Page.enable', {}],
    // 已有网页进程时附着（认领之后），不开 Runtime 域就收不到 Runtime.bindingCalled（实测）。
    ['Runtime.enable', {}],
    ['Runtime.addBinding', { name: PROMPT_BINDING }],
    ['Page.addScriptToEvaluateOnNewDocument', { source: PROMPT_OVERRIDE, runImmediately: true }],
  ] as const
  return Promise.all(
    commands.map(([method, params]) =>
      cdp.sendCommand(method, params).catch((error: Error) => {
        log.warn('page dialog handling unavailable', { webContentsId: guest.id, method, message: error.message })
      }),
    ),
  ).then(() => undefined)
}

/** 已登记对话框与分离事件的网页容器：重新附着时事件监听保留，不重复登记。 */
const listening = new WeakSet<WebContents>()

function listenDialogs(guest: WebContents): void {
  const cdp = guest.debugger
  cdp.on('detach', (_event, reason) => log.info('debugger detached', { webContentsId: guest.id, reason }))
  cdp.on('message', (_event, method, params) => {
    if (method === 'Page.javascriptDialogOpening') {
      recordDialog(guest, { type: params.type, message: params.message, ...(params.type === 'prompt' ? { defaultPrompt: params.defaultPrompt } : {}) })
      cdp.sendCommand('Page.handleJavaScriptDialog', { accept: true, promptText: params.defaultPrompt }).catch((error: Error) => {
        log.warn('page dialog handling failed', { webContentsId: guest.id, message: error.message })
      })
    } else if (method === 'Runtime.bindingCalled' && params.name === PROMPT_BINDING) {
      // 内容来自网页（prompt 的参数），不可信：不是替身发出的两项字符串时按原文记录。
      let payload: unknown
      try {
        payload = JSON.parse(params.payload)
      } catch {
        /* 不是 JSON，按原文记录。 */
      }
      const [message, defaultPrompt] = Array.isArray(payload) ? payload.map(String) : [String(params.payload), '']
      recordDialog(guest, { type: 'prompt', message: message ?? '', defaultPrompt: defaultPrompt ?? '' })
    }
  })
}

/**
 * 网页容器自身：页面发起的主框架跳转在 will-navigate 按地址规则拦下；新窗口不创建，放行的目标交给 openWindow 在同一 Session 新开网页；
 * HTTP 认证不应答（Electron 默认取消，页面显示服务器的 401 内容）；离开确认不拦住导航；JS 对话框由认领时附着的 handleDialogs 接受。
 * 地址栏的导航与重定向、子框架、脚本请求不经过 will-navigate，由 guardBrowserRequests 在请求层拦截。
 * file: 由 Chromium 在网页进程里直接拒绝，不到达这里。
 */
export function hardenBrowserGuest(contents: WebContents, sidecarPort: () => number | undefined, openWindow: (opener: WebContents, url: string) => void): void {
  // 新窗口一律不创建；目标是 http(s) 且不指向 Sidecar 端口时，在同一 Session 新开网页，否则提示被拦截。
  contents.setWindowOpenHandler(({ url, disposition }) => {
    if (isBlockedUrl(url, sidecarPort())) reportBlocked(contents, url)
    else {
      log.info('page window opened as tab', { webContentsId: contents.id, disposition, url: withoutQuery(url) })
      openWindow(contents, url)
    }
    return { action: 'deny' }
  })
  contents.on('will-navigate', (event, url) => {
    if (!isBlockedUrl(url, sidecarPort())) return
    event.preventDefault()
    reportBlocked(contents, url)
  })
  contents.on('login', (_event, details) => log.info('page http auth refused', { webContentsId: contents.id, url: withoutQuery(details.url) }))
  contents.on('will-prevent-unload', (event) => event.preventDefault())
  // page.console() 的缓冲：不依赖调试会话。
  contents.on('console-message', (event) => recordConsole(contents.id, event.level, event.message))
  contents.once('destroyed', () => {
    dialogs.delete(contents.id)
    consoles.delete(contents.id)
  })
}

/** 内置浏览器分区：站点权限请求与权限查询一律拒绝；下载一律取消，并通知发起下载的网页所在的浏览器页提示。 */
export function refuseBrowserFeatures(): void {
  const browser = session.fromPartition(BROWSER_PARTITION)
  browser.setPermissionRequestHandler((contents, permission, callback) => {
    log.info('page permission denied', { webContentsId: contents.id, permission })
    callback(false)
  })
  browser.setPermissionCheckHandler(() => false)
  browser.on('will-download', (event, item, contents) => {
    event.preventDefault()
    log.info('page download blocked', { webContentsId: contents.id, url: withoutQuery(item.getURL()) })
    contents.hostWebContents?.send(IPC.browserBlocked, contents.id, 'download' satisfies BrowserBlockedKind)
  })
}

/**
 * 设置 → 浏览器 → 清除浏览数据：清除内置浏览器分区的 cookie、站点存储与缓存，之后重新加载该分区的全部网页容器。
 * 任一步失败返回 false（可能已部分清除，用户可以重试）；无论成败都重新加载，让网页反映清除后的实际状态。
 */
export async function clearBrowsingData(): Promise<boolean> {
  const partition = session.fromPartition(BROWSER_PARTITION)
  const results = await Promise.allSettled([partition.clearStorageData(), partition.clearCache()])
  const failed = results.filter((result): result is PromiseRejectedResult => result.status === 'rejected')
  const guests = webContents.getAllWebContents().filter((contents) => contents.getType() === 'webview' && contents.session === partition)
  for (const guest of guests) guest.reload()
  if (failed.length > 0) {
    log.error('browsing data clear failed', { errors: failed.map((result) => String(result.reason)), reloaded: guests.length })
    return false
  }
  log.info('browsing data cleared', { reloaded: guests.length })
  return true
}

/**
 * 内置浏览器分区的全部请求（页面看到 ERR_BLOCKED_BY_CLIENT）：
 * - http(s) 与 WebSocket 指向 Sidecar 监听的端口时取消；
 * - 顶层网页没有站点（空白页、加载失败页）时，子框架的请求取消：没有站点的网页上的函数不经站点许可，若能嵌入其他站点的 iframe，
 *   截图等函数就能不经询问看到那个站点带登录态的内容。
 */
export function guardBrowserRequests(sidecarPort: () => number | undefined): void {
  session.fromPartition(BROWSER_PARTITION).webRequest.onBeforeRequest((details, callback) => {
    const guest = details.webContentsId !== undefined ? webContents.fromId(details.webContentsId) : undefined
    if (/^(?:https?|wss?):/i.test(details.url) && isBlockedUrl(details.url.replace(/^ws/i, 'http'), sidecarPort())) {
      log.warn('request to sidecar port blocked', { resourceType: details.resourceType, url: withoutQuery(details.url) })
      if (guest && details.resourceType === 'mainFrame') reportBlocked(guest, details.url)
      return callback({ cancel: true })
    }
    if (details.resourceType === 'subFrame' && guest && !guest.isDestroyed() && browserSite(guest.getURL()) === null) {
      log.warn('subframe on page without site blocked', { webContentsId: guest.id, url: withoutQuery(details.url) })
      return callback({ cancel: true })
    }
    callback({ cancel: false })
  })
}
