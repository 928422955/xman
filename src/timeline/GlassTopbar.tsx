/** 所有页面共用的悬浮玻璃顶栏，导航与操作保持固定位置、顺序和状态。 */
import { ChevronsRight, SquarePen } from 'lucide-react'
import type { ComponentType, MouseEvent } from 'react'
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { Highlight, HighlightItem } from '@animate-ui/react/primitives/effects/highlight'
import { ArrowLeft } from '@/components/animate-ui/icons/arrow-left'
import { Check } from '@/components/animate-ui/icons/check'
import { ChevronDown } from '@/components/animate-ui/icons/chevron-down'
import { Compass } from '@/components/animate-ui/icons/compass'
import { House } from '@/components/animate-ui/icons/house'
import { RefreshCw } from '@/components/animate-ui/icons/refresh-cw'
import { Search } from '@/components/animate-ui/icons/search'
import { Sparkles } from '@/components/animate-ui/icons/sparkles'
import { UserRound } from '@/components/animate-ui/icons/user-round'
import { Users } from '@/components/animate-ui/icons/users'
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Tip } from '@/components/ui/tooltip'
import type { Author, Home } from '@/protocol'
import { UpdateDot } from '@/updates/AppUpdate'
import type { TimelineNavigation } from './useTimelineNavigation'

interface GlassTopbarProps {
  navigation: TimelineNavigation
  account?: Author | null
  refresh: { loading?: boolean; disabled?: boolean; onRefresh: () => void }
  onMore: () => void
}

const feeds: { kind: Home['kind']; label: string; Icon: ComponentType<{ size?: number; animateOnHover?: boolean }> }[] = [
  { kind: 'following', label: '关注', Icon: Users },
  { kind: 'forYou', label: '推荐', Icon: Sparkles },
]

/** 悬浮顶栏只负责返回、主导航、刷新和账号入口，所有页面渲染同一套结构。 */
export function GlassTopbar({ navigation, account, refresh, onMore }: GlassTopbarProps) {
  const {
    panel, tab, detail, web, back, navigate, setTab, home, showLatest, openProfile, openComposer,
  } = navigation
  const homeActive = !detail && panel === 'home'
  const exploreActive = !detail && panel === 'explore'
  const searchActive = !detail && panel === 'search'
  const profileActive = Boolean(
    account
    && detail
    && 'author' in detail
    && (detail.target.kind === 'profile' || detail.target.kind === 'connections')
    && detail.target.username.toLowerCase() === account.username.toLowerCase(),
  )
  const feed = feeds.find(item => item.kind === tab) ?? feeds[0]
  const activeNav = homeActive
    ? 'home'
    : exploreActive
      ? 'explore'
      : searchActive
        ? 'search'
        : profileActive
          ? 'profile'
          : null

  /** 在首页两条时间线之间切换并打开首页。 */
  function selectFeed(kind: Home['kind']) {
    if (!homeActive) {
      navigate('home')
    }
    setTab(kind)
  }

  /** 已在探索页时回到顶部，否则进入探索页。 */
  function goExplore() {
    if (exploreActive) {
      showLatest()
      return
    }
    navigate('explore')
  }

  /** 进入自己的主页，返回时把焦点交还给导航按钮。 */
  function goProfile(event: MouseEvent<HTMLButtonElement>) {
    if (!account || !openProfile) {
      return
    }
    if (profileActive) {
      showLatest()
      return
    }
    openProfile(account, event.currentTarget)
  }

  return (
    <header className="floating-topbar" data-tauri-drag-region="deep">
      <div className="topbar-left" data-tauri-drag-region>
        {detail && (
          <Tip label="返回 (Esc)" side="bottom">
            <IconButton data-back className="topbar-circle" aria-label="返回" onClick={back}>
              <ArrowLeft size={16} animateOnHover />
            </IconButton>
          </Tip>
        )}
      </div>
      <nav className="topbar-capsule" aria-label="主导航">
        <Highlight
          mode="parent"
          controlledItems
          click={false}
          value={activeNav}
          className="topbar-nav-highlight"
          containerClassName="topbar-capsule-items"
        >
          <HighlightItem value="home" asChild>
            <div className="capsule-home" data-active={homeActive || undefined}>
              <Tip label={'首页 · ' + feed.label} side="bottom">
                <Button
                  className="capsule-home-main"
                  aria-label={'首页 · ' + feed.label}
                  aria-current={homeActive ? 'page' : undefined}
                  onClick={home}
                >
                  <House size={15} animateOnHover />
                  <span className="capsule-label">{homeActive ? feed.label : '首页'}</span>
                </Button>
              </Tip>
              <Popover>
                <PopoverTrigger asChild>
                  <Tip label="切换关注 / 推荐" side="bottom">
                    <Button className="capsule-chevron" aria-label="切换关注或推荐">
                      <ChevronDown size={14} strokeWidth={2} animateOnHover />
                    </Button>
                  </Tip>
                </PopoverTrigger>
                <PopoverContent align="start" side="bottom" className="w-36 min-w-0 p-1" aria-label="首页时间线">
                  {feeds.map(item => {
                    const { Icon } = item
                    const selected = tab === item.kind
                    return (
                      <PopoverClose key={item.kind} asChild>
                        <Button
                          className={selected ? 'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 font-semibold hover:bg-muted' : 'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-muted'}
                          aria-pressed={selected}
                          onClick={() => selectFeed(item.kind)}
                        >
                          <Icon size={15} animateOnHover />
                          {item.label}
                          {selected && <Check className="ml-auto text-accent" size={15} animateOnHover />}
                        </Button>
                      </PopoverClose>
                    )
                  })}
                </PopoverContent>
              </Popover>
            </div>
          </HighlightItem>
          <HighlightItem value="search" asChild>
            <Tip label="搜索 (/)" side="bottom">
              <Button
                className="topbar-nav-item"
                aria-label="搜索 (/)"
                aria-current={searchActive ? 'page' : undefined}
                onClick={() => navigate('search')}
              >
                <Search size={15} animateOnTap animation="find" />
                <span className="capsule-label">搜索</span>
              </Button>
            </Tip>
          </HighlightItem>
          {web && (
            <HighlightItem value="explore" asChild>
              <Tip label="探索 (⌘E)" side="bottom">
                <Button
                  className="topbar-nav-item"
                  aria-label="探索 (⌘E)"
                  aria-current={exploreActive ? 'page' : undefined}
                  onClick={goExplore}
                >
                  <Compass size={15} animateOnHover />
                  <span className="capsule-label">探索</span>
                </Button>
              </Tip>
            </HighlightItem>
          )}
          {web && account && openProfile && (
            <HighlightItem value="profile" asChild>
              <Tip label="我的主页" side="bottom">
                <Button
                  className="topbar-nav-item capsule-profile"
                  aria-label="我的主页"
                  aria-current={profileActive ? 'page' : undefined}
                  onClick={goProfile}
                >
                  <UserRound size={15} animateOnHover />
                  <span className="capsule-label">我</span>
                </Button>
              </Tip>
            </HighlightItem>
          )}
        </Highlight>
      </nav>
      <div className="topbar-right" data-tauri-drag-region>
        <div className="topbar-actions">
          {web && (
            <Tip label="发帖 (⌘N)" side="bottom">
              <IconButton className="topbar-action" aria-label="发帖" onClick={() => openComposer()}>
                <SquarePen size={15} />
              </IconButton>
            </Tip>
          )}
          <Tip label="刷新 (⌘R)" side="bottom">
            <IconButton
              data-refresh
              className="topbar-action"
              aria-label="刷新"
              disabled={refresh.disabled || refresh.loading}
              onClick={refresh.onRefresh}
            >
              <RefreshCw size={15} animation="rotate" animate={refresh.loading} loop={refresh.loading} />
            </IconButton>
          </Tip>
          <Tip label="账号与外观 (⌘B)" side="bottom">
            <IconButton className="topbar-action" aria-label="账号与外观" onClick={onMore}>
              <ChevronsRight size={16} />
                <UpdateDot />
            </IconButton>
          </Tip>
        </div>
      </div>
    </header>
  )
}
