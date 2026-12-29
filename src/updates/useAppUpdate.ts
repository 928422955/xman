/** 将后台检查和用户主动下载、重启分开，关闭抽屉不影响进行中的下载。 */
import { useEffect, useEffectEvent, useState } from 'react'
import { openExternal, ProtocolError, updates } from '@/protocol'

type Status = 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'ready' | 'installing' | 'manual'
const labels: Record<Status, string> = {
  idle: '检查更新',
  checking: '检查中…',
  current: '已是最新版本',
  available: '下载更新',
  downloading: '正在下载',
  ready: '重启并更新',
  installing: '正在安装…',
  manual: '查看发布页',
}

/** 自动检查静默失败，手动操作失败则保留当前步骤供重试。 */
export function useAppUpdate() {
  const [status, setStatus] = useState<Status>('idle')
  const [version, setVersion] = useState('')
  const [releases, setReleases] = useState('')
  const [percent, setPercent] = useState(0)
  const [error, setError] = useState('')
  const busy = status === 'checking' || status === 'downloading' || status === 'installing'

  /** 仅在用户明确选择安装时重启，失败后不重复下载已验证的包。 */
  async function advance(background = false) {
    if (busy || (background && (version || document.hidden))) {
      return
    }
    setError('')
    try {
      if (status === 'manual' && !background) {
        await openExternal(releases)
        return
      }
      if (status === 'ready') {
        setStatus('installing')
        await updates.install()
        return
      }
      if (status === 'available') {
        setPercent(0)
        setStatus('downloading')
        await updates.download(setPercent)
        setStatus('ready')
        return
      }
      setStatus('checking')
      const next = await updates.check()
      if (next && 'releases' in next) {
        setReleases(next.releases)
        setStatus('manual')
        return
      }
      setVersion(next?.version ?? '')
      if (next) {
        setStatus(next.ready ? 'ready' : 'available')
        return
      }
      setStatus(background ? 'idle' : 'current')
    } catch (reason) {
      setVersion('')
      setStatus('idle')
      if (!background) {
        setError(reason instanceof ProtocolError && reason.message || '更新失败，点击重试')
      }
    }
  }

  const check = useEffectEvent(() => { void advance(true) })
  useEffect(() => {
    const initial = window.setTimeout(check, 15_000)
    const interval = window.setInterval(check, 6 * 60 * 60_000)
    return () => {
      window.clearTimeout(initial)
      window.clearInterval(interval)
    }
  }, [])

  return {
    busy, status, advance, version,
    label: error || labels[status],
    value: error ? '' : status === 'downloading' ? (percent ? percent + '%' : '') : version || import.meta.env.VITE_XMAN_VERSION,
  }
}
