import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Loader2, Play } from 'lucide-react'
import {
  applyVideoAudioLevel,
  claimFeedVideoFocus,
  formatAudioSourceLabel,
  isIosDevice,
  isWebAudioAvailable,
  onOtherFeedVideoFocus,
  releaseFeedVideoFocus,
  reportVideoSoundActive,
  resumeVideoAudioGraph,
} from '../lib/mediaAudio'
import { withVideoPreviewFragment } from '../lib/nostr/content'
import { useLiveStore } from '../lib/store/useLiveStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import {
  addFullscreenChangeListener,
  getNextPlaybackSpeed,
  isDocumentFullscreen,
  toggleElementFullscreen,
} from '../lib/videoPlayerHelpers'
import { VideoControlBar } from './VideoControlBar'

interface FireWispVideoPlayerProps {
  src: string
  poster?: string
  sourceLabel?: string
  notePath?: string
  compact?: boolean
  autoPlay?: boolean
  disablePopOut?: boolean
  forceMuted?: boolean
  initialTimeSec?: number
  onPopOutComplete?: () => void
  onRequestFocus?: () => void
  onVideoElement?: (el: HTMLVideoElement | null) => void
  onMediaError?: () => void
  className?: string
  videoClassName?: string
}

/**
 * Unified Fire Wisp video player for feed/quote/lightbox MP4 & WebM videos:
 * - Shared dark/ember control bar with remembered volume, 200% boost & live VU meter
 * - Safe CORS auto-fallback (tries crossOrigin="anonymous" for Web Audio boost/VU, falls back transparently on opaque hosts)
 * - Global 1-audio-at-a-time coordination across feed videos and floating mini-players
 * - Pop-out floating mini-player with timestamp carry-over
 */
export function FireWispVideoPlayer({
  src,
  poster,
  sourceLabel,
  notePath,
  compact = false,
  autoPlay = false,
  disablePopOut = false,
  forceMuted = false,
  initialTimeSec,
  onPopOutComplete,
  onRequestFocus,
  onVideoElement,
  onMediaError,
  className = '',
  videoClassName = 'w-full max-h-[560px] object-contain bg-black',
}: FireWispVideoPlayerProps) {
  const playerId = useId()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [videoNode, setVideoNode] = useState<HTMLVideoElement | null>(null)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const mediaVolume = useSettingsStore((s) => s.mediaVolume)
  const mediaMuted = useSettingsStore((s) => s.mediaMuted)
  const setMediaVolume = useSettingsStore((s) => s.setMediaVolume)
  const setMediaMuted = useSettingsStore((s) => s.setMediaMuted)

  const [useCors, setUseCors] = useState(true)
  const [corsReady, setCorsReady] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [buffering, setBuffering] = useState(false)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [bufferedEnd, setBufferedEnd] = useState(0)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [isFullscreen, setIsFullscreen] = useState(false)

  const ios = useMemo(() => isIosDevice(), [])
  const initialSeekDoneRef = useRef(false)
  const webAudioCapable = isWebAudioAvailable() && useCors && corsReady
  const effectiveMuted = forceMuted || mediaMuted
  const audioLabel = useMemo(
    () => formatAudioSourceLabel(sourceLabel, undefined, src),
    [sourceLabel, src],
  )

  // Reset CORS & initial seek state if video URL changes
  useEffect(() => {
    initialSeekDoneRef.current = false
    setUseCors(true)
    setCorsReady(false)
    setPlaying(false)
    setCurrentTime(0)
    setDuration(0)
    setBufferedEnd(0)
  }, [src])

  // Sync remembered volume / boost / mute to the <video> immediately on mount and on every change
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    applyVideoAudioLevel(video, mediaVolume, effectiveMuted, webAudioCapable, playing && webAudioCapable)
    reportVideoSoundActive(video, playing && !effectiveMuted && mediaVolume > 0, audioLabel)
    return () => {
      reportVideoSoundActive(video, false)
    }
  }, [mediaVolume, effectiveMuted, webAudioCapable, playing, useCors, src, audioLabel])

  // Pause automatically if another feed video starts playing
  useEffect(() => {
    return onOtherFeedVideoFocus(playerId, () => {
      const v = videoRef.current
      if (v && !v.paused) v.pause()
    })
  }, [playerId])

  // Release focus cleanly on unmount so any floating mini-player can reclaim audio
  useEffect(() => {
    return () => {
      onVideoElement?.(null)
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
      const noneLeft = releaseFeedVideoFocus(playerId)
      if (noneLeft) {
        const live = useLiveStore.getState()
        if (live.miniPlayers.length > 0 && !live.mainPlayerActive && !live.activeInlineStreamKey) {
          live.restoreMiniAudio()
        }
      }
    }
  }, [playerId])

  // Track fullscreen changes
  useEffect(() => {
    const onFs = () => {
      setIsFullscreen(isDocumentFullscreen(containerRef.current))
    }
    return addFullscreenChangeListener(onFs)
  }, [])

  const bumpControlsVisibility = () => {
    setControlsVisible(true)
    if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    hideTimerRef.current = setTimeout(() => {
      hideTimerRef.current = null
      if (videoRef.current && !videoRef.current.paused) {
        setControlsVisible(false)
      }
    }, 2600)
  }

  const togglePlay = () => {
    const v = videoRef.current
    if (!v) return
    bumpControlsVisibility()
    if (v.paused) {
      resumeVideoAudioGraph(v)
      onRequestFocus?.()
      void v.play().catch(() => {})
    } else {
      v.pause()
    }
  }

  const toggleFullscreen = () => {
    toggleElementFullscreen(containerRef.current, videoRef.current)
  }

  const handleVolumeChange = (nextVol: number) => {
    setMediaVolume(nextVol)
    if (nextVol > 0) {
      if (mediaMuted) setMediaMuted(false)
      onRequestFocus?.()
    }
    if (nextVol === 0 && !mediaMuted) setMediaMuted(true)
    if (videoRef.current) resumeVideoAudioGraph(videoRef.current)
    bumpControlsVisibility()
  }

  const handleToggleMute = () => {
    if (forceMuted && !mediaMuted) {
      onRequestFocus?.()
      if (videoRef.current) resumeVideoAudioGraph(videoRef.current)
      bumpControlsVisibility()
      return
    }
    const nextMuted = !mediaMuted
    setMediaMuted(nextMuted)
    if (!nextMuted) {
      if (mediaVolume <= 0) setMediaVolume(0.85)
      onRequestFocus?.()
    }
    if (videoRef.current) resumeVideoAudioGraph(videoRef.current)
    bumpControlsVisibility()
  }

  const handlePopOut = () => {
    const v = videoRef.current
    const startSec = v && Number.isFinite(v.currentTime) ? v.currentTime : currentTime
    if (v && !v.paused) v.pause()
    if (isDocumentFullscreen(containerRef.current)) {
      void document.exitFullscreen().catch(() => {})
    }
    const label = sourceLabel || 'Note video'
    useLiveStore.getState().openMiniPlayer({
      aTag: `note-video:${src}`,
      naddr: '',
      streamUrl: src,
      posterUrl: poster,
      title: label,
      hostName: '',
      isLive: false,
      kind: 'video',
      initialTimeSec: startSec > 0.5 ? startSec : undefined,
      notePath,
    })
    onPopOutComplete?.()
  }

  const handleCycleSpeed = () => {
    const next = getNextPlaybackSpeed(playbackRate)
    setPlaybackRate(next)
    if (videoRef.current) videoRef.current.playbackRate = next
    bumpControlsVisibility()
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement | null
    if (target?.tagName === 'INPUT') return
    if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
      e.preventDefault()
      togglePlay()
    } else if (e.key === 'm' || e.key === 'M') {
      e.preventDefault()
      handleToggleMute()
    } else if (e.key === 'f' || e.key === 'F') {
      e.preventDefault()
      toggleFullscreen()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      handleVolumeChange(Math.min(webAudioCapable ? 2 : 1, (mediaMuted ? 0 : mediaVolume) + 0.1))
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      handleVolumeChange(Math.max(0, (mediaMuted ? 0 : mediaVolume) - 0.1))
    } else if (e.key === 'ArrowRight' && videoRef.current) {
      e.preventDefault()
      videoRef.current.currentTime = Math.min(duration || Infinity, videoRef.current.currentTime + 5)
      bumpControlsVisibility()
    } else if (e.key === 'ArrowLeft' && videoRef.current) {
      e.preventDefault()
      videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 5)
      bumpControlsVisibility()
    }
  }

  const videoSrc = poster || autoPlay ? src : withVideoPreviewFragment(src)

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onClick={(e) => e.stopPropagation()}
      onMouseMove={bumpControlsVisibility}
      onMouseLeave={() => {
        if (playing) setControlsVisible(false)
      }}
      className={`fw-fs-host relative z-[6] w-full overflow-hidden bg-black group/fwvid focus:outline-none ${
        isFullscreen ? 'h-full flex items-center justify-center' : className
      }`}
    >
      <video
        key={`${src}:${useCors ? 'cors' : 'nocors'}`}
        ref={(el) => {
          videoRef.current = el
          setVideoNode((prev) => (prev === el ? prev : el))
          onVideoElement?.(el)
        }}
        src={videoSrc}
        poster={poster}
        crossOrigin={useCors ? 'anonymous' : undefined}
        autoPlay={autoPlay}
        playsInline
        muted={effectiveMuted}
        preload="metadata"
        onClick={() => {
          const isTouch =
            typeof window !== 'undefined' &&
            window.matchMedia?.('(pointer: coarse)').matches
          if (isTouch && playing && !controlsVisible) {
            bumpControlsVisibility()
            return
          }
          togglePlay()
        }}
        onDoubleClick={toggleFullscreen}
        onLoadedMetadata={(e) => {
          const v = e.currentTarget
          if (useCors) setCorsReady(true)
          setDuration(Number.isFinite(v.duration) ? v.duration : 0)
          if (
            !initialSeekDoneRef.current &&
            typeof initialTimeSec === 'number' &&
            initialTimeSec > 0 &&
            (!Number.isFinite(v.duration) || initialTimeSec < v.duration)
          ) {
            initialSeekDoneRef.current = true
            try {
              v.currentTime = initialTimeSec
              setCurrentTime(initialTimeSec)
            } catch {
              // ignore seek error before playable range
            }
          }
          applyVideoAudioLevel(v, mediaVolume, effectiveMuted, useCors && isWebAudioAvailable(), false)
        }}
        onError={() => {
          // If crossOrigin="anonymous" failed on an opaque server without CORS headers, fall back transparently
          if (useCors && !corsReady) {
            setUseCors(false)
          } else {
            onMediaError?.()
          }
        }}
        onPlay={() => {
          setPlaying(true)
          setBuffering(false)
          claimFeedVideoFocus(playerId)
          // Auto-mute floating live mini-player so strictly 1 audio plays at a time
          const live = useLiveStore.getState()
          if (live.miniPlayers.length > 0 && live.audioOwner !== 'main') {
            live.setAudioOwner('main')
          }
          bumpControlsVisibility()
        }}
        onPause={() => {
          setPlaying(false)
          setControlsVisible(true)
          const noneLeft = releaseFeedVideoFocus(playerId)
          if (noneLeft) {
            const live = useLiveStore.getState()
            if (live.miniPlayers.length > 0 && !live.mainPlayerActive && !live.activeInlineStreamKey) {
              live.restoreMiniAudio()
            }
          }
        }}
        onEnded={() => {
          setPlaying(false)
          setControlsVisible(true)
          const noneLeft = releaseFeedVideoFocus(playerId)
          if (noneLeft) {
            const live = useLiveStore.getState()
            if (live.miniPlayers.length > 0 && !live.mainPlayerActive && !live.activeInlineStreamKey) {
              live.restoreMiniAudio()
            }
          }
        }}
        onWaiting={() => setBuffering(true)}
        onPlaying={() => setBuffering(false)}
        onTimeUpdate={(e) => {
          const v = e.currentTarget
          setCurrentTime(v.currentTime)
          if (v.buffered.length > 0) {
            setBufferedEnd(v.buffered.end(v.buffered.length - 1))
          }
        }}
        className={`block cursor-pointer ${
          isFullscreen ? 'w-full h-full object-contain bg-black' : videoClassName
        }`}
      />

      {/* Centre overlay (owner 2026-12-21 rev2): big orange Play when paused + the same round-circle
          Full / Mini pair as the live player and feed cards (shown while the controls are visible).
          pointer-events-none backdrop so right-click Save video as still reaches the <video>. */}
      {controlsVisible && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-black/15 pointer-events-none z-20">
          {!playing && !buffering && (
            <button
              type="button"
              onClick={togglePlay}
              aria-label="Play video"
              className={`${
                compact ? 'w-11 h-11' : 'w-14 h-14'
              } pointer-events-auto cursor-pointer rounded-full bg-[#e8590c]/92 hover:bg-[#e8590c] hover:scale-105 text-white shadow-2xl flex items-center justify-center transition`}
            >
              <Play className={`${compact ? 'w-5 h-5' : 'w-6 h-6'} fill-white ml-0.5`} />
            </button>
          )}
          <div data-testid="video-center-actions" className="flex items-center gap-2 pointer-events-none">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                toggleFullscreen()
              }}
              title={isFullscreen ? 'Back to docked view' : 'Fullscreen'}
              aria-label={isFullscreen ? 'Dock (exit fullscreen)' : 'Fullscreen'}
              className={`${
                compact ? 'w-9 h-9' : 'w-11 h-11'
              } pointer-events-auto rounded-full bg-yellow-400 hover:bg-yellow-300 text-black flex flex-col items-center justify-center gap-[1px] border border-yellow-200/70 shadow-lg transition hover:scale-105 cursor-pointer`}
            >
              <Play className={`${compact ? 'w-3 h-3' : 'w-4 h-4'} fill-black ml-0.5`} />
              <span className="text-[8.5px] font-extrabold leading-none tracking-tight">
                {isFullscreen ? 'Dock' : 'Full'}
              </span>
            </button>
            {!disablePopOut && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  if (isFullscreen) toggleFullscreen()
                  handlePopOut()
                }}
                title="Open in Mini-player"
                aria-label="Open in mini-player"
                className={`${
                  compact ? 'w-8 h-8' : 'w-9 h-9'
                } pointer-events-auto rounded-full bg-red-600/90 hover:bg-red-500 text-white border border-red-300/50 flex flex-col items-center justify-center gap-[1px] shadow-lg transition hover:scale-105 cursor-pointer`}
              >
                <Play className={`${compact ? 'w-2.5 h-2.5' : 'w-3 h-3'} fill-white ml-0.5`} />
                <span className="text-[8px] font-bold leading-none tracking-tight">Mini</span>
              </button>
            )}
          </div>
        </div>
      )}

      {buffering && (
        <div className="absolute inset-0 flex items-center justify-center bg-black/35 pointer-events-none z-10">
          <Loader2 className="w-7 h-7 animate-spin text-[#e8590c]" />
        </div>
      )}

      <VideoControlBar
        videoEl={videoNode}
        playing={playing}
        isLive={false}
        compact={compact}
        visible={controlsVisible}
        volume={mediaVolume}
        muted={effectiveMuted}
        canBoost={webAudioCapable}
        vuEnabled={webAudioCapable || !ios}
        hideVolumeSlider={ios && !webAudioCapable}
        currentTime={currentTime}
        duration={duration}
        bufferedEnd={bufferedEnd}
        playbackRate={playbackRate}
        isFullscreen={isFullscreen}
        onTogglePlay={togglePlay}
        onToggleMute={handleToggleMute}
        onVolumeChange={handleVolumeChange}
        onSeek={(sec) => {
          if (videoRef.current) {
            videoRef.current.currentTime = sec
            setCurrentTime(sec)
          }
        }}
        onCycleSpeed={handleCycleSpeed}
        onPopOut={disablePopOut ? undefined : handlePopOut}
        onToggleFullscreen={toggleFullscreen}
        onInteract={bumpControlsVisibility}
      />
    </div>
  )
}
