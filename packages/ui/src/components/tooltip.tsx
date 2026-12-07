import { Tooltip as TooltipPrimitive } from 'radix-ui'
import * as React from 'react'
import { flushSync } from 'react-dom'
import { cn } from '../lib/utils.ts'

// 由 shadcn CLI 4.21.4 生成后改写：紧凑 R8、text-ui-small、tooltip 语义色；去掉方角箭头。
function TooltipProvider({ delayDuration = 300, ...props }: React.ComponentProps<typeof TooltipPrimitive.Provider>) {
  return <TooltipPrimitive.Provider data-slot="tooltip-provider" delayDuration={delayDuration} {...props} />
}

// Radix 打开提示时派发全局 tooltip.open 事件关闭其余提示；本提示的内容若还在退出动画中，也会收到这条事件把自己关掉，
// 且触发处已记下“指针移动打开过”，指针不离开就不再打开。一律以受控方式交给 Radix：受控 setter 以当次渲染的 open 判断，
// 这次自关是把 false 设成 false，不回调；其余提示仍正常关闭。
// 同一比较也会让打开计时器触发后、React 提交前的关闭（如点击）落空，提示停在打开状态，所以开关都同步提交（同 hover-card）。
// Radix 先派发 tooltip.open、后调用 onOpenChange，自关比较时 open 仍是 false，同步提交不影响上面的 no-op。
function Tooltip({ open: openProp, defaultOpen = false, onOpenChange, ...props }: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen)
  return (
    <TooltipPrimitive.Root
      data-slot="tooltip"
      open={openProp ?? uncontrolledOpen}
      onOpenChange={(next) =>
        flushSync(() => {
          setUncontrolledOpen(next)
          onOpenChange?.(next)
        })
      }
      {...props}
    />
  )
}

function TooltipTrigger({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />
}

function TooltipContent({ className, sideOffset = 6, collisionPadding = 8, children, ...props }: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Portal>
      <TooltipPrimitive.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'z-50 w-fit max-w-80 origin-(--radix-tooltip-content-transform-origin) animate-in rounded-sm bg-tooltip px-2 py-1 text-ui-small text-balance text-tooltip-foreground fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95',
          className,
        )}
        {...props}
      >
        {children}
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  )
}

export { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger }
