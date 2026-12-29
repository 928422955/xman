/** 按阅读目标持久化首屏，启动时先展示本地内容再在后台刷新。 */
import type { Author, Profile, ReadingTarget, Trend } from '@/protocol'
import type { NotificationItem, Post } from './posts'

const prefix = 'xman-feed-v1:'
const maxPosts = 100
const maxAge = 7 * 24 * 60 * 60 * 1000
const freshFor = 60_000
const memory = new Map<string, CachedFeed>()

export interface CachedFeed {
  posts: Post[]
  notifications?: NotificationItem[]
  trends?: Trend[]
  users?: Author[]
  cursor?: string
  top_cursor?: string
  account: Author | null
  profile?: Profile | null
  newest_id?: string
  saved_at: number
}

/** 缓存仍新鲜时直接复用，避免刚启动或切页就重复读取站点。 */
export function isFeedFresh(value: CachedFeed) {
  return Date.now() - value.saved_at < freshFor
}

interface CacheInput extends CachedFeed {
  version: 3 | 4
}

/** 生成稳定的页面键，搜索词和用户名不直接拼进存储键。 */
function pageKey(target: ReadingTarget) {
  switch (target.kind) {
    case 'following':
      return 'home:following'
    case 'forYou':
      return 'home:forYou'
    case 'explore':
      return 'explore'
    case 'bookmarks':
      return 'bookmarks'
    case 'notifications':
      return 'notifications:' + target.filter
    case 'search':
      return 'search:' + target.order + ':' + encodeURIComponent(target.query.trim())
    case 'profile':
      return 'profile:' + target.username.toLowerCase() + ':' + target.tab
    case 'thread':
      return 'thread:' + target.username.toLowerCase() + ':' + target.id
  }
}

/** 取帖子编号中的服务端水位，按雪花编号长度和字典序比较。 */
export function newestPostId(posts: Post[], reported?: string) {
  if (reported) {
    return reported
  }
  let newest = ''
  for (const post of posts) {
    const id = post.id.replace(/^0+/, '')
    const current = newest.replace(/^0+/, '')
    if (id.length > current.length || (id.length === current.length && id > current)) {
      newest = post.id
    }
  }
  return newest || undefined
}

/** 判断一个水位是否比已有水位更新。 */
export function newerStatus(left?: string, right?: string) {
  if (!left) {
    return false
  }
  if (!right) {
    return true
  }
  const current = left.replace(/^0+/, '')
  const previous = right.replace(/^0+/, '')
  return current.length > previous.length || (current.length === previous.length && current > previous)
}

/** 只接受结构完整的近期缓存，损坏或过期内容直接忽略。 */
export function readFeedCache(target: ReadingTarget): CachedFeed | null {
  const key = pageKey(target)
  const remembered = memory.get(key)
  if (remembered) {
    if (Date.now() - remembered.saved_at <= maxAge) {
      return remembered
    }
    memory.delete(key)
  }
  try {
    const raw = localStorage.getItem(prefix + key)
    if (!raw) {
      return null
    }
    const value = JSON.parse(raw) as Partial<CacheInput>
    if ((value.version !== 3 && value.version !== 4) || !Array.isArray(value.posts) || typeof value.saved_at !== 'number') {
      return null
    }
    if (Date.now() - value.saved_at > maxAge) {
      return null
    }
    const posts = value.posts.map(post => {
      const media = Array.isArray(post.media) ? post.media : (Array.isArray(post.photos) ? post.photos : [])
      return {
        ...post,
        media,
        photos: media.filter(item => item.type === 'photo' && Boolean(item.url)),
      }
    })
    const result: CachedFeed = {
      posts,
      notifications: Array.isArray(value.notifications) ? value.notifications : undefined,
      trends: Array.isArray(value.trends)
        ? value.trends.filter((item): item is Trend => Boolean(item)
          && typeof item === 'object'
          && typeof item.id === 'string'
          && typeof item.name === 'string')
        : undefined,
      users: Array.isArray(value.users) ? value.users : undefined,
      cursor: value.cursor,
      top_cursor: typeof value.top_cursor === 'string' ? value.top_cursor : undefined,
      account: value.account ?? null,
      profile: value.profile,
      newest_id: value.newest_id,
      saved_at: value.saved_at,
    }
    memory.set(key, result)
    return result
  } catch {
    return null
  }
}

/** 写入首屏、旧页游标和最新水位，裁剪时丢弃游标以免跳过未缓存内容。 */
export function writeFeedCache(target: ReadingTarget, value: Omit<CachedFeed, 'saved_at'>) {
  const key = pageKey(target)
  const posts = value.posts.slice(0, maxPosts)
  const notifications = (value.notifications ?? []).slice(0, maxPosts)
  const trends = (value.trends ?? []).slice(0, maxPosts)
  const users = (value.users ?? []).slice(0, maxPosts)
  const trimmed = posts.length < value.posts.length
    || notifications.length < (value.notifications?.length ?? 0)
    || trends.length < (value.trends?.length ?? 0)
    || users.length < (value.users?.length ?? 0)
  const cached: CachedFeed = {
    posts,
    notifications,
    trends,
    users,
    cursor: trimmed ? undefined : value.cursor,
    top_cursor: value.top_cursor,
    account: value.account,
    profile: value.profile,
    newest_id: value.newest_id,
    saved_at: Date.now(),
  }
  memory.set(key, cached)
  try {
    const payload: CacheInput = {
      version: 4,
      ...cached,
    }
    localStorage.setItem(prefix + key, JSON.stringify(payload))
  } catch {
    // 存储不可用时继续使用内存列表，不影响阅读。
  }
}

/** 退出或会话失效时丢弃所有账号相关内容。 */
export function clearFeedCache() {
  memory.clear()
  try {
    const keys: string[] = []
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index)
      if (key?.startsWith(prefix)) {
        keys.push(key)
      }
    }
    for (const key of keys) {
      localStorage.removeItem(key)
    }
  } catch {
    // 存储不可用时没有可清理的内容。
  }
}
