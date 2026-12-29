/** 根据当前列表滚动位置切换顶栏的吸顶状态。 */
import { useEffect, type RefObject } from 'react'

/** 监听当前页面的滚动容器，只切换顶栏属性，不触发整页重渲染。 */
export function useTopbarScroll(viewport: RefObject<HTMLDivElement | null>, active: boolean) {
  useEffect(() => {
    if (!active) {
      return
    }
    const list = viewport.current
    if (!list) {
      return
    }
    const topbar = list.closest('.reading-page')?.querySelector<HTMLElement>('.floating-topbar')
    if (!topbar) {
      return
    }
    let scrolled = topbar.hasAttribute('data-scrolled')
    let frame = 0

    /** 根据滚动位置切换顶栏吸顶状态。 */
    function update() {
      const target = viewport.current
      if (!target || !topbar) {
        return
      }
      const next = target.scrollTop > 4
      if (next === scrolled) {
        return
      }
      scrolled = next
      topbar.toggleAttribute('data-scrolled', scrolled)
    }

    /** 将同一帧内的多次滚动事件合并成一次更新。 */
    function schedule() {
      if (frame) {
        return
      }
      frame = requestAnimationFrame(() => {
        frame = 0
        update()
      })
    }

    list.addEventListener('scroll', schedule, { passive: true })
    schedule()
    return () => {
      list.removeEventListener('scroll', schedule)
      cancelAnimationFrame(frame)
    }
  }, [active, viewport])
}
