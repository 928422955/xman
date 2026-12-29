/** 个人主页的内容分类，留在内容区以保持悬浮顶栏在所有页面一致。 */
import type { ComponentType } from 'react'
import { Tabs, TabsHighlight, TabsHighlightItem, TabsList, TabsTrigger } from '@animate-ui/react/primitives/tabs'
import { useMotionTokens } from '@animate-ui/react/utils/motion'
import { FileText } from '@/components/animate-ui/icons/file-text'
import { Heart } from '@/components/animate-ui/icons/heart'
import { Image } from '@/components/animate-ui/icons/image'
import { MessageCircle } from '@/components/animate-ui/icons/message-circle'
import type { UserPosts } from '@/protocol'

interface ProfileTabsProps {
  tab: UserPosts['tab']
  own: boolean
  onChange: (next: UserPosts['tab']) => void
}

const tabs: Record<UserPosts['tab'], { label: string; Icon: ComponentType<{ size?: number; animateOnHover?: boolean }> }> = {
  posts: { label: '帖子', Icon: FileText },
  replies: { label: '回复', Icon: MessageCircle },
  media: { label: '媒体', Icon: Image },
  likes: { label: '喜欢', Icon: Heart },
}

/** 同一胶囊样式切换个人主页的帖子分类。 */
export function ProfileTabs({ tab, own, onChange }: ProfileTabsProps) {
  const list: UserPosts['tab'][] = own ? ['posts', 'replies', 'media', 'likes'] : ['posts', 'replies', 'media']
  const { spring } = useMotionTokens()
  return (
    <Tabs value={tab} onValueChange={value => onChange(value as UserPosts['tab'])}>
      <TabsHighlight className="profile-tab-highlight">
        <TabsList className="profile-tabs" aria-label="个人主页">
          {list.map(item => {
            const { label, Icon } = tabs[item]
            return (
              <TabsHighlightItem key={item} value={item} className="profile-tab-item">
                <TabsTrigger
                  value={item}
                  className="profile-tab"
                  aria-controls={undefined}
                  whileTap={{ scale: 0.97 }}
                  transition={spring.press}
                >
                  <Icon size={14} animateOnHover />
                  {label}
                </TabsTrigger>
              </TabsHighlightItem>
            )
          })}
        </TabsList>
      </TabsHighlight>
    </Tabs>
  )
}
