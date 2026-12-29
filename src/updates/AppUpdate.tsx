/** 正式版的更新提示与抽屉操作，进度只通知更新控件。 */
import { createContext, useContext, type ReactNode } from 'react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { Download, ExternalLink, RotateCw } from 'lucide-react'
import { LoaderCircle } from '@/components/animate-ui/icons/loader-circle'
import { useAppUpdate } from './useAppUpdate'

const UpdateContext = createContext<ReturnType<typeof useAppUpdate> | null>(null)

/** 更新状态随主窗口常驻，不依赖菜单或时间线的挂载周期。 */
export function AppUpdate({ children }: { children: ReactNode }) {
  const update = useAppUpdate()
  return <UpdateContext value={update}>{children}</UpdateContext>
}

/** 新版本仅在账号入口提示，不遮挡正在阅读的内容。 */
export function UpdateDot() {
  const update = useContext(UpdateContext)
  return update?.version ? <span className="topbar-dot z-10" aria-hidden="true" /> : null
}

/** 通过同一入口检查、下载和确认安装，开发版不展示。 */
export function UpdateAction() {
  const update = useContext(UpdateContext)
  if (!update) {
    return null
  }
  const Icon = update.status === 'manual' ? ExternalLink : update.status === 'ready' ? RotateCw : Download
  return (
    <Button className="drawer-action" disabled={update.busy} onClick={() => { void update.advance() }}>
      {update.busy ? <LoaderCircle size={16} animate loop /> : <Icon size={16} />}
      <span>{update.label}</span>
      <span className="drawer-action-value">{update.value}</span>
    </Button>
  )
}
