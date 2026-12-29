/** 搜索页独立维护输入草稿和分类，只有提交时才更新全局导航。 */
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { LoaderCircle } from '@/components/animate-ui/icons/loader-circle'
import type { Author } from '@/protocol'
import { GlassTopbar } from './GlassTopbar'
import { PostItem } from './PostItem'
import { ReadingPage } from './ReadingPage'
import { SearchSuggestions } from './SearchSuggestions'
import { SearchToolbar } from './SearchToolbar'
import { TrendList } from './TrendList'
import type { Post } from './posts'
import { useFeed } from './useFeed'
import { useSearch } from './useSearch'
import type { TimelineNavigation } from './useTimelineNavigation'

const explore = { kind: 'explore' } as const

interface SearchPageProps {
  navigation: TimelineNavigation
  active: boolean
  account?: Author | null
  posts: Post[]
  onDisconnect: (expired: boolean) => void
  onMenu: () => void
}

/** 打开帖子时保留当前搜索结果、滚动位置和输入内容。 */
export function SearchPage({ navigation, active, account, posts, onDisconnect, onMenu }: SearchPageProps) {
  const { web, searchBox, searchHistory, refreshActive } = navigation
  const { query, keyword, order, submitted, changeQuery, submit, selectOrder, clear, onKeyDown } = useSearch(navigation, active)
  const discovery = useFeed(explore, active && !keyword, web, onDisconnect, navigation.refreshKey)

  return (
    <div
      className="reading-page"
      data-kind="search"
      data-covered={!active || undefined}
      data-page-active={active || undefined}
      onKeyDown={onKeyDown}
    >
      <GlassTopbar
        navigation={navigation}
        account={account}
        refresh={{
          disabled: !web || Boolean(keyword && !submitted),
          loading: !keyword && Boolean(discovery.loading),
          onRefresh: refreshActive,
        }}
        onMore={onMenu}
      />
      <SearchToolbar
        input={searchBox}
        web={web}
        query={query}
        order={order}
        onChange={changeQuery}
        onSelect={selectOrder}
        onSubmit={() => submit(keyword)}
        onClear={clear}
      />
      {submitted && web ? (
        <ReadingPage
          key={submitted.order + ':' + submitted.query}
          target={submitted}
          active={active}
          covered={!active}
          navigation={navigation}
          account={account}
          onDisconnect={onDisconnect}
          onMenu={onMenu}
        />
      ) : (
        <div key={keyword ? 'suggestions' : 'recent'} className="min-h-0 flex-1 overflow-auto" data-post-list>
          {!submitted && <SearchSuggestions keyword={keyword} history={searchHistory} onSubmit={submit} />}
          {!keyword && web && (
            <>
              <TrendList trends={discovery.feed.trends} navigation={{ openLink: navigation.openLink, searchFor: submit }} />
              {discovery.initialLoading && <LoaderCircle className="mx-auto my-6 text-muted-foreground" size={16} animate />}
              {discovery.error && (
                <Button className="mx-auto my-5 block text-sm text-muted-foreground" onClick={() => { void discovery.load() }}>
                  重新加载趋势
                </Button>
              )}
              {discovery.loaded && !discovery.error && !discovery.feed.trends.length && (
                <p className="py-8 text-center text-sm text-muted-foreground">暂无趋势</p>
              )}
            </>
          )}
          {!web && submitted && (
            <FollowingMatches
              keyword={submitted.query}
              posts={posts}
              navigation={navigation}
              account={account}
              onDisconnect={onDisconnect}
            />
          )}
        </div>
      )}
    </div>
  )
}

/** 仅支持关注动态的授权方式不提供站内分类，明确限定搜索范围。 */
function FollowingMatches({ keyword, posts, navigation, account, onDisconnect }:
  Pick<SearchPageProps, 'posts' | 'navigation' | 'account' | 'onDisconnect'> & { keyword: string }) {
  const term = keyword.toLowerCase()
  const matches = posts.filter(post =>
    [post.text, post.author?.username, post.author?.name].some(field => field?.toLowerCase().includes(term)),
  )
  if (!matches.length) {
    return <p className="py-8 text-center text-sm text-muted-foreground">关注动态中没有匹配的帖子</p>
  }
  return matches.map(post => (
    <PostItem
      key={post.id}
      post={post}
      onSelect={navigation.openPost}
      onOpenThread={navigation.openPost}
      onLink={navigation.openLink}
      onSearch={navigation.searchFor}
      onDisconnect={onDisconnect}
      account={account}
      inlineReplies
    />
  ))
}
