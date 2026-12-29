/** 每次登录独立持有存储上下文；同一账号串行提交，切号后不复用内存和队列。 */
import { useSyncExternalStore } from 'react'
import type { Author } from './models'
import { request } from './transport'
import type { Input } from './types'

type Table = Input<'user_storage'>['table']
type Operation = Input<'user_storage'>['operation']
const listeners = new Set<() => void>()

/** 每个任务捕获提交时的账号，数据库错误仅影响本地缓存。 */
function createStorage() {
  let userId = ''
  let pending = Promise.resolve<unknown>(undefined)

  /** 操作按调用顺序入队，失败不阻塞后续操作。 */
  function enqueue(table: Table, key: string, operation: Operation) {
    const owner = userId
    if (!owner) {
      return Promise.resolve(null)
    }
    const task = pending.then(() => request('user_storage', { userId: owner, table, key, operation }))
    pending = task.catch(() => null)
    return task
  }

  return {
    /** 仅接收本次阅读返回的账号，用户名回退值不参与建库。 */
    identify(account: Author | null) {
      if (this !== current || userId || !account || !/^[1-9]\d{0,19}$/.test(account.id) || account.id === account.username) {
        return
      }
      userId = account.id
      for (const notify of listeners) {
        notify()
      }
    },
    get id() {
      return userId
    },
    /** 未绑定账号、缓存缺失或读取失败均交给调用方回退。 */
    async read<T>(table: Table, key: string): Promise<T | null> {
      const value = await enqueue(table, key, { action: 'read' }).catch(() => null)
      return this === current ? value as T | null : null
    },
    /** 只有确认写入成功后才允许删除旧版数据。 */
    async write(table: Table, key: string, value: unknown) {
      if (!userId || this !== current) {
        return false
      }
      const operation: Operation = value === null ? { action: 'delete' } : { action: 'write', value }
      return enqueue(table, key, operation).then(() => true, () => false)
    },
  }
}

let current = createStorage()

/** 读取当前窗口的登录上下文。 */
export function userStorage() {
  return current
}

/** 注销时释放本次登录持有的所有前端引用。 */
export function resetStorage() {
  current = createStorage()
  for (const notify of listeners) {
    notify()
  }
}

/** 订阅账号可用状态，不为未识别账号创建公共库。 */
function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 首次得到账号编号后唤醒历史和草稿读取。 */
export function useStorageId() {
  return useSyncExternalStore(subscribe, () => current.id)
}
