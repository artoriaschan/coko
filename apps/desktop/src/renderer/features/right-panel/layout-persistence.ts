import { Type } from 'typebox'
import { Value } from 'typebox/value'
import type { RightPanelLayout, RightPanelPageKind, RightPanelTabKey } from './layout-store.ts'

export const RIGHT_PANEL_LAYOUT_PREFIX = 'coko.right-panel.v1.'
/** 默认可用页面；开发者页由偏好装配按开关另外启用。 */
export const RIGHT_PANEL_PAGE_KINDS: readonly RightPanelPageKind[] = ['start', 'plan', 'jobs', 'agents', 'schedules', 'team', 'artifacts', 'browser']
/** 允许多个实例的页面种类；未列出的种类单实例，tab 标识就是种类本身。浏览器页每个网页一个 tab（BR-04）。 */
export const RIGHT_PANEL_MULTI_INSTANCE_KINDS: readonly RightPanelPageKind[] = ['browser']
export const INITIAL_RIGHT_PANEL_LAYOUT: RightPanelLayout = { tabs: [], active: null, expanded: false, mode: 'normal' }

// 先校验字符串和成员关系，再过滤种类：旧版本可以保留新版本记录中自己认识的页面。
const StoredLayout = Type.Object({
  tabs: Type.Array(Type.String(), { uniqueItems: true }),
  active: Type.Union([Type.String(), Type.Null()]),
  expanded: Type.Boolean(),
  mode: Type.Union([Type.Literal('normal'), Type.Literal('fullscreen')]),
})

/** tab 标识中的页面种类：`种类` 或 `种类:实例`。 */
export const pageKindOf = (key: RightPanelTabKey) => key.split(':', 1)[0] as RightPanelPageKind

/**
 * 持久化边界；null 表示损坏，空列表或过滤后的空列表恢复为初始布局。
 * 单实例种类只接受种类本身，多实例种类只接受带非空实例的标识，其余标识按未知页面过滤。
 */
export function parseRightPanelLayout(
  value: unknown,
  available: readonly RightPanelPageKind[] = RIGHT_PANEL_PAGE_KINDS,
  multiInstance: readonly RightPanelPageKind[] = RIGHT_PANEL_MULTI_INSTANCE_KINDS,
): RightPanelLayout | null {
  if (!Value.Check(StoredLayout, value)) return null
  if (value.active === null ? value.tabs.length !== 0 : !value.tabs.includes(value.active)) return null
  const tabs = value.tabs.filter((key): key is RightPanelTabKey => {
    const [kind = '', ...instance] = key.split(':')
    if (!available.includes(kind as RightPanelPageKind)) return false
    return multiInstance.includes(kind as RightPanelPageKind) ? instance.join(':') !== '' : instance.length === 0
  })
  if (tabs.length === 0) return INITIAL_RIGHT_PANEL_LAYOUT
  return { tabs, active: tabs.find((key) => key === value.active) ?? tabs[0]!, expanded: value.expanded, mode: value.mode }
}
