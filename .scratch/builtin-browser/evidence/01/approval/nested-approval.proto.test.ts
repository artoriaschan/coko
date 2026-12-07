// 一次性原型（01 号验证票）：pi-codemode 脚本里的嵌套函数调用经 pi 的 runToolCall 进入 Coko 现有的权限判定与审批。不进入产品。
// 运行：pnpm exec vitest run --config .scratch/builtin-browser/evidence/01/approval/vitest.config.ts
//
// 原型捷径：运行时不把 Agent 的 beforeToolCall 交给工具，这里用 vi.mock 包一层 Agent 在构造时记下实例，工具执行时从实例取
// beforeToolCall / afterToolCall / state。产品里需要由运行时经 ToolExecutionContext 提供这一入口（见证据）。
import { CodemodeSandbox } from '@earendil-works/pi-codemode'
import { runToolCall, type Agent, type AgentToolCall } from '@earendil-works/pi-agent-core'
import { Type } from 'typebox'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAgentRuntime } from '../../../../../packages/agent/src/engine/runtime.ts'
import type { RunEntry } from '../../../../../packages/agent/src/engine/types.ts'
import { createFauxModels, fauxAssistantMessage, fauxToolCall } from '../../../../../packages/agent/src/testing/faux.ts'
import { createTempWorkspace, type TempWorkspace } from '../../../../../packages/agent/src/testing/workspace.ts'
import { createToolRegistry } from '../../../../../packages/agent/src/tools/registry.ts'
import type { CokoTool } from '../../../../../packages/agent/src/tools/types.ts'

const captured: { agent?: Agent } = {}
vi.mock('@earendil-works/pi-agent-core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@earendil-works/pi-agent-core')>()
  class CapturingAgent extends actual.Agent {
    constructor(options: ConstructorParameters<typeof actual.Agent>[0]) {
      super(options)
      captured.agent = this as unknown as Agent
    }
  }
  return { ...actual, Agent: CapturingAgent }
})

let ws: TempWorkspace
beforeEach(async () => {
  ws = await createTempWorkspace('coko-proto-')
})
afterEach(async () => {
  await ws.dispose()
})

const textOf = (content: readonly { type: string; text?: string }[]) => content.map((b) => b.text ?? '').join('')
const events: { at: number; what: string }[] = []
const t0 = Date.now()
const mark = (what: string) => events.push({ at: Date.now() - t0, what })

/** 嵌套调用的目标：一个浏览器函数，判定对象为站点。 */
const browserFn: CokoTool = {
  name: 'browser_fn',
  label: 'browser_fn',
  description: 'one browser function call (nested only)',
  parameters: Type.Object({ fn: Type.String(), site: Type.String() }),
  effect: 'side-effect',
  permissionSubject: (args) => args.site,
  async execute(_id, args) {
    mark(`browser_fn executed ${args.fn}@${args.site}`)
    return { content: [{ type: 'text', text: `ran ${args.fn} on ${args.site}` }], details: {} }
  },
}

/** 外层工具：在 codemode 里执行脚本，page.run 经 runToolCall 走运行时的 beforeToolCall（权限判定、Hook、审批）。 */
function browserTool(options: { timeoutMs?: number; budgetMs?: number }): CokoTool {
  return {
    name: 'browser',
    label: 'browser',
    description: 'run a browser script',
    parameters: Type.Object({ code: Type.String() }),
    effect: 'side-effect',
    ...(options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs }),
    async execute(toolCallId, { code }, signal) {
      mark('browser start')
      const agent = captured.agent!
      const assistantMessage = [...agent.state.messages].reverse().find((m) => m.role === 'assistant') as never
      // 自管时限：审批等待期间暂停计时（options.budgetMs）。
      let used = 0
      let since = Date.now()
      let waiting = 0
      const budget = new AbortController()
      let timer: NodeJS.Timeout | undefined
      const arm = () => {
        if (options.budgetMs === undefined) return
        since = Date.now()
        timer = setTimeout(() => budget.abort(new Error(`budget ${options.budgetMs}ms used up`)), options.budgetMs - used)
      }
      const pause = () => {
        if (options.budgetMs === undefined) return
        if (waiting++ === 0) {
          clearTimeout(timer)
          used += Date.now() - since
        }
      }
      const resume = () => {
        if (options.budgetMs === undefined) return
        if (--waiting === 0) arm()
      }
      arm()
      const scriptSignal = signal ? AbortSignal.any([signal, budget.signal]) : budget.signal
      let n = 0
      const sandbox = new CodemodeSandbox({
        timeoutMs: Infinity,
        globals: [
          {
            name: 'page.run',
            execute: async (args) => {
              const call: AgentToolCall = { type: 'toolCall', id: `${toolCallId}.${++n}`, name: 'browser_fn', arguments: args as Record<string, unknown> }
              const outcome = await runToolCall(call, {
                tools: [browserFn],
                beforeToolCall: async (context, s) => {
                  pause()
                  try {
                    return await agent.beforeToolCall!(context, s)
                  } finally {
                    resume()
                  }
                },
                ...(agent.afterToolCall ? { afterToolCall: agent.afterToolCall } : {}),
                assistantMessage,
                context: { systemPrompt: agent.state.systemPrompt, messages: agent.state.messages, tools: agent.state.tools },
                signal: scriptSignal,
              })
              const text = textOf(outcome.result.content)
              if (outcome.isError) throw new Error(text)
              return text
            },
          },
        ],
      })
      try {
        const result = await sandbox.execute(code, { signal: scriptSignal })
        mark(`browser end ok=${result.ok}`)
        const out = result.output.map((item) => (item.type === 'text' ? item.text : '[image]')).join('\n')
        const tail = result.ok ? `return: ${JSON.stringify(result.value)}` : `error(${result.error.kind}): ${result.error.message}`
        return { content: [{ type: 'text', text: `${out}\n${tail}` }], details: { budgetUsedMs: used } }
      } finally {
        clearTimeout(timer)
        await sandbox.close()
      }
    },
  }
}

/** 同批里的另一个调用：观察外层调用对执行槽的占用。 */
const probe: CokoTool = {
  name: 'probe',
  label: 'probe',
  description: 'probe',
  parameters: Type.Object({}),
  effect: 'read',
  async execute() {
    mark('probe executed')
    return { content: [{ type: 'text', text: 'probe' }], details: {} }
  },
}

function harness(browser: CokoTool, timeouts?: { defaultTimeoutMs?: number; graceMs?: number }) {
  const { faux, models, model } = createFauxModels()
  const registry = createToolRegistry()
  registry.register(browser)
  registry.register(browserFn)
  registry.register(probe)
  const entries: RunEntry[] = []
  const waiters = new Set<() => void>()
  const runtime = createAgentRuntime({
    models,
    model,
    cwd: ws.dir,
    sessionId: 's1',
    tools: registry,
    // 嵌套函数在注册表里（供判定取 permissionSubject 与权限类），但不提供给模型。
    initialToolNames: ['browser', 'probe'],
    commit: async () => {},
    ...(timeouts ? { timeouts } : {}),
    // 外层 browser 与 probe 由允许规则放行；browser_fn 没有规则，按未归类的宿主工具询问。
    permissions: { mode: () => 'default', rules: () => [{ behavior: 'allow', tool: 'browser' }, { behavior: 'allow', tool: 'probe' }] },
  })
  runtime.subscribe((event) => {
    if (event.kind !== 'entry') return
    entries.push(event.entry)
    if (event.entry.kind === 'approval_request') mark(`approval_request ${event.entry.payload.toolCallId} ${event.entry.payload.subject}`)
    if (event.entry.kind === 'approval_decision') mark(`approval_decision ${event.entry.payload.outcome}`)
    for (const waiter of waiters) waiter()
  })
  const request = (n = 1) =>
    new Promise<Extract<RunEntry, { kind: 'approval_request' }>>((resolve) => {
      const check = () => {
        const found = entries.filter((e): e is Extract<RunEntry, { kind: 'approval_request' }> => e.kind === 'approval_request')[n - 1]
        if (!found) return
        waiters.delete(check)
        resolve(found)
      }
      waiters.add(check)
      check()
    })
  const toolResults = () =>
    entries.flatMap((e) => (e.kind === 'message' && e.payload.role === 'toolResult' ? [e.payload as { toolCallId: string; isError: boolean; content: { type: string; text?: string }[] }] : []))
  return { faux, runtime, entries, request, toolResults }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const SCRIPT = `
  text(await page.run({ fn: "click", site: "a.test" }))
  let second
  try { second = await page.run({ fn: "read", site: "b.test" }) } catch (e) { second = "threw: " + e.message }
  text(second)
  return "done"
`
const SCRIPT_BOTH_CAUGHT = `
  for (const site of ["a.test", "b.test"]) {
    try { text(await page.run({ fn: "click", site })) } catch (e) { text(site + " threw: " + e.message) }
  }
  return "done"
`

describe('脚本中途的站点审批经 runToolCall 进入现有审批流程', () => {
  it('询问时脚本暂停；允许后继续；拒绝（带反馈）时那一步在脚本里抛错，Run 继续', async () => {
    events.length = 0
    const h = harness(browserTool({}))
    h.faux.setResponses([fauxAssistantMessage(fauxToolCall('browser', { code: SCRIPT }, { id: 'b1' }), { stopReason: 'toolUse' }), fauxAssistantMessage('done')])
    const run = h.runtime.run('go')
    const first = await h.request(1)
    expect(first.payload).toMatchObject({ toolCallId: 'b1.1', toolName: 'browser_fn', kind: 'tool', subject: 'a.test' })
    // 未归类的宿主工具（other）建议的是整个工具的允许规则，不带站点；按站点的建议要等新增 browser 权限类。
    expect(first.payload.suggestions).toEqual([{ behavior: 'allow', tool: 'browser_fn' }])
    await sleep(300)
    // 等待期间脚本暂停：嵌套函数没有执行。
    expect(events.some((e) => e.what.startsWith('browser_fn executed'))).toBe(false)
    await h.runtime.answerApproval(first.payload.requestId, { decision: 'allow', scope: 'once' })
    const second = await h.request(2)
    expect(second.payload).toMatchObject({ toolCallId: 'b1.2', subject: 'b.test' })
    await h.runtime.answerApproval(second.payload.requestId, { decision: 'deny', feedback: 'not this site' })
    const result = await run
    expect(result.status).toBe('completed')
    const browserResult = h.toolResults().find((r) => r.toolCallId === 'b1')!
    expect(browserResult.isError).toBe(false)
    expect(textOf(browserResult.content)).toContain('ran click on a.test')
    expect(textOf(browserResult.content)).toContain('threw: The user rejected this tool call and said:\nnot this site')
    expect(textOf(browserResult.content)).toContain('return: "done"')
    console.log('[proto] allow/deny-with-feedback', JSON.stringify({ events, kinds: h.entries.map((e) => (e.kind === 'message' ? e.payload.role : e.kind)) }))
  })

  it('无反馈的拒绝：那一步抛错，同一脚本后续的嵌套调用被跳过，Run 在本批结束后停止', async () => {
    events.length = 0
    const h = harness(browserTool({}))
    h.faux.setResponses([fauxAssistantMessage(fauxToolCall('browser', { code: SCRIPT_BOTH_CAUGHT }, { id: 'b1' }), { stopReason: 'toolUse' }), fauxAssistantMessage('done')])
    const run = h.runtime.run('go')
    const first = await h.request(1)
    await h.runtime.answerApproval(first.payload.requestId, { decision: 'deny' })
    const result = await run
    const browserResult = h.toolResults().find((r) => r.toolCallId === 'b1')!
    console.log('[proto] deny-no-feedback', JSON.stringify({ status: result.status, text: textOf(browserResult.content), approvals: h.entries.filter((e) => e.kind === 'approval_request').length }))
    expect(textOf(browserResult.content)).toContain('The user rejected this tool call. Stop and wait')
    expect(textOf(browserResult.content)).toContain('Skipped: the user rejected an earlier tool call in this batch.')
  })

  it('外层调用占用执行槽：同批的 read 调用等外层脚本（含审批等待）结束后才执行', async () => {
    events.length = 0
    const h = harness(browserTool({}))
    h.faux.setResponses([
      fauxAssistantMessage([fauxToolCall('browser', { code: 'return await page.run({ fn: "click", site: "a.test" })' }, { id: 'b1' }), fauxToolCall('probe', {}, { id: 'p1' })], {
        stopReason: 'toolUse',
      }),
      fauxAssistantMessage('done'),
    ])
    const run = h.runtime.run('go')
    const first = await h.request(1)
    await sleep(500)
    mark('answering')
    await h.runtime.answerApproval(first.payload.requestId, { decision: 'allow' })
    await run
    const at = (what: string) => events.find((e) => e.what.startsWith(what))!.at
    console.log('[proto] slot', JSON.stringify(events))
    expect(at('probe executed')).toBeGreaterThanOrEqual(at('browser end'))
  })

  it('统一超时（withTimeout）把审批等待计入外层时限：超时后等待中的审批以 cancelled 结束', async () => {
    events.length = 0
    const h = harness(browserTool({ timeoutMs: 400 }))
    h.faux.setResponses([
      fauxAssistantMessage(fauxToolCall('browser', { code: 'return await page.run({ fn: "click", site: "a.test" })' }, { id: 'b1' }), { stopReason: 'toolUse' }),
      fauxAssistantMessage('done'),
    ])
    const run = h.runtime.run('go')
    await h.request(1)
    await run
    const browserResult = h.toolResults().find((r) => r.toolCallId === 'b1')!
    const decision = h.entries.find((e) => e.kind === 'approval_decision')
    console.log('[proto] unified-timeout', JSON.stringify({ text: textOf(browserResult.content), isError: browserResult.isError, decision: decision?.payload, events }))
    expect(textOf(browserResult.content)).toContain('timed out after 400ms')
    expect(decision?.payload).toMatchObject({ outcome: 'cancelled' })
  })

  it('外层关闭统一超时（timeoutMs 0）、工具自管时限并在审批等待期间暂停计时：等待超过时限也能完成', async () => {
    events.length = 0
    const h = harness(browserTool({ timeoutMs: 0, budgetMs: 400 }))
    h.faux.setResponses([
      fauxAssistantMessage(fauxToolCall('browser', { code: 'return await page.run({ fn: "click", site: "a.test" })' }, { id: 'b1' }), { stopReason: 'toolUse' }),
      fauxAssistantMessage('done'),
    ])
    const run = h.runtime.run('go')
    const first = await h.request(1)
    await sleep(900)
    await h.runtime.answerApproval(first.payload.requestId, { decision: 'allow' })
    await run
    const browserResult = h.toolResults().find((r) => r.toolCallId === 'b1')!
    console.log('[proto] self-managed-budget', JSON.stringify({ text: textOf(browserResult.content), details: (browserResult as { details?: unknown }).details, events }))
    expect(textOf(browserResult.content)).toContain('return: "ran click on a.test"')
  })

  it('暂停 Run：等待中的嵌套审批被取消，那一步以“暂停前未批准”抛错', async () => {
    events.length = 0
    const h = harness(browserTool({}))
    h.faux.setResponses([
      fauxAssistantMessage(fauxToolCall('browser', { code: 'return await page.run({ fn: "click", site: "a.test" })' }, { id: 'b1' }), { stopReason: 'toolUse' }),
      fauxAssistantMessage('done'),
    ])
    const run = h.runtime.run('go')
    await h.request(1)
    h.runtime.pause()
    const result = await run
    const browserResult = h.toolResults().find((r) => r.toolCallId === 'b1')!
    console.log('[proto] pause', JSON.stringify({ status: result.status, text: textOf(browserResult.content) }))
    expect(textOf(browserResult.content)).toContain('Not run: the user paused the run before this call was approved.')
  })
})
