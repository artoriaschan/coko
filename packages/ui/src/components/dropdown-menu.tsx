import { IconCheck, IconChevronRight } from '@tabler/icons-react'
import { DropdownMenu as DropdownMenuPrimitive } from 'radix-ui'
import * as React from 'react'
import { cn } from '../lib/utils.ts'

// 由 shadcn CLI 4.21.4 生成后按设计系统改写：
// - 标准菜单外框 R16、内边距 4px、项 R12；抬升用 shadow-panel，无中性边框。
// - 菜单材质：背景 --menu-fill，模糊放在 ::before 层，避免菜单成为 fixed 后代的包含块。
// - 业务与平台样式不覆盖菜单背景与模糊。
/** 菜单材质（composer 的 typeahead 菜单同样使用）。 */
export const menuSurface =
  'relative isolate z-(--layer-menu) select-none rounded-lg border-0 p-1 text-popover-foreground shadow-panel before:absolute before:inset-0 before:-z-10 before:rounded-[inherit] before:bg-menu-fill before:menu-backdrop before:content-[""]'

const menuMotion =
  'data-[side=bottom]:slide-in-from-top-2 data-[side=left]:slide-in-from-right-2 data-[side=right]:slide-in-from-left-2 data-[side=top]:slide-in-from-bottom-2 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95'

const menuItem =
  "relative flex h-8 cursor-default items-center gap-2 rounded-md px-2 text-ui-body outline-hidden select-none focus:bg-accent focus:text-accent-foreground data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 [&_svg:not([class*='text-'])]:text-muted-foreground"

/** 菜单触发器的共享引用；指针关闭后只清理该节点上的焦点环，不碰业务随后聚焦的控件。 */
const TriggerRef = React.createContext<React.RefObject<HTMLElement | null> | null>(null)

function DropdownMenu({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  const triggerRef = React.useRef<HTMLElement | null>(null)
  return (
    <TriggerRef.Provider value={triggerRef}>
      <DropdownMenuPrimitive.Root data-slot="dropdown-menu" {...props} />
    </TriggerRef.Provider>
  )
}

function DropdownMenuPortal({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>) {
  return <DropdownMenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
}

function DropdownMenuTrigger({ onPointerDown, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  const triggerRef = React.useContext(TriggerRef)
  return (
    <DropdownMenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      onPointerDown={(event) => {
        if (triggerRef) triggerRef.current = event.currentTarget
        onPointerDown?.(event)
      }}
      {...props}
    />
  )
}

function DropdownMenuContent({
  className,
  sideOffset = 4,
  collisionPadding = 8,
  onCloseAutoFocus,
  onPointerDown,
  onKeyDown,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  // 指针点选菜单项后 Radix 会把焦点还给触发器；Chromium 把这次程序化聚焦判成
  // :focus-visible，于是鼠标操作也留下焦点环。保持 Radix 的焦点归还，再在指针关闭时
  // 去掉触发器这一次的 focus-visible 标记；键盘关闭按原样保留焦点环。
  const triggerRef = React.useContext(TriggerRef)
  const pointerSelect = React.useRef(false)
  return (
    <DropdownMenuPrimitive.Portal>
      <DropdownMenuPrimitive.Content
        data-slot="dropdown-menu-content"
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          menuSurface,
          menuMotion,
          'max-h-(--radix-dropdown-menu-content-available-height) min-w-40 origin-(--radix-dropdown-menu-content-transform-origin) overflow-x-hidden overflow-y-auto',
          className,
        )}
        onPointerDown={(event) => {
          pointerSelect.current = true
          onPointerDown?.(event)
        }}
        onKeyDown={(event) => {
          pointerSelect.current = false
          onKeyDown?.(event)
        }}
        onCloseAutoFocus={(event) => {
          onCloseAutoFocus?.(event)
          if (!pointerSelect.current) return
          pointerSelect.current = false
          queueMicrotask(() => {
            const target = triggerRef?.current
            if (!target || document.activeElement !== target || !target.matches(':focus-visible')) return
            target.blur()
            target.focus({ focusVisible: false })
          })
        }}
        {...props}
      />
    </DropdownMenuPrimitive.Portal>
  )
}

function DropdownMenuGroup({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />
}

function DropdownMenuItem({
  className,
  inset,
  variant = 'default',
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean
  variant?: 'default' | 'destructive'
}) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(menuItem, 'data-[inset]:pl-8 data-[variant=destructive]:text-destructive data-[variant=destructive]:*:[svg]:text-destructive!', className)}
      {...props}
    />
  )
}

function DropdownMenuCheckboxItem({ className, children, checked, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem>) {
  return (
    <DropdownMenuPrimitive.CheckboxItem data-slot="dropdown-menu-checkbox-item" className={cn(menuItem, 'pl-8', className)} checked={checked} {...props}>
      <span className="pointer-events-none absolute left-2 flex size-4 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <IconCheck aria-hidden className="size-4" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  )
}

function DropdownMenuRadioGroup({ ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return <DropdownMenuPrimitive.RadioGroup data-slot="dropdown-menu-radio-group" {...props} />
}

function DropdownMenuRadioItem({
  className,
  children,
  indicatorAlign = 'start',
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem> & { indicatorAlign?: 'start' | 'end' }) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(menuItem, indicatorAlign === 'end' ? 'pr-8' : 'pl-8', className)}
      {...props}
    >
      <span className={cn('pointer-events-none absolute flex size-4 items-center justify-center', indicatorAlign === 'end' ? 'right-2' : 'left-2')}>
        <DropdownMenuPrimitive.ItemIndicator>
          <IconCheck aria-hidden className="size-4" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  )
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & {
  inset?: boolean
}) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn('px-2 pt-1.5 pb-1 text-ui-small text-muted-foreground data-[inset]:pl-8', className)}
      {...props}
    />
  )
}

function DropdownMenuSeparator({ className, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return <DropdownMenuPrimitive.Separator data-slot="dropdown-menu-separator" className={cn('-mx-1 my-1 h-hairline bg-border', className)} {...props} />
}

function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<'span'>) {
  return <span data-slot="dropdown-menu-shortcut" className={cn('ml-auto text-ui-small text-muted-foreground', className)} {...props} />
}

/** 子菜单是否接受打开；由 DropdownMenuSub 持有，DropdownMenuSubTrigger 在用户操作触发项时重新放行。 */
const SubOpenArmed = React.createContext<React.RefObject<boolean> | null>(null)

/**
 * Radix 在指针移入子菜单触发项时排一个 100ms 的悬停打开计时器，点击打开不会清除它；在它到期前关闭子菜单（负载下按键先于计时器执行），
 * 或关闭后指针停在触发项上移动，计时器都会重新打开子菜单。子菜单关闭后，到下一次在触发项上的指针移入、点击或按键之前不接受打开。
 */
function DropdownMenuSub({ open: openProp, defaultOpen = false, onOpenChange, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(defaultOpen)
  const open = openProp ?? uncontrolledOpen
  const armed = React.useRef(true)
  const wasOpen = React.useRef(open)
  // 任何关闭途径（Escape、方向键、业务受控关闭、父菜单关闭）都在提交时收回放行；键盘关闭是离散更新，提交先于计时器到期。
  React.useLayoutEffect(() => {
    if (wasOpen.current && !open) armed.current = false
    wasOpen.current = open
  }, [open])
  return (
    <SubOpenArmed.Provider value={armed}>
      <DropdownMenuPrimitive.Sub
        data-slot="dropdown-menu-sub"
        open={open}
        onOpenChange={(next) => {
          if (next && !armed.current) return
          if (openProp === undefined) setUncontrolledOpen(next)
          onOpenChange?.(next)
        }}
        {...props}
      />
    </SubOpenArmed.Provider>
  )
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  onPointerEnter,
  onClick,
  onKeyDown,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
  inset?: boolean
}) {
  const armed = React.useContext(SubOpenArmed)
  const arm = () => {
    if (armed) armed.current = true
  }
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(menuItem, 'data-[inset]:pl-8 data-[state=open]:bg-accent data-[state=open]:text-accent-foreground', className)}
      onPointerEnter={(event) => {
        arm()
        onPointerEnter?.(event)
      }}
      onClick={(event) => {
        arm()
        onClick?.(event)
      }}
      onKeyDown={(event) => {
        arm()
        onKeyDown?.(event)
      }}
      {...props}
    >
      {children}
      <IconChevronRight aria-hidden className="ml-auto size-4" />
    </DropdownMenuPrimitive.SubTrigger>
  )
}

/** The submenu starts at the item edge; the parent's 4px surface padding stays visible behind it. */
function DropdownMenuStackedSubContent({
  className,
  sideOffset = 0,
  alignEnd = false,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent> & { alignEnd?: boolean }) {
  const [content, setContent] = React.useState<HTMLDivElement | null>(null)
  const [height, setHeight] = React.useState(0)
  React.useLayoutEffect(() => {
    if (!content || !alignEnd) return
    const observer = new ResizeObserver(() => setHeight(content.getBoundingClientRect().height))
    observer.observe(content)
    return () => observer.disconnect()
  }, [content, alignEnd])
  return (
    <DropdownMenuPortal>
      <DropdownMenuSubContent
        ref={setContent}
        sideOffset={sideOffset}
        alignOffset={alignEnd ? 32 - height : 0}
        className={cn('z-(--layer-menu-submenu)', className)}
        {...props}
      />
    </DropdownMenuPortal>
  )
}

function DropdownMenuSubContent({ className, ...props }: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  return (
    <DropdownMenuPrimitive.SubContent
      data-slot="dropdown-menu-sub-content"
      className={cn(menuSurface, menuMotion, 'min-w-40 origin-(--radix-dropdown-menu-content-transform-origin) overflow-hidden', className)}
      {...props}
    />
  )
}

export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuStackedSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
}
