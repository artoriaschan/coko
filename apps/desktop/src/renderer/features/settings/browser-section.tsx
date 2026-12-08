import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger, toast } from '@coko/ui'
import { IconLoader2 } from '@tabler/icons-react'
import * as React from 'react'
import type { Theme } from '../../app/appearance-store.ts'
import { useI18n } from '../../app/i18n.tsx'
import { ImportSignInsDialog } from '../right-panel/import-sign-ins-dialog.tsx'
import { SettingsCard } from './settings-page.tsx'

const clearBrowsingData = async () => (await window.coko?.clearBrowsingData()) ?? false

/**
 * 设置 → 浏览器：从本机浏览器导入登录状态（BR-23，与浏览器页更多菜单打开同一个对话框）；
 * 清除浏览数据（BR-22）：清除内置浏览器分区的 cookie、站点存储和缓存，执行前确认。确认后由 main 清除并重新加载所有网页容器；
 * 结果以应用级提示给出，失败时提示可能有残留并可重试（清除可重复执行）。
 */
export function BrowserSection({ clear = clearBrowsingData }: { theme?: Theme; clear?: () => Promise<boolean> }) {
  const { t } = useI18n()
  const hintId = React.useId()
  const importHintId = React.useId()
  const [importing, setImporting] = React.useState(false)
  const [open, setOpen] = React.useState(false)
  const [clearing, setClearing] = React.useState(false)

  const confirm = async () => {
    setClearing(true)
    const ok = await clear().catch(() => false)
    setClearing(false)
    setOpen(false)
    if (ok) toast.success(t('browser.clearDataDone'))
    else toast.error(t('browser.clearDataFailed'))
  }

  return (
    <section aria-labelledby="settings-browser" className="flex flex-col gap-4">
      <h2 id="settings-browser" className="text-ui-body-lg font-medium">
        {t('browser.settings')}
      </h2>
      <SettingsCard>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-ui-body">{t('browser.importTitle')}</span>
            <p id={importHintId} className="text-ui-small text-muted-foreground">
              {t('browser.importHint')}
            </p>
          </div>
          <ImportSignInsDialog open={importing} onOpenChange={setImporting}>
            <Button variant="outline" size="sm" aria-label={t('browser.importTitle')} aria-describedby={importHintId}>
              {t('browser.importSettingsAction')}
            </Button>
          </ImportSignInsDialog>
        </div>
      </SettingsCard>
      <SettingsCard>
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-ui-body">{t('browser.clearData')}</span>
            <p id={hintId} className="text-ui-small text-muted-foreground">
              {t('browser.clearDataHint')}
            </p>
          </div>
          <Dialog open={open} onOpenChange={(next) => !clearing && setOpen(next)}>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm" aria-label={t('browser.clearData')} aria-describedby={hintId} data-action="clear-browsing-data">
                {t('browser.clearDataConfirm')}
              </Button>
            </DialogTrigger>
            <DialogContent role="alertdialog" data-clear-browsing-data className="max-w-[400px] gap-3 p-5">
              <DialogTitle>{t('browser.clearDataConfirmTitle')}</DialogTitle>
              <DialogDescription>{t('browser.clearDataHint')}</DialogDescription>
              <div className="flex justify-end gap-2 pt-1">
                <Button variant="outline" disabled={clearing} onClick={() => setOpen(false)}>
                  {t('browser.clearDataCancel')}
                </Button>
                <Button variant="destructive" disabled={clearing} onClick={() => void confirm()}>
                  {clearing && <IconLoader2 aria-hidden className="animate-spin motion-reduce:animate-none" />}
                  {t('browser.clearDataConfirm')}
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </div>
      </SettingsCard>
    </section>
  )
}
