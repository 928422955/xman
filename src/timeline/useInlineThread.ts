/** 按需读取单条帖子的会话回复，首次展开先展示本地缓存。 */
import { useEffect, useRef, useState } from 'react'
import { isReading, ProtocolError, readPage, type Author, type Thread } from '@/protocol'
import { isFeedFresh, newestPostId, readFeedCache, restoreFeedCache, writeFeedCache } from './feedCache'
import { mergePosts, toPosts, type Post } from './posts'

/** 合并新会话与旧缓存，保留已展开过的回复直到新结果到达。 */
function mergeThread(current: Post[], latest: Post[]) {
  if (latest.length <= 1) {
    return current.length ? current : latest
  }
  return mergePosts(latest, current)
}

/** 只保留当前帖以下的回复，过滤会话接口附带的祖先和旁支。 */
function threadTree(posts: Post[], rootId: string) {
  if (!posts.some(post => post.id !== rootId && post.in_reply_to_id)) {
    return posts
  }
  const children = new Map<string, Post[]>()
  for (const post of posts) {
    if (!post.in_reply_to_id) {
      continue
    }
    const siblings = children.get(post.in_reply_to_id) ?? []
    siblings.push(post)
    children.set(post.in_reply_to_id, siblings)
  }
  const keep = new Set([rootId])
  const queue = [rootId]
  while (queue.length > 0) {
    const current = queue.shift()
    if (!current) {
      continue
    }
    for (const child of children.get(current) ?? []) {
      if (keep.has(child.id)) {
        continue
      }
      keep.add(child.id)
      queue.push(child.id)
    }
  }
  return posts.filter(post => keep.has(post.id))
}

/** 只展示直接回复，更深层的回复由各自回复项的展开区域继续加载。 */
function directReplies(posts: Post[], rootId: string) {
  const descendants = posts.filter(post => post.id !== rootId)
  if (!descendants.some(post => post.in_reply_to_id)) {
    return descendants
  }
  const direct = descendants.filter(post => post.in_reply_to_id === rootId)
  return direct.length > 0 ? direct : descendants
}

/** 管理内联会话的缓存首屏、后台刷新和失败重试。 */
export function useInlineThread(post: Post, onDisconnect?: (expired: boolean) => void) {
  const target: Thread = { kind: 'thread', username: post.author?.username ?? 'i', id: post.id }
  const [initial] = useState(() => readFeedCache(target))
  const [posts, setPosts] = useState<Post[]>(() => initial ? threadTree(initial.posts, post.id) : [])
  const [account, setAccount] = useState<Author | null>(initial?.account ?? null)
  const [cursor, setCursor] = useState<string | undefined>(initial?.cursor)
  const [loaded, setLoaded] = useState(Boolean(initial))
  const [loading, setLoading] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState('')
  const [moreError, setMoreError] = useState('')
  const busy = useRef(false)
  const activated = useRef(false)
  const live = useRef(true)
  const retries = useRef(0)
  const waits = useRef(0)
  const retryTimer = useRef<number | undefined>(undefined)
  const currentPosts = useRef(posts)
  const currentCursor = useRef(cursor)

  /** 同步写入回复列表和内存引用，避免后台刷新覆盖刚读到的缓存。 */
  function applyPosts(next: Post[]) {
    currentPosts.current = next
    setPosts(next)
  }

  /** 同步写入续页游标和内存引用，供加载更多判断是否还有下一批回复。 */
  function applyCursor(next?: string) {
    currentCursor.current = next
    setCursor(next)
  }

  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
      window.clearTimeout(retryTimer.current)
    }
  }, [])

  useEffect(() => {
    if (activated.current) {
      return
    }
    activated.current = true
    void restoreThread()
  }, [])

  /** 仅在实际展开时读库，折叠后忽略迟到的结果。 */
  async function restoreThread() {
    const cached = initial ?? await restoreFeedCache(target)
    if (!live.current) {
      return
    }
    if (cached) {
      const scoped = threadTree(cached.posts, post.id)
      const expected = post.public_metrics?.reply_count
      const complete = expected == null || Boolean(cached.cursor) || directReplies(scoped, post.id).length >= expected
      const fresh = isFeedFresh(cached)
        && (scoped.length > 1 || post.public_metrics?.reply_count === 0)
        && complete
      applyPosts(mergePosts(scoped, currentPosts.current))
      applyCursor(cached.cursor)
      setAccount(cached.account ?? account)
      setLoaded(true)
      if (fresh) {
        return
      }
    }
    if (post.public_metrics?.reply_count === 0) {
      const only = [post]
      applyPosts(only)
      applyCursor(undefined)
      setLoaded(true)
      writeFeedCache(target, {
        posts: only,
        account,
        profile: null,
        newest_id: post.id,
      })
      return
    }
    if (!error) {
      void load()
    }
  }

  /** 延迟重试被取消的回复读取，读取器忙碌时继续等待而不抢占其他请求。 */
  function scheduleRetry() {
    window.clearTimeout(retryTimer.current)
    retryTimer.current = window.setTimeout(() => {
      if (!live.current) {
        return
      }
      if (isReading() && waits.current < 8) {
        waits.current += 1
        scheduleRetry()
        return
      }
      waits.current = 0
      void load()
    }, 500)
  }

  /** 读取完整会话，过期时交回登录入口，其他失败保留缓存并允许重试。 */
  async function load() {
    if (busy.current) {
      return
    }
    busy.current = true
    setLoading(true)
    setError('')
    try {
      const result = await readPage(target)
      const fresh = threadTree(toPosts(result.posts), post.id)
      const member = result.account ?? account
      const merged = mergeThread(currentPosts.current, fresh)
      const nextCursor = result.posts.meta?.next_token ?? undefined
      applyPosts(merged)
      applyCursor(nextCursor)
      setAccount(member)
      setLoaded(true)
      setMoreError('')
      retries.current = 0
      waits.current = 0
      writeFeedCache(target, {
        posts: merged,
        cursor: nextCursor,
        account: member,
        profile: null,
        newest_id: newestPostId(merged, result.posts.meta?.newest_id),
      })
    } catch (reason) {
      if (reason instanceof ProtocolError && reason.code === 'cancelled') {
        if (live.current && retries.current < 2) {
          retries.current += 1
          scheduleRetry()
          return
        }
        if (live.current && !currentPosts.current.some(item => item.id !== post.id)) {
          setError('读取回复被中断，请重试')
        }
        return
      }
      if (reason instanceof ProtocolError && reason.code === 'expired') {
        onDisconnect?.(true)
        return
      }
      const hasReplies = currentPosts.current.some(item => item.id !== post.id)
      if (!hasReplies) {
        setError(reason instanceof ProtocolError && reason.message || '读取回复失败')
      }
    } finally {
      busy.current = false
      setLoading(false)
    }
  }

  /** 按游标继续读取下一批回复，并保留当前已展示的全部回复。 */
  async function loadMore() {
    const next = currentCursor.current
    if (busy.current || !next) {
      return
    }
    busy.current = true
    setLoadingMore(true)
    setMoreError('')
    try {
      const result = await readPage(target, next)
      const fresh = threadTree(toPosts(result.posts), post.id)
      const member = result.account ?? account
      const merged = mergePosts(currentPosts.current, fresh)
      const reported = result.posts.meta?.next_token
      const nextCursor = reported && reported !== next ? reported : undefined
      applyPosts(merged)
      applyCursor(nextCursor)
      setAccount(member)
      setLoaded(true)
      writeFeedCache(target, {
        posts: merged,
        cursor: nextCursor,
        account: member,
        profile: null,
        newest_id: newestPostId(merged, result.posts.meta?.newest_id),
      })
    } catch (reason) {
      if (reason instanceof ProtocolError && reason.code === 'expired') {
        onDisconnect?.(true)
        return
      }
      setMoreError(reason instanceof ProtocolError && reason.message || '读取更多回复失败')
    } finally {
      busy.current = false
      setLoadingMore(false)
    }
  }

  return {
    replies: directReplies(posts, post.id),
    loaded,
    loading,
    loadingMore,
    error,
    moreError,
    hasMore: Boolean(cursor),
    retry: load,
    loadMore,
  }
}
