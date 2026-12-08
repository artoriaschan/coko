import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { listChromeDomains, listChromeProfiles, readChromeCookies } from './chrome-cookies.ts'
import { writeChromeDataDir, type FixtureCookie } from './testing/chrome-profile.ts'

const PASSWORD = 'test-safe-storage-password'
const dirs: string[] = []
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})

async function source(cookies: FixtureCookie[], extra: { metaVersion?: number } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'coko-chrome-'))
  dirs.push(dir)
  await writeChromeDataDir(dir, {
    password: PASSWORD,
    profiles: [
      { dir: 'Default', name: 'Person 1' },
      { dir: 'Profile 2', name: 'Work' },
    ].map((p, index) => ({ ...p, cookies: index === 0 ? cookies : [] })),
    ...extra,
  })
  return dir
}

describe('Chrome 来源', () => {
  it('列出 Local State 里登记的用户配置', async () => {
    const dir = await source([])
    expect(await listChromeProfiles(dir)).toEqual([
      { id: 'Default', name: 'Person 1' },
      { id: 'Profile 2', name: 'Work' },
    ])
  })

  it('数据目录不存在时没有用户配置', async () => {
    expect(await listChromeProfiles(join(tmpdir(), 'coko-chrome-missing-' + process.pid))).toEqual([])
  })

  it('不需要密钥即可列出域名：去掉前导点，子域名并入已列出的上级域名，按字母排序', async () => {
    const dir = await source([
      { host: '.github.com', name: 'a', value: '1' },
      { host: 'api.github.com', name: 'b', value: '2' },
      { host: 'news.example.test', name: 'c', value: '3' },
      { host: 'localhost', name: 'd', value: '4' },
      { host: '.b.test', name: 'e', value: '5', format: 'v11' },
    ])
    expect(listChromeDomains(dir, 'Default')).toEqual(['b.test', 'github.com', 'localhost', 'news.example.test'])
  })

  it('用口令解密勾选域名及其子域名的 cookie；v11 与分区 cookie 跳过并计数', async () => {
    const dir = await source([
      { host: 'a.test', name: 'sid', value: 'alpha', httpOnly: true, expires: 1_900_000_000 },
      { host: '.a.test', name: 'pref', value: 'dark', secure: true },
      { host: 'sub.a.test', name: 'sub', value: 'deep', path: '/app' },
      { host: 'a.test', name: 'old', value: 'x', format: 'v11' },
      { host: 'a.test', name: 'part', value: 'y', partitioned: true },
      { host: 'a.test', name: 'plain', value: 'clear', format: 'plain' },
      { host: 'b.test', name: 'sid', value: 'beta' },
      { host: 'nota.test', name: 'sid', value: 'gamma' },
    ])
    const result = readChromeCookies(dir, 'Default', ['a.test'], PASSWORD)
    expect(result.skipped).toBe(2)
    expect(result.cookies).toEqual(
      expect.arrayContaining([
        {
          url: 'http://a.test/',
          name: 'sid',
          value: 'alpha',
          path: '/',
          secure: false,
          httpOnly: true,
          sameSite: 'unspecified',
          expirationDate: 1_900_000_000,
        },
        { url: 'https://a.test/', domain: '.a.test', name: 'pref', value: 'dark', path: '/', secure: true, httpOnly: false, sameSite: 'unspecified' },
        { url: 'http://sub.a.test/app', name: 'sub', value: 'deep', path: '/app', secure: false, httpOnly: false, sameSite: 'unspecified' },
        { url: 'http://a.test/', name: 'plain', value: 'clear', path: '/', secure: false, httpOnly: false, sameSite: 'unspecified' },
      ]),
    )
    expect(result.cookies).toHaveLength(4)
  })

  it('旧版 Cookies 库（meta.version 低于 24）的明文没有主机名摘要前缀', async () => {
    const dir = await source([{ host: 'a.test', name: 'sid', value: 'alpha' }], { metaVersion: 23 })
    expect(readChromeCookies(dir, 'Default', ['a.test'], PASSWORD).cookies.map((cookie) => cookie.value)).toEqual(['alpha'])
  })

  it('口令不对时全部跳过，不抛错', async () => {
    const dir = await source([{ host: 'a.test', name: 'sid', value: 'alpha' }])
    expect(readChromeCookies(dir, 'Default', ['a.test'], 'wrong')).toEqual({ cookies: [], skipped: 1 })
  })

  it('Cookies 库读不出时抛错', async () => {
    expect(() => listChromeDomains(join(tmpdir(), 'coko-chrome-missing-' + process.pid), 'Default')).toThrow(/unable to open database/)
  })
})
