/** 只向当前显示的列表分发快捷键，保留搜索输入和弹窗的按键语义。 */
import { useEffect, useEffectEvent } from 'react'
import type { Author } from '@/protocol'
import type { TimelineNavigation } from './useTimelineNavigation'

/** 查找当前页面的滚动容器。 */
function activeList() {
  return document.querySelector<HTMLElement>('[data-page-active] [data-post-list]')
}

/** 键盘逐帖阅读时优先从当前屏幕可见的内容开始。 */
function moveFocus(step: number) {
  const list = activeList()
  if (!list) {
    return
  }
  const buttons = Array.from(list.querySelectorAll<HTMLElement>('.post-open'))
  const bounds = list.getBoundingClientRect()
  const visible = buttons.filter(button => {
    const rect = button.getBoundingClientRect()
    return rect.bottom > bounds.top && rect.top < bounds.bottom
  })
  const focused = visible.find(button => button === document.activeElement)
  const target = focused ? buttons[buttons.indexOf(focused) + step] : visible.at(step > 0 ? 0 : -1)
  if (target) {
    target.focus({ preventScroll: true })
    target.closest('article')?.scrollIntoView({ block: 'nearest' })
  }
}

/** 输入框、文本域和可编辑区域内的普通按键交给原生编辑行为。 */
function isTypingTarget(target: EventTarget | null) {
  return target instanceof HTMLInputElement
    || target instanceof HTMLTextAreaElement
    || (target instanceof HTMLElement && target.isContentEditable)
}

/** 全窗口只注册一个键盘监听，避免已隐藏页面同时刷新。 */
export function useTimelineShortcuts(navigation: TimelineNavigation, toggleDrawer: () => void, account?: Author | null) {
  const {
    navigate, back, detail, panel, web, searchBox, submit, remote, setTab, openComposer, openProfile,
  } = navigation

  /** 输入法、图片预览及账号菜单优先处理按键。 */
  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing
      || document.querySelector('[role="dialog"], [data-slot="popover-content"]')) {
      return
    }
    const key = event.key.toLowerCase()
    const list = activeList()
    if (event.metaKey || event.ctrlKey) {
      if (event.altKey && (key === '1' || key === '2')) {
        event.preventDefault()
        navigate('home')
        setTab(key === '1' ? 'forYou' : 'following')
        return
      }
      if (key === 'b') {
        event.preventDefault()
        if (!event.repeat) {
          toggleDrawer()
        }
        return
      }
      if (key === 'n' && web) {
        event.preventDefault()
        if (!event.repeat) {
          openComposer()
        }
        return
      }
      if (key === 'f' || key === '2') {
        event.preventDefault()
        navigate('search')
        return
      }
      if (key === 'e' && web) {
        event.preventDefault()
        navigate('explore')
        return
      }
      if (key === '1') {
        event.preventDefault()
        navigate('home')
        return
      }
      if (key === '3' && web) {
        event.preventDefault()
        navigate('notifications')
        return
      }
      if (key === '4' && web) {
        event.preventDefault()
        navigate('bookmarks')
        return
      }
      if (key === '5' && web && account && openProfile) {
        event.preventDefault()
        const origin = document.activeElement instanceof HTMLElement ? document.activeElement : undefined
        openProfile(account, origin)
        return
      }
      if (key === '[') {
        event.preventDefault()
        back()
        return
      }
      if (key === 'r') {
        event.preventDefault()
        if (event.repeat) {
          return
        }
        if (!detail && panel === 'search' && remote) {
          submit(remote.order)
          return
        }
        document.querySelector<HTMLButtonElement>('[data-page-active] [data-refresh]')?.click()
      }
      return
    }
    if (event.altKey) {
      return
    }
    if (key === 'escape' && (detail || panel !== 'home')) {
      event.preventDefault()
      back()
      return
    }
    if (event.target === searchBox.current && (key === 'arrowdown' || key === 'enter')) {
      event.preventDefault()
      if (key === 'enter' && web) {
        submit(remote?.order ?? 'top')
        return
      }
      moveFocus(1)
      return
    }
    if (isTypingTarget(event.target) || !list) {
      return
    }
    switch (key) {
      case '/':
        event.preventDefault()
        navigate('search')
        break
      case 'j':
      case 'k':
        moveFocus(key === 'j' ? 1 : -1)
        break
      case 'o':
      case 'u': {
        const article = document.activeElement?.closest('article')
        article?.querySelector<HTMLElement>(key === 'u' ? '[data-author]' : '.post-open')?.click()
        break
      }
      case '.':
        navigation.showLatest()
        break
    }
  })

  useEffect(() => {
    /** 将当前窗口的按键交给最新页面状态处理。 */
    function onKeyDown(event: KeyboardEvent) {
      handleShortcut(event)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])
}
