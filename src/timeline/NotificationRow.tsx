/** 单条通知的图标、触发用户、富文本消息与目标帖子摘要。 */
import { Fragment, memo, type ComponentType, type KeyboardEvent } from 'react'
import {
  AtSign as AtSignIcon,
  Bell,
  Heart,
  Lock,
  Radio,
  Repeat2,
  Sparkles,
  Star,
  Trophy,
  UserPlus,
} from 'lucide-react'
import type { NotificationItem, Post } from './posts'
import { Avatar } from './Avatar'
import type { TimelineNavigation } from './useTimelineNavigation'

interface NotificationRowProps {
  item: NotificationItem
  navigation: TimelineNavigation
}

/** 只在本条通知或跳转回调变化时更新，长通知列表的其他状态变化不带动整列重渲染。 */
function sameNotificationRow(prev: NotificationRowProps, next: NotificationRowProps) {
  return prev.item === next.item
    && prev.navigation.openPost === next.navigation.openPost
    && prev.navigation.openThread === next.navigation.openThread
    && prev.navigation.openProfile === next.navigation.openProfile
}

const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })

/** 按通知类型选择图标和强调色，未知类型回退到通用星形图标。 */
function iconFor(kind: string): { Icon: ComponentType<{ size?: number }>; tone: string } {
  const value = kind.toLowerCase()
  if (value.includes('heart') || value.includes('like')) {
    return { Icon: Heart, tone: 'heart' }
  }
  if (value.includes('retweet') || value.includes('repost')) {
    return { Icon: Repeat2, tone: 'repost' }
  }
  if (value.includes('person') || value.includes('follow')) {
    return { Icon: UserPlus, tone: 'follow' }
  }
  if (value.includes('bell')) {
    return { Icon: Bell, tone: 'bell' }
  }
  if (value.includes('star')) {
    return { Icon: Star, tone: 'star' }
  }
  if (value.includes('security') || value.includes('lock')) {
    return { Icon: Lock, tone: 'security' }
  }
  if (value.includes('live') || value.includes('space')) {
    return { Icon: Radio, tone: 'live' }
  }
  if (value.includes('milestone')) {
    return { Icon: Trophy, tone: 'milestone' }
  }
  if (value.includes('mention')) {
    return { Icon: AtSignIcon, tone: 'bell' }
  }
  return { Icon: Sparkles, tone: 'default' }
}

/** 按 Unicode 码点切分粗体区间，避免中文和表情错位。 */
function renderMessage(message: string, ranges: [number, number][] = []) {
  const chars = Array.from(message)
  const bold = new Uint8Array(chars.length)
  for (const [from, to] of ranges) {
    const start = Math.max(0, from)
    const end = Math.min(chars.length, to)
    for (let index = start; index < end; index++) {
      bold[index] = 1
    }
  }
  const parts = []
  let start = 0
  for (let index = 1; index <= chars.length; index++) {
    if (index < chars.length && bold[index] === bold[start]) {
      continue
    }
    const text = chars.slice(start, index).join('')
    parts.push(bold[start]
      ? <strong key={start}>{text}</strong>
      : <Fragment key={start}>{text}</Fragment>)
    start = index
  }
  return parts
}

/** 取出目标帖的首张媒体作为右侧缩略图。 */
function thumbnail(post?: Post) {
  if (!post) {
    return undefined
  }
  const media = post.media[0]
  if (!media) {
    return undefined
  }
  return media.type === 'photo' ? media.url : (media.preview_image_url ?? media.url)
}

/** 点击通知进入目标帖子会话，缺少目标帖时退到触发用户主页。 */
export const NotificationRow = memo(function NotificationRow({ item, navigation }: NotificationRowProps) {
  const { openPost, openThread, openProfile } = navigation
  const tweet = item.tweet
  const actors = item.users.length > 0 ? item.users : (tweet?.author ? [tweet.author] : [])
  const { Icon, tone } = iconFor(item.icon)
  const image = thumbnail(tweet)
  const date = item.created_at ? new Date(item.created_at) : undefined
  const targetUsername = tweet?.author?.username ?? 'i'

  /** 通知行只承担跳转，避免在摘要里再叠加一整组互动按钮。 */
  function open(trigger: HTMLElement) {
    if (tweet) {
      openPost?.(tweet, trigger)
      return
    }
    if (item.tweet_id) {
      openThread(targetUsername, item.tweet_id, undefined, trigger)
      return
    }
    if (actors[0] && openProfile) {
      openProfile(actors[0], trigger)
    }
  }

  /** 键盘 Enter 和空格与点击通知行保持一致。 */
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== 'Enter' && event.key !== ' ') {
      return
    }
    event.preventDefault()
    open(event.currentTarget)
  }

  return (
    <article
      role="button"
      tabIndex={0}
      className="notification-row"
      onClick={event => {
        if (!window.getSelection()?.toString()) {
          open(event.currentTarget)
        }
      }}
      onKeyDown={onKeyDown}
    >
      <span className="notification-icon" data-tone={tone} aria-hidden="true">
        <Icon size={17} />
      </span>
      <div className="notification-body">
        <div className="notification-head">
          {actors.length > 0 && (
            <span className="avatar-stack" aria-hidden="true">
              {actors.slice(0, 3).map(user => (
                <span key={user.id || user.username} className="avatar-stack-item">
                  <Avatar user={user} />
                </span>
              ))}
            </span>
          )}
          <div className="notification-copy">
            <p className="notification-message">{renderMessage(item.message, item.bold_ranges)}</p>
            {date && Number.isFinite(date.getTime()) && (
              <time className="notification-time" dateTime={item.created_at ?? undefined}>{dateFormat.format(date)}</time>
            )}
          </div>
        </div>
        {tweet?.text && <p className="notification-text">{tweet.text}</p>}
      </div>
      {image && (
        <img
          className="notification-thumb"
          src={image}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
        />
      )}
    </article>
  )
}, sameNotificationRow)
