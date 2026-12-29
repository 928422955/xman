/** 按登录阶段组合本地入口与网页登录工具栏。 */
import type { LoginKind } from '@/protocol'
import { LoginEntry } from './LoginEntry'
import { LoginToolbar } from './LoginToolbar'
import { useLogin } from './useLogin'

interface LoginProps {
  expired: boolean
  onConnected: (kind: LoginKind) => void
}

/** 切换登录视图时保持同一个登录任务。 */
export function Login({ expired, onConnected }: LoginProps) {
  const { phase, error, signIn, cancel, reload, openBrowser } = useLogin(expired, onConnected)
  if (phase === 'loading' || phase === 'ready') {
    return <LoginToolbar phase={phase} error={error} cancel={cancel} reload={reload} openBrowser={openBrowser} />
  }

  return <LoginEntry phase={phase} error={error} signIn={signIn} cancel={cancel} />
}
