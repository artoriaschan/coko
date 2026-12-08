import { PanelAttention, PanelStart, PanelTabs } from '@coko/ui'
import { IconHome, IconMaximize, IconMinimize, IconLayoutSidebarRight } from '@tabler/icons-react'
import { useStore } from 'zustand'
import { useChat, useCurrentSession } from '../../app/chat.tsx'
import { useI18n } from '../../app/i18n.tsx'
import { useSettings } from '../../app/settings.tsx'
import { IconButton } from '../../app/icon-button.tsx'
import { browserTitleStore } from './browser-tab.tsx'
import { pageKindOf } from './layout-persistence.ts'
import {
  closeOtherPages,
  closePage,
  closePagesToRight,
  getRightPanelLayout,
  movePage,
  openPage,
  rightPanelLayoutStore,
  selectPage,
  type RightPanelTabKey,
} from './layout-store.ts'
import { RIGHT_PANEL_TABS, visibleRightPanelTabs, type RightPanelTabDefinition } from './tabs.ts'

/** 当前 Session 的单格面板；正文组件继续沿用各页面自己的状态与数据。 */
export function RightPanel({
  onClose,
  tabs = RIGHT_PANEL_TABS,
  fullscreen = false,
  onToggleFullscreen,
}: {
  onClose: () => void
  tabs?: readonly RightPanelTabDefinition[]
  fullscreen?: boolean
  onToggleFullscreen?: () => void
}) {
  const { t } = useI18n()
  const diagnostics = useSettings((state) => state.developer.sessionDiagnostics)
  const sessionId = useChat((s) => s.activeSessionId)
  const attention = useStore(rightPanelLayoutStore, (state) => (state.attention?.sessionId === sessionId ? state.attention.revision : null))
  const storedLayout = useStore(rightPanelLayoutStore, () => getRightPanelLayout(sessionId))
  const browserTitle = useStore(browserTitleStore, (titles) => (sessionId === null ? undefined : titles[sessionId]))
  const session = useCurrentSession()
  const visible = visibleRightPanelTabs(tabs, diagnostics, !!session?.directory && !session.projectId)
  if (sessionId === null) return null
  const definitionOf = (key: RightPanelTabKey) => visible.find((tab) => tab.id === pageKindOf(key))
  const keys = storedLayout.tabs.filter((key) => key === 'start' || definitionOf(key))
  const pageKeys: typeof keys = keys.length ? keys : ['start']
  const layout = { ...storedLayout, tabs: pageKeys, active: pageKeys.find((key) => key === storedLayout.active) ?? pageKeys[0]! }
  const current = definitionOf(layout.active)
  const pages = visible.flatMap((tab) =>
    tab.startDescription === undefined
      ? []
      : [{ id: tab.id, title: t(tab.label), description: t(tab.startDescription), icon: <tab.icon aria-hidden stroke={1.5} className="shrink-0" /> }],
  )
  const panelTabs = layout.tabs.flatMap((key) => {
    const definition = definitionOf(key)
    if (key !== 'start' && !definition) return []
    // 浏览器页的 tab 显示网页标题（没有标题时为主机名），没有网页时沿用页面名。
    const title = definition ? (definition.id === 'browser' && browserTitle) || t(definition.label) : t('rightPanel.start')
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
        className="flex min-h-0 flex-1 flex-col focus:outline-none"
      >
        {layout.active === 'start' ? (
          <PanelStart pages={pages} onOpen={(id) => openPage(sessionId, id)} />
        ) : (
          current && <current.Component key={layout.active} sessionId={sessionId} />
        )}
      </div>
    </div>
  )
}
