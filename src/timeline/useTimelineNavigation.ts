/** 控制主导航、搜索和可逐级返回的个人页与会话。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  markNotificationsRead,
  openExternal,
  type Author,
  type ConnectionKind,
  type Home,
  type NotificationFilter,
  type Search,
  type Thread,
  type UserPosts,
} from '@/protocol'
import { readFeedCache } from './feedCache'
import type { Post } from './posts'
import { useSearchHistory } from './useSearchHistory'

type Panel = 'home' | 'explore' | 'search' | 'notifications' | 'bookmarks'
export interface ConnectionsTarget {
  kind: 'connections'
  username: string
  list: ConnectionKind
}
type Detail = { target: Thread; post?: Post } | { target: UserPosts | ConnectionsTarget; author: Author }
type Level = Detail & { origin?: HTMLElement }
export interface ComposeTarget {
  replyTo?: Post
  quote?: Post
  onPosted?: () => void
}
export type TimelineNavigation = ReturnType<typeof useTimelineNavigation>

/** 只比较页面实际使用的导航字段，抽屉、发帖或搜索输入变化不触发无关页面重渲染。 */
export function sameTimelineNavigation(prev: TimelineNavigation, next: TimelineNavigation, active: boolean) {
  const sameActions = prev.web === next.web
    && prev.refreshKey === next.refreshKey
    && prev.openPost === next.openPost
    && prev.openProfile === next.openProfile
    && prev.openLink === next.openLink
    && prev.searchFor === next.searchFor
    && prev.openComposer === next.openComposer
    && prev.refreshActive === next.refreshActive
    && prev.openConnections === next.openConnections
    && prev.openExternalUrl === next.openExternalUrl
    && prev.switchProfile === next.switchProfile
  if (!sameActions) {
    return false
  }
  if (!active) {
    return true
  }
  return prev.panel === next.panel
    && prev.tab === next.tab
    && prev.detail === next.detail
    && prev.unread === next.unread
    && prev.back === next.back
    && prev.navigate === next.navigate
    && prev.setTab === next.setTab
    && prev.home === next.home
    && prev.showLatest === next.showLatest
    && prev.setNotificationFilter === next.setNotificationFilter
}

/** 保留各主页面和上层详情，关闭时恢复触发控件的焦点。 */
export function useTimelineNavigation(web: boolean) {
  const [panel, setPanel] = useState<Panel>('home')
  const [tab, setTab] = useState<Home['kind']>('following')
  const [stack, setStack] = useState<Level[]>([])
  const [searchTarget, setSearchTarget] = useState<Search>()
  const searchHistory = useSearchHistory()
  const { remember } = searchHistory
  const [notificationFilter, setNotificationFilter] = useState<NotificationFilter>('all')
  const [composer, setComposer] = useState<ComposeTarget | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [unread, setUnread] = useState(0)
  const searchBox = useRef<HTMLInputElement>(null)
  const markedNotifications = useRef('')
  const detail = stack.at(-1)

  useEffect(() => {
    if (web && panel === 'notifications' && !detail) {
      setUnread(0)
      const cached = readFeedCache({ kind: 'notifications', filter: notificationFilter })
      if (!cached?.top_cursor) {
        return
      }
      const seen = notificationFilter + ':' + cached.top_cursor
      if (markedNotifications.current === seen) {
        return
      }
      markedNotifications.current = seen
      void markNotificationsRead(notificationFilter, cached.top_cursor).catch(() => {})
    }
  }, [web, panel, detail, notificationFilter])

  /** 在当前列表查看已收到的新帖并回到顶部。 */
  const showLatest = useCallback(() => {
    const page = document.querySelector('[data-page-active]')
    page?.querySelector<HTMLButtonElement>('[data-latest]')?.click()
    page?.querySelector<HTMLElement>('[data-post-list]')?.scrollTo(0, 0)
  }, [])

  /** 从侧栏切回主分区，保留已加载的内容。 */
  const navigate = useCallback((next: Panel) => {
    setStack(current => current.length ? [] : current)
    setPanel(current => current === next ? current : next)
    if (next === 'search') {
      setSearchTarget(undefined)
      requestAnimationFrame(() => {
        searchBox.current?.focus()
        searchBox.current?.select()
      })
    }
  }, [])

  /** 回到首页；已在首页时回顶并吸收新帖，返回时保留上次选择的时间线。 */
  const home = useCallback(() => {
    if (panel === 'home' && !detail) {
      showLatest()
      return
    }
    navigate('home')
  }, [panel, detail, navigate, showLatest])

  /** 搜索框、历史、趋势和话题共用提交入口，只有确认后的关键词进入历史。 */
  const searchFor = useCallback((value: string, order: Search['order'] = 'top') => {
    const query = value.trim()
    if (!query) {
      return
    }
    remember(query)
    setSearchTarget({ kind: 'search', query, order })
    setStack(current => current.length ? [] : current)
    setPanel('search')
  }, [remember])

  /** 详情层数有限，每层保留自己的滚动容器。 */
  const push = useCallback((page: Detail, origin?: HTMLElement) => {
    setStack(current => [...current.slice(-7), { ...page, origin }])
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[data-page-active] [data-back]')?.focus({ preventScroll: true }))
  }, [])

  /** 进入指定帖子会话；通知或外部链接可只带上作者和编号。 */
  const openThread = useCallback((username: string, id: string, post?: Post, trigger?: HTMLElement) => {
    push({ target: { kind: 'thread', id, username: username || 'i' }, post }, trigger)
  }, [push])

  /** 从列表中的帖子进入会话，并保留触发元素用于返回聚焦。 */
  const openPost = useCallback((post: Post, trigger?: HTMLElement) => {
    openThread(post.author?.username ?? 'i', post.id, post, trigger)
  }, [openThread])

  /** 通过帖子作者或账号菜单打开用户主页。 */
  const openProfile = useCallback((author: Author, trigger?: HTMLElement) => {
    push({ target: { kind: 'profile', username: author.username, tab: 'posts' }, author }, trigger)
  }, [push])

  /** 从个人资料页打开关注或粉丝列表。 */
  const openConnections = useCallback((author: Author, list: ConnectionKind, trigger?: HTMLElement) => {
    push({ target: { kind: 'connections', username: author.username, list }, author }, trigger)
  }, [push])

  /** 按地址类型分流站内帖子、主页、标签和站外浏览器。 */
  const openLink = useCallback((raw: string) => {
    const value = raw.trim()
    if (!value) {
      return
    }
    const withScheme = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : 'https://' + value
    let url: URL
    try {
      url = new URL(withScheme)
    } catch {
      return
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return
    }
    const host = url.hostname.toLowerCase()
    const internal = host === 'x.com'
      || host.endsWith('.x.com')
      || host === 'twitter.com'
      || host.endsWith('.twitter.com')
    if (internal) {
      const webStatus = url.pathname.match(/^\/i\/web\/status\/(\d+)/)
      if (webStatus) {
        openThread('i', webStatus[1])
        return
      }
      const status = url.pathname.match(/^\/([^/]+)\/status\/(\d+)/)
      if (status) {
        openThread(decodeURIComponent(status[1]), status[2])
        return
      }
      const tag = url.pathname.match(/^\/hashtag\/([^/]+)/)
      if (tag) {
        searchFor('#' + decodeURIComponent(tag[1]))
        return
      }
      if (url.pathname === '/search') {
        const query = url.searchParams.get('q')?.trim()
        if (query) {
          searchFor(query)
          return
        }
      }
      const profile = url.pathname.match(/^\/([A-Za-z0-9_]{1,15})\/?$/)
      if (profile && web) {
        const username = profile[1]
        const reserved = new Set(['home', 'explore', 'notifications', 'messages', 'settings', 'search', 'login', 'logout', 'i', 'bookmarks', 'compose'])
        if (!reserved.has(username.toLowerCase())) {
          openProfile({ id: '', name: username, username })
          return
        }
      }
    }
    void openExternal(url.toString()).catch(() => {})
  }, [openProfile, openThread, searchFor, web])

  /** 忽略站内跳转，强制在系统浏览器打开地址。 */
  const openExternalUrl = useCallback((url: string) => {
    void openExternal(url).catch(() => {})
  }, [])

  /** 在同一级个人页切换帖子和回复。 */
  const switchProfile = useCallback((tab: UserPosts['tab']) => {
    setStack(current => {
      const last = current.at(-1)
      if (!last || !('author' in last) || last.target.kind !== 'profile') {
        return current
      }
      return [...current.slice(0, -1), { ...last, target: { ...last.target, tab } }]
    })
  }, [])

  /** 优先返回详情来源，搜索结果先回到最近搜索。 */
  const back = useCallback(() => {
    if (!detail) {
      navigate(panel === 'search' && searchTarget ? 'search' : 'home')
      return
    }
    setStack(stack.slice(0, -1))
    requestAnimationFrame(() => detail.origin?.focus({ preventScroll: true }))
  }, [detail, stack, navigate, panel, searchTarget])

  /** 只在网页会话里打开底部发帖面板，保留回复或引用目标。 */
  const openComposer = useCallback((target: ComposeTarget = {}) => {
    if (!web) {
      return
    }
    setComposer(target)
  }, [web])

  /** 关闭发帖面板，不清理已输入内容时由面板自身重置。 */
  const closeComposer = useCallback(() => {
    setComposer(null)
  }, [])

  /** 通知当前激活页面重新读取第一页，用于发布或删除后刷新。 */
  const refreshActive = useCallback(() => {
    setRefreshKey(current => current + 1)
  }, [])

  return {
    web, panel, tab, setTab, stack, detail, searchTarget, searchHistory, searchBox,
    notificationFilter, setNotificationFilter, composer, refreshKey, unread, setUnread,
    navigate, home, searchFor, openPost, openThread, openLink, openExternalUrl,
    openProfile: web ? openProfile : undefined, openConnections: web ? openConnections : undefined,
    switchProfile, back, showLatest,
    openComposer, closeComposer, refreshActive,
  }
}
