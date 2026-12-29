/** 媒体窗口的视频播放层，使用自绘控制条替代原生控件。 */
import type { CSSProperties, ChangeEvent, KeyboardEvent, SyntheticEvent } from 'react'
import { Maximize, Minimize, Pause, Play as PlayIcon, Volume2, VolumeX } from 'lucide-react'
import { Button } from '@animate-ui/react/primitives/buttons/button'
import { IconButton } from '@animate-ui/react/primitives/buttons/icon'
import { LoaderCircle } from '@/components/animate-ui/icons/loader-circle'
import { Play } from '@/components/animate-ui/icons/play'
import { RefreshCw } from '@/components/animate-ui/icons/refresh-cw'
import { provideActions } from '@/components/ui/ActionMenu'
import { Tip } from '@/components/ui/tooltip'
import { useVideoPlayer } from './useVideoPlayer'

interface VideoPlayerProps {
  src: string
  poster?: string
  active: boolean
  gif: boolean
}

/** 把秒数格式化成播放器时间，超过一小时时保留小时位。 */
function formatTime(value: number) {
  if (!Number.isFinite(value) || value <= 0) {
    return '0:00'
  }
  const total = Math.floor(value)
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = String(total % 60).padStart(2, '0')
  if (hours > 0) {
    return hours + ':' + String(minutes).padStart(2, '0') + ':' + seconds
  }
  return minutes + ':' + seconds
}

/** 渲染自绘控制条的视频元素，并阻断指针事件向灯箱手势层冒泡。 */
export function VideoPlayer({ src, poster, active, gif }: VideoPlayerProps) {
  const {
    videoRef,
    stageRef,
    resolvedSrc,
    playing,
    currentTime,
    duration,
    buffered,
    muted,
    loading,
    error,
    fullscreen,
    scrub,
    togglePlay,
    toggleMute,
    toggleFullscreen,
    beginScrub,
    updateScrub,
    commitScrub,
    retry,
    handlers,
  } = useVideoPlayer({ src, active, gif })
  const shownTime = scrub ?? currentTime
  const played = duration > 0 ? Math.min(100, (shownTime / duration) * 100) : 0
  const bufferedPercent = duration > 0
    ? Math.max(played, Math.min(100, (buffered / duration) * 100))
    : 0
  const seekStyle = {
    '--media-played': `${played}%`,
    '--media-buffered': `${bufferedPercent}%`,
  } as CSSProperties

  /** 阻止播放层事件继续冒泡到灯箱，避免被识别成翻页手势。 */
  function stopLightboxGesture(event: SyntheticEvent) {
    event.stopPropagation()
  }

  /** 将进度条输入值交给播放器暂存，松手后再提交跳转。 */
  function handleSeekChange(event: ChangeEvent<HTMLInputElement>) {
    updateScrub(Number(event.currentTarget.value))
  }

  /** 把方向键留给进度条调节，同时让 Esc 继续关闭媒体窗口。 */
  function handleSeekKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Escape') {
      event.stopPropagation()
    }
  }

  return (
    <div
      ref={stageRef}
      className="media-video-stage"
      onContextMenu={event => {
        if (!error && active) {
          provideActions(event.nativeEvent, [
            { label: playing ? '暂停' : '播放', icon: playing ? Pause : PlayIcon, run: togglePlay },
            { label: muted ? '取消静音' : '静音', icon: muted ? VolumeX : Volume2, run: toggleMute },
            { label: fullscreen ? '退出全屏' : '全屏', icon: fullscreen ? Minimize : Maximize, run: toggleFullscreen },
          ])
        }
      }}
      onPointerDown={stopLightboxGesture}
      onPointerMove={stopLightboxGesture}
      onPointerUp={stopLightboxGesture}
      onPointerCancel={stopLightboxGesture}
      onWheel={stopLightboxGesture}
      onClick={stopLightboxGesture}
    >
      <video
        ref={videoRef}
        className="media-video-player"
        src={resolvedSrc ?? undefined}
        poster={poster}
        muted={muted}
        loop={gif}
        playsInline
        preload={active ? 'auto' : 'none'}
        disablePictureInPicture
        disableRemotePlayback
        aria-label={gif ? '动图' : '视频'}
        onClick={togglePlay}
        {...handlers}
      />
      {loading && !error && (
        <span className="media-video-spinner" aria-label="视频加载中" role="status">
          <LoaderCircle size={20} animate />
        </span>
      )}
      {error && (
        <div className="media-video-error" role="alert">
          <span>视频无法播放</span>
          <Button className="media-video-retry" tapScale={0.96} onClick={retry}>
            <RefreshCw size={13} animateOnHover animation="rotate" />
            重试
          </Button>
        </div>
      )}
      {!gif && !error && !playing && !loading && (
        <Button
          className="media-video-bigplay"
          aria-label="播放"
          hoverScale={1.04}
          tapScale={0.94}
          onClick={togglePlay}
        >
          <Play size={25} fill="currentColor" animateOnHover />
        </Button>
      )}
      {!gif && !error && (
        <div className="media-video-bar" role="group" aria-label="视频播放控制">
          <Tip label={playing ? '暂停' : '播放'} side="top">
            <IconButton
              className="media-video-button"
              aria-label={playing ? '暂停' : '播放'}
              onClick={togglePlay}
            >
              {playing
                ? <Pause size={16} fill="currentColor" />
                : <Play size={16} fill="currentColor" />}
            </IconButton>
          </Tip>
          <span className="media-video-time">{formatTime(shownTime)}</span>
          <input
            className="media-video-seek"
            type="range"
            min={0}
            max={duration > 0 ? duration : 0}
            step={0.05}
            value={Math.min(shownTime, duration > 0 ? duration : 0)}
            style={seekStyle}
            aria-label="播放进度"
            aria-valuetext={formatTime(shownTime) + ' / ' + formatTime(duration)}
            onPointerDown={beginScrub}
            onPointerUp={commitScrub}
            onPointerCancel={commitScrub}
            onKeyDown={handleSeekKeyDown}
            onKeyUp={commitScrub}
            onChange={handleSeekChange}
          />
          <span className="media-video-time">{formatTime(duration)}</span>
          <Tip label={muted ? '取消静音' : '静音'} side="top">
            <IconButton
              className="media-video-button"
              aria-label={muted ? '取消静音' : '静音'}
              onClick={toggleMute}
            >
              {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
            </IconButton>
          </Tip>
          <Tip label={fullscreen ? '退出全屏' : '全屏'} side="top">
            <IconButton
              className="media-video-button"
              aria-label={fullscreen ? '退出全屏' : '全屏'}
              onClick={() => { void toggleFullscreen() }}
            >
              {fullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
            </IconButton>
          </Tip>
        </div>
      )}
    </div>
  )
}
