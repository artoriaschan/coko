// browser 工具：模型给出一段 JavaScript，在 pi-codemode 的 QuickJS 虚拟机（工作线程）里作为 async 函数体执行；唯一的能力是调用下面的浏览器函数。
// 每个经主进程执行的函数是一次嵌套调用（隐藏工具 browser_function，经 ToolExecutionContext.runNested 走本 Run 的权限判定、Hook 与审批），
// 判定对象是目标网页当时的站点（导航类为目标网址的站点），判定通过后经 BrowserPort 交给主进程，并带上判定时看到的当前站点（expectedSite）；
// 主进程发现网页已不在该站点时不执行，这里按新站点重新判定后再发（至多 3 次）。工具自管时限（判定阶段暂停计时），结果组装见 output.ts。
import { CodemodeSandbox, loadQuickJSWasm, type CodemodeTool } from '@earendil-works/pi-codemode'
import type { ImageContent } from '@earendil-works/pi-ai'
import { Type } from 'typebox'
import type { CokoTool, ToolExecutionContext } from '../types.ts'
import { BROWSER_MAX_IMAGES, formatBrowserResult, type BrowserEnding } from './output.ts'

/** 经主进程执行的浏览器函数（与控制通道协议 @coko/protocol 的 BrowserFunction 一致，由 Sidecar 的同步测试核对）。 */
export const BROWSER_FUNCTIONS = [
  'tabs.open',
  'page.goto',
  'page.info',
  'bu.state',
  'bu.click',
  'bu.type',
  'page.cdp',
  'page.evaluate',
  'page.waitFor',
  'page.snapshot',
  'page.clickAt',
  'page.typeText',
  'page.pressKey',
  'page.scroll',
  'page.screenshot',
  'page.console',
] as const
export type BrowserFunctionName = (typeof BROWSER_FUNCTIONS)[number]

/** 主进程对一次浏览器函数的回答：交给脚本的值、截图（不经脚本）与执行期间网页弹出的对话框（已自动接受）。 */
export interface BrowserCallAnswer {
  value: unknown
  images?: { data: string; mimeType: string; width: number; height: number }[]
  dialogs?: { type: string; message: string; defaultPrompt?: string }[]
}

/** 网页镜像里的一个网页（主进程推送）；site 为主机名，非 http(s) 时为 null。 */
export interface BrowserPageInfo {
  pageId: string
  url: string
  site: string | null
  title: string
}

/** 宿主的浏览器端口：网页镜像与浏览器请求（失败时以 Error 拒绝，message 交给脚本）。 */
export interface BrowserPort {
  pages(sessionId: string): { pages: readonly BrowserPageInfo[]; selected?: string }
  call(
    request: {
      sessionId: string
      callId: string
      fn: BrowserFunctionName
      pageId?: string
      /** 判定时网页所在的站点；主进程执行前复核，不同则以 BrowserSiteChangedError 拒绝。 */
      expectedSite?: string | null
      args: Record<string, unknown>
      deadlineMs: number
    },
    signal?: AbortSignal,
  ): Promise<BrowserCallAnswer>
  /** 一次外层调用开始与结束（主进程据此显示与清除 Agent 操作提示）。 */
  activity(request: { sessionId: string; callId: string; active: boolean }): void
}

/** 主进程执行前发现网页已不在判定所用的站点；site 为网页当前的站点。 */
export class BrowserSiteChangedError extends Error {
  override readonly name = 'BrowserSiteChangedError'
  readonly site: string | null
  constructor(message: string, site: string | null) {
    super(message)
    this.site = site
  }
}

export interface BrowserToolsOptions {
  port: BrowserPort
  sessionId: string
  /** 每个 Session 的 page 指针（内存态，跨 Run 保留），由宿主持有。 */
  pointers: Map<string, string>
  /** 当前模型是否接受图片输入；不接受时 page.screenshot() 不发请求、直接抛错。 */
  images: boolean
  /** 打包后的 QuickJS wasm 与工作线程入口；省略时用依赖包自带的（源码运行）。 */
  sandbox?: { wasmPath: string; workerUrl: URL }
  /** 每次调用结束时的诊断日志（不含脚本与页面内容）。 */
  log?: (fields: { toolCallId: string; calls: number; images: number; ended: BrowserEnding; durationMs: number; judgingMs: number }) => void
  /** 主进程报告站点变化、按新站点重新判定时的诊断日志。 */
  siteRejudged?: (fields: { toolCallId: string; fn: string; from: string | null; to: string | null }) => void
}

/** 缺省与最长的单次调用时限。 */
export const BROWSER_DEFAULT_TIMEOUT_MS = 60_000
export const BROWSER_MAX_TIMEOUT_MS = 120_000
/** QuickJS 虚拟机的内存上限。 */
const MEMORY_LIMIT_BYTES = 32 * 1024 * 1024
/** 嵌套调用的工具名：登记在注册表里供判定，不提供给模型。 */
export const BROWSER_FUNCTION_TOOL = 'browser_function'

/** 站点在判定与执行之间变化时，同一个函数至多重新判定的次数。 */
const SITE_RETRIES = 3
/** 嵌套调用参数里给 Hook、Reviewer 与日志看的函数参数（args）的 JSON 上限；执行用完整的参数。 */
const SHOWN_ARGS_MAX = 2048

export const NO_PAGE_TEXT = 'No page is open in this session. Call tabs.open(url) first.'
/** 模型不接受图片时 page.screenshot() 的报错。 */
export const NO_IMAGE_INPUT_TEXT = 'The current model does not accept images, so page.screenshot() is unavailable.'
/** page.evaluate / page.waitFor 只接受代码字符串：函数经 JSON 往返后不复存在。 */
const codeOnly = (fn: string) =>
  `${fn} takes JavaScript source as a string, not a function: write page.evaluate('document.title') or page.evaluate('(sel) => document.querySelector(sel).textContent', 'h1').`

const DESCRIPTION = [
  "Run JavaScript that controls the built-in browser shown in the app's right panel, with the user's sign-ins.",
  '`code` is the body of an async function: use `await`, `return` a value, and `text(...)` or `console.log(...)` to output.',
  'The script has no require, fetch, process, timers or file access; variables do not persist between calls, but opened pages stay open.',
  'Functions:',
  '- tabs.list(): pages of this session, [{ id, site, title, url, selected }]',
  '- tabs.open(url): open a new page and point `page` at it; returns { id, url, loading? }',
  '- tabs.get(id): point `page` at an existing page; returns { id, site }',
  '- page.goto(url): navigate the current page; returns { url, loading? }',
  '- page.info(): { title, url } of the current page',
  '- bu.state(max?): the current page as text: title, URL, visible text and one line per control, [id] role "name" = "value" states; * marks controls new since the last look; at most max characters (default 20000)',
  '- bu.click(id): click a control by its id from bu.state(); returns one line: navigated to <url>, page changed or no change, or why nothing was clicked',
  '- bu.type(id, text, { enter }?): replace the text of a control (or pick a select option), optionally press Enter; returns the same kind of line. Password fields are refused: ask the user to type them.',
  "- page.cdp(method, params?): send one raw Chrome DevTools Protocol command to the current page and return its result; use it only when the functions above can't do the job. Commands that reach other sites' cookies or storage, the browser or debugger, request interception or response bodies, injected scripts, history or local files are refused.",
  '- page.evaluate(code, arg?): run JavaScript source (a string, not a function) in the page and return its JSON value; if it evaluates to a function, it is called with arg. At most 5 s.',
  '- page.waitFor(code, { timeoutMs }?): poll the JavaScript expression every 100 ms until it is truthy; throws after timeoutMs (default 10000)',
  '- page.snapshot(): the accessibility tree as [{ depth, role, name?, value?, id?, properties? }]; id works with bu.click',
  "- page.clickAt(x, y), page.typeText(text), page.pressKey(key, modifiers?), page.scroll(x, y, dy, dx?): click at viewport coordinates, insert text at the focus (password fields are refused), press a key such as Enter or a with modifiers like ['Meta'], scroll the wheel; each returns a line like bu.click",
  `- page.screenshot(): screenshot of the visible page, attached to the result as an image (at most ${BROWSER_MAX_IMAGES} per call); returns { image, width, height }`,
  '- page.console(): console messages of the page since the last read, [{ level, text }]',
  'JavaScript dialogs (alert, confirm, prompt) are accepted automatically and reported in the result.',
  'Ids belong to the current document: after a navigation, call bu.state() again.',
  '`page` is the page last used by the agent, otherwise the page selected in the right panel.',
  `Time limit: ${BROWSER_DEFAULT_TIMEOUT_MS / 1000} s by default, timeout_ms up to ${BROWSER_MAX_TIMEOUT_MS}.`,
].join('\n')

const browserParameters = Type.Object({
  code: Type.String({ description: 'Body of an async JavaScript function.' }),
  timeout_ms: Type.Optional(Type.Integer({ minimum: 1000, maximum: BROWSER_MAX_TIMEOUT_MS, description: 'Time limit in milliseconds.' })),
})

const functionParameters = Type.Object({
  function: Type.String(),
  /** 判定对象：目标网页（导航类为目标网址）的站点；空白页等没有站点时为 null。 */
  site: Type.Union([Type.String(), Type.Null()]),
  page: Type.Optional(Type.String()),
  /** 判定时目标网页所在的站点（导航类函数也是当前网页的站点），主进程据此复核。 */
  expectedSite: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  /**
   * 函数参数。JSON 超过 2 KB 时为展示副本 { truncated: <截断的 JSON 文本>, ref }：PreToolUse Hook、Reviewer 与日志只看到它，执行取 ref
   * 对应的完整参数（只在宿主内存里）。
   */
  args: Type.Record(Type.String(), Type.Unknown()),
  /** 外层脚本全文：PreToolUse Hook 与 Reviewer 看到触发它的脚本。 */
  script: Type.String(),
})

/**
 * 网页的站点：主机名（小写，去掉末尾的点，IPv6 带方括号，不含端口）；非 http(s) 网址为 null。与 @coko/protocol 的 browserSite 一致
 * （主进程据后者复核 expectedSite），由 Sidecar 的同步测试核对。
 */
export function browserSite(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' ? parsed.hostname.toLowerCase().replace(/\.$/, '') || null : null
  } catch {
    return null
  }
}

const textOf = (content: readonly { type: string; text?: string }[]) => content.map((block) => block.text ?? '').join('\n')

/** 经主进程执行一次浏览器函数（嵌套调用）：page 为目标网页，target 为导航类函数目标网址的站点。 */
type Nested = (fn: BrowserFunctionName, page: BrowserPageInfo | undefined, args: Record<string, unknown>, target?: string | null) => Promise<unknown>

/** 一次外层调用进行中的状态：嵌套调用据此取剩余时限。 */
interface ActiveCall {
  remainingMs(): number
}

/** browser 与 browser_function；后者只经 runNested 执行（宿主登记它但不提供给模型）。 */
export function createBrowserTools(options: BrowserToolsOptions): {
  browser: CokoTool<typeof browserParameters>
  browserFunction: CokoTool<typeof functionParameters>
} {
  const { port, sessionId, pointers } = options
  const active = new Map<string, ActiveCall>()
  /** 参数超过展示上限的进行中嵌套调用：ref → 完整的函数参数（嵌套调用的参数里只有展示副本）。 */
  const oversized = new Map<number, Record<string, unknown>>()
  let sequence = 0
  /** 给 Hook、Reviewer 与日志看的函数参数：不超过 SHOWN_ARGS_MAX 时原样；否则登记完整参数，给出截断的 JSON 文本与 ref。 */
  const shownArgs = (args: Record<string, unknown>): { shown: Record<string, unknown>; release: () => void } => {
    const json = JSON.stringify(args) ?? ''
    if (json.length <= SHOWN_ARGS_MAX) return { shown: args, release: () => {} }
    const ref = ++sequence
    oversized.set(ref, args)
    return { shown: { truncated: `${json.slice(0, SHOWN_ARGS_MAX)}…`, ref }, release: () => oversized.delete(ref) }
  }
  /** 执行用的完整参数：展示副本按 ref 取回。 */
  const fullArgs = (args: Record<string, unknown>) => (typeof args.ref === 'number' && 'truncated' in args ? oversized.get(args.ref) : args)

  const browserFunction: CokoTool<typeof functionParameters> = {
    name: BROWSER_FUNCTION_TOOL,
    label: BROWSER_FUNCTION_TOOL,
    description: 'One browser function called from a browser script (nested calls only).',
    parameters: functionParameters,
    effect: 'side-effect',
    permissionSubject: (args) => args.site ?? undefined,
    async execute(toolCallId, args, signal) {
      // 嵌套调用的 id 为 <外层 id>.<序号>（运行时的 runNested）。
      const callId = toolCallId.slice(0, toolCallId.lastIndexOf('.'))
      const call = active.get(callId)
      const full = fullArgs(args.args)
      if (!call || !full) throw new Error(`${BROWSER_FUNCTION_TOOL} only runs inside a browser script`)
      let answer: BrowserCallAnswer
      try {
        answer = await port.call(
          {
            sessionId,
            callId,
            fn: args.function as BrowserFunctionName,
            ...(args.page ? { pageId: args.page } : {}),
            ...(args.expectedSite !== undefined ? { expectedSite: args.expectedSite } : {}),
            args: full,
            deadlineMs: Math.floor(call.remainingMs()),
          },
          signal,
        )
      } catch (error) {
        // 没有执行：交回新站点，由外层按它重新判定。
        if (error instanceof BrowserSiteChangedError) return { content: [{ type: 'text', text: error.message }], details: { siteChanged: error.site } }
        throw error
      }
      return { content: [{ type: 'text', text: JSON.stringify(answer.value) ?? 'undefined' }], details: answer }
    },
  }

  const browser: CokoTool<typeof browserParameters> = {
    name: 'browser',
    label: 'browser',
    description: DESCRIPTION,
    parameters: browserParameters,
    effect: 'side-effect',
    // 自管时限：判定阶段（Hook、审批）不计时，统一超时会把它算进去（豁免见 docs/tech-stack/agent-runtime.md#工具扩展与覆盖）。
    timeoutMs: 0,
    async execute(toolCallId, { code, timeout_ms }, signal, _onUpdate, context) {
      if (!context?.runNested) throw new Error('The browser tool needs the agent runtime')
      const started = Date.now()
      const limitMs = timeout_ms ?? BROWSER_DEFAULT_TIMEOUT_MS
      const stop = new AbortController()
      const timer = pausableTimer(limitMs, () => stop.abort(new Error('timeout')))
      const scriptSignal = signal ? AbortSignal.any([signal, stop.signal]) : stop.signal
      /** 工具卡用的操作记录：函数、作用的网页与判定时的站点。 */
      const calls: { fn: string; pageId?: string; site: string | null; ok: boolean }[] = []
      /** 截图与对话框不经脚本：按到达顺序收在宿主一侧，结果组装时放进结果。 */
      const screenshots: ImageContent[] = []
      const notes: string[] = []
      active.set(toolCallId, { remainingMs: timer.remainingMs })

      /** 目标网页 page 的当前站点取自镜像；target 为导航类函数目标网址的站点（省略时判定对象即当前站点）。 */
      const call = async (...[fn, page, args, target]: Parameters<Nested>): Promise<BrowserCallAnswer> => {
        let current = page?.site ?? null
        for (let attempt = 0; ; attempt++) {
          const site = target === undefined ? current : target
          const { shown, release } = shownArgs(args)
          const outcome = await context.runNested!(
            {
              name: BROWSER_FUNCTION_TOOL,
              args: { function: fn, site, ...(page ? { page: page.pageId, expectedSite: current } : {}), args: shown, script: code },
            },
            { signal: scriptSignal, onJudging: timer.judging, label: fn },
          ).finally(release)
          const details = outcome.details as (BrowserCallAnswer & { siteChanged?: string | null }) | undefined
          const changed = outcome.isError ? undefined : details?.siteChanged
          if (changed !== undefined && attempt < SITE_RETRIES) {
            options.siteRejudged?.({ toolCallId, fn, from: current, to: changed })
            current = changed
            continue
          }
          const ok = !outcome.isError && changed === undefined && details !== undefined
          // tabs.open 作用于它新建的网页：工具卡据此跳到那个 tab；site 为最后一次判定的站点。
          const pageId = page?.pageId ?? (ok ? (details?.value as { id?: unknown } | undefined)?.id : undefined)
          calls.push({ fn, ...(typeof pageId === 'string' ? { pageId } : {}), site, ok })
          if (!ok || !details) throw new Error(textOf(outcome.content))
          for (const dialog of details.dialogs ?? []) notes.push(dialogLine(fn, dialog))
          return details
        }
      }
      const nested: Nested = async (...args) => (await call(...args)).value
      const screenshot = async (page: BrowserPageInfo) => {
        if (!options.images) throw new Error(NO_IMAGE_INPUT_TEXT)
        const [shot] = (await call('page.screenshot', page, {})).images ?? []
        if (!shot) throw new Error('page.screenshot: no image was returned')
        screenshots.push({ type: 'image', data: shot.data, mimeType: shot.mimeType })
        const index = screenshots.length
        return { image: index, width: shot.width, height: shot.height, ...(index > BROWSER_MAX_IMAGES ? { dropped: true } : {}) }
      }
      const globals = browserGlobals({ sessionId, port, pointers, context, nested, screenshot })
      const sandbox = new CodemodeSandbox({
        timeoutMs: Infinity,
        memoryLimitBytes: MEMORY_LIMIT_BYTES,
        globals,
        ...(options.sandbox ? { wasm: loadQuickJSWasm(options.sandbox.wasmPath), workerUrl: options.sandbox.workerUrl } : {}),
      })
      port.activity({ sessionId, callId: toolCallId, active: true })
      try {
        const result = await sandbox.execute(code, { signal: scriptSignal })
        const ended: BrowserEnding = result.ok
          ? 'ok'
          : result.error.kind === 'aborted' && timer.expired()
            ? 'timeout'
            : result.error.kind === 'aborted'
              ? 'aborted'
              : 'error'
        const formatted = formatBrowserResult(result, ended, limitMs, { screenshots, notes })
        options.log?.({
          toolCallId,
          calls: calls.length,
          images: formatted.images,
          ended,
          durationMs: Date.now() - started,
          judgingMs: timer.judgedMs(),
        })
        return { ...formatted.result, details: { calls, images: formatted.images, dropped: formatted.dropped, ended } }
      } finally {
        timer.clear()
        active.delete(toolCallId)
        port.activity({ sessionId, callId: toolCallId, active: false })
        await sandbox.close()
      }
    },
  }
  return { browser, browserFunction }
}

/** 脚本里的 tabs.*、page.* 与 bu.*：tabs.list / tabs.get 只读网页镜像，其余经嵌套调用由主进程执行。 */
function browserGlobals(input: {
  sessionId: string
  port: BrowserPort
  pointers: Map<string, string>
  context: ToolExecutionContext
  nested: Nested
  screenshot: (page: BrowserPageInfo) => Promise<unknown>
}): CodemodeTool[] {
  const { sessionId, port, pointers, context, nested } = input
  const mirror = () => port.pages(sessionId)
  /** page 指向的网页：上一次操作的网页，否则右栏选中的网页；都没有时报错。 */
  const target = () => {
    const { pages, selected } = mirror()
    const pointer = pointers.get(sessionId)
    const page = pages.find((candidate) => candidate.pageId === pointer) ?? pages.find((candidate) => candidate.pageId === selected)
    if (!page) throw new Error(NO_PAGE_TEXT)
    return page
  }
  const url = (name: string, value: unknown) => {
    if (typeof value !== 'string') throw new Error(`${name}(url): url must be a string`)
    return value
  }
  /** 作用于 page 指向的网页的函数：判定对象是该网页当前的站点，成功后 page 指向它。 */
  const onPage = async (fn: BrowserFunctionName, args: Record<string, unknown>) => {
    const page = target()
    const result = await nested(fn, page, args)
    pointers.set(sessionId, page.pageId)
    return result
  }
  const global = (name: string, execute: (args: unknown[]) => Promise<unknown>): CodemodeTool => ({
    name,
    spread: true,
    execute: (args) => execute(args as unknown[]),
  })
  return [
    global('tabs.list', async () => {
      const { pages, selected } = mirror()
      return Promise.all(
        pages.map(async (page) => {
          // 预判不允许的站点只给主机名，不暴露标题与网址；没有权限判定的运行时视为允许。
          const allowed = page.site === null || !context.judge || (await context.judge(BROWSER_FUNCTION_TOOL, page.site)) === 'allow'
          return { id: page.pageId, site: page.site, ...(allowed ? { title: page.title, url: page.url } : {}), selected: page.pageId === selected }
        }),
      )
    }),
    global('tabs.get', async ([id]) => {
      const page = mirror().pages.find((candidate) => candidate.pageId === String(id))
      if (!page) throw new Error(`tabs.get(id): no page ${String(id)} in this session`)
      pointers.set(sessionId, page.pageId)
      return { id: page.pageId, site: page.site }
    }),
    global('tabs.open', async ([value]) => {
      const address = url('tabs.open', value)
      const opened = (await nested('tabs.open', undefined, { url: address }, browserSite(address))) as { id: string }
      pointers.set(sessionId, opened.id)
      return opened
    }),
    global('page.goto', async ([value]) => {
      const address = url('page.goto', value)
      const page = target()
      const result = await nested('page.goto', page, { url: address }, browserSite(address))
      pointers.set(sessionId, page.pageId)
      return result
    }),
    global('page.info', () => onPage('page.info', {})),
    global('bu.state', ([max]) => onPage('bu.state', max === undefined ? {} : { max })),
    global('bu.click', ([id]) => onPage('bu.click', { id })),
    global('bu.type', ([id, text, options]) => {
      const enter = (options as { enter?: unknown } | undefined)?.enter
      return onPage('bu.type', { id, text, ...(enter === undefined ? {} : { enter }) })
    }),
    // Page.navigate 与 page.goto 一样按目标网址的站点判定；其余命令按当前网页的站点。拒绝名单与地址限制在主进程。
    global('page.cdp', async ([method, params]) => {
      const page = target()
      const navigation = method === 'Page.navigate' ? browserSite(String((params as { url?: unknown } | undefined)?.url)) : undefined
      const result = await nested('page.cdp', page, { method, ...(params === undefined ? {} : { params }) }, navigation)
      pointers.set(sessionId, page.pageId)
      return result
    }),
    global('page.evaluate', async ([code, arg]) => {
      if (typeof code !== 'string') throw new Error(codeOnly('page.evaluate(code, arg?)'))
      return onPage('page.evaluate', { code, ...(arg === undefined ? {} : { arg }) })
    }),
    global('page.waitFor', async ([code, options]) => {
      if (typeof code !== 'string') throw new Error(codeOnly('page.waitFor(code, { timeoutMs }?)'))
      const timeoutMs = (options as { timeoutMs?: unknown } | undefined)?.timeoutMs
      return onPage('page.waitFor', { code, ...(timeoutMs === undefined ? {} : { timeoutMs }) })
    }),
    global('page.snapshot', () => onPage('page.snapshot', {})),
    global('page.clickAt', ([x, y]) => onPage('page.clickAt', { x, y })),
    global('page.typeText', ([text]) => onPage('page.typeText', { text })),
    global('page.pressKey', ([key, modifiers]) => onPage('page.pressKey', { key, ...(modifiers === undefined ? {} : { modifiers }) })),
    global('page.scroll', ([x, y, dy, dx]) => onPage('page.scroll', { x, y, dy, ...(dx === undefined ? {} : { dx }) })),
    global('page.screenshot', async () => {
      const page = target()
      const result = await input.screenshot(page)
      pointers.set(sessionId, page.pageId)
      return result
    }),
    global('page.console', () => onPage('page.console', {})),
  ]
}

/** 对话框在结果里的一行（内容来自网页，放在标记块内）。 */
function dialogLine(fn: string, dialog: { type: string; message: string; defaultPrompt?: string }): string {
  const answer = dialog.type === 'prompt' ? ` (answered ${JSON.stringify(dialog.defaultPrompt ?? '')})` : ' (accepted)'
  return `[dialog] ${fn}: ${dialog.type} ${JSON.stringify(dialog.message)}${answer}`
}

/** 只在没有嵌套调用处于判定阶段时走的计时器。 */
function pausableTimer(limitMs: number, onExpire: () => void) {
  let used = 0
  let since = Date.now()
  let judging = 0
  let judgedMs = 0
  let judgingSince = 0
  let expired = false
  let timer: ReturnType<typeof setTimeout> | undefined
  const arm = () => {
    since = Date.now()
    timer = setTimeout(
      () => {
        expired = true
        onExpire()
      },
      Math.max(0, limitMs - used),
    )
  }
  arm()
  return {
    judging(active: boolean) {
      if (active) {
        if (judging++ > 0) return
        clearTimeout(timer)
        used += Date.now() - since
        judgingSince = Date.now()
      } else if (--judging === 0) {
        judgedMs += Date.now() - judgingSince
        if (!expired) arm()
      }
    },
    remainingMs: () => Math.max(0, limitMs - used - (judging > 0 ? 0 : Date.now() - since)),
    expired: () => expired,
    judgedMs: () => judgedMs,
    clear: () => clearTimeout(timer),
  }
}
