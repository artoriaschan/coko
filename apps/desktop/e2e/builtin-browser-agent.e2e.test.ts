// browser 工具在真实应用里（docs/subsystems/builtin-browser.md 的 Agent 侧）：真实 Electron、打包后的 Sidecar（dist/sidecar 的 QuickJS wasm 与
// 工作线程入口）、真实 <webview>，网页由本机 HTTP 服务提供，模型为 faux。脚本的 page 缺省指向用户在右栏选中的网页（渲染层上报选中项）；
// 脚本新开的网页出现在该 Session 的右栏，服务端收到它的请求。
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchApp, waitConnected } from './harness.ts'

const ADDRESS = /^(输入网址|Enter a URL)$/

async function staticSite() {
  const paths: string[] = []
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    paths.push(path)
    const page = { '/mine': 'User page', '/agent': 'Agent page' }[path]
    if (!page) return res.writeHead(404).end()
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<title>${page}</title><p>${page}</p>`)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  )
  return { origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`, paths }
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

const rightPanel = (page: Page) => page.getByRole('region', { name: /^(侧边栏|Sidebar)$/ })
type Entry = { kind: string; payload: Record<string, unknown> }
const toolResult = async (page: Page, sessionId: string, toolCallId: string) => {
  const { entries } = await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${sessionId}`)
  const message = entries.find((entry) => entry.kind === 'message' && entry.payload.toolCallId === toolCallId)?.payload as
    | { content: { text: string }[] }
    | undefined
  return message?.content.map((block) => block.text).join('\n')
}

it('Electron: 脚本的 page 指向右栏选中的网页；脚本新开的网页出现在本 Session 的右栏并加载', { timeout: 120_000 }, async () => {
  const site = await staticSite()
  const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-agent-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  const browser = (id: string, code: string) => ({ content: [{ type: 'toolCall', name: 'browser', id, arguments: { code } }] })
  const script = join(root, 'faux.json')
  await writeFile(
    script,
    JSON.stringify({
      responses: [
        { match: 'READ-SELECTED', ...browser('b1', 'return await page.info()') },
        { match: 'READ-SELECTED', content: 'read' },
        { match: 'OPEN-NEW', ...browser('b2', `const tab = await tabs.open('${site.origin}/agent')\nreturn [tab, await page.info()]`) },
        { match: 'OPEN-NEW', content: 'opened' },
      ],
    }),
  )
  const launched = await launchApp({ COKO_FAUX_SCRIPT: script }, { dir: root })
  onTestFinished(() => launched.dispose())
  const page = launched.window
  await waitConnected(page)
  const { id: workspaceId } = await api<{ id: string }>(page, 'POST', '/api/workspaces', { path: workspace, name: 'Agent browser' })
  const { id: sessionId } = await api<{ id: string }>(page, 'POST', '/api/sessions', { workspaceId, title: 'Agent' })
  await api(page, 'PUT', `/api/sessions/${sessionId}/permission-mode`, { mode: 'full-access' })
  await page.reload()
  await waitConnected(page)

  // 用户在右栏打开一个网页（右栏选中它）。
  await page.locator(`[data-session-id="${sessionId}"]`).first().click()
  const panel = rightPanel(page)
  if (!(await panel.isVisible())) await page.getByRole('button', { name: /^(打开侧边栏|Open sidebar)$/ }).click()
  await panel.waitFor()
  if (!(await panel.getByRole('button', { name: /^(浏览器|Browser)$/ }).isVisible())) await panel.getByRole('button', { name: /^(新标签页|New tab)$/ }).click()
  await panel.getByRole('button', { name: /^(浏览器|Browser)$/ }).click()
  const address = panel.getByRole('textbox', { name: ADDRESS })
  await expect.poll(() => address.evaluate((element) => element === document.activeElement)).toBe(true)
  await address.fill(`${site.origin}/mine`)
  await address.press('Enter')
  await panel.getByRole('tab', { name: 'User page', exact: true }).waitFor()

  const runEnds = async () =>
    (await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${sessionId}`)).entries.filter((entry) => entry.kind === 'run_end').length
  await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'READ-SELECTED' })
  await expect.poll(runEnds, { timeout: 30_000 }).toBe(1)
  expect(await toolResult(page, sessionId, 'b1')).toContain(`[return] {"title":"User page","url":"${site.origin}/mine"}`)

  await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'OPEN-NEW' })
  await expect.poll(runEnds, { timeout: 30_000 }).toBe(2)
  expect(await toolResult(page, sessionId, 'b2')).toContain(
    `[return] [{"id":"2","url":"${site.origin}/agent"},{"title":"Agent page","url":"${site.origin}/agent"}]`,
  )
  // 新网页是本 Session 右栏的一个 tab，网页容器加载了它。
  await panel.getByRole('tab', { name: 'Agent page', exact: true }).waitFor()
  expect(site.paths.filter((path) => path === '/agent')).toHaveLength(1)
  const listed = await page.evaluate(() => window.coko!.listBrowserPages())
  expect(listed[sessionId]!.map((entry) => [entry.id, entry.url, entry.title])).toEqual([
    ['1', `${site.origin}/mine`, 'User page'],
    ['2', `${site.origin}/agent`, 'Agent page'],
  ])
})

it('Electron: 默认模式下脚本第一次访问站点时出现站点审批卡，点击允许一次后脚本继续完成（AC-31）', { timeout: 120_000 }, async () => {
  const site = await staticSite()
  const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-approval-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  const code = `await tabs.open('${site.origin}/agent')\nreturn await page.info()`
  const script = join(root, 'faux.json')
  await writeFile(
    script,
    JSON.stringify({
      responses: [{ content: [{ type: 'toolCall', name: 'browser', id: 'b1', arguments: { code } }] }, { content: 'done' }],
    }),
  )
  const launched = await launchApp({ COKO_FAUX_SCRIPT: script }, { dir: root })
  onTestFinished(() => launched.dispose())
  const page = launched.window
  await waitConnected(page)
  const { id: workspaceId } = await api<{ id: string }>(page, 'POST', '/api/workspaces', { path: workspace, name: 'Site approval' })
  const { id: sessionId } = await api<{ id: string }>(page, 'POST', '/api/sessions', { workspaceId, title: 'Approval' })
  await api(page, 'PUT', `/api/sessions/${sessionId}/permission-mode`, { mode: 'default' })
  await page.reload()
  await waitConnected(page)
  await page.locator(`[data-session-id="${sessionId}"]`).first().click()

  await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'open the page' })
  const card = page.getByRole('region', { name: /^(允许 Agent 在 127\.0\.0\.1 上读取和操作？|Allow the agent to read and act on 127\.0\.0\.1\?)$/ })
  await card.waitFor({ timeout: 30_000 })
  await expect
    .poll(() => card.textContent())
    .toMatch(
      /允许后，Agent 可以读取这个站点的页面内容，并以你的登录身份点击、输入和执行脚本。|Once allowed, the agent can read pages on this site and click, type, and run scripts as you\./,
    )
  expect(await card.textContent()).toContain('tabs.open')
  // 审批之前主进程没有收到请求：网页没有打开，服务端没有收到它的请求。
  expect(site.paths).toEqual([])

  await card.getByRole('button', { name: /^(允许一次|Allow once)$/ }).click()
  const runEnds = async () =>
    (await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${sessionId}`)).entries.filter((entry) => entry.kind === 'run_end').length
  await expect.poll(runEnds, { timeout: 30_000 }).toBe(1)
  expect(await toolResult(page, sessionId, 'b1')).toContain(`[return] {"title":"Agent page","url":"${site.origin}/agent"}`)
  expect(site.paths.filter((path) => path === '/agent')).toHaveLength(1)
  const { entries } = await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${sessionId}`)
  expect(entries.filter((entry) => entry.kind === 'approval_request')).toHaveLength(1)
})
