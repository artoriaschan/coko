import { HoverCard as HoverCardPrimitive } from 'radix-ui'
import * as React from 'react'
import { flushSync } from 'react-dom'
import { cn } from '../lib/utils.ts'
import { menuSurface } from './dropdown-menu.tsx'

// 由 shadcn CLI 4.21.4 的 hover-card 改写：菜单材质（--menu-fill 与 ::before 模糊层、shadow-panel、无中性边框）、R16、
// 内边距 12px、text-ui-body；portal 脱离输入区的 overflow；窗口边缘按 collisionPadding 平移与翻转。
// 受控用法同步提交 onOpenChange：Radix 的关闭计时器用指针离开时那次渲染的 open prop 比较，打开计时器触发后、React 提交 open=true 前离开
// （负载下输入事件先于渲染任务），关闭时比较到旧的 false 而不调用 onOpenChange，卡片停在打开状态。非受控时 Radix 在 effect 中回调，不能 flushSync。
function HoverCard({ openDelay = 300, closeDelay = 150, onOpenChange, ...props }: React.ComponentProps<typeof HoverCardPrimitive.Root>) {
  const change = props.open === undefined || !onOpenChange ? onOpenChange : (open: boolean) => flushSync(() => onOpenChange(open))
  return <HoverCardPrimitive.Root data-slot="hover-card" openDelay={openDelay} closeDelay={closeDelay} onOpenChange={change} {...props} />
}

/**
 * Radix 的打开处理只覆盖 openTimerRef、不清除上一个打开计时器：进入后未离开又收到 pointerenter（pointerover 的 relatedTarget 在 React 根之外
 * 或已脱离文档时 React 会再合成一次），第一个计时器泄漏，离开只清除第二个，泄漏的计时器到期后打开卡片且不再有关闭计时器。
 * 重复的进入调用 preventDefault，composeEventHandlers 随之跳过 Radix 的处理；Trigger 与 Content 都要用。
 */
function useSingleEnter<T extends Element>(onPointerEnter?: React.PointerEventHandler<T>, onPointerLeave?: React.PointerEventHandler<T>) {
  const inside = React.useRef(false)
  return {
    onPointerEnter: (event: React.PointerEvent<T>) => {
      onPointerEnter?.(event)
      if (inside.current) event.preventDefault()
      inside.current = true
    },
    onPointerLeave: (event: React.PointerEvent<T>) => {
      inside.current = false
      onPointerLeave?.(event)
    },
  }
}

function HoverCardTrigger({ onPointerEnter, onPointerLeave, ...props }: React.ComponentProps<typeof HoverCardPrimitive.Trigger>) {
  return <HoverCardPrimitive.Trigger data-slot="hover-card-trigger" {...props} {...useSingleEnter(onPointerEnter, onPointerLeave)} />
}

function HoverCardContent({
  className,
  align = 'center',
  sideOffset = 6,
  collisionPadding = 8,
  onPointerEnter,
  onPointerLeave,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Content>) {
  const enter = useSingleEnter(onPointerEnter, onPointerLeave)
  return (
    <HoverCardPrimitive.Portal>
      <HoverCardPrimitive.Content
        data-slot="hover-card-content"
        align={align}
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          menuSurface,
          'w-72 max-w-(--radix-hover-card-content-available-width) origin-(--radix-hover-card-content-transform-origin) p-3 text-ui-body outline-hidden',
          'data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95 motion-reduce:animate-none',
          className,
        )}
        {...props}
        {...enter}
      />
    </HoverCardPrimitive.Portal>
  )
}

export { HoverCard, HoverCardContent, HoverCardTrigger }
