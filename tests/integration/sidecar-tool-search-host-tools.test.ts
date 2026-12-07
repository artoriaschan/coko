// 宿主贡献的按需工具（Host Tool 声明 onDemandGroup）：真实 Sidecar + COKO_TEST_ON_DEMAND_TOOL=1 注册的测试工具 test_host_lookup（分组 Test host tools）。
// 覆盖目录分组与 MCP Server 并列、关键词与确切名称加载、权限审批与 Hook、重启与压缩后保留、乐观加载、开关关闭与子代理直接提供。
// 回退、分叉、交接与重试/继续只按加载条目工作，与工具来源无关，由 MCP 的用例（sidecar-tool-search-boundaries/lifecycle）覆盖。
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { API_ROUTES, apiPaths, configPaths, hookPaths, mcpPaths, permissionPaths, type SessionEntryRecord } from '@coko/protocol'
import { stdioServerConfig } from '../fixtures/mcp/index.ts'
import { client, connect, exchange, fauxScript, hookCommand, sidecarDirs, startSidecar, tempDir, waitApproval } from './sidecar-harness.ts'

const HOST = 'test_host_lookup'
const call = (name: string, id: string, args: Record<string, unknown>) => ({ content: [{ type: 'toolCall', name, id, arguments: args }] })
const reply = (content: string) => ({ content })
const env = (script: string) => ({ COKO_FAUX_SCRIPT: script, COKO_TEST_ON_DEMAND_TOOL: '1' })
const jsonl = async (path: string): Promise<any[]> =>
  (await readFile(path, 'utf8'))
    .split('\n')
    .filter(Boolean)
    .map((line) => JSON.parse(line))
/** 一次请求实际提供给模型的工具名（按 system 消息的增删累计）。 */
const toolsOf = (messages: any[]) => {
  const names = new Set<string>()
  for (const message of messages) {
    for (const tool of message.toolsAdded ?? []) names.add(tool.name)
    for (const tool of message.toolsRemoved ?? []) names.delete(tool.name)
  }
  return names
}
const catalogText = (entries: SessionEntryRecord[]) =>
  entries.flatMap((entry) => {
    if (entry.kind !== 'message') return []
    const message = entry.payload as { role: string; content: unknown }
    return message.role === 'user' && Array.isArray(message.content)
      ? message.content.flatMap((block) => (block.type === 'text' && block.text.startsWith('<state_update name="on_demand_tools">') ? [block.text] : []))
      : []
  })
const resultOf = (entries: SessionEntryRecord[], id: string) =>
  entries.find((entry) => entry.kind === 'message' && (entry.payload as any).toolCallId === id)?.payload as
    | { isError: boolean; content: { type: string; text: string }[] }
    | undefined

async function setup(responses: unknown[], options: { toolSearch?: boolean; mcp?: boolean; mode?: string; hooks?: unknown } = {}) {
  const root = await tempDir()
  const dirs = await sidecarDirs()
  const requestLog = join(root, 'requests.jsonl')
  await writeFile(requestLog, '')
  const script = await fauxScript(root, { requestLog, contextWindow: 300_000, responses })
  const sidecar = await startSidecar({ dirs, env: env(script) })
  const cookie = await exchange(sidecar)
  const api = client(sidecar, cookie)
  const stream = await connect(sidecar, cookie)
  const workspaceId = (await api.post(API_ROUTES.workspaces, { path: root })).body.id as string
  expect((await api.put(configPaths.config, { values: { mcp: { toolSearch: options.toolSearch ?? true } }, expectedRevision: 0 })).status).toBe(200)
  const saved = [
    ...(options.mcp ? [await api.put(mcpPaths.servers, { servers: { demo: stdioServerConfig() }, workspaceId, expectedRevision: 0 })] : []),
    ...(options.hooks ? [await api.put(hookPaths.hooks, { hooks: options.hooks, expectedRevision: 0 })] : []),
  ]
  expect(saved.map((response) => response.status)).toEqual(saved.map(() => 200))
  const sessionId = (await api.post(API_ROUTES.sessions, { workspaceId })).body.id as string
  expect((await api.put(permissionPaths.sessionPermissionMode(sessionId), { mode: options.mode ?? 'full-access' })).status).toBe(200)
  stream.send({ type: 'subscribe', sessionId, afterSeq: 0 })
  await stream.waitFor((m) => m.type === 'subscribed' && m.sessionId === sessionId)
  const start = async (text: string) => {
    const started = await api.post(apiPaths.sessionMessages(sessionId), { text })
    expect(started.status).toBe(202)
    return started.body.runId as string
  }
  const finished = async (runId: string) => {
    await stream.waitFor(() => stream.entries(sessionId).some((entry) => entry.kind === 'run_end' && entry.runId === runId))
    return stream.entries(sessionId).filter((entry) => entry.runId === runId)
  }
  return { root, dirs, sidecar, api, stream, sessionId, requestLog, start, finished, send: async (text: string) => finished(await start(text)) }
}

describe('on-demand host tools', () => {
  it('stays out of the first request, is listed under its own group beside MCP servers, loads by keywords and runs through approval and hooks', async () => {
    const root = await tempDir()
    const hookRecord = join(root, 'pre-tool-use.jsonl')
    const h = await setup([call('tool_search', 'keywords', { query: 'fixture record lookup' }), call(HOST, 'use', { key: 'alpha' }), reply('done')], {
      mcp: true,
      mode: 'default',
      hooks: { PreToolUse: [{ matcher: HOST, hooks: [{ type: 'command', command: hookCommand('--record', hookRecord) }] }] },
    })
    const runId = await h.start('find the lookup tool')
    const approval = await waitApproval(h.stream, h.sessionId)
    expect(approval).toMatchObject({ toolName: HOST })
    expect((await h.api.post(apiPaths.sessionApproval(h.sessionId, approval.requestId), { decision: 'allow' })).status).toBe(204)
    const entries = await h.finished(runId)
    expect(entries.at(-1)!.payload).toEqual({ status: 'completed' })

    const requests = await jsonl(h.requestLog)
    expect(toolsOf(requests[0]).has('tool_search')).toBe(true)
    expect(toolsOf(requests[0]).has(HOST)).toBe(false)
    const [catalog] = catalogText(entries)
    expect(catalog).toContain('Test host tools (1 tools):\n- test_host_lookup: Test tool: looks up a fixture record by key')
    expect(catalog).toMatch(/\ndemo \(\d+ tools\):\n- mcp__demo__/)

    const search = JSON.parse(resultOf(entries, 'keywords')!.content[0]!.text)
    expect(search).toMatchObject({ matches: [{ name: HOST, group: 'Test host tools', alreadyAvailable: false }], loaded: [HOST] })
    expect(entries.filter((entry) => entry.kind === 'tool_load').map((entry) => entry.payload)).toEqual([
      { names: [HOST], source: 'search', toolCallId: 'keywords' },
    ])
    expect(toolsOf(requests[1]).has(HOST)).toBe(true)
    expect(resultOf(entries, 'use')).toMatchObject({ isError: false, content: [{ type: 'text', text: 'record:alpha' }] })
    expect((await jsonl(hookRecord)).map((input) => input.tool_name)).toEqual([HOST])
    expect(await h.sidecar.stop()).toEqual({ code: 0, signal: null })
  })

  it('loads by exact name and keeps the load through Sidecar restart and compaction without a new search', async () => {
    const h = await setup([call('tool_search', 'exact', { query: `select:${HOST}` }), call(HOST, 'use', { key: 'beta' }), reply('loaded')])
    await h.send('x'.repeat(4_000))
    expect(toolsOf((await jsonl(h.requestLog)).at(-1)).has(HOST)).toBe(true)
    await h.sidecar.stop()

    const script = await fauxScript(
      h.root,
      { requestLog: h.requestLog, contextWindow: 300_000, responses: ['after restart', 'padding', 'SUMMARY', 'after compaction'].map(reply) },
      'restarted.json',
    )
    const sidecar = await startSidecar({ dirs: h.dirs, env: env(script) })
    const cookie = await exchange(sidecar)
    const api = client(sidecar, cookie)
    const stream = await connect(sidecar, cookie)
    stream.send({ type: 'subscribe', sessionId: h.sessionId, afterSeq: 0 })
    await stream.waitFor((m) => m.type === 'subscribed' && m.sessionId === h.sessionId)
    const send = async (text: string) => {
      const started = await api.post(apiPaths.sessionMessages(h.sessionId), { text })
      expect(started.status).toBe(202)
      await stream.waitFor(() => stream.entries(h.sessionId).some((entry) => entry.kind === 'run_end' && entry.runId === started.body.runId))
      return stream.entries(h.sessionId).filter((entry) => entry.runId === started.body.runId)
    }
    await send('y'.repeat(48_000))
    expect(toolsOf((await jsonl(h.requestLog)).at(-1)).has(HOST)).toBe(true)
    await send('w'.repeat(40_000))
    const compacted = await send('/compact')
    const compaction = compacted.find((entry) => entry.kind === 'compaction')!
    const load = stream.entries(h.sessionId).find((entry) => entry.kind === 'tool_load')!
    expect(load.seq).toBeLessThan((compaction.payload as { firstKeptSeq: number }).firstKeptSeq)
    await send('after compaction')
    expect(toolsOf((await jsonl(h.requestLog)).at(-1)).has(HOST)).toBe(true)
    expect(stream.entries(h.sessionId).filter((entry) => entry.kind === 'tool_load')).toHaveLength(1)
    expect(await sidecar.stop()).toEqual({ code: 0, signal: null })
  })

  it('optimistically loads a cataloged host tool called directly before loading it', async () => {
    const h = await setup([call(HOST, 'cold', { key: 'cold' }), call(HOST, 'retry', { key: 'warm' }), reply('done')])
    const entries = await h.send('call it directly')
    const expected = (await readFile(new URL('../fixtures/tool-search/optimistic-result.txt', import.meta.url), 'utf8')).trim()
    expect(resultOf(entries, 'cold')).toMatchObject({ isError: true, content: [{ type: 'text', text: expected }] })
    expect(entries.filter((entry) => entry.kind === 'tool_load').map((entry) => entry.payload)).toEqual([
      { names: [HOST], source: 'optimistic', toolCallId: 'cold' },
    ])
    expect(toolsOf((await jsonl(h.requestLog))[1]).has(HOST)).toBe(true)
    expect(resultOf(entries, 'retry')).toMatchObject({ isError: false, content: [{ type: 'text', text: 'record:warm' }] })
    expect(await h.sidecar.stop()).toEqual({ code: 0, signal: null })
  })

  it('is provided directly without search or catalog when the global switch is off', async () => {
    const h = await setup([reply('done')], { toolSearch: false })
    const entries = await h.send('switch off')
    const tools = toolsOf((await jsonl(h.requestLog))[0])
    expect(tools.has(HOST)).toBe(true)
    expect(tools.has('tool_search')).toBe(false)
    expect(entries.some((entry) => entry.kind === 'state_update' && (entry.payload as any).name === 'on_demand_tools')).toBe(false)
    expect(await h.sidecar.stop()).toEqual({ code: 0, signal: null })
  })

  it.each([undefined, 'teammate'])('children receive the host tool directly without search (%s)', async (name) => {
    const h = await setup([
      {
        match: 'ROOT-DELEGATE',
        content: [
          {
            type: 'toolCall',
            id: 'delegate',
            name: 'agent',
            arguments: { description: 'lookup', prompt: 'CHILD-LOOKUP now', subagent_type: 'general', ...(name ? { name } : {}) },
          },
        ],
      },
      { match: 'CHILD-LOOKUP', content: [{ type: 'toolCall', id: 'child-use', name: HOST, arguments: { key: 'child' } }] },
      { match: 'CHILD-LOOKUP', content: 'child done' },
      reply('parent done'),
    ])
    await h.start('ROOT-DELEGATE')
    await h.stream.waitFor(() => h.stream.entries(h.sessionId).some((entry) => entry.kind === 'agent_end'), 30_000)
    const childId = (h.stream.entries(h.sessionId).find((entry) => entry.kind === 'agent_start')!.payload as { agentId: string }).agentId
    const child = (await h.api.get(apiPaths.session(childId))).body.entries as SessionEntryRecord[]
    expect(child.filter((entry) => entry.kind === 'state_update' && (entry.payload as any).name === 'on_demand_tools')).toEqual([])
    expect(resultOf(child, 'child-use')).toMatchObject({ isError: false, content: [{ type: 'text', text: 'record:child' }] })
    const childRequest = (await jsonl(h.requestLog)).find((messages: any[]) =>
      messages.some((m) => m.role === 'user' && JSON.stringify(m.content).includes('CHILD-LOOKUP')),
    )!
    expect(toolsOf(childRequest).has(HOST)).toBe(true)
    expect(toolsOf(childRequest).has('tool_search')).toBe(false)
    expect(await h.sidecar.stop()).toEqual({ code: 0, signal: null })
  })
})
