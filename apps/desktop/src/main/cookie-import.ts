// 从本机浏览器导入登录状态（BR-23 至 BR-26）：v1 的来源只有 Chrome。列出用户配置与域名不读密钥；用户确认后才读钥匙串，
// 全部解密完成后再写入内置浏览器分区，密钥读取或来源读取失败时分区不变。日志只记条数与原因，不记域名与 cookie 的值。
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getLogger } from '@coko/logging'
import type { BrowserImportDomains, BrowserImportFailure, BrowserImportResult, BrowserImportSource } from '../shared/bridge.ts'
import { listChromeDomains, listChromeProfiles, readChromeCookies, type ImportedCookie } from './chrome-cookies.ts'

const log = getLogger(['main', 'browser', 'import'])

/** 测试构建中替换来源的钩子：测试准备的 Chrome 数据目录，以及代替钥匙串的口令文件（文件不存在按授权被拒处理）。 */
export const TEST_CHROME_DATA_DIR_ENV = 'COKO_TEST_CHROME_DATA_DIR'
export const TEST_CHROME_KEY_FILE_ENV = 'COKO_TEST_CHROME_KEY_FILE'

/** Chrome 来源：数据目录；keyFile 只在测试构建的钩子下出现，此时不碰钥匙串。 */
export interface ChromeSource {
  dataDir: string
  keyFile?: string
}

type KeyResult = { ok: true; password: string } | { ok: false; reason: BrowserImportFailure }

/** 钥匙串查找：成功为口令，失败为 OSStatus（native/keychain.c）。 */
export type KeychainLookup = (service: string, account: string) => Promise<string | number>

/** 用户拒绝钥匙串授权（errSecUserCanceled）与认证失败（errSecAuthFailed）。 */
const DENIED_STATUS = new Set([-128, -25293])

/** 发布构建只用本机 Chrome 的数据目录与钥匙串；测试构建设了数据目录钩子时，口令只来自口令文件。 */
export function resolveChromeSource(env: NodeJS.ProcessEnv, options: { testBuild: boolean; home: string }): ChromeSource {
  const dataDir = options.testBuild ? env[TEST_CHROME_DATA_DIR_ENV] : undefined
  if (dataDir !== undefined && dataDir !== '') return { dataDir, keyFile: env[TEST_CHROME_KEY_FILE_ENV] ?? '' }
  return { dataDir: join(options.home, 'Library', 'Application Support', 'Google', 'Chrome') }
}

/** 本机可导入的来源：有用户配置的 Chrome。 */
export async function listImportSources(source: ChromeSource): Promise<BrowserImportSource[]> {
  const profiles = await listChromeProfiles(source.dataDir)
  return profiles.length === 0 ? [] : [{ id: 'chrome', name: 'Google Chrome', profiles }]
}

/** 用户配置里有 cookie 的域名（不读密钥）。 */
export function listImportDomains(source: ChromeSource, profileId: string): BrowserImportDomains {
  try {
    return { ok: true, domains: listChromeDomains(source.dataDir, profileId) }
  } catch (error) {
    log.warn('cookie import domains unreadable', { profileId, message: (error as Error).message })
    return { ok: false, reason: 'unreadable' }
  }
}

/** 读来源的口令：测试钩子读口令文件，否则读钥匙串条目 Chrome Safe Storage（account Chrome），系统授权框由此弹出。 */
export async function readSourceKey(source: ChromeSource, keychain: KeychainLookup): Promise<KeyResult> {
  if (source.keyFile !== undefined) {
    try {
      return { ok: true, password: (await readFile(source.keyFile, 'utf8')).trim() }
    } catch {
      return { ok: false, reason: 'denied' }
    }
  }
  try {
    const result = await keychain('Chrome Safe Storage', 'Chrome')
    if (typeof result === 'string') return { ok: true, password: result }
    log.warn('cookie import keychain failed', { status: result })
    return { ok: false, reason: DENIED_STATUS.has(result) ? 'denied' : 'unreadable' }
  } catch (error) {
    log.error('cookie import keychain unavailable', { message: (error as Error).message })
    return { ok: false, reason: 'unreadable' }
  }
}

/**
 * 导入勾选域名（含子域名）的 cookie：先读口令与解密全部 cookie，失败时一条都不写；之后逐条写入，被拒绝的计入跳过。
 * 同名 cookie 由写入方以新值覆盖。
 */
export async function importCookies(
  source: ChromeSource,
  profileId: string,
  domains: readonly string[],
  deps: { keychain: KeychainLookup; setCookie: (cookie: ImportedCookie) => Promise<void> },
): Promise<BrowserImportResult> {
  log.info('cookie import started', { profileId, domains: domains.length })
  const key = await readSourceKey(source, deps.keychain)
  if (!key.ok) {
    log.warn('cookie import failed', { profileId, reason: key.reason })
    return key
  }
  let read: ReturnType<typeof readChromeCookies>
  try {
    read = readChromeCookies(source.dataDir, profileId, domains, key.password)
  } catch (error) {
    log.warn('cookie import failed', { profileId, reason: 'unreadable', message: (error as Error).message })
    return { ok: false, reason: 'unreadable' }
  }
  let imported = 0
  let skipped = read.skipped
  for (const cookie of read.cookies) {
    try {
      await deps.setCookie(cookie)
      imported++
    } catch {
      skipped++
    }
  }
  log.info('cookie import finished', { profileId, imported, skipped })
  return { ok: true, imported, skipped }
}
