/** 将协议中的帖子、作者和媒体关联成时间线展示模型。 */
import type { Author, Media, MediaItemPayload, Notification, TimelineResult, Tweet } from '@/protocol'

export interface Post extends Omit<Tweet, 'quoted'> {
  author?: Author
  reposted_by?: Author
  media: Media[]
  photos: Media[]
  quoted?: Post
}

export interface NotificationItem extends Notification {
  users: Author[]
  tweet?: Post
}

/** 为媒体窗口切换到更清晰的站点图片规格，无法解析时保留原地址。 */
function previewImageUrl(url: string) {
  try {
    const target = new URL(url)
    if (target.hostname === 'pbs.twimg.com' && target.pathname.startsWith('/media/')) {
      target.searchParams.set('name', 'large')
    }
    return target.toString()
  } catch {
    return url
  }
}

/** 在可用 MP4 中优先选择不超过 2.5Mbps 的最高码率版本。 */
export function videoSource(item: Media) {
  const variants = (item.variants ?? [])
    .filter(variant => variant.content_type === 'video/mp4' || variant.url.endsWith('.mp4'))
    .sort((left, right) => (right.bitrate ?? 0) - (left.bitrate ?? 0))
  if (!variants.length) {
    return undefined
  }
  const suitable = variants.find(variant => (variant.bitrate ?? 0) <= 2_500_000)
  return suitable?.url ?? variants[0].url
}

/** 把协议媒体转换成媒体窗口入参，缺失地址或无法播放的条目直接忽略。 */
export function mediaItemPayloads(media: Media[]): MediaItemPayload[] {
  return media.flatMap((item): MediaItemPayload[] => {
    if (item.type === 'photo') {
      if (!item.url) {
        return []
      }
      return [{
        type: 'photo',
        url: previewImageUrl(item.url),
        alt: item.alt_text ?? undefined,
        width: item.width,
        height: item.height,
      }]
    }
    if (item.type === 'video' || item.type === 'animated_gif') {
      const source = videoSource(item)
      if (!source) {
        return []
      }
      const kind: 'video' | 'animated_gif' = item.type === 'animated_gif' ? 'animated_gif' : 'video'
      return [{
        type: kind,
        url: source,
        poster: item.preview_image_url ?? item.url,
        alt: item.alt_text ?? undefined,
        width: item.width,
        height: item.height,
      }]
    }
    return []
  })
}

/** 合并当前分页返回的作者和图片，缺少关联数据时保留原帖正文。 */
function toPost(tweet: Tweet, users: Map<string, Author>, media: Map<string, Media>): Post {
  const { quoted: rawQuoted, ...rest } = tweet
  const attached = (tweet.attachments?.media_keys ?? []).flatMap(key => {
    const item = media.get(key)
    return item ? [item] : []
  })
  return {
    ...rest,
    text: tweet.note_tweet?.text ?? tweet.text,
    author: tweet.author_id ? users.get(tweet.author_id) : undefined,
    reposted_by: tweet.reposted_by_id ? users.get(tweet.reposted_by_id) : undefined,
    media: attached,
    photos: attached.filter(item => item.type === 'photo' && Boolean(item.url)),
    quoted: rawQuoted ? toPost(rawQuoted, users, media) : undefined,
  }
}

/** 把帖子列表里的作者、媒体和引用帖一次展开成展示模型。 */
export function toPosts({ data, includes }: TimelineResult['posts']): Post[] {
  const users = new Map(includes?.users?.map(user => [user.id, user]))
  const media = new Map(includes?.media?.map(item => [item.media_key, item]))
  return (data ?? []).map(tweet => toPost(tweet, users, media))
}

/** 把通知与目标帖子、触发用户关联起来，供通知列表直接渲染。 */
export function toNotifications(result: TimelineResult, posts = toPosts(result.posts)): NotificationItem[] {
  const users = new Map((result.posts.includes?.users ?? []).map(user => [user.id, user]))
  const byId = new Map(posts.map(post => [post.id, post]))
  return (result.notifications ?? []).map(notification => ({
    ...notification,
    users: (notification.users ?? []).map(user => user.id ? users.get(user.id) ?? user : user),
    tweet: notification.tweet_id ? byId.get(notification.tweet_id) : undefined,
  }))
}

/** 保留先出现的位置，同一页重复返回的帖子只显示一次。 */
export function mergePosts(first: Post[], second: Post[] = []) {
  const merged = new Map(first.map(post => [post.id, post]))
  for (const post of second) {
    if (!merged.has(post.id)) {
      merged.set(post.id, post)
    }
  }
  return [...merged.values()]
}

/** 合并通知列表，同一编号只保留最先出现的一条。 */
export function mergeNotifications(first: NotificationItem[], second: NotificationItem[] = []) {
  const merged = new Map(first.map(item => [item.id, item]))
  for (const item of second) {
    if (!merged.has(item.id)) {
      merged.set(item.id, item)
    }
  }
  return [...merged.values()]
}

/** 生成可在站内或系统中打开的帖子固定链接。 */
export function statusUrl(post: Pick<Post, 'id' | 'author'>) {
  return 'https://x.com/' + (post.author?.username ?? 'i') + '/status/' + post.id
}

/** 生成用户主页地址，供复制和外部打开复用。 */
export function profileUrl(user: Pick<Author, 'username'>) {
  return 'https://x.com/' + user.username
}
