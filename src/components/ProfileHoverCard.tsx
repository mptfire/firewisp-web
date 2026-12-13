import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import { Check, Copy, ExternalLink, MessageCircle, Music, UserMinus, UserPlus, Zap } from 'lucide-react'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import { buildEmojiMapFromRecord } from '../lib/emotes/nip30'
import { isUserStatusActive } from '../lib/nostr/nip38'
import { EmoteText } from './emotes/EmoteText'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { computeHoverCardPosition, useProfileHoverStore } from '../lib/store/useProfileHoverStore'
import { useStatusStore } from '../lib/store/useStatusStore'
import { Avatar } from './Avatar'
import { Nip05Badge } from './Nip05Badge'
import { WotBadge } from './WotBadge'

export function ProfileHoverCard() {
  const location = useLocation()
  const pubkey = useProfileHoverStore((s) => s.pubkey)
  const anchorRect = useProfileHoverStore((s) => s.anchorRect)
  const statsCache = useProfileHoverStore((s) => s.statsCache)
  const cancelClose = useProfileHoverStore((s) => s.cancelClose)
  const scheduleClose = useProfileHoverStore((s) => s.scheduleClose)
  const closeImmediate = useProfileHoverStore((s) => s.closeImmediate)
  const fetchProfileFollowStats = useProfileHoverStore((s) => s.fetchProfileFollowStats)

  const myPubkey = useAuthStore((s) => s.pubkey)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const profile = useNostrStore((s) => (pubkey ? s.profiles[pubkey] : undefined))
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const follows = useNostrStore((s) => s.follows)
  const toggleFollow = useNostrStore((s) => s.toggleFollow)
  const statusRecord = useStatusStore((s) => (pubkey ? s.statuses[pubkey.toLowerCase()] : undefined))

  const [bannerFailed, setBannerFailed] = useState(false)
  const [followBusy, setFollowBusy] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    setBannerFailed(false)
    setCopied(false)
  }, [pubkey])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  // Dismiss cleanly when navigating to a new route
  useEffect(() => {
    closeImmediate()
  }, [location.pathname, closeImmediate])

  // Dismiss on Escape or scroll and fetch missing profile + follow stats lazily
  useEffect(() => {
    if (!pubkey) return

    if (!useNostrStore.getState().profiles[pubkey]) {
      void fetchProfiles([pubkey])
    }
    void fetchProfileFollowStats(pubkey, myPubkey)
    void useStatusStore.getState().fetchStatusesForPubkeys([pubkey])

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeImmediate()
    }
    const onScroll = () => closeImmediate()

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll)
    }
  }, [pubkey, myPubkey, fetchProfiles, fetchProfileFollowStats, closeImmediate])

  const npub = useMemo(() => {
    if (!pubkey) return ''
    try {
      return nip19.npubEncode(pubkey)
    } catch {
      return pubkey
    }
  }, [pubkey])

  if (!pubkey || !anchorRect || typeof document === 'undefined') {
    return null
  }

  const viewport = {
    width: typeof window !== 'undefined' ? window.innerWidth : 1280,
    height: typeof window !== 'undefined' ? window.innerHeight : 800,
  }
  const pos = computeHoverCardPosition(anchorRect, viewport)

  const displayName =
    profile?.display_name || profile?.name || `${npub.slice(0, 12)}…`
  const bannerUrl = sanitizePublicHttpsUrl(profile?.banner)
  const websiteUrl = sanitizePublicHttpsUrl(profile?.website)
  const hasNip05 = Boolean(profile?.nip05?.trim())
  const isMe = Boolean(myPubkey && myPubkey.toLowerCase() === pubkey)
  const isFollowing = follows.some((p) => p.toLowerCase() === pubkey)
  const stats = statsCache[pubkey]

  const handleCopyNpub = async () => {
    try {
      await navigator.clipboard.writeText(npub)
      setCopied(true)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null
        setCopied(false)
      }, 1500)
    } catch {
      useNostrStore.getState().setToast('Clipboard permission unavailable')
    }
  }

  const handleToggleFollow = async () => {
    if (!myPubkey) {
      closeImmediate()
      openAuthModal()
      return
    }
    if (followBusy || isMe) return
    setFollowBusy(true)
    try {
      await toggleFollow(pubkey)
    } finally {
      setFollowBusy(false)
    }
  }

  return createPortal(
    <div
      role="dialog"
      aria-label={`${displayName} profile preview`}
      onMouseEnter={cancelClose}
      onMouseLeave={scheduleClose}
      onClick={(e) => e.stopPropagation()}
      style={{ top: `${pos.top}px`, left: `${pos.left}px` }}
      className="fixed z-[80] w-[312px] rounded-2xl bg-fw-surface-1 border border-fw-outline-variant shadow-[0_18px_48px_rgba(0,0,0,0.68)] overflow-hidden text-fw-text"
    >
      {/* Mini Banner */}
      <div className="h-16 w-full bg-gradient-to-r from-fw-surface-2 via-fw-surface-2 to-fw-surface-2 overflow-hidden">
        {bannerUrl && !bannerFailed && (
          <img
            src={bannerUrl}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setBannerFailed(true)}
            className="w-full h-full object-cover object-center"
          />
        )}
      </div>

      <div className="px-3.5 pb-3.5">
        {/* Avatar + Quick Action Row */}
        <div className="flex items-end justify-between -mt-7 mb-2">
          <Link
            to={`/p/${pubkey}`}
            onClick={closeImmediate}
            className="p-0.5 rounded-full bg-fw-surface-1 ring-1 ring-white/10"
          >
            <Avatar
              src={profile?.picture}
              pubkey={pubkey}
              name={displayName}
              size="lg"
              disableHoverPreview
            />
          </Link>

          <div className="flex items-center gap-1.5 pt-8">
            <button
              type="button"
              onClick={() => void handleCopyNpub()}
              title={copied ? 'Copied npub' : 'Copy npub'}
              aria-label={`Copy ${displayName} npub`}
              className="p-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-fw-text-secondary hover:text-fw-text cursor-pointer transition"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-fw-success-text" /> : <Copy className="w-3.5 h-3.5" />}
            </button>

            {!isMe && (
              <button
                type="button"
                disabled={followBusy}
                onClick={() => void handleToggleFollow()}
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer disabled:opacity-50 ${
                  isFollowing
                    ? 'bg-fw-surface-2 hover:bg-amber-500/15 border-fw-outline-variant hover:border-amber-500/45 text-fw-text-secondary hover:text-fw-warning-text'
                    : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 hover:border-emerald-400 text-fw-success-text'
                }`}
              >
                {isFollowing ? (
                  <>
                    <UserMinus className="w-3 h-3" />
                    <span>Following</span>
                  </>
                ) : (
                  <>
                    <UserPlus className="w-3 h-3" />
                    <span>Follow</span>
                  </>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Name & Identifiers */}
        <Link
          to={`/p/${pubkey}`}
          onClick={closeImmediate}
          className="font-bold text-sm text-fw-text hover:underline block truncate"
        >
          <EmoteText text={displayName} emojiMap={buildEmojiMapFromRecord(profile?.emojis)} />
        </Link>

        <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-fw-muted">
          {hasNip05 && <Nip05Badge nip05={profile?.nip05} pubkey={pubkey} compact />}
          {hasNip05 && <span className="text-fw-muted">·</span>}
          <span className="font-mono text-[10px] text-fw-muted">{npub.slice(0, 14)}…</span>
          {profile?.lud16 && (
            <span
              className="inline-flex items-center gap-0.5 text-[10px] text-fw-zap-text truncate max-w-[170px]"
              title={`Lightning: ${profile.lud16}`}
            >
              <Zap className="w-2.5 h-2.5 shrink-0" />
              {profile.lud16}
            </span>
          )}
        </div>

        {/* Web of Trust badge + NIP-38 statuses */}
        <div className="mt-2 space-y-1.5">
          <WotBadge pubkey={pubkey} showFollowing />
          {(() => {
            const nowSec = Math.floor(Date.now() / 1000)
            const music = isUserStatusActive(statusRecord?.music, nowSec) ? statusRecord?.music : undefined
            const general = isUserStatusActive(statusRecord?.general, nowSec)
              ? statusRecord?.general
              : undefined
            if (!music && !general) return null
            return (
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                {music &&
                  (music.url ? (
                    <a
                      href={music.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-fw-surface-2 border border-fw-outline-variant text-fw-accent-text hover:underline max-w-full truncate"
                    >
                      <Music className="w-3 h-3 shrink-0" />
                      <span className="truncate">{music.content}</span>
                    </a>
                  ) : (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-fw-surface-2 border border-fw-outline-variant text-fw-accent-text max-w-full truncate">
                      <Music className="w-3 h-3 shrink-0" />
                      <span className="truncate">{music.content}</span>
                    </span>
                  ))}
                {general && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-fw-surface-2 border border-fw-outline-variant text-fw-text-secondary max-w-full truncate">
                    <MessageCircle className="w-3 h-3 shrink-0 text-fw-success-text" />
                    <span className="truncate">{general.content}</span>
                  </span>
                )}
              </div>
            )
          })()}
        </div>

        {/* Bio */}
        {profile?.about && (
          <p className="mt-2 text-xs text-fw-text-secondary leading-relaxed whitespace-pre-wrap break-words line-clamp-4">
            <EmoteText text={profile.about} emojiMap={buildEmojiMapFromRecord(profile.emojis)} />
          </p>
        )}

        {/* Website */}
        {websiteUrl && (
          <a
            href={websiteUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-fw-sky-blue hover:underline max-w-full truncate"
          >
            <ExternalLink className="w-3 h-3 shrink-0" />
            <span className="truncate">{websiteUrl.replace(/^https?:\/\//i, '')}</span>
          </a>
        )}

        {/* Footer Stats */}
        <div className="mt-2.5 pt-2 border-t border-fw-outline-variant flex items-center justify-between gap-2 text-[11px] text-fw-muted">
          <div className="flex items-center gap-2">
            {stats ? (
              <span>
                <strong className="text-fw-text">{stats.followingCount.toLocaleString()}</strong>{' '}
                following
              </span>
            ) : (
              <span>Loading stats…</span>
            )}
            {stats?.followsMe && (
              <span className="px-1.5 py-0.5 rounded bg-fw-surface-3 text-[10px] text-fw-text-secondary">
                Follows you
              </span>
            )}
          </div>
          <Link
            to={`/p/${pubkey}`}
            onClick={closeImmediate}
            className="text-fw-accent-text hover:underline font-medium shrink-0"
          >
            View profile →
          </Link>
        </div>
      </div>
    </div>,
    document.body,
  )
}
