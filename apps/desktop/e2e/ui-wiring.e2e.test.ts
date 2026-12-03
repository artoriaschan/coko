// 侧栏、设置与输入区操作的界面接线：只启动一次真实 Electron 与 Sidecar，每例从真实界面入口触发一个操作，再经 HTTP 读回 Sidecar 状态。
// 这里只证明 renderer 经 preload / HTTP 调到了 Sidecar 的对应接口。重启后的持久化由 tests/integration/sidecar-*.test.ts 证明，
// 菜单焦点、几何、失败态等界面细节由对应的 Browser Mode 用例证明（session-menu、session-row、archived、session-delete-dialog、
// project-delete、storage-card、model-picker、thinking-levels、context-ring 等 *.browser.test.tsx）。
// 各例操作不同的会话，彼此不依赖；共享一次启动是为了省掉每例 3 秒以上的应用启动。
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createFixtureDir } from '../tests/sidecar-fixture.ts'
import { cokoHomeOf, launchApp, waitConnected, type LaunchedApp } from './harness.ts'

type Seeded = { sessions: Record<string, string>; kept: string; removableProject: string }

let fixture: Awaited<ReturnType<typeof createFixtureDir>>
let app: LaunchedApp
let page: Page
let seeded: Seeded
let chatsRoot: string

const sessionDto = (id: string) => page.evaluate(async (sessionId) => (await (await fetch(`/api/sessions/${sessionId}`)).json()).session, id)
const row = (title: string) => page.getByRole('button', { name: title, exact: true })

beforeAll(async () => {
  fixture = await createFixtureDir()
  // 不存在的对话根：打开目录经原生 bridge 失败，界面显示提示（不会真的打开 Finder）。
  chatsRoot = join(fixture.dir, 'MissingDocuments', 'Coko')
  app = await launchApp({ COKO_CHATS_ROOT: chatsRoot }, { dir: fixture.dir })
  page = app.window
  await waitConnected(page)
  const folders = [join(app.dir, 'wiring-project'), join(app.dir, 'removable-project')]
  for (const folder of folders) await mkdir(folder)
  seeded = await page.evaluate(async ([wiringPath, removablePath]) => {
    const bridge = globalThis.window.coko
    if (!bridge) throw new Error('Desktop bridge unavailable')
    // 供应商经 preload 的 saveProvider 写入（档位随 IPC 原样到达 Sidecar，选 high 时才能被接受）。
    for (const [id, name] of [
      ['example-a', 'Provider A'],
      ['example-b', 'Provider B'],
    ]) {
      const result = await bridge.saveProvider({
        mode: 'create',
        secret: 'sk-example-wiring-key',
        provider: {
          id: id!,
          name: name!,
          api: 'openai-completions',
          baseUrl: 'http://127.0.0.1:9/v1',
          models: [
            {
              id: 'example-model',
              name: `Model ${name}`,
              contextWindow: 128000,
              maxTokens: 16000,
              input: ['text'],
              reasoning: true,
              thinkingLevels: [{ level: 'off' }, { level: 'low', value: 'low' }, { level: 'high', value: 'high' }],
            },
          ],
        },
      })
      if (!result.ok) throw new Error(`Provider fixture: ${result.code}`)
    }
    const post = async (route: string, body: unknown) => {
      const response = await fetch(route, { method: 'POST', body: JSON.stringify(body) })
      if (!response.ok) throw new Error(`seed ${route}: ${response.status}`)
      return response.json()
    }
    const wiring = await post('/api/workspaces', { path: wiringPath, name: 'Wiring project' })
    const sessions: Record<string, string> = {}
    for (const title of ['Rename target', 'Pin target', 'Archive target', 'Delete target', 'Model target'])
      sessions[title] = (await post('/api/sessions', { workspaceId: wiring.id, title })).id
    const removable = await post('/api/workspaces', { path: removablePath, name: 'Removable project' })
    const kept = await post('/api/sessions', { workspaceId: removable.id, title: 'Kept conversation' })
    return { sessions, kept: kept.id as string, removableProject: kept.projectId as string }
  }, folders)
  await page.reload()
  await waitConnected(page)
})

afterAll(async () => {
  await app?.dispose()
  await fixture?.dispose()
})

describe('界面操作到 Sidecar 的接线', () => {
  it('右键菜单重命名写入会话标题', async () => {
    await row('Rename target').click({ button: 'right', position: { x: 45, y: 16 } })
    await page.getByRole('menuitem', { name: /^(重命名|Rename)$/ }).click()
    const input = page.getByRole('textbox', { name: /^(对话标题|Conversation title)$/ })
    await input.fill('Renamed target')
    await input.press('Enter')
    await expect.poll(() => row('Renamed target').isVisible()).toBe(true)
    await expect.poll(async () => (await sessionDto(seeded.sessions['Rename target']!)).title).toBe('Renamed target')
  })

  it('悬停行的置顶按钮写入置顶时间，取消置顶清除', async () => {
    const id = seeded.sessions['Pin target']!
    // 每行都渲染操作按钮（悬停前透明），按钮与行按钮同在行的父容器里。
    await row('Pin target').hover()
    await row('Pin target')
      .locator('xpath=..')
      .getByRole('button', { name: /^(置顶对话|Pin conversation)$/ })
      .click()
    await expect.poll(async () => (await sessionDto(id)).pinnedAt).toEqual(expect.any(Number))
    const pinned = page.getByRole('region', { name: /^(置顶|Pinned)$/ })
    await expect.poll(() => pinned.locator(`[data-session-id="${id}"]`).count()).toBe(1)
    const pinnedRow = pinned.getByRole('button', { name: 'Pin target', exact: true })
    await pinnedRow.hover()
    await pinnedRow
      .locator('xpath=..')
      .getByRole('button', { name: /^(取消置顶对话|Unpin conversation)$/ })
      .click()
    await expect.poll(async () => (await sessionDto(id)).pinnedAt).toBeNull()
  })

  it('设置的存储卡片显示运行中的路径；不存在的目录经原生 bridge 打开失败时有提示', async () => {
    await page.getByRole('button', { name: /^(设置|Settings)$/ }).click()
    const settings = page.locator('[data-settings-page]')
    await expect.poll(() => settings.locator('[data-storage-path]').count()).toBe(2)
    expect(await settings.locator('[data-storage-path="home"]').textContent()).toBe(cokoHomeOf(app.dir))
    expect(await settings.locator('[data-storage-path="chatsRoot"]').textContent()).toBe(chatsRoot)
    await settings.getByRole('button', { name: /^(Open chats and projects folder|打开对话与项目目录)$/ }).click()
    const alert = settings.getByRole('alert')
    await alert.waitFor()
    expect(await alert.textContent()).toContain(chatsRoot)
    await page.keyboard.press('Escape')
    await settings.waitFor({ state: 'detached' })
  })

  it('右键菜单归档写入归档时间；设置中的已归档列表恢复后清除', async () => {
    const id = seeded.sessions['Archive target']!
    await row('Archive target').click({ button: 'right', position: { x: 45, y: 16 } })
    await page.getByRole('menuitem', { name: /^(归档|Archive conversation)$/ }).click()
    await expect.poll(async () => (await sessionDto(id)).archivedAt).toEqual(expect.any(Number))
    await page.getByRole('button', { name: /^(设置|Settings)$/ }).click()
    await page.getByRole('button', { name: /^(已归档对话|Archived conversations)$/ }).click()
    await page
      .locator(`[data-archived-session="${id}"]`)
      .getByRole('button', { name: /^(恢复|Restore)$/ })
      .click()
    await expect.poll(async () => (await sessionDto(id)).archivedAt).toBeNull()
    await page.getByRole('button', { name: /^(返回应用|Back to app)$/ }).click()
    await expect.poll(() => page.locator(`[data-session-id="${id}"]`).count()).toBe(1)
  })

  it('右键菜单删除并确认后会话不存在', async () => {
    const id = seeded.sessions['Delete target']!
    await row('Delete target').click({ button: 'right', position: { x: 45, y: 16 } })
    await page.getByRole('menuitem', { name: /^(删除对话|Delete conversation)$/ }).click()
    await page
      .getByRole('alertdialog', { name: /^(要删除对话吗？|Delete conversation\?)$/ })
      .getByRole('button', { name: /^(删除|Delete)$/ })
      .click()
    await expect.poll(() => page.evaluate(async (sessionId) => (await fetch(`/api/sessions/${sessionId}`)).status, id)).toBe(404)
    expect(await page.locator(`[data-session-id="${id}"]`).count()).toBe(0)
  })

  it('输入区模型选择与推理档位写入会话', async () => {
    const id = seeded.sessions['Model target']!
    await page.locator(`[data-session-id="${id}"]`).first().click()
    await page.locator('[data-model-picker]').click()
    await page.getByRole('menuitem', { name: /^(Choose model:|选择模型：)/ }).click()
    await page.getByRole('menuitemradio', { name: 'Model Provider B', exact: true }).click()
    const slider = page.getByRole('slider')
    await slider.focus()
    await slider.press('End')
    await expect.poll(() => sessionDto(id)).toMatchObject({ model: { providerId: 'example-b', modelId: 'example-model' }, thinkingLevel: 'high' })
    await page.keyboard.press('Escape')
    await page.getByRole('menu').waitFor({ state: 'detached' })
  })

  it('项目菜单删除项目后项目不存在，对话移到项目之外', async () => {
    await page
      .locator(`[data-project-id="${seeded.removableProject}"]`)
      .getByRole('button', { name: /^(更多项目操作|More project actions)$/ })
      .click()
    await page.getByRole('menuitem', { name: /^(删除项目|Delete project)$/ }).click()
    await page
      .getByRole('alertdialog', { name: /^(删除项目？|Delete project\?)$/ })
      .getByRole('button', { name: /^(删除|Delete)$/ })
      .click()
    await expect.poll(async () => (await sessionDto(seeded.kept)).projectId).toBeNull()
    const projects = await page.evaluate(async () => (await (await fetch('/api/projects')).json()).projects as { id: string }[])
    expect(projects.map((project) => project.id)).not.toContain(seeded.removableProject)
    expect(await page.locator(`[data-project-id="${seeded.removableProject}"]`).count()).toBe(0)
  })
})
