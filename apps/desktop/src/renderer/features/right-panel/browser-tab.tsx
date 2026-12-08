import { Button, DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger, Input, Tooltip, TooltipContent, TooltipTrigger } from '@coko/ui'
import { IconArrowUpRight, IconChevronLeft, IconChevronRight, IconDots, IconLoader2, IconRefresh, IconRobot, IconX } from '@tabler/icons-react'
import * as React from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { parseAddress } from '../../../shared/browser-address.ts'
import { useI18n } from '../../app/i18n.tsx'
import { IconButton } from '../../app/icon-button.tsx'
import { createRendererLog } from '../../app/renderer-log.ts'
import {
  activateBrowserPage,
  agentActivePagesStore,
  browserPageKey,
  browserPagesStore,
  createBrowserPage,
  mountedPagesStore,
  visibleAnchorStore,
  type WebPage,
} from '../browser/browser-pages.ts'
import { BLOCKED_EVENT, DOWNLOAD_BLOCKED_EVENT } from '../browser/browser-surface.tsx'
import { ImportSignInsDialog } from './import-sign-ins-dialog.tsx'
import { openPage, type RightPanelTabKey } from './layout-store.ts'
import type { RightPanelTabProps } from './tabs.ts'

/** 每个网页 tab 的标题（键见 browserTitleKey，取自网页容器的事件），供右栏 tab 显示；页面卸载时移除。没有时右栏用主进程记录的标题。 */
export const browserTitleStore = createStore<Record<string, string>>()(() => ({}))
export const browserTitleKey = (sessionId: string, tabKey: RightPanelTabKey) => `${sessionId} ${tabKey}`
/** 网页 tab 的网页 id：`browser:<id>`。 */
export const browserPageIdOf = (tabKey: RightPanelTabKey) => (tabKey.startsWith('browser:') ? tabKey.slice('browser:'.length) : '')

/** 请求某个网页 tab 的地址栏获得焦点（用户从开始页新开网页）；浏览器页挂载或收到后取走。 */
const focusAddressStore = createStore<string | null>()(() => null)

/** 用户新开一个空白网页 tab 并选中，焦点在地址栏；网页 id 由主进程分配。 */
export async function openBrowserPage(sessionId: string) {
  const pageId = await createBrowserPage(sessionId)
  if (pageId === null) return null
  focusAddressStore.setState(browserTitleKey(sessionId, `browser:${pageId}`), true)
  return openPage(sessionId, 'browser', pageId)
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

/**
 * 一个网页 tab 的工具栏与占位区域；右栏为当前 Session 的每个网页 tab 各挂载一个，未选中时保持挂载。网页容器本身在应用级的 BrowserSurface 里，
 * active（选中且右栏显示在屏幕上）时按占位区域覆盖定位，并在网页未加载时请主进程加载。
 */
export function BrowserTab({ sessionId, tabKey = 'browser', active = false }: RightPanelTabProps) {
  return <BrowserPage key={`${sessionId ?? ''} ${tabKey}`} sessionId={sessionId} tabKey={tabKey} active={active} />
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

function BrowserPage({ sessionId, tabKey, active }: { sessionId: string | null; tabKey: RightPanelTabKey; active: boolean }) {
  const { t } = useI18n()
  const pageId = browserPageIdOf(tabKey)
  const key = sessionId === null ? null : browserPageKey(sessionId, pageId)
  const record = useStore(browserPagesStore, (state) => (sessionId === null ? undefined : state.sessions[sessionId]?.find((page) => page.id === pageId)))
  const mounted = useStore(mountedPagesStore, (state) => (key === null ? null : (state[key]?.page ?? null)))
  const agentActive = useStore(agentActivePagesStore, (state) => key !== null && state.has(key))
  const webPage = React.useRef<WebPage | null>(null)
  const titleKey = sessionId === null ? null : browserTitleKey(sessionId, tabKey)
  const [nav, setNav] = React.useState<Navigation>({ url: record?.url ?? '', title: record?.title ?? '', back: false, forward: false })
  const [loading, setLoading] = React.useState(false)
  const [failure, setFailure] = React.useState<Failure | null>(null)
  const [hint, setHint] = React.useState<Hint | null>(null)
  const [draft, setDraft] = React.useState<string | null>(null)
  const hintId = React.useId()
  const address = React.useRef<HTMLInputElement>(null)
  const placeholder = React.useRef<HTMLDivElement>(null)
  /** 容器认领之前用户输入的网址：容器就绪后加载。 */
  const pending = React.useRef<string | null>(null)

  // 新开的网页：地址栏获得焦点。
  const focusRequest = useStore(focusAddressStore)
  React.useEffect(() => {
    if (titleKey === null || focusRequest !== titleKey) return
    focusAddressStore.setState(null, true)
    address.current?.focus()
  }, [focusRequest, titleKey])

  // 选中且显示在屏幕上：未加载的网页（重启后恢复的）请主进程加载（BR-11）；网页容器按占位区域覆盖定位。加载失败时显示失败页，不覆盖。
  const unloaded = record !== undefined && !record.loaded
  React.useEffect(() => {
    if (active && unloaded && sessionId !== null) activateBrowserPage(sessionId, pageId)
  }, [active, unloaded, sessionId, pageId])
  React.useLayoutEffect(() => {
    const element = placeholder.current
    if (!active || failure !== null || key === null || !element) return
    visibleAnchorStore.setState({ key, element }, true)
    return () => {
      if (visibleAnchorStore.getState()?.key === key) visibleAnchorStore.setState(null, true)
    }
  }, [active, failure, key])

  // 容器认领后订阅它的导航事件；<webview> 在首次 dom-ready 之前读取状态会抛错，此时跳过，等后续事件再读。
  // 浏览器页随 Session 切换卸载与重新挂载，容器不变：挂载时先读一次当前状态。
  React.useEffect(() => {
    const element = mounted
    webPage.current = element
    if (!element) return
    const subscriptions: Array<() => void> = []
    const refresh = () => {
      try {
        // 认领前容器停在空白页（main/browser-guest.ts），不当作网页的网址显示。
        const blank = element.getURL() === 'about:blank'
        setNav({
          url: blank ? '' : element.getURL(),
          title: blank ? '' : element.getTitle(),
          back: element.canGoBack(),
          forward: element.canGoForward(),
        })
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
    // file: 由 Chromium 在网页进程里直接拒绝，不产生导航事件，只留下这条控制台错误；
    // ponytail: 按 Chromium 的固定文案识别，页面里引用 file: 子资源时也会提示。
    on('console-message', (event) => {
      if (String(event.message).startsWith('Not allowed to load local resource:')) setHint('blockedAddress')
    })
    refresh()
    if (pending.current !== null) void element.loadURL(pending.current).catch(() => {})
    pending.current = null
    return () => {
      for (const unsubscribe of subscriptions) unsubscribe()
    }
  }, [mounted])

  // 容器还没有报告网址时（未加载或刚恢复的网页）显示主进程记录的网址。
  const url = nav.url || record?.url || ''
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
    if (webPage.current) command((page) => void page.loadURL(url).catch(() => {}))
    else pending.current = url
  }
  const submit = () => {
    const result = parseAddress(draft ?? url)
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
          <IconButton
            size="icon-sm"
            tooltipSide="bottom"
            label={t('browser.reload')}
            disabled={mounted === null || url === ''}
            onClick={() => command((page) => page.reload())}
          >
            <IconRefresh aria-hidden className="size-4" />
          </IconButton>
        )}
        <div className="relative flex min-w-28 flex-1 items-center">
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
            ref={address}
            value={draft ?? url}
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
        {/* Agent 操作提示（BR-13）：工具栏里的一段状态，不覆盖控件与网页；窄宽度下地址栏保留最小宽度、提示截断，全文在 title 与可访问名称里。 */}
        {agentActive && (
          <span
            role="status"
            aria-label={t('browser.agentActive')}
            title={t('browser.agentActive')}
            data-slot="browser-agent-active"
            className="flex h-7 min-w-0 shrink items-center gap-1 px-1 text-ui-small text-muted-foreground"
          >
            <IconRobot aria-hidden className="size-4 shrink-0" />
            <span className="truncate">{t('browser.agentActive')}</span>
          </span>
        )}
        <IconButton
          size="icon-sm"
          tooltipSide="bottom"
          label={t('browser.external')}
          disabled={url === ''}
          // 主窗口的新窗口处理把 http(s) 交给系统浏览器（main/window.ts）。
          onClick={() => window.open(url, '_blank', 'noopener')}
        >
          <IconArrowUpRight aria-hidden className="size-4" />
        </IconButton>
        <BrowserMoreMenu />
      </div>
      {/* 提示在网页上方占一行：网页容器覆盖在占位区域之上，提示不能叠在网页里。 */}
      {hint && (
        <div className="flex shrink-0 items-center gap-1 border-b-hairline border-border bg-background py-0.5 pl-3 pr-1">
          <p id={hintId} role="alert" className="min-w-0 flex-1 py-1 text-ui-small text-foreground">
            {t(`browser.${hint}`)}
          </p>
          <IconButton size="icon-sm" tooltipSide="bottom" label={t('browser.dismissHint')} onClick={() => setHint(null)}>
            <IconX aria-hidden className="size-4" />
          </IconButton>
        </div>
      )}
      {/* 占位区域：网页容器在应用级的 BrowserSurface 里，选中时按这里的矩形覆盖定位；加载失败时不覆盖，显示失败页。 */}
      <div ref={placeholder} data-slot="browser-page-area" className="relative flex min-h-0 flex-1 flex-col">
        {failure && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-background p-6 text-center text-ui-body">
            <p>{t('browser.loadFailed')}</p>
            <p className="break-all text-ui-small text-muted-foreground">{failure.description}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => command((page) => void page.loadURL(failure.url).catch(() => {}))}>
              {t('browser.retry')}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
