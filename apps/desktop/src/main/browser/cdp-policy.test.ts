// 拒绝名单的完整性守卫：协议定义里的每个 CDP 域都必须已分类（整体拒绝或已审阅放行）。协议定义取自仓库依赖 playwright-core 随附的
// types/protocol.d.ts；依赖升级带来新域时这里失败，先在 cdp-policy.ts 里分类。
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { DENIED_DOMAINS, REVIEWED_DOMAINS } from './cdp-policy.ts'

it('协议定义里的每个域都在整体拒绝或已审阅放行两张表之一，且不同时出现在两张表里', async () => {
  const root = dirname(createRequire(import.meta.url).resolve('playwright-core/package.json'))
  const source = await readFile(join(root, 'types/protocol.d.ts'), 'utf8')
  const domains = [...source.matchAll(/^ {2}export namespace (\w+) \{/gm)].map((match) => match[1]!)
  expect(domains.length).toBeGreaterThan(40)
  const classified = new Set<string>([...DENIED_DOMAINS, ...REVIEWED_DOMAINS])
  expect(domains.filter((domain) => !classified.has(domain))).toEqual([])
  expect(DENIED_DOMAINS.filter((domain) => (REVIEWED_DOMAINS as readonly string[]).includes(domain))).toEqual([])
})
