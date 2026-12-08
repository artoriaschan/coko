import { createStore } from 'zustand/vanilla'
import type { BrowserPageView, CokoBridge } from '../../../shared/bridge.ts'
import { createRendererLog } from '../../app/renderer-log.ts'
import { onRightPanelPagesClosed, revealPage, rightPanelLayoutStore, syncBrowserTabs } from '../right-panel/layout-store.ts'

// 渲染层一侧的内置浏览器网页：主进程网页列表（main/browser/pages.ts）的镜像、新建 / 关闭 / 加载的请求，以及已挂载的网页容器与可见网页的定位锚点。
// 网页的存在、网址与标题以主进程为准；右栏布局只保存 tab 的顺序与选中项，收到列表时经 syncBrowserTabs 对齐。

/** 浏览器页用到的网页容器能力：Electron `<webview>` 的子集，Browser Mode 中由替身实现。事件名与字段同 `<webview>`。 */
export interface WebPage extends EventTarget {
  loadURL(url: string): Promise<void>
  goBack(): void
  goForward(): void
  reload(): void
  stop(): void
  canGoBack(): boolean
  canGoForward(): boolean
  getURL(): string
  getTitle(): string
  getWebContentsId(): number
}

export type BrowserPagesHost = Pick<
  CokoBridge,
  | 'listBrowserPages'
  | 'createBrowserPage'
  | 'closeBrowserPage'
  | 'activateBrowserPage'
  | 'claimBrowserPage'
  | 'selectBrowserPage'
  | 'onBrowserPages'
  | 'onBrowserReveal'
  | 'onBrowserAgentActive'
>

/** ready：已收到主进程的完整列表；之前右栏不按列表过滤网页 tab。 */
export const browserPagesStore = createStore<{ ready: boolean; sessions: Readonly<Record<string, readonly BrowserPageView[]>> }>()(() => ({
  ready: false,
  sessions: {},
}))
/** 已认领、可以操作的网页容器（键见 browserPageKey）；layer 是容器所在的定位层。 */
export const mountedPagesStore = createStore<Readonly<Record<string, { page: WebPage; layer: HTMLElement }>>>()(() => ({}))
/** 当前应显示在屏幕上的网页与它在右栏里的占位区域；没有时网页全部隐藏（保持非零尺寸，BR-10）。 */
export const visibleAnchorStore = createStore<{ key: string; element: HTMLElement } | null>()(() => null)

export const browserPageKey = (sessionId: string, pageId: string) => `${sessionId} ${pageId}`
/** Agent 正在操作的网页（键见 browserPageKey，主进程推送的全量）：这些网页的工具栏显示提示（BR-13）。 */
export const agentActivePagesStore = createStore<ReadonlySet<string>>()(() => new Set())

let host: BrowserPagesHost | undefined
const warn = (message: string, properties: Record<string, unknown>) =>
  createRendererLog(typeof window === 'undefined' ? undefined : window.coko).send({ level: 'warning', category: ['browser'], message, properties })

function apply(sessionId: string, pages: readonly BrowserPageView[]) {
  const { [sessionId]: _previous, ...rest } = browserPagesStore.getState().sessions
  browserPagesStore.setState({ sessions: pages.length > 0 ? { ...rest, [sessionId]: pages } : rest })
  syncBrowserTabs(
    sessionId,
    pages.map((page) => page.id),
  )
}

/** 展开右栏并选中该网页的 tab（tab 已按网页列表对齐时才有）；返回是否找到。 */
export function revealBrowserPage(sessionId: string, pageId: string): boolean {
  return revealPage(sessionId, `browser:${pageId}`)
}

/**
 * 接上主进程的网页列表（应用启动时一次；测试换成替身）。返回断开函数，断开后清空镜像。
 * displayedSessionId 给出主区正显示的 Session：Agent 首次使用浏览器的通知只对它展开右栏（BR-14）。
 */
export function connectBrowserPages(next: BrowserPagesHost | undefined, options: { displayedSessionId?: () => string | null } = {}): () => void {
  host = next
  browserPagesStore.setState({ ready: false, sessions: {} }, true)
  agentActivePagesStore.setState(new Set(), true)
  if (!next) return () => {}
  let connected = true
  const off = next.onBrowserPages((sessionId, pages) => connected && apply(sessionId, pages))
  const offReveal = next.onBrowserReveal((sessionId, pageId) => {
    if (!connected || options.displayedSessionId?.() !== sessionId) return
    if (!revealBrowserPage(sessionId, pageId)) warn('browser page reveal missed', { pageId })
  })
  const offActive = next.onBrowserAgentActive(
    (pages) => connected && agentActivePagesStore.setState(new Set(pages.map((page) => browserPageKey(page.sessionId, page.pageId))), true),
  )
  // 右栏选中的网页 tab 告诉主进程：browser 工具的 page 在 Agent 还没操作过网页时指向它（BR-30）。只报变化。
  const reported = new Map<string, string | null>()
  const report = () => {
    for (const [sessionId, layout] of Object.entries(rightPanelLayoutStore.getState().sessions)) {
      const pageId = layout.active?.startsWith('browser:') ? layout.active.slice('browser:'.length) : null
      if (reported.get(sessionId) === pageId) continue
      reported.set(sessionId, pageId)
      next.selectBrowserPage(sessionId, pageId).catch((error: Error) => warn('browser page select failed', { message: error.message }))
    }
  }
  const offLayout = rightPanelLayoutStore.subscribe(report)
  report()
  next.listBrowserPages().then(
    (all) => {
      if (!connected) return
      browserPagesStore.setState({ ready: true, sessions: all }, true)
      for (const [sessionId, pages] of Object.entries(all))
        syncBrowserTabs(
          sessionId,
          pages.map((page) => page.id),
        )
    },
    (error: Error) => warn('browser pages unavailable', { message: error.message }),
  )
  return () => {
    connected = false
    off()
    offReveal()
    offActive()
    offLayout()
    if (host === next) host = undefined
    browserPagesStore.setState({ ready: false, sessions: {} }, true)
  }
}

/** 用户新开一个空白网页；返回网页 id，没有主进程（测试页、非主窗口）或失败时为 null。 */
export async function createBrowserPage(sessionId: string): Promise<string | null> {
  try {
    return host ? (await host.createBrowserPage(sessionId)).id : null
  } catch (error) {
    warn('browser page create failed', { message: (error as Error).message })
    return null
  }
}

// 用户关闭网页 tab（右栏的关闭、关闭其他、关闭右侧、文件菜单的关闭）即关闭网页。
onRightPanelPagesClosed((sessionId, keys) => {
  for (const key of keys) if (key.startsWith('browser:')) closeBrowserPage(sessionId, key.slice('browser:'.length))
})

/** 用户关闭网页 tab：主进程删除记录，推送的列表里不再有它，容器随之卸载。 */
export function closeBrowserPage(sessionId: string, pageId: string) {
  host?.closeBrowserPage(sessionId, pageId).catch((error: Error) => warn('browser page close failed', { message: error.message }))
}

/** 用户选中一个未加载的网页（重启后恢复的）：主进程标为已加载，渲染层随后挂载容器。 */
export function activateBrowserPage(sessionId: string, pageId: string) {
  host?.activateBrowserPage(sessionId, pageId).catch((error: Error) => warn('browser page activate failed', { message: error.message }))
}

/** 网页容器附着后交给主进程认领；成功后主进程加载网页记录的网址。 */
export async function claimBrowserPage(sessionId: string, pageId: string, webContentsId: number): Promise<boolean> {
  try {
    return (await host?.claimBrowserPage(sessionId, pageId, webContentsId)) ?? false
  } catch (error) {
    warn('browser page claim failed', { message: (error as Error).message })
    return false
  }
}
