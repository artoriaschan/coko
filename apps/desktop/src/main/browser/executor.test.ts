// 主进程执行端（main/browser/executor.ts）：browser 工具的浏览器请求。网页列表用真实实现（临时目录），网页容器用替身。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SidecarBrowserCall } from '@coko/protocol'
import { describe, expect, it, onTestFinished } from 'vitest'
import { createBrowserExecutor, type PageHost } from './executor.ts'
import { createBrowserPages } from './pages.ts'
import type { DebugSession } from './debug-session.ts'
import { axNode, axProps, createFakeDebugSession } from './testing/fake-debug-session.ts'

const SIDECAR_PORT = 41_234

async function setup(options: { windowOpen?: () => boolean; hostDelayMs?: number; debug?: DebugSession } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'coko-browser-exec-'))
  const pages = createBrowserPages({ file: join(root, 'pages.json'), debounceMs: 0 })
  onTestFinished(async () => {
    await pages.flush()
    await rm(root, { recursive: true, force: true })
  })
  const loads: string[] = []
  const events: string[] = []
  const hosts = new Map<string, PageHost & { url: string; title: string }>()
  const executor = createBrowserExecutor({
    pages,
    windowOpen: options.windowOpen ?? (() => true),
    sidecarPort: () => SIDECAR_PORT,
    async host(sessionId, pageId) {
      events.push(`host ${sessionId} ${pageId}`)
      pages.activate(sessionId, pageId)
      if (options.hostDelayMs) await new Promise((resolve) => setTimeout(resolve, options.hostDelayMs))
      events.push(`ready ${sessionId} ${pageId}`)
      const key = `${sessionId} ${pageId}`
      let host = hosts.get(key)
      if (!host) {
        host = {
          url: pages.get(sessionId, pageId)?.url ?? '',
          title: '',
          debug: options.debug ?? createFakeDebugSession({ nodes: [] }).session,
          async load(url) {
            loads.push(`${sessionId} ${pageId} ${url}`)
            host!.url = url
            host!.title = `Title of ${url}`
            pages.update(sessionId, pageId, { url, title: host!.title })
            return {}
          },
        }
        hosts.set(key, host)
      }
      return host
    },
  })
  let requestId = 0
  const run = (sessionId: string, fn: SidecarBrowserCall['fn'], args: Record<string, unknown>, pageId?: string, expectedSite?: string | null) =>
    executor.run(
      {
        type: 'browser.call',
        requestId: ++requestId,
        sessionId,
        callId: 'b1',
        fn,
        args,
        deadlineMs: 60_000,
        ...(pageId ? { pageId } : {}),
        ...(expectedSite !== undefined ? { expectedSite } : {}),
      },
      new AbortController().signal,
    )
  return { pages, loads, events, run }
}

describe('浏览器请求的执行', () => {
  it('tabs.open 在该 Session 新开网页并加载网址，page.goto 导航，page.info 读标题与网址', async () => {
    const h = await setup()
    expect(await h.run('s1', 'tabs.open', { url: 'https://a.test/' })).toEqual({ ok: true, value: { id: '1', url: 'https://a.test/' } })
    expect(h.pages.list('s1').map((page) => [page.id, page.url])).toEqual([['1', 'https://a.test/']])
    expect(await h.run('s1', 'page.goto', { url: 'https://a.test/next' }, '1')).toEqual({ ok: true, value: { url: 'https://a.test/next' } })
    expect(await h.run('s1', 'page.info', {}, '1')).toEqual({ ok: true, value: { title: 'Title of https://a.test/next', url: 'https://a.test/next' } })
    expect(h.loads).toEqual(['s1 1 https://a.test/', 's1 1 https://a.test/next'])
  })

  it('page.goto 与 tabs.open 受地址限制：file、应用协议、Sidecar 端口的三种本机写法被拒，本机其他端口与 https 通过（AC-29）', async () => {
    const h = await setup()
    await h.run('s1', 'tabs.open', { url: 'https://a.test/' })
    const blocked = [
      'file:///etc/hosts',
      'coko-app://app/',
      `http://127.0.0.1:${SIDECAR_PORT}/api`,
      `http://localhost:${SIDECAR_PORT}/`,
      `http://[::1]:${SIDECAR_PORT}/`,
    ]
    for (const url of blocked) {
      expect(await h.run('s1', 'page.goto', { url }, '1')).toEqual({
        ok: false,
        error: { code: 'blocked-address', message: "The built-in browser can't open this address." },
      })
      expect((await h.run('s1', 'tabs.open', { url })).ok).toBe(false)
    }
    expect((await h.run('s1', 'page.goto', { url: 'http://127.0.0.1:8080/' }, '1')).ok).toBe(true)
    expect((await h.run('s1', 'page.goto', { url: 'https://example.com/' }, '1')).ok).toBe(true)
    expect(h.pages.list('s1')).toHaveLength(1)
    expect(h.loads).toEqual(['s1 1 https://a.test/', 's1 1 http://127.0.0.1:8080/', 's1 1 https://example.com/'])
  })

  it('其他 Session 的网页与不存在的网页：page-not-found，不碰网页容器（AC-41）', async () => {
    const h = await setup()
    await h.run('s2', 'tabs.open', { url: 'https://other.test/' })
    h.events.length = 0
    expect(await h.run('s1', 'page.info', {}, '1')).toMatchObject({ ok: false, error: { code: 'page-not-found' } })
    expect(await h.run('s1', 'page.goto', { url: 'https://a.test/' }, '1')).toMatchObject({ ok: false, error: { code: 'page-not-found' } })
    expect(h.events).toEqual([])
  })

  it('网页的站点与 Sidecar 判定时的 expectedSite 不同：不执行，以 site-changed 回答并带当前站点；相同时照常执行', async () => {
    const h = await setup()
    await h.run('s1', 'tabs.open', { url: 'https://b.test/' })
    expect(await h.run('s1', 'page.info', {}, '1', 'a.test')).toEqual({
      ok: false,
      error: { code: 'site-changed', message: 'The page is now on b.test, not a.test.', site: 'b.test' },
    })
    expect(await h.run('s1', 'page.goto', { url: 'https://a.test/' }, '1', 'a.test')).toMatchObject({ ok: false, error: { code: 'site-changed' } })
    expect(h.loads).toEqual(['s1 1 https://b.test/'])
    expect(await h.run('s1', 'page.goto', { url: 'https://c.test/' }, '1', 'b.test')).toMatchObject({ ok: true })
    expect(await h.run('s1', 'page.info', {}, '1', 'c.test')).toMatchObject({ ok: true, value: { url: 'https://c.test/' } })
  })

  it('应用窗口已关闭时报错并说明原因，不新建网页（BR-10）', async () => {
    const h = await setup({ windowOpen: () => false })
    expect(await h.run('s1', 'tabs.open', { url: 'https://a.test/' })).toEqual({
      ok: false,
      error: { code: 'window-closed', message: 'The app window is closed, so the built-in browser is unavailable.' },
    })
    expect(h.pages.list('s1')).toEqual([])
  })

  it('同一 Session 的请求串行执行：前一个结束之后才开始下一个；不同 Session 互不等待（BR-31）', async () => {
    const h = await setup({ hostDelayMs: 30 })
    await Promise.all([h.run('s1', 'tabs.open', { url: 'https://a.test/' }), h.run('s2', 'tabs.open', { url: 'https://b.test/' })])
    h.events.length = 0
    await Promise.all([h.run('s1', 'page.info', {}, '1'), h.run('s1', 'page.goto', { url: 'https://a.test/2' }, '1'), h.run('s1', 'page.info', {}, '1')])
    expect(h.events).toEqual(['host s1 1', 'ready s1 1', 'host s1 1', 'ready s1 1', 'host s1 1', 'ready s1 1'])
    expect(h.loads.at(-1)).toBe('s1 1 https://a.test/2')
  })
})

describe('页面感知函数的执行', () => {
  const form = () =>
    createFakeDebugSession({
      url: 'https://a.test/form',
      title: 'Form',
      nodes: [
        axNode(1, 'RootWebArea', 'Form', { childIds: ['2', '3'] }),
        axNode(2, 'textbox', 'Name', { backendDOMNodeId: 10, ...axProps(['focusable', true]) }),
        axNode(3, 'textbox', 'Password', { backendDOMNodeId: 11, ...axProps(['focusable', true]) }),
      ],
      elements: { 10: { value: 'Ada' }, 11: { type: 'password' } },
    })

  it('bu.state 读该网页的调试会话，bu.type 输入并返回回执；同一网页的读取之间保留 id 记录', async () => {
    const fake = form()
    const h = await setup({ debug: fake.session })
    await h.run('s1', 'tabs.open', { url: 'https://a.test/form' })
    expect(await h.run('s1', 'bu.state', {}, '1')).toEqual({
      ok: true,
      value: ['[state] Form | https://a.test/form', '[10] textbox "Name"', '[11] textbox "Password"', '[/state]'].join('\n'),
    })
    expect(await h.run('s1', 'bu.type', { id: 10, text: 'Ada' }, '1')).toEqual({ ok: true, value: '[ok] type [10] textbox "Name" = "Ada" -> no change' })
  })

  it('密码框以 password-field 失败；参数不合法时 invalid-argument，不碰网页', async () => {
    const fake = form()
    const h = await setup({ debug: fake.session })
    await h.run('s1', 'tabs.open', { url: 'https://a.test/form' })
    expect(await h.run('s1', 'bu.type', { id: 11, text: 'x' }, '1')).toEqual({
      ok: false,
      error: { code: 'password-field', message: 'This field is a password input. Ask the user to type it in the browser panel.' },
    })
    for (const [fn, args] of [
      ['bu.click', { id: '10' }],
      ['bu.click', { id: 0 }],
      ['bu.type', { id: 10, text: 5 }],
      ['bu.type', { id: 10, text: 'x', enter: 'yes' }],
      ['bu.state', { max: 0 }],
      ['bu.state', { max: 50_001 }],
    ] as const)
      expect(await h.run('s1', fn, args, '1')).toMatchObject({ ok: false, error: { code: 'invalid-argument' } })
    expect(fake.inputs()).toEqual([])
  })
})
