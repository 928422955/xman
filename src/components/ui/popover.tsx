import type { ComponentProps } from 'react'
import * as PopoverPrimitive from '@animate-ui/react/primitives/radix-ui/popover'
import { cn } from '@/lib/utils'

export const Popover = PopoverPrimitive.Root
export const PopoverTrigger = PopoverPrimitive.Trigger
export const PopoverClose = PopoverPrimitive.Close

/** 将菜单挂到窗口根部，避开时间线的滚动裁剪。 */
export function PopoverContent({
  className,
  align = 'center',
  sideOffset = 6,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPrimitive.Portal>
      <PopoverPrimitive.Content
        data-slot="popover-content"
        align={align}
        sideOffset={sideOffset}
        collisionPadding={10}
        className={cn(
          'popover-content z-50 min-w-40 rounded-xl border bg-popover p-1.5 text-sm text-popover-foreground shadow-lg outline-hidden',
          className,
        )}
        {...props}
      />
    </PopoverPrimitive.Portal>
  )
}
