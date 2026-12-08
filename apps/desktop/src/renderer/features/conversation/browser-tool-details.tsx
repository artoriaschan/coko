import * as React from 'react'
import { useStore } from 'zustand'
import { useI18n } from '../../app/i18n.tsx'
import { browserPagesStore, revealBrowserPage } from '../browser/browser-pages.ts'
import { useTimelineSession } from './timeline-session.tsx'
import { imagesOf, toolResultContent } from './tool-image-details.tsx'
import { resultText, type TimelineItem } from './timeline.ts'
import './browser-tool-details.css'

// browser 工具卡（用户故事 47）：结果 details 的 calls（packages/agent/src/tools/browser/browser.ts：每个函数的 fn、作用的网页 pageId、判定时的站点 site、ok）
// 给出涉及的站点与操作序列；结果里的图片块是截图，按顺序对应 calls 中成功的 page.screenshot。点击站点或缩略图展开右栏并选中该网页；网页已关闭时只显示。
// details 不随 schema 版本约束（渲染层对缺字段容错）：没有 details（运行中、被拒绝）时标题行用脚本首行。

type ToolItem = Extract<TimelineItem, { kind: 'tool' }>
interface BrowserCall {
  fn: string
  pageId?: string
  site: string | null
  ok: boolean
}
type Ended = 'ok' | 'error' | 'timeout' | 'aborted'

function browserDetails(item: ToolItem): { calls: BrowserCall[]; ended?: Ended } | undefined {
  const details = (item.result?.details ?? (item.live?.result as { details?: unknown } | undefined)?.details) as
    | { calls?: unknown; ended?: unknown }
    | undefined
  if (!details || !Array.isArray(details.calls)) return undefined
  const calls = details.calls.flatMap((value): BrowserCall[] => {
    const call = value as Partial<BrowserCall> | null
    if (typeof call?.fn !== 'string') return []
    return [
      {
        fn: call.fn,
        ...(typeof call.pageId === 'string' ? { pageId: call.pageId } : {}),
        site: typeof call.site === 'string' ? call.site : null,
        ok: call.ok === true,
      },
    ]
  })
  const ended = details.ended
  return { calls, ...(ended === 'ok' || ended === 'error' || ended === 'timeout' || ended === 'aborted' ? { ended } : {}) }
}

/** 操作序列的摘要：相邻的同名函数合并为 ×n。 */
function steps(calls: readonly BrowserCall[]): string {
  const runs: { fn: string; count: number }[] = []
  for (const call of calls) {
    const last = runs.at(-1)
    if (last?.fn === call.fn) last.count++
    else runs.push({ fn: call.fn, count: 1 })
  }
  return runs.map(({ fn, count }) => (count > 1 ? `${fn} ×${count}` : fn)).join(', ')
}

/** 涉及的站点（按首次出现），各自对应最后一次作用的网页。 */
function sites(calls: readonly BrowserCall[]): { site: string; pageIds: string[] }[] {
  const bySite = new Map<string, string[]>()
  for (const call of calls) {
    if (call.site === null) continue
    const pageIds = bySite.get(call.site) ?? []
    if (call.pageId !== undefined && !pageIds.includes(call.pageId)) pageIds.push(call.pageId)
    bySite.set(call.site, pageIds)
  }
  return [...bySite].map(([site, pageIds]) => ({ site, pageIds }))
}

const firstLine = (value: unknown) => (typeof value === 'string' ? value.split(/\r?\n/, 1)[0]?.trim() || undefined : undefined)

/** 标题行摘要：站点 · 操作序列；还没有操作记录时为脚本首行。 */
export function browserToolSummary(item: ToolItem): string | undefined {
  const details = browserDetails(item)
  if (!details || details.calls.length === 0) return firstLine((item.call.arguments as { code?: unknown } | undefined)?.code)
  const names = sites(details.calls).map(({ site }) => site)
  return names.length > 0 ? `${names.join(', ')} · ${steps(details.calls)}` : steps(details.calls)
}

/** 标题行元信息：超时与中断（失败已由状态表达）。 */
export function BrowserToolMeta({ item }: { item: ToolItem }) {
  const { t } = useI18n()
  const ended = browserDetails(item)?.ended
  if (ended !== 'timeout' && ended !== 'aborted') return null
  return (
    <span data-browser-ended={ended} className="shrink-0 text-ui-small whitespace-nowrap text-warning-text">
      {t(ended === 'timeout' ? 'browser.toolCard.timedOut' : 'browser.toolCard.interrupted')}
    </span>
  )
}

/** 该 Session 里仍存在的网页 id（主进程的网页列表镜像）。 */
function useOpenPages(sessionId: string | null): ReadonlySet<string> {
  const pages = useStore(browserPagesStore, (state) => (sessionId === null ? undefined : state.sessions[sessionId]))
  return React.useMemo(() => new Set((pages ?? []).map((page) => page.id)), [pages])
}

export function BrowserToolBody({ item }: { item: ToolItem }) {
  const { t } = useI18n()
  const { sessionId } = useTimelineSession()
  const open = useOpenPages(sessionId)
  const details = browserDetails(item)
  const calls = details?.calls ?? []
  const code = (item.call.arguments as { code?: unknown } | undefined)?.code
  const output = item.result?.text ?? resultText(item.live?.partialResult)
  const content = toolResultContent(item)
  const images = React.useMemo(() => imagesOf(content), [content])
  const shots = calls.filter((call) => call.fn === 'page.screenshot' && call.ok)
  const reveal = (pageId: string) => sessionId !== null && revealBrowserPage(sessionId, pageId)
  /** 某个站点仍打开的网页：取最后作用的那个。 */
  const openPageOf = (pageIds: readonly string[]) => [...pageIds].reverse().find((id) => open.has(id))
  const siteList = sites(calls)
  return (
    <div className="tool-io-card">
      {siteList.length > 0 && (
        <div className="tool-io-section">
          <span className="tool-io-label">{t('browser.toolCard.sites')}</span>
          <span className="browser-tool-sites">
            {siteList.map(({ site, pageIds }) => {
              const pageId = openPageOf(pageIds)
              return pageId === undefined ? (
                <span key={site} data-browser-site data-user-content className="browser-tool-site" data-closed title={t('browser.toolCard.pageClosed')}>
                  {site}
                </span>
              ) : (
                <button
                  key={site}
                  type="button"
                  data-browser-site
                  data-user-content
                  className="browser-tool-site rounded-sm focus-ring"
                  aria-label={t('browser.toolCard.showPage', { site })}
                  onClick={() => reveal(pageId)}
                >
                  {site}
                </button>
              )
            })}
          </span>
        </div>
      )}
      {calls.length > 0 && (
        <div className="tool-io-section">
          <span className="tool-io-label">{t('browser.toolCard.steps')}</span>
          <span data-user-content className="tool-io-text">
            {steps(calls)}
          </span>
        </div>
      )}
      {images.length > 0 && (
        <div className="tool-io-section">
          <span className="tool-io-label">{t('browser.toolCard.screenshots')}</span>
          <span className="browser-tool-shots">
            {images.map((image, index) => {
              const shot = shots[index]
              const site = shot?.site ?? t('browser.toolCard.blankPage')
              const label = t('browser.toolCard.screenshot', { index: index + 1, site })
              const pageId = shot?.pageId !== undefined && open.has(shot.pageId) ? shot.pageId : undefined
              const picture = <img src={image.src} alt={pageId === undefined ? label : ''} />
              return pageId === undefined ? (
                <span key={image.key} data-browser-screenshot className="tool-image-frame browser-tool-shot rounded-xl" data-variant="tile" title={label}>
                  {picture}
                </span>
              ) : (
                <button
                  key={image.key}
                  type="button"
                  data-browser-screenshot
                  className="tool-image-frame browser-tool-shot rounded-xl focus-ring"
                  data-variant="tile"
                  aria-label={t('browser.toolCard.showScreenshotPage', { index: index + 1, site })}
                  onClick={() => reveal(pageId)}
                >
                  {picture}
                </button>
              )
            })}
          </span>
        </div>
      )}
      {typeof code === 'string' && (
        <div className="tool-io-section">
          <span className="tool-io-label">{t('browser.toolCard.script')}</span>
          <span data-user-content className="tool-io-text">
            {code}
          </span>
        </div>
      )}
      {(item.result !== null || item.live?.partialResult !== undefined) && (
        <div className="tool-io-section">
          <span className="tool-io-label">{t('tool.output')}</span>
          <span data-user-content className="tool-io-text" data-error={item.status === 'error' || undefined}>
            {output === '' ? t('tool.noOutput') : output}
          </span>
        </div>
      )}
    </div>
  )
}
