// Adapted from browser-use-pi (MIT), Copyright (c) 2026 Browser Use contributors.
// 来源：https://github.com/browser-use/browser-use-pi 提交 6a838a9 的 src/ax.ts；许可全文见仓库根目录 THIRD_PARTY_NOTICES.md。
// Coko 的改动：增加 page.clickAt / typeText / pressKey / scroll（与 bu.* 共用动作后的观察）；经 page.ts 的适配层接到网页容器的调试会话，每个网页一个实例；页面里执行的函数改为表达式字符串（主进程不带 DOM 类型，
// 打包也不改写它们）；去掉 REPL 专用的打印与提示、上传说明与隐藏的文件输入框、对话框处理（主进程认领时附着的 handleDialogs 负责）；
// 状态的长度上限由调用方给出；目标不可操作时返回 [skipped] 回执而不是抛错；密码框拒绝输入；id 已失效时抛错并提示重新读取状态；
// 主机名与顶层网页不同的 iframe 只写一行 [iframe <主机名>]，不读其内容。
import { setTimeout as delay } from 'node:timers/promises'
import { browserSite } from '@coko/protocol'
import type { DebugSession } from '../debug-session.ts'
import { perceptionPage, type PerceptionPage } from './page.ts'

/** 可访问性节点（CDP Accessibility.AXNode 中用到的字段）。 */
interface AX {
  nodeId: string
  ignored?: boolean
  role?: { value?: unknown }
  name?: { value?: unknown }
  value?: { value?: unknown }
  properties?: { name: string; value: { value?: unknown } }[]
  childIds?: string[]
  parentId?: string
  backendDOMNodeId?: number
}
interface Probe {
  idle: number
  ready: string
  url: string
  title: string
  n: number
  doc: number
}

/** bu.type / page.typeText 的目标是密码框时给模型的提示。 */
export const PASSWORD_FIELD_TEXT = 'This field is a password input. Ask the user to type it in the browser panel.'

/** 交给执行端按错误码报告的失败：密码框、已失效的 id。 */
export class PerceptionError extends Error {
  readonly code: 'password-field' | 'invalid-argument'
  constructor(code: 'password-field' | 'invalid-argument', message: string) {
    super(message)
    this.code = code
  }
}

const CONTROLS = new Set(
  'button link textbox searchbox combobox listbox option checkbox radio switch slider spinbutton tab menuitem menuitemcheckbox menuitemradio treeitem'.split(
    ' ',
  ),
)
/** Text inside these is one line; text across them is not joined. */
const BLOCKS = new Set(['paragraph', 'listitem', 'row', 'LabelText'])
const NATIVE_INPUTS = new Set(['Date', 'DateTime', 'InputTime'])
/**
 * Text as the page shows it: runs of the whitespace HTML collapses become one space. Non-breaking spaces (U+00A0,
 * U+202F) inside the text stay, as exact-string answers need them; at the ends they go, so an '&nbsp;' spacer is no text.
 */
const norm = (s: unknown) =>
  String(s ?? '')
    .replace(/[ \t\n\r\f﻿]+/g, ' ')
    .trim()
/** For matching only, never printed: every whitespace run one space, lowercased, as visibleText folds the page. */
const fold = (s: string) => s.replace(/[\s﻿]+/g, ' ').toLowerCase()
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s)
const prop = (n: AX, name: string) => n.properties?.find((p) => p.name === name)?.value.value
const isContextLoss = (e: unknown) =>
  /Execution context was destroyed|Cannot find context|Cannot find default execution context|Inspected target navigated|Target closed|No frame/.test(
    String(e instanceof Error ? e.message : e),
  )
/** 可操作性校验的失败原因（POINT_JS、KIND_JS 与遮挡）：不执行动作，回执说明原因。 */
const UNACTIONABLE = /^(Target |File input)/

/**
 * 当前焦点所在 input 的 type（穿过 shadow root 与同源 iframe）；焦点在读不到内部的 iframe（跨源）上时为 'frame'，不在 input 上时为空串。
 * 网页容器也在获得焦点的框架里执行它（surface.ts）。
 */
export const FOCUSED_TYPE_JS = `(() => {
  let focusedField = document.activeElement;
  for (;;) {
    const inner = focusedField?.shadowRoot?.activeElement ?? focusedField?.contentDocument?.activeElement;
    if (!inner) break;
    focusedField = inner;
  }
  if (focusedField?.tagName === 'INPUT') return String(focusedField.type).toLowerCase();
  return focusedField?.tagName === 'IFRAME' || focusedField?.tagName === 'FRAME' ? 'frame' : '';
})()`

export type KeyModifier = 'Alt' | 'Control' | 'Meta' | 'Shift'
/** CDP Input.dispatchKeyEvent 的 modifiers 位。 */
export const MODIFIER_BITS: Record<KeyModifier, number> = { Alt: 1, Control: 2, Meta: 4, Shift: 8 }
/** page.pressKey 支持的具名键：code、Windows 虚拟键码与按下时插入的字符。 */
const NAMED_KEYS: Record<string, [code: string, keyCode: number, text?: string]> = {
  Enter: ['Enter', 13, '\r'],
  Tab: ['Tab', 9],
  Backspace: ['Backspace', 8],
  Delete: ['Delete', 46],
  Escape: ['Escape', 27],
  ArrowLeft: ['ArrowLeft', 37],
  ArrowUp: ['ArrowUp', 38],
  ArrowRight: ['ArrowRight', 39],
  ArrowDown: ['ArrowDown', 40],
  Home: ['Home', 36],
  End: ['End', 35],
  PageUp: ['PageUp', 33],
  PageDown: ['PageDown', 34],
  ' ': ['Space', 32, ' '],
}
export const KEY_NAMES = Object.keys(NAMED_KEYS).filter((name) => name !== ' ')

/** 键名到按键事件的字段；不支持的名字返回 undefined。 */
export function keyDefinition(key: string): { code: string; keyCode: number; text?: string } | undefined {
  const named = NAMED_KEYS[key]
  if (named) return { code: named[0], keyCode: named[1], ...(named[2] === undefined ? {} : { text: named[2] }) }
  const upper = key.toUpperCase()
  if (/^[a-z]$/i.test(key)) return { code: `Key${upper}`, keyCode: upper.charCodeAt(0), text: key }
  if (/^[0-9]$/.test(key)) return { code: `Digit${key}`, keyCode: key.charCodeAt(0), text: key }
  return [...key].length === 1 ? { code: '', keyCode: 0, text: key } : undefined
}

/** Scroll-into-view check and the center point of a target, in top-level viewport coordinates. */
const POINT_JS = `function(editableCover) {
        const e = this.nodeType === Node.ELEMENT_NODE ? this : this.parentElement;
        if (!e || !e.isConnected) throw Error('Target detached');
        if (e.matches(':disabled') || e.closest('[inert]')) throw Error('Target disabled');
        if (e.matches('input[type=file]')) throw Error("File input: the built-in browser can't choose files");
        if (!e.checkVisibility({checkOpacity:true, checkVisibilityCSS:true})) throw Error('Target hidden');
        const r = e.getBoundingClientRect(), x = r.x + r.width/2, y = r.y + r.height/2;
        if (!r.width || !r.height || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) throw Error('Target outside viewport');
        const hit = e.getRootNode().elementFromPoint(x, y);
        const textField = (n) => n && (['INPUT','TEXTAREA'].includes(n.tagName) || n.isContentEditable);
        const covered = !e.contains(hit) && !(hit && hit.contains(e) && getComputedStyle(hit).pointerEvents !== 'none' && hit.tagName === 'LABEL') && !(editableCover && textField(e) && textField(hit));
        // Inside same-origin iframes, add each frame's content-box offset to get top-level viewport coordinates.
        let px = x, py = y;
        for (let w = e.ownerDocument.defaultView; w && w.frameElement; w = w.parent) {
          const f = w.frameElement, fr = f.getBoundingClientRect(), cs = getComputedStyle(f);
          px += fr.x + f.clientLeft + parseFloat(cs.paddingLeft);
          py += fr.y + f.clientTop + parseFloat(cs.paddingTop);
        }
        return {x: px, y: py, covered};
      }`
const CENTER_JS = `function(){const e=this.nodeType===1?this:this.parentElement;e.scrollIntoView({block:'center',inline:'center',behavior:'instant'});}`
/**
 * Runs before every type branch: native selects and date inputs are set directly, so they never reach POINT_JS's
 * checks. CSS-hidden only (no opacity check): styled widgets often keep an opacity-0 native select.
 */
const KIND_JS = `function(){const e=this.nodeType===1?this:this.parentElement;if(!e||!e.isConnected)throw Error('Target detached');if(e.matches(':disabled')||e.closest('[inert]'))throw Error('Target disabled');if(!e.checkVisibility({checkVisibilityCSS:true}))throw Error('Target hidden');return {tag:e.tagName,type:e.type||''};}`
/** Comboboxes often move focus to their own overlay input on click: 'moved'. Password fields are checked separately, wherever the focus went. */
const MOVED_JS = `function(){const e=this.nodeType===1?this:this.parentElement;let a=document.activeElement;while(a&&a.shadowRoot&&a.shadowRoot.activeElement)a=a.shadowRoot.activeElement;const m=!!a&&a!==e&&!e.contains(a)&&(['INPUT','TEXTAREA'].includes(a.tagName)||a.isContentEditable);return m?'moved':'';}`

/**
 * URL, title, document identity, a counter of DOM mutations (style aside) and form input/change events. Same-origin
 * iframes (any depth) count as the page. A frame document not seen yet (a frame navigated) is a change too.
 * Cross-origin frames cannot be watched from here.
 */
const PROBE_JS = `(() => {
  const w = window;
  const watch = (win, counted) => {
    const doc = win.document;
    if (doc.__buWatched) return;
    doc.__buWatched = true;
    if (counted) { w.__buLast = performance.now(); w.__buN++; }
    // A style change counts only as the first on its element in 200 ms: a menu shown via style.display is a change, an animation loop goes quiet.
    const styled = new WeakMap();
    new MutationObserver((records) => {
      const now = performance.now();
      let real = false;
      for (const r of records) {
        // Writing an attribute's current value changes nothing.
        if (r.attributeName && r.oldValue === r.target.getAttributeNS(r.attributeNamespace, r.attributeName)) continue;
        if (r.attributeName !== 'style') real = true;
        else if (now - (styled.get(r.target) ?? -1e9) > 200) real = true;
        if (r.attributeName === 'style') styled.set(r.target, now);
      }
      if (real) { w.__buLast = now; w.__buN++; }
    }).observe(doc, { subtree: true, childList: true, attributes: true, attributeOldValue: true, characterData: true });
    for (const type of ['input', 'change']) win.addEventListener(type, () => w.__buN++, true);
  };
  const first = !w.__buObs;
  if (first) {
    w.__buObs = true;
    w.__buLast = performance.now();
    w.__buN = 0;
    w.__buDoc = Math.random();
    watch(window, false);
  }
  const frames = (win) => {
    for (let i = 0; i < win.frames.length; i++) {
      let f;
      try {
        f = win.frames[i];
        if (!f.document) continue;
      } catch {
        continue; // cross-origin
      }
      watch(f, !first);
      frames(f);
    }
  };
  frames(window);
  return { idle: performance.now() - w.__buLast, ready: document.readyState, url: location.href, title: document.title, n: w.__buN, doc: w.__buDoc };
})()`

/**
 * Text actually shown, lowercased with whitespace collapsed. The AX tree keeps opacity:0 text (pre-rendered
 * success banners), which agents then report as success; checkVisibility with checkOpacity drops it.
 */
const VISIBLE_TEXT_JS = `(() => {
  const out = [];
  const shown = new Map();
  const roots = [document];
  for (let i = 0; i < roots.length; i++) {
    const walk = document.createTreeWalker(roots[i], NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
    for (let n = walk.nextNode(); n; n = walk.nextNode()) {
      if (n.nodeType === Node.ELEMENT_NODE) {
        if (n.shadowRoot) roots.push(n.shadowRoot);
        if (n.contentDocument) roots.push(n.contentDocument); // same-origin iframe
        continue;
      }
      let e = n.parentElement;
      if (!e || !n.textContent?.trim()) continue;
      // display:contents has no box, so checkVisibility is false; its text shows through the nearest boxed ancestor.
      while (e.parentElement && getComputedStyle(e).display === 'contents') e = e.parentElement;
      if (!shown.has(e)) shown.set(e, e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }));
      if (shown.get(e)) out.push(n.textContent);
    }
  }
  return out.join(' ').replace(/\\s+/g, ' ').toLowerCase();
})()`

/** State print and id-based actions on Chrome's accessibility tree, for one page. */
export class PagePerception {
  private readonly page: PerceptionPage
  /** In-flight requests of the page, from CDP Network events. */
  private readonly inflight = new Map<string, number>()
  private lastNet = 0
  /**
   * The net error of the last failed document load (a 401 Basic Auth challenge, DNS, TLS): Chrome then shows
   * chrome-error://chromewebdata/, often with an empty accessibility tree that says nothing about why.
   */
  private navError: string | undefined
  /** Role and name of every id in the last print: marks new ids and names targets in action lines. */
  private last = new Map<number, { role: string; name: string }>()
  /** Set by every action: a look right after it continues that action's quiet window. */
  private acted = false
  /** When the last action's settle began, 0 after a failed action. */
  private actedAt = 0

  /** 焦点所在 input 的 type：缺省在主框架里求值。 */
  private readonly focusedType: () => Promise<string>
  /** 主机名与顶层网页不同的 iframe 的主机名；缺省取自调试会话的框架树。 */
  private readonly otherFrames: (() => Promise<string[]>) | undefined

  /**
   * frames 由能看到网页全部框架的调用方传入（网页容器）：跨进程的 iframe 不在调试会话的框架树里。focusedType 同理，读真正获得焦点的框架
   * （含跨站 iframe）。
   */
  constructor(debug: DebugSession, options: { focusedType?: () => Promise<string>; otherFrames?: () => Promise<string[]> } = {}) {
    this.page = perceptionPage(debug)
    this.focusedType = options.focusedType ?? (() => this.page.evaluate<string>(FOCUSED_TYPE_JS))
    this.otherFrames = options.otherFrames
    debug.onEvent((method, raw) => {
      if (!method.startsWith('Network.')) return
      const params = raw as { requestId: string; type?: string; errorText?: string }
      if (params.type === 'Document') {
        if (method === 'Network.requestWillBeSent') this.navError = undefined
        else if (method === 'Network.loadingFailed' && params.errorText) this.navError = String(params.errorText)
      }
      if (method === 'Network.requestWillBeSent') {
        if (!['WebSocket', 'EventSource', 'Media', 'Ping', 'Manifest'].includes(params.type ?? '')) this.inflight.set(params.requestId, Date.now())
      } else if (method === 'Network.loadingFinished' || method === 'Network.loadingFailed') this.inflight.delete(params.requestId)
      else return
      this.lastNet = Date.now()
    })
  }

  /** Network 域在调试会话重新附着后要再次启用；重复启用没有副作用。 */
  private trackNetwork() {
    return this.page.cdp('Network.enable', {}).catch(() => {})
  }

  private probe() {
    return this.page.evaluate<Probe>(PROBE_JS)
  }

  /**
   * Event-based wait, never a fixed sleep: document parsed, no fresh in-flight requests
   * (older than 1.5 s are treated as long-poll/analytics), and no DOM mutation for quietMs. Bounded by capMs.
   */
  private async settle(options: { capMs?: number; quietMs?: number; since?: number } = {}) {
    const cap = options.capMs ?? 800
    const quiet = options.quietMs ?? 80
    const start = Date.now()
    await this.trackNetwork()
    let limit = cap
    let pending = 0
    let probe: Probe | undefined
    const inflight = () => [...this.inflight.values()].filter((t) => Date.now() - t < 1500).length
    const netBusy = () => (pending = inflight()) > 0 || Date.now() - this.lastNet < quiet
    while (Date.now() - start < limit) {
      try {
        probe = await this.probe()
        if (probe.ready === 'loading') limit = Math.max(cap, 3000) // navigations need longer than in-page updates
        probe.idle = Math.min(probe.idle, Date.now() - (options.since || start)) // quiet must be observed after this action began
        if (probe.ready !== 'loading' && probe.idle >= quiet && !netBusy()) return { why: 'quiet', pending, ms: Date.now() - start, probe }
      } catch (error) {
        // Navigation in progress: wait for the new document. Anything else ends the wait, never the action.
        if (!isContextLoss(error)) return { why: 'error', pending, ms: Date.now() - start }
        probe = undefined
      }
      // Probe again once the DOM can have been quiet for quietMs; wait out in-flight requests here, not in the page.
      await delay(probe && probe.ready !== 'loading' ? Math.max(20, quiet - probe.idle) : 40)
      while (probe && probe.idle >= quiet && netBusy() && Date.now() - start < limit) await delay(20)
    }
    return { why: 'cap', pending: inflight(), ms: Date.now() - start }
  }

  private visibleText() {
    return this.page.evaluate<string>(VISIBLE_TEXT_JS)
  }

  /**
   * AX trees of the main frame and of every child frame on the top page's host name (other processes fail and are skipped). A frame
   * on another host name (another site by the site rules) is not read at all: it is listed as `other`, and the frames inside it are skipped.
   * Frames without a host name of their own (about:blank, srcdoc, data:) hold what their page wrote and count as the page's. With
   * otherFrames given, the `other` entries come from it (frames in other processes are missing from the debug session's frame tree).
   */
  private async capture() {
    for (let i = 0; ; i++) {
      try {
        const [{ nodes }, { frameTree }] = await Promise.all([this.page.cdp('Accessibility.getFullAXTree'), this.page.cdp('Page.getFrameTree')])
        type Tree = { frame: { url: string; id: string }; childFrames?: Tree[] }
        const top = browserSite((frameTree as Tree).frame.url)
        const children: { url: string; id: string; other?: string }[] = []
        const walk = (tree: Tree) =>
          tree.childFrames?.forEach((child) => {
            const site = browserSite(child.frame.url)
            if (site !== null && site !== top) return void children.push({ url: child.frame.url, id: child.frame.id, other: site })
            children.push({ url: child.frame.url, id: child.frame.id })
            walk(child)
          })
        walk(frameTree)
        if (this.otherFrames) {
          const local = children.filter((child) => child.other === undefined)
          const hosts = await this.otherFrames()
          children.splice(0, children.length, ...local, ...hosts.map((host) => ({ url: '', id: '', other: host })))
        }
        const frames = await Promise.all(
          children.map(({ url, id, other }) =>
            other !== undefined
              ? { url, nodes: [] as AX[], other }
              : this.page.cdp('Accessibility.getFullAXTree', { frameId: id }).then(
                  (r) => ({ url, nodes: r.nodes as AX[] }),
                  () => ({ url, nodes: [] as AX[] }),
                ),
          ),
        )
        return [{ url: '', nodes: nodes as AX[] }, ...frames] as { url: string; nodes: AX[]; other?: string }[]
      } catch (error) {
        if (i >= 20 || !isContextLoss(error)) throw error
        await delay(50)
      }
    }
  }

  /** The page as one list in page order; over max characters, keeps the top and the last fifth. */
  async state(max: number): Promise<string> {
    // A look right after an action continues that action's quiet window instead of starting a new one.
    const since = this.acted ? this.actedAt : 0
    this.acted = false
    const settled = await this.settle({ capMs: 3000, since })
    const [frames, info, visible] = await Promise.all([this.capture(), settled.probe ?? this.page.info(), this.visibleText().catch(() => undefined)])
    const previous = this.last
    this.last = new Map()
    const lines: string[] = []
    const text: string[] = []
    const flush = () => text.length && lines.push(text.splice(0).join(' '))
    for (const frame of frames) {
      if (frame.other !== undefined) {
        flush()
        lines.push(`[iframe ${frame.other}]`)
        continue
      }
      const byId = new Map(frame.nodes.map((n) => [n.nodeId, n]))
      const start = lines.length
      const walk = (n: AX | undefined, inside: string): void => {
        if (!n) return
        const role = String(n.role?.value ?? '')
        const name = norm(n.name?.value)
        const kids = () => n.childIds?.forEach((c) => walk(byId.get(c), inside))
        if (n.ignored) return kids()
        if (role === 'StaticText') {
          const t = fold(name)
          if (t && !inside.includes(t) && (visible === undefined || visible.includes(t))) text.push(name)
          return
        }
        if (role === 'heading' && name) {
          flush()
          lines.push(`## ${name}`)
          inside = fold(name)
          return kids()
        }
        const id = n.backendDOMNodeId
        // Focusable wrappers (tabindex=-1 dialogs, <main>) are only controls if they carry a name, value or editing.
        const focusable = prop(n, 'focusable') && role !== 'RootWebArea' && (name || n.value?.value || prop(n, 'editable'))
        if (!id || !(CONTROLS.has(role) || focusable)) {
          if (!BLOCKS.has(role)) return kids()
          flush()
          kids()
          flush()
          return
        }
        flush()
        if (lines.at(-1)?.toLowerCase() === name.toLowerCase()) lines.pop() // its label, printed as its name
        const value = norm(n.value?.value)
        const states = [
          prop(n, 'checked') === undefined ? '' : prop(n, 'checked') === 'false' ? 'unchecked' : 'checked',
          prop(n, 'expanded') === undefined ? '' : prop(n, 'expanded') ? 'expanded' : 'collapsed',
          prop(n, 'selected') ? 'selected' : '',
          // Chrome flags aria-disabled too, but only native disabled stops input: those are never focusable.
          prop(n, 'disabled') && !prop(n, 'focusable') ? 'disabled' : '',
          prop(n, 'focused') ? 'focused' : '',
        ].filter(Boolean)
        // A native <select> keeps its options in a popup child: summarize them instead of listing each.
        const popup = n.childIds?.map((c) => byId.get(c)).find((c) => c?.role?.value === 'MenuListPopup')
        const options: string[] = []
        const collect = (c?: AX): unknown =>
          c?.role?.value === 'option' ? options.push(norm(c.name?.value)) : c?.childIds?.forEach((k) => collect(byId.get(k)))
        collect(popup)
        const shown = popup ? 'select' : role === 'button' && value ? 'file' : role === 'generic' && prop(n, 'editable') ? 'textbox' : role
        this.last.set(id, { role: shown, name })
        lines.push(
          `${previous.size && !previous.has(id) ? '*' : ''}[${id}] ${shown}${name ? ` "${clip(name, 150)}"` : ''}${value ? ` = ${JSON.stringify(clip(value, 100))}` : ''}${states.length ? ` ${states.join(' ')}` : ''}${options.length ? `  options: ${options.slice(0, 5).join(' | ')}${options.length > 5 ? ` | … ${options.length - 5} more` : ''}` : ''}`,
        )
        if (popup || NATIVE_INPUTS.has(role)) return // their children are the browser's own widget parts
        // Only what the line showed counts as said: a card link's text past the clipped name still prints.
        inside = fold(`${inside} ${clip(name, 150)} ${value}`)
        kids()
        flush()
      }
      walk(frame.nodes[0], '')
      flush()
      if (frame.url && lines.length > start) lines.splice(start, 0, `--- frame ${frame.url} ---`)
    }
    const header = `[state] ${info.title} | ${info.url}${settled.pending ? ` | loading: ${settled.pending}` : ''}`
    const fit = (from: string[], budget: number) => {
      let size = 0
      const n = from.findIndex((l) => (size += l.length + 1) > budget)
      return n < 0 ? from.length : n
    }
    const failed = this.failedLoad(info.url)
    let body = lines.length
      ? lines
      : [
          failed
            ? `(the page did not load: ${failed})`
            : '(nothing in the accessibility tree: the page is blank, or a popup, often in a cross-origin iframe, hides it; take page.screenshot() to see it)',
        ]
    // Over max, keep the top and the last fifth: a dialog's Done/Submit is usually its last line.
    if (fit(lines, max) < lines.length) {
      const head = fit(lines, max * 0.8)
      const tail = fit(lines.toReversed(), max * 0.2)
      body = [
        ...lines.slice(0, head),
        `... ${lines.length - head - tail} lines cut here (bu.state(50000) or page.evaluate)`,
        ...lines.slice(lines.length - tail),
      ]
    }
    return `${header}\n${body.join('\n')}\n[/state]`
  }

  private async onNode<T>(id: number, fn: string, argument?: unknown): Promise<T> {
    // 跳转或元素删除后，旧文档的 id 解析不到节点。
    const resolved = await this.page.cdp('DOM.resolveNode', { backendNodeId: id }).catch(() => undefined)
    const objectId = resolved?.object?.objectId as string | undefined
    if (!objectId) throw new PerceptionError('invalid-argument', `Element [${id}] is no longer on the page. Call bu.state() again.`)
    try {
      const response = await this.page.cdp('Runtime.callFunctionOn', {
        objectId,
        functionDeclaration: fn,
        arguments: [{ value: argument }],
        returnByValue: true,
        awaitPromise: true,
      })
      if (response.exceptionDetails)
        throw new Error(
          String(response.exceptionDetails.exception?.description ?? 'Node operation failed.')
            .split('\n    at ')[0]!
            .replace(/^Error: /, ''),
        )
      return response.result.value as T
    } finally {
      await this.page.cdp('Runtime.releaseObject', { objectId }).catch(() => {})
    }
  }

  /** The net error behind Chrome's error page at url; undefined for any other page or when unknown. */
  private failedLoad(url: unknown) {
    return String(url).startsWith('chrome-error:') ? this.navError : undefined
  }

  private describe(id: number) {
    const n = this.last.get(id)
    return n ? `[${id}] ${n.role}${n.name ? ` "${clip(n.name, 60)}"` : ''}` : `[${id}]`
  }

  /** Scroll into view and return a clickable, unobstructed center point, or throw a precise reason. */
  private async point(id: number, editableCover = false) {
    await this.page.cdp('DOM.scrollIntoViewIfNeeded', { backendNodeId: id }).catch(() => {})
    type Point = { x: number; y: number; covered: boolean }
    let p = await this.onNode<Point>(id, POINT_JS, editableCover)
    if (!p.covered) return p
    // A fixed header or footer over a target near the viewport edge: the target counts as visible, so
    // scrollIntoViewIfNeeded leaves it there. Centered, it is usually clear.
    try {
      await this.onNode(id, CENTER_JS)
      p = await this.onNode<Point>(id, POINT_JS, editableCover)
    } catch {
      /* 居中失败时按第一次的结果报告遮挡。 */
    }
    if (!p.covered) return p
    const hit = await this.page.cdp('DOM.getNodeForLocation', { x: Math.round(p.x), y: Math.round(p.y) }).catch(() => undefined)
    const tree = hit ? await this.page.cdp('Accessibility.getPartialAXTree', { backendNodeId: hit.backendNodeId }).catch(() => undefined) : undefined
    // The node under the point and its ancestors: name the nearest one with a name or a dialog role.
    const nodes = (tree?.nodes ?? []) as AX[]
    const byId = new Map(nodes.map((n) => [n.nodeId, n]))
    const top = nodes.find((a) => a.backendDOMNodeId === hit?.backendNodeId)
    let n = top
    while (n && n.role?.value !== 'RootWebArea' && (n.ignored || !(norm(n.name?.value) || /dialog/.test(String(n.role?.value)))))
      n = n.parentId ? byId.get(n.parentId) : undefined
    // A nameless overlay: name it by its own text instead of the page it sits on.
    const text = (x?: AX) => norm(x?.name?.value) || norm(x?.childIds?.map((c) => byId.get(c)).find((c) => c?.role?.value === 'StaticText')?.name?.value)
    if (!n || n.role?.value === 'RootWebArea') n = top
    throw new Error(
      `Target covered by ${n ? `[${n.backendDOMNodeId}] ${String(n.role?.value)} "${clip(text(n), 60)}"` : hit ? `[${hit.backendNodeId}]` : 'another element'}; nothing was clicked`,
    )
  }

  /** Runs one action on id and returns one line: navigated to <url> / page changed / no change, or why it was skipped. */
  private async act(op: string, id: number, body: () => Promise<string>) {
    try {
      return await this.observe(`${op} ${this.describe(id)}`, body)
    } catch (error) {
      if (error instanceof PerceptionError) throw error
      const message = error instanceof Error ? error.message : String(error)
      if (UNACTIONABLE.test(message)) return `[skipped] ${op} ${this.describe(id)}: ${message}`
      throw new Error(`${op} ${this.describe(id)} failed: ${message}`)
    }
  }

  /** 执行一个动作并观察页面之后的变化：`[ok] <label><body 的补充> -> <变化>`。bu.* 与 page.clickAt 等共用。 */
  private async observe(label: string, body: () => Promise<string | void>) {
    this.acted = true
    this.actedAt = 0
    await this.trackNetwork()
    const before = await this.probe().catch(() => undefined)
    const detail = (await body()) ?? ''
    this.actedAt = Date.now()
    const settled = await this.settle()
    return `[ok] ${label}${detail} -> ${await this.change(before, settled.probe)}`
  }

  private async change(before: Probe | undefined, after?: Probe) {
    after ??= await this.probe().catch(() => undefined)
    if (!before || !after) return 'page changed'
    // 跳转只报新网址，不带新页面的内容（新页面可能在未被允许的站点上）。
    if (after.doc !== before.doc || after.url !== before.url) {
      const failed = this.failedLoad(after.url)
      return `navigated to ${after.url}${failed ? ` (${failed})` : ''}`
    }
    return after.n !== before.n ? 'page changed' : 'no change'
  }

  async click(id: number): Promise<string> {
    return this.act('click', id, async () => {
      const p = await this.point(id)
      await this.page.clickAt(p.x, p.y)
      return ''
    })
  }

  async type(id: number, text: string, options: { enter?: boolean } = {}): Promise<string> {
    return this.act('type', id, async () => {
      const kind = await this.onNode<{ tag: string; type: string }>(id, KIND_JS)
      // 高层输入函数不往密码框里输入：在任何输入事件之前拒绝。
      if (kind.tag === 'INPUT' && kind.type === 'password') throw new PerceptionError('password-field', PASSWORD_FIELD_TEXT)
      if (kind.tag === 'SELECT') {
        const label = await this.onNode<string>(
          id,
          `function(want){
            const n = s => String(s).replace(/\\s+/g,' ').trim().toLowerCase(), opts = [...this.options].filter(o => !o.disabled);
            const pre = opts.filter(o => n(o.label).startsWith(n(want)));
            const o = opts.find(o => n(o.label) === n(want) || n(o.value) === n(want)) ?? (pre.length === 1 ? pre[0] : undefined);
            if (!o) throw Error((pre.length > 1 ? 'several options start with ' : 'no option ') + JSON.stringify(want) + '. Options: ' + (pre.length > 1 ? pre : opts).slice(0, 40).map(o => o.label).join(' | '));
            this.value = o.value;
            this.dispatchEvent(new Event('input',{bubbles:true})); this.dispatchEvent(new Event('change',{bubbles:true}));
            return o.label;
          }`,
          text,
        )
        return ` = ${JSON.stringify(label)}`
      }
      if (kind.tag === 'INPUT' && ['date', 'time', 'datetime-local', 'month', 'week'].includes(kind.type)) {
        await this.onNode(
          id,
          `function(v){const s=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set,old=this.value;s.call(this,v);if(this.value!==v){s.call(this,old);throw Error('Invalid native date/time value; use its ISO format');}this.dispatchEvent(new Event('input',{bubbles:true}));this.dispatchEvent(new Event('change',{bubbles:true}));}`,
          text,
        )
        return ` = ${JSON.stringify(text)}`
      }
      // 窗口不在前台时只有 CDP 鼠标点击能让后续的文本插入生效（实测）。
      const p = await this.point(id, true)
      await this.page.clickAt(p.x, p.y)
      // 点击后焦点可能落进目标内部的密码框、组件自己的覆盖输入框或 iframe 里：按真正获得焦点的输入框判断。
      if ((await this.focusedType()) === 'password') throw new PerceptionError('password-field', PASSWORD_FIELD_TEXT)
      const moved = (await this.onNode<string>(id, MOVED_JS).catch(() => '')) === 'moved'
      if (!moved) await this.page.cdp('DOM.focus', { backendNodeId: id }).catch(() => {})
      const a = { key: 'a', code: 'KeyA', windowsVirtualKeyCode: 65, modifiers: 2 }
      await this.page.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...a, commands: ['selectAll'] })
      await this.page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...a })
      if (text === '') await this.key('Backspace', 8)
      else {
        // Datepickers and autocompletes react to key events, which insertText never sends: type the last character as a key.
        const chars = [...text]
        const last = chars.pop()!
        if (chars.length) await this.page.cdp('Input.insertText', { text: chars.join('') })
        await this.page.cdp('Input.dispatchKeyEvent', { type: 'keyDown', key: last, text: last })
        await this.page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: last })
      }
      const actual = await (
        moved
          ? this.page.evaluate<string>(
              `(() => { let a = document.activeElement; while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement; return a ? (a.isContentEditable ? a.innerText : (a.value ?? '')) : '' })()`,
            )
          : this.onNode<string>(id, `function(){const e=this.nodeType===1?this:this.parentElement;return e.isContentEditable?e.innerText:(e.value??'');}`)
      ).catch(() => undefined)
      if (options.enter) await this.key('Enter', 13, '\r')
      return ` = ${JSON.stringify(clip(text, 60))}${moved ? ' (into the focused overlay input)' : ''}${actual !== undefined && actual !== text ? ` (field now shows ${JSON.stringify(clip(actual, 60))})` : ''}${options.enter ? ' +Enter' : ''}`
    })
  }

  /** page.clickAt：按视口坐标点击（CSS 像素）。 */
  clickAt(x: number, y: number): Promise<string> {
    return this.observe(`clickAt (${x}, ${y})`, () => this.page.clickAt(x, y))
  }

  /** page.typeText：向当前焦点插入文本；焦点在密码框时不执行（焦点在哪个框架里由 focusedType 判断）。 */
  async typeText(text: string): Promise<string> {
    if ((await this.focusedType()) === 'password') throw new PerceptionError('password-field', PASSWORD_FIELD_TEXT)
    return this.observe(`typeText ${JSON.stringify(clip(text, 60))}`, async () => void (await this.page.cdp('Input.insertText', { text })))
  }

  /** page.pressKey：按一次键（KeyboardEvent.key 的名字或单个字符），可带修饰键；修饰键含 Control / Meta / Alt 时不插入字符。 */
  pressKey(key: string, modifiers: readonly KeyModifier[]): Promise<string> {
    const definition = keyDefinition(key)
    if (!definition) throw new PerceptionError('invalid-argument', `pressKey: unsupported key ${JSON.stringify(key)}`)
    const { code, keyCode, text } = definition
    const mask = modifiers.reduce((sum, name) => sum | MODIFIER_BITS[name], 0)
    const typed = text !== undefined && (mask & ~MODIFIER_BITS.Shift) === 0 ? text : undefined
    const k = { key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers: mask }
    return this.observe(`pressKey ${[...modifiers, key].join('+')}`, async () => {
      await this.page.cdp(
        'Input.dispatchKeyEvent',
        typed === undefined ? { type: 'rawKeyDown', ...k } : { type: 'keyDown', ...k, text: typed, unmodifiedText: typed },
      )
      await this.page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k })
    })
  }

  /** page.scroll：在视口坐标 (x, y) 处滚动鼠标滚轮（CSS 像素，dy 向下为正）。 */
  scroll(x: number, y: number, dy: number, dx: number): Promise<string> {
    return this.observe(`scroll (${x}, ${y}) by dx=${dx}, dy=${dy}`, async () => {
      await this.page.cdp('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: dx, deltaY: dy })
    })
  }

  private async key(key: string, keyCode: number, text?: string) {
    const k = { key, code: key, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode }
    await this.page.cdp('Input.dispatchKeyEvent', { type: 'rawKeyDown', ...k })
    if (text) await this.page.cdp('Input.dispatchKeyEvent', { type: 'char', ...k, text, unmodifiedText: text })
    await this.page.cdp('Input.dispatchKeyEvent', { type: 'keyUp', ...k })
  }
}
