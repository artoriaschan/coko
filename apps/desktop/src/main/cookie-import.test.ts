import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { importCookies, listImportSources, readSourceKey, resolveChromeSource, type ChromeSource, type KeychainLookup } from './cookie-import.ts'
import type { ImportedCookie } from './chrome-cookies.ts'
import { writeChromeDataDir } from './testing/chrome-profile.ts'

const PASSWORD = 'test-safe-storage-password'
const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function testSource(): Promise<ChromeSource> {
  const dir = await mkdtemp(join(tmpdir(), 'coko-import-'))
  dirs.push(dir)
  await writeChromeDataDir(join(dir, 'chrome'), {
    password: PASSWORD,
    profiles: [
      {
        dir: 'Default',
        name: 'Person 1',
        cookies: [
          { host: 'a.test', name: 'sid', value: 'alpha' },
          { host: 'a.test', name: 'old', value: 'x', format: 'v11' },
          { host: 'b.test', name: 'sid', value: 'beta' },
        ],
      },
    ],
  })
  await writeFile(join(dir, 'key'), PASSWORD)
  return { dataDir: join(dir, 'chrome'), keyFile: join(dir, 'key') }
}

describe('来源与测试钩子', () => {
  const env = { COKO_TEST_CHROME_DATA_DIR: '/tmp/chrome', COKO_TEST_CHROME_KEY_FILE: '/tmp/key' }

  it('发布构建忽略测试钩子：读本机 Chrome 的数据目录与钥匙串', () => {
    expect(resolveChromeSource(env, { testBuild: false, home: '/Users/u' })).toEqual({ dataDir: '/Users/u/Library/Application Support/Google/Chrome' })
  })

  it('测试构建中钩子把来源指向测试数据目录，密钥从测试文件读取', () => {
    expect(resolveChromeSource(env, { testBuild: true, home: '/Users/u' })).toEqual({ dataDir: '/tmp/chrome', keyFile: '/tmp/key' })
    expect(resolveChromeSource({}, { testBuild: true, home: '/Users/u' })).toEqual({ dataDir: '/Users/u/Library/Application Support/Google/Chrome' })
  })

  it('测试构建只设数据目录时，密钥文件按缺失处理（不回退到真实钥匙串）', async () => {
    const source = resolveChromeSource({ COKO_TEST_CHROME_DATA_DIR: '/tmp/chrome' }, { testBuild: true, home: '/Users/u' })
    const keychain = vi.fn<KeychainLookup>()
    expect(await readSourceKey(source, keychain)).toEqual({ ok: false, reason: 'denied' })
    expect(keychain).not.toHaveBeenCalled()
  })

  it('有用户配置时列出 Chrome；没有时来源为空', async () => {
    const source = await testSource()
    expect(await listImportSources(source)).toEqual([{ id: 'chrome', name: 'Google Chrome', profiles: [{ id: 'Default', name: 'Person 1' }] }])
    expect(await listImportSources({ dataDir: join(tmpdir(), 'coko-import-missing-' + process.pid) })).toEqual([])
  })
})

describe('钥匙串', () => {
  it('读 Chrome Safe Storage；拒绝（-128）与其他失败分别归为 denied 与 unreadable', async () => {
    const keychain = vi.fn<KeychainLookup>(async () => 'secret')
    expect(await readSourceKey({ dataDir: '/x' }, keychain)).toEqual({ ok: true, password: 'secret' })
    expect(keychain).toHaveBeenCalledWith('Chrome Safe Storage', 'Chrome')
    keychain.mockResolvedValueOnce(-128)
    expect(await readSourceKey({ dataDir: '/x' }, keychain)).toEqual({ ok: false, reason: 'denied' })
    keychain.mockResolvedValueOnce(-25300)
    expect(await readSourceKey({ dataDir: '/x' }, keychain)).toEqual({ ok: false, reason: 'unreadable' })
    keychain.mockRejectedValueOnce(new Error('module missing'))
    expect(await readSourceKey({ dataDir: '/x' }, keychain)).toEqual({ ok: false, reason: 'unreadable' })
  })
})

describe('导入', () => {
  const unusedKeychain = async () => -1

  it('只写入勾选域名的 cookie，返回导入与跳过的条数', async () => {
    const written: ImportedCookie[] = []
    const result = await importCookies(await testSource(), 'Default', ['a.test'], {
      keychain: unusedKeychain,
      setCookie: async (cookie) => void written.push(cookie),
    })
    expect(result).toEqual({ ok: true, imported: 1, skipped: 1 })
    expect(written.map((cookie) => [cookie.url, cookie.name, cookie.value])).toEqual([['http://a.test/', 'sid', 'alpha']])
  })

  it('写入被拒绝的 cookie 计入跳过', async () => {
    const result = await importCookies(await testSource(), 'Default', ['a.test', 'b.test'], {
      keychain: unusedKeychain,
      setCookie: async (cookie) => {
        if (cookie.url.includes('b.test')) throw new Error('rejected')
      },
    })
    expect(result).toEqual({ ok: true, imported: 1, skipped: 2 })
  })

  it('密钥读取失败时不写入任何 cookie', async () => {
    const source = await testSource()
    await rm(source.keyFile!)
    const setCookie = vi.fn<(cookie: ImportedCookie) => Promise<void>>(async () => undefined)
    expect(await importCookies(source, 'Default', ['a.test'], { keychain: unusedKeychain, setCookie })).toEqual({ ok: false, reason: 'denied' })
    expect(setCookie).not.toHaveBeenCalled()
  })

  it('来源数据读不出时不写入任何 cookie', async () => {
    const source = await testSource()
    const setCookie = vi.fn<(cookie: ImportedCookie) => Promise<void>>(async () => undefined)
    expect(await importCookies(source, 'Missing', ['a.test'], { keychain: unusedKeychain, setCookie })).toEqual({ ok: false, reason: 'unreadable' })
    expect(setCookie).not.toHaveBeenCalled()
  })
})
