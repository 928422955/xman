/** 统一封装 Animate UI Tooltip，按需挂载浮层，避免列表控件常驻大量提示根节点。 */
import {
  cloneElement, forwardRef, useCallback, useEffect, useId, useRef, useState,
  type FocusEvent, type MouseEvent, type PointerEvent, type ReactElement,
} from 'react'
import { createPortal } from 'react-dom'
import {
  Root as AnimateTooltip,
  TooltipContent,
  TooltipPortal,
  TooltipTrigger,
  type TooltipContentProps,
} from '@animate-ui/react/primitives/radix-ui/tooltip'

const DEFAULT_DELAY = 220

interface TipProps {
  label: string
  children: ReactElement
  contentClassName?: string
  side?: TooltipContentProps['side']
  sideOffset?: TooltipContentProps['sideOffset']
  align?: TooltipContentProps['align']
  alignOffset?: TooltipContentProps['alignOffset']
  delayDuration?: number
}

interface TipChildProps {
  'aria-describedby'?: string
  onClick?: (event: MouseEvent<HTMLElement>) => void
  onFocus?: (event: FocusEvent<HTMLElement>) => void
  onBlur?: (event: FocusEvent<HTMLElement>) => void
  onPointerEnter?: (event: PointerEvent<HTMLElement>) => void
  onPointerLeave?: (event: PointerEvent<HTMLElement>) => void
  onPointerDown?: (event: PointerEvent<HTMLElement>) => void
  onPointerUp?: (event: PointerEvent<HTMLElement>) => void
  onPointerCancel?: (event: PointerEvent<HTMLElement>) => void
  ref?: unknown
}

interface AnchorRect {
  left: number
  top: number
  width: number
  height: number
}

interface TipState {
  mounted: boolean
  open: boolean
  rect: AnchorRect
}

const emptyRect: AnchorRect = { left: 0, top: 0, width: 0, height: 0 }

/** 将 DOM 节点同步给函数 ref 或对象 ref。 */
function applyRef(ref: unknown, value: HTMLElement | null) {
  if (typeof ref === 'function') {
    ref(value)
    return
  }
  if (ref && typeof ref === 'object' && 'current' in ref) {
    (ref as { current: HTMLElement | null }).current = value
  }
}

/** 读取触发控件在视口中的位置，作为提示浮层的锚点。 */
function measureAnchor(node: HTMLElement): AnchorRect {
  const rect = node.getBoundingClientRect()
  return {
    left: rect.left,
    top: rect.top,
    width: rect.width,
    height: rect.height,
  }
}

/** 将按钮或可聚焦元素接到按需挂载的 Animate UI 提示层。 */
export const Tip = forwardRef<HTMLElement, TipProps>(function Tip(
  { label, children, contentClassName, side, sideOffset = 10, align, alignOffset, delayDuration = DEFAULT_DELAY },
  ref,
) {
  const [tip, setTip] = useState<TipState>({ mounted: false, open: false, rect: emptyRect })
  const timer = useRef<number | undefined>(undefined)
  const pointerDown = useRef(false)
  const childProps = children.props as TipChildProps
  const tooltipId = useId()
  const className = contentClassName ? 'app-tooltip ' + contentClassName : 'app-tooltip'
  const childRef = childProps.ref

  /** 把同一个触发节点同步给外部 ref 和子控件原有 ref。 */
  const setTriggerRef = useCallback((node: HTMLElement | null) => {
    applyRef(ref, node)
    applyRef(childRef, node)
  }, [childRef, ref])

  /** 取消尚未触发的延迟提示。 */
  const cancelTimer = useCallback(() => {
    window.clearTimeout(timer.current)
    timer.current = undefined
  }, [])

  /** 关闭当前提示并清理延迟计时。 */
  const close = useCallback(() => {
    cancelTimer()
    setTip(current => current.open ? { ...current, open: false } : current)
  }, [cancelTimer])

  /** 悬停达到延迟后再挂载并打开提示，避免鼠标掠过时创建浮层。 */
  const scheduleOpen = useCallback((node: HTMLElement) => {
    cancelTimer()
    timer.current = window.setTimeout(() => {
      timer.current = undefined
      if (!node.isConnected) {
        return
      }
      setTip({ mounted: true, open: true, rect: measureAnchor(node) })
    }, delayDuration)
  }, [cancelTimer, delayDuration])

  /** 键盘聚焦时立即挂载并打开提示，保证可访问性反馈。 */
  const openNow = useCallback((node: HTMLElement) => {
    cancelTimer()
    setTip({ mounted: true, open: true, rect: measureAnchor(node) })
  }, [cancelTimer])

  /** 接收浮层自身关闭请求，例如 Esc 或外部点击。 */
  const handleOpenChange = useCallback((open: boolean) => {
    setTip(current => current.open === open ? current : { ...current, open })
  }, [])

  /** 保留子控件原有点击行为，并在激活后收起提示。 */
  const handleClick = useCallback((event: MouseEvent<HTMLElement>) => {
    childProps.onClick?.(event)
    close()
  }, [childProps, close])

  /** 鼠标进入时按延迟打开提示，触摸输入保持静默。 */
  const handlePointerEnter = useCallback((event: PointerEvent<HTMLElement>) => {
    childProps.onPointerEnter?.(event)
    if (event.pointerType === 'touch') {
      return
    }
    scheduleOpen(event.currentTarget)
  }, [childProps, scheduleOpen])

  /** 离开触发控件时取消延迟或收起已显示的提示。 */
  const handlePointerLeave = useCallback((event: PointerEvent<HTMLElement>) => {
    childProps.onPointerLeave?.(event)
    pointerDown.current = false
    close()
  }, [childProps, close])

  /** 按下触发控件时关闭提示，并阻止鼠标聚焦再次弹出。 */
  const handlePointerDown = useCallback((event: PointerEvent<HTMLElement>) => {
    childProps.onPointerDown?.(event)
    pointerDown.current = true
    close()
  }, [childProps, close])

  /** 松开指针后恢复键盘聚焦提示能力。 */
  const handlePointerUp = useCallback((event: PointerEvent<HTMLElement>) => {
    childProps.onPointerUp?.(event)
    pointerDown.current = false
  }, [childProps])

  /** 指针取消后恢复键盘聚焦提示能力。 */
  const handlePointerCancel = useCallback((event: PointerEvent<HTMLElement>) => {
    childProps.onPointerCancel?.(event)
    pointerDown.current = false
  }, [childProps])

  /** 非鼠标按下引起的聚焦立即展示提示。 */
  const handleFocus = useCallback((event: FocusEvent<HTMLElement>) => {
    childProps.onFocus?.(event)
    if (pointerDown.current) {
      return
    }
    openNow(event.currentTarget)
  }, [childProps, openNow])

  /** 失焦时收起提示并清理状态。 */
  const handleBlur = useCallback((event: FocusEvent<HTMLElement>) => {
    childProps.onBlur?.(event)
    pointerDown.current = false
    close()
  }, [childProps, close])

  useEffect(() => () => {
    window.clearTimeout(timer.current)
  }, [])

  useEffect(() => {
    if (!tip.open) {
      return
    }
    /** 列表滚动或窗口尺寸变化时关闭提示，避免浮层停留在旧位置。 */
    function dismiss() {
      close()
    }
    window.addEventListener('scroll', dismiss, { capture: true, passive: true })
    window.addEventListener('resize', dismiss)
    return () => {
      window.removeEventListener('scroll', dismiss, { capture: true })
      window.removeEventListener('resize', dismiss)
    }
  }, [close, tip.open])

  const describedBy = tip.open
    ? [childProps['aria-describedby'], tooltipId].filter(Boolean).join(' ')
    : childProps['aria-describedby']
  const child = cloneElement(children as ReactElement<TipChildProps>, {
    'aria-describedby': describedBy,
    ref: setTriggerRef,
    onClick: handleClick,
    onPointerEnter: handlePointerEnter,
    onPointerLeave: handlePointerLeave,
    onPointerDown: handlePointerDown,
    onPointerUp: handlePointerUp,
    onPointerCancel: handlePointerCancel,
    onFocus: handleFocus,
    onBlur: handleBlur,
  })

  if (!tip.mounted || typeof document === 'undefined') {
    return child
  }

  return (
    <>
      {child}
      {createPortal(
        <AnimateTooltip open={tip.open} onOpenChange={handleOpenChange} delayDuration={delayDuration}>
          <TooltipTrigger asChild>
            <span
              aria-hidden="true"
              style={{
                position: 'fixed',
                left: tip.rect.left,
                top: tip.rect.top,
                width: tip.rect.width,
                height: tip.rect.height,
                opacity: 0,
                pointerEvents: 'none',
              }}
            />
          </TooltipTrigger>
          <TooltipPortal>
            <TooltipContent
              id={tooltipId}
              className={className}
              side={side}
              sideOffset={sideOffset}
              align={align}
              alignOffset={alignOffset}
              collisionPadding={10}
            >
              {label}
            </TooltipContent>
          </TooltipPortal>
        </AnimateTooltip>,
        document.body,
      )}
    </>
  )
})
