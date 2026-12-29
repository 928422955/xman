/** 主窗口在同一个阅读区域内组合顶栏、各页面列表和按需导航抽屉。 */
import { useCallback, useState } from 'react'
import { ComposePanel } from './ComposePanel'
import { ConnectionsPage } from './ConnectionsPage'
import { FeedList } from './FeedList'
import { GlassTopbar } from './GlassTopbar'
import { NavigationDrawer } from './NavigationDrawer'
import { PostItem } from './PostItem'
import { ReadingPage } from './ReadingPage'
import { SearchResults } from './SearchResults'
import { SearchToolbar } from './SearchToolbar'
import { useFeed } from './useFeed'
import { useTopbarScroll } from './useTopbarScroll'
import { useTimelineNavigation } from './useTimelineNavigation'
import { useTimelineShortcuts } from './useTimelineShortcuts'

interface TimelineProps {
  web: boolean
  onDisconnect: (expired: boolean) => void
}

const following = { kind: 'following' } as const
const forYou = { kind: 'forYou' } as const
const explore = { kind: 'explore' } as const
const bookmarks = { kind: 'bookmarks' } as const
const notificationFilters = ['all', 'priority', 'mentions'] as const
const notificationTargets = notificationFilters.map(filter => ({ kind: 'notifications' as const, filter }))

/** 主分区保留各自的阅读位置，详情按打开顺序逐层返回。 */
export function Timeline({ web, onDisconnect }: TimelineProps) {
  const [drawerOpen, setDrawerOpen] = useState(false)
  const navigation = useTimelineNavigation(web)
  const { panel, tab, remote, stack, detail, notificationFilter } = navigation
  const home = panel === 'home' && !detail
  const searching = panel === 'search' && !detail
  const notifications = web && panel === 'notifications' && !detail
  const active = home && tab === 'following'
  const coveredForYou = Boolean(detail) && panel === 'home' && tab === 'forYou'
  const coveredExplore = Boolean(detail) && panel === 'explore'
  const coveredBookmarks = Boolean(detail) && panel === 'bookmarks'
  const coveredNotifications = Boolean(detail) && panel === 'notifications'
  const coveredSearch = Boolean(detail) && panel === 'search'
  const source = useFeed(following, active, web, onDisconnect, navigation.refreshKey)
  useTopbarScroll(source.viewport, active)

  /** 从顶栏或抽屉打开导航。 */
  const openDrawer = useCallback(() => {
    setDrawerOpen(true)
  }, [])
  const common = { navigation, onDisconnect, account: source.account, onMenu: openDrawer }

  /** 通过菜单或快捷键切换抽屉。 */
  function toggleDrawer() {
    setDrawerOpen(value => !value)
  }

  useTimelineShortcuts(navigation, toggleDrawer, source.account)

  return (
    <div className="window timeline-window">
      <main className="relative flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          className="reading-page"
          data-covered={!active || undefined}
          data-page-active={active || undefined}
          data-kind="following"
        >
          <GlassTopbar
            navigation={navigation}
            account={source.account}
            refresh={{
              loading: source.loading === 'refresh',
              disabled: !source.loaded || !!source.loading,
              onRefresh: () => { void source.load() },
            }}
            onMore={openDrawer}
          />
          <FeedList
            source={source}
            navigation={navigation}
            onDisconnect={onDisconnect}
            account={source.account}
            active={active}
            empty="暂无关注动态"
          />
        </div>
        {web && (
          <>
            <ReadingPage {...common} target={forYou} active={home && tab === 'forYou'} covered={coveredForYou} />
            <ReadingPage {...common} target={explore} active={!detail && panel === 'explore'} covered={coveredExplore} />
            {notificationTargets.map((target, index) => (
              <ReadingPage
                key={'notifications-' + target.filter}
                {...common}
                target={target}
                active={notifications && notificationFilter === notificationFilters[index]}
                covered={coveredNotifications}
              />
            ))}
            <ReadingPage {...common} target={bookmarks} active={!detail && panel === 'bookmarks'} covered={coveredBookmarks} />
          </>
        )}
        <div
          className="reading-page"
          hidden={!searching && !coveredSearch}
          data-covered={!searching && coveredSearch || undefined}
          data-page-active={searching || undefined}
          data-kind="search"
        >
          {(searching || coveredSearch) && (
            <GlassTopbar
              navigation={navigation}
              account={source.account}
              refresh={{
                disabled: !remote,
                onRefresh: () => { if (remote) { navigation.submit(remote.order) } },
              }}
              onMore={openDrawer}
            />
          )}
          <SearchToolbar navigation={navigation} />
          {remote ? (
            <ReadingPage {...common} key={navigation.searchRevision} target={remote} active={searching} covered={coveredSearch} />
          ) : (
            <SearchResults
              posts={source.feed.posts}
              navigation={navigation}
              account={source.account}
              onDisconnect={onDisconnect}
            />
          )}
        </div>
        {stack.map((level, index) => {
          if (!web && 'post' in level && level.post) {
            return (
              <div key={level.post.id} className="reading-page" data-page-active data-kind={level.target.kind} data-detail>
                <GlassTopbar
                  navigation={navigation}
                  account={source.account}
                  refresh={{ disabled: true, onRefresh: () => {} }}
                  onMore={openDrawer}
                />
                <div className="overflow-auto">
                  <PostItem post={level.post} account={source.account} onDisconnect={onDisconnect} />
                </div>
              </div>
            )
          }
          if (level.target.kind === 'connections') {
            return (
              <ConnectionsPage
                key={index + JSON.stringify(level.target)}
                target={level.target}
                active={level === detail}
                covered={level !== detail}
                navigation={navigation}
                onDisconnect={onDisconnect}
                onMenu={openDrawer}
                account={source.account}
              />
            )
          }
          return (
            <ReadingPage
              {...common}
              key={index + JSON.stringify(level.target)}
              target={level.target}
              author={'author' in level ? level.author : undefined}
              own={level.target.username.toLowerCase() === source.account?.username.toLowerCase()}
              post={'post' in level ? level.post : undefined}
              active={level === detail}
              covered={level !== detail}
            />
          )
        })}
      </main>
      <NavigationDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        account={source.account}
        navigation={navigation}
        signOut={source.signOut}
        newCount={source.newCount}
      />
      <ComposePanel
        target={navigation.composer}
        account={source.account}
        navigation={navigation}
        onDisconnect={onDisconnect}
      />
    </div>
  )
}
