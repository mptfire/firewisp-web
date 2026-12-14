import { memo, useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Eye, MessageSquareText } from 'lucide-react'
import { DEFAULT_RELAYS } from '../lib/constants'
import { buildEmojiMapFromRecord, extractNip30EmojiMap } from '../lib/emotes/nip30'
import { formatRelativeTime } from '../lib/format'
import { parseNoteContent, withVideoPreviewFragment, type MediaAttachment } from '../lib/nostr/content'
import { nostrPool } from '../lib/nostr/pool'
import { sanitizeOutboxRelayUrl } from '../lib/nostr/relayHealth'
import { extractNeventHintsFromBech32 } from '../lib/nostr/threadFallback'
import { isValidHex64, sanitizePublicHttpsUrl } from '../lib/sanitize'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { Avatar } from './Avatar'
import { EmoteText } from './emotes/EmoteText'
import { GatedMedia } from './GatedMedia'
import { YouTubeCard } from './YouTubeCard'

const QUOTE_FETCH_TIMEOUT_MS = 4500
const MISS_COOLDOWN_MS = 30_000
const inFlightQuoteFetches = new Map<string, Promise<void>>()
const missedQuoteFetchAt = new Map<string, number>()

export function clearQuotedEventFetchCacheForTests(): void {
  inFlightQuoteFetches.clear()
  missedQuoteFetchAt.clear()
}

/** Fetches a referenced note by ID once across relays (deduped in-flight, 30s miss cooldown). */
export function fetchQuotedEventOnce(
  eventId: string,
  bech32?: string,
  opts?: { allowRelayHints?: boolean },
): Promise<void> {
  const cleanId = (eventId || '').toLowerCase()
  if (!isValidHex64(cleanId)) return Promise.resolve()

  const store = useNostrStore.getState()
  if (store.events[cleanId]) return Promise.resolve()

  const settings = useSettingsStore.getState()
  const allowHints = opts?.allowRelayHints !== false && !settings.strictRelayOnly
  const cacheKey = `${cleanId}:${allowHints ? 'h' : 'n'}`

  const existing = inFlightQuoteFetches.get(cacheKey)
  if (existing) return existing

  const lastMiss = missedQuoteFetchAt.get(cacheKey)
  if (lastMiss && Date.now() - lastMiss < MISS_COOLDOWN_MS) {
    return Promise.resolve()
  }

  const hints =
    allowHints && bech32
      ? extractNeventHintsFromBech32(bech32)
      : { relays: [] as string[] }
  const safeHintRelays = hints.relays
    .map((r) => sanitizeOutboxRelayUrl(r))
    .filter((r): r is string => Boolean(r))
  // nostr.wine removed: paywalled with a 300-second unauthenticated window, so it
  // cannot return a quoted note that is older than five minutes. The union below
  // (nevent hints + user read relays + defaults) already provides ample coverage.
  const relays = [
    ...new Set([
      ...safeHintRelays,
      ...settings.getReadRelays(),
      ...store.userReadRelays,
      ...(settings.strictRelayOnly
        ? []
        : DEFAULT_RELAYS.filter((r) => r.read).map((r) => r.url)),
    ]),
  ].slice(0, 10)

  if (relays.length === 0) return Promise.resolve()

  const task = nostrPool
    .query(relays, { ids: [cleanId] }, QUOTE_FETCH_TIMEOUT_MS)
    .then((evs) => {
      const st = useNostrStore.getState()
      let foundTarget = Boolean(st.events[cleanId])
      for (const ev of evs) {
        st.ingestEvent(ev)
        if (ev.id.toLowerCase() === cleanId) foundTarget = true
      }
      if (evs.length > 0) {
        void st.fetchProfiles(evs.map((e) => e.pubkey))
      }
      if (foundTarget) {
        missedQuoteFetchAt.delete(cleanId)
        missedQuoteFetchAt.delete(`${cleanId}:h`)
        missedQuoteFetchAt.delete(`${cleanId}:n`)
      } else {
        missedQuoteFetchAt.set(cacheKey, Date.now())
      }
    })
    .catch(() => {
      missedQuoteFetchAt.set(cacheKey, Date.now())
    })
    .finally(() => {
      inFlightQuoteFetches.delete(cacheKey)
    })

  inFlightQuoteFetches.set(cacheKey, task)
  return task
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return 'external host'
  }
}

export interface ChatQuotedNoteCardProps {
  eventId: string
  bech32: string
  compact?: boolean
  allowAutoMedia?: boolean
  allowRelayHints?: boolean
  revealedMediaUrls?: ReadonlySet<string>
  onRevealMedia?: (url: string) => void
  onOpenLightbox?: (m: MediaAttachment) => void
}

/** Compact embedded note preview card for Live Chat, Mini-Player Chat, and Direct Messages. */
export const ChatQuotedNoteCard = memo(function ChatQuotedNoteCard({
  eventId,
  bech32,
  compact = false,
  allowAutoMedia,
  allowRelayHints = true,
  revealedMediaUrls,
  onRevealMedia,
  onOpenLightbox,
}: ChatQuotedNoteCardProps) {
  const inlineMediaPlayback = useSettingsStore((s) => s.inlineMediaPlayback)
  const mobileDataSaving = useSettingsStore((s) => s.mobileDataSaving)
  const strictRelayOnly = useSettingsStore((s) => s.strictRelayOnly)
  const effectiveAutoMedia = allowAutoMedia ?? (inlineMediaPlayback && !mobileDataSaving)
  const navigate = useNavigate()
  const cleanId = eventId.toLowerCase()
  const quoted = useNostrStore((s) => s.events[cleanId] ?? s.events[eventId])
  const isEventMuted = useNostrStore((s) => s.isEventMuted)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const deletedByAuthor = useNostrStore((s) => s.deletedByAuthor)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const mutedHashtags = useSettingsStore((s) => s.mutedHashtags)
  const privateMutedHashtags = useSettingsStore((s) => s.privateMutedHashtags)
  const mutedWords = useSettingsStore((s) => s.mutedWords)
  const privateMutedWords = useSettingsStore((s) => s.privateMutedWords)
  const authorProfile = useNostrStore((s) => (quoted ? s.profiles[quoted.pubkey] : undefined))

  const [loading, setLoading] = useState(!quoted)

  useEffect(() => {
    if (quoted) {
      setLoading(false)
      return
    }
    let active = true
    setLoading(true)
    void fetchQuotedEventOnce(cleanId, bech32, { allowRelayHints }).finally(() => {
      if (active) setLoading(false)
    })
    return () => {
      active = false
    }
  }, [quoted, cleanId, bech32, allowRelayHints])

  const parsedQuote = useMemo(() => (quoted ? parseNoteContent(quoted) : null), [quoted])
  const firstImage = parsedQuote?.media.find((m) => m.kind === 'image')
  const firstVideo = parsedQuote?.media.find((m) => m.kind === 'video')
  const firstYoutube = parsedQuote?.youtube[0]

  const hiddenQuoted = useMemo(() => {
    if (!quoted) return false
    return isEventDeleted(quoted) || isEventMuted(quoted)
  }, [
    quoted,
    deletedByAuthor,
    isEventDeleted,
    isEventMuted,
    mutedPubkeys,
    privateMutedPubkeys,
    mutedHashtags,
    privateMutedHashtags,
    mutedWords,
    privateMutedWords,
  ])

  const navHints = useMemo(() => {
    const hints = extractNeventHintsFromBech32(bech32)
    return hints.relays.length > 0 || hints.author
      ? {
          hintRelays: hints.relays,
          hintAuthors: hints.author ? [hints.author] : [],
        }
      : undefined
  }, [bech32])

  if (hiddenQuoted) {
    return (
      <div className="px-2.5 py-1.5 rounded-xl bg-fw-surface-2/60 border border-fw-outline-variant text-[11px] text-fw-muted italic">
        Quoted note hidden (muted or deleted)
      </div>
    )
  }

  const safeHintRelays = useMemo(
    () =>
      extractNeventHintsFromBech32(bech32)
        .relays.map((r) => sanitizeOutboxRelayUrl(r))
        .filter((r): r is string => Boolean(r)),
    [bech32],
  )

  if (!quoted) {
    const canOfferHintRetry = !loading && !allowRelayHints && !strictRelayOnly && safeHintRelays.length > 0
    return (
      <div className="space-y-1">
        <Link
          to={`/e/${cleanId}`}
          state={navHints}
          onClick={(e) => e.stopPropagation()}
          className={`flex items-center gap-1.5 rounded-xl bg-fw-surface-2/80 hover:bg-fw-surface-2 border border-fw-outline-variant hover:border-fw-primary/50 text-fw-accent-text transition ${
            compact ? 'px-2 py-1 text-[10px]' : 'px-2.5 py-1.5 text-[11px]'
          }`}
        >
          <MessageSquareText className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate font-mono">
            {loading ? 'Loading note' : 'Open note'} · {bech32.slice(0, 16)}…
          </span>
        </Link>
        {canOfferHintRetry && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setLoading(true)
              void fetchQuotedEventOnce(cleanId, bech32, { allowRelayHints: true }).finally(() => {
                setLoading(false)
              })
            }}
            className="text-[10px] text-fw-muted hover:text-fw-accent-text hover:underline cursor-pointer"
          >
            Try relay hint ({getHostname(safeHintRelays[0])} — connects to sender-suggested relay)
          </button>
        )}
      </div>
    )
  }

  const authorName =
    authorProfile?.display_name || authorProfile?.name || `${quoted.pubkey.slice(0, 10)}…`
  const cleanedText = quoted.content
    .replace(/https?:\/\/\S+\.(?:png|jpe?g|gif|webp|avif|jxl|mp4|webm|mov|m4v)([?#]\S*)?/gi, '')
    .trim()
  const displayText = cleanedText || (firstImage || firstVideo || firstYoutube ? '' : quoted.content)

  const renderMediaPreview = () => {
    if (firstImage) {
      const safeImg = sanitizePublicHttpsUrl(firstImage.url)
      if (!safeImg) return null
      const allowed = effectiveAutoMedia || Boolean(revealedMediaUrls?.has(safeImg))
      if (!allowed) {
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onRevealMedia?.(safeImg)
            }}
            className="mt-1.5 w-full px-2 py-1.5 rounded-lg bg-fw-surface-0 hover:bg-fw-surface-2 border border-fw-outline-variant text-left flex items-center gap-1.5 text-[11px] text-fw-text-secondary hover:text-fw-text transition cursor-pointer"
          >
            <Eye className="w-3 h-3 text-fw-success-text shrink-0" />
            <span className="truncate">
              Show quoted image ({getHostname(safeImg)} — reveals IP)
            </span>
          </button>
        )
      }
      if (onOpenLightbox) {
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onOpenLightbox({ ...firstImage, url: safeImg })
            }}
            className="mt-1.5 block rounded-lg overflow-hidden border border-fw-outline-variant bg-fw-surface-0 hover:border-fw-primary/60 transition cursor-pointer"
          >
            <img
              src={safeImg}
              alt={firstImage.alt || 'Quoted media'}
              loading="lazy"
              referrerPolicy="no-referrer"
              className={`${compact ? 'max-h-24' : 'max-h-36'} max-w-full object-contain`}
            />
          </button>
        )
      }
      return (
        <img
          src={safeImg}
          alt={firstImage.alt || 'Quoted media'}
          loading="lazy"
          referrerPolicy="no-referrer"
          className={`mt-1.5 rounded-lg ${compact ? 'max-h-24' : 'max-h-36'} max-w-full object-contain border border-fw-outline-variant bg-fw-surface-0`}
        />
      )
    }

    if (firstVideo) {
      const safeVid = sanitizePublicHttpsUrl(firstVideo.url)
      if (!safeVid) return null
      const allowed = effectiveAutoMedia || Boolean(revealedMediaUrls?.has(safeVid))
      if (!allowed) {
        return (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              onRevealMedia?.(safeVid)
            }}
            className="mt-1.5 w-full px-2 py-1.5 rounded-lg bg-fw-surface-0 hover:bg-fw-surface-2 border border-fw-outline-variant text-left flex items-center gap-1.5 text-[11px] text-fw-text-secondary hover:text-fw-text transition cursor-pointer"
          >
            <Eye className="w-3 h-3 text-fw-success-text shrink-0" />
            <span className="truncate">
              Show quoted video ({getHostname(safeVid)} — reveals IP)
            </span>
          </button>
        )
      }
      return (
        <video
          src={withVideoPreviewFragment(safeVid)}
          poster={firstVideo.poster}
          controls
          playsInline
          preload="metadata"
          className={`mt-1.5 rounded-lg ${compact ? 'max-h-24' : 'max-h-36'} max-w-full border border-fw-outline-variant bg-black`}
        />
      )
    }

    if (firstYoutube && allowAutoMedia) {
      return (
        <div className="mt-1.5">
          <YouTubeCard video={firstYoutube} compact />
        </div>
      )
    }

    return null
  }

  return (
    <div
      role="link"
      tabIndex={0}
      onClick={(e) => {
        e.stopPropagation()
        const target = e.target as HTMLElement | null
        if (target?.closest('a, button, video, audio, iframe, input')) return
        navigate(`/e/${cleanId}`, navHints ? { state: navHints } : undefined)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          e.stopPropagation()
          navigate(`/e/${cleanId}`, navHints ? { state: navHints } : undefined)
        }
      }}
      className={`rounded-xl bg-fw-surface-2/85 border border-fw-outline-variant hover:border-fw-primary/50 transition cursor-pointer ${
        compact ? 'p-2 text-[11px]' : 'p-2.5 text-xs'
      }`}
    >
      <div className="flex items-center gap-1.5 min-w-0 mb-1">
        <Avatar
          src={authorProfile?.picture}
          pubkey={quoted.pubkey}
          name={authorName}
          size="sm"
          disableHoverPreview={compact}
        />
        <span className="font-semibold text-fw-text-secondary truncate">
          <EmoteText
            text={authorName}
            emojiMap={buildEmojiMapFromRecord(authorProfile?.emojis)}
            sizeClass="w-3.5 h-3.5 mx-0.5"
          />
        </span>
        <span className="text-[10px] text-fw-muted shrink-0">
          · {formatRelativeTime(quoted.created_at)}
        </span>
      </div>
      {displayText && (
        <p
          className={`text-fw-text whitespace-pre-wrap break-words leading-snug ${
            compact ? 'line-clamp-2 text-[11px]' : 'line-clamp-3 text-xs'
          }`}
        >
          <EmoteText text={displayText} emojiMap={extractNip30EmojiMap(quoted.tags)} sizeClass="w-3.5 h-3.5 mx-0.5" />
        </p>
      )}
      {renderMediaPreview()}
    </div>
  )
})
