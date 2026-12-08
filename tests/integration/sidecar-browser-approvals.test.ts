// 站点许可（docs/subsystems/builtin-browser.md#站点许可）：真实 Sidecar + 真实 pi-codemode 与权限判定，faux 模型给出脚本，browser-main.ts 扮演 main。
// 调用 browser 本身不询问；脚本里以未被允许的站点为目标的函数在那一步暂停并出现 Approval Request，允许后从原处继续，拒绝时那一步抛错。
import { expect, it } from 'vitest'
import { apiPaths, type SessionEntryRecord } from '@coko/protocol'
import { browser, DECLARATION, reply, resultOf, setupBrowserSidecar, textOf } from './browser-tool-harness.ts'
import { waitApproval } from './sidecar-harness.ts'

const outerCode = (entries: SessionEntryRecord[], toolCallId: string) => {
  for (const entry of entries) {
    if (entry.kind !== 'message') continue
    for (const block of (entry.payload as { content?: { type: string; id?: string; arguments?: { code?: string } }[] }).content ?? [])
      if (block.type === 'toolCall' && block.id === toolCallId) return block.arguments?.code
  }
  return undefined
}
const decisions = (entries: SessionEntryRecord[]) => entries.filter((entry) => entry.kind === 'approval_decision').map((entry) => entry.payload)

it(
  'default 模式没有规则：脚本以 A 为目标时在主进程收到请求之前出现站点为 A 的请求；允许一次后继续，本次调用对 A 不再询问，下一次调用再问（AC-05、AC-06）',
  { timeout: 120_000 },
  async () => {
    const code = ["await tabs.open('https://a.test/start')", 'text(JSON.stringify(await page.info()))', "return await page.goto('https://a.test/next')"].join(
      '\n',
    )
    const h = await setupBrowserSidecar([browser('b1', code), browser('b2', 'return await page.info()'), reply('done')], { mode: 'default' })
    const sessionId = await h.open()
    const runId = await h.start(sessionId, 'open a.test')

    const first = await waitApproval(h.stream, sessionId, 1)
    expect(first).toMatchObject({
      toolCallId: 'b1.1',
      toolName: 'browser_function',
      kind: 'tool',
      subject: 'a.test',
      suggestions: [{ behavior: 'allow', tool: 'Browser', content: 'a.test' }],
      nested: { parentToolCallId: 'b1', label: 'tabs.open' },
    })
    // 审批卡的脚本全文：nested.parentToolCallId 指向的外层调用参数。
    expect(outerCode(h.stream.entries(sessionId), first.nested!.parentToolCallId)).toBe(code)
    expect(h.main.calls).toEqual([])
    expect((await h.api.post(apiPaths.sessionApproval(sessionId, first.requestId), { decision: 'allow', scope: 'once' })).status).toBe(204)

    const second = await waitApproval(h.stream, sessionId, 2)
    expect(second).toMatchObject({ toolCallId: 'b2.1', subject: 'a.test', nested: { parentToolCallId: 'b2', label: 'page.info' } })
    expect(h.main.calls.map((call) => [call.callId, call.fn, call.expectedSite])).toEqual([
      ['b1', 'tabs.open', undefined],
      ['b1', 'page.info', 'a.test'],
      ['b1', 'page.goto', 'a.test'],
    ])
    expect((await h.api.post(apiPaths.sessionApproval(sessionId, second.requestId), { decision: 'allow', scope: 'once' })).status).toBe(204)
    const entries = await h.finished(sessionId, runId)
    expect(entries.filter((entry) => entry.kind === 'approval_request')).toHaveLength(2)
    expect(resultOf(entries, 'b1')?.isError).toBe(false)
    expect(textOf(resultOf(entries, 'b2'))).toContain('[return] {"title":"Title of https://a.test/next","url":"https://a.test/next"}')
    expect(h.main.calls).toHaveLength(4)
  },
)

it('带反馈拒绝：那一步在脚本里抛错且主进程没有收到该请求；捕获后可继续不涉及 A 的函数，未捕获时结果为错误并含反馈（AC-08）', { timeout: 120_000 }, async () => {
  const caught = ["try { await tabs.open('https://a.test/') } catch (e) { text('caught: ' + e.message) }", "return await tabs.open('about:blank')"].join('\n')
  const h = await setupBrowserSidecar([browser('d1', caught), browser('d2', "await tabs.open('https://a.test/')\ntext('never')"), reply('done')], {
    mode: 'default',
  })
  const sessionId = await h.open()
  const runId = await h.start(sessionId, 'deny me')
  const first = await waitApproval(h.stream, sessionId, 1)
  expect((await h.api.post(apiPaths.sessionApproval(sessionId, first.requestId), { decision: 'deny', feedback: 'not that site' })).status).toBe(204)
  const second = await waitApproval(h.stream, sessionId, 2)
  expect(second).toMatchObject({ subject: 'a.test', nested: { parentToolCallId: 'd2' } })
  expect((await h.api.post(apiPaths.sessionApproval(sessionId, second.requestId), { decision: 'deny', feedback: 'still no' })).status).toBe(204)
  const entries = await h.finished(sessionId, runId)

  expect(h.main.calls.map((call) => [call.callId, call.fn, call.args])).toEqual([['d1', 'tabs.open', { url: 'about:blank' }]])
  const handled = resultOf(entries, 'd1')
  expect(handled?.isError).toBe(false)
  expect(textOf(handled)).toBe(
    [
      DECLARATION,
      '<browser_output>',
      'caught: The user rejected this tool call and said:\nnot that site',
      '[return] {"id":"1","url":"about:blank"}',
      '</browser_output>',
    ].join('\n'),
  )
  const uncaught = resultOf(entries, 'd2')
  expect(uncaught?.isError).toBe(true)
  expect(textOf(uncaught)).toContain('still no')
  expect(textOf(uncaught)).not.toContain('never')
  expect(entries.find((entry) => entry.kind === 'run_end')?.payload).toMatchObject({ status: 'completed' })
})

it('等待审批的时间不计入 timeout_ms；等待中用户中断 Run 时脚本终止、请求以取消结束（AC-14 的第三种）', { timeout: 120_000 }, async () => {
  const h = await setupBrowserSidecar(
    [
      { match: 'SLOW', ...browser('w1', "text('before')\nreturn await tabs.open('https://a.test/')", { timeout_ms: 1000 }) },
      { match: 'SLOW', ...reply('slow done') },
      { match: 'STOP', ...browser('w2', "text('before')\nawait tabs.open('https://a.test/')\ntext('never')") },
      { match: 'STOP', ...reply('never') },
    ],
    { mode: 'default' },
  )
  const sessionId = await h.open()
  const slowRun = await h.start(sessionId, 'SLOW')
  const slow = await waitApproval(h.stream, sessionId, 1)
  await new Promise((resolve) => setTimeout(resolve, 2_000))
  expect((await h.api.post(apiPaths.sessionApproval(sessionId, slow.requestId), { decision: 'allow', scope: 'once' })).status).toBe(204)
  const slowEntries = await h.finished(sessionId, slowRun)
  expect(resultOf(slowEntries, 'w1')?.isError).toBe(false)
  expect(textOf(resultOf(slowEntries, 'w1'))).toContain('[return] {"id":"1","url":"https://a.test/"}')

  const stopRun = await h.start(sessionId, 'STOP')
  const waiting = await waitApproval(h.stream, sessionId, 2)
  expect((await h.api.post(apiPaths.sessionAbort(sessionId), {})).status).toBeLessThan(300)
  const stopEntries = await h.finished(sessionId, stopRun)
  expect(stopEntries.find((entry) => entry.kind === 'run_end')?.payload).toMatchObject({ status: 'aborted' })
  expect(decisions(stopEntries)).toEqual([{ requestId: waiting.requestId, outcome: 'cancelled' }])
  expect(textOf(resultOf(stopEntries, 'w2'))).toBe(
    [DECLARATION, '<browser_output>', 'before', '</browser_output>', '[script stopped: the run was interrupted]'].join('\n'),
  )
  expect(h.main.calls).toHaveLength(1)
})

it('判定与执行之间网页的站点变了：主进程不执行，Sidecar 按新站点重新判定后再发请求', { timeout: 120_000 }, async () => {
  const h = await setupBrowserSidecar([browser('s1', 'return await page.info()'), reply('done')], { mode: 'default' })
  const sessionId = await h.open()
  h.main.setPages(sessionId, [{ pageId: '1', url: 'https://a.test/', title: 'A' }], '1')
  const runId = await h.start(sessionId, 'read')
  const first = await waitApproval(h.stream, sessionId, 1)
  expect(first).toMatchObject({ toolCallId: 's1.1', subject: 'a.test' })
  h.main.moveSilently(sessionId, '1', 'https://b.test/')
  expect((await h.api.post(apiPaths.sessionApproval(sessionId, first.requestId), { decision: 'allow', scope: 'once' })).status).toBe(204)

  const second = await waitApproval(h.stream, sessionId, 2)
  expect(second).toMatchObject({ toolCallId: 's1.2', subject: 'b.test', nested: { parentToolCallId: 's1', label: 'page.info' } })
  expect((await h.api.post(apiPaths.sessionApproval(sessionId, second.requestId), { decision: 'allow', scope: 'once' })).status).toBe(204)
  const entries = await h.finished(sessionId, runId)
  expect(h.main.calls.map((call) => [call.fn, call.pageId, call.expectedSite])).toEqual([
    ['page.info', '1', 'a.test'],
    ['page.info', '1', 'b.test'],
  ])
  expect(textOf(resultOf(entries, 's1'))).toContain('[return] {"title":"A","url":"https://b.test/"}')
})

it(
  'page.cdp 按当前网页的站点判定，经它的 Page.navigate 按目标网址的站点判定；参数原样交给主进程（BR-42、AC-28 的导航部分）',
  { timeout: 120_000 },
  async () => {
    const code = [
      "await page.cdp('Runtime.evaluate', { expression: 'document.title' })",
      "return await page.cdp('Page.navigate', { url: 'https://b.test/next' })",
    ].join('\n')
    const h = await setupBrowserSidecar([browser('c1', code), reply('done')], { mode: 'default' })
    const sessionId = await h.open()
    h.main.setPages(sessionId, [{ pageId: '1', url: 'https://a.test/', title: 'A' }], '1')
    const runId = await h.start(sessionId, 'cdp')
    const first = await waitApproval(h.stream, sessionId, 1)
    expect(first).toMatchObject({ toolCallId: 'c1.1', subject: 'a.test', nested: { parentToolCallId: 'c1', label: 'page.cdp' } })
    expect((await h.api.post(apiPaths.sessionApproval(sessionId, first.requestId), { decision: 'allow', scope: 'once' })).status).toBe(204)
    const second = await waitApproval(h.stream, sessionId, 2)
    expect(second).toMatchObject({ toolCallId: 'c1.2', subject: 'b.test', nested: { parentToolCallId: 'c1', label: 'page.cdp' } })
    expect(h.main.calls).toHaveLength(1)
    expect((await h.api.post(apiPaths.sessionApproval(sessionId, second.requestId), { decision: 'allow', scope: 'once' })).status).toBe(204)
    await h.finished(sessionId, runId)
    expect(h.main.calls.map((call) => [call.fn, call.pageId, call.expectedSite, call.args])).toEqual([
      ['page.cdp', '1', 'a.test', { method: 'Runtime.evaluate', params: { expression: 'document.title' } }],
      ['page.cdp', '1', 'a.test', { method: 'Page.navigate', params: { url: 'https://b.test/next' } }],
    ])
  },
)
