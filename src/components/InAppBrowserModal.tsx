import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { ExternalLink, Globe, Loader2, X } from 'lucide-react'

/**
 * In-app browser panel for external links (owner 2026-12-21): clicking an external http(s) link
 * anywhere in the app opens it inside Fire Wisp instead of throwing the user to a new tab/site.
 * Some sites refuse framing (X-Frame-Options / CSP) — "Open in tab" remains available as fallback.
 */
export function InAppBrowserModal({ url, onClose }: { url: string | null; onClose: () => void }) {
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    setLoading(true)
  }, [url])

  useEffect(() => {
    if (!url) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [url, onClose])

  if (!url || typeof document === 'undefined') return null

  let host = url
  try {
    host = new URL(url).host
  } catch {
    // keep raw url
  }

  return createPortal(
    <div
      data-testid="in-app-browser"
      className="fixed inset-0 z-[98] bg-black/60 backdrop-blur-sm flex items-stretch sm:items-center justify-center p-0 sm:p-6"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl h-full sm:h-[86vh] rounded-none sm:rounded-2xl bg-fw-surface-1 border border-fw-outline-variant shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 px-3 py-2 border-b border-fw-outline-variant shrink-0">
          <Globe className="w-4 h-4 text-fw-accent-text shrink-0" />
          <span className="text-xs font-semibold text-fw-text truncate">{host}</span>
          <span className="text-[11px] text-fw-muted truncate hidden sm:inline">{url}</span>
          <div className="ml-auto flex items-center gap-1.5 shrink-0">
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              data-in-app="false"
              title="Open in a new tab (if the site blocks embedding)"
              className="px-2 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-[11px] text-fw-text-secondary flex items-center gap-1"
            >
              <ExternalLink className="w-3 h-3" />
              Open in tab
            </a>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close in-app browser"
              className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
        <div className="relative flex-1 bg-white">
          {loading && (
            <div className="absolute inset-0 flex items-center justify-center bg-fw-surface-1">
              <Loader2 className="w-5 h-5 animate-spin text-fw-accent-text" />
            </div>
          )}
          <iframe
            src={url}
            title={host}
            onLoad={() => setLoading(false)}
            referrerPolicy="no-referrer"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"
            className="w-full h-full border-0"
          />
        </div>
        <div className="px-3 py-1.5 text-[10px] text-fw-muted border-t border-fw-outline-variant shrink-0">
          Some sites refuse to be embedded — use “Open in tab” if the page stays blank.
        </div>
      </div>
    </div>,
    document.body,
  )
}
