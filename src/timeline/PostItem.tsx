/** 帖子主体、底部操作 chips 与可原地展开的会话回复。 */
import { memo, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { IconButton, IconButtonParticles } from '@animate-ui/react/primitives/buttons/icon'
import { AutoHeight } from '@animate-ui/react/primitives/effects/auto-height'
import { Effect } from '@animate-ui/react/primitives/effects/effect'
import { useMotionTokens } from '@animate-ui/react/utils/motion'
import {
  BadgeCheck, Ban, ChartNoAxesColumn, Check, ChevronDown, Copy, Ellipsis, ExternalLink,
  Bookmark as BookmarkIcon, Heart as HeartIcon, Languages, Link2, MessageCircle, Pin, PinOff, Quote,
  Repeat, RotateCw, Trash2, UserRound,
  Volume2, VolumeX,
} from 'lucide-react'
import { Bookmark as AnimatedBookmark } from '@/components/animate-ui/icons/bookmark'
import { Heart as AnimatedHeart } from '@/components/animate-ui/icons/heart'
import { LoaderCircle } from '@/components/animate-ui/icons/loader-circle'
import { provideActions, type Actions } from '@/components/ui/ActionMenu'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tip } from '@/components/ui/tooltip'
import {
  deletePost, openExternal, ProtocolError, reactPost, setPinned, setRelationship,
  type Author, type ReactionKind,
} from '@/protocol'
import { Avatar } from './Avatar'
import { Gallery } from './Gallery'
import { LinkCard } from './LinkCard'
import { PostText } from './PostText'
import { QuoteCard } from './QuoteCard'
import { postCopyActions } from './contextActions'
import { profileUrl, statusUrl, type Post } from './posts'
import { useInlineThread } from './useInlineThread'
import { useTranslation } from './useTranslation'

const dateFormat = new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
const counts = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 })
const languages: Record<string, string> = {
  en: '英语', ja: '日语', ko: '韩语', fr: '法语', de: '德语', es: '西班牙语',
  ru: '俄语', pt: '葡萄牙语', it: '意大利语', ar: '阿拉伯语', th: '泰语', vi: '越南语',
}

interface PostCallbacks {
  onSelect?: (post: Post, trigger?: HTMLElement) => void
  onOpenThread?: (post: Post, trigger?: HTMLElement) => void
  onProfile?: (author: Author, trigger?: HTMLElement) => void
  onLink?: (url: string) => void
  onSearch?: (query: string) => void
  onCompose?: (target: { replyTo?: Post; quote?: Post; onPosted?: () => void }) => void
  onRefresh?: () => void
  onDisconnect?: (expired: boolean) => void
  account?: Author | null
}

interface PostItemProps extends PostCallbacks {
  post: Post
  inlineReplies?: boolean
  compact?: boolean
  fresh?: boolean
  removeOnDeactivate?: ReactionKind
  onDismiss?: (id: string) => void
}

interface PostContentProps extends PostCallbacks {
  post: Post
  compact?: boolean
  fresh?: boolean
  repliesOpen?: boolean
  onToggleReplies?: () => void
  inlineSlot?: ReactNode
  removeOnDeactivate?: ReactionKind
  onDismiss?: (id: string) => void
}

interface ThreadPanelProps extends PostCallbacks {
  open: boolean
  post: Post
}

interface TranslationViewProps {
  translation: ReturnType<typeof useTranslation>
  language: string
  tip: string
  label: string
}

/** 组合互动按钮的已选、失败与处理中状态，保持各按钮样式一致。 */
function actionClass(kind: ReactionKind, active: boolean, pending: ReactionKind[], failed: Partial<Record<ReactionKind, string>>) {
  return [
    'post-action',
    active ? 'is-active' : '',
    failed[kind] ? 'is-error' : '',
    pending.includes(kind) ? 'is-pending' : '',
  ].filter(Boolean).join(' ')
}

/** 翻译关闭时保留胶囊，展开后在同一位置换成玻璃译文卡片。 */
function TranslationView({ translation, language, tip, label }: TranslationViewProps) {
  const expanded = translation.open && Boolean(translation.translation)
  const chip = (
    <div className="post-translation-row">
      <Tip label={tip}>
        <button
          type="button"
          className={translation.open ? 'translation-chip is-active' : 'translation-chip'}
          aria-label={tip}
          aria-expanded={translation.open}
          aria-busy={translation.loading}
          onClick={translation.toggle}
        >
          {translation.loading
            ? <LoaderCircle size={13} animate />
            : <Languages size={13} />}
          {label}
        </button>
      </Tip>
    </div>
  )
  if (!translation.open && !translation.translation) {
    return <div className="post-translation">{chip}</div>
  }
  return (
    <AutoHeight
      initial={false}
      className="post-translation"
      deps={[translation.open, translation.translation, translation.loading, translation.error]}
    >
      {expanded ? (
        <div className="post-translated">
          <div className="post-translated-head">
            <span>译文{language ? ' · ' + language : ''}</span>
            <Tip label="收起翻译" align="end">
              <button type="button" className="post-translated-toggle" aria-label="收起翻译" onClick={translation.toggle}>收起</button>
            </Tip>
          </div>
          <p>{translation.translation}</p>
        </div>
      ) : (
        chip
      )}
    </AutoHeight>
  )
}

/** 主帖可原地展开回复，内联回复项直接复用静态帖子主体。 */
export const PostItem = memo(function PostItem({ inlineReplies = false, ...props }: PostItemProps) {
  if (!inlineReplies) {
    return (
      <PostContent
        post={props.post}
        onSelect={props.onSelect}
        onOpenThread={props.onOpenThread}
        onProfile={props.onProfile}
        onLink={props.onLink}
        onSearch={props.onSearch}
        onCompose={props.onCompose}
        onRefresh={props.onRefresh}
        onDisconnect={props.onDisconnect}
        account={props.account}
        compact={props.compact}
        fresh={props.fresh}
        removeOnDeactivate={props.removeOnDeactivate}
        onDismiss={props.onDismiss}
      />
    )
  }
  return (
    <ExpandablePostItem
      post={props.post}
      onSelect={props.onSelect}
      onOpenThread={props.onOpenThread}
      onProfile={props.onProfile}
      onLink={props.onLink}
      onSearch={props.onSearch}
      onCompose={props.onCompose}
      onRefresh={props.onRefresh}
      onDisconnect={props.onDisconnect}
      account={props.account}
      compact={props.compact}
      fresh={props.fresh}
      removeOnDeactivate={props.removeOnDeactivate}
      onDismiss={props.onDismiss}
    />
  )
})

/** 首次点击回复才请求会话，之后只切换展开状态并保留缓存节点。 */
function ExpandablePostItem({
  post, onSelect, onOpenThread, onProfile, onLink, onSearch, onCompose, onRefresh, onDisconnect, account, compact, fresh,
  removeOnDeactivate, onDismiss,
}: PostItemProps) {
  const [mounted, setMounted] = useState(false)
  const [open, setOpen] = useState(false)

  /** 展开当前帖子的回复，再次点击只收起动效不丢已加载内容。 */
  function toggleReplies() {
    if (!mounted) {
      setMounted(true)
      setOpen(true)
      return
    }
    setOpen(value => !value)
  }

  const inlineSlot = mounted ? (
    <ThreadPanel
      open={open}
      post={post}
      onOpenThread={onOpenThread}
      onProfile={onProfile}
      onLink={onLink}
      onSearch={onSearch}
      onCompose={onCompose}
      onRefresh={onRefresh}
      onDisconnect={onDisconnect}
      account={account}
    />
  ) : undefined
  return (
    <PostContent
      post={post}
      onSelect={onSelect}
      onOpenThread={onOpenThread}
      onProfile={onProfile}
      onLink={onLink}
      onSearch={onSearch}
      onCompose={onCompose}
      onRefresh={onRefresh}
      onDisconnect={onDisconnect}
      account={account}
      compact={compact}
      fresh={fresh}
      repliesOpen={open}
      onToggleReplies={toggleReplies}
      inlineSlot={inlineSlot}
      removeOnDeactivate={removeOnDeactivate}
      onDismiss={onDismiss}
    />
  )
}

/** 绘制单条帖子的作者、正文、图片与完整底部操作栏。 */
function PostContent({
  post, onSelect, onOpenThread, onProfile, onLink, onSearch, onCompose, onRefresh, onDisconnect, account,
  compact, fresh, repliesOpen, onToggleReplies, inlineSlot, removeOnDeactivate, onDismiss,
}: PostContentProps) {
  const [copied, setCopied] = useState(false)
  const [liked, setLiked] = useState(Boolean(post.liked))
  const [reposted, setReposted] = useState(Boolean(post.reposted))
  const [bookmarked, setBookmarked] = useState(Boolean(post.bookmarked))
  const [pinned, setPinnedState] = useState(Boolean(post.pinned))
  const [bursting, setBursting] = useState(false)
  const [likeCount, setLikeCount] = useState(post.public_metrics?.like_count ?? 0)
  const [repostCount, setRepostCount] = useState(post.public_metrics?.retweet_count ?? 0)
  const [pending, setPending] = useState<ReactionKind[]>([])
  const [failed, setFailed] = useState<Partial<Record<ReactionKind, string>>>({})
  const [deleted, setDeleted] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [pinPending, setPinPending] = useState(false)
  const [menuError, setMenuError] = useState('')
  const [menuNotice, setMenuNotice] = useState('')
  const [deleteConfirm, setDeleteConfirm] = useState(false)
  const [muting, setMuting] = useState(Boolean(post.author?.is_muted))
  const [blocking, setBlocking] = useState(Boolean(post.author?.is_blocking))
  const [relationPending, setRelationPending] = useState<'mute' | 'block' | null>(null)
  const [blockConfirm, setBlockConfirm] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const failTimers = useRef<Partial<Record<ReactionKind, number>>>({})
  const burstTimer = useRef<number | undefined>(undefined)
  const noticeTimer = useRef<number | undefined>(undefined)
  const copyTimer = useRef<number | undefined>(undefined)
  const touched = useRef<Partial<Record<ReactionKind, boolean>>>({})
  const animateEntrance = useRef(fresh).current
  const translation = useTranslation(post)
  const { spring } = useMotionTokens()
  const metrics = post.public_metrics
  const date = post.created_at ? new Date(post.created_at) : undefined
  const url = statusUrl(post)
  const author = post.author
  const body = post.text || (post.has_video ? '视频' : '查看图片帖')
  const replyCount = counts.format(metrics?.reply_count ?? 0)
  const viewCount = metrics?.impression_count != null ? counts.format(metrics.impression_count) : undefined
  const replyTip = repliesOpen ? '收起回复' : '回复 ' + replyCount
  const repostTip = (reposted ? '取消转发 ' : '转发 ') + counts.format(repostCount)
  const likeTip = (liked ? '取消喜欢 ' : '喜欢 ') + counts.format(likeCount)
  const bookmarkTip = bookmarked ? '移除书签' : '添加书签'
  const viewLabel = viewCount ? '浏览 ' + viewCount : '浏览'
  const copyTip = copied ? '已复制链接' : '复制链接'
  const translationTip = translation.error || (translation.loading ? '翻译中' : translation.open ? '收起翻译' : '翻译帖子')
  const translationLabel = translation.error ? '重试翻译' : translation.loading ? '翻译中' : translation.open ? '收起翻译' : '翻译'
  const language = languages[translation.source.toLowerCase()] ?? ''
  const classes = compact ? 'post compact' : 'post'
  const own = Boolean(account && author && account.username.toLowerCase() === author.username.toLowerCase())

  useEffect(() => {
    if (pending.length) {
      return
    }
    setLiked(Boolean(post.liked))
    setReposted(Boolean(post.reposted))
    setBookmarked(Boolean(post.bookmarked))
    setLikeCount(post.public_metrics?.like_count ?? 0)
    setRepostCount(post.public_metrics?.retweet_count ?? 0)
  }, [post.id, post.liked, post.reposted, post.bookmarked, post.public_metrics?.like_count, post.public_metrics?.retweet_count])

  useEffect(() => {
    setPinnedState(Boolean(post.pinned))
  }, [post.id, post.pinned])

  useEffect(() => {
    setMuting(Boolean(post.author?.is_muted))
    setBlocking(Boolean(post.author?.is_blocking))
  }, [post.id, post.author?.is_muted, post.author?.is_blocking])

  useEffect(() => () => {
    window.clearTimeout(burstTimer.current)
    window.clearTimeout(noticeTimer.current)
    window.clearTimeout(copyTimer.current)
    for (const timer of Object.values(failTimers.current)) {
      window.clearTimeout(timer)
    }
  }, [])

  /** 在帖子内短暂展示操作反馈，不打断当前列表。 */
  function notify(message: string) {
    setMenuNotice(message)
    window.clearTimeout(noticeTimer.current)
    noticeTimer.current = window.setTimeout(() => setMenuNotice(''), 1800)
  }

  /** 静音或屏蔽作者，失败时恢复操作前状态并把错误留在菜单内。 */
  async function toggleRelation(action: 'mute' | 'block') {
    if (!author?.id || relationPending) {
      return
    }
    const active = action === 'mute' ? muting : blocking
    const desired = !active
    setRelationPending(action)
    setMenuError('')
    setBlockConfirm(false)
    if (action === 'mute') {
      setMuting(desired)
    } else {
      setBlocking(desired)
    }
    try {
      const result = await setRelationship(author.id, action, desired)
      if (Boolean(result.active) !== desired) {
        throw new ProtocolError(action === 'mute'
          ? (desired ? '静音未成功' : '取消静音未成功')
          : (desired ? '屏蔽未成功' : '解除屏蔽未成功'))
      }
      setMenuOpen(false)
      if (action === 'mute') {
        notify(desired ? '已静音 @' + author.username : '已取消静音')
        return
      }
      notify(desired ? '已屏蔽 @' + author.username : '已解除屏蔽')
    } catch (reason) {
      if (action === 'mute') {
        setMuting(active)
      } else {
        setBlocking(active)
      }
      if (reason instanceof ProtocolError && reason.code === 'expired' && onDisconnect) {
        onDisconnect(true)
        return
      }
      setMenuError(reason instanceof ProtocolError && reason.message || '操作失败，请重试')
    } finally {
      setRelationPending(null)
    }
  }

  /** 复制当前帖子正文，保留原始换行与链接文本。 */
  function copyPostText() {
    void navigator.clipboard.writeText(post.text).catch(() => {})
    setMenuOpen(false)
    notify('已复制帖子文本')
  }

  /** 复制当前帖子的固定链接，按钮触发时短暂显示已复制状态。 */
  function copyPostLink(showCopied = false) {
    void navigator.clipboard.writeText(url).catch(() => {})
    setMenuOpen(false)
    if (showCopied) {
      setCopied(true)
      window.clearTimeout(copyTimer.current)
      copyTimer.current = window.setTimeout(() => setCopied(false), 1600)
    }
    notify('已复制链接')
  }

  /** 复制作者主页链接，缺少作者信息时保留菜单不执行操作。 */
  function copyAuthorLink() {
    if (!author) {
      return
    }
    void navigator.clipboard.writeText(profileUrl(author)).catch(() => {})
    setMenuOpen(false)
    notify('已复制主页链接')
  }

  /** 从菜单打开作者主页，沿用卡片头像和昵称的导航入口。 */
  function openAuthor() {
    if (!author || !onProfile) {
      return
    }
    setMenuOpen(false)
    onProfile(author)
  }

  /** 从菜单打开回复面板，目标固定为当前帖子。 */
  function replyFromMenu() {
    if (!onCompose) {
      return
    }
    setMenuOpen(false)
    onCompose({ replyTo: post })
  }

  /** 从菜单打开引用面板，目标固定为当前帖子。 */
  function quoteFromMenu() {
    if (!onCompose) {
      return
    }
    setMenuOpen(false)
    onCompose({ quote: post })
  }

  /** 用系统浏览器打开当前帖子的 x.com 固定链接。 */
  function openInBrowser() {
    void openExternal(url).catch(() => {})
    setMenuOpen(false)
  }

  /** 先乐观切换按钮和计数，再按站点实际状态校正，失败时恢复原值并短暂提示。 */
  async function react(kind: ReactionKind) {
    if (pending.includes(kind)) {
      return
    }
    const active = kind === 'like' ? liked : kind === 'repost' ? reposted : bookmarked
    const desired = !active
    const previousLike = likeCount
    const previousRepost = repostCount
    if (desired) {
      touched.current[kind] = true
    }
    if (kind === 'like') {
      window.clearTimeout(burstTimer.current)
      setBursting(desired)
      if (desired) {
        burstTimer.current = window.setTimeout(() => setBursting(false), 900)
      }
    }
    setPending(current => [...current, kind])
    setFailed(current => ({ ...current, [kind]: undefined }))
    window.clearTimeout(failTimers.current[kind])
    if (kind === 'like') {
      setLiked(desired)
      setLikeCount(Math.max(0, likeCount + (desired ? 1 : -1)))
    }
    if (kind === 'repost') {
      setReposted(desired)
      setRepostCount(Math.max(0, repostCount + (desired ? 1 : -1)))
    }
    if (kind === 'bookmark') {
      setBookmarked(desired)
    }
    try {
      const result = await reactPost(post.id, kind, desired)
      const confirmed = Boolean(result.active)
      if (kind === 'like') {
        setLiked(confirmed)
        if (typeof result.count === 'number') {
          setLikeCount(result.count)
        }
      }
      if (kind === 'repost') {
        setReposted(confirmed)
        if (typeof result.count === 'number') {
          setRepostCount(result.count)
        }
      }
      if (kind === 'bookmark') {
        setBookmarked(confirmed)
      }
      if (confirmed !== desired) {
        const actionName = kind === 'like' ? '喜欢' : kind === 'repost' ? '转发' : '书签'
        throw new ProtocolError((desired ? '' : '取消') + actionName + '未成功')
      }
      if (removeOnDeactivate === kind && !confirmed) {
        onDismiss?.(post.id)
      }
    } catch (reason) {
      if (kind === 'like') {
        setLiked(active)
        setLikeCount(previousLike)
        setBursting(false)
      }
      if (kind === 'repost') {
        setReposted(active)
        setRepostCount(previousRepost)
      }
      if (kind === 'bookmark') {
        setBookmarked(active)
      }
      if (reason instanceof ProtocolError && reason.code === 'expired' && onDisconnect) {
        onDisconnect(true)
        return
      }
      const message = reason instanceof ProtocolError && reason.message || '操作失败'
      setFailed(current => ({ ...current, [kind]: message }))
      window.clearTimeout(failTimers.current[kind])
      failTimers.current[kind] = window.setTimeout(() => {
        setFailed(current => ({ ...current, [kind]: undefined }))
      }, 2800)
    } finally {
      setPending(current => current.filter(item => item !== kind))
    }
  }

  /** 删除自己的帖子，成功后隐藏当前节点并刷新所在列表。 */
  async function removePost() {
    if (deleting || !own) {
      return
    }
    setDeleting(true)
    setMenuError('')
    try {
      await deletePost(post.id)
      setDeleted(true)
      setMenuOpen(false)
      onRefresh?.()
    } catch (reason) {
      if (reason instanceof ProtocolError && reason.code === 'expired') {
        onDisconnect?.(true)
        return
      }
      setMenuError(reason instanceof ProtocolError && reason.message || '删除失败，请重试')
    } finally {
      setDeleting(false)
    }
  }

  /** 置顶或取消置顶自己的帖子，成功后刷新所在列表。 */
  async function togglePin() {
    if (pinPending || !own) {
      return
    }
    const desired = !pinned
    setPinPending(true)
    setMenuError('')
    setMenuOpen(false)
    try {
      const result = await setPinned(post.id, desired)
      if (!result.active) {
        throw new ProtocolError(desired ? '置顶未成功' : '取消置顶未成功')
      }
      setPinnedState(Boolean(result.active))
      onRefresh?.()
    } catch (reason) {
      if (reason instanceof ProtocolError && reason.code === 'expired') {
        onDisconnect?.(true)
        return
      }
      setMenuError(reason instanceof ProtocolError && reason.message || '操作失败，请重试')
    } finally {
      setPinPending(false)
    }
  }

  /** 帖子内快捷键直接操作当前帖，输入框和菜单内不响应。 */
  function onArticleKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) {
      return
    }
    const target = event.target as HTMLElement | null
    if (target?.closest('button, a, input, textarea, [contenteditable="true"]')) {
      return
    }
    switch (event.key.toLowerCase()) {
      case 'l':
        event.preventDefault()
        void react('like')
        break
      case 't':
        event.preventDefault()
        void react('repost')
        break
      case 'b':
        event.preventDefault()
        void react('bookmark')
        break
      case 'r':
        event.preventDefault()
        onCompose?.({ replyTo: post })
        break
      case 'q':
        event.preventDefault()
        onCompose?.({ quote: post })
        break
    }
  }

  /** 按右键触发时的状态组合常用操作，不在滚动时创建菜单。 */
  function contextActions(): Actions {
    const actions = postCopyActions(post)
    if (translation.available) {
      actions.push({ label: translationLabel, icon: Languages, disabled: translation.loading, run: translation.toggle })
    }
    if (onCompose) {
      actions.push(null,
        { label: '回复', icon: MessageCircle, run: replyFromMenu },
        { label: '引用', icon: Quote, run: quoteFromMenu },
        { label: bookmarkTip, icon: BookmarkIcon, disabled: pending.includes('bookmark'), run: () => react('bookmark') },
      )
    }
    actions.push(null)
    if (author && onProfile) {
      actions.push({ label: '查看作者主页', icon: UserRound, run: openAuthor })
    }
    actions.push({ label: '在浏览器中打开', icon: ExternalLink, run: openInBrowser })
    return actions
  }

  if (deleted) {
    return null
  }

  const avatarSize = compact ? 'size-8' : 'size-[42px]'
  const nameSize = compact ? 'text-sm' : 'text-[15px]'
  const article = (
    <article className={classes} onKeyDown={onArticleKeyDown} onContextMenu={event => provideActions(event.nativeEvent, contextActions())}>
      {author && onProfile ? (
        <Tip label="查看作者主页">
          <button
            type="button"
            className={avatarSize + ' mt-0.5 rounded-full'}
            data-author
            data-username={author.username}
            aria-label="查看作者主页"
            onClick={event => onProfile(author, event.currentTarget)}
          >
            <Avatar user={author} />
          </button>
        </Tip>
      ) : (
        <div className={avatarSize + ' mt-0.5'}><Avatar user={author} /></div>
      )}
      <div className="min-w-0">
        {post.reposted_by && (
          <p className="post-context">
            <Repeat size={12} />
            {onProfile ? (
              <button
                type="button"
                data-username={post.reposted_by.username}
                onClick={event => onProfile(post.reposted_by!, event.currentTarget)}
              >
                {post.reposted_by.name} 转发了
              </button>
            ) : <span>{post.reposted_by.name} 转发了</span>}
          </p>
        )}
        {pinned && (
          <p className="post-context">
            <Pin size={12} />
            <span>已置顶</span>
          </p>
        )}
        <header className="flex items-center gap-2 text-[13px] text-muted-foreground">
          {author && onProfile ? (
            <button
              type="button"
              className={'truncate font-semibold text-foreground hover:underline ' + nameSize}
              data-username={author.username}
              onClick={event => onProfile(author, event.currentTarget)}
            >
              {author.name}
            </button>
          ) : (
            <strong className={'truncate font-semibold text-foreground ' + nameSize}>{author?.name ?? post.author_id}</strong>
          )}
          {author?.is_verified && <BadgeCheck size={14} className="post-verified" aria-label="已认证" />}
          {post.author && <span className="truncate" data-username={post.author.username}>@{post.author.username}</span>}
          {(date || post.time_label) && <span className="shrink-0 opacity-60" aria-hidden="true">·</span>}
          {date && Number.isFinite(date.getTime()) && <time className="shrink-0" dateTime={post.created_at}>{dateFormat.format(date)}</time>}
          {!date && post.time_label && <span className="shrink-0">{post.time_label}</span>}
          <Popover
            open={menuOpen}
            onOpenChange={open => {
              setMenuOpen(open)
              if (!open) {
                setDeleteConfirm(false)
                setBlockConfirm(false)
              }
            }}
          >
            <PopoverTrigger asChild>
              <Tip label="更多操作" side="bottom" align="end">
                <button type="button" className="post-more" aria-label="更多操作">
                  <Ellipsis size={15} />
                </button>
              </Tip>
            </PopoverTrigger>
            <PopoverContent align="end" side="bottom" className="max-h-[min(70vh,360px)] w-48 min-w-0 overflow-y-auto p-1" aria-label="帖子操作">
              {onCompose && (
                <>
                  <Button className="post-menu-item" onClick={replyFromMenu}>
                    <MessageCircle size={14} />回复
                  </Button>
                  <Button className="post-menu-item" onClick={quoteFromMenu}>
                    <Quote size={14} />引用
                  </Button>
                </>
              )}
              <Button className="post-menu-item" onClick={() => copyPostLink()}>
                <Link2 size={14} />复制链接
              </Button>
              <Button className="post-menu-item" onClick={copyPostText}>
                <Copy size={14} />复制帖子文本
              </Button>
              {!own && author && onProfile && (
                <Button className="post-menu-item" onClick={openAuthor}>
                  <UserRound size={14} />查看 @{author.username} 主页
                </Button>
              )}
              {!own && author && (
                <Button className="post-menu-item" onClick={copyAuthorLink}>
                  <Link2 size={14} />复制作者主页链接
                </Button>
              )}
              <Button className="post-menu-item" onClick={openInBrowser}>
                <ExternalLink size={14} />在 x.com 查看
              </Button>
              {own && (
                <>
                  <Button className="post-menu-item" disabled={pinPending} onClick={() => { void togglePin() }}>
                    {pinned ? <PinOff size={14} /> : <Pin size={14} />}
                    {pinned ? '取消置顶' : '置顶到个人资料'}
                  </Button>
                  {deleteConfirm ? (
                    <Button
                      className="post-menu-item is-danger"
                      disabled={deleting}
                      onClick={() => { void removePost() }}
                    >
                      <Trash2 size={14} />{deleting ? '删除中…' : '确认删除'}
                    </Button>
                  ) : (
                    <Button className="post-menu-item is-danger" onClick={() => setDeleteConfirm(true)}>
                      <Trash2 size={14} />删除帖子
                    </Button>
                  )}
                </>
              )}
              {!own && author?.id && (
                <>
                  <Button
                    className="post-menu-item"
                    disabled={Boolean(relationPending)}
                    onClick={() => { void toggleRelation('mute') }}
                  >
                    {relationPending === 'mute'
                      ? <LoaderCircle size={14} animate />
                      : muting ? <Volume2 size={14} /> : <VolumeX size={14} />}
                    {muting ? '取消静音 @' + author.username : '静音 @' + author.username}
                  </Button>
                  {blocking ? (
                    <Button
                      className="post-menu-item"
                      disabled={Boolean(relationPending)}
                      onClick={() => { void toggleRelation('block') }}
                    >
                      {relationPending === 'block' ? <LoaderCircle size={14} animate /> : <Ban size={14} />}
                      解除屏蔽 @{author.username}
                    </Button>
                  ) : blockConfirm ? (
                    <Button
                      className="post-menu-item is-danger"
                      disabled={Boolean(relationPending)}
                      onClick={() => { void toggleRelation('block') }}
                    >
                      <Ban size={14} />确认屏蔽 @{author.username}
                    </Button>
                  ) : (
                    <Button
                      className="post-menu-item is-danger"
                      onClick={() => setBlockConfirm(true)}
                    >
                      <Ban size={14} />屏蔽 @{author.username}
                    </Button>
                  )}
                </>
              )}
            </PopoverContent>
          </Popover>
        </header>
        {menuNotice && <p className="post-notice" role="status">{menuNotice}</p>}
        {menuError && <p className="post-error" role="alert">{menuError}</p>}
        {post.replying_to && post.replying_to.length > 0 && (
          <p className="post-reply-to">
            回复
            {post.replying_to.map((username, index) => (
              <span key={username}>
                {index > 0 && '、'}
                <button
                  type="button"
                  className="post-reply-to-link"
                  onClick={event => onProfile?.({ id: '', name: username, username }, event.currentTarget)}
                >
                  @{username}
                </button>
              </span>
            ))}
          </p>
        )}
        <PostText
          text={body}
          className="select-text"
          onOpenPost={onSelect ? trigger => onSelect(post, trigger) : undefined}
          onLink={onLink}
          onProfile={onProfile}
          onSearch={onSearch}
        />
        {translation.available && (
          <TranslationView
            translation={translation}
            language={language}
            tip={translationTip}
            label={translationLabel}
          />
        )}
        {post.media.length > 0 && <Gallery media={post.media} />}
        {post.quoted && (
          <QuoteCard
            post={post.quoted}
            onOpen={(quoted, trigger) => {
              if (onOpenThread) {
                onOpenThread(quoted, trigger)
                return
              }
              onSelect?.(quoted, trigger)
            }}
            onProfile={onProfile}
            onLink={onLink}
            onSearch={onSearch}
          />
        )}
        {!post.quoted && post.media.length === 0 && post.card && (
          <LinkCard card={post.card} onOpen={url => onLink?.(url)} />
        )}
        <footer className="post-metrics">
          {onToggleReplies ? (
            <Tip label={replyTip}>
              <button
                type="button"
                data-action="reply"
                className={repliesOpen ? 'post-action is-active' : 'post-action'}
                aria-label={replyTip}
                aria-expanded={repliesOpen}
                onClick={onToggleReplies}
              >
                <MessageCircle size={17} />
                <span className="post-count">{replyCount}</span>
              </button>
            </Tip>
          ) : onCompose ? (
            <Tip label={replyTip}>
              <button
                type="button"
                data-action="reply"
                className="post-action"
                aria-label={replyTip}
                onClick={() => onCompose({ replyTo: post })}
              >
                <MessageCircle size={17} />
                <span className="post-count">{replyCount}</span>
              </button>
            </Tip>
          ) : (
            <Tip label={replyTip}>
              <span className="post-action" aria-label={replyTip}>
                <MessageCircle size={17} />
                <span className="post-count">{replyCount}</span>
              </span>
            </Tip>
          )}
          <Popover>
            <PopoverTrigger asChild>
              <Tip label={failed.repost || repostTip}>
                <button
                  type="button"
                  data-action="repost"
                  className={actionClass('repost', reposted, pending, failed)}
                  aria-label={failed.repost || repostTip}
                  aria-pressed={reposted}
                  aria-busy={pending.includes('repost')}
                  disabled={pending.includes('repost')}
                >
                  <Repeat size={17} />
                  <span className="post-count">{counts.format(repostCount)}</span>
                </button>
              </Tip>
            </PopoverTrigger>
            <PopoverContent align="center" side="top" className="w-40 min-w-0 p-1" aria-label="转发操作">
              <PopoverClose asChild>
                <Button className="post-menu-item" onClick={() => { void react('repost') }}>
                  <Repeat size={14} />{reposted ? '取消转发' : '转发'}
                </Button>
              </PopoverClose>
              {onCompose && (
                <PopoverClose asChild>
                  <Button className="post-menu-item" onClick={() => onCompose({ quote: post })}>
                    <Quote size={14} />引用
                  </Button>
                </PopoverClose>
              )}
            </PopoverContent>
          </Popover>
          <Tip label={failed.like || likeTip}>
            <IconButton
              data-action="like"
              className={actionClass('like', liked, pending, failed)}
              aria-label={failed.like || likeTip}
              aria-pressed={liked}
              aria-busy={pending.includes('like')}
              onClick={() => react('like')}
            >
              {liked ? (
                <AnimatedHeart
                  size={17}
                  animation="fill"
                  animate
                  initial={touched.current.like ? undefined : false}
                />
              ) : (
                <HeartIcon size={17} />
              )}
              <span className="post-count">{counts.format(likeCount)}</span>
              {bursting && <IconButtonParticles size={3} count={8} radius={18} duration={0.55} />}
            </IconButton>
          </Tip>
          <Tip label={viewLabel}>
            <span className="post-action" aria-label={viewLabel}>
              <ChartNoAxesColumn size={17} />
              {viewCount && <span className="post-count post-count-views">{viewCount}</span>}
            </span>
          </Tip>
          <Tip label={failed.bookmark || bookmarkTip}>
            <button
              type="button"
              data-action="bookmark"
              className={actionClass('bookmark', bookmarked, pending, failed)}
              aria-label={failed.bookmark || bookmarkTip}
              aria-pressed={bookmarked}
              aria-busy={pending.includes('bookmark')}
              onClick={() => react('bookmark')}
            >
              {bookmarked ? (
                <AnimatedBookmark
                  size={17}
                  animation="fill"
                  animate
                  initial={touched.current.bookmark ? undefined : false}
                />
              ) : (
                <BookmarkIcon size={17} />
              )}
            </button>
          </Tip>
          <Tip label={copyTip} align="end">
            <button
              type="button"
              className="post-action"
              aria-label={copyTip}
              onClick={() => copyPostLink(true)}
            >
              {copied ? <Check size={17} /> : <Link2 size={17} />}
            </button>
          </Tip>
        </footer>
        {inlineSlot}
      </div>
    </article>
  )
  if (!animateEntrance) {
    return article
  }
  return (
    <Effect
      asChild
      fade
      slide={{ direction: 'down', offset: 6 }}
      initial="hidden"
      transition={spring.reflow}
    >
      {article}
    </Effect>
  )
}

const replyBatch = 3

/** 在帖子下方分批展示回复，避免一次挂载整串会话阻塞交互。 */
function ThreadPanel({
  open, post, onOpenThread, onProfile, onLink, onSearch, onCompose, onRefresh, onDisconnect, account,
}: ThreadPanelProps) {
  const thread = useInlineThread(post, onDisconnect)
  const [visible, setVisible] = useState(replyBatch)
  const moreRef = useRef<HTMLDivElement>(null)
  const total = thread.replies.length
  const moreLabel = '查看更多回复'
  const shown = Math.min(visible, total)

  useEffect(() => {
    if (!open || visible >= total) {
      return
    }
    const node = moreRef.current
    if (!node || typeof IntersectionObserver === 'undefined') {
      setVisible(total)
      return
    }
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) {
        setVisible(count => Math.min(total, count + replyBatch))
      }
    }, {
      rootMargin: '240px 0px',
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [open, total, visible])

  return (
    <section className="post-thread" hidden={!open} aria-label="回复" aria-hidden={!open} inert={!open}>
      <div className="post-thread-body">
        {onCompose && (
          <button
            type="button"
            className="thread-reply-prompt"
            onClick={() => onCompose({
              replyTo: post,
              onPosted: () => { void thread.retry() },
            })}
          >
            <MessageCircle size={14} />
            回复 @{post.author?.username ?? 'i'}
          </button>
        )}
        {thread.loading && !total && (
          <div className="thread-status" role="status" aria-label="正在加载回复">
            <LoaderCircle size={16} animate />
          </div>
        )}
        {thread.replies.slice(0, shown).map(reply => (
          <PostItem
            key={reply.id}
            post={reply}
            compact
            inlineReplies
            onSelect={onOpenThread}
            onOpenThread={onOpenThread}
            onProfile={onProfile}
            onLink={onLink}
            onSearch={onSearch}
            onCompose={onCompose}
            onRefresh={onRefresh}
            onDisconnect={onDisconnect}
            account={account}
          />
        ))}
        {shown < total && <div ref={moreRef} className="thread-sentinel" aria-hidden="true" />}
        {thread.error && (
          <div className="thread-status thread-error" role="status">
            <span>{thread.error}</span>
            <button type="button" className="thread-retry" aria-label="重新加载回复" onClick={thread.retry}>
              <RotateCw size={12} />重试
            </button>
          </div>
        )}
        {thread.moreError && (
          <div className="thread-status thread-error" role="status">
            <span>{thread.moreError}</span>
            <button type="button" className="thread-retry" aria-label="重新加载更多回复" onClick={thread.loadMore}>
              <RotateCw size={12} />重试
            </button>
          </div>
        )}
        {visible >= total && thread.hasMore && !thread.moreError && (
          <div className="thread-more-row">
            <button
              type="button"
              className="thread-more"
              aria-label={moreLabel}
              aria-busy={thread.loadingMore}
              disabled={thread.loading || thread.loadingMore}
              onClick={thread.loadMore}
            >
              {thread.loadingMore
                ? <LoaderCircle size={14} animate />
                : <ChevronDown size={14} />}
              <span>{moreLabel}</span>
            </button>
          </div>
        )}
        {thread.loaded && !thread.loading && !thread.error && !total && (
          <p className="thread-empty">暂无回复</p>
        )}
      </div>
    </section>
  )
}
