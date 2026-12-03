// 设置、Provider 与 Credential：真实 Electron + 真实 Sidecar。Provider 草稿与 Key 经 preload → main safeStorage → 一条
// provider.save 控制消息一次存入 Sidecar（ADR 0010），调用模型时经控制 IPC 解密；模型服务是本地的 OpenAI 兼容假服务，
// 断言其收到的 Authorization 与库文件内容。
import { createServer, type IncomingHttpHeaders } from 'node:http'
import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, onTestFinished } from 'vitest'
import { cokoHomeOf, createProjectDraft, launchApp, waitConnected, type LaunchedApp, lastReply } from './harness.ts'

const apps: LaunchedApp[] = []
afterEach(async () => {
  for (const app of apps.splice(0)) await app.dispose()
})

async function tempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), prefix))
  onTestFinished(() => rm(dir, { recursive: true, force: true }))
  return dir
}

async function launch(dir: string): Promise<LaunchedApp> {
  const app = await launchApp({}, { dir })
  apps.push(app)
  await waitConnected(app.window)
  return app
}

/** OpenAI Chat Completions 的流式假服务：记录请求头，回复固定文本。 */
async function fakeOpenAI(reply: string) {
  const requests: { path: string; headers: IncomingHttpHeaders; body: string }[] = []
  const server = createServer((req, res) => {
    let body = ''
    req.setEncoding('utf8').on('data', (chunk: string) => (body += chunk))
    req.on('end', () => {
      requests.push({ path: req.url ?? '', headers: req.headers, body })
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' })
      const chunk = (delta: object, finish: string | null) =>
        `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: 'm1', choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`
      const words = reply.split(/(?<= )/)
      res.write(chunk({ role: 'assistant', content: '' }, null))
      for (const word of words) res.write(chunk({ content: word }, null))
      res.write(chunk({}, 'stop'))
      res.write(
        `data: ${JSON.stringify({ id: 'c1', object: 'chat.completion.chunk', created: 0, model: 'm1', choices: [], usage: { prompt_tokens: 3, completion_tokens: 3, total_tokens: 6 } })}\n\n`,
      )
      res.end('data: [DONE]\n\n')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  )
  const { port } = server.address() as { port: number }
  return { requests, baseUrl: `http://127.0.0.1:${port}/v1` }
}

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true, recursive: true }).catch(() => [])
  return entries.filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name))
}

/** 应用落盘的全部文件：Electron userData（Chromium 存储）与 COKO_HOME（SQLite 库与 WAL、日志；ADR 0025）。 */
async function persistedFiles(root: string): Promise<string[]> {
  return [...(await filesUnder(join(root, 'user-data'))), ...(await filesUnder(cokoHomeOf(root)))]
}

async function addWorkspace(app: LaunchedApp, path: string) {
  await createProjectDraft(app, path)
  await app.window.getByRole('heading', { level: 1, name: /^(New chat|新对话)$/ }).waitFor()
}

const composer = (app: LaunchedApp) => app.window.getByRole('textbox', { name: /Give Coko a task|向 Coko 布置任务/ })
const dialog = (app: LaunchedApp) => app.window.locator('[data-settings-page]')

/**
 * 在已打开的模型服务分区中，用列表底部的表单新建自定义 Provider（默认协议 OpenAI Chat Completions）。目录逐行添加；
 * contextWindow 给出时展开该行填写上下文窗口。
 */
async function addCustomProvider(
  app: LaunchedApp,
  options: { id: string; name: string; baseUrl: string; models: { id: string; contextWindow?: string }[]; secret: string },
) {
  await dialog(app)
    .getByRole('button', { name: /^(Add model provider|添加模型供应商)$/ })
    .click()
  const form = app.window.locator('[data-provider-form]')
  await form.locator('input[name="providerId"]').fill(options.id)
  await form.locator('input[name="name"]').fill(options.name)
  await form.locator('input[name="baseUrl"]').fill(options.baseUrl)
  for (const [index, model] of options.models.entries()) {
    await form.locator('[data-model-add]').click()
    const row = form.locator('[data-model-row]').nth(index)
    await row.locator('input[name="modelId"]').fill(model.id)
    if (model.contextWindow === undefined) continue
    await row.getByRole('button', { name: /^(Model options|模型选项)$/ }).click()
    await row.locator('input[name="contextWindow"]').fill(model.contextWindow)
  }
  await form.locator('input[name="credential"]').fill(options.secret)
  await form.locator('button[type="submit"]').click()
  await form.waitFor({ state: 'detached', timeout: 15_000 })
}

describe('设置：Provider 与 Credential', () => {
  it('未配置时引导到设置；一次提交新建带 Key 的 Provider 后只显示已配置 Key；列表项内编辑并留空 Key 保存，原 Key 仍用于对话；HTTP 不能创建 Provider；库文件不含明文', async () => {
    const root = await tempDir('coko-settings-')
    const workspace = join(root, 'workspace')
    await mkdir(workspace)
    const secret = 'sk-e2e-secret-key-7f3a9c4821'
    const model = await fakeOpenAI('Hello from the fake model.')
    const app = await launch(root)
    await addWorkspace(app, workspace)

    // 没有 Provider：发送入口变为"配置模型"，Enter 也引导到设置的 Models 分区，草稿保留。
    await composer(app).click()
    await composer(app).fill('say hello')
    await app.window.locator('[data-action="setup"]').waitFor({ timeout: 15_000 })
    await composer(app).press('Enter')
    await dialog(app).waitFor()
    expect(await dialog(app).locator('[data-section="models"]').getAttribute('aria-current')).toBe('page')

    await addCustomProvider(app, { id: 'local-fake', name: 'Local fake', baseUrl: model.baseUrl, models: [{ id: 'm1', contextWindow: '1M' }], secret })
    const card = dialog(app).locator('[data-provider-id]')
    await expect.poll(() => card.locator('[data-credential-status]').getAttribute('data-credential-status')).toBe('configured')
    // 状态只表示已配置 Key，不显示末四位（规格 4.1）。
    expect(await card.locator('[data-credential-status]').textContent()).toMatch(/^(Key configured|已配置 Key)$/)
    expect(await app.window.evaluate(() => document.body.innerText)).not.toContain(secret)
    expect(await app.window.evaluate(() => [...document.querySelectorAll('input')].some((i) => i.value.includes('sk-e2e')))).toBe(false)

    // 列表项内编辑：ID 为静态文本，Key 输入框为空；只改显示名称并保存，Key 留空不覆盖原 Credential（规格 4.3）。
    await card.getByRole('button', { name: /^(Edit|编辑)$/ }).click()
    const editForm = card.locator('[data-provider-form="edit"]')
    await editForm.waitFor()
    expect(await editForm.locator('input[name="providerId"]').count()).toBe(0)
    expect(await editForm.locator('[data-provider-static-id]').textContent()).toBe('local-fake')
    expect(await editForm.locator('input[name="credential"]').inputValue()).toBe('')
    // 目录随一次提交保存：registry 中的上下文窗口与重新打开表单的回显一致（1M = 1 000 000 token）。
    const registryWindow = await app.window.evaluate(async () => {
      const { workspaces } = (await fetch('/api/workspaces').then((r) => r.json())) as { workspaces: { id: string }[] }
      const usage = (await fetch(`/api/workspaces/${workspaces[0]!.id}/context`).then((r) => r.json())) as { contextWindow: number }
      return usage.contextWindow
    })
    expect(registryWindow).toBe(1_000_000)
    const savedRow = editForm.locator('[data-model-row]')
    expect(await savedRow.locator('input[name="modelId"]').inputValue()).toBe('m1')
    await savedRow.getByRole('button', { name: /^(Model options|模型选项)$/ }).click()
    expect(await savedRow.locator('input[name="contextWindow"]').inputValue()).toBe('1M')
    expect(await savedRow.locator('input[name="maxTokens"]').inputValue()).toBe('16K')
    await editForm.locator('input[name="name"]').fill('Local fake edited')
    await editForm.locator('button[type="submit"]').click()
    await editForm.waitFor({ state: 'detached', timeout: 15_000 })
    await expect.poll(() => card.locator('[data-user-content]').first().textContent()).toBe('Local fake edited')
    expect(await card.locator('[data-credential-status]').getAttribute('data-credential-status')).toBe('configured')

    await app.window.keyboard.press('Escape')
    await dialog(app).waitFor({ state: 'detached' })
    expect(await composer(app).textContent()).toBe('say hello')
    await app.window.locator('[data-action="send"]').waitFor()
    expect(await app.window.locator('[data-model-picker]').getAttribute('data-model')).toMatch(/\/m1$/)
    await composer(app).press('Enter')

    await expect.poll(() => lastReply(app.window), { timeout: 30_000 }).toBe('Hello from the fake model.')
    await expect.poll(() => model.requests.length).toBe(2)
    expect(model.requests.filter((request) => request.body.includes('COKO_SESSION_TITLE'))).toHaveLength(1)
    expect(model.requests.filter((request) => !request.body.includes('COKO_SESSION_TITLE'))).toHaveLength(1)
    for (const request of model.requests) expect(request).toMatchObject({ path: '/v1/chat/completions', headers: { authorization: `Bearer ${secret}` } })

    // 设置接口不回传密钥；HTTP 不再提供 Provider 的创建与更新（ADR 0010）。
    const providers = await app.window.evaluate(() => fetch('/api/providers').then((r) => r.text()))
    expect(providers).not.toContain(secret)
    expect(providers).toContain('"hint":"4821"')
    expect(providers).toContain('"name":"Local fake edited"')
    const viaHttp = await app.window.evaluate(async () => {
      const body = JSON.stringify({ id: 'via-http', name: 'x', api: 'openai-completions', baseUrl: 'http://127.0.0.1:9/v1', models: [] })
      const post = await fetch('/api/providers', { method: 'POST', headers: { 'content-type': 'application/json' }, body })
      const patch = await fetch('/api/providers/local-fake', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: '{"name":"x"}' })
      return [post.status, patch.status]
    })
    expect(viaHttp).toEqual([404, 404])
    expect(await app.window.evaluate(() => fetch('/api/providers').then((r) => r.text()))).toBe(providers)

    await app.dispose()
    // 关闭后检查落盘的每个文件（SQLite 库与 WAL、日志、Chromium 存储）都不含明文。
    const files = await persistedFiles(root)
    expect(files.some((f) => f.endsWith('coko.db'))).toBe(true)
    const leaking: string[] = []
    for (const file of files) if ((await readFile(file)).includes(secret)) leaking.push(file)
    expect(leaking).toEqual([])
  })

  it('系统加密不可用时创建供应商：整次提交被拒绝，表单保留草稿并提示原因；库中没有该 Provider 与密文', async () => {
    const root = await tempDir('coko-settings-')
    const secret = 'sk-e2e-no-encryption-5f1d'
    const app = await launch(root)
    // 只替换 safeStorage 的可用性：main 的一次提交在加密前拒绝，不发 provider.save（ADR 0010）。
    await app.app.evaluate(({ safeStorage }) => {
      safeStorage.isEncryptionAvailable = () => false
    })
    await app.window.getByRole('button', { name: /^(Settings|设置)$/ }).click()
    await dialog(app).locator('[data-section="models"]').click()
    await dialog(app)
      .getByRole('button', { name: /^(Add model provider|添加模型供应商)$/ })
      .click()
    const form = app.window.locator('[data-provider-form]')
    await form.locator('input[name="providerId"]').fill('local-locked')
    await form.locator('input[name="name"]').fill('Local locked')
    await form.locator('input[name="baseUrl"]').fill('http://127.0.0.1:9/v1')
    await form.locator('[data-model-add]').click()
    await form.locator('[data-model-row] input[name="modelId"]').fill('m1')
    await form.locator('input[name="credential"]').fill(secret)
    await form.locator('button[type="submit"]').click()
    await expect
      .poll(() => form.getByRole('alert').textContent())
      .toMatch(/^(System encryption is unavailable\. Nothing was saved\.|系统加密不可用，未保存任何内容)$/)
    // 草稿保留，可以修改或重试。
    expect(await form.locator('input[name="providerId"]').inputValue()).toBe('local-locked')
    expect(await form.locator('[data-model-row] input[name="modelId"]').inputValue()).toBe('m1')
    expect(await app.window.evaluate(() => fetch('/api/providers').then((r) => r.json()))).toEqual({ providers: [] })

    await app.dispose()
    // 重新读取持久化状态：库中没有 Provider 与密文，库文件不含 Key。
    const files = await persistedFiles(root)
    const dbPath = files.find((f) => f.endsWith('coko.db'))!
    const db = new DatabaseSync(dbPath, { readOnly: true })
    try {
      expect(db.prepare('SELECT COUNT(*) AS n FROM providers').get()).toEqual({ n: 0 })
      expect(db.prepare('SELECT COUNT(*) AS n FROM provider_credentials').get()).toEqual({ n: 0 })
    } finally {
      db.close()
    }
    const leaking: string[] = []
    for (const file of files) if ((await readFile(file)).includes(secret)) leaking.push(file)
    expect(leaking).toEqual([])
  })

  it('主题与语言在重启后保留；revision 冲突时提示并保留选择', async () => {
    const root = await tempDir('coko-settings-')
    const first = await launch(root)
    await first.window.getByRole('button', { name: /^(Settings|设置)$/ }).click()
    // 选与系统语言不同的界面语言，确认保存的是用户的选择而不是默认值。
    const target = (await first.window.evaluate(() => document.documentElement.lang)) === 'en' ? 'zh' : 'en'
    await dialog(first).locator('[data-theme-option="dark"]').click()
    await dialog(first)
      .getByRole('radio', { name: target === 'zh' ? '中文' : 'English' })
      .click()
    await expect
      .poll(() => first.window.evaluate(() => fetch('/api/settings').then((r) => r.json())))
      .toMatchObject({
        settings: expect.arrayContaining([expect.objectContaining({ key: 'theme', value: 'dark' }), expect.objectContaining({ key: 'locale', value: target })]),
      })

    // 另一处写入 theme 使 revision 前进；界面再切换时以旧 revision 保存，得到冲突。
    await first.window.evaluate(async () => {
      const { settings } = (await fetch('/api/settings').then((r) => r.json())) as { settings: { key: string; revision: number }[] }
      const revision = settings.find((s) => s.key === 'theme')!.revision
      await fetch('/api/settings/theme', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ value: 'dark', expectedRevision: revision }),
      })
    })
    await dialog(first).locator('[data-theme-option="light"]').click()
    await first.window
      .getByText(/^(This setting was changed elsewhere\. Your choice is not saved yet\.|设置已在别处更改，你的选择尚未保存)$/)
      .waitFor({ timeout: 10_000 })
    expect(await dialog(first).locator('[data-theme-option="light"]').getAttribute('data-state')).toBe('on')
    expect(await first.window.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(false)
    // 服务端仍是另一处写入的值。
    expect(await first.window.evaluate(() => fetch('/api/settings').then((r) => r.json()))).toMatchObject({
      settings: expect.arrayContaining([expect.objectContaining({ key: 'theme', value: 'dark', revision: 2 })]),
    })
    // 重试以当前选择保存。
    await first.window.getByRole('button', { name: /^(Retry|重试)$/ }).click()
    await expect
      .poll(() => first.window.evaluate(() => fetch('/api/settings').then((r) => r.json())))
      .toMatchObject({
        settings: expect.arrayContaining([expect.objectContaining({ key: 'theme', value: 'light', revision: 3 })]),
      })
    // 再切回深色，作为重启后应看到的值。
    await dialog(first).locator('[data-theme-option="dark"]').click()
    await expect
      .poll(() => first.window.evaluate(() => fetch('/api/settings').then((r) => r.json())))
      .toMatchObject({
        settings: expect.arrayContaining([expect.objectContaining({ key: 'theme', value: 'dark', revision: 4 })]),
      })
    await first.dispose()

    const second = await launch(root)
    await expect.poll(() => second.window.evaluate(() => document.documentElement.classList.contains('dark')), { timeout: 15_000 }).toBe(true)
    await expect.poll(() => second.window.evaluate(() => document.documentElement.lang)).toBe(target === 'zh' ? 'zh-CN' : 'en')
    await second.window.getByRole('button', { name: target === 'zh' ? '设置' : 'Settings', exact: true }).waitFor()
  })

  // 真实模型：仅在测试宿主提供 DEEPSEEK_API_KEY 时运行。密钥由测试读取后经界面输入，与用户路径一致；Sidecar 不读取该变量
  // （harness 从子进程环境中剔除它），不写入日志或断言输出。
  it.skipIf(!process.env.DEEPSEEK_API_KEY)('真实 DeepSeek 凭据：经自定义 Provider 一次对话成功', async () => {
    const root = await tempDir('coko-real-')
    const workspace = join(root, 'workspace')
    await mkdir(workspace)
    const app = await launch(root)
    await addWorkspace(app, workspace)
    await app.window.getByRole('button', { name: /^(Settings|设置)$/ }).click()
    await dialog(app).locator('[data-section="models"]').click()
    await addCustomProvider(app, {
      id: 'deepseek',
      name: 'DeepSeek',
      baseUrl: 'https://api.deepseek.com',
      models: [{ id: 'deepseek-chat' }],
      secret: process.env.DEEPSEEK_API_KEY!,
    })
    await app.window.keyboard.press('Escape')
    await composer(app).click()
    await composer(app).fill('Reply with the single word: pong')
    await composer(app).press('Enter')
    await app.window.locator('[data-run-status], [data-action="send"]').last().waitFor({ timeout: 90_000 })
    await expect.poll(() => app.window.getByRole('article', { name: 'Coko' }).count(), { timeout: 90_000 }).toBeGreaterThan(0)
    expect(await app.window.locator('[data-run-status="error"]').count()).toBe(0)
  })
})
