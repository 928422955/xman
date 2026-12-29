/** 阅读接口共用的账号、作者资料、帖子与分页模型。 */
export interface Author {
  id: string
  name: string
  username: string
  profile_image_url?: string | null
  banner_url?: string | null
  is_verified?: boolean
  verified_type?: string | null
  is_protected?: boolean
  bio?: string
  is_following?: boolean
  follows_you?: boolean
  is_muted?: boolean
  is_blocking?: boolean
}

export interface Profile extends Author {
  bio: string
  followers: string
  following: string
  followers_count?: number
  following_count?: number
  posts_count?: number
  location?: string
  website?: string
  website_url?: string
  joined_at?: string | null
}

export interface MediaVariant {
  bitrate?: number
  content_type?: string
  url: string
}

export interface Media {
  media_key: string
  type: string
  url?: string
  preview_image_url?: string
  alt_text?: string
  width?: number
  height?: number
  duration?: number
  variants?: MediaVariant[]
}

export interface LinkCard {
  title: string
  domain: string
  url: string
  image_url?: string | null
}

export interface Tweet {
  id: string
  text: string
  created_at?: string
  time_label?: string
  has_video?: boolean
  in_reply_to_id?: string
  liked?: boolean
  reposted?: boolean
  bookmarked?: boolean
  pinned?: boolean
  reposted_by_id?: string
  author_id?: string
  note_tweet?: { text: string }
  attachments?: { media_keys?: string[] }
  quoted?: Tweet | null
  card?: LinkCard | null
  replying_to?: string[]
  public_metrics?: {
    reply_count?: number | null
    retweet_count?: number | null
    like_count?: number | null
    impression_count?: number | null
  } | null
}

export interface Notification {
  id: string
  icon: string
  message: string
  bold_ranges?: [number, number][]
  users?: Author[]
  created_at?: string | null
  tweet_id?: string | null
}

export interface TrendGroup {
  name: string
  url?: string
}

export interface Trend {
  id: string
  name: string
  description?: string
  category?: string
  url?: string
  image_url?: string | null
  grouped_trends?: TrendGroup[]
}

export interface TimelineResult {
  account: Author | null
  profile?: Profile | null
  notifications?: Notification[]
  trends?: Trend[]
  posts: {
    data?: Tweet[]
    includes?: { users?: Author[]; media?: Media[] }
    meta?: { next_token?: string; top_cursor?: string; result_count?: number; newest_id?: string; oldest_id?: string }
  }
}

export type ConnectionKind = 'followers' | 'following'

export interface ConnectionsResult {
  account: Author | null
  users: Author[]
  meta?: { next_token?: string; result_count?: number }
}
