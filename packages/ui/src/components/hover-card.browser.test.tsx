import '../styles/theme.css'
import * as React from 'react'
import { expect, it } from 'vitest'
import { page, userEvent } from 'vitest/browser'
import { render } from 'vitest-browser-react'
import { HoverCard, HoverCardContent, HoverCardTrigger } from './hover-card.tsx'

it('受控用法：打开计时器触发后、渲染提交前指针离开，卡片仍按延迟关闭', async () => {
  const changes: boolean[] = []
  function Controlled() {
    const [open, setOpen] = React.useState(false)
    const trigger = React.useRef<HTMLButtonElement>(null)
    return (
      <HoverCard
        open={open}
        onOpenChange={(next) => {
          changes.push(next)
          setOpen(next)
          // 交叠点：打开计时器的回调刚返回、React 还没提交 open=true 时处理一次指针离开（负载下输入事件先于渲染任务执行）。
          if (next)
            queueMicrotask(() =>
              trigger.current?.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: document.body })),
            )
        }}
      >
        <HoverCardTrigger asChild>
          <button ref={trigger}>Row</button>
        </HoverCardTrigger>
        <HoverCardContent aria-label="Details" role="region">
          Details
        </HoverCardContent>
      </HoverCard>
    )
  }
  await render(<Controlled />)
  const trigger = page.getByRole('button', { name: 'Row' })
  await userEvent.hover(trigger)
  // 打开后约 closeDelay（150ms）即关闭，期间不一定能观察到卡片，按 onOpenChange 的调用序列判定。
  await expect.poll(() => changes).toEqual([true, false])
  await expect.element(page.getByRole('region', { name: 'Details' })).not.toBeInTheDocument()
  await userEvent.unhover(trigger)
})

it('进入后未离开又收到一次 pointerenter：离开后卡片不再打开', async () => {
  const changes: boolean[] = []
  function Controlled() {
    const [open, setOpen] = React.useState(false)
    return (
      <HoverCard
        open={open}
        onOpenChange={(next) => {
          changes.push(next)
          setOpen(next)
        }}
      >
        <HoverCardTrigger asChild>
          <button>Row</button>
        </HoverCardTrigger>
        <HoverCardContent aria-label="Details" role="region">
          Details
        </HoverCardContent>
      </HoverCard>
    )
  }
  await render(<Controlled />)
  const trigger = page.getByRole('button', { name: 'Row' }).element()
  // relatedTarget 在 React 根之外（BODY）的 pointerover，React 每次都合成一次 pointerenter；两次之间没有离开。
  const over = () => trigger.dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse', relatedTarget: document.body }))
  over()
  over()
  trigger.dispatchEvent(new PointerEvent('pointerout', { bubbles: true, pointerType: 'mouse', relatedTarget: document.body }))
  // 屏障：此后排定的 300ms（openDelay）计时器晚于第一次进入排的打开计时器到期，届时它若泄漏已经回调。
  await new Promise((resolve) => setTimeout(resolve, 300))
  expect(changes).toEqual([])
  expect(document.querySelector('[aria-label="Details"]')).toBeNull()
})
