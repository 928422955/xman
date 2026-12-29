/** 桌面更新协议只传递版本和进度，不向页面暴露下载地址和安装包。 */
import { Channel } from '@tauri-apps/api/core'
import { request } from './transport'

export const updates = {
  /** 没有可用更新时返回空值。 */
  check() {
    return request('check_update')
  },

  /** 进度只反映下载量，命令完成才表示验签通过。 */
  download(onProgress: (percent: number) => void) {
    const progress = new Channel<number>()
    progress.onmessage = onProgress
    return request('download_update', { progress })
  },

  /** 安装宿主已验证的包并重新启动。 */
  install() {
    return request('install_update')
  },
}
