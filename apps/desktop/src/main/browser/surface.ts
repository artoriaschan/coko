import { getLogger } from '@coko/logging'
import {
  BROWSER_PAGE_ID_PATTERN,
  BROWSER_WINDOW_CLOSED_TEXT,
  browserSite,
  createRequestTracker,
  type SidecarBrowserCall,
  type SidecarToMainMessage,
} from '@coko/protocol'
import { ipcMain, session, webContents, type IpcMainInvokeEvent, type WebContents, type WebFrameMain } from 'electron'
import { browserPageKey, IPC, type BrowserPageRef, type BrowserPageView } from '../../shared/bridge.ts'
import { BROWSER_PARTITION } from '../../shared/browser-address.ts'
import type { SidecarControlChannel } from '../control-channel.ts'
import { handleDialogs, takePageConsole, takePageDialogs } from '../browser-guest.ts'
import { guestDebugSession } from './debug-session.ts'
import { BrowserCallError, createBrowserExecutor, type PageHost } from './executor.ts'
import { FOCUSED_TYPE_JS } from './perception/ax.ts'
import type { BrowserPages } from './pages.ts'

// 网页列表与渲染层网页容器之间的主进程一侧：renderer 的读取、新建、关闭、加载与认领（IPC），列表变化的推送，网页容器的地址与标题回写，
// Sidecar 的 Session 删除通知与启动对账。渲染层为每个已加载的网页挂载一个 <webview>，附着后经 claim 交给这里绑定，再由这里加载网页记录的网址。
const log = getLogger(['main', 'browser'])
/** 日志只记到路径为止：查询串与片段可能带令牌。 */
const withoutQuery = (url: string) => url.split(/[?#]/, 1)[0]!.slice(0, 200)
/** 附着之后没有被认领的网页容器在这么久后关闭。 */
const UNCLAIMED_MS = 10_000
const RECONCILE_TIMEOUT_MS = 10_000
/** 认领时等待对话框接管就绪的上限；超时照常加载，只是首个网页的 prompt 内容可能报告不出来。 */
const DIALOGS_READY_MS = 2_000
/** browser 工具等待网页容器被认领的上限。 */
const CONTAINER_MS = 10_000
/** 截图的长边上限与 JPEG 质量。 */
const SCREENSHOT_LONG_EDGE = 1568
const SCREENSHOT_QUALITY = 80

export interface BrowserSurface {
  /** web-contents-created 中类型为 webview 的容器：登记为未认领。 */
  trackGuest(guest: WebContents): void
  /** 已认领的容器请求开新窗口（已过地址规则）：在同一 Session 新建网页并加载该网址。 */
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
  /** Sidecar 当前监听的端口（地址规则拒绝指向它的网址）。 */
  sidecarPort: () => number | undefined
}): BrowserSurface {
  const { pages, channel } = options
  const unclaimed = new Map<number, ReturnType<typeof setTimeout>>()
  /** 网页 → 认领的容器；容器销毁时移除。 */
  const containers = new Map<string, WebContents>()
  const owners = new Map<number, { sessionId: string; pageId: string }>()

  pages.onChange((sessionId) => {
    const contents = options.mainContents()
    if (contents && !contents.isDestroyed()) contents.send(IPC.browserPages, sessionId, pages.list(sessionId) satisfies readonly BrowserPageView[])
  })

  /** 每个 Session 右栏当前选中的网页（渲染层上报，内存态）：browser 工具的 page 在 Agent 还没操作过网页时指向它。 */
  const selected = new Map<string, string>()
  /** 把某个 Session 的网页镜像推给 Sidecar（browser 工具读站点、标题与选中项）。 */
  const pushPages = (sessionId: string) => {
    if (!channel.isReady()) return
    const list = pages.list(sessionId)
    const chosen = selected.get(sessionId)
    channel.send({
      type: 'browser.pages',
      sessionId,
      pages: list.map((page) => ({ pageId: page.id, url: page.url, site: browserSite(page.url), title: page.title })),
      ...(chosen !== undefined && list.some((page) => page.id === chosen) ? { selected: chosen } : {}),
    })
  }
  pages.onChange(pushPages)

  const sessionIdOf = (value: unknown) => {
    if (typeof value !== 'string' || value === '' || value.length > 200) throw new Error('Invalid session id')
    return value
  }
  const pageIdOf = (value: unknown) => {
    if (typeof value !== 'string' || !new RegExp(BROWSER_PAGE_ID_PATTERN).test(value)) throw new Error('Invalid page id')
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
  ipcMain.handle(IPC.selectBrowserPage, async (event, sessionId: unknown, pageId: unknown) => {
    options.assertMainFrame(event)
    await options.ready
    const session = sessionIdOf(sessionId)
    const page = pageId === null ? undefined : pageIdOf(pageId)
    if (selected.get(session) === page) return
    if (page === undefined) selected.delete(session)
    else selected.set(session, page)
    pushPages(session)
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
            : containers.has(browserPageKey(sessionId, pageId))
              ? 'already-claimed'
              : undefined
    if (reason !== undefined || !guest || !page) {
      log.warn('webview claim rejected', { sessionId, pageId, webContentsId, reason })
      return false
    }
    clearTimeout(unclaimed.get(guest.id))
    unclaimed.delete(guest.id)
    const key = browserPageKey(sessionId, pageId)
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
    // 调试会话在认领时附着、常驻到网页销毁，以便所有网页的 JS 对话框都被自动接受；先于加载，首个网页的对话框也经它接受。
    await Promise.race([handleDialogs(guest), new Promise((resolve) => setTimeout(resolve, DIALOGS_READY_MS))])
    const url = pages.get(sessionId, pageId)?.url ?? ''
    if (guest.isDestroyed()) return false
    log.info('webview claimed', { sessionId, pageId, webContentsId: guest.id, url: withoutQuery(url) })
    if (url !== '') void guest.loadURL(url).catch(() => {})
    for (const resolve of waiters.get(key) ?? []) resolve(guest)
    waiters.delete(key)
    return true
  }

  /** 等待浏览器请求的网页容器被认领（claim 完成后交付）。 */
  const waiters = new Map<string, Set<(guest: WebContents) => void>>()
  /** browser 工具要操作的网页的容器：未加载的网页先标为已加载，渲染层挂载容器并认领，至多等 CONTAINER_MS。 */
  async function host(sessionId: string, pageId: string, signal: AbortSignal): Promise<PageHost> {
    const key = browserPageKey(sessionId, pageId)
    const ready = containers.get(key)
    const guest =
      ready && !ready.isDestroyed()
        ? ready
        : await new Promise<WebContents>((resolve, reject) => {
            const main = options.mainContents()
            if (!main) return reject(new BrowserCallError('window-closed', BROWSER_WINDOW_CLOSED_TEXT))
            const set = waiters.get(key) ?? new Set()
            waiters.set(key, set)
            const done = () => {
              clearTimeout(timer)
              set.delete(deliver)
              signal.removeEventListener('abort', onAbort)
              main.off('destroyed', onClosed)
            }
            const deliver = (guest: WebContents) => {
              done()
              resolve(guest)
            }
            const fail = (error: Error) => {
              done()
              reject(error)
            }
            const onAbort = () => fail(new BrowserCallError('internal', 'Cancelled'))
            const onClosed = () => fail(new BrowserCallError('window-closed', BROWSER_WINDOW_CLOSED_TEXT))
            const timer = setTimeout(() => fail(new BrowserCallError('container-timeout', 'The page did not become ready in time.')), CONTAINER_MS)
            set.add(deliver)
            signal.addEventListener('abort', onAbort, { once: true })
            main.once('destroyed', onClosed)
            pages.activate(sessionId, pageId)
          })
    return {
      debug: guestDebugSession(guest),
      takeDialogs: () => takePageDialogs(guest.id),
      takeConsole: () => takePageConsole(guest.id),
      async capture() {
        // 网页零尺寸或不在视口时 capturePage 不返回（实测），上限由执行端给出。缩放后只留 1x 的一份位图，尺寸与 JPEG 一致。
        const image = await guest.capturePage()
        const { width, height } = image.getSize()
        const scale = Math.min(1, SCREENSHOT_LONG_EDGE / Math.max(width, height, 1))
        const scaled = image.resize({ width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), quality: 'good' })
        const size = scaled.getSize()
        return { data: scaled.toJPEG(SCREENSHOT_QUALITY).toString('base64'), width: size.width, height: size.height }
      },
      otherFrameHosts() {
        const top = browserSite(guest.mainFrame.url)
        // 只列父框架与顶层网页同主机名（或没有主机名）的 iframe：主机名不同的框架内部嵌套的框架不再列出。
        const sameHost = (frame: WebFrameMain | null): boolean => {
          if (!frame || frame === guest.mainFrame) return true
          const site = browserSite(frame.url)
          return (site === null || site === top) && sameHost(frame.parent)
        }
        return guest.mainFrame.framesInSubtree.flatMap((frame) => {
          const site = browserSite(frame.url)
          return frame !== guest.mainFrame && site !== null && site !== top && sameHost(frame.parent) ? [site] : []
        })
      },
      async focusedInputType() {
        // 跨站 iframe 在另一个渲染进程，网页的调试会话读不到其中的焦点；在网页真正获得焦点的框架里读。
        const frame = guest.focusedFrame ?? guest.mainFrame
        const type = String((await frame.executeJavaScript(FOCUSED_TYPE_JS)) ?? '')
        if (type !== 'frame') return type
        // 焦点停在跨源 iframe 元素上而 focusedFrame 尚未更新（点击之后的短暂间隔）：任何一个子框架的焦点是密码框都按密码框处理。
        const others = guest.mainFrame.framesInSubtree.filter((candidate) => candidate !== frame)
        const types = await Promise.all(others.map((candidate) => candidate.executeJavaScript(FOCUSED_TYPE_JS).catch(() => '')))
        return types.includes('password') ? 'password' : ''
      },
      get url() {
        return guest.getURL()
      },
      get title() {
        return guest.getTitle()
      },
      async load(url, timeoutMs) {
        let timer: ReturnType<typeof setTimeout> | undefined
        const loading = new Promise<{ loading: true }>((resolve) => (timer = setTimeout(() => resolve({ loading: true }), timeoutMs)))
        const finished = guest.loadURL(url).then(
          () => ({}),
          (error: Error & { code?: string }) => ({ error: error.code ?? error.message }),
        )
        try {
          return await Promise.race([finished, loading])
        } finally {
          clearTimeout(timer)
        }
      },
    }
  }
  /** 进行中的外层 browser 调用（browser.activity）与其中收到过请求的网页：这些网页的工具栏显示 Agent 操作提示。 */
  const activeCalls = new Map<string, { sessionId: string; pages: Set<string> }>()
  const pushActive = () => {
    const contents = options.mainContents()
    if (!contents || contents.isDestroyed()) return
    const seen = new Set<string>()
    const refs: BrowserPageRef[] = []
    for (const call of activeCalls.values())
      for (const pageId of call.pages)
        if (!seen.has(browserPageKey(call.sessionId, pageId))) {
          seen.add(browserPageKey(call.sessionId, pageId))
          refs.push({ sessionId: call.sessionId, pageId })
        }
    contents.send(IPC.browserAgentActive, refs)
  }
  /** 请求即将作用于某个网页：记进进行中调用的网页；Agent 在该 Session 第一次使用浏览器时请渲染层展开右栏。 */
  const onTarget = (call: SidecarBrowserCall, pageId: string) => {
    const active = activeCalls.get(call.callId)
    if (active && active.sessionId === call.sessionId && !active.pages.has(pageId)) {
      active.pages.add(pageId)
      pushActive()
    }
    if (pages.markAgentUsed(call.sessionId)) {
      log.info('browser first agent use', { sessionId: call.sessionId, pageId })
      const contents = options.mainContents()
      if (contents && !contents.isDestroyed()) contents.send(IPC.browserReveal, call.sessionId, pageId)
    }
  }
  const executor = createBrowserExecutor({
    pages,
    host,
    onTarget,
    windowOpen: () => options.mainContents() !== undefined,
    sidecarPort: options.sidecarPort,
  })
  /** 进行中的浏览器请求，按 requestId；Sidecar 取消或通道断开时中止。 */
  const calls = new Map<number, AbortController>()

  // 启动对账：requestId 对应的回答由 onMessage 交付。
  const reconciles = createRequestTracker<string[]>({ timeoutMs: RECONCILE_TIMEOUT_MS })
  const forget = (sessionIds: readonly string[], why: string) => {
    const removed = pages.forget(sessionIds)
    for (const id of removed) for (const [key, guest] of containers) if (key.startsWith(browserPageKey(id, '')) && !guest.isDestroyed()) guest.close()
    if (removed.length > 0) log.info('browser sessions forgotten', { sessionIds: removed, why })
  }
  channel.onMessage((message: SidecarToMainMessage) => {
    if (message.type === 'browser.sessions-deleted') forget(message.sessionIds, 'deleted')
    else if (message.type === 'browser.sessions-exist.result') reconciles.resolve(message.requestId, message.missing)
    else if (message.type === 'browser.call.cancel') calls.get(message.requestId)?.abort()
    else if (message.type === 'browser.activity') {
      if (message.active) activeCalls.set(message.callId, { sessionId: message.sessionId, pages: new Set() })
      else if (activeCalls.delete(message.callId)) pushActive()
    } else if (message.type === 'browser.call') {
      const controller = new AbortController()
      calls.set(message.requestId, controller)
      void executor.run(message, controller.signal).then((outcome) => {
        calls.delete(message.requestId)
        // 被取消的请求不再回答（Sidecar 已放弃等待）。
        if (controller.signal.aborted || !channel.isReady()) return
        channel.send({ type: 'browser.call.result', requestId: message.requestId, ...outcome })
      })
    }
  })
  channel.onUnavailable(() => {
    reconciles.rejectAll(new Error('Sidecar unavailable'))
    for (const controller of calls.values()) controller.abort()
    calls.clear()
    // Sidecar 退出：进行中的调用不会再报告结束，提示一并清除。
    if (activeCalls.size > 0) {
      activeCalls.clear()
      pushActive()
    }
  })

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
      for (const id of sessionIds) pushPages(id)
      if (sessionIds.length === 0 || !channel.isReady()) return
      reconciles
        .request((requestId) => channel.send({ type: 'browser.sessions-exist', requestId, sessionIds }))
        .then((missing) => forget(missing, 'missing'))
        .catch((error: Error) => log.warn('browser sessions reconcile failed', { message: error.message }))
    },
  }
}
