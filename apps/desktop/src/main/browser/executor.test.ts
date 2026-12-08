// 主进程执行端（main/browser/executor.ts）：browser 工具的浏览器请求。网页列表用真实实现（临时目录），网页容器用替身。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SidecarBrowserCall } from '@coko/protocol'
import { readFile } from 'node:fs/promises'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import type { PageConsoleMessage, PageDialog } from '../browser-guest.ts'
import { createBrowserExecutor, type PageHost } from './executor.ts'
import { createBrowserPages } from './pages.ts'
import type { DebugSession } from './debug-session.ts'
import { axNode, axProps, createFakeDebugSession } from './testing/fake-debug-session.ts'

const SIDECAR_PORT = 41_234
/** 模型可见文本的输出快照（tests/fixtures/browser-tool/，独立维护）。 */
const snapshot = async (name: string) => (await readFile(new URL(`../../../../../tests/fixtures/browser-tool/${name}`, import.meta.url), 'utf8')).trimEnd()

/** 网页容器替身的可变部分：对话框与 console 缓冲、截图。 */
interface FakeHostState {
  dialogs: PageDialog[]
  console: PageConsoleMessage[]
  capture: () => Promise<{ data: string; width: number; height: number }>
}

async function setup(options: { windowOpen?: () => boolean; hostDelayMs?: number; debug?: DebugSession } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'coko-browser-exec-'))
  const pages = createBrowserPages({ file: join(root, 'pages.json'), debounceMs: 0 })
  onTestFinished(async () => {
    await pages.flush()
    await rm(root, { recursive: true, force: true })
  })
  const loads: string[] = []
  const events: string[] = []
  const targets: string[] = []
  const hosts = new Map<string, PageHost & { url: string; title: string }>()
  const state: FakeHostState = { dialogs: [], console: [], capture: async () => ({ data: 'AAAA', width: 800, height: 600 }) }
  const executor = createBrowserExecutor({
    pages,
    windowOpen: options.windowOpen ?? (() => true),
    sidecarPort: () => SIDECAR_PORT,
    onTarget: (call, pageId) => targets.push(`${call.callId} ${call.sessionId} ${pageId} before ${loads.length} loads`),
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
          takeDialogs: () => state.dialogs.splice(0),
          takeConsole: () => state.console.splice(0),
          capture: () => state.capture(),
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
  return { pages, loads, events, targets, run, state }
}

describe('浏览器请求的执行', () => {
  it('在操作网页之前报告本次请求作用的网页（Agent 操作提示与首次使用的展开）；被拒绝的地址与不存在的网页不报告', async () => {
    const h = await setup()
    await h.run('s1', 'tabs.open', { url: 'https://a.test/' })
    await h.run('s1', 'page.info', {}, '1')
    await h.run('s1', 'tabs.open', { url: 'file:///etc/hosts' })
    await h.run('s1', 'page.info', {}, '9')
    expect(h.targets).toEqual(['b1 s1 1 before 0 loads', 'b1 s1 1 before 1 loads'])
  })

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

describe('page.cdp 与拒绝名单（BR-48、AC-28）', () => {
  // 名单在测试里独立写出（规格 BR-48 与设计的条目表），不从实现导入。
  const DENIED_DOMAINS = [
    // 调试器与浏览器级控制
    'Target',
    'Browser',
    'SystemInfo',
    'Tethering',
    'Extensions',
    'PWA',
    'Cast',
    'DeviceAccess',
    'Security',
    'ServiceWorker',
    'BackgroundService',
    'Debugger',
    'Memory',
    'Tracing',
    'HeadlessExperimental',
    'BluetoothEmulation',
    'SmartCardEmulation',
    // 跨站 cookie 与存储
    'Storage',
    'DOMStorage',
    'IndexedDB',
    'CacheStorage',
    'FileSystem',
    // 绕过站点判定或碰到本机文件
    'Fetch',
    'IO',
    'WebAuthn',
    'Autofill',
    'FedCm',
    'DigitalCredentials',
  ]
  const DENIED_METHODS = [
    'Network.getAllCookies',
    'Network.setCookie',
    'Network.setCookies',
    'Network.deleteCookies',
    'Network.clearBrowserCookies',
    'Network.clearBrowserCache',
    'Network.setCookieControls',
    'Network.deleteDeviceBoundSession',
    'Page.deleteCookie',
    'Network.getResponseBody',
    'Network.searchInResponseBody',
    'Network.streamResourceContent',
    'Network.loadNetworkResource',
    'Network.replayXHR',
    'Network.takeResponseBodyForInterceptionAsStream',
    'Network.getResponseBodyForInterception',
    'Network.setRequestInterception',
    'Network.continueInterceptedRequest',
    'Audits.getEncodedResponse',
    'Page.getResourceContent',
    'Page.searchInResource',
    'Page.getNavigationHistory',
    'Page.navigateToHistoryEntry',
    'Page.addScriptToEvaluateOnNewDocument',
    'Page.addScriptToEvaluateOnLoad',
    'Page.setDownloadBehavior',
    'Page.waitForDebugger',
    'Page.close',
    'DOM.setFileInputFiles',
    'DOM.getFileInfo',
  ]
  const DENIED_BY_PARAMS: [string, Record<string, unknown>][] = [
    ['Network.getCookies', { urls: ['https://b.test/'] }],
    ['Page.reload', { scriptToEvaluateOnLoad: 'steal()' }],
    ['Input.dispatchDragEvent', { type: 'drop', x: 1, y: 1, data: { items: [], files: ['/etc/hosts'], dragOperationsMask: 1 } }],
  ]

  const open = async (debug: DebugSession) => {
    const h = await setup({ debug })
    await h.run('s1', 'tabs.open', { url: 'https://a.test/' })
    return h
  }

  it('名单外的命令发到该网页的调试会话并返回结果（AC-39 的 page.cdp）', async () => {
    const fake = createFakeDebugSession({ nodes: [axNode(1, 'RootWebArea', 'A')] })
    const h = await open(fake.session)
    expect(await h.run('s1', 'page.cdp', { method: 'Accessibility.getFullAXTree' }, '1', 'a.test')).toEqual({
      ok: true,
      value: { nodes: [axNode(1, 'RootWebArea', 'A')] },
    })
    expect(await h.run('s1', 'page.cdp', { method: 'Runtime.evaluate', params: { expression: 'location.href' } }, '1', 'a.test')).toMatchObject({
      ok: true,
      value: { result: { value: { url: 'https://a.test/' } } },
    })
    expect(fake.sent.map((command) => command.method)).toEqual(['Accessibility.getFullAXTree', 'Runtime.evaluate'])
  })

  it('名单里的命令不到达调试会话，函数以 cdp-denied 失败并说明不可用；Sidecar 已放行（任何模式与允许规则）也一样', async () => {
    const fake = createFakeDebugSession({ nodes: [] })
    const h = await open(fake.session)
    const denied: [string, Record<string, unknown> | undefined][] = [
      ...DENIED_DOMAINS.flatMap((domain): [string, undefined][] => [
        [`${domain}.enable`, undefined],
        [`${domain}.anything`, undefined],
      ]),
      ['Target.attachToTarget', { targetId: 'main', flatten: true }],
      ['Target.getTargets', undefined],
      ['Target.attachToBrowserTarget', undefined],
      ['Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: true }],
      ['Browser.getVersion', undefined],
      ['Storage.getCookies', undefined],
      ...DENIED_METHODS.map((method): [string, undefined] => [method, undefined]),
      ...DENIED_BY_PARAMS,
      // 大小写变体同样被拒
      ['target.getTargets', undefined],
      ['NETWORK.GETALLCOOKIES', undefined],
    ]
    const outcomes = []
    for (const [method, params] of denied) outcomes.push([method, await h.run('s1', 'page.cdp', { method, ...(params ? { params } : {}) }, '1', 'a.test')])
    expect(outcomes).toEqual(
      denied.map(([method]) => [
        method,
        { ok: false, error: { code: 'cdp-denied', message: `page.cdp: ${method} is not available in the built-in browser.` } },
      ]),
    )
    expect(fake.sent).toEqual([])
  })

  it('不带 urls 的 Network.getCookies 只取当前网页网址的 cookie；拖放不带本机文件时照常', async () => {
    const fake = createFakeDebugSession({ nodes: [] })
    const h = await open(fake.session)
    expect((await h.run('s1', 'page.cdp', { method: 'Network.getCookies' }, '1', 'a.test')).ok).toBe(true)
    expect((await h.run('s1', 'page.cdp', { method: 'Network.getCookies', params: {} }, '1', 'a.test')).ok).toBe(true)
    const drag = { type: 'dragEnter', x: 1, y: 1, data: { items: [{ mimeType: 'text/plain', data: 'x' }], dragOperationsMask: 1 } }
    expect((await h.run('s1', 'page.cdp', { method: 'Input.dispatchDragEvent', params: drag }, '1', 'a.test')).ok).toBe(true)
    expect(fake.sent).toEqual([
      { method: 'Network.getCookies', params: { urls: ['https://a.test/'] } },
      { method: 'Network.getCookies', params: { urls: ['https://a.test/'] } },
      { method: 'Input.dispatchDragEvent', params: drag },
    ])
  })

  it('经 page.cdp 的导航受地址限制：file、应用协议与 Sidecar 端口被拒且不到达调试会话；其他网址照常发出（AC-28 的导航部分）', async () => {
    const fake = createFakeDebugSession({ nodes: [] })
    const h = await open(fake.session)
    for (const url of ['file:///etc/hosts', 'coko-app://app/', `http://127.0.0.1:${SIDECAR_PORT}/api`, `http://localhost:${SIDECAR_PORT}/`])
      expect(await h.run('s1', 'page.cdp', { method: 'Page.navigate', params: { url } }, '1', 'a.test')).toEqual({
        ok: false,
        error: { code: 'blocked-address', message: "The built-in browser can't open this address." },
      })
    expect(await h.run('s1', 'page.cdp', { method: 'Page.navigate', params: { url: 5 } }, '1', 'a.test')).toMatchObject({
      ok: false,
      error: { code: 'invalid-argument' },
    })
    expect(fake.sent).toEqual([])
    expect((await h.run('s1', 'page.cdp', { method: 'Page.navigate', params: { url: 'https://b.test/' } }, '1', 'a.test')).ok).toBe(true)
    expect(fake.sent).toEqual([{ method: 'Page.navigate', params: { url: 'https://b.test/' } }])
  })

  it('参数不合法或超过 256 KB 时 invalid-argument，不发出；站点复核与其他函数相同', async () => {
    const fake = createFakeDebugSession({ nodes: [] })
    const h = await open(fake.session)
    for (const args of [
      {},
      { method: 5 },
      { method: 'Runtime' },
      { method: 'Runtime.evaluate', params: 'x' },
      { method: 'Runtime.evaluate', params: [1] },
      { method: 'Runtime.evaluate', params: { expression: 'x'.repeat(256 * 1024) } },
    ])
      expect(await h.run('s1', 'page.cdp', args, '1', 'a.test')).toMatchObject({ ok: false, error: { code: 'invalid-argument' } })
    expect(await h.run('s1', 'page.cdp', { method: 'Runtime.evaluate', params: { expression: '1' } }, '1', 'b.test')).toMatchObject({
      ok: false,
      error: { code: 'site-changed', site: 'a.test' },
    })
    expect(fake.sent).toEqual([])
  })

  it('单条命令 10 秒没有应答、结果超过 1 MB 时报错，同一 Session 的后续请求不被卡住', async () => {
    const debug: DebugSession = {
      send: (method) => (method === 'Runtime.evaluate' ? new Promise(() => {}) : Promise.resolve({ data: 'x'.repeat(1024 * 1024) })),
      onEvent: () => () => {},
    }
    const h = await open(debug)
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    const hung = h.run('s1', 'page.cdp', { method: 'Runtime.evaluate', params: { expression: 'debugger' } }, '1', 'a.test')
    await vi.advanceTimersByTimeAsync(10_000)
    expect(await hung).toEqual({ ok: false, error: { code: 'internal', message: 'page.cdp: Runtime.evaluate did not answer within 10 s.' } })
    expect(await h.run('s1', 'page.cdp', { method: 'Page.captureScreenshot' }, '1', 'a.test')).toEqual({
      ok: false,
      error: { code: 'invalid-argument', message: 'page.cdp: the result of Page.captureScreenshot is larger than 1 MB.' },
    })
  })
})

describe('其余页面函数的执行', () => {
  const page = (extra: Parameters<typeof createFakeDebugSession>[0] = { nodes: [] }) => createFakeDebugSession({ url: 'https://a.test/', ...extra })
  async function opened(fake = page()) {
    const h = await setup({ debug: fake.session })
    await h.run('s1', 'tabs.open', { url: 'https://a.test/' })
    return h
  }

  it('page.typeText 在焦点是密码框时以 password-field 失败，不发出任何输入事件（AC-27 的 page.typeText 部分）', async () => {
    const fake = page({ nodes: [], focused: 'password' })
    const h = await opened(fake)
    expect(await h.run('s1', 'page.typeText', { text: 'hunter2' }, '1')).toEqual({
      ok: false,
      error: { code: 'password-field', message: 'This field is a password input. Ask the user to type it in the browser panel.' },
    })
    expect(fake.inputs()).toEqual([])
  })

  it('坐标点击、向焦点输入、按键与滚动作用于网页并返回回执（快照）', async () => {
    const fake = page({ nodes: [], effect: 'mutate' })
    const h = await opened(fake)
    const receipts = [
      await h.run('s1', 'page.clickAt', { x: 120, y: 48 }, '1'),
      await h.run('s1', 'page.typeText', { text: 'hello' }, '1'),
      await h.run('s1', 'page.pressKey', { key: 'Enter' }, '1'),
      await h.run('s1', 'page.pressKey', { key: 'a', modifiers: ['Meta'] }, '1'),
      await h.run('s1', 'page.scroll', { x: 400, y: 300, dy: 600 }, '1'),
    ]
    expect(receipts.map((outcome) => (outcome.ok ? outcome.value : outcome.error.message)).join('\n')).toBe(await snapshot('page-receipts.txt'))
    const inputs = fake.inputs().map(({ method, params }) => `${method} ${String(params?.type ?? params?.text)}`)
    expect(inputs).toEqual([
      'Input.dispatchMouseEvent mouseMoved',
      'Input.dispatchMouseEvent mousePressed',
      'Input.dispatchMouseEvent mouseReleased',
      'Input.insertText hello',
      'Input.dispatchKeyEvent keyDown',
      'Input.dispatchKeyEvent keyUp',
      'Input.dispatchKeyEvent rawKeyDown',
      'Input.dispatchKeyEvent keyUp',
      'Input.dispatchMouseEvent mouseWheel',
    ])
    // Meta+A 不带文本：修饰键按下时按键不插入字符。
    expect(fake.inputs()[6]!.params).toMatchObject({ key: 'a', code: 'KeyA', modifiers: 4 })
    expect(fake.inputs()[6]!.params).not.toHaveProperty('text')
  })

  it('page.evaluate 返回页面里的值；函数表达式以 arg 调用；页面抛错与同步死循环分别报告', async () => {
    const expressions: string[] = []
    const fake = page({
      nodes: [],
      evaluate(params) {
        const expression = String(params.expression)
        expressions.push(expression)
        if (expression === 'document.title') return { result: { type: 'string', value: 'Demo' } }
        if (expression === '(sel) => sel') return { result: { type: 'function', value: {} } }
        if (expression.startsWith('(\n(sel) => sel\n)')) return { result: { type: 'string', value: 'h1' } }
        if (expression === 'boom()') return { exceptionDetails: { text: 'Uncaught', exception: { description: 'ReferenceError: boom is not defined' } } }
        return { exceptionDetails: { text: 'Uncaught', exception: { description: 'Error: Execution was terminated' } } }
      },
    })
    const h = await opened(fake)
    expect(await h.run('s1', 'page.evaluate', { code: 'document.title' }, '1')).toEqual({ ok: true, value: 'Demo' })
    expect(await h.run('s1', 'page.evaluate', { code: '(sel) => sel', arg: 'h1' }, '1')).toEqual({ ok: true, value: 'h1' })
    expect(expressions.at(-1)).toBe('(\n(sel) => sel\n)("h1")')
    expect(await h.run('s1', 'page.evaluate', { code: 'boom()' }, '1')).toEqual({
      ok: false,
      error: { code: 'invalid-argument', message: 'page.evaluate: ReferenceError: boom is not defined' },
    })
    expect(await h.run('s1', 'page.evaluate', { code: 'while (true) {}' }, '1')).toEqual({
      ok: false,
      error: { code: 'timeout', message: 'page.evaluate: the code did not finish within 5 s and was stopped.' },
    })
    expect(await h.run('s1', 'page.evaluate', { code: 42 }, '1')).toMatchObject({ ok: false, error: { code: 'invalid-argument' } })
  })

  it('page.evaluate 的同步死循环：V8 到时中止后命令以 Internal error 失败，按 timeout 报告', async () => {
    const fake = page({ nodes: [] })
    const h = await opened(fake)
    const send = fake.session.send
    fake.session.send = async (method, params) =>
      method === 'Runtime.evaluate' && String((params as { expression?: string }).expression) === 'while (true) {}'
        ? new Promise((_resolve, reject) => setTimeout(() => reject(new Error('Internal error')), 5_000))
        : send(method, params)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    onTestFinished(() => void vi.useRealTimers())
    const pending = h.run('s1', 'page.evaluate', { code: 'while (true) {}' }, '1')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await pending).toEqual({ ok: false, error: { code: 'timeout', message: 'page.evaluate: the code did not finish within 5 s and was stopped.' } })
  })

  it('page.waitFor 在条件成立时返回 true，超时以 timeout 失败', async () => {
    let polls = 0
    const fake = page({ nodes: [], evaluate: () => ({ result: { type: 'boolean', value: ++polls >= 3 } }) })
    const h = await opened(fake)
    expect(await h.run('s1', 'page.waitFor', { code: 'ready', timeoutMs: 2000 }, '1')).toEqual({ ok: true, value: true })
    expect(polls).toBe(3)
    const never = await opened(page({ nodes: [], evaluate: () => ({ result: { type: 'boolean', value: false } }) }))
    expect(await never.run('s1', 'page.waitFor', { code: 'ready', timeoutMs: 300 }, '1')).toEqual({
      ok: false,
      error: { code: 'timeout', message: 'page.waitFor: the condition was not met within 300 ms.' },
    })
  })

  it('page.snapshot 返回可访问性节点的精简列表：略过被忽略的节点，深度按可见祖先计', async () => {
    const fake = page({
      nodes: [
        axNode(1, 'RootWebArea', 'Demo', { childIds: ['2'] }),
        axNode(2, 'generic', '', { ignored: true, parentId: '1', childIds: ['3'] }),
        axNode(3, 'button', 'Send', { parentId: '2', backendDOMNodeId: 30, ...axProps(['focusable', true]) }),
      ],
    })
    const h = await opened(fake)
    expect(await h.run('s1', 'page.snapshot', {}, '1')).toEqual({
      ok: true,
      value: [
        { depth: 0, role: 'RootWebArea', name: 'Demo' },
        { depth: 1, role: 'button', name: 'Send', id: 30, properties: { focusable: true } },
      ],
    })
  })

  it('page.screenshot 的图片放进结果的 images，脚本拿到尺寸；截图不返回时 5 秒后以 timeout 失败', async () => {
    const h = await opened()
    expect(await h.run('s1', 'page.screenshot', {}, '1')).toEqual({
      ok: true,
      value: { width: 800, height: 600 },
      images: [{ data: 'AAAA', mimeType: 'image/jpeg', width: 800, height: 600 }],
    })
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    onTestFinished(() => void vi.useRealTimers())
    h.state.capture = () => new Promise(() => {})
    const pending = h.run('s1', 'page.screenshot', {}, '1')
    await vi.advanceTimersByTimeAsync(5_000)
    expect(await pending).toEqual({ ok: false, error: { code: 'timeout', message: 'page.screenshot: the page did not render a frame within 5 s.' } })
  })

  it('page.console 返回上次读取以来的 console 输出并清空；函数执行期间的对话框进入该次结果，之前的不交给模型（BR-19）', async () => {
    const fake = page({
      nodes: [],
      evaluate: () => (h.state.dialogs.push({ type: 'confirm', message: 'Delete?' }), { result: { type: 'boolean', value: true } }),
    })
    const h = await opened(fake)
    h.state.console.push({ level: 'info', text: 'hello' }, { level: 'error', text: 'bad' })
    expect(await h.run('s1', 'page.console', {}, '1')).toEqual({
      ok: true,
      value: [
        { level: 'info', text: 'hello' },
        { level: 'error', text: 'bad' },
      ],
    })
    expect(await h.run('s1', 'page.console', {}, '1')).toEqual({ ok: true, value: [] })
    h.state.dialogs.push({ type: 'alert', message: 'from the user browsing' })
    expect(await h.run('s1', 'page.evaluate', { code: 'confirm("Delete?")' }, '1')).toEqual({
      ok: true,
      value: true,
      dialogs: [{ type: 'confirm', message: 'Delete?' }],
    })
  })

  it('参数不合法时 invalid-argument，不碰网页', async () => {
    const fake = page()
    const h = await opened(fake)
    for (const [fn, args] of [
      ['page.clickAt', { x: '1', y: 2 }],
      ['page.typeText', { text: 5 }],
      ['page.pressKey', { key: 'NoSuchKey' }],
      ['page.pressKey', { key: 'a', modifiers: ['Hyper'] }],
      ['page.scroll', { x: 1, y: 2 }],
      ['page.waitFor', { code: 'x', timeoutMs: -1 }],
    ] as const)
      expect(await h.run('s1', fn, args, '1')).toMatchObject({ ok: false, error: { code: 'invalid-argument' } })
    expect(fake.inputs()).toEqual([])
  })
})
