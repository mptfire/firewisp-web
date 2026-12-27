import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Globe,
  LayoutList,
  Loader2,
  MessageSquare,
  RefreshCw,
  Rows3,
  Search,
  ShieldCheck,
  User,
  X,
} from 'lucide-react'
import type { Event } from 'nostr-tools/pure'
import { formatRelativeTime } from '../lib/format'
import { buildEmojiMapFromRecord, extractNip30EmojiMap } from '../lib/emotes/nip30'
import { extractReplyRefs } from '../lib/nostr/content'
import { classifyNotification } from '../lib/nostr/notificationClassifier'
import { notificationLinkTarget } from '../lib/nostr/notificationLink'
import { nostrPool } from '../lib/nostr/pool'
import { evaluateNoteSpam } from '../lib/nostr/spamFilter'
import { evaluateWotStatus, type Nip85TrustScore, type WotEntry } from '../lib/nostr/wot'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useWotStore } from '../lib/store/useWotStore'
import { Avatar } from './Avatar'
import { EmoteText } from './emotes/EmoteText'
import { NoteCard } from './NoteCard'

export type ConversationScope = 'mine' | 'global'
export type ConversationDensity = 'compact' | 'expanded'

export interface ConversationEntry {
  event: Event
  isOwn: boolean
  isReply: boolean
  targetPath: string
  previewText: string
}

const CONVERSATION_KINDS = new Set([1, 1111, 1311])
const METADATA_ONLY_HOST_RE = /^wss:\/\/purplepag\.es(?:\/|$)/i

function compactConversationPreview(raw: string): string {
  return raw
    .replace(/https?:\/\/\S+/gi, '[link]')
    .replace(/nostr:(?:nevent|note|naddr)1[0-9a-z]+/gi, '[note]')
    .replace(/\s+/g, ' ')
    .trim()
}

export function buildConversationEntries(params: {
  pubkey: string
  scope?: ConversationScope
  events: Record<string, Event>
  notificationIds: readonly string[]
  follows: readonly string[]
  profiles: Record<string, { name?: string; display_name?: string; nip05?: string }>
  query: string
  wotOnly: boolean
  spamFilterEnabled: boolean
  isEventDeleted: (ev: Event) => boolean
  isEventMuted: (ev: Event) => boolean
  wotEntries: Record<string, WotEntry>
  muteCounts: Record<string, number>
  wotMinVouches: number
  nip85Enabled: boolean
  nip85Scores: Record<string, Nip85TrustScore>
  nip85MinRank: number
  wotCollectiveMuteDownrank: boolean
  wotCollectiveMuteThreshold: number
}): { entries: ConversationEntry[]; spamBlocked: number } {
  const scope: ConversationScope = params.scope ?? 'mine'
  const myPk = params.pubkey.toLowerCase()
  const followSet = new Set(params.follows.map((f) => f.toLowerCase()))
  const notifIdSet = new Set(params.notificationIds)
  const q = params.query.trim().toLowerCase()

  const candidates: Event[] = []
  const seenIds = new Set<string>()

  for (const ev of Object.values(params.events)) {
    if (!ev || !CONVERSATION_KINDS.has(ev.kind)) continue
    if (seenIds.has(ev.id)) continue
    const author = ev.pubkey.toLowerCase()
    const isOwn = Boolean(myPk) && author === myPk

    if (scope === 'mine') {
      if (!myPk) continue
      const tagsMe = ev.tags.some((t) => t[0] === 'p' && t[1]?.toLowerCase() === myPk)
      if (!isOwn && !tagsMe && !notifIdSet.has(ev.id)) continue
    } else {
      // Global conversations: surface active multi-party reply threads across Nostr
      // (kind:1 notes with reply/root `e` references or NIP-22 kind:1111 replies),
      // excluding standalone broadcast monologues.
      const refs = extractReplyRefs(ev)
      const isGlobalReply = Boolean(refs.replyId || refs.rootId || ev.kind === 1111)
      if (!isGlobalReply) continue
    }

    seenIds.add(ev.id)
    candidates.push(ev)
  }

  candidates.sort((a, b) => b.created_at - a.created_at)

  const spamSeenContent = new Map<string, Set<string>>()
  const spamAuthorCounts = new Map<string, number>()
  let spamBlocked = 0
  const entries: ConversationEntry[] = []

  for (const ev of candidates) {
    if (params.isEventDeleted(ev) || params.isEventMuted(ev)) continue
    const isOwn = Boolean(myPk) && ev.pubkey.toLowerCase() === myPk

    if (!isOwn && params.spamFilterEnabled) {
      const verdict = evaluateNoteSpam(ev, {
        myPubkey: myPk,
        follows: followSet,
        seenContentAuthors: spamSeenContent,
        authorCounts: spamAuthorCounts,
        maxPerAuthor: 5,
      })
      if (verdict.isSpam) {
        spamBlocked++
        continue
      }
    }

    if (!isOwn && params.wotOnly && myPk) {
      const wot = evaluateWotStatus({
        targetPubkey: ev.pubkey,
        myPubkey: myPk,
        followsSet: followSet,
        entries: params.wotEntries,
        muteCounts: params.muteCounts,
        minVouches: params.wotMinVouches,
        nip85Scores: params.nip85Enabled ? params.nip85Scores : undefined,
        nip85MinRank: params.nip85MinRank,
        collectiveMuteDownrank: params.wotCollectiveMuteDownrank,
        collectiveMuteThreshold: params.wotCollectiveMuteThreshold,
      })
      if (!wot.trusted) continue
    }

    const previewText = compactConversationPreview(ev.content) || '(media / note)'
    if (q) {
      const p = params.profiles[ev.pubkey]
      const hay = `${p?.display_name ?? ''} ${p?.name ?? ''} ${p?.nip05 ?? ''} ${ev.content}`.toLowerCase()
      if (!hay.includes(q)) continue
    }

    const cls = myPk ? classifyNotification(ev, { ownPubkey: myPk, events: params.events }) : null
    const targetPath =
      scope === 'global' || isOwn || !cls
        ? `/e/${ev.id}`
        : notificationLinkTarget(ev, cls, params.events, ev.pubkey)
    const refs = extractReplyRefs(ev)
    const isReply = Boolean(refs.replyId || refs.rootId || ev.kind === 1111 || ev.kind === 1311)

    entries.push({
      event: ev,
      isOwn,
      isReply,
      targetPath,
      previewText,
    })
  }

  return { entries, spamBlocked }
}

/**
 * Conversations feed (between Favorites and Trending):
 * - Sub-split: "My Conversations" (own threads + mentions/replies) & "Global" (active Nostr reply threads)
 * - Density toggle: "Compact" (default scannable 1–2 line rows) & "Expanded" (full NoteCard view)
 * - Guarded by Fire Wisp's spam filter, mute lists, and optional WoT gate.
 * - Fetches strictly on-demand (tab/scope switch or manual Refresh — zero background polling).
 */
export function ConversationsFeed() {
  const navigate = useNavigate()
  const pubkey = useAuthStore((s) => s.pubkey)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const events = useNostrStore((s) => s.events)
  const notificationIds = useNostrStore((s) => s.notificationIds)
  const follows = useNostrStore((s) => s.follows)
  const profiles = useNostrStore((s) => s.profiles)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const isEventMuted = useNostrStore((s) => s.isEventMuted)
  const ingestEvent = useNostrStore((s) => s.ingestEvent)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)

  const spamFilterEnabled = useSettingsStore((s) => s.spamFilterEnabled)
  const wotMinVouches = useSettingsStore((s) => s.wotMinVouches)
  const nip85Enabled = useSettingsStore((s) => s.nip85Enabled)
  const nip85MinRank = useSettingsStore((s) => s.nip85MinRank)
  const wotCollectiveMuteDownrank = useSettingsStore((s) => s.wotCollectiveMuteDownrank)
  const wotCollectiveMuteThreshold = useSettingsStore((s) => s.wotCollectiveMuteThreshold)
  const getReadRelays = useSettingsStore((s) => s.getReadRelays)

  const wotEntries = useWotStore((s) => s.entries)
  const muteCounts = useWotStore((s) => s.muteCounts)
  const nip85Scores = useWotStore((s) => s.nip85Scores)

  const [scope, setScope] = useState<ConversationScope>(() => (pubkey ? 'mine' : 'global'))
  const [density, setDensity] = useState<ConversationDensity>('compact')
  const [query, setQuery] = useState('')
  const [wotOnly, setWotOnly] = useState(false)
  const [loading, setLoading] = useState(false)
  const [visibleLimit, setVisibleLimit] = useState(50)
  const fetchedKeysRef = useRef<Set<string>>(new Set())

  const loadConversations = useCallback(
    async (targetScope: ConversationScope) => {
      const relays = [
        ...new Set(
          [...getReadRelays(), ...userReadRelays].filter((u) => !METADATA_ONLY_HOST_RE.test(u)),
        ),
      ].slice(0, 10)
      if (relays.length === 0) return

      if (targetScope === 'mine' && !pubkey) return

      setLoading(true)
      try {
        const fetched: Event[] = []
        if (targetScope === 'mine' && pubkey) {
          const [ownNotes, mentions] = await Promise.all([
            nostrPool.query(relays, { kinds: [1, 1111], authors: [pubkey], limit: 60 }, 4500),
            nostrPool.query(relays, { kinds: [1, 1111], '#p': [pubkey], limit: 80 }, 4500),
          ])
          fetched.push(...ownNotes, ...mentions)
        } else {
          const recent = await nostrPool.query(
            relays,
            { kinds: [1, 1111], limit: 140 },
            4500,
          )
          fetched.push(...recent)
        }

        const authors = new Set<string>()
        for (const ev of fetched) {
          ingestEvent(ev)
          authors.add(ev.pubkey)
        }
        if (authors.size > 0) {
          void fetchProfiles(Array.from(authors))
        }
      } catch {
        // keep existing cached items on relay timeout
      } finally {
        setLoading(false)
      }
    },
    [pubkey, getReadRelays, userReadRelays, ingestEvent, fetchProfiles],
  )

  useEffect(() => {
    const fetchKey = `${scope}:${pubkey ?? 'anon'}`
    if (fetchedKeysRef.current.has(fetchKey)) return
    if (scope === 'mine' && !pubkey) return
    fetchedKeysRef.current.add(fetchKey)
    void loadConversations(scope)
  }, [scope, pubkey, loadConversations])

  const { entries, spamBlocked } = useMemo(() => {
    if (scope === 'mine' && !pubkey) return { entries: [], spamBlocked: 0 }
    return buildConversationEntries({
      pubkey: pubkey ?? '',
      scope,
      events,
      notificationIds,
      follows,
      profiles,
      query,
      wotOnly: Boolean(pubkey) && wotOnly,
      spamFilterEnabled,
      isEventDeleted,
      isEventMuted,
      wotEntries,
      muteCounts,
      wotMinVouches,
      nip85Enabled,
      nip85Scores,
      nip85MinRank,
      wotCollectiveMuteDownrank,
      wotCollectiveMuteThreshold,
    })
  }, [
    scope,
    pubkey,
    events,
    notificationIds,
    follows,
    profiles,
    query,
    wotOnly,
    spamFilterEnabled,
    isEventDeleted,
    isEventMuted,
    wotEntries,
    muteCounts,
    wotMinVouches,
    nip85Enabled,
    nip85Scores,
    nip85MinRank,
    wotCollectiveMuteDownrank,
    wotCollectiveMuteThreshold,
  ])

  return (
    <div>
      {/* Scope sub-split (My Conversations | Global) + Density toggle (Compact | Expanded) */}
      <div className="px-4 py-2 border-b border-fw-outline-variant bg-fw-surface-0 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1" role="tablist" aria-label="Conversation scope">
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'mine'}
            onClick={() => {
              setScope('mine')
              setVisibleLimit(50)
            }}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer ${
              scope === 'mine'
                ? 'bg-fw-primary/15 text-fw-accent-text'
                : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-muted hover:text-fw-text'
            }`}
          >
            <User className="w-3.5 h-3.5" />
            <span>My Conversations</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={scope === 'global'}
            onClick={() => {
              setScope('global')
              setVisibleLimit(50)
            }}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition cursor-pointer ${
              scope === 'global'
                ? 'bg-fw-primary/15 text-fw-accent-text'
                : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-muted hover:text-fw-text'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Global</span>
          </button>
        </div>

        <div className="flex items-center gap-1" role="group" aria-label="Conversation density">
          <button
            type="button"
            aria-pressed={density === 'compact'}
            onClick={() => setDensity('compact')}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition cursor-pointer ${
              density === 'compact'
                ? 'bg-fw-surface-2 text-fw-text'
                : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-muted hover:text-fw-text'
            }`}
            title="Compact 1–2 line conversation rows"
          >
            <Rows3 className="w-3.5 h-3.5" />
            <span>Compact</span>
          </button>
          <button
            type="button"
            aria-pressed={density === 'expanded'}
            onClick={() => setDensity('expanded')}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition cursor-pointer ${
              density === 'expanded'
                ? 'bg-fw-surface-2 text-fw-text'
                : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-muted hover:text-fw-text'
            }`}
            title="Expanded full note cards with media and reply actions"
          >
            <LayoutList className="w-3.5 h-3.5" />
            <span>Expanded</span>
          </button>
        </div>
      </div>

      {/* Compact filter bar */}
      <div className="px-4 py-2.5 border-b border-fw-outline-variant bg-fw-surface-0 flex items-center gap-2 flex-wrap">
        <div className="flex-1 min-w-[180px] flex items-center gap-2 px-3 py-1.5 rounded-xl bg-fw-surface-1">
          <Search className="w-3.5 h-3.5 text-fw-muted shrink-0" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter by author or content…"
            aria-label="Filter conversations by author or content"
            className="flex-1 min-w-0 bg-transparent text-xs text-fw-text placeholder:text-fw-muted focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear filter"
              className="text-fw-muted hover:text-fw-text cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        {pubkey && (
          <button
            type="button"
            aria-pressed={wotOnly}
            onClick={() => setWotOnly((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition cursor-pointer shrink-0 ${
              wotOnly
                ? 'bg-emerald-500/20 text-fw-success-text'
                : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-muted hover:text-fw-text'
            }`}
            title="Only show conversations from authors inside your Web of Trust"
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>WoT only</span>
          </button>
        )}
        <button
          type="button"
          disabled={loading}
          onClick={() => void loadConversations(scope)}
          className="px-2.5 py-1.5 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 text-xs font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-50 shrink-0"
          title="Refresh conversations from relays"
        >
          {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          <span className="hidden sm:inline">Refresh</span>
        </button>
        {spamBlocked > 0 && (
          <span className="text-[11px] text-fw-muted tabular-nums">
            {spamBlocked} spam filtered
          </span>
        )}
      </div>

      {scope === 'mine' && !pubkey ? (
        <div className="py-16 px-6 text-center space-y-3">
          <MessageSquare className="w-8 h-8 text-fw-muted mx-auto" />
          <p className="text-sm text-fw-text-secondary font-medium">
            Sign in to view your personal conversations, or switch to Global to browse active Nostr threads.
          </p>
          <div className="flex items-center justify-center gap-2">
            <button
              type="button"
              onClick={openAuthModal}
              className="px-4 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer transition"
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => setScope('global')}
              className="px-4 py-2 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-text text-xs font-medium cursor-pointer transition"
            >
              Browse Global
            </button>
          </div>
        </div>
      ) : loading && entries.length === 0 ? (
        <div className="py-12 flex items-center justify-center gap-2 text-xs text-fw-muted">
          <Loader2 className="w-4 h-4 animate-spin text-fw-accent-text" />
          Loading {scope === 'global' ? 'global' : ''} conversations…
        </div>
      ) : entries.length === 0 ? (
        <div className="py-16 px-6 text-center space-y-2">
          <p className="text-sm text-fw-text-secondary font-medium">
            {query.trim()
              ? 'No conversations match that filter.'
              : wotOnly
                ? 'No WoT conversations found yet.'
                : 'No recent conversations loaded yet.'}
          </p>
        </div>
      ) : density === 'expanded' ? (
        <div className="divide-y divide-fw-outline-variant/60">
          {entries.slice(0, visibleLimit).map((item) => (
            <div key={item.event.id} className="fw-feed-item">
              <NoteCard event={item.event} />
            </div>
          ))}
          {visibleLimit < entries.length && (
            <div className="py-4 flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleLimit((n) => n + 50)}
                className="px-4 py-1.5 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 text-xs font-medium text-fw-text-secondary cursor-pointer transition"
              >
                Show more ({entries.length - visibleLimit} remaining)
              </button>
            </div>
          )}
        </div>
      ) : (
        <div className="divide-y divide-fw-outline-variant/60">
          {entries.slice(0, visibleLimit).map((item) => {
            const p = profiles[item.event.pubkey]
            const name = p?.display_name || p?.name || `${item.event.pubkey.slice(0, 10)}…`
            return (
              <div
                key={item.event.id}
                role="link"
                tabIndex={0}
                onClick={(e) => {
                  if ((e.target as HTMLElement).closest('a, button')) return
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                  navigate(item.targetPath)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault()
                    navigate(item.targetPath)
                  }
                }}
                className="flex items-start gap-2.5 px-4 py-2.5 hover:bg-fw-surface-1/70 transition cursor-pointer"
              >
                <Link
                  to={`/p/${item.event.pubkey}`}
                  onClick={(e) => e.stopPropagation()}
                  className="shrink-0 mt-0.5 rounded-full hover:opacity-90 transition-opacity"
                  aria-label={`View ${name} profile`}
                >
                  <Avatar src={p?.picture} pubkey={item.event.pubkey} name={name} size="xs" />
                </Link>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Link
                        to={`/p/${item.event.pubkey}`}
                        onClick={(e) => e.stopPropagation()}
                        className="text-xs font-semibold text-fw-text hover:text-fw-accent-text hover:underline truncate"
                      >
                        <EmoteText text={name} emojiMap={buildEmojiMapFromRecord(p?.emojis)} />
                      </Link>
                      {item.isOwn && (
                        <span className="px-1.5 py-0.5 rounded bg-fw-surface-2 text-[10px] font-medium text-fw-muted leading-none shrink-0">
                          You
                        </span>
                      )}
                      {item.event.kind === 1311 && (
                        <span className="px-1.5 py-0.5 rounded bg-red-500/15 text-[10px] font-medium text-fw-error-text leading-none shrink-0">
                          Live
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] text-fw-muted tabular-nums shrink-0">
                      {formatRelativeTime(item.event.created_at, { includeWeeks: false })}
                    </span>
                  </div>
                  <p className="text-xs text-fw-text-secondary line-clamp-2 mt-0.5 leading-snug break-words">
                    <EmoteText
                      text={item.previewText}
                      emojiMap={extractNip30EmojiMap(item.event.tags)}
                    />
                  </p>
                </div>
              </div>
            )
          })}
          {visibleLimit < entries.length && (
            <div className="py-4 flex justify-center">
              <button
                type="button"
                onClick={() => setVisibleLimit((n) => n + 50)}
                className="px-4 py-1.5 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 text-xs font-medium text-fw-text-secondary cursor-pointer transition"
              >
                Show more ({entries.length - visibleLimit} remaining)
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
