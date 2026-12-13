import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import {
  ArrowDownLeft,
  ArrowUpRight,
  Flame,
  Heart,
  Loader2,
  MessageCircle,
  Repeat2,
  Search,
  Sparkles,
  X,
  Zap,
} from 'lucide-react'
import { formatCompactCount, formatRelativeTime } from '../lib/format'
import { buildEmojiMapFromRecord } from '../lib/emotes/nip30'
import { nostrPool } from '../lib/nostr/pool'
import {
  buildProfileReactionEntries,
  buildProfileZapActivity,
  filterProfileNotesByQuery,
  rankPopularProfilePosts,
} from '../lib/nostr/profileView'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useProfileViewStore } from '../lib/store/useProfileViewStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { Avatar } from './Avatar'
import { EmoteText } from './emotes/EmoteText'

interface ProfileSidebarProps {
  pubkey: string
}

const NIP50_SEARCH_RELAYS = ['wss://relay.nostr.band', 'wss://search.nos.today']

function stripPreviewText(raw: string): string {
  return raw
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/nostr:[0-9a-z]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function formatShortAuthor(
  pk: string,
  profiles: ReturnType<typeof useNostrStore.getState>['profiles'],
): string {
  const p = profiles[pk]
  if (p?.display_name) return p.display_name
  if (p?.name) return p.name
  try {
    return `${nip19.npubEncode(pk).slice(0, 12)}…`
  } catch {
    return `${pk.slice(0, 10)}…`
  }
}

export function ProfileSidebar({ pubkey: rawPubkey }: ProfileSidebarProps) {
  const pubkey = rawPubkey.trim().toLowerCase()
  const profile = useNostrStore((s) => s.profiles[pubkey])
  const profiles = useNostrStore((s) => s.profiles)
  const eventsMap = useNostrStore((s) => s.events)
  const reactionCounts = useNostrStore((s) => s.reactionCounts)
  const repostCounts = useNostrStore((s) => s.repostCounts)
  const replyCounts = useNostrStore((s) => s.replyCounts)
  const zapTotalsSats = useNostrStore((s) => s.zapTotalsSats)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const deletedByAuthor = useNostrStore((s) => s.deletedByAuthor)
  const ingestEventsBatch = useNostrStore((s) => s.ingestEventsBatch)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const relays = useSettingsStore((s) => s.relays)
  const strictRelayOnly = useSettingsStore((s) => s.strictRelayOnly)
  const allowPublicNip50Search = useSettingsStore((s) => s.allowPublicNip50Search)

  const activePubkey = useProfileViewStore((s) => s.activePubkey)
  const storeLoadedEvents = useProfileViewStore((s) => s.loadedEvents)
  const storeQueryRelays = useProfileViewStore((s) => s.queryRelays)
  const searchQuery = useProfileViewStore((s) =>
    s.activePubkey === pubkey ? s.searchQuery : '',
  )
  const setSearchQuery = useProfileViewStore((s) => s.setSearchQuery)

  const loadedEvents = useMemo(() => {
    if (activePubkey === pubkey && storeLoadedEvents.length > 0) return storeLoadedEvents
    return Object.values(eventsMap).filter(
      (ev) =>
        ev.pubkey.toLowerCase() === pubkey &&
        (ev.kind === 1 || ev.kind === 6 || ev.kind === 20 || ev.kind === 21 || ev.kind === 22),
    )
  }, [activePubkey, pubkey, storeLoadedEvents, eventsMap])

  const sidebarRelays = useMemo(
    () =>
      [
        ...new Set([
          ...storeQueryRelays,
          ...relays.filter((r) => r.read).map((r) => r.url),
          ...userReadRelays,
        ]),
      ].slice(0, 8),
    [storeQueryRelays, relays, userReadRelays],
  )

  const [zapFilter, setZapFilter] = useState<'all' | 'received' | 'sent'>('all')
  const [receivedZaps, setReceivedZaps] = useState<Event[]>([])
  const [sentZaps, setSentZaps] = useState<Event[]>([])
  const [reactionEvents, setReactionEvents] = useState<Event[]>([])
  const [activityLoading, setActivityLoading] = useState(true)

  const [relaySearchBusy, setRelaySearchBusy] = useState(false)
  const [relaySearchResults, setRelaySearchResults] = useState<Event[]>([])
  const [relaySearchTerm, setRelaySearchTerm] = useState('')
  const searchAbortRef = useRef<AbortController | null>(null)

  const displayName = formatShortAuthor(pubkey, profiles)

  // Reset search results on profile or query clear
  useEffect(() => {
    setRelaySearchResults([])
    setRelaySearchTerm('')
    setZapFilter('all')
  }, [pubkey])

  useEffect(() => {
    if (!searchQuery.trim()) {
      searchAbortRef.current?.abort()
      setRelaySearchBusy(false)
      setRelaySearchResults([])
      setRelaySearchTerm('')
    }
  }, [searchQuery])

  // Fetch recent received zaps, sent zaps, and kind:7 reactions for this profile
  useEffect(() => {
    if (!pubkey || sidebarRelays.length === 0) {
      setActivityLoading(false)
      return
    }
    const controller = new AbortController()
    const { signal } = controller
    setActivityLoading(true)
    setReceivedZaps([])
    setSentZaps([])
    setReactionEvents([])

    void Promise.all([
      nostrPool.queryFast(
        sidebarRelays,
        { kinds: [9735], '#p': [pubkey], limit: 20 },
        { maxWaitMs: 3000, eoseGraceMs: 300, signal },
      ),
      nostrPool.queryFast(
        sidebarRelays,
        { kinds: [9735], '#P': [pubkey], limit: 20 },
        { maxWaitMs: 3000, eoseGraceMs: 300, signal },
      ),
      nostrPool.queryFast(
        sidebarRelays,
        { kinds: [7], authors: [pubkey], limit: 20 },
        { maxWaitMs: 3000, eoseGraceMs: 300, signal },
      ),
    ])
      .then(([recd, sent, reacts]) => {
        if (signal.aborted) return
        setReceivedZaps(recd as Event[])
        setSentZaps(sent as Event[])
        setReactionEvents(reacts as Event[])

        const zapParsed = buildProfileZapActivity(
          recd as Event[],
          sent as Event[],
          pubkey,
          12,
        )
        const reactParsed = buildProfileReactionEntries(reacts as Event[], pubkey, 8)

        const storeProfiles = useNostrStore.getState().profiles
        const missingAuthors = new Set<string>()
        for (const z of zapParsed.entries) {
          if (!storeProfiles[z.counterpartyPubkey]) missingAuthors.add(z.counterpartyPubkey)
        }
        for (const r of reactParsed) {
          if (r.targetPubkey && !storeProfiles[r.targetPubkey]) missingAuthors.add(r.targetPubkey)
        }
        if (missingAuthors.size > 0) void fetchProfiles([...missingAuthors])

        const storeEvents = useNostrStore.getState().events
        const missingNoteIds = [
          ...new Set(reactParsed.map((r) => r.targetEventId).filter((id) => !storeEvents[id])),
        ].slice(0, 8)
        if (missingNoteIds.length > 0) {
          void nostrPool
            .queryFast(
              sidebarRelays,
              { kinds: [1, 20, 21, 22], ids: missingNoteIds, limit: missingNoteIds.length },
              { maxWaitMs: 2500, eoseGraceMs: 250, signal },
            )
            .then((noteEvs) => {
              if (signal.aborted || noteEvs.length === 0) return
              ingestEventsBatch(noteEvs as Event[])
            })
        }
      })
      .finally(() => {
        if (!signal.aborted) setActivityLoading(false)
      })

    return () => {
      controller.abort()
    }
  }, [pubkey, sidebarRelays, fetchProfiles, ingestEventsBatch])

  const handleRelaySearch = async () => {
    const q = searchQuery.trim()
    if (q.length < 2) return
    searchAbortRef.current?.abort()
    const controller = new AbortController()
    searchAbortRef.current = controller
    setRelaySearchBusy(true)
    setRelaySearchTerm(q)
    try {
      const searchRelays =
        !strictRelayOnly && allowPublicNip50Search
          ? [...new Set([...sidebarRelays, ...NIP50_SEARCH_RELAYS])].slice(0, 6)
          : sidebarRelays.slice(0, 6)
      const res = await nostrPool.queryFast(
        searchRelays,
        { kinds: [1], authors: [pubkey], search: q, limit: 20 },
        { maxWaitMs: 3200, eoseGraceMs: 350, signal: controller.signal },
      )
      if (controller.signal.aborted) return
      const verified = (res as Event[]).filter(
        (ev) => ev.pubkey.toLowerCase() === pubkey && !isEventDeleted(ev),
      )
      if (verified.length > 0) ingestEventsBatch(verified)
      setRelaySearchResults(verified)
    } finally {
      if (!controller.signal.aborted) setRelaySearchBusy(false)
    }
  }

  const localSearchMatches = useMemo(() => {
    if (!searchQuery.trim()) return []
    const searchable = loadedEvents.filter(
      (ev) => !isEventDeleted(ev) && ev.pubkey.toLowerCase() === pubkey,
    )
    return filterProfileNotesByQuery(searchable, searchQuery)
  }, [loadedEvents, searchQuery, pubkey, deletedByAuthor, isEventDeleted])

  const quickSearchPreview = useMemo(() => {
    const map = new Map<string, Event>()
    for (const ev of localSearchMatches) map.set(ev.id, ev)
    if (relaySearchTerm === searchQuery.trim()) {
      for (const ev of relaySearchResults) {
        if (!map.has(ev.id)) map.set(ev.id, ev)
      }
    }
    return [...map.values()].sort((a, b) => b.created_at - a.created_at).slice(0, 4)
  }, [localSearchMatches, relaySearchResults, relaySearchTerm, searchQuery])

  const popularPosts = useMemo(
    () =>
      rankPopularProfilePosts({
        events: loadedEvents,
        authorPubkey: pubkey,
        reactionCounts,
        repostCounts,
        replyCounts,
        zapTotalsSats,
        isEventDeleted,
        limit: 5,
      }),
    [
      loadedEvents,
      pubkey,
      reactionCounts,
      repostCounts,
      replyCounts,
      zapTotalsSats,
      deletedByAuthor,
      isEventDeleted,
    ],
  )

  const zapActivity = useMemo(
    () => buildProfileZapActivity(receivedZaps, sentZaps, pubkey, 12),
    [receivedZaps, sentZaps, pubkey],
  )

  const filteredZapRows = useMemo(() => {
    const rows =
      zapFilter === 'all'
        ? zapActivity.entries
        : zapActivity.entries.filter((z) => z.direction === zapFilter)
    return rows.slice(0, 6)
  }, [zapActivity.entries, zapFilter])

  const reactionRows = useMemo(
    () => buildProfileReactionEntries(reactionEvents, pubkey, 6),
    [reactionEvents, pubkey],
  )

  return (
    <div className="space-y-3.5">
      {/* 1. Search User's Posts */}
      <section className="rounded-2xl bg-fw-surface-1 border border-fw-outline-variant p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-fw-muted flex items-center gap-1.5">
            <Search className="w-3.5 h-3.5 text-fw-accent-text" />
            <span>Search Posts</span>
          </span>
          {searchQuery.trim() && (
            <span className="text-[11px] text-fw-muted tabular-nums">
              {localSearchMatches.length} loaded
            </span>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            void handleRelaySearch()
          }}
          className="relative"
        >
          <Search className="w-3.5 h-3.5 text-fw-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={`Search ${displayName}'s posts…`}
            className="w-full pl-8 pr-7 py-1.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text placeholder:text-fw-muted focus:outline-none focus:border-fw-primary"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear post search"
              className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 text-fw-muted hover:text-fw-text cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </form>

        {searchQuery.trim().length >= 2 && (
          <div className="space-y-2">
            <button
              type="button"
              disabled={relaySearchBusy}
              onClick={() => void handleRelaySearch()}
              className="w-full py-1.5 px-2.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-2 border border-fw-outline-variant text-[11px] font-medium text-fw-text-secondary flex items-center justify-center gap-1.5 transition cursor-pointer disabled:opacity-50"
            >
              {relaySearchBusy ? (
                <Loader2 className="w-3 h-3 animate-spin text-fw-accent-text" />
              ) : (
                <Sparkles className="w-3 h-3 text-fw-accent-text" />
              )}
              <span>{relaySearchBusy ? 'Searching relays…' : 'Search relays for older posts'}</span>
            </button>

            {quickSearchPreview.length > 0 ? (
              <div className="space-y-1.5">
                {quickSearchPreview.map((ev) => {
                  const snippet = stripPreviewText(ev.content) || '[Media post]'
                  return (
                    <Link
                      key={ev.id}
                      to={`/e/${ev.id}`}
                      className="block p-2 rounded-xl bg-fw-surface-2/75 hover:bg-fw-surface-2 border border-fw-outline-variant hover:border-fw-primary/40 transition"
                    >
                      <p className="text-xs text-fw-text line-clamp-2 break-words">{snippet}</p>
                      <span className="text-[10px] text-fw-muted mt-1 block">
                        {formatRelativeTime(ev.created_at)}
                      </span>
                    </Link>
                  )
                })}
              </div>
            ) : relaySearchTerm === searchQuery.trim() && !relaySearchBusy ? (
              <p className="text-[11px] text-fw-muted text-center py-1">No matching posts found.</p>
            ) : null}
          </div>
        )}
      </section>

      {/* 2. Recently Popular Posts */}
      <section className="rounded-2xl bg-fw-surface-1 border border-fw-outline-variant p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-fw-muted flex items-center gap-1.5">
            <Flame className="w-3.5 h-3.5 text-fw-accent-text" />
            <span>Popular Posts</span>
          </span>
          {profile?.name && (
            <span className="text-[10px] text-fw-muted truncate max-w-[120px]">@{profile.name}</span>
          )}
        </div>

        {popularPosts.length === 0 ? (
          <p className="text-xs text-fw-muted py-2">
            No engaged posts in the loaded window yet.
          </p>
        ) : (
          <div className="space-y-2">
            {popularPosts.map(({ event, zapSats, likes, reposts, replies }) => {
              const snippet = stripPreviewText(event.content) || '[Media / Attachment]'
              return (
                <Link
                  key={event.id}
                  to={`/e/${event.id}`}
                  className="block p-2.5 rounded-xl bg-fw-surface-2/75 hover:bg-fw-surface-2 border border-fw-outline-variant hover:border-fw-primary/40 transition group"
                >
                  <p className="text-xs text-fw-text group-hover:text-fw-text line-clamp-3 break-words leading-relaxed">
                    {snippet}
                  </p>
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-fw-muted">
                    <div className="flex items-center gap-2.5">
                      {zapSats > 0 && (
                        <span className="inline-flex items-center gap-0.5 text-fw-zap-text font-semibold tabular-nums">
                          <Zap className="w-2.5 h-2.5" />
                          {formatCompactCount(zapSats)}
                        </span>
                      )}
                      {likes > 0 && (
                        <span className="inline-flex items-center gap-0.5 tabular-nums">
                          <Heart className="w-2.5 h-2.5 text-fw-liked-text" />
                          {formatCompactCount(likes)}
                        </span>
                      )}
                      {reposts > 0 && (
                        <span className="inline-flex items-center gap-0.5 tabular-nums">
                          <Repeat2 className="w-2.5 h-2.5 text-fw-success-text" />
                          {formatCompactCount(reposts)}
                        </span>
                      )}
                      {replies > 0 && (
                        <span className="inline-flex items-center gap-0.5 tabular-nums">
                          <MessageCircle className="w-2.5 h-2.5 text-fw-sky-blue" />
                          {formatCompactCount(replies)}
                        </span>
                      )}
                    </div>
                    <span className="shrink-0">{formatRelativeTime(event.created_at)}</span>
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </section>

      {/* 3. Recent Zaps Sent / Received */}
      <section className="rounded-2xl bg-fw-surface-1 border border-fw-outline-variant p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-fw-muted flex items-center gap-1.5">
            <Zap className="w-3.5 h-3.5 text-fw-zap-text" />
            <span>Recent Zaps</span>
          </span>
          <div className="inline-flex items-center rounded-lg bg-fw-surface-0 border border-fw-outline-variant p-0.5 text-[10px] font-semibold">
            {(['all', 'received', 'sent'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setZapFilter(mode)}
                className={`px-1.5 py-0.5 rounded-md transition cursor-pointer ${
                  zapFilter === mode
                    ? 'bg-fw-primary/20 text-fw-accent-text'
                    : 'text-fw-muted hover:text-fw-text'
                }`}
              >
                {mode === 'all' ? 'All' : mode === 'received' ? 'Recd' : 'Sent'}
              </button>
            ))}
          </div>
        </div>

        {(zapActivity.receivedSats > 0 || zapActivity.sentSats > 0) && (
          <div className="flex items-center justify-between text-[11px] px-2 py-1 rounded-lg bg-fw-surface-0 border border-fw-outline-variant">
            <span className="inline-flex items-center gap-1 text-fw-success-text tabular-nums">
              <ArrowDownLeft className="w-3 h-3" />
              {formatCompactCount(zapActivity.receivedSats)} recd
            </span>
            <span className="inline-flex items-center gap-1 text-fw-accent-text tabular-nums">
              <ArrowUpRight className="w-3 h-3" />
              {formatCompactCount(zapActivity.sentSats)} sent
            </span>
          </div>
        )}

        {activityLoading && zapActivity.entries.length === 0 ? (
          <div className="py-4 flex justify-center">
            <Loader2 className="w-4 h-4 animate-spin text-fw-accent-text" />
          </div>
        ) : filteredZapRows.length === 0 ? (
          <p className="text-xs text-fw-muted py-1">
            No {zapFilter === 'all' ? '' : `${zapFilter} `}zaps found.
          </p>
        ) : (
          <div className="space-y-1.5">
            {filteredZapRows.map((z) => {
              const cpName = formatShortAuthor(z.counterpartyPubkey, profiles)
              const cpProfile = profiles[z.counterpartyPubkey]
              const href = z.targetEventId ? `/e/${z.targetEventId}` : `/p/${z.counterpartyPubkey}`
              return (
                <Link
                  key={`${z.direction}-${z.id}`}
                  to={href}
                  className="flex items-start gap-2 p-2 rounded-xl bg-fw-surface-2/70 hover:bg-fw-surface-2 border border-fw-outline-variant hover:border-fw-zap/40 transition"
                >
                  <Avatar
                    src={cpProfile?.picture}
                    pubkey={z.counterpartyPubkey}
                    name={cpName}
                    size="sm"
                    disableHoverPreview
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-semibold text-fw-text truncate">{cpName}</span>
                      <span
                        className={`text-[10px] font-bold tabular-nums inline-flex items-center gap-0.5 shrink-0 ${
                          z.direction === 'received' ? 'text-fw-success-text' : 'text-fw-accent-text'
                        }`}
                      >
                        {z.direction === 'received' ? (
                          <ArrowDownLeft className="w-2.5 h-2.5" />
                        ) : (
                          <ArrowUpRight className="w-2.5 h-2.5" />
                        )}
                        {formatCompactCount(z.sats)} ⚡
                      </span>
                    </div>
                    {z.comment ? (
                      <p className="text-[11px] text-fw-text-secondary truncate">
                        <EmoteText
                          text={z.comment}
                          emojiMap={buildEmojiMapFromRecord(cpProfile?.emojis)}
                        />
                      </p>
                    ) : (
                      <p className="text-[10px] text-fw-muted">{formatRelativeTime(z.createdAt)}</p>
                    )}
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </section>

      {/* 4. Recent Reactions */}
      <section className="rounded-2xl bg-fw-surface-1 border border-fw-outline-variant p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-fw-muted flex items-center gap-1.5">
            <Heart className="w-3.5 h-3.5 text-fw-liked-text" />
            <span>Recent Reactions</span>
          </span>
          {reactionRows.length > 0 && (
            <span className="text-[10px] text-fw-muted">{reactionRows.length} recent</span>
          )}
        </div>

        {activityLoading && reactionRows.length === 0 ? (
          <div className="py-4 flex justify-center">
            <Loader2 className="w-4 h-4 animate-spin text-fw-accent-text" />
          </div>
        ) : reactionRows.length === 0 ? (
          <p className="text-xs text-fw-muted py-1">No recent reactions loaded.</p>
        ) : (
          <div className="space-y-1.5">
            {reactionRows.map((r) => {
              const targetNote = eventsMap[r.targetEventId]
              const authorPk = targetNote?.pubkey.toLowerCase() ?? r.targetPubkey
              const authorLabel = authorPk ? formatShortAuthor(authorPk, profiles) : 'Note'
              const snippet = targetNote
                ? stripPreviewText(targetNote.content) || '[Media post]'
                : 'View reacted note'
              return (
                <Link
                  key={r.id}
                  to={`/e/${r.targetEventId}`}
                  className="flex items-start gap-2 p-2 rounded-xl bg-fw-surface-2/70 hover:bg-fw-surface-2 border border-fw-outline-variant hover:border-rose-400/35 transition"
                >
                  <span className="w-6 h-6 rounded-lg bg-fw-surface-0 border border-fw-outline-variant flex items-center justify-center text-xs shrink-0">
                    {r.emoji}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-1.5">
                      <span className="text-[11px] font-semibold text-fw-text truncate">
                        {authorLabel}
                      </span>
                      <span className="inline-flex items-center gap-1 shrink-0">
                        {r.blockHeight != null && (
                          <>
                            <span
                              className="text-[10px] font-mono tabular-nums text-fw-muted"
                              title={`Reacted at Bitcoin block ${r.blockHeight.toLocaleString()}`}
                            >
                              {r.blockHeight.toLocaleString()}
                            </span>
                            <span className="text-[10px] text-fw-muted" aria-hidden="true">·</span>
                          </>
                        )}
                        <span className="text-[10px] text-fw-muted">
                          {formatRelativeTime(r.createdAt)}
                        </span>
                      </span>
                    </div>
                    <p className="text-[11px] text-fw-muted truncate">{snippet}</p>
                  </div>
                </Link>
              )
            })}
          </div>
        )}
      </section>
    </div>
  )
}
