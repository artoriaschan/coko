// Goal 的重启恢复（ADR 0011）：Goal Round 进行中 SIGKILL Sidecar，重启后 Goal 为 paused（restarted），不自动开始 Run：测试时钟拨快 30 秒
// 后，重启后唯一的新 Run 是用户提交的，它结束后（推进判定所在的锁之后）仍没有 Goal Round；用户恢复后继续下一轮。不读取文件，不涉及符号链接越界。
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { API_ROUTES, apiPaths, goalPaths } from '@coko/protocol'
import {
  advanceClock,
  client,
  connect,
  exchange,
  fauxScript,
  killAndRestart,
  sidecarDirs,
  startSidecar,
  tempDir,
  waitApproval,
  type Sidecar,
  type Stream,
} from './sidecar-harness.ts'

const call = (name: string, id: string, args: Record<string, unknown>) => ({ type: 'toolCall', name, id, arguments: args })

async function open(sidecar: Sidecar, sessionId?: string) {
  const cookie = await exchange(sidecar)
  const api = client(sidecar, cookie)
  const stream = await connect(sidecar, cookie)
  if (sessionId) await subscribe(stream, sessionId)
  return { api, stream }
}

async function subscribe(stream: Stream, sessionId: string) {
  stream.send({ type: 'subscribe', sessionId, afterSeq: 0 })
  await stream.waitFor((m) => m.type === 'subscribed' && m.sessionId === sessionId)
}

describe('Goal 的重启恢复', { timeout: 120_000 }, () => {
  it('Goal Round 进行中 SIGKILL → 重启后 paused（restarted）且不自动开始 Run；恢复后继续', async () => {
    const root = await tempDir()
    const workspaceDir = join(root, 'ws')
    await mkdir(workspaceDir)
    await writeFile(join(root, 'requests-1.jsonl'), '')
    const dirs = await sidecarDirs()
    const first = await fauxScript(
      root,
      {
        responses: [
          { content: [call('create_goal', 'cg', { objective: 'write the file', criteria: ['file written'], budget: { max_rounds: 2 } })] },
          { content: 'set' },
          // Goal Round 1：write 等待审批时被强杀。
          { content: [call('write', 'w1', { path: 'a.txt', content: 'A' })] },
        ],
      },
      'faux-1.json',
    )
    const secondLog = join(root, 'requests-2.jsonl')
    await writeFile(secondLog, '')
    const second = await fauxScript(
      root,
      {
        requestLog: secondLog,
        responses: [{ content: 'paused snapshot after restart' }, { content: 'round 2 after restart' }],
      },
      'faux-2.json',
    )
    const sidecar = await startSidecar({ dirs, env: { COKO_FAUX_SCRIPT: first } })
    const { api, stream } = await open(sidecar)
    const workspaceId = (await api.post(API_ROUTES.workspaces, { path: workspaceDir })).body.id as string
    const sessionId = (await api.post(API_ROUTES.sessions, { workspaceId })).body.id as string
    await subscribe(stream, sessionId)
    expect((await api.post(apiPaths.sessionMessages(sessionId), { text: 'go' })).status).toBe(202)
    await waitApproval(stream, sessionId, 1)
    expect((await api.get(goalPaths.sessionGoal(sessionId))).body).toMatchObject({ goal: { phase: 'running', revision: 1 }, usage: { rounds: 1 } })

    // 重启后的 Sidecar 用测试时钟：经 ClockPort 的延迟推进只随 advanceClock 前进。
    const restarted = await killAndRestart(sidecar, { dirs, env: { COKO_FAUX_SCRIPT: second, COKO_TEST_CLOCK: '1' } })
    const after = await open(restarted, sessionId)
    const goal = (await after.api.get(goalPaths.sessionGoal(sessionId))).body
    expect(goal).toMatchObject({
      goal: { phase: 'paused', revision: 2, source: 'system', reason: { code: 'restarted' } },
      usage: { rounds: 1 },
    })
    const entries = () => after.stream.entries(sessionId)
    // 被中断的 Run 已补齐（run_end interrupted），之后才是暂停的 goal 条目。
    const kinds = entries().map((e) => e.kind)
    expect(kinds.lastIndexOf('run_end')).toBeLessThan(kinds.lastIndexOf('goal'))
    const runStarts = () =>
      entries()
        .filter((e) => e.kind === 'run_start')
        .map((e) => e.payload)
    expect(runStarts()).toHaveLength(2)
    await advanceClock(after.api, 30_000)

    // 继续普通对话时送达恢复后的当前状态；值与公开 Goal 接口一致，不依赖旧 State Update 重建。
    expect((await after.api.post(apiPaths.sessionMessages(sessionId), { text: 'inspect recovered goal' })).status).toBe(202)
    await after.stream.waitFor(() => entries().filter((e) => e.kind === 'run_end').length === 3)
    // 不自动推进：推进的判定在 run_end 之后、同一把锁内，经 Goal 的动作接口排在它之后（revision 不符的 pause 返回 409）；拨快 30 秒之后，
    // 重启后唯一的新 Run 是用户提交的，Goal 仍为 paused。
    expect((await after.api.post(goalPaths.sessionGoal(sessionId), { action: 'pause', revision: 1 })).status).toBe(409)
    expect(runStarts().slice(2)).toEqual([{ trigger: 'submit' }])
    expect((await after.api.get(goalPaths.sessionGoal(sessionId))).body.goal).toMatchObject({ phase: 'paused', revision: 2 })
    const state = entries()
      .filter((e) => e.kind === 'state_update' && (e.payload as { name: string }).name === 'goal')
      .at(-1)!.payload as { value: unknown }
    expect(state.value).toEqual({
      id: goal.goal.id,
      revision: goal.goal.revision,
      phase: goal.goal.phase,
      reason: goal.goal.reason,
      usage: { rounds: goal.usage.rounds },
      budget: goal.goal.budget,
    })
    const firstRequest = JSON.parse((await readFile(secondLog, 'utf8')).trim().split('\n')[0]!) as { role: string; content: { text?: string }[] }[]
    expect(firstRequest.filter((m) => m.role === 'user').at(-1)!.content[0]!.text).toMatch(/^<state_update name="goal">/)

    const resumed = await after.api.post(goalPaths.sessionGoal(sessionId), { action: 'resume', revision: 2 })
    expect(resumed.status).toBe(200)
    expect(resumed.body.goal).toMatchObject({ phase: 'running', revision: 3, resumedAtRound: 1 })
    await after.stream.waitFor(() => entries().some((e) => e.kind === 'goal' && (e.payload as { phase: string }).phase === 'budget-exhausted'), 30_000)
    expect(runStarts().at(-1)).toEqual({ trigger: 'goal', goal: { goalId: 'goal-1', round: 2 } })
    expect(runStarts()).toHaveLength(4)
    expect(await restarted.stop()).toEqual({ code: 0, signal: null })
  })
})
