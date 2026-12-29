/** 宿主负责全局快捷键的注册、冲突处理和持久化。 */
import { request } from './transport'

export const windowShortcut = {
  read: () => request('window_shortcut'),
  set: (value: string | null) => request('set_window_shortcut', { value }),
}
