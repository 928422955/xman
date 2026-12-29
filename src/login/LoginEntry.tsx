/** 本地登录入口与浏览器授权等待界面。 */
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { LoaderCircle } from '@/components/animate-ui/icons/loader-circle'
import { AppearanceMenu } from '@/components/AppearanceMenu'
import icon from '../../src-tauri/icons/source.svg'

interface LoginEntryProps {
  phase: 'idle' | 'browser' | 'confirming'
  error: string
  signIn: () => void
  cancel: () => void
}

const labels = {
  idle: '使用 X 账号登录',
  browser: '请在浏览器中完成登录',
  confirming: '正在确认登录…',
}

/** 等待授权时锁定登录按钮，浏览器模式允许返回原表单。 */
export function LoginEntry({ phase, error, signIn, cancel }: LoginEntryProps) {
  return (
    <div className="window flex-col">
      <header className="flex h-[56px] shrink-0 items-center justify-end px-4 text-muted-foreground" data-tauri-drag-region>
        <AppearanceMenu side="bottom" />
      </header>
      <main className="flex min-h-0 flex-1 overflow-auto px-8">
        <section className="m-auto w-full max-w-[252px] pb-[8vh] text-center">
          <img src={icon} width="80" height="80" className="mx-auto" draggable={false} alt="" />
          <h1 className="mt-3 text-[30px] font-semibold tracking-[-0.04em]">XMan</h1>
          <Button className="login-action mt-10" disabled={phase !== 'idle'} onClick={signIn} aria-live="polite">
            {phase !== 'idle' && !error && <LoaderCircle size={17} animate />}
            {phase === 'browser' && error ? '浏览器登录未完成' : labels[phase]}
          </Button>
          <div className="mt-3 min-h-12 text-[13px] text-muted-foreground">
            {phase === 'browser' && <Button onClick={cancel} tapScale={0.98}>返回登录页</Button>}
            {error && <p role="alert">{error}</p>}
          </div>
        </section>
      </main>
    </div>
  )
}
