/** 发帖附件的类型识别、Base64 读取和本地预览状态。 */
import { useCallback, useEffect, useRef, useState } from 'react'

export type AttachmentKind = 'photo' | 'gif' | 'video'
export type AttachmentBuckets = Record<string, ComposeAttachment[]>

export interface ComposeAttachment {
  id: string
  file: File
  name: string
  mimeType: string
  kind: AttachmentKind
  previewUrl: string
}

const MAX_ATTACHMENTS = 4
const MAX_BYTES = 80 * 1024 * 1024

/** 根据文件类型和扩展名推断上传用的 MIME，浏览器未提供时也能识别常见格式。 */
export function attachmentMime(file: File) {
  if (file.type) {
    return file.type.toLowerCase()
  }
  const lower = file.name.toLowerCase()
  if (lower.endsWith('.gif')) {
    return 'image/gif'
  }
  if (lower.endsWith('.png')) {
    return 'image/png'
  }
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
    return 'image/jpeg'
  }
  if (lower.endsWith('.webp')) {
    return 'image/webp'
  }
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) {
    return 'video/mp4'
  }
  if (lower.endsWith('.mov')) {
    return 'video/quicktime'
  }
  if (lower.endsWith('.webm')) {
    return 'video/webm'
  }
  return ''
}

/** 判断附件属于普通图片、GIF 还是视频，不支持时返回空。 */
export function attachmentKind(file: File): AttachmentKind | null {
  const mime = attachmentMime(file)
  if (mime === 'image/gif') {
    return 'gif'
  }
  if (mime.startsWith('image/')) {
    return 'photo'
  }
  if (mime.startsWith('video/')) {
    return 'video'
  }
  return null
}

/** 把本地文件读成不带 data URL 前缀的 Base64，交由桌面端上传。 */
export function fileToBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => {
      reject(new Error('读取媒体文件失败'))
    }
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : ''
      const comma = result.indexOf(',')
      if (comma < 0) {
        reject(new Error('读取媒体文件失败'))
        return
      }
      resolve(result.slice(comma + 1))
    }
    reader.readAsDataURL(file)
  })
}

interface UseComposeAttachmentsOptions {
  onError: (message: string) => void
}

/** 管理发帖附件的添加、移除、预览地址回收和数量限制。 */
export function useComposeAttachments({ onError }: UseComposeAttachmentsOptions) {
  const [attachments, setAttachments] = useState<AttachmentBuckets>({})
  const current = useRef(attachments)
  const sequence = useRef(0)
  current.current = attachments

  useEffect(() => () => {
    for (const list of Object.values(current.current)) {
      for (const item of list) {
        URL.revokeObjectURL(item.previewUrl)
      }
    }
  }, [])

  /** 同步写入最新附件集合和内存引用，避免连续添加时读到旧状态。 */
  const apply = useCallback((next: AttachmentBuckets) => {
    current.current = next
    setAttachments(next)
  }, [])

  /** 清空全部发帖草稿附件并释放所有本地预览地址。 */
  const clear = useCallback(() => {
    for (const list of Object.values(current.current)) {
      for (const item of list) {
        URL.revokeObjectURL(item.previewUrl)
      }
    }
    apply({})
  }, [apply])

  /** 清空单条串帖的附件并释放对应预览地址。 */
  const clearPart = useCallback((partId: string) => {
    const list = current.current[partId] ?? []
    if (!list.length) {
      return
    }
    for (const item of list) {
      URL.revokeObjectURL(item.previewUrl)
    }
    const next = { ...current.current }
    delete next[partId]
    apply(next)
  }, [apply])

  /** 移除指定串帖的单个附件并释放对应预览地址。 */
  const remove = useCallback((partId: string, id: string) => {
    const list = current.current[partId] ?? []
    const target = list.find(item => item.id === id)
    if (!target) {
      return
    }
    URL.revokeObjectURL(target.previewUrl)
    const remaining = list.filter(item => item.id !== id)
    const next = { ...current.current }
    if (remaining.length > 0) {
      next[partId] = remaining
    } else {
      delete next[partId]
    }
    apply(next)
  }, [apply])

  /** 校验数量、大小和类型后向指定串帖追加附件，视频或 GIF 保持单独发布。 */
  const add = useCallback((partId: string, files: File[]) => {
    if (!files.length) {
      return
    }
    const existing = current.current[partId] ?? []
    const kinds = existing.map(item => item.kind)
    const accepted: ComposeAttachment[] = []
    let problem = ''
    for (const file of files) {
      const kind = attachmentKind(file)
      if (!kind) {
        problem = '仅支持图片、GIF 和视频文件'
        break
      }
      if (file.size > MAX_BYTES) {
        problem = '单个媒体不能超过 80MB'
        break
      }
      if ((kind === 'video' || kind === 'gif') && (kinds.length > 0 || files.length > 1)) {
        problem = '视频或 GIF 只能单独发布'
        break
      }
      if (kinds.some(value => value === 'video' || value === 'gif')) {
        problem = '视频或 GIF 只能单独发布'
        break
      }
      if (kinds.length >= MAX_ATTACHMENTS) {
        problem = '最多添加 4 个媒体文件'
        break
      }
      kinds.push(kind)
      sequence.current += 1
      accepted.push({
        id: 'attachment-' + sequence.current,
        file,
        name: file.name || '媒体文件',
        mimeType: attachmentMime(file),
        kind,
        previewUrl: URL.createObjectURL(file),
      })
    }
    if (problem) {
      for (const item of accepted) {
        URL.revokeObjectURL(item.previewUrl)
      }
      onError(problem)
      return
    }
    if (!accepted.length) {
      return
    }
    apply({ ...current.current, [partId]: [...existing, ...accepted] })
  }, [apply, onError])

  return { attachments, add, remove, clearPart, clear }
}
