/** 独立多媒体预览窗口，复用专业灯箱并提供与主界面一致的玻璃顶栏。 */
import { useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Copy, Maximize2, Minimize, X as Close, ZoomIn as Enlarge, ZoomOut as Reduce } from 'lucide-react'
import Lightbox, { type ControllerRef, type ZoomRef } from 'yet-another-react-lightbox'
import 'yet-another-react-lightbox/styles.css'
import Thumbnails from 'yet-another-react-lightbox/plugins/thumbnails'
import 'yet-another-react-lightbox/plugins/thumbnails.css'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import { ActionMenu, type Actions } from '@/components/ui/ActionMenu'
import type { MediaPayload } from '@/protocol'
import { mediaActions } from './contextActions'
import { MediaThumbnail } from './MediaThumbnail'
import { MediaToolbar } from './MediaToolbar'
import { mediaSlides } from './slides'
import { useMediaWindow } from './useMediaWindow'
import { VideoPlayer } from './VideoPlayer'

const labels = {
  Previous: '上一张',
  Next: '下一张',
  Close: '关闭',
  Lightbox: '媒体预览',
  'Photo gallery': '媒体预览',
  '{index} of {total}': '{index} / {total}',
  'Zoom in': '放大',
  'Zoom out': '缩小',
  Thumbnails: '媒体缩略图',
}

interface MediaViewerProps {
  payload: MediaPayload
  close: () => void
}

/** 单个媒体批次由独立视图持有缩放和页码状态，切换批次时完全重置。 */
function MediaViewer({ payload, close }: MediaViewerProps) {
  const zoomRef = useRef<ZoomRef | null>(null)
  const controller = useRef<ControllerRef | null>(null)
  const [active, setActive] = useState(payload.index)
  const slides = useMemo(() => mediaSlides(payload.items), [payload.items])
  const items = payload.items
  const multiple = items.length > 1
  const current = items[active] ?? items[0]
  const video = current !== undefined && current.type !== 'photo'

  /** 根据当前幻灯片和实际缩放比例构建菜单，首尾不允许越界翻页。 */
  function resolve(target: Element, playback: Actions): Actions {
    const thumbnail = target.closest<HTMLButtonElement>('.yarl__thumbnails_thumbnail')
    if (thumbnail && !thumbnail.hasAttribute('aria-current')) {
      const url = thumbnail.querySelector<HTMLElement>('[data-thumbnail-url]')?.dataset.thumbnailUrl
      const item = items.find(entry => entry.url === url)
      if (!item) {
        return []
      }
      return [
        { label: '查看此项', icon: Maximize2, run: () => thumbnail.click() },
        ...mediaActions(item.url, item.type !== 'photo'),
      ]
    }
    const actions = mediaActions(current.url, video)
    if (current.alt) {
      actions.push({ label: '复制替代文本', icon: Copy, run: () => navigator.clipboard.writeText(current.alt ?? ''), success: '已复制' })
    }
    const zoom = zoomRef.current
    if (video && playback.length) {
      actions.push(null, ...playback)
    }
    if (!video && zoom) {
      actions.push(null,
        { label: '放大', icon: Enlarge, disabled: zoom.disabled || zoom.zoom >= zoom.maxZoom, run: () => zoom.zoomIn() },
        { label: '缩小', icon: Reduce, disabled: zoom.disabled || zoom.zoom <= zoom.minZoom, run: () => zoom.zoomOut() },
        { label: '适应窗口', icon: Minimize, disabled: zoom.zoom === zoom.minZoom, run: () => zoom.changeZoom(zoom.minZoom) },
      )
    }
    if (multiple && !document.fullscreenElement) {
      actions.push(null,
        { label: '上一张', icon: ChevronLeft, disabled: active === 0, run: () => controller.current?.prev() },
        { label: '下一张', icon: ChevronRight, disabled: active === items.length - 1, run: () => controller.current?.next() },
      )
    }
    actions.push(null, { label: '关闭预览', icon: Close, run: close })
    return actions
  }

  const viewer = (
    <div className="media-window">
      <Lightbox
        open
        index={payload.index}
        close={close}
        slides={slides}
        plugins={multiple ? [Zoom, Thumbnails] : [Zoom]}
        toolbar={{ buttons: [] }}
        carousel={{ finite: true, padding: 0 }}
        animation={{ fade: 160, swipe: 280, zoom: 160, navigation: 260 }}
        controller={{
          ref: controller,
          closeOnBackdropClick: true,
          closeOnPullDown: false,
          closeOnPullUp: false,
          disableSwipeNavigation: video,
        }}
        zoom={{
          ref: zoomRef,
          maxZoomPixelRatio: 4,
          zoomInMultiplier: 1.7,
          doubleClickMaxStops: 3,
          keyboardMoveDistance: 60,
          wheelZoomDistanceFactor: 120,
          scrollToZoom: true,
        }}
        thumbnails={{
          position: 'bottom',
          width: 64,
          height: 44,
          border: 2,
          borderRadius: 8,
          padding: 2,
          gap: 6,
          imageFit: 'contain',
          vignette: false,
        }}
        labels={labels}
        on={{
          view: ({ index }) => setActive(index),
        }}
        render={{
          ...(multiple ? {} : { buttonPrev: () => null, buttonNext: () => null }),
          iconPrev: () => <ChevronLeft size={20} strokeWidth={1.8} />,
          iconNext: () => <ChevronRight size={20} strokeWidth={1.8} />,
          slide: ({ slide, offset }) => {
            if (slide.type !== 'video') {
              return undefined
            }
            const source = slide.sources[0]
            if (!source) {
              return null
            }
            return (
              <VideoPlayer
                key={source.src}
                src={source.src}
                poster={slide.poster}
                active={offset === 0}
                gif={slide.loop === true}
              />
            )
          },
          thumbnail: ({ slide }) => <MediaThumbnail slide={slide} />,
          controls: () => (
            <MediaToolbar
              key={active}
              index={active}
              count={items.length}
              alt={current.alt}
              zoom={video ? undefined : zoomRef}
              close={close}
            />
          ),
        }}
      />
    </div>
  )
  return <ActionMenu resolve={resolve}>{viewer}</ActionMenu>
}

/** 媒体窗口只根据宿主推送切换当前批次，窗口隐藏期间不保留播放内容。 */
export function MediaWindow() {
  const { payload, close } = useMediaWindow()
  if (!payload) {
    return <div className="media-window" />
  }
  return <MediaViewer key={payload.token} payload={payload} close={close} />
}
