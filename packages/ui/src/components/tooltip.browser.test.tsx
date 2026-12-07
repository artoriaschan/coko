import '../styles/theme.css'
import { flushSync } from 'react-dom'
import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from './tooltip.tsx'

it('指针在提示退出动画期间移开再回到触发处，提示重新打开并保持', async () => {
  await render(
    <TooltipProvider>
      <div style={{ display: 'flex', justifyContent: 'space-between', width: 600 }}>
        <Tooltip>
          <TooltipTrigger asChild>
            <button>Save</button>
          </TooltipTrigger>
          <TooltipContent side="right">Save</TooltipContent>
        </Tooltip>
        <button>Elsewhere</button>
      </div>
    </TooltipProvider>,
  )
  const trigger = page.getByRole('button', { name: 'Save', exact: true })
  await userEvent.hover(trigger)
  await expect.element(page.getByRole('tooltip', { name: 'Save', exact: true })).toBeVisible()
  // 点击关闭提示，并在页面内暂停退出动画，让内容在指针返回时仍挂载（真实应用中负载高或指针移动快时出现的窗口）。
  flushSync(() => (trigger.element() as HTMLElement).click())
  const exiting = document.querySelector('[data-slot="tooltip-content"]')!
  expect(exiting.getAttribute('data-state')).toBe('closed')
  const animations = exiting.getAnimations()
  expect(animations.length).toBeGreaterThan(0)
  for (const animation of animations) animation.pause()
  await userEvent.hover(page.getByRole('button', { name: 'Elsewhere', exact: true }))
  await userEvent.hover(trigger)
  await expect.element(trigger).toHaveAttribute('data-state', expect.stringMatching(/-open$/))
  await new Promise((resolve) => setTimeout(resolve, 400))
  await expect.element(trigger).toHaveAttribute('data-state', expect.stringMatching(/-open$/))
  for (const animation of animations) animation.finish()
  await userEvent.unhover(trigger)
})

it.each([
  [
    '指针离开',
    (trigger: HTMLElement) => {
      const rect = trigger.getBoundingClientRect()
      const init = { pointerType: 'mouse', clientX: rect.right + 1, clientY: rect.top + rect.height / 2, relatedTarget: document.body }
      trigger.dispatchEvent(new PointerEvent('pointerout', { ...init, bubbles: true }))
      trigger.dispatchEvent(new PointerEvent('pointerleave', init))
    },
  ],
  ['点击', (trigger: HTMLElement) => trigger.click()],
] as const)('打开计时器触发后、渲染提交前%s，提示随后关闭', async (_, interrupt) => {
  await render(
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <button>Copy</button>
        </TooltipTrigger>
        <TooltipContent>Copy</TooltipContent>
      </Tooltip>
    </TooltipProvider>,
  )
  const trigger = page.getByRole('button', { name: 'Copy', exact: true }).element() as HTMLElement
  // 交叠点：打开计时器（delayDuration 300ms）的回调刚返回、React 还没提交 open=true 时处理一次输入（负载下输入事件先于渲染任务）。
  const setTimeout = window.setTimeout
  window.setTimeout = ((handler: () => void, delay?: number) =>
    setTimeout(() => {
      handler()
      if (delay === 300) queueMicrotask(() => interrupt(trigger))
    }, delay)) as typeof window.setTimeout
  try {
    await userEvent.hover(trigger)
    await new Promise((resolve) => setTimeout(resolve, 600))
    // 离开之后指针继续在远处移动（Playwright 的真实指针仍停在按钮上，这里只派发事件）。
    document.body.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, pointerType: 'mouse', clientX: 590, clientY: 300 }))
    await new Promise((resolve) => setTimeout(resolve, 100))
  } finally {
    window.setTimeout = setTimeout
  }
  expect(trigger.getAttribute('data-state')).toBe('closed')
  await userEvent.unhover(trigger)
})
