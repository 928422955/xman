/** 抽屉中的全局快捷键录制与清除。 */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { Keyboard } from 'lucide-react'
import { ProtocolError, windowShortcut } from '@/protocol'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover'

/** 按本机键盘习惯显示组合键。 */
function format(value: string | null, mac: boolean) {
  if (!value) {
    return '未设置'
  }
  const modifiers: Record<string, string> = mac
    ? { control: '⌃', alt: '⌥', shift: '⇧', super: '⌘', Space: '空格' }
    : { control: 'Ctrl', alt: 'Alt', shift: 'Shift', super: 'Super', Space: '空格' }
  return value.split('+').map(key => modifiers[key] ?? key.replace(/^(Key|Digit)/, '')).join(mac ? '' : '+')
}

/** 只在录制框获得焦点时捕获组合，成功后显示系统实际接受的快捷键。 */
export function ShortcutMenu() {
  const mac = document.documentElement.dataset.platform === 'mac'
  const recorder = useRef<HTMLButtonElement>(null)
  const [value, setValue] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    void windowShortcut.read().then(setValue).catch(() => setError('无法读取快捷键'))
  }, [])

  /** 修改失败时保留旧值，允许直接重录。 */
  async function save(next: string | null) {
    setBusy(true)
    try {
      setValue(await windowShortcut.set(next))
      setOpen(false)
    } catch (reason) {
      setError(reason instanceof ProtocolError ? reason.message : '快捷键不可用')
    } finally {
      setBusy(false)
    }
  }

  /** Tab 和 Esc 保持原有键盘导航行为。 */
  function capture(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.key === 'Escape' || event.key === 'Tab') {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    if (busy || event.repeat || ['Control', 'Alt', 'Shift', 'Meta'].includes(event.key)) {
      return
    }
    if (!(event.ctrlKey || event.altKey || event.metaKey)
      || !/^(Key[A-Z]|Digit[0-9]|Space|F[1-9]|F1[0-2])$/.test(event.code)) {
      setError(mac ? '请用 ⌘、⌥ 或 ⌃ 搭配字母、数字或空格' : '请用 Ctrl 或 Alt 搭配字母、数字或空格')
      return
    }
    const keys = [event.ctrlKey && 'Control', event.altKey && 'Alt', event.shiftKey && 'Shift',
      event.metaKey && 'Super', event.code]
    void save(keys.filter(Boolean).join('+'))
  }

  return (
    <Popover open={open} onOpenChange={next => { setError(''); setOpen(next) }}>
      <PopoverTrigger asChild>
        <Button className="drawer-action">
          <Keyboard size={16} />
          全局快捷键
          <span className="drawer-action-value">{format(value, mac)}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="right" align="end" className="w-56 p-3" aria-label="全局快捷键"
        onOpenAutoFocus={event => {
          event.preventDefault()
          recorder.current?.focus()
        }}
      >
        <div className="mb-2 flex items-center justify-between text-xs">
          显示 / 隐藏主窗口
          <Button disabled={busy || !value} className="rounded px-1.5 py-1 text-muted-foreground" onClick={() => { void save(null) }}>
            清除
          </Button>
        </div>
        <Button
          ref={recorder}
          className="w-full rounded-lg border py-2 text-center text-sm focus:border-accent"
          onKeyDown={capture}
          onClick={event => event.currentTarget.focus()}
        >
          {busy ? '设置中…' : '请按下组合键'}
        </Button>
        {error && <p className="mt-2 text-xs text-muted-foreground" role="alert">{error}</p>}
      </PopoverContent>
    </Popover>
  )
}
