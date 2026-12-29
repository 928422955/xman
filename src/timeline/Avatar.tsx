/** 帖子和当前账号共用的头像。 */
import { UserRound } from 'lucide-react'
import type { Author } from '@/protocol'

/** 使用接口提供的头像，未返回头像时以通用图标占位。 */
export function Avatar({ user }: { user?: Author }) {
  if (!user?.profile_image_url) {
    return <UserRound className="size-full rounded-full bg-muted p-2" />
  }
  return (
    <img
      src={user.profile_image_url}
      referrerPolicy="no-referrer"
      loading="lazy"
      decoding="async"
      draggable={false}
      className="size-full rounded-full"
      alt=""
    />
  )
}
