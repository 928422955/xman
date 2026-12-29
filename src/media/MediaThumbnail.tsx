/** 媒体窗口的视频缩略图，统一为封面加轻量播放标识。 */
import type { Slide } from 'yet-another-react-lightbox'
import { Play } from '@/components/animate-ui/icons/play'

/** 只接管视频幻灯片，图片缩略图继续走灯箱默认渲染。 */
export function MediaThumbnail({ slide }: { slide: Slide }) {
  if (slide.type !== 'video') {
    return null
  }
  return (
    <span className="media-thumbnail">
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
