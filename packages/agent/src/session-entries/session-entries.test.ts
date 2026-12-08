import { describe, expect, it } from 'vitest'
import { createFauxModels, fauxAssistantMessage, fauxToolCall } from '../testing/faux.ts'
import { createTempWorkspace } from '../testing/workspace.ts'
import { createAgentRuntime } from '../engine/runtime.ts'
import type { RunEntry } from '../engine/types.ts'
import { SESSION_ENTRY_PAYLOADS, type EntryJson } from './index.ts'

const definition = (kind: string) => {
  const found = SESSION_ENTRY_PAYLOADS.find((d) => d.kind === kind)
  if (!found) throw new Error(`kind ${kind} is not defined`)
  return found
}
const check = (kind: string, payload: unknown) => definition(kind).versions.at(-1)!.check(payload)

describe('Session Entry payload 定义', () => {
  it('预先定义规格表中全部 M2–M6 kind，每个 kind 只出现一次', () => {
    expect(SESSION_ENTRY_PAYLOADS.map((d) => d.kind).toSorted()).toEqual(
      [
        'run_start',
        'message',
        'run_end',
        'permission_mode',
        'permission_rule',
        'approval_request',
        'approval_decision',
        'tool_exec',
        'tool_load',
        'confirmation_request',
        'confirmation_answer',
        'file_backup',
        'file_change',
        'rewind',
        'fork_origin',
        'command',
        'compaction',
        'state_update',
        'goal',
        'todo_list',
        'plan',
        'plan_phase',
        'job_start',
        'job_end',
        'job_notification',
        'hook_run',
        'agent_start',
        'agent_end',
        'agent_notification',
        'subagent_origin',
        'schedule_fire',
        'handoff',
        'handoff_failed',
        'handoff_origin',
        'team_task',
        'team_message',
        'model_request',
      ].toSorted(),
    )
  })

  it('运行时提交的每个条目都合其 kind 的 schema（含工具调用、工具结果与模型错误）', async () => {
    const ws = await createTempWorkspace('coko-entries-')
    try {
      const { faux, models, model } = createFauxModels()
      const entries: RunEntry[] = []
      const runtime = createAgentRuntime({
        models,
        model,
        cwd: ws.dir,
        commit: async (entry) => void entries.push(entry),
        retry: { maxRetries: 0, baseDelayMs: 1 },
      })
      faux.setResponses([
        fauxAssistantMessage(fauxToolCall('read', { path: 'missing.txt' }, { id: 'r1' }), { stopReason: 'toolUse' }),
        fauxAssistantMessage([], { stopReason: 'error', errorMessage: 'Invalid API key' }),
        fauxAssistantMessage('recovered'),
      ])
      await runtime.run('read a missing file')
      await runtime.retry()
      expect(entries.map((e) => e.kind)).toEqual([
        'run_start',
        'message',
        'model_request',
        'message',
        'message',
        'model_request',
        'message',
        'run_end',
        'run_start',
        'model_request',
        'message',
        'run_end',
      ])
      const reasons = entries.map((entry) => [entry.kind, check(entry.kind, JSON.parse(JSON.stringify(entry.payload)))])
      expect(reasons).toEqual(entries.map((entry) => [entry.kind, undefined]))
    } finally {
      await ws.dispose()
    }
  })

  it('run_start v1 条目迁移为 v2（原样）；v2 接受 trigger goal 与 goal', () => {
    const versions = definition('run_start').versions
    for (const trigger of ['submit', 'retry', 'continue', 'compact']) {
      expect(versions[0]!.check({ trigger })).toBeUndefined()
      const migrated = versions[1]!.migrate!({ trigger })
      expect(migrated).toEqual({ trigger })
      expect(versions[1]!.check(migrated)).toBeUndefined()
    }
    expect(versions[0]!.check({ trigger: 'goal' })).toEqual(expect.any(String))
    expect(check('run_start', { trigger: 'goal', goal: { goalId: 'g1', round: 2 } })).toBeUndefined()
    expect(check('run_start', { trigger: 'goal', goal: { goalId: 'g1', round: 0 } })).toEqual(expect.any(String))
  })

  it('run_start v2 条目迁移为 v3（原样）；v3 接受 schedule / subagent / handoff 与 schedule 字段，v2 不接受', () => {
    const versions = definition('run_start').versions
    expect(versions).toHaveLength(4)
    for (const payload of [{ trigger: 'submit' }, { trigger: 'goal', goal: { goalId: 'g1', round: 2 } }] as EntryJson[]) {
      expect(versions[1]!.check(payload)).toBeUndefined()
      const migrated = versions[2]!.migrate!(payload)
      expect(migrated).toEqual(payload)
      expect(versions[2]!.check(migrated)).toBeUndefined()
    }
    for (const trigger of ['schedule', 'subagent', 'handoff']) {
      expect(versions[1]!.check({ trigger })).toEqual(expect.any(String))
      expect(check('run_start', { trigger })).toBeUndefined()
    }
    expect(check('run_start', { trigger: 'schedule', schedule: { scheduleId: 'sc1', occurrence: 1000 } })).toBeUndefined()
    expect(check('run_start', { trigger: 'schedule', schedule: { scheduleId: '', occurrence: 1000 } })).toEqual(expect.any(String))
  })

  it('run_start v3 条目迁移为 v4（原样）；v4 另接受 subagent.triggerRunId，v3 不接受', () => {
    const versions = definition('run_start').versions
    const payload = { trigger: 'subagent', subagent: { triggerRunId: 'r1' } } as EntryJson
    expect(versions[2]!.check(payload)).toEqual(expect.any(String))
    expect(versions[3]!.migrate!({ trigger: 'subagent' })).toEqual({ trigger: 'subagent' })
    expect(check('run_start', payload)).toBeUndefined()
    expect(check('run_start', { trigger: 'subagent', subagent: { triggerRunId: '' } })).toEqual(expect.any(String))
  })

  it('plan v1 → v2（原样）：v2 另接受 completed（带 report）与 abandoned，v1 不接受', () => {
    const versions = definition('plan').versions
    expect(versions).toHaveLength(2)
    const v1 = { planId: 'p1', revision: 1, markdown: '# P', status: 'approved' }
    expect(versions[0]!.check(v1)).toBeUndefined()
    expect(versions[0]!.check({ ...v1, status: 'completed' })).toEqual(expect.any(String))
    expect(versions[1]!.migrate!(v1)).toEqual(v1)
    expect(check('plan', { ...v1, status: 'completed', report: '# Done' })).toBeUndefined()
    expect(check('plan', { ...v1, status: 'abandoned' })).toBeUndefined()
    expect(check('plan', { ...v1, status: 'paused' })).toEqual(expect.any(String))
  })

  it('state_update v1 → v2（原样）：v2 另接受 name plan，v1 不接受', () => {
    const versions = definition('state_update').versions
    expect(versions).toHaveLength(2)
    const plan = { name: 'plan', value: { planId: 'p1', revision: 1, title: 'P' } }
    expect(versions[0]!.check({ name: 'goal', value: null })).toBeUndefined()
    expect(versions[0]!.check(plan)).toEqual(expect.any(String))
    expect(versions[1]!.migrate!({ name: 'goal', value: null })).toEqual({ name: 'goal', value: null })
    expect(check('state_update', plan)).toBeUndefined()
    expect(check('state_update', { name: 'other', value: 1 })).toEqual(expect.any(String))
  })

  it('plan_phase v1：none、planning 与带 planId 的 executing；其他形状被拒绝', () => {
    expect(definition('plan_phase').versions).toHaveLength(1)
    for (const payload of [{ phase: 'none' }, { phase: 'planning' }, { phase: 'executing', planId: 'p1' }]) expect(check('plan_phase', payload)).toBeUndefined()
    for (const payload of [{ phase: 'executing' }, { phase: 'planning', planId: 'p1' }, { phase: 'paused' }, { phase: 'executing', planId: '' }])
      expect([payload, check('plan_phase', payload)]).toEqual([payload, expect.any(String)])
  })

  it('approval_decision v3 → v4（原样）：v4 另接受 by reviewer 与理由，v3 不接受', () => {
    const versions = definition('approval_decision').versions
    expect(versions).toHaveLength(4)
    const v3 = { requestId: 'q', outcome: 'denied', by: 'headless' }
    const reviewed = { requestId: 'q', outcome: 'allowed', scope: 'once', by: 'reviewer', reason: 'Listing files is part of the task.' }
    expect(versions[2]!.check(reviewed)).toEqual(expect.any(String))
    expect(versions[3]!.migrate!(v3)).toEqual(v3)
    expect(check('approval_decision', v3)).toBeUndefined()
    expect(check('approval_decision', reviewed)).toBeUndefined()
    expect(check('approval_decision', { ...reviewed, reason: 3 })).toEqual(expect.any(String))
  })

  it('approval_request v1 → v2（原样）：v2 另接受转交理由或失败代码，v1 不接受；取值不合法被拒绝', () => {
    const versions = definition('approval_request').versions
    expect(versions).toHaveLength(3)
    const v1 = { requestId: 'q', toolCallId: 't', toolName: 'bash', kind: 'tool', subject: 'ls', suggestions: [] }
    const escalated = { ...v1, review: { outcome: 'escalated', reason: 'Not sure this was asked for.' } }
    const failed = { ...v1, review: { outcome: 'failed', code: 'timeout' } }
    expect(versions[0]!.check(escalated)).toEqual(expect.any(String))
    expect(versions[1]!.migrate!(v1)).toEqual(v1)
    for (const payload of [
      v1,
      escalated,
      failed,
      ...['request-failed', 'invalid-output', 'no-model', 'budget', 'too-long'].map((code) => ({ ...v1, review: { outcome: 'failed', code } })),
    ])
      expect(check('approval_request', payload)).toBeUndefined()
    for (const review of [
      { outcome: 'escalated', reason: '' },
      { outcome: 'escalated', code: 'timeout' },
      { outcome: 'failed', code: 'slow' },
      { outcome: 'failed', code: 'timeout', reason: 'x' },
      { outcome: 'allowed', reason: 'x' },
    ])
      expect([review, check('approval_request', { ...v1, review })]).toEqual([review, expect.any(String)])
  })

  it('tool_load v1 → v2（原样）：v2 另接受 source skill（必带 Skill 名，toolCallId 可省），v1 不接受', () => {
    const versions = definition('tool_load').versions
    expect(versions).toHaveLength(2)
    const v1 = { names: ['mcp__demo__echo'], source: 'search', toolCallId: 's' }
    const command = { names: ['browser'], source: 'skill', skill: 'browser' }
    const tool = { ...command, toolCallId: 'k1' }
    expect(versions[0]!.check(command)).toEqual(expect.any(String))
    expect(versions[1]!.migrate!(v1)).toEqual(v1)
    for (const payload of [v1, { ...v1, source: 'optimistic' }, command, tool]) expect(check('tool_load', payload)).toBeUndefined()
    for (const payload of [
      { names: ['browser'], source: 'skill' },
      { ...v1, skill: 'browser' },
      { names: ['browser'], source: 'search' },
    ])
      expect([payload, check('tool_load', payload)]).toEqual([payload, expect.any(String)])
  })

  it('approval_request v2 → v3（原样）：v3 另接受嵌套调用的外层调用与操作，v2 不接受', () => {
    const versions = definition('approval_request').versions
    const v2 = { requestId: 'q', toolCallId: 'b1.1', toolName: 'browser_function', kind: 'tool', subject: 'a.test', suggestions: [] }
    const nested = { ...v2, nested: { parentToolCallId: 'b1', label: 'page.info' } }
    expect(versions[1]!.check(nested)).toEqual(expect.any(String))
    expect(versions[2]!.migrate!(v2)).toEqual(v2)
    expect(check('approval_request', nested)).toBeUndefined()
    expect(check('approval_request', { ...v2, nested: { parentToolCallId: 'b1' } })).toEqual(expect.any(String))
  })

  it('model_request 的 purpose 接受 review（v1 上扩展，不升版）', () => {
    expect(definition('model_request').versions).toHaveLength(1)
    const payload = {
      runId: 'r1',
      provider: 'faux',
      model: 'faux-1',
      startedAt: 0,
      durationMs: 1,
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
      stopReason: 'stop',
      retries: 0,
    }
    expect(check('model_request', { ...payload, purpose: 'review' })).toBeUndefined()
    expect(check('model_request', { ...payload, purpose: 'audit' })).toEqual(expect.any(String))
  })

  it('approval_decision v1 → v2 → v3（原样）；v2 接受 by user / hook，v3 另接受 headless', () => {
    const versions = definition('approval_decision').versions
    expect(versions).toHaveLength(4)
    const v1 = { requestId: 'q', outcome: 'allowed', scope: 'session' }
    expect(versions[0]!.check(v1)).toBeUndefined()
    expect(versions[0]!.check({ ...v1, by: 'hook' })).toEqual(expect.any(String))
    expect(versions[1]!.migrate!(v1)).toEqual(v1)
    expect(versions[1]!.check({ ...v1, by: 'hook' })).toBeUndefined()
    expect(versions[1]!.check({ ...v1, by: 'headless' })).toEqual(expect.any(String))
    expect(versions[2]!.migrate!({ ...v1, by: 'hook' })).toEqual({ ...v1, by: 'hook' })
    expect(check('approval_decision', v1)).toBeUndefined()
    expect(check('approval_decision', { ...v1, by: 'hook' })).toBeUndefined()
    expect(check('approval_decision', { requestId: 'q', outcome: 'denied', by: 'headless' })).toBeUndefined()
    expect(check('approval_decision', { ...v1, by: 'script' })).toEqual(expect.any(String))
  })

  it.each([
    [
      'agent_start',
      { agentId: 's2', agentType: 'explore', description: 'find', background: true, toolCallId: 't', goalId: 'g1' },
      { name: 'alice', teammate: true, triggerRunId: 'r1' },
    ],
    [
      'agent_end',
      { agentId: 's2', status: 'completed', usage: { turns: 1, toolCalls: 0, tokens: 1, cost: 0, durationMs: 1 }, resultChars: 0 },
      { status: 'dismissed' },
    ],
    [
      'hook_run',
      { event: 'PreToolUse', hookId: 'h', source: 'global', command: 'c', outcome: 'blocked', durationMs: 0 },
      { source: 'plugin', plugin: 'sample', event: 'TaskCreated' },
    ],
  ])('%s v1 → v2 原样迁移；v2 字段在 v1 中被拒绝', (kind, v1, added) => {
    const versions = definition(kind).versions
    expect(versions).toHaveLength(2)
    expect(versions[0]!.check(v1)).toBeUndefined()
    expect(versions[1]!.migrate!(v1 as EntryJson)).toEqual(v1)
    expect(versions[1]!.check(v1)).toBeUndefined()
    expect(versions[0]!.check({ ...v1, ...added })).toEqual(expect.any(String))
    expect(check(kind, { ...v1, ...added })).toBeUndefined()
  })

  it.each([
    [
      'team_task',
      {
        taskId: 't1',
        revision: 2,
        subject: 'fix',
        description: '',
        status: 'in_progress',
        owner: 'alice',
        blockedBy: ['t0'],
        writeScopes: ['src/'],
        by: 'alice',
      },
    ],
    ['team_message', { messageId: 'm1', from: 'lead', to: 'alice', summary: 'hi' }],
    [
      'model_request',
      {
        runId: 'r1',
        provider: 'faux',
        model: 'faux-1',
        startedAt: 1,
        durationMs: 3,
        ttftMs: 1,
        usage: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0, total: 3 },
        cost: 0.01,
        stopReason: 'stop',
        retries: 0,
        purpose: 'turn',
      },
    ],
  ])('M6 kind %s 的示例 payload 合格，多余字段被拒绝', (kind, payload) => {
    expect(check(kind as string, payload)).toBeUndefined()
    expect(check(kind as string, { ...(payload as object), extra: 1 })).toEqual(expect.any(String))
  })

  it('M6 kind 越界的取值被拒绝', () => {
    const task = { taskId: 't1', revision: 1, subject: 's', description: '', status: 'pending', blockedBy: [], writeScopes: [], by: 'lead' }
    expect(check('team_task', { ...task, taskId: 'x1' })).toEqual(expect.any(String))
    expect(check('team_task', { ...task, subject: 'x'.repeat(201) })).toEqual(expect.any(String))
    expect(check('team_task', { ...task, description: 'x'.repeat(4001) })).toEqual(expect.any(String))
    expect(check('team_task', { ...task, status: 'blocked' })).toEqual(expect.any(String))
    expect(check('team_message', { messageId: 'm', from: 'a', to: 'b', summary: 'x'.repeat(121) })).toEqual(expect.any(String))
    expect(check('agent_start', { agentId: 's', agentType: 't', description: '', background: true, toolCallId: 'c', name: 'Bad Name' })).toEqual(
      expect.any(String),
    )
  })

  it.each([
    [
      'hook_run',
      {
        event: 'PreToolUse',
        hookId: 'global:PreToolUse:0:0',
        source: 'global',
        command: 'check.sh',
        outcome: 'blocked',
        exitCode: 2,
        durationMs: 12,
        message: 'no',
      },
    ],
    [
      'agent_start',
      {
        agentId: 's2',
        agentType: 'explore',
        description: 'find',
        background: true,
        toolCallId: 't',
        goalId: 'g1',
        isolation: { worktreeId: 'w', path: '/r/.coko-worktrees/a', branch: 'coko/a' },
      },
    ],
    [
      'agent_end',
      {
        agentId: 's2',
        status: 'max-turns',
        usage: { turns: 3, toolCalls: 4, tokens: 100, cost: 0.1, durationMs: 50 },
        resultChars: 10,
        worktree: { kept: true, path: '/p', branch: 'coko/a' },
      },
    ],
    ['agent_notification', { agentIds: ['s2'] }],
    [
      'subagent_origin',
      {
        parentSessionId: 's1',
        parentRunId: 'r1',
        toolCallId: 't',
        definition: { name: 'explore', source: 'builtin', tools: ['read'], permissionMode: 'read-only', maxTurns: 50 },
      },
    ],
    ['schedule_fire', { scheduleId: 'sc1', occurrence: 1000, status: 'skipped', reason: 'budget', missed: 3 }],
    ['handoff', { targetSessionId: 's3', instructions: 'next', summary: '## Task', target: 'worktree' }],
    ['handoff_origin', { sessionId: 's1', seq: 9 }],
  ])('M5 kind %s 的示例 payload 合格，多余字段被拒绝', (kind, payload) => {
    expect(check(kind as string, payload)).toBeUndefined()
    expect(check(kind as string, { ...(payload as object), extra: 1 })).toEqual(expect.any(String))
  })

  it('M5 kind 越界的取值被拒绝', () => {
    expect(check('hook_run', { event: 'SessionStart', hookId: 'h', source: 'global', command: 'c', outcome: 'blocked', durationMs: 0 })).toEqual(
      expect.any(String),
    )
    expect(
      check('hook_run', { event: 'Stop', hookId: 'h', source: 'global', command: 'c', outcome: 'context', durationMs: 0, message: 'x'.repeat(2049) }),
    ).toEqual(expect.any(String))
    expect(check('agent_notification', { agentIds: [] })).toEqual(expect.any(String))
    expect(check('schedule_fire', { scheduleId: 's', occurrence: 1, status: 'skipped', reason: 'sleeping' })).toEqual(expect.any(String))
    expect(
      check('subagent_origin', {
        parentSessionId: 'p',
        parentRunId: 'r',
        toolCallId: 't',
        definition: { name: 'x', source: 'builtin', tools: [], permissionMode: 'plan', maxTurns: 1 },
      }),
    ).toEqual(expect.any(String))
  })

  it('M4 kind 的示例 payload 合格，越界的取值被拒绝', () => {
    const goal = {
      id: 'g1',
      revision: 1,
      objective: 'fix tests',
      criteria: [{ id: 'c1', text: 'tests pass' }],
      budget: { maxRounds: 50 },
      phase: 'running',
      resumedAtRound: 0,
      source: 'model',
    }
    expect(check('goal', goal)).toBeUndefined()
    expect(check('goal', { ...goal, criteria: [] })).toEqual(expect.any(String))
    expect(check('goal', { ...goal, phase: 'sleeping' })).toEqual(expect.any(String))
    expect(check('todo_list', { items: [{ id: 't1', content: 'a', status: 'in_progress', blockedBy: [] }] })).toBeUndefined()
    expect(check('todo_list', { items: [{ id: 't1', content: 'a', status: 'doing' }] })).toEqual(expect.any(String))
    expect(check('plan', { planId: 'p1', revision: 1, markdown: '# Plan', status: 'proposed' })).toBeUndefined()
    expect(
      check('job_start', { jobId: 'j1', kind: 'pty', label: 'npm run dev', command: 'npm run dev', toolCallId: 't', logPath: '/d/jobs/s/j1.log' }),
    ).toBeUndefined()
    expect(check('job_end', { jobId: 'j1', status: 'lost', outputBytes: 0, truncated: false })).toBeUndefined()
    expect(check('job_notification', { jobIds: [] })).toEqual(expect.any(String))
  })

  it('不合 schema 的 payload 给出不含值的原因', () => {
    const secretish = 'sk-should-not-be-echoed-0123456789'
    const reasons = [
      check('run_start', { trigger: secretish }),
      check('run_end', { status: 'completed', extra: secretish }),
      check('message', { role: secretish, content: [] }),
      check('approval_decision', { requestId: 'r', outcome: 'maybe' }),
      check('file_backup', { anchorSeq: 1, path: 'a', blob: 'not-a-hash' }),
      check('permission_mode', { mode: 'god' }),
    ]
    for (const reason of reasons) {
      expect(reason).toEqual(expect.any(String))
      expect(reason).not.toContain(secretish)
    }
    expect(check('run_end', { status: 'interrupted', undeliveredSteering: ['later'] })).toBeUndefined()
    expect(check('file_backup', { anchorSeq: 3, path: 'src/a.ts', absent: true })).toBeUndefined()
    expect(
      check('approval_request', {
        requestId: 'q',
        toolCallId: 't',
        toolName: 'bash',
        kind: 'escalation',
        subject: 'npm i',
        targetMode: 'danger-full-access',
        suggestions: [],
      }),
    ).toBeUndefined()
  })
})
