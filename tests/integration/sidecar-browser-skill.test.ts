// 内置 Skill browser（BR-50、51、56）：真实 Sidecar（源码运行，内置位置为 apps/server/builtin-skills），browser-main.ts 扮演 main。
// /browser 与 skill 工具加载它时 browser 同时计为已加载（tool_load v2 的 source skill）；停用后 /browser 不展开、browser 仍可经工具搜索加载；
// 项目与用户 Skill 声明 coko-load-tools 不生效；同名的用户 Skill 遮蔽内置的（AC-20、AC-21）。
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { commandPaths, configPaths, skillPaths, type SessionEntryRecord } from '@coko/protocol'
import { browser, reply, resultOf, setupBrowserSidecar } from './browser-tool-harness.ts'
import { writeCokoHome } from './sidecar-harness.ts'

const BUILTIN = fileURLToPath(new URL('../../apps/server/builtin-skills/browser/SKILL.md', import.meta.url))
const call = (name: string, id: string, args: Record<string, unknown>) => ({ content: [{ type: 'toolCall', name, id, arguments: args }] })
const toolsOf = (messages: { toolsAdded?: { name: string }[]; toolsRemoved?: { name: string }[] }[]) => {
  const names = new Set<string>()
  for (const message of messages) {
    for (const tool of message.toolsAdded ?? []) names.add(tool.name)
    for (const tool of message.toolsRemoved ?? []) names.delete(tool.name)
  }
  return names
}
const loads = (entries: SessionEntryRecord[]) => entries.filter((entry) => entry.kind === 'tool_load').map((entry) => entry.payload)
const userText = (entries: SessionEntryRecord[]) => {
  const message = entries.find((entry) => entry.kind === 'message' && (entry.payload as { role: string }).role === 'user')!.payload as {
    content: { type: string; text: string }[]
  }
  return message.content.map((block) => block.text).join('\n')
}
/** 内置 Skill 的正文（模型可见）的输出快照，独立维护，不由 SKILL.md 生成。 */
const snapshot = async () => (await readFile(new URL('../fixtures/browser-tool/skill-body.md', import.meta.url), 'utf8')).trimEnd()

it(
  '/browser：提交的条目含命令与展开后的 Skill 正文，browser 计为已加载，同一 Run 第一次请求就带它；已加载时不再提交（AC-20）',
  { timeout: 120_000 },
  async () => {
    const h = await setupBrowserSidecar([browser('b1', "return await tabs.open('https://a.test/')"), reply('done'), reply('again')], { toolSearch: true })
    const sessionId = await h.open()
    const entries = await h.send(sessionId, '/browser open https://a.test/')

    expect(entries.find((entry) => entry.kind === 'command')?.payload).toEqual({ name: 'browser', args: 'open https://a.test/', source: 'skill' })
    const text = userText(entries)
    expect(text).toContain(`<skill name="browser" location="${BUILTIN}">`)
    expect(text).toContain(await snapshot())
    expect(text.endsWith('\n\nopen https://a.test/')).toBe(true)
    expect(loads(entries)).toEqual([{ names: ['browser'], source: 'skill', skill: 'browser' }])
    // tool_load 在命令之后（与命令条目同属这次提交）。
    const kinds = entries.map((entry) => entry.kind)
    expect(kinds.indexOf('tool_load')).toBeGreaterThan(kinds.indexOf('command'))
    const [first] = await h.requests()
    expect(toolsOf(first!).has('browser')).toBe(true)
    expect(resultOf(entries, 'b1')?.isError).toBe(false)
    expect(h.main.calls.map((c) => c.fn)).toEqual(['tabs.open'])

    // 已加载：再次 /browser 不重复提交。
    expect(loads(await h.send(sessionId, '/browser again'))).toEqual([])
    expect(await h.sidecar.stop()).toEqual({ code: 0, signal: null })
  },
)

it(
  '模型经 skill 工具加载 browser Skill：结果之后提交带 toolCallId 的加载，下一次请求带 browser，无需工具搜索（AC-20、BR-56）',
  { timeout: 120_000 },
  async () => {
    const h = await setupBrowserSidecar([call('skill', 'k1', { name: 'browser' }), browser('b1', "return await tabs.open('https://a.test/')"), reply('done')], {
      toolSearch: true,
    })
    const entries = await h.send(await h.open(), 'look at a.test')
    const [first, second] = await h.requests()
    expect(Object.values(first![0]!.sections ?? {}).join('\n')).toMatch(/<name>browser<\/name>/)
    expect(toolsOf(first!).has('browser')).toBe(false)
    expect(resultOf(entries, 'k1')?.isError).toBe(false)
    expect(loads(entries)).toEqual([{ names: ['browser'], source: 'skill', skill: 'browser', toolCallId: 'k1' }])
    expect(toolsOf(second!).has('browser')).toBe(true)
    expect(resultOf(entries, 'b1')?.isError).toBe(false)
    expect(await h.sidecar.stop()).toEqual({ code: 0, signal: null })
  },
)

it('开关关闭时 browser 直接提供，/browser 不提交加载', { timeout: 120_000 }, async () => {
  const h = await setupBrowserSidecar([reply('done')], { toolSearch: false })
  const entries = await h.send(await h.open(), '/browser open https://a.test/')
  expect(entries.some((entry) => entry.kind === 'command')).toBe(true)
  expect(loads(entries)).toEqual([])
  expect(await h.sidecar.stop()).toEqual({ code: 0, signal: null })
})

it('停用内置 Skill：/browser 原样作为普通消息、不加载，browser 仍可经工具搜索加载（AC-20、BR-51）', { timeout: 120_000 }, async () => {
  const h = await setupBrowserSidecar([call('tool_search', 's1', { query: 'select:browser' }), reply('done')], { toolSearch: true })
  expect((await h.api.put(configPaths.config, { values: { mcp: { toolSearch: true }, skills: { disabled: ['browser'] } }, expectedRevision: 1 })).status).toBe(
    200,
  )
  const listed = (await h.api.get(`${skillPaths.skills}?workspaceId=${h.workspaceId}`)).body.skills as { name: string; scope: string; enabled: boolean }[]
  expect(listed.find((skill) => skill.name === 'browser')).toMatchObject({ scope: 'builtin', enabled: false })

  const entries = await h.send(await h.open(), '/browser open https://a.test/')
  expect(entries.some((entry) => entry.kind === 'command')).toBe(false)
  // 用户消息的文本块之前只有 State Update，没有 <skill> 块。
  expect(userText(entries).split('\n').at(-1)).toBe('/browser open https://a.test/')
  expect(userText(entries)).not.toContain('<skill')
  const [first, second] = await h.requests()
  expect(Object.values(first![0]!.sections ?? {}).join('\n')).not.toMatch(/<name>browser<\/name>/)
  expect(loads(entries)).toEqual([{ names: ['browser'], source: 'search', toolCallId: 's1' }])
  expect(toolsOf(second!).has('browser')).toBe(true)
  expect(await h.sidecar.stop()).toEqual({ code: 0, signal: null })
})

it('项目与用户的 Skill 声明 coko-load-tools 不生效：/<name> 与 skill 工具都不加载 browser', { timeout: 120_000 }, async () => {
  const h = await setupBrowserSidecar([call('skill', 'k1', { name: 'web' }), reply('done')], { toolSearch: true })
  const declaring = (name: string) => `---\nname: ${name}\ndescription: Browse with ${name}\nmetadata:\n  coko-load-tools: browser\n---\nUse the browser.\n`
  await writeCokoHome(h.dirs, 'skills/web/SKILL.md', declaring('web'))
  // 项目 Skill：Workspace 即 h.root。
  const project = join(h.root, '.coko', 'skills', 'site', 'SKILL.md')
  await mkdir(dirname(project), { recursive: true })
  await writeFile(project, declaring('site'))
  const sessionId = await h.open()
  const byTool = await h.send(sessionId, 'use web')
  expect(resultOf(byTool, 'k1')?.isError).toBe(false)
  const byCommand = await h.send(sessionId, '/site go')
  expect(byCommand.find((entry) => entry.kind === 'command')?.payload).toMatchObject({ name: 'site' })
  expect(userText(byCommand)).toContain(project)
  expect(loads([...byTool, ...byCommand])).toEqual([])
  for (const request of await h.requests()) expect(toolsOf(request).has('browser')).toBe(false)
  expect(await h.sidecar.stop()).toEqual({ code: 0, signal: null })
})

it('同名的用户 Skill 生效，内置的记为被遮蔽；删除后内置的生效，来源为内置（AC-21）', { timeout: 120_000 }, async () => {
  const h = await setupBrowserSidecar([reply('done')], { toolSearch: true })
  const user = await writeCokoHome(h.dirs, 'skills/browser/SKILL.md', '---\nname: browser\ndescription: My own browser notes\n---\nMine.\n')
  const list = async () =>
    (await h.api.get(`${skillPaths.skills}?workspaceId=${h.workspaceId}`)).body as {
      skills: { name: string; scope: string; path: string }[]
      diagnostics: { code: string; path: string }[]
    }
  const commands = async () =>
    ((await h.api.get(`${commandPaths.commands}?workspaceId=${h.workspaceId}`)).body.commands as { name: string; source: string; path: string }[]).filter(
      (command) => command.name === 'browser',
    )

  const shadowed = await list()
  expect(shadowed.skills.filter((skill) => skill.name === 'browser')).toEqual([expect.objectContaining({ scope: 'user', path: user })])
  expect(shadowed.diagnostics).toContainEqual(expect.objectContaining({ code: 'shadowed', path: BUILTIN }))
  expect(await commands()).toEqual([expect.objectContaining({ source: 'skill', path: user })])
  // 用户的 Skill 没有随它加载的工具。
  const entries = await h.send(await h.open(), '/browser hi')
  expect(userText(entries)).toContain('Mine.')
  expect(loads(entries)).toEqual([])

  await rm(join(h.dirs.cokoHome, 'skills', 'browser'), { recursive: true })
  const restored = await list()
  expect(restored.skills.filter((skill) => skill.name === 'browser')).toEqual([expect.objectContaining({ scope: 'builtin', path: BUILTIN })])
  expect(restored.diagnostics.filter((d) => d.code === 'shadowed')).toEqual([])
  expect(await commands()).toEqual([expect.objectContaining({ source: 'skill', path: BUILTIN })])
  expect(await h.sidecar.stop()).toEqual({ code: 0, signal: null })
})
