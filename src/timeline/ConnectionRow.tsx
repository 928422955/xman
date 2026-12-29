/** 关注和粉丝列表中的单条用户及快捷关注操作。 */
import { memo, useEffect, useState } from 'react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import { BadgeCheck, Ellipsis, Link2, Lock, UserMinus } from 'lucide-react'
import { LoaderCircle } from '@/components/animate-ui/icons/loader-circle'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tip } from '@/components/ui/tooltip'
import { ProtocolError, removeFollower, setRelationship, type Author, type ConnectionKind } from '@/protocol'
import { Avatar } from './Avatar'
import { profileUrl } from './posts'
import type { TimelineNavigation } from './useTimelineNavigation'

interface ConnectionRowProps {
  user: Author
  account?: Author | null
  list?: ConnectionKind
  navigation: TimelineNavigation
  onDisconnect?: (expired: boolean) => void
}

/** 用户与操作回调未变时跳过行重渲染，滚动分页只更新新增行。 */
function sameConnectionRow(prev: ConnectionRowProps, next: ConnectionRowProps) {
  return prev.user === next.user
    && prev.account === next.account
    && prev.list === next.list
    && prev.onDisconnect === next.onDisconnect
    && prev.navigation.openProfile === next.navigation.openProfile
    && prev.navigation.refreshActive === next.navigation.refreshActive
}

/** 单条用户行保留头像和昵称跳转，并在右侧直接完成关注切换。 */
export const ConnectionRow = memo(function ConnectionRow({ user, account, list, navigation, onDisconnect }: ConnectionRowProps) {
  const [following, setFollowing] = useState(Boolean(user.is_following))
  const [hovering, setHovering] = useState(false)
  const [pending, setPending] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const [removing, setRemoving] = useState(false)
  const [removed, setRemoved] = useState(false)
  const [error, setError] = useState('')
  const own = Boolean(account && user.username && account.username.toLowerCase() === user.username.toLowerCase())
  const canRemove = list === 'followers' && Boolean(user.follows_you) && !own

  useEffect(() => {
    setFollowing(Boolean(user.is_following))
  }, [user.id, user.is_following])

  /** 乐观切换关注状态，失败时恢复并把错误留在当前行。 */
  async function toggleFollow() {
    if (pending || !user.id || own) {
      return
    }
    const previous = following
    const desired = !previous
    setFollowing(desired)
    setPending(true)
    setError('')
    try {
      const result = await setRelationship(user.id, 'follow', desired)
      if (Boolean(result.active) !== desired) {
        throw new ProtocolError(desired ? '关注未成功' : '取消关注未成功')
      }
    } catch (reason) {
      setFollowing(previous)
      if (reason instanceof ProtocolError && reason.code === 'expired') {
        onDisconnect?.(true)
        return
      }
      setError(reason instanceof ProtocolError && reason.message || '操作失败，请重试')
    } finally {
      setPending(false)
    }
  }

  /** 打开当前用户主页并把焦点来源交给上层导航。 */
  function openProfile(trigger: HTMLElement) {
    navigation.openProfile?.(user, trigger)
  }

  /** 复制当前用户的主页固定链接并关闭菜单。 */
  function copyProfile() {
    void navigator.clipboard.writeText(profileUrl(user)).catch(() => {})
    setMenuOpen(false)
  }

  /** 从当前账号的粉丝列表中移除该用户，成功后隐藏当前行并刷新列表。 */
  async function removeFromFollowers() {
    if (removing || !user.id || !canRemove) {
      return
    }
    setRemoving(true)
    setError('')
    setMenuOpen(false)
    try {
      await removeFollower(user.id)
      setRemoved(true)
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

  if (removed) {
    return null
  }

  const label = following
    ? (hovering ? '取消关注' : '正在关注')
    : (user.follows_you ? '回关' : '关注')

  return (
    <article className="connection-row" data-username={user.username}>
      <Button
        className="connection-avatar"
        aria-label={'查看 ' + user.name + ' 的主页'}
        tapScale={0.96}
        onClick={event => openProfile(event.currentTarget)}
      >
        <Avatar user={user} />
      </Button>
      <div className="connection-copy">
        <div className="connection-name-row">
          <Button
            className="connection-name"
            tapScale={1}
            onClick={event => openProfile(event.currentTarget)}
          >
            <span className="truncate">{user.name}</span>
            {user.is_verified && <BadgeCheck size={14} className="profile-verified" aria-label="已认证" />}
            {user.is_protected && <Lock size={12} className="profile-lock" aria-label="受保护账号" />}
          </Button>
          <span className="connection-handle">@{user.username}</span>
          {user.follows_you && !own && <span className="profile-tag">关注了你</span>}
        </div>
        {user.bio && <p className="connection-bio">{user.bio}</p>}
        {error && <p className="connection-error" role="alert">{error}</p>}
      </div>
      {!own && (
        <div className="connection-actions">
          <Button
            className={following ? 'connection-follow is-following' : 'connection-follow is-primary'}
            aria-pressed={following}
            disabled={pending}
            onMouseEnter={() => setHovering(true)}
            onMouseLeave={() => setHovering(false)}
            onClick={() => { void toggleFollow() }}
          >
            {pending && <LoaderCircle size={13} animate />}
            {label}
          </Button>
          {canRemove && (
            <Popover open={menuOpen} onOpenChange={setMenuOpen}>
              <PopoverTrigger asChild>
                <Tip label="更多操作" side="bottom" align="end">
                  <IconButton className="connection-more" aria-label="更多操作">
                    <Ellipsis size={15} />
                  </IconButton>
                </Tip>
              </PopoverTrigger>
              <PopoverContent align="end" side="bottom" className="w-40 min-w-0 p-1" aria-label="用户操作">
                <Button className="post-menu-item" onClick={copyProfile}>
                  <Link2 size={14} />复制主页链接
                </Button>
                <Button
                  className="post-menu-item"
                  disabled={removing}
                  onClick={() => { void removeFromFollowers() }}
                >
                  {removing ? <LoaderCircle size={14} animate /> : <UserMinus size={14} />}
                  {removing ? '移除中…' : '移除粉丝'}
                </Button>
              </PopoverContent>
            </Popover>
          )}
        </div>
      )}
    </article>
  )
}, sameConnectionRow)
