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
  'Electron: 允许访问 A 的脚本经 page.cdp 读不到 B 的 cookie（A 嵌入 B 的 iframe 时也一样），名单命令与 file 导航被拒，名单外命令返回真实值',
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
    // browser 是按需工具：关闭按需加载，faux 模型第一轮直接调用它。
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

const rightPanel = (page: Page) => page.getByRole('region', { name: /^(侧边栏|Sidebar)$/ })

it(
  'Electron: 其他主机名的 iframe 读不到（状态文本只有一行、原始 CDP 够不到其框架与节点）；跨站 iframe 里的密码框拒绝 typeText；页面拿不到 prompt 的报告通道；空白页不能嵌入 iframe',
  { timeout: 180_000 },
  async () => {
    // 一个服务按 Host 区分三个站点：a.localhost 与 b.localhost 同属 localhost（eTLD+1 相同，按站点隔离时同进程），127.0.0.1 跨站。
    const hits: string[] = []
    const port = await serve((req, res) => {
      const host = String(req.headers.host ?? '').split(':')[0]
      const path = new URL(req.url ?? '/', 'http://x').pathname
      hits.push(`${host}${path}`)
      const html = (body: string, headers: Record<string, string> = {}) =>
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...headers }).end(body)
      if (host === 'a.localhost' && path === '/')
        return html(
          `<title>A</title><p>Outer page</p>
<iframe id="sub" onload="this.dataset.loaded = 1" src="http://b.localhost:${port}/frame" style="position:absolute;left:0;top:100px;width:300px;height:100px"></iframe>
<iframe id="cross" onload="this.dataset.loaded = 1" src="http://127.0.0.1:${port}/pw" style="position:absolute;left:0;top:300px;width:300px;height:100px;border:0"></iframe>`,
        )
      if (host === 'b.localhost' && path === '/frame')
        return html('<title>B</title><p>SECRET-B-TEXT</p><input id="b" value="b-field-value">', { 'set-cookie': 'b_secret=bravo-test-value; Path=/' })
      if (host === '127.0.0.1' && path === '/pw')
        return html('<title>PW</title><input id="pw" type="password" style="position:absolute;left:0;top:0;width:200px;height:30px;margin:0">')
      if (path === '/blank-frame') return html('<p>loaded into a blank page</p>')
      res.writeHead(404).end()
    })
    const originA = `http://a.localhost:${port}`

    const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-frames-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const workspace = join(root, 'workspace')
    await mkdir(workspace)
    const refused = (call: string) => `try { await ${call}; text('allowed: ${call.replace(/'/g, '')}') } catch (error) { text('refused: ' + error.message) }`
    const frames = [
      `await tabs.open('${originA}/')`,
      `await page.waitFor("[...document.querySelectorAll('iframe')].every((frame) => frame.dataset.loaded)", { timeoutMs: 10000 })`,
      'const state = await bu.state()',
      "text('state has secret: ' + state.includes('SECRET-B-TEXT'))",
      "text('iframe lines: ' + state.split('\\n').filter((line) => line.startsWith('[iframe ')).join(' | '))",
      // b.localhost 的框架在另一个进程里，不在框架树中；它的 frameId 取自 iframe 元素。
      "const doc = await page.cdp('DOM.getDocument', { depth: -1, pierce: true })",
      'const owners = []',
      "const visit = (node) => { if (node.nodeName === 'IFRAME') owners.push(node); (node.children || []).forEach(visit) }",
      'visit(doc.root)',
      "const sub = owners.find((node) => (node.attributes || []).includes('sub'))",
      refused("page.cdp('Page.createIsolatedWorld', { frameId: sub.frameId })"),
      refused("page.cdp('Page.captureSnapshot')"),
      "text('pierce has secret: ' + JSON.stringify(doc).includes('SECRET-B-TEXT'))",
      // 逐个试 backendNodeId：能解析到的节点都不在 b.localhost 的文档里。
      'let leaked = 0',
      'for (let id = 1; id <= 300; id++) {',
      '  try {',
      "    const node = await page.cdp('DOM.resolveNode', { backendNodeId: id })",
      "    const where = await page.cdp('Runtime.callFunctionOn', { objectId: node.object.objectId, functionDeclaration: 'function () { return (this.ownerDocument || this).location.host }', returnByValue: true })",
      "    if (String(where.result.value).startsWith('b.localhost')) leaked++",
      '  } catch {}',
      '}',
      "text('resolved nodes in b.localhost: ' + leaked)",
      // 跨站 iframe 里的密码框：坐标点击让焦点进入它，typeText 被拒。
      'await page.clickAt(50, 315)',
      refused("page.typeText('test-only-value')"),
      // prompt 的报告通道不在页面的全局里；页面自己调用 prompt 仍照常报告。
      "text('binding: ' + await page.evaluate('typeof window.__cokoPrompt'))",
      "text('answer: ' + await page.evaluate(\"prompt('Your name?', 'Ada')\"))",
    ].join('\n')
    const blank = [
      "await tabs.get('2')",
      `await page.evaluate("const frame = document.createElement('iframe'); frame.src = '${originA}/blank-frame'; document.body.appendChild(frame); 1")`,
      "try { await page.waitFor('false', { timeoutMs: 1500 }) } catch {}",
      'return await page.info()',
    ].join('\n')
    const browser = (id: string, code: string) => ({ content: [{ type: 'toolCall', name: 'browser', id, arguments: { code } }] })
    const script = join(root, 'faux.json')
    await writeFile(
      script,
      JSON.stringify({
        responses: [
          { match: 'FRAMES', ...browser('f1', frames) },
          { match: 'FRAMES', content: 'frames' },
          { match: 'BLANK', ...browser('f2', blank) },
          { match: 'BLANK', content: 'blank' },
        ],
      }),
    )
    const launched = await launchApp({ COKO_FAUX_SCRIPT: script }, { dir: root })
    onTestFinished(() => launched.dispose())
    const page = launched.window
    await waitConnected(page)
    const { id: workspaceId } = await api<{ id: string }>(page, 'POST', '/api/workspaces', { path: workspace, name: 'Frames' })
    const { id: sessionId } = await api<{ id: string }>(page, 'POST', '/api/sessions', { workspaceId, title: 'Frames' })
    await api(page, 'PUT', `/api/sessions/${sessionId}/permission-mode`, { mode: 'full-access' })
    await api(page, 'PUT', '/api/config', { values: { mcp: { toolSearch: false } }, expectedRevision: 0 })
    await page.reload()
    await waitConnected(page)
    await page.locator(`[data-session-id="${sessionId}"]`).first().click()
    const entries = async () => (await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${sessionId}`)).entries
    const resultLines = async (toolCallId: string) => {
      const message = (await entries()).find((entry) => entry.kind === 'message' && entry.payload.toolCallId === toolCallId)?.payload as
        | { content: { text: string }[] }
        | undefined
      return (message?.content.map((block) => block.text).join('\n') ?? '').split('\n')
    }

    await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'FRAMES' })
    await expect.poll(async () => (await entries()).filter((entry) => entry.kind === 'run_end').length, { timeout: 90_000 }).toBe(1)
    const lines = await resultLines('f1')
    expect(lines).toContain('state has secret: false')
    expect(lines).toContain('iframe lines: [iframe b.localhost] | [iframe 127.0.0.1]')
    expect(lines).toContain('pierce has secret: false')
    expect(lines).toContain('resolved nodes in b.localhost: 0')
    expect(lines.filter((line) => line.startsWith('refused: '))).toEqual([
      `refused: page.cdp: Page.createIsolatedWorld can only target frames on a.localhost.`,
      'refused: page.cdp: Page.captureSnapshot is not available in the built-in browser.',
      'refused: This field is a password input. Ask the user to type it in the browser panel.',
    ])
    expect(lines).toContain('binding: undefined')
    expect(lines).toContain('answer: Ada')
    expect(lines).toContain('[dialog] page.evaluate: prompt "Your name?" (answered "Ada")')

    // 用户新开一个空白网页（没有站点，函数不经站点许可）：脚本往里面注入的 iframe 不加载。
    const panel = rightPanel(page)
    if (!(await panel.isVisible())) await page.getByRole('button', { name: /^(打开侧边栏|Open sidebar)$/ }).click()
    await panel.waitFor()
    await panel.getByRole('button', { name: /^(新标签页|New tab)$/ }).click()
    await panel.getByRole('button', { name: /^(浏览器|Browser)$/ }).click()
    await expect.poll(async () => (await page.evaluate(() => window.coko!.listBrowserPages()))[sessionId]?.length).toBe(2)
    await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'BLANK' })
    await expect.poll(async () => (await entries()).filter((entry) => entry.kind === 'run_end').length, { timeout: 60_000 }).toBe(2)
    expect((await resultLines('f2')).join('\n')).toContain('"url":"about:blank"}')
    expect(hits.filter((hit) => hit.endsWith('/blank-frame'))).toEqual([])
  },
)
