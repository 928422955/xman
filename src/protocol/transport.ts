/** 将受类型约束的命令提交到桌面宿主。 */
import { invoke } from '@tauri-apps/api/core'
import type { CommandName, Input, Output } from './types'

const transientReadErrors = new Set(['连接 X 失败，请检查网络', '无法读取 X 响应', 'X 暂时无法返回数据'])

export class ProtocolError extends Error {
  readonly code: 'cancelled' | 'expired' | 'cursorLost' | 'failed'

  /** 仅允许网络和服务端临时故障触发读取重试。 */
  get retryableRead() {
    return this.code === 'failed' && transientReadErrors.has(this.message)
  }

  /** 保留可识别的控制信号，其他错误只向界面返回可读消息。 */
  constructor(reason: unknown) {
    const code = reason === 'cancelled' || reason === 'expired' || reason === 'cursorLost' ? reason : 'failed'
    super(code === 'failed' && typeof reason === 'string' ? reason : '')
    this.code = code
  }
}

/** 按命令名约束参数和结果，空参数命令无需传空对象。 */
export async function request<Name extends CommandName>(
  command: Name,
  ...args: Input<Name> extends undefined ? [] : [input: Input<Name>]
): Promise<Output<Name>> {
  try {
    return await invoke<Output<Name>>(command, args[0])
  } catch (reason) {
    throw new ProtocolError(reason)
  }
}
