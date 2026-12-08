import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input, Tooltip, TooltipContent, TooltipTrigger } from '@coko/ui'
import { IconArrowUpRight, IconChevronLeft, IconChevronRight, IconDots, IconLoader2, IconRefresh, IconX } from '@tabler/icons-react'
import * as React from 'react'
import { createStore } from 'zustand/vanilla'
import { BROWSER_PARTITION, parseAddress } from '../../../shared/browser-address.ts'
import { useI18n } from '../../app/i18n.tsx'
import { IconButton } from '../../app/icon-button.tsx'
import { createRendererLog } from '../../app/renderer-log.ts'
import { ImportSignInsDialog } from './import-sign-ins-dialog.tsx'
import { appendPage, openPage, type RightPanelTabKey } from './layout-store.ts'
import type { RightPanelTabProps } from './tabs.ts'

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
}

/** 主进程拦下这个容器的一次导航（main/browser-guest.ts）；真实容器由桥的通知转成这个事件，替身直接派发。 */
export const BLOCKED_EVENT = 'coko-blocked'
/** 页面请求开新窗口，目标已由主进程放行（main/browser-guest.ts）；事件带 `url`。真实容器由桥的通知转成这个事件，替身直接派发。 */
export const OPEN_WINDOW_EVENT = 'coko-open-window'
/** 主进程拦下这个容器发起的一次下载（main/browser-guest.ts）；派发方式同 BLOCKED_EVENT。 */
export const DOWNLOAD_BLOCKED_EVENT = 'coko-download-blocked'

/** 网页容器：首次挂载时加载 src，之后的导航经 onPage 交出的对象。onPage 须为稳定的函数。 */
export type WebPageSurface = (props: { src: string; onPage: (page: WebPage | null) => void }) => React.ReactNode

const ALLOW_POPUPS = { allowpopups: '' } as unknown as { allowpopups: boolean }

/** 真实容器。主进程在附着时只放行这个分区的容器，并强制覆盖其配置。 */
function WebviewSurface({ src, onPage }: { src: string; onPage: (page: WebPage | null) => void }) {
  const node = React.useRef<(WebPage & { getWebContentsId(): number }) | null>(null)
  React.useEffect(() => {
    // 主进程按网页容器的 webContentsId 通知；只有对应的那个容器派发事件。
    const dispatch = (webContentsId: number, event: Event) => {
      const webview = node.current
      try {
        if (webview?.getWebContentsId() === webContentsId) webview.dispatchEvent(event)
      } catch {
        /* 尚未附着，不会是它。 */
      }
    }
    const offBlocked = window.coko?.onBrowserBlocked((id, kind) => dispatch(id, new Event(kind === 'download' ? DOWNLOAD_BLOCKED_EVENT : BLOCKED_EVENT)))
    const offOpen = window.coko?.onBrowserOpenWindow((id, url) => dispatch(id, Object.assign(new Event(OPEN_WINDOW_EVENT), { url })))
    return () => {
      offBlocked?.()
      offOpen?.()
    }
  }, [])
  const ref = React.useCallback(
    (element: HTMLWebViewElement | null) => {
      node.current = element as unknown as (WebPage & { getWebContentsId(): number }) | null
      onPage(node.current)
    },
    [onPage],
  )
  // allowpopups：不加时 window.open 与 target=_blank 在网页进程内直接失败，到不了主进程；主进程的新窗口处理一律不创建窗口，
  // 放行的目标改为同一 Session 的新网页 tab（BR-16）。Electron 按属性是否存在判断，React 只写出字符串值。
  return <webview ref={ref} src={src} partition={BROWSER_PARTITION} {...ALLOW_POPUPS} className="flex min-h-0 flex-1" />
}

export const BrowserSurfaceContext = React.createContext<WebPageSurface>(WebviewSurface)

/** 每个网页 tab 的标题（键见 browserTitleKey），供右栏 tab 显示；页面卸载时移除。 */
export const browserTitleStore = createStore<Record<string, string>>()(() => ({}))
export const browserTitleKey = (sessionId: string, tabKey: RightPanelTabKey) => `${sessionId} ${tabKey}`

// ponytail: 新网页的一次性入参放在模块里，由刚挂载的浏览器页取走；网页列表移到主进程后（08 号票）改由列表携带网址。
/** 页面请求的新窗口：新 tab 首次挂载时加载的网址。 */
const startUrls = new Map<string, string>()
/** 用户从开始页新开的网页：挂载时焦点放到地址栏。 */
const focusOnMount = new Set<string>()

/** 用户新开一个空白网页 tab 并选中，焦点在地址栏。 */
export function openBrowserPage(sessionId: string) {
  const key = openPage(sessionId, 'browser')
  if (key !== null) focusOnMount.add(browserTitleKey(sessionId, key))
  return key
}

/** 页面请求开新窗口：在同一 Session 末尾新开一个网页 tab 加载 url，不改变选中项（BR-16）。 */
function openWindowAsTab(sessionId: string, url: string) {
  const key = `browser:${crypto.randomUUID()}` as const
  startUrls.set(browserTitleKey(sessionId, key), url)
  if (!appendPage(sessionId, key)) startUrls.delete(browserTitleKey(sessionId, key))
}

/** tab 标题：页面标题；没有标题时（Chromium 以网址代替）为主机名；没有网页时为 null。 */
export function browserPageLabel(title: string, url: string): string | null {
  if (title !== '' && !url.includes(title)) return title
  try {
    return new URL(url).hostname || null
  } catch {
    return null
  }
}

const warn = (message: string, properties: Record<string, unknown>) =>
  createRendererLog(typeof window === 'undefined' ? undefined : window.coko).send({ level: 'warning', category: ['browser'], message, properties })
/** Chromium 的 net 错误码：主动中止（停止、被新导航取代）不算失败。 */
const ERR_ABORTED = -3

interface Navigation {
  url: string
  title: string
  back: boolean
  forward: boolean
}
interface Failure {
  url: string
  description: string
}
type Hint = 'invalidAddress' | 'blockedAddress' | 'downloadBlocked'

/** 一个网页 tab；右栏为每个网页 tab 各挂载一个，未选中时保持挂载。 */
export function BrowserTab({ sessionId, tabKey = 'browser' }: RightPanelTabProps) {
  return <BrowserPage key={`${sessionId ?? ''} ${tabKey}`} sessionId={sessionId} tabKey={tabKey} />
}

/** 工具栏的更多菜单：从浏览器导入登录状态（BR-23）。 */
function BrowserMoreMenu() {
  const { t } = useI18n()
  const [importing, setImporting] = React.useState(false)
  const trigger = React.useRef<HTMLButtonElement>(null)
  return (
    <>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button ref={trigger} variant="toolbar" size="icon-sm" aria-label={t('browser.more')}>
                <IconDots aria-hidden className="size-4" />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent side="bottom">{t('browser.more')}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setImporting(true)}>{t('browser.importMenu')}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ImportSignInsDialog open={importing} onOpenChange={setImporting} returnFocus={trigger} />
    </>
  )
}

function BrowserPage({ sessionId, tabKey }: { sessionId: string | null; tabKey: RightPanelTabKey }) {
  const { t } = useI18n()
  const Surface = React.useContext(BrowserSurfaceContext)
  const webPage = React.useRef<WebPage | null>(null)
  const titleKey = sessionId === null ? null : browserTitleKey(sessionId, tabKey)
  // 首次渲染时取走一次性入参：新窗口的网址、是否聚焦地址栏。
  const [startUrl] = React.useState(() => (titleKey === null ? undefined : startUrls.get(titleKey)))
  const [autoFocus] = React.useState(() => titleKey !== null && focusOnMount.has(titleKey))
  React.useEffect(() => {
    if (titleKey === null) return
    startUrls.delete(titleKey)
    focusOnMount.delete(titleKey)
  }, [titleKey])
  const [src, setSrc] = React.useState<string | null>(startUrl ?? null)
  const [nav, setNav] = React.useState<Navigation>({ url: startUrl ?? '', title: '', back: false, forward: false })
  const [loading, setLoading] = React.useState(false)
  const [failure, setFailure] = React.useState<Failure | null>(null)
  const [hint, setHint] = React.useState<Hint | null>(null)
  const [draft, setDraft] = React.useState<string | null>(null)
  const hintId = React.useId()

  // 容器挂载后订阅它的导航事件；<webview> 在首次 dom-ready 之前读取状态会抛错，此时跳过，等后续事件再读。
  // 同一容器可能被多次交出（StrictMode 重复调用 ref），先撤掉上一次的订阅，否则新窗口会被开成两个 tab。
  const detach = React.useRef<(() => void) | null>(null)
  const attach = React.useCallback(
    (element: WebPage | null) => {
      detach.current?.()
      detach.current = null
      webPage.current = element
      if (!element) return
      const subscriptions: Array<() => void> = []
      detach.current = () => {
        for (const unsubscribe of subscriptions) unsubscribe()
      }
      const refresh = () => {
        try {
          setNav({ url: element.getURL(), title: element.getTitle(), back: element.canGoBack(), forward: element.canGoForward() })
        } catch {
          /* 尚未 dom-ready。 */
        }
      }
      const on = (type: string, listener: (event: Event & Record<string, unknown>) => void) => {
        element.addEventListener(type, listener as unknown as EventListener)
        subscriptions.push(() => element.removeEventListener(type, listener as unknown as EventListener))
      }
      on('did-start-loading', () => {
        setLoading(true)
        setFailure(null)
      })
      on('did-stop-loading', () => {
        setLoading(false)
        refresh()
      })
      for (const type of ['dom-ready', 'did-navigate', 'did-navigate-in-page', 'page-title-updated']) on(type, refresh)
      on('did-fail-load', (event) => {
        if (!event.isMainFrame || event.errorCode === ERR_ABORTED) return
        warn('page failed to load', { errorCode: event.errorCode, description: event.errorDescription })
        setFailure({ url: event.validatedURL as string, description: event.errorDescription as string })
      })
      // 主进程拦下的导航（页面自身的跳转、地址栏里的 Sidecar 端口）：网页留在原处，这里只负责提示。
      on(BLOCKED_EVENT, () => setHint('blockedAddress'))
      on(DOWNLOAD_BLOCKED_EVENT, () => setHint('downloadBlocked'))
      on(OPEN_WINDOW_EVENT, (event) => {
        if (sessionId !== null) openWindowAsTab(sessionId, event.url as string)
      })
      // file: 由 Chromium 在网页进程里直接拒绝，不产生导航事件，只留下这条控制台错误；
      // ponytail: 按 Chromium 的固定文案识别，页面里引用 file: 子资源时也会提示。
      on('console-message', (event) => {
        if (String(event.message).startsWith('Not allowed to load local resource:')) setHint('blockedAddress')
      })
    },
    [sessionId],
  )

  const label = browserPageLabel(nav.title, nav.url)
  React.useEffect(() => {
    if (titleKey === null || label === null) return
    browserTitleStore.setState({ [titleKey]: label })
  }, [titleKey, label])
  React.useEffect(
    () => () => {
      if (titleKey === null) return
      const { [titleKey]: _removed, ...rest } = browserTitleStore.getState()
      browserTitleStore.setState(rest, true)
    },
    [titleKey],
  )

  // 方法在容器就绪前会抛错；loadURL 的失败由 did-fail-load 呈现，这里只吞掉拒绝。
  const command = (run: (page: WebPage) => void) => {
    const page = webPage.current
    if (!page) return
    try {
      run(page)
    } catch (error) {
      warn('page command failed', { message: (error as Error).message })
    }
  }
  const load = (url: string) => {
    if (src === null) setSrc(url)
    else command((page) => void page.loadURL(url).catch(() => {}))
  }
  const submit = () => {
    const result = parseAddress(draft ?? nav.url)
    if (!result.ok) {
      setHint(result.reason === 'invalid' ? 'invalidAddress' : 'blockedAddress')
      return
    }
    setHint(null)
    setDraft(null)
    // 先显示目标网址；页面提交或失败后以容器报告的网址为准。
    setNav((current) => ({ ...current, url: result.url }))
    load(result.url)
  }

  return (
    <div data-slot="browser-tab" className="flex min-h-0 flex-1 flex-col">
      <div role="toolbar" aria-label={t('browser.tab')} className="flex shrink-0 items-center gap-1 border-b-hairline border-border px-1.5 py-[5px]">
        <IconButton size="icon-sm" tooltipSide="bottom" label={t('browser.back')} disabled={!nav.back} onClick={() => command((page) => page.goBack())}>
          <IconChevronLeft aria-hidden className="size-4" />
        </IconButton>
        <IconButton
          size="icon-sm"
          tooltipSide="bottom"
          label={t('browser.forward')}
          disabled={!nav.forward}
          onClick={() => command((page) => page.goForward())}
        >
          <IconChevronRight aria-hidden className="size-4" />
        </IconButton>
        {loading ? (
          <IconButton size="icon-sm" tooltipSide="bottom" label={t('browser.stop')} onClick={() => command((page) => page.stop())}>
            <IconX aria-hidden className="size-4" />
          </IconButton>
        ) : (
          <IconButton size="icon-sm" tooltipSide="bottom" label={t('browser.reload')} disabled={src === null} onClick={() => command((page) => page.reload())}>
            <IconRefresh aria-hidden className="size-4" />
          </IconButton>
        )}
        <div className="relative flex min-w-0 flex-1 items-center">
          {loading && (
            <span role="status" aria-label={t('browser.loading')} className="pointer-events-none absolute left-2 flex text-muted-foreground">
              <IconLoader2 aria-hidden className="size-3.5 animate-spin motion-reduce:animate-none" />
            </span>
          )}
          <Input
            className={`h-7 rounded-sm px-2 text-ui-small ${loading ? 'pl-7' : ''}`}
            aria-label={t('browser.address')}
            placeholder={t('browser.address')}
            aria-invalid={hint !== null}
            aria-describedby={hint === null ? undefined : hintId}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            autoFocus={autoFocus}
            value={draft ?? nav.url}
            onChange={(event) => {
              setDraft(event.target.value)
              setHint(null)
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return
              if (event.key === 'Enter') submit()
              else if (event.key === 'Escape') {
                setDraft(null)
                setHint(null)
              }
            }}
          />
        </div>
        <IconButton
          size="icon-sm"
          tooltipSide="bottom"
          label={t('browser.external')}
          disabled={nav.url === ''}
          // 主窗口的新窗口处理把 http(s) 交给系统浏览器（main/window.ts）。
          onClick={() => window.open(nav.url, '_blank', 'noopener')}
        >
          <IconArrowUpRight aria-hidden className="size-4" />
        </IconButton>
        <BrowserMoreMenu />
      </div>
      <div className="relative flex min-h-0 flex-1 flex-col">
        {src !== null && <Surface src={src} onPage={attach} />}
        {failure && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background p-6 text-center text-ui-body">
            <p>{t('browser.loadFailed')}</p>
            <p className="break-all text-ui-small text-muted-foreground">{failure.description}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => command((page) => void page.loadURL(failure.url).catch(() => {}))}>
              {t('browser.retry')}
            </Button>
          </div>
        )}
        {hint && (
          <div className="absolute inset-x-0 top-0 flex items-center gap-1 border-b-hairline border-border bg-background py-0.5 pl-3 pr-1">
            <p id={hintId} role="alert" className="min-w-0 flex-1 py-1 text-ui-small text-foreground">
              {t(`browser.${hint}`)}
            </p>
            <IconButton size="icon-sm" tooltipSide="bottom" label={t('browser.dismissHint')} onClick={() => setHint(null)}>
              <IconX aria-hidden className="size-4" />
            </IconButton>
          </div>
        )}
      </div>
    </div>
  )
}
