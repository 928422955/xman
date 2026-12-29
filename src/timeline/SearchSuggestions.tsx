/** 搜索建议只使用当前输入和已经提交过的关键词。 */
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import { CornerDownLeft, History } from 'lucide-react'
import { Search } from '@/components/animate-ui/icons/search'
import { X } from '@/components/animate-ui/icons/x'
import { Tip } from '@/components/ui/tooltip'
import type { TimelineNavigation } from './useTimelineNavigation'

interface SearchSuggestionsProps {
  keyword: string
  history: TimelineNavigation['searchHistory']
  onSubmit: (value: string) => void
}

/** 输入时筛选历史并保留完整关键词入口，避免同一词重复出现。 */
export function SearchSuggestions({ keyword, history, onSubmit }: SearchSuggestionsProps) {
  const term = keyword.toLowerCase()
  const matches = history.entries.filter(entry => {
    const value = entry.toLowerCase()
    return value !== term && value.includes(term)
  })
  return (
    <section className="search-recent">
      {keyword && (
        <Button className="search-recent-item" data-search-choice tapScale={0.99} onClick={() => onSubmit(keyword)}>
          <Search size={15} animateOnHover />
          <span className="truncate">搜索“{keyword}”</span>
          <CornerDownLeft className="ml-auto" size={14} />
        </Button>
      )}
      {matches.length > 0 && (
        <div className="search-recent-head">
          <span>最近搜索</span>
          {!term && <Button className="search-recent-clear" onClick={() => history.remove()}>清空</Button>}
        </div>
      )}
      {matches.map(entry => (
        <div className="search-recent-row" key={entry}>
          <Button className="search-recent-item" data-search-choice tapScale={0.99} onClick={() => onSubmit(entry)}>
            <History size={15} />
            <span className="truncate">{entry}</span>
          </Button>
          <Tip label="删除记录">
            <IconButton className="topbar-search-close" aria-label={'删除记录：' + entry} onClick={() => history.remove(entry)}>
              <X size={13} animateOnHover />
            </IconButton>
          </Tip>
        </div>
      ))}
    </section>
  )
}
