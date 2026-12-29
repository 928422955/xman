/** 搜索已经加载的帖子，并在原位置展开评论。 */
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { Search } from '@/components/animate-ui/icons/search'
import type { Author } from '@/protocol'
import { PostItem } from './PostItem'
import type { Post } from './posts'
import type { TimelineNavigation } from './useTimelineNavigation'

interface SearchResultsProps {
  posts: Post[]
  navigation: TimelineNavigation
  account?: Author | null
  onDisconnect: (expired: boolean) => void
}

/** 搜索结果独立滚动，评论在当前位置展开，进入详情时保留列表和焦点来源。 */
export function SearchResults({ posts, navigation, account, onDisconnect }: SearchResultsProps) {
  const {
    web, query, results, recentSearches, clearRecentSearches, searchRecent,
    openPost, openProfile, openLink, searchFor, openComposer, refreshActive,
  } = navigation
  const keyword = query.trim().toLowerCase()
  const matches = keyword ? posts.filter(post =>
    [post.text, post.author?.username, post.author?.name].some(field => field?.toLowerCase().includes(keyword)),
  ) : []
  const showRecent = !keyword && web && recentSearches.length > 0
  const emptyText = keyword
    ? '没有匹配的帖子'
    : web ? '输入关键词搜索帖子、用户或媒体' : '可搜索已加载的 ' + posts.length + ' 条帖子'

  return (
    <div ref={results} className="min-h-0 flex-1 overflow-auto" data-post-list>
      {showRecent && (
        <div className="search-recent">
          <div className="search-recent-head">
            <span>最近搜索</span>
            <Button className="search-recent-clear" onClick={clearRecentSearches}>清除</Button>
          </div>
          {recentSearches.map(item => (
            <Button
              key={item}
              className="search-recent-item"
              tapScale={1}
              onClick={() => searchRecent(item)}
            >
              <Search size={14} animateOnHover />
              <span className="truncate">{item}</span>
            </Button>
          ))}
        </div>
      )}
      {matches.map(post => (
        <PostItem
          key={post.id}
          post={post}
          onSelect={openPost}
          onOpenThread={openPost}
          onProfile={openProfile}
          onLink={openLink}
          onSearch={searchFor}
          onCompose={openComposer}
          onRefresh={refreshActive}
          onDisconnect={onDisconnect}
          account={account}
          inlineReplies
        />
      ))}
      {!matches.length && !showRecent && (
        <p role="status" className="py-12 text-center text-sm text-muted-foreground">
          {emptyText}
        </p>
      )}
    </div>
  )
}
