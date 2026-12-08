// 测试用的 Chrome 来源数据目录：Local State 与各用户配置的 Cookies 库，格式同 macOS Chrome（02 号证据），密钥为测试口令。
// 只供单元测试与 E2E 准备数据，不进入产物。
import { createCipheriv, createHash, pbkdf2Sync } from 'node:crypto'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export interface FixtureCookie {
  host: string
  name: string
  value: string
  path?: string
  /** v10：钥匙串密钥可解；v11：解不开；plain：未加密的 value 列。缺省 v10。 */
  format?: 'v10' | 'v11' | 'plain'
  partitioned?: boolean
  secure?: boolean
  httpOnly?: boolean
  /** Unix 秒；缺省为会话 cookie。 */
  expires?: number
}

export interface FixtureProfile {
  dir: string
  name: string
  cookies: FixtureCookie[]
}

/** Chrome 时间：1601-01-01 起的微秒。 */
const chromeTime = (unixSeconds: number) => (unixSeconds + 11644473600) * 1_000_000

function encrypt(password: string, host: string, value: string, metaVersion: number): Buffer {
  const key = pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1')
  const cipher = createCipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '))
  const plain = metaVersion >= 24 ? Buffer.concat([createHash('sha256').update(host).digest(), Buffer.from(value)]) : Buffer.from(value)
  return Buffer.concat([Buffer.from('v10'), cipher.update(plain), cipher.final()])
}

/** 在 dataDir 下写出 Local State 与每个用户配置的 Cookies 库。 */
export async function writeChromeDataDir(dataDir: string, options: { password: string; profiles: FixtureProfile[]; metaVersion?: number }): Promise<void> {
  const metaVersion = options.metaVersion ?? 24
  const infoCache = Object.fromEntries(options.profiles.map((profile) => [profile.dir, { name: profile.name }]))
  await mkdir(dataDir, { recursive: true })
  await writeFile(join(dataDir, 'Local State'), JSON.stringify({ profile: { info_cache: infoCache } }))
  for (const profile of options.profiles) {
    await mkdir(join(dataDir, profile.dir), { recursive: true })
    const db = new DatabaseSync(join(dataDir, profile.dir, 'Cookies'))
    try {
      db.exec(`CREATE TABLE meta(key LONGVARCHAR NOT NULL UNIQUE PRIMARY KEY, value LONGVARCHAR);
        CREATE TABLE cookies(creation_utc INTEGER NOT NULL, host_key TEXT NOT NULL, top_frame_site_key TEXT NOT NULL, name TEXT NOT NULL,
          value TEXT NOT NULL, encrypted_value BLOB NOT NULL, path TEXT NOT NULL, expires_utc INTEGER NOT NULL, is_secure INTEGER NOT NULL,
          is_httponly INTEGER NOT NULL, last_access_utc INTEGER NOT NULL, has_expires INTEGER NOT NULL, is_persistent INTEGER NOT NULL,
          priority INTEGER NOT NULL, samesite INTEGER NOT NULL, source_scheme INTEGER NOT NULL, source_port INTEGER NOT NULL)`)
      db.prepare('INSERT INTO meta VALUES (?, ?)').run('version', String(metaVersion))
      const insert = db.prepare('INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, -1, 1, 443)')
      for (const cookie of profile.cookies) {
        const format = cookie.format ?? 'v10'
        const encrypted =
          format === 'plain'
            ? Buffer.alloc(0)
            : format === 'v11'
              ? Buffer.concat([Buffer.from('v11'), Buffer.alloc(32, 7)])
              : encrypt(options.password, cookie.host, cookie.value, metaVersion)
        const persistent = cookie.expires !== undefined ? 1 : 0
        insert.run(
          chromeTime(1_700_000_000),
          cookie.host,
          cookie.partitioned ? 'https://top.test' : '',
          cookie.name,
          format === 'plain' ? cookie.value : '',
          encrypted,
          cookie.path ?? '/',
          persistent ? chromeTime(cookie.expires!) : 0,
          cookie.secure ? 1 : 0,
          cookie.httpOnly ? 1 : 0,
          chromeTime(1_700_000_000),
          persistent,
          persistent,
        )
      }
    } finally {
      db.close()
    }
  }
}
