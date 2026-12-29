/** 将帖子正文里的链接、提及和话题标签渲染成可点击实体。 */
import { Fragment, useMemo, type KeyboardEvent, type MouseEvent } from 'react'
import type { Author } from '@/protocol'

interface PostTextProps {
  text: string
  className?: string
  onOpenPost?: (trigger: HTMLElement) => void
  onLink?: (url: string) => void
  onProfile?: (author: Author, trigger?: HTMLElement) => void
  onSearch?: (query: string) => void
}

type EntitySegment =
  | { text: string; kind?: undefined; href?: undefined }
  | { text: string; kind: 'link' | 'mention' | 'hashtag'; href: string }

const entityPattern = /(https?:\/\/[^\s]+|(?:^|[\s(])(?:x\.com|twitter\.com|t\.co|www\.)[^\s]+|(?:^|[\s(])(?:[a-z0-9-]+\.)+(?:com|org|net|io|dev|co|cn|jp|me|ai|app|tv|link)(?:\/[^\s]*)?|@[A-Za-z0-9_]{1,15}|#[\p{L}\p{N}_]+)/giu
const trailingPunctuation = /^(.*?)([.,!?;:，。！？；：、）)\]}"']*)$/u

/** 去掉网址末尾的标点，返回核心地址和需要原样保留的尾巴。 */
function trimUrl(raw: string) {
  const match = raw.match(trailingPunctuation)
  if (!match) {
    return { core: raw, tail: '' }
  }
  return { core: match[1], tail: match[2] }
}

/** 把正文切成普通文本与三类可点击实体，保留原始空白和换行。 */
function tokenize(text: string): EntitySegment[] {
  const segments: EntitySegment[] = []
  let last = 0
  let match: RegExpExecArray | null
  entityPattern.lastIndex = 0
  while ((match = entityPattern.exec(text))) {
    let raw = match[0]
    const matchStart = match.index
    let leading = ''
    if (!/^https?:\/\//i.test(raw)) {
      const boundary = raw.match(/^([\s(])/)
      if (boundary) {
        leading = boundary[1]
        raw = raw.slice(1)
      }
    }
    if (matchStart > last) {
      segments.push({ text: text.slice(last, matchStart) })
    }
    if (leading) {
      segments.push({ text: leading })
    }
    const lastIndex = match.index + match[0].length
    if (raw.startsWith('@')) {
      const username = raw.slice(1)
      segments.push({ text: raw, kind: 'mention', href: 'https://x.com/' + username })
      last = lastIndex
      continue
    }
    if (raw.startsWith('#')) {
      segments.push({ text: raw, kind: 'hashtag', href: 'https://x.com/hashtag/' + encodeURIComponent(raw.slice(1)) })
      last = lastIndex
      continue
    }
    const { core, tail } = trimUrl(raw)
    const href = /^https?:\/\//i.test(core) ? core : 'https://' + core
    segments.push({ text: core, kind: 'link', href })
    if (tail) {
      segments.push({ text: tail })
    }
    last = lastIndex
  }
  if (last < text.length) {
    segments.push({ text: text.slice(last) })
  }
  return segments
}

/** 根据实体类型交给外链、个人页或站内搜索处理。 */
function activateEntity(
  segment: Extract<EntitySegment, { kind: 'link' | 'mention' | 'hashtag' }>,
  event: MouseEvent<HTMLAnchorElement> | KeyboardEvent<HTMLAnchorElement>,
  props: Pick<PostTextProps, 'onLink' | 'onProfile' | 'onSearch'>,
) {
  event.preventDefault()
  event.stopPropagation()
  if (segment.kind === 'link') {
    props.onLink?.(segment.href)
    return
  }
  if (segment.kind === 'mention') {
    const username = segment.text.slice(1)
    props.onProfile?.({ id: '', name: username, username }, event.currentTarget)
    return
  }
  props.onSearch?.(segment.text)
}

/** 正文容器本身可打开会话，内部实体则拦截事件执行各自跳转。 */
export function PostText({ text, className, onOpenPost, onLink, onProfile, onSearch }: PostTextProps) {
  const segments = useMemo(() => tokenize(text), [text])
  const content = segments.map((segment, index) => {
    if (!segment.kind) {
      return <Fragment key={index}>{segment.text}</Fragment>
    }
    const entity = segment
    return (
      <a
        key={index}
        href={entity.href}
        data-username={entity.kind === 'mention' ? entity.text.slice(1) : undefined}
        className="post-entity"
        draggable={false}
        onClick={event => activateEntity(entity, event, { onLink, onProfile, onSearch })}
        onKeyDown={event => {
          if (event.key === 'Enter' || event.key === ' ') {
            activateEntity(entity, event, { onLink, onProfile, onSearch })
          }
        }}
      >
        {entity.text}
      </a>
    )
  })
  const classes = className ? 'post-text ' + className : 'post-text'
  if (!onOpenPost) {
    return <p className={classes}>{content}</p>
  }
  return (
    <div
      role="button"
      tabIndex={0}
      className={classes + ' post-open select-text'}
      onClick={event => {
        if (!event.detail || !window.getSelection()?.toString()) {
          onOpenPost(event.currentTarget)
        }
      }}
      onKeyDown={event => {
        if (event.target !== event.currentTarget) {
          return
        }
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault()
          onOpenPost(event.currentTarget)
        }
      }}
    >
      {content}
    </div>
  )
}
