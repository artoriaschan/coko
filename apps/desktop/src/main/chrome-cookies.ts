// 读取 macOS Chrome 的 cookie（内置浏览器的导入，docs/subsystems/builtin-browser.md#从-chrome-导入登录状态）：用户配置来自 Local State，域名列表不需要密钥，
// 解密用钥匙串里 Chrome Safe Storage 的口令（docs/subsystems/builtin-browser.md 的 cookie 导入）。
// 只读打开 Cookies 库：Chrome 运行时也能读到已落盘的 cookie。
import { createDecipheriv, createHash, pbkdf2Sync } from 'node:crypto'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

export interface ChromeProfile {
  /** 用户配置目录名，例如 Default、Profile 2。 */
  id: string
  name: string
}

/** 交给 Electron `session.cookies.set` 的一条 cookie。 */
export interface ImportedCookie {
  url: string
  name: string
  value: string
  domain?: string
  path: string
  secure: boolean
  httpOnly: boolean
  sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
  expirationDate?: number
}

const SAME_SITE = { '-1': 'unspecified', '0': 'no_restriction', '1': 'lax', '2': 'strict' } as const

/** Local State 里登记的用户配置；数据目录或 Local State 不存在时为空。 */
export async function listChromeProfiles(dataDir: string): Promise<ChromeProfile[]> {
  let state: { profile?: { info_cache?: Record<string, { name?: unknown }> } }
  try {
    state = JSON.parse(await readFile(join(dataDir, 'Local State'), 'utf8'))
  } catch {
    return []
  }
  return Object.entries(state.profile?.info_cache ?? {}).map(([id, info]) => ({ id, name: typeof info.name === 'string' ? info.name : id }))
}

/** 用户配置的 Cookies 库：新版 Chrome 在 Network/ 下，旧版在配置目录下。 */
function cookieDatabase(dataDir: string, profileId: string): string {
  const network = join(dataDir, profileId, 'Network', 'Cookies')
  return existsSync(network) ? network : join(dataDir, profileId, 'Cookies')
}

function withDatabase<T>(dataDir: string, profileId: string, run: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(cookieDatabase(dataDir, profileId), { readOnly: true })
  try {
    return run(db)
  } finally {
    db.close()
  }
}

const bare = (host: string) => host.replace(/^\./, '')
/** 勾选的域名包含它的子域名。 */
export const matchesDomain = (host: string, domain: string) => {
  const name = bare(host)
  return name === domain || name.endsWith('.' + domain)
}

/** 有 cookie 的域名（不读密钥）：去掉前导点，已列出上级域名的子域名并入上级，按字母排序。库读不出时抛错。 */
export function listChromeDomains(dataDir: string, profileId: string): string[] {
  const hosts = withDatabase(dataDir, profileId, (db) => db.prepare('SELECT DISTINCT host_key FROM cookies').all())
  const names = new Set(hosts.map((row) => bare(String(row.host_key))))
  return [...names].filter((name) => ![...names].some((other) => other !== name && name.endsWith('.' + other))).sort()
}

/** v10：口令经 PBKDF2-SHA1 派生的 AES-128-CBC，IV 为 16 个空格；meta.version ≥ 24 时明文前 32 字节是 host_key 的 SHA-256。解不开返回 undefined。 */
function decrypt(encrypted: Uint8Array, key: Buffer, host: string, hashPrefix: boolean): string | undefined {
  const data = Buffer.from(encrypted)
  if (data.subarray(0, 3).toString() !== 'v10') return undefined
  let plain: Buffer
  try {
    const decipher = createDecipheriv('aes-128-cbc', key, Buffer.alloc(16, ' '))
    plain = Buffer.concat([decipher.update(data.subarray(3)), decipher.final()])
  } catch {
    return undefined
  }
  if (!hashPrefix) return plain.toString('utf8')
  if (!plain.subarray(0, 32).equals(createHash('sha256').update(host).digest())) return undefined
  return plain.subarray(32).toString('utf8')
}

/**
 * 读出勾选域名（含子域名）的 cookie 并解密。跳过：v10 以外的加密格式（如 v11）、解不开的、分区 cookie（top_frame_site_key 非空）。
 * 库读不出时抛错。
 */
export function readChromeCookies(
  dataDir: string,
  profileId: string,
  domains: readonly string[],
  password: string,
): { cookies: ImportedCookie[]; skipped: number } {
  const key = pbkdf2Sync(password, 'saltysalt', 1003, 16, 'sha1')
  return withDatabase(dataDir, profileId, (db) => {
    const version = Number(db.prepare("SELECT value FROM meta WHERE key = 'version'").get()?.value ?? 0)
    // expires_utc 是 1601-01-01 起的微秒，超出 JS 安全整数：在 SQL 里换算成 Unix 秒。
    const rows = db
      .prepare(
        'SELECT host_key, top_frame_site_key, name, value, encrypted_value, path, expires_utc / 1000000 - 11644473600 AS expires, is_secure, is_httponly, has_expires, samesite FROM cookies',
      )
      .all()
    const cookies: ImportedCookie[] = []
    let skipped = 0
    for (const row of rows) {
      const host = String(row.host_key)
      if (!domains.some((domain) => matchesDomain(host, domain))) continue
      const plain = String(row.value)
      const value = row.top_frame_site_key !== '' ? undefined : plain !== '' ? plain : decrypt(row.encrypted_value as Uint8Array, key, host, version >= 24)
      if (value === undefined) {
        skipped++
        continue
      }
      const secure = row.is_secure === 1
      const path = String(row.path) || '/'
      cookies.push({
        url: `${secure ? 'https' : 'http'}://${bare(host)}${path}`,
        name: String(row.name),
        value,
        ...(host.startsWith('.') ? { domain: host } : {}),
        path,
        secure,
        httpOnly: row.is_httponly === 1,
        sameSite: SAME_SITE[String(row.samesite) as keyof typeof SAME_SITE] ?? 'unspecified',
        ...(row.has_expires === 1 ? { expirationDate: Number(row.expires) } : {}),
      })
    }
    return { cookies, skipped }
  })
}
