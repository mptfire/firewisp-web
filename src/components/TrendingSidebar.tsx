import { memo, useEffect, useMemo, useRef } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { formatCompactCount, formatRelativeTime } from '../lib/format'
import {
  Flame,
  Globe,
  Hash,
  Heart,
  List,
  MessageCircle,
  Network,
  Play,
  Radio,
  RefreshCw,
  Repeat2,
  Server,
  ShieldCheck,
  Zap,
} from 'lucide-react'
import { parseNoteContent, withVideoPreviewFragment } from '../lib/nostr/content'
import { getListFeedDTag, makeListFeedKey } from '../lib/nostr/followSets'
import {
  getInterestFeedDTag,
  getRelaySetFeedDTag,
  makeInterestFeedKey,
  makeRelaySetFeedKey,
} from '../lib/nostr/nip51Sets'
import { getYouTubeThumbnailForMode } from '../lib/nostr/youtube'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useListsStore } from '../lib/store/useListsStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import {
  isListShownInFeedDropdown,
  useSettingsStore,
  type BuiltinSidebarFeedMode,
  type SidebarFeedMode,
} from '../lib/store/useSettingsStore'
import { Avatar } from './Avatar'
import { useThreadPaneStore } from '../lib/store/useThreadPaneStore'

const SIDEBAR_FEED_OPTIONS: Array<{ value: BuiltinSidebarFeedMode; label: string }> = [
  { value: 'trending', label: 'Trending Posts' },
  { value: 'zapped', label: 'Zapped Posts' },
  { value: 'extended', label: 'Extended' },
  { value: 'global', label: 'Explore' },
  { value: 'firewisp', label: 'Wisp Relay' },
]

const EMPTY_IDS: string[] = []

function stripPreviewText(raw: string): string {
  return raw
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/nostr:[0-9a-z]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const TrendingPostCard = memo(function TrendingPostCard({ eventId }: { eventId: string }) {
  const navigate = useNavigate()
  const location = useLocation()
  const openThreadInPane = useThreadPaneStore((s) => s.openThreadInPane)
  const ev = useNostrStore((s) => s.events[eventId])
  const isEventMuted = useNostrStore((s) => s.isEventMuted)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const deletedByAuthor = useNostrStore((s) => s.deletedByAuthor)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const mutedHashtags = useSettingsStore((s) => s.mutedHashtags)
  const privateMutedHashtags = useSettingsStore((s) => s.privateMutedHashtags)
  const mutedWords = useSettingsStore((s) => s.mutedWords)
  const privateMutedWords = useSettingsStore((s) => s.privateMutedWords)
  const inlineMediaPlayback = useSettingsStore((s) => s.inlineMediaPlayback)
  const profile = useNostrStore((s) => (ev ? s.profiles[ev.pubkey] : undefined))
  const likes = useNostrStore((s) => s.reactionCounts[eventId] || 0)
  const reposts = useNostrStore((s) => s.repostCounts[eventId] || 0)
  const replies = useNostrStore((s) => s.replyCounts[eventId] || 0)
  const zapSats = useNostrStore((s) => s.zapTotalsSats[eventId] || 0)

  const parsed = useMemo(() => (ev ? parseNoteContent(ev) : null), [ev])
  const hidden = useMemo(() => {
    if (!ev) return true
    return isEventDeleted(ev) || isEventMuted(ev)
  }, [
    ev,
    isEventDeleted,
    isEventMuted,
    deletedByAuthor,
    mutedPubkeys,
    privateMutedPubkeys,
    mutedHashtags,
    privateMutedHashtags,
    mutedWords,
    privateMutedWords,
  ])

  if (!ev || !parsed || hidden) return null

  const authorName = profile?.display_name || profile?.name || `${ev.pubkey.slice(0, 10)}…`
  const handle = profile?.nip05 ? profile.nip05.replace(/^_@/, '') : null
  const firstImg = parsed.media.find((m) => m.kind === 'image')?.url
  const firstVideo = parsed.media.find((m) => m.kind === 'video')
  const firstYoutube = parsed.youtube[0]
  const youtubeThumbUrl = firstYoutube
    ? getYouTubeThumbnailForMode(firstYoutube, inlineMediaPlayback)
    : null
  const snippet = stripPreviewText(ev.content)
  const hasStats = likes > 0 || reposts > 0 || replies > 0 || zapSats > 0

  const openNoteTarget = () => {
    if (location.pathname === '/') {
      openThreadInPane(ev.id, { hintAuthors: [ev.pubkey] })
      return
    }
    navigate(`/e/${ev.id}`)
  }

  return (
    <div
      role="link"
      tabIndex={0}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest('a, button')) return
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        openNoteTarget()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          openNoteTarget()
        }
      }}
      className="block py-3 px-1.5 -mx-1.5 rounded-lg hover:bg-fw-surface-1/65 transition group cursor-pointer"
    >
      {/* Author header */}
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <Link
            to={`/p/${ev.pubkey}`}
            onClick={(e) => e.stopPropagation()}
            className="shrink-0 rounded-full hover:opacity-90 transition-opacity"
            aria-label={`View ${authorName} profile`}
          >
            <Avatar src={profile?.picture} pubkey={ev.pubkey} name={authorName} size="sm" />
          </Link>
          <div className="min-w-0">
            <Link
              to={`/p/${ev.pubkey}`}
              onClick={(e) => e.stopPropagation()}
              className="block text-[13px] font-semibold text-fw-text hover:text-fw-accent-text hover:underline truncate transition leading-tight"
            >
              {authorName}
            </Link>
            {handle && (
              <div className="text-xs text-fw-muted truncate leading-tight">{handle}</div>
            )}
          </div>
        </div>
        <Link
          to={`/e/${ev.id}`}
          onClick={(e) => {
            e.stopPropagation()
            const hasModifier = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey
            if (!hasModifier && location.pathname === '/') {
              e.preventDefault()
              openThreadInPane(ev.id, { hintAuthors: [ev.pubkey] })
            }
          }}
          className="text-[11px] text-fw-muted hover:text-fw-text shrink-0 self-start pt-0.5"
        >
          {formatRelativeTime(ev.created_at, { includeWeeks: false })}
        </Link>
      </div>

      {/* Text snippet */}
      {snippet && (
        <p className="text-[13px] text-fw-text line-clamp-3 leading-relaxed break-words">
          {snippet}
        </p>
      )}

      {/* Rich media preview */}
      {firstImg && (
        <div className="mt-2 rounded-lg overflow-hidden border border-fw-outline-variant bg-fw-surface-0">
          <img
            src={firstImg}
            alt=""
            loading="lazy"
            referrerPolicy="no-referrer"
            className="w-full max-h-40 object-cover group-hover:scale-[1.02] transition duration-300"
          />
        </div>
      )}
      {!firstImg && firstVideo && (
        <div className="mt-2 relative rounded-lg overflow-hidden border border-fw-outline-variant bg-black aspect-video max-h-40">
          {firstVideo.poster ? (
            <img
              src={firstVideo.poster}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover group-hover:scale-[1.02] transition duration-300"
            />
          ) : (
            <video
              src={withVideoPreviewFragment(firstVideo.url)}
              preload="metadata"
              muted
              playsInline
              className="w-full h-full object-cover pointer-events-none"
            />
          )}
          <div className="absolute inset-0 bg-black/25 flex items-center justify-center pointer-events-none">
            <span className="w-9 h-9 rounded-full bg-black/75 border border-white/20 text-white flex items-center justify-center shadow-lg">
              <Play className="w-4 h-4 fill-white ml-0.5" />
            </span>
          </div>
          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[11px] font-bold tracking-wider uppercase text-fw-zap-text">
            Video
          </span>
        </div>
      )}
      {!firstImg && !firstVideo && firstYoutube && (
        <div className="mt-2 relative rounded-lg overflow-hidden border border-fw-outline-variant bg-black aspect-video max-h-40">
          {youtubeThumbUrl ? (
            <img
              src={youtubeThumbUrl}
              alt=""
              loading="lazy"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover group-hover:scale-[1.02] transition duration-300"
            />
          ) : (
            <div className="w-full h-full bg-gradient-to-br from-fw-surface-2 via-fw-surface-1 to-fw-surface-0" />
          )}
          <div className="absolute inset-0 bg-black/25 flex items-center justify-center pointer-events-none">
            <span className="w-9 h-9 rounded-full bg-red-600/90 text-white flex items-center justify-center shadow-lg">
              <Play className="w-4 h-4 fill-white ml-0.5" />
            </span>
          </div>
          {!youtubeThumbUrl && (
            <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[11px] font-semibold text-emerald-300 border border-emerald-500/35 inline-flex items-center gap-1">
              <ShieldCheck className="w-2.5 h-2.5" />
              Private
            </span>
          )}
          <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[11px] font-bold tracking-wider uppercase text-red-400">
            YouTube
          </span>
        </div>
      )}

      {/* Engagement footer */}
      {hasStats && (
        <div className="mt-1.5 flex items-center gap-3 text-[11px] text-fw-muted">
          {replies > 0 && (
            <span className="flex items-center gap-1">
              <MessageCircle className="w-3 h-3" />
              {formatCompactCount(replies, { lowercaseK: true, stripTrailingZero: false })}
            </span>
          )}
          {reposts > 0 && (
            <span className="flex items-center gap-1 text-fw-success-text/90">
              <Repeat2 className="w-3 h-3" />
              {formatCompactCount(reposts, { lowercaseK: true, stripTrailingZero: false })}
            </span>
          )}
          {likes > 0 && (
            <span className="flex items-center gap-1 text-fw-liked-text/90">
              <Heart className="w-3 h-3" />
              {formatCompactCount(likes, { lowercaseK: true, stripTrailingZero: false })}
            </span>
          )}
          {zapSats > 0 && (
            <span className="flex items-center gap-1 text-fw-zap-text ml-auto font-medium">
              <Zap className="w-3 h-3 fill-fw-zap/30" />
              {formatCompactCount(zapSats, { lowercaseK: true, stripTrailingZero: false })}
            </span>
          )}
        </div>
      )}
    </div>
  )
})

export function TrendingSidebar() {
  const navigate = useNavigate()
  const pubkey = useAuthStore((s) => s.pubkey)
  const sidebarFeedMode = useSettingsStore((s) => s.sidebarFeedMode)
  const setSidebarFeedMode = useSettingsStore((s) => s.setSidebarFeedMode)
  const feedDropdownListOverrides = useSettingsStore((s) => s.feedDropdownListOverrides)

  const postIds = useNostrStore((s) => s.sidebarFeedIds[sidebarFeedMode] ?? EMPTY_IDS)
  const loading = useNostrStore((s) => Boolean(s.sidebarFeedLoading[sidebarFeedMode]))
  const loadingExtendedGraph = useNostrStore((s) => s.loadingExtendedGraph)
  const follows = useNostrStore((s) => s.follows)
  const followsLoaded = useNostrStore((s) => s.followsLoaded)
  const loadSidebarFeed = useNostrStore((s) => s.loadSidebarFeed)
  const setActiveFeedTab = useNostrStore((s) => s.setActiveFeedTab)
  const listsMap = useListsStore((s) => s.lists)
  const interestSets = useListsStore((s) => s.interestSets)
  const relaySets = useListsStore((s) => s.relaySets)
  const listsLoading = useListsStore((s) => s.loading)
  const sortedLists = useMemo(
    () => Object.values(listsMap).sort((a, b) => a.name.localeCompare(b.name)),
    [listsMap],
  )
  const sortedInterestSets = useMemo(
    () => Object.values(interestSets).sort((a, b) => a.name.localeCompare(b.name)),
    [interestSets],
  )
  const sortedRelaySets = useMemo(
    () => Object.values(relaySets).sort((a, b) => a.name.localeCompare(b.name)),
    [relaySets],
  )
  const dropdownLists = useMemo(
    () =>
      sortedLists.filter((l) => {
        const key = makeListFeedKey(l.dTag)
        return (
          sidebarFeedMode === key ||
          isListShownInFeedDropdown(key, l.dTag, l.name, feedDropdownListOverrides)
        )
      }),
    [sortedLists, feedDropdownListOverrides, sidebarFeedMode],
  )
  const dropdownInterestSets = useMemo(
    () =>
      sortedInterestSets.filter((s) => {
        const key = makeInterestFeedKey(s.dTag)
        return (
          sidebarFeedMode === key ||
          isListShownInFeedDropdown(key, s.dTag, s.name, feedDropdownListOverrides)
        )
      }),
    [sortedInterestSets, feedDropdownListOverrides, sidebarFeedMode],
  )
  const dropdownRelaySets = useMemo(
    () =>
      sortedRelaySets.filter((s) => {
        const key = makeRelaySetFeedKey(s.dTag)
        return (
          sidebarFeedMode === key ||
          isListShownInFeedDropdown(key, s.dTag, s.name, feedDropdownListOverrides)
        )
      }),
    [sortedRelaySets, feedDropdownListOverrides, sidebarFeedMode],
  )
  const selectedListDTag = getListFeedDTag(sidebarFeedMode)
  const selectedInterestDTag = getInterestFeedDTag(sidebarFeedMode)
  const selectedRelaySetDTag = getRelaySetFeedDTag(sidebarFeedMode)
  const selectedList = selectedListDTag ? listsMap[selectedListDTag] : undefined
  const selectedInterest = selectedInterestDTag ? interestSets[selectedInterestDTag] : undefined
  const selectedRelaySet = selectedRelaySetDTag ? relaySets[selectedRelaySetDTag] : undefined
  const selectedSetObj = selectedInterest || selectedRelaySet
  const isCustomSetMode = Boolean(selectedListDTag || selectedInterestDTag || selectedRelaySetDTag)
  const selectedCustomObj = selectedList || selectedSetObj
  const selectedCustomCount = selectedList
    ? selectedList.members.length
    : selectedSetObj
      ? selectedSetObj.items.length
      : 0
  const selectedCustomItemsKey = selectedList
    ? selectedList.members.join(',')
    : selectedSetObj
      ? selectedSetObj.items.join(',')
      : ''
  const attemptedKeyRef = useRef<string>('')
  const attemptedModeRef = useRef<string>('')

  const isBusy =
    loading ||
    (sidebarFeedMode === 'extended' && loadingExtendedGraph) ||
    (isCustomSetMode && listsLoading && !selectedCustomObj)

  // Initial load whenever the user switches mode (and once follows / lists finish loading)
  useEffect(() => {
    if (isCustomSetMode) {
      if (!pubkey || (listsLoading && !selectedCustomObj) || !selectedCustomObj) return
      const attemptKey = `${sidebarFeedMode}\0${selectedCustomItemsKey}`
      if (attemptedKeyRef.current === attemptKey) return
      const prevMode = attemptedModeRef.current
      attemptedKeyRef.current = attemptKey
      attemptedModeRef.current = sidebarFeedMode
      const hasCached = (useNostrStore.getState().sidebarFeedIds[sidebarFeedMode]?.length ?? 0) > 0
      const itemsChanged = prevMode === sidebarFeedMode
      if (itemsChanged || !hasCached) {
        void loadSidebarFeed(sidebarFeedMode, itemsChanged)
      }
      return
    }
    if (sidebarFeedMode === 'extended' && pubkey && !followsLoaded) return
    const attemptKey =
      sidebarFeedMode === 'extended'
        ? `${sidebarFeedMode}:${pubkey || 'anon'}:${follows.length}`
        : sidebarFeedMode
    if (attemptedKeyRef.current === attemptKey) return
    attemptedKeyRef.current = attemptKey
    attemptedModeRef.current = sidebarFeedMode
    if ((useNostrStore.getState().sidebarFeedIds[sidebarFeedMode]?.length ?? 0) === 0) {
      void loadSidebarFeed(sidebarFeedMode)
    }
  }, [
    sidebarFeedMode,
    isCustomSetMode,
    selectedCustomObj,
    selectedCustomItemsKey,
    listsLoading,
    pubkey,
    followsLoaded,
    follows.length,
    loadSidebarFeed,
  ])

  // Auto-refresh active sidebar feed every 5 minutes while the tab is visible
  useEffect(() => {
    const id = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return
      void loadSidebarFeed(sidebarFeedMode, true)
    }, 5 * 60_000)
    return () => clearInterval(id)
  }, [sidebarFeedMode, loadSidebarFeed])

  const ModeIcon = selectedListDTag
    ? List
    : selectedInterestDTag
      ? Hash
      : selectedRelaySetDTag
        ? Server
        : sidebarFeedMode === 'zapped'
          ? Zap
          : sidebarFeedMode === 'extended'
            ? Network
            : sidebarFeedMode === 'global'
              ? Globe
              : sidebarFeedMode === 'firewisp'
                ? Radio
                : Flame

  const handleSeeAll = () => {
    setActiveFeedTab(sidebarFeedMode)
    navigate('/')
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const emptyMessage = isCustomSetMode
    ? !pubkey
      ? 'Sign in to view posts from this set.'
      : listsLoading && !selectedCustomObj
        ? 'Syncing your sets from relays…'
        : !selectedCustomObj
          ? 'This set was not found on your relays.'
          : selectedCustomCount === 0
            ? selectedInterestDTag
              ? 'No hashtags in this set yet.'
              : selectedRelaySetDTag
                ? 'No relays in this set yet.'
                : 'No people in this list yet.'
            : selectedRelaySetDTag
              ? 'No recent posts loaded from these relays yet.'
              : 'No recent posts in the last 7 days.'
    : sidebarFeedMode === 'extended'
      ? !pubkey
        ? 'Sign in to see posts from your Extended Web of Trust.'
        : follows.length === 0
          ? 'Follow a few accounts to populate your Extended network.'
          : 'No Extended network posts loaded yet.'
      : sidebarFeedMode === 'zapped'
        ? 'No recently zapped posts loaded yet.'
        : sidebarFeedMode === 'global'
          ? 'No Explore posts loaded yet.'
          : sidebarFeedMode === 'firewisp'
            ? 'No recent posts on Wisp Relay yet.'
            : 'No trending posts loaded yet.'

  const emptyManageLink = selectedListDTag
    ? `/lists/${encodeURIComponent(selectedListDTag)}`
    : selectedInterestDTag
      ? `/lists/interests/${encodeURIComponent(selectedInterestDTag)}`
      : selectedRelaySetDTag
        ? `/lists/relays/${encodeURIComponent(selectedRelaySetDTag)}`
        : '/lists'

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <ModeIcon
            className={`w-3.5 h-3.5 shrink-0 ${
              selectedInterestDTag
                ? 'text-fw-warning-text'
                : selectedRelaySetDTag
                  ? 'text-cyan-800 dark:text-cyan-400'
                  : selectedListDTag
                    ? 'text-fw-verified-text'
                    : 'text-fw-accent-text'
            }`}
          />
          <select
            aria-label="Sidebar feed source"
            value={sidebarFeedMode}
            onChange={(e) => setSidebarFeedMode(e.target.value as SidebarFeedMode)}
            title="Switch right sidebar feed"
            className="w-full min-w-0 px-2 py-1 rounded-lg bg-fw-surface-0 border border-fw-outline-variant hover:border-fw-outline text-[13px] font-semibold text-fw-text focus:outline-none focus:border-fw-primary truncate cursor-pointer"
          >
            <optgroup label="Built-in" className="bg-fw-surface-1 text-fw-muted">
              {SIDEBAR_FEED_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-fw-surface-1 text-fw-text">
                  {opt.label}
                </option>
              ))}
            </optgroup>
            {((pubkey && dropdownLists.length > 0) || Boolean(selectedListDTag)) && (
              <optgroup label="Your Lists" className="bg-fw-surface-1 text-fw-muted">
                {dropdownLists.map((l) => (
                  <option
                    key={l.dTag}
                    value={makeListFeedKey(l.dTag)}
                    className="bg-fw-surface-1 text-fw-text"
                  >
                    {l.name} ({l.members.length})
                  </option>
                ))}
                {selectedListDTag && !selectedList && (
                  <option value={sidebarFeedMode} className="bg-fw-surface-1 text-fw-text">
                    {listsLoading ? 'Loading list…' : 'Saved list'}
                  </option>
                )}
              </optgroup>
            )}
            {((pubkey && dropdownInterestSets.length > 0) || Boolean(selectedInterestDTag)) && (
              <optgroup label="Interest Sets" className="bg-fw-surface-1 text-fw-muted">
                {dropdownInterestSets.map((s) => (
                  <option
                    key={s.dTag}
                    value={makeInterestFeedKey(s.dTag)}
                    className="bg-fw-surface-1 text-fw-text"
                  >
                    {s.name} (#{s.items.length})
                  </option>
                ))}
                {selectedInterestDTag && !selectedInterest && (
                  <option value={sidebarFeedMode} className="bg-fw-surface-1 text-fw-text">
                    {listsLoading ? 'Loading interests…' : 'Saved interest set'}
                  </option>
                )}
              </optgroup>
            )}
            {((pubkey && dropdownRelaySets.length > 0) || Boolean(selectedRelaySetDTag)) && (
              <optgroup label="Relay Sets" className="bg-fw-surface-1 text-fw-muted">
                {dropdownRelaySets.map((s) => (
                  <option
                    key={s.dTag}
                    value={makeRelaySetFeedKey(s.dTag)}
                    className="bg-fw-surface-1 text-fw-text"
                  >
                    {s.name} ({s.items.length})
                  </option>
                ))}
                {selectedRelaySetDTag && !selectedRelaySet && (
                  <option value={sidebarFeedMode} className="bg-fw-surface-1 text-fw-text">
                    {listsLoading ? 'Loading relays…' : 'Saved relay set'}
                  </option>
                )}
              </optgroup>
            )}
          </select>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadSidebarFeed(sidebarFeedMode, true)}
            disabled={isBusy}
            title="Refresh posts"
            className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer disabled:opacity-40"
          >
            <RefreshCw
              className={`w-3 h-3 ${isBusy ? 'animate-spin text-fw-accent-text' : ''}`}
            />
          </button>
          <button
            type="button"
            onClick={handleSeeAll}
            className="text-[11px] text-fw-accent-text hover:underline cursor-pointer whitespace-nowrap"
          >
            See all
          </button>
        </div>
      </div>

      {isBusy && postIds.length === 0 ? (
        <div className="divide-y divide-fw-outline-variant/70 animate-pulse">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="py-3 space-y-2">
              <div className="flex items-center gap-2">
                <div className="w-6 h-6 rounded-full bg-fw-surface-3" />
                <div className="h-3 w-24 rounded bg-fw-surface-3" />
              </div>
              <div className="h-3 w-full rounded bg-fw-surface-2" />
              <div className="h-3 w-4/5 rounded bg-fw-surface-2" />
            </div>
          ))}
        </div>
      ) : postIds.length === 0 ? (
        <div className="space-y-2">
          <p className="text-xs text-fw-muted">{emptyMessage}</p>
          {isCustomSetMode && selectedCustomObj && selectedCustomCount === 0 && (
            <Link
              to={emptyManageLink}
              className="inline-block text-[11px] text-fw-verified-text hover:underline font-medium"
            >
              {selectedInterestDTag ? 'Add hashtags →' : selectedRelaySetDTag ? 'Add relays →' : 'Add people →'}
            </Link>
          )}
          {isCustomSetMode && !listsLoading && !selectedCustomObj && (
            <button
              type="button"
              onClick={() => setSidebarFeedMode('trending')}
              className="text-[11px] text-fw-accent-text hover:underline cursor-pointer"
            >
              Switch back to Trending
            </button>
          )}
        </div>
      ) : (
        <div className="divide-y divide-fw-outline-variant/70">
          {postIds.map((id) => (
            <TrendingPostCard key={id} eventId={id} />
          ))}
        </div>
      )}
    </div>
  )
}
