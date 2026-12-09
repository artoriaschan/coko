import { expect, it } from 'vitest'
import { parseRightPanelLayout } from './layout-persistence.ts'

it('filters unknown and disabled kinds, retains ordering and selects the first remaining page', () => {
  expect(parseRightPanelLayout({ tabs: ['future', 'jobs', 'plan'], active: 'future', expanded: true, mode: 'fullscreen' }, ['start', 'plan', 'jobs'])).toEqual({
    tabs: ['jobs', 'plan'],
    active: 'jobs',
    expanded: true,
    mode: 'fullscreen',
  })
  expect(parseRightPanelLayout({ tabs: ['team', 'plan'], active: 'team', expanded: false, mode: 'normal' }, ['start', 'plan'])).toEqual({
    tabs: ['plan'],
    active: 'plan',
    expanded: false,
    mode: 'normal',
  })
})

it.each([
  null,
  [],
  { tabs: 'plan', active: 'plan', expanded: true, mode: 'normal' },
  { tabs: ['plan'], active: 'trace', expanded: true, mode: 'normal' },
  { tabs: ['plan', 'plan'], active: 'plan', expanded: true, mode: 'normal' },
  { tabs: ['plan'], active: null, expanded: true, mode: 'normal' },
  { tabs: ['plan'], active: 'plan', expanded: 'yes', mode: 'normal' },
  { tabs: ['plan'], active: 'plan', expanded: true, mode: 'float' },
])('rejects malformed stored layout %#', (value) => {
  expect(parseRightPanelLayout(value)).toBeNull()
})

it('resets empty layouts and layouts whose pages have all become unavailable', () => {
  expect(parseRightPanelLayout({ tabs: [], active: null, expanded: false, mode: 'fullscreen' })).toEqual({
    tabs: [],
    active: null,
    expanded: false,
    mode: 'normal',
  })
  expect(parseRightPanelLayout({ tabs: ['future'], active: 'future', expanded: true, mode: 'fullscreen' })).toEqual({
    tabs: [],
    active: null,
    expanded: false,
    mode: 'normal',
  })
})

it('removes the retired sidebar trajectory page from old saved layouts', () => {
  expect(parseRightPanelLayout({ tabs: ['trace', 'plan'], active: 'trace', expanded: true, mode: 'fullscreen' })).toEqual({
    tabs: ['plan'],
    active: 'plan',
    expanded: true,
    mode: 'fullscreen',
  })
  expect(parseRightPanelLayout({ tabs: ['trace'], active: 'trace', expanded: true, mode: 'fullscreen' })).toEqual({
    tabs: [],
    active: null,
    expanded: false,
    mode: 'normal',
  })
})

it('keeps instances of kinds declared multi-instance and drops tab keys that do not match the declaration', () => {
  const stored = { tabs: ['plan:a', 'jobs', 'plan:b', 'jobs:x', 'plan', 'plan:'], active: 'plan:b', expanded: true, mode: 'normal' }
  expect(parseRightPanelLayout(stored, ['start', 'plan', 'jobs'], ['plan'])).toEqual({
    tabs: ['plan:a', 'jobs', 'plan:b'],
    active: 'plan:b',
    expanded: true,
    mode: 'normal',
  })
  // 同一记录在 plan 仍为单实例时：实例标识不能冒充单例页面，只保留 jobs 与 plan。
  expect(parseRightPanelLayout(stored, ['start', 'plan', 'jobs'])).toEqual({ tabs: ['jobs', 'plan'], active: 'jobs', expanded: true, mode: 'normal' })
})

it('treats the browser page as multi-instance: each web page is its own browser:<instance> tab and a bare browser key is dropped', () => {
  expect(parseRightPanelLayout({ tabs: ['browser:a', 'plan', 'browser:b', 'browser'], active: 'browser:b', expanded: true, mode: 'normal' })).toEqual({
    tabs: ['browser:a', 'plan', 'browser:b'],
    active: 'browser:b',
    expanded: true,
    mode: 'normal',
  })
})
