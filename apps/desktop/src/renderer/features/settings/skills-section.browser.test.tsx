// 设置 → Skills & Commands：内置 Skill（scope builtin）的来源显示为「内置」，可以像其他 Skill 一样停用（写全局 skills.disabled）。
// fetch 在测试中替换（skillsStore 每次调用时取全局 fetch）。
import '../../styles.css'
import type { CapabilityConfigValues, SkillInfo } from '@coko/protocol'
import { afterEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { ChatStoreProvider } from '../../app/chat.tsx'
import { I18nProvider } from '../../app/i18n.tsx'
import { skillsStore } from '../../stores/skills-store.ts'
import { createFixtureChat } from '../../testing/fixture-chat.ts'
import { SkillsSection } from './skills-section.tsx'

const before = skillsStore.getState()
afterEach(() => {
  skillsStore.setState(before, true)
  vi.unstubAllGlobals()
})

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const on = { enabled: true }
const effective = (disabled: string[]) => ({
  instructions: on,
  skills: { enabled: true, disabled },
  commands: { enabled: true, disabled: [] },
  mcp: { enabled: true, toolSearch: true },
  memory: on,
  context: { autoCompact: true, trimOldToolResults: true },
  hooks: on,
  agents: on,
  schedules: on,
  plugins: on,
  lsp: on,
  teams: on,
})
const BUILTIN_PATH = '/Applications/Coko.app/Contents/Resources/sidecar/builtin-skills/browser/SKILL.md'

it('内置 Skill 的来源显示为「内置」，可以停用：取消勾选写入全局 skills.disabled，重新读取后为停用', async () => {
  let global: CapabilityConfigValues = {}
  let revision = 0
  const puts: unknown[] = []
  const skill = (): SkillInfo => ({
    name: 'browser',
    description: 'Use the built-in browser',
    path: BUILTIN_PATH,
    scope: 'builtin',
    enabled: !(global.skills?.disabled ?? []).includes('browser'),
    allowedTools: [],
    disableModelInvocation: false,
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (input.startsWith('/api/skills')) return json(200, { skills: [skill()], diagnostics: [] })
      if (input.startsWith('/api/commands')) return json(200, { commands: [], diagnostics: [] })
      if (input.startsWith('/api/config')) {
        if (init?.method === 'PUT') {
          const body = JSON.parse(String(init.body)) as { values: CapabilityConfigValues }
          puts.push(body.values)
          global = body.values
          revision++
        }
        return json(200, { effective: effective(global.skills?.disabled ?? []), global, globalRevision: revision })
      }
      return json(404, { error: { code: 'not-found', message: 'not found' } })
    }),
  )
  const fixture = createFixtureChat()
  await expect.poll(() => fixture.chat.lists.getState().listStatus).toBe('ready')
  fixture.chat.getState().openSession('s-1')
  await render(
    <I18nProvider locale="zh">
      <ChatStoreProvider store={fixture.chat}>
        <div style={{ width: 640 }}>
          <SkillsSection />
        </div>
      </ChatStoreProvider>
    </I18nProvider>,
  )

  const row = () => document.querySelector('[data-skill="browser"]')
  await expect.poll(() => row()?.getAttribute('data-scope')).toBe('builtin')
  expect(row()!.textContent).toContain('内置')
  expect(row()!.textContent).toContain(BUILTIN_PATH)
  expect(row()!.getAttribute('data-enabled')).toBe('true')

  await userEvent.click(page.getByRole('checkbox', { name: '启用 browser' }))
  await expect.poll(() => row()?.getAttribute('data-enabled')).toBe('false')
  expect(puts).toEqual([{ skills: { disabled: ['browser'] } }])
  await expect.element(page.getByRole('checkbox', { name: '启用 browser' })).not.toBeChecked()
})
