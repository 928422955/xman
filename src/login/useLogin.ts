/** 管理单次登录任务、登录方式切换与键盘返回。 */
import { useEffect, useRef, useState } from 'react'
import { auth, ProtocolError, type LoginKind, type LoginPhase } from '@/protocol'

/** 保留当前表单，直到登录完成或用户主动取消。 */
export function useLogin(expired: boolean, onConnected: (kind: LoginKind) => void) {
  const [phase, setPhase] = useState<'idle' | LoginPhase>('idle')
  const switching = useRef(false)
  const [error, setError] = useState(expired ? '登录已过期，请重新登录' : '')

  /** 发起登录并同步本次任务的进度。 */
  async function signIn() {
    setPhase('loading')
    setError('')
    try {
      const result = await auth.connect(event => {
        switching.current = false
        if (event.phase === 'error') {
          setError(event.message)
          return
        }
        setError('')
        setPhase(event.phase)
      })
      onConnected(result)
    } catch (reason) {
      if (reason instanceof ProtocolError && reason.code === 'cancelled') {
        return
      }
      setError(reason instanceof ProtocolError && reason.message || '登录失败，请稍后重试')
    } finally {
      switching.current = false
      setPhase('idle')
    }
  }

  /** 切换系统浏览器时保留原表单，等待后端确认后更新页面。 */
  async function switchLogin(browser: boolean) {
    if (switching.current) {
      return
    }
    switching.current = true
    setError('')
    try {
      await auth.switchLogin({ browser })
    } catch {
      switching.current = false
      setError('无法切换登录方式，请重试')
    }
  }

  /** 浏览器等待页返回原表单，网页登录页返回客户端首页。 */
  async function cancel() {
    if (phase === 'browser') {
      await switchLogin(false)
      return
    }
    try {
      setError('')
      await auth.cancelLogin()
    } catch {
      setError('未能返回，请重试')
    }
  }

  /** 重新加载当前页面，不重复发起登录。 */
  async function reload() {
    setError('')
    try {
      await auth.reloadLogin()
    } catch {
      setError('无法刷新，请返回重试')
    }
  }

  useEffect(() => {
    if (phase !== 'loading' && phase !== 'ready' && phase !== 'browser') {
      return
    }
    /** 本地工具栏获得焦点时支持键盘返回。 */
    function cancelOnEscape(event: KeyboardEvent) {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        void cancel()
      }
    }
    window.addEventListener('keydown', cancelOnEscape)
    return () => window.removeEventListener('keydown', cancelOnEscape)
  }, [phase])

  const openBrowser = auth.canUseBrowser ? () => switchLogin(true) : undefined
  return { phase, error, signIn, cancel, reload, openBrowser }
}
