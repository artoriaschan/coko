// browser 工具卡（BR-13 之外的“事后看懂”部分，用户故事 47、AC-30 的工具卡）：站点、操作序列的摘要与截图缩略图，展开看脚本全文与输出；
// 点击站点或缩略图跳到右栏对应的网页 tab，网页已关闭时不可点击；运行中、成功、失败、超时、中断、被拒绝各有呈现。
// 结果的 details 与图片块按设计结构构造（details.calls 见 packages/agent/src/tools/browser/browser.ts，截图为结果里的图片块）。
import '../../styles.css'
import type { SessionEntryRecord } from '@coko/protocol'
import { afterEach, beforeEach, expect, it, onTestFinished } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/app.tsx'
import { createAppearanceStore } from '../../app/appearance-store.ts'
import { createConnectionStore } from '../../app/connection-store.ts'
import { createPreferences } from '../../app/preferences.ts'
import { createSettingsPageStore } from '../../app/settings-page-store.ts'
import { createFakeWebPage } from '../../testing/fake-web-page.tsx'
import { createFixtureChat } from '../../testing/fixture-chat.ts'
import { connectBrowserPages } from '../browser/browser-pages.ts'
import { BrowserSurfaceContext } from '../browser/browser-surface.tsx'

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg=='
const screenshot = { type: 'image', data: PNG, mimeType: 'image/png' }
const CODE = ["await tabs.open('http://localhost:4100/form')", 'text(await bu.state())', "await bu.type(3, 'Ada')", 'return await bu.click(4)'].join('\n')
const OUTPUT =
  'The block below is output of a browser script.\n<browser_output>\nForm page\n[return] "navigated to http://localhost:4100/submit"\n</browser_output>'
const CALLS = [
  { fn: 'tabs.open', pageId: '1', site: 'localhost', ok: true },
  { fn: 'bu.state', pageId: '1', site: 'localhost', ok: true },
  { fn: 'bu.type', pageId: '1', site: 'localhost', ok: true },
  { fn: 'bu.type', pageId: '1', site: 'localhost', ok: true },
  { fn: 'bu.click', pageId: '1', site: 'localhost', ok: true },
  { fn: 'page.screenshot', pageId: '1', site: 'localhost', ok: true },
  { fn: 'tabs.open', pageId: '2', site: '127.0.0.1', ok: true },
  { fn: 'page.screenshot', pageId: '2', site: '127.0.0.1', ok: true },
]

const entry = (seq: number, kind: string, payload: unknown): SessionEntryRecord => ({
  sessionId: 's-1',
  seq,
  kind,
  payloadVersion: 1,
  payload,
  runId: 'run-1',
  createdAt: seq,
})
const call = (seq: number, id = 'b1') =>
  entry(seq, 'message', {
    role: 'assistant',
    content: [{ type: 'toolCall', id, name: 'browser', arguments: { code: CODE } }],
    stopReason: 'toolUse',
    timestamp: 0,
  })
const result = (seq: number, details: unknown, options: { isError?: boolean; images?: number; text?: string; id?: string } = {}) =>
  entry(seq, 'message', {
    role: 'toolResult',
    toolCallId: options.id ?? 'b1',
    toolName: 'browser',
    content: [{ type: 'text', text: options.text ?? OUTPUT }, ...Array.from({ length: options.images ?? 0 }, () => screenshot)],
    details,
    isError: options.isError ?? false,
    timestamp: 0,
  })

let viewport = { width: 0, height: 0 }
beforeEach(() => {
  viewport = { width: innerWidth, height: innerHeight }
})
afterEach(async () => {
  await page.viewport(viewport.width, viewport.height)
})

/** 运行中的 Run（未结束，过程不折叠）里的 browser 调用；s-1 的网页 1 还在，网页 2 已关闭。 */
async function open(entries: SessionEntryRecord[], options: { theme?: 'light' | 'dark'; locale?: 'en' | 'zh'; width?: number } = {}) {
  await page.viewport(options.width ?? 1280, 800)
  const fake = createFakeWebPage()
  fake.host.restore('s-1', 'http://localhost:4100/submit', 'Submitted')
  const fixture = createFixtureChat({ entries: { 's-1': [entry(1, 'run_start', { trigger: 'submit' }), ...entries] } })
  onTestFinished(connectBrowserPages(fake.host, { displayedSessionId: () => fixture.chat.getState().activeSessionId }))
  const appearance = createAppearanceStore({ theme: options.theme ?? 'light', locale: options.locale ?? 'en' })
  const preferences = createPreferences({ appearance, settings: fixture.settings, onConflict: () => {}, onFailure: () => {} })
  await render(
    <BrowserSurfaceContext value={fake.Surface}>
      <div style={{ width: '100vw', height: '100vh' }}>
        <App
          store={appearance}
          connection={createConnectionStore()}
          chat={fixture.chat}
          settings={fixture.settings}
          preferences={preferences}
          settingsPage={createSettingsPageStore()}
          pickDirectory={async () => null}
        />
      </div>
    </BrowserSurfaceContext>,
  )
  await expect.poll(() => fixture.chat.getState().conversations['s-1']?.status).toBe('ready')
  const card = () => page.elementLocator(document.querySelector('[data-slot="tool-card"][data-tool="browser"]')!)
  const layout = () => JSON.parse(localStorage.getItem('coko.right-panel.v1.s-1') ?? 'null') as { active: string; expanded: boolean } | null
  return { fixture, fake, card, layout }
}

it('成功的调用：标题行显示站点与操作序列；展开后站点、截图缩略图、脚本全文与输出；点击跳到网页 tab，已关闭的网页不可点击', async () => {
  const { card, layout } = await open([call(2), result(3, { calls: CALLS, ended: 'ok' }, { images: 2 })])
  await expect.poll(() => document.querySelector('[data-slot="tool-card"][data-tool="browser"]')).not.toBeNull()
  const header = card().getByRole('button', { name: /Browser/ })
  await expect
    .poll(() => header.element().textContent)
    .toContain('localhost, 127.0.0.1 · tabs.open, bu.state, bu.type ×2, bu.click, page.screenshot, tabs.open, page.screenshot')
  expect(card().element().getAttribute('data-status')).toBe('done')
  await header.click()

  // 站点：网页 1 还在（按钮），网页 2 已关闭（不可点击的文字）。
  const showLocalhost = card().getByRole('button', { name: 'Show localhost in the sidebar', exact: true })
  await expect.element(showLocalhost).toBeVisible()
  expect(card().getByRole('button', { name: 'Show 127.0.0.1 in the sidebar' }).query()).toBeNull()
  await expect.element(card().getByText('127.0.0.1', { exact: true })).toHaveAttribute('title', 'Page closed')

  // 截图缩略图：第 1 张属于网页 1，可点击；第 2 张属于已关闭的网页 2，只显示图片。
  const thumbnails = () => [...card().element().querySelectorAll<HTMLImageElement>('[data-browser-screenshot] img')]
  await expect.poll(() => thumbnails().length).toBe(2)
  await expect.poll(() => thumbnails()[0]!.naturalWidth).toBe(2)
  await expect.element(card().getByRole('button', { name: 'Show the page of screenshot 1 (localhost)', exact: true })).toBeVisible()
  expect(
    card()
      .getByRole('button', { name: /screenshot 2/ })
      .query(),
  ).toBeNull()
  await expect.element(card().getByRole('img', { name: 'Screenshot 2 (127.0.0.1)', exact: true })).toBeVisible()
  // 通用的图片画廊不重复出现。
  expect(card().element().querySelectorAll('[data-action="open-image"]')).toHaveLength(0)

  // 脚本全文与输出。
  await expect.element(card().getByText("await tabs.open('http://localhost:4100/form')", { exact: false })).toBeVisible()
  expect(card().element().textContent).toContain('return await bu.click(4)')
  expect(card().element().textContent).toContain('[return] "navigated to http://localhost:4100/submit"')

  // 跳转：右栏收起时展开并选中网页 1 的 tab。
  expect(layout()?.expanded ?? false).toBe(false)
  await showLocalhost.click()
  await expect.poll(layout).toMatchObject({ active: 'browser:1', expanded: true })
  await page.getByRole('region', { name: 'Sidebar', exact: true }).getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
  await expect.poll(() => layout()?.expanded).toBe(false)
  // 键盘：缩略图按钮可聚焦，Enter 跳转。
  card().getByRole('button', { name: 'Show the page of screenshot 1 (localhost)', exact: true }).element().focus()
  await userEvent.keyboard('{Enter}')
  await expect.poll(layout).toMatchObject({ active: 'browser:1', expanded: true })
})

it('运行中、失败、超时、中断与被拒绝各有呈现：状态与其他工具卡一致，失败时标题行仍是站点与操作而不是输出首行', async () => {
  const { fixture, card } = await open([])
  fixture.sendServer({
    type: 'progress',
    sessionId: 's-1',
    runId: 'run-1',
    event: { type: 'tool_start', toolCallId: 'b1', toolName: 'browser', args: { code: CODE } },
  })
  await expect.poll(() => document.querySelector('[data-slot="tool-card"][data-tool="browser"]')?.getAttribute('data-status')).toBe('running')
  // 还没有结果时标题行是脚本首行。
  await expect
    .poll(
      () =>
        card()
          .getByRole('button', { name: /Browser/ })
          .element().textContent,
    )
    .toContain("await tabs.open('http://localhost:4100/form')")

  fixture.sendServer({ type: 'entry', sessionId: 's-1', entry: call(2) })
  fixture.sendServer({
    type: 'entry',
    sessionId: 's-1',
    entry: result(3, { calls: [CALLS[0], { ...CALLS[1], ok: false }], ended: 'error' }, { isError: true, text: `${OUTPUT}\n[error] boom` }),
  })
  await expect.poll(() => card().element().getAttribute('data-status')).toBe('error')
  await expect
    .poll(
      () =>
        card()
          .getByRole('button', { name: /Browser/ })
          .element().textContent,
    )
    .toContain('localhost · tabs.open, bu.state')

  for (const [ended, label] of [
    ['timeout', 'Timed out'],
    ['aborted', 'Interrupted'],
  ] as const) {
    const id = `b-${ended}`
    fixture.sendServer({ type: 'entry', sessionId: 's-1', entry: { ...call(10, id), seq: ended === 'timeout' ? 10 : 12 } })
    fixture.sendServer({
      type: 'entry',
      sessionId: 's-1',
      entry: { ...result(11, { calls: [CALLS[0]], ended }, { isError: true, id }), seq: ended === 'timeout' ? 11 : 13 },
    })
    await expect.poll(() => document.querySelector(`[data-browser-ended="${ended}"]`)?.textContent).toBe(label)
  }

  // 被拒绝：没有执行（没有 details），标题行回到脚本首行，审批结果与其他工具卡相同。
  for (const record of [
    { ...call(20, 'b-denied'), seq: 20 },
    entry(21, 'approval_request', { requestId: 'r-denied', toolCallId: 'b-denied', toolName: 'browser', kind: 'tool', subject: 'browser', suggestions: [] }),
    entry(22, 'approval_decision', { requestId: 'r-denied', outcome: 'denied', by: 'user' }),
    { ...result(23, undefined, { isError: true, id: 'b-denied', text: 'The user rejected this tool call.' }), seq: 23 },
  ])
    fixture.sendServer({ type: 'entry', sessionId: 's-1', entry: record })
  const denied = () => document.querySelectorAll<HTMLElement>('[data-slot="tool-card"][data-tool="browser"]')[3]
  await expect.poll(() => denied()?.querySelector('[data-approval-outcome="denied"]')?.textContent).toBe('Rejected')
  expect(denied()!.querySelector('button')!.textContent).toContain("await tabs.open('http://localhost:4100/form')")
})

it.each([
  ['light', 'en'],
  ['dark', 'zh'],
] as const)('%s/%s：390px 宽度下标题行与展开内容不溢出，文案按语言', async (theme, locale) => {
  const { card } = await open([call(2), result(3, { calls: CALLS, ended: 'ok' }, { images: 2 })], { theme, locale, width: 390 })
  await expect.poll(() => document.querySelector('[data-slot="tool-card"][data-tool="browser"]')).not.toBeNull()
  const header = card().getByRole('button', { name: locale === 'en' ? /Browser/ : /浏览器/ })
  await header.click()
  await expect
    .element(card().getByRole('button', { name: locale === 'en' ? 'Show localhost in the sidebar' : '在右栏查看 localhost', exact: true }))
    .toBeVisible()
  const box = card().element().getBoundingClientRect()
  expect(box.right).toBeLessThanOrEqual(390)
  for (const element of card().element().querySelectorAll<HTMLElement>('[data-browser-screenshot], [data-browser-site]'))
    expect(element.getBoundingClientRect().right).toBeLessThanOrEqual(box.right + 0.5)
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
})
