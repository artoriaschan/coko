// page.cdp 与拒绝名单在真实应用里（docs/subsystems/builtin-browser.md#原始-cdp）：真实 Electron、打包后的 Sidecar、真实 <webview>，两个本机站点
// 127.0.0.1（A）与 localhost（B）由本机 HTTP 服务提供，模型为 faux。被允许操作 A 的脚本经 page.cdp 读不到 B 的 cookie，即使 A 嵌入了 B 的
// iframe；名单里的命令与指向 file: 的导航被拒；名单外的命令返回真实页面的值。
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type RequestListener } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { launchApp, waitConnected } from './harness.ts'

async function serve(handler: RequestListener) {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  )
  return (server.address() as { port: number }).port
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

it(
  'Electron: 允许访问 A 的脚本经 page.cdp 读不到 B 的 cookie（A 嵌入 B 的 iframe 时也一样），名单命令与 file 导航被拒，名单外命令返回真实值（AC-28、AC-39 的 page.cdp）',
  { timeout: 120_000 },
  async () => {
    // B：顶层访问时写入 cookie b_secret。
    const portB = await serve((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'b_secret=bravo-test-value; Path=/' }).end('<title>B</title><p>B</p>')
    })
    const originB = `http://localhost:${portB}`
    // A：写入 HttpOnly cookie a_token，并嵌入 B 的 iframe。
    const portA = await serve((req, res) => {
      res
        .writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'set-cookie': 'a_token=alpha-test-value; Path=/; HttpOnly' })
        .end(`<title>A</title><p>A</p><iframe src="${originB}/frame"></iframe>`)
    })
    const originA = `http://127.0.0.1:${portA}`

    const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-cdp-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const workspace = join(root, 'workspace')
    await mkdir(workspace)
    const refused = (call: string) => `try { await ${call}; text('allowed: ${call.replace(/'/g, '')}') } catch (error) { text('refused: ' + error.message) }`
    const code = [
      `await tabs.open('${originB}/')`,
      `await tabs.open('${originA}/')`,
      "const cookies = await page.cdp('Network.getCookies')",
      "text('cookies: ' + cookies.cookies.map((cookie) => cookie.name + '=' + cookie.value).join(','))",
      refused("page.cdp('Network.getAllCookies')"),
      refused(`page.cdp('Network.getCookies', { urls: ['${originB}/'] })`),
      refused("page.cdp('Storage.getCookies')"),
      refused("page.cdp('Target.getTargets')"),
      refused("page.cdp('Page.navigate', { url: 'file:///etc/hosts' })"),
      "const title = await page.cdp('Runtime.evaluate', { expression: 'document.title', returnByValue: true })",
      'return [title.result.value, (await page.info()).url]',
    ].join('\n')
    const script = join(root, 'faux.json')
    await writeFile(
      script,
      JSON.stringify({ responses: [{ content: [{ type: 'toolCall', name: 'browser', id: 'c1', arguments: { code } }] }, { content: 'done' }] }),
    )
    const launched = await launchApp({ COKO_FAUX_SCRIPT: script }, { dir: root })
    onTestFinished(() => launched.dispose())
    const page = launched.window
    await waitConnected(page)
    const { id: workspaceId } = await api<{ id: string }>(page, 'POST', '/api/workspaces', { path: workspace, name: 'Raw CDP' })
    const { id: sessionId } = await api<{ id: string }>(page, 'POST', '/api/sessions', { workspaceId, title: 'CDP' })
    // full-access 放行全部站点：拒绝名单不受模式影响。
    await api(page, 'PUT', `/api/sessions/${sessionId}/permission-mode`, { mode: 'full-access' })
    // browser 是按需工具：关闭按需加载，faux 模型第一轮直接调用它（BR-55）。
    await api(page, 'PUT', '/api/config', { values: { mcp: { toolSearch: false } }, expectedRevision: 0 })
    await page.reload()
    await waitConnected(page)
    await page.locator(`[data-session-id="${sessionId}"]`).first().click()

    await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'raw cdp' })
    const entries = async () => (await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${sessionId}`)).entries
    await expect.poll(async () => (await entries()).filter((entry) => entry.kind === 'run_end').length, { timeout: 30_000 }).toBe(1)
    const result = (await entries()).find((entry) => entry.kind === 'message' && entry.payload.toolCallId === 'c1')?.payload as
      | { content: { text: string }[] }
      | undefined
    const lines = (result?.content.map((block) => block.text).join('\n') ?? '').split('\n')
    expect(lines).toContain('cookies: a_token=alpha-test-value')
    expect(lines.filter((line) => line.startsWith('refused: '))).toEqual([
      'refused: page.cdp: Network.getAllCookies is not available in the built-in browser.',
      'refused: page.cdp: Network.getCookies is not available in the built-in browser.',
      'refused: page.cdp: Storage.getCookies is not available in the built-in browser.',
      'refused: page.cdp: Target.getTargets is not available in the built-in browser.',
      "refused: The built-in browser can't open this address.",
    ])
    expect(lines.filter((line) => line.startsWith('allowed: '))).toEqual([])
    expect(lines).toContain(`[return] ["A","${originA}/"]`)
  },
)
