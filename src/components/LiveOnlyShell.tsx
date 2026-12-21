import { type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ExternalLink, Radio } from 'lucide-react'
import { buildMainFirewispLiveUrl } from '../lib/liveHostMode'
import { FloatingStreamPlayer } from './FloatingStreamPlayer'

/**
 * Minimal watch-only chrome for `https://live.firewisp.de`.
 * Shows only the Live Streams directory and player with zero feed/DM/account chrome,
 * linking viewers back to `https://firewisp.de` when they want to sign in, chat, or zap.
 */
export function LiveOnlyShell({ children }: { children: ReactNode }) {
  const location = useLocation()
  const fullAppHref = buildMainFirewispLiveUrl(location.pathname)

  return (
    <div className="min-h-screen bg-fw-surface-0 text-fw-text flex flex-col">
      <header className="sticky top-0 z-30 bg-fw-surface-0/95 backdrop-blur-md border-b border-fw-outline-variant px-4 py-2.5">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
          <Link
            to="/"
            className="flex items-center gap-2.5 min-w-0 group"
            aria-label="Fire Wisp Live Streams"
          >
            <img
              src="/firewisp-logo.png"
              alt="Fire Wisp"
              className="w-7 h-7 rounded-lg shrink-0"
            />
            <span className="font-bold text-sm sm:text-base tracking-tight text-fw-text group-hover:text-fw-accent-text transition truncate">
              Fire Wisp
            </span>
            <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold uppercase tracking-wider inline-flex items-center gap-1 shrink-0">
              <Radio className="w-2.5 h-2.5 animate-pulse" />
              LIVE
            </span>
          </Link>

          <div className="flex items-center gap-2 shrink-0">
            <Link
              to="/"
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-fw-text-secondary hover:text-fw-text hover:bg-fw-surface-2 transition"
            >
              All Streams
            </Link>
            <a
              href={fullAppHref}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1.5 transition"
            >
              <span>Chat &amp; Zap on firewisp.de</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto min-w-0">{children}</main>
      <FloatingStreamPlayer />
    </div>
  )
}
