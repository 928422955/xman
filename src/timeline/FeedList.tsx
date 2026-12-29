/** 各阅读页面共用的列表、分页、初始加载和新帖提示。 */
import { Fragment, memo, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import { Effect } from '@animate-ui/react/primitives/effects/effect'
import { MotionGrid, MotionGridCells, type Frame } from '@animate-ui/react/primitives/motion-grid'
import { useMotionTokens } from '@animate-ui/react/utils/motion'
import { ArrowUp } from '@/components/animate-ui/icons/arrow-up'
import { LoaderCircle } from '@/components/animate-ui/icons/loader-circle'
import { X } from '@/components/animate-ui/icons/x'
import { Tip } from '@/components/ui/tooltip'
import { isReading, type Author, type ReactionKind } from '@/protocol'
import { Avatar } from './Avatar'
import { ConnectionRow } from './ConnectionRow'
import { MediaGrid } from './MediaGrid'
import { NotificationRow } from './NotificationRow'
import { PostItem } from './PostItem'
import type { Post } from './posts'
import { TrendList } from './TrendList'
import type { FeedState } from './useFeed'
import { usePullToRefresh } from './usePullToRefresh'
import type { TimelineNavigation } from './useTimelineNavigation'

interface FeedListProps {
  source: FeedState
  navigation: TimelineNavigation
  onDisconnect: (expired: boolean) => void
  children?: ReactNode
  afterFocal?: ReactNode
  focalPost?: Post
  account?: Author | null
  notifications?: boolean
  media?: boolean
  people?: boolean
  removeOnDeactivate?: ReactionKind
  active?: boolean
  empty: string
}

const pagingFrames: Frame[] = [
  [[0, 0]],
  [[1, 0]],
  [[2, 0]],
  [[1, 0]],
]

const THREAD_FIRST_BATCH = 2
const THREAD_REVEAL_BATCH = 2
const POST_BATCH = 8
const POST_PREFETCH = 560

interface PostListProps {
  posts: Post[]
  focalPost?: Post
  afterFocal?: ReactNode
  entering: string[]
  account?: Author | null
  removeOnDeactivate?: ReactionKind
  openPost: TimelineNavigation['openPost']
  openProfile?: TimelineNavigation['openProfile']
  openLink: TimelineNavigation['openLink']
  searchFor: TimelineNavigation['searchFor']
  openComposer: TimelineNavigation['openComposer']
  refreshActive: TimelineNavigation['refreshActive']
  onDisconnect: (expired: boolean) => void
  onDismiss: (id: string) => void
}

/** 帖子批次只在数据、挂载数量或操作回调变化时重新协调，导航切换不重复创建整列节点。 */
const PostList = memo(function PostList({
  posts, focalPost, afterFocal, entering, account, removeOnDeactivate,
  openPost, openProfile, openLink, searchFor, openComposer, refreshActive, onDisconnect, onDismiss,
}: PostListProps) {
  return posts.map(post => post.id === focalPost?.id ? (
    <Fragment key={post.id}>
      <PostItem
        post={post}
        onOpenThread={openPost}
        onProfile={openProfile}
        onLink={openLink}
        onSearch={searchFor}
        onCompose={openComposer}
        onRefresh={refreshActive}
        onDisconnect={onDisconnect}
        account={account}
        removeOnDeactivate={removeOnDeactivate}
        onDismiss={onDismiss}
      />
      {afterFocal}
    </Fragment>
  ) : (
    <PostItem
      key={post.id}
      post={post}
      onSelect={openPost}
      onOpenThread={openPost}
      onProfile={openProfile}
      onLink={openLink}
      onSearch={searchFor}
      onCompose={openComposer}
      onRefresh={refreshActive}
      onDisconnect={onDisconnect}
      account={account}
      inlineReplies={!focalPost}
      fresh={entering.includes(post.id)}
      removeOnDeactivate={removeOnDeactivate}
      onDismiss={onDismiss}
    />
  ))
})

/** 首次读取时按帖子结构展示骨架，避免切换页面只剩空白和转圈。 */
function FeedSkeleton() {
  return (
    <div className="feed-skeleton" role="status" aria-label="正在加载">
      {[0, 1, 2].map(row => (
        <div key={row} className="skeleton-post" aria-hidden="true">
          <span className="skeleton-avatar" />
          <div className="skeleton-body">
            <span className="skeleton-line" />
            <span className="skeleton-line" />
            <span className="skeleton-line" />
            <span className="skeleton-actions" />
          </div>
        </div>
      ))}
    </div>
  )
}

/** 列表刷新时保留已读内容，详情首屏优先展示刚选中的帖子。 */
export function FeedList({
  source, navigation, onDisconnect, children, afterFocal, focalPost, account, notifications = false,
  media, people = false, removeOnDeactivate, active = true, empty,
}: FeedListProps) {
  const { feed, viewport, loaded, initialLoading, loading, error, load, revision } = source
  const { newCount, pendingAuthors, entering, notice, dismissError, showLatest } = source
  const { openPost, openProfile, openLink, searchFor, openComposer, refreshActive } = navigation
  const requestedCursor = useRef<string | undefined>(undefined)
  const retryTimer = useRef<number | undefined>(undefined)
  const revealFrame = useRef<number | undefined>(undefined)
  const [retryTick, setRetryTick] = useState(0)
  const [revealed, setRevealed] = useState(THREAD_FIRST_BATCH)
  const [renderLimit, setRenderLimit] = useState(POST_BATCH)
  const threadPage = Boolean(focalPost)
  const revealing = threadPage && revealed < feed.posts.length
  const totalItems = notifications
    ? feed.notifications.length
    : people ? feed.users.length : feed.posts.length
  const hiddenPosts = threadPage ? revealing : renderLimit < totalItems
  const visiblePosts = useMemo(
    () => threadPage ? feed.posts.slice(0, revealed) : feed.posts.slice(0, renderLimit),
    [feed.posts, renderLimit, revealed, threadPage],
  )
  const trends = feed.trends ?? []
  const itemCount = notifications
    ? feed.notifications.length
    : people ? feed.users.length : feed.posts.length + trends.length
  const pullIndicator = usePullToRefresh(viewport, active && loaded && !loading && !source.needsRefresh, refresh)
  const { spring } = useMotionTokens()

  useEffect(() => () => {
    window.clearTimeout(retryTimer.current)
    if (revealFrame.current) {
      cancelAnimationFrame(revealFrame.current)
    }
  }, [])

  /** 会话详情接近底部时逐帧追加一批帖子，避免一次挂载整串列表。 */
  function scheduleReveal() {
    if (revealFrame.current) {
      return
    }
    revealFrame.current = requestAnimationFrame(() => {
      revealFrame.current = undefined
      setRevealed(count => Math.min(feed.posts.length, count + THREAD_REVEAL_BATCH))
    })
  }

  useEffect(() => {
    if (!threadPage || !active || !loaded || !revealing) {
      return
    }
    const list = viewport.current
    if (!list || !list.clientHeight) {
      return
    }
    const remaining = list.scrollHeight - list.scrollTop - list.clientHeight
    if (remaining > Math.max(320, list.clientHeight)) {
      return
    }
    scheduleReveal()
  }, [active, feed.posts.length, loaded, revealed, revealing, threadPage, viewport])

  /** 已经停在底部时继续挂下一批，避免分页返回后没有新的滚动事件而停在半截。 */
  useEffect(() => {
    if (!active || threadPage || !loaded || !hiddenPosts) {
      return
    }
    const list = viewport.current
    if (!list || !list.clientHeight) {
      return
    }
    const remaining = list.scrollHeight - list.scrollTop - list.clientHeight
    if (remaining > POST_PREFETCH) {
      return
    }
    const frame = requestAnimationFrame(() => {
      setRenderLimit(count => Math.min(totalItems, count + POST_BATCH))
    })
    return () => cancelAnimationFrame(frame)
  }, [active, hiddenPosts, loaded, renderLimit, threadPage, totalItems, viewport])

  /** 稍后重新检查底部条件，避免读取器被占用时永久错过续页。 */
  function scheduleRetry(delay = 300) {
    window.clearTimeout(retryTimer.current)
    retryTimer.current = window.setTimeout(() => setRetryTick(value => value + 1), delay)
  }

  /** 手动刷新遇到其他读取占位时短暂等待后重试，不让下拉动作静默失效。 */
  function refresh(attempts = 0) {
    if (attempts >= 24) {
      return
    }
    if (isReading()) {
      window.setTimeout(() => refresh(attempts + 1), 300)
      return
    }
    void load().then(accepted => {
      if (!accepted) {
        window.setTimeout(() => refresh(attempts + 1), 300)
      }
    })
  }

  /** 请求下一页；读取器被占用时稍后重试，避免游标被永久视为已请求。 */
  function requestMore(cursor: string) {
    if (requestedCursor.current === cursor) {
      return
    }
    requestedCursor.current = cursor
    void load(cursor).then(accepted => {
      if (requestedCursor.current !== cursor) {
        return
      }
      requestedCursor.current = undefined
      if (!accepted) {
        scheduleRetry(400)
      }
    })
  }

  useEffect(() => {
    if (!active || revealing || hiddenPosts || !navigation.web || !feed.cursor || loading || error || source.needsRefresh || !loaded) {
      return
    }
    const list = viewport.current
    if (!list || !list.clientHeight) {
      return
    }
    const remaining = list.scrollHeight - list.scrollTop - list.clientHeight
    const nearBottom = remaining <= Math.max(320, list.clientHeight)
    const shortList = list.scrollHeight <= list.clientHeight * 2
    if (!nearBottom && !shortList) {
      return
    }
    if (requestedCursor.current === feed.cursor) {
      return
    }
    if (isReading()) {
      scheduleRetry(320)
      return
    }
    requestMore(feed.cursor)
  }, [active, error, feed.cursor, hiddenPosts, itemCount, loaded, loading, navigation.web, renderLimit, revealing, retryTick, revision, source.needsRefresh, viewport])

  /** 阅读接近底部时按游标预取一页，避免触底后等待。 */
  const continueReading = useEffectEvent(() => {
    const list = viewport.current
    if (!active || !list || !list.clientHeight || list.scrollTop <= 0) {
      return
    }
    const remaining = list.scrollHeight - list.scrollTop - list.clientHeight
    if (!threadPage && renderLimit < totalItems) {
      if (remaining <= POST_PREFETCH) {
        setRenderLimit(count => Math.min(totalItems, count + POST_BATCH))
      }
      return
    }
    if (!navigation.web || remaining > Math.max(320, list.clientHeight)) {
      return
    }
    if (revealing) {
      scheduleReveal()
      return
    }
    if (!feed.cursor || loading || error || source.needsRefresh) {
      return
    }
    if (requestedCursor.current === feed.cursor) {
      return
    }
    if (isReading()) {
      scheduleRetry(320)
      return
    }
    requestMore(feed.cursor)
  })

  useEffect(() => {
    const list = viewport.current
    if (!list) {
      return
    }
    let frame = 0

    /** 用原生被动监听并按帧合并触底检查，避免每个滚动事件都读取布局。 */
    function onScroll() {
      if (frame) {
        return
      }
      frame = requestAnimationFrame(() => {
        frame = 0
        continueReading()
      })
    }

    list.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      list.removeEventListener('scroll', onScroll)
      cancelAnimationFrame(frame)
    }
  }, [viewport])

  return (
    <>
      <div className="feed-notices" aria-live="polite">
        {error && loaded && (
          <Effect asChild fade slide={{ direction: 'down', offset: 6 }} transition={spring.reflow}>
            <div className="feed-notice is-error pointer-events-auto" role="alert">
              <span>{error}</span>
              <Button
                className="feed-notice-action"
                onClick={() => { void load(source.needsRefresh ? undefined : feed.cursor) }}
              >
                重试
              </Button>
              <Tip label="关闭提示" side="bottom">
                <IconButton className="feed-notice-close" aria-label="关闭提示" onClick={dismissError}>
                  <X size={13} animateOnHover />
                </IconButton>
              </Tip>
            </div>
          </Effect>
        )}
        {newCount > 0 && (
          <Effect fade slide={{ direction: 'down', offset: 6 }} transition={spring.reflow}>
            <Button data-latest className="feed-notice new-posts pointer-events-auto" onClick={showLatest}>
              {pendingAuthors.length > 0 && (
                <span className="new-posts-avatars" aria-hidden="true">
                  {pendingAuthors.map(author => (
                    <span key={author.id} className="new-posts-avatar"><Avatar user={author} /></span>
                  ))}
                </span>
              )}
              <span>{newCount} 条新帖子</span>
              <ArrowUp size={12} animateOnHover />
            </Button>
          </Effect>
        )}
        {notice && !error && newCount === 0 && (
          <Effect asChild fade slide={{ direction: 'down', offset: 6 }} transition={spring.reflow}>
            <p className="feed-notice">{notice}</p>
          </Effect>
        )}
      </div>
      <div className="feed-pull" ref={pullIndicator} aria-hidden="true">
        <LoaderCircle size={14} animate />
      </div>
      <div className="feed-scroll min-h-0 flex-1 overflow-auto" data-post-list ref={viewport}>
        {children}
        <TrendList trends={trends} navigation={navigation} />
        {focalPost && !loaded && (
          <PostItem
            key={focalPost.id}
            post={focalPost}
            onOpenThread={openPost}
            onProfile={openProfile}
            onLink={openLink}
            onSearch={searchFor}
            onCompose={openComposer}
            onRefresh={refreshActive}
            onDisconnect={onDisconnect}
            account={account}
            removeOnDeactivate={removeOnDeactivate}
            onDismiss={source.dismissPost}
          />
        )}
        {!loaded && (
          initialLoading ? (
            <FeedSkeleton />
          ) : (
            <div className="flex min-h-48 flex-col items-center justify-center gap-4 px-6 text-center">
              {error && <p role="alert" className="text-sm text-muted-foreground">{error}</p>}
              <Button data-refresh className="primary-action px-8" onClick={() => load()}>
                {error ? '重新加载' : '加载关注动态'}
              </Button>
            </div>
          )
        )}
        {media && <MediaGrid posts={feed.posts.slice(0, renderLimit)} />}
        {notifications && feed.notifications.slice(0, renderLimit).map(item => (
          <NotificationRow key={item.id} item={item} navigation={navigation} />
        ))}
        {people && (
          <div className="connection-list">
            {feed.users.slice(0, renderLimit).map(user => (
              <ConnectionRow
                key={user.id || user.username}
                user={user}
                account={account}
                navigation={navigation}
                onDisconnect={onDisconnect}
              />
            ))}
          </div>
        )}
        {!notifications && !media && !people && (
          <PostList
            posts={visiblePosts}
            focalPost={focalPost}
            afterFocal={afterFocal}
            entering={entering}
            account={account}
            removeOnDeactivate={removeOnDeactivate}
            openPost={openPost}
            openProfile={openProfile}
            openLink={openLink}
            searchFor={searchFor}
            openComposer={openComposer}
            refreshActive={refreshActive}
            onDisconnect={onDisconnect}
            onDismiss={source.dismissPost}
          />
        )}
        {loaded && !itemCount && <p className="py-12 text-center text-sm text-muted-foreground">{empty}</p>}
        {loading === 'more' && (
          <MotionGrid
            className="feed-paging"
            gridSize={[3, 1]}
            frames={pagingFrames}
            duration={380}
            role="status"
            aria-label="正在加载更多"
          >
            <MotionGridCells
              className="feed-paging-dot"
              activeProps={{ animate: { opacity: 1, scale: 1 } }}
              inactiveProps={{ animate: { opacity: 0.26, scale: 0.82 } }}
            />
          </MotionGrid>
        )}
      </div>
    </>
  )
}
