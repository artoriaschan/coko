// 内置浏览器的跨票联合场景（docs/subsystems/builtin-browser.md）：真实 Electron、真实 <webview>、faux 模型，网页由本机 HTTP 服务提供。
// 一个新会话里经 /browser（按需加载开关保持打开，内置 Skill 让 browser 计为已加载）让 Agent 打开本机表单页、读状态、按 id 输入并提交；
// 第一次访问站点时出现站点审批卡，允许后脚本从原处继续；脚本随后在第二个网页上等待页面变化，期间用户切到另一个 Session，
// 原 Session 的脚本照常读到变化且网页没有重新加载（AC-33 的完整场景）；重启后网页列表与登录态还在；清除浏览数据后退出登录。
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchApp, waitConnected } from './harness.ts'

const FORM = `<title>Form</title><h1>Sign in</h1><form method="post" action="/submit">
<label>Name <input name="name"></label> <button>Send</button></form>`

/** 本机站点：/submit 记录表单、写入登录 cookie 并跳到 /account；/account 按 cookie 显示是否登录；/ticker 每 100 ms 问 /release 是否放行。 */
async function staticSite() {
  const requests: Array<{ path: string; at: number; cookie: string | undefined }> = []
  const submissions: string[] = []
  let released = false
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    requests.push({ path, at: Date.now(), cookie: req.headers.cookie })
    const html = (body: string) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body)
    if (path === '/form') return html(FORM)
    if (path === '/submit' && req.method === 'POST') {
      let body = ''
      req.on('data', (chunk: Buffer) => (body += chunk.toString()))
      req.on('end', () => {
        submissions.push(body)
        res.writeHead(303, { location: '/account', 'set-cookie': 'coko_e2e=signed-in; Max-Age=86400; Path=/; HttpOnly' }).end()
      })
      return
    }
    if (path === '/account') return html(req.headers.cookie?.includes('coko_e2e=signed-in') ? '<title>Signed in</title>' : '<title>Signed out</title>')
    if (path === '/ticker')
      return html(
        `<title>Ticker</title><script>window.loadedAt = Date.now(); setInterval(async () => { document.body.dataset.released = await (await fetch('/release')).text() }, 100)</script>`,
      )
    if (path === '/release') return res.writeHead(200, { 'content-type': 'text/plain' }).end(released ? 'yes' : 'no')
    res.writeHead(404).end()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  )
  return {
    origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`,
    requests,
    submissions,
    release: () => (released = true),
    count: (path: string) => requests.filter((r) => r.path === path).length,
  }
}

async function api<T>(page: Page, method: string, route: string, body?: unknown): Promise<T> {
  return page.evaluate(
    async ({ method, route, body }) => {
      const response = await fetch(route, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${await response.text()}`)
      return response.status === 204 ? undefined : response.json()
    },
    { method, route, body },
  ) as Promise<T>
}

type Entry = { kind: string; payload: Record<string, unknown> }
const entries = async (page: Page, id: string) => (await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${id}`)).entries
const rightPanel = (page: Page) => page.getByRole('region', { name: /^(侧边栏|Sidebar)$/ })
const showSession = (page: Page, id: string) => page.locator(`[data-session-id="${id}"]`).first().click()

it(
  'Electron: /browser 让 Agent 打开本机表单、读状态、填写并提交，途中允许站点审批；切到另一个 Session 后脚本继续读到变化；重启后网页列表与登录态还在；清除浏览数据后退出登录',
  { timeout: 180_000 },
  async () => {
    const site = await staticSite()
    const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-acceptance-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const workspace = join(root, 'workspace')
    await mkdir(workspace)
    const code = [
      `await tabs.open('${site.origin}/form')`,
      'const state = await bu.state()',
      "const id = (label) => Number(state.split('\\n').find((line) => line.endsWith(label)).match(/\\d+/)[0])",
      "await bu.type(id('textbox \"Name\"'), 'Ada Lovelace')",
      'text(await bu.click(id(\'button "Send"\')))',
      `await tabs.open('${site.origin}/ticker')`,
      "const loadedAt = await page.evaluate('window.loadedAt')",
      'await page.waitFor(\'document.body.dataset.released === "yes"\', { timeoutMs: 60000 })',
      "return { released: true, reloaded: (await page.evaluate('window.loadedAt')) !== loadedAt }",
    ].join('\n')
    const script = join(root, 'faux.json')
    await writeFile(
      script,
      JSON.stringify({
        responses: [{ content: [{ type: 'toolCall', name: 'browser', id: 'j1', arguments: { code, timeout_ms: 120_000 } }] }, { content: 'done' }],
      }),
    )
    let launched = await launchApp({ COKO_FAUX_SCRIPT: script }, { dir: root })
    onTestFinished(() => launched.dispose())
    let page = launched.window
    await waitConnected(page)
    const { id: workspaceId } = await api<{ id: string }>(page, 'POST', '/api/workspaces', { path: workspace, name: 'Acceptance' })
    const { id: alpha } = await api<{ id: string }>(page, 'POST', '/api/sessions', { workspaceId, title: 'Alpha' })
    const { id: beta } = await api<{ id: string }>(page, 'POST', '/api/sessions', { workspaceId, title: 'Beta' })
    await page.reload()
    await waitConnected(page)
    await showSession(page, alpha)

    // 新会话、default 模式、按需加载开关保持打开：/browser 展开内置 Skill 并让 browser 计为已加载。
    await api(page, 'POST', `/api/sessions/${alpha}/messages`, { text: `/browser sign in on ${site.origin}/form` })
    const card = page.getByRole('region', { name: /^(允许 Agent 在 127\.0\.0\.1 上读取和操作？|Allow the agent to read and act on 127\.0\.0\.1\?)$/ })
    await card.waitFor({ timeout: 30_000 })
    expect(await card.textContent()).toContain('tabs.open')
    expect(site.requests).toEqual([])
    const committed = await entries(page, alpha)
    expect(committed.find((entry) => entry.kind === 'command')?.payload).toMatchObject({ name: 'browser', source: 'skill' })
    expect(committed.find((entry) => entry.kind === 'tool_load')?.payload).toMatchObject({ names: ['browser'], source: 'skill', skill: 'browser' })
    await card.getByRole('button', { name: /^(允许一次|Allow once)$/ }).click()

    // 脚本从原处继续：表单提交到服务端；随后脚本在第二个网页上等待放行。第一次使用时右栏展开并选中脚本打开的第一个网页（BR-14）。
    await expect.poll(() => site.submissions, { timeout: 30_000 }).toEqual(['name=Ada+Lovelace'])
    await expect.poll(() => site.count('/release'), { timeout: 30_000 }).toBeGreaterThan(3)
    const panel = rightPanel(page)
    await panel.getByRole('tab', { name: 'Signed in', exact: true }).waitFor()
    await panel.getByRole('tab', { name: 'Ticker', exact: true }).waitFor()

    // 用户切到 Beta：Alpha 的网页不在 Beta 的右栏里，仍在轮询；放行后 Alpha 的脚本读到变化，网页没有重新加载。
    await showSession(page, beta)
    await expect.poll(() => rightPanel(page).getByRole('tab', { name: 'Ticker', exact: true }).count()).toBe(0)
    const switchedAt = Date.now()
    await expect.poll(() => site.requests.filter((r) => r.path === '/release' && r.at > switchedAt + 1000).length, { timeout: 10_000 }).toBeGreaterThan(0)
    site.release()
    await expect.poll(async () => (await entries(page, alpha)).filter((entry) => entry.kind === 'run_end').length, { timeout: 30_000 }).toBe(1)
    const result = (await entries(page, alpha)).find((entry) => entry.kind === 'message' && entry.payload.toolCallId === 'j1')!.payload as {
      isError: boolean
      content: { text?: string }[]
    }
    const lines = result.content
      .map((block) => block.text ?? '')
      .join('\n')
      .split('\n')
    expect(result.isError).toBe(false)
    expect(lines.some((line) => new RegExp(`^\\[ok\\] click \\[\\d+\\] button "Send" -> navigated to ${site.origin}/account$`).test(line))).toBe(true)
    expect(lines).toContain('[return] {"released":true,"reloaded":false}')
    expect(site.count('/ticker')).toBe(1)
    expect((await entries(page, alpha)).filter((entry) => entry.kind === 'approval_request')).toHaveLength(1)

    // 重启：网页列表恢复，只有选中的网页加载，请求带着登录 cookie。
    await launched.dispose()
    const before = site.requests.length
    launched = await launchApp({ COKO_FAUX_SCRIPT: script }, { dir: root })
    page = launched.window
    await waitConnected(page)
    await showSession(page, alpha)
    const restored = rightPanel(page)
    if (!(await restored.isVisible())) await page.getByRole('button', { name: /^(打开侧边栏|Open sidebar)$/ }).click()
    await expect.poll(() => restored.getByRole('tab').allTextContents()).toEqual(['Signed in', 'Ticker'])
    await expect
      .poll(() =>
        site.requests
          .slice(before)
          .filter((r) => r.path !== '/release')
          .map((r) => [r.path, r.cookie]),
      )
      .toEqual([['/account', 'coko_e2e=signed-in']])

    // 清除浏览数据：已打开的网页重新加载，不再带 cookie，页面显示已退出。
    await page.getByRole('button', { name: /^(Settings|设置)$/ }).click()
    const settings = page.locator('[data-settings-page]')
    await settings.locator('[data-section="browser"]').click()
    await settings.getByRole('button', { name: /^(清除浏览数据|Clear browsing data)$/ }).click()
    await page
      .getByRole('alertdialog')
      .getByRole('button', { name: /^(清除|Clear)$/ })
      .click()
    await page.getByText(/^(已清除浏览数据|Browsing data cleared)$/).waitFor()
    await expect
      .poll(() =>
        site.requests
          .slice(before)
          .filter((r) => r.path === '/account')
          .map((r) => r.cookie),
      )
      .toEqual(['coko_e2e=signed-in', undefined])
    await settings.getByRole('button', { name: /^(返回应用|Back to app)$/ }).click()
    await restored.getByRole('tab', { name: 'Signed out', exact: true }).waitFor()
  },
)
