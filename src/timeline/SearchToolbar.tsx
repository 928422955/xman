/** 搜索页内容区的输入框与检索范围，独立于所有页面共用的悬浮顶栏。 */
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import { Tabs, TabsHighlight, TabsHighlightItem, TabsList, TabsTrigger } from '@animate-ui/react/primitives/tabs'
import { useMotionTokens } from '@animate-ui/react/utils/motion'
import { Search } from '@/components/animate-ui/icons/search'
import { X } from '@/components/animate-ui/icons/x'
import { Tip } from '@/components/ui/tooltip'
import type { Search as SearchTarget } from '@/protocol'
import type { TimelineNavigation } from './useTimelineNavigation'

interface SearchToolbarProps {
  navigation: TimelineNavigation
}

/** 搜索框放在内容顶部，顶部固定留给全局导航和操作。 */
export function SearchToolbar({ navigation }: SearchToolbarProps) {
  const { web, query, remote, changeQuery, submit, searchBox, back } = navigation
  const { spring } = useMotionTokens()
  const scope = remote?.order ?? 'local'
  const scopes: { value: 'local' | SearchTarget['order']; label: string }[] = [
    { value: 'local', label: '本地' },
    { value: 'top', label: '热门' },
    { value: 'latest', label: '最新' },
    { value: 'people', label: '用户' },
    { value: 'media', label: '媒体' },
  ]

  /** 本地检索只更新过滤词，站内热门与最新会发起一次远程搜索。 */
  function selectScope(next: string) {
    if (next === 'local') {
      changeQuery(query)
      return
    }
    submit(next as SearchTarget['order'])
  }

  return (
    <div className="search-panel">
      <div className="topbar-search">
        <Search size={14} animateOnHover />
        <input
          ref={searchBox}
          type="search"
          className="min-w-0 flex-1 text-foreground outline-none"
          placeholder={web ? '搜索帖子、用户与媒体' : '搜索已加载的帖子或作者'}
          aria-label="搜索帖子、用户与媒体"
          maxLength={512}
          value={query}
          onChange={event => changeQuery(event.target.value)}
        />
        <Tip label="关闭搜索" side="bottom">
          <IconButton className="topbar-search-close" aria-label="关闭搜索" onClick={back}>
            <X size={13} animateOnHover />
          </IconButton>
        </Tip>
      </div>
      {web && (
        <Tabs value={scope} onValueChange={selectScope}>
          <TabsHighlight className="search-scope-highlight">
            <TabsList className="search-scope" aria-label="搜索范围">
              {scopes.map(item => (
                <TabsHighlightItem key={item.value} value={item.value} className="search-scope-item">
                  <TabsTrigger
                    value={item.value}
                    className="search-scope-tab"
                    aria-controls={undefined}
                    disabled={item.value !== 'local' && !query.trim()}
                    whileTap={{ scale: 0.97 }}
                    transition={spring.press}
                  >
                    {item.label}
                  </TabsTrigger>
                </TabsHighlightItem>
              ))}
            </TabsList>
          </TabsHighlight>
        </Tabs>
      )}
    </div>
  )
}
