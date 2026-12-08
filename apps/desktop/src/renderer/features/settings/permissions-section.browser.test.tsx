// 设置 → Permissions 分区里的站点规则：Browser(<主机名>) 与其他规则同样按行为分组显示，可以删除（全局规则经 /api/permissions 保存，
// 会话规则经 Session 规则接口删除）。
import '../../styles.css'
import type { SessionEntryRecord } from '@coko/protocol'
import { expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/app.tsx'
import { createAppearanceStore } from '../../app/appearance-store.ts'
import { createConnectionStore } from '../../app/connection-store.ts'
import { createPreferences } from '../../app/preferences.ts'
import { createSettingsPageStore } from '../../app/settings-page-store.ts'
import { createFixtureChat } from '../../testing/fixture-chat.ts'
import { settingsRegion } from '../../testing/settings-page.ts'

const sessionRule: SessionEntryRecord = {
  sessionId: 's-3',
  seq: 1,
  kind: 'permission_rule',
  payloadVersion: 1,
  payload: { op: 'add', rule: { behavior: 'allow', tool: 'Browser', content: 'c.test' } },
  runId: 'run-1',
  createdAt: 1,
}

it('Browser(<主机名>) 规则在全局与会话规则里按行为分组显示，可以删除', async () => {
  await page.viewport(1280, 900)
  const fixture = createFixtureChat({ entries: { 's-3': [sessionRule] } })
  fixture.backend.permissions.global.rules = [
    { behavior: 'deny', tool: 'Browser', content: 'b.test' },
    { behavior: 'allow', tool: 'Browser', content: 'a.test' },
    { behavior: 'allow', tool: 'Bash', content: 'npm test' },
  ]
  const removeSessionRule = vi.spyOn(fixture.api, 'removeSessionRule')
  const store = createAppearanceStore({ locale: 'en', theme: 'light' })
  const preferences = createPreferences({ appearance: store, settings: fixture.settings, onConflict() {}, onFailure() {} })
  const screen = await render(
    <div style={{ width: 1200, height: 900 }}>
      <App
        store={store}
        connection={createConnectionStore()}
        chat={fixture.chat}
        settings={fixture.settings}
        preferences={preferences}
        settingsPage={createSettingsPageStore()}
        pickDirectory={async () => null}
      />
    </div>,
  )
  await page.getByRole('button', { name: 'SQLite 迁移与租约' }).click()
  await userEvent.keyboard('{Meta>},{/Meta}')
  const region = settingsRegion()
  await region.getByRole('button', { name: 'Permissions', exact: true }).click()

  const global = region.getByRole('list', { name: 'Global rules' })
  await expect.element(global.getByText('Browser(a.test)')).toBeVisible()
  const rows = () => [...global.element().querySelectorAll<HTMLElement>('li')].map((li) => [li.dataset.behavior, li.dataset.rule])
  expect(rows()).toEqual([
    ['allow', 'Browser(a.test)'],
    ['allow', 'Bash(npm test)'],
    ['deny', 'Browser(b.test)'],
  ])
  await userEvent.click(global.getByRole('button', { name: 'Remove rule Browser(a.test)' }))
  await expect.poll(rows).toEqual([
    ['allow', 'Bash(npm test)'],
    ['deny', 'Browser(b.test)'],
  ])
  expect(fixture.backend.permissions.global.rules).toEqual([
    { behavior: 'deny', tool: 'Browser', content: 'b.test' },
    { behavior: 'allow', tool: 'Bash', content: 'npm test' },
  ])

  const session = region.getByRole('list', { name: 'Rules of this session' })
  await expect.element(session.getByText('Browser(c.test)')).toBeVisible()
  await userEvent.click(session.getByRole('button', { name: 'Remove rule Browser(c.test)' }))
  expect(removeSessionRule).toHaveBeenCalledWith('s-3', { behavior: 'allow', tool: 'Browser', content: 'c.test' })
  await userEvent.keyboard('{Escape}')
  await screen.unmount()
})
