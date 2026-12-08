// 从浏览器导入登录状态的对话框（内置浏览器规格 BR-23 至 BR-26、AC-40 的导入对话框部分）：来源与用户配置只有一个时跳过选择，
// 域名可搜索、勾选，确认后才调用导入（此时 main 才读钥匙串），结果与失败以应用级提示给出。导入本身由 Electron E2E 覆盖。
import '../../styles.css'
import { Toaster, toast } from '@coko/ui'
import * as React from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import type { BrowserImportDomains, BrowserImportResult, BrowserImportSource } from '../../../shared/bridge.ts'
import { I18nProvider } from '../../app/i18n.tsx'
import { ImportSignInsDialog, type ImportApi } from './import-sign-ins-dialog.tsx'

const COPY = {
  zh: {
    title: '从浏览器导入登录状态',
    hint: '选择要导入的站点。只复制一次，之后不会同步。导入时系统可能会请求访问钥匙串。',
    search: '搜索站点',
    confirm: '导入',
    cancel: '取消',
    source: '来源',
    done: '已导入 3 条，跳过 1 条。',
    denied: '没有获得钥匙串授权，未导入任何内容。',
    unreadable: '无法读取浏览器的数据，未导入任何内容。',
    noSources: '没有找到可以导入的浏览器，目前支持 Google Chrome。',
    noMatch: '没有匹配的站点',
  },
  en: {
    title: 'Import sign-ins from a browser',
    hint: "Choose the sites to import. This is a one-time copy and won't stay in sync. macOS may ask for Keychain access.",
    search: 'Search sites',
    confirm: 'Import',
    cancel: 'Cancel',
    source: 'Source',
    done: 'Imported 3, skipped 1.',
    denied: 'Keychain access was denied. Nothing was imported.',
    unreadable: "Couldn't read the browser's data. Nothing was imported.",
    noSources: 'No browser to import from was found. Google Chrome is supported.',
    noMatch: 'No matching sites',
  },
} as const

const ONE: BrowserImportSource[] = [{ id: 'chrome', name: 'Google Chrome', profiles: [{ id: 'Default', name: 'Person 1' }] }]
const TWO: BrowserImportSource[] = [
  {
    id: 'chrome',
    name: 'Google Chrome',
    profiles: [
      { id: 'Default', name: 'Person 1' },
      { id: 'Profile 2', name: 'Work' },
    ],
  },
]
const DOMAINS: Record<string, string[]> = { Default: ['a.test', 'b.test', 'github.com'], 'Profile 2': ['work.example.test'] }

afterEach(async () => {
  document.documentElement.classList.remove('dark')
  await page.viewport(1280, 800)
  toast.dismiss()
  await vi.waitFor(() => {
    if (document.querySelector('[data-sonner-toast]')) throw new Error('toast still mounted')
  })
})

function fakeApi(sources: BrowserImportSource[], result: BrowserImportResult = { ok: true, imported: 3, skipped: 1 }) {
  return {
    listSources: vi.fn<ImportApi['listSources']>(async () => sources),
    listDomains: vi.fn<ImportApi['listDomains']>(async (_source, profile): Promise<BrowserImportDomains> => ({ ok: true, domains: DOMAINS[profile] ?? [] })),
    importCookies: vi.fn<ImportApi['importCookies']>(async (): Promise<BrowserImportResult> => result),
  } satisfies ImportApi
}

function Harness({ api, locale }: { api: ImportApi; locale: 'zh' | 'en' }) {
  const [open, setOpen] = React.useState(false)
  return (
    <I18nProvider locale={locale}>
      <button type="button" onClick={() => setOpen(true)}>
        open
      </button>
      <ImportSignInsDialog open={open} onOpenChange={setOpen} api={api} />
      <Toaster containerAriaLabel="Notifications" />
    </I18nProvider>
  )
}

async function openDialog(api: ImportApi, locale: 'zh' | 'en' = 'zh') {
  const screen = await render(<Harness api={api} locale={locale} />)
  await screen.getByRole('button', { name: 'open' }).click()
  await expect.element(screen.getByRole('dialog', { name: COPY[locale].title })).toBeVisible()
  return screen
}

it('只有一个来源和用户配置时不显示选择；搜索、勾选后确认才导入，结果以提示给出并关闭', async () => {
  const api = fakeApi(ONE)
  const screen = await openDialog(api)
  const dialog = screen.getByRole('dialog')
  await expect.element(dialog).toHaveAccessibleDescription(COPY.zh.hint)
  await expect.element(dialog.getByRole('checkbox', { name: 'a.test' })).toBeVisible()
  expect(dialog.getByRole('button', { name: new RegExp(COPY.zh.source) }).query()).toBeNull()
  expect(api.listDomains).toHaveBeenCalledWith('chrome', 'Default')

  const confirm = dialog.getByRole('button', { name: COPY.zh.confirm, exact: true })
  await expect.element(confirm).toBeDisabled()
  await dialog.getByRole('searchbox', { name: COPY.zh.search }).fill('git')
  await expect.element(dialog.getByRole('checkbox', { name: 'a.test' })).not.toBeInTheDocument()
  await dialog.getByRole('checkbox', { name: 'github.com' }).click()
  await dialog.getByRole('searchbox', { name: COPY.zh.search }).fill('zzz')
  await expect.element(dialog.getByText(COPY.zh.noMatch)).toBeVisible()
  await dialog.getByRole('searchbox', { name: COPY.zh.search }).fill('')
  await dialog.getByRole('checkbox', { name: 'a.test' }).click()
  expect(api.importCookies).not.toHaveBeenCalled()

  await confirm.click()
  await expect.element(screen.getByText(COPY.zh.done)).toBeVisible()
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument()
  expect(api.importCookies).toHaveBeenCalledExactlyOnceWith('chrome', 'Default', ['a.test', 'github.com'])
})

it('多个用户配置时可以选择，切换后列出该配置的域名', async () => {
  const api = fakeApi(TWO)
  const screen = await openDialog(api, 'en')
  const dialog = screen.getByRole('dialog')
  const picker = dialog.getByRole('button', { name: /Source/ })
  await expect.element(picker).toHaveTextContent('Google Chrome · Person 1')
  await picker.click()
  await screen.getByRole('menuitemradio', { name: 'Google Chrome · Work' }).click()
  await expect.element(dialog.getByRole('checkbox', { name: 'work.example.test' })).toBeVisible()
  await expect.element(dialog.getByRole('checkbox', { name: 'a.test' })).not.toBeInTheDocument()
  expect(api.listDomains).toHaveBeenLastCalledWith('chrome', 'Profile 2')
  await dialog.getByRole('button', { name: COPY.en.cancel }).click()
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument()
  expect(api.importCookies).not.toHaveBeenCalled()
})

it('本机没有可用来源时说明原因，不能导入', async () => {
  const screen = await openDialog(fakeApi([]))
  const dialog = screen.getByRole('dialog')
  await expect.element(dialog.getByText(COPY.zh.noSources)).toBeVisible()
  expect(dialog.getByRole('button', { name: COPY.zh.confirm, exact: true }).query()).toBeNull()
  await dialog.getByRole('button', { name: COPY.zh.cancel }).click()
})

it('来源数据读不出时在列表处说明', async () => {
  const api = fakeApi(ONE)
  api.listDomains.mockResolvedValue({ ok: false, reason: 'unreadable' })
  const screen = await openDialog(api)
  await expect.element(screen.getByRole('dialog').getByText(COPY.zh.unreadable)).toBeVisible()
  await screen.getByRole('dialog').getByRole('button', { name: COPY.zh.cancel }).click()
})

const failures: Array<['denied' | 'unreadable', 'zh' | 'en']> = [
  ['denied', 'zh'],
  ['unreadable', 'en'],
]
it.each(failures)('导入失败（%s）时提示原因，对话框与勾选保留，可以重试', async (reason, locale) => {
  const api = fakeApi(ONE, { ok: false, reason })
  const screen = await openDialog(api, locale)
  const dialog = screen.getByRole('dialog')
  await dialog.getByRole('checkbox', { name: 'b.test' }).click()
  await dialog.getByRole('button', { name: COPY[locale].confirm, exact: true }).click()
  await expect.element(screen.getByText(COPY[locale][reason])).toBeVisible()
  await expect.element(dialog.getByRole('checkbox', { name: 'b.test' })).toBeChecked()
  await dialog.getByRole('button', { name: COPY[locale].confirm, exact: true }).click()
  await expect.poll(() => api.importCookies.mock.calls.length).toBe(2)
  await dialog.getByRole('button', { name: COPY[locale].cancel }).click()
})

it.each(['zh', 'en'] as const)('%s：390px 不溢出，明暗主题下说明可读，键盘完成搜索、勾选与导入', async (locale) => {
  await page.viewport(390, 844)
  const api = fakeApi(TWO)
  const screen = await openDialog(api, locale)
  const dialog = screen.getByRole('dialog')
  await expect.element(dialog.getByRole('checkbox', { name: 'a.test' })).toBeVisible()
  expect(dialog.element().getBoundingClientRect().right).toBeLessThanOrEqual(390)
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(390)
  const hint = dialog.getByText(COPY[locale].hint).element()
  for (const dark of [false, true]) {
    document.documentElement.classList.toggle('dark', dark)
    expect(getComputedStyle(hint).color).not.toBe(getComputedStyle(dialog.element()).backgroundColor)
  }
  ;(dialog.getByRole('searchbox', { name: COPY[locale].search }).element() as HTMLElement).focus()
  await userEvent.keyboard('b.t')
  await userEvent.keyboard('{Tab}')
  expect(document.activeElement).toBe(dialog.getByRole('checkbox', { name: 'b.test' }).element())
  await userEvent.keyboard(' ')
  await expect.element(dialog.getByRole('checkbox', { name: 'b.test' })).toBeChecked()
  await userEvent.keyboard('{Tab}')
  await userEvent.keyboard('{Tab}')
  expect(document.activeElement).toBe(dialog.getByRole('button', { name: COPY[locale].confirm, exact: true }).element())
  await userEvent.keyboard('{Enter}')
  await expect.poll(() => api.importCookies.mock.calls).toEqual([['chrome', 'Default', ['b.test']]])
  await expect.element(screen.getByRole('dialog')).not.toBeInTheDocument()
})
