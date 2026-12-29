/** 登录页和侧栏共用的外观菜单。 */
import { useState, type ComponentType } from 'react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { Check } from '@/components/animate-ui/icons/check'
import { Moon } from '@/components/animate-ui/icons/moon'
import { Sun } from '@/components/animate-ui/icons/sun'
import { SunMoon } from '@/components/animate-ui/icons/sun-moon'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tip } from '@/components/ui/tooltip'
import { readTheme } from '@/theme'

const themes = {
  system: { icon: SunMoon, title: '跟随系统' },
  light: { icon: Sun, title: '浅色' },
  dark: { icon: Moon, title: '深色' },
} satisfies Record<string, { icon: ComponentType<{ size?: number; animateOnHover?: boolean }>; title: string }>

/** 根据按钮所在区域选择弹出方向，主题变更立即应用到整个窗口。 */
export function AppearanceMenu({ side, variant = 'icon' }: { side: 'right' | 'bottom'; variant?: 'icon' | 'row' }) {
  const [theme, setTheme] = useState<keyof typeof themes>(readTheme)
  const { icon: Icon, title } = themes[theme]

  /** 同步本地所有页面的配色偏好。 */
  function changeTheme(next: keyof typeof themes) {
    document.documentElement.dataset.theme = next
    localStorage.setItem('xman-theme', next)
    setTheme(next)
  }
  return (
    <Popover>
      <PopoverTrigger asChild>
        {variant === 'row' ? (
          <Button className="drawer-action">
            <Icon size={16} animateOnHover />
            <span>外观</span>
            <span className="drawer-action-value">{title}</span>
          </Button>
        ) : (
          <Tip label={'外观 · ' + title} side={side === 'bottom' ? 'bottom' : 'right'}>
            <Button className="icon-button" aria-label="外观">
              <Icon size={18} animateOnHover />
            </Button>
          </Tip>
        )}
      </PopoverTrigger>
      <PopoverContent aria-label="外观" align={side === 'right' ? 'start' : 'end'} side={side} className="w-36 min-w-0 p-1">
        {(Object.keys(themes) as (keyof typeof themes)[]).map(key => {
          const { icon: OptionIcon, title: label } = themes[key]
          return (
            <PopoverClose key={key} asChild>
              <Button
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted"
                aria-pressed={key === theme}
                onClick={() => changeTheme(key)}
              >
                <OptionIcon size={16} animateOnHover />{label}
                {theme === key && <Check className="ml-auto text-accent" size={15} animateOnHover />}
              </Button>
            </PopoverClose>
          )
        })}
      </PopoverContent>
    </Popover>
  )
}
