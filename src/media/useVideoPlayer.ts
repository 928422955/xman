/** 管理媒体窗口中单个视频的播放、进度、音量与全屏状态。 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { fetchMediaVideo } from '@/protocol'

interface UseVideoPlayerOptions {
  src: string
  active: boolean
  gif: boolean
}

/** 串联视频元素与自绘控制条，自动播放受限时静音续播并保留手动重试。 */
export function useVideoPlayer({ src, active, gif }: UseVideoPlayerOptions) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const scrubRef = useRef<number | null>(null)
  const loadIdRef = useRef(0)
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [buffered, setBuffered] = useState(0)
  const [muted, setMuted] = useState(gif)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [scrub, setScrub] = useState<number | null>(null)

  useEffect(() => {
    return () => {
      if (resolvedSrc?.startsWith('blob:')) {
        URL.revokeObjectURL(resolvedSrc)
      }
    }
  }, [resolvedSrc])

  useEffect(() => {
    loadIdRef.current += 1
    setResolvedSrc(null)
    setPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setBuffered(0)
    setMuted(gif)
    setLoading(true)
    setError(false)
    setScrub(null)
  }, [src, gif])

  useEffect(() => {
    if (!active || resolvedSrc) {
      return
    }
    const requestId = ++loadIdRef.current
    setLoading(true)
    setError(false)
    void fetchMediaVideo(src)
      .then((bytes) => {
        if (requestId !== loadIdRef.current) {
          return
        }
        if (!bytes.byteLength) {
          throw new Error('empty video payload')
        }
        const objectUrl = URL.createObjectURL(new Blob([bytes], { type: 'video/mp4' }))
        setError(false)
        setResolvedSrc(objectUrl)
      })
      .catch((reason) => {
        if (requestId !== loadIdRef.current) {
          return
        }
        console.error('[media] 宿主视频下载失败', src, reason)
        setLoading(false)
        setError(true)
      })
    return () => {
      loadIdRef.current += 1
    }
  }, [active, src, resolvedSrc, reloadKey])

  /** 尝试启动播放，若带声音自动播放被拒绝则静音续播。 */
  const play = useCallback(async () => {
    const video = videoRef.current
    if (!video) {
      return
    }
    try {
      await video.play()
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === 'NotAllowedError' && !video.muted) {
        video.muted = true
        setMuted(true)
        try {
          await video.play()
        } catch {
          return
        }
      }
    }
  }, [])

  useEffect(() => {
    const video = videoRef.current
    if (!video) {
      return
    }
    if (!active || !resolvedSrc) {
      video.pause()
      return
    }
    if (gif) {
      video.loop = true
      video.muted = true
      setMuted(true)
    }
    video.load()
    void play()
    return () => {
      video.pause()
    }
  }, [active, gif, play, resolvedSrc])

  useEffect(() => {
    /** 同步窗口全屏状态，保证全屏按钮图标与当前状态一致。 */
    function syncFullscreen() {
      setFullscreen(document.fullscreenElement === stageRef.current)
    }
    document.addEventListener('fullscreenchange', syncFullscreen)
    return () => document.removeEventListener('fullscreenchange', syncFullscreen)
  }, [])

  /** 切换播放与暂停，保留当前播放进度。 */
  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) {
      return
    }
    if (video.paused) {
      void play()
      return
    }
    video.pause()
  }, [play])

  /** 切换静音状态，恢复声音时补齐被系统降到零的音量。 */
  const toggleMute = useCallback(() => {
    const video = videoRef.current
    if (!video) {
      return
    }
    if (video.muted || video.volume === 0) {
      video.muted = false
      if (video.volume === 0) {
        video.volume = 1
      }
      return
    }
    video.muted = true
  }, [])

  /** 在全屏与窗口模式间切换，浏览器不支持元素全屏时回退到视频原生全屏。 */
  const toggleFullscreen = useCallback(async () => {
    const stage = stageRef.current
    if (!stage) {
      return
    }
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
        return
      }
      if (typeof stage.requestFullscreen === 'function') {
        await stage.requestFullscreen()
        return
      }
    } catch {}
    const video = videoRef.current as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | null
    video?.webkitEnterFullscreen?.()
  }, [])

  /** 拖拽开始时冻结时间轴，避免播放中的时间更新覆盖进度条。 */
  const beginScrub = useCallback(() => {
    const video = videoRef.current
    if (!video) {
      return
    }
    scrubRef.current = video.currentTime
    setScrub(video.currentTime)
  }, [])

  /** 拖动过程中只更新预览值，减少连续跳转造成的卡顿。 */
  const updateScrub = useCallback((value: number) => {
    scrubRef.current = value
    setScrub(value)
  }, [])

  /** 松手后提交目标进度，并恢复由视频事件同步时间轴。 */
  const commitScrub = useCallback(() => {
    const video = videoRef.current
    const value = scrubRef.current
    if (!video || value === null) {
      return
    }
    const target = Number.isFinite(value) ? value : 0
    video.currentTime = target
    setCurrentTime(target)
    scrubRef.current = null
    setScrub(null)
  }, [])

  /** 重新请求当前视频源，用于播放失败后的手动重试。 */
  const retry = useCallback(() => {
    loadIdRef.current += 1
    videoRef.current?.pause()
    setResolvedSrc(null)
    setPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setBuffered(0)
    setLoading(true)
    setError(false)
    setScrub(null)
    setReloadKey(value => value + 1)
  }, [])

  /** 同步视频元数据中的总时长。 */
  const handleDurationChange = useCallback(() => {
    const video = videoRef.current
    if (!video) {
      return
    }
    setDuration(Number.isFinite(video.duration) ? video.duration : 0)
  }, [])

  /** 标记进入播放态并关闭加载与错误提示。 */
  const handlePlay = useCallback(() => {
    setPlaying(true)
    setLoading(false)
    setError(false)
  }, [])

  /** 在暂停或播放结束时同步按钮状态。 */
  const handlePause = useCallback(() => {
    setPlaying(false)
  }, [])

  /** 在缓冲等待时显示加载态，避免画面停在旧帧。 */
  const handleWaiting = useCallback(() => {
    setLoading(true)
  }, [])

  /** 在视频可继续播放时关闭加载态。 */
  const handleCanPlay = useCallback(() => {
    setLoading(false)
    setError(false)
  }, [])

  /** 在非拖拽状态下同步当前播放时间。 */
  const handleTimeUpdate = useCallback(() => {
    const video = videoRef.current
    if (!video || scrubRef.current !== null) {
      return
    }
    setCurrentTime(video.currentTime)
  }, [])

  /** 记录当前缓冲进度，供进度条分段展示。 */
  const handleProgress = useCallback(() => {
    const video = videoRef.current
    if (!video || video.buffered.length === 0) {
      setBuffered(0)
      return
    }
    setBuffered(video.buffered.end(video.buffered.length - 1))
  }, [])

  /** 同步静音状态，保持按钮图标与视频真实状态一致。 */
  const handleVolumeChange = useCallback(() => {
    const video = videoRef.current
    if (!video) {
      return
    }
    setMuted(video.muted)
  }, [])

  /** 在视频资源加载失败时展示错误层，等待用户手动重试。 */
  const handleError = useCallback(() => {
    setPlaying(false)
    setLoading(false)
    setError(true)
  }, [])

  return {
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
    handlers: {
      onDurationChange: handleDurationChange,
      onLoadedMetadata: handleDurationChange,
      onPlay: handlePlay,
      onPause: handlePause,
      onEnded: handlePause,
      onWaiting: handleWaiting,
      onCanPlay: handleCanPlay,
      onTimeUpdate: handleTimeUpdate,
      onProgress: handleProgress,
      onVolumeChange: handleVolumeChange,
      onError: handleError,
    },
  }
}
