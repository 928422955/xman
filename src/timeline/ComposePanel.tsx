/** 底部悬浮发帖面板，统一处理新帖、回复、引用和串帖。 */
import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent as ReactClipboardEvent,
  type DragEvent as ReactDragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import * as DialogPrimitive from '@animate-ui/react/primitives/radix-ui/dialog'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import { Plus } from 'lucide-react'
import { ArrowUp } from '@/components/animate-ui/icons/arrow-up'
import { Check } from '@/components/animate-ui/icons/check'
import { Image } from '@/components/animate-ui/icons/image'
import { LoaderCircle } from '@/components/animate-ui/icons/loader-circle'
import { Play } from '@/components/animate-ui/icons/play'
import { X } from '@/components/animate-ui/icons/x'
import { Tip } from '@/components/ui/tooltip'
import { composePost, ProtocolError, uploadMedia, type Author } from '@/protocol'
import { Avatar } from './Avatar'
import { QuoteCard } from './QuoteCard'
import { statusUrl, type Post } from './posts'
import { fileToBase64, useComposeAttachments } from './useComposeAttachments'
import type { ComposeTarget, TimelineNavigation } from './useTimelineNavigation'

interface ComposePanelProps {
  target: ComposeTarget | null
  account?: Author | null
  navigation: TimelineNavigation
  onDisconnect?: (expired: boolean) => void
}

interface ComposePart {
  id: string
  text: string
}

interface UploadProgress {
  signature: string
  lastId: string
  count: number
}

const maxLength = 280
const maxParts = 25
const draftPrefix = 'xman-compose-draft-v1:'

/** 生成当前发帖目标的草稿键，新帖、回复和引用互不覆盖。 */
function draftKey(target: ComposeTarget) {
  if (target.replyTo) {
    return 'reply:' + target.replyTo.id
  }
  if (target.quote) {
    return 'quote:' + target.quote.id
  }
  return 'new'
}

/** 按账号和发帖目标读取本地草稿，损坏或超长内容按无草稿处理。 */
function readDraft(target: ComposeTarget, username: string): string[] | null {
  try {
    const raw = localStorage.getItem(draftPrefix + username.toLowerCase() + ':' + draftKey(target))
    if (!raw) {
      return null
    }
    const value = JSON.parse(raw) as { parts?: unknown }
    if (!Array.isArray(value.parts)) {
      return null
    }
    const parts = value.parts.filter((part): part is string => typeof part === 'string').slice(0, maxParts)
    return parts.some(part => part.trim()) ? parts : null
  } catch {
    return null
  }
}

/** 保存当前草稿，全部清空时移除对应记录。 */
function writeDraft(target: ComposeTarget, username: string, parts: string[]) {
  const key = draftPrefix + username.toLowerCase() + ':' + draftKey(target)
  try {
    if (!parts.some(part => part.trim())) {
      localStorage.removeItem(key)
      return
    }
    localStorage.setItem(key, JSON.stringify({ parts: parts.slice(0, maxParts), saved_at: Date.now() }))
  } catch {
    // 存储不可用时继续编辑，不影响本次发帖。
  }
}

/** 删除当前发帖目标的本地草稿。 */
function clearDraft(target: ComposeTarget, username: string) {
  try {
    localStorage.removeItem(draftPrefix + username.toLowerCase() + ':' + draftKey(target))
  } catch {
    // 存储不可用时无需额外处理。
  }
}

/** 判断字符是否按双倍权重计入 X 字数。 */
function isWide(codePoint: number) {
  return (codePoint >= 0x1100 && codePoint <= 0x11ff)
    || (codePoint >= 0x2e80 && codePoint <= 0xa4cf)
    || (codePoint >= 0xac00 && codePoint <= 0xd7a3)
    || (codePoint >= 0xf900 && codePoint <= 0xfaff)
    || (codePoint >= 0xfe10 && codePoint <= 0xfe6f)
    || (codePoint >= 0xff00 && codePoint <= 0xff60)
    || (codePoint >= 0xffe0 && codePoint <= 0xffe6)
    || (codePoint >= 0x1f000 && codePoint <= 0x1faff)
    || (codePoint >= 0x20000 && codePoint <= 0x3fffd)
}

/** 按 X 的加权规则估算字数：链接固定 23，宽字符和表情按 2 计。 */
function weightedLength(text: string) {
  let total = 0
  let rest = text
  while (rest.length > 0) {
    if (rest.startsWith('http://') || rest.startsWith('https://')) {
      const match = rest.match(/^https?:\/\/\S+/)
      if (match) {
        total += 23
        rest = rest.slice(match[0].length)
        continue
      }
    }
    const codePoint = rest.codePointAt(0)
    if (codePoint == null) {
      break
    }
    total += isWide(codePoint) ? 2 : 1
    rest = rest.slice(String.fromCodePoint(codePoint).length)
  }
  return total
}

/** 顶栏、回复条和快捷键共用的发帖入口。 */
export function ComposePanel({ target, account, navigation, onDisconnect }: ComposePanelProps) {
  const partSequence = useRef(0)
  /** 生成带唯一编号的串帖条目。 */
  function createPart(text = ''): ComposePart {
    partSequence.current += 1
    return { id: 'part-' + partSequence.current, text }
  }
  const [parts, setParts] = useState<ComposePart[]>(() => {
    return [createPart()]
  })
  const [activePart, setActivePart] = useState(() => parts[0].id)
  const [restoredDraft, setRestoredDraft] = useState(false)
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [posted, setPosted] = useState(false)
  const [uploading, setUploading] = useState('')
  const [dragOver, setDragOver] = useState(false)
  const textareas = useRef(new Map<string, HTMLTextAreaElement>())
  const firstTextarea = useRef<HTMLTextAreaElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const pickerPart = useRef<string | null>(null)
  const uploads = useRef<Record<string, string>>({})
  const progress = useRef<UploadProgress | null>(null)
  const closeTimer = useRef<number | undefined>(undefined)
  const accountNameRef = useRef('local')
  accountNameRef.current = account?.username ?? 'local'
  const [draftScope, setDraftScope] = useState<{ target: ComposeTarget; username: string } | null>(null)
  const { attachments, add: addAttachments, remove: removeAttachment, clearPart, clear: clearAttachments } = useComposeAttachments({
    onError: setError,
  })
  const replyTo = target?.replyTo
  const quote = target?.quote
  const isThread = parts.length > 1
  const heading = replyTo ? '回复' : quote ? '引用' : '发帖'
  const activeDraft = parts.find(part => part.id === activePart) ?? parts[0]
  const activeAttachments = attachments[activeDraft.id] ?? []
  const remaining = maxLength - weightedLength(activeDraft.text)
  const mediaFull = activeAttachments.length >= 4 || activeAttachments.some(item => item.kind !== 'photo')
  const hasContent = (part: ComposePart) => Boolean(part.text.trim()) || (attachments[part.id]?.length ?? 0) > 0
  const postableParts = parts.filter(hasContent)
  const jobs = postableParts.length > 0 ? postableParts : (quote ? [parts[0]] : [])
  const allValid = parts.every(part => weightedLength(part.text) <= maxLength)
  const canSubmit = jobs.length > 0 && allValid && !submitting && !posted
  const canAddPart = parts.length < maxParts && !submitting && !posted

  useEffect(() => {
    const username = accountNameRef.current
    const saved = target ? readDraft(target, username) : null
    const nextParts = saved ? saved.map(text => createPart(text)) : [createPart()]
    setDraftScope(target ? { target, username } : null)
    setParts(nextParts)
    setActivePart(nextParts[0].id)
    setRestoredDraft(Boolean(saved))
    setError('')
    setPosted(false)
    setSubmitting(false)
    setUploading('')
    setDragOver(false)
    progress.current = null
    uploads.current = {}
    pickerPart.current = null
    clearAttachments()
  }, [target, clearAttachments])

  useEffect(() => {
    if (!draftScope || posted) {
      return
    }
    writeDraft(draftScope.target, draftScope.username, parts.map(part => part.text))
  }, [parts, posted, draftScope])

  useEffect(() => {
    if (!draftScope || !posted) {
      return
    }
    clearDraft(draftScope.target, draftScope.username)
  }, [posted, draftScope])

  useEffect(() => () => {
    window.clearTimeout(closeTimer.current)
  }, [])

  /** 自动调整输入框高度，串帖使用更紧凑的高度上限。 */
  function resizeTextarea(node: HTMLTextAreaElement) {
    node.style.height = 'auto'
    const limit = isThread ? 180 : 260
    node.style.height = Math.min(node.scrollHeight, limit) + 'px'
  }

  useEffect(() => {
    for (const part of parts) {
      const node = textareas.current.get(part.id)
      if (node) {
        resizeTextarea(node)
      }
    }
  }, [parts, target])

  /** 在末尾追加一条串帖并把焦点移到新输入框。 */
  function addPart() {
    if (!canAddPart) {
      return
    }
    partSequence.current += 1
    const id = 'part-' + partSequence.current
    setParts(current => [...current, { id, text: '' }])
    setActivePart(id)
    requestAnimationFrame(() => textareas.current.get(id)?.focus())
  }

  /** 删除一条串帖并释放其附件，保留至少一条输入框。 */
  function removePart(id: string) {
    if (parts.length <= 1 || submitting || posted) {
      return
    }
    const index = parts.findIndex(part => part.id === id)
    if (index < 0) {
      return
    }
    if (progress.current && index < progress.current.count) {
      setError('前 ' + progress.current.count + ' 条已发布，不能删除或修改')
      return
    }
    clearPart(id)
    const next = parts.filter(part => part.id !== id)
    setParts(next)
    if (activePart === id) {
      const fallback = next[Math.max(0, index - 1)] ?? next[0]
      setActivePart(fallback.id)
    }
  }

  /** 更新指定串帖正文并同步当前输入目标。 */
  function updatePart(id: string, value: string) {
    setParts(current => current.map(part => (part.id === id ? { ...part, text: value } : part)))
  }

  /** 打开系统文件选择器并记住附件应归属的串帖。 */
  function openMediaPicker() {
    if (submitting || posted || mediaFull) {
      return
    }
    pickerPart.current = activePart
    fileInput.current?.click()
  }

  useEffect(() => {
    if (!target) {
      return
    }
    /** 面板打开时接管媒体选择和新增串帖快捷键。 */
    function onGlobalKey(event: KeyboardEvent) {
      if (event.defaultPrevented) {
        return
      }
      const command = event.metaKey || event.ctrlKey
      if (command && event.shiftKey && event.key === 'Enter') {
        event.preventDefault()
        addPart()
        return
      }
      if (command && event.key.toLowerCase() === 'o') {
        event.preventDefault()
        openMediaPicker()
      }
    }
    window.addEventListener('keydown', onGlobalKey)
    return () => window.removeEventListener('keydown', onGlobalKey)
  }, [target, canAddPart, submitting, posted, mediaFull, activePart])

  /** 提交单条或串帖；串帖按顺序逐条回复上一条，失败后继续剩余内容。 */
  async function submit() {
    if (!target || !canSubmit) {
      return
    }
    const jobSignature = (part: ComposePart) => {
      const media = attachments[part.id] ?? []
      return part.id + ':' + part.text + ':' + media.map(item => item.id).join(',')
    }
    const previous = progress.current
    let startIndex = 0
    let replyId = replyTo?.id
    if (previous) {
      const prefix = jobs.slice(0, previous.count).map(jobSignature).join('|')
      if (prefix !== previous.signature) {
        setError('前 ' + previous.count + ' 条已发布，不能修改已发布的内容')
        return
      }
      startIndex = previous.count
      replyId = previous.lastId
    }
    for (const part of jobs) {
      if (weightedLength(part.text) > maxLength) {
        setError('单条内容超过 280 字限制')
        return
      }
    }
    const pendingUploads = jobs.slice(startIndex).reduce((total, part) => {
      const media = attachments[part.id] ?? []
      return total + media.filter(item => !uploads.current[item.id]).length
    }, 0)
    let uploadedCount = 0
    setSubmitting(true)
    setError('')
    try {
      for (let index = startIndex; index < jobs.length; index += 1) {
        const part = jobs[index]
        const media = attachments[part.id] ?? []
        const mediaIds: string[] = []
        for (const attachment of media) {
          let mediaId = uploads.current[attachment.id]
          if (!mediaId) {
            uploadedCount += 1
            if (pendingUploads > 1) {
              setUploading('上传 ' + uploadedCount + '/' + pendingUploads)
            } else {
              setUploading('上传中')
            }
            const data = await fileToBase64(attachment.file)
            const uploaded = await uploadMedia({ mimeType: attachment.mimeType, data })
            mediaId = uploaded.id
            uploads.current[attachment.id] = mediaId
          }
          mediaIds.push(mediaId)
        }
        setUploading(jobs.length > 1 ? '发布 ' + (index + 1) + '/' + jobs.length : '')
        const result = await composePost({
          text: part.text.trim(),
          replyTo: replyId,
          quoteUrl: index === 0 && quote ? statusUrl(quote) : undefined,
          mediaIds,
        })
        replyId = result.id
        progress.current = {
          signature: jobs.slice(0, index + 1).map(jobSignature).join('|'),
          lastId: result.id,
          count: index + 1,
        }
      }
      progress.current = null
      setPosted(true)
      target.onPosted?.()
      navigation.refreshActive()
      window.clearTimeout(closeTimer.current)
      closeTimer.current = window.setTimeout(() => {
        navigation.closeComposer()
      }, 620)
    } catch (reason) {
      if (reason instanceof ProtocolError && reason.code === 'expired') {
        onDisconnect?.(true)
        return
      }
      const message = reason instanceof ProtocolError && reason.message || '发布失败，请重试'
      const sent = progress.current?.count ?? 0
      setError(sent > 0 ? '前 ' + sent + ' 条已发布，' + message : message)
    } finally {
      setUploading('')
      setSubmitting(false)
    }
  }

  /** 输入框内用快捷键新增串帖或直接发布，避免插入多余换行。 */
  function onPartKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    const command = event.metaKey || event.ctrlKey
    if (command && event.shiftKey && event.key === 'Enter') {
      event.preventDefault()
      addPart()
      return
    }
    if (command && event.key === 'Enter') {
      event.preventDefault()
      void submit()
    }
  }

  /** 读取文件选择器选中的媒体并追加到对应串帖。 */
  function onFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ''
    const partId = pickerPart.current ?? activePart
    pickerPart.current = null
    if (!target || submitting || posted) {
      return
    }
    setError('')
    addAttachments(partId, files)
  }

  /** 粘贴剪贴板里的图片或视频时直接作为当前串帖的附件。 */
  function onPaste(event: ReactClipboardEvent<HTMLTextAreaElement>, partId: string) {
    const files = Array.from(event.clipboardData.files)
    if (!target || !files.length || submitting || posted) {
      return
    }
    event.preventDefault()
    setActivePart(partId)
    setError('')
    addAttachments(partId, files)
  }

  /** 只有拖入文件时才接管拖拽，避免影响正文文本拖放。 */
  function onDragOver(event: ReactDragEvent<HTMLDivElement>) {
    if (!target || submitting || posted || !Array.from(event.dataTransfer.types).includes('Files')) {
      return
    }
    event.preventDefault()
    setDragOver(true)
  }

  /** 指针离开面板后收起拖放提示。 */
  function onDragLeave(event: ReactDragEvent<HTMLDivElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) {
      return
    }
    setDragOver(false)
  }

  /** 松开文件后追加到当前串帖并关闭拖放提示。 */
  function onDrop(event: ReactDragEvent<HTMLDivElement>) {
    event.preventDefault()
    setDragOver(false)
    if (!target || submitting || posted) {
      return
    }
    const files = Array.from(event.dataTransfer.files)
    if (!files.length) {
      return
    }
    setError('')
    addAttachments(activePart, files)
  }

  /** 渲染回复目标摘要，保留作者和正文上下文。 */
  function targetPreview(post: Post, label: string) {
    return (
      <div className="compose-target">
        <span className="compose-target-avatar"><Avatar user={post.author} /></span>
        <div className="compose-target-body">
          <span className="compose-target-label">{label} @{post.author?.username ?? 'i'}</span>
          <p>{post.text}</p>
        </div>
      </div>
    )
  }

  /** 渲染单条串帖的附件缩略图网格。 */
  function attachmentGrid(partId: string) {
    const list = attachments[partId] ?? []
    if (!list.length) {
      return null
    }
    return (
      <div className="compose-media" aria-label="已添加媒体">
        {list.map(item => (
          <div key={item.id} className="compose-media-item">
            {item.kind === 'video'
              ? <video src={item.previewUrl} muted playsInline preload="metadata" aria-label={item.name} />
              : <img src={item.previewUrl} alt={item.name} />}
            {item.kind === 'video' && (
              <span className="compose-media-play" aria-hidden="true">
                <Play size={14} fill="currentColor" />
              </span>
            )}
            <button
              type="button"
              className="compose-media-remove"
              aria-label={'移除 ' + item.name}
              disabled={submitting || posted}
              onClick={() => removeAttachment(partId, item.id)}
            >
              <X size={11} />
            </button>
          </div>
        ))}
      </div>
    )
  }

  return (
    <DialogPrimitive.Root open={Boolean(target)} onOpenChange={open => { if (!open) { navigation.closeComposer() } }}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="compose-overlay" />
        <DialogPrimitive.Content
          className={dragOver ? 'compose-panel is-dropping' : 'compose-panel'}
          data-side="bottom"
          aria-describedby={undefined}
          onDragOver={onDragOver}
          onDragLeave={onDragLeave}
          onDrop={onDrop}
          onOpenAutoFocus={event => {
            event.preventDefault()
            requestAnimationFrame(() => {
              firstTextarea.current?.focus()
            })
          }}
        >
          <DialogPrimitive.Title className="sr-only">{heading}</DialogPrimitive.Title>
          <div className="compose-head">
            <span className="compose-avatar"><Avatar user={account ?? undefined} /></span>
            <div className="compose-heading">
              <strong>{heading}</strong>
              {isThread && <span className="compose-thread-count">{parts.length} 条串帖</span>}
              {account && <span>@{account.username}</span>}
            </div>
            <DialogPrimitive.Close asChild>
              <Tip label="关闭" side="top">
                <IconButton className="compose-close" aria-label="关闭">
                  <X size={13} animateOnHover />
                </IconButton>
              </Tip>
            </DialogPrimitive.Close>
          </div>
          <input
            ref={fileInput}
            type="file"
            accept="image/*,video/*"
            multiple
            hidden
            onChange={onFiles}
          />
          {replyTo && targetPreview(replyTo, '回复')}
          <div className={isThread ? 'compose-parts is-thread' : 'compose-parts'}>
            {parts.map((part, index) => {
              const partRemaining = maxLength - weightedLength(part.text)
              return (
                <div
                  key={part.id}
                  className={[
                    'compose-part',
                    isThread ? 'is-thread' : 'is-single',
                    activePart === part.id ? 'is-active' : '',
                  ].filter(Boolean).join(' ')}
                >
                  {isThread && (
                    <div className="compose-part-rail" aria-hidden="true">
                      <span className="compose-part-index">{index + 1}</span>
                      {index < parts.length - 1 && <span className="compose-part-line" />}
                    </div>
                  )}
                  <div className="compose-part-main">
                    <textarea
                      ref={node => {
                        if (node) {
                          textareas.current.set(part.id, node)
                          if (index === 0) {
                            firstTextarea.current = node
                          }
                          return
                        }
                        textareas.current.delete(part.id)
                        if (index === 0) {
                          firstTextarea.current = null
                        }
                      }}
                      className="compose-textarea"
                      rows={isThread ? 2 : 3}
                      placeholder={index === 0
                        ? (replyTo ? '写下你的回复…' : quote ? '说说你的看法…' : '有什么新鲜事？')
                        : '继续写一条…'}
                      value={part.text}
                      aria-label={isThread ? heading + ' 第 ' + (index + 1) + ' 条' : heading}
                      spellCheck={false}
                      onChange={event => {
                        setActivePart(part.id)
                        updatePart(part.id, event.target.value)
                        resizeTextarea(event.currentTarget)
                      }}
                      onFocus={() => setActivePart(part.id)}
                      onKeyDown={onPartKeyDown}
                      onPaste={event => onPaste(event, part.id)}
                    />
                    {partRemaining < 0 && (
                      <p className="compose-part-over" role="alert">超出 {Math.abs(partRemaining)} 字</p>
                    )}
                    {attachmentGrid(part.id)}
                    {index === 0 && quote && (
                      <div className="compose-quote">
                        <span className="compose-target-label">引用 @{quote.author?.username ?? 'i'}</span>
                        <QuoteCard post={quote} interactive={false} />
                      </div>
                    )}
                  </div>
                  {isThread && (
                    <Tip label="删除这条帖子" side="top" align="end">
                      <button
                        type="button"
                        className="compose-part-remove"
                        aria-label={'删除第 ' + (index + 1) + ' 条帖子'}
                        disabled={submitting || posted}
                        onClick={() => removePart(part.id)}
                      >
                        <X size={12} />
                      </button>
                    </Tip>
                  )}
                </div>
              )
            })}
          </div>
          {error && <p className="compose-error" role="alert">{error}</p>}
          <div className="compose-foot">
            <div className="compose-tools">
              <Tip label={mediaFull ? '已达到附件上限' : '添加媒体 (⌘O)'} side="top">
                <IconButton
                  className="compose-tool"
                  aria-label="添加媒体"
                  disabled={submitting || posted || mediaFull}
                  onClick={openMediaPicker}
                >
                  <Image size={16} animateOnHover />
                </IconButton>
              </Tip>
              <Tip label={canAddPart ? '添加一条帖子 (⌘⇧↩)' : '已达串帖上限'} side="top">
                <IconButton
                  className="compose-tool"
                  aria-label="添加一条帖子"
                  disabled={!canAddPart}
                  onClick={addPart}
                >
                  <Plus size={16} />
                </IconButton>
              </Tip>
              {activeAttachments.length > 0 && <span className="compose-media-count">{activeAttachments.length} / 4</span>}
            </div>
            <div className="compose-send">
              <span className={remaining < 0 ? 'compose-count is-over' : remaining <= 20 ? 'compose-count is-warn' : 'compose-count'}>
                {remaining}
              </span>
              <Button className="compose-submit" disabled={!canSubmit} onClick={() => { void submit() }}>
                {submitting
                  ? <LoaderCircle size={14} animate />
                  : posted
                    ? <Check size={14} animateOnHover />
                    : <ArrowUp size={14} animateOnHover />}
                {posted
                  ? '已发布'
                  : uploading || (submitting ? '发布中' : isThread ? '发布串帖' : '发布')}
              </Button>
            </div>
          </div>
          <p className="compose-hint">
            {restoredDraft ? '已恢复草稿 · ' : ''}⌘↩ 发布 · ⌘⇧↩ 添加串帖 · ⌘O 添加媒体 · Esc 关闭
          </p>
          {dragOver && (
            <div className="compose-drop-hint" aria-hidden="true">
              <Image size={22} />
              <span>松开以添加媒体</span>
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
