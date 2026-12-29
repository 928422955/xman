/** 在网页会话中切换帖子互动，结果以站点实际状态为准。 */
import { request } from './transport'
import type { ReactionKind, ReactionResult } from './types'

/** 请求桌面端在网页会话中切换点赞、转发或书签，返回站点确认后的状态。 */
export async function reactPost(postId: string, action: ReactionKind, active: boolean): Promise<ReactionResult> {
  return request('react', { postId, action, active })
}
