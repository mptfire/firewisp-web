import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Headphones, Loader2, Maximize, Play, Radio, Shield } from 'lucide-react'
import type Hls from 'hls.js'
import {
  applyVideoAudioLevel,
  claimFeedVideoFocus,
  formatAudioSourceLabel,
  formatBitrate,
  isIosDevice,
  isWebAudioAvailable,
  reportVideoSoundActive,
  resumeVideoAudioGraph,
  selectDataSaverMaxLevel,
  selectLowestBitrateLevel,
  unlockSharedAudioContext,
} from '../lib/mediaAudio'
import { createSafeHlsConfig } from '../lib/nostr/hlsSafe'
import { isWhepStreamUrl } from '../lib/nostr/nip53'
import { connectWhepStream, type WhepSession } from '../lib/nostr/whepClient'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import {
  addFullscreenChangeListener,
  exitVideoPiPIfActive,
  getNextPlaybackSpeed,
  isDocumentFullscreen,
  toggleElementFullscreen,
} from '../lib/videoPlayerHelpers'
import { VideoControlBar, type HlsQualityOption } from './VideoControlBar'

interface HlsVideoPlayerProps {
  streamUrl: string
  whepUrl?: string
  posterUrl?: string
  title?: string
  sourceLabel?: string
  isLive?: boolean
  autoStart?: boolean
  compact?: boolean
  /** Expand to fill parent height (e.g. when hosted inside a fullscreen mini-player). */
  fillContainer?: boolean
  forceMuted?: boolean
  onPopOut?: () => void
  onPlaybackStart?: () => void
  onPlaybackReady?: () => void
  onRequestFocus?: () => void
  onVideoElement?: (el: HTMLVideoElement | null) => void
  onStreamOffline?: () => void
  /** Custom centre overlay actions (e.g. floating mini player: Full stream & chat / Mini player docked). */
  centerOverlay?: ReactNode
}

export function HlsVideoPlayer({
  streamUrl,
  whepUrl,
  posterUrl,
  title,
  sourceLabel,
  isLive = true,
  autoStart = false,
  compact = false,
  fillContainer = false,
  forceMuted,
  onPopOut,
  onPlaybackStart,
  onPlaybackReady,
  onRequestFocus,
  onVideoElement,
  onStreamOffline,
  centerOverlay,
}: HlsVideoPlayerProps) {
  const containerRef = useRef<HTMLDivElement | null>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [videoNode, setVideoNode] = useState<HTMLVideoElement | null>(null)
  const hlsRef = useRef<Hls | null>(null)
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const isLiveRef = useRef(isLive)
  const forceMutedRef = useRef(forceMuted)
  const onStreamOfflineRef = useRef(onStreamOffline)
  const onPlaybackStartRef = useRef(onPlaybackStart)
  const onPlaybackReadyRef = useRef(onPlaybackReady)
  const onRequestFocusRef = useRef(onRequestFocus)
  isLiveRef.current = isLive
  forceMutedRef.current = forceMuted
  onStreamOfflineRef.current = onStreamOffline
  onPlaybackStartRef.current = onPlaybackStart
  onPlaybackReadyRef.current = onPlaybackReady
  onRequestFocusRef.current = onRequestFocus

  const mediaVolume = useSettingsStore((s) => s.mediaVolume)
  const mediaMuted = useSettingsStore((s) => s.mediaMuted)
  const mobileDataSaving = useSettingsStore((s) => s.mobileDataSaving)
  const setMediaVolume = useSettingsStore((s) => s.setMediaVolume)
  const setMediaMuted = useSettingsStore((s) => s.setMediaMuted)

  const safeStreamUrl = useMemo(() => sanitizePublicHttpsUrl(streamUrl), [streamUrl])
  const safeWhepUrl = useMemo(
    () =>
      sanitizePublicHttpsUrl(whepUrl) ||
      (safeStreamUrl && isWhepStreamUrl(safeStreamUrl) ? safeStreamUrl : null),
    [whepUrl, safeStreamUrl],
  )
  const safePosterUrl = useMemo(() => sanitizePublicHttpsUrl(posterUrl) || undefined, [posterUrl])

  const [started, setStarted] = useState(autoStart)
  const [retryNonce, setRetryNonce] = useState(0)
  const [buffering, setBuffering] = useState(false)
  const [playing, setPlaying] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [controlsVisible, setControlsVisible] = useState(true)
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [currentTime, setCurrentTime] = useState(0)
  const [duration, setDuration] = useState(0)
  const [bufferedEnd, setBufferedEnd] = useState(0)
  const [behindLiveSec, setBehindLiveSec] = useState(0)
  const [playbackRate, setPlaybackRate] = useState(1)
  const [isMseStream, setIsMseStream] = useState(false)
  const [nativeCorsOk, setNativeCorsOk] = useState(false)
  const [transportMode, setTransportMode] = useState<'whep' | 'hls' | 'native' | null>(null)
  const [qualityLevels, setQualityLevels] = useState<HlsQualityOption[]>([])
  const [selectedQuality, setSelectedQuality] = useState(-1)
  const [activeQualityHeight, setActiveQualityHeight] = useState<number | undefined>(undefined)
  const [activeQualityBitrate, setActiveQualityBitrate] = useState<number | undefined>(undefined)
  const [audioOnly, setAudioOnly] = useState(false)
  const [tabHidden, setTabHidden] = useState(() =>
    typeof document !== 'undefined' ? document.hidden : false,
  )

  const ios = useMemo(() => isIosDevice(), [])
  const effectiveMuted = forceMuted === true ? true : mediaMuted
  // Never attach Web Audio on iOS Safari (WebKit MediaElementSource outputs silence on native/MMS HLS)
  const webAudioCapable = isWebAudioAvailable() && !ios && (isMseStream || nativeCorsOk)

  const streamHost = useMemo(() => {
    const target = safeStreamUrl || safeWhepUrl
    if (!target) return 'external stream'
    try {
      return new URL(target).hostname
    } catch {
      return 'external stream'
    }
  }, [safeStreamUrl, safeWhepUrl])

  useEffect(() => {
    if (autoStart) setStarted(true)
  }, [autoStart])

  useEffect(() => {
    setError(null)
    setBuffering(false)
    setTransportMode(null)
    setQualityLevels([])
    setSelectedQuality(-1)
    setActiveQualityHeight(undefined)
    setActiveQualityBitrate(undefined)
    setAudioOnly(false)
  }, [safeStreamUrl, safeWhepUrl])

  useEffect(() => {
    const onFs = () => {
      setIsFullscreen(isDocumentFullscreen(containerRef.current))
    }
    const onVis = () => {
      setTabHidden(document.hidden)
    }
    const unsubFs = addFullscreenChangeListener(onFs)
    document.addEventListener('visibilitychange', onVis)
    return () => {
      unsubFs()
      document.removeEventListener('visibilitychange', onVis)
      if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
    }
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

  useEffect(() => {
    if (!started) return
    onPlaybackStartRef.current?.()
    const video = videoRef.current
    if (!video) return
    if (!safeStreamUrl && !safeWhepUrl) {
      setError('Stream URL is invalid or blocked for security.')
      setBuffering(false)
      return
    }

    let destroyed = false
    let hlsInstance: Hls | null = null
    let whepSession: WhepSession | null = null
    let stallTimer: ReturnType<typeof setInterval> | null = null
    let mediaRecoveryAttempts = 0
    let networkRecoveryAttempts = 0
    let nativeCanPlay: (() => void) | null = null
    let nativeErr: (() => void) | null = null

    const st = useSettingsStore.getState()
    const startMuted = forceMutedRef.current === true ? true : st.mediaMuted
    video.muted = startMuted
    video.volume = Math.min(1, st.mediaVolume)
    setError(null)
    setBuffering(true)
    setTransportMode(null)
    setIsMseStream(false)
    setNativeCorsOk(false)

    const destroyHls = () => {
      if (stallTimer) {
        clearInterval(stallTimer)
        stallTimer = null
      }
      if (hlsInstance) {
        hlsInstance.destroy()
        hlsInstance = null
      }
      hlsRef.current = null
    }

    const fallbackStreamUrl =
      safeStreamUrl && safeStreamUrl !== safeWhepUrl ? safeStreamUrl : null
    const isHls = Boolean(
      fallbackStreamUrl &&
        (/\.m3u8(\?.*)?$/i.test(fallbackStreamUrl) || fallbackStreamUrl.includes('/hls/')),
    )

    const attachNativePlayback = () => {
      if (!fallbackStreamUrl) {
        setError('Unable to play this live stream.')
        setBuffering(false)
        return
      }
      // Safari native HLS (when MSE/ManagedMediaSource isn't supported) or direct MP4/WebM recording.
      // On iOS Safari, setting crossOrigin="anonymous" breaks native AVPlayer fMP4 HLS streams (e.g. streamstr.net),
      // and we already skip Web Audio on iOS anyway — so skip crossOrigin cleanly on iOS!
      let triedWithoutCors = ios
      if (ios) {
        video.removeAttribute('crossorigin')
      } else {
        video.crossOrigin = 'anonymous'
      }
      setTransportMode('native')
      video.src = fallbackStreamUrl
      nativeCanPlay = () => {
        if (!destroyed) {
          setNativeCorsOk(!triedWithoutCors)
          setBuffering(false)
          onPlaybackReadyRef.current?.()
          void video.play().catch(() => {})
        }
      }
      nativeErr = () => {
        if (destroyed) return
        if (!triedWithoutCors) {
          triedWithoutCors = true
          setNativeCorsOk(false)
          video.removeAttribute('crossorigin')
          video.src = fallbackStreamUrl
          video.load()
          return
        }
        const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false
        setError(
          isLiveRef.current && onStreamOfflineRef.current
            ? 'Stream could not be loaded — it may be offline. Hidden from Live Now; click Retry to reconnect.'
            : 'Stream could not be loaded. It may be offline.',
        )
        setBuffering(false)
        if (isLiveRef.current && isOnline) {
          onStreamOfflineRef.current?.()
        }
      }
      video.addEventListener('canplay', nativeCanPlay)
      video.addEventListener('error', nativeErr)
    }

    const attachHlsOrNative = async () => {
      if (destroyed) return
      if (isHls && fallbackStreamUrl) {
        try {
          // ALWAYS prefer hls.js whenever MSE / ManagedMediaSource is supported!
          // Modern Chromium/Chrome reports canPlayType('application/vnd.apple.mpegurl') === 'maybe'
          // and sends Range: bytes=... requests that trigger 206 ERR_CONTENT_LENGTH_MISMATCH on servers like streamstr.net.
          const { default: HlsCtor } = await import('hls.js')
          if (destroyed) return
          if (!HlsCtor.isSupported()) {
            if (video.canPlayType('application/vnd.apple.mpegurl')) {
              attachNativePlayback()
              return
            }
            setError('Your browser does not support HLS live playback.')
            setBuffering(false)
            return
          }
          const dataSaving = useSettingsStore.getState().mobileDataSaving
          const hls = new HlsCtor(
            createSafeHlsConfig(HlsCtor, {
              lowLatencyMode: true,
              capLevelToPlayerSize: true,
              startLevel: dataSaving ? 0 : -1,
              maxBufferLength: dataSaving ? 12 : 30,
              maxMaxBufferLength: dataSaving ? 24 : 60,
              backBufferLength: dataSaving ? 10 : 30,
            }),
          )
          hlsInstance = hls
          hlsRef.current = hls
          setTransportMode('hls')
          setIsMseStream(true)
          hls.loadSource(fallbackStreamUrl)
          hls.attachMedia(video)

          // Live-stall watchdog: recover muted/background/active streams if playhead freezes for >= 18s
          let lastObservedTime = -1
          let frozenElapsedMs = 0
          let stallRecoveryCount = 0
          stallTimer = setInterval(() => {
            if (destroyed || !hlsInstance || !isLiveRef.current || video.paused || video.ended) {
              frozenElapsedMs = 0
              lastObservedTime = video.currentTime
              return
            }
            const cur = video.currentTime
            if (lastObservedTime >= 0 && Math.abs(cur - lastObservedTime) < 0.05) {
              frozenElapsedMs += 6000
              if (frozenElapsedMs >= 18_000 && stallRecoveryCount < 2) {
                stallRecoveryCount += 1
                frozenElapsedMs = 0
                hlsInstance.startLoad()
              }
            } else {
              lastObservedTime = cur
              frozenElapsedMs = 0
            }
          }, 6000)

          const syncLevels = () => {
            if (destroyed) return
            const opts: HlsQualityOption[] = hls.levels
              .map((lvl, index) => ({
                index,
                height: lvl.height || 0,
                bitrate: lvl.bitrate || 0,
                label: lvl.height ? `${lvl.height}p` : `Stream ${index + 1}`,
              }))
              .sort((a, b) => (b.height || b.bitrate) - (a.height || a.bitrate))
            setQualityLevels(opts)
            if (hls.levels.length === 1) {
              setActiveQualityHeight(hls.levels[0].height || undefined)
              setActiveQualityBitrate(hls.levels[0].bitrate || undefined)
            }
          }

          hls.on(HlsCtor.Events.MANIFEST_PARSED, () => {
            if (destroyed) return
            syncLevels()
            setBuffering(false)
            onPlaybackReadyRef.current?.()
            void video.play().catch(() => {})
          })

          hls.on(HlsCtor.Events.LEVEL_SWITCHED, (_evt, data) => {
            if (destroyed) return
            const lvl = hls.levels[data.level]
            if (lvl) {
              setActiveQualityHeight(lvl.height || undefined)
              setActiveQualityBitrate(lvl.bitrate || undefined)
            }
          })

          hls.on(HlsCtor.Events.ERROR, (_evt, data) => {
            if (destroyed || !data.fatal) return

            const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false
            const notifyOffline = () => {
              if (isLiveRef.current && isOnline) {
                onStreamOfflineRef.current?.()
              }
            }

            if (data.type === HlsCtor.ErrorTypes.MEDIA_ERROR && mediaRecoveryAttempts < 2) {
              mediaRecoveryAttempts++
              if (mediaRecoveryAttempts === 2) hls.swapAudioCodec()
              hls.recoverMediaError()
              return
            }

            if (data.type === HlsCtor.ErrorTypes.NETWORK_ERROR) {
              const statusCode = data.response?.code
              const definitiveOffline = statusCode === 404 || statusCode === 410
              if (!definitiveOffline && networkRecoveryAttempts < 2) {
                networkRecoveryAttempts++
                if (networkRecoveryAttempts === 1) {
                  hls.startLoad()
                } else {
                  // Reload master manifest on 2nd recovery so short-lived session tokens (e.g. streamstr ?vt=) refresh
                  hls.loadSource(fallbackStreamUrl)
                }
                return
              }
              destroyHls()
              const detailHint = `${data.details}${statusCode ? ` · HTTP ${statusCode}` : ''}`
              setError(
                isLiveRef.current && onStreamOfflineRef.current
                  ? `Stream could not be loaded (${detailHint}) — it may be offline. Hidden from Live Now; click Retry to reconnect.`
                  : `Stream appears offline or unreachable (${detailHint}). Click Retry to reconnect.`,
              )
              setBuffering(false)
              notifyOffline()
              return
            }

            destroyHls()
            setError(
              isLiveRef.current && onStreamOfflineRef.current
                ? 'Stream could not be played — it may be offline. Hidden from Live Now; click Retry to try again.'
                : 'Unable to play this live stream.',
            )
            setBuffering(false)
            notifyOffline()
          })
        } catch (err) {
          if (!destroyed) {
            destroyHls()
            setError(err instanceof Error ? err.message : 'Failed to initialize HLS player')
            setBuffering(false)
          }
        }
      } else {
        attachNativePlayback()
      }
    }

    void (async () => {
      if (safeWhepUrl && isLiveRef.current) {
        try {
          whepSession = await connectWhepStream(safeWhepUrl, video, {
            onDisconnected: () => {
              if (destroyed) return
              const activeSession = whepSession
              whepSession = null
              if (activeSession) void activeSession.close()
              if (fallbackStreamUrl) {
                setBuffering(true)
                void attachHlsOrNative()
              } else {
                const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false
                setError('Low-latency WebRTC stream disconnected. Click Retry to reconnect.')
                setBuffering(false)
                if (isLiveRef.current && isOnline) {
                  onStreamOfflineRef.current?.()
                }
              }
            },
          })
          if (destroyed) {
            await whepSession.close()
            whepSession = null
            return
          }
          setTransportMode('whep')
          setBuffering(false)
          onPlaybackReadyRef.current?.()
          void video.play().catch(() => {})
          return
        } catch {
          if (destroyed) return
          whepSession = null
          if (fallbackStreamUrl) {
            await attachHlsOrNative()
            return
          }
          const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false
          setError(
            isLiveRef.current && onStreamOfflineRef.current
              ? 'WebRTC stream could not be connected — it may be offline. Click Retry to reconnect.'
              : 'WebRTC stream could not be connected.',
          )
          setBuffering(false)
          if (isLiveRef.current && isOnline) {
            onStreamOfflineRef.current?.()
          }
          return
        }
      }

      await attachHlsOrNative()
    })()

    return () => {
      destroyed = true
      if (whepSession) {
        void whepSession.close()
        whepSession = null
      }
      destroyHls()
      if (nativeCanPlay) video.removeEventListener('canplay', nativeCanPlay)
      if (nativeErr) video.removeEventListener('error', nativeErr)
      exitVideoPiPIfActive(video)
      video.pause()
      video.srcObject = null
      video.removeAttribute('src')
      video.load()
    }
  }, [started, safeStreamUrl, safeWhepUrl, retryNonce])

  // Dynamically adapt HLS ABR ceiling for Mobile Data Saving, Audio-Only, muted Watch With/Mini-player, and hidden tabs
  useEffect(() => {
    const hls = hlsRef.current
    if (!hls || !started || hls.levels.length <= 1) return

    if (audioOnly) {
      const lowest = selectLowestBitrateLevel(hls.levels)
      hls.autoLevelCapping = lowest
      hls.nextLevel = lowest
      return
    }

    // Manual quality lock takes precedence unless tab is hidden or stream is force-muted behind another stream
    if (tabHidden || forceMuted === true) {
      const lowest = selectLowestBitrateLevel(hls.levels)
      hls.autoLevelCapping = lowest
      if (selectedQuality === -1) hls.nextLevel = lowest
      return
    }

    if (selectedQuality >= 0) {
      hls.autoLevelCapping = -1
      hls.nextLevel = selectedQuality
      return
    }

    if (mobileDataSaving) {
      const cap = selectDataSaverMaxLevel(hls.levels)
      hls.autoLevelCapping = cap
      if (hls.currentLevel > cap && cap >= 0) {
        hls.nextLevel = cap
      }
    } else {
      hls.autoLevelCapping = -1
      hls.nextLevel = -1
    }
  }, [started, qualityLevels.length, mobileDataSaving, audioOnly, tabHidden, forceMuted, selectedQuality])

  const prevForceMutedRef = useRef(forceMuted)

  // Continuously apply global volume/boost/mute + forceMuted audio focus rules
  useEffect(() => {
    const video = videoRef.current
    const wasForceMuted = prevForceMutedRef.current
    prevForceMutedRef.current = forceMuted
    if (!video || !started) return
    applyVideoAudioLevel(
      video,
      mediaVolume,
      effectiveMuted,
      webAudioCapable,
      playing && webAudioCapable,
    )
    if (wasForceMuted === true && forceMuted === false && video.paused && !error) {
      void video.play().catch(() => {})
    }
  }, [started, mediaVolume, effectiveMuted, webAudioCapable, playing, forceMuted, error])

  // Notify global sidebar graphic equalizer whenever this player starts/stops outputting sound
  const audioLabel = useMemo(
    () => formatAudioSourceLabel(sourceLabel || title, undefined, safeStreamUrl || streamUrl),
    [sourceLabel, title, safeStreamUrl, streamUrl],
  )
  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    const audible = started && playing && !effectiveMuted && mediaVolume > 0 && !error
    reportVideoSoundActive(video, audible, audioLabel)
    return () => {
      reportVideoSoundActive(video, false)
    }
  }, [started, playing, effectiveMuted, mediaVolume, error, audioLabel])

  useEffect(() => {
    onVideoElement?.(started ? videoRef.current : null)
    return () => onVideoElement?.(null)
  }, [started, onVideoElement])

  const handleTogglePlay = () => {
    const v = videoRef.current
    if (!v) return
    bumpControlsVisibility()
    if (v.paused) {
      resumeVideoAudioGraph(v)
      void v.play().catch(() => {})
    } else {
      v.pause()
    }
  }

  const handleToggleMute = () => {
    if (forceMuted === true && onRequestFocusRef.current) {
      onRequestFocusRef.current()
      if (mediaMuted) setMediaMuted(false)
      if (mediaVolume <= 0) setMediaVolume(0.85)
    } else {
      const next = !mediaMuted
      setMediaMuted(next)
      if (!next && mediaVolume <= 0) setMediaVolume(0.85)
    }
    if (videoRef.current) resumeVideoAudioGraph(videoRef.current)
    bumpControlsVisibility()
  }

  const handleVolumeChange = (nextVol: number) => {
    if (forceMuted === true && nextVol > 0 && onRequestFocusRef.current) {
      onRequestFocusRef.current()
    }
    setMediaVolume(nextVol)
    if (nextVol > 0 && mediaMuted) setMediaMuted(false)
    if (nextVol === 0 && !mediaMuted) setMediaMuted(true)
    if (videoRef.current) resumeVideoAudioGraph(videoRef.current)
    bumpControlsVisibility()
  }

  const handleJumpToLive = () => {
    const v = videoRef.current
    if (!v) return
    const hls = hlsRef.current
    if (hls && typeof hls.liveSyncPosition === 'number' && Number.isFinite(hls.liveSyncPosition)) {
      v.currentTime = hls.liveSyncPosition
    } else if (v.seekable.length > 0) {
      v.currentTime = Math.max(0, v.seekable.end(v.seekable.length - 1) - 1)
    }
    if (v.paused) void v.play().catch(() => {})
    setBehindLiveSec(0)
    bumpControlsVisibility()
  }

  const handleSelectQuality = (levelIndex: number) => {
    setAudioOnly(false)
    setSelectedQuality(levelIndex)
    const hls = hlsRef.current
    if (hls) {
      hls.nextLevel = levelIndex
    }
    bumpControlsVisibility()
  }

  const handleToggleAudioOnly = () => {
    setAudioOnly((prev) => !prev)
    bumpControlsVisibility()
  }

  const handleCycleSpeed = () => {
    const next = getNextPlaybackSpeed(playbackRate)
    setPlaybackRate(next)
    if (videoRef.current) videoRef.current.playbackRate = next
    bumpControlsVisibility()
  }

  const handleToggleFullscreen = () => {
    toggleElementFullscreen(containerRef.current, videoRef.current)
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!started || error) return
    const target = e.target as HTMLElement | null
    if (target?.tagName === 'INPUT') return
    if (e.key === ' ' || e.key === 'k' || e.key === 'K') {
      e.preventDefault()
      handleTogglePlay()
    } else if (e.key === 'm' || e.key === 'M') {
      e.preventDefault()
      handleToggleMute()
    } else if (e.key === 'f' || e.key === 'F') {
      e.preventDefault()
      handleToggleFullscreen()
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      handleVolumeChange(Math.min(webAudioCapable ? 2 : 1, (effectiveMuted ? 0 : mediaVolume) + 0.1))
    } else if (e.key === 'ArrowDown') {
      e.preventDefault()
      handleVolumeChange(Math.max(0, (effectiveMuted ? 0 : mediaVolume) - 0.1))
    } else if (!isLive && e.key === 'ArrowRight' && videoRef.current) {
      e.preventDefault()
      videoRef.current.currentTime = Math.min(duration || Infinity, videoRef.current.currentTime + 5)
      bumpControlsVisibility()
    } else if (!isLive && e.key === 'ArrowLeft' && videoRef.current) {
      e.preventDefault()
      videoRef.current.currentTime = Math.max(0, videoRef.current.currentTime - 5)
      bumpControlsVisibility()
    }
  }

  return (
    <div
      ref={containerRef}
      tabIndex={0}
      onKeyDown={handleKeyDown}
      onMouseMove={() => {
        if (started) bumpControlsVisibility()
      }}
      onMouseLeave={() => {
        if (playing) setControlsVisible(false)
      }}
      className={`fw-fs-host relative z-[6] w-full bg-black overflow-hidden group/player focus:outline-none ${
        isFullscreen || fillContainer
          ? 'h-full'
          : `aspect-video ${compact ? '' : 'rounded-xl border border-[#232530]'}`
      }`}
    >
      {!started ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center">
          {safePosterUrl && (
            <img
              src={safePosterUrl}
              alt={title || 'Live stream preview'}
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover opacity-45"
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/45 to-black/30" />

          <div className="relative z-10 flex flex-col items-center gap-3 max-w-md">
            <button
              type="button"
              onClick={() => {
                unlockSharedAudioContext()
                setStarted(true)
              }}
              className="w-16 h-16 rounded-full bg-[#e8590c] hover:bg-[#d9480f] text-white shadow-2xl shadow-black/60 flex items-center justify-center transition hover:scale-105 cursor-pointer"
              aria-label="Play live stream"
            >
              <Play className="w-7 h-7 fill-white ml-0.5" />
            </button>
            <div className="space-y-1">
              <div className="text-sm font-semibold text-white flex items-center justify-center gap-1.5">
                {isLive && <Radio className="w-3.5 h-3.5 text-red-500 animate-pulse" />}
                <span>Click to play {isLive ? 'live stream' : 'recording'}</span>
              </div>
              <div className="text-[11px] text-[#c2bfb7] flex items-center justify-center gap-1">
                <Shield className="w-3 h-3 text-[#f59f00]" />
                <span>
                  Connects directly to <span className="font-mono text-white">{streamHost}</span>
                </span>
              </div>
            </div>
          </div>
        </div>
      ) : (
        <>
          <video
            ref={(el) => {
              videoRef.current = el
              setVideoNode((prev) => (prev === el ? prev : el))
            }}
            playsInline
            muted={effectiveMuted}
            onClick={() => {
              const isTouch =
                typeof window !== 'undefined' &&
                window.matchMedia?.('(pointer: coarse)').matches
              if (isTouch && playing && !controlsVisible) {
                bumpControlsVisibility()
                return
              }
              handleTogglePlay()
            }}
            onDoubleClick={handleToggleFullscreen}
            onPlay={() => {
              setPlaying(true)
              setBuffering(false)
              if (forceMutedRef.current !== true) {
                claimFeedVideoFocus('hls-live-player')
              }
              bumpControlsVisibility()
            }}
            onPause={() => {
              setPlaying(false)
              setControlsVisible(true)
            }}
            onWaiting={() => setBuffering(true)}
            onPlaying={() => setBuffering(false)}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget
              setDuration(Number.isFinite(v.duration) ? v.duration : 0)
            }}
            onTimeUpdate={(e) => {
              const v = e.currentTarget
              setCurrentTime(v.currentTime)
              if (v.buffered.length > 0) {
                setBufferedEnd(v.buffered.end(v.buffered.length - 1))
              }
              if (isLiveRef.current) {
                const livePos = hlsRef.current?.liveSyncPosition
                if (typeof livePos === 'number' && Number.isFinite(livePos)) {
                  setBehindLiveSec(Math.max(0, livePos - v.currentTime))
                } else if (v.seekable.length > 0) {
                  setBehindLiveSec(Math.max(0, v.seekable.end(v.seekable.length - 1) - v.currentTime))
                }
              }
            }}
            poster={safePosterUrl}
            className="w-full h-full object-contain bg-black cursor-pointer"
          />

          {transportMode === 'whep' && !error && (
            <span
              title="Low-latency WebRTC (WHEP) playback"
              className="pointer-events-none absolute top-2.5 left-2.5 z-10 inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-emerald-600/85 border border-emerald-300/35 text-[10px] font-bold tracking-wide text-white shadow"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
              WebRTC
            </span>
          )}

          {audioOnly && !error && (
            <div className="absolute inset-0 z-10 bg-[#0d0e14]/95 flex flex-col items-center justify-center p-4 text-center gap-2.5">
              {safePosterUrl && (
                <img
                  src={safePosterUrl}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover opacity-15 blur-md pointer-events-none"
                />
              )}
              <div className="relative z-10 flex flex-col items-center gap-2">
                <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/40 text-emerald-300 flex items-center justify-center shadow-lg">
                  <Headphones className="w-6 h-6" />
                </div>
                <div className="text-xs font-semibold text-white">
                  Audio-Only Mode{activeQualityBitrate ? ` · ${formatBitrate(activeQualityBitrate)}` : ''}
                </div>
                <div className="text-[11px] text-[#9a9890] max-w-xs truncate">
                  {title || 'Lowest stream bitrate active to save bandwidth'}
                </div>
                <button
                  type="button"
                  onClick={() => setAudioOnly(false)}
                  className="mt-1 px-3 py-1 rounded-lg bg-[#1d202d] hover:bg-[#272b3c] border border-[#32374d] text-[11px] font-semibold text-[#ff922b] transition cursor-pointer"
                >
                  Show Video
                </button>
              </div>
            </div>
          )}

          {!error && (
            <VideoControlBar
              videoEl={videoNode}
              playing={playing}
              isLive={isLive}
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
              behindLiveSec={behindLiveSec}
              playbackRate={playbackRate}
              isFullscreen={isFullscreen || fillContainer}
              qualityLevels={qualityLevels}
              selectedQuality={selectedQuality}
              activeQualityHeight={activeQualityHeight}
              activeQualityBitrate={activeQualityBitrate}
              isSingleBitrate={qualityLevels.length <= 1}
              audioOnly={audioOnly}
              canAudioOnly={qualityLevels.length > 1}
              mobileDataSaving={mobileDataSaving}
              onTogglePlay={handleTogglePlay}
              onToggleMute={handleToggleMute}
              onVolumeChange={handleVolumeChange}
              onSeek={
                !isLive
                  ? (sec) => {
                      if (videoRef.current) {
                        videoRef.current.currentTime = sec
                        setCurrentTime(sec)
                      }
                    }
                  : undefined
              }
              onJumpToLive={isLive ? handleJumpToLive : undefined}
              onCycleSpeed={!isLive ? handleCycleSpeed : undefined}
              onSelectQuality={qualityLevels.length > 1 ? handleSelectQuality : undefined}
              onToggleAudioOnly={qualityLevels.length > 1 ? handleToggleAudioOnly : undefined}
              onPopOut={onPopOut}
              onToggleFullscreen={handleToggleFullscreen}
              onInteract={bumpControlsVisibility}
            />
          )}

          {/* Centre actions: Full (or Dock in fullscreen) + Mini pop-out — shown ONLY with the controls
              (owner 2026-12-21). A custom centerOverlay (floating mini player) replaces the default pair. */}
          {centerOverlay ? (
            <div className="absolute inset-0 z-20 flex items-center justify-center pointer-events-none">
              {centerOverlay}
            </div>
          ) : (
            <div
              data-testid="hls-center-actions"
              className={`absolute inset-0 z-20 flex items-center justify-center gap-2.5 pointer-events-none transition-opacity duration-200 ${
                controlsVisible && !error ? 'opacity-100' : 'opacity-0'
              }`}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  handleToggleFullscreen()
                }}
                title={isFullscreen ? 'Back to docked view' : 'Fullscreen'}
                aria-label={isFullscreen ? 'Dock (exit fullscreen)' : 'Fullscreen'}
                className={`w-14 h-14 rounded-full bg-yellow-400 hover:bg-yellow-300 text-black border-2 border-yellow-200/70 shadow-2xl shadow-black/60 flex flex-col items-center justify-center gap-0.5 transition hover:scale-105 cursor-pointer ${
                  controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
                }`}
              >
                <Maximize className="w-[18px] h-[18px]" />
                <span className="text-[9px] font-extrabold leading-none tracking-tight">
                  {isFullscreen ? 'Dock' : 'Full'}
                </span>
              </button>
              {onPopOut && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    if (isFullscreen) handleToggleFullscreen()
                    onPopOut()
                  }}
                  title="Open in Mini-player"
                  aria-label="Open in mini-player"
                  className={`w-11 h-11 rounded-full bg-red-600 hover:bg-red-500 text-white border-2 border-red-300/70 shadow-2xl shadow-black/60 flex flex-col items-center justify-center gap-0.5 transition hover:scale-105 cursor-pointer ${
                    controlsVisible ? 'pointer-events-auto' : 'pointer-events-none'
                  }`}
                >
                  <Play className="w-3.5 h-3.5 fill-white" />
                  <span className="text-[8px] font-bold leading-none">Mini</span>
                </button>
              )}
            </div>
          )}

          {buffering && !error && (
            <div className="absolute inset-0 bg-black/50 flex items-center justify-center pointer-events-none z-10">
              <Loader2 className="w-8 h-8 animate-spin text-[#e8590c]" />
            </div>
          )}
          {error && (
            <div className="absolute inset-0 bg-black/85 flex flex-col items-center justify-center gap-3 p-6 text-center z-30">
              <AlertTriangle className="w-7 h-7 text-[#f59f00]" />
              <p className="text-sm text-[#e0ded7] max-w-sm">{error}</p>
              <button
                type="button"
                onClick={() => {
                  setError(null)
                  setRetryNonce((n) => n + 1)
                }}
                className="px-4 py-2 rounded-xl bg-[#e8590c] hover:bg-[#d9480f] text-xs font-semibold text-white cursor-pointer"
              >
                Retry Stream
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}
