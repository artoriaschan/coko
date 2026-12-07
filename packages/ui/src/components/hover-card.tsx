import { HoverCard as HoverCardPrimitive } from 'radix-ui'
import * as React from 'react'
import { flushSync } from 'react-dom'
import { cn } from '../lib/utils.ts'
import { menuSurface } from './dropdown-menu.tsx'

// 由 shadcn CLI 4.21.4 的 hover-card 改写：菜单材质（--menu-fill 与 ::before 模糊层、shadow-panel、无中性边框）、R16、
// 内边距 12px、text-ui-body；portal 脱离输入区的 overflow；窗口边缘按 collisionPadding 平移与翻转。
// 受控用法同步提交 onOpenChange：Radix 的关闭计时器用指针离开时那次渲染的 open prop 比较，打开计时器触发后、React 提交 open=true 前离开
// （负载下输入事件先于渲染任务），关闭时比较到旧的 false 而不调用 onOpenChange，卡片停在打开状态。非受控时 Radix 在 effect 中回调，不能 flushSync。
// 受控用法只在指针悬停于 Trigger 或焦点在其中时接受打开：Radix 的打开处理只覆盖 openTimerRef、不清除上一个打开计时器，Trigger 进入后没有
// 离开又收到一次 pointerenter（行在 DOM 中移动或重新插入时，指向已脱离节点的 pointerout 不经过 React 根，React 合成不出 leave）时，第一个计时器
// 泄漏，离开只清除第二个，泄漏的计时器到期后打开卡片且不再有关闭计时器。
const TriggerRef = React.createContext<React.RefObject<HTMLAnchorElement | null> | null>(null)

function HoverCard({ openDelay = 300, closeDelay = 150, onOpenChange, ...props }: React.ComponentProps<typeof HoverCardPrimitive.Root>) {
  const trigger = React.useRef<HTMLAnchorElement>(null)
  const change =
    props.open === undefined || !onOpenChange
      ? onOpenChange
      : (open: boolean) => {
          if (open && trigger.current && !trigger.current.matches(':hover, :focus-within')) return
          flushSync(() => onOpenChange(open))
        }
  return (
    <TriggerRef.Provider value={trigger}>
      <HoverCardPrimitive.Root data-slot="hover-card" openDelay={openDelay} closeDelay={closeDelay} onOpenChange={change} {...props} />
    </TriggerRef.Provider>
  )
}

function HoverCardTrigger({ ref, ...props }: React.ComponentProps<typeof HoverCardPrimitive.Trigger>) {
  const trigger = React.useContext(TriggerRef)
  // 引用保持稳定：每次渲染换新的回调会让 Radix 的锚点引用先置空再设回。
  const setRef = React.useCallback(
    (node: HTMLAnchorElement | null) => {
      if (trigger) trigger.current = node
      if (typeof ref === 'function') ref(node)
      else if (ref) ref.current = node
    },
    [trigger, ref],
  )
  return <HoverCardPrimitive.Trigger data-slot="hover-card-trigger" ref={setRef} {...props} />
}

function HoverCardContent({
  className,
  align = 'center',
  sideOffset = 6,
  collisionPadding = 8,
  ...props
}: React.ComponentProps<typeof HoverCardPrimitive.Content>) {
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
      />
    </HoverCardPrimitive.Portal>
  )
}

export { HoverCard, HoverCardContent, HoverCardTrigger }
