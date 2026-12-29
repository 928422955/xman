/** 管理单条帖子的译文展开、缓存和失败重试。 */
import { useRef, useState } from 'react'
import { ProtocolError, translateText } from '@/protocol'
import type { Post } from './posts'

const prefix = 'xman-feed-v1:translation:'
const maxAge = 30 * 24 * 60 * 60 * 1000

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

/** 读取仍与正文匹配的本地译文，过期或损坏时返回空。 */
function readCache(id: string, text: string) {
  try {
    const raw = localStorage.getItem(prefix + id)
    if (!raw) {
      return null
    }
    const value = JSON.parse(raw) as Partial<CachedTranslation>
    if (value.source_text !== text || typeof value.text !== 'string' || typeof value.saved_at !== 'number') {
      return null
    }
    if (Date.now() - value.saved_at > maxAge) {
      return null
    }
    return { text: value.text, source: value.source ?? 'auto' }
  } catch {
    return null
  }
}

/** 写入译文缓存，存储不可用时只保留当前展开结果。 */
function writeCache(id: string, text: string, result: { text: string; source: string }) {
  try {
    localStorage.setItem(prefix + id, JSON.stringify({
      source_text: text,
      text: result.text,
      source: result.source,
      saved_at: Date.now(),
    }))
  } catch {
    // 存储不可用时只展示当前译文。
  }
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
    const cached = readCache(post.id, post.text)
    if (cached) {
      setTranslation(cached.text)
      setSource(cached.source)
      setError('')
      return
    }
    busy.current = true
    setLoading(true)
    setError('')
    try {
      const result = await translateText(post.id, 'zh-CN')
      setTranslation(result.text)
      setSource(result.source)
      writeCache(post.id, post.text, result)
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
