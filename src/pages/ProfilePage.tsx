import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import { verifyEvent, type Event } from 'nostr-tools/pure'
import {
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  Ban,
  Bookmark,
  Calendar,
  Check,
  Copy,
  ExternalLink,
  Film,
  Heart,
  ImageOff,
  Layers,
  Loader2,
  MessageCircle,
  MessageSquare,
  Music,
  Pencil,
  Pin,
  PinOff,
  Play,
  QrCode,
  Radio,
  RefreshCw,
  Repeat2,
  ShieldCheck,
  UserMinus,
  UserPlus,
  X,
  Zap,
} from 'lucide-react'
import { formatRelativeTime } from '../lib/format'
import { useT } from '../lib/i18n'
import { extractEventBlockHeight } from '../lib/blockClock'
import { nostrPool } from '../lib/nostr/pool'
import { type MediaAttachment } from '../lib/nostr/content'
import { isUserStatusActive } from '../lib/nostr/nip38'
import { encodeLiveNaddr, KIND_LIVE_CLIP, parseLiveClip, type LiveClipItem } from '../lib/nostr/nip53'
import { isRelayListFresh } from '../lib/nostr/outboxFetcher'
import { parseNip65RelayListEvent, type CachedRelayList } from '../lib/nostr/relayHealth'
import {
  buildProfileQueryRelays,
  buildProfileReactionEntries,
  buildProfileReceivedAndSentZaps,
  buildProfileRelayRows,
  buildUpdatedPinListEvent,
  chunkIds,
  collectProfileMetadataTargetIds,
  computeFollowOverlap,
  extractBookmarkNoteIds,
  extractFollowerPubkeys,
  extractFollowingPubkeys,
  extractPinnedNoteIds,
  extractProfileLikedEntries,
  extractProfileMediaGridItems,
  filterProfileNotesByQuery,
  findProfileLiveStreams,
  hydrateCachedProfileEvents,
  parseBioSegments,
  resolveProfileHexPubkey,
  selectLatestReplaceableEvent,
  type ProfileMediaTile,
  type ProfileReactionEntry,
  type ProfileZapActivityEntry,
} from '../lib/nostr/profileView'
import { extractScrupleAddressFromText } from '../lib/nostr/scruple'
import { isTopLevelNote } from '../lib/nostr/spamFilter'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import { buildEmojiMapFromRecord } from '../lib/emotes/nip30'
import { EmoteText } from '../components/emotes/EmoteText'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useLiveStore } from '../lib/store/useLiveStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useProfileHoverStore } from '../lib/store/useProfileHoverStore'
import { useProfileViewStore } from '../lib/store/useProfileViewStore'
import { useScrupleStore } from '../lib/store/useScrupleStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useStatusStore } from '../lib/store/useStatusStore'
import { AddToListButton } from '../components/AddToListButton'
import { Avatar } from '../components/Avatar'
import { GatedMedia } from '../components/GatedMedia'
import { MediaLightbox } from '../components/MediaLightbox'
import { Nip05Badge } from '../components/Nip05Badge'
import { ReactionEmote } from '../components/ReactionEmote'
import { WotBadge } from '../components/WotBadge'
import { NoteCard } from '../components/NoteCard'
import { ZapGoalCard } from '../components/ZapGoalCard'

const ZapModal = lazy(() =>
  import('../components/ZapModal').then((m) => ({ default: m.ZapModal })),
)
const ScrupleQrModal = lazy(() =>
  import('../components/ScrupleQrModal').then((m) => ({ default: m.ScrupleQrModal })),
)
const EditProfileModal = lazy(() =>
  import('../components/EditProfileModal').then((m) => ({ default: m.EditProfileModal })),
)
const FollowingListModal = lazy(() =>
  import('../components/FollowingListModal').then((m) => ({ default: m.FollowingListModal })),
)
const ProfileQrModal = lazy(() =>
  import('../components/ProfileQrModal').then((m) => ({ default: m.ProfileQrModal })),
)

type ProfileTab = 'notes' | 'feed' | 'replies' | 'media' | 'zaps' | 'streams' | 'likes' | 'bookmarks'

function stripReactionSnippet(raw: string): string {
  return raw
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/nostr:[0-9a-z]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function formatCounterpartyName(
  pk: string,
  profiles: ReturnType<typeof useNostrStore.getState>['profiles'],
): string {
  const p = profiles[pk]
  if (p?.display_name) return p.display_name
  if (p?.name) return p.name
  try {
    return `${nip19.npubEncode(pk).slice(0, 14)}…`
  } catch {
    return `${pk.slice(0, 12)}…`
  }
}

function ProfileZapColumn({
  direction,
  entries,
  totalSats,
  loadingMore,
  noMoreOlder,
  onLoadOlder,
  profiles,
}: {
  direction: 'received' | 'sent'
  entries: ProfileZapActivityEntry[]
  totalSats: number
  loadingMore: boolean
  noMoreOlder: boolean
  onLoadOlder: () => void
  profiles: ReturnType<typeof useNostrStore.getState>['profiles']
}) {
  const isReceived = direction === 'received'
  return (
    <div className="flex flex-col min-w-0">
      <div className="px-4 py-2.5 bg-fw-surface-0 border-b border-fw-outline-variant flex items-center justify-between gap-2 text-xs">
        <span
          className={`inline-flex items-center gap-1.5 font-semibold ${
            isReceived ? 'text-fw-success-text' : 'text-fw-accent-text'
          }`}
        >
          {isReceived ? (
            <ArrowDownLeft className="w-3.5 h-3.5" />
          ) : (
            <ArrowUpRight className="w-3.5 h-3.5" />
          )}
          <span>{isReceived ? 'Received' : 'Sent'}</span>
          <span className="text-[11px] font-normal text-fw-muted">({entries.length})</span>
        </span>
        <span
          className={`font-bold tabular-nums ${
            isReceived ? 'text-fw-success-text' : 'text-fw-accent-text'
          }`}
        >
          {totalSats.toLocaleString()} sats
        </span>
      </div>

      {entries.length === 0 ? (
        <div className="py-10 px-4 text-center text-xs text-fw-muted">
          No {direction} zaps loaded.
        </div>
      ) : (
        <div className="divide-y divide-fw-outline-variant">
          {entries.map((zap) => {
            const cp = profiles[zap.counterpartyPubkey]
            const cpName = formatCounterpartyName(zap.counterpartyPubkey, profiles)
            return (
              <div key={`${direction}-${zap.id}`} className="px-4 py-3 flex items-start gap-2.5 hover:bg-fw-surface-2/60">
                <Link to={`/p/${zap.counterpartyPubkey}`} className="shrink-0 mt-0.5">
                  <Avatar
                    src={cp?.picture}
                    pubkey={zap.counterpartyPubkey}
                    name={cpName}
                    size="sm"
                  />
                </Link>
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-[10px] text-fw-muted shrink-0">
                        {isReceived ? 'From' : 'To'}
                      </span>
                      <Link
                        to={`/p/${zap.counterpartyPubkey}`}
                        className="text-xs font-semibold text-fw-text hover:underline truncate"
                      >
                        <EmoteText
                          text={cpName}
                          emojiMap={buildEmojiMapFromRecord(cp?.emojis)}
                        />
                      </Link>
                      <span className="text-[11px] text-fw-muted shrink-0">
                        {formatRelativeTime(zap.createdAt)}
                      </span>
                      {zap.blockHeight != null && (
                        <>
                          <span className="text-[11px] text-fw-muted shrink-0" aria-hidden="true">·</span>
                          <span
                            className="text-[11px] font-mono tabular-nums text-fw-muted hover:text-fw-zap-text transition-colors shrink-0"
                            title={`Bitcoin block ${zap.blockHeight.toLocaleString()}`}
                          >
                            {zap.blockHeight.toLocaleString()}
                          </span>
                        </>
                      )}
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full border text-[11px] font-bold tabular-nums inline-flex items-center gap-1 shrink-0 ${
                        isReceived
                          ? 'bg-emerald-500/10 border-emerald-500/30 text-fw-success-text'
                          : 'bg-fw-zap/15 border-fw-zap/35 text-fw-zap-text'
                      }`}
                    >
                      <Zap className="w-3 h-3" />
                      {zap.sats.toLocaleString()}
                    </span>
                  </div>
                  {zap.comment && (
                    <p className="text-xs text-fw-text-secondary break-words">
                      <EmoteText
                        text={zap.comment}
                        emojiMap={buildEmojiMapFromRecord(cp?.emojis)}
                      />
                    </p>
                  )}
                  {zap.targetEventId && (
                    <Link
                      to={`/e/${zap.targetEventId}`}
                      className="inline-block text-[11px] text-fw-accent-text hover:underline"
                    >
                      View zapped note →
                    </Link>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      {entries.length > 0 && (
        <div className="py-4 flex justify-center border-t border-fw-outline-variant/60 mt-auto">
          {noMoreOlder ? (
            <span className="text-[11px] text-fw-muted">No older {direction} zaps</span>
          ) : (
            <button
              type="button"
              disabled={loadingMore}
              onClick={onLoadOlder}
              className="px-4 py-1.5 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-[11px] font-medium text-fw-text-secondary disabled:opacity-50 inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              {loadingMore && <Loader2 className="w-3 h-3 animate-spin text-fw-accent-text" />}
              {loadingMore ? `Loading older ${direction}…` : `Load older ${direction}`}
            </button>
          )}
        </div>
      )}
    </div>
  )
}

function MediaGridTile({
  tile,
  onOpen,
}: {
  tile: ProfileMediaTile
  onOpen: (tile: ProfileMediaTile) => void
}) {
  const [imgFailed, setImgFailed] = useState(false)

  return (
    <div className="relative aspect-square overflow-hidden bg-fw-surface-1 rounded-md border border-fw-outline-variant/60 group">
      <button
        type="button"
        onClick={() => onOpen(tile)}
        className="w-full h-full block text-left cursor-pointer focus:outline-none focus:ring-2 focus:ring-fw-primary"
        aria-label={tile.media.alt || `Open ${tile.media.kind}`}
      >
        <GatedMedia
          url={tile.media.kind === 'video' ? tile.media.poster || tile.media.url : tile.media.url}
          kind={tile.media.kind === 'video' ? 'video' : tile.media.kind === 'audio' ? 'audio' : 'image'}
          variant="tile"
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
              <div className="w-full h-full flex flex-col items-center justify-center gap-1 text-fw-muted">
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
            <div className="w-full h-full flex flex-col items-center justify-center gap-1.5 px-2 bg-gradient-to-br from-fw-surface-2 to-fw-surface-1 text-fw-text-secondary">
              <Music className="w-6 h-6 text-fw-accent-text" />
              <span className="text-[10px] text-center text-fw-muted truncate max-w-full">
                {tile.media.alt || 'Audio clip'}
              </span>
            </div>
          )}
        </GatedMedia>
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
  const t = useT()
  const { pubkey: rawId } = useParams<{ pubkey: string }>()
  const navigate = useNavigate()
  const myPubkey = useAuthStore((s) => s.pubkey)
  const signer = useAuthStore((s) => s.signer)

  const hexPubkey = useMemo(() => resolveProfileHexPubkey(rawId), [rawId])

  const liveStreams = useLiveStore((s) => s.liveStreams)
  const streamerFollowerCounts = useLiveStore((s) => s.streamerFollowerCounts)
  const fetchStreamerFollowerCounts = useLiveStore((s) => s.fetchStreamerFollowerCounts)
  const myBookmarks = useNostrStore((s) => s.bookmarks)

  const profile = useNostrStore((s) => (hexPubkey ? s.profiles[hexPubkey] : undefined))
  const profiles = useNostrStore((s) => s.profiles)
  const eventsMap = useNostrStore((s) => s.events)
  const follows = useNostrStore((s) => s.follows)
  const relayStatuses = useNostrStore((s) => s.relayStatuses)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const deletedByAuthor = useNostrStore((s) => s.deletedByAuthor)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const userWriteRelays = useNostrStore((s) => s.userWriteRelays)
  const ingestEventsBatch = useNostrStore((s) => s.ingestEventsBatch)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const profileStatusRecord = useStatusStore((s) =>
    hexPubkey ? s.statuses[hexPubkey.toLowerCase()] : undefined,
  )
  const scrupleFromStore = useScrupleStore((s) =>
    hexPubkey ? s.addressesByPubkey[hexPubkey.toLowerCase()] : undefined,
  )
  const profileScrupleAddress =
    scrupleFromStore || extractScrupleAddressFromText(profile?.about) || null

  useEffect(() => {
    if (hexPubkey) {
      useScrupleStore.getState().queueScrupleLookup(hexPubkey)
    }
  }, [hexPubkey])
  const statusPublishing = useStatusStore((s) => s.publishing)
  const publishStatus = useStatusStore((s) => s.publishStatus)
  const clearStatus = useStatusStore((s) => s.clearStatus)
  const toggleFollow = useNostrStore((s) => s.toggleFollow)
  const blockPubkey = useNostrStore((s) => s.blockPubkey)
  const unblockPubkey = useNostrStore((s) => s.unblockPubkey)
  const hoverStats = useProfileHoverStore((s) =>
    hexPubkey ? s.statsCache[hexPubkey] : undefined,
  )
  const setProfileContext = useProfileViewStore((s) => s.setProfileContext)
  const clearProfileContext = useProfileViewStore((s) => s.clearProfileContext)
  const setSearchQuery = useProfileViewStore((s) => s.setSearchQuery)
  const profileSearchQuery = useProfileViewStore((s) =>
    hexPubkey && s.activePubkey === hexPubkey ? s.searchQuery : '',
  )
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const relays = useSettingsStore((s) => s.relays)
  const getWriteRelays = useSettingsStore((s) => s.getWriteRelays)
  const readRelays = useMemo(
    () =>
      [...new Set([...relays.filter((r) => r.read).map((r) => r.url), ...userReadRelays])].slice(
        0,
        12,
      ),
    [relays, userReadRelays],
  )

  const [rawEvents, setRawEvents] = useState<Event[]>([])
  const [reactionEvents, setReactionEvents] = useState<Event[]>([])
  const [profileRelays, setProfileRelays] = useState<string[]>([])
  const [resolvedRelayList, setResolvedRelayList] = useState<CachedRelayList | null>(null)
  const [followingPubkeys, setFollowingPubkeys] = useState<string[]>([])
  const [followingLoaded, setFollowingLoaded] = useState(false)
  const [followerContactEvents, setFollowerContactEvents] = useState<Event[]>([])
  const [followersLoaded, setFollowersLoaded] = useState(false)
  const [followersLoading, setFollowersLoading] = useState(false)
  const [noMoreOlderFollowers, setNoMoreOlderFollowers] = useState(false)
  const [profileStreamEvents, setProfileStreamEvents] = useState<Event[]>([])
  const [profileClipEvents, setProfileClipEvents] = useState<Event[]>([])
  const [streamSubTab, setStreamSubTab] = useState<'all' | 'live' | 'upcoming' | 'vods' | 'clips'>('all')
  const [streamsLoaded, setStreamsLoaded] = useState(false)
  const [streamsLoading, setStreamsLoading] = useState(false)
  const [likesLoadingMore, setLikesLoadingMore] = useState(false)
  const [noMoreOlderLikes, setNoMoreOlderLikes] = useState(false)
  const [profileBookmarkIds, setProfileBookmarkIds] = useState<string[]>([])
  const [bookmarksLoaded, setBookmarksLoaded] = useState(false)
  const [bookmarksLoading, setBookmarksLoading] = useState(false)
  const [latestPinEvent, setLatestPinEvent] = useState<Event | null>(null)
  const [pinnedNoteIds, setPinnedNoteIds] = useState<string[]>([])
  const [pinBusyId, setPinBusyId] = useState<string | null>(null)
  const [receivedZapEvents, setReceivedZapEvents] = useState<Event[]>([])
  const [sentZapEvents, setSentZapEvents] = useState<Event[]>([])
  const [zapsLoaded, setZapsLoaded] = useState(false)
  const [zapsLoading, setZapsLoading] = useState(false)
  const [receivedZapsLoadingMore, setReceivedZapsLoadingMore] = useState(false)
  const [sentZapsLoadingMore, setSentZapsLoadingMore] = useState(false)
  const [noMoreOlderReceivedZaps, setNoMoreOlderReceivedZaps] = useState(false)
  const [noMoreOlderSentZaps, setNoMoreOlderSentZaps] = useState(false)
  const [copiedRelayUrl, setCopiedRelayUrl] = useState<string | null>(null)

  const [tab, setTab] = useState<ProfileTab>('notes')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [noMoreOlder, setNoMoreOlder] = useState(false)
  const [zapOpen, setZapOpen] = useState(false)
  const [scrupleQrOpen, setScrupleQrOpen] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const [qrOpen, setQrOpen] = useState(false)
  const [relaysModalOpen, setRelaysModalOpen] = useState(false)
  const [followModalTab, setFollowModalTab] = useState<'all' | 'followers' | 'mutuals' | null>(null)
  const [copiedNpub, setCopiedNpub] = useState(false)
  const [bannerFailed, setBannerFailed] = useState(false)
  const [statusEditorOpen, setStatusEditorOpen] = useState(false)
  const [statusDraft, setStatusDraft] = useState('')
  const [statusTtlMinutes, setStatusTtlMinutes] = useState<string>('240')
  const [lightboxState, setLightboxState] = useState<{
    media: MediaAttachment
    threadEventId?: string
  } | null>(null)

  const loadGenRef = useRef(0)
  const abortRef = useRef<AbortController | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const relayCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      if (relayCopyTimerRef.current) clearTimeout(relayCopyTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!relaysModalOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRelaysModalOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [relaysModalOpen])

  const npub = useMemo(() => {
    if (!hexPubkey) return ''
    try {
      return nip19.npubEncode(hexPubkey)
    } catch {
      return hexPubkey
    }
  }, [hexPubkey])

  const isMe = Boolean(myPubkey && hexPubkey && myPubkey.toLowerCase() === hexPubkey.toLowerCase())
  const canSignPins = Boolean(isMe && signer?.canSign)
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

  // Publish active profile state to contextual 3rd pane (ProfileSidebar)
  useEffect(() => {
    if (!hexPubkey) return
    setProfileContext(hexPubkey, rawEvents, profileRelays)
  }, [hexPubkey, rawEvents, profileRelays, setProfileContext])

  useEffect(() => {
    if (!hexPubkey) return
    return () => {
      clearProfileContext(hexPubkey)
    }
  }, [hexPubkey, clearProfileContext])

  const fetchNoteMetadataInChunks = useCallback(
    async (
      targetIds: readonly string[],
      relays: readonly string[],
      gen: number,
      signal?: AbortSignal,
    ) => {
      if (targetIds.length === 0 || relays.length === 0) return
      const chunks = chunkIds(targetIds, 12)
      for (let i = 0; i < chunks.length; i += 2) {
        if (signal?.aborted || loadGenRef.current !== gen) return
        const wave = chunks.slice(i, i + 2)
        const waveResults = await Promise.all(
          wave.map((chunk) =>
            nostrPool
              .queryFast(
                relays as string[],
                { kinds: [1, 5, 6, 7, 1111, 9735], '#e': chunk, limit: 250 },
                { maxWaitMs: 3200, eoseGraceMs: 300, signal },
              )
              .catch(() => [] as Event[]),
          ),
        )
        if (signal?.aborted || loadGenRef.current !== gen) return
        const batch = waveResults.flat() as Event[]
        if (batch.length > 0) ingestEventsBatch(batch)
      }
    },
    [ingestEventsBatch],
  )

  const loadProfileData = useCallback(
    async (isRefresh: boolean) => {
      if (!hexPubkey) return
      abortRef.current?.abort()
      const controller = new AbortController()
      abortRef.current = controller
      const { signal } = controller
      const gen = ++loadGenRef.current

      const cachedRelayList = useNostrStore.getState().relayLists[hexPubkey]

      if (isRefresh) {
        setRefreshing(true)
        setZapsLoaded(false)
        setBookmarksLoaded(false)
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
        setScrupleQrOpen(false)
        setQrOpen(false)
        setRelaysModalOpen(false)
        setFollowModalTab(null)
        setNoMoreOlder(false)
        setTab('notes')
        setRawEvents(cachedEvents)
        setReactionEvents([])
        setResolvedRelayList(cachedRelayList ?? null)
        setFollowingPubkeys([])
        setFollowingLoaded(false)
        setFollowerContactEvents([])
        setFollowersLoaded(false)
        setFollowersLoading(false)
        setNoMoreOlderFollowers(false)
        setProfileStreamEvents([])
        setProfileClipEvents([])
        setStreamSubTab('all')
        setStreamsLoaded(false)
        setStreamsLoading(false)
        setLikesLoadingMore(false)
        setNoMoreOlderLikes(false)
        setProfileBookmarkIds([])
        setBookmarksLoaded(false)
        setBookmarksLoading(false)
        setLatestPinEvent(null)
        setPinnedNoteIds([])
        setPinBusyId(null)
        setReceivedZapEvents([])
        setSentZapEvents([])
        setZapsLoaded(false)
        setZapsLoading(false)
        setReceivedZapsLoadingMore(false)
        setSentZapsLoadingMore(false)
        setNoMoreOlderReceivedZaps(false)
        setNoMoreOlderSentZaps(false)
        setStatusEditorOpen(false)
        void fetchProfiles([hexPubkey], { force: true })
      }
      void useStatusStore.getState().fetchStatusesForPubkeys([hexPubkey])

      try {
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
            if (
              fetchedRelayList &&
              (!cachedRelayList || fetchedRelayList.created_at >= cachedRelayList.created_at)
            ) {
              setResolvedRelayList(fetchedRelayList)
            }
          }
        }

        const chosenRelayList =
          fetchedRelayList &&
          (!cachedRelayList || fetchedRelayList.created_at >= cachedRelayList.created_at)
            ? fetchedRelayList
            : cachedRelayList
        const builtRelays = buildProfileQueryRelays(
          readRelays,
          cachedRelayList,
          fetchedRelayList,
        )
        const queryRelays = builtRelays.length > 0 ? builtRelays : readRelays
        const metaRelays = [
          ...new Set([...readRelays, ...(chosenRelayList?.read ?? []), ...queryRelays]),
        ].slice(0, 12)
        setProfileRelays(queryRelays)

        const [evs, metaProfileEvs, contactEvs, pinEvs, reactEvs] = await Promise.all([
          nostrPool.queryFast(
            queryRelays,
            { kinds: [1, 6, 20, 21, 22, 1068, 6969], authors: [hexPubkey], limit: 100 },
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
          nostrPool.queryFast(
            metaRelays,
            { kinds: [10001], authors: [hexPubkey], limit: 2 },
            { maxWaitMs: 2500, eoseGraceMs: 250, signal },
          ),
          nostrPool.queryFast(
            queryRelays,
            { kinds: [7], authors: [hexPubkey], limit: 40 },
            { maxWaitMs: 3000, eoseGraceMs: 300, signal },
          ),
        ])
        if (signal.aborted || loadGenRef.current !== gen) return
        setReactionEvents(reactEvs as Event[])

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

        // Batch-fetch target notes and author profiles for author's Feed reactions (kind: 7)
        const reactParsed = buildProfileReactionEntries(reactEvs as Event[], hexPubkey, 40)
        if (reactParsed.length > 0) {
          const storeEventsNow = useNostrStore.getState().events
          const storeProfilesNow = useNostrStore.getState().profiles
          const reactAuthors = [
            ...new Set(
              reactParsed
                .map((r) => r.targetPubkey)
                .filter((pk): pk is string => Boolean(pk) && !storeProfilesNow[pk!]),
            ),
          ]
          if (reactAuthors.length > 0) void fetchProfiles(reactAuthors)

          const missingReactTargets = [
            ...new Set(reactParsed.map((r) => r.targetEventId).filter((id) => !storeEventsNow[id])),
          ].slice(0, 30)
          if (missingReactTargets.length > 0) {
            void nostrPool
              .queryFast(
                queryRelays,
                {
                  kinds: [1, 20, 21, 22, 1068, 6969],
                  ids: missingReactTargets,
                  limit: missingReactTargets.length,
                },
                { maxWaitMs: 2800, eoseGraceMs: 250, signal },
              )
              .then((noteEvs) => {
                if (signal.aborted || loadGenRef.current !== gen || noteEvs.length === 0) return
                ingestEventsBatch(noteEvs as Event[])
                const missingTargetAuthors = [
                  ...new Set(
                    (noteEvs as Event[])
                      .map((n) => n.pubkey.toLowerCase())
                      .filter((pk) => !useNostrStore.getState().profiles[pk]),
                  ),
                ]
                if (missingTargetAuthors.length > 0) void fetchProfiles(missingTargetAuthors)
              })
          }
        }

        const latestContactList = selectLatestReplaceableEvent(contactEvs, hexPubkey, 3)
        if (latestContactList) {
          setFollowingPubkeys(extractFollowingPubkeys(latestContactList))
          setFollowingLoaded(true)
        }

        const latestPinEv = selectLatestReplaceableEvent(pinEvs, hexPubkey, 10001)
        setLatestPinEvent(latestPinEv)
        const nextPinIds = extractPinnedNoteIds(latestPinEv)
        setPinnedNoteIds(nextPinIds)

        if (nextPinIds.length > 0) {
          const storeEvents = useNostrStore.getState().events
          const missingPinIds = nextPinIds.filter(
            (id) => !storeEvents[id] && !evs.some((e) => e.id === id),
          )
          if (missingPinIds.length > 0) {
            void nostrPool
              .queryFast(
                queryRelays,
                {
                  kinds: [1, 20, 21, 22, 1068, 6969],
                  ids: missingPinIds,
                  limit: missingPinIds.length,
                },
                { maxWaitMs: 2500, eoseGraceMs: 250, signal },
              )
              .then((pinNotes) => {
                if (signal.aborted || loadGenRef.current !== gen || pinNotes.length === 0) return
                ingestEventsBatch(pinNotes as Event[])
                const fetchedIds = pinNotes.map((p) => p.id)
                void nostrPool
                  .queryFast(
                    queryRelays,
                    { kinds: [1, 5, 6, 7, 1111, 9735], '#e': fetchedIds, limit: 120 },
                    { maxWaitMs: 2500, eoseGraceMs: 250, signal },
                  )
                  .then((pinMeta) => {
                    if (signal.aborted || loadGenRef.current !== gen || pinMeta.length === 0) {
                      return
                    }
                    ingestEventsBatch(pinMeta as Event[])
                  })
              })
          }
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

        // Background chunked metadata fetch across read/inbox relays so reactions, replies, reposts & zaps aren't starved past ~10 notes
        const metadataTargetIds = collectProfileMetadataTargetIds(
          evs as Event[],
          verifiedRepostTargets,
          120,
        )
        void fetchNoteMetadataInChunks(metadataTargetIds, metaRelays, gen, signal)

        // Background fetch NIP-53 kind-30311 streams & kind-1313 clips (hosted or co-streamed)
        setStreamsLoading(true)
        void Promise.all([
          nostrPool.queryFast(
            metaRelays,
            { kinds: [30311], authors: [hexPubkey], limit: 15 },
            { maxWaitMs: 2800, eoseGraceMs: 250, signal },
          ),
          nostrPool.queryFast(
            metaRelays,
            { kinds: [30311], '#p': [hexPubkey], limit: 15 },
            { maxWaitMs: 2800, eoseGraceMs: 250, signal },
          ),
          nostrPool.queryFast(
            metaRelays,
            { kinds: [KIND_LIVE_CLIP], authors: [hexPubkey], limit: 25 },
            { maxWaitMs: 2800, eoseGraceMs: 250, signal },
          ),
          nostrPool.queryFast(
            metaRelays,
            { kinds: [KIND_LIVE_CLIP], '#p': [hexPubkey], limit: 20 },
            { maxWaitMs: 2800, eoseGraceMs: 250, signal },
          ),
        ])
          .then(([byHost, byMention, clipsByAuthor, clipsByMention]) => {
            if (signal.aborted || loadGenRef.current !== gen) return
            const seen = new Set<string>()
            const combined: Event[] = []
            for (const ev of [...byHost, ...byMention]) {
              if (!ev || seen.has(ev.id)) continue
              seen.add(ev.id)
              combined.push(ev as Event)
            }
            const seenClips = new Set<string>()
            const combinedClips: Event[] = []
            for (const ev of [...clipsByAuthor, ...clipsByMention]) {
              if (!ev || seenClips.has(ev.id)) continue
              seenClips.add(ev.id)
              combinedClips.push(ev as Event)
            }
            setProfileStreamEvents(combined)
            setProfileClipEvents(combinedClips)
            setStreamsLoaded(true)
          })
          .finally(() => {
            if (loadGenRef.current === gen) setStreamsLoading(false)
          })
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

  useEffect(() => {
    if (!hexPubkey) return
    void fetchStreamerFollowerCounts([hexPubkey])
  }, [hexPubkey, fetchStreamerFollowerCounts])

  const loadProfileFollowers = useCallback(
    async (loadOlder = false) => {
      if (!hexPubkey || followersLoading) return
      const targetRelays = [
        ...new Set([...readRelays, ...(resolvedRelayList?.read ?? []), ...profileRelays]),
      ].slice(0, 12)
      if (targetRelays.length === 0) {
        setFollowersLoaded(true)
        setNoMoreOlderFollowers(true)
        return
      }

      const gen = loadGenRef.current
      const signal = abortRef.current?.signal
      let untilFilter: { until: number } | undefined
      if (loadOlder && followerContactEvents.length > 0) {
        const oldest = followerContactEvents.reduce(
          (min, ev) => Math.min(min, ev.created_at),
          Infinity,
        )
        if (!Number.isFinite(oldest) || oldest <= 1) {
          setNoMoreOlderFollowers(true)
          return
        }
        untilFilter = { until: oldest - 1 }
      }

      setFollowersLoading(true)
      try {
        const evs = await nostrPool.queryFast(
          targetRelays,
          { kinds: [3], '#p': [hexPubkey], limit: 250, ...(untilFilter ?? {}) },
          { maxWaitMs: 4000, eoseGraceMs: 350, signal },
        )
        if (signal?.aborted || loadGenRef.current !== gen) return

        const existingIds = new Set(followerContactEvents.map((e) => e.id))
        const fresh = (evs as Event[]).filter((e) => e && !existingIds.has(e.id))
        if (fresh.length === 0 && loadOlder) {
          setNoMoreOlderFollowers(true)
        } else if (fresh.length > 0) {
          const merged = [...followerContactEvents, ...fresh]
          setFollowerContactEvents(merged)
          const existingProfiles = useNostrStore.getState().profiles
          const extracted = extractFollowerPubkeys(merged, hexPubkey)
          const missingProfiles = extracted.filter((pk) => !existingProfiles[pk]).slice(0, 40)
          if (missingProfiles.length > 0) void fetchProfiles(missingProfiles)
          if (evs.length < 25) setNoMoreOlderFollowers(true)
        } else if (!loadOlder) {
          setNoMoreOlderFollowers(true)
        }
        setFollowersLoaded(true)
      } finally {
        if (loadGenRef.current === gen) setFollowersLoading(false)
      }
    },
    [
      hexPubkey,
      followersLoading,
      followerContactEvents,
      readRelays,
      resolvedRelayList,
      profileRelays,
      fetchProfiles,
    ],
  )

  // Lazy-load received (#p) and sent (#P) zaps (kind: 9735) only when the Zaps tab is opened
  useEffect(() => {
    if (tab !== 'zaps' || !hexPubkey || zapsLoaded) return
    const gen = loadGenRef.current
    const signal = abortRef.current?.signal
    const targetRelays = [
      ...new Set([...readRelays, ...(resolvedRelayList?.read ?? []), ...profileRelays]),
    ].slice(0, 12)
    if (targetRelays.length === 0) {
      setZapsLoaded(true)
      return
    }

    let active = true
    setZapsLoading(true)
    void Promise.all([
      nostrPool.queryFast(
        targetRelays,
        { kinds: [9735], '#p': [hexPubkey], limit: 40 },
        { maxWaitMs: 3500, eoseGraceMs: 350, signal },
      ),
      nostrPool.queryFast(
        targetRelays,
        { kinds: [9735], '#P': [hexPubkey], limit: 40 },
        { maxWaitMs: 3500, eoseGraceMs: 350, signal },
      ),
    ])
      .then(([recd, sent]) => {
        if (!active || signal?.aborted || loadGenRef.current !== gen) return
        setReceivedZapEvents(recd as Event[])
        setSentZapEvents(sent as Event[])
        setZapsLoaded(true)
        setNoMoreOlderReceivedZaps(recd.length === 0)
        setNoMoreOlderSentZaps(sent.length === 0)

        const parsed = buildProfileReceivedAndSentZaps(
          recd as Event[],
          sent as Event[],
          hexPubkey,
        )
        const existingProfiles = useNostrStore.getState().profiles
        const missingCounterparties = [
          ...new Set(
            [...parsed.received, ...parsed.sent]
              .map((e) => e.counterpartyPubkey)
              .filter((pk) => !existingProfiles[pk]),
          ),
        ]
        if (missingCounterparties.length > 0) void fetchProfiles(missingCounterparties)
      })
      .finally(() => {
        if (active && loadGenRef.current === gen) setZapsLoading(false)
      })

    return () => {
      active = false
    }
  }, [tab, hexPubkey, zapsLoaded, readRelays, resolvedRelayList, profileRelays, fetchProfiles])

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
        { kinds: [1, 6, 20, 21, 22, 1068, 6969], authors: [hexPubkey], until: oldest - 1, limit: 60 },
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
      const olderMetaRelays = [
        ...new Set([...readRelays, ...(resolvedRelayList?.read ?? []), ...targetRelays]),
      ].slice(0, 12)
      const olderTargetIds = collectProfileMetadataTargetIds(fresh, verifiedRepostTargets, 80)
      void fetchNoteMetadataInChunks(olderTargetIds, olderMetaRelays, gen, signal)
      setRawEvents((prev) => [...prev, ...fresh].sort((a, b) => b.created_at - a.created_at))
    } finally {
      if (loadGenRef.current === gen) setLoadingMore(false)
    }
  }

  const handleLoadOlderZaps = async (direction: 'received' | 'sent') => {
    if (!hexPubkey) return
    const isReceived = direction === 'received'
    const currentList = isReceived ? receivedZapEvents : sentZapEvents
    const isBusy = isReceived ? receivedZapsLoadingMore : sentZapsLoadingMore
    if (isBusy || currentList.length === 0) return
    const oldest = currentList.reduce((min, ev) => Math.min(min, ev.created_at), Infinity)
    if (!Number.isFinite(oldest) || oldest <= 1) return

    const gen = loadGenRef.current
    const signal = abortRef.current?.signal
    if (isReceived) setReceivedZapsLoadingMore(true)
    else setSentZapsLoadingMore(true)

    try {
      const targetRelays = [
        ...new Set([...readRelays, ...(resolvedRelayList?.read ?? []), ...profileRelays]),
      ].slice(0, 12)
      const filter = isReceived
        ? { kinds: [9735], '#p': [hexPubkey], until: oldest - 1, limit: 40 }
        : { kinds: [9735], '#P': [hexPubkey], until: oldest - 1, limit: 40 }
      const older = await nostrPool.queryFast(targetRelays, filter, {
        maxWaitMs: 3500,
        eoseGraceMs: 350,
        signal,
      })
      if (signal?.aborted || loadGenRef.current !== gen) return

      const existingIds = new Set(currentList.map((e) => e.id))
      const fresh = older.filter((e) => !existingIds.has(e.id)) as Event[]
      if (fresh.length === 0) {
        if (isReceived) setNoMoreOlderReceivedZaps(true)
        else setNoMoreOlderSentZaps(true)
        return
      }

      const merged = [...currentList, ...fresh].sort((a, b) => b.created_at - a.created_at)
      if (isReceived) setReceivedZapEvents(merged)
      else setSentZapEvents(merged)

      const parsed = buildProfileReceivedAndSentZaps(
        isReceived ? fresh : [],
        isReceived ? [] : fresh,
        hexPubkey,
      )
      const existingProfiles = useNostrStore.getState().profiles
      const newEntries = isReceived ? parsed.received : parsed.sent
      const missingCounterparties = [
        ...new Set(newEntries.map((e) => e.counterpartyPubkey).filter((pk) => !existingProfiles[pk])),
      ]
      if (missingCounterparties.length > 0) void fetchProfiles(missingCounterparties)
    } finally {
      if (loadGenRef.current === gen) {
        if (isReceived) setReceivedZapsLoadingMore(false)
        else setSentZapsLoadingMore(false)
      }
    }
  }

  const handleTogglePin = async (eventId: string, pin: boolean) => {
    if (!canSignPins || !signer || pinBusyId) return
    setPinBusyId(eventId)
    try {
      const unsigned = buildUpdatedPinListEvent(latestPinEvent, eventId, pin)
      const signed = await signer.signEvent(unsigned)
      if (!verifyEvent(signed)) {
        throw new Error('Signed pin list event failed verification')
      }
      const publishRelays = [
        ...new Set([...getWriteRelays(), ...userWriteRelays, ...profileRelays]),
      ].slice(0, 10)
      if (publishRelays.length === 0) {
        throw new Error('No write relays configured')
      }
      const results = await nostrPool.publish(publishRelays, signed)
      const okCount = results.filter((r) => r.ok).length
      if (okCount === 0) {
        throw new Error('Relays did not accept the pinned notes update')
      }
      setLatestPinEvent(signed)
      setPinnedNoteIds(extractPinnedNoteIds(signed))
      useNostrStore.getState().setToast(pin ? 'Note pinned to profile' : 'Note unpinned')
    } catch (err) {
      useNostrStore
        .getState()
        .setToast(err instanceof Error ? err.message : 'Failed to update pinned notes')
    } finally {
      setPinBusyId(null)
    }
  }

  const copyRelayUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopiedRelayUrl(url)
      if (relayCopyTimerRef.current) clearTimeout(relayCopyTimerRef.current)
      relayCopyTimerRef.current = setTimeout(() => {
        relayCopyTimerRef.current = null
        setCopiedRelayUrl(null)
      }, 1600)
    } catch {
      useNostrStore.getState().setToast('Clipboard permission unavailable')
    }
  }

  const followerPubkeys = useMemo(
    () => (hexPubkey ? extractFollowerPubkeys(followerContactEvents, hexPubkey) : []),
    [followerContactEvents, hexPubkey],
  )

  const nip45FollowerCount = hexPubkey ? (streamerFollowerCounts[hexPubkey] ?? null) : null
  const displayedFollowerCount = followersLoaded
    ? Math.max(followerPubkeys.length, nip45FollowerCount ?? 0)
    : nip45FollowerCount

  const { activeLive, streams: profileStreams } = useMemo(
    () =>
      hexPubkey
        ? findProfileLiveStreams(liveStreams, profileStreamEvents, hexPubkey)
        : { activeLive: null, streams: [] },
    [liveStreams, profileStreamEvents, hexPubkey],
  )

  const profileClips = useMemo(() => {
    const out: LiveClipItem[] = []
    const seen = new Set<string>()
    for (const ev of profileClipEvents) {
      if (seen.has(ev.id)) continue
      const parsed = parseLiveClip(ev)
      if (!parsed) continue
      seen.add(ev.id)
      out.push(parsed)
    }
    return out.sort((a, b) => b.createdAt - a.createdAt)
  }, [profileClipEvents])

  const streamBuckets = useMemo(() => {
    const nowSec = Math.floor(Date.now() / 1000)
    const live: typeof profileStreams = []
    const upcoming: typeof profileStreams = []
    const vods: typeof profileStreams = []
    for (const act of profileStreams) {
      const expired = Boolean(act.ends && act.ends > 0 && act.ends <= nowSec)
      const isLiveNow = act.status === 'live' && !expired
      if (isLiveNow) {
        live.push(act)
      } else if (act.status === 'planned') {
        upcoming.push(act)
      }
      if (!isLiveNow && act.recordingUrl) {
        vods.push(act)
      }
    }
    upcoming.sort((a, b) => (a.starts ?? a.createdAt) - (b.starts ?? b.createdAt))
    return { live, upcoming, vods }
  }, [profileStreams])

  const likedEntries = useMemo(
    () => (hexPubkey ? extractProfileLikedEntries(reactionEvents, hexPubkey, 120) : []),
    [reactionEvents, hexPubkey],
  )

  useEffect(() => {
    if (tab !== 'likes' || !hexPubkey || likedEntries.length === 0) return
    const gen = loadGenRef.current
    const signal = abortRef.current?.signal
    const storeEventsNow = useNostrStore.getState().events
    const storeProfilesNow = useNostrStore.getState().profiles

    const missingAuthors = [
      ...new Set(
        likedEntries
          .map((e) => e.targetPubkey)
          .filter((pk): pk is string => Boolean(pk) && !storeProfilesNow[pk!]),
      ),
    ]
    if (missingAuthors.length > 0) void fetchProfiles(missingAuthors)

    const missingIds = [
      ...new Set(likedEntries.map((e) => e.targetEventId).filter((id) => !storeEventsNow[id])),
    ].slice(0, 40)
    if (missingIds.length === 0) return

    const targetRelays = [
      ...new Set([...readRelays, ...(resolvedRelayList?.read ?? []), ...profileRelays]),
    ].slice(0, 12)
    if (targetRelays.length === 0) return

    void nostrPool
      .queryFast(
        targetRelays,
        { kinds: [1, 20, 21, 22, 1068, 6969], ids: missingIds, limit: missingIds.length },
        { maxWaitMs: 3200, eoseGraceMs: 300, signal },
      )
      .then((evs) => {
        if (signal?.aborted || loadGenRef.current !== gen || evs.length === 0) return
        ingestEventsBatch(evs as Event[])
        const nowProfiles = useNostrStore.getState().profiles
        const missingTargetAuthors = [
          ...new Set(
            (evs as Event[])
              .map((ev) => ev.pubkey.toLowerCase())
              .filter((pk) => !nowProfiles[pk]),
          ),
        ]
        if (missingTargetAuthors.length > 0) void fetchProfiles(missingTargetAuthors)
      })
  }, [tab, hexPubkey, likedEntries, readRelays, resolvedRelayList, profileRelays, ingestEventsBatch, fetchProfiles])

  useEffect(() => {
    if (tab !== 'bookmarks' || !hexPubkey || bookmarksLoaded) return
    const gen = loadGenRef.current
    const signal = abortRef.current?.signal
    const targetRelays = [
      ...new Set([...readRelays, ...(resolvedRelayList?.read ?? []), ...profileRelays]),
    ].slice(0, 12)

    let active = true
    const loadBookmarks = async () => {
      setBookmarksLoading(true)
      try {
        let ids: string[] = []
        if (isMe && myBookmarks.length > 0) {
          ids = myBookmarks.map((id) => id.toLowerCase())
        } else if (targetRelays.length > 0) {
          const evs = await nostrPool.queryFast(
            targetRelays,
            { kinds: [10003], authors: [hexPubkey], limit: 3 },
            { maxWaitMs: 3200, eoseGraceMs: 300, signal },
          )
          if (!active || signal?.aborted || loadGenRef.current !== gen) return
          const latest = selectLatestReplaceableEvent(evs as Event[], hexPubkey, 10003)
          ids = extractBookmarkNoteIds(latest)
          if (isMe && ids.length === 0 && myBookmarks.length > 0) {
            ids = myBookmarks.map((id) => id.toLowerCase())
          }
        }
        if (!active || signal?.aborted || loadGenRef.current !== gen) return
        setProfileBookmarkIds(ids)
        setBookmarksLoaded(true)

        const storeEventsNow = useNostrStore.getState().events
        const missingIds = ids.filter((id) => !storeEventsNow[id]).slice(0, 60)
        if (missingIds.length > 0 && targetRelays.length > 0) {
          const noteEvs = await nostrPool.queryFast(
            targetRelays,
            { kinds: [1, 20, 21, 22, 1068, 6969], ids: missingIds, limit: missingIds.length },
            { maxWaitMs: 3500, eoseGraceMs: 300, signal },
          )
          if (!active || signal?.aborted || loadGenRef.current !== gen) return
          if (noteEvs.length > 0) {
            ingestEventsBatch(noteEvs as Event[])
            const nowProfiles = useNostrStore.getState().profiles
            const missingAuthors = [
              ...new Set(
                (noteEvs as Event[])
                  .map((ev) => ev.pubkey.toLowerCase())
                  .filter((pk) => !nowProfiles[pk]),
              ),
            ]
            if (missingAuthors.length > 0) void fetchProfiles(missingAuthors)
          }
        }
      } finally {
        if (active && loadGenRef.current === gen) setBookmarksLoading(false)
      }
    }

    void loadBookmarks()
    return () => {
      active = false
    }
  }, [
    tab,
    hexPubkey,
    bookmarksLoaded,
    isMe,
    myBookmarks,
    readRelays,
    resolvedRelayList,
    profileRelays,
    ingestEventsBatch,
    fetchProfiles,
  ])

  const handleLoadOlderLikes = async () => {
    if (!hexPubkey || likesLoadingMore) return
    const oldest = reactionEvents.reduce((min, ev) => Math.min(min, ev.created_at), Infinity)
    if (!Number.isFinite(oldest) || oldest <= 1) {
      setNoMoreOlderLikes(true)
      return
    }
    const gen = loadGenRef.current
    const signal = abortRef.current?.signal
    setLikesLoadingMore(true)
    try {
      const targetRelays = [
        ...new Set([...readRelays, ...(resolvedRelayList?.read ?? []), ...profileRelays]),
      ].slice(0, 12)
      const older = await nostrPool.queryFast(
        targetRelays,
        { kinds: [7], authors: [hexPubkey], until: oldest - 1, limit: 60 },
        { maxWaitMs: 3500, eoseGraceMs: 300, signal },
      )
      if (signal?.aborted || loadGenRef.current !== gen) return
      const existingIds = new Set(reactionEvents.map((e) => e.id))
      const fresh = (older as Event[]).filter((e) => e && !existingIds.has(e.id))
      if (fresh.length === 0) {
        setNoMoreOlderLikes(true)
        return
      }
      setReactionEvents((prev) =>
        [...prev, ...fresh].sort((a, b) => b.created_at - a.created_at),
      )
    } finally {
      if (loadGenRef.current === gen) setLikesLoadingMore(false)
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

  const pinnedEvents = useMemo(() => {
    if (pinnedNoteIds.length === 0) return []
    const rawById = new Map<string, Event>()
    for (const ev of rawEvents) rawById.set(ev.id, ev)

    const out: Event[] = []
    for (const id of pinnedNoteIds) {
      const ev = eventsMap[id] ?? rawById.get(id)
      if (!ev || isEventDeleted(ev)) continue
      if (ev.pubkey.toLowerCase() !== hexPubkey) continue
      out.push(ev)
    }
    return out
  }, [pinnedNoteIds, eventsMap, rawEvents, hexPubkey, deletedByAuthor, isEventDeleted])

  const pinnedIdSet = useMemo(() => new Set(pinnedEvents.map((e) => e.id)), [pinnedEvents])

  const visiblePinnedEvents = useMemo(() => {
    if (!profileSearchQuery.trim()) return pinnedEvents
    return filterProfileNotesByQuery(pinnedEvents, profileSearchQuery)
  }, [pinnedEvents, profileSearchQuery])

  const baseDisplayItems = useMemo(() => {
    const out: Array<{ event: Event; repostedBy?: string; repostBlockHeight?: number | null; sortAt: number }> = []
    const seen = new Set<string>()

    for (const ev of rawEvents) {
      if (isEventDeleted(ev)) continue
      let target: Event = ev
      let repostedBy: string | undefined
      let repostBlockHeight: number | null | undefined

      if (ev.kind === 6) {
        const targetId = ev.tags.find((t) => t[0] === 'e' && t[1])?.[1]
        const inner = targetId ? eventsMap[targetId] : undefined
        if (!inner || isEventDeleted(inner)) continue
        target = inner
        repostedBy = ev.pubkey
        repostBlockHeight = extractEventBlockHeight(ev)
      }

      const key = `${target.id}-${repostedBy || 'orig'}`
      if (seen.has(key)) continue

      if (tab === 'feed') {
        if (!repostedBy && pinnedIdSet.has(target.id)) continue
      } else if (tab === 'notes') {
        if (!repostedBy) {
          if (target.kind === 1 && !isTopLevelNote(target)) continue
          if (pinnedIdSet.has(target.id)) continue
        }
      } else if (tab === 'replies') {
        if (repostedBy || target.kind !== 1 || isTopLevelNote(target)) continue
      }

      seen.add(key)
      out.push({ event: target, repostedBy, repostBlockHeight, sortAt: ev.created_at })
    }
    return out
  }, [rawEvents, tab, eventsMap, deletedByAuthor, isEventDeleted, pinnedIdSet])

  const displayItems = useMemo(() => {
    if (!profileSearchQuery.trim()) return baseDisplayItems
    const matchIds = new Set(
      filterProfileNotesByQuery(
        baseDisplayItems.map((item) => item.event),
        profileSearchQuery,
      ).map((e) => e.id),
    )
    return baseDisplayItems.filter((item) => matchIds.has(item.event.id))
  }, [baseDisplayItems, profileSearchQuery])

  const profileReactions = useMemo(
    () => (tab === 'feed' && hexPubkey ? buildProfileReactionEntries(reactionEvents, hexPubkey, 40) : []),
    [tab, reactionEvents, hexPubkey],
  )

  const feedTimelineItems = useMemo(() => {
    if (tab !== 'feed') return []
    const items: Array<
      | { kind: 'note'; sortAt: number; event: Event; repostedBy?: string; repostBlockHeight?: number | null }
      | { kind: 'reaction'; sortAt: number; reaction: ProfileReactionEntry }
    > = displayItems.map((item) => ({
      kind: 'note' as const,
      sortAt: item.sortAt,
      event: item.event,
      repostedBy: item.repostedBy,
      repostBlockHeight: item.repostBlockHeight,
    }))

    const terms = profileSearchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)

    for (const r of profileReactions) {
      if (terms.length > 0) {
        const targetNote = eventsMap[r.targetEventId]
        const targetPk = targetNote?.pubkey.toLowerCase() ?? r.targetPubkey
        const targetAuthor = targetPk ? formatCounterpartyName(targetPk, profiles) : ''
        const haystack = `${r.emoji} ${targetAuthor} ${targetNote?.content || ''}`.toLowerCase()
        if (!terms.every((t) => haystack.includes(t))) continue
      }
      items.push({ kind: 'reaction', sortAt: r.createdAt, reaction: r })
    }

    items.sort((a, b) => b.sortAt - a.sortAt)
    return items
  }, [tab, displayItems, profileReactions, profileSearchQuery, eventsMap, profiles])

  const mediaTiles = useMemo(
    () => (tab === 'media' ? extractProfileMediaGridItems(displayItems) : []),
    [tab, displayItems],
  )

  const zapColumns = useMemo(
    () =>
      tab === 'zaps' && hexPubkey
        ? buildProfileReceivedAndSentZaps(receivedZapEvents, sentZapEvents, hexPubkey)
        : { received: [], sent: [], receivedSats: 0, sentSats: 0 },
    [tab, receivedZapEvents, sentZapEvents, hexPubkey],
  )

  const relayRows = useMemo(() => buildProfileRelayRows(resolvedRelayList), [resolvedRelayList])

  const qrWriteRelays = useMemo(
    () => (resolvedRelayList?.write?.length ? resolvedRelayList.write : profileRelays),
    [resolvedRelayList, profileRelays],
  )

  const showDistinctHandle = Boolean(
    profile?.display_name &&
      profile?.name &&
      profile.display_name.trim().toLowerCase() !== profile.name.trim().toLowerCase(),
  )

  const visibleLikedEntries = useMemo(() => {
    const terms = profileSearchQuery
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
    if (terms.length === 0) return likedEntries
    return likedEntries.filter((r) => {
      const targetNote = eventsMap[r.targetEventId]
      const targetPk = targetNote?.pubkey.toLowerCase() ?? r.targetPubkey
      const targetAuthor = targetPk ? formatCounterpartyName(targetPk, profiles) : ''
      const haystack = `${r.emoji} ${targetAuthor} ${targetNote?.content || ''}`.toLowerCase()
      return terms.every((t) => haystack.includes(t))
    })
  }, [likedEntries, profileSearchQuery, eventsMap, profiles])

  const visibleBookmarkedEvents = useMemo(() => {
    const base = profileBookmarkIds
      .map((id) => eventsMap[id])
      .filter((ev): ev is Event => Boolean(ev && !isEventDeleted(ev)))
    if (!profileSearchQuery.trim()) return base
    return filterProfileNotesByQuery(base, profileSearchQuery)
  }, [profileBookmarkIds, eventsMap, deletedByAuthor, isEventDeleted, profileSearchQuery])

  const trimmedSearch = profileSearchQuery.trim()
  const showPinnedSection = (tab === 'feed' || tab === 'notes') && visiblePinnedEvents.length > 0
  const searchMatchCount =
    tab === 'media'
      ? mediaTiles.length
      : tab === 'feed'
        ? feedTimelineItems.length + (showPinnedSection ? visiblePinnedEvents.length : 0)
        : tab === 'likes'
          ? visibleLikedEntries.length
          : tab === 'bookmarks'
            ? visibleBookmarkedEvents.length
            : displayItems.length + (showPinnedSection ? visiblePinnedEvents.length : 0)

  if (!hexPubkey) {
    return (
      <div className="p-8 text-center text-sm text-fw-muted">
        Invalid Nostr public key.
      </div>
    )
  }

  const headerSubtitle = profile?.name
    ? `@${profile.name}`
    : `${topLevelNoteCount} ${topLevelNoteCount === 1 ? 'note' : 'notes'}`

  return (
    <div>
      <div className="sticky top-[calc(52px+env(safe-area-inset-top,0px))] md:top-0 z-20 bg-fw-surface-0/90 backdrop-blur-md border-b border-fw-outline-variant px-4 py-3 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button
            onClick={() => navigate(-1)}
            className="p-1.5 rounded-lg hover:bg-fw-surface-3 text-fw-text-secondary cursor-pointer shrink-0"
            aria-label="Back"
          >
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div className="min-w-0">
            <h1 className="font-bold text-base truncate">
              <EmoteText text={displayName} emojiMap={profileEmojiMap} />
            </h1>
            <p className="text-xs text-fw-muted truncate">{headerSubtitle}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadProfileData(true)}
          disabled={loading || refreshing}
          title="Refresh profile and latest notes"
          className="px-2.5 py-1.5 rounded-lg bg-fw-surface-1/70 hover:bg-fw-surface-2 text-xs text-fw-text-secondary hover:text-fw-text flex items-center gap-1.5 shrink-0 transition cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-fw-accent-text' : ''}`} />
          <span className="hidden sm:inline">{refreshing ? 'Refreshing…' : 'Refresh'}</span>
        </button>
      </div>

      {/* Banner */}
      <div className="aspect-[3/1] min-h-[144px] max-h-[240px] w-full bg-gradient-to-r from-fw-surface-2 via-fw-surface-2 to-fw-surface-2 relative z-[6] overflow-hidden">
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
      <div className="px-4 pb-4 border-b border-fw-outline-variant">
        <div className="flex items-end justify-between -mt-10 mb-3 relative z-10">
          <div className="p-1 rounded-full bg-fw-surface-0">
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
                className="block rounded-full cursor-pointer focus:outline-none focus:ring-2 focus:ring-fw-primary"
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
            {myPubkey && (
              <Link
                to="/wot"
                className="px-2.5 py-1.5 rounded-lg bg-fw-surface-2/75 hover:bg-fw-surface-3 text-xs font-semibold text-fw-success-text inline-flex items-center gap-1 transition"
                title="Open Web of Trust Social Graph"
                aria-label="Open Web of Trust"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                <span>WoT</span>
              </Link>
            )}
            <button
              type="button"
              onClick={() => setQrOpen(true)}
              className="p-1.5 rounded-lg bg-fw-surface-2/75 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text cursor-pointer transition"
              title="Share profile QR & links"
              aria-label={`Share ${displayName} QR code`}
            >
              <QrCode className="w-3.5 h-3.5" />
            </button>
            {profile?.lud16 && (
              <button
                onClick={() => setZapOpen(true)}
                className="p-1.5 rounded-lg bg-fw-surface-2/75 hover:bg-fw-surface-3 text-fw-zap-text cursor-pointer transition"
                title={`Zap ${profile.lud16}`}
                aria-label={`Zap ${displayName}`}
              >
                <Zap className="w-3.5 h-3.5" />
              </button>
            )}
            {profileScrupleAddress && (
              <button
                type="button"
                onClick={() => setScrupleQrOpen(true)}
                className="px-2 py-1.5 rounded-lg bg-fw-surface-2/75 hover:bg-fw-surface-3 text-fw-accent-text text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition"
                title={`Scruple QR (${profileScrupleAddress})`}
                aria-label={`Show Scruple QR for ${displayName}`}
              >
                <QrCode className="w-3.5 h-3.5" />
                <span>SQR</span>
              </button>
            )}
            {!isMe && signer?.canEncrypt && (
              <Link
                to={`/chat/${hexPubkey}`}
                className="p-1.5 rounded-lg bg-fw-surface-2/75 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text transition"
                title={`Chat with ${displayName}`}
                aria-label={`Chat with ${displayName}`}
              >
                <MessageSquare className="w-3.5 h-3.5" />
              </Link>
            )}
            {isMe ? (
              <button
                type="button"
                onClick={() => setEditOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-fw-surface-2/75 hover:bg-fw-surface-3 text-xs font-semibold text-fw-text flex items-center gap-1.5 transition cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5 text-fw-accent-text" />
                <span>{t('profile.edit')}</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void toggleFollow(hexPubkey)}
                  title={isFollowing ? `Unfollow ${displayName}` : `Follow ${displayName}`}
                  aria-label={isFollowing ? `Unfollow ${displayName}` : `Follow ${displayName}`}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                    isFollowing
                      ? 'bg-fw-surface-2/75 hover:bg-amber-500/15 text-fw-text-secondary hover:text-fw-warning-text'
                      : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-fw-success-text'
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
                  className={`p-1.5 rounded-lg transition cursor-pointer ${
                    isMuted
                      ? 'bg-red-600/20 dark:bg-red-600/30 text-red-800 dark:text-red-200 hover:bg-red-600/30 dark:hover:bg-red-600/40'
                      : 'bg-red-500/10 text-fw-error-text hover:bg-red-500/25'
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
            <span className="text-sm text-fw-muted">@{profile?.name}</span>
          )}
          {displayedFollowsMe && (
            <span className="px-1.5 py-0.5 rounded-md bg-fw-surface-2/80 text-[10px] font-medium text-fw-text-secondary">
              {t('profile.follows_you')}
            </span>
          )}
        </div>

        <div className="flex items-center gap-2.5 mt-1 flex-wrap">
          {profile?.nip05 && (
            <Nip05Badge nip05={profile.nip05} pubkey={hexPubkey} />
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
            className="text-xs font-mono text-fw-muted hover:text-fw-text flex items-center gap-1 cursor-pointer"
            title="Copy npub"
          >
            {npub.slice(0, 18)}…
            {copiedNpub ? (
              <Check className="w-3 h-3 text-fw-success-text" />
            ) : (
              <Copy className="w-3 h-3" />
            )}
          </button>
          {profile?.lud16 && (
            <button
              type="button"
              onClick={() => setZapOpen(true)}
              className="inline-flex items-center gap-1 text-xs text-fw-zap-text hover:underline cursor-pointer"
              title={`Zap ${profile.lud16}`}
            >
              <Zap className="w-3 h-3 shrink-0" />
              <span className="truncate max-w-[220px]">{profile.lud16}</span>
            </button>
          )}
        </div>

        <div className="mt-2 space-y-1.5">
          <WotBadge pubkey={hexPubkey} showFollowing />
          {(() => {
            const nowSec = Math.floor(Date.now() / 1000)
            const music = isUserStatusActive(profileStatusRecord?.music, nowSec)
              ? profileStatusRecord?.music
              : undefined
            const general = isUserStatusActive(profileStatusRecord?.general, nowSec)
              ? profileStatusRecord?.general
              : undefined
            const canEditStatus = Boolean(isMe && signer?.canSign)
            if (!music && !general && !canEditStatus) return null
            return (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {music &&
                    (music.url ? (
                      <a
                        href={music.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-fw-surface-2/60 text-fw-accent-text hover:underline max-w-full truncate"
                      >
                        <Music className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{music.content}</span>
                      </a>
                    ) : (
                      <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-fw-surface-2/60 text-fw-accent-text max-w-full truncate">
                        <Music className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{music.content}</span>
                      </span>
                    ))}
                  {general && (
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-fw-surface-2/60 text-fw-text-secondary max-w-full">
                      <MessageCircle className="w-3.5 h-3.5 shrink-0 text-fw-success-text" />
                      <span className="truncate">{general.content}</span>
                      {canEditStatus && (
                        <button
                          type="button"
                          onClick={() => {
                            setStatusDraft(general.content)
                            setStatusEditorOpen((o) => !o)
                          }}
                          title="Edit status"
                          aria-label="Edit status"
                          aria-expanded={statusEditorOpen}
                          className="p-0.5 rounded-full text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 transition cursor-pointer shrink-0"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      )}
                    </span>
                  )}
                  {!general && canEditStatus && (
                    <button
                      type="button"
                      onClick={() => {
                        setStatusDraft('')
                        setStatusEditorOpen((o) => !o)
                      }}
                      aria-expanded={statusEditorOpen}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-fw-surface-2/60 hover:bg-fw-surface-2 text-fw-muted hover:text-fw-text transition cursor-pointer"
                    >
                      <MessageCircle className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />
                      <span>Set status…</span>
                      <Pencil className="w-3 h-3 shrink-0" />
                    </button>
                  )}
                </div>

                {statusEditorOpen && canEditStatus && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault()
                      try {
                        const ttl = statusTtlMinutes === 'none' ? null : Number(statusTtlMinutes)
                        await publishStatus({
                          type: 'general',
                          content: statusDraft,
                          ttlMinutes: ttl,
                        })
                        useNostrStore
                          .getState()
                          .setToast(statusDraft.trim() ? 'Status updated' : 'Status cleared')
                        setStatusEditorOpen(false)
                      } catch (err) {
                        useNostrStore
                          .getState()
                          .setToast(err instanceof Error ? err.message : 'Failed to update status')
                      }
                    }}
                    className="max-w-md p-2.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant space-y-2 text-xs"
                  >
                    <input
                      type="text"
                      value={statusDraft}
                      onChange={(e) => setStatusDraft(e.target.value)}
                      maxLength={180}
                      placeholder="Set NIP-38 status…"
                      aria-label="NIP-38 general status"
                      className="w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-fw-text focus:outline-none focus:border-fw-primary"
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <select
                        aria-label="Status expiration"
                        value={statusTtlMinutes}
                        onChange={(e) => setStatusTtlMinutes(e.target.value)}
                        className="px-2 py-1 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-fw-text-secondary cursor-pointer"
                      >
                        <option value="none">No expiry</option>
                        <option value="60">1h</option>
                        <option value="240">4h</option>
                        <option value="1440">24h</option>
                      </select>
                      <div className="flex items-center gap-1.5">
                        {general && (
                          <button
                            type="button"
                            disabled={statusPublishing}
                            onClick={async () => {
                              try {
                                await clearStatus('general')
                                setStatusDraft('')
                                setStatusEditorOpen(false)
                                useNostrStore.getState().setToast('Status cleared')
                              } catch (err) {
                                useNostrStore
                                  .getState()
                                  .setToast(
                                    err instanceof Error ? err.message : 'Failed to clear status',
                                  )
                              }
                            }}
                            className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-red-500/20 text-fw-error-text cursor-pointer disabled:opacity-50"
                          >
                            Clear
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setStatusEditorOpen(false)}
                          className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary cursor-pointer"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={statusPublishing}
                          className="px-3 py-1 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary font-semibold cursor-pointer disabled:opacity-50"
                        >
                          {statusPublishing ? 'Saving…' : 'Save'}
                        </button>
                      </div>
                    </div>
                  </form>
                )}
              </div>
            )
          })()}
        </div>

        {bioSegments.length > 0 && (
          <p className="mt-2.5 text-sm text-fw-text-secondary whitespace-pre-wrap break-words leading-relaxed">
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
                    className="text-fw-accent-text hover:underline break-all"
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
                    className="text-fw-accent-text hover:underline"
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
                    className="text-fw-accent-text hover:underline font-medium"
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
                    className="text-fw-accent-text hover:underline font-mono text-xs"
                  >
                    {seg.bech32.slice(0, 14)}…
                  </Link>
                )
              }
              return (
                <Link
                  key={i}
                  to={`/live/${seg.bech32}`}
                  className="text-fw-accent-text hover:underline"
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
              className="mt-2 inline-flex items-center gap-1.5 text-xs text-fw-sky-blue hover:underline break-all"
            >
              <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              <span>{safeWebsite.replace(/^https?:\/\//i, '')}</span>
            </a>
          )
        })()}

        {/* NIP-75 Zap Goal (renders nothing when user has no active goal) */}
        <ZapGoalCard
          authorPubkey={hexPubkey}
          authorName={displayName}
          lud16={profile?.lud16}
          relayHints={profileRelays}
          className="mt-3"
        />

        {/* Live Now Banner when host or co-streamer has an active NIP-53 stream */}
        {activeLive && (
          <Link
            to={`/live/${encodeLiveNaddr(activeLive.hostPubkey, activeLive.dTag, activeLive.relayHints)}`}
            className="mt-3 p-2.5 rounded-xl bg-gradient-to-r from-red-500/15 via-fw-surface-2 to-fw-surface-1 border border-red-500/35 hover:border-red-400/60 flex items-center justify-between gap-3 transition group"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              {activeLive.image ? (
                <img
                  src={activeLive.image}
                  alt={activeLive.title || 'Live stream'}
                  className="w-12 h-8 rounded-lg object-cover border border-red-500/30 shrink-0"
                  loading="lazy"
                  referrerPolicy="no-referrer"
                />
              ) : (
                <div className="w-10 h-8 rounded-lg bg-red-500/20 border border-red-500/35 flex items-center justify-center shrink-0">
                  <Radio className="w-4 h-4 text-fw-error-text" />
                </div>
              )}
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/25 border border-red-500/45 text-[10px] font-bold uppercase tracking-wider text-fw-error-text">
                    <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse" />
                    Live Now
                  </span>
                  {typeof activeLive.currentParticipants === 'number' &&
                    activeLive.currentParticipants > 0 && (
                      <span className="text-[11px] text-fw-text-secondary tabular-nums">
                        {activeLive.currentParticipants.toLocaleString()} watching
                      </span>
                    )}
                </div>
                <div className="text-xs font-semibold text-fw-text truncate mt-0.5">
                  {activeLive.title || activeLive.dTag}
                </div>
              </div>
            </div>
            <span className="px-2.5 py-1 rounded-lg bg-red-600/80 group-hover:bg-red-500 text-[11px] font-semibold text-white shrink-0 transition">
              Watch Live →
            </span>
          </Link>
        )}

        {/* Following, Followers, Mutuals & NIP-65 Relays stats */}
        <div className="mt-3 flex items-center gap-4 flex-wrap text-xs text-fw-muted">
          <button
            type="button"
            disabled={effectiveFollowing.length === 0}
            onClick={() => setFollowModalTab('all')}
            className="inline-flex items-center gap-1 hover:text-fw-text disabled:hover:text-fw-muted transition cursor-pointer disabled:cursor-default"
          >
            <strong className="text-fw-text tabular-nums">
              {displayedFollowingCount !== null ? displayedFollowingCount.toLocaleString() : '—'}
            </strong>
            <span>Following</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setFollowModalTab('followers')
              if (!followersLoaded && !followersLoading) void loadProfileFollowers(false)
            }}
            className="inline-flex items-center gap-1 hover:text-fw-text transition cursor-pointer"
          >
            <strong className="text-fw-text tabular-nums">
              {displayedFollowerCount !== null ? displayedFollowerCount.toLocaleString() : '—'}
            </strong>
            <span>Followers</span>
          </button>

          {!isMe && followOverlap.mutualPubkeys.length > 0 && (
            <button
              type="button"
              onClick={() => setFollowModalTab('mutuals')}
              className="inline-flex items-center gap-1 hover:text-fw-text transition cursor-pointer"
            >
              <strong className="text-fw-success-text tabular-nums">
                {followOverlap.mutualPubkeys.length.toLocaleString()}
              </strong>
              <span>Mutuals</span>
            </button>
          )}

          {relayRows.length > 0 && (
            <button
              type="button"
              onClick={() => setRelaysModalOpen(true)}
              className="inline-flex items-center gap-1 hover:text-fw-text transition cursor-pointer"
            >
              <strong className="text-fw-text tabular-nums">{relayRows.length}</strong>
              <span>{relayRows.length === 1 ? 'Relay' : 'Relays'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Profile Tabs: Notes / Feed / Replies / Media / Zaps / Streams / Likes / Bookmarks */}
      <div className="flex overflow-x-auto no-scrollbar border-b border-fw-outline-variant text-xs sm:text-sm font-medium bg-fw-surface-0">
        {(
          [
            ['notes', t('tab.notes')],
            ['feed', t('tab.feed')],
            ['replies', t('tab.replies')],
            ['media', t('tab.media')],
            ['zaps', t('filter.zaps')],
            ['streams', t('nav.live')],
            ['likes', t('filter.reactions')],
            ['bookmarks', t('nav.bookmarks')],
          ] as [ProfileTab, string][]
        ).map(([id, label]) => (
          <button
            key={id}
            onClick={() => setTab(id)}
            className={`px-3.5 sm:flex-1 py-3 border-b-2 whitespace-nowrap inline-flex items-center justify-center gap-1.5 transition cursor-pointer ${
              tab === id
                ? 'border-fw-primary text-fw-text'
                : 'border-transparent text-fw-muted hover:text-fw-text'
            }`}
          >
            <span>{label}</span>
            {id === 'streams' && activeLive ? (
              <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-pulse" />
            ) : id === 'streams' && profileStreams.length + profileClips.length > 0 ? (
              <span className="text-[10px] text-fw-muted tabular-nums">
                ({profileStreams.length + profileClips.length})
              </span>
            ) : null}
          </button>
        ))}
      </div>

      {trimmedSearch && tab !== 'zaps' && tab !== 'streams' && (
        <div className="px-4 py-2 bg-fw-surface-1 border-b border-fw-outline-variant flex items-center justify-between gap-2 text-xs">
          <span className="text-fw-text-secondary truncate">
            Filtering by <strong className="text-fw-accent-text">"{trimmedSearch}"</strong> ·{' '}
            {searchMatchCount} {searchMatchCount === 1 ? 'match' : 'matches'}
          </span>
          <button
            type="button"
            onClick={() => setSearchQuery('')}
            className="px-2 py-0.5 rounded-md bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text inline-flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <X className="w-3 h-3" />
            <span>Clear</span>
          </button>
        </div>
      )}

      {tab === 'zaps' ? (
        zapsLoading && zapColumns.received.length === 0 && zapColumns.sent.length === 0 ? (
          <div className="py-16 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-fw-accent-text" />
          </div>
        ) : zapColumns.received.length === 0 && zapColumns.sent.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-3">
            <p className="text-sm text-fw-muted">No verified Lightning zaps found for this profile yet.</p>
            {profile?.lud16 && (
              <button
                type="button"
                onClick={() => setZapOpen(true)}
                className="px-4 py-2 rounded-xl bg-fw-zap/15 hover:bg-fw-zap/25 border border-fw-zap/35 text-xs font-semibold text-fw-zap-text inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5" />
                Send first zap
              </button>
            )}
          </div>
        ) : (
          <div>
            <div className="px-4 py-3 bg-fw-surface-0 border-b border-fw-outline-variant flex items-center justify-between gap-3 flex-wrap text-xs">
              <div className="flex items-center gap-4 flex-wrap text-fw-text-secondary">
                <span className="inline-flex items-center gap-1.5">
                  <ArrowDownLeft className="w-3.5 h-3.5 text-fw-success-text shrink-0" />
                  <strong className="text-fw-success-text tabular-nums">
                    {zapColumns.receivedSats.toLocaleString()} sats
                  </strong>
                  <span>received ({zapColumns.received.length})</span>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <ArrowUpRight className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />
                  <strong className="text-fw-accent-text tabular-nums">
                    {zapColumns.sentSats.toLocaleString()} sats
                  </strong>
                  <span>sent ({zapColumns.sent.length})</span>
                </span>
              </div>
              {profile?.lud16 && (
                <button
                  type="button"
                  onClick={() => setZapOpen(true)}
                  className="px-2.5 py-1 rounded-lg bg-fw-zap/15 hover:bg-fw-zap/25 border border-fw-zap/35 text-[11px] font-semibold text-fw-zap-text inline-flex items-center gap-1 cursor-pointer"
                >
                  <Zap className="w-3 h-3" />
                  <span>Zap</span>
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-fw-outline-variant">
              <ProfileZapColumn
                direction="received"
                entries={zapColumns.received}
                totalSats={zapColumns.receivedSats}
                loadingMore={receivedZapsLoadingMore}
                noMoreOlder={noMoreOlderReceivedZaps}
                onLoadOlder={() => void handleLoadOlderZaps('received')}
                profiles={profiles}
              />
              <ProfileZapColumn
                direction="sent"
                entries={zapColumns.sent}
                totalSats={zapColumns.sentSats}
                loadingMore={sentZapsLoadingMore}
                noMoreOlder={noMoreOlderSentZaps}
                onLoadOlder={() => void handleLoadOlderZaps('sent')}
                profiles={profiles}
              />
            </div>
          </div>
        )
      ) : tab === 'streams' ? (
        streamsLoading && !streamsLoaded && profileStreams.length === 0 && profileClips.length === 0 ? (
          <div className="py-16 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-fw-accent-text" />
          </div>
        ) : profileStreams.length === 0 && profileClips.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2 text-sm text-fw-muted">
            <Radio className="w-6 h-6 mx-auto text-fw-muted" />
            <p>No NIP-53 live streams, scheduled broadcasts, VODs, or clips found for this profile.</p>
          </div>
        ) : (
          <div>
            {/* Square borderless filter sub-tabs: All | Live | Upcoming | VODs | Clips */}
            <div className="px-4 py-2.5 border-b border-fw-outline-variant flex items-center gap-1.5 flex-wrap">
              {(
                [
                  ['all', 'All', profileStreams.length + profileClips.length],
                  ['live', 'Live', streamBuckets.live.length],
                  ['upcoming', 'Upcoming', streamBuckets.upcoming.length],
                  ['vods', 'VODs', streamBuckets.vods.length],
                  ['clips', 'Clips', profileClips.length],
                ] as const
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setStreamSubTab(key)}
                  className={`px-2.5 py-1 text-xs font-semibold transition cursor-pointer inline-flex items-center gap-1.5 ${
                    streamSubTab === key
                      ? 'bg-fw-primary text-fw-on-primary'
                      : 'bg-fw-surface-2/70 hover:bg-fw-surface-2 text-fw-text-secondary hover:text-fw-text'
                  }`}
                >
                  <span>{label}</span>
                  <span className="text-[10px] opacity-80 tabular-nums">{count}</span>
                </button>
              ))}
            </div>

            {(() => {
              const visibleStreams =
                streamSubTab === 'all'
                  ? profileStreams
                  : streamSubTab === 'live'
                    ? streamBuckets.live
                    : streamSubTab === 'upcoming'
                      ? streamBuckets.upcoming
                      : streamSubTab === 'vods'
                        ? streamBuckets.vods
                        : []
              const visibleClips =
                streamSubTab === 'all' || streamSubTab === 'clips' ? profileClips : []

              if (visibleStreams.length === 0 && visibleClips.length === 0) {
                return (
                  <div className="py-10 px-4 text-center text-xs text-fw-muted">
                    No {streamSubTab} items found for this profile.
                  </div>
                )
              }

              return (
                <div className="divide-y divide-fw-outline-variant">
                  {visibleStreams.map((act) => {
                    const naddr = encodeLiveNaddr(act.hostPubkey, act.dTag, act.relayHints)
                    const nowSec = Math.floor(Date.now() / 1000)
                    const expired = Boolean(act.ends && act.ends > 0 && act.ends <= nowSec)
                    const isLiveNow = act.status === 'live' && !expired
                    const isPlanned = act.status === 'planned'
                    const isVod = !isLiveNow && Boolean(act.recordingUrl)
                    const statusLabel = isLiveNow
                      ? 'LIVE'
                      : isPlanned
                        ? 'UPCOMING'
                        : isVod
                          ? 'VOD'
                          : (act.status || 'STREAM').toUpperCase()
                    const ts = act.starts ?? act.createdAt
                    const scheduledDate =
                      isPlanned && act.starts
                        ? new Date(act.starts * 1000).toLocaleString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : null

                    return (
                      <Link
                        key={`${act.hostPubkey}:${act.dTag}`}
                        to={`/live/${naddr}`}
                        className="px-4 py-3.5 flex items-center justify-between gap-3 hover:bg-fw-surface-2/60 transition"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          {act.image ? (
                            <img
                              src={act.image}
                              alt={act.title || act.dTag}
                              className="w-24 h-14 object-cover bg-fw-surface-0 shrink-0"
                              loading="lazy"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <div className="w-24 h-14 bg-fw-surface-1 flex items-center justify-center shrink-0">
                              {isPlanned ? (
                                <Calendar className="w-5 h-5 text-amber-700 dark:text-amber-300" />
                              ) : isVod ? (
                                <Play className="w-5 h-5 text-purple-700 dark:text-purple-300" />
                              ) : (
                                <Radio className="w-5 h-5 text-fw-accent-text" />
                              )}
                            </div>
                          )}
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                  isLiveNow
                                    ? 'bg-red-500/20 text-fw-error-text'
                                    : isPlanned
                                      ? 'bg-amber-500/20 text-amber-800 dark:text-amber-300'
                                      : isVod
                                        ? 'bg-purple-500/20 text-purple-800 dark:text-purple-300'
                                        : 'bg-fw-surface-2 text-fw-muted'
                                }`}
                              >
                                {statusLabel}
                              </span>
                              {isLiveNow && act.recordingUrl && (
                                <span className="px-1.5 py-0.5 bg-purple-500/20 text-purple-800 dark:text-purple-300 text-[10px] font-semibold uppercase">
                                  VOD
                                </span>
                              )}
                              {typeof act.currentParticipants === 'number' &&
                                act.currentParticipants > 0 && (
                                  <span className="text-[11px] text-fw-muted tabular-nums">
                                    {act.currentParticipants.toLocaleString()} watching
                                  </span>
                                )}
                            </div>
                            <div className="text-sm font-semibold text-fw-text truncate mt-1">
                              {act.title || act.dTag}
                            </div>
                            <div className="text-[11px] text-fw-muted mt-0.5 flex items-center gap-1.5">
                              {scheduledDate ? (
                                <span className="inline-flex items-center gap-1 text-amber-800 dark:text-amber-300">
                                  <Calendar className="w-3 h-3" />
                                  {scheduledDate}
                                </span>
                              ) : (
                                <span>{formatRelativeTime(ts)}</span>
                              )}
                            </div>
                          </div>
                        </div>
                        <ArrowUpRight className="w-4 h-4 text-fw-muted shrink-0" />
                      </Link>
                    )
                  })}

                  {visibleClips.map((clipItem) => (
                    <div key={`clip-${clipItem.id}`} className="px-4 py-3.5 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="px-1.5 py-0.5 bg-fw-primary/20 text-fw-accent-text text-[10px] font-bold uppercase inline-flex items-center gap-1 shrink-0">
                            <Film className="w-3 h-3" />
                            CLIP
                          </span>
                          <span className="text-sm font-semibold text-fw-text truncate">
                            {clipItem.title}
                          </span>
                        </div>
                        <span className="text-[11px] text-fw-muted shrink-0 tabular-nums">
                          {formatRelativeTime(clipItem.createdAt)}
                        </span>
                      </div>

                      <GatedMedia url={clipItem.mediaUrl} kind="video">
                        <video
                          src={clipItem.mediaUrl}
                          poster={clipItem.thumbUrl}
                          controls
                          preload="metadata"
                          playsInline
                          className="w-full max-h-72 bg-black"
                        />
                      </GatedMedia>

                      <div className="flex items-center justify-between gap-2 text-xs">
                        {clipItem.content && clipItem.content !== clipItem.title ? (
                          <p className="text-fw-text-secondary truncate">{clipItem.content}</p>
                        ) : (
                          <span />
                        )}
                        {clipItem.streamNaddr && (
                          <Link
                            to={`/live/${clipItem.streamNaddr}`}
                            className="text-fw-accent-text hover:underline inline-flex items-center gap-1 shrink-0 font-medium"
                          >
                            <span>Source stream</span>
                            <ArrowUpRight className="w-3.5 h-3.5" />
                          </Link>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )
            })()}
          </div>
        )
      ) : tab === 'likes' ? (
        loading && visibleLikedEntries.length === 0 ? (
          <div className="py-16 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-fw-accent-text" />
          </div>
        ) : visibleLikedEntries.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2 text-sm text-fw-muted">
            <Heart className="w-6 h-6 mx-auto text-fw-muted" />
            <p>
              {trimmedSearch
                ? 'No liked notes match this search filter.'
                : 'No public reactions or likes found for this profile yet.'}
            </p>
          </div>
        ) : (
          <div>
            {visibleLikedEntries.map((r) => {
              const targetNote = eventsMap[r.targetEventId]
              if (targetNote && !isEventDeleted(targetNote)) {
                return (
                  <div key={`like-${r.id}`}>
                    <div className="px-4 pt-2 -mb-2 flex items-center justify-between gap-2 text-[11px] text-fw-muted">
                      <span className="inline-flex items-center gap-1.5">
                        {r.emojiUrl ? (
                          <ReactionEmote
                            src={r.emojiUrl}
                            alt={r.emojiLabel || r.emoji}
                            fallback={r.emoji}
                            className="w-4 h-4 object-contain shrink-0"
                          />
                        ) : (
                          <span>{r.emoji}</span>
                        )}
                        <span>Liked by {displayName}</span>
                      </span>
                      <span className="tabular-nums text-fw-muted">
                        {formatRelativeTime(r.createdAt)}
                      </span>
                    </div>
                    <NoteCard event={targetNote} />
                  </div>
                )
              }
              return (
                <Link
                  key={`like-${r.id}`}
                  to={`/e/${r.targetEventId}`}
                  className="px-4 py-3 border-b border-fw-outline-variant hover:bg-fw-surface-2/60 flex items-center justify-between gap-3 text-xs transition"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className="w-7 h-7 rounded-lg bg-fw-surface-1 border border-fw-outline-variant flex items-center justify-center text-sm shrink-0">
                      {r.emojiUrl ? (
                        <ReactionEmote
                          src={r.emojiUrl}
                          alt={r.emojiLabel || r.emoji}
                          fallback={r.emoji}
                          className="w-5 h-5 object-contain shrink-0"
                        />
                      ) : (
                        r.emoji
                      )}
                    </span>
                    <span className="text-fw-text-secondary truncate">
                      Open reacted note {r.targetEventId.slice(0, 12)}…
                    </span>
                  </div>
                  <span className="text-[11px] text-fw-muted tabular-nums shrink-0">
                    {formatRelativeTime(r.createdAt)}
                  </span>
                </Link>
              )
            })}
            <div className="py-6 flex justify-center">
              {noMoreOlderLikes ? (
                <span className="text-xs text-fw-muted">No older likes found on these relays</span>
              ) : (
                <button
                  type="button"
                  disabled={likesLoadingMore}
                  onClick={() => void handleLoadOlderLikes()}
                  className="px-5 py-2 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-medium text-fw-text-secondary disabled:opacity-50 flex items-center gap-2 transition cursor-pointer"
                >
                  {likesLoadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-accent-text" />}
                  {likesLoadingMore ? 'Loading older likes…' : 'Load older likes'}
                </button>
              )}
            </div>
          </div>
        )
      ) : tab === 'bookmarks' ? (
        bookmarksLoading && !bookmarksLoaded ? (
          <div className="py-16 flex justify-center">
            <Loader2 className="w-6 h-6 animate-spin text-fw-accent-text" />
          </div>
        ) : profileBookmarkIds.length === 0 ? (
          <div className="py-12 px-4 text-center space-y-2 text-sm text-fw-muted">
            <Bookmark className="w-6 h-6 mx-auto text-fw-muted" />
            <p>No public NIP-51 bookmarks found for this profile.</p>
          </div>
        ) : visibleBookmarkedEvents.length === 0 ? (
          <div className="py-12 px-4 text-center text-sm text-fw-muted">
            {trimmedSearch
              ? 'No bookmarked notes match this search filter.'
              : 'Bookmarked notes could not be loaded from your current relays.'}
          </div>
        ) : (
          <div>
            <div className="px-4 py-2 bg-fw-surface-0 border-b border-fw-outline-variant flex items-center justify-between gap-2 text-xs text-fw-muted">
              <span className="inline-flex items-center gap-1.5">
                <Bookmark className="w-3.5 h-3.5 text-fw-accent-text" />
                <span>Public NIP-51 bookmarks ({profileBookmarkIds.length})</span>
              </span>
              {isMe && (
                <Link to="/bookmarks" className="text-fw-accent-text hover:underline font-medium">
                  Manage bookmarks →
                </Link>
              )}
            </div>
            {visibleBookmarkedEvents.map((ev) => (
              <NoteCard key={`bm-${ev.id}`} event={ev} />
            ))}
          </div>
        )
      ) : loading &&
        (tab === 'feed' ? feedTimelineItems.length === 0 : displayItems.length === 0) &&
        !showPinnedSection ? (
        <div className="py-16 flex justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-fw-accent-text" />
        </div>
      ) : tab === 'media' ? (
        mediaTiles.length === 0 ? (
          <div className="py-12 text-center text-sm text-fw-muted">
            {trimmedSearch
              ? 'No media posts match this search filter.'
              : 'No photos or videos found on this profile.'}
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
                <span className="text-xs text-fw-muted">No older notes found on these relays</span>
              ) : (
                <button
                  disabled={loadingMore}
                  onClick={() => void handleLoadOlder()}
                  className="px-5 py-2 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-medium text-fw-text-secondary disabled:opacity-50 flex items-center gap-2 transition cursor-pointer"
                >
                  {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-accent-text" />}
                  {loadingMore ? 'Loading older notes…' : 'Load older notes'}
                </button>
              )}
            </div>
          </>
        )
      ) : (tab === 'feed' ? feedTimelineItems.length === 0 : displayItems.length === 0) &&
        !showPinnedSection ? (
        <div className="py-12 text-center text-sm text-fw-muted">
          {trimmedSearch
            ? 'No posts match this search filter.'
            : tab === 'replies'
              ? 'No replies loaded.'
              : tab === 'notes'
                ? 'No notes or reposts found.'
                : 'No public activity found.'}
        </div>
      ) : (
        <>
          {showPinnedSection &&
            visiblePinnedEvents.map((pinnedEv) => (
              <div
                key={`pinned-${pinnedEv.id}`}
                className="border-b border-fw-outline-variant bg-fw-primary/[0.03]"
              >
                <div className="px-4 pt-2.5 -mb-1 flex items-center justify-between gap-2 text-[11px] font-semibold text-fw-accent-text">
                  <span className="inline-flex items-center gap-1.5">
                    <Pin className="w-3 h-3" />
                    <span>Pinned</span>
                  </span>
                  {canSignPins && (
                    <button
                      type="button"
                      disabled={pinBusyId !== null}
                      onClick={() => void handleTogglePin(pinnedEv.id, false)}
                      className="inline-flex items-center gap-1 text-[11px] text-fw-muted hover:text-fw-warning-text disabled:opacity-50 cursor-pointer"
                    >
                      <PinOff className="w-3 h-3" />
                      <span>{pinBusyId === pinnedEv.id ? 'Updating…' : 'Unpin'}</span>
                    </button>
                  )}
                </div>
                <NoteCard event={pinnedEv} />
              </div>
            ))}

          {tab === 'feed'
            ? feedTimelineItems.map((entry) => {
                if (entry.kind === 'reaction') {
                  const r = entry.reaction
                  const targetNote = eventsMap[r.targetEventId]
                  const authorPk = targetNote?.pubkey.toLowerCase() ?? r.targetPubkey
                  const authorLabel = authorPk
                    ? formatCounterpartyName(authorPk, profiles)
                    : 'note'
                  const snippet = targetNote
                    ? stripReactionSnippet(targetNote.content) || '[Media post]'
                    : 'View reacted note'
                  return (
                    <Link
                      key={`react-${r.id}`}
                      to={`/e/${r.targetEventId}`}
                      className="px-4 py-2.5 border-b border-fw-outline-variant hover:bg-fw-surface-2/60 flex items-center justify-between gap-3 text-xs transition"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-7 h-7 rounded-lg bg-fw-surface-1 border border-fw-outline-variant flex items-center justify-center text-sm shrink-0">
                          {r.emojiUrl ? (
                            <ReactionEmote
                              src={r.emojiUrl}
                              alt={r.emojiLabel || r.emoji}
                              fallback={r.emoji}
                              className="w-5 h-5 object-contain shrink-0"
                            />
                          ) : (
                            r.emoji
                          )}
                        </span>
                        <div className="min-w-0 truncate">
                          <span className="font-semibold text-fw-text">{displayName}</span>
                          <span className="text-fw-muted"> reacted to </span>
                          <span className="font-medium text-fw-accent-text">{authorLabel}</span>
                          <span className="text-fw-muted">: </span>
                          <span className="text-fw-text-secondary">{snippet}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {r.blockHeight != null && (
                          <>
                            <span
                              className="text-[11px] font-mono tabular-nums text-fw-muted hover:text-fw-zap-text transition-colors"
                              title={`Reacted at Bitcoin block ${r.blockHeight.toLocaleString()}`}
                            >
                              {r.blockHeight.toLocaleString()}
                            </span>
                            <span className="text-[11px] text-fw-muted" aria-hidden="true">·</span>
                          </>
                        )}
                        <span className="text-[11px] text-fw-muted tabular-nums">
                          {formatRelativeTime(r.createdAt)}
                        </span>
                      </div>
                    </Link>
                  )
                }

                const { event, repostedBy, repostBlockHeight } = entry
                const showPinAction =
                  canSignPins && !repostedBy && event.pubkey.toLowerCase() === hexPubkey
                return (
                  <div key={`${event.id}-${repostedBy || 'orig'}`}>
                    {showPinAction && (
                      <div className="px-4 pt-2 -mb-2 flex justify-end">
                        <button
                          type="button"
                          disabled={pinBusyId !== null}
                          onClick={() => void handleTogglePin(event.id, true)}
                          title="Pin note to top of profile"
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-fw-muted hover:text-fw-accent-text disabled:opacity-50 transition cursor-pointer"
                        >
                          <Pin className="w-2.5 h-2.5" />
                          <span>{pinBusyId === event.id ? 'Pinning…' : 'Pin'}</span>
                        </button>
                      </div>
                    )}
                    <NoteCard
                      event={event}
                      repostedByPubkey={repostedBy}
                      repostBlockHeight={repostBlockHeight}
                    />
                  </div>
                )
              })
            : displayItems.map(({ event, repostedBy, repostBlockHeight }) => {
                const showPinAction =
                  tab === 'notes' &&
                  canSignPins &&
                  !repostedBy &&
                  event.pubkey.toLowerCase() === hexPubkey
                return (
                  <div key={`${event.id}-${repostedBy || 'orig'}`}>
                    {showPinAction && (
                      <div className="px-4 pt-2 -mb-2 flex justify-end">
                        <button
                          type="button"
                          disabled={pinBusyId !== null}
                          onClick={() => void handleTogglePin(event.id, true)}
                          title="Pin note to top of profile"
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-fw-muted hover:text-fw-accent-text disabled:opacity-50 transition cursor-pointer"
                        >
                          <Pin className="w-2.5 h-2.5" />
                          <span>{pinBusyId === event.id ? 'Pinning…' : 'Pin'}</span>
                        </button>
                      </div>
                    )}
                    <NoteCard
                      event={event}
                      repostedByPubkey={repostedBy}
                      repostBlockHeight={repostBlockHeight}
                    />
                  </div>
                )
              })}

          <div className="py-6 flex justify-center">
            {noMoreOlder ? (
              <span className="text-xs text-fw-muted">No older notes found on these relays</span>
            ) : (
              <button
                disabled={loadingMore}
                onClick={() => void handleLoadOlder()}
                className="px-5 py-2 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-medium text-fw-text-secondary disabled:opacity-50 flex items-center gap-2 transition cursor-pointer"
              >
                {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-accent-text" />}
                {loadingMore ? 'Loading older notes…' : 'Load older notes'}
              </button>
            )}
          </div>
        </>
      )}

      {/* NIP-65 Relays Modal */}
      {relaysModalOpen && (
        <div
          onClick={() => setRelaysModalOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={`${displayName} NIP-65 relays`}
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md max-h-[80vh] flex flex-col rounded-2xl bg-fw-surface-1 border border-fw-outline-variant shadow-2xl overflow-hidden"
          >
            <div className="px-4 py-3 border-b border-fw-outline-variant flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Radio className="w-4 h-4 text-fw-accent-text shrink-0" />
                <h2 className="font-bold text-sm text-fw-text truncate">
                  {displayName}&apos;s Relays ({relayRows.length})
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setRelaysModalOpen(false)}
                aria-label="Close relays modal"
                className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {resolvedRelayList?.created_at ? (
              <div className="px-4 py-2 bg-fw-surface-0 border-b border-fw-outline-variant text-[11px] text-fw-muted">
                NIP-65 outbox/inbox · updated {formatRelativeTime(resolvedRelayList.created_at)}
              </div>
            ) : null}
            <div className="flex-1 overflow-y-auto divide-y divide-fw-outline-variant">
              {relayRows.map((row) => {
                const st = relayStatuses[row.url]
                return (
                  <div
                    key={row.url}
                    className="px-4 py-3 flex items-center justify-between gap-3 hover:bg-fw-surface-2/60"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`w-2 h-2 rounded-full shrink-0 ${
                          st === 'connected'
                            ? 'bg-emerald-400'
                            : st === 'connecting'
                              ? 'bg-amber-400'
                              : 'bg-fw-surface-3'
                        }`}
                        title={st ? `Pool status: ${st}` : 'Idle / not currently open'}
                      />
                      <span className="font-mono text-xs text-fw-text truncate">{row.url}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {row.read && (
                        <span className="px-2 py-0.5 rounded-md bg-sky-500/15 border border-sky-500/30 text-[10px] font-semibold text-fw-sky-blue">
                          Read
                        </span>
                      )}
                      {row.write && (
                        <span className="px-2 py-0.5 rounded-md bg-fw-primary/15 border border-fw-primary/35 text-[10px] font-semibold text-fw-accent-text">
                          Write
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => void copyRelayUrl(row.url)}
                        aria-label={`Copy ${row.url}`}
                        title="Copy relay URL"
                        className="p-1.5 rounded-lg hover:bg-fw-surface-3 text-fw-muted hover:text-fw-text cursor-pointer"
                      >
                        {copiedRelayUrl === row.url ? (
                          <Check className="w-3.5 h-3.5 text-fw-success-text" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        </div>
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
      {scrupleQrOpen && profileScrupleAddress && (
        <Suspense fallback={null}>
          <ScrupleQrModal
            recipientName={displayName}
            scrupleAddress={profileScrupleAddress}
            onClose={() => setScrupleQrOpen(false)}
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
      {qrOpen && (
        <Suspense fallback={null}>
          <ProfileQrModal
            pubkey={hexPubkey}
            npub={npub}
            displayName={displayName}
            nip05={profile?.nip05}
            picture={profile?.picture}
            writeRelays={qrWriteRelays}
            onClose={() => setQrOpen(false)}
          />
        </Suspense>
      )}
      {followModalTab !== null && (
        <Suspense fallback={null}>
          <FollowingListModal
            displayName={displayName}
            followingPubkeys={effectiveFollowing}
            followerPubkeys={followerPubkeys}
            mutualPubkeys={followOverlap.mutualPubkeys}
            initialTab={followModalTab}
            isMe={isMe}
            followersLoading={followersLoading}
            followersTotalCount={nip45FollowerCount}
            hasMoreFollowers={!noMoreOlderFollowers && followerContactEvents.length > 0}
            onRequestFollowers={() => {
              if (!followersLoaded && !followersLoading) void loadProfileFollowers(false)
            }}
            onLoadMoreFollowers={() => void loadProfileFollowers(true)}
            onClose={() => setFollowModalTab(null)}
          />
        </Suspense>
      )}
    </div>
  )
}
