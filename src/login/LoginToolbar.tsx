/** X 官方登录页面上方的窗口工具栏。 */
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import { ArrowLeft } from '@/components/animate-ui/icons/arrow-left'
import { ExternalLink } from '@/components/animate-ui/icons/external-link'
import { LoaderCircle } from '@/components/animate-ui/icons/loader-circle'
import { RefreshCw } from '@/components/animate-ui/icons/refresh-cw'
import { Tip } from '@/components/ui/tooltip'

interface LoginToolbarProps {
  phase: 'loading' | 'ready'
  error: string
  cancel: () => void
  reload: () => void
  openBrowser?: () => void
}

/** 保留主窗口拖动区，按可用的登录方式展示操作。 */
export function LoginToolbar({ phase, error, cancel, reload, openBrowser }: LoginToolbarProps) {
  return (
    <div className="window flex-col">
      <header className="relative flex h-[56px] shrink-0 items-center justify-center border-b text-sm" data-tauri-drag-region>
        <Tip label="返回" side="bottom">
          <Button className="icon-button absolute left-[88px]" aria-label="返回" onClick={cancel}>
            <ArrowLeft size={18} animateOnHover />
          </Button>
        </Tip>
        <span className="flex items-center gap-2" role="status" data-tauri-drag-region>
          {phase === 'loading' && <LoaderCircle size={14} animate className="text-muted-foreground" />}
          {error || 'x.com'}
        </span>
        <div className="absolute right-4 flex gap-1">
          {openBrowser && (
            <Tip label="在浏览器中继续登录" side="bottom">
              <IconButton className="icon-button" aria-label="在浏览器中继续登录" onClick={openBrowser}>
                <ExternalLink size={16} animateOnHover />
              </IconButton>
            </Tip>
          )}
          <Tip label="刷新登录页" side="bottom">
            <IconButton className="icon-button" aria-label="刷新登录页" onClick={reload}>
              <RefreshCw size={16} animateOnTap animation="rotate" />
            </IconButton>
          </Tip>
        </div>
      </header>
    </div>
  )
}
