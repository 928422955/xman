/** 按首页、书签、检索、个人页和帖子会话定义阅读目标。 */
import { forgetSession } from './auth'
import type { ConnectionKind, ConnectionsResult } from './models'
import { ProtocolError, request } from './transport'
import { userStorage } from './storage'

export type Home = { kind: 'following' } | { kind: 'forYou' }
export type Explore = { kind: 'explore' }
export type Bookmarks = { kind: 'bookmarks' }
export type NotificationFilter = 'all' | 'priority' | 'mentions'
export type Notifications = { kind: 'notifications'; filter: NotificationFilter }
export type Search = { kind: 'search'; query: string; order: 'top' | 'latest' | 'people' | 'media' }
export type UserPosts = { kind: 'profile'; username: string; tab: 'posts' | 'replies' | 'media' | 'likes' }
export type Thread = { kind: 'thread'; username: string; id: string }
export type ReadingTarget = Home | Explore | Bookmarks | Notifications | Search | UserPosts | Thread

let activeReads = 0
let threadTail: Promise<void> = Promise.resolve()

/** 判断是否仍有页面读取在等待，后台刷新据此避让用户操作。 */
export function isReading() {
  return activeReads > 0
}

/** 发送一次阅读请求，并在会话过期时清理本地登录提示。 */
async function submitRead(source: ReadingTarget, cursor: string | null) {
  const storage = userStorage()
  activeReads += 1
  try {
    const result = await request('timeline', { source, cursor })
    if (storage !== userStorage()) {
      throw new ProtocolError('cancelled')
    }
    storage.identify(result.account)
    return result
  } catch (error) {
    if (error instanceof ProtocolError && error.code === 'expired') {
      forgetSession()
    }
    throw error
  } finally {
    activeReads -= 1
  }
}

/** 帖子会话依次读取，避免连续展开回复时切换页面互相取消，其他目标直接读取。 */
export async function readPage(source: ReadingTarget, cursor: string | null = null) {
  if (source.kind !== 'thread') {
    return submitRead(source, cursor)
  }
  const previous = threadTail
  let release = () => {}
  threadTail = new Promise<void>(resolve => {
    release = resolve
  })
  await previous
  try {
    return await submitRead(source, cursor)
  } finally {
    release()
  }
}

/** 读取指定用户的关注或粉丝列表，并沿用互动操作的读取占位。 */
export async function readConnections(
  username: string,
  kind: ConnectionKind,
  cursor: string | null = null,
): Promise<ConnectionsResult> {
  activeReads += 1
  try {
    return await request('connections', { username, kind, cursor })
  } catch (error) {
    if (error instanceof ProtocolError && error.code === 'expired') {
      forgetSession()
    }
    throw error
  } finally {
    activeReads -= 1
  }
}

/** 读取当前账号的未读通知数量，供主导航和抽屉展示提醒。 */
export async function readUnreadNotifications(): Promise<{ count: number }> {
  return request('unread_notifications')
}

/** 将指定通知分类同步到顶部游标，让站点侧未读状态与客户端保持一致。 */
export async function markNotificationsRead(filter: NotificationFilter, cursor: string) {
  return request('mark_notifications_read', { filter, cursor })
}
