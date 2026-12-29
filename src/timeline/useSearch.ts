/** 管理搜索草稿、分类切换和键盘操作，避免输入时重渲染其他时间线。 */
import { useState, type KeyboardEvent } from 'react'
import type { Search } from '@/protocol'
import type { TimelineNavigation } from './useTimelineNavigation'

interface SearchDraft {
  source?: Search
  query: string
  order: Search['order']
}

/** 将正在编辑的文本与已提交的搜索目标分开，分类预选不触发空查询。 */
export function useSearch(navigation: TimelineNavigation, active: boolean) {
  const { searchBox, searchTarget, searchFor, refreshActive, navigate } = navigation
  const [draft, setDraft] = useState<SearchDraft>()
  const editing = draft?.source === searchTarget ? draft : undefined
  const submitted = editing ? undefined : searchTarget
  const query = editing?.query ?? searchTarget?.query ?? ''
  const order = editing?.order ?? searchTarget?.order ?? 'top'
  const keyword = query.trim()

  /** 草稿只属于当前搜索，外部话题跳转不会复用旧输入。 */
  function changeQuery(value: string, scope = order) {
    setDraft({ source: searchTarget, query: value, order: scope })
  }

  /** 点击建议、回车和点击搜索图标使用同一条提交路径。 */
  function submit(value: string, scope: Search['order'] = order) {
    const term = value.trim()
    if (!term) {
      searchBox.current?.focus()
      return
    }
    setDraft(undefined)
    searchBox.current?.blur()
    if (term === submitted?.query && scope === submitted.order) {
      refreshActive()
      return
    }
    searchFor(term, scope)
  }

  /** 没有关键词时只切换分类，有关键词时直接展示该分类的结果。 */
  function selectOrder(next: Search['order']) {
    if (keyword) {
      submit(keyword, next)
      return
    }
    changeQuery(query, next)
    searchBox.current?.focus()
  }

  /** 清空只返回最近搜索，不退出搜索页。 */
  function clear() {
    setDraft({ query: '', order })
    navigate('search')
  }

  /** 上下键在搜索框与候选行之间移动，结果列表沿用时间线快捷键。 */
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!active || event.nativeEvent.isComposing || event.keyCode === 229 || event.defaultPrevented) {
      return
    }
    if (event.key === 'Escape' && query && (event.target === searchBox.current
      || (event.target instanceof HTMLElement && event.target.hasAttribute('data-search-choice')))) {
      event.preventDefault()
      clear()
      return
    }
    if (submitted || event.metaKey || event.ctrlKey || event.altKey || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) {
      return
    }
    const choices = Array.from(event.currentTarget.querySelectorAll<HTMLElement>('[data-search-choice], .trend-row'))
    const index = choices.indexOf(event.target as HTMLElement)
    if (index < 0 && event.target !== searchBox.current) {
      return
    }
    event.preventDefault()
    const next = index + (event.key === 'ArrowDown' ? 1 : -1)
    const target = next < 0 ? searchBox.current : choices[next]
    target?.focus()
  }

  return { query, keyword, order, submitted, changeQuery, submit, selectOrder, clear, onKeyDown }
}
