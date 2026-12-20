import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Clock, X, X as XIcon } from 'lucide-react'
import { Composer } from './Composer'
import { listScheduledPosts, removeScheduledPost, type ScheduledPost } from '../lib/scheduledPosts'

/**
 * Modal wrapper around the existing Composer, opened from the round Post button (Feed page only).
 * Publishing inserts the note at the front of the feed (publishNote prepends to the feed id lists).
 */
export function NewPostModal({
  open,
  onClose,
  onPublished,
}: {
  open: boolean
  onClose: () => void
  onPublished?: () => void
}) {
  const [scheduled, setScheduled] = useState<ScheduledPost[]>([])
  useEffect(() => {
    if (open) setScheduled(listScheduledPosts())
  }, [open])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])

  if (!open || typeof document === 'undefined') return null

  return createPortal(
    <div
      data-testid="new-post-modal"
      className="fixed inset-0 z-[95] bg-black/35 backdrop-blur-[2px] flex items-start justify-center p-3 sm:p-6 overflow-y-auto"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="New post"
        className="w-full max-w-[860px] mt-[4vh] rounded-xl bg-fw-surface-1 border border-fw-outline-variant shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-4 py-3 border-b border-fw-outline-variant">
          <h2 className="font-semibold text-sm text-fw-text">New post</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new post"
            className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-1 sm:p-2">
          <Composer
            onCancel={onClose}
            onScheduled={() => {
              setScheduled(listScheduledPosts())
              onClose()
            }}
            onPublished={() => {
              onPublished?.()
              onClose()
            }}
          />
        </div>
        {scheduled.length > 0 && (
          <div
            data-testid="scheduled-posts-list"
            className="border-t border-fw-outline-variant px-4 py-2.5 space-y-1.5"
          >
            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-fw-muted">
              <Clock className="w-3 h-3" />
              Scheduled posts ({scheduled.length})
              <span className="font-normal">— publish while Fire Wisp is open</span>
            </div>
            {scheduled.map((p) => (
              <div
                key={p.id}
                className="flex items-center justify-between gap-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <div className="text-[11px] text-fw-muted tabular-nums">
                    {new Date(p.scheduledFor * 1000).toLocaleString()}
                  </div>
                  <div className="text-xs text-fw-text truncate">{p.text}</div>
                </div>
                <button
                  type="button"
                  aria-label="Cancel scheduled post"
                  title="Cancel scheduled post"
                  onClick={() => setScheduled(removeScheduledPost(p.id))}
                  className="p-1 rounded-lg text-fw-muted hover:text-fw-error-text hover:bg-fw-surface-3 cursor-pointer shrink-0"
                >
                  <XIcon className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
