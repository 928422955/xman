/** 探索页的趋势卡片列表，保持和帖子列表一致的窄栏与分隔节奏。 */
import { memo } from 'react'
import type { Trend } from '@/protocol'
import type { TimelineNavigation } from './useTimelineNavigation'

interface TrendListProps {
  trends: Trend[]
  navigation: Pick<TimelineNavigation, 'searchFor' | 'openLink'>
}

/** 趋势数据不变时跳过整列重渲染，只跟随搜索与链接回调更新。 */
function sameTrendList(prev: TrendListProps, next: TrendListProps) {
  return prev.trends === next.trends
    && prev.navigation.searchFor === next.navigation.searchFor
    && prev.navigation.openLink === next.navigation.openLink
}

/** 判断地址是否属于 X 站内，避免把站内趋势误交给系统浏览器。 */
function isInternalUrl(target: URL) {
  const host = target.hostname.toLowerCase()
  return host === 'x.com'
    || host.endsWith('.x.com')
    || host === 'twitter.com'
    || host.endsWith('.twitter.com')
}

/** 把趋势跳转统一成站内搜索或外链，缺少地址时按趋势名称搜索。 */
function openTrend(trend: Trend, navigation: TrendListProps['navigation']) {
  if (!trend.url) {
    navigation.searchFor(trend.name)
    return
  }
  try {
    const target = new URL(trend.url)
    if (isInternalUrl(target) && target.pathname === '/search') {
      const query = target.searchParams.get('q')?.trim()
      if (query) {
        navigation.searchFor(query)
        return
      }
    }
    if (isInternalUrl(target) && (target.pathname.startsWith('/i/trends') || target.pathname.startsWith('/explore'))) {
      navigation.searchFor(trend.name)
      return
    }
  } catch {
    // 无法解析的地址继续交给通用站内路由处理。
  }
  navigation.openLink(trend.url)
}

/** 渲染带排名、分类、描述和缩略图的趋势列表。 */
export const TrendList = memo(function TrendList({ trends, navigation }: TrendListProps) {
  if (!trends.length) {
    return null
  }
  return (
    <section className="trend-list" aria-label="正在发生">
      <header className="trend-list-head">
        <h2>正在发生</h2>
        <span>{trends.length} 个趋势</span>
      </header>
      {trends.map((trend, index) => {
        const groups = (trend.grouped_trends ?? []).map(group => group.name).slice(0, 2)
        return (
          <button
            type="button"
            key={trend.id}
            className="trend-row"
            onClick={() => openTrend(trend, navigation)}
          >
            <span className="trend-rank" aria-hidden="true">{index + 1}</span>
            <span className="trend-copy">
              {trend.category && <span className="trend-meta">{trend.category}</span>}
              <strong className="trend-name">{trend.name}</strong>
              {trend.description && <span className="trend-desc">{trend.description}</span>}
              {groups.length > 0 && <span className="trend-groups">{groups.join(' · ')}</span>}
            </span>
            {trend.image_url && (
              <img
                className="trend-image"
                src={trend.image_url}
                alt=""
                loading="lazy"
                decoding="async"
                draggable={false}
                referrerPolicy="no-referrer"
              />
            )}
          </button>
        )
      })}
    </section>
  )
}, sameTrendList)
