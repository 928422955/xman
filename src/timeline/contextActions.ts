/** 根据主窗口右键目标选择文本编辑、站内跳转、媒体和页面操作。 */
import {
  ArrowLeft, ArrowUp, ClipboardPaste, Copy, ExternalLink, Link2, Maximize2, RefreshCw,
  Scissors, Search, TextSelect, UserRound,
} from 'lucide-react'
import type { Actions } from '@/components/ui/ActionMenu'
import { mediaActions } from '@/media/contextActions'
import { profileUrl, statusUrl, type Post } from './posts'
import type { TimelineNavigation } from './useTimelineNavigation'

/** 引用卡片和普通帖子都复制右键选中的帖子，而非外层转发内容。 */
export function postCopyActions(post: Post): Actions {
  return [
    { label: '复制帖子链接', icon: Link2, run: () => navigator.clipboard.writeText(statusUrl(post)), success: '已复制链接' },
    { label: '复制正文', icon: Copy, disabled: !post.text, run: () => navigator.clipboard.writeText(post.text), success: '已复制正文' },
  ]
}

/** 对编辑控件保留选择区，使用原生编辑命令以支持撤销。 */
function editingActions(field: HTMLInputElement | HTMLTextAreaElement): Actions {
  const start = field.selectionStart ?? 0
  const end = field.selectionEnd ?? start
  const text = field.value.slice(start, end)
  const writable = !field.disabled && !field.readOnly
  const copyable = Boolean(text) && field.type !== 'password'

  /** 菜单转移焦点后，恢复原始选区再执行编辑。 */
  function restore() {
    field.focus({ preventScroll: true })
    field.setSelectionRange(start, end)
  }

  /** 通过原生编辑事件同步 React 受控值。 */
  function edit(command: string, value?: string) {
    if (!field.isConnected || (command === 'insertText' && !value)) {
      return false
    }
    restore()
    if (!document.execCommand(command, false, value)) {
      throw new Error('编辑失败')
    }
  }

  return [
    { label: '剪切', icon: Scissors, disabled: !writable || !copyable, run: () => edit('cut') },
    { label: '复制', icon: Copy, disabled: !copyable, run: () => navigator.clipboard.writeText(text) },
    {
      label: '粘贴', icon: ClipboardPaste, disabled: !writable,
      run: async () => edit('insertText', await navigator.clipboard.readText()),
    },
    null,
    { label: '全选', icon: TextSelect, disabled: !field.value, run: () => { field.focus(); field.select() } },
  ]
}

/** 链接、文本选区和媒体优先于所在帖子，普通空白区域提供导航操作。 */
export function timelineActions(target: Element, actions: Actions, navigation: TimelineNavigation): Actions {
  if (target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && target.selectionStart !== null)) {
    return editingActions(target)
  }
  const selection = window.getSelection()
  const text = selection?.toString()
  if (text && selection?.containsNode(target, true)) {
    return [
      { label: '复制选中文本', icon: Copy, run: () => navigator.clipboard.writeText(text), success: '已复制' },
      { label: '搜索选中文本', icon: Search, disabled: text.length > 512, run: () => navigation.searchFor(text) },
    ]
  }
  const media = target.closest<HTMLElement>('[data-media-url]')
  if (media?.dataset.mediaUrl) {
    return [
      { label: '打开预览', icon: Maximize2, run: () => media.click() },
      ...mediaActions(media.dataset.mediaUrl, media.dataset.mediaVideo === 'true'),
    ]
  }
  const link = target.closest<HTMLAnchorElement>('a[href]')?.href
    ?? target.closest<HTMLElement>('[data-link]')?.dataset.link
  const username = target.closest<HTMLElement>('a, [data-link], [data-username]')?.dataset.username
  if (username) {
    const url = profileUrl({ username })
    return [
      { label: '查看主页', icon: UserRound, run: () => navigation.openLink(url) },
      { label: '复制用户名', icon: Copy, run: () => navigator.clipboard.writeText('@' + username), success: '已复制用户名' },
      { label: '复制主页链接', icon: Link2, run: () => navigator.clipboard.writeText(url), success: '已复制链接' },
      { label: '在浏览器中打开', icon: ExternalLink, run: () => navigation.openExternalUrl(url) },
    ]
  }
  if (link) {
    const links: Actions = [
      { label: '复制链接', icon: Link2, run: () => navigator.clipboard.writeText(link), success: '已复制链接' },
      { label: '在浏览器中打开', icon: ExternalLink, run: () => navigation.openExternalUrl(link) },
    ]
    if (/^https?:\/\/(?:[a-z0-9-]+\.)*(?:x|twitter)\.com\//i.test(link)) {
      links.unshift({ label: '打开链接', icon: Link2, run: () => navigation.openLink(link) })
    }
    return links
  }
  if (target.closest('[role="menu"], [data-slot="popover-content"]')) {
    return []
  }
  if (actions.length) {
    return actions
  }
  if (target.closest('[role="dialog"]')) {
    return []
  }
  const refresh = document.querySelector<HTMLButtonElement>('[data-page-active] [data-refresh]')
  return [
    { label: '返回', icon: ArrowLeft, disabled: !navigation.detail && navigation.panel === 'home', run: navigation.back },
    { label: '刷新', icon: RefreshCw, disabled: !refresh || refresh.disabled, run: () => refresh?.click() },
    { label: '回到顶部', icon: ArrowUp, run: navigation.showLatest },
    { label: '搜索', icon: Search, run: () => navigation.navigate('search') },
  ]
}
