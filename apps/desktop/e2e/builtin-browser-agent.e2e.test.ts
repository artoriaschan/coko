// browser 工具在真实应用里（docs/subsystems/builtin-browser.md 的 Agent 侧）：真实 Electron、打包后的 Sidecar（dist/sidecar 的 QuickJS wasm 与
// 工作线程入口）、真实 <webview>，网页由本机 HTTP 服务提供，模型为 faux。脚本的 page 缺省指向用户在右栏选中的网页（渲染层上报选中项）；
// 脚本新开的网页出现在该 Session 的右栏，服务端收到它的请求。
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { desktopLogPath, launchApp, waitConnected } from './harness.ts'

const ADDRESS = /^(输入网址|Enter a URL)$/

/** 其余页面函数的试验页：console 输出、确认框、文本框与密码框、可滚动的长页面。 */
const PLAY = `<title>Play</title><h1>Play</h1>
<input id="q" style="position:absolute;left:20px;top:80px;width:200px;height:30px">
<input id="pw" type="password" style="position:absolute;left:20px;top:130px;width:200px;height:30px">
<button id="del" style="position:absolute;left:20px;top:180px;width:120px;height:30px" onclick="document.body.dataset.deleted = confirm('Delete the draft?')">Delete</button>
<div style="height:5000px"></div>
<script>console.log('page says hi'); console.warn('careful')</script>`

const FORM = `<title>Form</title><h1>Sign up</h1><form method="post" action="/submit">
<label>Name <input name="name"></label> <label>Secret <input type="password" name="secret"></label> <button>Send</button></form>`

async function staticSite() {
  const paths: string[] = []
  /** 服务端收到的表单提交（原始请求体）。 */
  const submissions: string[] = []
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    paths.push(path)
    if (path === '/form') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(FORM)
    if (path === '/play') return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(PLAY)
    if (path === '/submit' && req.method === 'POST') {
      let body = ''
      req.on('data', (chunk: Buffer) => (body += chunk.toString()))
      req.on('end', () => {
        submissions.push(body)
        const name = new URLSearchParams(body).get('name') ?? ''
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<title>Thanks</title><p>Thanks ${name.replace(/[<&]/g, '')}</p>`)
      })
      return
    }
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
  return { origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`, paths, submissions }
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
  // browser 是按需工具：关闭按需加载，faux 模型第一轮直接调用它（BR-55）。
  await api(page, 'PUT', '/api/config', { values: { mcp: { toolSearch: false } }, expectedRevision: 0 })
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

it(
  'Electron: 脚本读状态、按 id 输入并点击提交，服务端收到表单；密码框被拒；调试会话分离或网页崩溃后下一次调用重新附着（AC-30 的页面操作）',
  { timeout: 120_000 },
  async () => {
    const site = await staticSite()
    const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-form-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const workspace = join(root, 'workspace')
    await mkdir(workspace)
    const browser = (id: string, code: string) => ({ content: [{ type: 'toolCall', name: 'browser', id, arguments: { code } }] })
    // 脚本从状态文本里按行尾找控件的 id。
    const fill = [
      `await tabs.open('${site.origin}/form')`,
      'const state = await bu.state()',
      'text(state)',
      "const id = (label) => Number(state.split('\\n').find((line) => line.endsWith(label)).match(/\\d+/)[0])",
      "try { await bu.type(id('textbox \"Secret\"'), 'test-only-value') } catch (error) { text('refused: ' + error.message) }",
      "text(await bu.type(id('textbox \"Name\"'), 'Ada Lovelace'))",
      'return await bu.click(id(\'button "Send"\'))',
    ].join('\n')
    const script = join(root, 'faux.json')
    await writeFile(
      script,
      JSON.stringify({
        responses: [
          { match: 'FILL', ...browser('f1', fill) },
          { match: 'FILL', content: 'filled' },
          { match: 'AFTER-DETACH', ...browser('f2', 'text(await bu.state())') },
          { match: 'AFTER-DETACH', content: 'read' },
          { match: 'AFTER-CRASH', ...browser('f3', `await page.goto('${site.origin}/form')\ntext(await bu.state())`) },
          { match: 'AFTER-CRASH', content: 'reloaded' },
        ],
      }),
    )
    const launched = await launchApp({ COKO_FAUX_SCRIPT: script }, { dir: root })
    onTestFinished(() => launched.dispose())
    const page = launched.window
    await waitConnected(page)
    const { id: workspaceId } = await api<{ id: string }>(page, 'POST', '/api/workspaces', { path: workspace, name: 'Agent form' })
    const { id: sessionId } = await api<{ id: string }>(page, 'POST', '/api/sessions', { workspaceId, title: 'Form' })
    await api(page, 'PUT', `/api/sessions/${sessionId}/permission-mode`, { mode: 'full-access' })
    // browser 是按需工具：关闭按需加载，faux 模型第一轮直接调用它（BR-55）。
    await api(page, 'PUT', '/api/config', { values: { mcp: { toolSearch: false } }, expectedRevision: 0 })
    await page.reload()
    await waitConnected(page)
    await page.locator(`[data-session-id="${sessionId}"]`).first().click()
    const runEnds = async () =>
      (await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${sessionId}`)).entries.filter((entry) => entry.kind === 'run_end').length

    await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'FILL' })
    await expect.poll(runEnds, { timeout: 30_000 }).toBe(1)
    const filled = (await toolResult(page, sessionId, 'f1')) ?? ''
    const lines = filled.split('\n')
    expect(lines).toContain(`[state] Form | ${site.origin}/form`)
    expect(lines).toContain('## Sign up')
    expect(lines.some((line) => /^\[\d+\] textbox "Name"$/.test(line))).toBe(true)
    expect(lines).toContain('refused: This field is a password input. Ask the user to type it in the browser panel.')
    expect(lines.some((line) => /^\[ok\] type \[\d+\] textbox "Name" = "Ada Lovelace" -> page changed$/.test(line))).toBe(true)
    // 跳转的回执只有新网址，没有新页面的内容。
    const ended = lines.find((line) => line.startsWith('[return] '))
    expect(JSON.parse(ended!.slice('[return] '.length))).toMatch(new RegExp(`^\\[ok\\] click \\[\\d+\\] button "Send" -> navigated to ${site.origin}/submit$`))
    expect(filled).not.toContain('Thanks')
    // 服务端收到的表单：名字是脚本输入的，密码框是空的。
    expect(site.submissions).toEqual(['name=Ada+Lovelace&secret='])

    // 调试会话被分离（不是网页关闭）后，下一次调用重新附着。
    await launched.app.evaluate(({ webContents }) => {
      for (const guest of webContents.getAllWebContents()) if (guest.getType() === 'webview') guest.debugger.detach()
    })
    await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'AFTER-DETACH' })
    await expect.poll(runEnds, { timeout: 30_000 }).toBe(2)
    const afterDetach = (await toolResult(page, sessionId, 'f2')) ?? ''
    expect(afterDetach).toContain(`[state] Thanks | ${site.origin}/submit\nThanks Ada Lovelace\n[/state]`)

    // 网页的渲染进程崩溃后，导航重建网页进程，之后的读取照常。
    await launched.app.evaluate(({ webContents }) => {
      for (const guest of webContents.getAllWebContents()) if (guest.getType() === 'webview') guest.forcefullyCrashRenderer()
    })
    await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'AFTER-CRASH' })
    await expect.poll(runEnds, { timeout: 30_000 }).toBe(3)
    const afterCrash = (await toolResult(page, sessionId, 'f3')) ?? ''
    expect(afterCrash.split('\n').some((line) => /^\[\d+\] textbox "Name"$/.test(line))).toBe(true)

    // 主动分离之后在下一条命令前重新附着一次；渲染进程崩溃不使会话分离，重建网页进程后原会话照常可用（实测）。桌面日志在退出时刷新。
    await launched.dispose()
    const log = await readFile(desktopLogPath(root), 'utf8')
    expect(log.match(/"debugger detached"/g)).toHaveLength(1)
    expect(log.match(/"debugger reattach"/g)).toHaveLength(1)
  },
)

it(
  'Electron: 默认模式下重复表单脚本——第一次访问站点时出现站点审批卡，点击允许一次后脚本继续，同一次调用的读状态、输入与点击不再询问（AC-31）',
  { timeout: 120_000 },
  async () => {
    const site = await staticSite()
    const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-approval-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const workspace = join(root, 'workspace')
    await mkdir(workspace)
    const code = [
      `await tabs.open('${site.origin}/form')`,
      'const state = await bu.state()',
      "const id = (label) => Number(state.split('\\n').find((line) => line.endsWith(label)).match(/\\d+/)[0])",
      "await bu.type(id('textbox \"Name\"'), 'Ada Lovelace')",
      'return await bu.click(id(\'button "Send"\'))',
    ].join('\n')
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
    // browser 是按需工具：关闭按需加载，faux 模型第一轮直接调用它（BR-55）。
    await api(page, 'PUT', '/api/config', { values: { mcp: { toolSearch: false } }, expectedRevision: 0 })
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
    const ended = ((await toolResult(page, sessionId, 'b1')) ?? '').split('\n').find((line) => line.startsWith('[return] '))
    expect(JSON.parse(ended!.slice('[return] '.length))).toMatch(new RegExp(`^\\[ok\\] click \\[\\d+\\] button "Send" -> navigated to ${site.origin}/submit$`))
    expect(site.submissions).toEqual(['name=Ada+Lovelace&secret='])
    const { entries } = await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${sessionId}`)
    expect(entries.filter((entry) => entry.kind === 'approval_request')).toHaveLength(1)
  },
)

it(
  'Electron: page.evaluate 与 page.console 读真实页面；函数对象被拒、同步死循环 5 秒后抛错且网页仍可用；坐标点击触发的 confirm 进入回执；密码框拒绝 typeText；未选中的网页、右栏收起且 Session 不在主区时的网页都能截图（AC-39、AC-44、AC-36 的对话框回执、AC-16 的截图、BR-10）',
  { timeout: 120_000 },
  async () => {
    const site = await staticSite()
    const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-play-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const workspace = join(root, 'workspace')
    await mkdir(workspace)
    const browser = (id: string, code: string) => ({ content: [{ type: 'toolCall', name: 'browser', id, arguments: { code } }] })
    const play = [
      `const first = await tabs.open('${site.origin}/play')`,
      "text('title: ' + await page.evaluate('document.title'))",
      "text('console: ' + JSON.stringify(await page.console()))",
      "text('again: ' + JSON.stringify(await page.console()))",
      "try { await page.evaluate(() => document.title) } catch (error) { text('function: ' + error.message) }",
      'const started = Date.now()',
      "try { await page.evaluate('(() => { while (true) {} })()') } catch (error) { text('loop: ' + error.message) }",
      "text('loop seconds: ' + Math.round((Date.now() - started) / 1000))",
      "text('after loop: ' + await page.evaluate('(n) => n + 1', 41))",
      // 坐标点击按钮：页面弹出 confirm，被自动接受。
      'text(await page.clickAt(80, 195))',
      "text('deleted: ' + await page.evaluate('document.body.dataset.deleted'))",
      'await page.waitFor(\'document.body.dataset.deleted === "true"\')',
      // 点击文本框后向焦点输入，按 Tab 把焦点移到密码框，typeText 被拒。
      'await page.clickAt(120, 95)',
      "text(await page.typeText('hello'))",
      "text('q: ' + await page.evaluate('document.getElementById(\"q\").value'))",
      "await page.pressKey('Tab')",
      "try { await page.typeText('test-only-value') } catch (error) { text('password: ' + error.message) }",
      "text('pw: ' + JSON.stringify(await page.evaluate('document.getElementById(\"pw\").value')))",
      'await page.scroll(300, 300, 800)',
      "await page.waitFor('scrollY > 0', { timeoutMs: 3000 })",
      "text('snapshot has button: ' + (await page.snapshot()).some((node) => node.role === 'button' && node.name === 'Delete'))",
      // 第一次使用时右栏展开并选中第一个网页（BR-14）；再开的网页不被选中，对它截图：未选中的网页照常截图。
      `await tabs.open('${site.origin}/agent')`,
      'return await page.screenshot()',
    ].join('\n')
    const script = join(root, 'faux.json')
    await writeFile(
      script,
      JSON.stringify({
        input: ['text', 'image'],
        responses: [
          { match: 'PLAY', ...browser('p1', play) },
          { match: 'PLAY', content: 'played' },
          { match: 'HIDDEN', ...browser('p2', "await tabs.get('1')\nreturn await page.screenshot()") },
          { match: 'HIDDEN', content: 'shot' },
        ],
      }),
    )
    const launched = await launchApp({ COKO_FAUX_SCRIPT: script }, { dir: root })
    onTestFinished(() => launched.dispose())
    const page = launched.window
    await waitConnected(page)
    const { id: workspaceId } = await api<{ id: string }>(page, 'POST', '/api/workspaces', { path: workspace, name: 'Agent play' })
    const { id: sessionId } = await api<{ id: string }>(page, 'POST', '/api/sessions', { workspaceId, title: 'Play' })
    const { id: otherId } = await api<{ id: string }>(page, 'POST', '/api/sessions', { workspaceId, title: 'Other' })
    await api(page, 'PUT', `/api/sessions/${sessionId}/permission-mode`, { mode: 'full-access' })
    // browser 是按需工具：关闭按需加载，faux 模型第一轮直接调用它（BR-55）。
    await api(page, 'PUT', '/api/config', { values: { mcp: { toolSearch: false } }, expectedRevision: 0 })
    await page.reload()
    await waitConnected(page)
    await page.locator(`[data-session-id="${sessionId}"]`).first().click()
    const runEnds = async () =>
      (await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${sessionId}`)).entries.filter((entry) => entry.kind === 'run_end').length

    await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'PLAY' })
    await expect.poll(runEnds, { timeout: 60_000 }).toBe(1)
    const { entries } = await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${sessionId}`)
    const message = entries.find((entry) => entry.kind === 'message' && entry.payload.toolCallId === 'p1')?.payload as {
      isError: boolean
      content: { type: string; text?: string; data?: string; mimeType?: string }[]
    }
    const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text!] : [])).join('\n')
    const lines = text.split('\n')
    expect(message.isError).toBe(false)
    expect(lines).toContain('title: Play')
    // 未打包运行时 Electron 往每个网页的 console 写一条安全警告（打包后没有），不属于页面自身的输出。
    const logged = JSON.parse(lines.find((line) => line.startsWith('console: '))!.slice('console: '.length)) as { level: string; text: string }[]
    expect(logged.filter((entry) => !entry.text.includes('Electron Security Warning'))).toEqual([
      { level: 'info', text: 'page says hi' },
      { level: 'warning', text: 'careful' },
    ])
    expect(lines).toContain('again: []')
    expect(lines.find((line) => line.startsWith('function: '))).toContain('takes JavaScript source as a string, not a function')
    expect(lines).toContain('loop: page.evaluate: the code did not finish within 5 s and was stopped.')
    expect(Number(lines.find((line) => line.startsWith('loop seconds: '))!.slice('loop seconds: '.length))).toBeLessThanOrEqual(7)
    expect(lines).toContain('after loop: 42')
    expect(lines).toContain('[ok] clickAt (80, 195) -> page changed')
    expect(lines).toContain('deleted: true')
    // 对话框内容在触发它的那次函数的回执里。
    expect(lines).toContain('[dialog] page.clickAt: confirm "Delete the draft?" (accepted)')
    expect(lines.some((line) => /^\[ok\] typeText "hello" -> (page changed|no change)$/.test(line))).toBe(true)
    expect(lines).toContain('q: hello')
    expect(lines).toContain('password: This field is a password input. Ask the user to type it in the browser panel.')
    expect(lines).toContain('pw: ""')
    expect(lines).toContain('snapshot has button: true')
    const returned = JSON.parse(lines.find((line) => line.startsWith('[return] '))!.slice('[return] '.length)) as {
      image: number
      width: number
      height: number
    }
    expect(returned.image).toBe(1)
    expect(Math.max(returned.width, returned.height)).toBeLessThanOrEqual(1568)
    expect(Math.min(returned.width, returned.height)).toBeGreaterThan(0)
    const images = message.content.filter((block) => block.type === 'image')
    expect(images.map((image) => image.mimeType)).toEqual(['image/jpeg'])
    // JPEG 的 SOF0 段给出的尺寸与回执一致。
    const jpeg = Buffer.from(images[0]!.data!, 'base64')
    expect(jpeg.subarray(0, 2).toString('hex')).toBe('ffd8')
    const sof = jpeg.indexOf(Buffer.from([0xff, 0xc0]))
    expect([jpeg.readUInt16BE(sof + 7), jpeg.readUInt16BE(sof + 5)]).toEqual([returned.width, returned.height])
    // 截图时右栏展开、选中的是第一个网页，被截图的第二个网页未选中。
    const layout = () =>
      page.evaluate((id) => JSON.parse(localStorage.getItem(`coko.right-panel.v1.${id}`) ?? 'null') as { active: string; expanded: boolean } | null, sessionId)
    expect(await layout()).toMatchObject({ active: 'browser:1', expanded: true })

    // 收起右栏并切到另一个 Session：Play 的网页都不显示，对第一个网页截图照常返回。
    await rightPanel(page)
      .getByRole('button', { name: /^(收起侧边栏|Collapse sidebar)$/ })
      .click()
    await expect.poll(async () => (await layout())?.expanded).toBe(false)
    await page.locator(`[data-session-id="${otherId}"]`).first().click()
    await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'HIDDEN' })
    await expect.poll(runEnds, { timeout: 60_000 }).toBe(2)
    const hidden = (await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${sessionId}`)).entries.find(
      (entry) => entry.kind === 'message' && entry.payload.toolCallId === 'p2',
    )?.payload as { isError: boolean; content: { type: string; mimeType?: string }[] }
    expect(hidden.isError).toBe(false)
    expect(hidden.content.filter((block) => block.type === 'image').map((block) => block.mimeType)).toEqual(['image/jpeg'])
  },
)

it(
  'Electron: Agent 第一次使用浏览器时右栏展开并选中该网页，之后不改选中项；操作期间工具栏有提示，中断 Run 后消失；工具卡的站点跳到网页，网页关闭后不可点击（AC-34、BR-13、AC-30 的工具卡）',
  { timeout: 120_000 },
  async () => {
    const site = await staticSite()
    // /slow 两秒后返回（Agent 的 tabs.open 等它加载完）；/hang 不返回（中断 Run 时仍在加载）。
    const slow = createServer((req, res) => {
      const path = new URL(req.url ?? '/', 'http://localhost').pathname
      if (path === '/slow') setTimeout(() => res.writeHead(200, { 'content-type': 'text/html' }).end('<title>Slow page</title><p>slow</p>'), 2_000)
      else if (path !== '/hang') res.writeHead(404).end()
    })
    await new Promise<void>((resolve) => slow.listen(0, '127.0.0.1', resolve))
    onTestFinished(
      () =>
        new Promise<void>((resolve) => {
          slow.closeAllConnections()
          slow.close(() => resolve())
        }),
    )
    const slowOrigin = `http://127.0.0.1:${(slow.address() as { port: number }).port}`
    const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-reveal-'))
    onTestFinished(() => rm(root, { recursive: true, force: true }))
    const workspace = join(root, 'workspace')
    await mkdir(workspace)
    const browser = (id: string, code: string) => ({ content: [{ type: 'toolCall', name: 'browser', id, arguments: { code } }] })
    const script = join(root, 'faux.json')
    await writeFile(
      script,
      JSON.stringify({
        input: ['text', 'image'],
        responses: [
          { match: 'FIRST', ...browser('a1', `await tabs.open('${slowOrigin}/slow')\nawait page.screenshot()\nreturn await page.info()`) },
          { match: 'FIRST', content: 'first' },
          { match: 'SECOND', ...browser('a2', `await tabs.open('${site.origin}/agent')`) },
          { match: 'SECOND', content: 'second' },
          // 操作用户选中的网页（id 2），停在一直加载的地址上。
          { match: 'THIRD', ...browser('a3', `await tabs.get('2')\nawait page.goto('${slowOrigin}/hang')`) },
          { match: 'THIRD', content: 'never' },
        ],
      }),
    )
    const launched = await launchApp({ COKO_FAUX_SCRIPT: script }, { dir: root })
    onTestFinished(() => launched.dispose())
    const page = launched.window
    await waitConnected(page)
    const { id: workspaceId } = await api<{ id: string }>(page, 'POST', '/api/workspaces', { path: workspace, name: 'Agent reveal' })
    const { id: sessionId } = await api<{ id: string }>(page, 'POST', '/api/sessions', { workspaceId, title: 'Reveal' })
    await api(page, 'PUT', `/api/sessions/${sessionId}/permission-mode`, { mode: 'full-access' })
    // browser 是按需工具：关闭按需加载，faux 模型第一轮直接调用它（BR-55）。
    await api(page, 'PUT', '/api/config', { values: { mcp: { toolSearch: false } }, expectedRevision: 0 })
    await page.reload()
    await waitConnected(page)
    await page.locator(`[data-session-id="${sessionId}"]`).first().click()
    const panel = rightPanel(page)
    const layout = () =>
      page.evaluate((id) => JSON.parse(localStorage.getItem(`coko.right-panel.v1.${id}`) ?? 'null') as { active: string; expanded: boolean } | null, sessionId)
    expect((await layout())?.expanded ?? false).toBe(false)
    expect(await panel.isVisible()).toBe(false)
    const runEnds = async () =>
      (await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${sessionId}`)).entries.filter((entry) => entry.kind === 'run_end').length
    const hint = panel.getByRole('status', { name: /^(Agent 正在操作这个网页|The agent is working on this page)$/ })

    // 第一次使用：脚本还在等网页加载时右栏已展开并选中它，工具栏显示提示；调用结束后提示消失。
    await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'FIRST' })
    await hint.waitFor({ timeout: 10_000 })
    expect(await runEnds()).toBe(0)
    expect(await layout()).toMatchObject({ active: 'browser:1', expanded: true })
    await expect.poll(runEnds, { timeout: 30_000 }).toBe(1)
    await hint.waitFor({ state: 'detached' })
    await panel.getByRole('tab', { name: 'Slow page', exact: true }).waitFor()

    // 用户切到自己新开的网页；Agent 再开网页：选中项与展开状态不变。
    await panel.getByRole('button', { name: /^(新标签页|New tab)$/ }).click()
    await panel.getByRole('button', { name: /^(浏览器|Browser)$/ }).click()
    const address = panel.getByRole('textbox', { name: ADDRESS })
    await expect.poll(() => address.evaluate((element) => element === document.activeElement)).toBe(true)
    await address.fill(`${site.origin}/mine`)
    await address.press('Enter')
    await panel.getByRole('tab', { name: 'User page', exact: true }).waitFor()
    expect(await layout()).toMatchObject({ active: 'browser:2', expanded: true })
    await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'SECOND' })
    await expect.poll(runEnds, { timeout: 30_000 }).toBe(2)
    await panel.getByRole('tab', { name: 'Agent page', exact: true }).waitFor()
    expect(await layout()).toMatchObject({ active: 'browser:2', expanded: true })

    // Agent 操作用户正在看的网页：提示出现，用户照常使用地址栏；中断 Run 后提示消失，网页留在原处（tab 与选中项不变）。
    await api(page, 'POST', `/api/sessions/${sessionId}/messages`, { text: 'THIRD' })
    await hint.waitFor({ timeout: 10_000 })
    await address.fill(`${site.origin}/typed`)
    expect(await address.inputValue()).toBe(`${site.origin}/typed`)
    await api(page, 'POST', `/api/sessions/${sessionId}/abort`, {})
    await expect.poll(runEnds, { timeout: 30_000 }).toBe(3)
    await hint.waitFor({ state: 'detached' })
    expect(await layout()).toMatchObject({ active: 'browser:2', expanded: true })
    expect((await page.evaluate(() => window.coko!.listBrowserPages()))[sessionId]!.map((entry) => entry.id)).toEqual(['1', '2', '3'])

    // 工具卡：展开过程分组，第一次调用的卡片标题行是站点与操作；点击站点或截图缩略图跳到它打开的网页。
    const cards = page.locator('[data-slot="tool-card"][data-tool="browser"]')
    const first = cards.first()
    // 折叠的过程分组逐层展开（展开后才出现下一层），直到第一张卡片可见。
    await expect
      .poll(
        async () => {
          await page.evaluate(() =>
            document
              .querySelector<HTMLButtonElement>(
                '[data-slot="run-process-control"][aria-expanded="false"], [data-slot="process-group-header"][aria-expanded="false"]',
              )
              ?.click(),
          )
          return first.isVisible()
        },
        { timeout: 20_000 },
      )
      .toBe(true)
    await expect.poll(() => first.textContent()).toContain('127.0.0.1 · tabs.open, page.screenshot, page.info')
    await first.getByRole('button').first().click()
    const show = first.getByRole('button', { name: /^(在右栏查看 127\.0\.0\.1|Show 127\.0\.0\.1 in the sidebar)$/ })
    await show.click()
    await expect.poll(layout).toMatchObject({ active: 'browser:1', expanded: true })
    await expect.poll(() => panel.getByRole('tab', { name: 'Slow page', exact: true }).getAttribute('aria-selected')).toBe('true')
    // 截图缩略图（主进程截的真实图片）同样跳到该网页。
    await panel.getByRole('tab', { name: 'User page', exact: true }).click()
    await expect.poll(async () => (await layout())?.active).toBe('browser:2')
    const shot = first.getByRole('button', { name: /^(在右栏查看截图 1 的网页（127\.0\.0\.1）|Show the page of screenshot 1 \(127\.0\.0\.1\))$/ })
    await expect.poll(() => shot.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth)).toBeGreaterThan(0)
    await shot.click()
    await expect.poll(async () => (await layout())?.active).toBe('browser:1')

    // 网页关闭后站点不可点击。
    await panel.getByRole('button', { name: /^(关闭 ?Slow page|Close Slow page)$/ }).click()
    await show.waitFor({ state: 'detached' })
    await shot.waitFor({ state: 'detached' })
    expect(await first.locator('[data-browser-site][data-closed]').textContent()).toBe('127.0.0.1')
    expect(await first.locator('span[data-browser-screenshot] img').count()).toBe(1)
  },
)
