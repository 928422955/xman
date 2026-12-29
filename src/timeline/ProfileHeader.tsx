/** 个人页头部：展示资料、关注关系和静音/屏蔽入口。 */
import { useEffect, useState } from 'react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import { LoaderCircle } from '@/components/animate-ui/icons/loader-circle'
import { ExternalLink } from '@/components/animate-ui/icons/external-link'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tip } from '@/components/ui/tooltip'
import {
  BadgeCheck,
  Ban,
  CalendarDays,
  Ellipsis,
  Link2,
  Lock,
  MapPin,
  SquarePen,
  UserMinus,
  UserPlus,
  Volume2,
  VolumeX,
} from 'lucide-react'
import { ProtocolError, removeFollower, setRelationship, type Author, type Profile, type RelationshipAction } from '@/protocol'
import { Avatar } from './Avatar'
import { EditProfileDialog } from './EditProfileDialog'
import { PostText } from './PostText'
import { profileUrl } from './posts'
import type { TimelineNavigation } from './useTimelineNavigation'

interface ProfileHeaderProps {
  author: Author
  profile?: Profile | null
  own: boolean
  navigation: TimelineNavigation
  onDisconnect?: (expired: boolean) => void
}

const counts = new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 })
const joinedFormat = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: 'long' })

/** 根据站点资料与本地乐观状态合并展示用户信息。 */
function displayUser(author: Author, profile?: Profile | null): Author {
  return {
    ...author,
    ...profile,
    id: profile?.id || author.id,
    name: profile?.name || author.name,
    username: profile?.username || author.username,
    profile_image_url: profile?.profile_image_url || author.profile_image_url,
    banner_url: profile?.banner_url ?? author.banner_url,
    is_verified: profile?.is_verified ?? author.is_verified,
  }
}

/** 头部只负责资料展示和关系操作，内容列表继续由父级阅读页管理。 */
export function ProfileHeader({ author, profile, own, navigation, onDisconnect }: ProfileHeaderProps) {
  const [draftProfile, setDraftProfile] = useState<Partial<Profile> | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const mergedProfile = profile ? { ...profile, ...draftProfile } : profile
  const user = displayUser(author, mergedProfile)
  const openConnections = navigation.openConnections
  const [following, setFollowing] = useState(Boolean(profile?.is_following))
  const [muting, setMuting] = useState(Boolean(profile?.is_muted))
  const [blocking, setBlocking] = useState(Boolean(profile?.is_blocking))
  const [pending, setPending] = useState<RelationshipAction | null>(null)
  const [removing, setRemoving] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [confirmBlock, setConfirmBlock] = useState(false)
  const [confirmRemove, setConfirmRemove] = useState(false)
  const [hoverFollow, setHoverFollow] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const joined = profile?.joined_at ? new Date(profile.joined_at) : undefined
  const website = profile?.website_url || profile?.website

  useEffect(() => {
    setFollowing(Boolean(profile?.is_following))
    setMuting(Boolean(profile?.is_muted))
    setBlocking(Boolean(profile?.is_blocking))
  }, [profile?.is_following, profile?.is_muted, profile?.is_blocking])

  useEffect(() => {
    setDraftProfile(null)
  }, [profile, author.username])

  useEffect(() => {
    if (!notice) {
      return
    }
    const timer = window.setTimeout(() => setNotice(''), 1800)
    return () => window.clearTimeout(timer)
  }, [notice])

  /** 统一执行关注、静音、屏蔽切换，失败时恢复到操作前状态。 */
  async function run(action: RelationshipAction, desired: boolean) {
    if (pending || !user.id) {
      return
    }
    const previous = action === 'follow' ? following : action === 'mute' ? muting : blocking
    const previousFollowing = following
    setPending(action)
    setError('')
    setConfirmBlock(false)
    setMenuOpen(false)
    if (action === 'follow') {
      setFollowing(desired)
    }
    if (action === 'mute') {
      setMuting(desired)
    }
    if (action === 'block') {
      setBlocking(desired)
      if (desired) {
        setFollowing(false)
      }
    }
    try {
      const result = await setRelationship(user.id, action, desired)
      const confirmed = Boolean(result.active)
      if (confirmed !== desired) {
        throw new ProtocolError('操作未成功')
      }
      const message = action === 'follow'
        ? desired ? '已关注' : '已取消关注'
        : action === 'mute'
          ? desired ? '已静音' : '已取消静音'
          : desired ? '已屏蔽' : '已解除屏蔽'
      setNotice(message)
      navigation.refreshActive()
    } catch (reason) {
      if (action === 'follow') {
        setFollowing(previous)
      }
      if (action === 'mute') {
        setMuting(previous)
      }
      if (action === 'block') {
        setBlocking(previous)
        setFollowing(previousFollowing)
      }
      if (reason instanceof ProtocolError && reason.code === 'expired') {
        onDisconnect?.(true)
        return
      }
      setError(reason instanceof ProtocolError && reason.message || '操作失败，请重试')
    } finally {
      setPending(null)
    }
  }

  /** 复制主页固定链接并给出短暂反馈。 */
  function copyProfile() {
    void navigator.clipboard.writeText(profileUrl(user)).catch(() => {})
    setNotice('已复制主页链接')
    setMenuOpen(false)
  }

  /** 从当前账号的粉丝列表中移除该用户，成功后隐藏移除入口并刷新个人页。 */
  async function runRemoveFollower() {
    if (removing || !user.id) {
      return
    }
    setRemoving(true)
    setError('')
    setConfirmRemove(false)
    setMenuOpen(false)
    try {
      await removeFollower(user.id)
      setDraftProfile(current => ({ ...(current ?? {}), follows_you: false }))
      setNotice('已移除粉丝')
      navigation.refreshActive()
    } catch (reason) {
      if (reason instanceof ProtocolError && reason.code === 'expired') {
        onDisconnect?.(true)
        return
      }
      setError(reason instanceof ProtocolError && reason.message || '移除粉丝失败，请重试')
    } finally {
      setRemoving(false)
    }
  }

  /** 主按钮根据关注、回关、屏蔽状态显示不同动作。 */
  function relationButton() {
    if (blocking) {
      return (
        <Button className="profile-action" disabled={Boolean(pending)} onClick={() => { void run('block', false) }}>
          {pending === 'block' && <LoaderCircle size={13} animate />}
          解除屏蔽
        </Button>
      )
    }
    if (following) {
      return (
        <Button
          className="profile-action is-following"
          disabled={Boolean(pending)}
          onMouseEnter={() => setHoverFollow(true)}
          onMouseLeave={() => setHoverFollow(false)}
          onClick={() => { void run('follow', false) }}
        >
          {pending === 'follow'
            ? <LoaderCircle size={13} animate />
            : <UserMinus size={14} />}
          {hoverFollow ? '取消关注' : '正在关注'}
        </Button>
      )
    }
    return (
      <Button className="profile-action is-primary" disabled={Boolean(pending)} onClick={() => { void run('follow', true) }}>
        {pending === 'follow' ? <LoaderCircle size={13} animate /> : <UserPlus size={14} />}
        {profile?.follows_you ? '回关' : '关注'}
      </Button>
    )
  }

  return (
    <section className="profile-header" data-username={user.username}>
      <div className="profile-banner">
        {user.banner_url && (
          <img
            src={user.banner_url}
            alt=""
            loading="lazy"
            decoding="async"
            draggable={false}
            referrerPolicy="no-referrer"
          />
        )}
      </div>
      <div className="profile-toolbar">
        <span className="profile-avatar"><Avatar user={user} /></span>
        <div className="profile-actions">
          {own && (
            <Button
              className="profile-action"
              disabled={!profile}
              onClick={() => setEditOpen(true)}
            >
              <SquarePen size={14} />编辑资料
            </Button>
          )}
          {!own && profile && relationButton()}
          <Popover
            open={menuOpen}
            onOpenChange={open => {
              setMenuOpen(open)
              if (!open) {
                setConfirmBlock(false)
                setConfirmRemove(false)
              }
            }}
          >
            <PopoverTrigger asChild>
              <Tip label="更多操作" side="bottom" align="end">
                <IconButton className="profile-more" aria-label="更多操作">
                  <Ellipsis size={16} />
                </IconButton>
              </Tip>
            </PopoverTrigger>
            <PopoverContent align="end" side="bottom" className="w-44 min-w-0 p-1" aria-label="用户操作">
              {!own && profile && (
                <>
                  <Button
                    className="post-menu-item"
                    disabled={Boolean(pending)}
                    onClick={() => { void run('mute', !muting) }}
                  >
                    {muting ? <Volume2 size={14} /> : <VolumeX size={14} />}
                    {muting ? '取消静音' : '静音'}
                  </Button>
                  {mergedProfile?.follows_you && (
                    confirmRemove ? (
                      <Button
                        className="post-menu-item"
                        disabled={removing}
                        onClick={() => { void runRemoveFollower() }}
                      >
                        {removing ? <LoaderCircle size={14} animate /> : <UserMinus size={14} />}
                        {removing ? '移除中…' : '确认移除粉丝'}
                      </Button>
                    ) : (
                      <Button className="post-menu-item" onClick={() => setConfirmRemove(true)}>
                        <UserMinus size={14} />移除粉丝
                      </Button>
                    )
                  )}
                  {blocking ? (
                    <Button
                      className="post-menu-item"
                      disabled={Boolean(pending)}
                      onClick={() => { void run('block', false) }}
                    >
                      <Ban size={14} />解除屏蔽
                    </Button>
                  ) : confirmBlock ? (
                    <Button
                      className="post-menu-item is-danger"
                      disabled={Boolean(pending)}
                      onClick={() => { void run('block', true) }}
                    >
                      <Ban size={14} />确认屏蔽
                    </Button>
                  ) : (
                    <Button
                      className="post-menu-item is-danger"
                      disabled={Boolean(pending)}
                      onClick={() => setConfirmBlock(true)}
                    >
                      <Ban size={14} />屏蔽 @{user.username}
                    </Button>
                  )}
                </>
              )}
              <Button className="post-menu-item" onClick={copyProfile}>
                <Link2 size={14} />复制主页链接
              </Button>
              <Button
                className="post-menu-item"
                onClick={() => {
                  navigation.openExternalUrl(profileUrl(user))
                  setMenuOpen(false)
                }}
              >
                <ExternalLink size={14} />在 x.com 打开
              </Button>
            </PopoverContent>
          </Popover>
        </div>
      </div>
      <div className="profile-identity">
        <h2>
          <span className="truncate">{user.name}</span>
          {user.is_verified && <BadgeCheck size={18} className="profile-verified" aria-label="已认证" />}
          {user.is_protected && <Lock size={14} className="profile-lock" aria-label="受保护账号" />}
        </h2>
        <p>
          <span>@{user.username}</span>
          {profile?.follows_you && <span className="profile-tag">关注了你</span>}
          {muting && <span className="profile-tag">已静音</span>}
          {blocking && <span className="profile-tag">已屏蔽</span>}
        </p>
      </div>
      {profile?.bio && (
        <PostText
          text={profile.bio}
          className="profile-bio"
          onLink={navigation.openLink}
          onProfile={navigation.openProfile}
          onSearch={navigation.searchFor}
        />
      )}
      {profile && (
        <div className="profile-meta">
          {profile.location && (
            <span className="profile-meta-item"><MapPin size={14} />{profile.location}</span>
          )}
          {website && (
            <button type="button" className="profile-meta-item is-link" onClick={() => navigation.openLink(website)}>
              <Link2 size={14} />{profile.website || website}
            </button>
          )}
          {joined && Number.isFinite(joined.getTime()) && (
            <span className="profile-meta-item"><CalendarDays size={14} />{joinedFormat.format(joined)} 加入</span>
          )}
          {profile.posts_count != null && (
            <span className="profile-meta-item">{counts.format(profile.posts_count)} 帖子</span>
          )}
        </div>
      )}
      {profile && (profile.following_count != null || profile.followers_count != null) && (
        <p className="profile-counts">
          {openConnections ? (
            <>
              <button
                type="button"
                className="profile-count-link"
                onClick={event => openConnections(user, 'following', event.currentTarget)}
              >
                <strong>{counts.format(profile.following_count ?? 0)}</strong> 正在关注
              </button>
              <button
                type="button"
                className="profile-count-link"
                onClick={event => openConnections(user, 'followers', event.currentTarget)}
              >
                <strong>{counts.format(profile.followers_count ?? 0)}</strong> 粉丝
              </button>
            </>
          ) : (
            <>
              <span><strong>{counts.format(profile.following_count ?? 0)}</strong> 正在关注</span>
              <span><strong>{counts.format(profile.followers_count ?? 0)}</strong> 粉丝</span>
            </>
          )}
        </p>
      )}
      {error && <p className="profile-message is-error" role="alert">{error}</p>}
      {notice && <p className="profile-message" role="status">{notice}</p>}
      <EditProfileDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        user={user}
        profile={mergedProfile}
        onSaved={values => {
          setDraftProfile(current => ({ ...(current ?? {}), ...values }))
          navigation.refreshActive()
        }}
        onOpenExternal={() => {
          setEditOpen(false)
          navigation.openExternalUrl('https://x.com/settings/profile')
        }}
        onDisconnect={onDisconnect}
      />
    </section>
  )
}
