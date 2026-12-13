import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { ChevronLeft, ChevronRight, X, ExternalLink, MessageSquare } from 'lucide-react'
import type { MediaAttachment } from '../lib/nostr/content'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import { formatAudioSourceLabel } from '../lib/mediaAudio'
import { FireWispVideoPlayer } from './FireWispVideoPlayer'

interface MediaLightboxProps {
  media: MediaAttachment | null
  items?: MediaAttachment[]
  initialIndex?: number
  threadEventId?: string
  onClose: () => void
}

export function MediaLightbox({
  media,
  items,
  initialIndex = 0,
  threadEventId,
  onClose,
}: MediaLightboxProps) {
  const activeItems = items && items.length > 0 ? items : media ? [media] : []
  const [index, setIndex] = useState(initialIndex)

  useEffect(() => {
    setIndex(Math.max(0, Math.min(initialIndex, Math.max(0, activeItems.length - 1))))
  }, [media, initialIndex, activeItems.length])

  const activeMedia = activeItems[index] ?? media
  const hasMultiple = activeItems.length > 1

  useEffect(() => {
    if (!activeMedia) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose()
      } else if (hasMultiple && e.key === 'ArrowLeft') {
        setIndex((i) => (i - 1 + activeItems.length) % activeItems.length)
      } else if (hasMultiple && e.key === 'ArrowRight') {
        setIndex((i) => (i + 1) % activeItems.length)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [activeMedia, hasMultiple, activeItems.length, onClose])

  if (!activeMedia) return null

  const modal = (
    <div
      className="fixed inset-0 z-[90] bg-black/90 backdrop-blur-sm flex flex-col items-center justify-center p-4"
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Media preview"
    >
      {hasMultiple && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute top-4 left-4 px-2.5 py-1 rounded-full bg-white/10 text-white text-xs font-semibold tabular-nums"
        >
          {index + 1} / {activeItems.length}
        </div>
      )}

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
        {(() => {
          const externalHref = sanitizePublicHttpsUrl(activeMedia.sourceUrl ?? activeMedia.url)
          if (!externalHref) return null
          return (
            <a
              href={externalHref}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition"
              title="Open original"
            >
              <ExternalLink className="w-5 h-5" />
            </a>
          )
        })()}
        <button
          onClick={onClose}
          className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition cursor-pointer"
          aria-label="Close"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {hasMultiple && (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setIndex((i) => (i - 1 + activeItems.length) % activeItems.length)
            }}
            aria-label="Previous media"
            className="absolute left-3 sm:left-5 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/60 hover:bg-black/85 text-white border border-white/15 transition cursor-pointer z-10"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setIndex((i) => (i + 1) % activeItems.length)
            }}
            aria-label="Next media"
            className="absolute right-3 sm:right-5 top-1/2 -translate-y-1/2 p-2.5 rounded-full bg-black/60 hover:bg-black/85 text-white border border-white/15 transition cursor-pointer z-10"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </>
      )}

      <div
        className="max-w-[92vw] max-h-[92vh] flex flex-col items-center gap-3"
        onClick={(e) => e.stopPropagation()}
      >
        {activeMedia.kind === 'video' ? (
          <FireWispVideoPlayer
            key={activeMedia.url}
            src={activeMedia.url}
            poster={activeMedia.poster}
            sourceLabel={formatAudioSourceLabel(activeMedia.alt, undefined, activeMedia.url)}
            notePath={threadEventId ? `/e/${threadEventId}` : undefined}
            autoPlay
            onPopOutComplete={onClose}
            className="rounded-xl max-w-[90vw]"
            videoClassName="max-h-[85vh] max-w-full object-contain bg-black"
          />
        ) : (
          <img
            src={activeMedia.url}
            alt={activeMedia.alt || 'Attached image'}
            referrerPolicy="no-referrer"
            className="max-h-[88vh] max-w-full rounded-xl object-contain"
          />
        )}
        {activeMedia.alt && (
          <div className="bg-fw-surface-1 border border-fw-outline-variant text-sm text-fw-text-secondary px-4 py-2.5 rounded-xl max-w-2xl">
            <span className="text-xs font-semibold uppercase tracking-wider text-fw-accent-text mr-2">
              ALT
            </span>
            {activeMedia.alt}
          </div>
        )}
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : null
}
