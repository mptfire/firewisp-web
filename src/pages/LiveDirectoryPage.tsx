import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { formatCompactCount } from '../lib/format'
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Loader2,
  Mic,
  Music,
  PictureInPicture2,
  Play,
  Radio,
  RefreshCw,
  Search,
  Users,
  X,
} from 'lucide-react'
import { FAVORITES_LIST_DTAG } from '../lib/nostr/followSets'
import { selectActiveMusicListeners } from '../lib/nostr/nip38'
import {
  decodeLiveNaddr,
  encodeLiveNaddr,
  filterActiveAudioSpaces,
  getStreamPrimaryPubkey,
  isAudioOnlyLiveActivity,
  isListeningPartySpace,
  isLiveStreamFresh,
  isStreamFollowed,
  liveActivityToAudioSpace,
  sortLiveStreams,
  type AudioSpace,
} from '../lib/nostr/nip53'
import { probeLiveStreamsBatch } from '../lib/nostr/streamProbe'
import { formatAudioSourceLabel, isConnectionSaveData } from '../lib/mediaAudio'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useListsStore } from '../lib/store/useListsStore'
import { useLiveStore, type LiveStreamEntry } from '../lib/store/useLiveStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useStatusStore } from '../lib/store/useStatusStore'
import { Avatar } from '../components/Avatar'
import { LiveHoverPreview, type HoverPreviewStatus } from '../components/LiveHoverPreview'

const HOVER_PREVIEW_DELAY_MS = 350

function extractNaddr(raw: string): string | null {
  const m = /(naddr1[0-9a-z]+)/i.exec(raw.trim())
  return m ? m[1] : null
}

function LiveDirectoryCard({
  stream,
  isFollowed,
  followerCount,
  onSelectTag,
}: {
  stream: LiveStreamEntry
  isFollowed: boolean
  followerCount?: number
  onSelectTag: (tag: string) => void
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

  const hostName = profile?.display_name || profile?.name || `${displayPubkey.slice(0, 10)}…`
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
    if (
      typeof window !== 'undefined' &&
      window.matchMedia &&
      !window.matchMedia('(hover: hover)').matches
    ) {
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
      className={`relative rounded-2xl bg-fw-surface-1 hover:bg-fw-surface-2 border overflow-hidden transition group flex flex-col shadow-md shadow-black/50 ${
        isFollowed
          ? 'border-emerald-500/45 hover:border-emerald-400'
          : 'border-fw-outline-variant hover:border-fw-primary/60'
      }`}
    >
      {/* 16:9 Stream Preview */}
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
            rightOffset
            onStatusChange={setPreviewStatus}
          />
        )}

        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/25 pointer-events-none" />

        {/* Top-left LIVE + Following badges */}
        <div className="absolute top-2.5 left-2.5 z-10 flex items-center gap-1.5 pointer-events-none">
          <span className="px-2 py-0.5 rounded bg-red-600/95 text-white text-[10px] font-bold tracking-wider uppercase flex items-center gap-1 shadow">
            <span className="w-1.5 h-1.5 rounded-full bg-white animate-pulse" />
            LIVE
          </span>
          {isFollowed && (
            <span className="px-2 py-0.5 rounded bg-emerald-600/95 text-white text-[10px] font-bold tracking-wide shadow">
              Following
            </span>
          )}
        </div>

        {/* Top-right touch-visible Mini-Player button */}
        {previewUrl && (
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
            className="absolute top-2.5 right-2.5 z-20 inline-flex items-center gap-1 px-1.5 py-1 rounded-md bg-black/80 hover:bg-fw-primary border border-white/20 text-white hover:text-fw-on-primary text-[10px] font-semibold opacity-95 transition shadow cursor-pointer"
          >
            <PictureInPicture2 className="w-3 h-3" />
            <span>Mini</span>
          </button>
        )}

        {/* Center hover play controls: Big Yellow Full Play (Live screen) + smaller Red Mini Play (Mini-player) */}
        <div className="absolute inset-0 z-20 flex items-center justify-center gap-2.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 transition pointer-events-none">
          <Link
            to={`/live/${naddr}`}
            onClick={() => handleMouseLeave()}
            title={`Open ${title} on Live screen`}
            aria-label={`Open ${title} on Live screen`}
            className={`pointer-events-auto w-12 h-12 rounded-full text-black flex flex-col items-center justify-center gap-[1px] border border-yellow-200/70 shadow-xl transition hover:scale-105 ${
              previewStatus === 'playing'
                ? 'bg-yellow-400/85 hover:bg-yellow-400 backdrop-blur-xs'
                : 'bg-yellow-400/95 hover:bg-yellow-300'
            }`}
          >
            <Play className="w-4 h-4 fill-black ml-0.5" />
            <span className="text-[9px] font-extrabold leading-none tracking-tight">Full</span>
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
              className="pointer-events-auto w-9 h-9 rounded-full bg-red-600/90 hover:bg-red-500 border border-red-300/50 backdrop-blur-xs text-white flex flex-col items-center justify-center gap-[1px] shadow-xl transition hover:scale-105 cursor-pointer"
            >
              <Play className="w-3 h-3 fill-white ml-0.5" />
              <span className="text-[8px] font-bold leading-none tracking-tight">Mini</span>
            </button>
          )}
        </div>

        {/* Bottom-right viewer/chatter count */}
        {statLabel && (
          <span className="absolute bottom-2 right-2 z-10 px-2 py-0.5 rounded bg-black/80 backdrop-blur-sm text-[11px] font-medium text-white pointer-events-none">
            {statLabel}
          </span>
        )}
      </div>

      {/* Stream details */}
      <div className="p-3 flex-1 flex flex-col gap-2">
        <Link to={`/live/${naddr}`} className="flex items-start gap-2.5 min-w-0">
          <Avatar src={profile?.picture} pubkey={displayPubkey} name={hostName} size="sm" />
          <div className="min-w-0 flex-1">
            <h3 className="text-sm font-semibold text-fw-text group-hover:text-fw-accent-text line-clamp-1 transition leading-snug">
              {title}
            </h3>
            <div className="text-xs text-fw-muted truncate mt-0.5 flex items-center gap-1">
              <span className="truncate">{hostName}</span>
              {typeof followerCount === 'number' && followerCount > 0 && (
                <span className="text-[11px] text-fw-muted shrink-0">
                  · {formatCompactCount(followerCount)} followers
                </span>
              )}
            </div>
          </div>
        </Link>

        {stream.activity.summary && (
          <p className="text-xs text-fw-text-secondary line-clamp-2 leading-relaxed">
            {stream.activity.summary}
          </p>
        )}

        {(stream.activity.hashtags?.length || 0) > 0 && (
          <div className="flex flex-wrap gap-1 mt-auto pt-0.5">
            {(stream.activity.hashtags || []).slice(0, 4).map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => onSelectTag(tag)}
                className="px-2 py-0.5 rounded-md bg-fw-surface-2 hover:bg-fw-primary/20 border border-fw-outline-variant hover:border-fw-primary/50 text-[10px] text-fw-text-secondary hover:text-fw-accent-text transition cursor-pointer"
              >
                #{tag}
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}

export function LiveDirectoryPage() {
  const navigate = useNavigate()
  const liveStreams = useLiveStore((s) => s.liveStreams)
  const audioSpacesMap = useLiveStore((s) => s.audioSpaces)
  const followerCounts = useLiveStore((s) => s.streamerFollowerCounts)
  const markStreamOffline = useLiveStore((s) => s.markStreamOffline)
  const myPubkey = useAuthStore((s) => s.pubkey)
  const follows = useNostrStore((s) => s.follows)
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const lists = useListsStore((s) => s.lists)
  const statuses = useStatusStore((s) => s.statuses)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)

  const [query, setQuery] = useState('')
  const [filterMode, setFilterMode] = useState<'all' | 'following'>('all')
  const [spacesOpen, setSpacesOpen] = useState(false)
  const [listeningOpen, setListeningOpen] = useState(false)
  const [selectedTag, setSelectedTag] = useState<string | null>(null)
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))
  const [verifyingLive, setVerifyingLive] = useState(false)
  const [verifySummary, setVerifySummary] = useState<string | null>(null)

  useEffect(() => {
    const t = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 60_000)
    return () => clearInterval(t)
  }, [])

  const followSet = useMemo(
    () => new Set(follows.map((p) => p.toLowerCase())),
    [follows],
  )

  const allFreshSorted = useMemo(() => {
    const mutedSet = new Set([...mutedPubkeys, ...privateMutedPubkeys].map((p) => p.toLowerCase()))
    const fresh = Object.values(liveStreams).filter((s) => {
      if (!isLiveStreamFresh(s, nowSec)) return false
      const primaryPk = getStreamPrimaryPubkey(s.activity)
      if (mutedSet.has(primaryPk) || mutedSet.has(s.activity.hostPubkey.toLowerCase())) {
        return false
      }
      return true
    })
    return sortLiveStreams(fresh, followSet, followerCounts)
  }, [liveStreams, mutedPubkeys, privateMutedPubkeys, followSet, followerCounts, nowSec])

  const followedCount = useMemo(
    () => allFreshSorted.filter((s) => isStreamFollowed(s.activity, followSet)).length,
    [allFreshSorted, followSet],
  )

  const activeSpaces = useMemo<AudioSpace[]>(() => {
    const merged: Record<string, AudioSpace> = { ...audioSpacesMap }
    for (const entry of allFreshSorted) {
      if (isAudioOnlyLiveActivity(entry.activity)) {
        const mapped = liveActivityToAudioSpace(entry.activity)
        if (!merged[mapped.aTag]) merged[mapped.aTag] = mapped
      }
    }
    return filterActiveAudioSpaces(merged, [...mutedPubkeys, ...privateMutedPubkeys], nowSec).slice(
      0,
      16,
    )
  }, [audioSpacesMap, allFreshSorted, mutedPubkeys, privateMutedPubkeys, nowSec])

  const activeListeners = useMemo(
    () =>
      selectActiveMusicListeners({
        statuses,
        myPubkey,
        favoritePubkeys: lists[FAVORITES_LIST_DTAG]?.members ?? [],
        followPubkeys: follows,
        nowSec,
      }),
    [statuses, myPubkey, lists, follows, nowSec],
  )

  useEffect(() => {
    if (activeListeners.length === 0) return
    const currentProfiles = useNostrStore.getState().profiles
    const missing = activeListeners.map((l) => l.pubkey).filter((pk) => !currentProfiles[pk])
    if (missing.length > 0) {
      void fetchProfiles(missing)
    }
  }, [activeListeners, fetchProfiles])

  const topTags = useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of allFreshSorted) {
      for (const raw of s.activity.hashtags || []) {
        const clean = raw.trim().toLowerCase()
        if (!clean || clean.length > 24) continue
        counts.set(clean, (counts.get(clean) || 0) + 1)
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([tag]) => tag)
  }, [allFreshSorted])

  const visibleStreams = useMemo(() => {
    const cleanQ = query.trim().toLowerCase()
    return allFreshSorted.filter((s) => {
      if (filterMode === 'following' && !isStreamFollowed(s.activity, followSet)) {
        return false
      }
      if (selectedTag) {
        const hasTag = (s.activity.hashtags || []).some((t) => t.toLowerCase() === selectedTag)
        if (!hasTag) return false
      }
      if (!cleanQ) return true
      const pk = getStreamPrimaryPubkey(s.activity)
      const prof = profiles[pk]
      const hay = [
        s.activity.title,
        s.activity.summary,
        prof?.display_name,
        prof?.name,
        prof?.nip05,
        s.activity.dTag,
        ...(s.activity.hashtags || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(cleanQ)
    })
  }, [allFreshSorted, filterMode, followSet, selectedTag, query, profiles])

  const pastedNaddr = useMemo(() => extractNaddr(query), [query])
  const validPastedNaddr = useMemo(
    () => (pastedNaddr && decodeLiveNaddr(pastedNaddr) ? pastedNaddr : null),
    [pastedNaddr],
  )

  const handleVerifyLive = async () => {
    if (verifyingLive || allFreshSorted.length === 0) return
    setVerifyingLive(true)
    setVerifySummary(null)
    try {
      const targets = allFreshSorted.slice(0, 40).map((s) => ({
        aTag: s.aTagValue,
        url: s.activity.streamingUrl,
      }))
      const results = await probeLiveStreamsBatch(targets, { concurrency: 4, bypassCache: true })
      let pruned = 0
      for (const [aTag, status] of Object.entries(results)) {
        if (status === 'offline' || status === 'ended') {
          markStreamOffline(aTag)
          pruned += 1
        }
      }
      setVerifySummary(
        pruned > 0
          ? `Hid ${pruned} offline`
          : `Checked ${targets.length} streams`,
      )
    } finally {
      setVerifyingLive(false)
    }
  }

  return (
    <div className="min-h-screen">
      {/* Sticky Header */}
      <div className="sticky top-[calc(52px+env(safe-area-inset-top,0px))] md:top-0 z-20 bg-fw-surface-0/92 backdrop-blur-md border-b border-fw-outline-variant px-4 py-3 space-y-2.5">
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span className="px-2 py-0.5 rounded-md bg-red-600 text-white text-[10px] font-bold tracking-wider uppercase flex items-center gap-1 shrink-0">
              <Radio className="w-3 h-3 animate-pulse" />
              LIVE
            </span>
            <h1 className="font-bold text-base text-fw-text truncate">Live Streams</h1>
            <span className="text-xs text-fw-muted shrink-0">
              {allFreshSorted.length} {allFreshSorted.length === 1 ? 'stream' : 'streams'}
            </span>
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
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => void handleVerifyLive()}
              disabled={verifyingLive || allFreshSorted.length === 0}
              title="Check HLS stream manifests to hide offline streams (privacy-safe, opt-in)"
              aria-label="Verify live streams"
              className="px-2.5 py-1 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 disabled:opacity-50 border border-fw-outline-variant text-xs font-semibold text-fw-text flex items-center gap-1.5 transition cursor-pointer disabled:cursor-not-allowed"
            >
              {verifyingLive ? (
                <Loader2 className="w-3 h-3 animate-spin text-fw-accent-text" />
              ) : verifySummary ? (
                <CheckCircle2 className="w-3 h-3 text-emerald-400" />
              ) : (
                <RefreshCw className="w-3 h-3 text-fw-muted" />
              )}
              <span className="hidden sm:inline">
                {verifyingLive ? 'Checking…' : verifySummary || 'Verify Live'}
              </span>
            </button>

            <div className="flex items-center gap-1 bg-fw-surface-1 border border-fw-outline-variant rounded-xl p-0.5 shrink-0">
              <button
                type="button"
                onClick={() => setFilterMode('all')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition cursor-pointer ${
                  filterMode === 'all'
                    ? 'bg-fw-primary text-fw-on-primary'
                    : 'text-fw-muted hover:text-fw-text'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setFilterMode('following')}
                className={`px-2.5 py-1 rounded-lg text-xs font-semibold flex items-center gap-1 transition cursor-pointer ${
                  filterMode === 'following'
                    ? 'bg-emerald-600 text-white'
                    : 'text-fw-muted hover:text-fw-text'
                }`}
              >
                <Users className="w-3 h-3" />
                Following
                {followedCount > 0 && (
                  <span className="text-[10px] opacity-85">({followedCount})</span>
                )}
              </button>
            </div>
          </div>
        </div>

        {/* Search / paste naddr input */}
        <div className="flex items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-fw-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="fw-live-search"
              name="live-search"
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search live streams, hosts, tags, or paste naddr1…"
              className="w-full pl-9 pr-8 py-2 rounded-xl bg-fw-surface-1 border border-fw-outline-variant focus:border-fw-primary focus:outline-none text-xs text-fw-text placeholder-fw-muted"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                aria-label="Clear search"
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-fw-muted hover:text-fw-text cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          {validPastedNaddr && (
            <button
              type="button"
              onClick={() => navigate(`/live/${validPastedNaddr}`)}
              className="px-3 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold flex items-center gap-1 shrink-0 transition cursor-pointer"
            >
              Open Stream
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        {/* Active tag chips */}
        {topTags.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            {selectedTag && (
              <button
                type="button"
                onClick={() => setSelectedTag(null)}
                className="px-2 py-0.5 rounded-lg bg-fw-primary/20 border border-fw-primary/50 text-fw-accent-text text-[11px] font-medium flex items-center gap-1 shrink-0 cursor-pointer"
              >
                #{selectedTag}
                <X className="w-3 h-3" />
              </button>
            )}
            {topTags
              .filter((t) => t !== selectedTag)
              .map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => setSelectedTag(tag)}
                  className="px-2 py-0.5 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-[11px] text-fw-text-secondary hover:text-fw-text shrink-0 transition cursor-pointer"
                >
                  #{tag}
                </button>
              ))}
          </div>
        )}
      </div>

      {/* Expandable Audio Spaces / Listening shelves (toggled via header pills, default unselected) */}
      {spacesOpen && (
        <div className="border-b border-fw-outline-variant bg-fw-surface-0/90 px-4 py-2.5">
          {activeSpaces.length === 0 ? (
            <p className="text-xs text-fw-muted">No live Audio Spaces active right now.</p>
          ) : (
            <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
              {activeSpaces.map((space) => {
                const primaryPk = space.streamerPubkey || space.hostPubkey
                const roomTitle = space.title || 'Live Audio Space'
                const listenerCount = space.currentParticipants ?? space.participants.length
                if (space.kind === 30311 && !space.serviceUrl) {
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
                          {listenerCount > 0
                            ? `${listenerCount.toLocaleString()} listening`
                            : `${primaryPk.slice(0, 8)}…`}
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
                        {listenerCount > 0
                          ? `${listenerCount.toLocaleString()} listening`
                          : isListeningPartySpace(space)
                            ? 'Listening party'
                            : 'Audio room'}
                      </div>
                    </div>
                    <ExternalLink className="w-3 h-3 text-violet-300 shrink-0" />
                  </a>
                )
              })}
            </div>
          )}
        </div>
      )}

      {listeningOpen && (
        <div className="border-b border-fw-outline-variant bg-fw-surface-0/90 px-4 py-2.5">
          {activeListeners.length === 0 ? (
            <p className="text-xs text-fw-muted">No followed music listeners active right now.</p>
          ) : (
            <div className="flex items-stretch gap-2 overflow-x-auto pb-1">
              {activeListeners.map(({ pubkey, entry }) => {
                const prof = profiles[pubkey]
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
                    key={pubkey}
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
                    key={pubkey}
                    to={`/p/${pubkey}`}
                    title={`${name}: ${entry.content}`}
                    className="flex items-center gap-2 px-2.5 py-1.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/35 text-xs shrink-0 max-w-[250px] transition"
                  >
                    {cardBody}
                  </Link>
                )
              })}
            </div>
          )}
        </div>
      )}

      {/* Stream Grid */}
      <div className="p-4">
        {visibleStreams.length === 0 ? (
          <div className="py-16 text-center space-y-2.5">
            <div className="w-12 h-12 rounded-2xl bg-fw-surface-1 border border-fw-outline-variant mx-auto flex items-center justify-center text-fw-muted">
              <Radio className="w-6 h-6" />
            </div>
            <p className="text-sm font-medium text-fw-text-secondary">
              {allFreshSorted.length === 0
                ? 'Discovering active Nostr live streams…'
                : filterMode === 'following'
                  ? 'None of the accounts you follow are live right now.'
                  : 'No live streams match that filter.'}
            </p>
            {(filterMode !== 'all' || selectedTag || query) && (
              <button
                type="button"
                onClick={() => {
                  setFilterMode('all')
                  setSelectedTag(null)
                  setQuery('')
                }}
                className="px-3.5 py-1.5 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-xs font-semibold text-fw-accent-text cursor-pointer"
              >
                Show all live streams
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {visibleStreams.map((stream) => {
              const pk = getStreamPrimaryPubkey(stream.activity)
              return (
                <LiveDirectoryCard
                  key={stream.aTagValue}
                  stream={stream}
                  isFollowed={isStreamFollowed(stream.activity, followSet)}
                  followerCount={
                    followerCounts[pk] ?? followerCounts[stream.activity.hostPubkey.toLowerCase()]
                  }
                  onSelectTag={(tag) => setSelectedTag((cur) => (cur === tag.toLowerCase() ? null : tag.toLowerCase()))}
                />
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
