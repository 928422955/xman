/** 按阅读目标持久化首屏，启动时先展示本地内容再在后台刷新。 */
import { userStorage, type Author, type Profile, type ReadingTarget, type Trend } from '@/protocol'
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

/** 内存只保存当前会话近期使用的页面。 */
export function readFeedCache(target: ReadingTarget): CachedFeed | null {
  const value = memory.get(pageKey(target))
  return value && Date.now() - value.saved_at <= maxAge ? value : null
}

/** 从数据库恢复和从网络写入共用内存上限，最近更新的页面最后淘汰。 */
function keepFeed(key: string, value: CachedFeed) {
  memory.delete(key)
  if (memory.size >= 36) {
    const oldest = memory.keys().next().value
    if (oldest) {
      memory.delete(oldest)
    }
  }
  memory.set(key, value)
}

/** 按需读取数据库，仅在旧快照明确属于当前账号时才迁移。 */
export async function restoreFeedCache(target: ReadingTarget): Promise<CachedFeed | null> {
  const storage = userStorage()
  if (!storage.id) {
    return null
  }
  const key = pageKey(target)
  let value = await storage.read<CachedFeed>('feed', key)
  if (storage !== userStorage()) {
    return null
  }
  if (!value) {
    try {
      const legacy = JSON.parse(localStorage.getItem(prefix + key) ?? 'null') as CacheInput | null
      if (!legacy || legacy.account?.id !== storage.id || !Array.isArray(legacy.posts)
        || legacy.version !== 4 || Date.now() - legacy.saved_at > maxAge) {
        return null
      }
      value = legacy
      void storage.write('feed', key, legacy).then(saved => {
        if (!saved || storage !== userStorage()) {
          return
        }
        if (key === 'home:following' && legacy.account) {
          const { id, username } = legacy.account
          localStorage.setItem('xman-legacy-draft-owner', JSON.stringify({ id, username }))
        }
        localStorage.removeItem(prefix + key)
      }).catch(() => {})
    } catch {
      return null
    }
  }
  if (!Array.isArray(value.posts) || (value.account && value.account.id !== storage.id)) {
    return null
  }
  const latest = readFeedCache(target) ?? value
  keepFeed(key, latest)
  return latest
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
  keepFeed(key, cached)
  const storage = userStorage()
  if (storage.id && (!cached.account || cached.account.id === storage.id)) {
    void storage.write('feed', key, cached)
  }
}

/** 注销时只释放内存，独立数据库保留给对应账号下次使用。 */
export function clearFeedCache() {
  memory.clear()
}
