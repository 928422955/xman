/** 发布、回复、引用和删除帖子的协议方法。 */
import { request } from './transport'
import type { ComposeResult, UploadMediaResult } from './types'

/** 在当前网页会话里发布内容，回复和引用通过可选目标区分。 */
export async function composePost(input: {
  text: string
  replyTo?: string
  quoteUrl?: string
  mediaIds?: string[]
}): Promise<ComposeResult> {
  return request('compose', input)
}

/** 删除当前账号自己的帖子。 */
export async function deletePost(postId: string) {
  return request('delete_post', { postId })
}

/** 上传发帖附件，返回站点分配的媒体编号。 */
export async function uploadMedia(input: { mimeType: string; data: string }): Promise<UploadMediaResult> {
  return request('upload_media', input)
}
