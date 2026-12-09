import type { DebugSession } from '../debug-session.ts'

// 页面感知的适配层：把 ax.ts 用到的 browser-use-pi Page 接口（cdp、evaluate、info、clickAt）接到调试会话上。
// 搬来的 cdp.ts 的 WebSocket 传输与 approveChromeConnection、page.ts 的多标签页与导航不搬（网页与导航由执行端与网页容器负责）。

/** 页面里求值的单次上限：同步死循环也由 Chromium 在这之后中止。 */
const EVALUATE_TIMEOUT_MS = 5_000

export interface PerceptionPage {
  cdp(method: string, params?: object): Promise<any>
  /** 在页面主世界里求值一段表达式，返回可序列化的结果；页面抛错时抛出它的描述。 */
  evaluate<T>(expression: string): Promise<T>
  info(): Promise<{ url: string; title: string }>
  clickAt(x: number, y: number): Promise<void>
}

export function perceptionPage(debug: DebugSession): PerceptionPage {
  const cdp = (method: string, params?: object) => debug.send(method, params)
  const evaluate = async <T>(expression: string): Promise<T> => {
    const response = await cdp('Runtime.evaluate', { expression, timeout: EVALUATE_TIMEOUT_MS, awaitPromise: true, returnByValue: true, userGesture: true })
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.exception?.description ?? response.exceptionDetails.text)
    return response.result.value as T
  }
  return {
    cdp,
    evaluate,
    info: () => evaluate('({ url: location.href, title: document.title })'),
    async clickAt(x, y) {
      if (![x, y].every(Number.isFinite)) throw new Error('Coordinates must be finite.')
      await cdp('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
      await cdp('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 })
      await cdp('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 })
    },
  }
}
