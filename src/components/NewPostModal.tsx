import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { Composer } from './Composer'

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
        className="w-full max-w-2xl sm:max-w-3xl mt-[5vh] min-h-[320px] sm:min-h-[380px] rounded-2xl bg-fw-surface-1 border border-fw-outline-variant shadow-2xl"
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
        <div className="p-1 sm:p-2 [&_textarea]:min-h-[180px] sm:[&_textarea]:min-h-[220px]">
          <Composer
            onPublished={() => {
              onPublished?.()
              onClose()
            }}
          />
        </div>
      </div>
    </div>,
    document.body,
  )
}
