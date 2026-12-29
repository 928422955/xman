/** 每个阅读目标独立持有列表状态，首次可见时才读取。 */
import { memo, useEffect, useState } from 'react'
import type { Author, ReadingTarget } from '@/protocol'
import { FeedList } from './FeedList'
import { GlassTopbar } from './GlassTopbar'
import { NotificationTabs } from './NotificationTabs'
import { ProfileHeader } from './ProfileHeader'
import { ProfileTabs } from './ProfileTabs'
import { ThreadReplyPrompt } from './ThreadReplyPrompt'
import type { Post } from './posts'
import { useFeed } from './useFeed'
import { useTopbarScroll } from './useTopbarScroll'
import { sameTimelineNavigation, type TimelineNavigation } from './useTimelineNavigation'

interface ReadingPageProps {
  target: ReadingTarget
  active: boolean
  covered?: boolean
  navigation: TimelineNavigation
  onDisconnect: (expired: boolean) => void
  onMenu: () => void
  account?: Author | null
  author?: Author
  own?: boolean
  post?: Post
}

const emptyLabels = {
  following: '暂无关注动态',
  forYou: '暂无推荐',
  explore: '暂无探索内容',
  bookmarks: '暂无书签',
  notifications: '暂无通知',
  search: '没有匹配的帖子',
  profile: '暂无帖子',
  thread: '暂无回复',
}

/** 只在本页可见状态、目标或未读数变化时重渲染，隐藏页跳过整棵子树。 */
function sameReadingPage(prev: ReadingPageProps, next: ReadingPageProps) {
  if (prev.target !== next.target || prev.active !== next.active || prev.covered !== next.covered) {
    return false
  }
  if (prev.account !== next.account || prev.author !== next.author || prev.post !== next.post) {
    return false
  }
  if (prev.own !== next.own || prev.onDisconnect !== next.onDisconnect || prev.onMenu !== next.onMenu) {
    return false
  }
  return sameTimelineNavigation(prev.navigation, next.navigation, next.active)
}

/** 站内搜索直接承接结果，其余页面共用悬浮顶栏和返回操作。 */
export const ReadingPage = memo(function ReadingPage({ target, active, covered = false, navigation, onDisconnect, onMenu, account, author, post, own = false }: ReadingPageProps) {
  const [mounted, setMounted] = useState(active)
  const source = useFeed(target, active, navigation.web, onDisconnect, navigation.refreshKey)
  useTopbarScroll(source.viewport, active && target.kind !== 'search')

  useEffect(() => {
    if ((active || covered) && !mounted) {
      setMounted(true)
    }
  }, [active, covered, mounted])

  const media = (target.kind === 'profile' && target.tab === 'media')
    || (target.kind === 'search' && target.order === 'media')
  const people = target.kind === 'search' && target.order === 'people'
  const removeOnDeactivate = target.kind === 'bookmarks'
    ? 'bookmark'
    : target.kind === 'profile' && target.tab === 'likes' && own
      ? 'like'
      : undefined
  const detail = target.kind === 'profile' || target.kind === 'thread'
  const focal = target.kind === 'thread'
    ? source.feed.posts.find(item => item.id === target.id) ?? post
    : undefined
  return (
    <div
      className="reading-page"
      hidden={!mounted && !active && !covered}
      data-covered={!active && (covered || mounted) || undefined}
      data-page-active={active || undefined}
      data-kind={target.kind}
      data-detail={detail || undefined}
    >
      {(mounted || active || covered) && target.kind !== 'search' && (
        <GlassTopbar
          navigation={navigation}
          account={account ?? source.account}
          refresh={{
            loading: source.loading === 'refresh',
            disabled: !source.loaded || !!source.loading,
            onRefresh: () => { void source.load() },
          }}
          onMore={onMenu}
        />
      )}
      {(mounted || active || covered) && (
        <FeedList
          source={source}
          navigation={navigation}
          onDisconnect={onDisconnect}
          focalPost={focal}
          afterFocal={target.kind === 'thread' && focal ? (
            <ThreadReplyPrompt post={focal} account={account ?? source.account} onCompose={navigation.openComposer} />
          ) : undefined}
          notifications={target.kind === 'notifications'}
          account={account ?? source.account}
          media={media}
          people={people}
          removeOnDeactivate={removeOnDeactivate}
          active={active}
          empty={media ? '暂无媒体' : people ? '没有找到相关用户' : emptyLabels[target.kind]}
        >
          {target.kind === 'profile' && author && (
            <>
              <ProfileHeader
                author={author}
                profile={source.profile}
                own={own}
                navigation={navigation}
                onDisconnect={onDisconnect}
              />
              <ProfileTabs tab={target.tab} own={own} onChange={navigation.switchProfile} />
            </>
          )}
          {target.kind === 'notifications' && (
            <NotificationTabs filter={target.filter} onChange={navigation.setNotificationFilter} />
          )}
        </FeedList>
      )}
    </div>
  )
}, sameReadingPage)
