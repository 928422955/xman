/** 统一接入 Animate UI 的全局动效节奏、减弱动效策略与共享浮层。 */
import type { ReactNode } from 'react'
import { TooltipProvider } from '@animate-ui/react/primitives/radix-ui/tooltip'
import { AnimateUIProvider } from '@animate-ui/react/provider'
import { ReducedMotionConfig } from '@animate-ui/react/utils/motion'

/** 包裹主窗口和媒体窗口，让所有 Animate UI 原语共享同一套动效参数。 */
export function MotionProvider({ children }: { children: ReactNode }) {
  return (
    <AnimateUIProvider tempo={0.9}>
      <ReducedMotionConfig>
        <TooltipProvider delayDuration={220} skipDelayDuration={180}>
          {children}
        </TooltipProvider>
      </ReducedMotionConfig>
    </AnimateUIProvider>
  )
}
