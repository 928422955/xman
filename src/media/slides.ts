/** 把媒体窗口入参转换成专业灯箱使用的幻灯片。 */
import type { Slide } from 'yet-another-react-lightbox'
import type { MediaItemPayload } from '@/protocol'

/** 生成灯箱幻灯片，图片支持缩放，视频与动图交给自绘播放层。 */
export function mediaSlides(items: MediaItemPayload[]): Slide[] {
  return items.map(item => {
    if (item.type === 'photo') {
      return {
        src: item.url,
        alt: item.alt ?? '',
        width: item.width,
        height: item.height,
      }
    }
    const gif = item.type === 'animated_gif'
    return {
      type: 'video',
      poster: item.poster,
      width: item.width,
      height: item.height,
      autoPlay: true,
      controls: false,
      preload: 'auto',
      loop: gif,
      muted: gif,
      playsInline: true,
      sources: [{ src: item.url, type: 'video/mp4' }],
    }
  })
}
