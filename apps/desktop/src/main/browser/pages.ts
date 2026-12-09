import { mkdirSync, readFileSync, renameSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { getLogger } from '@coko/logging'
import { BROWSER_PAGE_ID_PATTERN } from '@coko/protocol'
import { Type, type Static } from 'typebox'
import { Value } from 'typebox/value'

// 内置浏览器的网页列表：每个 Session 的网页（右栏里的一个浏览器 tab）的权威数据，持久化在 COKO_HOME/data/browser/pages.json。
// 渲染层的右栏布局只保存 tab 的顺序与选中项；网页的存在、网址与标题以这里为准。网页容器（<webview>）的认领见 surface.ts。
const log = getLogger(['main', 'browser'])

const StoredPage = Type.Object({ id: Type.String({ pattern: BROWSER_PAGE_ID_PATTERN }), url: Type.String(), title: Type.String() })
const StoredFile = Type.Object({
  version: Type.Literal(1),
  sessions: Type.Record(
    Type.String({ minLength: 1 }),
    // agentUsed：Agent 是否已在该 Session 使用过浏览器（首次使用时展开右栏，只算一次）；缺省为 false。
    Type.Object({ nextId: Type.Integer({ minimum: 1 }), agentUsed: Type.Optional(Type.Boolean()), pages: Type.Array(StoredPage) }),
  ),
})
type StoredFile = Static<typeof StoredFile>

/** 一个网页。loaded 为内存态：渲染层是否应为它挂载网页容器；重启后全部为 false，选中或 Agent 访问时才加载。 */
export interface BrowserPage {
  readonly id: string
  readonly url: string
  readonly title: string
  readonly loaded: boolean
}

interface SessionPages {
  nextId: number
  agentUsed?: boolean
  pages: BrowserPage[]
}

export interface BrowserPages {
  /** 启动时读一次；文件不合法时改名为 pages.json.corrupt-<时间戳> 并从空列表开始。 */
  load(): void
  /** 该 Session 的网页，按 id 递增；没有记录时为空。 */
  list(sessionId: string): readonly BrowserPage[]
  get(sessionId: string, pageId: string): BrowserPage | undefined
  sessionIds(): string[]
  /** 新建一个已加载的网页；id 在该 Session 内递增，删除后不复用。 */
  create(sessionId: string, url?: string): BrowserPage
  /** 用户关闭 tab：删除记录。返回是否存在。 */
  close(sessionId: string, pageId: string): boolean
  /** 标为已加载（用户选中或 Agent 访问未加载的网页）。返回是否存在。 */
  activate(sessionId: string, pageId: string): boolean
  /** 网页容器报告的地址与标题。 */
  update(sessionId: string, pageId: string, fields: { url?: string; title?: string }): void
  /** Agent 在该 Session 使用了浏览器：第一次（跨重启只算一次）返回 true，主进程据此展开右栏。 */
  markAgentUsed(sessionId: string): boolean
  /** Session 永久删除（含子 Session）：返回确实有记录而被删除的 Session id。 */
  forget(sessionIds: readonly string[]): string[]
  /** 某个 Session 的列表变化后调用。 */
  onChange(listener: (sessionId: string) => void): () => void
  /** 立即写出待写入的变化（退出前与测试用）。 */
  flush(): Promise<void>
}

export function createBrowserPages(options: { file: string; debounceMs?: number }): BrowserPages {
  const { file } = options
  const debounceMs = options.debounceMs ?? 500
  const sessions = new Map<string, SessionPages>()
  const listeners = new Set<(sessionId: string) => void>()
  let timer: ReturnType<typeof setTimeout> | undefined
  let writing: Promise<void> = Promise.resolve()

  const write = async () => {
    const stored: StoredFile = {
      version: 1,
      sessions: Object.fromEntries(
        [...sessions].map(([id, entry]) => [
          id,
          { nextId: entry.nextId, ...(entry.agentUsed ? { agentUsed: true } : {}), pages: entry.pages.map(({ id, url, title }) => ({ id, url, title })) },
        ]),
      ),
    }
    const temporary = `${file}.tmp`
    try {
      await mkdir(dirname(file), { recursive: true })
      await writeFile(temporary, JSON.stringify(stored), { mode: 0o600 })
      await rename(temporary, file)
    } catch (error) {
      // 内存状态保留；下一次变化重试。期间退出会丢失最后的改动。
      log.error('browser pages persist failed', { path: file, message: (error as Error).message })
    }
  }
  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      timer = undefined
      writing = writing.then(write)
    }, debounceMs)
  }
  const changed = (sessionId: string) => {
    schedule()
    for (const listener of listeners) listener(sessionId)
  }
  const replace = (sessionId: string, pageId: string, next: (page: BrowserPage) => BrowserPage) => {
    const entry = sessions.get(sessionId)
    const index = entry?.pages.findIndex((page) => page.id === pageId) ?? -1
    if (!entry || index < 0) return false
    const current = entry.pages[index]!
    const updated = next(current)
    if (updated.url === current.url && updated.title === current.title && updated.loaded === current.loaded) return true
    entry.pages[index] = updated
    changed(sessionId)
    return true
  }

  return {
    load() {
      let raw: string
      try {
        raw = readFileSync(file, 'utf8')
      } catch {
        return
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(raw)
      } catch {
        parsed = undefined
      }
      if (!Value.Check(StoredFile, parsed)) {
        const kept = `${file}.corrupt-${Date.now()}`
        try {
          mkdirSync(dirname(file), { recursive: true })
          renameSync(file, kept)
        } catch (error) {
          log.warn('browser pages rename failed', { path: file, message: (error as Error).message })
        }
        log.warn('browser pages corrupt', { path: file, kept })
        return
      }
      for (const [id, entry] of Object.entries(parsed.sessions))
        sessions.set(id, { nextId: entry.nextId, agentUsed: entry.agentUsed === true, pages: entry.pages.map((page) => ({ ...page, loaded: false })) })
      log.info('browser pages loaded', { sessions: sessions.size })
    },
    list: (sessionId) => sessions.get(sessionId)?.pages ?? [],
    get: (sessionId, pageId) => sessions.get(sessionId)?.pages.find((page) => page.id === pageId),
    sessionIds: () => [...sessions.keys()],
    create(sessionId, url = '') {
      let entry = sessions.get(sessionId)
      if (!entry) sessions.set(sessionId, (entry = { nextId: 1, pages: [] }))
      const page: BrowserPage = { id: String(entry.nextId++), url, title: '', loaded: true }
      entry.pages.push(page)
      changed(sessionId)
      return page
    },
    close(sessionId, pageId) {
      const entry = sessions.get(sessionId)
      const before = entry?.pages.length ?? 0
      if (!entry) return false
      entry.pages = entry.pages.filter((page) => page.id !== pageId)
      if (entry.pages.length === before) return false
      changed(sessionId)
      return true
    },
    activate: (sessionId, pageId) => replace(sessionId, pageId, (page) => ({ ...page, loaded: true })),
    update(sessionId, pageId, fields) {
      replace(sessionId, pageId, (page) => ({ ...page, ...fields }))
    },
    markAgentUsed(sessionId) {
      let entry = sessions.get(sessionId)
      if (entry?.agentUsed) return false
      if (!entry) sessions.set(sessionId, (entry = { nextId: 1, pages: [] }))
      entry.agentUsed = true
      // 不改变网页列表：只落盘，不通知。
      schedule()
      return true
    },
    forget(sessionIds) {
      const removed = sessionIds.filter((id) => sessions.delete(id))
      for (const id of removed) changed(id)
      return removed
    },
    onChange(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async flush() {
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
        writing = writing.then(write)
      }
      await writing
    },
  }
}
