/** 帖子内的媒体网格，点击后在独立的预热媒体窗口中打开。 */
import { Play } from 'lucide-react'
import { openMediaWindow } from '@/protocol'
import { mediaItemPayloads, type Post } from './posts'

/** 缩略图网格只负责筛选可预览媒体，点击后交给多媒体窗口展示。 */
export function Gallery({ media }: { media: Post['media'] }) {
  const entries = media.flatMap(item => {
    const payload = mediaItemPayloads([item])
    const thumb = item.type === 'photo' ? item.url : (item.preview_image_url ?? item.url)
    if (!payload.length || !thumb) {
      return []
    }
    return [{ item, payload: payload[0], thumb }]
  })
  if (!entries.length) {
    return null
  }
  const multiple = entries.length > 1
  return (
    <div className={multiple ? 'gallery-grid mt-3' : 'mt-3'}>
      {entries.map((entry, position) => {
        const video = entry.item.type !== 'photo'
        return (
          <button
            type="button"
            key={entry.item.media_key}
            data-media-url={entry.payload.url}
            data-media-video={video}
            className={multiple ? 'gallery-cell' : 'gallery-cell gallery-single'}
            aria-label={video ? '播放视频' : '查看第 ' + (position + 1) + ' 张图片'}
            onClick={() => {
              void openMediaWindow(entries.map(item => item.payload), position).catch(() => {})
            }}
          >
            <img
              width={entry.item.width}
              height={entry.item.height}
              src={entry.thumb}
              alt={entry.item.alt_text ?? ''}
              loading="lazy"
              decoding="async"
              draggable={false}
              referrerPolicy="no-referrer"
            />
            {video && (
              <span className="gallery-play" aria-hidden="true">
                <Play size={15} fill="currentColor" />
              </span>
            )}
            {entry.item.alt_text && (
              <span className="gallery-alt" aria-hidden="true">ALT</span>
            )}
          </button>
        )
      })}
    </div>
  )
}
