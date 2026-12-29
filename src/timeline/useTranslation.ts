/** 管理单条帖子的译文展开、缓存和失败重试。 */
import { useRef, useState } from 'react'
import { ProtocolError, translateText, userStorage } from '@/protocol'
import type { Post } from './posts'

interface CachedTranslation {
  source_text: string
  text: string
  source: string
  saved_at: number
}

/** 判断正文是否需要翻译入口，纯中文帖子保持简洁不展示入口。 */
export function canTranslate(text: string) {
  const value = text.trim()
  if (value.length < 2) {
    return false
  }
  if (/[\u3040-\u30ff\uac00-\ud7af]/.test(value)) {
    return true
  }
  if (/[\u3400-\u9fff]/.test(value)) {
    return false
  }
  return /[A-Za-z\u00c0-\u024f\u0400-\u04ff]/.test(value)
}

/** 首次展开先读缓存再请求翻译，失败后允许在同一位置重试。 */
export function useTranslation(post: Post) {
  const available = canTranslate(post.text)
  const [open, setOpen] = useState(false)
  const [translation, setTranslation] = useState('')
  const [source, setSource] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const busy = useRef(false)

  /** 请求译文并在成功后写入本地缓存，失败时保留错误供 chip 重试。 */
  async function load() {
    if (busy.current || !available) {
      return
    }
    const storage = userStorage()
    busy.current = true
    setLoading(true)
    setError('')
    try {
      const cached = await storage.read<CachedTranslation>('translation', post.id)
      if (cached?.source_text === post.text && cached.text) {
        setTranslation(cached.text)
        setSource(cached.source)
        return
      }
      const result = await translateText(post.id, 'zh-CN')
      setTranslation(result.text)
      setSource(result.source)
      void storage.write('translation', post.id, { ...result, source_text: post.text, saved_at: Date.now() })
    } catch (reason) {
      setError(reason instanceof ProtocolError && reason.message || '翻译失败')
    } finally {
      busy.current = false
      setLoading(false)
    }
  }

  /** 切换译文展开状态；有错误时再次点击会原地重试。 */
  function toggle() {
    if (!available || loading) {
      return
    }
    if (error) {
      void load()
      return
    }
    if (open) {
      setOpen(false)
      return
    }
    setOpen(true)
    if (!translation) {
      void load()
    }
  }

  return { available, open, translation, source, loading, error, toggle }
}
