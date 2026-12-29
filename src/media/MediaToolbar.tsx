/** 灯箱内的无底色拖拽区和浮动工具，翻页后收起上一项的替代文本。 */
import { useState, type RefObject } from 'react'
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import type { ZoomRef } from 'yet-another-react-lightbox'
import { X } from '@/components/animate-ui/icons/x'
import { ZoomIn } from '@/components/animate-ui/icons/zoom-in'
import { ZoomOut } from '@/components/animate-ui/icons/zoom-out'
import { Tip } from '@/components/ui/tooltip'

interface MediaToolbarProps {
  index: number
  count: number
  alt?: string
  zoom?: RefObject<ZoomRef | null>
  close: () => void
}

/** 保留原生窗口拖动和双击，阻止同一手势触发灯箱翻页。 */
export function MediaToolbar({ index, count, alt, zoom, close }: MediaToolbarProps) {
  const [showAlt, setShowAlt] = useState(false)
  const showClose = document.documentElement.dataset.platform !== 'mac'
  const altLabel = showAlt ? '收起替代文本' : '查看替代文本'
  return (
    <div className="media-chrome" data-tauri-drag-region="deep" onPointerDown={event => event.stopPropagation()}>
      {(count > 1 || alt || zoom || showClose) && (
        <div className="media-dock" role="group" aria-label="媒体控制">
          {count > 1 && (
            <span className="media-counter" aria-live="polite">
              {index + 1}<span className="media-total"> / {count}</span>
            </span>
          )}
          {alt && (
            <Tip label={altLabel} side="bottom">
              <IconButton
                className={showAlt ? 'media-tool is-active' : 'media-tool'}
                aria-label={altLabel}
                aria-pressed={showAlt}
                onClick={() => setShowAlt(value => !value)}
              >
                <span className="media-alt-label">ALT</span>
              </IconButton>
            </Tip>
          )}
          {zoom && (
            <>
              <Tip label="缩小 (-)" side="bottom">
                <IconButton className="media-tool" aria-label="缩小" onClick={() => zoom.current?.zoomOut()}>
                  <ZoomOut size={15} animateOnHover />
                </IconButton>
              </Tip>
              <Tip label="放大 (+)" side="bottom">
                <IconButton className="media-tool" aria-label="放大" onClick={() => zoom.current?.zoomIn()}>
                  <ZoomIn size={15} animateOnHover />
                </IconButton>
              </Tip>
            </>
          )}
          {showClose && (
            <Tip label="关闭 (Esc)" side="bottom">
              <IconButton className="media-tool" aria-label="关闭" onClick={close}>
                <X size={15} animateOnHover />
              </IconButton>
            </Tip>
          )}
        </div>
      )}
      {showAlt && alt && <p className="media-alt" data-tauri-drag-region="false" role="note">{alt}</p>}
    </div>
  )
}
