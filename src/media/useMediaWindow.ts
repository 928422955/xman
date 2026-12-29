/** 管理媒体窗口的显示内容，接收宿主推送并补齐预热期间错过的事件。 */
import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { useCallback, useEffect, useState } from 'react'
import { closeMediaWindow, currentMedia, type MediaPayload } from '@/protocol'

/** 监听宿主媒体事件并暴露当前媒体和关闭动作。 */
export function useMediaWindow() {
  const [payload, setPayload] = useState<MediaPayload | null>(null)

  /** 只接受更新令牌的内容，避免旧数据覆盖新打开的媒体。 */
  const apply = useCallback((next: MediaPayload | null) => {
    setPayload(current => {
      if (!next) {
        return null
      }
      if (current && next.token <= current.token) {
        return current
      }
      return next
    })
  }, [])

  useEffect(() => {
    let cancelled = false
    const unlisteners: UnlistenFn[] = []
    const label = getCurrentWindow().label
    const target = { kind: 'WebviewWindow' as const, label }

    /** 注册宿主事件并在挂载后主动补齐一次当前媒体。 */
    async function setup() {
      const offOpen = await listen<MediaPayload>('media:open', event => {
        if (!cancelled) {
          apply(event.payload)
        }
      }, { target })
      if (cancelled) {
        offOpen()
        return
      }
      unlisteners.push(offOpen)
      const offClose = await listen('media:close', () => {
        if (!cancelled) {
          setPayload(null)
        }
      }, { target })
      if (cancelled) {
        offClose()
        return
      }
      unlisteners.push(offClose)
      const current = await currentMedia()
      if (!cancelled && current) {
        apply(current)
      }
    }

    void setup().catch(() => {})
    return () => {
      cancelled = true
      for (const unlisten of unlisteners) {
        unlisten()
      }
    }
  }, [apply])

  /** 立即卸载当前媒体并通知宿主把窗口收进池中。 */
  const close = useCallback(() => {
    setPayload(null)
    void closeMediaWindow().catch(() => {})
  }, [])

  return { payload, close }
}
