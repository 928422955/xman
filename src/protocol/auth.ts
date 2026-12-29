/** 登录流程与恢复偏好，账号状态由原生端维护。 */
import { Channel, isTauri } from '@tauri-apps/api/core'
import { ProtocolError, request } from './transport'
import type { Input, LoginProgress } from './types'

const clientId = import.meta.env.VITE_X_CLIENT_ID?.trim() ?? ''
const resumeKey = 'xman-resume-web'

/** 用户主动退出或会话过期后取消下次自动恢复。 */
export function forgetSession() {
  localStorage.removeItem(resumeKey)
}

/** 将原生通道中的阶段和错误文案拆成两类事件。 */
function loginProgress(value: string): LoginProgress {
  switch (value) {
    case 'loading':
    case 'ready':
    case 'browser':
    case 'confirming':
      return { phase: value }
    default:
      return { phase: 'error', message: value }
  }
}

export const auth = {
  canUseBrowser: Boolean(clientId),

  /** 仅记住上次使用的登录方式，站点会话由原 WebView 存储维护。 */
  async restore() {
    if (!isTauri()) {
      return null
    }
    const resumeWeb = !clientId && localStorage.getItem(resumeKey) === '1'
    return request('connected', { resumeWeb })
  },

  /** 仅转发当前登录任务的进度，忽略任务结束后到达的事件。 */
  async connect(onProgress: (event: LoginProgress) => void) {
    if (!isTauri()) {
      throw new ProtocolError('请在 XMan 桌面端登录')
    }
    let active = true
    const progress = new Channel<string>(value => {
      if (active) {
        onProgress(loginProgress(value))
      }
    })
    try {
      const kind = await request('connect', { clientId, progress })
      if (kind === 'web') {
        localStorage.setItem(resumeKey, '1')
      }
      return kind
    } finally {
      active = false
    }
  },

  /** 在原表单与系统浏览器之间切换。 */
  switchLogin(input: Input<'switch_login'>) {
    return request('switch_login', input)
  },

  /** 取消正在进行的登录，保留站点存储。 */
  cancelLogin() {
    return request('cancel_login')
  },

  /** 重新加载当前登录表单。 */
  reloadLogin() {
    return request('reload_login')
  },

  /** 原生端退出成功后再取消下次自动恢复。 */
  async disconnect() {
    await request('disconnect')
    forgetSession()
  },
}
