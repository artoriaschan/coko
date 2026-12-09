// 假调试会话（DebugSession 接口的替身）：实现 DebugSession，按 CDP 方法应答页面感知用到的命令，记录发出的命令。网页由可访问性树、可见文本与
// 每个元素的可操作性描述组成；点击或输入之后按 effect 模拟跳转、DOM 变化或没有变化。用例形状参照 browser-use-pi 的 test/ax-state.test.mjs。
import type { DebugSession } from '../debug-session.ts'

export interface FakeAXNode {
  nodeId: string
  ignored?: boolean
  role?: { value: string }
  name?: { value: string }
  value?: { value: string }
  properties?: { name: string; value: { value: unknown } }[]
  childIds?: string[]
  parentId?: string
  backendDOMNodeId?: number
}

/** 一个元素在页面里的样子：可操作性校验抛出的原因、遮挡、标签名与类型、当前值。 */
export interface FakeElement {
  /** 可操作性校验（POINT_JS / KIND_JS）抛出的原因，如 'Target disabled'。 */
  fails?: string
  /** 被遮挡：中心点下是这个 backendNodeId 的元素。 */
  coveredBy?: number
  tag?: string
  type?: string
  value?: string
}

export type FakeEffect = 'navigate' | 'mutate' | 'none'

/** 子框架：网址、可访问性树与它里面嵌套的框架。 */
export interface FakeFrame {
  id: string
  url: string
  nodes: FakeAXNode[]
  children?: FakeFrame[]
}

/** 可访问性节点的简写：id 为 nodeId，backend 为 backendDOMNodeId。 */
export const axNode = (id: number, role: string, name: string, extra: Partial<FakeAXNode> = {}): FakeAXNode => ({
  nodeId: String(id),
  ignored: false,
  role: { value: role },
  name: { value: name },
  ...extra,
})
export const axProps = (...pairs: [string, unknown][]) => ({ properties: pairs.map(([name, value]) => ({ name, value: { value } })) })

export function createFakeDebugSession(page: {
  url?: string
  title?: string
  nodes: FakeAXNode[]
  /** 页面可见的文本（小写、空白合并），对应 visibleText。 */
  visible?: string
  elements?: Record<number, FakeElement>
  /** 子框架：网址与其可访问性树。 */
  frames?: FakeFrame[]
  /** 已不在页面上的 backendNodeId：DOM.resolveNode 失败。 */
  gone?: number[]
  /** 遮挡者的可访问性树（Accessibility.getPartialAXTree 的应答）。 */
  coverNodes?: FakeAXNode[]
  /** 点击（mouseReleased）或输入结束（keyUp）后页面的反应。 */
  effect?: FakeEffect
  /** effect 为 navigate 时的新网址。 */
  navigateTo?: string
  /** 焦点所在输入框的 type（page.typeText 的密码框判断）；省略时焦点在普通文本框。 */
  focused?: string
  /** 其余 Runtime.evaluate（page.evaluate、page.waitFor）的应答；省略时返回 undefined。 */
  evaluate?: (params: Record<string, unknown>) => unknown
}) {
  let url = page.url ?? 'https://a.test/'
  let doc = 1
  let mutations = 0
  const sent: { method: string; params?: Record<string, unknown> }[] = []
  const listeners = new Set<(method: string, params: unknown) => void>()
  const react = () => {
    if (page.effect === 'navigate') {
      url = page.navigateTo ?? 'https://a.test/next'
      doc++
    } else if (page.effect === 'mutate') mutations++
  }
  const allFrames = (frames: FakeFrame[] = page.frames ?? []): FakeFrame[] => frames.flatMap((frame) => [frame, ...allFrames(frame.children ?? [])])
  const tree = (frame: FakeFrame): unknown => ({ frame: { id: frame.id, url: frame.url }, childFrames: frame.children?.map(tree) })
  const element = (objectId: unknown) => page.elements?.[Number(String(objectId).replace('obj-', ''))] ?? {}
  const callFunctionOn = (params: Record<string, unknown>) => {
    const fn = String(params.functionDeclaration)
    const target = element(params.objectId)
    const fail = (reason: string) => ({ exceptionDetails: { exception: { description: `Error: ${reason}\n    at <anonymous>:1:1` } } })
    const ok = (value: unknown) => ({ result: { value } })
    if (fn.includes('Target outside viewport')) {
      if (target.fails) return fail(target.fails)
      return ok({ x: 50, y: 20, covered: target.coveredBy !== undefined })
    }
    if (fn.includes('return {tag:')) {
      if (target.fails && target.fails !== 'Target outside viewport') return fail(target.fails)
      return ok({ tag: target.tag ?? 'INPUT', type: target.type ?? 'text' })
    }
    if (fn.includes('scrollIntoView')) return ok(undefined)
    if (fn.includes('document.activeElement')) return ok('')
    if (fn.includes('e.isContentEditable?e.innerText')) return ok(target.value ?? '')
    return ok(undefined)
  }
  const answer = (method: string, params: Record<string, unknown> = {}): unknown => {
    switch (method) {
      case 'Accessibility.getFullAXTree':
        return { nodes: params.frameId ? (allFrames().find((frame) => frame.id === params.frameId)?.nodes ?? []) : page.nodes }
      case 'Page.getFrameTree':
        return { frameTree: { frame: { id: 'main', url }, childFrames: page.frames?.map(tree) } }
      case 'Runtime.evaluate': {
        const expression = String(params.expression)
        if (expression.includes('__buObs')) return { result: { value: { idle: 1e6, ready: 'complete', url, title: page.title ?? 'T', n: mutations, doc } } }
        if (expression.includes('createTreeWalker')) return { result: { value: page.visible ?? '' } }
        if (expression.includes('location.href')) return { result: { value: { url, title: page.title ?? 'T' } } }
        if (expression.includes('focusedField')) return { result: { value: page.focused ?? 'text' } }
        return page.evaluate ? page.evaluate(params) : { result: { type: 'undefined' } }
      }
      case 'DOM.resolveNode': {
        const id = Number(params.backendNodeId)
        if (page.gone?.includes(id)) throw new Error('No node with given id found')
        return { object: { objectId: `obj-${id}` } }
      }
      case 'Runtime.callFunctionOn':
        return callFunctionOn(params)
      case 'DOM.getNodeForLocation': {
        const covered = Object.values(page.elements ?? {}).find((candidate) => candidate.coveredBy !== undefined)
        return { backendNodeId: covered?.coveredBy }
      }
      case 'Accessibility.getPartialAXTree':
        return { nodes: page.coverNodes ?? [] }
      case 'Input.dispatchMouseEvent':
        if (params.type === 'mouseReleased') react()
        return {}
      case 'Input.dispatchKeyEvent':
        if (params.type === 'keyUp' && params.key !== 'a') react()
        return {}
      case 'Input.insertText':
        react()
        return {}
      default:
        return {}
    }
  }
  const session: DebugSession = {
    async send(method, params) {
      sent.push({ method, ...(params ? { params: params as Record<string, unknown> } : {}) })
      return answer(method, params as Record<string, unknown> | undefined)
    },
    onEvent(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
  return {
    session,
    sent,
    /** 发出的输入事件（点击、按键、插入文本）。 */
    inputs: () => sent.filter((command) => command.method.startsWith('Input.')),
    setNodes: (nodes: FakeAXNode[]) => (page.nodes = nodes),
    emit: (method: string, params: unknown) => listeners.forEach((listener) => listener(method, params)),
  }
}
