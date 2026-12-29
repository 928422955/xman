/** 在列表顶部下拉时积累阻尼并触发刷新，指示器直接写 CSS 变量避免列表重渲染。 */
import { useEffect, useEffectEvent, useRef, type RefObject } from 'react'

const TRIGGER_DISTANCE = 52
const MAX_DISTANCE = 76
const IDLE_DELAY = 140
const SETTLE_DELAY = 600
const PULL_GAP = 240

/** 监听列表顶部的下拉滚轮，松手达到阈值后执行刷新。 */
export function usePullToRefresh(
  viewport: RefObject<HTMLDivElement | null>,
  enabled: boolean,
  onRefresh: () => void,
) {
  const indicator = useRef<HTMLDivElement>(null)
  const refresh = useEffectEvent(onRefresh)

  useEffect(() => {
    const list = viewport.current
    const marker = indicator.current
    if (!list || !marker || !enabled) {
      return
    }
    const target = list
    const badge = marker
    let distance = 0
    let timer = 0
    let loading = false
    let pulling = false
    const startedAt = performance.now()
    let lastWheelAt = startedAt
    let atTop = target.scrollTop <= 0
    if (atTop) {
      target.addEventListener('wheel', onWheel, { passive: false })
    }

    /** 把拉动距离映射为指示器的位移、透明度和就绪状态。 */
    function paint(ready: boolean) {
      const progress = Math.min(1, distance / TRIGGER_DISTANCE)
      badge.style.setProperty('--pull-progress', progress.toFixed(3))
      badge.style.setProperty('--pull-offset', (progress * 18).toFixed(1) + 'px')
      badge.classList.toggle('is-ready', ready)
    }

    /** 清除拉动进度并恢复指示器。 */
    function reset() {
      distance = 0
      pulling = false
      paint(false)
    }

    /** 松手后达到阈值就刷新，否则回弹。 */
    function settle() {
      pulling = false
      if (loading) {
        return
      }
      if (distance < TRIGGER_DISTANCE) {
        reset()
        return
      }
      loading = true
      distance = 0
      badge.classList.add('is-loading')
      badge.style.setProperty('--pull-progress', '1')
      badge.style.setProperty('--pull-offset', '18px')
      refresh()
      window.setTimeout(() => {
        loading = false
        badge.classList.remove('is-loading')
        reset()
      }, SETTLE_DELAY)
    }

    /** 只在停在顶部后的独立滚轮手势里接管，滚到顶时的惯性滚动直接忽略。 */
    function onWheel(event: WheelEvent) {
      if (event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) {
        return
      }
      const now = performance.now()
      if (now - startedAt < PULL_GAP) {
        return
      }
      const gap = now - lastWheelAt
      lastWheelAt = now
      if (loading || event.deltaY >= 0 || target.scrollTop > 0) {
        if (!loading && distance > 0) {
          window.clearTimeout(timer)
          timer = window.setTimeout(settle, IDLE_DELAY)
        }
        return
      }
      if (!pulling && gap < PULL_GAP) {
        return
      }
      pulling = true
      event.preventDefault()
      distance = Math.min(MAX_DISTANCE, distance + -event.deltaY * 0.7)
      paint(distance >= TRIGGER_DISTANCE)
      window.clearTimeout(timer)
      timer = window.setTimeout(settle, IDLE_DELAY)
    }

    /** 只在列表位于顶部时挂载非被动滚轮监听，避免阻断列表中部滚动。 */
    function syncWheel() {
      const next = target.scrollTop <= 0
      if (next === atTop) {
        return
      }
      atTop = next
      if (next) {
        lastWheelAt = performance.now()
        target.addEventListener('wheel', onWheel, { passive: false })
        return
      }
      target.removeEventListener('wheel', onWheel)
      if (distance > 0) {
        reset()
      }
    }

    target.addEventListener('scroll', syncWheel, { passive: true })
    return () => {
      window.clearTimeout(timer)
      target.removeEventListener('scroll', syncWheel)
      target.removeEventListener('wheel', onWheel)
    }
  }, [viewport, enabled])

  return indicator
}
