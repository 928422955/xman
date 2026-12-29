/** 多窗口媒体预览的协议类型与宿主命令。 */
import { request } from './transport'

export type MediaKind = 'photo' | 'video' | 'animated_gif'

export interface MediaItemPayload {
  type: MediaKind
  url: string
  poster?: string
  alt?: string
  width?: number
  height?: number
}

export interface MediaPayload {
  token: number
  index: number
  items: MediaItemPayload[]
}

/** 请求宿主把媒体交给池中待命窗口展示。 */
export async function openMediaWindow(items: MediaItemPayload[], index = 0): Promise<void> {
  return request('media_open', { index, items })
}

/** 获取当前媒体窗口应展示的内容，用于补上预热期间错过的事件。 */
export async function currentMedia(): Promise<MediaPayload | null> {
  return request('media_state')
}

/** 关闭当前媒体窗口，宿主会把窗口收进池中。 */
export async function closeMediaWindow(): Promise<void> {
  return request('media_close')
}

/** 通过宿主网络栈下载视频原始字节，供媒体窗口生成 Blob 播放。 */
export async function fetchMediaVideo(url: string): Promise<ArrayBuffer> {
  return request('media_video', { url })
}

/** 只获取可供复制的站内图片。 */
export function fetchMediaImage(url: string) {
  return request('media_image', { url })
}

/** 宿主负责选择路径并保存，用户取消时返回 false。 */
export function saveMedia(url: string, video: boolean) {
  return request('save_media', { url, video })
}
