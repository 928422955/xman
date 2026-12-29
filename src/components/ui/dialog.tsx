import type { ComponentProps } from 'react'
import * as DialogPrimitive from '@animate-ui/react/primitives/radix-ui/dialog'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { X } from '@/components/animate-ui/icons/x'
import { cn } from '@/lib/utils'
import { Tip } from '@/components/ui/tooltip'

export const Dialog = DialogPrimitive.Root
export const DialogTrigger = DialogPrimitive.Trigger
export const DialogTitle = DialogPrimitive.Title

/** 提供居中浮层，关闭后把焦点交还给打开它的控件。 */
export function DialogContent({ className, children, ...props }: ComponentProps<typeof DialogPrimitive.Content>) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay className="dialog-overlay fixed inset-0 z-40 bg-black/45" />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        aria-describedby={undefined}
        className={cn(
          'dialog-content fixed top-1/2 left-1/2 z-50 max-h-[90vh] w-[min(90vw,32rem)] -translate-1/2 overflow-auto rounded-2xl bg-background p-5 shadow-xl outline-hidden',
          className,
        )}
        {...props}
      >
        {children}
        <DialogPrimitive.Close asChild>
          <Tip label="关闭">
            <Button className="absolute top-3 right-3 rounded-full bg-background/90 p-2" aria-label="关闭">
              <X size={18} animateOnHover />
            </Button>
          </Tip>
        </DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  )
}
