/** 每个窗口只挂载一份右键菜单，按右键落点即时收集操作。 */
import { useEffect, useRef, useState, type MouseEvent, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import * as Menu from '@animate-ui/react/primitives/radix-ui/context-menu'
import type { LucideIcon } from 'lucide-react'
import { ProtocolError } from '@/protocol'

export interface Action {
  label: string
  icon: LucideIcon
  disabled?: boolean
  run: () => unknown
  pending?: string
  success?: string
}

export type Actions = (Action | null)[]

const contextual = new WeakMap<Event, Actions>()

/** 嵌套内容优先使用最内层目标，不在每一行创建菜单实例。 */
export function provideActions(event: Event, actions: Actions) {
  if (!contextual.has(event)) {
    contextual.set(event, actions)
  }
}

interface ActionMenuProps {
  children: ReactElement
  resolve: (target: Element, contextual: Actions) => Actions
}

/** 菜单锚定指针，剪贴板和文件操作只在点击对应菜单项时执行。 */
export function ActionMenu({ children, resolve }: ActionMenuProps) {
  const [actions, setActions] = useState<Actions>([])
  const [container, setContainer] = useState<Element | null>(null)
  const [editing, setEditing] = useState(false)
  const [notice, setNotice] = useState('')
  const timer = useRef<number | undefined>(undefined)
  const operation = useRef(0)
  useEffect(() => () => {
    operation.current += 1
    window.clearTimeout(timer.current)
  }, [])

  /** 弹窗内保持焦点范围，全屏视频只允许在全屏元素内挂载菜单。 */
  function prepare(event: MouseEvent) {
    if (!(event.target instanceof Element)) {
      event.preventDefault()
      return
    }
    const next = resolve(event.target, contextual.get(event.nativeEvent) ?? [])
    if (!next.length) {
      event.preventDefault()
      return
    }
    setContainer(document.fullscreenElement ?? event.target.closest('[role="dialog"]'))
    setEditing(event.target.matches('input, textarea'))
    setActions(next)
  }

  /** 用户取消文件选择不提示，失败不误报成功。 */
  async function execute(action: Action) {
    const current = ++operation.current
    window.clearTimeout(timer.current)
    setNotice('')
    const pending = action.pending
    if (pending) {
      timer.current = window.setTimeout(() => setNotice(pending), 450)
    }
    let message = action.success
    try {
      const result = await action.run()
      if (result === false) {
        message = undefined
      }
    } catch (error) {
      message = error instanceof ProtocolError && error.message || '操作失败，请重试'
    }
    if (current !== operation.current) {
      return
    }
    window.clearTimeout(timer.current)
    setNotice(message ?? '')
    if (message) {
      timer.current = window.setTimeout(() => setNotice(''), 1700)
    }
  }

  return (
    <Menu.Root modal={!editing}>
      <Menu.Trigger asChild onContextMenu={prepare}>{children}</Menu.Trigger>
      <Menu.Portal container={container ?? undefined}>
        <Menu.Content
          className="popover-content z-[20000] min-w-44 max-w-[calc(100vw-16px)] overflow-x-hidden overflow-y-auto overscroll-contain rounded-xl border p-1 text-[13px] outline-none"
          style={{ maxHeight: 'var(--radix-context-menu-content-available-height)' }}
          collisionPadding={8}
          onKeyDown={event => event.stopPropagation()}
          onContextMenu={event => event.preventDefault()}
        >
          {actions.map((action, index) => {
            if (!action) {
              return <Menu.Separator key={index} className="mx-1 my-1 h-px bg-border" />
            }
            const Icon = action.icon
            return (
              <Menu.Item
                key={action.label}
                disabled={action.disabled}
                className="flex cursor-default select-none items-center gap-2.5 rounded-lg px-2.5 py-1.5 outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-accent data-[highlighted]:text-background"
                onSelect={() => { void execute(action) }}
              >
                <Icon size={15} className="shrink-0" />
                <span className="truncate">{action.label}</span>
              </Menu.Item>
            )
          })}
        </Menu.Content>
      </Menu.Portal>
      {notice && createPortal(
        <div className="popover-content pointer-events-none fixed bottom-12 left-1/2 z-[20001] -translate-x-1/2 rounded-full border px-4 py-2 text-xs" role="status">
          {notice}
        </div>, document.fullscreenElement ?? document.body,
      )}
    </Menu.Root>
  )
}
