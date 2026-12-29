/** 每个阅读页面单独保存列表、分页、滚动位置和未读提示。 */
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { auth, isReading, markNotificationsRead, ProtocolError, readPage, type Author, type Profile, type ReadingTarget, type Trend } from '@/protocol'
import { isFeedFresh, newestPostId, newerStatus, readFeedCache, restoreFeedCache, writeFeedCache } from './feedCache'
import { mergeNotifications, mergePosts, toNotifications, toPosts, type NotificationItem, type Post } from './posts'

export type FeedState = ReturnType<typeof useFeed>

const CHECK_INTERVAL = 30_000
const RESUME_AFTER = 15_000

interface Page {
  posts: Post[]
  notifications: NotificationItem[]
  trends: Trend[]
  users: Author[]
  cursor?: string
  topCursor?: string
}

/** 找出当前列表里尚未出现的新帖，供插入动画和未读数共用。 */
function addedPosts(current: Post[], latest: Post[]) {
  const known = new Set(current.map(post => post.id))
  return latest.filter(post => !known.has(post.id))
}

/** 只挑出比现有水位更新且列表里没有的帖子，避免刷新把旧推荐插到顶部。 */
function unseenPosts(current: Post[], latest: Post[], watermark?: string) {
  const known = new Set(current.map(post => post.id))
  return latest.filter(post => !known.has(post.id) && (!watermark || newerStatus(post.id, watermark)))
}

/** 只有首页时间线需要后台检查新帖，其他页面按需刷新。 */
function liveTimeline(target: ReadingTarget) {
  return target.kind === 'following' || target.kind === 'forYou'
}

/** 判断一页是否已有可展示内容，通知没有目标帖时仍算有效内容。 */
function pageHasContent(page: Page, target: ReadingTarget) {
  return page.posts.length > 0
    || page.trends.length > 0
    || page.users.length > 0
    || (target.kind === 'notifications' && page.notifications.length > 0)
}

/** 合并趋势列表，同一编号或名称只保留最先出现的位置。 */
function mergeTrends(first: Trend[], second: Trend[] = []) {
  const merged = new Map(first.map(trend => [trend.id || trend.name, trend]))
  for (const trend of second) {
    const key = trend.id || trend.name
    if (!merged.has(key)) {
      merged.set(key, trend)
    }
  }
  return [...merged.values()]
}

/** 合并用户列表，重复用户只保留最先出现的位置。 */
function mergeUsers(first: Author[], second: Author[] = []) {
  const merged = new Map(first.map(user => [user.id || user.username, user]))
  for (const user of second) {
    const key = user.id || user.username
    if (!merged.has(key)) {
      merged.set(key, user)
    }
  }
  return [...merged.values()]
}

/** 刷新期间继续展示原列表，离开顶部后暂存新帖直到用户主动查看。 */
export function useFeed(
  target: ReadingTarget,
  active: boolean,
  web: boolean,
  onDisconnect: (expired: boolean) => void,
  refreshKey = 0,
) {
  const [initial] = useState(() => readFeedCache(target))
  const [restored, setRestored] = useState(Boolean(initial))
  const [account, setAccount] = useState<Author | null | undefined>(initial?.account)
  const [profile, setProfile] = useState<Profile | null | undefined>(initial?.profile)
  const loaded = account !== undefined
  const busy = useRef(false)
  const resumeAttempted = useRef(false)
  const refreshed = useRef(!initial || isFeedFresh(initial))
  const lastChecked = useRef(Date.now())
  const enteringTimer = useRef<number | undefined>(undefined)
  const checkRetry = useRef<number | undefined>(undefined)
  const [needsRefresh, setNeedsRefresh] = useState(false)
  const [feed, setFeed] = useState<Page>(() => initial
    ? {
      posts: initial.posts,
      notifications: initial.notifications ?? [],
      trends: initial.trends ?? [],
      users: initial.users ?? [],
      cursor: initial.cursor,
      topCursor: initial.top_cursor,
    }
    : { posts: [], notifications: [], trends: [], users: [] })
  const [watermark, setWatermark] = useState(initial?.newest_id)
  const [pending, setPending] = useState<Post[]>()
  const [entering, setEntering] = useState<string[]>([])
  const [loading, setLoading] = useState<'refresh' | 'more'>()
  const [initialRetry, setInitialRetry] = useState<'waiting' | 'attempted'>()
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [revision, setRevision] = useState(0)
  const viewport = useRef<HTMLDivElement>(null)
  const seenRefresh = useRef(refreshKey)
  const pendingPosts = pending ? addedPosts(feed.posts, pending) : []
  const newCount = pendingPosts.length
  const latestState = useRef({ feed, watermark, account, profile })
  latestState.current = { feed, watermark, account, profile }
  const targetRef = useRef(target)
  targetRef.current = target
  const pendingAuthors = Array.from(new Map(
    pendingPosts.flatMap(post => post.author ? [[post.author.id, post.author] as const] : []),
  ).values()).slice(0, 3)

  useEffect(() => {
    if (!active || restored || loaded) {
      return
    }
    let cancelled = false
    const source = targetRef.current
    void restoreFeedCache(source).then(cached => {
      if (cancelled || busy.current) {
        return
      }
      if (cached) {
        setAccount(cached.account)
        setProfile(cached.profile)
        setWatermark(cached.newest_id)
        setFeed({
          posts: cached.posts, notifications: cached.notifications ?? [], trends: cached.trends ?? [],
          users: cached.users ?? [], cursor: cached.cursor, topCursor: cached.top_cursor,
        })
        refreshed.current = isFeedFresh(cached)
        if (source.kind === 'notifications' && cached.top_cursor) {
          void markNotificationsRead(source.filter, cached.top_cursor).catch(() => {})
        }
      }
      setRestored(true)
    })
    return () => {
      cancelled = true
    }
  }, [active, restored, loaded])

  useEffect(() => {
    if (!web || !active || !restored || error || loading || (loaded && refreshed.current)) {
      return
    }
    if (initialRetry === 'waiting') {
      const timer = window.setTimeout(() => setInitialRetry('attempted'), 800)
      return () => window.clearTimeout(timer)
    }
    void load()
  }, [web, active, restored, loaded, error, loading, initialRetry])

  useEffect(() => {
    if (seenRefresh.current === refreshKey) {
      return
    }
    seenRefresh.current = refreshKey
    if (!web || !active || busy.current) {
      return
    }
    void load()
  }, [refreshKey, active, web])

  /** 窗口恢复时只重试一次失败的首屏或后台刷新，已读列表保持原位。 */
  const resume = useEffectEvent(() => {
    if (web && active && error && !busy.current && !resumeAttempted.current && !document.hidden
      && (!loaded || !refreshed.current)) {
      resumeAttempted.current = true
      void load()
    }
  })

  useEffect(() => {
    if (!web || !active || !error || (loaded && refreshed.current)) {
      return
    }
    /** 只监听当前页面重新可见或恢复网络的事件。 */
    function retryInitialPage() {
      resume()
    }
    window.addEventListener('focus', retryInitialPage)
    window.addEventListener('online', retryInitialPage)
    document.addEventListener('visibilitychange', retryInitialPage)
    return () => {
      window.removeEventListener('focus', retryInitialPage)
      window.removeEventListener('online', retryInitialPage)
      document.removeEventListener('visibilitychange', retryInitialPage)
    }
  }, [web, active, loaded, error])

  useEffect(() => {
    if (notice) {
      const timer = window.setTimeout(() => setNotice(''), 1800)
      return () => window.clearTimeout(timer)
    }
  }, [notice])

  useEffect(() => () => window.clearTimeout(enteringTimer.current), [])
  useEffect(() => () => window.clearTimeout(checkRetry.current), [])

  /** 标记刚插入顶部的帖子，短时间后清除动画状态。 */
  function markEntering(posts: Post[]) {
    if (!posts.length) {
      return
    }
    setEntering(posts.map(post => post.id))
    window.clearTimeout(enteringTimer.current)
    enteringTimer.current = window.setTimeout(() => setEntering([]), 700)
  }

  /** 把当前列表、顶部水位和旧页游标一并写入本地，供下次启动先展示。 */
  function remember(page: Page, newest: string | undefined, member: Author | null, details: Profile | null | undefined) {
    writeFeedCache(target, {
      posts: page.posts,
      notifications: page.notifications,
      trends: page.trends,
      users: page.users,
      cursor: page.cursor,
      top_cursor: page.topCursor,
      account: member,
      profile: details,
      newest_id: newest,
    })
  }

  /** 读取首页或下一页；后台检查不展示加载状态，占用中返回 false 供列表稍后重试。 */
  async function load(next?: string, options: { background?: boolean } = {}) {
    const background = Boolean(options.background)
    if (busy.current) {
      return false
    }
    busy.current = true
    setRestored(true)
    if (!next) {
      lastChecked.current = Date.now()
    }
    if (!background) {
      setLoading(next ? 'more' : 'refresh')
      setNotice('')
      setError('')
    }
    try {
      const result = await readPage(target, next)
      const posts = mergePosts(toPosts(result.posts))
      const trends = mergeTrends([], result.trends ?? [])
      const users = target.kind === 'search' && target.order === 'people'
        ? mergeUsers([], result.posts.includes?.users ?? [])
        : []
      const page: Page = {
        posts,
        notifications: mergeNotifications(toNotifications(result, posts)),
        trends,
        users,
        cursor: result.posts.meta?.next_token,
        topCursor: result.posts.meta?.top_cursor,
      }
      const member = result.account ?? account ?? null
      const details = result.profile ?? profile ?? null
      const newest = newestPostId(page.posts, result.posts.meta?.newest_id)
      setAccount(member)
      if (result.profile) {
        setProfile(result.profile)
      }
      if (!next && target.kind === 'notifications' && page.topCursor) {
        void markNotificationsRead(target.filter, page.topCursor).catch(() => {})
      }
      refreshed.current = true
      if (next) {
        const merged = {
          posts: mergePosts(feed.posts, page.posts),
          notifications: mergeNotifications(feed.notifications, page.notifications),
          trends: mergeTrends(feed.trends, page.trends),
          users: mergeUsers(feed.users, page.users),
          cursor: (page.posts.length || page.users.length || page.notifications.length)
            && page.cursor && page.cursor !== next ? page.cursor : undefined,
          topCursor: feed.topCursor ?? page.topCursor,
        }
        setFeed(merged)
        remember(merged, watermark, member, details)
        return true
      }
      const live = liveTimeline(target)
      if (needsRefresh || !pageHasContent(feed, target) || !live) {
        setNeedsRefresh(false)
        setPending(undefined)
        setFeed(page)
        setWatermark(newest)
        remember(page, newest, member, details)
        viewport.current?.scrollTo(0, 0)
        return true
      }
      const updates = new Map(page.posts.map(post => [post.id, post]))
      const currentPosts = feed.posts.map(post => updates.get(post.id) ?? post)
      const fresh = unseenPosts(feed.posts, page.posts, watermark)
      const baseCursor = feed.cursor ?? page.cursor
      const nextWatermark = newest && newerStatus(newest, watermark) ? newest : watermark
      if (!fresh.length) {
        const merged = {
          posts: currentPosts,
          notifications: feed.notifications,
          trends: feed.trends,
          users: feed.users,
          cursor: baseCursor,
          topCursor: feed.topCursor ?? page.topCursor,
        }
        const nextPending = pending?.map(post => updates.get(post.id) ?? post)
        setFeed(merged)
        if (nextPending) {
          setPending(nextPending)
        }
        setWatermark(nextWatermark)
        remember(nextPending ? { ...merged, posts: mergePosts(nextPending, merged.posts) } : merged,
          nextWatermark, member, details)
        if (!background) {
          setNotice('已是最新')
        }
        return true
      }
      const mergedPending = pending ? mergePosts(fresh, pending.map(post => updates.get(post.id) ?? post)) : fresh
      const atTop = (viewport.current?.scrollTop ?? 0) <= 0
      if (!atTop) {
        const merged = {
          posts: currentPosts,
          notifications: feed.notifications,
          trends: feed.trends,
          users: feed.users,
          cursor: baseCursor,
          topCursor: feed.topCursor ?? page.topCursor,
        }
        setFeed(merged)
        setPending(mergedPending)
        setWatermark(nextWatermark)
        remember({ ...merged, posts: mergePosts(mergedPending, merged.posts) },
          nextWatermark, member, details)
        if (!background) {
          setNotice(mergedPending.length + ' 条新帖子')
        }
        return true
      }
      const merged = {
        posts: mergePosts(mergedPending, currentPosts),
        notifications: feed.notifications,
        trends: feed.trends,
        users: feed.users,
        cursor: baseCursor,
        topCursor: feed.topCursor ?? page.topCursor,
      }
      setPending(undefined)
      setFeed(merged)
      setWatermark(nextWatermark)
      remember(merged, nextWatermark, member, details)
      markEntering(mergedPending)
      if (!background) {
        setNotice(mergedPending.length + ' 条新帖子')
      }
      return true
    } catch (reason) {
      if (reason instanceof ProtocolError && reason.code === 'cancelled') {
        return background || !next
      }
      if (reason instanceof ProtocolError && reason.code === 'expired') {
        onDisconnect(true)
        return true
      }
      if (background) {
        return true
      }
      if (web && !loaded && !next && !initialRetry && liveTimeline(target)
        && reason instanceof ProtocolError && reason.retryableRead) {
        setInitialRetry('waiting')
        return true
      }
      if (reason instanceof ProtocolError && reason.code === 'cursorLost') {
        setNeedsRefresh(true)
        setError('分页位置已变化，刷新后可继续阅读')
        return true
      }
      setError(reason instanceof ProtocolError && reason.message || '读取内容失败')
      return true
    } finally {
      busy.current = false
      setRevision(value => value + 1)
      if (!background) {
        setLoading(undefined)
      }
    }
  }

  /** 后台只检查首页新帖，避开正在进行的用户读取，失败不打断当前阅读。 */
  const checkNewPosts = useEffectEvent(() => {
    if (!web || !active || !loaded || needsRefresh || !liveTimeline(target)) {
      return
    }
    if (busy.current || isReading()) {
      window.clearTimeout(checkRetry.current)
      checkRetry.current = window.setTimeout(() => checkNewPosts(), 4000)
      return
    }
    void load(undefined, { background: true })
  })

  useEffect(() => {
    if (!web || !active || !loaded || needsRefresh || !liveTimeline(target)) {
      return
    }
    const timer = window.setInterval(checkNewPosts, CHECK_INTERVAL)
    return () => {
      window.clearInterval(timer)
      window.clearTimeout(checkRetry.current)
    }
  }, [web, active, loaded, needsRefresh, target.kind])

  /** 切回首页后按上次检查时间补一次刷新，避免长时间停留后内容陈旧。 */
  useEffect(() => {
    if (!web || !active || !loaded || needsRefresh || !liveTimeline(target)) {
      return
    }
    let timer = 0
    /** 距上次检查过久时补查一次，站点仍被占用就稍后重试。 */
    function checkIfStale() {
      if (document.hidden || Date.now() - lastChecked.current <= CHECK_INTERVAL) {
        return
      }
      if (busy.current || isReading()) {
        timer = window.setTimeout(checkIfStale, 4000)
        return
      }
      checkNewPosts()
    }
    checkIfStale()
    return () => window.clearTimeout(timer)
  }, [web, active, loaded, error, needsRefresh, target.kind])

  /** 窗口重新聚焦或从后台恢复时，距离上次检查过久就补一次静默刷新。 */
  const checkWhenVisible = useEffectEvent(() => {
    if (document.hidden) {
      return
    }
    if (Date.now() - lastChecked.current > RESUME_AFTER) {
      checkNewPosts()
    }
  })

  useEffect(() => {
    if (!web || !active) {
      return
    }
    /** 把焦点和可见性恢复统一交给最新页面状态判断。 */
    function onResume() {
      checkWhenVisible()
    }
    window.addEventListener('focus', onResume)
    document.addEventListener('visibilitychange', onResume)
    return () => {
      window.removeEventListener('focus', onResume)
      document.removeEventListener('visibilitychange', onResume)
    }
  }, [web, active])

  /** 在原列表顶部展示已收到的新帖，不重复请求。 */
  function showLatest() {
    if (pending?.length) {
      markEntering(pending)
      const merged = {
        posts: mergePosts(pending, feed.posts),
        notifications: feed.notifications,
        trends: feed.trends,
        users: feed.users,
        cursor: feed.cursor,
        topCursor: feed.topCursor,
      }
      setFeed(merged)
      remember(merged, watermark, account ?? null, profile)
      setPending(undefined)
    }
    viewport.current?.scrollTo(0, 0)
  }

  /** 结束当前客户端会话，不影响浏览器。 */
  async function signOut() {
    try {
      await auth.disconnect()
      onDisconnect(false)
    } catch {
      setError('无法退出，请重试')
    }
  }

  /** 关闭错误提示，保留已经加载的内容和未读提示。 */
  function dismissError() {
    setError('')
  }

  /** 从当前列表与缓存中移除已取消书签或喜欢的帖子。 */
  const dismissPost = useCallback((id: string) => {
    const current = latestState.current.feed
    if (!current.posts.some(post => post.id === id)) {
      return
    }
    const next = { ...current, posts: current.posts.filter(post => post.id !== id) }
    latestState.current = { ...latestState.current, feed: next }
    setFeed(next)
    writeFeedCache(targetRef.current, {
      posts: next.posts,
      notifications: next.notifications,
      trends: next.trends,
      users: next.users,
      cursor: next.cursor,
      top_cursor: next.topCursor,
      account: latestState.current.account ?? null,
      profile: latestState.current.profile,
      newest_id: latestState.current.watermark,
    })
  }, [])

  const initialLoading = !loaded && (!!loading || (web && !error))
  return {
    account, profile, loaded, initialLoading, feed, viewport, newCount, pendingAuthors, entering, loading, error, notice,
    load, signOut, showLatest, dismissError, dismissPost, needsRefresh, revision,
  }
}
