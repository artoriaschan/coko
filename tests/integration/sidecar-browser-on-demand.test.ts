// browser 是按需工具（BR-53、BR-55）：真实 Sidecar，browser-main.ts 扮演 main。开关打开时第一次请求不带 browser、目录的 Built-in browser 分组列出它，
// 经 tool_search 加载后调用并在 Sidecar 重启后仍为已加载（AC-01、AC-02）；开关关闭时直接提供、没有目录（AC-03）。
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { apiPaths, type SessionEntryRecord } from '@coko/protocol'
import { browser, reply, resultOf, setupBrowserSidecar } from './browser-tool-harness.ts'
import { client, connect, exchange, fauxScript, startSidecar } from './sidecar-harness.ts'

const call = (name: string, id: string, args: Record<string, unknown>) => ({ content: [{ type: 'toolCall', name, id, arguments: args }] })
/** 一次请求实际提供给模型的工具名（按 system 消息的增删累计）。 */
const toolsOf = (messages: { toolsAdded?: { name: string }[]; toolsRemoved?: { name: string }[] }[]) => {
  const names = new Set<string>()
  for (const message of messages) {
    for (const tool of message.toolsAdded ?? []) names.add(tool.name)
    for (const tool of message.toolsRemoved ?? []) names.delete(tool.name)
  }
  return names
}
const catalogOf = (entries: SessionEntryRecord[]) =>
  entries.flatMap((entry) => {
    if (entry.kind !== 'message') return []
    const message = entry.payload as { role: string; content: unknown }
    return message.role === 'user' && Array.isArray(message.content)
      ? message.content.flatMap((block: { type: string; text?: string }) =>
          block.type === 'text' && block.text?.startsWith('<state_update name="on_demand_tools">') ? [block.text] : [],
        )
      : []
  })

it(
  '开关打开：第一次请求没有 browser，目录的 Built-in browser 分组列出它；经工具搜索加载后调用被执行，重启 Sidecar 后仍为已加载（AC-01、AC-02）',
  { timeout: 120_000 },
  async () => {
    const h = await setupBrowserSidecar(
      [call('tool_search', 's1', { query: 'select:browser' }), browser('b1', "return await tabs.open('https://a.test/start')"), reply('done')],
      {
        toolSearch: true,
      },
    )
    const sessionId = await h.open()
    const entries = await h.send(sessionId, 'open a page')

    const [first, second] = await h.requests()
    expect(toolsOf(first!).has('browser')).toBe(false)
    expect(toolsOf(first!).has('tool_search')).toBe(true)
    const [catalog] = catalogOf(entries)
    expect(catalog).toMatch(/\nBuilt-in browser \(1 tools\):\n- browser: Run JavaScript that controls the built-in browser/)
    expect(entries.filter((entry) => entry.kind === 'tool_load').map((entry) => entry.payload)).toEqual([
      { names: ['browser'], source: 'search', toolCallId: 's1' },
    ])
    expect(toolsOf(second!).has('browser')).toBe(true)
    expect(resultOf(entries, 'b1')?.isError).toBe(false)
    expect(h.main.calls.map((c) => c.fn)).toEqual(['tabs.open'])
    await h.sidecar.stop()

    // 重启后继续：不再搜索，第一次请求就带 browser 的定义。
    const script = await fauxScript(h.root, { requestLog: join(h.root, 'restarted.jsonl'), responses: [reply('after restart')] }, 'restarted.json')
    const sidecar = await startSidecar({ dirs: h.dirs, env: { COKO_FAUX_SCRIPT: script } })
    const cookie = await exchange(sidecar)
    const api = client(sidecar, cookie)
    const stream = await connect(sidecar, cookie)
    stream.send({ type: 'subscribe', sessionId, afterSeq: 0 })
    await stream.waitFor((m) => m.type === 'subscribed' && m.sessionId === sessionId)
    const started = await api.post(apiPaths.sessionMessages(sessionId), { text: 'again' })
    expect(started.status).toBe(202)
    await stream.waitFor(() => stream.entries(sessionId).some((entry) => entry.kind === 'run_end' && entry.runId === started.body.runId), 60_000)
    const restarted = (await readFile(join(h.root, 'restarted.jsonl'), 'utf8'))
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line))
    expect(toolsOf(restarted[0]).has('browser')).toBe(true)
    expect(stream.entries(sessionId).filter((entry) => entry.kind === 'tool_load')).toHaveLength(1)
    expect(await sidecar.stop()).toEqual({ code: 0, signal: null })
  },
)

it('开关关闭：第一次请求直接带 browser 的定义，没有 tool_search 与目录（AC-03）', { timeout: 120_000 }, async () => {
  const h = await setupBrowserSidecar([reply('done')], { toolSearch: false })
  const entries = await h.send(await h.open(), 'hello')
  const [first] = await h.requests()
  expect(toolsOf(first!).has('browser')).toBe(true)
  expect(toolsOf(first!).has('tool_search')).toBe(false)
  expect(catalogOf(entries)).toEqual([])
  expect(await h.sidecar.stop()).toEqual({ code: 0, signal: null })
})
