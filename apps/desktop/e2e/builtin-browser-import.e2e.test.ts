// 从浏览器导入登录状态（docs/subsystems/builtin-browser.md#从-chrome-导入登录状态）：真实 Electron。来源是测试准备的 Chrome 数据目录与口令文件，
// 经只在测试构建生效的 COKO_TEST_CHROME_DATA_DIR / COKO_TEST_CHROME_KEY_FILE 指向它，不读用户真实的浏览器数据和钥匙串。
// 两个本机站点 localhost 与 127.0.0.1（cookie 不区分端口）代替规格里的 a.test 与 b.test；请求从内置浏览器分区发出，由本机服务记录 Cookie 头。
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, onTestFinished } from 'vitest'
import { writeChromeDataDir, type FixtureCookie } from '../src/main/testing/chrome-profile.ts'
import { desktopLogPath, launchApp, waitConnected, type LaunchedApp } from './harness.ts'

const PASSWORD = 'coko-e2e-safe-storage'
const TITLE = /^(从浏览器导入登录状态|Import sign-ins from a browser)$/

async function cookieServer() {
  const cookies: Array<{ host: string; cookie: string | undefined }> = []
  const server = createServer((req, res) => {
    cookies.push({ host: (req.headers.host ?? '').split(':')[0]!, cookie: req.headers.cookie })
    res.writeHead(200, { 'content-type': 'text/plain' }).end('ok')
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  onTestFinished(
    () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  )
  return { port: (server.address() as { port: number }).port, cookies }
}

/** 从内置浏览器分区发一次请求（带分区的 cookie），返回服务记录到的 Cookie 头。 */
async function visit(launched: LaunchedApp, server: Awaited<ReturnType<typeof cookieServer>>, host: string) {
  const before = server.cookies.length
  await launched.app.evaluate(async ({ session }, url) => {
    const response = await session.fromPartition('persist:coko-browser').fetch(url, { credentials: 'include' })
    await response.text()
  }, `http://${host}:${server.port}/`)
  expect(server.cookies.length).toBe(before + 1)
  return server.cookies.at(-1)!.cookie
}

async function writeSource(dir: string, cookies: FixtureCookie[]) {
  await rm(dir, { recursive: true, force: true })
  await writeChromeDataDir(dir, { password: PASSWORD, profiles: [{ dir: 'Default', name: 'Person 1', cookies }] })
}

it('Electron: 只导入勾选的域名，显示导入与跳过的条数；再次导入以新值覆盖；钥匙串被拒时提示且分区不变', async () => {
  const server = await cookieServer()
  const root = await mkdtemp(join(tmpdir(), 'coko-browser-import-'))
  onTestFinished(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'chrome')
  const keyFile = join(root, 'safe-storage-key')
  await writeSource(source, [
    { host: 'localhost', name: 'coko_import', value: 'first-value' },
    { host: 'localhost', name: 'coko_legacy', value: 'unsupported', format: 'v11' },
    { host: '127.0.0.1', name: 'coko_other', value: 'other-value' },
  ])
  await writeFile(keyFile, PASSWORD)

  const launched = await launchApp({ COKO_TEST_CHROME_DATA_DIR: source, COKO_TEST_CHROME_KEY_FILE: keyFile }, { dir: root })
  onTestFinished(() => launched.dispose())
  const page = launched.window
  await waitConnected(page)
  expect(await visit(launched, server, 'localhost')).toBeUndefined()

  await page.getByRole('button', { name: /^(Settings|设置)$/ }).click()
  const settings = page.locator('[data-settings-page]')
  await settings.locator('[data-section="browser"]').click()
  const entry = settings.getByRole('button', { name: TITLE })

  const importDomain = async (domain: string) => {
    await entry.click()
    const dialog = page.getByRole('dialog', { name: TITLE })
    // 只有一个来源和用户配置：不显示选择，直接列出域名。
    await dialog.getByRole('checkbox', { name: domain, exact: true }).click()
    await dialog.getByRole('button', { name: /^(导入|Import)$/ }).click()
    return dialog
  }

  // 只勾选 localhost：v11 那条跳过。
  const first = await importDomain('localhost')
  await page.getByText(/^(已导入 1 条，跳过 1 条。|Imported 1, skipped 1\.)$/).waitFor()
  await first.waitFor({ state: 'detached' })
  expect(await visit(launched, server, 'localhost')).toBe('coko_import=first-value')
  expect(await visit(launched, server, '127.0.0.1')).toBeUndefined()

  // 一次性复制：来源变化不同步；再次导入同一域名以新值覆盖同名 cookie。
  await writeSource(source, [
    { host: 'localhost', name: 'coko_import', value: 'second-value' },
    { host: '127.0.0.1', name: 'coko_other', value: 'other-value' },
  ])
  expect(await visit(launched, server, 'localhost')).toBe('coko_import=first-value')
  const again = await importDomain('localhost')
  await page.getByText(/^(已导入 1 条，跳过 0 条。|Imported 1, skipped 0\.)$/).waitFor()
  await again.waitFor({ state: 'detached' })
  expect(await visit(launched, server, 'localhost')).toBe('coko_import=second-value')

  // 密钥读取失败（钥匙串被拒）：提示原因，对话框保留，分区里的 cookie 不变。
  await rm(keyFile)
  const denied = await importDomain('127.0.0.1')
  await page.getByText(/^(没有获得钥匙串授权，未导入任何内容。|Keychain access was denied\. Nothing was imported\.)$/).waitFor()
  expect(await denied.isVisible()).toBe(true)
  await denied.getByRole('button', { name: /^(取消|Cancel)$/ }).click()
  expect(await visit(launched, server, '127.0.0.1')).toBeUndefined()
  expect(await visit(launched, server, 'localhost')).toBe('coko_import=second-value')

  // 日志只记条数与原因，不含 cookie 的值；桌面日志在退出时刷新。
  await launched.dispose()
  const log = await readFile(desktopLogPath(root), 'utf8')
  expect(log).toContain('cookie import finished')
  expect(log).toContain('"reason":"denied"')
  for (const value of ['first-value', 'second-value', 'other-value', PASSWORD]) expect(log).not.toContain(value)
})
