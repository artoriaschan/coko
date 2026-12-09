import { ArtifactsTab } from './artifacts-tab.tsx'
import type { MessageKey } from '@coko/i18n'
import type * as React from 'react'
import {
  IconActivity,
  IconFolderUp,
  IconBraces,
  IconRobot,
  IconCalendarClock,
  IconChecklist,
  IconSitemap,
  IconWorld,
  type TablerIcon,
} from '@tabler/icons-react'
import type { RightPanelTabId, RightPanelTabKey } from './layout-store.ts'
export type { RightPanelTabId } from './layout-store.ts'
import { AgentsTab } from './agents-tab.tsx'
import { BrowserTab } from './browser-tab.tsx'
import { JobsTab } from './jobs-tab.tsx'
import { PlanTab } from './plan-tab.tsx'
import { SchedulesTab } from './schedules-tab.tsx'
import { TeamTab } from './team-tab.tsx'
import { SessionDiagnostics } from '../session-diagnostics/session-diagnostics.tsx'

export interface RightPanelTabProps {
  /** 当前会话；没有会话（草稿或未选择）时为 null。 */
  sessionId: string | null
  /** 本页的 tab 标识；只有保持挂载的页面才会收到。 */
  tabKey?: RightPanelTabKey
  /** 本页是选中的 tab 且右栏显示在屏幕上；只有保持挂载的页面才会收到。 */
  active?: boolean
}

export interface RightPanelTabDefinition {
  id: RightPanelTabId
  icon: TablerIcon
  label: MessageKey
  Component: React.ComponentType<RightPanelTabProps>
  /** false：功能尚未交付，不显示。交付该 tab 的票只把自己的一行改为 true，并把 Component 换成自己的组件。 */
  available: boolean
  /** 开始页入口卡片上的一行说明；有它的页面才在开始页列出，其余页面只从标题栏状态入口等处打开。 */
  startDescription?: MessageKey
  /** 该种类的每个 tab 在本 Session 的右栏里一直挂载，切换、全屏、展开收起都不卸载；关闭 tab 才卸载。 */
  keepMounted?: boolean
}

export const RIGHT_PANEL_TABS: readonly RightPanelTabDefinition[] = [
  { id: 'artifacts', icon: IconFolderUp, label: 'artifacts.tab', Component: ArtifactsTab, available: true, startDescription: 'artifacts.startDescription' },
  { id: 'plan', icon: IconChecklist, label: 'plan.tab', Component: PlanTab, available: true },
  { id: 'jobs', icon: IconActivity, label: 'jobs.tab', Component: JobsTab, available: true },
  { id: 'agents', icon: IconRobot, label: 'agents.tab', Component: AgentsTab, available: true },
  { id: 'schedules', icon: IconCalendarClock, label: 'schedules.tab', Component: SchedulesTab, available: true },
  { id: 'team', icon: IconSitemap, label: 'teams.tab', Component: TeamTab, available: true },
  { id: 'browser', icon: IconWorld, label: 'browser.tab', Component: BrowserTab, available: true, startDescription: 'browser.description', keepMounted: true },
  {
    id: 'diagnostics',
    icon: IconBraces,
    label: 'diagnostics.title',
    Component: SessionDiagnostics,
    available: true,
    startDescription: 'diagnostics.startDescription',
  },
]

export const visibleRightPanelTabs = (tabs: readonly RightPanelTabDefinition[] = RIGHT_PANEL_TABS, sessionDiagnostics = false, artifacts = false) =>
  tabs.filter((tab) => tab.available && (tab.id !== 'diagnostics' || sessionDiagnostics) && (tab.id !== 'artifacts' || artifacts))
