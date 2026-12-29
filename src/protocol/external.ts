/** 将站外链接交给系统默认浏览器打开。 */
import { request } from './transport'

/** 只提交普通 http/https 地址，具体校验由桌面宿主再次执行。 */
export function openExternal(url: string) {
  return request('open_external', { url })
}
