// 右栏的多个网页 tab（BR-04、BR-16）：同一 Session 可以同时打开多个网页，每个网页一个 tab，标题随页面；
// 切换、排序、全屏与展开收起不重新挂载网页容器，关闭即销毁；页面请求的新窗口成为同一 Session 的新 tab。
// 网页容器用替身（testing/fake-web-page.tsx）；真实 <webview> 与新窗口的主进程处理由 e2e/builtin-browser.e2e.test.ts 覆盖。
import '../../styles.css'
import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { App } from '../../app/app.tsx'
import { createAppearanceStore } from '../../app/appearance-store.ts'
import { createConnectionStore } from '../../app/connection-store.ts'
import { createPreferences } from '../../app/preferences.ts'
import { createSettingsPageStore } from '../../app/settings-page-store.ts'
import { createFakeWebPage } from '../../testing/fake-web-page.tsx'
import { createFixtureChat } from '../../testing/fixture-chat.ts'
import { BrowserSurfaceContext, OPEN_WINDOW_EVENT } from './browser-tab.tsx'

async function renderApp() {
  await page.viewport(1280, 800)
  const fake = createFakeWebPage()
  const fixture = createFixtureChat()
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
  const saved = () => JSON.parse(localStorage.getItem('coko.right-panel.v1.s-1')!) as { tabs: string[]; active: string }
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
  return { ...fake, panel, tabTitles, saved, address, openWebPage }
}

it('opens several web pages in one Session, each navigating on its own with the page title as its tab title', async () => {
  const { panel, pages, mounts, tabTitles, saved, address, openWebPage } = await renderApp()
  await openWebPage('alpha.test')
  pages[0]!.commit('https://alpha.test/', 'Alpha')
  await openWebPage('beta.test')
  await expect.poll(() => pages.length).toBe(2)
  pages[1]!.commit('https://beta.test/', 'Beta')
  await expect.poll(tabTitles).toEqual(['Alpha', 'Beta'])
  expect(mounts).toEqual(['https://alpha.test/', 'https://beta.test/'])
  expect(saved().tabs).toEqual([expect.stringMatching(/^browser:.+/), expect.stringMatching(/^browser:.+/)])
  await expect.element(panel.getByRole('tab', { name: 'Beta', exact: true })).toHaveAttribute('aria-selected', 'true')

  // 各自独立导航：在 Alpha 里输入网址只发给 Alpha 的容器。
  await panel.getByRole('tab', { name: 'Alpha', exact: true }).click()
  await expect.element(address).toHaveValue('https://alpha.test/')
  await address.fill('alpha.test/next')
  await userEvent.keyboard('{Enter}')
  expect(pages[0]!.calls).toEqual(['load https://alpha.test/next'])
  expect(pages[1]!.calls).toEqual([])
  pages[0]!.commit('https://alpha.test/next', 'Alpha next')
  await expect.poll(tabTitles).toEqual(['Alpha next', 'Beta'])
})

it('keeps unselected web pages mounted through tab switches, reordering, fullscreen and collapse, and destroys a page when its tab closes', async () => {
  const { panel, pages, live, mounts, tabTitles, saved, address, openWebPage } = await renderApp()
  for (const [index, name] of ['One', 'Two', 'Three'].entries()) {
    await openWebPage(`${name.toLowerCase()}.test`)
    await expect.poll(() => pages.length).toBe(index + 1)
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
  expect(mounts).toHaveLength(3)
  expect(live.size).toBe(3)
  expect(pages.flatMap((page) => page.calls)).toEqual([])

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
  const { panel, pages, mounts, tabTitles, saved, address, openWebPage } = await renderApp()
  await openWebPage('opener.test')
  pages[0]!.commit('https://opener.test/', 'Opener')
  pages[0]!.emit(OPEN_WINDOW_EVENT, { url: 'https://opened.test/popup' })
  await expect.poll(() => mounts).toEqual(['https://opener.test/', 'https://opened.test/popup'])
  pages[1]!.commit('https://opened.test/popup', 'Popup')
  await expect.poll(tabTitles).toEqual(['Opener', 'Popup'])
  expect(saved().active).toBe(saved().tabs[0])
  await expect.element(address).toHaveValue('https://opener.test/')
  await panel.getByRole('tab', { name: 'Popup', exact: true }).click()
  await expect.element(address).toHaveValue('https://opened.test/popup')
  expect(pages[1]!.calls).toEqual([])
})
