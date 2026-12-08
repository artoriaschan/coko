import * as React from 'react'
import type { WebPage, WebPageSurface } from '../features/right-panel/browser-tab.tsx'

/**
 * Browser Mode 中代替 <webview> 的网页容器：记录浏览器页发来的命令，测试按 Electron 的事件名与字段驱动导航、加载与失败。
 * 历史只在测试调用 commit / go 时变化，命令本身不改状态，使断言区分“发出了命令”与“页面报告了结果”。
 */
export class FakeWebPage extends EventTarget implements WebPage {
  readonly calls: string[] = []
  #history: Array<{ url: string; title: string }> = []
  #index = -1

  loadURL(url: string) {
    this.calls.push(`load ${url}`)
    return Promise.resolve()
  }
  goBack() {
    this.calls.push('back')
  }
  goForward() {
    this.calls.push('forward')
  }
  reload() {
    this.calls.push('reload')
  }
  stop() {
    this.calls.push('stop')
  }
  canGoBack() {
    return this.#index > 0
  }
  canGoForward() {
    return this.#index < this.#history.length - 1
  }
  getURL() {
    return this.#history[this.#index]?.url ?? ''
  }
  getTitle() {
    return this.#history[this.#index]?.title ?? ''
  }

  emit(type: string, fields: Record<string, unknown> = {}) {
    this.dispatchEvent(Object.assign(new Event(type), fields))
  }
  /** 一次完成的主框架导航：开始加载 → 提交 → 标题 → 停止加载。title 为空时同 Chromium，用网址代替。 */
  commit(url: string, title = '') {
    this.emit('did-start-loading')
    this.#history.splice(this.#index + 1, Infinity, { url, title: title || url.replace(/^https?:\/\//, '') })
    this.#index++
    this.emit('did-navigate', { url })
    this.emit('page-title-updated', { title: this.getTitle() })
    this.emit('did-stop-loading')
  }
  go(delta: number) {
    this.#index += delta
    this.emit('did-navigate', { url: this.getURL() })
    this.emit('did-stop-loading')
  }
}

/**
 * 替身容器与每次挂载收到的 src。第一个挂载的容器是 page，之后每挂载一个新建一个替身；
 * pages 按挂载顺序记录全部替身，live 是仍挂载着的替身（卸载即网页被销毁）。
 */
export function createFakeWebPage() {
  const page = new FakeWebPage()
  const mounts: string[] = []
  const pages: FakeWebPage[] = []
  const live = new Set<FakeWebPage>()
  const Surface: WebPageSurface = ({ src, onPage }) => {
    // 只在挂载时接收 src：之后的导航经 loadURL，与 <webview> 一致。
    React.useLayoutEffect(() => {
      const current = pages.length === 0 ? page : new FakeWebPage()
      pages.push(current)
      live.add(current)
      mounts.push(src)
      onPage(current)
      return () => {
        live.delete(current)
        onPage(null)
      }
    }, [])
    return <div data-testid="fake-web-page" className="flex-1" />
  }
  return { page, pages, live, mounts, Surface }
}
