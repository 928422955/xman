/** 以覆盖方式展开的主导航、账号与应用外观抽屉。 */
import * as DialogPrimitive from '@animate-ui/react/primitives/radix-ui/dialog'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { Highlight, HighlightItem } from '@animate-ui/react/primitives/effects/highlight'
import type { MouseEvent } from 'react'
import { Bell } from 'lucide-react'
import { Bookmark } from '@/components/animate-ui/icons/bookmark'
import { ChevronRight } from '@/components/animate-ui/icons/chevron-right'
import { Compass } from '@/components/animate-ui/icons/compass'
import { House } from '@/components/animate-ui/icons/house'
import { LogOut } from '@/components/animate-ui/icons/log-out'
import { Search } from '@/components/animate-ui/icons/search'
import { UserRound } from '@/components/animate-ui/icons/user-round'
import { AppearanceMenu } from '@/components/AppearanceMenu'
import { ShortcutMenu } from '@/components/ShortcutMenu'
import type { Author } from '@/protocol'
import { UpdateAction } from '@/updates/AppUpdate'
import { Avatar } from './Avatar'
import type { TimelineNavigation } from './useTimelineNavigation'

interface NavigationDrawerProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  account?: Author | null
  navigation: TimelineNavigation
  signOut: () => void
  newCount: number
}

/** 生成抽屉导航项的选中样式。 */
function itemClass(active: boolean) {
  return active ? 'drawer-nav-item is-active' : 'drawer-nav-item'
}

/** 抽屉覆盖在时间线上方，不占用窗口宽度并保持账号与外观入口可达。 */
export function NavigationDrawer({ open, onOpenChange, account, navigation, signOut, newCount }: NavigationDrawerProps) {
  const { panel, web, detail, navigate, openProfile, home, unread } = navigation
  const homeActive = panel === 'home' && !detail
  const exploreActive = panel === 'explore' && !detail
  const searchActive = panel === 'search' && !detail
  const notificationsActive = panel === 'notifications' && !detail
  const bookmarksActive = panel === 'bookmarks' && !detail
  const profileActive = Boolean(
    account && detail && 'author' in detail
    && (detail.target.kind === 'profile' || detail.target.kind === 'connections')
    && detail.target.username.toLowerCase() === account.username.toLowerCase(),
  )
  const activeNav = homeActive
    ? 'home'
    : exploreActive
      ? 'explore'
      : searchActive
        ? 'search'
        : notificationsActive
          ? 'notifications'
          : bookmarksActive
            ? 'bookmarks'
            : profileActive
              ? 'profile'
              : null
  const shortcut = document.documentElement.dataset.platform === 'mac' ? '⌘B' : 'Ctrl+B'

  /** 关闭抽屉并回到首页列表。 */
  function goHome() {
    onOpenChange(false)
    home()
  }

  /** 关闭抽屉并进入搜索。 */
  function goSearch() {
    onOpenChange(false)
    navigate('search')
  }

  /** 关闭抽屉并进入探索。 */
  function goExplore() {
    onOpenChange(false)
    navigate('explore')
  }

  /** 关闭抽屉并进入通知页。 */
  function goNotifications() {
    onOpenChange(false)
    navigate('notifications')
  }

  /** 关闭抽屉并进入书签。 */
  function goBookmarks() {
    onOpenChange(false)
    navigate('bookmarks')
  }

  /** 从抽屉打开账号主页，返回时把焦点交回顶栏个人入口。 */
  function goProfile(event: MouseEvent<HTMLButtonElement>) {
    if (!account || !openProfile) {
      return
    }
    const origin = document.querySelector<HTMLButtonElement>('[data-page-active] .capsule-profile') ?? event.currentTarget
    onOpenChange(false)
    openProfile(account, origin)
  }

  /** 结束当前客户端会话。 */
  function signOutNow() {
    onOpenChange(false)
    signOut()
  }

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="drawer-overlay" />
        <DialogPrimitive.Content
          className="drawer-content"
          data-side="left"
          aria-describedby={undefined}
        >
          <DialogPrimitive.Title className="sr-only">导航</DialogPrimitive.Title>
          <div className="drawer-drag" data-tauri-drag-region aria-hidden="true" />
          {account && openProfile && (
            <Button className="drawer-account" aria-label="查看我的主页" onClick={goProfile}>
              <span className="drawer-account-avatar"><Avatar user={account} /></span>
              <span className="drawer-account-text">
                <span className="drawer-account-name">{account.name}</span>
                <span className="drawer-account-handle">@{account.username}</span>
              </span>
              <ChevronRight size={14} className="drawer-account-chevron" animateOnHover />
            </Button>
          )}
          {account && !openProfile && (
            <div className="drawer-account">
              <span className="drawer-account-avatar"><Avatar user={account} /></span>
              <span className="drawer-account-text">
                <span className="drawer-account-name">{account.name}</span>
                <span className="drawer-account-handle">@{account.username}</span>
              </span>
            </div>
          )}
          <nav className="drawer-nav" aria-label="导航">
            <Highlight
              mode="parent"
              controlledItems
              click={false}
              value={activeNav}
              className="drawer-nav-highlight"
              containerClassName="drawer-nav-items"
            >
              <HighlightItem value="home" asChild>
                <Button className={itemClass(homeActive)} aria-current={homeActive ? 'page' : undefined} onClick={goHome}>
                  <House size={16} animateOnHover />首页
                  {newCount > 0 && <span className="drawer-badge">{newCount}</span>}
                </Button>
              </HighlightItem>
              {web && (
                <HighlightItem value="explore" asChild>
                  <Button
                    className={itemClass(exploreActive)}
                    aria-current={exploreActive ? 'page' : undefined}
                    onClick={goExplore}
                  >
                    <Compass size={16} animateOnHover />探索
                  </Button>
                </HighlightItem>
              )}
              <HighlightItem value="search" asChild>
                <Button className={itemClass(searchActive)} aria-current={searchActive ? 'page' : undefined} onClick={goSearch}>
                  <Search size={16} animateOnTap animation="find" />搜索
                </Button>
              </HighlightItem>
              {web && (
                <HighlightItem value="notifications" asChild>
                  <Button
                    className={itemClass(notificationsActive)}
                    aria-current={notificationsActive ? 'page' : undefined}
                    onClick={goNotifications}
                  >
                    <Bell size={16} />通知
                    {unread > 0 && <span className="drawer-badge">{unread > 99 ? '99+' : unread}</span>}
                  </Button>
                </HighlightItem>
              )}
              {web && (
                <HighlightItem value="bookmarks" asChild>
                  <Button
                    className={itemClass(bookmarksActive)}
                    aria-current={bookmarksActive ? 'page' : undefined}
                    onClick={goBookmarks}
                  >
                    <Bookmark size={16} animateOnHover />书签
                  </Button>
                </HighlightItem>
              )}
              {web && account && openProfile && (
                <HighlightItem value="profile" asChild>
                  <Button
                    className={itemClass(profileActive)}
                    aria-current={profileActive ? 'page' : undefined}
                    onClick={goProfile}
                  >
                    <UserRound size={16} animateOnHover />我的主页
                  </Button>
                </HighlightItem>
              )}
            </Highlight>
          </nav>
          <div className="drawer-spacer" />
          <div className="drawer-footer">
            <AppearanceMenu side="right" variant="row" />
            <ShortcutMenu />
            <UpdateAction />
            <Button className="drawer-action" onClick={signOutNow}>
              <LogOut size={16} animateOnHover />退出登录
            </Button>
          </div>
          <p className="drawer-hint">{shortcut} 收起导航</p>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
}
