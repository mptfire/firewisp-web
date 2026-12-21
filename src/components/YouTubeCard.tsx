import { memo, useEffect, useState } from 'react'
import { ExternalLink, PictureInPicture2, Play, ShieldCheck } from 'lucide-react'
import {
  fetchYouTubeMeta,
  formatYouTubeTimestamp,
  type YouTubeMeta,
  type YouTubeRef,
} from '../lib/nostr/youtube'
import { useLiveStore } from '../lib/store/useLiveStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'

interface YouTubeCardProps {
  video: YouTubeRef
  notePath?: string
  compact?: boolean
  previewOnly?: boolean
}

/**
 * Click-to-play privacy YouTube card:
 * Respects the sidebar `inlineMediaPlayback` toggle:
 * - Inline: clicking Play embeds `youtube-nocookie.com` directly inside the note, with pop-out mini-player support.
 * - Player: clicking jumps straight to YouTube in a new tab (zero Google iframe).
 */
export const YouTubeCard = memo(function YouTubeCard({
  video,
  notePath,
  compact = false,
  previewOnly = false,
}: YouTubeCardProps) {
  const inlineMediaPlayback = useSettingsStore((s) => s.inlineMediaPlayback)
  const mobileDataSaving = useSettingsStore((s) => s.mobileDataSaving)
  const [meta, setMeta] = useState<YouTubeMeta | null>(null)
  const [thumbSrc, setThumbSrc] = useState(video.thumbnailUrl)
  const [thumbFailed, setThumbFailed] = useState(false)
  const [playing, setPlaying] = useState(false)

  useEffect(() => {
    setMeta(null)
    setThumbSrc(video.thumbnailUrl)
    setThumbFailed(false)
    setPlaying(false)
    if (!inlineMediaPlayback || mobileDataSaving) return
    let active = true
    void fetchYouTubeMeta(video.videoId).then((res) => {
      if (active && res) setMeta(res)
    })
    return () => {
      active = false
    }
  }, [video.videoId, video.thumbnailUrl, inlineMediaPlayback, mobileDataSaving])

  useEffect(() => {
    if (!inlineMediaPlayback) setPlaying(false)
  }, [inlineMediaPlayback])

  const canPlayInline = inlineMediaPlayback && !previewOnly

  const embedUrl = video.startSeconds
    ? `https://www.youtube-nocookie.com/embed/${video.videoId}?autoplay=1&rel=0&start=${video.startSeconds}`
    : `https://www.youtube-nocookie.com/embed/${video.videoId}?autoplay=1&rel=0`

  const handlePopOut = () => {
    setPlaying(false)
    useLiveStore.getState().openMiniPlayer({
      aTag: `youtube:${video.videoId}`,
      naddr: '',
      streamUrl: embedUrl,
      posterUrl: thumbSrc,
      title: meta?.title || 'YouTube video',
      hostName: meta?.authorName || `youtu.be/${video.videoId}`,
      isLive: false,
      kind: 'youtube',
      notePath,
    })
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="relative z-[6] group rounded-xl overflow-hidden border border-fw-outline-variant hover:border-red-500/60 bg-fw-surface-1 transition"
    >
      {playing && canPlayInline ? (
        <div
          className={`relative w-full aspect-video bg-black ${
            compact ? 'max-h-52' : 'max-h-[420px]'
          }`}
        >
          <iframe
            src={embedUrl}
            title={meta?.title || 'YouTube video player'}
            referrerPolicy="strict-origin-when-cross-origin"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
            className="w-full h-full border-0"
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            if (!canPlayInline) {
              window.open(video.url, '_blank', 'noopener,noreferrer')
            } else {
              setPlaying(true)
            }
          }}
          className={`relative block w-full aspect-video bg-fw-surface-0 overflow-hidden cursor-pointer text-left ${
            compact ? 'max-h-36' : 'max-h-[340px]'
          }`}
          aria-label={
            canPlayInline
              ? `Play ${meta?.title || 'YouTube video'} inline`
              : `Open ${meta?.title || 'YouTube video'} on YouTube`
          }
        >
          {inlineMediaPlayback && !mobileDataSaving && !thumbFailed ? (
            <img
              src={thumbSrc}
              alt={meta?.title || 'YouTube video preview'}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => {
                if (thumbSrc.includes('hqdefault.jpg')) {
                  setThumbSrc(`https://i.ytimg.com/vi/${video.videoId}/mqdefault.jpg`)
                } else {
                  setThumbFailed(true)
                }
              }}
              className="w-full h-full object-cover group-hover:scale-[1.02] transition duration-300"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-fw-surface-2 via-fw-surface-1 to-fw-surface-0" />
          )}

          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-black/25 flex items-center justify-center">
            <span
              className={`${
                compact ? 'w-10 h-10' : 'w-14 h-14'
              } rounded-full bg-red-600/95 group-hover:bg-red-500 group-hover:scale-105 transition shadow-xl flex items-center justify-center text-white`}
            >
              <Play
                className={`${compact ? 'w-4 h-4' : 'w-6 h-6'} fill-white ml-0.5`}
              />
            </span>
          </div>

          <div className="absolute top-2 left-2 flex items-center gap-1.5">
            <span className="px-2 py-0.5 rounded-md bg-black/80 text-[10px] font-bold tracking-wide text-red-400 border border-white/10">
              {video.isShort ? 'YouTube Shorts' : 'YouTube'}
            </span>
            {video.startSeconds && (
              <span className="px-1.5 py-0.5 rounded-md bg-black/80 text-[10px] font-medium text-white border border-white/10">
                @{formatYouTubeTimestamp(video.startSeconds)}
              </span>
            )}
          </div>
          {!inlineMediaPlayback && (
            <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-md bg-black/80 text-[10px] font-semibold text-emerald-300 border border-emerald-500/35 inline-flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" />
              Private
            </span>
          )}
        </button>
      )}

      {!playing && canPlayInline && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation()
            handlePopOut()
          }}
          title="Open in Mini-player"
          aria-label="Open YouTube video in mini-player"
          data-testid="youtube-mini-button"
          className="absolute bottom-2 right-2 z-10 w-9 h-9 rounded-full bg-red-600/90 hover:bg-red-500 border border-red-300/50 text-white flex flex-col items-center justify-center gap-[1px] shadow-lg transition hover:scale-105 cursor-pointer"
        >
          <Play className="w-3 h-3 fill-white ml-0.5" />
          <span className="text-[8px] font-bold leading-none tracking-tight">Mini</span>
        </button>
      )}

      <div
        className={`${
          compact ? 'px-2.5 py-2' : 'px-3 py-2.5'
        } flex items-center justify-between gap-2 bg-fw-surface-1 hover:bg-fw-surface-2 transition`}
      >
        <a
          href={video.url}
          target="_blank"
          rel="noopener noreferrer"
          className="min-w-0 flex-1 flex items-center justify-between gap-2"
        >
          <div className="min-w-0 flex-1">
            <p
              className={`${
                compact ? 'text-xs' : 'text-sm'
              } font-semibold text-fw-text group-hover:text-fw-text truncate`}
            >
              {meta?.title || 'Watch on YouTube'}
            </p>
            <p className="text-[11px] text-fw-muted truncate">
              {!inlineMediaPlayback
                ? `No Google requests · youtu.be/${video.videoId}`
                : meta?.authorName
                  ? `${meta.authorName} · youtu.be/${video.videoId}`
                  : `youtu.be/${video.videoId}`}
            </p>
          </div>
          <ExternalLink className="w-3.5 h-3.5 text-fw-muted group-hover:text-fw-accent-text shrink-0 transition" />
        </a>
        {canPlayInline && (
          <button
            type="button"
            onClick={handlePopOut}
            title="Pop out mini-player"
            aria-label="Pop out YouTube mini-player"
            className="p-1.5 rounded-lg bg-fw-surface-2 hover:bg-[#e8590c] text-fw-text-secondary hover:text-white border border-fw-outline-variant transition cursor-pointer shrink-0"
          >
            <PictureInPicture2 className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  )
})
