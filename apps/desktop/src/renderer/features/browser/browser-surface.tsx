import * as React from 'react'
import { useStore } from 'zustand'
import { BROWSER_PARTITION } from '../../../shared/browser-address.ts'
import { browserPageKey, browserPagesStore, claimBrowserPage, mountedPagesStore, visibleAnchorStore, type WebPage } from './browser-pages.ts'

// 应用级的网页容器层（docs/subsystems/builtin-browser.md#网页归属与保持加载）：所有 Session 中已加载的网页各有一个 <webview>，以 (sessionId, pageId) 为键，
// 挂载后不在 DOM 中移动、不卸载，直到主进程把网页删除（在容器之间移动 <webview> 会让它重新加载）。可见的网页按右栏浏览器页占位区域的矩形
// 覆盖定位；其余网页保持最后一次可见时的尺寸，透明、不接收指针，叠在应用内容之下（不用 display: none、visibility: hidden、零尺寸或移出视口：后台网页照常运行与截图）。

/** 主进程拦下这个容器的一次导航（main/browser-guest.ts）；真实容器由桥的通知转成这个事件，替身直接派发。 */
export const BLOCKED_EVENT = 'coko-blocked'
/** 主进程拦下这个容器发起的一次下载（main/browser-guest.ts）；派发方式同 BLOCKED_EVENT。 */
export const DOWNLOAD_BLOCKED_EVENT = 'coko-download-blocked'

/** 网页容器：附着并完成初始空白页之后经 onPage 交出（之后才有 webContents id），卸载时交出 null。onPage 须为稳定的函数。 */
export type WebPageSurface = (props: { onPage: (page: WebPage | null) => void }) => React.ReactNode

const ALLOW_POPUPS = { allowpopups: '' } as unknown as { allowpopups: boolean }

/** 真实容器。主进程在附着时只放行这个分区的容器、强制覆盖其配置并让它停在空白页，认领后才加载网页的网址。 */
function WebviewSurface({ onPage }: { onPage: (page: WebPage | null) => void }) {
  const node = React.useRef<HTMLWebViewElement>(null)
  React.useLayoutEffect(() => {
    const webview = node.current as unknown as WebPage
    // 附着后容器先加载空白页；空白页的 dom-ready 之后才交出，否则之后的加载会被这次空白页导航顶掉。
    const attached = () => onPage(webview)
    webview.addEventListener('dom-ready', attached, { once: true })
    // 主进程按网页容器的 webContentsId 通知；只有对应的那个容器派发事件。
    const offBlocked = window.coko?.onBrowserBlocked((id, kind) => {
      try {
        if (webview.getWebContentsId() === id) webview.dispatchEvent(new Event(kind === 'download' ? DOWNLOAD_BLOCKED_EVENT : BLOCKED_EVENT))
      } catch {
        /* 尚未附着，不会是它。 */
      }
    })
    return () => {
      webview.removeEventListener('dom-ready', attached)
      offBlocked?.()
      onPage(null)
    }
  }, [onPage])
  // allowpopups：不加时 window.open 与 target=_blank 在网页进程内直接失败，到不了主进程；主进程的新窗口处理一律不创建窗口，
  // 放行的目标改为同一 Session 的新网页。Electron 按属性是否存在判断，React 只写出字符串值。
  return <webview ref={node} src="about:blank" partition={BROWSER_PARTITION} {...ALLOW_POPUPS} className="flex min-h-0 flex-1" />
}

export const BrowserSurfaceContext = React.createContext<WebPageSurface>(WebviewSurface)

/** 应用级的网页容器层：放在应用根布局内、工作台之后（定位层的 z-index 在应用内容之上，弹出层之下）。 */
export function BrowserSurface() {
  const sessions = useStore(browserPagesStore, (state) => state.sessions)
  return (
    <>
      {Object.entries(sessions).flatMap(([sessionId, pages]) =>
        pages.filter((page) => page.loaded).map((page) => <SurfacePage key={browserPageKey(sessionId, page.id)} sessionId={sessionId} pageId={page.id} />),
      )}
    </>
  )
}

/** 锚点在屏幕上未被祖先裁掉的部分（右栏展开收起的过渡期间，右栏整栏平移并被外层裁剪）。 */
function visibleRect(element: HTMLElement) {
  let { left, top, right, bottom } = element.getBoundingClientRect()
  for (let node = element.parentElement; node && node !== document.body; node = node.parentElement) {
    const style = getComputedStyle(node)
    if (style.overflowX === 'visible' && style.overflowY === 'visible') continue
    const clip = node.getBoundingClientRect()
    left = Math.max(left, clip.left)
    top = Math.max(top, clip.top)
    right = Math.min(right, clip.right)
    bottom = Math.min(bottom, clip.bottom)
  }
  return { left, top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
}

/** 从未显示过的网页的尺寸。 */
const DEFAULT_SIZE = { width: 1280, height: 800 }

function SurfacePage({ sessionId, pageId }: { sessionId: string; pageId: string }) {
  const Surface = React.useContext(BrowserSurfaceContext)
  const key = browserPageKey(sessionId, pageId)
  const layer = React.useRef<HTMLDivElement>(null)
  const box = React.useRef<HTMLDivElement>(null)
  const size = React.useRef(DEFAULT_SIZE)
  const anchor = useStore(visibleAnchorStore, (state) => (state?.key === key ? state.element : null))

  const onPage = React.useCallback(
    (page: WebPage | null) => {
      if (page === null) {
        const { [key]: _removed, ...rest } = mountedPagesStore.getState()
        mountedPagesStore.setState(rest, true)
        return
      }
      void claimBrowserPage(sessionId, pageId, page.getWebContentsId()).then((claimed) => {
        if (claimed && box.current) mountedPagesStore.setState({ [key]: { page, layer: box.current } })
      })
    },
    [key, sessionId, pageId],
  )

  // 定位只改样式、不经 React 渲染：过渡期间逐帧同步。
  React.useLayoutEffect(() => {
    const outer = layer.current!.style
    const inner = box.current!.style
    const hide = () => {
      Object.assign(outer, { left: '0px', top: '0px', width: `${size.current.width}px`, height: `${size.current.height}px`, opacity: '0', zIndex: '-1' })
      Object.assign(outer, { pointerEvents: 'none' })
      Object.assign(inner, { left: '0px', top: '0px', width: `${size.current.width}px`, height: `${size.current.height}px` })
    }
    if (anchor === null) return hide()
    const sync = () => {
      const rect = anchor.getBoundingClientRect()
      const shown = visibleRect(anchor)
      if (rect.width === 0 || rect.height === 0) return hide()
      size.current = { width: rect.width, height: rect.height }
      Object.assign(outer, {
        left: `${shown.left}px`,
        top: `${shown.top}px`,
        width: `${shown.width}px`,
        height: `${shown.height}px`,
        opacity: '1',
        zIndex: '1',
      })
      Object.assign(outer, { pointerEvents: 'auto' })
      Object.assign(inner, { left: `${rect.left - shown.left}px`, top: `${rect.top - shown.top}px`, width: `${rect.width}px`, height: `${rect.height}px` })
    }
    sync()
    let frame = 0
    const follow = () => {
      sync()
      frame = document.getAnimations().some((animation) => animation instanceof CSSTransition && animation.playState === 'running')
        ? requestAnimationFrame(follow)
        : 0
    }
    const onTransition = () => {
      if (frame === 0) frame = requestAnimationFrame(follow)
    }
    const observer = new ResizeObserver(sync)
    observer.observe(anchor)
    window.addEventListener('resize', sync)
    document.addEventListener('transitionrun', onTransition)
    document.addEventListener('transitionend', onTransition)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      window.removeEventListener('resize', sync)
      document.removeEventListener('transitionrun', onTransition)
      document.removeEventListener('transitionend', onTransition)
      hide()
    }
  }, [anchor])

  return (
    <div ref={layer} data-browser-page={key} inert={anchor === null || undefined} aria-hidden={anchor === null || undefined} className="fixed overflow-hidden">
      <div ref={box} className="absolute flex flex-col">
        <Surface onPage={onPage} />
      </div>
    </div>
  )
}
