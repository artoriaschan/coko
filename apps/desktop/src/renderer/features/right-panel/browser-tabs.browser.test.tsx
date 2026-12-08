// 右栏的多个网页 tab（BR-04、BR-16）：同一 Session 可以同时打开多个网页，每个网页一个 tab，标题随页面；
// 切换、排序、全屏与展开收起不重新挂载网页容器，关闭即销毁；页面请求的新窗口成为同一 Session 的新 tab。
// 网页容器与主进程的网页列表用替身（testing/fake-web-page.tsx）；真实 <webview> 与新窗口的主进程处理由 e2e/builtin-browser.e2e.test.ts 覆盖。
import '../../styles.css'
import { expect, it, onTestFinished } from 'vitest'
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

async function renderApp(seed?: (fake: ReturnType<typeof createFakeWebPage>) => void) {
  await page.viewport(1280, 800)
  const fake = createFakeWebPage()
  seed?.(fake)
  const fixture = createFixtureChat()
  onTestFinished(connectBrowserPages(fake.host, { displayedSessionId: () => fixture.chat.getState().activeSessionId }))
  const appearance = createAppearanceStore({ locale: 'en', theme: 'light' })
  const preferences = createPreferences({ appearance, settings: fixture.settings, onConflict() {}, onFailure() {} })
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
  await page.getByRole('button', { name: 'Open sidebar', exact: true }).click()
  const panel = page.getByRole('region', { name: 'Sidebar', exact: true })
  const tabTitles = () => [...panel.element().querySelectorAll('[role="tab"]')].map((tab) => tab.textContent)
  const saved = () => JSON.parse(localStorage.getItem('coko.right-panel.v1.s-1')!) as { tabs: string[]; active: string; expanded: boolean }
  // 可见的地址栏只有选中的网页那一个；未选中的网页 inert，不在可访问树里。
  const address = panel.getByRole('textbox', { name: 'Enter a URL', exact: true })
  /** 从开始页（或「新标签页」打开的开始页）新开一个网页并输入网址。 */
  async function openWebPage(url: string) {
    if (!(await panel.getByRole('button', { name: 'Browser', exact: true }).query())) await panel.getByRole('button', { name: 'New tab', exact: true }).click()
    await panel.getByRole('button', { name: 'Browser', exact: true }).click()
    await expect.element(address).toHaveFocus()
    await expect.element(address).toHaveValue('')
    await userEvent.keyboard(`${url}{Enter}`)
  }
  return { ...fake, fixture, panel, tabTitles, saved, address, openWebPage }
}

it('opens several web pages in one Session, each navigating on its own with the page title as its tab title', async () => {
  const { panel, pages, tabTitles, saved, address, openWebPage } = await renderApp()
  await openWebPage('alpha.test')
  await expect.poll(() => pages[0]?.calls).toEqual(['load https://alpha.test/'])
  pages[0]!.commit('https://alpha.test/', 'Alpha')
  await openWebPage('beta.test')
  await expect.poll(() => pages[1]?.calls).toEqual(['load https://beta.test/'])
  pages[1]!.commit('https://beta.test/', 'Beta')
  await expect.poll(tabTitles).toEqual(['Alpha', 'Beta'])
  // tab 标识的实例是主进程分配的网页 id。
  expect(saved().tabs).toEqual(['browser:1', 'browser:2'])
  await expect.element(panel.getByRole('tab', { name: 'Beta', exact: true })).toHaveAttribute('aria-selected', 'true')

  // 各自独立导航：在 Alpha 里输入网址只发给 Alpha 的容器。
  await panel.getByRole('tab', { name: 'Alpha', exact: true }).click()
  await expect.element(address).toHaveValue('https://alpha.test/')
  await address.fill('alpha.test/next')
  await userEvent.keyboard('{Enter}')
  expect(pages[0]!.calls.at(-1)).toBe('load https://alpha.test/next')
  expect(pages[1]!.calls).toEqual(['load https://beta.test/'])
  pages[0]!.commit('https://alpha.test/next', 'Alpha next')
  await expect.poll(tabTitles).toEqual(['Alpha next', 'Beta'])
})

it('keeps unselected web pages mounted through tab switches, reordering, fullscreen and collapse, and destroys a page when its tab closes', async () => {
  const { panel, pages, live, tabTitles, saved, address, openWebPage } = await renderApp()
  for (const [index, name] of ['One', 'Two', 'Three'].entries()) {
    await openWebPage(`${name.toLowerCase()}.test`)
    await expect.poll(() => pages[index]?.calls.length).toBe(1)
    pages[index]!.commit(`https://${name.toLowerCase()}.test/`, name)
  }
  await expect.poll(tabTitles).toEqual(['One', 'Two', 'Three'])
  const [one, two, three] = saved().tabs

  await panel.getByRole('tab', { name: 'One', exact: true }).click()
  await expect.element(address).toHaveValue('https://one.test/')
  await panel.getByRole('tab', { name: 'Three', exact: true }).click()
  await expect.element(address).toHaveValue('https://three.test/')
  // 键盘排序与鼠标拖动沿用右栏 tab 的现有行为；这里用键盘把 Three 移到最前。
  await userEvent.keyboard('{ControlOrMeta>}{Shift>}{ArrowLeft}{ArrowLeft}{/Shift}{/ControlOrMeta}')
  await expect.poll(tabTitles).toEqual(['Three', 'One', 'Two'])
  expect(saved().tabs).toEqual([three, one, two])
  await panel.getByRole('button', { name: 'Fullscreen', exact: true }).click()
  await panel.getByRole('button', { name: 'Exit fullscreen', exact: true }).click()
  await panel.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
  await page.getByRole('button', { name: 'Open sidebar', exact: true }).click()
  await expect.element(address).toHaveValue('https://three.test/')
  // 没有任何网页被重新挂载或重新加载。
  expect(pages).toHaveLength(3)
  expect(live.size).toBe(3)
  expect(pages.map((page) => page.calls.length)).toEqual([1, 1, 1])

  // 关闭一个网页 tab 即销毁它的网页；「关闭右侧标签页」「关闭其他标签页」对网页 tab 同样有效。
  await panel.getByRole('button', { name: 'Close Three', exact: true }).click()
  await expect.poll(tabTitles).toEqual(['One', 'Two'])
  expect(live.has(pages[2]!)).toBe(false)
  await panel.getByRole('tab', { name: 'One', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Close tabs to the right', exact: true }).click()
  await expect.poll(tabTitles).toEqual(['One'])
  expect([...live]).toEqual([pages[0]])
  await openWebPage('four.test')
  await expect.poll(() => live.size).toBe(2)
  await panel.getByRole('tab', { name: 'One', exact: true }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Close other tabs', exact: true }).click()
  await expect.poll(tabTitles).toEqual(['One'])
  expect([...live]).toEqual([pages[0]])
})

it('opens a window the page requests as a new web page tab in the same Session without changing the selected tab', async () => {
  const { panel, pages, tabTitles, saved, address, openWebPage, host } = await renderApp()
  await openWebPage('opener.test')
  pages[0]!.commit('https://opener.test/', 'Opener')
  // 主进程在同一 Session 新建网页并推送列表（main/browser/surface.ts）；容器认领后加载目标网址。
  host.openWindow('s-1', 'https://opened.test/popup')
  await expect.poll(() => pages[1]?.calls).toEqual(['load https://opened.test/popup'])
  pages[1]!.commit('https://opened.test/popup', 'Popup')
  await expect.poll(tabTitles).toEqual(['Opener', 'Popup'])
  expect(saved().active).toBe(saved().tabs[0])
  await expect.element(address).toHaveValue('https://opener.test/')
  await panel.getByRole('tab', { name: 'Popup', exact: true }).click()
  await expect.element(address).toHaveValue('https://opened.test/popup')
  expect(pages[1]!.calls).toEqual(['load https://opened.test/popup'])
})

it('重启后恢复的网页（BR-11）：tab 标题取自主进程记录，顺序与选中项按右栏布局；未选中的不挂载容器，选中后加载；关闭 tab 即关闭网页', async () => {
  localStorage.setItem('coko.right-panel.v1.s-1', JSON.stringify({ tabs: ['browser:2', 'browser:1'], active: 'browser:2', expanded: false, mode: 'normal' }))
  const { panel, pages, live, tabTitles, address, host } = await renderApp((fake) => {
    fake.host.restore('s-1', 'https://one.test/', 'One')
    fake.host.restore('s-1', 'https://two.test/', 'Two')
    // 另一个 Session 的网页不出现在 s-1 的右栏，也不加载。
    fake.host.restore('s-2', 'https://other.test/', 'Other')
  })
  await expect.poll(tabTitles).toEqual(['Two', 'One'])
  await expect.element(panel.getByRole('tab', { name: 'Two', exact: true })).toHaveAttribute('aria-selected', 'true')
  // 只有选中的网页被加载。
  await expect.poll(() => pages.map((page) => page.calls)).toEqual([['load https://two.test/']])
  await expect.element(address).toHaveValue('https://two.test/')
  await panel.getByRole('tab', { name: 'One', exact: true }).click()
  await expect.poll(() => pages.map((page) => page.calls)).toEqual([['load https://two.test/'], ['load https://one.test/']])
  expect(live.size).toBe(2)
  await panel.getByRole('button', { name: 'Close One', exact: true }).click()
  await expect.poll(tabTitles).toEqual(['Two'])
  await expect.poll(() => live.size).toBe(1)
  expect((await host.listBrowserPages())['s-1']!.map((record) => record.url)).toEqual(['https://two.test/'])
})

it('Agent 第一次使用浏览器时展开右栏并选中该网页；之后新开的网页不改变选中项与展开状态；不在主区的 Session 不改变界面（BR-14、AC-34）', async () => {
  const { panel, host, tabTitles, saved, fixture } = await renderApp()
  // 右栏收起；Agent 在主区显示的 s-1 新开网页，主进程随后发出首次使用的通知。
  await panel.getByRole('button', { name: 'Collapse sidebar', exact: true }).click()
  await expect.poll(() => saved().expanded).toBe(false)
  const first = host.agentOpen('s-1', 'https://agent.test/')
  host.reveal('s-1', first.id)
  await expect.element(panel.getByRole('tab', { name: 'agent.test', exact: true })).toHaveAttribute('aria-selected', 'true')
  expect(saved()).toMatchObject({ active: 'browser:1', expanded: true })

  // 用户切到另一个 tab；Agent 再开网页：选中项与展开状态不变（主进程不再发首次使用的通知）。
  await panel.getByRole('tab', { name: 'Start', exact: true }).click()
  const userTab = 'start'
  await expect.poll(() => saved().active).toBe(userTab)
  host.agentOpen('s-1', 'https://second.test/')
  await expect.poll(() => tabTitles().length).toBe(3)
  expect(saved()).toMatchObject({ active: userTab, expanded: true })

  // 不在主区的 Session：通知被忽略，s-1 与 s-2 的右栏布局都不变。
  const other = host.agentOpen('s-2', 'https://other.test/')
  const otherLayout = () => JSON.parse(localStorage.getItem('coko.right-panel.v1.s-2') ?? 'null') as { expanded: boolean } | null
  await expect.poll(otherLayout).toMatchObject({ expanded: false })
  const before = otherLayout()
  host.reveal('s-2', other.id)
  expect(saved()).toMatchObject({ active: userTab, expanded: true })
  expect(otherLayout()).toEqual(before)
  expect(fixture.chat.getState().activeSessionId).toBe('s-1')
})

it('Agent 操作网页期间该网页的工具栏显示提示，不遮挡工具栏控件；操作结束后消失，其他网页不显示（BR-13）', async () => {
  const { panel, host, address, openWebPage, pages } = await renderApp()
  await openWebPage('alpha.test')
  pages[0]!.commit('https://alpha.test/', 'Alpha')
  const hint = panel.getByRole('status', { name: 'The agent is working on this page', exact: true })
  await expect.element(hint).not.toBeInTheDocument()
  host.agentActive([{ sessionId: 's-1', pageId: '1' }])
  await expect.element(hint).toBeVisible()
  // 提示在工具栏里，与地址栏、刷新等控件并列，不覆盖它们：用户照常输入网址。
  await expect.element(panel.getByRole('toolbar', { name: 'Browser' }).getByRole('status', { name: 'The agent is working on this page' })).toBeVisible()
  await address.fill('alpha.test/next')
  await userEvent.keyboard('{Enter}')
  expect(pages[0]!.calls.at(-1)).toBe('load https://alpha.test/next')
  const hintBox = hint.element().getBoundingClientRect()
  for (const control of [address.element(), panel.getByRole('button', { name: 'Reload' }).element()]) {
    const box = control.getBoundingClientRect()
    expect(hintBox.right <= box.left || hintBox.left >= box.right).toBe(true)
  }
  // 另一个网页不显示提示；调用结束（或 Run 中断）后提示消失。
  host.agentActive([{ sessionId: 's-2', pageId: '1' }])
  await expect.element(hint).not.toBeInTheDocument()
  host.agentActive([{ sessionId: 's-1', pageId: '1' }])
  await expect.element(hint).toBeVisible()
  host.agentActive([])
  await expect.element(hint).not.toBeInTheDocument()
})
