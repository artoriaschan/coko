import { PanelAttention, PanelStart, PanelTabs } from '@coko/ui'
import { IconHome, IconMaximize, IconMinimize, IconLayoutSidebarRight } from '@tabler/icons-react'
import * as React from 'react'
import { useStore } from 'zustand'
import { useChat, useCurrentSession } from '../../app/chat.tsx'
import { useI18n } from '../../app/i18n.tsx'
import { useSettings } from '../../app/settings.tsx'
import { IconButton } from '../../app/icon-button.tsx'
import type { BrowserPageView } from '../../../shared/bridge.ts'
import { browserPageKey, browserPagesStore } from '../browser/browser-pages.ts'
import { browserPageLabel, browserTitleStore, openBrowserPage } from './browser-tab.tsx'
import { pageKindOf } from './layout-persistence.ts'
import {
  closeOtherPages,
  closePage,
  closePagesToRight,
  getRightPanelLayout,
  movePage,
  openPage,
  browserPageIdOf,
  browserTabKey,
  rightPanelLayoutStore,
  selectPage,
  type RightPanelTabKey,
} from './layout-store.ts'
import { RIGHT_PANEL_TABS, visibleRightPanelTabs, type RightPanelTabDefinition } from './tabs.ts'

const NO_PAGES: readonly BrowserPageView[] = []

/** 当前 Session 的单格面板；正文组件继续沿用各页面自己的状态与数据。 */
export function RightPanel({
  onClose,
  tabs = RIGHT_PANEL_TABS,
  fullscreen = false,
  onToggleFullscreen,
  visible: shown = true,
}: {
  onClose: () => void
  tabs?: readonly RightPanelTabDefinition[]
  fullscreen?: boolean
  onToggleFullscreen?: () => void
  /** 右栏所在的工作台显示在屏幕上（设置页、插件等内容页打开时为 false）；与本 Session 的展开状态一起决定网页是否可见。 */
  visible?: boolean
}) {
  const { t } = useI18n()
  const diagnostics = useSettings((state) => state.developer.sessionDiagnostics)
  const sessionId = useChat((s) => s.activeSessionId)
  const attention = useStore(rightPanelLayoutStore, (state) => (state.attention?.sessionId === sessionId ? state.attention.revision : null))
  const storedLayout = useStore(rightPanelLayoutStore, () => getRightPanelLayout(sessionId))
  const browserTitles = useStore(browserTitleStore, (titles) => titles)
  const browserPages = useStore(browserPagesStore, (state) => (state.ready && sessionId !== null ? (state.sessions[sessionId] ?? NO_PAGES) : null))
  const session = useCurrentSession()
  const visible = visibleRightPanelTabs(tabs, diagnostics, !!session?.directory && !session.projectId)
  const mountOrder = React.useRef<readonly RightPanelTabKey[]>([])
  if (sessionId === null) return null
  // 网页 tab 只显示主进程列表里存在的网页（列表到达之前不过滤）。
  const definitionOf = (key: RightPanelTabKey) =>
    pageKindOf(key) === 'browser' && browserPages !== null && !browserPages.some((page) => browserTabKey(page.id) === key)
      ? undefined
      : visible.find((tab) => tab.id === pageKindOf(key))
  const keys = storedLayout.tabs.filter((key) => key === 'start' || definitionOf(key))
  const pageKeys: typeof keys = keys.length ? keys : ['start']
  const layout = { ...storedLayout, tabs: pageKeys, active: pageKeys.find((key) => key === storedLayout.active) ?? pageKeys[0]! }
  const current = definitionOf(layout.active)
  // 保持挂载的页面按首次出现的顺序渲染，与 tab 顺序无关：React 移动 DOM 节点会让 <webview> 重新加载。
  const kept = layout.tabs.filter((key) => definitionOf(key)?.keepMounted)
  mountOrder.current = [...mountOrder.current.filter((key) => kept.includes(key)), ...kept.filter((key) => !mountOrder.current.includes(key))]
  const pages = visible.flatMap((tab) =>
    tab.startDescription === undefined
      ? []
      : [{ id: tab.id, title: t(tab.label), description: t(tab.startDescription), icon: <tab.icon aria-hidden stroke={1.5} className="shrink-0" /> }],
  )
  const panelTabs = layout.tabs.flatMap((key) => {
    const definition = definitionOf(key)
    if (key !== 'start' && !definition) return []
    // 浏览器页的 tab 显示各自网页的标题（没有标题时为主机名），没有网页时沿用页面名。
    const record = definition?.id === 'browser' ? browserPages?.find((page) => page.id === browserPageIdOf(key)) : undefined
    const title = definition
      ? (definition.id === 'browser' &&
          (browserTitles[browserPageKey(sessionId, browserPageIdOf(key))] || (record && browserPageLabel(record.title, record.url)))) ||
        t(definition.label)
      : t('rightPanel.start')
    return [
      {
        id: key,
        title,
        icon: definition ? <definition.icon aria-hidden className="size-3.5 shrink-0" /> : <IconHome aria-hidden className="size-3.5 shrink-0" />,
        closeLabel: key === 'start' && layout.tabs.length === 1 ? undefined : t('rightPanel.closePage', { title }),
        closeKeyShortcuts: layout.active === key ? 'Meta+W Control+W' : undefined,
      },
    ]
  })
  const onScreen = shown && layout.expanded
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      {attention !== null && <PanelAttention key={attention} />}
      <PanelTabs
        tabs={panelTabs}
        active={layout.active}
        label={t('frame.rightPanel')}
        newTabLabel={t('rightPanel.newTab')}
        onSelect={(id) => selectPage(sessionId, id)}
        onClose={(id) => closePage(sessionId, id)}
        onMove={(id, index) => movePage(sessionId, id, index)}
        reorderHint={t('rightPanel.reorderHint')}
        dragLabels={{
          instructions: t('rightPanel.reorderHint'),
          start: t('rightPanel.dragStart'),
          over: (title) => t('rightPanel.dragOver', { title }),
          end: t('rightPanel.dragEnd'),
          cancel: t('rightPanel.dragCancel'),
        }}
        menuLabels={{ close: t('rightPanel.close'), closeOthers: t('rightPanel.closeOthers'), closeRight: t('rightPanel.closeRight') }}
        onCloseOthers={(id) => closeOtherPages(sessionId, id)}
        onCloseRight={(id) => closePagesToRight(sessionId, id)}
        onNewTab={layout.tabs.includes('start') ? undefined : () => openPage(sessionId, 'start')}
        controls={
          <>
            <IconButton size="icon-sm" label={t('frame.closeRightPanel')} onClick={onClose} aria-keyshortcuts="Meta+Alt+B Control+Alt+B">
              <IconLayoutSidebarRight aria-hidden className="size-4" stroke={1} />
            </IconButton>
            {onToggleFullscreen && (
              <IconButton
                size="icon-sm"
                label={t(fullscreen ? 'rightPanel.exitFullscreen' : 'rightPanel.fullscreen')}
                onClick={onToggleFullscreen}
                aria-keyshortcuts="Meta+Alt+Enter Control+Alt+Enter"
              >
                {fullscreen ? <IconMinimize aria-hidden /> : <IconMaximize aria-hidden />}
              </IconButton>
            )}
          </>
        }
      />
      <div
        role="tabpanel"
        id="right-panel-tabpanel"
        aria-labelledby={`right-panel-tab-${layout.active}`}
        tabIndex={-1}
        className="relative flex min-h-0 flex-1 flex-col focus:outline-none"
      >
        {layout.active === 'start' ? (
          <PanelStart pages={pages} onOpen={(id) => (id === 'browser' ? openBrowserPage(sessionId) : openPage(sessionId, id))} />
        ) : (
          current && !current.keepMounted && <current.Component key={layout.active} sessionId={sessionId} />
        )}
        {/* 保持挂载的页面（网页）：未选中时铺在正文下层、不可见不可交互，不用 display: none（网页需要非零尺寸）；
            选中、全屏与展开收起只改样式，排序不改渲染顺序，网页不会重新加载。 */}
        {mountOrder.current.map((key) => {
          const definition = definitionOf(key)!
          const active = key === layout.active
          return (
            <div
              key={key}
              inert={!active || undefined}
              aria-hidden={!active || undefined}
              className={active ? 'flex min-h-0 flex-1 flex-col' : 'pointer-events-none absolute inset-0 flex flex-col opacity-0'}
            >
              <definition.Component sessionId={sessionId} tabKey={key} active={onScreen && active} />
            </div>
          )
        })}
      </div>
    </div>
  )
}
