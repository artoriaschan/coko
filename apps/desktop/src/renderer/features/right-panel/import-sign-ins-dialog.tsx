import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  Input,
  toast,
} from '@coko/ui'
import { IconChevronDown, IconLoader2 } from '@tabler/icons-react'
import * as React from 'react'
import type { BrowserImportDomains, BrowserImportResult, BrowserImportSource } from '../../../shared/bridge.ts'
import { useI18n } from '../../app/i18n.tsx'

/** 对话框用到的 main 能力；Browser Mode 中由替身实现。 */
export interface ImportApi {
  listSources(): Promise<BrowserImportSource[]>
  listDomains(sourceId: BrowserImportSource['id'], profileId: string): Promise<BrowserImportDomains>
  importCookies(sourceId: BrowserImportSource['id'], profileId: string, domains: readonly string[]): Promise<BrowserImportResult>
}

const bridgeApi: ImportApi = {
  listSources: async () => (await window.coko?.listImportSources()) ?? [],
  listDomains: async (sourceId, profileId) => (await window.coko?.listImportDomains(sourceId, profileId)) ?? { ok: false, reason: 'unreadable' },
  importCookies: async (sourceId, profileId, domains) =>
    (await window.coko?.importCookies(sourceId, profileId, domains)) ?? { ok: false, reason: 'unreadable' },
}

interface Choice {
  sourceId: BrowserImportSource['id']
  profileId: string
  label: string
}
const choiceKey = (choice: Choice) => `${choice.sourceId}/${choice.profileId}`

/** 域名列表的状态：读取中、读不出、已列出。 */
type DomainList = { state: 'loading' } | { state: 'unreadable' } | { state: 'ready'; domains: readonly string[] }

/**
 * 从浏览器导入登录状态（BR-23 至 BR-26）：选择来源浏览器与用户配置（只有一个时不显示选择）→ 搜索并勾选域名 → 导入。
 * 列出域名不读密钥；点导入时 main 才读来源的密钥（可能弹出钥匙串授权框）。成功时提示条数并关闭；失败时提示原因，保留勾选以便重试。
 */
export function ImportSignInsDialog({
  open,
  onOpenChange,
  api = bridgeApi,
  children,
  returnFocus,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  api?: ImportApi
  /** 打开对话框的按钮；关闭后焦点回到它。 */
  children?: React.ReactNode
  /** 没有触发按钮时（从菜单打开）关闭后焦点回到的元素。 */
  returnFocus?: React.RefObject<HTMLElement | null>
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {children !== undefined && <DialogTrigger asChild>{children}</DialogTrigger>}
      {open && <ImportSignIns api={api} onDone={() => onOpenChange(false)} returnFocus={returnFocus} />}
    </Dialog>
  )
}

function ImportSignIns({ api, onDone, returnFocus }: { api: ImportApi; onDone: () => void; returnFocus?: React.RefObject<HTMLElement | null> }) {
  const { t } = useI18n()
  const pickerLabelId = React.useId()
  const pickerId = React.useId()
  const [choices, setChoices] = React.useState<Choice[] | null>(null)
  const [choice, setChoice] = React.useState<Choice | null>(null)
  const [list, setList] = React.useState<DomainList>({ state: 'loading' })
  const [query, setQuery] = React.useState('')
  const [selected, setSelected] = React.useState<ReadonlySet<string>>(new Set())
  const [importing, setImporting] = React.useState(false)

  React.useEffect(() => {
    let current = true
    void api
      .listSources()
      .catch(() => [])
      .then((sources) => {
        if (!current) return
        const all = sources.flatMap((source) =>
          source.profiles.map((profile) => ({ sourceId: source.id, profileId: profile.id, label: `${source.name} · ${profile.name}` })),
        )
        setChoices(all)
        setChoice(all[0] ?? null)
      })
    return () => {
      current = false
    }
  }, [api])

  React.useEffect(() => {
    if (choice === null) return
    let current = true
    setList({ state: 'loading' })
    setSelected(new Set())
    void api
      .listDomains(choice.sourceId, choice.profileId)
      .catch((): BrowserImportDomains => ({ ok: false, reason: 'unreadable' }))
      .then((result) => {
        if (current) setList(result.ok ? { state: 'ready', domains: result.domains } : { state: 'unreadable' })
      })
    return () => {
      current = false
    }
  }, [api, choice])

  const domains = list.state === 'ready' ? list.domains : []
  const needle = query.trim().toLowerCase()
  const visible = needle === '' ? domains : domains.filter((domain) => domain.includes(needle))
  const toggle = (domain: string, checked: boolean) =>
    setSelected((previous) => {
      const next = new Set(previous)
      if (checked) next.add(domain)
      else next.delete(domain)
      return next
    })

  const confirm = async () => {
    if (choice === null) return
    setImporting(true)
    const result = await api
      .importCookies(
        choice.sourceId,
        choice.profileId,
        domains.filter((domain) => selected.has(domain)),
      )
      .catch((): BrowserImportResult => ({ ok: false, reason: 'unreadable' }))
    setImporting(false)
    if (!result.ok) {
      toast.error(t(result.reason === 'denied' ? 'browser.importDenied' : 'browser.importUnreadable'))
      return
    }
    toast.success(t('browser.importDone', { n: String(result.imported), m: String(result.skipped) }))
    onDone()
  }

  const status = (text: string) => <p className="px-1 py-6 text-center text-ui-small text-muted-foreground">{text}</p>

  return (
    <DialogContent
      data-import-sign-ins
      className="max-w-[440px] gap-3 p-5"
      onInteractOutside={(event) => importing && event.preventDefault()}
      onEscapeKeyDown={(event) => importing && event.preventDefault()}
      onCloseAutoFocus={(event) => {
        if (!returnFocus?.current) return
        event.preventDefault()
        returnFocus.current.focus()
      }}
    >
      <DialogTitle>{t('browser.importTitle')}</DialogTitle>
      <DialogDescription>{t('browser.importHint')}</DialogDescription>
      {choices === null ? (
        <p role="status" aria-label={t('browser.importLoading')} className="flex justify-center py-6 text-muted-foreground">
          <IconLoader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
        </p>
      ) : choices.length === 0 || choice === null ? (
        status(t('browser.importNoSources'))
      ) : (
        <>
          {choices.length > 1 && (
            <div className="flex min-w-0 items-center gap-2">
              <span id={pickerLabelId} className="shrink-0 text-ui-body text-muted-foreground">
                {t('browser.importSource')}
              </span>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button id={pickerId} variant="outline" size="sm" aria-labelledby={`${pickerLabelId} ${pickerId}`} disabled={importing} className="min-w-0">
                    <span className="truncate">{choice.label}</span>
                    <IconChevronDown aria-hidden className="size-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start">
                  <DropdownMenuRadioGroup
                    value={choiceKey(choice)}
                    onValueChange={(value) => setChoice(choices.find((item) => choiceKey(item) === value) ?? choice)}
                  >
                    {choices.map((item) => (
                      <DropdownMenuRadioItem key={choiceKey(item)} value={choiceKey(item)}>
                        {item.label}
                      </DropdownMenuRadioItem>
                    ))}
                  </DropdownMenuRadioGroup>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
          <Input
            type="search"
            aria-label={t('browser.importSearch')}
            placeholder={t('browser.importSearch')}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="max-h-[280px] min-h-[120px] overflow-y-auto rounded-md border-hairline border-border">
            {list.state === 'loading' ? (
              <p role="status" aria-label={t('browser.importLoading')} className="flex justify-center py-6 text-muted-foreground">
                <IconLoader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" />
              </p>
            ) : list.state === 'unreadable' ? (
              status(t('browser.importUnreadable'))
            ) : domains.length === 0 ? (
              status(t('browser.importNoDomains'))
            ) : visible.length === 0 ? (
              status(t('browser.importNoMatch'))
            ) : (
              <ul className="flex flex-col py-1">
                {visible.map((domain) => (
                  <DomainRow key={domain} domain={domain} checked={selected.has(domain)} disabled={importing} onChange={toggle} />
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      <div className="flex justify-end gap-2 pt-1">
        <Button variant="outline" disabled={importing} onClick={onDone}>
          {t('browser.importCancel')}
        </Button>
        {choice !== null && (
          <Button disabled={importing || selected.size === 0} onClick={() => void confirm()}>
            {importing && <IconLoader2 aria-hidden className="animate-spin motion-reduce:animate-none" />}
            {t('browser.importConfirm')}
          </Button>
        )}
      </div>
    </DialogContent>
  )
}

function DomainRow({
  domain,
  checked,
  disabled,
  onChange,
}: {
  domain: string
  checked: boolean
  disabled: boolean
  onChange: (domain: string, checked: boolean) => void
}) {
  const id = React.useId()
  return (
    <li className="flex items-center gap-2 px-3 py-1.5">
      <Checkbox id={id} checked={checked} disabled={disabled} onCheckedChange={(value) => onChange(domain, value === true)} />
      <label htmlFor={id} title={domain} className="min-w-0 flex-1 truncate text-ui-body">
        {domain}
      </label>
    </li>
  )
}
