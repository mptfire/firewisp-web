import { Suspense, lazy, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ExternalLink, LogIn, LogOut, Radio, Wallet, X } from 'lucide-react'
import { buildMainFirewispLiveUrl } from '../lib/liveHostMode'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { Avatar } from './Avatar'
import { FloatingStreamPlayer } from './FloatingStreamPlayer'

const AuthModal = lazy(() => import('./AuthModal').then((m) => ({ default: m.AuthModal })))
const WalletSection = lazy(() =>
  import('./settings/WalletSection').then((m) => ({ default: m.WalletSection })),
)

/**
 * Dedicated Live Streams shell for `https://live.firewisp.de`.
 * Keeps the experience 100% focused on live streams, chat, zaps, and Scraps with full
 * Nostr login (NIP-07 / NIP-46 / NIP-49) and inline NWC/SWC wallet connect, minus Feed/DM chrome.
 */
export function LiveOnlyShell({ children }: { children: ReactNode }) {
  const location = useLocation()
  const fullAppHref = buildMainFirewispLiveUrl(location.pathname)
  const pubkey = useAuthStore((s) => s.pubkey)
  const authMethod = useAuthStore((s) => s.method)
  const authModalOpen = useAuthStore((s) => s.authModalOpen)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const softLogout = useAuthStore((s) => s.softLogout)
  const profile = useNostrStore((s) => (pubkey ? s.profiles[pubkey] : undefined))
  const toastMessage = useNostrStore((s) => s.toastMessage)
  const nwcUri = useSettingsStore((s) => s.nwcUri)
  const swcUri = useSettingsStore((s) => s.swcUri)
  const [walletOpen, setWalletOpen] = useState(false)

  const displayName =
    profile?.display_name || profile?.name || (pubkey ? `${pubkey.slice(0, 8)}…` : '')
  const hasWallet = Boolean(nwcUri || swcUri)

  return (
    <div className="min-h-screen bg-fw-surface-0 text-fw-text flex flex-col">
      <header className="sticky top-0 z-30 bg-fw-surface-0/95 backdrop-blur-md border-b border-fw-outline-variant px-3 sm:px-4 py-2.5">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-2 sm:gap-3 min-w-0">
            <Link
              to="/"
              className="flex items-center gap-2 min-w-0 group"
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
            <Link
              to="/"
              className="hidden sm:inline-flex px-2.5 py-1.5 rounded-lg text-xs font-medium text-fw-text-secondary hover:text-fw-text hover:bg-fw-surface-2 transition shrink-0"
            >
              All Streams
            </Link>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setWalletOpen(true)}
              data-testid="live-only-wallet-button"
              title={
                hasWallet
                  ? 'Lightning / Scruple wallet connected — click to manage'
                  : 'Connect NWC or Scruple wallet for zaps'
              }
              className={`relative px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer ${
                hasWallet
                  ? 'bg-emerald-500/15 hover:bg-emerald-500/25 text-fw-success-text'
                  : 'text-fw-text-secondary hover:text-fw-text hover:bg-fw-surface-2'
              }`}
            >
              <Wallet className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{hasWallet ? 'Wallet' : 'Connect Wallet'}</span>
            </button>

            {pubkey ? (
              <div className="flex items-center gap-1.5">
                <div
                  className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-fw-surface-1/80 max-w-[140px] sm:max-w-[180px]"
                  title={`${displayName} (${authMethod || 'nostr'})`}
                >
                  <Avatar src={profile?.picture} pubkey={pubkey} name={displayName} size="xs" />
                  <span className="text-xs font-medium text-fw-text truncate">{displayName}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void softLogout()}
                  title="Log out"
                  aria-label="Log out"
                  data-testid="live-only-logout-button"
                  className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 transition cursor-pointer"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={openAuthModal}
                data-testid="live-only-signin-button"
                className="px-3 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Sign in</span>
              </button>
            )}

            <a
              href={fullAppHref}
              target="_blank"
              rel="noopener noreferrer"
              title="Open full Fire Wisp app"
              className="px-2.5 py-1.5 rounded-lg text-xs font-medium text-fw-text-secondary hover:text-fw-text hover:bg-fw-surface-2 inline-flex items-center gap-1 transition"
            >
              <span className="hidden md:inline">firewisp.de</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-7xl mx-auto min-w-0">{children}</main>
      <FloatingStreamPlayer />

      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl bg-fw-surface-2 text-fw-text text-xs font-medium shadow-xl max-w-[90vw] truncate"
        >
          {toastMessage}
        </div>
      )}

      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthModal />
        </Suspense>
      )}

      {walletOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setWalletOpen(false)}
        >
          <div
            className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-2xl bg-fw-surface-1 p-4 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-fw-outline-variant">
              <div className="flex items-center gap-2">
                <Wallet className="w-4 h-4 text-fw-accent-text" />
                <h2 className="text-sm font-bold text-fw-text">Live Wallets (NWC &amp; Scruple)</h2>
              </div>
              <button
                type="button"
                onClick={() => setWalletOpen(false)}
                aria-label="Close wallet dialog"
                className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 transition cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <Suspense
              fallback={
                <div className="py-8 text-center text-xs text-fw-muted">Loading wallet settings…</div>
              }
            >
              <WalletSection isOpen={true} onToggle={() => {}} />
            </Suspense>
          </div>
        </div>
      )}
    </div>
  )
}
