import * as React from 'react'
import type { BrowserPageRef, BrowserPageView } from '../../shared/bridge.ts'
import type { BrowserPagesHost, WebPage } from '../features/browser/browser-pages.ts'
import type { WebPageSurface } from '../features/browser/browser-surface.tsx'

let nextWebContentsId = 1

/**
 * Browser Mode 中代替 <webview> 的网页容器：记录浏览器页发来的命令，测试按 Electron 的事件名与字段驱动导航、加载与失败。
 * 历史只在测试调用 commit / go 时变化，命令本身不改状态，使断言区分“发出了命令”与“页面报告了结果”。
 */
export class FakeWebPage extends EventTarget implements WebPage {
  readonly calls: string[] = []
  readonly webContentsId = nextWebContentsId++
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
  getWebContentsId() {
    return this.webContentsId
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
 * 替身容器与主进程网页列表的替身。第一个挂载的容器是 page，之后每挂载一个新建一个替身；pages 按挂载顺序记录全部替身，
 * live 是仍挂载着的替身（卸载即网页被销毁）。host 按主进程的规则维护网页列表：create 新建已加载的空白网页，claim 时加载网页记录的网址
 * （替身记为 `load <url>`），close 删除记录；openWindow 模拟页面请求的新窗口、restore 模拟重启后恢复的未加载网页。
 */
export function createFakeWebPage() {
  const page = new FakeWebPage()
  const pages: FakeWebPage[] = []
  const live = new Set<FakeWebPage>()
  const Surface: WebPageSurface = ({ onPage }) => {
    React.useLayoutEffect(() => {
      const current = pages.length === 0 ? page : new FakeWebPage()
      pages.push(current)
      live.add(current)
      onPage(current)
      return () => {
        live.delete(current)
        onPage(null)
      }
    }, [])
    return <div data-testid="fake-web-page" className="flex-1" />
  }

  const sessions = new Map<string, { nextId: number; pages: BrowserPageView[] }>()
  const listeners = new Set<(sessionId: string, pages: BrowserPageView[]) => void>()
  const revealListeners = new Set<(sessionId: string, pageId: string) => void>()
  const activeListeners = new Set<(pages: BrowserPageRef[]) => void>()
  const entry = (sessionId: string) => sessions.get(sessionId) ?? sessions.set(sessionId, { nextId: 1, pages: [] }).get(sessionId)!
  const push = (sessionId: string) => {
    for (const listener of listeners) listener(sessionId, [...entry(sessionId).pages])
  }
  const add = (sessionId: string, url: string, loaded: boolean, title = '') => {
    const current = entry(sessionId)
    const record = { id: String(current.nextId++), url, title, loaded }
    current.pages.push(record)
    push(sessionId)
    return record
  }
  const host: BrowserPagesHost & {
    openWindow(sessionId: string, url: string): void
    restore(sessionId: string, url: string, title: string): BrowserPageView
    /** Agent 新开网页（主进程推送列表）；返回新网页。 */
    agentOpen(sessionId: string, url: string): BrowserPageView
    /** 主进程的 coko:browser-reveal（Agent 第一次使用浏览器）。 */
    reveal(sessionId: string, pageId: string): void
    /** 主进程的 coko:browser-agent-active（全量）。 */
    agentActive(pages: BrowserPageRef[]): void
  } = {
    listBrowserPages: async () => Object.fromEntries([...sessions].filter(([, value]) => value.pages.length > 0).map(([id, value]) => [id, [...value.pages]])),
    createBrowserPage: async (sessionId) => add(sessionId, '', true),
    closeBrowserPage: async (sessionId, pageId) => {
      entry(sessionId).pages = entry(sessionId).pages.filter((record) => record.id !== pageId)
      push(sessionId)
    },
    activateBrowserPage: async (sessionId, pageId) => {
      entry(sessionId).pages = entry(sessionId).pages.map((record) => (record.id === pageId ? { ...record, loaded: true } : record))
      push(sessionId)
    },
    selectBrowserPage: async () => {},
    claimBrowserPage: async (sessionId, pageId, webContentsId) => {
      const record = entry(sessionId).pages.find((item) => item.id === pageId)
      const container = pages.find((item) => item.webContentsId === webContentsId)
      if (!record || !container) return false
      if (record.url !== '') void container.loadURL(record.url)
      return true
    },
    onBrowserPages: (listener) => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    onBrowserReveal: (listener) => {
      revealListeners.add(listener)
      return () => void revealListeners.delete(listener)
    },
    onBrowserAgentActive: (listener) => {
      activeListeners.add(listener)
      return () => void activeListeners.delete(listener)
    },
    openWindow: (sessionId, url) => void add(sessionId, url, true),
    agentOpen: (sessionId, url) => add(sessionId, url, true),
    reveal: (sessionId, pageId) => {
      for (const listener of revealListeners) listener(sessionId, pageId)
    },
    agentActive: (refs) => {
      for (const listener of activeListeners) listener(refs)
    },
    restore: (sessionId, url, title) => add(sessionId, url, false, title),
  }
  return { page, pages, live, Surface, host }
}
