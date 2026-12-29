/** 搜索框与可预选的结果分类，输入时不发起站内请求。 */
import type { KeyboardEvent, RefObject } from 'react'
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import { Tabs, TabsHighlight, TabsHighlightItem, TabsList, TabsTrigger } from '@animate-ui/react/primitives/tabs'
import { useMotionTokens } from '@animate-ui/react/utils/motion'
import { Search } from '@/components/animate-ui/icons/search'
import { X } from '@/components/animate-ui/icons/x'
import { Tip } from '@/components/ui/tooltip'
import type { Search as SearchTarget } from '@/protocol'

type Order = SearchTarget['order']
const scopes: { value: Order; label: string }[] = [
  { value: 'top', label: '热门' },
  { value: 'latest', label: '最新' },
  { value: 'people', label: '用户' },
  { value: 'media', label: '媒体' },
]

interface SearchToolbarProps {
  input: RefObject<HTMLInputElement | null>
  web: boolean
  query: string
  order: Order
  onChange: (value: string) => void
  onSelect: (order: Order) => void
  onSubmit: () => void
  onClear: () => void
}

/** 回车确认搜索，输入法选词期间不提交。 */
export function SearchToolbar({ input, web, query, order, onChange, onSelect, onSubmit, onClear }: SearchToolbarProps) {
  const { spring } = useMotionTokens()

  /** 保留组合输入和长按回车时的原生编辑行为。 */
  function handleKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing || event.keyCode === 229) {
      return
    }
    event.preventDefault()
    if (!event.repeat) {
      onSubmit()
    }
  }

  return (
    <div className="search-panel" role="search">
      <div className="topbar-search">
        <Tip label="搜索" side="bottom">
          <IconButton className="topbar-search-close" aria-label="搜索" onClick={onSubmit}>
            <Search size={15} animateOnTap animation="find" />
          </IconButton>
        </Tip>
        <input
          ref={input}
          type="search"
          placeholder={web ? '搜索 X' : '在关注动态中查找'}
          aria-label={web ? '搜索 X' : '在关注动态中查找'}
          maxLength={512}
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={event => onChange(event.target.value)}
          onKeyDown={handleKey}
        />
        {query && (
          <Tip label="清空搜索" side="bottom">
            <IconButton className="topbar-search-close" aria-label="清空搜索" onClick={onClear}>
              <X size={13} animateOnHover />
            </IconButton>
          </Tip>
        )}
      </div>
      {web && (
        <Tabs value={order} onValueChange={value => onSelect(value as Order)}>
          <TabsHighlight className="search-scope-highlight">
            <TabsList className="search-scope" aria-label="搜索分类">
              {scopes.map(item => (
                <TabsHighlightItem key={item.value} value={item.value} className="search-scope-item">
                  <TabsTrigger
                    value={item.value}
                    className="search-scope-tab"
                    aria-controls={undefined}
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
