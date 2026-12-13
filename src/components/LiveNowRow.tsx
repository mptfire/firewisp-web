import { memo, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatCompactCount } from '../lib/format'
import {
  ChevronLeft,
  ChevronRight,
  Columns2,
  ExternalLink,
  Mic,
  Music,
  PanelRight,
  PanelTop,
  PictureInPicture2,
  Play,
  Radio,
  X,
} from 'lucide-react'
import {
  encodeLiveNaddr,
  filterActiveAudioSpaces,
  filterActiveLiveStreams,
  getStreamPrimaryPubkey,
  isAudioOnlyLiveActivity,
  isStreamFollowed,
  liveActivityToAudioSpace,
  sortLiveStreams,
  type AudioSpace,
} from '../lib/nostr/nip53'
import { formatAudioSourceLabel, isConnectionSaveData } from '../lib/mediaAudio'
import { FAVORITES_LIST_DTAG } from '../lib/nostr/followSets'
import { selectActiveMusicListeners, type UserStatusEntry } from '../lib/nostr/nip38'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useListsStore } from '../lib/store/useListsStore'
import { useLiveStore, type LiveStreamEntry } from '../lib/store/useLiveStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore, type LiveBarMode } from '../lib/store/useSettingsStore'
import { useStatusStore } from '../lib/store/useStatusStore'
import { Avatar } from './Avatar'
import { LiveHoverPreview, type HoverPreviewStatus } from './LiveHoverPreview'

const HOVER_PREVIEW_DELAY_MS = 350

function LiveStreamPreviewCard({
  stream,
  isFollowed,
  followerCount,
  onWatchWith,
  compactCard = false,
}: {
  stream: LiveStreamEntry
  isFollowed: boolean
  followerCount?: number
  onWatchWith?: (stream: LiveStreamEntry) => void
  compactCard?: boolean
}) {
  const displayPubkey = getStreamPrimaryPubkey(stream.activity)
  const profile = useNostrStore((s) => s.profiles[displayPubkey])
  const hoverStreamPreview = useSettingsStore((s) => s.hoverStreamPreview)
  const mobileDataSaving = useSettingsStore((s) => s.mobileDataSaving)
  const openMiniPlayer = useLiveStore((s) => s.openMiniPlayer)
  const isInMiniPlayer = useLiveStore((s) =>
    s.miniPlayers.some((m) => m.aTag === stream.aTagValue),
  )
  const [imgFailed, setImgFailed] = useState(false)
  const [hoverActive, setHoverActive] = useState(false)
  const [previewStatus, setPreviewStatus] = useState<HoverPreviewStatus | null>(null)
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const hostName = profile?.display_name || profile?.name || `${displayPubkey.slice(0, 8)}…`
  const title = stream.activity.title || `${hostName}'s stream`
  const thumb = stream.activity.image
  const previewUrl = stream.activity.streamingUrl || stream.activity.recordingUrl
  const naddr = useMemo(
    () =>
      encodeLiveNaddr(
        stream.activity.hostPubkey,
        stream.activity.dTag,
        stream.activity.relayHints,
      ),
    [stream.activity.hostPubkey, stream.activity.dTag, stream.activity.relayHints],
  )

  useEffect(() => {
    setImgFailed(false)
  }, [thumb])

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
    }
  }, [])

  const handleMouseEnter = () => {
    if (!hoverStreamPreview || mobileDataSaving || isConnectionSaveData() || !previewUrl || isInMiniPlayer) {
      return
    }
    if (typeof window !== 'undefined' && window.matchMedia && !window.matchMedia('(hover: hover)').matches) {
      return
    }
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null
      setHoverActive(true)
    }, HOVER_PREVIEW_DELAY_MS)
  }

  const handleMouseLeave = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    setHoverActive(false)
    setPreviewStatus(null)
  }

  const viewers = stream.activity.currentParticipants
  const chatters = stream.chatters.length
  const statLabel =
    viewers && viewers > 0
      ? `${viewers.toLocaleString()} watching`
      : chatters > 0
        ? `${chatters} chatting`
        : null

  return (
    <div
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className={`relative ${
        compactCard ? 'w-[152px]' : 'w-48 sm:w-52'
      } rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border overflow-hidden transition shrink-0 group flex flex-col shadow-md shadow-black/50 ${
        isFollowed
          ? 'border-emerald-500/45 hover:border-emerald-400'
          : 'border-fw-outline-variant hover:border-fw-primary/60'
      }`}
    >
      {/* 16:9 Stream Thumbnail Preview */}
      <div className="relative z-[6] aspect-video w-full bg-gradient-to-br from-neutral-900 via-fw-surface-2 to-fw-surface-0 overflow-hidden">
        <Link
          to={`/live/${naddr}`}
          aria-label={`Watch ${title}`}
          className="block w-full h-full"
        >
          {thumb && !imgFailed ? (
            <img
              src={thumb}
              alt={title}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center opacity-80">
              <Avatar src={profile?.picture} pubkey={displayPubkey} name={hostName} size="lg" />
            </div>
          )}
        </Link>

        {hoverActive && !isInMiniPlayer && previewUrl && (
          <LiveHoverPreview
            streamUrl={previewUrl}
            sourceLabel={formatAudioSourceLabel(hostName, title, previewUrl)}
            rightOffset={onWatchWith ? 'wide' : true}
            onStatusChange={setPreviewStatus}
          />
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-black/25 pointer-events-none" />

        {/* Top-left LIVE + Following badges */}
        <div className="absolute top-2 left-2 z-10 flex items-center gap-1 pointer-events-none">
          <span className="px-1.5 py-0.5 rounded bg-red-600/95 text-white text-[9px] font-bold tracking-wider uppercase flex items-center gap-1 shadow">
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
            LIVE
          </span>
          {isFollowed && (
            <span className="px-1.5 py-0.5 rounded bg-emerald-600/95 text-white text-[9px] font-bold tracking-wide shadow">
              Following
            </span>
          )}
        </div>

        {/* Top-right Pop-out / Watch With buttons (sibling of Link, accessible on mouse, keyboard & touch) */}
        {previewUrl && (
          <div className="absolute top-2 right-2 z-20 flex items-center gap-1">
            {onWatchWith && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  handleMouseLeave()
                  onWatchWith(stream)
                }}
                title="Watch With — open side-by-side in split view"
                aria-label={`Watch ${title} side-by-side`}
                className="p-1 rounded-md bg-black/75 hover:bg-fw-primary border border-white/15 text-white opacity-95 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition shadow cursor-pointer"
              >
                <Columns2 className="w-3.5 h-3.5" />
              </button>
            )}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  handleMouseLeave()
                  openMiniPlayer({
                    aTag: stream.aTagValue,
                    naddr,
                    streamUrl: previewUrl,
                    whepUrl: stream.activity.whepUrl,
                    posterUrl: thumb,
                    title,
                    hostName,
                    isLive: stream.activity.status === 'live',
                  })
                }}
                title="Open in Mini-player"
                aria-label={`Open ${title} in mini-player`}
                className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md bg-black/80 hover:bg-fw-primary border border-white/20 text-white hover:text-fw-on-primary text-[10px] font-semibold opacity-95 transition shadow cursor-pointer"
              >
                <PictureInPicture2 className="w-3 h-3" />
                <span>Mini</span>
              </button>
          </div>
        )}

        {/* Center hover play controls: Big Yellow Full Play (Live screen) + smaller Red Mini Play (Mini-player) */}
        <div className="absolute inset-0 z-20 flex items-center justify-center gap-2 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition pointer-events-none">
          <Link
            to={`/live/${naddr}`}
            onClick={() => handleMouseLeave()}
            title={`Open ${title} on Live screen`}
            aria-label={`Open ${title} on Live screen`}
            className={`pointer-events-auto w-11 h-11 rounded-full text-black flex flex-col items-center justify-center gap-[1px] border border-yellow-200/70 shadow-lg transition hover:scale-105 ${
              previewStatus === 'playing'
                ? 'bg-yellow-400/85 hover:bg-yellow-400 backdrop-blur-xs'
                : 'bg-yellow-400/95 hover:bg-yellow-300'
            }`}
          >
            <Play className="w-4 h-4 fill-black ml-0.5" />
            <span className="text-[8.5px] font-extrabold leading-none tracking-tight">Full</span>
          </Link>
          {previewUrl && (
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                handleMouseLeave()
                openMiniPlayer({
                  aTag: stream.aTagValue,
                  naddr,
                  streamUrl: previewUrl,
                  whepUrl: stream.activity.whepUrl,
                  posterUrl: thumb,
                  title,
                  hostName,
                  isLive: stream.activity.status === 'live',
                })
              }}
              title="Open in Mini-player"
              aria-label={`Play ${title} in mini-player`}
              className="pointer-events-auto w-9 h-9 rounded-full bg-red-600/90 hover:bg-red-500 border border-red-300/50 backdrop-blur-xs text-white flex flex-col items-center justify-center gap-[1px] shadow-lg transition hover:scale-105 cursor-pointer"
            >
              <Play className="w-3 h-3 fill-white ml-0.5" />
              <span className="text-[8px] font-bold leading-none tracking-tight">Mini</span>
            </button>
          )}
        </div>

        {/* Bottom-right viewer/chatter pill */}
        {statLabel && (
          <span className="absolute bottom-1.5 right-1.5 z-10 px-1.5 py-0.5 rounded bg-black/75 backdrop-blur-sm text-[10px] font-medium text-white pointer-events-none">
            {statLabel}
          </span>
        )}
      </div>

      {/* Host & Title Footer */}
      <Link to={`/live/${naddr}`} className="p-2 flex items-center gap-2 min-w-0">
        <Avatar src={profile?.picture} pubkey={displayPubkey} name={hostName} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-fw-text group-hover:text-fw-accent-text truncate leading-tight transition">
            {title}
          </div>
          <div className="text-[11px] text-fw-muted truncate leading-tight mt-0.5 flex items-center gap-1">
            <span className="truncate">{hostName}</span>
            {typeof followerCount === 'number' && followerCount > 0 && (
              <span className="text-[10px] text-fw-muted shrink-0">
                · {formatCompactCount(followerCount)}
              </span>
            )}
          </div>
        </div>
      </Link>
    </div>
  )
}

function LiveNowCompactPill({
  stream,
  isFollowed,
}: {
  stream: LiveStreamEntry
  isFollowed: boolean
}) {
  const displayPubkey = getStreamPrimaryPubkey(stream.activity)
  const profile = useNostrStore((s) => s.profiles[displayPubkey])
  const hostName = profile?.display_name || profile?.name || `${displayPubkey.slice(0, 8)}…`
  const title = stream.activity.title || `${hostName}'s stream`
  const naddr = useMemo(
    () =>
      encodeLiveNaddr(
        stream.activity.hostPubkey,
        stream.activity.dTag,
        stream.activity.relayHints,
      ),
    [stream.activity.hostPubkey, stream.activity.dTag, stream.activity.relayHints],
  )
  const viewers = stream.activity.currentParticipants
  const chatters = stream.chatters.length
  const statLabel =
    viewers && viewers > 0
      ? `${viewers.toLocaleString()} watching`
      : chatters > 0
        ? `${chatters} chatting`
        : null

  return (
    <Link
      to={`/live/${naddr}`}
      className={`flex items-center gap-2 pl-1.5 pr-3 py-1 rounded-full border transition shrink-0 group ${
        isFollowed
          ? 'bg-emerald-500/12 hover:bg-emerald-500/22 border-emerald-500/40 hover:border-emerald-400'
          : 'bg-fw-primary/12 hover:bg-fw-primary/22 border-fw-primary/30 hover:border-fw-primary/60'
      }`}
    >
      <div className="relative shrink-0">
        <Avatar src={profile?.picture} pubkey={displayPubkey} name={hostName} size="sm" />
        <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-red-500 ring-2 ring-fw-outline-variant" />
      </div>
      <span className="text-xs font-medium text-fw-text group-hover:text-fw-text max-w-[160px] truncate">
        {title}
      </span>
      {statLabel && (
        <span className="text-[11px] text-fw-muted shrink-0">{statLabel}</span>
      )}
    </Link>
  )
}

const ListeningPillCard = memo(function ListeningPillCard({
  pubkey,
  entry,
}: {
  pubkey: string
  entry: UserStatusEntry
}) {
  const prof = useNostrStore((s) => s.profiles[pubkey])
  const name = prof?.display_name || prof?.name || `${pubkey.slice(0, 8)}…`
  const cardBody = (
    <>
      <Avatar src={prof?.picture} pubkey={pubkey} name={name} size="sm" />
      <div className="min-w-0 flex-1 leading-tight">
        <div className="font-semibold text-fw-text truncate">{name}</div>
        <div className="text-[11px] text-emerald-300 truncate">{entry.content}</div>
      </div>
      {entry.url && <ExternalLink className="w-3 h-3 text-emerald-300 shrink-0" />}
    </>
  )

  return entry.url ? (
    <a
      href={entry.url}
      target="_blank"
      rel="noopener noreferrer"
      title={`${name}: ${entry.content}`}
      className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/35 text-xs shrink-0 max-w-[250px] transition"
    >
      {cardBody}
    </a>
  ) : (
    <Link
      to={`/p/${pubkey}`}
      title={`${name}: ${entry.content}`}
      className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/35 text-xs shrink-0 max-w-[250px] transition"
    >
      {cardBody}
    </Link>
  )
})

export function LiveNowRow({
  forceShow = false,
  excludeATag,
  onWatchWith,
  variant = 'feed',
  hideOnDesktop = false,
}: {
  /** Render regardless of the global "Show Live Now bar" setting (used by the stream page reveal panel). */
  forceShow?: boolean
  /** Hide the stream currently being watched. */
  excludeATag?: string
  /** Optional Watch With callback when rendered on a stream page. */
  onWatchWith?: (stream: LiveStreamEntry) => void
  /** Layout variant: full-width feed bar or compact right-sidebar card. */
  variant?: 'feed' | 'sidebar'
  /** Hide feed-top bar at lg+ while docked in the right sidebar. */
  hideOnDesktop?: boolean
} = {}) {
  const showLiveNowBarSetting = useSettingsStore((s) => s.showLiveNowBar)
  const liveBarModeSetting = useSettingsStore((s) => s.liveBarMode)
  const cycleLiveBarMode = useSettingsStore((s) => s.cycleLiveBarMode)
  const toggleLiveBarPlacement = useSettingsStore((s) => s.toggleLiveBarPlacement)
  const showLiveNowBar = forceShow || showLiveNowBarSetting
  const effectiveMode: LiveBarMode = forceShow ? 'expanded' : liveBarModeSetting
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const showListeningNowStrip = useSettingsStore((s) => s.showListeningNowStrip)
  const myPubkey = useAuthStore((s) => s.pubkey)
  const follows = useNostrStore((s) => s.follows)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const lists = useListsStore((s) => s.lists)
  const statuses = useStatusStore((s) => s.statuses)
  const liveStreams = useLiveStore((s) => s.liveStreams)
  const audioSpacesMap = useLiveStore((s) => s.audioSpaces)
  const followerCounts = useLiveStore((s) => s.streamerFollowerCounts)
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const [canScrollLeft, setCanScrollLeft] = useState(false)
  const [canScrollRight, setCanScrollRight] = useState(false)
  const [spacesOpen, setSpacesOpen] = useState(false)
  const [listeningOpen, setListeningOpen] = useState(false)
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))

  // Periodically prune stale/expired streams while the tab stays open
  useEffect(() => {
    const t = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 60_000)
    return () => clearInterval(t)
  }, [])

  const followSet = useMemo(
    () => new Set(follows.map((p) => p.toLowerCase())),
    [follows],
  )

  const totalLiveStreams = useMemo(
    () =>
      filterActiveLiveStreams(
        liveStreams,
        [...mutedPubkeys, ...privateMutedPubkeys],
        nowSec,
        excludeATag,
      ),
    [liveStreams, mutedPubkeys, privateMutedPubkeys, nowSec, excludeATag],
  )

  const activeStreams = useMemo(
    () => sortLiveStreams(totalLiveStreams, followSet, followerCounts).slice(0, 15),
    [totalLiveStreams, followSet, followerCounts],
  )

  const activeSpaces = useMemo<AudioSpace[]>(() => {
    const merged: Record<string, AudioSpace> = { ...audioSpacesMap }
    for (const entry of totalLiveStreams) {
      if (isAudioOnlyLiveActivity(entry.activity)) {
        const mapped = liveActivityToAudioSpace(entry.activity)
        if (!merged[mapped.aTag]) merged[mapped.aTag] = mapped
      }
    }
    return filterActiveAudioSpaces(merged, [...mutedPubkeys, ...privateMutedPubkeys], nowSec).slice(
      0,
      12,
    )
  }, [audioSpacesMap, totalLiveStreams, mutedPubkeys, privateMutedPubkeys, nowSec])

  const activeListeners = useMemo(() => {
    if (!showListeningNowStrip) return []
    return selectActiveMusicListeners({
      statuses,
      myPubkey,
      favoritePubkeys: lists[FAVORITES_LIST_DTAG]?.members ?? [],
      followPubkeys: follows,
      nowSec,
    })
  }, [showListeningNowStrip, statuses, myPubkey, lists, follows, nowSec])

  useEffect(() => {
    if (activeListeners.length === 0) return
    const currentProfiles = useNostrStore.getState().profiles
    const missing = activeListeners.map((l) => l.pubkey).filter((pk) => !currentProfiles[pk])
    if (missing.length > 0) {
      void fetchProfiles(missing)
    }
  }, [activeListeners, fetchProfiles])

  const updateScrollArrows = () => {
    const el = scrollRef.current
    if (!el) return
    setCanScrollLeft(el.scrollLeft > 4)
    setCanScrollRight(el.scrollLeft + el.clientWidth < el.scrollWidth - 4)
  }

  useEffect(() => {
    updateScrollArrows()
    window.addEventListener('resize', updateScrollArrows)
    return () => window.removeEventListener('resize', updateScrollArrows)
  }, [activeStreams.length, showLiveNowBar, effectiveMode])

  // Attach native non-passive wheel listener so horizontal wheel scroll cleanly prevents vertical scroll
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return
      if (el.scrollWidth <= el.clientWidth) return
      const atStart = el.scrollLeft <= 0 && e.deltaY < 0
      const atEnd = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1 && e.deltaY > 0
      if (!atStart && !atEnd) {
        e.preventDefault()
        el.scrollLeft += e.deltaY
      }
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [activeStreams.length, showLiveNowBar, effectiveMode])

  if (
    !showLiveNowBar ||
    (activeStreams.length === 0 && activeSpaces.length === 0 && activeListeners.length === 0)
  ) {
    return null
  }

  const renderSpacesShelf = () => {
    if (!spacesOpen || activeSpaces.length === 0) return null
    return (
      <div className="flex items-stretch gap-2 overflow-x-auto pb-1.5 pt-1">
        {activeSpaces.map((space) => {
          const primaryPk = space.streamerPubkey || space.hostPubkey
          const roomTitle = space.title || 'Live Audio Space'
          const listeners = space.currentParticipants ?? space.participants.length
          if (space.kind === 30311) {
            const naddr = encodeLiveNaddr(space.hostPubkey, space.dTag, space.relayHints)
            return (
              <Link
                key={space.aTag}
                to={`/live/${naddr}`}
                className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-violet-500/10 hover:bg-violet-500/20 border border-violet-500/35 text-xs shrink-0 max-w-[260px] transition"
              >
                <span className="w-7 h-7 rounded-lg bg-violet-500/20 text-violet-300 flex items-center justify-center shrink-0">
                  <Mic className="w-3.5 h-3.5" />
                </span>
                <div className="min-w-0">
                  <div className="font-semibold text-fw-text truncate">{roomTitle}</div>
                  <div className="text-[11px] text-fw-muted truncate">
                    {listeners > 0 ? `${listeners.toLocaleString()} listening` : `${primaryPk.slice(0, 8)}…`}
                  </div>
                </div>
              </Link>
            )
          }
          return (
            <a
              key={space.aTag}
              href={space.serviceUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-violet-500/10 hover:bg-violet-500/20 border border-violet-500/35 text-xs shrink-0 max-w-[260px] transition"
            >
              <span className="w-7 h-7 rounded-lg bg-violet-500/20 text-violet-300 flex items-center justify-center shrink-0">
                <Mic className="w-3.5 h-3.5" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="font-semibold text-fw-text truncate">{roomTitle}</div>
                <div className="text-[11px] text-fw-muted truncate">
                  {listeners > 0 ? `${listeners.toLocaleString()} listening` : 'Audio room'}
                </div>
              </div>
              <ExternalLink className="w-3 h-3 text-violet-300 shrink-0" />
            </a>
          )
        })}
      </div>
    )
  }

  const renderListeningShelf = () => {
    if (!listeningOpen || activeListeners.length === 0) return null
    return (
      <div className="flex items-stretch gap-2 overflow-x-auto pb-1.5 pt-1">
        {activeListeners.map(({ pubkey, entry }) => (
          <ListeningPillCard key={pubkey} pubkey={pubkey} entry={entry} />
        ))}
      </div>
    )
  }

  const spacesPillButton =
    activeSpaces.length > 0 ? (
      <button
        type="button"
        onClick={() => {
          setSpacesOpen((o) => {
            const next = !o
            if (next) setListeningOpen(false)
            return next
          })
        }}
        aria-expanded={spacesOpen}
        className={`px-2 py-1 rounded-full text-[11px] font-semibold border flex items-center gap-1 shrink-0 transition cursor-pointer ${
          spacesOpen
            ? 'bg-violet-500/25 border-violet-400 text-violet-200'
            : 'bg-violet-500/12 hover:bg-violet-500/22 border-violet-500/35 text-violet-300'
        }`}
        title="Toggle live Audio Spaces"
      >
        <Mic className="w-3 h-3" />
        <span>Spaces ({activeSpaces.length})</span>
      </button>
    ) : null

  const listeningPillButton =
    activeListeners.length > 0 ? (
      <button
        type="button"
        onClick={() => {
          setListeningOpen((o) => {
            const next = !o
            if (next) setSpacesOpen(false)
            return next
          })
        }}
        aria-expanded={listeningOpen}
        className={`px-2 py-1 rounded-full text-[11px] font-semibold border flex items-center gap-1 shrink-0 transition cursor-pointer ${
          listeningOpen
            ? 'bg-emerald-500/25 border-emerald-400 text-emerald-200'
            : 'bg-emerald-500/12 hover:bg-emerald-500/22 border-emerald-500/35 text-emerald-300'
        }`}
        title="Toggle Listening Now (NIP-38 music statuses)"
      >
        <Music className="w-3 h-3" />
        <span>Listening ({activeListeners.length})</span>
      </button>
    ) : null

  const scrollByAmount = (delta: number) => {
    scrollRef.current?.scrollBy({ left: delta, behavior: 'smooth' })
  }

  const desktopVisibilityClass = hideOnDesktop ? 'lg:hidden' : ''

  const dockPlacementButton = !forceShow ? (
    <button
      type="button"
      onClick={toggleLiveBarPlacement}
      aria-label={variant === 'sidebar' ? 'Move Live bar back to top of feed' : 'Move Live bar to sidebar'}
      title={variant === 'sidebar' ? 'Move Live bar back to top of feed' : 'Move Live bar to sidebar (under Quick Search)'}
      className="hidden lg:inline-flex p-1 rounded-lg text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-2 transition cursor-pointer shrink-0"
    >
      {variant === 'sidebar' ? <PanelTop className="w-3.5 h-3.5" /> : <PanelRight className="w-3.5 h-3.5" />}
    </button>
  ) : null

  const hideBarButton = !forceShow ? (
    <button
      type="button"
      onClick={() => {
        useSettingsStore.getState().setShowLiveNowBar(false)
        useNostrStore.getState().setToast('Live Now bar hidden — re-enable in Settings')
      }}
      aria-label="Hide Live Now bar"
      title="Hide Live Now bar"
      className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 transition cursor-pointer shrink-0"
    >
      <X className="w-3.5 h-3.5" />
    </button>
  ) : null

  const liveCycleTitle =
    effectiveMode === 'expanded'
      ? 'Click for compact stream pills'
      : effectiveMode === 'compact'
        ? 'Click to minimize streams (pills only)'
        : 'Click to expand full stream cards'

  const liveCycleButton = (
    <button
      type="button"
      onClick={cycleLiveBarMode}
      title={liveCycleTitle}
      aria-label={liveCycleTitle}
      aria-pressed={effectiveMode !== 'minimal'}
      className="px-2 py-1 rounded-md bg-red-600 hover:bg-red-500 text-white text-[10px] font-bold tracking-wider uppercase flex items-center gap-1 shrink-0 transition cursor-pointer"
    >
      <Radio className="w-3 h-3 animate-pulse" />
      <span>
        {effectiveMode === 'expanded'
          ? 'LIVE NOW'
          : effectiveMode === 'compact'
            ? 'LIVE'
            : `LIVE (${totalLiveStreams.length})`}
      </span>
    </button>
  )

  if (variant === 'sidebar') {
    return (
      <section
        aria-label="Live Streams Sidebar Preview"
        className="rounded-2xl bg-fw-surface-1 border border-fw-outline-variant p-3 space-y-2.5"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            {activeStreams.length > 0 && liveCycleButton}
            {spacesPillButton}
            {listeningPillButton}
          </div>
          <div className="flex items-center gap-0.5 shrink-0">
            {dockPlacementButton}
            {hideBarButton}
          </div>
        </div>

        {activeStreams.length > 0 && effectiveMode === 'compact' && (
          <div className="space-y-1.5 max-h-56 overflow-y-auto fw-no-scrollbar">
            {activeStreams.slice(0, 8).map((stream) => (
              <LiveNowCompactPill
                key={stream.aTagValue}
                stream={stream}
                isFollowed={isStreamFollowed(stream.activity, followSet)}
              />
            ))}
          </div>
        )}

        {activeStreams.length > 0 && effectiveMode === 'expanded' && (
          <div className="space-y-1.5">
            <div
              ref={scrollRef}
              onScroll={updateScrollArrows}
              className="live-scroll flex items-stretch gap-2 overflow-x-auto pb-1.5"
            >
              {activeStreams.map((stream) => {
                const pk = getStreamPrimaryPubkey(stream.activity)
                return (
                  <LiveStreamPreviewCard
                    key={stream.aTagValue}
                    stream={stream}
                    isFollowed={isStreamFollowed(stream.activity, followSet)}
                    followerCount={
                      followerCounts[pk] ?? followerCounts[stream.activity.hostPubkey.toLowerCase()]
                    }
                    onWatchWith={onWatchWith}
                    compactCard
                  />
                )
              })}
            </div>
            {(canScrollLeft || canScrollRight) && (
              <div className="flex items-center justify-end gap-1">
                <button
                  type="button"
                  disabled={!canScrollLeft}
                  onClick={() => scrollByAmount(-160)}
                  aria-label="Scroll live streams left"
                  className="p-1 rounded-lg bg-fw-surface-2 hover:bg-fw-primary disabled:opacity-30 border border-fw-outline-variant text-fw-text-secondary hover:text-fw-on-primary transition cursor-pointer disabled:cursor-default"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  disabled={!canScrollRight}
                  onClick={() => scrollByAmount(160)}
                  aria-label="Scroll live streams right"
                  className="p-1 rounded-lg bg-fw-surface-2 hover:bg-fw-primary disabled:opacity-30 border border-fw-outline-variant text-fw-text-secondary hover:text-fw-on-primary transition cursor-pointer disabled:cursor-default"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {renderSpacesShelf()}
        {renderListeningShelf()}

        <div className="flex items-center justify-between text-[11px] text-fw-muted pt-0.5">
          <span>
            {totalLiveStreams.length > 0
              ? `${totalLiveStreams.length} ${totalLiveStreams.length === 1 ? 'stream' : 'streams'} live`
              : activeSpaces.length > 0
                ? 'Live audio rooms'
                : 'Listening now'}
          </span>
          <Link to="/live" className="font-medium text-fw-accent-text hover:underline">
            Browse all →
          </Link>
        </div>
      </section>
    )
  }

  if (activeStreams.length === 0 && (activeSpaces.length > 0 || activeListeners.length > 0)) {
    return (
      <div className={`border-b border-fw-outline-variant bg-fw-surface-0/90 px-3 py-2 space-y-1.5 ${desktopVisibilityClass}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            {spacesPillButton}
            {listeningPillButton}
            <span className="text-[11px] text-fw-muted">
              {activeSpaces.length > 0 && activeListeners.length > 0
                ? 'Live audio & listening'
                : activeSpaces.length > 0
                  ? 'Live Nostr audio rooms'
                  : 'Listening now via NIP-38'}
            </span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {dockPlacementButton}
            {hideBarButton}
          </div>
        </div>
        {renderSpacesShelf()}
        {renderListeningShelf()}
      </div>
    )
  }

  if (effectiveMode === 'minimal') {
    return (
      <div className={`border-b border-fw-outline-variant bg-fw-surface-0/90 px-3 py-2 space-y-1.5 ${desktopVisibilityClass}`}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            {liveCycleButton}
            {spacesPillButton}
            {listeningPillButton}
            <Link
              to="/live"
              className="text-[11px] font-medium text-fw-accent-text hover:underline ml-1"
            >
              Browse all →
            </Link>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {dockPlacementButton}
            {hideBarButton}
          </div>
        </div>
        {renderSpacesShelf()}
        {renderListeningShelf()}
      </div>
    )
  }

  if (effectiveMode === 'compact') {
    return (
      <div className={`border-b border-fw-outline-variant bg-fw-surface-0/90 px-3 py-2 space-y-1.5 ${desktopVisibilityClass}`}>
        <div className="flex items-center gap-2">
        {liveCycleButton}
        {spacesPillButton}
        {listeningPillButton}
        <div
          ref={scrollRef}
          onScroll={updateScrollArrows}
          className="live-scroll flex-1 min-w-0 flex items-center gap-2 overflow-x-auto pb-0.5"
        >
          {activeStreams.map((stream) => (
            <LiveNowCompactPill
              key={stream.aTagValue}
              stream={stream}
              isFollowed={isStreamFollowed(stream.activity, followSet)}
            />
          ))}
        </div>
        {(canScrollLeft || canScrollRight) && (
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={!canScrollLeft}
              onClick={() => scrollByAmount(-220)}
              aria-label="Scroll live streams left"
              className="p-1 rounded-lg bg-fw-surface-2 hover:bg-fw-primary disabled:opacity-30 border border-fw-outline-variant text-fw-text-secondary hover:text-fw-on-primary transition cursor-pointer disabled:cursor-default"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!canScrollRight}
              onClick={() => scrollByAmount(220)}
              aria-label="Scroll live streams right"
              className="p-1 rounded-lg bg-fw-surface-2 hover:bg-fw-primary disabled:opacity-30 border border-fw-outline-variant text-fw-text-secondary hover:text-fw-on-primary transition cursor-pointer disabled:cursor-default"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        {dockPlacementButton}
        {hideBarButton}
        </div>
        {renderSpacesShelf()}
        {renderListeningShelf()}
      </div>
    )
  }

  return (
    <div
      className={`${desktopVisibilityClass} ${
        forceShow
          ? 'bg-fw-surface-0 px-3 pt-2.5 pb-2 space-y-2'
          : 'mx-2.5 my-2.5 rounded-2xl bg-fw-surface-0 border border-fw-outline-variant shadow-sm dark:shadow-[inset_0_2px_10px_rgba(0,0,0,0.55)] px-3 pt-2.5 pb-2 space-y-2'
      }`}
    >
      {/* Header Row: LIVE NOW cycle button + Spaces & Listening pills + scroll arrows */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          {forceShow ? (
            <span className="px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-bold tracking-wider uppercase flex items-center gap-1">
              <Radio className="w-3 h-3 animate-pulse" />
              LIVE NOW
            </span>
          ) : (
            liveCycleButton
          )}
          {spacesPillButton}
          {listeningPillButton}
          <span className="text-[11px] text-fw-muted">
            {totalLiveStreams.length > activeStreams.length
              ? `${activeStreams.length} of ${totalLiveStreams.length} live`
              : `${totalLiveStreams.length} ${totalLiveStreams.length === 1 ? 'stream' : 'streams'}`}
          </span>
          {!forceShow && (
            <Link
              to="/live"
              className="text-[11px] font-medium text-fw-accent-text hover:underline ml-1"
            >
              Browse all →
            </Link>
          )}
        </div>

        <div className="flex items-center gap-1">
          {(canScrollLeft || canScrollRight) && (
            <>
              <button
                type="button"
                disabled={!canScrollLeft}
                onClick={() => scrollByAmount(-240)}
                aria-label="Scroll live streams left"
                className="p-1 rounded-lg bg-fw-surface-2 hover:bg-fw-primary disabled:opacity-30 border border-fw-outline-variant text-fw-text-secondary hover:text-fw-on-primary transition cursor-pointer disabled:cursor-default"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <button
                type="button"
                disabled={!canScrollRight}
                onClick={() => scrollByAmount(240)}
                aria-label="Scroll live streams right"
                className="p-1 rounded-lg bg-fw-surface-2 hover:bg-fw-primary disabled:opacity-30 border border-fw-outline-variant text-fw-text-secondary hover:text-fw-on-primary transition cursor-pointer disabled:cursor-default"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </>
          )}
          {dockPlacementButton}
          {hideBarButton}
        </div>
      </div>

      {/* Horizontal Scrollable Preview Cards */}
      <div
        ref={scrollRef}
        onScroll={updateScrollArrows}
        className="live-scroll flex items-stretch gap-2.5 overflow-x-auto pb-2"
      >
        {activeStreams.map((stream) => {
          const pk = getStreamPrimaryPubkey(stream.activity)
          return (
            <LiveStreamPreviewCard
              key={stream.aTagValue}
              stream={stream}
              isFollowed={isStreamFollowed(stream.activity, followSet)}
              followerCount={
                followerCounts[pk] ?? followerCounts[stream.activity.hostPubkey.toLowerCase()]
              }
              onWatchWith={onWatchWith}
            />
          )
        })}
      </div>
      {renderSpacesShelf()}
      {renderListeningShelf()}
    </div>
  )
}
