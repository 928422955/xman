/** 搜索记录只在当前账号的数据库内保存。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { userStorage, useStorageId } from '@/protocol'

const historyLimit = 12

/** 合并数据库记录和恢复期间提交的关键词，以最新一次拼写为准。 */
function mergeHistory(entries: string[]) {
  const result = new Map<string, string>()
  for (const entry of entries) {
    const key = entry.toLowerCase()
    if (key && !result.has(key)) {
      result.set(key, entry)
    }
    if (result.size === historyLimit) {
      break
    }
  }
  return [...result.values()]
}

/** 在当前窗口即时更新历史，存储不可用时不影响检索。 */
export function useSearchHistory() {
  const userId = useStorageId()
  const [entries, setEntries] = useState<string[]>([])
  const [ready, setReady] = useState('')
  const [edited, setEdited] = useState(false)
  const removed = useRef(new Set<string>())
  const cleared = useRef(false)

  useEffect(() => {
    if (!userId) {
      return
    }
    let cancelled = false
    void userStorage().read<string[]>('history', '').then(saved => {
      if (cancelled || !saved) {
        return
      }
      const remaining = cleared.current ? [] : saved.filter(entry => !removed.current.has(entry.toLowerCase()))
      setEntries(current => mergeHistory([...current, ...remaining]))
      setReady(userId)
    })
    return () => {
      cancelled = true
    }
  }, [userId])

  /** 只在用户主动操作之后写入，不用空的初始状态覆盖数据库。 */
  const remember = useCallback((value: string) => {
    setEntries(current => mergeHistory([value, ...current]))
    setEdited(true)
  }, [])

  /** 指定关键词时只删除这一条，省略时清空全部。 */
  const remove = useCallback((value?: string) => {
    if (!ready) {
      if (value) {
        removed.current.add(value.toLowerCase())
      } else {
        cleared.current = true
      }
    }
    setEntries(current => value ? current.filter(item => item !== value) : [])
    setEdited(true)
  }, [ready])

  useEffect(() => {
    if (userId && ready === userId && edited) {
      void userStorage().write('history', '', entries)
    }
  }, [userId, ready, edited, entries])

  return { entries, remember, remove }
}
