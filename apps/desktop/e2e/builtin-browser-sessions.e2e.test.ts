// 内置浏览器的网页归属 Session（docs/subsystems/builtin-browser.md）：真实 Electron、真实 <webview>，网页由测试启动的本机 HTTP 服务提供，
// 以服务端收到的请求为判据。AC-33 的“页面没有重新加载”部分：切到别的 Session 后网页保持加载、心跳不中断，切回时不重新加载；
// 一个 Session 的右栏看不到其他 Session 的网页；分叉、交接产生的新 Session 没有网页，回退不改变已打开的网页；渲染层重新加载后网页从主进程的列表恢复并重新加载。
// AC-35：重启后 tab 恢复、顺序与选中项一致，未选中的网页没有请求，选中后加载并带着之前的 cookie；归档后再恢复列表仍在；永久删除后网页容器被销毁，
// pages.json 与右栏布局一并清除。伪造的容器（正确分区、未经浏览器页认领）不加载任何网址，10 秒后被关闭。
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { cokoHomeOf, desktopLogPath, launchApp, waitConnected, type LaunchedApp } from './harness.ts'

const ADDRESS = /^(输入网址|Enter a URL)$/

/** 本机静态页服务：记录每个请求的路径、时间与 Cookie 头。/beat-page 每 100 ms 向 /beat 发一次心跳。 */
async function staticSite() {
  const requests: Array<{ path: string; at: number; cookie: string | undefined }> = []
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    requests.push({ path: url.pathname, at: Date.now(), cookie: req.headers.cookie })
    const html = (body: string) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body)
    if (url.pathname === '/beat-page')
      return html(`<title>Beat</title><script>window.loadedAt = Date.now(); let n = 0; setInterval(() => fetch('/beat?n=' + n++), 100)</script>`)
    if (url.pathname === '/beat') return res.writeHead(204).end()
    if (url.pathname === '/login') {
      res.setHeader('set-cookie', 'coko_e2e=signed-in; Max-Age=86400; Path=/; HttpOnly')
      return html('<title>Signed in</title>')
    }
    if (url.pathname === '/a') return html('<title>Page A</title>')
    if (url.pathname === '/rogue') return html('<title>Rogue</title>')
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
  const count = (path: string) => requests.filter((r) => r.path === path).length
  return { origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`, requests, count }
}

/** 建一个 Workspace 与若干会话；返回会话 id。 */
async function seedSessions(page: Page, workspace: string, titles: string[]): Promise<Record<string, string>> {
  const ids = await page.evaluate(
    async ({ path, titles }) => {
      const post = async (route: string, body: unknown) => {
        const result = await fetch(route, { method: 'POST', body: JSON.stringify(body) })
        if (!result.ok) throw new Error(`seed ${route}: ${result.status}`)
        return result.json()
      }
      const created = await post('/api/workspaces', { path, name: 'Browser' })
      const ids: Record<string, string> = {}
      for (const title of titles) ids[title] = (await post('/api/sessions', { workspaceId: created.id, title })).id
      return ids
    },
    { path: workspace, titles },
  )
  await page.reload()
  await waitConnected(page)
  return ids
}

const rightPanel = (page: Page) => page.getByRole('region', { name: /^(侧边栏|Sidebar)$/ })

/** 选中会话并展开右栏。 */
async function showSession(page: Page, sessionId: string) {
  await page.locator(`[data-session-id="${sessionId}"]`).first().click()
  const panel = rightPanel(page)
  if (!(await panel.isVisible())) await page.getByRole('button', { name: /^(打开侧边栏|Open sidebar)$/ }).click()
  await panel.waitFor()
  return panel
}

/** 在当前会话的右栏新开一个网页并打开网址，等到 tab 标题出现。 */
async function openWebPage(page: Page, url: string, title: string) {
  const panel = rightPanel(page)
  if (!(await panel.getByRole('button', { name: /^(浏览器|Browser)$/ }).isVisible())) await panel.getByRole('button', { name: /^(新标签页|New tab)$/ }).click()
  await panel.getByRole('button', { name: /^(浏览器|Browser)$/ }).click()
  const address = panel.getByRole('textbox', { name: ADDRESS })
  await expect.poll(() => address.evaluate((element) => element === document.activeElement)).toBe(true)
  await address.fill(url)
  await address.press('Enter')
  await panel.getByRole('tab', { name: title, exact: true }).waitFor()
}

const titles = (page: Page) => rightPanel(page).getByRole('tab').allTextContents()

/** 主进程中的网页容器（<webview> 的 guest）：id 与网址。 */
const guests = (launched: LaunchedApp) =>
  launched.app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .filter((contents) => contents.getType() === 'webview')
      .map((contents) => ({ id: contents.id, url: contents.getURL() }))
      .sort((a, b) => a.id - b.id),
  )

const inGuest = <T>(launched: LaunchedApp, prefix: string, code: string) =>
  launched.app.evaluate(
    ({ webContents }, { prefix, code }) => {
      const guest = webContents.getAllWebContents().find((contents) => contents.getType() === 'webview' && contents.getURL().startsWith(prefix))
      if (!guest) throw new Error(`no web page at ${prefix}`)
      return guest.executeJavaScript(code)
    },
    { prefix, code },
  ) as Promise<T>

const pagesFile = (root: string) => join(cokoHomeOf(root), 'data', 'browser', 'pages.json')
const storedPages = async (root: string) =>
  (JSON.parse(await readFile(pagesFile(root), 'utf8')) as { sessions: Record<string, { pages: { id: string; url: string }[] }> }).sessions

async function api<T>(page: Page, method: string, route: string, body?: unknown): Promise<T> {
  return page.evaluate(
    async ({ method, route, body }) => {
      const response = await fetch(route, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
      if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${await response.text()}`)
      return response.status === 204 ? null : response.json()
    },
    { method, route, body },
  ) as Promise<T>
}
type Entry = { seq: number; kind: string; payload: Record<string, unknown> }
const entries = async (page: Page, id: string) => (await api<{ entries: Entry[] }>(page, 'GET', `/api/sessions/${id}`)).entries

it('Electron: 切到别的 Session 后网页保持加载、心跳不中断，切回时不重新加载；右栏只显示本 Session 的网页；分叉、交接与回退；渲染层重新加载后恢复（AC-33）', async () => {
  const site = await staticSite()
  const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-sessions-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  const script = join(root, 'faux.json')
  await writeFile(script, JSON.stringify({ responses: [{ content: 'Hello back.' }, { content: 'Summary for the next conversation.' }] }))
  const launched = await launchApp({ COKO_FAUX_SCRIPT: script }, { dir: root })
  onTestFinished(() => launched.dispose())
  const page = launched.window
  await waitConnected(page)
  const ids = await seedSessions(page, workspace, ['Alpha', 'Beta'])

  await showSession(page, ids.Alpha!)
  await openWebPage(page, `${site.origin}/beat-page`, 'Beat')
  await expect.poll(() => site.count('/beat')).toBeGreaterThan(3)
  const [beating] = await guests(launched)
  const loadedAt = await inGuest<number>(launched, `${site.origin}/beat-page`, 'window.loadedAt')

  // 切到 Beta：右栏里没有 Alpha 的网页；Alpha 的网页仍在，不可见，心跳照常（间隔不超过 1 秒）。
  await showSession(page, ids.Beta!)
  expect(await titles(page)).not.toContain('Beat')
  const switchedAt = Date.now()
  await expect.poll(() => site.requests.filter((r) => r.path === '/beat' && r.at > switchedAt + 1500).length, { timeout: 10_000 }).toBeGreaterThan(0)
  const beats = [switchedAt, ...site.requests.filter((r) => r.path === '/beat' && r.at > switchedAt).map((r) => r.at)]
  expect(Math.max(...beats.slice(1).map((at, index) => at - beats[index]!))).toBeLessThan(1000)
  expect(await guests(launched)).toEqual([beating])
  const hidden = await page.evaluate(() =>
    [...document.querySelectorAll('webview')].map((webview) => getComputedStyle(webview.closest('[data-browser-page]')!).opacity),
  )
  expect(hidden).toEqual(['0'])

  // 切回 Alpha：同一个网页容器，没有重新加载。
  await showSession(page, ids.Alpha!)
  await rightPanel(page).getByRole('tab', { name: 'Beat', exact: true }).waitFor()
  expect(await guests(launched)).toEqual([beating])
  expect(site.count('/beat-page')).toBe(1)
  expect(await inGuest<number>(launched, `${site.origin}/beat-page`, 'window.loadedAt')).toBe(loadedAt)
  // 可见的网页覆盖在右栏浏览器页的占位区域上，不透明。
  const geometry = () =>
    page.evaluate(() => {
      const box = (element: Element) => {
        const { left, top, width, height } = element.getBoundingClientRect()
        return [left, top, width, height].map(Math.round)
      }
      const webview = document.querySelector('webview')!
      return {
        webview: box(webview),
        area: box(document.querySelector('[data-slot="browser-page-area"]')!),
        opacity: getComputedStyle(webview.closest('[data-browser-page]')!).opacity,
      }
    })
  await expect
    .poll(async () => {
      const { webview, area, opacity } = await geometry()
      return { matches: webview.join() === area.join(), opacity }
    })
    .toEqual({ matches: true, opacity: '1' })

  // 分叉与交接得到新的 Session，没有网页；回退不改变已打开的网页。
  await api(page, 'POST', `/api/sessions/${ids.Alpha}/messages`, { text: 'hello' })
  await expect.poll(async () => (await entries(page, ids.Alpha!)).some((entry) => entry.kind === 'run_end'), { timeout: 20_000 }).toBe(true)
  const userSeq = (await entries(page, ids.Alpha!)).find((entry) => entry.kind === 'message' && entry.payload.role === 'user')!.seq
  const forked = (await api<{ sessionId: string }>(page, 'POST', `/api/sessions/${ids.Alpha}/fork`, { targetSeq: userSeq })).sessionId
  await api(page, 'POST', `/api/sessions/${ids.Alpha}/handoff`, { instructions: 'Continue.', target: { kind: 'current' } })
  await expect.poll(async () => (await entries(page, ids.Alpha!)).find((entry) => entry.kind === 'handoff'), { timeout: 20_000 }).toBeDefined()
  const handedOff = (await entries(page, ids.Alpha!)).find((entry) => entry.kind === 'handoff')!.payload.targetSessionId as string
  await expect.poll(async () => (await entries(page, ids.Alpha!)).filter((entry) => entry.kind === 'run_end').length, { timeout: 20_000 }).toBe(2)
  await api(page, 'POST', `/api/sessions/${ids.Alpha}/rewind`, { targetSeq: userSeq, mode: 'conversation' })
  const listed = await page.evaluate(() => window.coko!.listBrowserPages())
  expect(Object.keys(listed)).toEqual([ids.Alpha])
  expect(listed[forked] ?? []).toEqual([])
  expect(listed[handedOff] ?? []).toEqual([])
  expect(await guests(launched)).toEqual([beating])
  expect(site.count('/beat-page')).toBe(1)
  expect(await inGuest<number>(launched, `${site.origin}/beat-page`, 'window.loadedAt')).toBe(loadedAt)

  // 渲染层重新加载：网页列表从主进程恢复，已加载的网页重新加载（新的容器）。
  await page.reload()
  await waitConnected(page)
  await expect.poll(() => site.count('/beat-page')).toBe(2)
  await showSession(page, ids.Alpha!)
  await rightPanel(page).getByRole('tab', { name: 'Beat', exact: true }).waitFor()
  expect((await guests(launched)).map((guest) => guest.url)).toEqual([`${site.origin}/beat-page`])
  expect((await guests(launched))[0]!.id).not.toBe(beating!.id)

  // 伪造的容器（内置浏览器分区，但没有经浏览器页认领）：不加载它的网址，10 秒后被主进程关闭；认领请求被拒绝。
  const rejected = await page.evaluate((src) => {
    const rogue = document.createElement('webview')
    rogue.setAttribute('partition', 'persist:coko-browser')
    rogue.setAttribute('src', src)
    document.body.append(rogue)
    // dom-ready 之后才能取 webContents id：did-attach 时调用 getWebContentsId 偶发抛错（未捕获），这个 evaluate 就永远不返回。
    return new Promise<boolean>((resolve) =>
      rogue.addEventListener(
        'dom-ready',
        () => void window.coko!.claimBrowserPage('anything', '1', (rogue as unknown as { getWebContentsId(): number }).getWebContentsId()).then(resolve),
      ),
    )
  }, `${site.origin}/rogue`)
  expect(rejected).toBe(false)
  await expect.poll(async () => (await guests(launched)).length).toBe(2)
  await expect.poll(async () => (await guests(launched)).length, { timeout: 15_000 }).toBe(1)
  expect(site.count('/rogue')).toBe(0)
  await launched.dispose()
  expect(await readFile(desktopLogPath(root), 'utf8')).toContain('webview unclaimed')
}, 120_000)

it('Electron: 重启后网页 tab 恢复且未选中的网页没有请求，选中后加载并带 cookie；归档后列表仍在；永久删除后网页、pages.json 与右栏布局一并清除（AC-35）', async () => {
  const site = await staticSite()
  const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-restore-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  let launched = await launchApp({}, { dir: root })
  onTestFinished(() => launched.dispose())
  let page = launched.window
  await waitConnected(page)
  const ids = await seedSessions(page, workspace, ['Kept', 'Other'])
  await showSession(page, ids.Kept!)
  await openWebPage(page, `${site.origin}/login`, 'Signed in')
  await openWebPage(page, `${site.origin}/a`, 'Page A')
  await rightPanel(page).getByRole('tab', { name: 'Signed in', exact: true }).click()
  await expect
    .poll(() => storedPages(root).then((sessions) => sessions[ids.Kept!]?.pages.map((p) => p.url)))
    .toEqual([`${site.origin}/login`, `${site.origin}/a`])
  await launched.dispose()

  const before = site.requests.length
  launched = await launchApp({}, { dir: root })
  page = launched.window
  await waitConnected(page)
  await showSession(page, ids.Kept!)
  await expect.poll(() => titles(page)).toEqual(['Signed in', 'Page A'])
  expect(await rightPanel(page).getByRole('tab', { name: 'Signed in', exact: true }).getAttribute('aria-selected')).toBe('true')
  await expect.poll(() => site.requests.slice(before).map((r) => r.path)).toEqual(['/login'])
  expect(site.count('/a')).toBe(1)
  await rightPanel(page).getByRole('tab', { name: 'Page A', exact: true }).click()
  await expect
    .poll(() => site.requests.slice(before).map((r) => [r.path, r.cookie]))
    .toEqual([
      ['/login', 'coko_e2e=signed-in'],
      ['/a', 'coko_e2e=signed-in'],
    ])
  // 服务端收到请求时导航尚未提交，容器的网址要等应答到达后才变。
  await expect.poll(async () => (await guests(launched)).map((guest) => guest.url)).toEqual([`${site.origin}/login`, `${site.origin}/a`])

  // 归档再恢复：网页与 tab 都还在。
  await api(page, 'POST', `/api/sessions/${ids.Kept}/archive`, {})
  await api(page, 'POST', `/api/sessions/${ids.Kept}/restore`, {})
  expect(Object.keys(await page.evaluate(() => window.coko!.listBrowserPages()))).toEqual([ids.Kept])
  expect(await guests(launched)).toHaveLength(2)

  // 永久删除：网页容器被销毁，pages.json 与右栏布局清除。
  await showSession(page, ids.Other!)
  await page
    .locator(`[data-session-id="${ids.Kept}"]`)
    .first()
    .click({ button: 'right', position: { x: 45, y: 16 } })
  await page.getByRole('menuitem', { name: /^(删除对话|Delete conversation)$/ }).click()
  await page
    .getByRole('alertdialog', { name: /^(要删除对话吗？|Delete conversation\?)$/ })
    .getByRole('button', { name: /^(删除|Delete)$/ })
    .click()
  await expect.poll(() => guests(launched)).toEqual([])
  expect(await page.evaluate(() => window.coko!.listBrowserPages())).toEqual({})
  await expect.poll(() => storedPages(root)).toEqual({})
  expect(await page.evaluate((id) => localStorage.getItem(`coko.right-panel.v1.${id}`), ids.Kept)).toBeNull()
})
