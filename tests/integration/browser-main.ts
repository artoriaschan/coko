// 浏览器请求的应答方（控制通道上 main 一侧的替身）：接在真实 Sidecar 的控制通道上扮演 main，按 Session 维护网页、应答 browser.call、
// 记录收到的请求与取消，并能推送 browser.pages。缺省应答模拟 main 的执行端（含 expectedSite 的站点复核）；hang 让某种函数的请求挂起不答；
// moveSilently 改变网页地址而不推送镜像，使 Sidecar 判定时看到的站点落后于真实站点。
import { browserSite, type SidecarBrowserCall } from '@coko/protocol'
import type { SidecarProcess } from './sidecar-harness.ts'

export interface FakePage {
  pageId: string
  url: string
  title: string
}

export interface FakeBrowserMain {
  /** 按到达顺序收到的 browser.call。 */
  readonly calls: SidecarBrowserCall[]
  /** 收到的 browser.call.cancel 的 requestId。 */
  readonly cancels: number[]
  /** 收到的 browser.activity（外层调用开始与结束），calls 为当时已收到的请求数。 */
  readonly activity: { sessionId: string; callId: string; active: boolean; calls: number }[]
  /** 请求开始与应答的先后（`start <requestId>` / `end <requestId>`），用于检查请求是否交叠。 */
  readonly timeline: string[]
  /** 设置某个 Session 的网页并推送 browser.pages。 */
  setPages(sessionId: string, pages: FakePage[], selected?: string): void
  /** 之后该函数的请求挂起不答。 */
  hang(fn: string): void
  /** 改变网页地址但不推送 browser.pages（网页自己跳转、推送尚未到达）。 */
  moveSilently(sessionId: string, pageId: string, url: string): void
  /** 下一次 bu.click 让网页跳到 url（推送镜像），回执与 main 的 ax.ts 相同，只有新网址。 */
  navigateOnNextClick(url: string): void
}

export function serveFakeBrowserMain(sidecar: Pick<SidecarProcess, 'onMessage' | 'send'>, options: { delayMs?: number } = {}): FakeBrowserMain {
  const calls: SidecarBrowserCall[] = []
  const cancels: number[] = []
  const timeline: string[] = []
  const activity: FakeBrowserMain['activity'][number][] = []
  const hung = new Set<string>()
  let shots = 0
  let clickTarget: string | undefined
  const sessions = new Map<string, { pages: FakePage[]; selected?: string; nextId: number }>()
  const stateOf = (sessionId: string) => {
    let state = sessions.get(sessionId)
    if (!state) sessions.set(sessionId, (state = { pages: [], nextId: 1 }))
    return state
  }
  const push = (sessionId: string) => {
    const state = stateOf(sessionId)
    sidecar.send({
      type: 'browser.pages',
      sessionId,
      pages: state.pages.map((page) => ({ ...page, site: browserSite(page.url) })),
      ...(state.selected ? { selected: state.selected } : {}),
    })
  }
  const answer = (
    call: SidecarBrowserCall,
  ): { ok: true; value: unknown; images?: unknown[]; dialogs?: unknown[] } | { ok: false; error: { code: string; message: string; site?: string | null } } => {
    const state = stateOf(call.sessionId)
    const args = call.args as { url?: string }
    if (call.fn === 'tabs.open') {
      const page = { pageId: String(state.nextId++), url: args.url!, title: `Title of ${args.url}` }
      state.pages.push(page)
      push(call.sessionId)
      return { ok: true, value: { id: page.pageId, url: page.url } }
    }
    const page = state.pages.find((candidate) => candidate.pageId === call.pageId)
    if (!page) return { ok: false, error: { code: 'page-not-found', message: `No page ${call.pageId} in this session.` } }
    const site = browserSite(page.url)
    if (call.expectedSite !== undefined && site !== call.expectedSite)
      return { ok: false, error: { code: 'site-changed', message: `The page is now on ${site}.`, site } }
    if (call.fn === 'page.goto') {
      Object.assign(page, { url: args.url!, title: `Title of ${args.url}` })
      push(call.sessionId)
      return { ok: true, value: { url: page.url } }
    }
    if (call.fn === 'bu.click' && clickTarget !== undefined) {
      Object.assign(page, { url: clickTarget, title: `Title of ${clickTarget}` })
      clickTarget = undefined
      push(call.sessionId)
      return { ok: true, value: `navigated to ${page.url}` }
    }
    // 截图：每次一张可辨认的图片（data 为序号），尺寸固定。
    if (call.fn === 'page.screenshot') {
      shots++
      const image = { data: Buffer.from(`shot ${shots}`).toString('base64'), mimeType: 'image/jpeg', width: 800, height: 600 }
      return { ok: true, value: { width: 800, height: 600 }, images: [image] }
    }
    // page.evaluate：代码里有 confirm 时模拟网页弹出确认框（已被 main 接受），随结果交回。
    if (call.fn === 'page.evaluate') {
      const code = String((call.args as { code?: unknown }).code)
      return {
        ok: true,
        value: `evaluated on ${page.pageId}`,
        ...(code.includes('confirm') ? { dialogs: [{ type: 'confirm', message: 'Delete the draft?' }] } : {}),
      }
    }
    // bu.* 与其余 page.*：页面感知在 main 执行，这里只回一行可辨认的文本。
    if (call.fn.startsWith('page.') && call.fn !== 'page.info' && call.fn !== 'page.cdp') return { ok: true, value: `${call.fn} on ${page.pageId}` }
    if (call.fn.startsWith('bu.')) return { ok: true, value: `${call.fn} on ${page.pageId}` }
    return { ok: true, value: { title: page.title, url: page.url } }
  }

  sidecar.onMessage((message) => {
    if (message.type === 'browser.call.cancel') cancels.push(message.requestId)
    if (message.type === 'browser.activity')
      activity.push({ sessionId: message.sessionId, callId: message.callId, active: message.active, calls: calls.length })
    if (message.type !== 'browser.call') return
    calls.push(message)
    timeline.push(`start ${message.requestId}`)
    if (hung.has(message.fn)) return
    setTimeout(() => {
      timeline.push(`end ${message.requestId}`)
      const result = answer(message)
      sidecar.send(
        result.ok
          ? { type: 'browser.call.result', requestId: message.requestId, ...(result as { ok: true; value: unknown }) }
          : { type: 'browser.call.result', requestId: message.requestId, ok: false, error: result.error as never },
      )
    }, options.delayMs ?? 0)
  })

  return {
    calls,
    cancels,
    activity,
    timeline,
    setPages(sessionId, pages, selected) {
      const state = stateOf(sessionId)
      state.pages = pages.map((page) => ({ ...page }))
      state.selected = selected
      state.nextId = Math.max(state.nextId, ...pages.map((page) => Number(page.pageId) + 1))
      push(sessionId)
    },
    hang: (fn) => void hung.add(fn),
    moveSilently(sessionId, pageId, url) {
      const page = stateOf(sessionId).pages.find((candidate) => candidate.pageId === pageId)
      if (page) page.url = url
    },
    navigateOnNextClick: (url) => void (clickTarget = url),
  }
}
