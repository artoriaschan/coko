// 站点规则与各权限模式（docs/subsystems/builtin-browser.md#站点许可）：真实 Sidecar + 真实 pi-codemode 与权限判定，faux 模型给出脚本，
// browser-main.ts 扮演 main。Browser(<主机名>) 规则的保存与作用域、主机名精确匹配、拒绝规则与项目设置、各模式与 Reviewer、跨站跳转后重新询问、
// tabs.list 的遮蔽。
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { apiPaths, configPaths, hookPaths, permissionPaths, type SessionEntryRecord } from '@coko/protocol'
import { browser, DECLARATION, reply, resultOf, setupBrowserSidecar, textOf } from './browser-tool-harness.ts'
import { hookCommand, tempDir, waitApproval } from './sidecar-harness.ts'

const requestsOf = (entries: SessionEntryRecord[]) =>
  entries.filter((entry) => entry.kind === 'approval_request').map((entry) => entry.payload as { requestId: string; toolCallId: string; subject: string })
const allow = (h: Awaited<ReturnType<typeof setupBrowserSidecar>>, sessionId: string, requestId: string, scope: string) =>
  h.api.post(apiPaths.sessionApproval(sessionId, requestId), { decision: 'allow', scope })

it(
  '“本会话总是允许”写入 Session 的 Browser(a.test)：同一 Session 不再询问，另一个 Session 仍询问；“总是允许”写入全局后其他 Session 也不询问',
  { timeout: 120_000 },
  async () => {
    const open = (id: string) => browser(id, "return await tabs.open('https://a.test/')")
    const h = await setupBrowserSidecar([open('s1'), reply('1'), open('s2'), reply('2'), open('t1'), reply('3'), open('u1'), reply('4')], {
      mode: 'default',
    })
    const first = await h.open()
    let runId = await h.start(first, 'go')
    const asked = await waitApproval(h.stream, first, 1)
    expect(asked).toMatchObject({ subject: 'a.test', suggestions: [{ behavior: 'allow', tool: 'Browser', content: 'a.test' }] })
    expect((await allow(h, first, asked.requestId, 'session')).status).toBe(204)
    await h.finished(first, runId)
    expect((await h.api.get(permissionPaths.sessionPermissionRules(first))).body.rules).toEqual([{ behavior: 'allow', tool: 'Browser', content: 'a.test' }])
    const again = await h.send(first, 'go')
    expect(requestsOf(again)).toEqual([])
    expect(resultOf(again, 's2')?.isError).toBe(false)

    const second = await h.open()
    runId = await h.start(second, 'go')
    const other = await waitApproval(h.stream, second, 1)
    expect(other).toMatchObject({ toolCallId: 't1.1', subject: 'a.test' })
    expect((await allow(h, second, other.requestId, 'global')).status).toBe(204)
    await h.finished(second, runId)
    expect((await h.api.get(permissionPaths.permissions)).body.global.rules).toEqual([{ behavior: 'allow', tool: 'Browser', content: 'a.test' }])

    const third = await h.open()
    const entries = await h.send(third, 'go')
    expect(requestsOf(entries)).toEqual([])
    expect(textOf(resultOf(entries, 'u1'))).toContain('[return] {"id":"1","url":"https://a.test/"}')
    expect(h.main.calls.map((call) => call.callId)).toEqual(['s1', 's2', 't1', 'u1'])
  },
)

it('主机名精确匹配：有 Browser(a.test) 时 a.test:8080 不询问，www.a.test 与 a.test.evil.test 各询问一次', { timeout: 120_000 }, async () => {
  const code = ['https://a.test:8080/', 'https://www.a.test/', 'https://a.test.evil.test/'].map((url) => `await tabs.open('${url}')`).join('\n')
  const h = await setupBrowserSidecar([browser('m1', code), reply('done')], { mode: 'default' })
  const rules = [{ behavior: 'allow', tool: 'Browser', content: 'a.test' }]
  expect((await h.api.put(permissionPaths.permissions, { target: 'global', rules, expectedRevision: 0 })).status).toBe(200)
  const sessionId = await h.open()
  const runId = await h.start(sessionId, 'go')
  const www = await waitApproval(h.stream, sessionId, 1)
  expect(www).toMatchObject({ toolCallId: 'm1.2', subject: 'www.a.test' })
  expect(h.main.calls.map((call) => call.args)).toEqual([{ url: 'https://a.test:8080/' }])
  expect((await allow(h, sessionId, www.requestId, 'once')).status).toBe(204)
  const evil = await waitApproval(h.stream, sessionId, 2)
  expect(evil).toMatchObject({ toolCallId: 'm1.3', subject: 'a.test.evil.test' })
  expect((await allow(h, sessionId, evil.requestId, 'once')).status).toBe(204)
  const entries = await h.finished(sessionId, runId)
  expect(requestsOf(entries)).toHaveLength(2)
  expect(resultOf(entries, 'm1')?.isError).toBe(false)
})

it('拒绝规则在 full-access 下优先：那一步抛错、没有 Approval Request；项目设置里的 Browser 允许规则不生效并有诊断', { timeout: 120_000 }, async () => {
  const h = await setupBrowserSidecar(
    [
      {
        match: 'DENY',
        ...browser('x1', "try { await tabs.open('https://a.test/') } catch (e) { text(e.message) }\nreturn await tabs.open('https://b.test/')"),
      },
      { match: 'DENY', ...reply('denied') },
      { match: 'PROJECT', ...browser('p1', "return await tabs.open('https://c.test/')") },
      { match: 'PROJECT', ...reply('asked') },
    ],
    {
      before: async (root) => {
        await mkdir(join(root, '.coko'), { recursive: true })
        await writeFile(join(root, '.coko', 'settings.json'), JSON.stringify({ permissions: { allow: ['Browser(c.test)'] } }))
      },
    },
  )
  const rules = [{ behavior: 'deny', tool: 'Browser', content: 'a.test' }]
  expect((await h.api.put(permissionPaths.permissions, { target: 'global', rules, expectedRevision: 0 })).status).toBe(200)
  const full = await h.open('full-access')
  const denied = await h.send(full, 'DENY')
  expect(requestsOf(denied)).toEqual([])
  expect(textOf(resultOf(denied, 'x1'))).toBe(
    [DECLARATION, '<browser_output>', 'Permission denied by rule Browser(a.test).', '[return] {"id":"1","url":"https://b.test/"}', '</browser_output>'].join(
      '\n',
    ),
  )
  expect(h.main.calls.map((call) => call.args)).toEqual([{ url: 'https://b.test/' }])

  const config = (await h.api.get(`${configPaths.config}?workspaceId=${encodeURIComponent(h.workspaceId)}`)).body
  expect(config.project.diagnostics).toEqual([expect.objectContaining({ code: 'project-cannot-grant' })])
  const asking = await h.open('default')
  const runId = await h.start(asking, 'PROJECT')
  const asked = await waitApproval(h.stream, asking, 1)
  expect(asked).toMatchObject({ toolCallId: 'p1.1', subject: 'c.test' })
  expect((await allow(h, asking, asked.requestId, 'once')).status).toBe(204)
  await h.finished(asking, runId)
})

it(
  '各模式：full-access 不询问；read-only 询问用户；auto-review 的 Reviewer 收到站点、函数与脚本全文并代答，放行在本次调用内对该站点复用',
  { timeout: 120_000 },
  async () => {
    const MARKER = 'COKO_PERMISSION_REVIEW'
    const reviewed = { match: MARKER, content: JSON.stringify({ decision: 'allow', reason: 'The user asked to open a.test.' }) }
    const code = ["await tabs.open('https://a.test/')", 'text(await bu.state())', 'return await page.info()'].join('\n')
    const logs = join(await tempDir('coko-browser-review-'), 'details.jsonl')
    await writeFile(logs, '')
    const h = await setupBrowserSidecar(
      [
        reviewed,
        reviewed,
        { match: 'FULL', ...browser('f1', code) },
        { match: 'FULL', ...reply('full') },
        { match: 'READ', ...browser('r1', "return await tabs.open('https://a.test/')") },
        { match: 'READ', ...reply('read') },
        { match: 'AUTO', ...browser('a1', code) },
        { match: 'AUTO', ...browser('a2', 'return await page.info()') },
        { match: 'AUTO', ...reply('auto') },
      ],
      { script: { requestDetailsLog: logs } },
    )
    const full = await h.send(await h.open('full-access'), 'FULL')
    expect(requestsOf(full)).toEqual([])
    expect(resultOf(full, 'f1')?.isError).toBe(false)

    const readOnly = await h.open('read-only')
    const readRun = await h.start(readOnly, 'READ')
    const readAsked = await waitApproval(h.stream, readOnly, 1)
    expect(readAsked).toMatchObject({ toolCallId: 'r1.1', subject: 'a.test' })
    expect(readAsked).not.toHaveProperty('review')
    await h.api.post(apiPaths.sessionApproval(readOnly, readAsked.requestId), { decision: 'deny', feedback: 'no' })
    await h.finished(readOnly, readRun)

    const auto = await h.open('auto-review')
    const entries = await h.send(auto, 'AUTO')
    // 每次外层调用对 a.test 只送审一次：同一次调用的 bu.state 与 page.info 复用 Reviewer 的放行，下一次调用再审。
    expect(requestsOf(entries).map((request) => [request.toolCallId, request.subject])).toEqual([
      ['a1.1', 'a.test'],
      ['a2.1', 'a.test'],
    ])
    expect(entries.filter((entry) => entry.kind === 'approval_decision').map((entry) => entry.payload)).toEqual([
      expect.objectContaining({ outcome: 'allowed', scope: 'once', by: 'reviewer' }),
      expect.objectContaining({ outcome: 'allowed', scope: 'once', by: 'reviewer' }),
    ])
    expect(textOf(resultOf(entries, 'a1'))).toContain('bu.state on 1')
    const reviews = (await readFile(logs, 'utf8'))
      .split('\n')
      .filter((line) => line.includes(MARKER))
      .map((line) => {
        const detail = JSON.parse(line) as { messages: { role: string; content: unknown }[] }
        return JSON.parse(String(detail.messages.filter((m) => m.role === 'user').at(-1)!.content)) as {
          actions: { pending_call: { tool: string; arguments: Record<string, unknown> } }
        }
      })
    expect(reviews).toHaveLength(2)
    expect(reviews[0]!.actions.pending_call).toEqual({
      tool: 'browser_function',
      arguments: { function: 'tabs.open', site: 'a.test', args: { url: 'https://a.test/' }, script: code },
    })
    expect(reviews[1]!.actions.pending_call.arguments).toMatchObject({ function: 'page.info', site: 'a.test', script: 'return await page.info()' })
    expect(h.main.calls.filter((call) => call.callId.startsWith('a')).map((call) => call.fn)).toEqual(['tabs.open', 'bu.state', 'page.info', 'page.info'])
  },
)

it('函数参数超过 2 KB：Reviewer 只看到截断的展示副本，主进程收到完整参数', { timeout: 120_000 }, async () => {
  const MARKER = 'COKO_PERMISSION_REVIEW'
  const reviewed = { match: MARKER, content: JSON.stringify({ decision: 'allow', reason: 'ok' }) }
  const long = `'${'x'.repeat(5000)}'.length`
  const code = ["await tabs.get('1')", `return await page.evaluate(${JSON.stringify(long)})`].join('\n')
  const logs = join(await tempDir('coko-browser-review-args-'), 'details.jsonl')
  await writeFile(logs, '')
  const h = await setupBrowserSidecar([reviewed, { match: 'GO', ...browser('l1', code) }, { match: 'GO', ...reply('done') }], {
    script: { requestDetailsLog: logs },
  })
  const sessionId = await h.open('auto-review')
  h.main.setPages(sessionId, [{ pageId: '1', url: 'https://a.test/', title: 'A' }])
  await h.send(sessionId, 'GO')
  const review = (await readFile(logs, 'utf8'))
    .split('\n')
    .filter((line) => line.includes(MARKER))
    .map((line) => {
      const detail = JSON.parse(line) as { messages: { role: string; content: unknown }[] }
      return JSON.parse(String(detail.messages.filter((m) => m.role === 'user').at(-1)!.content)) as {
        actions: { pending_call: { arguments: { args: { truncated?: string; code?: string } } } }
      }
    })[0]!
  const shown = review.actions.pending_call.arguments.args
  expect(shown.code).toBeUndefined()
  expect(shown.truncated!.length).toBeLessThanOrEqual(2049)
  expect(h.main.calls.find((call) => call.fn === 'page.evaluate')?.args).toEqual({ code: long })
})

it('PermissionRequest Hook 代答的允许与 Reviewer 相同：本次调用内对该站点复用，Hook 只运行一次', { timeout: 120_000 }, async () => {
  const code = ["await tabs.open('https://a.test/')", 'return await page.info()'].join('\n')
  const h = await setupBrowserSidecar([browser('k1', code), reply('done')], { mode: 'default' })
  const allowAll = JSON.stringify({ hookSpecificOutput: { decision: { behavior: 'allow' } } })
  const hooks = { PermissionRequest: [{ matcher: 'browser', hooks: [{ type: 'command', command: hookCommand('--stdout', allowAll) }] }] }
  expect((await h.api.put(hookPaths.hooks, { hooks, expectedRevision: 0 })).status).toBe(200)
  const sessionId = await h.open()
  const entries = await h.send(sessionId, 'go')
  expect(requestsOf(entries).map((request) => request.toolCallId)).toEqual(['k1.1'])
  expect(entries.filter((entry) => entry.kind === 'approval_decision').map((entry) => entry.payload)).toEqual([
    expect.objectContaining({ outcome: 'allowed', scope: 'once', by: 'hook' }),
  ])
  expect(entries.filter((entry) => entry.kind === 'hook_run').map((entry) => (entry.payload as { event: string }).event)).toEqual(['PermissionRequest'])
  expect(textOf(resultOf(entries, 'k1'))).toContain('[return] {"title":"Title of https://a.test/","url":"https://a.test/"}')
})

it('不拦截页面自身的跳转：点击把网页带到 B 后回执只有 B 的网址，下一次以它为目标的函数出现站点为 B 的请求', { timeout: 120_000 }, async () => {
  const code = ['text(await bu.click(3))', 'return await bu.state()'].join('\n')
  const h = await setupBrowserSidecar([browser('n1', code), reply('done')], { mode: 'default' })
  const rules = [{ behavior: 'allow', tool: 'Browser', content: 'a.test' }]
  expect((await h.api.put(permissionPaths.permissions, { target: 'global', rules, expectedRevision: 0 })).status).toBe(200)
  const sessionId = await h.open()
  h.main.setPages(sessionId, [{ pageId: '1', url: 'https://a.test/', title: 'A' }], '1')
  h.main.navigateOnNextClick('https://b.test/landing')
  const runId = await h.start(sessionId, 'go')
  const asked = await waitApproval(h.stream, sessionId, 1)
  expect(asked).toMatchObject({ toolCallId: 'n1.2', subject: 'b.test', nested: { parentToolCallId: 'n1', label: 'bu.state' } })
  // 跳转那一步没有询问，B 上的读取在批准之前没有发出。
  expect(h.main.calls.map((call) => [call.fn, call.expectedSite])).toEqual([['bu.click', 'a.test']])
  expect((await h.api.post(apiPaths.sessionApproval(sessionId, asked.requestId), { decision: 'deny', feedback: 'not b' })).status).toBe(204)
  const entries = await h.finished(sessionId, runId)
  const result = resultOf(entries, 'n1')
  expect(result?.isError).toBe(true)
  expect(textOf(result)).toContain('<browser_output>\nnavigated to https://b.test/landing\n[error] Error: The user rejected this tool call and said:\nnot b')
  expect(textOf(result)).not.toContain('Title of https://b.test/landing')
})

it('tabs.list 不询问：已允许的站点给出标题与网址并标出选中项，未允许的只有主机名', { timeout: 120_000 }, async () => {
  const h = await setupBrowserSidecar([browser('l1', 'return await tabs.list()'), reply('done')], { mode: 'default' })
  const rules = [{ behavior: 'allow', tool: 'Browser', content: 'a.test' }]
  expect((await h.api.put(permissionPaths.permissions, { target: 'global', rules, expectedRevision: 0 })).status).toBe(200)
  const sessionId = await h.open()
  h.main.setPages(
    sessionId,
    [
      { pageId: '1', url: 'https://a.test/inbox', title: 'Inbox' },
      { pageId: '2', url: 'https://b.test/secret', title: 'Secret' },
    ],
    '1',
  )
  const entries = await h.send(sessionId, 'go')
  expect(requestsOf(entries)).toEqual([])
  expect(h.main.calls).toEqual([])
  const text = textOf(resultOf(entries, 'l1'))
  expect(text).toContain(
    '[return] [{"id":"1","site":"a.test","title":"Inbox","url":"https://a.test/inbox","selected":true},{"id":"2","site":"b.test","selected":false}]',
  )
  expect(text).not.toContain('Secret')
})
