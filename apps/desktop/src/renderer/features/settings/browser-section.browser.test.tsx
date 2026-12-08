// 设置 → 浏览器（内置浏览器规格 BR-22、AC-40 的设置分区部分）：清除浏览数据带说明，执行前确认；取消不做任何事；
// 失败时显示应用级提示。清除本身（cookie、站点存储、缓存与网页重新加载）由 builtin-browser 的 Electron E2E 覆盖。
import '../../styles.css'
import { Toaster, toast } from '@coko/ui'
import { afterEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { I18nProvider } from '../../app/i18n.tsx'
import { BrowserSection } from './browser-section.tsx'

const COPY = {
  zh: {
    title: '浏览器',
    action: '清除浏览数据',
    hint: '清除内置浏览器的 cookie、站点数据和缓存，所有会话都会退出已登录的站点。',
    cancel: '取消',
    confirm: '清除',
    cleared: '已清除浏览数据',
    failed: '未能清除浏览数据，部分数据可能仍在，请重试。',
  },
  en: {
    title: 'Browser',
    action: 'Clear browsing data',
    hint: "Removes cookies, site data, and cache from the built-in browser. You'll be signed out everywhere.",
    cancel: 'Cancel',
    confirm: 'Clear',
    cleared: 'Browsing data cleared',
    failed: "Couldn't clear all browsing data. Some may remain; try again.",
  },
} as const

afterEach(async () => {
  document.documentElement.classList.remove('dark')
  await page.viewport(1280, 800)
  toast.dismiss()
  await vi.waitFor(() => {
    if (document.querySelector('[data-sonner-toast]')) throw new Error('toast still mounted')
  })
})

function renderSection(locale: 'zh' | 'en', clear: () => Promise<boolean>) {
  return render(
    <I18nProvider locale={locale}>
      <div className="w-full p-4">
        <BrowserSection clear={clear} />
      </div>
      <Toaster containerAriaLabel="Notifications" />
    </I18nProvider>,
  )
}

it('清除浏览数据带说明；取消不清除，确认后清除一次并提示完成', async () => {
  const clear = vi.fn<() => Promise<boolean>>(async () => true)
  const screen = await renderSection('zh', clear)
  const copy = COPY.zh
  await expect.element(screen.getByRole('heading', { name: copy.title })).toBeVisible()
  const button = screen.getByRole('button', { name: copy.action })
  await expect.element(button).toHaveAccessibleDescription(copy.hint)

  await button.click()
  const dialog = screen.getByRole('alertdialog')
  await expect.element(dialog).toHaveAccessibleDescription(copy.hint)
  await dialog.getByRole('button', { name: copy.cancel }).click()
  await expect.element(dialog).not.toBeInTheDocument()
  expect(clear).not.toHaveBeenCalled()

  await button.click()
  await screen.getByRole('alertdialog').getByRole('button', { name: copy.confirm, exact: true }).click()
  await expect.element(screen.getByText(copy.cleared)).toBeVisible()
  await expect.element(screen.getByRole('alertdialog')).not.toBeInTheDocument()
  expect(clear).toHaveBeenCalledTimes(1)
})

const failures: Array<[string, () => Promise<boolean>]> = [
  ['返回失败', async () => false],
  ['抛出异常', () => Promise.reject(new Error('ipc'))],
]
it.each(failures)('清除%s时显示应用级错误提示', async (_name, clear) => {
  const screen = await renderSection('en', clear)
  await screen.getByRole('button', { name: COPY.en.action }).click()
  await screen.getByRole('alertdialog').getByRole('button', { name: COPY.en.confirm, exact: true }).click()
  await expect.element(screen.getByText(COPY.en.failed)).toBeVisible()
  expect(document.body.textContent).not.toContain(COPY.en.cleared)
})

it.each(['zh', 'en'] as const)('%s：390px 不溢出，明暗主题下说明可读，键盘打开确认、Escape 取消、Enter 确认', async (locale) => {
  await page.viewport(390, 844)
  const clear = vi.fn<() => Promise<boolean>>(async () => true)
  const copy = COPY[locale]
  const screen = await renderSection(locale, clear)
  const hint = screen.getByText(copy.hint).element()
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  for (const dark of [false, true]) {
    document.documentElement.classList.toggle('dark', dark)
    expect(getComputedStyle(hint).color).not.toBe(getComputedStyle(document.body).backgroundColor)
  }
  const button = screen.getByRole('button', { name: copy.action }).element() as HTMLElement
  button.focus()
  await userEvent.keyboard('{Enter}')
  await expect.element(screen.getByRole('alertdialog')).toBeVisible()
  expect(screen.getByRole('alertdialog').element().getBoundingClientRect().right).toBeLessThanOrEqual(390)
  await userEvent.keyboard('{Escape}')
  await expect.element(screen.getByRole('alertdialog')).not.toBeInTheDocument()
  expect(clear).not.toHaveBeenCalled()
  await expect.poll(() => document.activeElement).toBe(button)

  await userEvent.keyboard('{Enter}')
  const confirm = screen.getByRole('alertdialog').getByRole('button', { name: copy.confirm, exact: true })
  ;(confirm.element() as HTMLElement).focus()
  await userEvent.keyboard('{Enter}')
  await expect.poll(() => clear.mock.calls.length).toBe(1)
})

it.each([
  ['zh', '从浏览器导入登录状态', '选择要导入的站点。只复制一次，之后不会同步。导入时系统可能会请求访问钥匙串。'],
  ['en', 'Import sign-ins from a browser', "Choose the sites to import. This is a one-time copy and won't stay in sync. macOS may ask for Keychain access."],
] as const)('%s：从浏览器导入登录状态的入口打开导入对话框（BR-23）', async (locale, title, hint) => {
  const screen = await renderSection(locale, async () => true)
  const button = screen.getByRole('button', { name: title })
  await expect.element(button).toHaveAccessibleDescription(hint)
  await button.click()
  const dialog = screen.getByRole('dialog', { name: title })
  await expect.element(dialog).toBeVisible()
  await userEvent.keyboard('{Escape}')
  await expect.element(dialog).not.toBeInTheDocument()
  await expect.poll(() => document.activeElement).toBe(button.element())
})
