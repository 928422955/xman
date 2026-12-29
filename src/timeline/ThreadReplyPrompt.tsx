/** 帖子会话根帖下方的回复入口，保持在主阅读流内展开。 */
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { MessageCircle } from '@/components/animate-ui/icons/message-circle'
import type { Author } from '@/protocol'
import { Avatar } from './Avatar'
import type { Post } from './posts'

interface ThreadReplyPromptProps {
  post: Post
  account?: Author | null
  onCompose: (target: { replyTo?: Post; quote?: Post; onPosted?: () => void }) => void
}

/** 点击后直接打开底部回复面板，回复目标固定为当前根帖。 */
export function ThreadReplyPrompt({ post, account, onCompose }: ThreadReplyPromptProps) {
  return (
    <Button className="thread-reply-prompt" onClick={() => onCompose({ replyTo: post })}>
      <span className="thread-reply-avatar"><Avatar user={account ?? undefined} /></span>
      <span className="thread-reply-copy">回复 @{post.author?.username ?? 'i'}…</span>
      <MessageCircle size={16} animateOnHover />
    </Button>
  )
}
