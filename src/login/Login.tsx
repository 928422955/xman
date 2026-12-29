/** 网页接管主窗口时卸载本地登录入口。 */
import type { LoginKind } from '@/protocol'
import { LoaderCircle } from '@/components/animate-ui/icons/loader-circle'
import { LoginActions } from './LoginActions'
import { LoginEntry } from './LoginEntry'
import { useLogin } from './useLogin'

interface LoginProps {
  expired: boolean
  onConnected: (kind: LoginKind) => void
}

/** 切换登录视图时保持同一个登录任务。 */
export function Login({ expired, onConnected }: LoginProps) {
  const { phase, error, signIn, cancel, reload, openBrowser } = useLogin(expired, onConnected)
  if (phase === 'loading' || phase === 'ready') {
    return (
      <div className="window flex-col">
        <div className="grid flex-1 place-items-center text-muted-foreground" data-tauri-drag-region>
          {phase === 'loading' && <LoaderCircle size={18} animate aria-label="正在加载登录页" />}
        </div>
        {!navigator.platform.startsWith('Mac') && (
          <LoginActions error={error} cancel={cancel} reload={reload} openBrowser={openBrowser} />
        )}
      </div>
    )
  }

  return <LoginEntry phase={phase} error={error} signIn={signIn} cancel={cancel} />
}
