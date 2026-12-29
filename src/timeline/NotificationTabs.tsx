/** 通知页在全部、优先和提及之间切换，保持与个人页一致的胶囊语言。 */
import type { ComponentType } from 'react'
import { Tabs, TabsHighlight, TabsHighlightItem, TabsList, TabsTrigger } from '@animate-ui/react/primitives/tabs'
import { useMotionTokens } from '@animate-ui/react/utils/motion'
import { AtSign, Bell, Sparkles } from 'lucide-react'
import type { NotificationFilter } from '@/protocol'

interface NotificationTabsProps {
  filter: NotificationFilter
  onChange: (next: NotificationFilter) => void
}

const tabs: { key: NotificationFilter; label: string; Icon: ComponentType<{ size?: number }> }[] = [
  { key: 'all', label: '全部', Icon: Bell },
  { key: 'priority', label: '优先', Icon: Sparkles },
  { key: 'mentions', label: '提及', Icon: AtSign },
]

/** 三种通知范围切换时只更新筛选值，各页保留自己的滚动位置。 */
export function NotificationTabs({ filter, onChange }: NotificationTabsProps) {
  const { spring } = useMotionTokens()
  return (
    <Tabs value={filter} onValueChange={value => onChange(value as NotificationFilter)}>
      <TabsHighlight className="profile-tab-highlight">
        <TabsList className="profile-tabs notification-tabs" aria-label="通知筛选">
          {tabs.map(item => {
            const { Icon } = item
            return (
              <TabsHighlightItem key={item.key} value={item.key} className="profile-tab-item">
                <TabsTrigger
                  value={item.key}
                  className="profile-tab"
                  aria-controls={undefined}
                  whileTap={{ scale: 0.97 }}
                  transition={spring.press}
                >
                  <Icon size={14} />
                  {item.label}
                </TabsTrigger>
              </TabsHighlightItem>
            )
          })}
        </TabsList>
      </TabsHighlight>
    </Tabs>
  )
}
