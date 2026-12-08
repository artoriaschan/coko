// 内置浏览器的网页归属 Session（docs/subsystems/builtin-browser.md）：网页列表的权威数据在 main，Sidecar 经控制通道告诉 main 哪些 Session
// 已不存在。永久删除一棵 Session 树时发一条 browser.sessions-deleted（含子 Session）；归档不发；main 的启动对账 browser.sessions-exist 得到不存在的 id。
import { expect, it } from 'vitest'
import { apiPaths } from '@coko/protocol'
import { bootAgents, call, runEnds, starts } from './sidecar-subagents-harness.ts'

it('永久删除 Session 时发 browser.sessions-deleted（含子 Session），归档不发；browser.sessions-exist 回答不存在的 id', { timeout: 120_000 }, async () => {
  const env = await bootAgents([
    { match: 'PARENT-B', content: [call('agent', 'a1', { description: 'look', prompt: 'CHILD-B look', subagent_type: 'explore' })] },
    { match: 'CHILD-B', content: 'child done' },
    { match: 'PARENT-B', content: 'parent done' },
  ])
  const { api, stream, open, submit, sidecar } = env
  const parent = await open()
  const other = await open()
  await submit(parent, 'PARENT-B go')
  await stream.waitFor(() => runEnds(stream, parent).length >= 1, 60_000)
  const childId = starts(stream, parent)[0]!.agentId
  const deleted = () => sidecar.messages.filter((message) => message.type === 'browser.sessions-deleted')

  expect((await api.post(apiPaths.sessionArchive(other), {})).status).toBe(200)
  expect((await api.post(apiPaths.sessionRestore(other), {})).status).toBe(200)
  expect(deleted()).toEqual([])

  expect((await api.delete(apiPaths.session(parent))).status).toBe(200)
  await expect.poll(deleted).toHaveLength(1)
  expect(new Set(deleted()[0]!.sessionIds)).toEqual(new Set([parent, childId]))

  sidecar.send({ type: 'browser.sessions-exist', requestId: 7, sessionIds: [parent, other, childId, 'never-existed'] })
  const answer = await sidecar.waitMessage('browser.sessions-exist.result')
  expect(answer.requestId).toBe(7)
  expect(new Set(answer.missing)).toEqual(new Set([parent, childId, 'never-existed']))
})
