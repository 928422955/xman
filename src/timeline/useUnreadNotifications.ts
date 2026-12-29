/** 首页就绪后再轮询未读数，离开登录态或进入通知页时丢弃迟到的结果。 */
import { useEffect } from 'react'
import { isReading, readUnreadNotifications } from '@/protocol'

/** 角标请求避让前台读取，临时失败留到下一轮处理。 */
export function useUnreadNotifications(enabled: boolean, setUnread: (count: number) => void) {
  useEffect(() => {
    if (!enabled) {
      return
    }
    let cancelled = false
    let pending = false

    /** 合并窗口聚焦和可见性变化触发的重复查询。 */
    async function refreshUnread() {
      if (pending || document.hidden || isReading()) {
        return
      }
      pending = true
      try {
        const result = await readUnreadNotifications()
        if (!cancelled) {
          setUnread(Math.max(0, result.count ?? 0))
        }
      } catch {
        return
      } finally {
        pending = false
      }
    }

    void refreshUnread()
    const timer = window.setInterval(refreshUnread, 60_000)
    window.addEventListener('focus', refreshUnread)
    document.addEventListener('visibilitychange', refreshUnread)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshUnread)
      document.removeEventListener('visibilitychange', refreshUnread)
    }
  }, [enabled, setUnread])
}
