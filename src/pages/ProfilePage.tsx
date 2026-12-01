import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import { verifyEvent, type Event } from 'nostr-tools/pure'
import {
  ArrowLeft,
  Ban,
  Check,
  Copy,
  ExternalLink,
  ImageOff,
  Layers,
  Loader2,
  MessageSquare,
  Music,
  Pencil,
  Play,
  RefreshCw,
  Repeat2,
  UserMinus,
  UserPlus,
  Zap,
} from 'lucide-react'
import { nostrPool } from '../lib/nostr/pool'
import { type MediaAttachment } from '../lib/nostr/content'
import { isRelayListFresh } from '../lib/nostr/outboxFetcher'
import { parseNip65RelayListEvent, type CachedRelayList } from '../lib/nostr/relayHealth'
import {
  buildProfileQueryRelays,
  computeFollowOverlap,
  extractFollowingPubkeys,
  extractProfileMediaGridItems,
  hydrateCachedProfileEvents,
  parseBioSegments,
  selectLatestReplaceableEvent,
  type ProfileMediaTile,
} from '../lib/nostr/profileView'
import { isTopLevelNote } from '../lib/nostr/spamFilter'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import { buildEmojiMapFromRecord } from '../lib/emotes/nip30'
import { EmoteText } from '../components/emotes/EmoteText'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useProfileHoverStore } from '../lib/store/useProfileHoverStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { AddToListButton } from '../components/AddToListButton'
import { Avatar } from '../components/Avatar'
import { MediaLightbox } from '../components/MediaLightbox'
import { WotBadge } from '../components/WotBadge'
import { NoteCard } from '../components/NoteCard'

const ZapModal = lazy(() =>
  import('../components/ZapModal').then((m) => ({ default: m.ZapModal })),
)
const EditProfileModal = lazy(() =>
  import('../components/EditProfileModal').then((m) => ({ default: m.EditProfileModal })),
)
const FollowingListModal = lazy(() =>
  import('../components/FollowingListModal').then((m) => ({ default: m.FollowingListModal })),
)

type ProfileTab = 'notes' | 'replies' | 'media'

function MediaGridTile({
  tile,
  onOpen,
}: {
  tile: ProfileMediaTile
  onOpen: (tile: ProfileMediaTile) => void
}) {
  const [imgFailed, setImgFailed] = useState(false)

  return (
    <div className="relative aspect-square overflow-hidden bg-[#14151e] rounded-md border border-[#20222c]/60 group">
      <button
        type="button"
        onClick={() => onOpen(tile)}
        className="w-full h-full block text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#e8590c]"
        aria-label={tile.media.alt || `Open ${tile.media.kind}`}
      >
        {tile.media.kind === 'image' ? (
          !imgFailed ? (
            <img
              src={tile.media.url}
              alt={tile.media.alt || 'Profile media'}
              loading="lazy"
              referrerPolicy="no-referrer"
              onError={() => setImgFailed(true)}
              className="w-full h-full object-cover group-hover:scale-105 transition duration-200"
            />
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-[#6f6d66]">
              <ImageOff className="w-5 h-5" />
              <span className="text-[10px]">Image unavailable</span>
            </div>
          )
        ) : tile.media.kind === 'video' ? (
          <>
            {tile.media.poster && !imgFailed ? (
              <img
                src={tile.media.poster}
                alt={tile.media.alt || 'Video thumbnail'}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setImgFailed(true)}
                className="w-full h-full object-cover group-hover:scale-105 transition duration-200"
              />
            ) : (
              <video
                src={tile.media.url}
                preload="metadata"
                muted
                playsInline
                className="w-full h-full object-cover bg-black"
              />
            )}
            <span className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <span className="w-9 h-9 rounded-full bg-black/65 border border-white/20 flex items-center justify-center text-white shadow-lg">
                <Play className="w-4 h-4 fill-white ml-0.5" />
              </span>
            </span>
          </>
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 px-2 bg-gradient-to-br from-[#1b1526] to-[#12141c] text-[#d4d2cb]">
            <Music className="w-6 h-6 text-[#ff922b]" />
            <span className="text-[10px] text-center text-[#9a9890] truncate max-w-full">
              {tile.media.alt || 'Audio clip'}
            </span>
          </div>
        )}
      </button>

      {/* Top-left multi-media or repost indicator */}
      {(tile.mediaCountInNote > 1 || tile.repostedBy) && (
        <div className="absolute top-1.5 left-1.5 flex items-center gap-1 pointer-events-none">
          {tile.mediaCountInNote > 1 && (
            <span className="px-1.5 py-0.5 rounded bg-black/65 text-[10px] font-semibold text-white inline-flex items-center gap-1">
              <Layers className="w-2.5 h-2.5" />
              {tile.mediaIndex + 1}/{tile.mediaCountInNote}
            </span>
          )}
          {tile.repostedBy && (
            <span
              className="p-1 rounded bg-black/65 text-emerald-300"
              title="Reposted"
            >
              <Repeat2 className="w-3 h-3" />
            </span>
          )}
        </div>
      )}

      {/* Top-right jump-to-thread link */}
      <Link
        to={`/e/${tile.event.id}`}
        onClick={(e) => e.stopPropagation()}
        title="Open note thread"
        aria-label="Open note thread"
        className="absolute top-1.5 right-1.5 p-1.5 rounded-full bg-black/65 hover:bg-black/85 text-white/85 hover:text-white opacity-90 md:opacity-0 md:group-hover:opacity-100 transition"
      >
        <MessageSquare className="w-3 h-3" />
      </Link>
    </div>
  )
}

export function ProfilePage() {
  const { pubkey: rawId } = useParams<{ pubkey: string }>()
  const navigate = useNavigate()
  const myPubkey = useAuthStore((s) => s.pubkey)

  const hexPubkey = useMemo(() => {
    if (!rawId) return ''
    if (/^[0-9a-f]{64}$/i.test(rawId)) return rawId.toLowerCase()
    try {
      const dec = nip19.decode(rawId)
      if (dec.type === 'npub') return dec.data
      if (dec.type === 'nprofile') return dec.data.pubkey
    } catch {
      // invalid
    }
    return ''
  }, [rawId])

  const profile = useNostrStore((s) => (hexPubkey ? s.profiles[hexPubkey] : undefined))
  const profiles = useNostrStore((s) => s.profiles)
  const eventsMap = useNostrStore((s) => s.events)
  const follows = useNostrStore((s) => s.follows)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const deletedByAuthor = useNostrStore((s) => s.deletedByAuthor)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const ingestEventsBatch = useNostrStore((s) => s.ingestEventsBatch)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const toggleFollow = useNostrStore((s) => s.toggleFollow)
  const blockPubkey = useNostrStore((s) => s.blockPubkey)
  const unblockPubkey = useNostrStore((s) => s.unblockPubkey)
  const hoverStats = useProfileHoverStore((s) =>
    hexPubkey ? s.statsCache[hexPubkey] : undefined,
  )
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const relays = useSettingsStore((s) => s.relays)
  const readRelays = useMemo(
    () =>
      [...new Set([...relays.filter((r) => r.read).map((r) => r.url), ...userReadRelays])].slice(
        0,
        12,
      ),
    [relays, userReadRelays],
  )

  const [rawEvents, setRawEvents] = useState<Event[]>([])
  const [profileRelays, setProfileRelays] = useState<string[]>([])
  const [followingPubkeys, setFollowingPubkeys] = useState<string[]>([])
  const [followingLoaded, setFollowingLoaded] = useState(false)
  const [tab, setTab] = useState<ProfileTab>('notes')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [noMoreOlder, setNoMoreOlder] = useState(false)
  const [zapOpen, setZapOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [followModalTab, setFollowModalTab] = useState<'all' | 'mutuals' | null>(null)
  const [copiedNpub, setCopiedNpub] = useState(false)
  const [bannerFailed, setBannerFailed] = useState(false)
  const [lightboxState, setLightboxState] = useState<{
    media: MediaAttachment
    threadEventId?: string
  } | null>(null)
  const loadGenRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const npub = useMemo(() => {
    if (!hexPubkey) return ''
    try {
      return nip19.npubEncode(hexPubkey)
    } catch {
      return hexPubkey
    }
  }, [hexPubkey])

  const isMe = Boolean(myPubkey && hexPubkey && myPubkey.toLowerCase() === hexPubkey.toLowerCase())
  const isFollowing = Boolean(hexPubkey && follows.includes(hexPubkey.toLowerCase()))
  const isMuted = Boolean(
    hexPubkey &&
      (mutedPubkeys.includes(hexPubkey.toLowerCase()) ||
        privateMutedPubkeys.includes(hexPubkey.toLowerCase())),
  )
  const avatarUrl = sanitizePublicHttpsUrl(profile?.picture)
  const bannerUrl = sanitizePublicHttpsUrl(profile?.banner)
  const displayName = profile?.display_name || profile?.name || `${npub.slice(0, 14)}…`
  const profileEmojiMap = useMemo(
    () => buildEmojiMapFromRecord(profile?.emojis),
    [profile?.emojis],
  )
  const bioSegments = useMemo(
    () => (profile?.about ? parseBioSegments(profile.about) : []),
    [profile?.about],
  )

  useEffect(() => {
    if (bioSegments.length === 0) return
    const existingProfiles = useNostrStore.getState().profiles
    const missingMentions = [
      ...new Set(
        bioSegments
          .filter((seg): seg is Extract<typeof seg, { type: 'mention' }> => seg.type === 'mention')
          .map((seg) => seg.pubkey)
          .filter((pk) => !existingProfiles[pk]),
      ),
    ]
    if (missingMentions.length > 0) {
      void fetchProfiles(missingMentions)
    }
  }, [bioSegments, fetchProfiles])

  useEffect(() => {
    setBannerFailed(false)
  }, [bannerUrl])

  const loadProfileData = useCallback(
    async (isRefresh: boolean) => {
      if (!hexPubkey) return
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      const { signal } = controller
      const gen = ++loadGenRef.current

      if (isRefresh) {
        setRefreshing(true)
      } else {
        const cachedEvents = hydrateCachedProfileEvents(
          useNostrStore.getState().events,
          hexPubkey,
          isEventDeleted,
        )
        setLoading(true)
        setLoadingMore(false)
        setRefreshing(false)
        setZapOpen(false)
        setFollowModalTab(null)
        setNoMoreOlder(false)
        setTab('notes')
        setRawEvents(cachedEvents)
        setFollowingPubkeys([])
        setFollowingLoaded(false)
        void fetchProfiles([hexPubkey], { force: true })
      }

      try {
        const cachedRelayList = useNostrStore.getState().relayLists[hexPubkey]
        let fetchedRelayList: CachedRelayList | null = null

        if (isRefresh || !isRelayListFresh(cachedRelayList)) {
          const relayListEvents = await nostrPool.queryFast(
            readRelays,
            { kinds: [10002], authors: [hexPubkey], limit: 3 },
            { maxWaitMs: 1800, eoseGraceMs: 250, signal },
          )
          if (signal.aborted || loadGenRef.current !== gen) return
          const latestRelayEv = selectLatestReplaceableEvent(relayListEvents, hexPubkey, 10002)
          if (latestRelayEv) {
            fetchedRelayList = parseNip65RelayListEvent(latestRelayEv)
          }
        }

        const builtRelays = buildProfileQueryRelays(
          readRelays,
          cachedRelayList,
          fetchedRelayList,
        )
        const queryRelays = builtRelays.length > 0 ? builtRelays : readRelays
        const metaRelays = [...new Set([...readRelays, ...queryRelays])].slice(0, 12)
        setProfileRelays(queryRelays)

        const [evs, metaProfileEvs, contactEvs] = await Promise.all([
          nostrPool.queryFast(
            queryRelays,
            { kinds: [1, 6, 20, 21, 22], authors: [hexPubkey], limit: 100 },
            { maxWaitMs: 3500, eoseGraceMs: 350, signal },
          ),
          nostrPool.queryFast(
            metaRelays,
            { kinds: [0], authors: [hexPubkey], limit: 3 },
            { maxWaitMs: 2500, eoseGraceMs: 250, signal },
          ),
          nostrPool.queryFast(
            metaRelays,
            { kinds: [3], authors: [hexPubkey], limit: 3 },
            { maxWaitMs: 2500, eoseGraceMs: 250, signal },
          ),
        ])
        if (signal.aborted || loadGenRef.current !== gen) return

        const repostTargetAuthors = new Set<string>()
        const verifiedRepostTargets: Event[] = []
        for (const e of evs) {
          if (e.kind === 6 && e.content?.startsWith('{')) {
            try {
              const inner = JSON.parse(e.content) as Event
              if (inner?.pubkey && verifyEvent(inner)) {
                repostTargetAuthors.add(inner.pubkey.toLowerCase())
                verifiedRepostTargets.push(inner)
              }
            } catch {
              // ignore invalid JSON
            }
          }
        }

        const batchToIngest = [
          ...metaProfileEvs,
          ...evs,
          ...verifiedRepostTargets,
        ] as Event[]
        if (batchToIngest.length > 0) {
          ingestEventsBatch(batchToIngest)
        }
        if (repostTargetAuthors.size > 0) {
          void fetchProfiles([...repostTargetAuthors])
        }

        const latestContactList = selectLatestReplaceableEvent(contactEvs, hexPubkey, 3)
        if (latestContactList) {
          setFollowingPubkeys(extractFollowingPubkeys(latestContactList))
          setFollowingLoaded(true)
        }

        setRawEvents((prev) => {
          const map = new Map<string, Event>()
          for (const e of prev) {
            if (e.pubkey.toLowerCase() === hexPubkey) map.set(e.id, e)
          }
          for (const e of evs) {
            if (e.pubkey.toLowerCase() === hexPubkey) map.set(e.id, e as Event)
          }
          return [...map.values()].sort((a, b) => b.created_at - a.created_at)
        })

        // Background batch fetch reaction/zap/reply counts for top notes
        const topIds = evs.slice(0, 40).map((e) => e.id)
        if (topIds.length > 0) {
          void nostrPool
            .queryFast(
              queryRelays,
              { kinds: [1, 5, 6, 7, 1111, 9735], '#e': topIds, limit: 250 },
              { maxWaitMs: 3000, eoseGraceMs: 300, signal },
            )
            .then((meta) => {
              if (signal.aborted || loadGenRef.current !== gen) return
              if (meta.length > 0) ingestEventsBatch(meta as Event[])
            })
        }
      } finally {
        if (loadGenRef.current === gen) {
          setLoading(false)
          setRefreshing(false)
        }
      }
    },
    [hexPubkey, readRelays, ingestEventsBatch, fetchProfiles, isEventDeleted],
  )

  useEffect(() => {
    void loadProfileData(false)
    return () => {
      loadGenRef.current++
      abortRef.current?.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hexPubkey])

  const handleLoadOlder = async () => {
    if (loadingMore || rawEvents.length === 0 || !hexPubkey) return
    const oldest = rawEvents[rawEvents.length - 1]?.created_at
    if (!oldest) return
    const gen = loadGenRef.current
    const signal = abortRef.current?.signal
    setLoadingMore(true)
    try {
      const targetRelays = profileRelays.length > 0 ? profileRelays : readRelays
      const older = await nostrPool.queryFast(
        targetRelays,
        { kinds: [1, 6, 20, 21, 22], authors: [hexPubkey], until: oldest - 1, limit: 60 },
        { maxWaitMs: 3500, eoseGraceMs: 350, signal },
      )
      if (signal?.aborted || loadGenRef.current !== gen) return
      const existingIds = new Set(rawEvents.map((e) => e.id))
      const fresh = older.filter((e) => !existingIds.has(e.id)) as Event[]
      if (fresh.length === 0) {
        setNoMoreOlder(true)
        return
      }
      const repostAuthors = new Set<string>()
      const verifiedRepostTargets: Event[] = []
      for (const e of fresh) {
        if (e.kind === 6 && e.content?.startsWith('{')) {
          try {
            const inner = JSON.parse(e.content) as Event
            if (inner?.pubkey && verifyEvent(inner)) {
              repostAuthors.add(inner.pubkey.toLowerCase())
              verifiedRepostTargets.push(inner)
            }
          } catch {
            // ignore invalid JSON
          }
        }
      }
      ingestEventsBatch([...fresh, ...verifiedRepostTargets])
      if (repostAuthors.size > 0) void fetchProfiles([...repostAuthors])
      setRawEvents((prev) => [...prev, ...fresh].sort((a, b) => b.created_at - a.created_at))
    } finally {
      if (loadGenRef.current === gen) setLoadingMore(false)
    }
  }

  const effectiveFollowing = useMemo(
    () => (isMe ? follows.map((p) => p.toLowerCase()) : followingPubkeys),
    [isMe, follows, followingPubkeys],
  )

  const followOverlap = useMemo(
    () => computeFollowOverlap(effectiveFollowing, follows, myPubkey, hexPubkey),
    [effectiveFollowing, follows, myPubkey, hexPubkey],
  )

  const displayedFollowingCount =
    isMe || followingLoaded
      ? followOverlap.followingCount
      : (hoverStats?.followingCount ?? null)

  const displayedFollowsMe = isMe
    ? false
    : followingLoaded
      ? followOverlap.followsMe
      : Boolean(hoverStats?.followsMe)

  const topLevelNoteCount = useMemo(() => {
    let count = 0
    for (const ev of rawEvents) {
      if (isEventDeleted(ev)) continue
      if (ev.kind === 1 && !isTopLevelNote(ev)) continue
      count++
    }
    return count
  }, [rawEvents, deletedByAuthor, isEventDeleted])

  const displayItems = useMemo(() => {
    const out: Array<{ event: Event; repostedBy?: string }> = []
    const seen = new Set<string>()

    for (const ev of rawEvents) {
      if (isEventDeleted(ev)) continue
      let target: Event = ev
      let repostedBy: string | undefined

      if (ev.kind === 6) {
        const targetId = ev.tags.find((t) => t[0] === 'e' && t[1])?.[1]
        const inner = targetId ? eventsMap[targetId] : undefined
        if (!inner || isEventDeleted(inner)) continue
        target = inner
        repostedBy = ev.pubkey
      }

      const key = `${target.id}-${repostedBy || 'orig'}`
      if (seen.has(key)) continue

      if (tab === 'notes') {
        if (!repostedBy && target.kind === 1 && !isTopLevelNote(target)) continue
      } else if (tab === 'replies') {
        if (repostedBy || target.kind !== 1 || isTopLevelNote(target)) continue
      }

      seen.add(key)
      out.push({ event: target, repostedBy })
    }
    return out
  }, [rawEvents, tab, eventsMap, deletedByAuthor, isEventDeleted])

  const mediaTiles = useMemo(
    () => (tab === 'media' ? extractProfileMediaGridItems(displayItems) : []),
    [tab, displayItems],
  )

  const showDistinctHandle = Boolean(
    profile?.display_name &&
      profile?.name &&
      profile.display_name.trim().toLowerCase() !== profile.name.trim().toLowerCase(),
  )

  if (!hexPubkey) {
    return (
      <div className="p-8 text-center text-sm text-[#8c8a82]">
        Invalid Nostr public key.
      </div>
    )
  }

  const headerSubtitle = profile?.name
    ? `@${profile.name}`
    : `${topLevelNoteCount} ${topLevelNoteCount === 1 ? 'note' : 'notes'}`

  return (
    <div>
      <div className="sticky top-[calc(52px+env(safe-area-inset-top,0px))] md:top-0 z-20 bg-[#0e0e11]/90 backdrop-blur-md border-b border-[#20222c] px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => navigate(-1)}
            className="p-1.5 rounded-lg hover:bg-white/5 text-[#c2bfb7] cursor-pointer shrink-0"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-bold text-base truncate">
              <EmoteText text={displayName} emojiMap={profileEmojiMap} />
            </h1>
            <p className="text-xs text-[#8c8a82] truncate">{headerSubtitle}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadProfileData(true)}
          disabled={loading || refreshing}
          title="Refresh profile and latest notes"
          className="px-2.5 py-1.5 rounded-lg bg-[#161820] hover:bg-[#1e212d] border border-[#282b3a] text-xs text-[#c2bfb7] hover:text-white flex items-center gap-1.5 shrink-0 transition cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-[#e8590c]' : ''}`} />
          <span className="hidden sm:inline">{refreshing ? 'Refreshing…' : 'Refresh'}</span>
        </button>
      </div>

      {/* Banner */}
      <div className="aspect-[3/1] min-h-[144px] max-h-[240px] w-full bg-gradient-to-r from-[#24140d] via-[#1c1622] to-[#141720] relative z-[6] overflow-hidden">
        {bannerUrl && !bannerFailed && (
          <button
            type="button"
            onClick={() =>
              setLightboxState({
                media: {
                  url: bannerUrl,
                  kind: 'image',
                  alt: `${displayName} banner`,
                },
              })
            }
            className="absolute inset-0 w-full h-full cursor-pointer"
            title="View full banner"
            aria-label={`View ${displayName} banner`}
          >
            <img
              src={bannerUrl}
              alt={`${displayName} banner`}
              referrerPolicy="no-referrer"
              onError={() => setBannerFailed(true)}
              className="w-full h-full object-cover object-center"
            />
          </button>
        )}
      </div>

      {/* Profile details */}
      <div className="px-4 pb-4 border-b border-[#20222c]">
        <div className="flex items-end justify-between -mt-10 mb-3 relative z-10">
          <div className="p-1 rounded-full bg-[#0e0e11]">
            {avatarUrl ? (
              <button
                type="button"
                onClick={() =>
                  setLightboxState({
                    media: {
                      url: avatarUrl,
                      kind: 'image',
                      alt: `${displayName} avatar`,
                    },
                  })
                }
                className="block rounded-full cursor-pointer focus:outline-none focus:ring-2 focus:ring-[#e8590c]"
                title="View full avatar"
                aria-label={`View ${displayName} avatar`}
              >
                <Avatar src={profile?.picture} pubkey={hexPubkey} name={displayName} size="xl" disableHoverPreview />
              </button>
            ) : (
              <Avatar src={profile?.picture} pubkey={hexPubkey} name={displayName} size="xl" disableHoverPreview />
            )}
          </div>

          <div className="flex items-center gap-1.5 pt-12">
            {profile?.lud16 && (
              <button
                onClick={() => setZapOpen(true)}
                className="p-1.5 rounded-lg bg-[#181a22] border border-[#2a2d3a] hover:border-[#f59f00] text-[#f59f00] cursor-pointer"
                title={`Zap ${profile.lud16}`}
                aria-label={`Zap ${displayName}`}
              >
                <Zap className="w-3.5 h-3.5" />
              </button>
            )}
            {isMe ? (
              <button
                type="button"
                onClick={() => setEditOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-[#181a22] hover:bg-[#222533] border border-[#2d3042] hover:border-[#e8590c] text-xs font-semibold text-[#f4f1ea] flex items-center gap-1.5 transition cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-[#f59f00]" />
                <span>Edit Profile</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void toggleFollow(hexPubkey)}
                  title={isFollowing ? `Unfollow ${displayName}` : `Follow ${displayName}`}
                  aria-label={isFollowing ? `Unfollow ${displayName}` : `Follow ${displayName}`}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                    isFollowing
                      ? 'bg-[#1a1c26] hover:bg-amber-500/15 border-[#2d3042] hover:border-amber-500/45 text-[#d4d2cb] hover:text-amber-300'
                      : 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/35 hover:border-emerald-400 text-emerald-300'
                  }`}
                >
                  {isFollowing ? (
                    <>
                      <UserMinus className="w-3.5 h-3.5" />
                      <span>Following</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Follow</span>
                    </>
                  )}
                </button>
                <AddToListButton pubkey={hexPubkey} displayName={displayName} variant="compact" />
                <button
                  type="button"
                  onClick={() =>
                    void (isMuted
                      ? unblockPubkey(hexPubkey, displayName)
                      : blockPubkey(hexPubkey, displayName))
                  }
                  className={`p-1.5 rounded-lg border transition cursor-pointer ${
                    isMuted
                      ? 'bg-red-600/30 border-red-500/60 text-red-200 hover:bg-red-600/40'
                      : 'bg-red-500/10 border-red-500/25 text-red-400 hover:bg-red-500/25 hover:border-red-500/50 hover:text-red-300'
                  }`}
                  title={isMuted ? `Unblock ${displayName}` : `Block & mute ${displayName}`}
                  aria-label={isMuted ? `Unblock ${displayName}` : `Block ${displayName}`}
                >
                  <Ban className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <h2 className="text-xl font-bold">
            <EmoteText text={displayName} emojiMap={profileEmojiMap} />
          </h2>
          {showDistinctHandle && (
            <span className="text-sm text-[#8c8a82]">@{profile?.name}</span>
          )}
          {displayedFollowsMe && (
            <span className="px-1.5 py-0.5 rounded-md bg-[#1f2230] border border-[#2d3145] text-[10px] font-medium text-[#c7c4bc]">
              Follows you
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5 mt-1 flex-wrap">
          {profile?.nip05 && (
            <span className="text-xs text-[#f59f00]">{profile.nip05.replace(/^_@/, '')}</span>
          )}
          <button
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(npub)
                setCopiedNpub(true)
                if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
                copyTimerRef.current = setTimeout(() => {
                  copyTimerRef.current = null
                  setCopiedNpub(false)
                }, 1600)
              } catch {
                useNostrStore.getState().setToast('Clipboard permission unavailable')
              }
            }}
            className="text-xs font-mono text-[#8c8a82] hover:text-white flex items-center gap-1 cursor-pointer"
            title="Copy npub"
          >
            {npub.slice(0, 18)}…
            {copiedNpub ? (
              <Check className="w-3 h-3 text-emerald-400" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
          </button>
          {profile?.lud16 && (
            <button
              type="button"
              onClick={() => setZapOpen(true)}
              className="inline-flex items-center gap-1 text-xs text-[#f59f00] hover:underline cursor-pointer"
              title={`Zap ${profile.lud16}`}
            >
              <Zap className="w-3 h-3 shrink-0" />
              <span className="truncate max-w-[220px]">{profile.lud16}</span>
            </button>
          )}
        </div>

        <div className="mt-2">
          <WotBadge pubkey={hexPubkey} showFollowing />
        </div>

        {bioSegments.length > 0 && (
          <p className="mt-2.5 text-sm text-[#d4d2cb] whitespace-pre-wrap break-words leading-relaxed">
            {bioSegments.map((seg, i) => {
              if (seg.type === 'text') {
                return <EmoteText key={i} text={seg.text} emojiMap={profileEmojiMap} />
              }
              if (seg.type === 'link') {
                return (
                  <a
                    key={i}
                    href={seg.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[#ff8a3d] hover:underline break-all"
                  >
                    {seg.display}
                  </a>
                )
              }
              if (seg.type === 'hashtag') {
                return (
                  <Link
                    key={i}
                    to={`/search?q=${encodeURIComponent('#' + seg.tag)}`}
                    className="text-[#f59f00] hover:underline"
                  >
                    #{seg.tag}
                  </Link>
                )
              }
              if (seg.type === 'mention') {
                const mentioned = profiles[seg.pubkey]
                const mentionLabel =
                  mentioned?.display_name || mentioned?.name || `${seg.bech32.slice(0, 12)}…`
                return (
                  <Link
                    key={i}
                    to={`/p/${seg.pubkey}`}
                    className="text-[#ff8a3d] hover:underline font-medium"
                  >
                    @{mentionLabel}
                  </Link>
                )
              }
              if (seg.type === 'note') {
                return (
                  <Link
                    key={i}
                    to={`/e/${seg.eventId}`}
                    className="text-[#ff8a3d] hover:underline font-mono text-xs"
                  >
                    {seg.bech32.slice(0, 14)}…
                  </Link>
                )
              }
              return (
                <Link
                  key={i}
                  to={`/live/${seg.bech32}`}
                  className="text-[#ff8a3d] hover:underline"
                >
                  Live stream
                </Link>
              )
            })}
          </p>
        )}

        {(() => {
          const safeWebsite = sanitizePublicHttpsUrl(profile?.website)
          if (!safeWebsite) return null
          return (
            <a
              href={safeWebsite}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-1.5 text-xs text-[#38bdf8] hover:underline break-all"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              <span>{safeWebsite.replace(/^https?:\/\//i, '')}</span>
            </a>
          )
        })()}

        {/* Following & Mutuals stats */}
        <div className="mt-3 flex items-center gap-4 flex-wrap text-xs text-[#8c8a82]">
          <button
            type="button"
            disabled={effectiveFollowing.length === 0}
            onClick={() => setFollowModalTab('all')}
            className="inline-flex items-center gap-1 hover:text-white disabled:hover:text-[#8c8a82] transition cursor-pointer disabled:cursor-default"
          >
            <strong className="text-[#f4f1ea] tabular-nums">
              {displayedFollowingCount !== null ? displayedFollowingCount.toLocaleString() : '—'}
            </strong>
            <span>Following</span>
          </button>

          {!isMe && followOverlap.mutualPubkeys.length > 0 && (
            <button
              type="button"
              onClick={() => setFollowModalTab('mutuals')}
              className="inline-flex items-center gap-1 hover:text-white transition cursor-pointer"
            >
              <strong className="text-emerald-300 tabular-nums">
                {followOverlap.mutualPubkeys.length.toLocaleString()}
              </strong>
              <span>Mutuals</span>
            </button>
          )}
        </div>
      </div>

      {/* Profile Tabs: Notes / Replies / Media */}
      <div className="grid grid-cols-3 border-b border-[#20222c] text-sm font-medium bg-[#0e0e11]">
        {(
          [
            ['notes', 'Notes'],
            ['replies', 'Replies'],
            ['media', 'Media'],
          ] as [ProfileTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`py-3 border-b-2 transition cursor-pointer ${
              tab === id
                ? 'border-[#e8590c] text-white'
                : 'border-transparent text-[#8c8a82] hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {loading && displayItems.length === 0 ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[#e8590c]" />
        </div>
      ) : tab === 'media' ? (
        mediaTiles.length === 0 ? (
          <div className="py-12 text-center text-sm text-[#8c8a82]">
            No photos or videos found on this profile.
          </div>
        ) : (
          <>
            <div className="grid grid-cols-3 gap-1 sm:gap-1.5 p-1 sm:p-1.5">
              {mediaTiles.map((tile) => (
                <MediaGridTile
                  key={tile.key}
                  tile={tile}
                  onOpen={(t) =>
                    setLightboxState({
                      media: t.media,
                      threadEventId: t.event.id,
                    })
                  }
                />
              ))}
            </div>
            <div className="py-6 flex justify-center">
              {noMoreOlder ? (
                <span className="text-xs text-[#6f6d66]">No older notes found on these relays</span>
              ) : (
                <button
                  disabled={loadingMore}
                  onClick={() => void handleLoadOlder()}
                  className="px-5 py-2 rounded-xl bg-[#161820] hover:bg-[#1e212c] border border-[#2a2d3a] text-xs font-medium text-[#d4d2cb] disabled:opacity-50 flex items-center gap-2 transition cursor-pointer"
                >
                  {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#e8590c]" />}
                  {loadingMore ? 'Loading older notes…' : 'Load older notes'}
                </button>
              )}
            </div>
          </>
        )
      ) : displayItems.length === 0 ? (
        <div className="py-12 text-center text-sm text-[#8c8a82]">
          {tab === 'replies' ? 'No replies loaded.' : 'No public notes found.'}
        </div>
      ) : (
        <>
          {displayItems.map(({ event, repostedBy }) => (
            <NoteCard
              key={`${event.id}-${repostedBy || 'orig'}`}
              event={event}
              repostedByPubkey={repostedBy}
            />
          ))}
          <div className="py-6 flex justify-center">
            {noMoreOlder ? (
              <span className="text-xs text-[#6f6d66]">No older notes found on these relays</span>
            ) : (
              <button
                disabled={loadingMore}
                onClick={() => void handleLoadOlder()}
                className="px-5 py-2 rounded-xl bg-[#161820] hover:bg-[#1e212c] border border-[#2a2d3a] text-xs font-medium text-[#d4d2cb] disabled:opacity-50 flex items-center gap-2 transition cursor-pointer"
              >
                {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#e8590c]" />}
                {loadingMore ? 'Loading older notes…' : 'Load older notes'}
              </button>
            )}
          </div>
        </>
      )}

      <MediaLightbox
        media={lightboxState?.media ?? null}
        threadEventId={lightboxState?.threadEventId}
        onClose={() => setLightboxState(null)}
      />

      {zapOpen && profile?.lud16 && (
        <Suspense fallback={null}>
          <ZapModal
            recipientPubkey={hexPubkey}
            recipientName={displayName}
            lud16={profile.lud16}
            onClose={() => setZapOpen(false)}
          />
        </Suspense>
      )}
      {editOpen && isMe && hexPubkey && (
        <Suspense fallback={null}>
          <EditProfileModal
            pubkey={hexPubkey}
            onClose={() => setEditOpen(false)}
          />
        </Suspense>
      )}
      {followModalTab !== null && (
        <Suspense fallback={null}>
          <FollowingListModal
            displayName={displayName}
            followingPubkeys={effectiveFollowing}
            mutualPubkeys={followOverlap.mutualPubkeys}
            initialTab={followModalTab}
            isMe={isMe}
            onClose={() => setFollowModalTab(null)}
          />
        </Suspense>
      )}
    </div>
  )
}
