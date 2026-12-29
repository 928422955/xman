/** 引用帖卡片：复用正文和媒体渲染，点击空白区域进入被引用会话。 */
import { BadgeCheck, MessageSquare } from 'lucide-react'
import { provideActions } from '@/components/ui/ActionMenu'
import type { Author } from '@/protocol'
import { Avatar } from './Avatar'
import { Gallery } from './Gallery'
import { PostText } from './PostText'
import { postCopyActions } from './contextActions'
import type { Post } from './posts'

interface QuoteCardProps {
  post: Post
  interactive?: boolean
  onOpen?: (post: Post, trigger?: HTMLElement) => void
  onProfile?: (author: Author, trigger?: HTMLElement) => void
  onLink?: (url: string) => void
  onSearch?: (query: string) => void
}

/** 引用的帖子只展示紧凑信息，图片继续交给独立媒体窗口。 */
export function QuoteCard({ post, interactive = true, onOpen, onProfile, onLink, onSearch }: QuoteCardProps) {
  const author = post.author
  const body = post.text || (post.has_video ? '视频' : '查看图片帖')
  const content = (
    <>
      <header className="quote-head" data-username={author?.username}>
        <span className="quote-avatar"><Avatar user={author} /></span>
        {author && onProfile ? (
          <button
            type="button"
            className="quote-author"
            onClick={event => {
              event.stopPropagation()
              onProfile(author, event.currentTarget)
            }}
          >
            <strong>{author.name}</strong>
            {author.is_verified && <BadgeCheck size={13} className="post-verified" aria-label="已认证" />}
            <span>@{author.username}</span>
          </button>
        ) : (
          <div className="quote-author">
            <strong>{author?.name ?? post.author_id}</strong>
            {author?.is_verified && <BadgeCheck size={13} className="post-verified" aria-label="已认证" />}
            {author && <span>@{author.username}</span>}
          </div>
        )}
      </header>
      <PostText text={body} className="quote-text" onProfile={onProfile} onLink={onLink} onSearch={onSearch} />
      {post.media.length > 0 && (
        <div
          className="quote-media"
          onClick={event => event.stopPropagation()}
          onKeyDown={event => event.stopPropagation()}
        >
          <Gallery media={post.media} />
        </div>
      )}
    </>
  )
  if (!interactive || !onOpen) {
    return <div className="quote-card">{content}</div>
  }
  return (
    <div
      role="button"
      tabIndex={0}
      className="quote-card is-interactive"
      onContextMenu={event => {
        const origin = event.currentTarget
        provideActions(event.nativeEvent, [
          { label: '查看引用帖', icon: MessageSquare, run: () => onOpen(post, origin) },
          ...postCopyActions(post),
        ])
      }}
      onClick={event => {
        if (!window.getSelection()?.toString()) {
          onOpen(post, event.currentTarget)
        }
      }}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) {
          return
        }
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpen(post, event.currentTarget)
        }
      }}
    >
      {content}
    </div>
  )
}
