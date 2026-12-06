import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { X, ExternalLink, MessageSquare } from 'lucide-react'
import type { MediaAttachment } from '../lib/nostr/content'
import { formatAudioSourceLabel } from '../lib/mediaAudio'
import { FireWispVideoPlayer } from './FireWispVideoPlayer'

interface MediaLightboxProps {
  media: MediaAttachment | null
  threadEventId?: string
  onClose: () => void
}

export function MediaLightbox({ media, threadEventId, onClose }: MediaLightboxProps) {
  useEffect(() => {
    if (!media) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [media, onClose])

  if (!media) return null

  return (
    <div
      className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex flex-col items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Media preview"
    >
      <div className="absolute top-4 right-4 flex items-center gap-2">
        {threadEventId && (
          <Link
            to={`/e/${threadEventId}`}
            onClick={(e) => {
              e.stopPropagation()
              onClose()
            }}
            className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-medium inline-flex items-center gap-1.5 transition"
            title="View note thread"
          >
            <MessageSquare className="w-3.5 h-3.5" />
            <span>View note</span>
          </Link>
        )}
        <a
          href={media.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition"
          title="Open original"
        >
          <ExternalLink className="w-5 h-5" />
        </a>
        <button
          onClick={onClose}
          className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div
        className="max-w-[92vw] max-h-[92vh] flex flex-col items-center gap-3"
        onClick={(e) => e.stopPropagation()}
      >
        {media.kind === 'video' ? (
          <FireWispVideoPlayer
            src={media.url}
            poster={media.poster}
            sourceLabel={formatAudioSourceLabel(media.alt, undefined, media.url)}
            notePath={threadEventId ? `/e/${threadEventId}` : undefined}
            autoPlay
            onPopOutComplete={onClose}
            className="rounded-xl max-w-[90vw]"
            videoClassName="max-h-[85vh] max-w-full object-contain bg-black"
          />
        ) : (
          <img
            src={media.url}
            alt={media.alt || 'Attached image'}
            referrerPolicy="no-referrer"
            className="max-h-[88vh] max-w-full rounded-xl object-contain"
          />
        )}
        {media.alt && (
          <div className="bg-fw-surface-1 border border-fw-outline-variant text-sm text-fw-text-secondary px-4 py-2.5 rounded-xl max-w-2xl">
            <span className="text-xs font-semibold uppercase tracking-wider text-fw-accent-text mr-2">
              ALT
            </span>
            {media.alt}
          </div>
        )}
      </div>
    </div>
  )
}
