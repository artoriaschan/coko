// 内置浏览器的浏览器页（docs/subsystems/builtin-browser.md）：真实 Electron、真实 <webview>，网页由测试启动的本机 HTTP 服务提供，只访问本机。
// AC-32：地址栏加载、tab 标题、后退/前进/刷新的可用状态、非网址的提示；AC-29 的地址校验：地址栏输入与页面自身跳转到 file:、应用协议、
// Sidecar 端口的本机写法都被拦截，本机其他端口可以访问；主进程对网页容器的收紧；AC-35：cookie 在应用重启后仍随请求发送；
// AC-37：设置里清除浏览数据后 cookie 与站点存储不再存在，已打开的网页重新加载。
import { mkdir, mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Page } from 'playwright'
import { expect, it, onTestFinished } from 'vitest'
import { desktopLogPath, launchApp, waitConnected, type LaunchedApp } from './harness.ts'

const ADDRESS = /^(输入网址|Enter a URL)$/
const BLOCKED = /内置浏览器不能打开这个地址。|The built-in browser can't open this address\./
const INVALID = /请输入以 http 或 https 开头的网址。|Enter a URL that starts with http or https\./

/** 本机静态页服务：记录每个请求的路径与 Cookie 头。 */
async function staticSite() {
  const requests: Array<{ path: string; cookie: string | undefined }> = []
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://localhost')
    requests.push({ path: url.pathname, cookie: req.headers.cookie })
    const html = (body: string) => res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(body)
    if (url.pathname === '/a') return html('<title>Page A</title><p>A</p>')
    if (url.pathname === '/b') return html('<title>Page B</title><p>B</p>')
    if (url.pathname === '/no-title') return html('<p>no title</p>')
    if (url.pathname === '/login') {
      res.setHeader('set-cookie', 'coko_e2e=signed-in; Max-Age=86400; Path=/; HttpOnly')
      return html('<title>Signed in</title>')
    }
    if (url.pathname === '/account') return html('<title>Account</title>')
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
  return { origin: `http://127.0.0.1:${(server.address() as { port: number }).port}`, requests }
}

async function seedSession(page: Page, workspace: string, title: string) {
  await page.evaluate(
    async ({ path, title }) => {
      const post = async (route: string, body: unknown) => {
        const result = await fetch(route, { method: 'POST', body: JSON.stringify(body) })
        if (!result.ok) throw new Error(`seed ${route}: ${result.status}`)
        return result.json()
      }
      const created = await post('/api/workspaces', { path, name: 'Browser' })
      await post('/api/sessions', { workspaceId: created.id, title })
    },
    { path: workspace, title },
  )
  await page.reload()
  await waitConnected(page)
}

/** 选中会话并打开右栏的浏览器页（开始页入口或已恢复的 tab）。 */
async function openBrowserPage(page: Page, title: string) {
  await page.getByRole('button', { name: title, exact: true }).click()
  const panel = page.getByRole('region', { name: /^(侧边栏|Sidebar)$/ })
  if (!(await panel.isVisible())) await page.getByRole('button', { name: /^(打开侧边栏|Open sidebar)$/ }).click()
  const address = panel.getByRole('textbox', { name: ADDRESS })
  if (!(await address.isVisible())) await panel.getByRole('button', { name: /^(浏览器|Browser)$/ }).click()
  await address.waitFor()
  return { panel, address }
}

/** 主进程中的网页容器（右栏浏览器页的 <webview>）。 */
const guestUrls = (launched: LaunchedApp) =>
  launched.app.evaluate(({ webContents }) =>
    webContents
      .getAllWebContents()
      .filter((contents) => contents.getType() === 'webview')
      .map((contents) => contents.getURL()),
  )

/** 让网页自己跳转（渲染进程发起的导航，同页面里的链接或脚本）。 */
const pageNavigates = (launched: LaunchedApp, target: string) =>
  launched.app.evaluate(({ webContents }, href) => {
    const guest = webContents.getAllWebContents().find((contents) => contents.getType() === 'webview')!
    return guest.executeJavaScript(`location.href = ${JSON.stringify(href)}; true`)
  }, target)

it('Electron: 地址栏浏览本机网页，按钮跟随历史；非网址、file:、应用协议与 Sidecar 端口被拦截；容器配置由主进程收紧', async () => {
  const site = await staticSite()
  const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  const launched = await launchApp({}, { dir: root })
  onTestFinished(() => launched.dispose())
  const page = launched.window
  await waitConnected(page)
  await seedSession(page, workspace, 'Browsing')
  const { panel, address } = await openBrowserPage(page, 'Browsing')
  const button = (name: RegExp) => panel.getByRole('button', { name })
  const back = button(/^(后退|Back)$/)
  const forward = button(/^(前进|Forward)$/)

  // AC-32：加载、tab 标题、按钮可用状态。
  await address.fill(`${site.origin}/a`)
  await address.press('Enter')
  await panel.getByRole('tab', { name: 'Page A' }).waitFor()
  await expect.poll(() => back.isDisabled()).toBe(true)
  await address.fill(`${site.origin}/b`)
  await address.press('Enter')
  await panel.getByRole('tab', { name: 'Page B' }).waitFor()
  await expect.poll(() => back.isEnabled()).toBe(true)
  expect(await forward.isDisabled()).toBe(true)
  await back.click()
  await panel.getByRole('tab', { name: 'Page A' }).waitFor()
  await expect.poll(() => forward.isEnabled()).toBe(true)
  expect(await back.isDisabled()).toBe(true)
  await forward.click()
  await panel.getByRole('tab', { name: 'Page B' }).waitFor()
  const loadsOfB = site.requests.filter((r) => r.path === '/b').length
  await button(/^(刷新|Reload)$/).click()
  await expect.poll(() => site.requests.filter((r) => r.path === '/b').length).toBe(loadsOfB + 1)
  expect(await address.inputValue()).toBe(`${site.origin}/b`)

  // 没有标题时 tab 显示主机名。
  await address.fill(`${site.origin}/no-title`)
  await address.press('Enter')
  await panel.getByRole('tab', { name: '127.0.0.1' }).waitFor()

  // 「在系统浏览器中打开」把当前网址交给系统（替换 shell.openExternal，不真的打开系统浏览器）。
  await launched.app.evaluate(({ shell }) => {
    Reflect.set(globalThis, '__opened', [])
    shell.openExternal = (async (url: string) => void (Reflect.get(globalThis, '__opened') as string[]).push(url)) as typeof shell.openExternal
  })
  await button(/^(在系统浏览器中打开|Open in system browser)$/).click()
  await expect.poll(() => launched.app.evaluate(() => Reflect.get(globalThis, '__opened') as string[])).toEqual([`${site.origin}/no-title`])

  // 地址栏：非网址与非 http(s) 协议不导航。
  const requestCount = site.requests.length
  for (const [input, message] of [
    ['not a url', INVALID],
    ['file:///etc/hosts', BLOCKED],
    ['coko-app://app/', BLOCKED],
  ] as const) {
    await address.fill(input)
    await address.press('Enter')
    await expect.poll(() => panel.getByRole('alert').textContent()).toMatch(message)
  }
  expect(await guestUrls(launched)).toEqual([`${site.origin}/no-title`])
  expect(site.requests.length).toBe(requestCount)

  // 页面自身跳转到 file:、应用协议与其他协议：留在原页并提示。
  for (const target of ['file:///etc/hosts', 'coko-app://app/', 'mailto:someone@example.test']) {
    await address.press('Escape')
    await expect.poll(() => panel.getByRole('alert').count()).toBe(0)
    await pageNavigates(launched, target)
    await expect.poll(() => panel.getByRole('alert').textContent()).toMatch(BLOCKED)
    expect(await guestUrls(launched)).toEqual([`${site.origin}/no-title`])
  }

  // Sidecar 端口的各种本机写法：地址栏输入与页面自身跳转都被拦下并提示。
  const boot = await page.evaluate(() => (window as unknown as { coko: { boot(): Promise<{ ok: boolean; info: { wsBaseUrl: string } }> } }).coko.boot())
  const sidecarPort = Number(new URL(boot.info.wsBaseUrl).port)
  await address.fill(`localhost:${sidecarPort}/api/sessions`)
  await address.press('Enter')
  await expect.poll(() => panel.getByRole('alert').textContent()).toMatch(BLOCKED)
  expect(await guestUrls(launched)).toEqual([`${site.origin}/no-title`])
  for (const target of [`http://[::1]:${sidecarPort}/`, `http://127.0.0.1:${sidecarPort}/api/sessions`, `http://2130706433:${sidecarPort}/`]) {
    await address.press('Escape')
    await expect.poll(() => panel.getByRole('alert').count()).toBe(0)
    await pageNavigates(launched, target)
    await expect.poll(() => panel.getByRole('alert').textContent()).toMatch(BLOCKED)
    expect(await guestUrls(launched)).toEqual([`${site.origin}/no-title`])
  }
  // 本机其他端口（静态页服务）照常可用。
  await address.fill(`${site.origin}/a`)
  await address.press('Enter')
  await panel.getByRole('tab', { name: 'Page A' }).waitFor()

  // 主进程覆盖了容器配置：固定使用内置浏览器分区；网页里没有 Node、预加载脚本暴露的桥。
  const guest = await launched.app.evaluate(async ({ webContents, session }) => {
    const contents = webContents.getAllWebContents().find((item) => item.getType() === 'webview')!
    return {
      partition: contents.session === session.fromPartition('persist:coko-browser'),
      globals: await contents.executeJavaScript('[typeof require, typeof process, typeof window.coko].join(",")'),
    }
  })
  expect(guest).toEqual({ partition: true, globals: 'undefined,undefined,undefined' })

  // 不是浏览器页创建的容器（没有内置浏览器分区）被拒绝附着，从不发出请求。
  await page.evaluate((src) => {
    const rogue = document.createElement('webview')
    rogue.setAttribute('src', src)
    document.body.append(rogue)
  }, `${site.origin}/rogue`)
  expect(await guestUrls(launched)).toHaveLength(1)
  // 桌面日志在退出时刷新：拒绝确实发生过，且被拒的容器从未发出请求。
  await launched.dispose()
  expect(await readFile(desktopLogPath(root), 'utf8')).toContain('webview attach rejected')
  expect(site.requests.some((r) => r.path === '/rogue')).toBe(false)
})

it('Electron: 网页设置的 cookie 在应用重启后仍随请求发送；数据位于应用数据目录内', async () => {
  const site = await staticSite()
  const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-cookie-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  let launched = await launchApp({}, { dir: root })
  onTestFinished(() => launched.dispose())
  await waitConnected(launched.window)
  await seedSession(launched.window, workspace, 'Signed in')
  let { panel, address } = await openBrowserPage(launched.window, 'Signed in')
  await address.fill(`${site.origin}/login`)
  await address.press('Enter')
  await panel.getByRole('tab', { name: 'Signed in' }).waitFor()
  await launched.dispose()

  // 分区数据在本次启动的 userData 内（与系统浏览器的数据无关）。
  expect((await stat(join(root, 'user-data', 'Partitions', 'coko-browser'))).isDirectory()).toBe(true)

  launched = await launchApp({}, { dir: root })
  await waitConnected(launched.window)
  ;({ panel, address } = await openBrowserPage(launched.window, 'Signed in'))
  await address.fill(`${site.origin}/account`)
  await address.press('Enter')
  await panel.getByRole('tab', { name: 'Account' }).waitFor()
  expect(site.requests.find((r) => r.path === '/account')?.cookie).toBe('coko_e2e=signed-in')
})

it('Electron: 设置 → 浏览器 → 清除浏览数据并确认：cookie 与站点存储被清除，已打开的网页重新加载，浏览器页保持原样（AC-37）', async () => {
  const site = await staticSite()
  const root = await mkdtemp(join(tmpdir(), 'coko-builtin-browser-clear-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const workspace = join(root, 'workspace')
  await mkdir(workspace)
  const launched = await launchApp({}, { dir: root })
  onTestFinished(() => launched.dispose())
  const page = launched.window
  await waitConnected(page)
  await seedSession(page, workspace, 'Clearing')
  const { panel, address } = await openBrowserPage(page, 'Clearing')
  await address.fill(`${site.origin}/login`)
  await address.press('Enter')
  await panel.getByRole('tab', { name: 'Signed in' }).waitFor()
  await address.fill(`${site.origin}/account`)
  await address.press('Enter')
  await panel.getByRole('tab', { name: 'Account' }).waitFor()
  const accountCookies = () => site.requests.filter((r) => r.path === '/account').map((r) => r.cookie)
  expect(accountCookies()).toEqual(['coko_e2e=signed-in'])
  const inPage = (script: string) =>
    launched.app.evaluate(({ webContents }, code) => {
      const guest = webContents.getAllWebContents().find((contents) => contents.getType() === 'webview')!
      return guest.executeJavaScript(code) as Promise<string | null>
    }, script)
  expect(await inPage(`localStorage.setItem('coko_e2e', 'kept'); localStorage.getItem('coko_e2e')`)).toBe('kept')

  await page.getByRole('button', { name: /^(Settings|设置)$/ }).click()
  const settings = page.locator('[data-settings-page]')
  await settings.locator('[data-section="browser"]').click()
  const clear = settings.getByRole('button', { name: /^(清除浏览数据|Clear browsing data)$/ })
  // 取消不做任何事。
  await clear.click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^(取消|Cancel)$/ })
    .click()
  await page.getByRole('alertdialog').waitFor({ state: 'detached' })
  expect(accountCookies()).toHaveLength(1)

  await clear.click()
  await page
    .getByRole('alertdialog')
    .getByRole('button', { name: /^(清除|Clear)$/ })
    .click()
  await page.getByText(/^(已清除浏览数据|Browsing data cleared)$/).waitFor()
  // 网页重新加载，重新加载的请求不再带 cookie；站点存储为空。
  await expect.poll(() => accountCookies()).toEqual(['coko_e2e=signed-in', undefined])
  await expect.poll(() => inPage(`localStorage.getItem('coko_e2e')`)).toBeNull()

  // 浏览器页与右栏不受影响：回到应用后仍是同一个网页。
  await settings.getByRole('button', { name: /^(返回应用|Back to app)$/ }).click()
  await panel.getByRole('tab', { name: 'Account' }).waitFor()
  expect(await address.inputValue()).toBe(`${site.origin}/account`)
  expect(await guestUrls(launched)).toEqual([`${site.origin}/account`])
})
