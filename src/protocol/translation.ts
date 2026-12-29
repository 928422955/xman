import { request } from './transport'
import type { TranslationResult } from './types'

/** 把帖子编号提交给桌面端翻译，由官方网页接口返回译文和源语言。 */
export async function translateText(postId: string, target: 'zh-CN' | 'en' = 'zh-CN'): Promise<TranslationResult> {
  return request('translate', { postId, target })
}
