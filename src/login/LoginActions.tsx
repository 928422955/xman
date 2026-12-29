/** 没有系统菜单栏时，在窗口底部提供表单操作。 */
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import { ExternalLink } from '@/components/animate-ui/icons/external-link'
import { RefreshCw } from '@/components/animate-ui/icons/refresh-cw'
import { X } from '@/components/animate-ui/icons/x'

interface LoginActionsProps {
  error: string
  cancel: () => void
  reload: () => void
  openBrowser?: () => void
}

/** 留出可拖动的空白，按钮不覆盖网页或接管网页返回。 */
export function LoginActions({ error, cancel, reload, openBrowser }: LoginActionsProps) {
  return (
    <footer className="flex h-8 shrink-0 items-center gap-1 px-2 text-muted-foreground" data-tauri-drag-region>
      <span className="flex-1 truncate text-xs" role="status" data-tauri-drag-region>{error}</span>
      {openBrowser && (
        <IconButton className="icon-button" title="在浏览器中继续登录" aria-label="在浏览器中继续登录" onClick={openBrowser}>
          <ExternalLink size={15} animateOnHover />
        </IconButton>
      )}
      <IconButton className="icon-button" title="刷新登录页" aria-label="刷新登录页" onClick={reload}>
        <RefreshCw size={15} animateOnTap animation="rotate" />
      </IconButton>
      <IconButton className="icon-button" title="取消登录" aria-label="取消登录" onClick={cancel}>
        <X size={15} animateOnHover />
      </IconButton>
    </footer>
  )
}
