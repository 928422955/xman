/** 个人资料页的关注和粉丝列表，支持缓存首屏、刷新与滚动续页。 */
import { memo } from 'react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { LoaderCircle } from '@/components/animate-ui/icons/loader-circle'
import { RotateCw } from '@/components/animate-ui/icons/rotate-cw'
import type { Author } from '@/protocol'
import { ConnectionRow } from './ConnectionRow'
import { GlassTopbar } from './GlassTopbar'
import { useConnections } from './useConnections'
import { sameTimelineNavigation, type ConnectionsTarget, type TimelineNavigation } from './useTimelineNavigation'

interface ConnectionsPageProps {
  target: ConnectionsTarget
  active: boolean
  covered?: boolean
  navigation: TimelineNavigation
  onDisconnect: (expired: boolean) => void
  onMenu: () => void
  account?: Author | null
}

/** 隐藏的用户列表不随导航对象刷新，只响应自身状态与必要回调变化。 */
function sameConnectionsPage(prev: ConnectionsPageProps, next: ConnectionsPageProps) {
  if (prev.target !== next.target || prev.active !== next.active || prev.covered !== next.covered) {
    return false
  }
  if (prev.account !== next.account || prev.onDisconnect !== next.onDisconnect || prev.onMenu !== next.onMenu) {
    return false
  }
  return sameTimelineNavigation(prev.navigation, next.navigation, next.active)
}

/** 列表页沿用主阅读区的悬浮顶栏和滚动容器，返回时保留来源位置。 */
export const ConnectionsPage = memo(function ConnectionsPage({ target, active, covered = false, navigation, onDisconnect, onMenu, account }: ConnectionsPageProps) {
  const source = useConnections(
    target.username,
    target.list,
    active,
    navigation.web,
    onDisconnect,
    navigation.refreshKey,
  )
  const title = target.list === 'following' ? '正在关注' : '关注者'
  const member = account ?? source.account ?? null

  return (
    <div
      className="reading-page"
      hidden={!active && !covered}
      data-covered={!active && covered || undefined}
      data-page-active={active || undefined}
      data-kind="connections"
      data-detail
    >
      {(active || covered) && (
        <GlassTopbar
          navigation={navigation}
          account={member}
          refresh={{
            loading: source.loading === 'refresh',
            disabled: !source.loaded || Boolean(source.loading),
            onRefresh: source.refresh,
          }}
          onMore={onMenu}
        />
      )}
      <div ref={source.viewport} className="feed-scroll min-h-0 flex-1 overflow-auto" data-post-list>
        <div className="connection-list">
          <header className="connection-list-head">
            <h2>{title}</h2>
            <span>@{target.username}</span>
          </header>
          {!source.loaded && source.loading === 'refresh' && (
            <div className="connection-status" role="status" aria-label="正在加载用户">
              <LoaderCircle size={18} animate />
            </div>
          )}
          {source.error && source.users.length === 0 && (
            <div className="connection-status is-error" role="alert">
              <span>{source.error}</span>
              <Button className="thread-retry" onClick={source.retry}>
                <RotateCw size={12} animateOnHover />重试
              </Button>
            </div>
          )}
          {source.users.map(user => (
            <ConnectionRow
              key={user.id || user.username}
              user={user}
              account={member}
              list={target.list}
              navigation={navigation}
              onDisconnect={onDisconnect}
            />
          ))}
          {source.error && source.users.length > 0 && (
            <div className="connection-status is-error" role="alert">
              <span>{source.error}</span>
              <Button className="thread-retry" onClick={source.retry}>重试</Button>
            </div>
          )}
          {source.loading === 'more' && (
            <div className="connection-status" role="status" aria-label="正在加载更多用户">
              <LoaderCircle size={16} animate />
            </div>
          )}
          {source.moreError && (
            <div className="connection-status is-error" role="alert">
              <span>{source.moreError}</span>
              <Button className="thread-retry" onClick={source.retryMore}>
                <RotateCw size={12} animateOnHover />重试
              </Button>
            </div>
          )}
          {source.loaded && !source.loading && !source.error && source.users.length === 0 && (
            <p className="connection-empty">{target.list === 'following' ? '暂无关注' : '暂无粉丝'}</p>
          )}
        </div>
      </div>
    </div>
  )
}, sameConnectionsPage)
