/** 媒体窗口的视频缩略图，统一为封面加轻量播放标识。 */
import type { Slide } from 'yet-another-react-lightbox'
import { Play } from '@/components/animate-ui/icons/play'

/** 缩略图标记原始地址，右键操作不依赖当前正在查看的页码。 */
export function MediaThumbnail({ slide }: { slide: Slide }) {
  if (slide.type !== 'video') {
    return (
      <img
        className="media-thumbnail-image"
        data-thumbnail-url={slide.src}
        src={slide.src}
        alt={slide.alt ?? ''}
        draggable={false}
        referrerPolicy="no-referrer"
      />
    )
  }
  return (
    <span className="media-thumbnail" data-thumbnail-url={slide.sources[0]?.src}>
      {slide.poster && (
        <img
          className="media-thumbnail-image"
          src={slide.poster}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
        />
      )}
      <span className="media-thumbnail-play" aria-hidden="true">
        <Play size={11} fill="currentColor" />
      </span>
    </span>
  )
}
