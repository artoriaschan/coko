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
