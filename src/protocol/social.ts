/** 关注、静音和屏蔽等账号关系操作。 */
import type { RelationshipAction, RelationshipResult } from './types'
import { request } from './transport'

/** 切换与指定用户的关系状态，结果以站点确认后的值为准。 */
export async function setRelationship(userId: string, action: RelationshipAction, active: boolean): Promise<RelationshipResult> {
  return request('relationship', { userId, action, active })
}

/** 从当前账号的粉丝列表中移除指定用户。 */
export async function removeFollower(userId: string) {
  return request('remove_follower', { userId })
}

/** 置顶或取消置顶当前账号的帖子。 */
export async function setPinned(postId: string, pinned: boolean) {
  return request('pin_post', { postId, pinned })
}

/** 更新当前账号的昵称、简介、位置和网站。 */
export async function updateProfile(input: {
  name: string
  bio: string
  location: string
  url: string
}) {
  return request('update_profile', input)
}
