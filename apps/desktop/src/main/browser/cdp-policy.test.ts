// 拒绝名单的完整性守卫：协议定义里的每个 CDP 域都必须已分类（整体拒绝或已审阅放行）。协议定义取自仓库依赖 playwright-core 随附的
// types/protocol.d.ts；依赖升级带来新域时这里失败，先在 cdp-policy.ts 里分类。
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { expect, it } from 'vitest'
import { checkCdp, DENIED_DOMAINS, REVIEWED_DOMAINS } from './cdp-policy.ts'

it('协议定义里的每个域都在整体拒绝或已审阅放行两张表之一，且不同时出现在两张表里', async () => {
  const root = dirname(createRequire(import.meta.url).resolve('playwright-core/package.json'))
  const source = await readFile(join(root, 'types/protocol.d.ts'), 'utf8')
  const domains = [...source.matchAll(/^ {2}export namespace (\w+) \{/gm)].map((match) => match[1]!)
  expect(domains.length).toBeGreaterThan(40)
  const classified = new Set<string>([...DENIED_DOMAINS, ...REVIEWED_DOMAINS])
  expect(domains.filter((domain) => !classified.has(domain))).toEqual([])
  expect(DENIED_DOMAINS.filter((domain) => (REVIEWED_DOMAINS as readonly string[]).includes(domain))).toEqual([])
})

it('只放行已审阅的域：拒绝名单上的域与协议定义里没有的域（如 Electron 独有的域）都拒绝', () => {
  expect(checkCdp('Runtime.evaluate', {})).toEqual({ ok: true })
  expect(checkCdp('Target.getTargets', {})).toEqual({ ok: false })
  expect(checkCdp('ElectronExtras.doSomething', {})).toEqual({ ok: false })
})

it('拒绝能序列化跨站 iframe 内容的命令，以及会干扰页面感知与对话框接管的命令', () => {
  for (const method of [
    'Page.captureSnapshot',
    'Page.printToPDF',
    'Page.disable',
    'Runtime.disable',
    'Runtime.addBinding',
    'Runtime.removeBinding',
    'Page.removeScriptToEvaluateOnNewDocument',
  ])
    expect([method, checkCdp(method, {})]).toEqual([method, { ok: false }])
})
