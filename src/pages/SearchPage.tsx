import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import {
  Archive,
  ArrowUp,
  Ban,
  BadgeCheck,
  Check,
  Clock,
  Download,
  Hash,
  Heart,
  List,
  Loader2,
  Lock,
  Radio,
  RefreshCw,
  Repeat2,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  Square,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
  Zap,
} from 'lucide-react'
import { extractEventBlockHeight } from '../lib/blockClock'
import { PROFILE_INDEXER_RELAYS } from '../lib/constants'
import { sanitizeRelayUrl } from '../lib/sanitize'
import { evaluateWotStatus } from '../lib/nostr/wot'
import { isRelayListFresh } from '../lib/nostr/outboxFetcher'
import { nostrPool } from '../lib/nostr/pool'
import { parseNip65RelayListEvent } from '../lib/nostr/relayHealth'
import { parseNip05Handle } from '../lib/nostr/nip05'
import { encodeLiveNaddr, parseLiveActivity, type LiveActivity } from '../lib/nostr/nip53'
import { selectLatestReplaceableEvent } from '../lib/nostr/profileView'
import {
  buildArchiveExportFilename,
  clearArchiveCache,
  computeArchiveQueryBounds,
  exportArchiveAsJsonl,
  exportArchiveAsText,
  extractArchiveYears,
  fetchArchiveEngagement,
  filterAndSortArchiveItems,
  getCachedArchive,
  isBoundsCovered,
  mergeAuthorArchiveRelays,
  parseBlockHeightFilter,
  scanAuthorArchive,
  setCachedArchive,
  type ArchiveBoundsInterval,
  type ArchiveDateRange,
  type ArchiveEngagementStats,
  type ArchiveMediaFilter,
  type ArchiveReplyFilter,
  type ArchiveRepostFilter,
  type ArchiveScanProgress,
  type ArchiveSortMode,
} from '../lib/nostr/archiveSearch'
import {
  filterEventsForSearch,
  findMatchingProfiles,
  matchProfilesLocally,
  resolveAuthorFromProfiles,
  resolveDirectPubkey,
  resolveNip05Pubkey,
  searchProfiles,
  type ProfileSearchHit,
} from '../lib/nostr/profileSearch'
import {
  addSearchHistoryItem,
  clearSearchHistory,
  extractMatchingHashtags,
  filterAndSortSearchNotes,
  getSearchRelays,
  loadSearchHistory,
  removeSearchHistoryItem,
  searchLiveStreams,
  type SearchDateRange,
  type SearchMediaFilter,
  type SearchReplyFilter,
  type SearchSortMode,
} from '../lib/nostr/searchHelpers'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useListsStore } from '../lib/store/useListsStore'
import { useLiveStore } from '../lib/store/useLiveStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useWotStore } from '../lib/store/useWotStore'
import { AddToListButton } from '../components/AddToListButton'
import { Avatar } from '../components/Avatar'
import { NoteCard } from '../components/NoteCard'
import { WotBadge } from '../components/WotBadge'

type SearchScope = 'all' | 'notes' | 'people' | 'hashtags' | 'live' | 'archive'

function formatArchiveDate(sec: number | null): string {
  if (!sec || !Number.isFinite(sec)) return ''
  return new Date(sec * 1000).toLocaleDateString(undefined, {
    month: 'short',
    year: 'numeric',
  })
}

function resolveDirectJump(raw: string): string | null {
  const q = raw.trim()
  const lower = q.toLowerCase()
  if (lower.startsWith('npub1') || lower.startsWith('nprofile1')) {
    return `/p/${q}`
  }
  if (lower.startsWith('naddr1')) {
    try {
      const dec = nip19.decode(lower)
      if (dec.type === 'naddr' && dec.data.kind === 30311) {
        return `/live/${lower}`
      }
    } catch {
      // fall through
    }
  }
  if (lower.startsWith('note1') || lower.startsWith('nevent1')) {
    try {
      const dec = nip19.decode(lower)
      if (dec.type === 'note') return `/e/${dec.data}`
      if (dec.type === 'nevent') return `/e/${dec.data.id}`
    } catch {
      // fall through
    }
  }
  if (/^[0-9a-f]{64}$/i.test(lower)) {
    return `/p/${lower}`
  }
  return null
}

export function SearchPage() {
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const myPubkey = useAuthStore((s) => s.pubkey)
  const follows = useNostrStore((s) => s.follows)
  const toggleFollow = useNostrStore((s) => s.toggleFollow)
  const blockPubkey = useNostrStore((s) => s.blockPubkey)
  const unblockPubkey = useNostrStore((s) => s.unblockPubkey)
  const ingestEvent = useNostrStore((s) => s.ingestEvent)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const isEventMuted = useNostrStore((s) => s.isEventMuted)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const deletedByAuthor = useNostrStore((s) => s.deletedByAuthor)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const userWriteRelays = useNostrStore((s) => s.userWriteRelays)
  const storeEvents = useNostrStore((s) => s.events)
  const profiles = useNostrStore((s) => s.profiles)
  const followedHashtags = useNostrStore((s) => s.followedHashtags)
  const zapTotalsSats = useNostrStore((s) => s.zapTotalsSats)
  const reactionCounts = useNostrStore((s) => s.reactionCounts)
  const repostCounts = useNostrStore((s) => s.repostCounts)
  const replyCounts = useNostrStore((s) => s.replyCounts)
  const quoteCounts = useNostrStore((s) => s.quoteCounts)
  const liveStreams = useLiveStore((s) => s.liveStreams)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const mutedHashtags = useSettingsStore((s) => s.mutedHashtags)
  const mutedWords = useSettingsStore((s) => s.mutedWords)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const privateMutedHashtags = useSettingsStore((s) => s.privateMutedHashtags)
  const privateMutedWords = useSettingsStore((s) => s.privateMutedWords)
  const relays = useSettingsStore((s) => s.relays)
  const archivalRelay = useSettingsStore((s) => s.archivalRelay)
  const setArchivalRelay = useSettingsStore((s) => s.setArchivalRelay)
  const strictRelayOnly = useSettingsStore((s) => s.strictRelayOnly)
  const allowPublicNip50Search = useSettingsStore((s) => s.allowPublicNip50Search)
  const setAllowPublicNip50Search = useSettingsStore((s) => s.setAllowPublicNip50Search)
  const wotFilterSearch = useSettingsStore((s) => s.wotFilterSearch)
  const setWotFilterSearch = useSettingsStore((s) => s.setWotFilterSearch)
  const wotMinVouches = useSettingsStore((s) => s.wotMinVouches)
  const nip85Enabled = useSettingsStore((s) => s.nip85Enabled)
  const nip85MinRank = useSettingsStore((s) => s.nip85MinRank)
  const wotEntries = useWotStore((s) => s.entries)
  const nip85Scores = useWotStore((s) => s.nip85Scores)
  const listsMap = useListsStore((s) => s.lists)
  const sortedLists = useMemo(
    () => Object.values(listsMap).sort((a, b) => a.name.localeCompare(b.name)),
    [listsMap],
  )
  const readRelays = useMemo(
    () =>
      [...new Set([...relays.filter((r) => r.read).map((r) => r.url), ...userReadRelays])].slice(
        0,
        10,
      ),
    [relays, userReadRelays],
  )
  const searchRelays = useMemo(
    () => getSearchRelays(readRelays, strictRelayOnly, 12, allowPublicNip50Search),
    [readRelays, strictRelayOnly, allowPublicNip50Search],
  )
  const archiveRelayOptions = useMemo(() => {
    const out: string[] = []
    const seen = new Set<string>()
    for (const raw of [...relays.map((r) => r.url), ...userReadRelays, ...userWriteRelays]) {
      const safe = sanitizeRelayUrl(raw)
      if (!safe || seen.has(safe)) continue
      seen.add(safe)
      out.push(safe)
    }
    return out
  }, [relays, userReadRelays, userWriteRelays])

  const initialQ = params.get('q') || ''
  const selectedListDTag = params.get('list') || ''
  const selectedList = selectedListDTag ? listsMap[selectedListDTag] : undefined
  const selectedListMembersKey = selectedList ? selectedList.members.join(',') : ''

  const [query, setQuery] = useState(initialQ)
  const [searchScope, setSearchScope] = useState<SearchScope>('all')
  const [results, setResults] = useState<Event[]>([])
  const [peopleResults, setPeopleResults] = useState<ProfileSearchHit[]>([])
  const [remoteLiveResults, setRemoteLiveResults] = useState<LiveActivity[]>([])
  const [nip05DirectMatch, setNip05DirectMatch] = useState<{ handle: string; pubkey: string } | null>(null)
  const [authorFilter, setAuthorFilter] = useState('')
  const [dateRange, setDateRange] = useState<SearchDateRange>('any')
  const [mediaFilter, setMediaFilter] = useState<SearchMediaFilter>('all')
  const [replyFilter, setReplyFilter] = useState<SearchReplyFilter>('all')
  const [sortMode, setSortMode] = useState<SearchSortMode>('recent')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [history, setHistory] = useState<string[]>(() => loadSearchHistory(myPubkey))
  useEffect(() => {
    setHistory(loadSearchHistory(myPubkey))
  }, [myPubkey])
  const [followBusy, setFollowBusy] = useState<Record<string, boolean>>({})
  const [searching, setSearching] = useState(false)
  const searchGenRef = useRef(0)

  const [archiveAuthorInput, setArchiveAuthorInput] = useState('')
  const [archiveSelectedAuthor, setArchiveSelectedAuthor] = useState<{
    pubkey: string
    label: string
  } | null>(null)
  const [archiveAuthorFocused, setArchiveAuthorFocused] = useState(false)
  const [archiveLoadedAuthorPk, setArchiveLoadedAuthorPk] = useState<string | null>(null)
  const [archiveScanDepthPages, setArchiveScanDepthPages] = useState(60)
  const [archiveLastAddedCount, setArchiveLastAddedCount] = useState<number | null>(null)
  const [archiveAuthorOutboxRelays, setArchiveAuthorOutboxRelays] = useState<string[]>([])
  const [archiveAuthorRelayLookupDone, setArchiveAuthorRelayLookupDone] = useState(false)
  const [archiveCoveredBounds, setArchiveCoveredBounds] = useState<ArchiveBoundsInterval[]>([])
  const [archiveRelayChoice, setArchiveRelayChoice] = useState<string>('all')
  const [archiveCustomRelay, setArchiveCustomRelay] = useState('')
  const [editingMyArchivalRelay, setEditingMyArchivalRelay] = useState(false)
  const [myArchivalDraft, setMyArchivalDraft] = useState('')
  const [myArchivalError, setMyArchivalError] = useState<string | null>(null)
  const archiveCustomRelayRef = useRef<HTMLInputElement | null>(null)
  const [archiveEvents, setArchiveEvents] = useState<Event[]>([])
  const [archiveProgress, setArchiveProgress] = useState<ArchiveScanProgress | null>(null)
  const [archiveScanning, setArchiveScanning] = useState(false)
  const [archiveReachedEnd, setArchiveReachedEnd] = useState(false)
  const [archiveError, setArchiveError] = useState<string | null>(null)
  const [archiveVisibleLimit, setArchiveVisibleLimit] = useState(50)
  const [archiveSortMode, setArchiveSortMode] = useState<ArchiveSortMode>('newest')
  const [archiveMediaFilter, setArchiveMediaFilter] = useState<ArchiveMediaFilter>('all')
  const [archiveRepostFilter, setArchiveRepostFilter] = useState<ArchiveRepostFilter>('all')
  const [archiveReplyFilter, setArchiveReplyFilter] = useState<ArchiveReplyFilter>('all')
  const [archiveDateRange, setArchiveDateRange] = useState<ArchiveDateRange>('any')
  const [archiveYear, setArchiveYear] = useState<string>(() => String(new Date().getFullYear()))
  const [archiveMonth, setArchiveMonth] = useState<string>('')
  const [archiveBlockInput, setArchiveBlockInput] = useState<string>('')
  const [archiveEstimateBlocks, setArchiveEstimateBlocks] = useState(false)
  const [archivePersonFilter, setArchivePersonFilter] = useState('')
  const [archiveEngagement, setArchiveEngagement] = useState<ArchiveEngagementStats | null>(null)
  const [archiveLoadingStats, setArchiveLoadingStats] = useState(false)
  const [archiveStatsProgress, setArchiveStatsProgress] = useState<{
    checked: number
    total: number
  } | null>(null)
  const archiveAbortRef = useRef<AbortController | null>(null)
  const archiveStatsAbortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    return () => {
      archiveAbortRef.current?.abort()
      archiveStatsAbortRef.current?.abort()
    }
  }, [])

  const myArchiveLabel = useMemo(() => {
    if (!myPubkey) return null
    const pk = myPubkey.toLowerCase()
    const prof = profiles[pk]
    if (prof?.display_name || prof?.name) return prof.display_name || prof.name || null
    try {
      return `${nip19.npubEncode(pk).slice(0, 12)}…`
    } catch {
      return `${pk.slice(0, 10)}…`
    }
  }, [myPubkey, profiles])

  const archiveAuthorSuggestions = useMemo(() => {
    const trimmed = archiveAuthorInput.trim().replace(/^nostr:/i, '')
    if (!trimmed || resolveDirectPubkey(trimmed)) return []
    return findMatchingProfiles(trimmed, profiles, {
      myPubkey,
      follows,
      limit: 6,
    })
  }, [archiveAuthorInput, profiles, myPubkey, follows])

  const resolvedTargetInfo = useMemo(() => {
    const raw = archiveAuthorInput.trim()
    if (!raw) {
      if (!myPubkey) {
        return {
          isSelf: false,
          displayLabel: 'Selected account',
          badge: null,
        }
      }
      return {
        isSelf: true,
        displayLabel: myArchiveLabel || 'Your account',
        badge: { text: `Your archive (${myArchiveLabel})`, tone: 'emerald' as const },
      }
    }
    const cleaned = raw.replace(/^nostr:/i, '').trim()
    const pk =
      archiveSelectedAuthor && archiveSelectedAuthor.label === raw
        ? archiveSelectedAuthor.pubkey
        : (resolveDirectPubkey(cleaned) ??
          resolveAuthorFromProfiles(cleaned, profiles, { myPubkey, follows }))
    const isSelf = Boolean(myPubkey && pk && pk.toLowerCase() === myPubkey.toLowerCase())
    if (pk) {
      const prof = profiles[pk]
      const name = prof?.display_name || prof?.name
      let shortNpub = `${pk.slice(0, 10)}…`
      try {
        shortNpub = `${nip19.npubEncode(pk).slice(0, 12)}…`
      } catch {
        // fallback to hex prefix
      }
      return {
        isSelf,
        displayLabel: name || shortNpub,
        badge: {
          text: name ? `${name} (${shortNpub})` : shortNpub,
          tone: isSelf ? ('emerald' as const) : ('amber' as const),
        },
      }
    }
    return {
      isSelf: false,
      displayLabel: raw,
      badge: {
        text: `Lookup: ${raw.slice(0, 22)}${raw.length > 22 ? '…' : ''}`,
        tone: 'muted' as const,
      },
    }
  }, [
    archiveAuthorInput,
    archiveSelectedAuthor,
    myPubkey,
    myArchiveLabel,
    profiles,
    follows,
  ])

  const activeArchivalRelayDisplay = useMemo(() => {
    if (resolvedTargetInfo.isSelf) {
      if (archiveRelayChoice === 'custom') {
        return sanitizeRelayUrl(archiveCustomRelay) || archivalRelay || null
      }
      return archivalRelay || null
    }
    if (archiveRelayChoice === 'custom') {
      return sanitizeRelayUrl(archiveCustomRelay)
    }
    if (archiveRelayChoice === '__personal_archival__') {
      return archivalRelay || null
    }
    if (archiveRelayChoice !== 'all') {
      return sanitizeRelayUrl(archiveRelayChoice)
    }
    return null
  }, [resolvedTargetInfo.isSelf, archiveRelayChoice, archiveCustomRelay, archivalRelay])

  const resolveArchiveRelays = useCallback((): { relays: string[]; relayKey: string } => {
    if (archiveRelayChoice === '__personal_archival__') {
      return archivalRelay
        ? { relays: [archivalRelay], relayKey: archivalRelay }
        : { relays: [], relayKey: '__personal_archival__' }
    }
    if (archiveRelayChoice === 'all') {
      const base =
        resolvedTargetInfo.isSelf && archivalRelay
          ? [archivalRelay, ...archiveRelayOptions.filter((u) => u !== archivalRelay)]
          : archiveRelayOptions
      return { relays: base, relayKey: 'all' }
    }
    if (archiveRelayChoice === 'custom') {
      const safe = sanitizeRelayUrl(archiveCustomRelay)
      return safe ? { relays: [safe], relayKey: safe } : { relays: [], relayKey: 'custom' }
    }
    const safe = sanitizeRelayUrl(archiveRelayChoice)
    return safe ? { relays: [safe], relayKey: safe } : { relays: [], relayKey: archiveRelayChoice }
  }, [
    archiveRelayChoice,
    archiveCustomRelay,
    archiveRelayOptions,
    archivalRelay,
    resolvedTargetInfo.isSelf,
  ])

  const resolveArchiveAuthor = useCallback(async (): Promise<string | null> => {
    const raw = archiveAuthorInput.trim()
    if (!raw) return myPubkey ? myPubkey.toLowerCase() : null
    if (archiveSelectedAuthor && archiveSelectedAuthor.label === raw) {
      return archiveSelectedAuthor.pubkey
    }
    const cleaned = raw.replace(/^nostr:/i, '').trim()
    const direct = resolveDirectPubkey(cleaned)
    if (direct) return direct
    const parsedNip05 = parseNip05Handle(cleaned.replace(/^@+/, ''))
    if (parsedNip05) {
      return resolveNip05Pubkey(parsedNip05.handle)
    }
    const localMatch = resolveAuthorFromProfiles(cleaned, profiles, { myPubkey, follows })
    if (localMatch) return localMatch
    const remoteHits = await searchProfiles(cleaned.replace(/^@+/, ''), searchRelays)
    if (remoteHits[0]?.pubkey) return remoteHits[0].pubkey
    return null
  }, [archiveAuthorInput, archiveSelectedAuthor, myPubkey, profiles, follows, searchRelays])

  const desiredArchiveBounds = useMemo(
    () =>
      computeArchiveQueryBounds({
        dateRange: archiveDateRange,
        year: archiveYear ? Number.parseInt(archiveYear, 10) : null,
        month: archiveMonth ? Number.parseInt(archiveMonth, 10) : null,
      }),
    [archiveDateRange, archiveYear, archiveMonth],
  )

  useEffect(() => {
    if (searchScope !== 'archive') return
    const raw = archiveAuthorInput.trim()
    const cleaned = raw.replace(/^nostr:/i, '').trim()
    const directPk = !raw
      ? (myPubkey?.toLowerCase() ?? null)
      : archiveSelectedAuthor && archiveSelectedAuthor.label === raw
        ? archiveSelectedAuthor.pubkey
        : (resolveDirectPubkey(cleaned) ??
          resolveAuthorFromProfiles(cleaned, profiles, { myPubkey, follows }))
    if (!directPk) return
    const { relayKey } = resolveArchiveRelays()
    const cached = getCachedArchive(directPk, relayKey)
    if (cached) {
      setArchiveEvents(cached.events)
      setArchiveLoadedAuthorPk(directPk)
      setArchiveLastAddedCount(null)
      setArchiveReachedEnd(cached.reachedEnd)
      setArchiveCoveredBounds(
        cached.coveredBounds ?? (cached.reachedEnd ? [{ since: null, until: null }] : []),
      )
      setArchiveAuthorOutboxRelays(cached.authorOutboxRelays ?? [])
      setArchiveAuthorRelayLookupDone(Boolean(cached.authorOutboxRelays))
      setArchiveEngagement(cached.engagement ?? null)
      setArchiveProgress({
        phase: 'done',
        pages: 0,
        scanned: cached.events.length,
        oldestCreatedAt: cached.oldestCreatedAt,
        relaysUsed: [],
      })
      setArchiveError(null)
    }
  }, [
    searchScope,
    archiveAuthorInput,
    archiveSelectedAuthor,
    myPubkey,
    profiles,
    follows,
    resolveArchiveRelays,
  ])

  const resolveAuthorWriteRelays = useCallback(
    async (authorPk: string, signal?: AbortSignal): Promise<string[]> => {
      if (strictRelayOnly) return []
      const cached = useNostrStore.getState().relayLists[authorPk]
      if (isRelayListFresh(cached) && cached.write.length > 0) {
        return cached.write
      }
      const queryRelays = [...new Set([...PROFILE_INDEXER_RELAYS, ...readRelays])].slice(0, 10)
      if (queryRelays.length === 0) return cached?.write ?? []
      try {
        const evs = await nostrPool.queryFast(
          queryRelays,
          { kinds: [10002], authors: [authorPk], limit: 3 },
          { maxWaitMs: 2500, eoseGraceMs: 250, signal },
        )
        const latest = selectLatestReplaceableEvent(evs as Event[], authorPk, 10002)
        if (latest) {
          const parsed = parseNip65RelayListEvent(latest)
          if (parsed?.write.length) return parsed.write
        }
      } catch {
        // ignore relay list discovery timeouts
      }
      return cached?.write ?? []
    },
    [strictRelayOnly, readRelays],
  )

  const handleStopArchiveScan = useCallback(() => {
    archiveAbortRef.current?.abort()
  }, [])

  const handleStartArchiveScan = useCallback(
    async (forceRescan = false, forceFullHistory = false) => {
      if (archiveScanning) return
      setArchiveError(null)
      setArchiveVisibleLimit(50)

      const authorPk = await resolveArchiveAuthor()
      if (!authorPk) {
        setArchiveError(
          myPubkey
            ? 'Could not resolve author. Leave blank for your archive or enter a username, user@domain, npub1, or hex.'
            : 'Sign in or enter a username, user@domain, npub1, or hex to scan.',
        )
        return
      }

      const { relays: targetRelays, relayKey } = resolveArchiveRelays()
      if (targetRelays.length === 0) {
        setArchiveError('Select a configured relay or enter a valid wss:// or ws:// relay URL.')
        return
      }

      const activeBounds = forceFullHistory
        ? { since: undefined, until: undefined, label: 'all history', isHistorical: true }
        : desiredArchiveBounds

      const cached = getCachedArchive(authorPk, relayKey)
      const cachedBounds = cached
        ? (cached.coveredBounds ?? (cached.reachedEnd ? [{ since: null, until: null }] : []))
        : []
      const cacheCoversRequest = Boolean(cached && isBoundsCovered(cachedBounds, activeBounds))

      if (!forceRescan && cached && cacheCoversRequest) {
        setArchiveEvents(cached.events)
        setArchiveLoadedAuthorPk(authorPk)
        setArchiveLastAddedCount(null)
        setArchiveReachedEnd(cached.reachedEnd)
        setArchiveCoveredBounds(cachedBounds)
        setArchiveAuthorOutboxRelays(cached.authorOutboxRelays ?? [])
        setArchiveAuthorRelayLookupDone(Boolean(cached.authorOutboxRelays))
        setArchiveEngagement(cached.engagement ?? null)
        setArchiveProgress({
          phase: 'done',
          pages: 0,
          scanned: cached.events.length,
          oldestCreatedAt: cached.oldestCreatedAt,
          relaysUsed: targetRelays,
        })
        return
      }

      const isSameAuthorLoaded = archiveLoadedAuthorPk === authorPk && archiveEvents.length > 0
      const seedEvents = isSameAuthorLoaded
        ? archiveEvents
        : cached && !cacheCoversRequest
          ? cached.events
          : []
      const useAdditive = seedEvents.length > 0
      const baseCovered = isSameAuthorLoaded ? archiveCoveredBounds : cachedBounds

      archiveAbortRef.current?.abort()
      archiveStatsAbortRef.current?.abort()
      const ctrl = new AbortController()
      archiveAbortRef.current = ctrl

      const nextDepthPages = useAdditive ? Math.min(240, archiveScanDepthPages + 60) : 60
      const prevCount = useAdditive ? seedEvents.length : 0

      setArchiveScanning(true)
      setArchiveReachedEnd(false)
      setArchiveLastAddedCount(null)
      setArchiveLoadedAuthorPk(authorPk)
      if (!useAdditive) {
        setArchiveScanDepthPages(60)
        setArchiveEvents([])
        setArchiveEngagement(null)
        setArchiveCoveredBounds([])
      }
      setArchiveStatsProgress(null)
      setArchiveProgress({
        phase: 'scanning',
        pages: 0,
        scanned: prevCount,
        oldestCreatedAt: useAdditive ? (archiveProgress?.oldestCreatedAt ?? null) : null,
        relaysUsed: targetRelays,
      })
      void fetchProfiles([authorPk])

      try {
        let scanRelays = targetRelays
        let addedOutboxRelays: string[] = []
        if (archiveRelayChoice === 'all') {
          setArchiveAuthorRelayLookupDone(false)
          const authorWriteRelays = await resolveAuthorWriteRelays(authorPk, ctrl.signal)
          if (ctrl.signal.aborted) return
          const merged = mergeAuthorArchiveRelays({
            configuredRelays: targetRelays,
            authorWriteRelays,
            includePublicArchives: forceRescan || activeBounds.isHistorical,
            strictRelayOnly,
          })
          scanRelays = merged.relays
          addedOutboxRelays = merged.addedAuthorRelays
          setArchiveAuthorOutboxRelays(addedOutboxRelays)
          setArchiveAuthorRelayLookupDone(true)
        } else {
          setArchiveAuthorOutboxRelays([])
          setArchiveAuthorRelayLookupDone(false)
        }

        const result = await scanAuthorArchive({
          authorPubkey: authorPk,
          relays: scanRelays,
          since: activeBounds.since,
          startUntil: activeBounds.until,
          ...(useAdditive
            ? {
                initialEvents: seedEvents,
                mergeWithExisting: true,
                maxPages: nextDepthPages,
                pageTimeoutMs: 9_000,
              }
            : {}),
          signal: ctrl.signal,
          onBatch: (evs, prog) => {
            setArchiveEvents(evs)
            setArchiveProgress(prog)
          },
          onProgress: (prog) => setArchiveProgress(prog),
        })
        setArchiveEvents(result.events)
        setArchiveReachedEnd(result.reachedEnd)

        let nextCovered = baseCovered
        if (!result.cancelled) {
          const newInterval: ArchiveBoundsInterval = result.reachedEnd
            ? { since: null, until: null }
            : { since: activeBounds.since ?? null, until: activeBounds.until ?? null }
          nextCovered = [...baseCovered, newInterval]
          setArchiveCoveredBounds(nextCovered)
        }
        if (useAdditive) {
          setArchiveScanDepthPages(nextDepthPages)
          setArchiveLastAddedCount(Math.max(0, result.events.length - prevCount))
        }
        if (!result.cancelled) {
          setCachedArchive({
            authorPubkey: authorPk,
            relayKey,
            events: result.events,
            oldestCreatedAt: result.oldestCreatedAt,
            reachedEnd: result.reachedEnd,
            scannedAt: Date.now(),
            coveredBounds: nextCovered,
            authorOutboxRelays: addedOutboxRelays,
            ...(useAdditive && archiveEngagement ? { engagement: archiveEngagement } : {}),
          })
        }
      } catch (err) {
        setArchiveError(err instanceof Error ? err.message : 'Archive scan failed')
      } finally {
        if (archiveAbortRef.current === ctrl) {
          archiveAbortRef.current = null
        }
        setArchiveScanning(false)
      }
    },
    [
      archiveScanning,
      archiveLoadedAuthorPk,
      archiveEvents,
      archiveScanDepthPages,
      archiveCoveredBounds,
      desiredArchiveBounds,
      archiveProgress?.oldestCreatedAt,
      archiveEngagement,
      archiveRelayChoice,
      strictRelayOnly,
      resolveArchiveAuthor,
      resolveArchiveRelays,
      resolveAuthorWriteRelays,
      myPubkey,
      fetchProfiles,
    ],
  )

  const handleLoadArchiveStats = useCallback(async () => {
    if (archiveLoadingStats || archiveScanning || archiveEvents.length === 0) return
    const noteIds = archiveEvents
      .filter((ev) => ev.kind !== 6 && ev.kind !== 16)
      .slice(0, 800)
      .map((ev) => ev.id)
    if (noteIds.length === 0) return

    const { relays: archiveRelays, relayKey } = resolveArchiveRelays()
    const statsRelays = [...new Set([...archiveRelays, ...readRelays])].slice(0, 10)
    if (statsRelays.length === 0) return

    archiveStatsAbortRef.current?.abort()
    const ctrl = new AbortController()
    archiveStatsAbortRef.current = ctrl

    setArchiveLoadingStats(true)
    setArchiveStatsProgress({ checked: 0, total: noteIds.length })
    try {
      const stats = await fetchArchiveEngagement({
        eventIds: noteIds,
        relays: statsRelays,
        signal: ctrl.signal,
        onProgress: (checked, total) => setArchiveStatsProgress({ checked, total }),
      })
      if (ctrl.signal.aborted) return
      setArchiveEngagement(stats)
      const authorPk = await resolveArchiveAuthor()
      if (authorPk) {
        const existing = getCachedArchive(authorPk, relayKey)
        if (existing) {
          setCachedArchive({ ...existing, engagement: stats })
        }
      }
    } finally {
      if (archiveStatsAbortRef.current === ctrl) {
        archiveStatsAbortRef.current = null
      }
      setArchiveLoadingStats(false)
    }
  }, [
    archiveLoadingStats,
    archiveScanning,
    archiveEvents,
    resolveArchiveRelays,
    readRelays,
    resolveArchiveAuthor,
  ])

  const handleLoadOlderArchiveFromRelay = useCallback(async () => {
    if (archiveScanning || archiveReachedEnd || archiveEvents.length === 0) return
    setArchiveError(null)

    const authorPk = await resolveArchiveAuthor()
    if (!authorPk) return

    const { relays: targetRelays, relayKey } = resolveArchiveRelays()
    if (targetRelays.length === 0) {
      setArchiveError('Select a configured relay or enter a valid wss:// or ws:// relay URL.')
      return
    }

    let minCreatedAt = archiveProgress?.oldestCreatedAt ?? Infinity
    if (!Number.isFinite(minCreatedAt)) {
      for (const ev of archiveEvents) {
        if (ev.created_at < minCreatedAt) minCreatedAt = ev.created_at
      }
    }
    if (!Number.isFinite(minCreatedAt) || minCreatedAt <= 1) {
      setArchiveReachedEnd(true)
      return
    }

    archiveAbortRef.current?.abort()
    archiveStatsAbortRef.current?.abort()
    const ctrl = new AbortController()
    archiveAbortRef.current = ctrl

    const prevCount = archiveEvents.length
    setArchiveScanning(true)
    setArchiveLastAddedCount(null)
    setArchiveLoadedAuthorPk(authorPk)
    setArchiveEngagement(null)
    setArchiveStatsProgress(null)
    try {
      let scanRelays = targetRelays
      let addedOutboxRelays: string[] = []
      if (archiveRelayChoice === 'all') {
        setArchiveAuthorRelayLookupDone(false)
        const authorWriteRelays = await resolveAuthorWriteRelays(authorPk, ctrl.signal)
        if (ctrl.signal.aborted) return
        const merged = mergeAuthorArchiveRelays({
          configuredRelays: targetRelays,
          authorWriteRelays,
          includePublicArchives: true,
          strictRelayOnly,
        })
        scanRelays = merged.relays
        addedOutboxRelays = merged.addedAuthorRelays
        setArchiveAuthorOutboxRelays(addedOutboxRelays)
        setArchiveAuthorRelayLookupDone(true)
      } else {
        setArchiveAuthorOutboxRelays([])
        setArchiveAuthorRelayLookupDone(false)
      }

      const result = await scanAuthorArchive({
        authorPubkey: authorPk,
        relays: scanRelays,
        initialEvents: archiveEvents,
        startUntil: minCreatedAt - 1,
        signal: ctrl.signal,
        onBatch: (evs, prog) => {
          setArchiveEvents(evs)
          setArchiveProgress(prog)
        },
        onProgress: (prog) => setArchiveProgress(prog),
      })
      setArchiveEvents(result.events)
      setArchiveReachedEnd(result.reachedEnd)
      let nextCovered = archiveCoveredBounds
      if (!result.cancelled) {
        const olderInterval: ArchiveBoundsInterval = result.reachedEnd
          ? { since: null, until: null }
          : { since: null, until: minCreatedAt - 1 }
        nextCovered = [...archiveCoveredBounds, olderInterval]
        setArchiveCoveredBounds(nextCovered)
      }
      setArchiveLastAddedCount(Math.max(0, result.events.length - prevCount))
      if (!result.cancelled) {
        setCachedArchive({
          authorPubkey: authorPk,
          relayKey,
          events: result.events,
          oldestCreatedAt: result.oldestCreatedAt,
          reachedEnd: result.reachedEnd,
          scannedAt: Date.now(),
          coveredBounds: nextCovered,
          authorOutboxRelays: addedOutboxRelays,
        })
      }
    } catch (err) {
      setArchiveError(err instanceof Error ? err.message : 'Archive continuation failed')
    } finally {
      if (archiveAbortRef.current === ctrl) {
        archiveAbortRef.current = null
      }
      setArchiveScanning(false)
    }
  }, [
    archiveScanning,
    archiveReachedEnd,
    archiveEvents,
    archiveCoveredBounds,
    archiveProgress?.oldestCreatedAt,
    archiveRelayChoice,
    strictRelayOnly,
    resolveArchiveAuthor,
    resolveArchiveRelays,
    resolveAuthorWriteRelays,
  ])

  useEffect(() => {
    if (
      searchScope === 'archive' &&
      archiveEvents.length > 0 &&
      !archiveScanning &&
      !archiveLoadingStats &&
      !archiveEngagement &&
      (archiveSortMode === 'popular' ||
        archiveSortMode === 'most_zapped' ||
        archiveRepostFilter === 'reposted_by_others' ||
        archiveRepostFilter === 'not_reposted')
    ) {
      void handleLoadArchiveStats()
    }
  }, [
    searchScope,
    archiveEvents.length,
    archiveScanning,
    archiveLoadingStats,
    archiveEngagement,
    archiveSortMode,
    archiveRepostFilter,
    handleLoadArchiveStats,
  ])

  const runSearch = useCallback(
    async (raw: string, replaceJump = false, listDTag = '') => {
      const q = raw.trim()
      if (!q) {
        setResults([])
        setPeopleResults([])
        setRemoteLiveResults([])
        setNip05DirectMatch(null)
        return
      }

      const directTarget = resolveDirectJump(q)
      if (directTarget) {
        setHistory(addSearchHistoryItem(q, myPubkey))
        navigate(directTarget, { replace: replaceJump })
        return
      }

      const activeList = listDTag ? useListsStore.getState().lists[listDTag] : undefined
      if (listDTag && activeList && activeList.members.length === 0) {
        setResults([])
        setPeopleResults([])
        setRemoteLiveResults([])
        setNip05DirectMatch(null)
        setSearching(false)
        return
      }

      setHistory(addSearchHistoryItem(q, myPubkey))
      const gen = ++searchGenRef.current
      setSearching(true)
      setNip05DirectMatch(null)
      try {
        const cleanTag = q.startsWith('#') ? q.slice(1).toLowerCase() : null
        const parsedNip05 = !cleanTag && q.includes('@') && !q.includes(' ') ? parseNip05Handle(q) : null
        const allowedMembers = activeList
          ? [...new Set(activeList.members.map((p) => p.toLowerCase()))]
          : null
        const allowedSet = allowedMembers ? new Set(allowedMembers) : undefined

        if (allowedMembers && allowedMembers.length > 0) {
          void fetchProfiles(allowedMembers.slice(0, 100))
        }

        const queryNotes = async (): Promise<Event[]> => {
          if (allowedMembers && allowedSet) {
            const chunks: string[][] = []
            for (let i = 0; i < Math.min(allowedMembers.length, 2000); i += 250) {
              chunks.push(allowedMembers.slice(i, i + 250))
            }
            if (cleanTag) {
              const evs = (
                await Promise.all(
                  chunks.map((authors) =>
                    nostrPool.query(
                      readRelays,
                      { kinds: [1, 20], '#t': [cleanTag], authors, limit: 50 },
                      5000,
                    ),
                  ),
                )
              ).flat()
              const localEvents = Object.values(useNostrStore.getState().events)
              return filterEventsForSearch([...evs, ...localEvents], q, allowedSet)
            }
            const since30d = Math.floor(Date.now() / 1000) - 30 * 86400
            const queries: Promise<Event[]>[] = []
            for (const authors of chunks) {
              queries.push(
                nostrPool.query(
                  readRelays,
                  { kinds: [1], search: q, authors, limit: 50 },
                  4500,
                ),
              )
              queries.push(
                nostrPool.query(
                  readRelays,
                  { kinds: [1], authors, since: since30d, limit: 80 },
                  4500,
                ),
              )
            }
            const fetched = (await Promise.all(queries)).flat()
            const localEvents = Object.values(useNostrStore.getState().events)
            return filterEventsForSearch([...fetched, ...localEvents], q, allowedSet)
          }

          const filter = cleanTag
            ? { kinds: [1, 20], '#t': [cleanTag], limit: 60 }
            : { kinds: [1], search: q, limit: 60 }
          const evs = await nostrPool.query(searchRelays, filter, 5000)
          return [...evs].sort((a, b) => b.created_at - a.created_at)
        }

        const queryNip05Direct = async (): Promise<{ handle: string; pubkey: string } | null> => {
          if (!parsedNip05) return null
          const pk = await resolveNip05Pubkey(parsedNip05.handle)
          if (!pk) return null
          if (allowedSet && !allowedSet.has(pk)) return null
          if (!useNostrStore.getState().profiles[pk]) {
            await fetchProfiles([pk])
          }
          return { handle: parsedNip05.displayHandle, pubkey: pk }
        }

        const queryPeople = async (): Promise<ProfileSearchHit[]> => {
          if (cleanTag) return []
          if (allowedSet) {
            const localHits = matchProfilesLocally(
              q,
              useNostrStore.getState().profiles,
              allowedSet,
            )
            const remoteHits = await searchProfiles(q, searchRelays)
            const merged = new Map<string, ProfileSearchHit>()
            for (const h of localHits) merged.set(h.pubkey.toLowerCase(), h)
            for (const h of remoteHits) {
              const pk = h.pubkey.toLowerCase()
              if (allowedSet.has(pk)) merged.set(pk, h)
            }
            return [...merged.values()].slice(0, 25)
          }
          return searchProfiles(q, searchRelays)
        }

        const queryLiveStreams = async (): Promise<LiveActivity[]> => {
          if (searchRelays.length === 0) return []
          const filter = cleanTag
            ? { kinds: [30311], '#t': [cleanTag], limit: 25 }
            : { kinds: [30311], search: q, limit: 25 }
          try {
            const evs = await nostrPool.query(searchRelays, filter, 4000)
            const parsed: LiveActivity[] = []
            for (const ev of evs) {
              const act = parseLiveActivity(ev)
              if (act) parsed.push(act)
            }
            return parsed
          } catch {
            return []
          }
        }

        const [evs, people, directNip05, remoteLives] = await Promise.all([
          queryNotes(),
          queryPeople(),
          queryNip05Direct(),
          queryLiveStreams(),
        ])
        if (searchGenRef.current !== gen) return

        for (const e of evs) ingestEvent(e)
        const pubkeysToFetch = new Set<string>(evs.map((e) => e.pubkey))
        for (const live of remoteLives) {
          pubkeysToFetch.add(live.hostPubkey)
          if (live.streamerPubkey) pubkeysToFetch.add(live.streamerPubkey)
        }
        if (directNip05) pubkeysToFetch.add(directNip05.pubkey)
        if (pubkeysToFetch.size > 0) void fetchProfiles([...pubkeysToFetch])

        const mergedPeople: ProfileSearchHit[] = []
        const seenPeople = new Set<string>()
        if (directNip05) {
          const prof = useNostrStore.getState().profiles[directNip05.pubkey]
          mergedPeople.push({
            pubkey: directNip05.pubkey,
            name: prof?.name,
            display_name: prof?.display_name,
            picture: prof?.picture,
            nip05: prof?.nip05 || directNip05.handle,
          })
          seenPeople.add(directNip05.pubkey)
        }
        for (const p of people) {
          const pk = p.pubkey.toLowerCase()
          if (seenPeople.has(pk)) continue
          seenPeople.add(pk)
          mergedPeople.push(p)
        }

        setResults(evs)
        setPeopleResults(mergedPeople)
        setRemoteLiveResults(remoteLives)
        setNip05DirectMatch(directNip05)
      } finally {
        if (searchGenRef.current === gen) setSearching(false)
      }
    },
    [navigate, readRelays, searchRelays, ingestEvent, fetchProfiles],
  )

  useEffect(() => {
    setQuery(initialQ)
  }, [initialQ])

  useEffect(() => {
    if (initialQ.trim()) {
      void runSearch(initialQ, true, selectedListDTag)
    } else {
      setResults([])
      setPeopleResults([])
      setRemoteLiveResults([])
      setNip05DirectMatch(null)
    }
    return () => {
      searchGenRef.current++
    }
  }, [initialQ, selectedListDTag, selectedListMembersKey, runSearch])

  const followSet = useMemo(() => new Set(follows.map((p) => p.toLowerCase())), [follows])

  const mutedPubkeySet = useMemo(
    () =>
      new Set([
        ...mutedPubkeys.map((p) => p.toLowerCase()),
        ...privateMutedPubkeys.map((p) => p.toLowerCase()),
      ]),
    [mutedPubkeys, privateMutedPubkeys],
  )

  const selectedListAllowedSet = useMemo(
    () =>
      selectedList
        ? new Set(selectedList.members.map((p) => p.toLowerCase()))
        : null,
    [selectedList],
  )

  const visiblePeople = useMemo(() => {
    const base = peopleResults.filter((hit) => {
      const pk = hit.pubkey.toLowerCase()
      if (mutedPubkeySet.has(pk)) return false
      if (selectedListAllowedSet && !selectedListAllowedSet.has(pk)) return false
      if (wotFilterSearch && myPubkey) {
        const wot = evaluateWotStatus({
          targetPubkey: pk,
          myPubkey,
          followsSet: followSet,
          entries: wotEntries,
          minVouches: wotMinVouches,
          nip85Scores: nip85Enabled ? nip85Scores : undefined,
          nip85MinRank,
        })
        if (!wot.trusted) return false
      }
      return true
    })
    if (!myPubkey) return base
    const scoreOf = (pk: string) => {
      const st = evaluateWotStatus({
        targetPubkey: pk,
        myPubkey,
        followsSet: followSet,
        entries: wotEntries,
        minVouches: wotMinVouches,
        nip85Scores: nip85Enabled ? nip85Scores : undefined,
        nip85MinRank,
      })
      if (st.hop === 0) return 1_000_000
      if (st.hop === 1) return 500_000
      return st.vouches * 100 + (st.nip85Rank ?? 0)
    }
    return [...base].sort((a, b) => scoreOf(b.pubkey) - scoreOf(a.pubkey))
  }, [
    peopleResults,
    mutedPubkeySet,
    selectedListAllowedSet,
    wotFilterSearch,
    myPubkey,
    followSet,
    wotEntries,
    wotMinVouches,
    nip85Enabled,
    nip85Scores,
    nip85MinRank,
  ])

  const visibleResults = useMemo(
    () =>
      results.filter((e) => {
        if (isEventDeleted(e) || isEventMuted(e)) return false
        if (selectedListAllowedSet && !selectedListAllowedSet.has(e.pubkey.toLowerCase())) {
          return false
        }
        if (wotFilterSearch && myPubkey) {
          const wot = evaluateWotStatus({
            targetPubkey: e.pubkey,
            myPubkey,
            followsSet: followSet,
            entries: wotEntries,
            minVouches: wotMinVouches,
            nip85Scores: nip85Enabled ? nip85Scores : undefined,
            nip85MinRank,
          })
          if (!wot.trusted) return false
        }
        return true
      }),
    [
      results,
      isEventDeleted,
      isEventMuted,
      selectedListAllowedSet,
      wotFilterSearch,
      myPubkey,
      followSet,
      wotEntries,
      wotMinVouches,
      nip85Enabled,
      nip85Scores,
      nip85MinRank,
      deletedByAuthor,
      mutedPubkeys,
      mutedHashtags,
      mutedWords,
      privateMutedPubkeys,
      privateMutedHashtags,
      privateMutedWords,
    ],
  )

  const filteredAndSortedNotes = useMemo(
    () =>
      filterAndSortSearchNotes({
        events: visibleResults,
        authorFilter,
        dateRange,
        mediaFilter,
        replyFilter,
        sortMode,
        profiles,
        engagement: {
          zapTotalsSats,
          reactionCounts,
          repostCounts,
          replyCounts,
          quoteCounts,
        },
      }),
    [
      visibleResults,
      authorFilter,
      dateRange,
      mediaFilter,
      replyFilter,
      sortMode,
      profiles,
      zapTotalsSats,
      reactionCounts,
      repostCounts,
      replyCounts,
      quoteCounts,
    ],
  )

  const visibleHashtags = useMemo(
    () =>
      extractMatchingHashtags(
        initialQ,
        [...visibleResults, ...Object.values(storeEvents)],
        followedHashtags,
      ),
    [initialQ, visibleResults, storeEvents, followedHashtags],
  )

  const visibleLiveStreams = useMemo(() => {
    const combined = [
      ...Object.values(liveStreams).map((e) => e.activity),
      ...remoteLiveResults,
    ]
    const matched = searchLiveStreams(initialQ, combined, profiles)
    return matched.filter((act) => {
      const hostPk = act.hostPubkey.toLowerCase()
      const streamerPk = act.streamerPubkey?.toLowerCase()
      if (mutedPubkeySet.has(hostPk) || (streamerPk && mutedPubkeySet.has(streamerPk))) {
        return false
      }
      if (
        selectedListAllowedSet &&
        !selectedListAllowedSet.has(hostPk) &&
        (!streamerPk || !selectedListAllowedSet.has(streamerPk))
      ) {
        return false
      }
      return true
    })
  }, [initialQ, liveStreams, remoteLiveResults, profiles, mutedPubkeySet, selectedListAllowedSet])

  const currentCalendarYear = useMemo(() => new Date().getFullYear(), [])
  const archiveYearOptions = useMemo(() => {
    const years = new Set<number>(extractArchiveYears(archiveEvents))
    for (let y = currentCalendarYear; y >= 2020; y--) {
      years.add(y)
    }
    return [...years].sort((a, b) => b - a)
  }, [archiveEvents, currentCalendarYear])
  const archiveBlockInvalid = Boolean(
    archiveBlockInput.trim() && !parseBlockHeightFilter(archiveBlockInput),
  )

  const archiveHorizonNotice = useMemo(() => {
    if (archiveScanning || archiveEvents.length === 0) return null
    if (isBoundsCovered(archiveCoveredBounds, desiredArchiveBounds)) return null
    return {
      label: desiredArchiveBounds.label,
      buttonLabel: `Scan ${desiredArchiveBounds.label} (keep existing)`,
    }
  }, [archiveScanning, archiveEvents.length, archiveCoveredBounds, desiredArchiveBounds])

  const filteredArchiveItems = useMemo(() => {
    if (searchScope !== 'archive') return []
    return filterAndSortArchiveItems({
      events: archiveEvents,
      query,
      sortMode: archiveSortMode,
      mediaFilter: archiveMediaFilter,
      repostFilter: archiveRepostFilter,
      replyFilter: archiveReplyFilter,
      dateRange: archiveDateRange,
      year: archiveYear ? Number(archiveYear) : null,
      month: archiveMonth ? Number(archiveMonth) : null,
      blockHeightFilter: archiveBlockInput,
      estimateUntaggedBlocks: archiveEstimateBlocks,
      personFilter: archivePersonFilter,
      profiles,
      storeEvents,
      engagement: archiveEngagement,
      storeEngagement: {
        zapTotalsSats,
        reactionCounts,
        repostCounts,
        replyCounts,
        quoteCounts,
      },
    }).filter(
      (item) =>
        !isEventDeleted(item.rawEvent) && (!item.displayEvent || !isEventDeleted(item.displayEvent)),
    )
  }, [
    searchScope,
    archiveEvents,
    query,
    archiveSortMode,
    archiveMediaFilter,
    archiveRepostFilter,
    archiveReplyFilter,
    archiveDateRange,
    archiveYear,
    archiveMonth,
    archiveBlockInput,
    archiveEstimateBlocks,
    archivePersonFilter,
    profiles,
    storeEvents,
    archiveEngagement,
    isEventDeleted,
    deletedByAuthor,
    zapTotalsSats,
    reactionCounts,
    repostCounts,
    replyCounts,
    quoteCounts,
  ])

  const archiveActiveFilterCount =
    (archiveSortMode !== 'newest' ? 1 : 0) +
    (archiveMediaFilter !== 'all' ? 1 : 0) +
    (archiveRepostFilter !== 'all' ? 1 : 0) +
    (archiveReplyFilter !== 'all' ? 1 : 0) +
    (archiveDateRange !== 'any' ? 1 : 0) +
    (archiveYear ? 1 : 0) +
    (archiveMonth ? 1 : 0) +
    (archiveBlockInput.trim() ? 1 : 0) +
    (archivePersonFilter.trim() ? 1 : 0)

  const handleExportArchive = useCallback(
    (format: 'jsonl' | 'txt') => {
      if (filteredArchiveItems.length === 0 || typeof document === 'undefined') return
      const payload =
        format === 'jsonl'
          ? exportArchiveAsJsonl(filteredArchiveItems)
          : exportArchiveAsText(filteredArchiveItems)
      const mime = format === 'jsonl' ? 'application/x-ndjson;charset=utf-8' : 'text/plain;charset=utf-8'
      const blob = new Blob([payload], { type: mime })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = buildArchiveExportFilename(format, {
        query,
        year: archiveYear,
        month: archiveMonth,
        blockHeight: archiveBlockInput,
        person: archivePersonFilter,
      })
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    },
    [filteredArchiveItems, query, archiveYear, archiveMonth, archiveBlockInput, archivePersonFilter],
  )

  const activeFilterCount =
    (authorFilter.trim() ? 1 : 0) +
    (dateRange !== 'any' ? 1 : 0) +
    (mediaFilter !== 'all' ? 1 : 0) +
    (replyFilter !== 'all' ? 1 : 0)

  const updateSearchParams = (nextQ: string, nextListDTag: string) => {
    const next = new URLSearchParams()
    if (nextQ.trim()) next.set('q', nextQ.trim())
    if (nextListDTag) next.set('list', nextListDTag)
    setParams(next)
  }

  const showPeopleSection =
    (searchScope === 'all' || searchScope === 'people') && visiblePeople.length > 0
  const showNotesSection =
    (searchScope === 'all' || searchScope === 'notes') && filteredAndSortedNotes.length > 0
  const showHashtagsSection =
    searchScope === 'hashtags'
      ? visibleHashtags.length > 0
      : searchScope === 'all' && Boolean(initialQ.trim()) && visibleHashtags.length > 0
  const showLiveSection =
    searchScope === 'live'
      ? visibleLiveStreams.length > 0
      : searchScope === 'all' && visibleLiveStreams.length > 0 && Boolean(initialQ.trim())
  const hasAnyVisibleSection =
    showPeopleSection ||
    showNotesSection ||
    showHashtagsSection ||
    showLiveSection ||
    Boolean(nip05DirectMatch)

  return (
    <div>
      <div className="sticky top-[calc(52px+env(safe-area-inset-top,0px))] md:top-0 z-20 bg-fw-surface-0/90 backdrop-blur-md border-b border-fw-outline-variant p-4 space-y-2.5">
        <form
            onSubmit={(e) => {
            e.preventDefault()
            if (searchScope === 'archive') {
              const trimmedArchiveQ = query.trim()
              if (trimmedArchiveQ) {
                setHistory(addSearchHistoryItem(trimmedArchiveQ, myPubkey))
              }
              if (archiveEvents.length === 0 && !archiveScanning) {
                void handleStartArchiveScan(false, false)
              }
              return
            }
            const trimmed = query.trim()
            if (!trimmed) return
            const directTarget = resolveDirectJump(trimmed)
            if (directTarget) {
              navigate(directTarget)
              return
            }
            if (trimmed === initialQ) {
              void runSearch(trimmed, false, selectedListDTag)
            } else {
              updateSearchParams(trimmed, selectedListDTag)
            }
          }}
          className="flex gap-2"
        >
          <div className="flex-1 relative">
            <Search className="w-4 h-4 text-fw-muted absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              id="fw-search-query"
              name="search-query"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={
                searchScope === 'archive'
                  ? 'Filter archival results (multi-word, #hashtags)…'
                  : searchScope === 'people'
                    ? 'Search people by name, NIP-05 (user@domain), or npub1…'
                    : 'Search notes, #hashtags, people, user@domain, npub1…, or note1…'
              }
              className="w-full pl-10 pr-3 py-2 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-sm focus:outline-none focus:border-fw-primary"
            />
          </div>
          <button
            type="submit"
            className="px-4 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-sm font-semibold cursor-pointer"
          >
            Go
          </button>
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div
            role="group"
            aria-label="Search result filter"
            className="inline-flex items-center rounded-lg bg-fw-surface-0 border border-fw-outline-variant p-0.5 gap-0.5 text-[11px] font-medium"
          >
            {(
              [
                ['all', 'All'],
                ['notes', `Notes${filteredAndSortedNotes.length > 0 ? ` (${filteredAndSortedNotes.length})` : ''}`],
                ['people', `People${visiblePeople.length > 0 ? ` (${visiblePeople.length})` : ''}`],
                ['hashtags', `Hashtags${visibleHashtags.length > 0 ? ` (${visibleHashtags.length})` : ''}`],
                ['live', `Live Streams${visibleLiveStreams.length > 0 ? ` (${visibleLiveStreams.length})` : ''}`],
                ['archive', `Archival${archiveEvents.length > 0 ? ` (${archiveEvents.length})` : ''}`],
              ] as Array<[SearchScope, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={searchScope === id}
                onClick={() => setSearchScope(id)}
                className={`px-2.5 py-1 rounded-md transition cursor-pointer ${
                  searchScope === id
                    ? 'bg-fw-primary/20 text-fw-accent-text border border-fw-primary/40'
                    : 'text-fw-muted hover:text-fw-text border border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {searchScope !== 'archive' && (
            <>
              <div className="flex flex-wrap items-center gap-1.5">
                <div
                  role="group"
                  aria-label="Sort notes"
                  className="inline-flex items-center rounded-lg bg-fw-surface-0 border border-fw-outline-variant p-0.5 gap-0.5 text-[11px] font-medium"
                >
                  {(
                    [
                      ['recent', 'Recent'],
                      ['popular', 'Popular'],
                    ] as Array<[SearchSortMode, string]>
                  ).map(([mode, label]) => (
                    <button
                      key={mode}
                      type="button"
                      aria-pressed={sortMode === mode}
                      onClick={() => setSortMode(mode)}
                      className={`px-2 py-0.5 rounded-md transition cursor-pointer ${
                        sortMode === mode
                          ? 'bg-fw-primary/20 text-fw-accent-text border border-fw-primary/40'
                          : 'text-fw-muted hover:text-fw-text border border-transparent'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  aria-expanded={filtersOpen}
                  onClick={() => setFiltersOpen((v) => !v)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 transition cursor-pointer ${
                    filtersOpen || activeFilterCount > 0
                      ? 'bg-fw-primary/15 border-fw-primary/40 text-fw-accent-text'
                      : 'bg-fw-surface-1 hover:bg-fw-surface-2 border-fw-outline-variant text-fw-muted hover:text-fw-text'
                  }`}
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  <span>Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}</span>
                </button>

                {myPubkey && (
                  <button
                    type="button"
                    aria-pressed={wotFilterSearch}
                    onClick={() => setWotFilterSearch(!wotFilterSearch)}
                    title="Restrict search results to your Web of Trust"
                    className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 transition cursor-pointer ${
                      wotFilterSearch
                        ? 'bg-emerald-500/20 border-emerald-500/45 text-fw-success-text'
                        : 'bg-fw-surface-1 hover:bg-fw-surface-2 border-fw-outline-variant text-fw-muted hover:text-fw-text'
                    }`}
                  >
                    <ShieldCheck className="w-3.5 h-3.5" />
                    WoT only
                  </button>
                )}
              </div>

              {myPubkey && (sortedLists.length > 0 || Boolean(selectedListDTag)) && (
                <label className="inline-flex items-center gap-1.5 text-[11px] text-fw-muted max-w-full">
                  <List className="w-3.5 h-3.5 text-fw-verified-text shrink-0" />
                  <span className="shrink-0">In list:</span>
                  <select
                    aria-label="Filter search by list"
                    value={selectedListDTag}
                    onChange={(e) => {
                      const nextList = e.target.value
                      updateSearchParams(query.trim() || initialQ, nextList)
                    }}
                    className="max-w-[180px] px-2 py-1 rounded-lg bg-fw-surface-1 border border-fw-outline-variant hover:border-purple-400/50 text-xs font-medium text-fw-text focus:outline-none focus:border-purple-400 cursor-pointer truncate"
                  >
                    <option value="" className="bg-fw-surface-1 text-fw-text">
                      All people
                    </option>
                    {sortedLists.map((l) => (
                      <option key={l.dTag} value={l.dTag} className="bg-fw-surface-1 text-fw-text">
                        {l.name} ({l.members.length})
                      </option>
                    ))}
                    {selectedListDTag && !selectedList && (
                      <option value={selectedListDTag} className="bg-fw-surface-1 text-fw-text">
                        Saved list
                      </option>
                    )}
                  </select>
                </label>
              )}
            </>
          )}
        </div>

        {searchScope !== 'archive' && filtersOpen && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 pt-1">
            <input
              id="fw-search-author"
              name="search-author"
              type="text"
              value={authorFilter}
              onChange={(e) => setAuthorFilter(e.target.value)}
              placeholder="Filter author (name, npub1…, hex)…"
              aria-label="Filter by author"
              className="px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs focus:outline-none focus:border-fw-primary"
            />
            <select
              aria-label="Filter by date range"
              value={dateRange}
              onChange={(e) => setDateRange(e.target.value as SearchDateRange)}
              className="px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
            >
              <option value="any">Any time</option>
              <option value="24h">Last 24 hours</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
            </select>
            <select
              aria-label="Filter by replies"
              value={replyFilter}
              onChange={(e) => setReplyFilter(e.target.value as SearchReplyFilter)}
              className="px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
            >
              <option value="all">Notes &amp; Replies</option>
              <option value="notes_only">Root notes only</option>
              <option value="replies_only">Replies only</option>
            </select>
            <div className="flex gap-1.5">
              <select
                aria-label="Filter by media type"
                value={mediaFilter}
                onChange={(e) => setMediaFilter(e.target.value as SearchMediaFilter)}
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
              >
                <option value="all">All media</option>
                <option value="media">Has any media</option>
                <option value="images">Images only</option>
                <option value="videos">Videos / YouTube</option>
              </select>
              {activeFilterCount > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setAuthorFilter('')
                    setDateRange('any')
                    setMediaFilter('all')
                    setReplyFilter('all')
                  }}
                  className="px-2 py-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-[11px] text-fw-text-secondary cursor-pointer"
                >
                  Reset
                </button>
              )}
            </div>
          </div>
        )}

        {searchScope === 'people' && (
          <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-[11px] text-fw-text-secondary">
            <BadgeCheck className="w-3.5 h-3.5 text-fw-success-text shrink-0 mt-0.5" />
            <span>
              <strong className="text-fw-text">NIP-05 lookup:</strong> enter an address like{' '}
              <code className="text-fw-accent-text">user@domain</code> (e.g.{' '}
              <code className="text-fw-accent-text">steve@firewisp.de</code>) or paste an{' '}
              <code className="text-fw-text-secondary">npub1…</code> to resolve a profile directly.
            </span>
          </div>
        )}

        {searchScope !== 'archive' && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-fw-muted">
            <span>
              {strictRelayOnly
                ? 'Search notes, #hashtags, streams, or NIP-05 (user@domain) on your configured relays only.'
                : !allowPublicNip50Search
                  ? 'Public NIP-50 search relays (search.nos.today, antiprimal.net) are off by default — searching your configured relays only.'
                  : 'Public NIP-50 search relays enabled (search.nos.today, antiprimal.net).'}
            </span>
            {!strictRelayOnly && (
              <button
                type="button"
                onClick={() => setAllowPublicNip50Search(!allowPublicNip50Search)}
                className="px-2 py-0.5 rounded-md border border-fw-outline-variant bg-fw-surface-1 hover:bg-fw-surface-2 text-[11px] font-medium text-fw-accent-text shrink-0 cursor-pointer transition"
              >
                {allowPublicNip50Search ? 'Turn off' : 'Enable public search'}
              </button>
            )}
          </div>
        )}
      </div>

      {history.length > 0 && (searchScope === 'archive' ? !query.trim() : !initialQ.trim()) && (
        <div className="px-4 py-3 border-b border-fw-outline-variant bg-fw-surface-0 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-fw-muted flex items-center gap-1.5">
              <Clock className="w-3 h-3 text-fw-accent-text" />
              Recent Searches
            </span>
            <button
              type="button"
              onClick={() => {
                clearSearchHistory(myPubkey)
                setHistory([])
              }}
              className="text-[11px] text-fw-muted hover:text-fw-error-text inline-flex items-center gap-1 cursor-pointer transition"
            >
              <Trash2 className="w-3 h-3" />
              Clear history
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {history.map((item) => (
              <div
                key={item}
                className="inline-flex items-center rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text-secondary"
              >
                <button
                  type="button"
                  onClick={() => {
                    if (searchScope === 'archive') {
                      setQuery(item)
                      setArchiveVisibleLimit(50)
                    } else {
                      updateSearchParams(item, selectedListDTag)
                    }
                  }}
                  className="px-2.5 py-1 hover:text-fw-accent-text cursor-pointer"
                >
                  {item}
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${item} from search history`}
                  onClick={() => setHistory(removeSearchHistoryItem(item, myPubkey))}
                  className="pr-2 py-1 text-fw-muted hover:text-fw-error-text cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {searchScope === 'archive' ? (
        <div className="divide-y divide-fw-outline-variant">
          <div className="p-4 bg-fw-surface-0 space-y-3">
            <div className="flex items-start justify-between gap-2 flex-wrap">
              <div>
                <h2 className="text-sm font-semibold text-fw-text flex items-center gap-1.5">
                  <Archive className="w-4 h-4 text-fw-accent-text" />
                  <span>Archival Search</span>
                </h2>
                <p className="text-[11px] text-fw-muted mt-0.5">
                  Paginates full note history backward via <code>until</code>—works on personal &amp; archival relays without NIP-50.
                </p>
              </div>
              {archiveEvents.length > 0 && (
                <button
                  type="button"
                  disabled={archiveScanning}
                  onClick={() => {
                    clearArchiveCache()
                    setArchiveEvents([])
                    setArchiveLoadedAuthorPk(null)
                    setArchiveScanDepthPages(60)
                    setArchiveLastAddedCount(null)
                    setArchiveAuthorOutboxRelays([])
                    setArchiveAuthorRelayLookupDone(false)
                    setArchiveCoveredBounds([])
                    setArchiveEngagement(null)
                    setArchiveStatsProgress(null)
                    setArchiveProgress(null)
                    setArchiveReachedEnd(false)
                    setArchiveError(null)
                  }}
                  className="text-[11px] text-fw-muted hover:text-fw-error-text inline-flex items-center gap-1 cursor-pointer disabled:opacity-45"
                >
                  <Trash2 className="w-3 h-3" />
                  Clear cache
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="space-y-1">
                <span className="text-[11px] text-fw-muted block">Archival Relay Source</span>
                <select
                  aria-label="Archival relay source"
                  value={archiveRelayChoice}
                  onChange={(e) => {
                    const next = e.target.value
                    setArchiveRelayChoice(next)
                    if (next !== 'all') {
                      setArchiveAuthorOutboxRelays([])
                      setArchiveAuthorRelayLookupDone(false)
                    }
                  }}
                  disabled={archiveScanning}
                  className="w-full px-2.5 py-2 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
                >
                  <option value="all">
                    {strictRelayOnly
                      ? `All configured relays (${archiveRelayOptions.length})`
                      : `All configured + author NIP-65 relays (${archiveRelayOptions.length}+)`}
                  </option>
                  {archivalRelay && (
                    <option value="__personal_archival__">
                      My Archival Relay ({archivalRelay.replace(/^wss?:\/\//, '')})
                    </option>
                  )}
                  {archiveRelayOptions.map((url) => (
                    <option key={url} value={url}>
                      {url.replace(/^wss?:\/\//, '')}
                    </option>
                  ))}
                  <option value="custom">Custom relay URL…</option>
                </select>
              </label>

              <div className="space-y-1 relative">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] text-fw-muted shrink-0">Account to Scan</span>
                  {resolvedTargetInfo.badge && (
                    <span
                      title={resolvedTargetInfo.badge.text}
                      className={`text-[10px] font-mono truncate max-w-[200px] ${
                        resolvedTargetInfo.badge.tone === 'emerald'
                          ? 'text-fw-success-text'
                          : resolvedTargetInfo.badge.tone === 'amber'
                            ? 'text-fw-accent-text'
                            : 'text-fw-muted'
                      }`}
                    >
                      {resolvedTargetInfo.badge.text}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <input
                    id="fw-archive-author"
                    name="archive-author"
                    type="text"
                    aria-label="Account to Scan"
                    value={archiveAuthorInput}
                    onChange={(e) => {
                      setArchiveAuthorInput(e.target.value)
                      setArchiveSelectedAuthor(null)
                    }}
                    onFocus={() => setArchiveAuthorFocused(true)}
                    onBlur={() => setArchiveAuthorFocused(false)}
                    disabled={archiveScanning}
                    placeholder={
                      myPubkey
                        ? 'Leave blank for your archive — or type username, user@domain, npub1…'
                        : 'Type username, user@domain, or npub1…'
                    }
                    className="w-full px-2.5 pr-7 py-2 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-xs focus:outline-none focus:border-fw-primary"
                  />
                  {archiveAuthorInput && !archiveScanning && (
                    <button
                      type="button"
                      aria-label="Clear account to scan"
                      title="Switch back to your own archive"
                      onClick={() => {
                        setArchiveAuthorInput('')
                        setArchiveSelectedAuthor(null)
                      }}
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-fw-muted hover:text-fw-text cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {archiveAuthorFocused && !archiveScanning && archiveAuthorSuggestions.length > 0 && (
                  <div className="absolute left-0 right-0 top-full mt-1 z-30 rounded-xl border border-fw-outline-variant bg-fw-surface-1 shadow-xl overflow-hidden max-h-56 overflow-y-auto">
                    {archiveAuthorSuggestions.map((hit) => {
                      const primaryLabel =
                        hit.display_name || hit.name || hit.nip05 || `${hit.pubkey.slice(0, 12)}…`
                      const isMe = Boolean(myPubkey && hit.pubkey === myPubkey.toLowerCase())
                      const secondary =
                        hit.nip05 ||
                        (hit.name && hit.name !== primaryLabel ? `@${hit.name}` : '') ||
                        `${nip19.npubEncode(hit.pubkey).slice(0, 16)}…`
                      return (
                        <button
                          key={hit.pubkey}
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={() => {
                            setArchiveAuthorInput(primaryLabel)
                            setArchiveSelectedAuthor({ pubkey: hit.pubkey, label: primaryLabel })
                            setArchiveAuthorFocused(false)
                          }}
                          className="w-full px-3 py-2 text-left hover:bg-fw-surface-2 flex items-center justify-between gap-2 text-xs cursor-pointer border-b border-fw-outline-variant last:border-b-0"
                        >
                          <div className="min-w-0">
                            <div className="text-fw-text font-medium truncate">
                              {primaryLabel}{' '}
                              {isMe && <span className="text-[10px] text-fw-success-text">(You)</span>}
                            </div>
                            <div className="text-[10px] text-fw-muted truncate">{secondary}</div>
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>

            <p className="text-[11px] text-fw-muted">
              {myPubkey
                ? `Defaults to your own archive and ${currentCalendarYear}. Pick any Year, Month, or Date Window below before scanning—or switch Year to All years for full history.`
                : 'Sign in to scan your own archive by default, or enter any username, NIP-05, or npub1…'}
            </p>

            {/* Dedicated Personal / Custom Archival Relay card (always separate from standard & NIP-65 relays) */}
            <div className="rounded-xl bg-fw-surface-0 border border-fw-outline-variant px-3 py-2.5 space-y-2 text-[11px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-fw-text">
                  {resolvedTargetInfo.isSelf
                    ? 'Your Archival Relay'
                    : `Archival Relay for ${resolvedTargetInfo.displayLabel}`}
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {activeArchivalRelayDisplay ? (
                    <>
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 font-mono text-[10px] text-fw-success-text">
                        ✓ {activeArchivalRelayDisplay.replace(/^wss?:\/\//, '')}
                      </span>
                      {resolvedTargetInfo.isSelf ? (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setMyArchivalDraft(archivalRelay)
                              setMyArchivalError(null)
                              setEditingMyArchivalRelay(true)
                            }}
                            className="px-2 py-0.5 rounded bg-fw-surface-2 hover:bg-fw-surface-2 border border-fw-outline-variant text-[10px] text-fw-text-secondary cursor-pointer"
                          >
                            Edit
                          </button>
                          {archivalRelay && (
                            <button
                              type="button"
                              onClick={() => {
                                setArchivalRelay('')
                                if (archiveRelayChoice === '__personal_archival__') {
                                  setArchiveRelayChoice('all')
                                }
                              }}
                              className="px-2 py-0.5 rounded bg-fw-surface-2 hover:bg-red-500/15 border border-fw-outline-variant text-[10px] text-fw-muted hover:text-fw-error-text cursor-pointer"
                            >
                              Clear
                            </button>
                          )}
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setArchiveRelayChoice('custom')
                            setTimeout(() => archiveCustomRelayRef.current?.focus(), 0)
                          }}
                          className="px-2 py-0.5 rounded bg-fw-surface-2 hover:bg-fw-surface-2 border border-fw-outline-variant text-[10px] text-fw-text-secondary cursor-pointer"
                        >
                          Change
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="px-2 py-0.5 rounded bg-fw-surface-2 border border-fw-outline-variant text-[10px] text-fw-accent-text">
                        None entered
                      </span>
                      {resolvedTargetInfo.isSelf ? (
                        <button
                          type="button"
                          onClick={() => {
                            setMyArchivalDraft(archivalRelay)
                            setMyArchivalError(null)
                            setEditingMyArchivalRelay(true)
                          }}
                          className="px-2 py-0.5 rounded bg-fw-primary/20 hover:bg-fw-primary/30 border border-fw-primary/45 text-[10px] font-semibold text-fw-accent-text cursor-pointer"
                        >
                          Set archival relay
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setArchiveRelayChoice('custom')
                            setTimeout(() => archiveCustomRelayRef.current?.focus(), 0)
                          }}
                          className="px-2 py-0.5 rounded bg-fw-primary/20 hover:bg-fw-primary/30 border border-fw-primary/45 text-[10px] font-semibold text-fw-accent-text cursor-pointer"
                        >
                          Enter custom archival relay
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>

              {!activeArchivalRelayDisplay && !editingMyArchivalRelay && (
                <p className="text-[10px] text-fw-muted">
                  {resolvedTargetInfo.isSelf
                    ? 'No personal archival relay saved yet (e.g. Citrine ws://127.0.0.1:4869 or wss://archive.domain). Separate from your everyday relays.'
                    : `No dedicated archival relay entered for ${resolvedTargetInfo.displayLabel}. Querying standard relays below unless you enter one.`}
                </p>
              )}

              {editingMyArchivalRelay && resolvedTargetInfo.isSelf && (
                <div className="space-y-1.5 pt-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <input
                      id="fw-archive-personal-relay"
                      name="archive-personal-relay"
                      type="text"
                      value={myArchivalDraft}
                      onChange={(e) => {
                        setMyArchivalDraft(e.target.value)
                        setMyArchivalError(null)
                      }}
                      placeholder="wss://archive.yourdomain.com or ws://127.0.0.1:4869"
                      aria-label="Personal archival relay URL"
                      className="flex-1 min-w-[200px] px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs font-mono text-fw-text focus:outline-none focus:border-fw-primary"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const trimmed = myArchivalDraft.trim()
                        if (!trimmed) {
                          setArchivalRelay('')
                          setEditingMyArchivalRelay(false)
                          return
                        }
                        if (!setArchivalRelay(trimmed)) {
                          setMyArchivalError('Invalid URL. Use wss://… or local ws://127.0.0.1:…')
                          return
                        }
                        setEditingMyArchivalRelay(false)
                      }}
                      className="px-2.5 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-[11px] font-semibold text-fw-on-primary cursor-pointer"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingMyArchivalRelay(false)
                        setMyArchivalError(null)
                      }}
                      className="px-2 py-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-2 border border-fw-outline-variant text-[11px] text-fw-text-secondary cursor-pointer"
                    >
                      Cancel
                    </button>
                  </div>
                  {myArchivalError && <p className="text-[10px] text-fw-error-text">{myArchivalError}</p>}
                </div>
              )}
            </div>

            {archiveRelayChoice === 'custom' && (
              <input
                ref={archiveCustomRelayRef}
                id="fw-archive-custom-relay"
                name="archive-custom-relay"
                type="text"
                value={archiveCustomRelay}
                onChange={(e) => setArchiveCustomRelay(e.target.value)}
                disabled={archiveScanning}
                placeholder="wss://archive.example.com or ws://127.0.0.1:4869"
                aria-label="Custom archival relay URL"
                className="w-full px-3 py-2 rounded-xl bg-fw-surface-1 border border-fw-primary/50 text-xs font-mono focus:outline-none focus:border-fw-primary"
              />
            )}

            {(archiveScanning || archiveAuthorRelayLookupDone || Boolean(archiveProgress)) && (
              <div className="rounded-xl bg-fw-surface-0 border border-fw-outline-variant px-3 py-2 space-y-1.5 text-[11px]">
                {archiveRelayChoice === 'all' && archiveAuthorRelayLookupDone && (
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5 text-fw-muted">
                      <span className="font-medium text-fw-text-secondary">
                        Author&apos;s NIP-65 outbox relays:
                      </span>
                      {archiveAuthorOutboxRelays.filter((u) => u !== activeArchivalRelayDisplay).length >
                      0 ? (
                        archiveAuthorOutboxRelays
                          .filter((u) => u !== activeArchivalRelayDisplay)
                          .map((u) => (
                            <span
                              key={u}
                              className="px-1.5 py-0.5 rounded bg-fw-surface-2 border border-fw-primary/35 font-mono text-[10px] text-fw-accent-text"
                            >
                              {u.replace(/^wss?:\/\//, '')}
                            </span>
                          ))
                      ) : (
                        <span>None published (kind: 10002) — using other relays.</span>
                      )}
                    </div>
                  </div>
                )}
                {archiveProgress && (() => {
                  const otherRelays = archiveProgress.relaysUsed.filter(
                    (u) => u !== activeArchivalRelayDisplay,
                  )
                  const otherActiveRelays = (archiveProgress.activeRelays ?? []).filter(
                    (u) => u !== activeArchivalRelayDisplay,
                  )
                  return (
                    <div className="flex flex-wrap items-center gap-1.5 text-fw-muted">
                      {archiveScanning ? (
                        <>
                          <span className="font-medium text-fw-text-secondary">
                            Querying ({archiveProgress.completedRelays ?? 0}/
                            {archiveProgress.totalRelays ?? archiveProgress.relaysUsed.length}{' '}
                            relays):
                          </span>
                          <span className="font-mono text-[10px] text-fw-text-secondary">
                            {otherActiveRelays.map((u) => u.replace(/^wss?:\/\//, '')).join(', ') ||
                              'connecting…'}
                          </span>
                        </>
                      ) : otherRelays.length > 0 ? (
                        <>
                          <span className="font-medium text-fw-text-secondary">
                            Other relays searched ({otherRelays.length}):
                          </span>
                          {otherRelays.map((u) => (
                            <span
                              key={u}
                              className="px-1.5 py-0.5 rounded bg-fw-surface-1 border border-fw-outline-variant font-mono text-[10px] text-fw-text-secondary"
                            >
                              {u.replace(/^wss?:\/\//, '')}
                            </span>
                          ))}
                        </>
                      ) : null}
                    </div>
                  )
                })()}
              </div>
            )}
            {archiveHorizonNotice && (
              <div className="rounded-xl bg-fw-primary/10 border border-fw-primary/35 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="text-fw-accent-text">
                  Showing cached archive — <strong className="text-fw-text">{archiveHorizonNotice.label}</strong> hasn&apos;t been fetched from relays yet.
                </span>
                <button
                  type="button"
                  onClick={() => void handleStartArchiveScan(false, false)}
                  className="px-2.5 py-1 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-[11px] font-semibold text-fw-on-primary cursor-pointer transition"
                >
                  {archiveHorizonNotice.buttonLabel}
                </button>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {archiveScanning ? (
                <button
                  type="button"
                  onClick={handleStopArchiveScan}
                  className="px-3.5 py-2 rounded-xl bg-red-600/80 hover:bg-red-600 text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Square className="w-3 h-3 fill-current" />
                  Stop scan
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => void handleStartArchiveScan(false, false)}
                    className="px-3.5 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-xs font-semibold text-fw-on-primary inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    {archiveEvents.length > 0
                      ? `Scan (${desiredArchiveBounds.label})`
                      : `Scan ${!archiveAuthorInput.trim() && myPubkey ? 'My ' : ''}Archive (${desiredArchiveBounds.label})`}
                  </button>
                  {archiveEvents.length > 0 && !archiveReachedEnd && (
                    <button
                      type="button"
                      onClick={() => void handleLoadOlderArchiveFromRelay()}
                      className="px-3 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-2 border border-fw-primary/40 text-xs font-medium text-fw-accent-text inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      Load older from relay
                    </button>
                  )}
                  {archiveEvents.length > 0 && (
                    <button
                      type="button"
                      title="Keeps existing notes, pulls full history across relays & historical archives, and scans deeper"
                      onClick={() => void handleStartArchiveScan(true, true)}
                      className="px-3 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-medium text-fw-text-secondary inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      Rescan deeper
                    </button>
                  )}
                </>
              )}

              {archiveProgress && (
                <span className="text-xs text-fw-muted flex items-center gap-1.5">
                  {archiveScanning && <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-accent-text" />}
                  <span>
                    {archiveScanning ? `Page ${archiveProgress.pages} · ` : ''}
                    {archiveProgress.scanned.toLocaleString()} notes scanned
                    {archiveProgress.oldestCreatedAt
                      ? ` (back to ${formatArchiveDate(archiveProgress.oldestCreatedAt)})`
                      : ''}
                    {` · ${filteredArchiveItems.length.toLocaleString()} ${
                      filteredArchiveItems.length === 1 ? 'match' : 'matches'
                    }`}
                    {!archiveScanning && archiveLastAddedCount !== null && archiveLastAddedCount > 0
                      ? ` · +${archiveLastAddedCount.toLocaleString()} new`
                      : ''}
                    {!archiveScanning && archiveReachedEnd
                      ? ' · full history reached'
                      : archiveProgress.phase === 'cancelled'
                        ? ' · stopped'
                        : ''}
                  </span>
                </span>
              )}
            </div>

            <div
              className={`pt-2 border-t border-fw-outline-variant space-y-2 ${
                archiveScanning ? 'opacity-60 pointer-events-none' : ''
              }`}
            >
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] uppercase tracking-wider text-fw-muted block">
                      Order / Ranking
                    </span>
                    <select
                      aria-label="Archive sort order"
                      value={archiveSortMode}
                      onChange={(e) => {
                        setArchiveSortMode(e.target.value as ArchiveSortMode)
                        setArchiveVisibleLimit(50)
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
                    >
                      <option value="newest">Newest first</option>
                      <option value="oldest">Oldest first (chronological)</option>
                      <option value="popular">Most popular</option>
                      <option value="most_zapped">Most zapped</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[10px] uppercase tracking-wider text-fw-muted block">
                      Media &amp; Links
                    </span>
                    <select
                      aria-label="Archive media filter"
                      value={archiveMediaFilter}
                      onChange={(e) => {
                        setArchiveMediaFilter(e.target.value as ArchiveMediaFilter)
                        setArchiveVisibleLimit(50)
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
                    >
                      <option value="all">All notes</option>
                      <option value="photos">Photo links</option>
                      <option value="videos">Video links</option>
                      <option value="media">Any media</option>
                      <option value="links">Web links</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[10px] uppercase tracking-wider text-fw-muted block">
                      Reposts
                    </span>
                    <select
                      aria-label="Archive repost filter"
                      value={archiveRepostFilter}
                      onChange={(e) => {
                        setArchiveRepostFilter(e.target.value as ArchiveRepostFilter)
                        setArchiveVisibleLimit(50)
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
                    >
                      <option value="all">All (Notes + Reposts)</option>
                      <option value="original">Original notes only</option>
                      <option value="reposts">My reposts only</option>
                      <option value="reposted_by_others">Reposted by others</option>
                      <option value="not_reposted">Not reposted</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[10px] uppercase tracking-wider text-fw-muted block">
                      Replies
                    </span>
                    <select
                      aria-label="Archive reply filter"
                      value={archiveReplyFilter}
                      onChange={(e) => {
                        setArchiveReplyFilter(e.target.value as ArchiveReplyFilter)
                        setArchiveVisibleLimit(50)
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
                    >
                      <option value="all">All (Notes + Replies)</option>
                      <option value="notes_only">Root notes only</option>
                      <option value="replies_only">Replies only</option>
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] uppercase tracking-wider text-fw-muted block">
                      Date Window
                    </span>
                    <select
                      aria-label="Archive date window"
                      value={archiveDateRange}
                      onChange={(e) => {
                        const nextRange = e.target.value as ArchiveDateRange
                        setArchiveDateRange(nextRange)
                        if (nextRange !== 'any') {
                          setArchiveYear('')
                          setArchiveMonth('')
                        }
                        setArchiveVisibleLimit(50)
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
                    >
                      <option value="any">Any time</option>
                      <option value="24h">Past 24 hours</option>
                      <option value="7d">Past 7 days</option>
                      <option value="30d">Past 30 days</option>
                      <option value="1y">Past 12 months</option>
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[10px] uppercase tracking-wider text-fw-muted block">
                      Year
                    </span>
                    <select
                      aria-label="Archive year filter"
                      value={archiveYear}
                      onChange={(e) => {
                        const val = e.target.value
                        setArchiveYear(val)
                        if (val) setArchiveDateRange('any')
                        setArchiveVisibleLimit(50)
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
                    >
                      <option value="">All years</option>
                      {archiveYearOptions.map((y) => (
                        <option key={y} value={String(y)}>
                          {y}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="space-y-1">
                    <span className="text-[10px] uppercase tracking-wider text-fw-muted block">
                      Month
                    </span>
                    <select
                      aria-label="Archive month filter"
                      value={archiveMonth}
                      onChange={(e) => {
                        const val = e.target.value
                        setArchiveMonth(val)
                        if (val) setArchiveDateRange('any')
                        setArchiveVisibleLimit(50)
                      }}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
                    >
                      <option value="">All months</option>
                      {[
                        'January',
                        'February',
                        'March',
                        'April',
                        'May',
                        'June',
                        'July',
                        'August',
                        'September',
                        'October',
                        'November',
                        'December',
                      ].map((label, idx) => (
                        <option key={label} value={String(idx + 1)}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10px] uppercase tracking-wider text-fw-muted">
                        Bitcoin Block Height
                      </span>
                      <label
                        title="Also match older notes without a blockheight tag using timestamp estimation"
                        className="inline-flex items-center gap-1 text-[10px] text-fw-muted cursor-pointer select-none"
                      >
                        <input
                          id="fw-archive-estimate-blocks"
                          name="archive-estimate-blocks"
                          type="checkbox"
                          checked={archiveEstimateBlocks}
                          onChange={(e) => {
                            setArchiveEstimateBlocks(e.target.checked)
                            setArchiveVisibleLimit(50)
                          }}
                          className="rounded border-fw-outline-variant accent-fw-primary"
                        />
                        <span>~est untagged</span>
                      </label>
                    </div>
                    <input
                      id="fw-archive-block-filter"
                      name="archive-block-filter"
                      type="text"
                      value={archiveBlockInput}
                      onChange={(e) => {
                        setArchiveBlockInput(e.target.value)
                        setArchiveVisibleLimit(50)
                      }}
                      placeholder="e.g. 840000 or 840000-880000"
                      aria-label="Filter by Bitcoin block height or range"
                      className={`w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border text-xs font-mono focus:outline-none ${
                        archiveBlockInvalid
                          ? 'border-red-500/60 focus:border-red-400'
                          : 'border-fw-outline-variant focus:border-fw-primary'
                      }`}
                    />
                    {archiveBlockInvalid && (
                      <p className="text-[10px] text-fw-error-text">
                        Use a block number (840000) or range (840000-880000).
                      </p>
                    )}
                  </div>

                  <div className="space-y-1">
                    <span className="text-[10px] uppercase tracking-wider text-fw-muted block">
                      Mentioned / Reposted Person (npub or name)
                    </span>
                    <div className="relative">
                      <input
                        id="fw-archive-person-filter"
                        name="archive-person-filter"
                        type="text"
                        value={archivePersonFilter}
                        onChange={(e) => {
                          setArchivePersonFilter(e.target.value)
                          setArchiveVisibleLimit(50)
                        }}
                        placeholder="Paste npub1…, nprofile1…, hex pubkey, or name…"
                        aria-label="Filter archive by npub or person"
                        className="w-full px-2.5 pr-7 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs focus:outline-none focus:border-fw-primary"
                      />
                      {archivePersonFilter && (
                        <button
                          type="button"
                          aria-label="Clear npub filter"
                          onClick={() => {
                            setArchivePersonFilter('')
                            setArchiveVisibleLimit(50)
                          }}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-fw-muted hover:text-fw-text cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-2">
                    {archiveEvents.length > 0 && (
                      <>
                        <button
                          type="button"
                          disabled={archiveLoadingStats}
                          onClick={() => void handleLoadArchiveStats()}
                          className="px-2.5 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-fw-text-secondary disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer transition"
                        >
                          {archiveLoadingStats ? (
                            <Loader2 className="w-3 h-3 animate-spin text-fw-accent-text" />
                          ) : archiveEngagement ? (
                            <Check className="w-3 h-3 text-fw-success-text" />
                          ) : (
                            <Zap className="w-3 h-3 text-fw-zap-text" />
                          )}
                          {archiveLoadingStats && archiveStatsProgress
                            ? `Loading stats (${archiveStatsProgress.checked}/${archiveStatsProgress.total})…`
                            : archiveEngagement
                              ? 'Refresh zaps & stats'
                              : 'Load zaps & stats'}
                        </button>
                        {archiveEngagement && !archiveLoadingStats && (
                          <span className="text-fw-muted">Engagement metrics loaded</span>
                        )}
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {filteredArchiveItems.length > 0 && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleExportArchive('jsonl')}
                          title="Export matching archive notes as signed Nostr .jsonl events"
                          className="px-2 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-fw-text-secondary inline-flex items-center gap-1 cursor-pointer transition"
                        >
                          <Download className="w-3 h-3 text-fw-accent-text" />
                          Export .jsonl
                        </button>
                        <button
                          type="button"
                          onClick={() => handleExportArchive('txt')}
                          title="Export matching archive notes as readable text"
                          className="px-2 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-fw-text-secondary inline-flex items-center gap-1 cursor-pointer transition"
                        >
                          <Download className="w-3 h-3 text-fw-muted" />
                          Export .txt
                        </button>
                      </>
                    )}
                    {archiveActiveFilterCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setArchiveSortMode('newest')
                          setArchiveMediaFilter('all')
                          setArchiveRepostFilter('all')
                          setArchiveReplyFilter('all')
                          setArchiveDateRange('any')
                          setArchiveYear('')
                          setArchiveMonth('')
                          setArchiveBlockInput('')
                          setArchiveEstimateBlocks(false)
                          setArchivePersonFilter('')
                          setArchiveVisibleLimit(50)
                        }}
                        className="text-fw-accent-text hover:underline cursor-pointer"
                      >
                        Reset archive filters
                      </button>
                    )}
                  </div>
                </div>
              </div>

            {archiveError && <p className="text-xs text-fw-error-text">{archiveError}</p>}
          </div>

          {archiveEvents.length === 0 && !archiveScanning ? (
            <div className="p-10 text-center text-sm text-fw-muted">
              Pick your archival relay above and click <span className="text-fw-text font-medium">Scan Archive</span>, then type any keyword or <code>#hashtag</code> in the search box to filter your entire history instantly.
            </div>
          ) : filteredArchiveItems.length === 0 ? (
            <div className="p-10 text-center text-sm text-fw-muted">
              No matching notes in {archiveEvents.length.toLocaleString()} scanned archive entries
              {query.trim() ? (
                <>
                  {' '}
                  for <span className="text-fw-text font-medium">&ldquo;{query.trim()}&rdquo;</span>
                </>
              ) : null}
              .
            </div>
          ) : (
            <div>
              {filteredArchiveItems.slice(0, archiveVisibleLimit).map((item) => {
                const showMetricBar =
                  (archiveSortMode === 'most_zapped' ||
                    archiveSortMode === 'popular' ||
                    archiveRepostFilter === 'reposted_by_others') &&
                  (item.zapSats > 0 || item.reactions > 0 || item.reposts > 0)

                if (item.displayEvent) {
                  return (
                    <div key={item.rawEvent.id}>
                      {showMetricBar && (
                        <div className="px-4 pt-2 pb-0.5 flex items-center gap-3 text-[11px] text-fw-muted bg-fw-surface-1/60">
                          {item.zapSats > 0 && (
                            <span className="inline-flex items-center gap-1 text-fw-zap-text font-semibold">
                              <Zap className="w-3 h-3" />
                              {item.zapSats.toLocaleString()} sats
                            </span>
                          )}
                          {item.reactions > 0 && (
                            <span className="inline-flex items-center gap-1 text-fw-liked-text">
                              <Heart className="w-3 h-3" />
                              {item.reactions}
                            </span>
                          )}
                          {item.reposts > 0 && (
                            <span className="inline-flex items-center gap-1 text-fw-success-text">
                              <Repeat2 className="w-3 h-3" />
                              {item.reposts}
                            </span>
                          )}
                        </div>
                      )}
                      <NoteCard
                        event={item.displayEvent}
                        repostedByPubkey={item.isRepost ? item.repostedBy : undefined}
                        repostBlockHeight={
                          item.isRepost ? extractEventBlockHeight(item.rawEvent) : undefined
                        }
                      />
                    </div>
                  )
                }

                return (
                  <Link
                    key={item.rawEvent.id}
                    to={`/e/${item.targetEventId}`}
                    className="px-4 py-3 border-b border-fw-outline-variant flex items-center justify-between gap-2 text-xs text-fw-muted hover:bg-fw-surface-2/60 transition"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Repeat2 className="w-3.5 h-3.5 text-fw-success-text" />
                      Reposted note — click to open thread
                    </span>
                    <span className="text-[11px] text-fw-muted">
                      {new Date(item.sortCreatedAt * 1000).toLocaleDateString()}
                    </span>
                  </Link>
                )
              })}
              <div className="py-5 px-4 flex flex-col items-center gap-2.5 border-b border-fw-outline-variant/60">
                <div className="text-[11px] text-fw-muted tabular-nums">
                  Showing{' '}
                  {Math.min(archiveVisibleLimit, filteredArchiveItems.length).toLocaleString()} of{' '}
                  {filteredArchiveItems.length.toLocaleString()} matching archive{' '}
                  {filteredArchiveItems.length === 1 ? 'entry' : 'entries'}
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {filteredArchiveItems.length > archiveVisibleLimit && (
                    <>
                      <button
                        type="button"
                        onClick={() => setArchiveVisibleLimit((n) => n + 50)}
                        className="px-4 py-2 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-medium text-fw-text-secondary hover:text-fw-text cursor-pointer transition"
                      >
                        Load more (+
                        {Math.min(50, filteredArchiveItems.length - archiveVisibleLimit)}) ·{' '}
                        {(filteredArchiveItems.length - archiveVisibleLimit).toLocaleString()} remaining
                      </button>
                      {filteredArchiveItems.length <= 1000 && (
                        <button
                          type="button"
                          onClick={() => setArchiveVisibleLimit(filteredArchiveItems.length)}
                          className="px-3 py-2 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-medium text-fw-muted hover:text-fw-text cursor-pointer transition"
                        >
                          Show all
                        </button>
                      )}
                    </>
                  )}
                  {!archiveReachedEnd && !archiveScanning && (
                    <button
                      type="button"
                      onClick={() => void handleLoadOlderArchiveFromRelay()}
                      className="px-4 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-primary/40 text-xs font-medium text-fw-accent-text cursor-pointer transition"
                    >
                      Load older from relay
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                    className="px-3.5 py-2 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <ArrowUp className="w-3.5 h-3.5 text-fw-accent-text" />
                    Back to top
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : searching ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-fw-accent-text" />
        </div>
      ) : selectedList && selectedList.members.length === 0 ? (
        <div className="p-10 text-center space-y-3">
          <p className="text-sm text-fw-text-secondary font-medium flex items-center justify-center gap-1.5">
            {selectedList.isPrivate && <Lock className="w-3.5 h-3.5 text-fw-success-text" />}
            No people in &ldquo;{selectedList.name}&rdquo; yet.
          </p>
          <Link
            to={`/lists/${encodeURIComponent(selectedList.dTag)}`}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-xs font-semibold text-white transition"
          >
            <List className="w-3.5 h-3.5" />
            Add people
          </Link>
        </div>
      ) : !hasAnyVisibleSection ? (
        <div className="p-10 text-center text-sm text-fw-muted">
          {initialQ.trim() ? (
            <>
              No {searchScope === 'all' ? 'results' : searchScope} found for{' '}
              <span className="text-fw-text font-medium">&ldquo;{initialQ.trim()}&rdquo;</span>
              {selectedList ? (
                <>
                  {' '}
                  in <span className="text-fw-verified-text">{selectedList.name}</span>
                </>
              ) : null}
              .
            </>
          ) : selectedList ? (
            <>
              Searching inside <span className="text-fw-verified-text font-medium">{selectedList.name}</span>{' '}
              ({selectedList.members.length} {selectedList.members.length === 1 ? 'person' : 'people'}).
              Enter a keyword or <span className="text-fw-accent-text">#hashtag</span> above.
            </>
          ) : (
            <>
              Try searching a person name, <span className="text-fw-accent-text">user@domain</span>,{' '}
              <span className="text-fw-accent-text">#nostr</span> or{' '}
              <span className="text-fw-accent-text">#bitcoin</span>, or paste any <code>npub1</code> /{' '}
              <code>note1</code>.
            </>
          )}
        </div>
      ) : (
        <div>
          {nip05DirectMatch && (searchScope === 'all' || searchScope === 'people') && (
            <div className="px-4 py-3 bg-fw-primary/10 border-b border-fw-primary/30 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Avatar
                  src={profiles[nip05DirectMatch.pubkey]?.picture}
                  pubkey={nip05DirectMatch.pubkey}
                  name={
                    profiles[nip05DirectMatch.pubkey]?.display_name ||
                    profiles[nip05DirectMatch.pubkey]?.name ||
                    nip05DirectMatch.handle
                  }
                  size="md"
                />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-fw-success-text">
                    <BadgeCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>Direct NIP-05 Lookup Match</span>
                  </div>
                  <div className="text-sm font-bold text-fw-text truncate">
                    {profiles[nip05DirectMatch.pubkey]?.display_name ||
                      profiles[nip05DirectMatch.pubkey]?.name ||
                      nip05DirectMatch.handle}
                  </div>
                  <div className="text-xs text-fw-text-secondary truncate">{nip05DirectMatch.handle}</div>
                </div>
              </div>
              <Link
                to={`/p/${nip05DirectMatch.pubkey}`}
                className="px-3 py-1.5 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-xs font-semibold text-fw-on-primary shrink-0 transition"
              >
                View Profile
              </Link>
            </div>
          )}

          {showPeopleSection && (
            <div className="border-b border-fw-outline-variant">
              <div className="px-4 py-2 bg-fw-surface-1 border-b border-fw-outline-variant flex items-center gap-1.5 text-xs font-semibold text-fw-text-secondary">
                <Users className="w-3.5 h-3.5 text-fw-accent-text" />
                <span>People ({visiblePeople.length})</span>
              </div>
              <div className="divide-y divide-fw-outline-variant">
                {visiblePeople.map((hit) => {
                  const pk = hit.pubkey.toLowerCase()
                  const isMe = Boolean(myPubkey && myPubkey.toLowerCase() === pk)
                  const isFollowing = followSet.has(pk)
                  const isMuted = mutedPubkeySet.has(pk)
                  const busy = Boolean(followBusy[pk])
                  let shortNpub = `${pk.slice(0, 12)}…`
                  try {
                    const encoded = nip19.npubEncode(pk)
                    shortNpub = `${encoded.slice(0, 14)}…`
                  } catch {
                    // keep hex fallback
                  }
                  const name = hit.display_name || hit.name || shortNpub
                  return (
                    <div
                      key={pk}
                      className="px-4 py-3 flex items-center justify-between gap-2 hover:bg-fw-surface-2/60 transition"
                    >
                      <Link to={`/p/${pk}`} className="flex items-center gap-3 min-w-0 flex-1">
                        <Avatar src={hit.picture} pubkey={pk} name={name} size="md" />
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-sm font-semibold text-fw-text truncate hover:underline">
                              {name}
                            </span>
                            <WotBadge pubkey={pk} compact showFollowing />
                          </div>
                          <div className="text-xs text-fw-muted truncate">
                            {hit.nip05 ? hit.nip05.replace(/^_@/, '') : shortNpub}
                          </div>
                        </div>
                      </Link>
                      {!isMe && (
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={busy}
                            onClick={async () => {
                              setFollowBusy((b) => ({ ...b, [pk]: true }))
                              try {
                                await toggleFollow(pk)
                              } finally {
                                setFollowBusy((b) => ({ ...b, [pk]: false }))
                              }
                            }}
                            title={isFollowing ? `Unfollow ${name}` : `Follow ${name}`}
                            aria-label={isFollowing ? `Unfollow ${name}` : `Follow ${name}`}
                            className={`px-2 py-1 rounded-lg border text-[11px] font-medium flex items-center gap-1 transition cursor-pointer disabled:opacity-50 ${
                              isFollowing
                                ? 'bg-fw-surface-2 hover:bg-amber-500/15 border-fw-outline-variant hover:border-amber-500/45 text-fw-text-secondary hover:text-fw-warning-text'
                                : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 hover:border-emerald-400 text-fw-success-text'
                            }`}
                          >
                            {isFollowing ? (
                              <>
                                <UserMinus className="w-3 h-3" />
                                <span>{busy ? '…' : 'Unf'}</span>
                              </>
                            ) : (
                              <>
                                <UserPlus className="w-3 h-3" />
                                <span>{busy ? '…' : 'Fol'}</span>
                              </>
                            )}
                          </button>
                          <AddToListButton pubkey={pk} displayName={name} variant="compact" />
                          <button
                            type="button"
                            onClick={() =>
                              void (isMuted ? unblockPubkey(pk, name) : blockPubkey(pk, name))
                            }
                            title={isMuted ? `Unblock ${name}` : `Block & mute ${name}`}
                            aria-label={isMuted ? `Unblock ${name}` : `Block ${name}`}
                            className={`p-1.5 rounded-lg border transition cursor-pointer ${
                              isMuted
                                ? 'bg-red-600/30 border-red-500/60 text-red-200 hover:bg-red-600/40'
                                : 'bg-red-500/10 border-red-500/25 text-fw-error-text hover:bg-red-500/25 hover:border-red-500/50 hover:text-fw-error-text'
                            }`}
                          >
                            <Ban className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {showHashtagsSection && (
            <div className="border-b border-fw-outline-variant">
              <div className="px-4 py-2 bg-fw-surface-1 border-b border-fw-outline-variant flex items-center gap-1.5 text-xs font-semibold text-fw-text-secondary">
                <Hash className="w-3.5 h-3.5 text-fw-accent-text" />
                <span>Hashtags ({visibleHashtags.length})</span>
              </div>
              <div className="px-4 py-3 flex flex-wrap gap-2">
                {visibleHashtags.map((hit) => (
                  <button
                    key={hit.tag}
                    type="button"
                    onClick={() => {
                      setSearchScope('notes')
                      updateSearchParams(`#${hit.tag}`, selectedListDTag)
                    }}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition ${
                      hit.isFollowed
                        ? 'bg-fw-primary/15 border-fw-primary/40 text-fw-accent-text'
                        : 'bg-fw-surface-1 hover:bg-fw-surface-2 border-fw-outline-variant text-fw-text'
                    }`}
                  >
                    <span>#{hit.tag}</span>
                    {hit.count > 0 && (
                      <span className="text-[10px] text-fw-muted tabular-nums">{hit.count}</span>
                    )}
                  </button>
                ))}
              </div>
            </div>
          )}

          {showLiveSection && (
            <div className="border-b border-fw-outline-variant">
              <div className="px-4 py-2 bg-fw-surface-1 border-b border-fw-outline-variant flex items-center gap-1.5 text-xs font-semibold text-fw-text-secondary">
                <Radio className="w-3.5 h-3.5 text-fw-error-text" />
                <span>Live Streams ({visibleLiveStreams.length})</span>
              </div>
              <div className="divide-y divide-fw-outline-variant">
                {visibleLiveStreams.map((act) => {
                  const hostPk = (act.streamerPubkey || act.hostPubkey).toLowerCase()
                  const hostProf = profiles[hostPk] || profiles[act.hostPubkey.toLowerCase()]
                  const hostName =
                    hostProf?.display_name || hostProf?.name || `${act.hostPubkey.slice(0, 10)}…`
                  const naddr = encodeLiveNaddr(act.hostPubkey, act.dTag, act.relayHints)
                  const isLive = act.status === 'live'
                  return (
                    <Link
                      key={`${act.hostPubkey}:${act.dTag}`}
                      to={`/live/${naddr}`}
                      className="px-4 py-3 flex items-center gap-3 hover:bg-fw-surface-2/60 transition"
                    >
                      {act.image ? (
                        <img
                          src={act.image}
                          alt={act.title || act.dTag}
                          className="w-20 h-12 rounded-lg object-cover bg-fw-surface-0 border border-fw-outline-variant shrink-0"
                          loading="lazy"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="w-20 h-12 rounded-lg bg-fw-surface-1 border border-fw-outline-variant flex items-center justify-center shrink-0">
                          <Radio className="w-4 h-4 text-fw-accent-text" />
                        </div>
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span
                            className={`px-1.5 py-0.5 rounded text-[10px] font-bold uppercase ${
                              isLive
                                ? 'bg-red-500/20 text-fw-error-text border border-red-500/40'
                                : 'bg-fw-surface-2 text-fw-muted border border-fw-outline-variant'
                            }`}
                          >
                            {isLive ? 'LIVE' : act.status || 'STREAM'}
                          </span>
                          {typeof act.currentParticipants === 'number' && act.currentParticipants > 0 && (
                            <span className="text-[11px] text-fw-muted tabular-nums">
                              {act.currentParticipants.toLocaleString()} watching
                            </span>
                          )}
                        </div>
                        <div className="text-sm font-semibold text-fw-text truncate mt-0.5">
                          {act.title || act.dTag}
                        </div>
                        <div className="flex items-center gap-1.5 text-xs text-fw-muted mt-0.5">
                          <Avatar src={hostProf?.picture} pubkey={hostPk} name={hostName} size="sm" />
                          <span className="truncate">{hostName}</span>
                        </div>
                      </div>
                    </Link>
                  )
                })}
              </div>
            </div>
          )}

          {showNotesSection && (
            <div>
              {searchScope === 'all' && (showPeopleSection || showHashtagsSection || showLiveSection) && (
                <div className="px-4 py-2 bg-fw-surface-1 border-b border-fw-outline-variant text-xs font-semibold text-fw-text-secondary">
                  Notes ({filteredAndSortedNotes.length})
                </div>
              )}
              {filteredAndSortedNotes.map((ev) => (
                <NoteCard key={ev.id} event={ev} />
              ))}
            </div>
          )}

          {(showPeopleSection || showHashtagsSection || showLiveSection || showNotesSection) && (
            <div className="py-5 px-4 flex justify-center border-t border-fw-outline-variant/60">
              <button
                type="button"
                onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                className="px-3.5 py-2 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1.5 cursor-pointer transition"
              >
                <ArrowUp className="w-3.5 h-3.5 text-fw-accent-text" />
                Back to top
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
