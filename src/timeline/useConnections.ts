/** 管理关注和粉丝列表的本地缓存、刷新与游标分页。 */
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { ProtocolError, readConnections, userStorage, type Author, type ConnectionKind } from '@/protocol'

const freshFor = 60_000
const maxUsers = 200

interface ConnectionsCache {
  users: Author[]
  cursor?: string
  account: Author | null
  saved_at: number
}

/** 生成稳定的用户列表缓存键。 */
function cacheKey(username: string, kind: ConnectionKind) {
  return kind + ':' + username.toLowerCase()
}

/** 写入列表首屏和游标，超出缓存上限时丢弃游标以免跳过内容。 */
function writeCache(
  username: string,
  kind: ConnectionKind,
  users: Author[],
  cursor: string | undefined,
  account: Author | null,
) {
  const trimmed = users.slice(0, maxUsers)
  const payload: ConnectionsCache = {
    users: trimmed,
    cursor: trimmed.length < users.length ? undefined : cursor,
    account,
    saved_at: Date.now(),
  }
  if (!account || account.id === userStorage().id) {
    void userStorage().write('connections', cacheKey(username, kind), payload)
  }
}

/** 保留先出现的位置，重复返回的用户只显示一次。 */
function mergeUsers(first: Author[], second: Author[]) {
  const merged = new Map(first.map(user => [user.id || user.username, user]))
  for (const user of second) {
    const key = user.id || user.username
    if (!merged.has(key)) {
      merged.set(key, user)
    }
  }
  return [...merged.values()]
}

/** 为个人页关系列表提供缓存首屏、刷新和滚动续页。 */
export function useConnections(
  username: string,
  kind: ConnectionKind,
  active: boolean,
  web: boolean,
  onDisconnect: (expired: boolean) => void,
  refreshKey = 0,
) {
  const [users, setUsers] = useState<Author[]>([])
  const [account, setAccount] = useState<Author | null>()
  const [cursor, setCursor] = useState<string>()
  const [loaded, setLoaded] = useState(false)
  const [restored, setRestored] = useState(false)
  const [loading, setLoading] = useState<'refresh' | 'more'>()
  const [error, setError] = useState('')
  const [moreError, setMoreError] = useState('')
  const busy = useRef(false)
  const lastLoaded = useRef(0)
  const refreshSeen = useRef(refreshKey)
  const viewport = useRef<HTMLDivElement>(null)

  /** 读取第一页或下一页；读取器忙碌时返回 false 供滚动监听稍后重试。 */
  async function load(next?: string) {
    if (busy.current || !web) {
      return false
    }
    busy.current = true
    setRestored(true)
    const storage = userStorage()
    setLoading(next ? 'more' : 'refresh')
    if (next) {
      setMoreError('')
    } else {
      setError('')
      setMoreError('')
    }
    try {
      const result = await readConnections(username, kind, next ?? null)
      if (storage !== userStorage()) {
        return true
      }
      const member = result.account ?? account ?? null
      setAccount(member)
      if (next) {
        const merged = mergeUsers(users, result.users)
        const reported = result.meta?.next_token
        const nextCursor = reported && reported !== next ? reported : undefined
        setUsers(merged)
        setCursor(nextCursor)
        setLoaded(true)
        lastLoaded.current = Date.now()
        writeCache(username, kind, merged, nextCursor, member)
        return true
      }
      const nextCursor = result.meta?.next_token
      setUsers(result.users)
      setCursor(nextCursor)
      setLoaded(true)
      lastLoaded.current = Date.now()
      writeCache(username, kind, result.users, nextCursor, member)
      viewport.current?.scrollTo(0, 0)
      return true
    } catch (reason) {
      if (reason instanceof ProtocolError && reason.code === 'expired') {
        onDisconnect(true)
        return true
      }
      if (reason instanceof ProtocolError && reason.code === 'cancelled') {
        return true
      }
      const message = reason instanceof ProtocolError && reason.message || '读取用户列表失败'
      if (next) {
        setMoreError(message)
      } else {
        setError(message)
      }
      return true
    } finally {
      busy.current = false
      setLoading(undefined)
    }
  }

  useEffect(() => {
    if (!active || !web || restored) {
      return
    }
    let cancelled = false
    void userStorage().read<ConnectionsCache>('connections', cacheKey(username, kind)).then(cached => {
      if (cancelled || busy.current) {
        return
      }
      if (cached && Array.isArray(cached.users)) {
        setUsers(cached.users)
        setAccount(cached.account)
        setCursor(cached.cursor)
        lastLoaded.current = cached.saved_at
        setLoaded(true)
      }
      setRestored(true)
    })
    return () => {
      cancelled = true
    }
  }, [active, web, restored, username, kind])

  useEffect(() => {
    if (!web || !active || !restored || busy.current || error) {
      return
    }
    if (!loaded || Date.now() - lastLoaded.current > freshFor) {
      void load()
    }
  }, [web, active, restored, loaded, error])

  useEffect(() => {
    if (refreshSeen.current === refreshKey) {
      return
    }
    refreshSeen.current = refreshKey
    if (!web || !active || busy.current) {
      return
    }
    void load()
  }, [refreshKey, web, active])

  /** 滚动到距底部 320 像素内时自动读取下一页。 */
  const continueReading = useEffectEvent(() => {
    const list = viewport.current
    if (!active || !list || !cursor || busy.current || moreError) {
      return
    }
    if (list.scrollHeight - list.scrollTop - list.clientHeight > 320) {
      return
    }
    void load(cursor)
  })

  useEffect(() => {
    const list = viewport.current
    if (!list) {
      return
    }
    let frame = 0
    /** 按帧合并滚动事件，避免每帧多次读取列表尺寸。 */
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

  /** 手动刷新第一页。 */
  function refresh() {
    void load()
  }

  /** 读取下一页；失败时保留当前列表和游标。 */
  function loadMore() {
    if (cursor) {
      void load(cursor)
    }
  }

  /** 重试失败的首屏。 */
  function retry() {
    void load()
  }

  /** 重试失败的续页。 */
  function retryMore() {
    if (cursor) {
      void load(cursor)
    }
  }

  return {
    users,
    account,
    loaded,
    loading,
    error,
    moreError,
    hasMore: Boolean(cursor),
    viewport,
    refresh,
    loadMore,
    retry,
    retryMore,
  }
}
