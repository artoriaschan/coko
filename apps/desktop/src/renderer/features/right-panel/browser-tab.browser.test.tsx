// 右栏浏览器页（docs/subsystems/builtin-browser.md）：工具栏、地址栏校验与提示、加载中与加载失败。网页容器与主进程的网页列表用替身
// （testing/fake-web-page.tsx），断言浏览器页发给容器的命令与渲染出的文字、可访问名称；真实 <webview> 与地址拦截由 e2e/builtin-browser.e2e.test.ts 覆盖。
import '../../styles.css'
import type { Locale } from '@coko/i18n'
import { TooltipProvider } from '@coko/ui'
import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { page as browserPage, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { I18nProvider } from '../../app/i18n.tsx'
import { createFakeWebPage } from '../../testing/fake-web-page.tsx'
import { agentActivePagesStore, browserPageKey, connectBrowserPages } from '../browser/browser-pages.ts'
import { BLOCKED_EVENT, BrowserSurface, BrowserSurfaceContext, DOWNLOAD_BLOCKED_EVENT } from '../browser/browser-surface.tsx'
import { BrowserTab, browserPageLabel } from './browser-tab.tsx'

afterEach(() => {
  document.documentElement.classList.remove('dark')
})

/** 主进程替身里有一个新开的空白网页（s-1 的 1 号），浏览器页选中且显示；网页容器由应用级的 BrowserSurface 挂载。 */
async function setup(locale: Locale = 'en') {
  const fake = createFakeWebPage()
  await fake.host.createBrowserPage('s-1')
  onTestFinished(connectBrowserPages(fake.host))
  const screen = await render(
    <I18nProvider locale={locale}>
      <TooltipProvider>
        <BrowserSurfaceContext value={fake.Surface}>
          <div className="flex h-[600px] w-full flex-col">
            <BrowserTab sessionId="s-1" tabKey="browser:1" active />
          </div>
          <BrowserSurface />
        </BrowserSurfaceContext>
      </TooltipProvider>
    </I18nProvider>,
  )
  await expect.poll(() => fake.live.size).toBe(1)
  return { ...fake, screen }
}

const address = (screen: Awaited<ReturnType<typeof setup>>['screen']) => screen.getByRole('textbox', { name: 'Enter a URL' })

async function go(screen: Awaited<ReturnType<typeof setup>>['screen'], text: string) {
  await address(screen).fill(text)
  await userEvent.keyboard('{Enter}')
}

const rgb = (color: string) =>
  color
    .match(/[\d.]+/g)!
    .slice(0, 3)
    .map(Number) as [number, number, number]
const luminance = ([r, g, b]: [number, number, number]) => {
  const f = (c: number) => ((c /= 255) <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
}
/** 文字颜色对最近的不透明背景的对比度。 */
function contrastOf(el: Element): number {
  let node: Element | null = el
  let background = ''
  while (node && background === '') {
    const color = getComputedStyle(node).backgroundColor
    if (color !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(color)) background = color
    node = node.parentElement
  }
  if (background === '') background = getComputedStyle(document.documentElement).backgroundColor
  const [x, y] = [luminance(rgb(getComputedStyle(el).color)), luminance(rgb(background))].sort((p, q) => q - p)
  return (x! + 0.05) / (y! + 0.05)
}

describe('浏览器页', () => {
  it('没有网页时只有地址栏可用；输入非网址与非 http(s) 地址不导航并提示', async () => {
    const { screen, page } = await setup()
    for (const name of ['Back', 'Forward', 'Reload', 'Open in system browser'])
      await expect.element(screen.getByRole('button', { name, exact: true })).toBeDisabled()
    await expect.element(address(screen)).toHaveAttribute('placeholder', 'Enter a URL')

    await go(screen, 'not a url')
    await expect.element(screen.getByRole('alert')).toHaveTextContent('Enter a URL that starts with http or https.')
    await expect.element(address(screen)).toHaveAccessibleDescription('Enter a URL that starts with http or https.')
    await go(screen, 'file:///etc/hosts')
    await expect.element(screen.getByRole('alert')).toHaveTextContent("The built-in browser can't open this address.")
    // 继续输入清除提示。
    await userEvent.keyboard('x')
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument()
    expect(page.calls).toEqual([])
  })

  it('补 https:// 后加载；按钮的可用状态跟随页面历史，加载中刷新变为停止', async () => {
    const { screen, page } = await setup()
    await go(screen, 'example.test/a')
    await expect.poll(() => page.calls).toEqual(['load https://example.test/a'])

    page.emit('did-start-loading')
    await expect.element(screen.getByRole('status', { name: 'Loading' })).toBeInTheDocument()
    await screen.getByRole('button', { name: 'Stop', exact: true }).click()
    expect(page.calls.at(-1)).toBe('stop')
    page.commit('https://example.test/a', 'Page A')
    await expect.element(screen.getByRole('button', { name: 'Reload', exact: true })).toBeEnabled()
    await expect.element(screen.getByRole('status', { name: 'Loading' })).not.toBeInTheDocument()
    await expect.element(address(screen)).toHaveValue('https://example.test/a')
    await expect.element(screen.getByRole('button', { name: 'Back', exact: true })).toBeDisabled()
    await expect.element(screen.getByRole('button', { name: 'Forward', exact: true })).toBeDisabled()

    await go(screen, 'http://127.0.0.1:3000/b')
    expect(page.calls.at(-1)).toBe('load http://127.0.0.1:3000/b')
    page.commit('http://127.0.0.1:3000/b', 'Page B')
    await expect.element(screen.getByRole('button', { name: 'Back', exact: true })).toBeEnabled()
    await screen.getByRole('button', { name: 'Back', exact: true }).click()
    expect(page.calls.at(-1)).toBe('back')
    page.go(-1)
    await expect.element(address(screen)).toHaveValue('https://example.test/a')
    await expect.element(screen.getByRole('button', { name: 'Forward', exact: true })).toBeEnabled()
    await expect.element(screen.getByRole('button', { name: 'Back', exact: true })).toBeDisabled()
    await screen.getByRole('button', { name: 'Forward', exact: true }).click()
    await screen.getByRole('button', { name: 'Reload', exact: true }).click()
    expect(page.calls.slice(-2)).toEqual(['forward', 'reload'])
  })

  it('「在系统浏览器中打开」交出当前网址；Escape 放弃地址栏里未提交的输入', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null)
    try {
      const { screen, page } = await setup()
      await go(screen, 'example.test')
      page.commit('https://example.test/', 'Example')
      await screen.getByRole('button', { name: 'Open in system browser' }).click()
      expect(open).toHaveBeenCalledWith('https://example.test/', '_blank', 'noopener')
      await address(screen).fill('typed but not submitted')
      await userEvent.keyboard('{Escape}')
      await expect.element(address(screen)).toHaveValue('https://example.test/')
    } finally {
      open.mockRestore()
    }
  })

  it('加载失败显示原因与重试，重试重新加载失败的网址；被拦截的地址显示拒绝原因', async () => {
    const { screen, page } = await setup()
    await go(screen, 'unreachable.test')
    page.emit('did-start-loading')
    // 子框架失败与主动中止不算加载失败。
    page.emit('did-fail-load', { errorCode: -105, errorDescription: 'ERR_NAME_NOT_RESOLVED', validatedURL: 'https://ads.test/', isMainFrame: false })
    page.emit('did-fail-load', { errorCode: -3, errorDescription: 'ERR_ABORTED', validatedURL: 'https://unreachable.test/', isMainFrame: true })
    await expect.element(screen.getByText("This page couldn't be loaded")).not.toBeInTheDocument()
    page.emit('did-fail-load', { errorCode: -105, errorDescription: 'ERR_NAME_NOT_RESOLVED', validatedURL: 'https://unreachable.test/', isMainFrame: true })
    page.emit('did-stop-loading')
    await expect.element(screen.getByText("This page couldn't be loaded")).toBeInTheDocument()
    await expect.element(screen.getByText('ERR_NAME_NOT_RESOLVED')).toBeInTheDocument()
    await screen.getByRole('button', { name: 'Retry' }).click()
    expect(page.calls.at(-1)).toBe('load https://unreachable.test/')
    page.emit('did-start-loading')
    await expect.element(screen.getByText("This page couldn't be loaded")).not.toBeInTheDocument()
  })

  it('主进程拦下导航、Chromium 拒绝 file: 时提示被拦截，网页留在原处', async () => {
    const { screen, page } = await setup()
    await go(screen, 'example.test')
    page.commit('https://example.test/', 'Example')
    page.emit('console-message', { level: 3, message: 'Uncaught ReferenceError: x is not defined' })
    expect(screen.getByRole('alert').query()).toBeNull()
    page.emit('console-message', { level: 3, message: 'Not allowed to load local resource: file:///etc/hosts' })
    await expect.element(screen.getByRole('alert')).toHaveTextContent("The built-in browser can't open this address.")
    await address(screen).click()
    await userEvent.keyboard('{Escape}')
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument()
    page.emit(BLOCKED_EVENT)
    await expect.element(screen.getByRole('alert')).toHaveTextContent("The built-in browser can't open this address.")
    await expect.element(address(screen)).toHaveValue('https://example.test/')
  })

  it('下载被拒时提示改用系统浏览器；提示可以关闭，不遮挡工具栏', async () => {
    const { screen, page } = await setup()
    await go(screen, 'example.test')
    page.commit('https://example.test/', 'Example')
    page.emit(DOWNLOAD_BLOCKED_EVENT)
    const alert = screen.getByRole('alert')
    await expect.element(alert).toHaveTextContent("Downloads aren't supported here. Open this page in your system browser instead.")
    expect(alert.element().getBoundingClientRect().top).toBeGreaterThanOrEqual(screen.getByRole('toolbar').element().getBoundingClientRect().bottom)
    await screen.getByRole('button', { name: 'Dismiss' }).click()
    await expect.element(screen.getByRole('alert')).not.toBeInTheDocument()
    await expect.element(address(screen)).toHaveValue('https://example.test/')
  })

  it('中文文案', async () => {
    const { screen } = await setup('zh')
    await expect.element(screen.getByRole('textbox', { name: '输入网址' })).toBeInTheDocument()
    for (const name of ['后退', '前进', '刷新', '在系统浏览器中打开'])
      await expect.element(screen.getByRole('button', { name, exact: true })).toBeInTheDocument()
    await screen.getByRole('textbox', { name: '输入网址' }).fill('not a url')
    await userEvent.keyboard('{Enter}')
    await expect.element(screen.getByRole('alert')).toHaveTextContent('请输入以 http 或 https 开头的网址。')
    await expect.element(screen.getByRole('button', { name: '关闭提示' })).toBeInTheDocument()
  })

  it('键盘可达：Tab 依次经过可用的控件，回车提交地址', async () => {
    const { screen, page } = await setup()
    await userEvent.tab()
    await expect.element(address(screen)).toHaveFocus()
    await userEvent.keyboard('example.test{Enter}')
    await expect.poll(() => page.calls).toEqual(['load https://example.test/'])
  })

  it.each(['light', 'dark'] as const)('390px（%s）：工具栏不溢出，提示与失败原因对比度 ≥ 4.5:1', async (theme) => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    await browserPage.viewport(390, 700)
    try {
      const { screen, page } = await setup()
      await go(screen, 'not a url')
      const toolbar = screen.getByRole('toolbar').element() as HTMLElement
      expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth)
      for (const control of toolbar.querySelectorAll('button, input')) expect(control.getBoundingClientRect().right).toBeLessThanOrEqual(390)
      expect(contrastOf(screen.getByRole('alert').element())).toBeGreaterThanOrEqual(4.5)
      await go(screen, 'unreachable.test')
      page.emit('did-fail-load', { errorCode: -105, errorDescription: 'ERR_NAME_NOT_RESOLVED', validatedURL: 'https://unreachable.test/', isMainFrame: true })
      await expect.element(screen.getByText('ERR_NAME_NOT_RESOLVED')).toBeInTheDocument()
      expect(contrastOf(screen.getByText('ERR_NAME_NOT_RESOLVED').element())).toBeGreaterThanOrEqual(4.5)
      expect(contrastOf(screen.getByText("This page couldn't be loaded").element())).toBeGreaterThanOrEqual(4.5)
    } finally {
      await browserPage.viewport(1280, 800)
    }
  })
})

describe('Agent 操作提示（BR-13）', () => {
  it.each([
    ['zh', 'dark', 'Agent 正在操作这个网页'],
    ['en', 'light', 'The agent is working on this page'],
  ] as const)('390px（%s、%s）：提示在工具栏内截断，不溢出、不遮挡地址栏，可访问名称为全文，对比度 ≥ 4.5:1', async (locale, theme, text) => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
    await browserPage.viewport(390, 700)
    try {
      const { screen } = await setup(locale)
      agentActivePagesStore.setState(new Set([browserPageKey('s-1', '1')]), true)
      onTestFinished(() => agentActivePagesStore.setState(new Set(), true))
      const hint = screen.getByRole('status', { name: text, exact: true })
      await expect.element(hint).toBeVisible()
      const toolbar = screen.getByRole('toolbar').element() as HTMLElement
      expect(toolbar.scrollWidth).toBeLessThanOrEqual(toolbar.clientWidth)
      const box = hint.element().getBoundingClientRect()
      expect(box.right).toBeLessThanOrEqual(390)
      const field = screen
        .getByRole('textbox', { name: /^(输入网址|Enter a URL)$/ })
        .element()
        .getBoundingClientRect()
      expect(box.left >= field.right || box.right <= field.left).toBe(true)
      expect(contrastOf(hint.element())).toBeGreaterThanOrEqual(4.5)
    } finally {
      await browserPage.viewport(1280, 800)
    }
  })
})

describe('从浏览器导入登录状态（BR-23）', () => {
  it.each([
    ['en', 'More', 'Import sign-ins from a browser…', 'Import sign-ins from a browser'],
    ['zh', '更多', '从浏览器导入登录状态…', '从浏览器导入登录状态'],
  ] as const)('%s：工具栏的更多菜单打开导入对话框，键盘可达', async (locale, more, item, title) => {
    const { screen } = await setup(locale)
    const button = screen.getByRole('button', { name: more, exact: true })
    await expect.element(button).toBeEnabled()
    const trigger = button.element() as HTMLElement
    trigger.focus()
    await userEvent.keyboard('{Enter}')
    await expect.element(screen.getByRole('menuitem', { name: item })).toBeVisible()
    await userEvent.keyboard('{Enter}')
    const dialog = screen.getByRole('dialog', { name: title })
    await expect.element(dialog).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await expect.element(dialog).not.toBeInTheDocument()
    await expect.poll(() => document.activeElement).toBe(trigger)
  })
})

describe('browserPageLabel', () => {
  it('页面标题优先；没有标题（Chromium 以网址代替）时为主机名；没有网页时为空', () => {
    expect(browserPageLabel('Docs', 'https://example.test/docs')).toBe('Docs')
    expect(browserPageLabel('example.test/docs', 'https://example.test/docs')).toBe('example.test')
    expect(browserPageLabel('', 'http://127.0.0.1:3000/x')).toBe('127.0.0.1')
    expect(browserPageLabel('', '')).toBeNull()
  })
})
