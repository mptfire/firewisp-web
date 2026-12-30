import { useEffect, useMemo, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import {
  Sparkles,
  Flame,
  Users,
  Globe,
  TrendingUp,
  Network,
  Hash,
  List,
  Lock,
  Pin,
  Server,
  Loader2,
  ShieldCheck,
  RefreshCw,
  ArrowUp,
  Zap,
  ChevronDown,
  ChevronUp,
  Heart,
  Clock,
  X,
  Columns3,
  LayoutGrid,
  LayoutList,
  MessageSquare,
  SlidersHorizontal,
  Layers,
  AlignJustify,
} from 'lucide-react'
import type { Event } from 'nostr-tools/pure'
import { extractEventBlockHeight } from '../lib/blockClock'
import { formatRelativeTime } from '../lib/format'
import { extractEventHashtags, extractReplyRefs } from '../lib/nostr/content'
import { evaluateWotStatus } from '../lib/nostr/wot'
import { FAVORITES_LIST_DTAG, getListFeedDTag, makeListFeedKey } from '../lib/nostr/followSets'
import {
  capActiveRelaySetUrls,
  getCustomFeedStorageKey,
  getInterestFeedDTag,
  getRelaySetFeedDTag,
  isAnyCustomFeedKey,
  isInterestFeedKey,
  isRelaySetFeedKey,
  makeInterestFeedKey,
  makeRelaySetFeedKey,
} from '../lib/nostr/nip51Sets'
import { evaluateNoteSpam, isFastReplyBot, isTopLevelNote } from '../lib/nostr/spamFilter'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useListsStore } from '../lib/store/useListsStore'
import { useNostrStore, type FeedTab } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useWotStore } from '../lib/store/useWotStore'
import { extractFeedGalleryPosts, FeedGalleryGrid } from '../components/FeedGalleryGrid'
import { ConversationsFeed } from '../components/ConversationsFeed'
import { LiveNowRow } from '../components/LiveNowRow'
import { LiveZapsCard } from '../components/LiveZapsCard'
import { NoteCard } from '../components/NoteCard'
import { Avatar } from '../components/Avatar'
import { Composer } from '../components/Composer'
import { useComposerUiStore } from '../lib/store/useComposerUiStore'
import { useThreadPaneStore } from '../lib/store/useThreadPaneStore'
import { CompactNoteRow } from '../components/feed/CompactNoteRow'
import { nostrPool } from '../lib/nostr/pool'
import {
  DEFAULT_FEED_KIND_GROUPS,
  FEED_KIND_GROUPS_META,
  filterFeedItemsByAuthor,
  filterFeedItemsByKinds,
  getExtraKindsToFetch,
  getFeedItemActorPubkey,
  getFeedItemPreview,
  groupFeedItemsByAuthor,
  isDefaultFeedKindGroups,
  type FeedKindGroupState,
} from '../lib/feedViewFilters'
import {
  listSavedDrafts,
  listScheduledPosts,
  removeSavedDraft,
  removeScheduledPost,
  type SavedDraft,
  type ScheduledPost,
} from '../lib/scheduledPosts'
import { useT } from '../lib/i18n'

const EMPTY_IDS: string[] = []

function FeedSkeleton() {
  return (
    <div className="divide-y divide-fw-outline-variant">
      {[0, 1, 2, 3, 4].map((i) => (
        <div key={i} className="px-4 py-4 flex gap-3 animate-pulse">
          <div className="w-10 h-10 rounded-full bg-fw-surface-2 shrink-0" />
          <div className="flex-1 space-y-2.5 pt-1">
            <div className="flex gap-2">
              <div className="h-3.5 w-28 rounded bg-fw-surface-2" />
              <div className="h-3.5 w-12 rounded bg-fw-surface-2" />
            </div>
            <div className="h-3.5 w-full rounded bg-fw-surface-2" />
            <div className="h-3.5 w-4/5 rounded bg-fw-surface-2" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function FeedPage() {
  const t = useT()
  const pubkey = useAuthStore((s) => s.pubkey)
  const tab = useNostrStore((s) => s.activeFeedTab)
  const setTab = useNostrStore((s) => s.setActiveFeedTab)
  const activeListDTag = getListFeedDTag(tab)
  const activeInterestDTag = getInterestFeedDTag(tab)
  const activeRelaySetDTag = getRelaySetFeedDTag(tab)
  const customStorageKey = isAnyCustomFeedKey(tab) ? getCustomFeedStorageKey(tab) : null
  const listsMap = useListsStore((s) => s.lists)
  const newPostOpen = useComposerUiStore((s) => s.newPostOpen)
  const closeNewPost = useComposerUiStore((s) => s.closeNewPost)
  const [scheduledPosts, setScheduledPosts] = useState<ScheduledPost[]>([])
  const [savedDrafts, setSavedDrafts] = useState<SavedDraft[]>([])
  const [feedPulseActive, setFeedPulseActive] = useState(false)
  const triggerFeedPulse = () => {
    setFeedPulseActive(true)
  }
  useEffect(() => {
    if (!feedPulseActive) return
    const timer = setTimeout(() => setFeedPulseActive(false), 700)
    return () => clearTimeout(timer)
  }, [feedPulseActive])
  useEffect(() => {
    if (newPostOpen) {
      setScheduledPosts(listScheduledPosts(pubkey))
      setSavedDrafts(listSavedDrafts(pubkey))
    }
  }, [newPostOpen, pubkey])
  const interestSets = useListsStore((s) => s.interestSets)
  const relaySets = useListsStore((s) => s.relaySets)
  const listsLoading = useListsStore((s) => s.loading)
  const activeList = activeListDTag ? listsMap[activeListDTag] : undefined
  const activeInterestSet = activeInterestDTag ? interestSets[activeInterestDTag] : undefined
  const activeRelaySet = activeRelaySetDTag ? relaySets[activeRelaySetDTag] : undefined
  const showRepliesInFollows = useNostrStore((s) => s.showRepliesInFollows)
  const setShowRepliesInFollows = useNostrStore((s) => s.setShowRepliesInFollows)
  const follows = useNostrStore((s) => s.follows)
  const followedHashtags = useNostrStore((s) => s.followedHashtags)
  const extendedAuthors = useNostrStore((s) => s.extendedAuthors)
  const loadingExtendedGraph = useNostrStore((s) => s.loadingExtendedGraph)
  const loadingMore = useNostrStore((s) => s.loadingMore)
  const events = useNostrStore((s) => s.events)
  const deletedEventIds = useNostrStore((s) => s.deletedEventIds)
  const forYouFeedIds = useNostrStore((s) => s.forYouFeedIds)
  const forYouSuppIds = useNostrStore((s) => s.forYouSuppIds)
  const firewispFeedIds = useNostrStore((s) => s.firewispFeedIds)
  const followingFeedIds = useNostrStore((s) => s.followingFeedIds)
  const extendedFeedIds = useNostrStore((s) => s.extendedFeedIds)
  const trendingFeedIds = useNostrStore((s) => s.trendingFeedIds)
  const zappedFeedIds = useNostrStore((s) => s.zappedFeedIds)
  const globalFeedIds = useNostrStore((s) => s.globalFeedIds)
  const activeListFeedIds = useNostrStore((s) =>
    customStorageKey ? (s.listFeedIds[customStorageKey] ?? EMPTY_IDS) : EMPTY_IDS,
  )
  const pendingIds = useNostrStore((s) => s.pendingFeedIds[s.activeFeedTab] ?? EMPTY_IDS)
  const loadingFeed = useNostrStore((s) => s.loadingFeed)
  const feedRefreshTick = useNostrStore((s) => s.feedRefreshTick)
  const bumpFeedRefresh = useNostrStore((s) => s.bumpFeedRefresh)
  const flushPendingFeed = useNostrStore((s) => s.flushPendingFeed)
  const loadOlderFeed = useNostrStore((s) => s.loadOlderFeed)
  const clearFeedTab = useNostrStore((s) => s.clearFeedTab)
  const isEventMuted = useNostrStore((s) => s.isEventMuted)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const deletedByAuthor = useNostrStore((s) => s.deletedByAuthor)
  const spamFilterEnabled = useSettingsStore((s) => s.spamFilterEnabled)
  const replyBotFilterEnabled = useSettingsStore((s) => s.replyBotFilterEnabled)
  const feedViewMode = useSettingsStore((s) => s.feedViewMode)
  const setFeedViewMode = useSettingsStore((s) => s.setFeedViewMode)
  const liveBarPlacement = useSettingsStore((s) => s.liveBarPlacement)
  const replyBotMaxSeconds = useSettingsStore((s) => s.replyBotMaxSeconds)
  const hideRepliesInExplore = useSettingsStore((s) => s.hideRepliesInExplore)
  const requirePowInExplore = useSettingsStore((s) => s.requirePowInExplore)
  const showFireWispTab = useSettingsStore((s) => s.showFireWispTab)
  const showExtendedTab = useSettingsStore((s) => s.showExtendedTab)
  const showExploreTab = useSettingsStore((s) => s.showExploreTab)
  const showZappedTab = useSettingsStore((s) => s.showZappedTab)
  const forYouIncludeFollows = useSettingsStore((s) => s.forYouIncludeFollows)
  const forYouIncludeExtended = useSettingsStore((s) => s.forYouIncludeExtended)
  const forYouIncludeFavorites = useSettingsStore((s) => s.forYouIncludeFavorites)
  const forYouIncludeWotZapped = useSettingsStore((s) => s.forYouIncludeWotZapped)
  const forYouIncludeTrending = useSettingsStore((s) => s.forYouIncludeTrending)
  const setForYouIncludeFollows = useSettingsStore((s) => s.setForYouIncludeFollows)
  const setForYouIncludeExtended = useSettingsStore((s) => s.setForYouIncludeExtended)
  const setForYouIncludeFavorites = useSettingsStore((s) => s.setForYouIncludeFavorites)
  const setForYouIncludeWotZapped = useSettingsStore((s) => s.setForYouIncludeWotZapped)
  const setForYouIncludeTrending = useSettingsStore((s) => s.setForYouIncludeTrending)
  const forYouTopicOverrides = useSettingsStore((s) => s.forYouTopicOverrides)
  const setForYouTopicOverride = useSettingsStore((s) => s.setForYouTopicOverride)
  const wotFilterZapped = useSettingsStore((s) => s.wotFilterZapped)
  const setWotFilterZapped = useSettingsStore((s) => s.setWotFilterZapped)
  const wotFilterExplore = useSettingsStore((s) => s.wotFilterExplore)
  const setWotFilterExplore = useSettingsStore((s) => s.setWotFilterExplore)
  const wotMinVouches = useSettingsStore((s) => s.wotMinVouches)
  const wotCollectiveMuteDownrank = useSettingsStore((s) => s.wotCollectiveMuteDownrank)
  const wotCollectiveMuteThreshold = useSettingsStore((s) => s.wotCollectiveMuteThreshold)
  const nip85Enabled = useSettingsStore((s) => s.nip85Enabled)
  const nip85MinRank = useSettingsStore((s) => s.nip85MinRank)
  const wotEntries = useWotStore((s) => s.entries)
  const muteCounts = useWotStore((s) => s.muteCounts)
  const nip85Scores = useWotStore((s) => s.nip85Scores)
  const sidebarFeedMode = useSettingsStore((s) => s.sidebarFeedMode)
  const pinnedListTabs = useSettingsStore((s) => s.pinnedListTabs)
  const togglePinnedListTab = useSettingsStore((s) => s.togglePinnedListTab)
  const showLiveZaps = useSettingsStore((s) => s.showLiveZaps)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const mutedHashtags = useSettingsStore((s) => s.mutedHashtags)
  const mutedWords = useSettingsStore((s) => s.mutedWords)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const privateMutedHashtags = useSettingsStore((s) => s.privateMutedHashtags)
  // Per-hashtag For You topic chips: followed hashtags minus muted ones (public + private mutes).
  const forYouTopicTags = useMemo(() => {
    const muted = new Set(
      [...mutedHashtags, ...privateMutedHashtags].map((t) => String(t || '').trim().toLowerCase()),
    )
    const out: string[] = []
    for (const raw of followedHashtags) {
      const tag = String(raw || '').trim().toLowerCase()
      if (tag && !muted.has(tag) && !out.includes(tag)) out.push(tag)
    }
    return out
  }, [followedHashtags, mutedHashtags, privateMutedHashtags])
  const forYouEnabledTopicCount = forYouTopicTags.filter((t) => forYouTopicOverrides[t] !== false).length
  const favoritesMembers = useMemo(
    () => new Set((listsMap[FAVORITES_LIST_DTAG]?.members ?? []).map((m) => m.toLowerCase())),
    [listsMap],
  )
  const [topicsMenuOpen, setTopicsMenuOpen] = useState(false)
  const [tuneOpen, setTuneOpen] = useState(false)
  const [tuneMenuPos, setTuneMenuPos] = useState<{ top: number; left: number } | null>(null)
  const [kindsOpen, setKindsOpen] = useState(false)
  const [kindsMenuPos, setKindsMenuPos] = useState<{ top: number; left: number } | null>(null)
  const readSavedKinds = (key: string): FeedKindGroupState | null => {
    try {
      const raw = localStorage.getItem(key)
      return raw ? { ...DEFAULT_FEED_KIND_GROUPS, ...(JSON.parse(raw) as Partial<FeedKindGroupState>) } : null
    } catch {
      return null
    }
  }
  const [appliedKindGroups, setAppliedKindGroups] = useState<FeedKindGroupState>(() =>
    readSavedKinds('firewisp_feed_kinds_v2') || readSavedKinds('firewisp_feed_kinds_v1') || DEFAULT_FEED_KIND_GROUPS,
  )
  const [draftKindGroups, setDraftKindGroups] = useState<FeedKindGroupState>(appliedKindGroups)
  const [extraKindEvents, setExtraKindEvents] = useState<Event[]>([])
  const [extraKindsLoading, setExtraKindsLoading] = useState(false)
  const [feedGroupedView, setFeedGroupedView] = useState<boolean>(() => {
    try {
      return localStorage.getItem('firewisp_feed_grouped_v1') === '1'
    } catch {
      return false
    }
  })
  const [compactView, setCompactViewState] = useState<boolean>(() => {
    try {
      return localStorage.getItem('firewisp_compact_list_v1') === '1'
    } catch {
      return false
    }
  })
  const [groupedLayout, setGroupedLayoutState] = useState<'compact' | 'full' | 'grid'>(() => {
    try {
      const saved = localStorage.getItem('firewisp_grouped_layout_v1')
      if (saved === 'compact' || saved === 'full' || saved === 'grid') return saved
    } catch {
      // ignore storage errors
    }
    return 'compact'
  })
  const [selectedAuthorFeedPubkey, setSelectedAuthorFeedPubkey] = useState<string | null>(null)
  const [expandedAuthors, setExpandedAuthors] = useState<Record<string, boolean>>({})
  const [authorOlderEvents, setAuthorOlderEvents] = useState<Event[]>([])
  const [loadingOlderAuthor, setLoadingOlderAuthor] = useState(false)
  const [noMoreOlderAuthor, setNoMoreOlderAuthor] = useState(false)
  const [authorFilter, setAuthorFilter] = useState('')
  const profiles = useNostrStore((s) => s.profiles)
  const setToast = useNostrStore((s) => s.setToast)
  const isEventMutedForExtra = useNostrStore((s) => s.isEventMuted)
  const isEventDeletedForExtra = useNostrStore((s) => s.isEventDeleted)
  const inlineMediaPlayback = useSettingsStore((s) => s.inlineMediaPlayback)
  const setInlineMediaPlayback = useSettingsStore((s) => s.setInlineMediaPlayback)
  const privateMutedWords = useSettingsStore((s) => s.privateMutedWords)
  const setSpamFilterEnabled = useSettingsStore((s) => s.setSpamFilterEnabled)

  const setCompactView = (next: boolean) => {
    setCompactViewState(next)
    try {
      localStorage.setItem('firewisp_compact_list_v1', next ? '1' : '0')
    } catch {
      // ignore storage errors
    }
  }

  const setGroupedLayout = (next: 'compact' | 'full' | 'grid') => {
    setGroupedLayoutState(next)
    try {
      localStorage.setItem('firewisp_grouped_layout_v1', next)
    } catch {
      // ignore storage errors
    }
  }

  const applyKinds = (next: FeedKindGroupState) => {
    setAppliedKindGroups(next)
    setDraftKindGroups(next)
    try {
      localStorage.setItem('firewisp_feed_kinds_v2', JSON.stringify(next))
    } catch {
      // ignore storage errors
    }
    setKindsOpen(false)
  }

  useEffect(() => {
    if (!tuneOpen && !kindsOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setTuneOpen(false)
        setKindsOpen(false)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [tuneOpen, kindsOpen])

  // On-demand relay fetch for optional extra kind groups (Comments, Highlights, Wikis, Bookmarks, Articles)
  const extraKindsKey = getExtraKindsToFetch(appliedKindGroups).join(',')
  useEffect(() => {
    const extraKinds = getExtraKindsToFetch(appliedKindGroups)
    let cancelled = false
    if (extraKinds.length === 0) {
      setExtraKindEvents([])
      setExtraKindsLoading(false)
      return
    }
    setExtraKindsLoading(true)
    const relays = useSettingsStore.getState().getReadRelays().slice(0, 8)
    const since = Math.floor(Date.now() / 1000) - 5 * 86400
    const queries: Array<Promise<Event[]>> = []
    if (tab === 'following' && follows.length > 0) {
      const capped = follows.slice(0, 400)
      for (let i = 0; i < capped.length; i += 100) {
        queries.push(
          nostrPool.query(
            relays,
            { kinds: extraKinds, authors: capped.slice(i, i + 100), since, limit: 80 },
            6000,
          ),
        )
      }
    } else {
      queries.push(nostrPool.query(relays, { kinds: extraKinds, since, limit: 120 }, 6000))
    }
    void Promise.allSettled(queries).then((results) => {
      if (cancelled) return
      const byId = new Map<string, Event>()
      for (const r of results) {
        if (r.status === 'fulfilled') {
          for (const ev of r.value) byId.set(ev.id, ev)
        }
      }
      setExtraKindEvents([...byId.values()])
      setExtraKindsLoading(false)
    })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [extraKindsKey, tab, follows.length])

  const PAGE_SIZE = 40
  const [noMoreOlder, setNoMoreOlder] = useState(false)
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE)
  const [mobileLiveZapsOpen, setMobileLiveZapsOpen] = useState(false)

  useEffect(() => {
    setNoMoreOlder(false)
    setVisibleCount(PAGE_SIZE)
    setSelectedAuthorFeedPubkey(null)
    setExpandedAuthors({})
    setAuthorOlderEvents([])
    setNoMoreOlderAuthor(false)
  }, [tab, pubkey, feedRefreshTick])

  useEffect(() => {
    setAuthorOlderEvents([])
    setNoMoreOlderAuthor(false)
    setLoadingOlderAuthor(false)
  }, [selectedAuthorFeedPubkey])

  const handleRefresh = () => {
    setNoMoreOlder(false)
    setVisibleCount(PAGE_SIZE)
    clearFeedTab(tab)
    bumpFeedRefresh()
  }

  const handleShowNew = () => {
    flushPendingFeed(tab)
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const handleLoadOlder = async (loadedCount: number) => {
    if (visibleCount < loadedCount) {
      setVisibleCount((n) => n + PAGE_SIZE)
      return
    }
    // When isolated to a single author in Group By Author, fetch older notes specifically for that author
    if (selectedAuthorFeedPubkey && feedGroupedView) {
      if (loadingOlderAuthor) return
      setLoadingOlderAuthor(true)
      try {
        const readRelays = [
          ...new Set([
            ...useSettingsStore.getState().getReadRelays(),
            ...useNostrStore.getState().userReadRelays,
          ]),
        ].slice(0, 8)
        let oldestTs = Math.floor(Date.now() / 1000)
        for (const it of selectedAuthorItems) {
          if (it.event.created_at < oldestTs) oldestTs = it.event.created_at
        }
        for (const ev of authorOlderEvents) {
          if (ev.created_at < oldestTs) oldestTs = ev.created_at
        }
        const fetched = await nostrPool.queryFast(
          readRelays,
          {
            kinds: [1, 6, 20, 21, 22, 1068, 6969],
            authors: [selectedAuthorFeedPubkey],
            until: Math.max(1, oldestTs - 1),
            limit: 40,
          },
          { maxWaitMs: 3_500, eoseGraceMs: 450 },
        )
        const existingIds = new Set([
          ...selectedAuthorItems.map((it) => it.event.id),
          ...authorOlderEvents.map((ev) => ev.id),
        ])
        const fresh = (fetched as Event[]).filter(
          (ev) =>
            ev.pubkey.toLowerCase() === selectedAuthorFeedPubkey &&
            !existingIds.has(ev.id) &&
            !isEventDeleted(ev) &&
            !isEventMuted(ev),
        )
        if (fresh.length === 0) {
          setNoMoreOlderAuthor(true)
        } else {
          useNostrStore.getState().ingestEventsBatch(fresh)
          setAuthorOlderEvents((prev) =>
            [...prev, ...fresh].sort((a, b) => b.created_at - a.created_at),
          )
          setVisibleCount((n) => n + PAGE_SIZE)
        }
      } finally {
        setLoadingOlderAuthor(false)
      }
      return
    }
    const added = await loadOlderFeed(tab)
    if (added === 0) setNoMoreOlder(true)
    else setVisibleCount((n) => n + PAGE_SIZE)
  }

  const ids = customStorageKey
    ? activeListFeedIds
    : tab === 'foryou'
      ? forYouFeedIds
      : tab === 'firewisp'
        ? firewispFeedIds
        : tab === 'following'
          ? followingFeedIds
          : tab === 'extended'
            ? extendedFeedIds
            : tab === 'trending'
              ? trendingFeedIds
              : tab === 'zapped'
                ? zappedFeedIds
                : globalFeedIds

  const { items, spamBlockedCount, pendingCount } = useMemo(() => {
    const out: Array<{ event: Event; repostedBy?: string; repostBlockHeight?: number | null }> = []
    const seen = new Set<string>()
    const seenContentAuthors = new Map<string, Set<string>>()
    const authorCounts = new Map<string, number>()
    const followSet = new Set(follows.map((p) => p.toLowerCase()))
    const extendedSet = new Set(extendedAuthors.map((p) => p.toLowerCase()))
    const listMemberSet = activeList
      ? new Set(activeList.members.map((p) => p.toLowerCase()))
      : null
    const interestTagSet = activeInterestSet
      ? new Set(activeInterestSet.items.map((t) => t.toLowerCase()))
      : null
    const myPk = pubkey?.toLowerCase()
    let blocked = 0

    const shouldSpamFilter =
      (tab === 'foryou' || tab === 'global' || tab === 'trending' || tab === 'zapped') &&
      spamFilterEnabled

    const resolveVisibleItem = (
      id: string,
      trackSpamBlock: boolean,
      spamSeenContent: Map<string, Set<string>>,
      spamAuthorCounts: Map<string, number>,
    ): { event: Event; repostedBy?: string; repostBlockHeight?: number | null } | null => {
      const ev = events[id]
      if (!ev || isEventDeleted(ev) || isEventMuted(ev)) return null

      // STRICT FOLLOWS GATE: never render unfollowed accounts inside Follows
      if (tab === 'following') {
        const evAuthor = ev.pubkey.toLowerCase()
        if (evAuthor !== myPk && !followSet.has(evAuthor)) return null
      }

      // STRICT LIST GATE: only members of the selected NIP-51 list appear here
      if (activeListDTag) {
        if (!listMemberSet || !listMemberSet.has(ev.pubkey.toLowerCase())) return null
      }

      // STRICT INTEREST GATE: must match at least one hashtag from the active Interest set
      if (activeInterestDTag) {
        if (!interestTagSet || !extractEventHashtags(ev).some((h) => interestTagSet.has(h))) {
          return null
        }
      }

      // STRICT FOR YOU GATE (when signed in): only enabled Follows, enabled Extended WoT, or vetted Trending/Topic picks
      if (tab === 'foryou' && myPk) {
        const evAuthor = ev.pubkey.toLowerCase()
        const allowedFollow = forYouIncludeFollows && (evAuthor === myPk || followSet.has(evAuthor))
        const allowedExtended = forYouIncludeExtended && extendedSet.has(evAuthor)
        const allowedFavorites = forYouIncludeFavorites && favoritesMembers.has(evAuthor)
        if (!allowedFollow && !allowedExtended && !allowedFavorites && !forYouSuppIds[ev.id]) {
          return null
        }
      }

      // Optional WoT filter on Zapped / Explore feeds
      if (myPk && ((tab === 'zapped' && wotFilterZapped) || (tab === 'global' && wotFilterExplore))) {
        const wot = evaluateWotStatus({
          targetPubkey: ev.pubkey,
          myPubkey: myPk,
          followsSet: followSet,
          entries: wotEntries,
          muteCounts,
          minVouches: wotMinVouches,
          nip85Scores: nip85Enabled ? nip85Scores : undefined,
          nip85MinRank,
          collectiveMuteDownrank: wotCollectiveMuteDownrank,
          collectiveMuteThreshold: wotCollectiveMuteThreshold,
        })
        if (!wot.trusted) return null
      }

      let targetEv: Event = ev
      let repostedBy: string | undefined
      let repostBlockHeight: number | null | undefined
      if (ev.kind === 6) {
        const targetId = ev.tags.find((t) => t[0] === 'e' && t[1])?.[1]
        const inner = targetId ? events[targetId] : undefined
        if (!inner || isEventDeleted(inner) || isEventMuted(inner)) return null
        targetEv = inner
        repostedBy = ev.pubkey
        repostBlockHeight = extractEventBlockHeight(ev)
      }

      if (seen.has(targetEv.id)) return null

      // Hide replies (including reposted replies) in Follows, For You, Extended, Fire Wisp & Custom Sets when replies are hidden
      if (
        (tab === 'following' ||
          tab === 'foryou' ||
          tab === 'extended' ||
          tab === 'firewisp' ||
          Boolean(customStorageKey)) &&
        !showRepliesInFollows &&
        targetEv.kind === 1 &&
        !isTopLevelNote(targetEv)
      ) {
        return null
      }

      if (
        (tab === 'global' || tab === 'trending') &&
        hideRepliesInExplore &&
        targetEv.kind === 1 &&
        !isTopLevelNote(targetEv)
      ) {
        return null
      }

      const refs = extractReplyRefs(targetEv)
      const directParentId = refs.replyId || refs.rootId
      const parentCreatedAt = directParentId ? events[directParentId]?.created_at : undefined

      if (shouldSpamFilter) {
        const verdict = evaluateNoteSpam(targetEv, {
          myPubkey: pubkey,
          follows: followSet,
          seenContentAuthors: spamSeenContent,
          authorCounts: spamAuthorCounts,
          maxPerAuthor: tab === 'foryou' ? 3 : 2,
          requirePowBits: tab === 'global' && requirePowInExplore ? 12 : 0,
          parentCreatedAt,
          replyBotMaxSeconds: replyBotFilterEnabled ? replyBotMaxSeconds : 0,
        })
        if (verdict.isSpam) {
          if (trackSpamBlock) blocked++
          return null
        }
      } else if (
        replyBotFilterEnabled &&
        replyBotMaxSeconds > 0 &&
        isFastReplyBot(targetEv, parentCreatedAt, {
          myPubkey: pubkey,
          follows: followSet,
          maxSeconds: replyBotMaxSeconds,
        })
      ) {
        if (trackSpamBlock) blocked++
        return null
      }

      return { event: targetEv, repostedBy, repostBlockHeight }
    }

    for (const id of ids) {
      const resolved = resolveVisibleItem(id, true, seenContentAuthors, authorCounts)
      if (!resolved) continue
      seen.add(resolved.event.id)
      out.push(resolved)
    }

    // Count pending notes with fresh spam maps so authors already in `ids` don't hide the "Show new notes" pill
    let visiblePending = 0
    if (pendingIds && pendingIds.length > 0) {
      const pendingSeen = new Set<string>()
      const pendingContentAuthors = new Map<string, Set<string>>()
      const pendingAuthorCounts = new Map<string, number>()
      for (const pid of pendingIds) {
        const resolved = resolveVisibleItem(pid, false, pendingContentAuthors, pendingAuthorCounts)
        if (!resolved || pendingSeen.has(resolved.event.id)) continue
        pendingSeen.add(resolved.event.id)
        visiblePending++
      }
    }

    return { items: out, spamBlockedCount: blocked, pendingCount: visiblePending }
  }, [
    ids,
    pendingIds,
    events,
    deletedEventIds,
    deletedByAuthor,
    isEventDeleted,
    isEventMuted,
    tab,
    showRepliesInFollows,
    spamFilterEnabled,
    replyBotFilterEnabled,
    replyBotMaxSeconds,
    hideRepliesInExplore,
    requirePowInExplore,
    mutedPubkeys,
    mutedHashtags,
    mutedWords,
    privateMutedPubkeys,
    privateMutedHashtags,
    privateMutedWords,
    pubkey,
    follows,
    extendedAuthors,
    forYouIncludeFollows,
    forYouIncludeExtended,
    forYouIncludeFavorites,
    favoritesMembers,
    forYouSuppIds,
    wotFilterZapped,
    wotFilterExplore,
    wotEntries,
    muteCounts,
    wotMinVouches,
    wotCollectiveMuteDownrank,
    wotCollectiveMuteThreshold,
    nip85Enabled,
    nip85Scores,
    nip85MinRank,
    customStorageKey,
    activeListDTag,
    activeList,
    activeInterestDTag,
    activeInterestSet,
  ])

  const activeCustomPinKey = activeListDTag
    ? activeListDTag
    : activeInterestDTag || activeRelaySetDTag
      ? tab
      : null
  const activeCustomExists = activeListDTag
    ? Boolean(activeList)
    : activeInterestDTag
      ? Boolean(activeInterestSet)
      : activeRelaySetDTag
        ? Boolean(activeRelaySet)
        : false
  const activeCustomManagePath = activeListDTag
    ? `/lists/${encodeURIComponent(activeListDTag)}`
    : activeInterestDTag
      ? `/lists/interests/${encodeURIComponent(activeInterestDTag)}`
      : activeRelaySetDTag
        ? `/lists/relays/${encodeURIComponent(activeRelaySetDTag)}`
        : '/lists'
  const isPinnedActiveList = activeCustomPinKey
    ? pinnedListTabs.includes(activeCustomPinKey)
    : false

  const viewItems = useMemo(() => {
    const baseFiltered = filterFeedItemsByKinds(items, appliedKindGroups)
    const seenIds = new Set(baseFiltered.map((it) => it.event.id))
    const extraItems: Array<{ event: Event; repostedBy?: string }> = []
    for (const ev of extraKindEvents) {
      if (seenIds.has(ev.id)) continue
      if (isEventMutedForExtra(ev) || isEventDeletedForExtra(ev)) continue
      seenIds.add(ev.id)
      extraItems.push({ event: ev })
    }
    const extraKept = filterFeedItemsByKinds(extraItems, appliedKindGroups)
    const combined = extraKept.length > 0
      ? [...baseFiltered, ...extraKept].sort((a, b) => b.event.created_at - a.event.created_at)
      : baseFiltered
    return filterFeedItemsByAuthor(combined, authorFilter, profiles)
  }, [items, appliedKindGroups, extraKindEvents, isEventMutedForExtra, isEventDeletedForExtra, authorFilter, profiles])

  const authorGroups = useMemo(
    () => (feedGroupedView ? groupFeedItemsByAuthor(viewItems) : []),
    [viewItems, feedGroupedView],
  )
  const galleryAuthorGroups = useMemo(() => {
    if (!feedGroupedView || groupedLayout !== 'grid') return []
    return authorGroups
      .map((g) => {
        const mediaItems = g.items.filter((it) => extractFeedGalleryPosts([it]).length > 0)
        return { pubkey: g.pubkey, items: g.items, mediaItems }
      })
      .filter((g) => g.mediaItems.length > 0)
  }, [authorGroups, feedGroupedView, groupedLayout])
  const selectedAuthorItems = useMemo(() => {
    if (!selectedAuthorFeedPubkey || !feedGroupedView) return []
    const base = viewItems.filter((it) => getFeedItemActorPubkey(it) === selectedAuthorFeedPubkey)
    if (authorOlderEvents.length === 0) return base
    const seen = new Set(base.map((it) => it.event.id))
    const extras: Array<{ event: Event; repostedBy?: string; repostBlockHeight?: number | null }> = []
    for (const ev of authorOlderEvents) {
      if (seen.has(ev.id)) continue
      if (isEventMutedForExtra(ev) || isEventDeletedForExtra(ev)) continue
      const item = { event: ev }
      if (filterFeedItemsByKinds([item], appliedKindGroups).length === 0) continue
      seen.add(ev.id)
      extras.push(item)
    }
    return extras.length > 0
      ? [...base, ...extras].sort((a, b) => b.event.created_at - a.event.created_at)
      : base
  }, [
    viewItems,
    selectedAuthorFeedPubkey,
    feedGroupedView,
    authorOlderEvents,
    isEventMutedForExtra,
    isEventDeletedForExtra,
    appliedKindGroups,
  ])
  const activePaginatedCount =
    selectedAuthorFeedPubkey && feedGroupedView
      ? selectedAuthorItems.length
      : feedGroupedView
        ? groupedLayout === 'grid'
          ? galleryAuthorGroups.length
          : authorGroups.length
        : viewItems.length
  const isCompactActive = feedGroupedView ? groupedLayout === 'compact' : compactView && feedViewMode === 'list'
  const isFullListActive = feedGroupedView ? groupedLayout === 'full' : !compactView && feedViewMode === 'list'
  const isGridActive = feedGroupedView ? groupedLayout === 'grid' : feedViewMode === 'grid' || feedViewMode === 'masonry'

  const openNoteThread = (ev: Event) => {
    if (window.location.pathname === '/') {
      useThreadPaneStore.getState().openThreadInPane(ev.id, { hintAuthors: [ev.pubkey] })
    } else {
      window.location.href = `/e/${ev.id}`
    }
  }

  return (
    <div>
      {tab === 'conversations' ? (
        <ConversationsFeed />
      ) : (
        <>

      {/* Slim feed view header (no duplicated title — left Feeds tree already shows active feed) */}
      <div
        data-fw-feed-tabs=""
        className="sticky top-[calc(52px+env(safe-area-inset-top,0px))] md:top-0 z-20 bg-fw-surface-0/95 backdrop-blur-md border-b border-fw-outline-variant"
      >
        <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div role="group" aria-label="Feed view mode" className="flex items-center gap-4 text-xs font-medium shrink-0">
            <button
              type="button"
              data-testid="feed-grouped-view-tab"
              aria-pressed={!feedGroupedView}
              onClick={() => {
                setFeedGroupedView(false)
                setSelectedAuthorFeedPubkey(null)
                try { localStorage.setItem('firewisp_feed_grouped_v1', '0') } catch {}
              }}
              className={`py-1 border-b-2 transition cursor-pointer ${
                !feedGroupedView
                  ? 'border-fw-primary text-fw-text font-semibold'
                  : 'border-transparent text-fw-muted hover:text-fw-text'
              }`}
            >
              Feed
            </button>
            <button
              type="button"
              data-testid="feed-grouped-mode-tab"
              aria-pressed={feedGroupedView}
              onClick={() => {
                setFeedGroupedView(true)
                setSelectedAuthorFeedPubkey(null)
                try { localStorage.setItem('firewisp_feed_grouped_v1', '1') } catch {}
              }}
              className={`py-1 border-b-2 transition cursor-pointer ${
                feedGroupedView
                  ? 'border-fw-primary text-fw-text font-semibold'
                  : 'border-transparent text-fw-muted hover:text-fw-text'
              }`}
            >
              Group By Author
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 ml-auto">
            <input
                type="search"
                value={authorFilter}
                onChange={(e) => setAuthorFilter(e.target.value)}
                placeholder="Filter by author…"
                aria-label="Filter feed by author"
                data-testid="feed-author-filter"
                className="w-44 sm:w-56 px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text placeholder:text-fw-muted focus:outline-none focus:border-fw-primary transition"
              />
            <div className="relative flex items-center">
                <button
                  type="button"
                  data-testid="kinds-filter-button"
                  aria-expanded={kindsOpen}
                  aria-label="Filter feed by event kinds"
                  onClick={(e) => {
                    if (kindsOpen) {
                      setKindsOpen(false)
                    } else {
                      setDraftKindGroups({ ...appliedKindGroups })
                      const r = e.currentTarget.getBoundingClientRect()
                      setKindsMenuPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.right - 320, window.innerWidth - 328)) })
                      setKindsOpen(true)
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                    !isDefaultFeedKindGroups(appliedKindGroups) || kindsOpen
                      ? 'bg-fw-primary/12 text-fw-accent-text'
                      : 'text-fw-muted hover:text-fw-text hover:bg-fw-surface-2'
                  }`}
                >
                  <Layers className="w-[18px] h-[18px]" />
                  <span className="hidden sm:inline">Kinds</span>
                  {!isDefaultFeedKindGroups(appliedKindGroups) && (
                    <span className="w-1.5 h-1.5 rounded-full bg-fw-primary shrink-0" aria-hidden="true" />
                  )}
                </button>

                {kindsOpen && kindsMenuPos && (
                  <>
                    <button
                      type="button"
                      aria-label="Close kinds filter"
                      className="fixed inset-0 z-40 cursor-default bg-transparent"
                      onClick={() => setKindsOpen(false)}
                    />
                    <div
                      role="dialog"
                      aria-label="Event kinds filter"
                      data-testid="kinds-filter-popover"
                      style={{ top: kindsMenuPos.top, left: kindsMenuPos.left }}
                      className="fixed z-50 w-80 rounded-xl bg-fw-surface-1 border border-fw-outline-variant shadow-2xl p-3 space-y-3"
                    >
                      <div className="grid grid-cols-2 gap-2">
                        {FEED_KIND_GROUPS_META.map((meta) => {
                          const selected = draftKindGroups[meta.key]
                          return (
                            <button
                              key={meta.key}
                              type="button"
                              aria-pressed={selected}
                              onClick={() =>
                                setDraftKindGroups((prev) => ({ ...prev, [meta.key]: !prev[meta.key] }))
                              }
                              className={`text-left rounded-xl border p-2.5 transition cursor-pointer ${
                                meta.key === 'polls' ? 'col-span-2' : ''
                              } ${
                                selected
                                  ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                                  : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
                              }`}
                            >
                              <span className="block text-xs font-bold">{meta.label}</span>
                              <span className="block text-[10px] text-fw-muted mt-0.5">{meta.kindsLabel}</span>
                            </button>
                          )
                        })}
                      </div>
                      {extraKindsLoading && (
                        <p className="text-[11px] text-fw-accent-text px-1">Loading selected extra kinds from relays…</p>
                      )}
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => setDraftKindGroups({ ...DEFAULT_FEED_KIND_GROUPS })}
                          className="flex-1 py-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-[11px] font-semibold text-fw-text transition cursor-pointer"
                        >
                          Select All
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setDraftKindGroups({
                              notes: false, comments: false, highlights: false, wikis: false,
                              bookmarks: false, articles: false, media: false, reposts: false, polls: false,
                            })
                          }
                          className="flex-1 py-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-[11px] font-semibold text-fw-text transition cursor-pointer"
                        >
                          Clear All
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            const saved = readSavedKinds('firewisp_feed_kinds_default_v1') || DEFAULT_FEED_KIND_GROUPS
                            setDraftKindGroups({ ...saved })
                          }}
                          className="flex-1 py-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-[11px] font-semibold text-fw-text transition cursor-pointer"
                        >
                          Reset
                        </button>
                      </div>
                      <div className="space-y-1.5">
                        <button
                          type="button"
                          data-testid="kinds-apply-button"
                          onClick={() => applyKinds(draftKindGroups)}
                          className="w-full py-2 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-bold transition cursor-pointer"
                        >
                          Apply
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            try {
                              localStorage.setItem('firewisp_feed_kinds_default_v1', JSON.stringify(draftKindGroups))
                            } catch {
                              // ignore storage errors
                            }
                            applyKinds(draftKindGroups)
                            setToast('Saved as default Kinds filter')
                          }}
                          className="w-full py-2 rounded-lg border border-fw-outline-variant hover:bg-fw-surface-2 text-fw-text text-xs font-semibold transition cursor-pointer"
                        >
                          Save as default
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            <div className="relative flex items-center">
              <button
                type="button"
                data-testid="feed-tune-button"
                onClick={(e) => {
                  if (tuneOpen) {
                    setTuneOpen(false)
                  } else {
                    const r = e.currentTarget.getBoundingClientRect()
                    setTuneMenuPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.right - 320, window.innerWidth - 328)) })
                    setTuneOpen(true)
                  }
                }}
                aria-expanded={tuneOpen}
                aria-label="Tune feed and filters"
                title="Tune For You mix, topics, replies and media previews"
                className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                  tuneOpen
                    ? 'bg-fw-primary/12 text-fw-accent-text'
                    : 'text-fw-muted hover:text-fw-text hover:bg-fw-surface-2'
                }`}
              >
                <SlidersHorizontal className="w-[18px] h-[18px]" />
                <span className="hidden sm:inline">Tune</span>
              </button>

              {tuneOpen && tuneMenuPos && (
                <>
                  <button
                    type="button"
                    aria-label="Close tune menu"
                    className="fixed inset-0 z-40 cursor-default bg-transparent"
                    onClick={() => setTuneOpen(false)}
                  />
                  <div
                    role="dialog"
                    aria-label="Feed tuning"
                    data-testid="feed-tune-popover"
                    style={{ top: tuneMenuPos.top, left: tuneMenuPos.left }}
                    className="fixed z-50 w-80 max-h-[82vh] overflow-y-auto rounded-xl bg-fw-surface-1 border border-fw-outline-variant shadow-2xl p-3 space-y-3"
                  >
                    <div>
                      <div className="px-1 pb-2 text-[10px] font-bold uppercase tracking-wider text-fw-muted">
                        For You sources
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      aria-pressed={forYouIncludeFavorites} aria-label="Include Fire Wisp Favorites in For You"
                      onClick={() => { setForYouIncludeFavorites(!forYouIncludeFavorites); clearFeedTab('foryou') }}
                      className={`text-left rounded-xl border p-2.5 transition cursor-pointer  ${
                        forYouIncludeFavorites
                          ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                          : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
                      }`}
                    >
                      <span className="block text-xs font-bold"><Heart className="w-3 h-3 inline mr-1 text-fw-accent-text" />Favorites</span>
                      <span className="block text-[10px] text-fw-muted mt-0.5">{favoritesMembers.size} people</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={forYouIncludeFollows}
                      onClick={() => { setForYouIncludeFollows(!forYouIncludeFollows); clearFeedTab('foryou') }}
                      className={`text-left rounded-xl border p-2.5 transition cursor-pointer  ${
                        forYouIncludeFollows
                          ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                          : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
                      }`}
                    >
                      <span className="block text-xs font-bold"><span>{follows.length.toLocaleString()} Follows</span></span>
                      <span className="block text-[10px] text-fw-muted mt-0.5">followed accounts</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={forYouIncludeExtended}
                      onClick={() => { setForYouIncludeExtended(!forYouIncludeExtended); clearFeedTab('foryou') }}
                      className={`text-left rounded-xl border p-2.5 transition cursor-pointer  ${
                        forYouIncludeExtended
                          ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                          : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
                      }`}
                    >
                      <span className="block text-xs font-bold">2-hop network</span>
                      <span className="block text-[10px] text-fw-muted mt-0.5">WoT extended</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={forYouIncludeWotZapped}
                      onClick={() => { setForYouIncludeWotZapped(!forYouIncludeWotZapped); clearFeedTab('foryou') }}
                      className={`text-left rounded-xl border p-2.5 transition cursor-pointer  ${
                        forYouIncludeWotZapped
                          ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                          : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
                      }`}
                    >
                      <span className="block text-xs font-bold">WoT Zaps</span>
                      <span className="block text-[10px] text-fw-muted mt-0.5">zapped by WoT</span>
                    </button>
                    <button
                      type="button"
                      aria-pressed={forYouIncludeTrending}
                      onClick={() => { setForYouIncludeTrending(!forYouIncludeTrending); clearFeedTab('foryou') }}
                      className={`text-left rounded-xl border p-2.5 transition cursor-pointer  ${
                        forYouIncludeTrending
                          ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                          : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
                      }`}
                    >
                      <span className="block text-xs font-bold"><span>+ Trending</span></span>
                      <span className="block text-[10px] text-fw-muted mt-0.5">highlights</span>
                    </button>
                      </div>

                    </div>

                    {forYouTopicTags.length > 0 && (
                      <div className="pt-1 border-t border-fw-outline-variant/60">
                        <button
                          type="button"
                          aria-expanded={topicsMenuOpen}
                          data-testid="topics-menu-button"
                          onClick={() => setTopicsMenuOpen((v) => !v)}
                          className="w-full flex items-center justify-between rounded-lg px-2 py-2 text-xs font-semibold text-fw-text hover:bg-fw-surface-2/70 transition cursor-pointer"
                        >
                          <span>Topics{forYouEnabledTopicCount > 0 ? ` (${forYouEnabledTopicCount})` : ''}</span>
                          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${topicsMenuOpen ? 'rotate-180' : ''}`} />
                        </button>
                        {topicsMenuOpen && (
                          <div data-testid="topics-menu" className="pt-1 px-1 flex flex-wrap gap-1.5">
                            {forYouTopicTags.map((tag) => {
                              const enabled = forYouTopicOverrides[tag] !== false
                              return (
                                <button
                                  key={tag}
                                  type="button"
                                  aria-pressed={enabled}
                                  onClick={() => {
                                    setForYouTopicOverride(tag, !enabled)
                                    clearFeedTab('foryou')
                                  }}
                                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition cursor-pointer ${
                                    enabled
                                      ? 'bg-fw-primary/12 text-fw-accent-text'
                                      : 'bg-fw-surface-2/60 text-fw-muted hover:text-fw-text'
                                  }`}
                                >
                                  #{tag}
                                </button>
                              )
                            })}
                            <Link
                              to="/lists?tab=interests"
                              onClick={() => setTopicsMenuOpen(false)}
                              className="w-full text-center px-2 py-1 mt-1 text-[11px] font-semibold text-fw-accent-text hover:underline"
                            >
                              View Topics →
                            </Link>
                          </div>
                        )}
                      </div>
                    )}

                    <div className="pt-2 border-t border-fw-outline-variant/70 space-y-2">
                      <div className="px-1 text-[10px] font-bold uppercase tracking-wider text-fw-muted">
                        Filters &amp; privacy
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={showRepliesInFollows}
                        aria-label="Show replies in feed"
                        onClick={() => setShowRepliesInFollows(!showRepliesInFollows)}
                        className={`w-full text-left rounded-xl border p-2.5 text-xs font-bold transition cursor-pointer ${
                          showRepliesInFollows
                            ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                            : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
                        }`}
                      >
                        Show replies in feed
                      </button>
                      <div
                        role="group"
                        aria-label="Media previews playback mode"
                        className="grid grid-cols-2 gap-2"
                      >
                        <button
                          type="button"
                          aria-pressed={inlineMediaPlayback}
                          onClick={() => setInlineMediaPlayback(true)}
                          className={`rounded-xl border p-2 text-xs font-bold transition cursor-pointer ${
                            inlineMediaPlayback
                              ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                              : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
                          }`}
                        >
                          Media: Inline
                        </button>
                        <button
                          type="button"
                          aria-pressed={!inlineMediaPlayback}
                          onClick={() => setInlineMediaPlayback(false)}
                          className={`rounded-xl border p-2 text-xs font-bold transition cursor-pointer ${
                            !inlineMediaPlayback
                              ? 'border-fw-primary/45 bg-fw-primary/[0.06] text-fw-text'
                              : 'border-fw-outline-variant text-fw-muted hover:text-fw-text'
                          }`}
                        >
                          Links only
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTuneOpen(false)}
                      className="w-full py-2 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-bold transition cursor-pointer"
                    >
                      Apply
                    </button>
                  </div>
                </>
              )}
            </div>

            <div className="flex items-center gap-0.5 shrink-0" role="group" aria-label="Feed layout">
                <button
                  type="button"
                  onClick={() => {
                    if (feedGroupedView) {
                      setGroupedLayout('compact')
                    } else {
                      setCompactView(true)
                      setFeedViewMode('list')
                    }
                  }}
                  aria-pressed={isCompactActive}
                  data-testid="feed-compact-view"
                  title="Compact list view (uniform compact rows — Extend to expand)"
                  aria-label="Compact list view"
                  className={`p-1.5 rounded-lg transition cursor-pointer ${
                    isCompactActive
                      ? 'bg-fw-primary/25 text-fw-accent-text'
                      : 'text-fw-muted hover:text-fw-text'
                  }`}
                >
                  <AlignJustify className="w-[18px] h-[18px]" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (feedGroupedView) {
                      setGroupedLayout('full')
                    } else {
                      setCompactView(false)
                      setFeedViewMode('list')
                    }
                  }}
                  aria-pressed={isFullListActive}
                  title="Full list view (rich cards with media)"
                  aria-label="List view"
                  className={`p-1.5 rounded-lg transition cursor-pointer ${
                    isFullListActive
                      ? 'bg-fw-primary/25 text-fw-accent-text'
                      : 'text-fw-muted hover:text-fw-text'
                  }`}
                >
                  <LayoutList className="w-[18px] h-[18px]" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (feedGroupedView) {
                      setGroupedLayout('grid')
                    } else {
                      setCompactView(false)
                      setFeedViewMode('grid')
                    }
                  }}
                  aria-pressed={isGridActive}
                  title="Gallery grid view (media posts)"
                  aria-label="Gallery grid view"
                  className={`p-1.5 rounded-lg transition cursor-pointer ${
                    isGridActive
                      ? 'bg-fw-primary/25 text-fw-accent-text'
                      : 'text-fw-muted hover:text-fw-text'
                  }`}
                >
                  <LayoutGrid className="w-[18px] h-[18px]" />
                </button>
              </div>

            <button
              type="button"
              onClick={() => { triggerFeedPulse(); handleRefresh() }}
              className="p-1.5 rounded-lg text-fw-text-secondary hover:text-fw-text transition cursor-pointer"
              title="Refresh feed from relays"
              aria-label="Refresh feed"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingFeed || feedPulseActive ? 'animate-spin text-fw-accent-text' : ''}`} />
            </button>
          </div>
        </div>
        {(loadingFeed || feedPulseActive) && (
          <div data-testid="feed-live-progress" className="fw-live-progress" aria-hidden="true" />
        )}
      </div>

      <LiveNowRow hideOnDesktop={liveBarPlacement === 'sidebar' && feedViewMode === 'list'} />

      {/* Mobile collapsible Live Zaps feed (desktop uses the Pane 3 Live Zaps widget) */}
      {showLiveZaps && (
        <div className="md:hidden border-b border-fw-outline-variant bg-fw-surface-0/90 px-3 py-2 space-y-2">
          <button
            type="button"
            onClick={() => setMobileLiveZapsOpen((v) => !v)}
            aria-expanded={mobileLiveZapsOpen}
            className="w-full flex items-center justify-between gap-2 text-xs font-semibold text-fw-text cursor-pointer"
          >
            <span className="flex items-center gap-1.5">
              <Zap className="w-3.5 h-3.5 text-fw-zap-text fill-fw-zap/40" />
              <span>Live Zaps</span>
              <span className="px-1.5 py-0.5 rounded bg-fw-primary/12 text-fw-accent-text text-[9px] font-bold uppercase">
                LIVE
              </span>
            </span>
            {mobileLiveZapsOpen ? (
              <ChevronUp className="w-4 h-4 text-fw-muted" />
            ) : (
              <ChevronDown className="w-4 h-4 text-fw-muted" />
            )}
          </button>
          {mobileLiveZapsOpen && <LiveZapsCard compact />}
        </div>
      )}


      {/* New-post composer — rendered inline, docked exactly where the composer used to sit. */}
      {newPostOpen && (
        <div data-testid="inline-composer" className="px-4 pt-3 pb-1">
          <Composer
            persistDraft
            onCancel={closeNewPost}
            onScheduled={() => {
              setScheduledPosts(listScheduledPosts(pubkey))
              setSavedDrafts(listSavedDrafts(pubkey))
              closeNewPost()
            }}
            onPublished={() => {
              closeNewPost()
              window.scrollTo({ top: 0, behavior: 'smooth' })
            }}
          />
          {savedDrafts.length > 0 && (
            <div data-testid="saved-drafts-list" className="mt-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-fw-muted">
                <span>
                  {t('nav.drafts')} ({savedDrafts.length})
                </span>
                <Link to="/drafts" className="text-fw-accent-text hover:underline shrink-0">
                  Manage all →
                </Link>
              </div>
              {savedDrafts.map((d) => (
                <div
                  key={d.id}
                  className="flex items-center justify-between gap-2 bg-fw-surface-1 px-2.5 py-1.5"
                >
                  <button
                    type="button"
                    onClick={() => {
                      useComposerUiStore.getState().setDraftText(d.text, pubkey)
                    }}
                    className="min-w-0 flex-1 text-left cursor-pointer"
                    title="Load draft into composer"
                  >
                    <div className="text-xs text-fw-text truncate">{d.text}</div>
                  </button>
                  <button
                    type="button"
                    aria-label="Delete draft"
                    title="Delete draft"
                    onClick={() => setSavedDrafts(removeSavedDraft(d.id, pubkey))}
                    className="p-1 text-fw-muted hover:text-fw-error-text hover:bg-fw-surface-3 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {scheduledPosts.length > 0 && (
            <div data-testid="scheduled-posts-list" className="mt-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-fw-muted">
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3 h-3" />
                  Scheduled posts ({scheduledPosts.length})
                  <span className="font-normal">— publish while Fire Wisp is open</span>
                </span>
                <Link to="/drafts" className="text-fw-accent-text hover:underline shrink-0">
                  Manage all →
                </Link>
              </div>
              {scheduledPosts.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center justify-between gap-2 bg-fw-surface-1 px-2.5 py-1.5"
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
                    onClick={() => setScheduledPosts(removeScheduledPost(p.id, pubkey))}
                    className="p-1 text-fw-muted hover:text-fw-error-text hover:bg-fw-surface-3 cursor-pointer shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Buffered new-notes indicator (flat square bar, zero scroll jumping while reading) */}
      {pendingCount > 0 && (
        <div className="sticky top-[calc(102px+env(safe-area-inset-top,0px))] md:top-[52px] z-20 flex justify-center py-2 pointer-events-none">
          <button
            onClick={handleShowNew}
            className="pointer-events-auto px-4 py-1.5 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold shadow-lg shadow-black/40 flex items-center gap-1.5 transition cursor-pointer"
          >
            <ArrowUp className="w-3.5 h-3.5" />
            Show {pendingCount} new {pendingCount === 1 ? 'note' : 'notes'}
          </button>
        </div>
      )}

      {loadingFeed && items.length === 0 && <FeedSkeleton />}

      {!loadingFeed && items.length === 0 && (
        <div className="py-16 px-6 text-center space-y-3">
          <p className="text-sm text-fw-text-secondary font-medium">
            {activeListDTag
              ? !activeList
                ? 'List not found or still syncing from relays.'
                : activeList.members.length === 0
                  ? `No people in "${activeList.name}" yet.`
                  : `No recent notes from "${activeList.name}" in the last 7 days.`
              : activeInterestDTag
                ? !activeInterestSet
                  ? 'Interest set not found or still syncing from relays.'
                  : activeInterestSet.items.length === 0
                    ? `No hashtags in "${activeInterestSet.name}" yet.`
                    : `No recent notes matching "${activeInterestSet.name}" hashtags in the last 7 days.`
                : activeRelaySetDTag
                  ? !activeRelaySet
                    ? 'Relay set not found or still syncing from relays.'
                    : capActiveRelaySetUrls(activeRelaySet.items).length === 0
                      ? `No valid wss:// relays in "${activeRelaySet.name}" yet.`
                      : `No notes received from "${activeRelaySet.name}" relays yet.`
                  : tab === 'zapped'
                    ? 'No verified zapped posts loaded from relays yet.'
                    : tab === 'firewisp'
                    ? 'No posts on relay.firewisp.de yet — be the first to ignite it!'
                    : tab === 'following'
                      ? pubkey
                        ? 'No recent notes from your follows loaded yet.'
                        : 'Sign in and follow people on Nostr to fill your Follows feed.'
                      : tab === 'foryou' &&
                          pubkey &&
                          !forYouIncludeFollows &&
                          !forYouIncludeExtended &&
                          !forYouIncludeWotZapped &&
                          !forYouIncludeTrending &&
                          (forYouEnabledTopicCount === 0)
                        ? 'All For You sources are turned off. Click any source pill above to enable it.'
                        : 'No notes received from your configured relays yet.'}
          </p>
          {customStorageKey && (
            <Link
              to={activeCustomExists ? activeCustomManagePath : '/lists'}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-500 text-xs font-semibold text-white transition"
            >
              <List className="w-3.5 h-3.5" />
              {activeList
                ? activeList.members.length === 0
                  ? 'Add people'
                  : 'Manage list'
                : activeInterestSet
                  ? activeInterestSet.items.length === 0
                    ? 'Add hashtags'
                    : 'Manage interests'
                  : activeRelaySet
                    ? activeRelaySet.items.length === 0
                      ? 'Add relays'
                      : 'Manage relays'
                    : 'Back to Lists'}
            </Link>
          )}
          {tab === 'firewisp' && (
            <p className="text-xs text-fw-muted">
              Fire Wisp Relay requires 12-bit NIP-13 PoW on public posts (mined automatically by Fire Wisp).
            </p>
          )}
        </div>
      )}

      {(() => {
        const renderFullCard = ({ event, repostedBy, repostBlockHeight }: { event: Event; repostedBy?: string; repostBlockHeight?: number | null }, idx: number) => (
          <div key={`${event.id}-${repostedBy || 'orig'}`} className="fw-feed-item">
            <NoteCard
              event={event}
              repostedByPubkey={repostedBy}
              repostBlockHeight={repostBlockHeight}
              priorityMedia={idx < 3}
            />
          </div>
        )

        const renderItemsInMode = (
          arr: Array<{ event: Event; repostedBy?: string; repostBlockHeight?: number | null }>,
        ) => {
          if (isCompactActive) {
            return arr.map((it) => (
              <CompactNoteRow
                key={`${it.event.id}-${it.repostedBy || 'orig'}`}
                event={it.event}
                onOpen={() => openNoteThread(it.event)}
              />
            ))
          }
          return arr.map((it, idx) => renderFullCard(it, idx))
        }

        if (viewItems.length === 0 && (items.length > 0 || extraKindEvents.length > 0)) {
          return (
            <div className="px-4 py-10 text-center text-xs text-fw-muted space-y-2">
              <p>No loaded notes match the current Kinds or author filter.</p>
              <button
                type="button"
                onClick={() => {
                  setAuthorFilter('')
                  applyKinds({ ...DEFAULT_FEED_KIND_GROUPS })
                }}
                className="text-fw-accent-text font-semibold hover:underline cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          )
        }

        // Author detail view opened from a round count badge — respects chosen view mode (Compact / Full / Grid)
        if (selectedAuthorFeedPubkey && feedGroupedView) {
          const prof = profiles[selectedAuthorFeedPubkey]
          const label = prof?.display_name || prof?.name || `${selectedAuthorFeedPubkey.slice(0, 8)}…`
          return (
            <div data-testid="author-feed-view">
              <div className="px-4 py-2.5 border-b border-fw-outline-variant bg-fw-surface-1/70 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    data-testid="author-feed-back-btn"
                    onClick={() => setSelectedAuthorFeedPubkey(null)}
                    className="text-xs font-semibold text-fw-accent-text hover:underline shrink-0 cursor-pointer"
                  >
                    ← All authors
                  </button>
                  <span className="text-fw-outline-variant text-xs" aria-hidden="true">/</span>
                  <Avatar src={prof?.picture} pubkey={selectedAuthorFeedPubkey} name={label} size="xs" disableHoverPreview />
                  <span className="text-xs font-bold text-fw-text truncate">{label}</span>
                  <span className="text-[11px] text-fw-muted tabular-nums shrink-0">
                    ({selectedAuthorItems.length} {selectedAuthorItems.length === 1 ? 'note' : 'notes'})
                  </span>
                </div>
                <Link
                  to={`/p/${selectedAuthorFeedPubkey}`}
                  data-testid="author-feed-profile-link"
                  className="text-xs font-semibold text-fw-accent-text hover:underline shrink-0"
                >
                  View profile →
                </Link>
              </div>
              {selectedAuthorItems.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-fw-muted space-y-2">
                  <p>No loaded notes from {label} in this view.</p>
                  <button
                    type="button"
                    onClick={() => setSelectedAuthorFeedPubkey(null)}
                    className="text-fw-accent-text font-semibold hover:underline cursor-pointer"
                  >
                    Back to all authors
                  </button>
                </div>
              ) : groupedLayout === 'grid' ? (
                <FeedGalleryGrid
                  items={selectedAuthorItems.slice(0, visibleCount)}
                  layout="grid"
                  onSwitchToList={() => setGroupedLayout('full')}
                />
              ) : (
                <div>{renderItemsInMode(selectedAuthorItems.slice(0, visibleCount))}</div>
              )}
            </div>
          )
        }

        // Grouped by author — remembers its own independent layout (Compact / Full / Grid)
        if (feedGroupedView) {
          // 1. Grouped Gallery Grid: media thumbnails grouped per author (skips text-only authors)
          if (groupedLayout === 'grid') {
            if (galleryAuthorGroups.length === 0) {
              return (
                <div data-testid="group-by-author-list" className="py-16 px-6 text-center space-y-3">
                  <p className="text-sm text-fw-text-secondary font-medium">
                    No photos or videos in this feed slice yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => setGroupedLayout('full')}
                    className="px-4 py-1.5 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-medium text-fw-text cursor-pointer"
                  >
                    Switch to List view
                  </button>
                </div>
              )
            }
            return (
              <div data-testid="group-by-author-list">
                {galleryAuthorGroups.slice(0, visibleCount).map((g) => {
                  const prof = profiles[g.pubkey]
                  const name = prof?.display_name || prof?.name || `${g.pubkey.slice(0, 7)}…`
                  const inlineOpen = Boolean(expandedAuthors[g.pubkey])
                  const shownMedia = inlineOpen ? g.mediaItems : g.mediaItems.slice(0, 4)
                  const hiddenMediaCount = g.mediaItems.length - shownMedia.length
                  return (
                    <div key={g.pubkey} className="border-b border-fw-outline-variant">
                      <div className="flex items-center gap-2.5 px-4 py-2 bg-fw-surface-1/50">
                        <Avatar src={prof?.picture} pubkey={g.pubkey} name={name} size="xs" disableHoverPreview />
                        <span className="text-xs font-bold text-fw-text truncate flex-1">{name}</span>
                        <span className="text-[11px] text-fw-muted tabular-nums shrink-0">
                          {g.mediaItems.length} {g.mediaItems.length === 1 ? 'media' : 'media'}
                        </span>
                        <button
                          type="button"
                          data-testid="author-feed-count-btn"
                          onClick={() => setSelectedAuthorFeedPubkey(g.pubkey)}
                          title={`Isolate ${name}'s feed (${g.items.length} ${g.items.length === 1 ? 'note' : 'notes'} in view)`}
                          aria-label={`Isolate ${name} feed (${g.items.length} notes)`}
                          className="w-7 h-7 rounded-full bg-fw-primary/10 border border-fw-primary/20 text-fw-accent-text text-xs font-bold flex items-center justify-center hover:bg-fw-primary/20 transition cursor-pointer shrink-0"
                        >
                          {g.items.length}
                        </button>
                      </div>
                      <FeedGalleryGrid
                        items={shownMedia}
                        layout="grid"
                        onSwitchToList={() => setGroupedLayout('full')}
                      />
                      {g.mediaItems.length > 4 && (
                        <button
                          type="button"
                          data-testid="author-group-toggle-btn"
                          aria-expanded={inlineOpen}
                          onClick={() => setExpandedAuthors((prev) => ({ ...prev, [g.pubkey]: !inlineOpen }))}
                          className="w-full px-4 py-2 text-xs font-semibold text-fw-accent-text hover:bg-fw-surface-1/50 flex items-center justify-center gap-1.5 border-t border-fw-outline-variant/50 transition cursor-pointer"
                        >
                          {inlineOpen ? (
                            <>
                              <span>Show fewer from {name}</span>
                              <ChevronUp className="w-3.5 h-3.5" />
                            </>
                          ) : (
                            <>
                              <span>Show +{hiddenMediaCount} more media from {name}</span>
                              <ChevronDown className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          }

          // 2. Grouped Full List: shows each author's latest NoteCard immediately + collapsible "+N more" bar
          if (!isCompactActive) {
            return (
              <div data-testid="group-by-author-list">
                {authorGroups.slice(0, visibleCount).map((g) => {
                  const prof = profiles[g.pubkey]
                  const name = prof?.display_name || prof?.name || `${g.pubkey.slice(0, 7)}…`
                  const inlineOpen = Boolean(expandedAuthors[g.pubkey])
                  const extraCount = g.items.length - 1
                  return (
                    <div key={g.pubkey} className="mb-2 border-b border-fw-outline-variant">
                      <div className="flex items-center gap-2.5 px-4 py-2 bg-fw-surface-1/50 border-b border-fw-outline-variant/40">
                        <Avatar src={prof?.picture} pubkey={g.pubkey} name={name} size="xs" disableHoverPreview />
                        <span className="text-xs font-bold text-fw-text truncate flex-1">{name}</span>
                        {extraCount > 0 && (
                          <button
                            type="button"
                            onClick={() => setExpandedAuthors((prev) => ({ ...prev, [g.pubkey]: !inlineOpen }))}
                            className="text-[11px] font-semibold text-fw-muted hover:text-fw-accent-text transition cursor-pointer shrink-0 inline-flex items-center gap-0.5"
                          >
                            <span>{inlineOpen ? 'Collapse' : `+${extraCount} more`}</span>
                            {inlineOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid="author-feed-count-btn"
                          onClick={() => setSelectedAuthorFeedPubkey(g.pubkey)}
                          title={`Isolate ${name}'s feed (${g.items.length} ${g.items.length === 1 ? 'note' : 'notes'} in view)`}
                          aria-label={`Isolate ${name} feed (${g.items.length} notes)`}
                          className="w-7 h-7 rounded-full bg-fw-primary/10 border border-fw-primary/20 text-fw-accent-text text-xs font-bold flex items-center justify-center hover:bg-fw-primary/20 transition cursor-pointer shrink-0"
                        >
                          {g.items.length}
                        </button>
                      </div>
                      {renderFullCard(g.items[0], 0)}
                      {inlineOpen && extraCount > 0 && (
                        <div data-testid="author-group-expanded" className="border-t border-fw-outline-variant/50 bg-fw-surface-1/20">
                          {g.items.slice(1).map((it, idx) => renderFullCard(it, idx + 1))}
                        </div>
                      )}
                      {extraCount > 0 && (
                        <button
                          type="button"
                          data-testid="author-group-toggle-btn"
                          aria-expanded={inlineOpen}
                          onClick={() => setExpandedAuthors((prev) => ({ ...prev, [g.pubkey]: !inlineOpen }))}
                          className="w-full px-4 py-2 text-xs font-semibold text-fw-accent-text hover:bg-fw-surface-1/50 flex items-center justify-center gap-1.5 border-t border-fw-outline-variant/50 transition cursor-pointer"
                        >
                          {inlineOpen ? (
                            <>
                              <span>Collapse {extraCount} earlier {extraCount === 1 ? 'note' : 'notes'} from {name}</span>
                              <ChevronUp className="w-3.5 h-3.5" />
                            </>
                          ) : (
                            <>
                              <span>Show +{extraCount} more from {name}</span>
                              <ChevronDown className="w-3.5 h-3.5" />
                            </>
                          )}
                        </button>
                      )}
                    </div>
                  )
                })}
              </div>
            )
          }

          // 3. Grouped Compact List: 1-line collapsible author summary rows
          return (
            <div data-testid="group-by-author-list">
              {authorGroups.slice(0, visibleCount).map((g) => {
                const prof = profiles[g.pubkey]
                const name = prof?.display_name || prof?.name || `${g.pubkey.slice(0, 7)}…`
                const latestItem = g.items[0]
                const latest = latestItem.event
                const inlineOpen = Boolean(expandedAuthors[g.pubkey])

                return (
                  <div
                    key={g.pubkey}
                    className="border-b border-fw-outline-variant/70 transition-colors"
                  >
                    <div className="flex items-center gap-3 px-4 py-2.5 hover:bg-fw-surface-1/40 transition-colors">
                      <button
                        type="button"
                        data-testid="author-group-toggle-btn"
                        aria-expanded={inlineOpen}
                        onClick={() => setExpandedAuthors((prev) => ({ ...prev, [g.pubkey]: !inlineOpen }))}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer group"
                      >
                        <Avatar src={prof?.picture} pubkey={g.pubkey} name={name} size="sm" disableHoverPreview />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-xs font-semibold text-fw-text group-hover:text-fw-accent-text truncate transition-colors">
                              {name}
                            </span>
                            {inlineOpen ? (
                              <ChevronUp className="w-3.5 h-3.5 text-fw-muted shrink-0" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5 text-fw-muted shrink-0" />
                            )}
                          </div>
                          <p className="text-[11px] text-fw-muted truncate mt-0.5">
                            {inlineOpen
                              ? `Showing ${g.items.length} ${g.items.length === 1 ? 'note' : 'notes'} · click to collapse`
                              : `${latestItem.repostedBy ? 'Reposted · ' : ''}${getFeedItemPreview(latest, 110)}`}
                          </p>
                        </div>
                      </button>
                      <span className="text-[11px] text-fw-muted tabular-nums shrink-0 hidden sm:inline">
                        {formatRelativeTime(latest.created_at, { underMinuteLabel: 'now', includeWeeks: false })}
                      </span>
                      <button
                        type="button"
                        data-testid="author-feed-count-btn"
                        onClick={() => setSelectedAuthorFeedPubkey(g.pubkey)}
                        title={`Isolate ${name}'s feed (${g.items.length} ${g.items.length === 1 ? 'note' : 'notes'} in view)`}
                        aria-label={`Isolate ${name} feed (${g.items.length} notes)`}
                        className="w-8 h-8 rounded-full bg-fw-primary/10 border border-fw-primary/20 text-fw-accent-text text-xs font-bold flex items-center justify-center hover:bg-fw-primary/20 transition cursor-pointer shrink-0"
                      >
                        {g.items.length}
                      </button>
                    </div>
                    {inlineOpen && (
                      <div
                        data-testid="author-group-expanded"
                        className="pb-2 pl-6 pr-2 border-l-2 border-fw-primary/30 ml-4"
                      >
                        {g.items.map((it) => (
                          <CompactNoteRow
                            key={`${it.event.id}-${it.repostedBy || 'orig'}`}
                            event={it.event}
                            onOpen={() => openNoteThread(it.event)}
                          />
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          )
        }

        if (feedViewMode === 'grid' || feedViewMode === 'masonry') {
          return (
            <FeedGalleryGrid
              items={viewItems.slice(0, visibleCount)}
              layout={feedViewMode}
              onSwitchToList={() => { setCompactView(false); setFeedViewMode('list') }}
            />
          )
        }

        return (
          <div>{renderItemsInMode(viewItems.slice(0, visibleCount))}</div>
        )
      })()}

      {/* Pagination: reveal buffered notes/groups first, then fetch older from relays (even when Replies: Off hid current batch) */}
      {(() => {
        const isAuthorDrilldown = Boolean(selectedAuthorFeedPubkey && feedGroupedView)
        const isLoadingBtn = isAuthorDrilldown ? loadingOlderAuthor : loadingMore
        const isExhausted = isAuthorDrilldown ? noMoreOlderAuthor : noMoreOlder
        if (!(activePaginatedCount > 0 || ids.length > 0)) return null
        if (!(visibleCount < activePaginatedCount || tab !== 'trending' || isAuthorDrilldown)) return null
        return (
          <div className="py-6 flex justify-center">
            {isExhausted && visibleCount >= activePaginatedCount ? (
              <span className="text-xs text-fw-muted">No older notes found on these relays</span>
            ) : (
              <button
                type="button"
                disabled={isLoadingBtn}
                onClick={() => void handleLoadOlder(activePaginatedCount)}
                className="px-5 py-2 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-medium text-fw-text-secondary disabled:opacity-50 flex items-center gap-2 transition cursor-pointer"
              >
                {isLoadingBtn && <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-accent-text" />}
                {isLoadingBtn
                  ? 'Loading older notes…'
                  : visibleCount < activePaginatedCount
                    ? `Load more (${activePaginatedCount - visibleCount} ready)`
                    : 'Load older notes'}
              </button>
            )}
          </div>
        )
      })()}
        </>
      )}
    </div>
  )
}
