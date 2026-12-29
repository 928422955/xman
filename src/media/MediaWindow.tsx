/** 独立多媒体预览窗口，复用专业灯箱并提供与主界面一致的玻璃顶栏。 */
import { useMemo, useRef, useState } from 'react'
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import Lightbox, { type ZoomRef } from 'yet-another-react-lightbox'
import 'yet-another-react-lightbox/styles.css'
import Thumbnails from 'yet-another-react-lightbox/plugins/thumbnails'
import 'yet-another-react-lightbox/plugins/thumbnails.css'
import Zoom from 'yet-another-react-lightbox/plugins/zoom'
import { X } from '@/components/animate-ui/icons/x'
import { ZoomIn } from '@/components/animate-ui/icons/zoom-in'
import { ZoomOut } from '@/components/animate-ui/icons/zoom-out'
import { Tip } from '@/components/ui/tooltip'
import type { MediaPayload } from '@/protocol'
import { MediaThumbnail } from './MediaThumbnail'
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
  const [active, setActive] = useState(payload.index)
  const [showAlt, setShowAlt] = useState(false)
  const slides = useMemo(() => mediaSlides(payload.items), [payload.items])
  const items = payload.items
  const multiple = items.length > 1
  const current = items[active] ?? items[0]
  const video = current !== undefined && current.type !== 'photo'

  return (
    <div className="media-window">
      <div className="media-drag-handle" data-tauri-drag-region aria-hidden="true" />
      <Lightbox
        open
        index={payload.index}
        close={close}
        slides={slides}
        plugins={multiple ? [Zoom, Thumbnails] : [Zoom]}
        toolbar={{ buttons: [] }}
        carousel={{ finite: true, padding: 20 }}
        animation={{ fade: 160, swipe: 280, zoom: 160, navigation: 260 }}
        controller={{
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
          thumbnail: ({ slide }) => (
            slide.type === 'video' ? <MediaThumbnail slide={slide} /> : undefined
          ),
          controls: () => (
            <div className="media-chrome">
              <div className="media-dock" aria-label="媒体控制">
                {multiple && (
                  <span className="media-counter" aria-live="polite">
                    {active + 1}
                    <span className="media-total"> / {items.length}</span>
                  </span>
                )}
                {multiple && !video && <span className="media-sep" aria-hidden="true" />}
                {current?.alt && (
                  <>
                    <Tip label={showAlt ? '收起替代文本' : '查看替代文本'} side="bottom">
                      <IconButton
                        className={showAlt ? 'media-tool is-active' : 'media-tool'}
                        aria-label={showAlt ? '收起替代文本' : '查看替代文本'}
                        aria-pressed={showAlt}
                        onClick={() => setShowAlt(value => !value)}
                      >
                        <span className="media-alt-label">ALT</span>
                      </IconButton>
                    </Tip>
                    <span className="media-sep" aria-hidden="true" />
                  </>
                )}
                {!video && (
                  <>
                    <Tip label="缩小 (-)" side="bottom">
                      <IconButton
                        className="media-tool"
                        aria-label="缩小"
                        onClick={() => zoomRef.current?.zoomOut()}
                      >
                        <ZoomOut size={15} animateOnHover />
                      </IconButton>
                    </Tip>
                    <Tip label="放大 (+)" side="bottom">
                      <IconButton
                        className="media-tool"
                        aria-label="放大"
                        onClick={() => zoomRef.current?.zoomIn()}
                      >
                        <ZoomIn size={15} animateOnHover />
                      </IconButton>
                    </Tip>
                  </>
                )}
                {(multiple || !video) && <span className="media-sep" aria-hidden="true" />}
                <Tip label="关闭 (Esc)" side="bottom">
                  <IconButton className="media-tool" aria-label="关闭" onClick={close}>
                    <X size={15} animateOnHover />
                  </IconButton>
                </Tip>
              </div>
              {showAlt && current?.alt && (
                <p className="media-alt" role="note">{current.alt}</p>
              )}
            </div>
          ),
        }}
      />
    </div>
  )
}

/** 媒体窗口只根据宿主推送切换当前批次，窗口隐藏期间不保留播放内容。 */
export function MediaWindow() {
  const { payload, close } = useMediaWindow()
  if (!payload) {
    return (
      <div className="media-window">
        <div className="media-drag-handle" data-tauri-drag-region aria-hidden="true" />
      </div>
    )
  }
  return <MediaViewer key={payload.token} payload={payload} close={close} />
}
