import { useEffect, useState } from 'react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { Login } from './login/Login'
import { auth, resetStorage, type LoginKind } from './protocol'
import { clearFeedCache } from './timeline/feedCache'
import { Timeline } from './timeline/Timeline'

/** 恢复完成前不挂载登录表单，临时故障允许原地重试。 */
export function App() {
  const [connected, setConnected] = useState<LoginKind | null>()
  const [expired, setExpired] = useState(false)
  const [restoreFailed, setRestoreFailed] = useState(false)

  useEffect(() => {
    if (restoreFailed) {
      return
    }
    let active = true

    /** 只接收当前挂载期间的恢复结果。 */
    async function restore() {
      try {
        const kind = await auth.restore()
        if (active) {
          setConnected(kind)
        }
      } catch {
        if (active) {
          setRestoreFailed(true)
        }
      }
    }

    void restore()
    return () => {
      active = false
    }
  }, [restoreFailed])

  /** 用户退出或站点确认失效后返回登录入口。 */
  function disconnect(sessionExpired: boolean) {
    resetStorage()
    clearFeedCache()
    setExpired(sessionExpired)
    setConnected(null)
  }

  if (restoreFailed) {
    return (
      <div className="window" data-tauri-drag-region>
        <Button className="m-auto text-sm text-accent" onClick={() => setRestoreFailed(false)}>重新加载</Button>
      </div>
    )
  }
  if (connected === undefined) {
    return <div className="window" data-tauri-drag-region />
  }
  if (connected === null) {
    return <Login expired={expired} onConnected={setConnected} />
  }
  return <Timeline web={connected === 'web'} onDisconnect={disconnect} />
}
