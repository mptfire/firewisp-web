import { Suspense, lazy, memo, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import {
  MessageCircle,
  Repeat2,
  Zap,
  Bookmark,
  MoreHorizontal,
  Ban,
  VolumeX,
  ExternalLink,
  Cpu,
  CornerDownRight,
  PictureInPicture2,
  Play,
  Quote,
  Radio,
  SmilePlus,
  UserMinus,
  UserPlus,
  FileCode2,
  Trash2,
  CloudUpload,
  Check,
  Loader2,
  QrCode,
} from 'lucide-react'
import { formatBlossomHost, mirrorMediaToBlossom } from '../lib/nostr/blossom'
import { formatByteSize, formatRelativeTime } from '../lib/format'
import { extractEventBlockHeight } from '../lib/blockClock'
import {
  encodeNpubCached,
  extractReplyRefs,
  isBlossomHexUrl,
  parseNoteContent,
  type MediaAttachment,
} from '../lib/nostr/content'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import { extractNeventHintsFromBech32 } from '../lib/nostr/threadFallback'
import { GatedMedia } from './GatedMedia'
import {
  CUSTOM_REACTION_EMOTES,
  PEPE_REACTION_EMOTES,
  getBuiltinEmoteByKey,
  resolveReactionEmoteSrc,
  searchCustomEmotes,
} from '../lib/nostr/customEmotes'
import {
  NOTE_REACTION_QUICK_EMOJIS,
  searchAllEmotes,
  searchEmotes,
  UNICODE_EMOTES,
  userPacksToEmoteDefs,
  type UnicodeEmoteDef,
} from '../lib/emotes/catalog'
import type { UserNip30Pack } from '../lib/emotes/userEmojiPacks'
import { AnchoredPopover } from './AnchoredPopover'
import { FireWispEmoteGrid } from './emotes/FireWispEmoteGrid'
import { buildEmojiMapFromRecord, extractNip30EmojiMap } from '../lib/emotes/nip30'
import { EmoteText } from './emotes/EmoteText'
import { NoteTranslationRow, useDisplayedNoteContent } from './translate/NoteTranslationRow'
import { useT } from '../lib/i18n'
import { useThreadPaneStore } from '../lib/store/useThreadPaneStore'
import { buildLiveATag, encodeLiveNaddr, isLiveStreamFresh } from '../lib/nostr/nip53'
import { nostrPool } from '../lib/nostr/pool'
import { verifyEventPow } from '../lib/crypto/nip13'
import { formatAudioSourceLabel, isConnectionSaveData, reportVideoSoundActive } from '../lib/mediaAudio'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useLiveStore } from '../lib/store/useLiveStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useScrupleStore } from '../lib/store/useScrupleStore'
import { useScrapStore, fmtGrainsK } from '../lib/store/useScrapStore'
import { FIREWISP_RELAY } from '../lib/constants'
import { formatXsl } from '../lib/nostr/swc-core/index'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { extractScrupleAddressFromText } from '../lib/nostr/scruple'
import { publishScrapReceipt } from '../lib/nostr/scrupleReceipts'
import { Avatar } from './Avatar'
import { BlossomBlobMedia } from './BlossomBlobMedia'
import { BlossomImage } from './BlossomImage'
import { FireWispVideoPlayer } from './FireWispVideoPlayer'
import { HlsVideoPlayer } from './HlsVideoPlayer'
import { LiveHoverPreview, type HoverPreviewStatus } from './LiveHoverPreview'
import { MediaLightbox } from './MediaLightbox'
import { NostrMusicCard } from './NostrMusicCard'
import { AddToListButton } from './AddToListButton'
import { ReactionEmote } from './ReactionEmote'
import { SongLinkCard } from './SongLinkCard'
import { WotBadge } from './WotBadge'
import { YouTubeCard } from './YouTubeCard'
import { Nip88PollCard } from './Nip88PollCard'
import { ZapPollCard } from './ZapPollCard'
import { ZapScrapHoverCard } from './ZapScrapHoverCard'
import { KIND_POLL } from '../lib/nostr/nip88Polls'
import { KIND_ZAP_POLL } from '../lib/nostr/zapPolls'

const ZapModal = lazy(() => import('./ZapModal').then((m) => ({ default: m.ZapModal })))
const MuteWordModal = lazy(() =>
  import('./MuteWordModal').then((m) => ({ default: m.MuteWordModal })),
)
const SaveToBookmarkSetMenu = lazy(() =>
  import('./SaveToBookmarkSetMenu').then((m) => ({ default: m.SaveToBookmarkSetMenu })),
)
const QuoteNoteModal = lazy(() =>
  import('./QuoteNoteModal').then((m) => ({ default: m.QuoteNoteModal })),
)
const EventInspectorModal = lazy(() =>
  import('./EventInspectorModal').then((m) => ({ default: m.EventInspectorModal })),
)
const ScrupleQrModal = lazy(() =>
  import('./ScrupleQrModal').then((m) => ({ default: m.ScrupleQrModal })),
)

const EMPTY_USER_EMOJI_PACKS: readonly UserNip30Pack[] = []

const requestedQuotes = new Set<string>()
const requestedParents = new Set<string>()
const parentBatchQueue = new Set<string>()
let parentBatchTimer: ReturnType<typeof setTimeout> | null = null

function flushParentBatch() {
  parentBatchTimer = null
  const batch = [...parentBatchQueue].slice(0, 40)
  for (const id of batch) parentBatchQueue.delete(id)
  if (parentBatchQueue.size > 0) {
    parentBatchTimer = setTimeout(flushParentBatch, 150)
  }
  if (batch.length === 0) return
  const st = useNostrStore.getState()
  const relays = [
    ...new Set([...useSettingsStore.getState().getReadRelays(), ...st.userReadRelays]),
  ].slice(0, 8)
  void nostrPool.query(relays, { ids: batch }, 3500).then((evs) => {
    const store = useNostrStore.getState()
    for (const ev of evs) store.ingestEvent(ev)
    if (evs.length > 0) void store.fetchProfiles(evs.map((e) => e.pubkey))
  })
}

function queueParentEventFetch(eventId: string) {
  if (!eventId || requestedParents.has(eventId)) return
  if (useNostrStore.getState().events[eventId]) return
  requestedParents.add(eventId)
  parentBatchQueue.add(eventId)
  if (parentBatchTimer) return
  parentBatchTimer = setTimeout(flushParentBatch, 150)
}

const prefetchedProfilePubkeys = new Set<string>()
const prefetchedThreadIds = new Set<string>()

function prefetchProfileOnIntent(pubkey: string): void {
  const clean = pubkey.toLowerCase()
  if (!clean || prefetchedProfilePubkeys.has(clean)) return
  const store = useNostrStore.getState()
  if (store.profiles[clean]) {
    prefetchedProfilePubkeys.add(clean)
    return
  }
  prefetchedProfilePubkeys.add(clean)
  if (prefetchedProfilePubkeys.size > 400) prefetchedProfilePubkeys.clear()
  void store.fetchProfiles([clean])
}

function prefetchThreadOnIntent(eventId: string): void {
  const clean = eventId.toLowerCase()
  if (!clean || prefetchedThreadIds.has(clean)) return
  prefetchedThreadIds.add(clean)
  if (prefetchedThreadIds.size > 400) prefetchedThreadIds.clear()
  const store = useNostrStore.getState()
  const relays = [
    ...new Set([
      ...useSettingsStore.getState().getReadRelays(),
      ...store.userReadRelays,
    ]),
  ].slice(0, 6)
  if (relays.length === 0) return
  void nostrPool
    .queryFast(relays, [{ kinds: [1, 1111], '#e': [clean], limit: 25 }], {
      maxWaitMs: 1800,
      eoseGraceMs: 250,
    })
    .then((evs) => {
      if (evs.length > 0) useNostrStore.getState().ingestEventsBatch(evs as Event[])
    })
    .catch(() => {})
}

const LONG_NOTE_CHAR_LIMIT = 900
const LONG_NOTE_LINE_LIMIT = 12

const EMPTY_EMOJI_COUNTS: Record<string, number> = {}
const EMPTY_EMOJI_URLS: Record<string, string> = {}
const EMPTY_USER_REACTIONS: Record<string, true> = {}

interface NoteCardProps {
  event: Event
  repostedByPubkey?: string
  repostBlockHeight?: number | null
  hideParentPreview?: boolean
  showWotBadge?: boolean
  priorityMedia?: boolean
}

/** Isolated mention chip so profile updates only re-render this chip, never the whole feed. */
const MentionChip = memo(function MentionChip({
  pubkey,
  bech32,
}: {
  pubkey: string
  bech32: string
}) {
  const profile = useNostrStore((s) => s.profiles[pubkey])
  const label = profile?.display_name || profile?.name || `${bech32.slice(0, 12)}…`
  return (
    <Link
      to={`/p/${pubkey}`}
      className="text-fw-accent-text hover:underline font-medium"
    >
      @{label}
    </Link>
  )
})

/** Rich inline livestream card inside a note: click Play to watch HLS right inside the note, or footer to open full stream & chat. */
const LiveStreamEmbedCard = memo(function LiveStreamEmbedCard({
  hostPubkey,
  dTag,
  bech32,
}: {
  hostPubkey: string
  dTag: string
  bech32: string
}) {
  const navigate = useNavigate()
  const aTag = buildLiveATag(hostPubkey, dTag)
  const entry = useLiveStore((s) => s.liveStreams[aTag])
  const markStreamOffline = useLiveStore((s) => s.markStreamOffline)
  const markStreamOnline = useLiveStore((s) => s.markStreamOnline)
  const openMiniPlayer = useLiveStore((s) => s.openMiniPlayer)
  const isInMiniPlayer = useLiveStore((s) => s.miniPlayers.some((m) => m.aTag === aTag))
  const hasMiniPlayer = useLiveStore((s) => s.miniPlayers.length > 0)
  const audioOwner = useLiveStore((s) => s.audioOwner)
  const setAudioOwner = useLiveStore((s) => s.setAudioOwner)
  const playingInline = useLiveStore((s) => s.activeInlineStreamKey === aTag)
  const setActiveInlineStream = useLiveStore((s) => s.setActiveInlineStream)
  const inlineMediaPlayback = useSettingsStore((s) => s.inlineMediaPlayback)
  const hoverStreamPreview = useSettingsStore((s) => s.hoverStreamPreview)
  const mobileDataSaving = useSettingsStore((s) => s.mobileDataSaving)
  const displayPk = entry?.activity.streamerPubkey || entry?.activity.hostPubkey || hostPubkey
  const profile = useNostrStore((s) => s.profiles[displayPk])
  const [thumbFailed, setThumbFailed] = useState(false)
  const [lockedStreamUrl, setLockedStreamUrl] = useState<string | null>(null)
  const [hoverActive, setHoverActive] = useState(false)
  const [previewStatus, setPreviewStatus] = useState<HoverPreviewStatus | null>(null)
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    if (!inlineMediaPlayback && playingInline) {
      setActiveInlineStream(null)
    }
  }, [inlineMediaPlayback, playingInline, setActiveInlineStream])

  useEffect(() => {
    if (!playingInline) setLockedStreamUrl(null)
  }, [playingInline])

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
    }
  }, [])

  const hostName = profile?.display_name || profile?.name || `${displayPk.slice(0, 10)}…`
  const title = entry?.activity.title || `Live Stream (${dTag.slice(0, 24)})`
  const thumb = entry?.activity.image
  const liveStreamUrl = entry?.activity.streamingUrl || entry?.activity.recordingUrl
  const effectivePlayUrl = playingInline ? lockedStreamUrl || liveStreamUrl : liveStreamUrl
  const isLive = entry?.activity.status === 'live'
  const viewers = entry?.activity.currentParticipants

  const startHoverPreview = () => {
    if (
      !hoverStreamPreview ||
      mobileDataSaving ||
      isConnectionSaveData() ||
      !liveStreamUrl ||
      playingInline ||
      isInMiniPlayer
    ) {
      return
    }
    if (typeof window !== 'undefined' && window.matchMedia && !window.matchMedia('(hover: hover)').matches) {
      return
    }
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current)
    hoverTimerRef.current = setTimeout(() => {
      hoverTimerRef.current = null
      setHoverActive(true)
    }, 350)
  }

  const stopHoverPreview = () => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current)
      hoverTimerRef.current = null
    }
    setHoverActive(false)
    setPreviewStatus(null)
  }

  const handleActivateStream = () => {
    stopHoverPreview()
    if (inlineMediaPlayback && liveStreamUrl) {
      setLockedStreamUrl(liveStreamUrl)
      setActiveInlineStream(aTag)
    } else {
      navigate(`/live/${bech32}`)
    }
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="group mt-2.5 rounded-xl overflow-hidden border border-fw-primary/40 hover:border-fw-primary bg-fw-surface-1 transition"
    >
      {playingInline && inlineMediaPlayback && effectivePlayUrl ? (
        <HlsVideoPlayer
          key={aTag}
          streamUrl={effectivePlayUrl}
          posterUrl={thumb}
          title={title}
          sourceLabel={formatAudioSourceLabel(hostName, title, effectivePlayUrl)}
          isLive={isLive}
          autoStart
          forceMuted={hasMiniPlayer ? audioOwner !== 'main' : undefined}
          onRequestFocus={hasMiniPlayer ? () => setAudioOwner('main') : undefined}
          onPopOut={() => {
            openMiniPlayer({
              aTag,
              naddr: bech32,
              streamUrl: effectivePlayUrl,
              posterUrl: thumb,
              title,
              hostName,
              isLive,
            })
          }}
          onPlaybackReady={() => markStreamOnline(aTag)}
          onStreamOffline={() => markStreamOffline(aTag)}
        />
      ) : liveStreamUrl ? (
        <div
          onMouseEnter={startHoverPreview}
          onMouseLeave={stopHoverPreview}
          className="relative z-[6] aspect-video max-h-72 w-full bg-fw-surface-0 overflow-hidden"
        >
          <button
            type="button"
            onClick={handleActivateStream}
            className="block w-full h-full cursor-pointer text-left"
            aria-label={inlineMediaPlayback ? `Play ${title} inline` : `Open ${title} in player`}
          >
            {thumb && !thumbFailed && inlineMediaPlayback && !mobileDataSaving ? (
              <img
                src={thumb}
                alt={title}
                loading="lazy"
                referrerPolicy="no-referrer"
                onError={() => setThumbFailed(true)}
                className="w-full h-full object-cover group-hover:scale-[1.02] transition duration-300"
              />
            ) : (
              <div className="w-full h-full bg-gradient-to-br from-neutral-900 via-fw-surface-2 to-fw-surface-0 flex items-center justify-center">
                <Avatar src={profile?.picture} pubkey={displayPk} name={hostName} size="lg" />
              </div>
            )}
          </button>
          {hoverActive && !isInMiniPlayer && (
            <LiveHoverPreview
              streamUrl={liveStreamUrl}
              sourceLabel={formatAudioSourceLabel(hostName, title, liveStreamUrl)}
              rightOffset
              onStatusChange={setPreviewStatus}
              onAutoStop={stopHoverPreview}
            />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-black/25 pointer-events-none" />
          {/* Center play controls: Big Yellow Full Play + smaller Red Mini Play (Mini-player) */}
          <div
            className={`absolute inset-0 z-20 flex items-center justify-center gap-2.5 transition pointer-events-none ${
              previewStatus === 'playing'
                ? 'opacity-0 group-hover:opacity-100 focus-within:opacity-100'
                : 'opacity-100'
            }`}
          >
            <button
              type="button"
              onClick={handleActivateStream}
              title={inlineMediaPlayback ? `Play ${title}` : `Open ${title} on Live screen`}
              aria-label={inlineMediaPlayback ? `Play ${title}` : `Open ${title} on Live screen`}
              className={`pointer-events-auto w-12 h-12 rounded-full text-black flex flex-col items-center justify-center gap-[1px] border border-yellow-200/70 shadow-xl transition hover:scale-105 cursor-pointer ${
                previewStatus === 'playing'
                  ? 'bg-yellow-400/85 hover:bg-yellow-400 backdrop-blur-xs'
                  : 'bg-yellow-400/95 hover:bg-yellow-300'
              }`}
            >
              <Play className="w-4 h-4 fill-black ml-0.5" />
              <span className="text-[9px] font-extrabold leading-none tracking-tight">Full</span>
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.preventDefault()
                e.stopPropagation()
                stopHoverPreview()
                openMiniPlayer({
                  aTag,
                  naddr: bech32,
                  streamUrl: liveStreamUrl,
                  posterUrl: thumb,
                  title,
                  hostName,
                  isLive,
                })
              }}
              title="Open in Mini-player"
              aria-label={`Play ${title} in mini-player`}
              className="pointer-events-auto w-9 h-9 rounded-full bg-red-600/90 hover:bg-red-500 border border-red-300/50 backdrop-blur-xs text-white flex flex-col items-center justify-center gap-[1px] shadow-xl transition hover:scale-105 cursor-pointer"
            >
              <Play className="w-3 h-3 fill-white ml-0.5" />
              <span className="text-[8px] font-bold leading-none tracking-tight">Mini</span>
            </button>
          </div>
          <span className="absolute top-2.5 left-2.5 z-10 px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold tracking-wider uppercase flex items-center gap-1 shadow pointer-events-none">
            <Radio className="w-2.5 h-2.5 animate-pulse" />
            {isLive ? 'LIVE' : 'STREAM'}
          </span>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              stopHoverPreview()
              openMiniPlayer({
                aTag,
                naddr: bech32,
                streamUrl: liveStreamUrl,
                posterUrl: thumb,
                title,
                hostName,
                isLive,
              })
            }}
            title="Open in Mini-player"
            aria-label={`Open ${title} in mini-player`}
            className="absolute top-2 right-2 z-20 inline-flex items-center gap-1 px-1.5 py-1 rounded-md bg-black/80 hover:bg-fw-primary border border-white/20 text-white hover:text-fw-on-primary text-[10px] font-semibold opacity-95 transition shadow cursor-pointer"
          >
            <PictureInPicture2 className="w-3 h-3" />
            <span>Mini</span>
          </button>
          {viewers !== undefined && viewers > 0 && (
            <span className="absolute bottom-2 right-2 z-10 px-2 py-0.5 rounded bg-black/80 text-[11px] font-medium text-white pointer-events-none">
              {viewers.toLocaleString()} watching
            </span>
          )}
        </div>
      ) : null}

      <Link
        to={`/live/${bech32}`}
        className="p-3 flex items-center justify-between gap-2.5 hover:bg-fw-surface-2/60 transition"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <Avatar src={profile?.picture} pubkey={displayPk} name={hostName} size="sm" />
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              {!liveStreamUrl && (
                <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[9px] font-bold uppercase flex items-center gap-1 shrink-0">
                  <Radio className="w-2.5 h-2.5 animate-pulse" />
                  LIVE
                </span>
              )}
              <span className="text-xs sm:text-sm font-semibold text-fw-text group-hover:text-fw-accent-text truncate transition">
                {title}
              </span>
            </div>
            <div className="text-[11px] text-fw-muted truncate">
              {hostName}
              {liveStreamUrl && !playingInline
                ? inlineMediaPlayback
                  ? ' · Click video to play inline'
                  : ' · Click to open player'
                : ''}
            </div>
          </div>
        </div>
        <span className="text-xs font-semibold text-fw-accent-text shrink-0">Full chat →</span>
      </Link>
    </div>
  )
})

/** Isolated quoted-note preview card with inline image, video & YouTube preview support (no nested interactive links). */
const QuotedNoteCard = memo(function QuotedNoteCard({
  eventId,
  bech32,
}: {
  eventId: string
  bech32: string
}) {
  const navigate = useNavigate()
  const quoted = useNostrStore((s) => s.events[eventId])
  const isEventMuted = useNostrStore((s) => s.isEventMuted)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const deletedByAuthor = useNostrStore((s) => s.deletedByAuthor)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const mutedHashtags = useSettingsStore((s) => s.mutedHashtags)
  const privateMutedHashtags = useSettingsStore((s) => s.privateMutedHashtags)
  const mutedWords = useSettingsStore((s) => s.mutedWords)
  const privateMutedWords = useSettingsStore((s) => s.privateMutedWords)
  const authorProfile = useNostrStore((s) =>
    quoted ? s.profiles[quoted.pubkey] : undefined,
  )
  const parsedQuote = useMemo(() => (quoted ? parseNoteContent(quoted) : null), [quoted])
  const quotedBlockHeight = useMemo(() => (quoted ? extractEventBlockHeight(quoted) : null), [quoted])
  const firstImage = parsedQuote?.media.find((m) => m.kind === 'image')
  const firstVideo = parsedQuote?.media.find((m) => m.kind === 'video')
  const firstYoutube = parsedQuote?.youtube[0]
  const firstSongLink = parsedQuote?.songLinks[0]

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

  if (hiddenQuoted) {
    return (
      <div className="my-2 pl-3 py-1 border-l-2 border-l-fw-outline-variant text-xs text-fw-muted italic">
        Quoted note hidden (muted or deleted)
      </div>
    )
  }

  return (
    <div
      onClick={(e) => {
        e.stopPropagation()
        const target = e.target as HTMLElement | null
        if (target?.closest('a, button, video, audio, iframe, input')) return
        const hints = extractNeventHintsFromBech32(bech32)
        const navState =
          hints.relays.length > 0 || hints.author
            ? {
                hintRelays: hints.relays,
                hintAuthors: hints.author ? [hints.author] : [],
              }
            : undefined
        const hasModifier = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey
        const isDesktopLg =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(min-width: 1024px)').matches
        const st = useSettingsStore.getState()
        const canOpenInPane =
          !hasModifier &&
          isDesktopLg &&
          typeof window !== 'undefined' &&
          window.location.pathname === '/' &&
          st.themeLayoutMode !== 'single-column' &&
          st.feedViewMode === 'list'
        if (canOpenInPane) {
          useThreadPaneStore.getState().openThreadInPane(eventId, {
            hintRelays: hints.relays,
            hintAuthors: hints.author ? [hints.author] : quoted ? [quoted.pubkey] : [],
          })
          return
        }
        navigate(`/e/${eventId}`, navState ? { state: navState } : undefined)
      }}
      className="block my-2 pl-3 py-1.5 border-l-2 border-l-fw-outline hover:border-l-fw-primary/70 hover:bg-fw-surface-1/50 transition text-sm cursor-pointer"
    >
      {quoted ? (
        <>
          <div className="flex items-center gap-2 mb-1.5">
            <Avatar
              src={authorProfile?.picture}
              pubkey={quoted.pubkey}
              name={authorProfile?.display_name || authorProfile?.name}
              size="sm"
            />
            <span className="text-xs font-medium text-fw-text-secondary truncate">
              <EmoteText
                text={
                  authorProfile?.display_name ||
                  authorProfile?.name ||
                  `${quoted.pubkey.slice(0, 12)}…`
                }
                emojiMap={buildEmojiMapFromRecord(authorProfile?.emojis)}
              />
            </span>
            <span className="text-[11px] text-fw-muted shrink-0">
              · {formatRelativeTime(quoted.created_at)}
            </span>
            {quotedBlockHeight !== null && (
              <>
                <span className="text-[11px] text-fw-muted shrink-0" aria-hidden="true">·</span>
                <span
                  className="text-[11px] font-mono tabular-nums text-fw-muted hover:text-fw-zap-text transition-colors shrink-0"
                  title={`Published at Bitcoin block ${quotedBlockHeight.toLocaleString()}`}
                >
                  {quotedBlockHeight.toLocaleString()}
                </span>
              </>
            )}
          </div>
          {quoted.content && (
            <p className="text-fw-text fw-quoted-note-body line-clamp-3 whitespace-pre-wrap break-words">
              <EmoteText
                text={
                  quoted.content
                    .replace(/https?:\/\/\S+\.(?:png|jpe?g|gif|webp|avif|jxl|mp4|webm|mov|m4v)([?#]\S*)?/gi, '')
                    .trim() || quoted.content
                }
                emojiMap={extractNip30EmojiMap(quoted.tags)}
              />
            </p>
          )}
          {firstImage && (
            <div className="relative z-[6] mt-2">
              <GatedMedia url={firstImage.url} kind="image">
                <img
                  src={firstImage.url}
                  alt={firstImage.alt || 'Quoted image'}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="rounded-lg max-h-72 max-w-full w-auto h-auto object-contain bg-fw-surface-0 border border-fw-outline-variant"
                />
              </GatedMedia>
            </div>
          )}
          {!firstImage && firstVideo && (
            <div className="relative z-[6] mt-2">
              <GatedMedia url={firstVideo.url} kind="video">
                <div className="rounded-lg overflow-hidden border border-fw-outline-variant">
                  <FireWispVideoPlayer
                    src={firstVideo.url}
                    poster={firstVideo.poster}
                    sourceLabel={formatAudioSourceLabel(
                      authorProfile?.display_name || authorProfile?.name,
                      firstVideo.alt || 'Quoted video',
                      firstVideo.url,
                    )}
                    notePath={`/e/${quoted.id}`}
                    compact
                    videoClassName="max-h-64 w-full object-contain bg-black"
                  />
                </div>
              </GatedMedia>
            </div>
          )}
          {!firstImage && !firstVideo && firstYoutube && (
            <div className="relative z-[6] mt-2">
              <YouTubeCard video={firstYoutube} notePath={`/e/${quoted.id}`} compact />
            </div>
          )}
          {!firstImage && !firstVideo && !firstYoutube && firstSongLink && (
            <div className="relative z-[6] mt-2">
              <SongLinkCard song={firstSongLink} compact />
            </div>
          )}
        </>
      ) : (
        <span className="text-xs text-fw-accent-text">
          Quoted note ({bech32.slice(0, 18)}…)
        </span>
      )}
    </div>
  )
})

const ReplyContextLine = memo(function ReplyContextLine({
  event,
  hideParentPreview = false,
  onOpenLightbox,
}: {
  event: Event
  hideParentPreview?: boolean
  onOpenLightbox?: (media: MediaAttachment) => void
}) {
  const navigate = useNavigate()
  const refs = useMemo(() => extractReplyRefs(event), [event])
  const replyTargetId = refs.replyId || refs.rootId
  const parentEvent = useNostrStore((s) =>
    replyTargetId ? s.events[replyTargetId] : undefined,
  )
  const isEventMuted = useNostrStore((s) => s.isEventMuted)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const deletedByAuthor = useNostrStore((s) => s.deletedByAuthor)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const mutedHashtags = useSettingsStore((s) => s.mutedHashtags)
  const privateMutedHashtags = useSettingsStore((s) => s.privateMutedHashtags)
  const mutedWords = useSettingsStore((s) => s.mutedWords)
  const privateMutedWords = useSettingsStore((s) => s.privateMutedWords)
  const fallbackPubkey = useMemo(() => {
    const pTag = event.tags.find((t) => t[0] === 'p' && t[1] && t[1] !== event.pubkey)?.[1]
    return pTag?.toLowerCase()
  }, [event])
  const parentPubkey = parentEvent?.pubkey?.toLowerCase() || fallbackPubkey
  const replyHintState = useMemo(() => {
    if (!replyTargetId) return undefined
    const targetLower = replyTargetId.toLowerCase()
    const hintRelays = event.tags
      .filter((t) => t[0] === 'e' && t[1]?.toLowerCase() === targetLower && t[2])
      .map((t) => t[2])
    const hintAuthors: string[] = []
    for (const t of event.tags) {
      if (t[0] === 'e' && t[1]?.toLowerCase() === targetLower && t[4] && /^[0-9a-f]{64}$/i.test(t[4])) {
        const pk = t[4].toLowerCase()
        if (!hintAuthors.includes(pk)) hintAuthors.push(pk)
      }
      if (t[0] === 'p' && t[1] && /^[0-9a-f]{64}$/i.test(t[1])) {
        const pk = t[1].toLowerCase()
        if (!hintAuthors.includes(pk)) hintAuthors.push(pk)
      }
      if (hintAuthors.length >= 6) break
    }
    if (hintRelays.length === 0 && hintAuthors.length === 0) return undefined
    return { hintRelays, hintAuthors }
  }, [event.tags, replyTargetId])
  const parentProfile = useNostrStore((s) =>
    parentPubkey ? s.profiles[parentPubkey] : undefined,
  )

  useEffect(() => {
    if (!hideParentPreview && replyTargetId && !parentEvent) {
      queueParentEventFetch(replyTargetId)
    }
  }, [hideParentPreview, replyTargetId, parentEvent])

  const hiddenParent = useMemo(() => {
    if (!parentEvent) return false
    return isEventDeleted(parentEvent) || isEventMuted(parentEvent)
  }, [
    parentEvent,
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

  const parsedParent = useMemo(
    () => (!hideParentPreview && parentEvent && !hiddenParent ? parseNoteContent(parentEvent) : null),
    [hideParentPreview, parentEvent, hiddenParent],
  )

  if (!replyTargetId) return null

  const label =
    parentProfile?.display_name ||
    parentProfile?.name ||
    (parentPubkey ? `${parentPubkey.slice(0, 10)}…` : 'a note')

  if (hideParentPreview || !parentEvent || hiddenParent) {
    return (
      <div className="flex items-center gap-1 text-xs text-fw-muted mb-1">
        <CornerDownRight className="w-3 h-3 shrink-0" />
        <span>Replying to</span>
        <Link
          to={`/e/${replyTargetId}`}
          state={replyHintState}
          onClick={(e) => {
            e.stopPropagation()
            const hasModifier = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey
            const isDesktopLg =
              typeof window !== 'undefined' &&
              typeof window.matchMedia === 'function' &&
              window.matchMedia('(min-width: 1024px)').matches
            const st = useSettingsStore.getState()
            if (
              !hasModifier &&
              isDesktopLg &&
              typeof window !== 'undefined' &&
              window.location.pathname === '/' &&
              st.themeLayoutMode !== 'single-column' &&
              st.feedViewMode === 'list'
            ) {
              e.preventDefault()
              useThreadPaneStore.getState().openThreadInPane(replyTargetId, {
                hintRelays: replyHintState?.hintRelays,
                hintAuthors: replyHintState?.hintAuthors,
              })
            }
          }}
          className="text-fw-accent-text/90 hover:underline truncate max-w-[220px]"
        >
          @{label}
        </Link>
      </div>
    )
  }

  const parentSnippet = (parentEvent.content || '')
    .replace(/https?:\/\/\S+\.(?:png|jpe?g|gif|webp|avif|jxl|mp4|webm|mov|m4v)([?#]\S*)?/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  const parentImage = parsedParent?.media.find((m) => m.kind === 'image')
  const parentVideo = parsedParent?.media.find((m) => m.kind === 'video')
  const parentYoutube = parsedParent?.youtube[0]
  const parentSongLink = parsedParent?.songLinks[0]
  const hasParentMedia = Boolean(parentImage || parentVideo || parentYoutube || parentSongLink)

  return (
    <div
      onClick={(e) => {
        e.stopPropagation()
        const target = e.target as HTMLElement | null
        if (target?.closest('a, button, img, video, audio, iframe, input')) return
        const hasModifier = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey
        const isDesktopLg =
          typeof window !== 'undefined' &&
          typeof window.matchMedia === 'function' &&
          window.matchMedia('(min-width: 1024px)').matches
        const st = useSettingsStore.getState()
        if (
          !hasModifier &&
          isDesktopLg &&
          typeof window !== 'undefined' &&
          window.location.pathname === '/' &&
          st.themeLayoutMode !== 'single-column' &&
          st.feedViewMode === 'list'
        ) {
          useThreadPaneStore.getState().openThreadInPane(replyTargetId, {
            hintRelays: replyHintState?.hintRelays,
            hintAuthors: replyHintState?.hintAuthors ?? (parentEvent ? [parentEvent.pubkey] : []),
          })
          return
        }
        navigate(`/e/${replyTargetId}`, replyHintState ? { state: replyHintState } : undefined)
      }}
      className="block mt-1.5 mb-2 pl-3 py-1 border-l-2 border-l-fw-primary/70 hover:border-l-fw-primary hover:bg-fw-surface-1/50 transition group cursor-pointer"
    >
      <div className="flex items-center gap-1.5 text-[11px] text-fw-muted mb-1">
        <CornerDownRight className="w-3 h-3 text-fw-accent-text shrink-0" />
        <Avatar
          src={parentProfile?.picture}
          pubkey={parentEvent.pubkey}
          name={label}
          size="sm"
        />
        <span className="font-semibold text-fw-text-secondary group-hover:text-fw-text truncate">
          {label}
        </span>
        <span className="text-fw-muted shrink-0">
          · {formatRelativeTime(parentEvent.created_at)}
        </span>
      </div>

      {(parentSnippet || !hasParentMedia) && (
        <p className="text-xs text-fw-text-secondary line-clamp-3 leading-relaxed break-words">
          {parentSnippet || 'View original note'}
        </p>
      )}

      {parentImage && (
        <div className="relative z-[6] mt-2">
          <GatedMedia url={parentImage.url} kind="image">
            <img
              src={parentImage.url}
              alt={parentImage.alt || 'Original note image'}
              loading="lazy"
              referrerPolicy="no-referrer"
              onClick={(e) => {
                e.stopPropagation()
                if (onOpenLightbox) {
                  onOpenLightbox(parentImage)
                } else {
                  navigate(`/e/${replyTargetId}`, replyHintState ? { state: replyHintState } : undefined)
                }
              }}
              className="rounded-lg max-h-72 max-w-full w-auto h-auto object-contain bg-fw-surface-0 border border-fw-outline-variant hover:border-fw-primary/60 transition cursor-zoom-in"
            />
          </GatedMedia>
        </div>
      )}

      {!parentImage && parentVideo && (
        <div className="relative z-[6] mt-2 rounded-lg overflow-hidden border border-fw-outline-variant">
          <GatedMedia url={parentVideo.url} kind="video">
            <FireWispVideoPlayer
              src={parentVideo.url}
              poster={parentVideo.poster}
              sourceLabel={formatAudioSourceLabel(
                label,
                parentVideo.alt || 'Reply video',
                parentVideo.url,
              )}
              notePath={`/e/${replyTargetId}`}
              compact
              videoClassName="max-h-64 w-full object-contain bg-black"
            />
          </GatedMedia>
        </div>
      )}

      {!parentImage && !parentVideo && parentYoutube && (
        <div className="relative z-[6] mt-2">
          <YouTubeCard video={parentYoutube} notePath={`/e/${replyTargetId}`} compact />
        </div>
      )}
      {!parentImage && !parentVideo && !parentYoutube && parentSongLink && (
        <div className="relative z-[6] mt-2">
          <SongLinkCard song={parentSongLink} compact />
        </div>
      )}
    </div>
  )
})

export const NoteCard = memo(function NoteCard({
  event,
  repostedByPubkey,
  repostBlockHeight,
  hideParentPreview = false,
  showWotBadge = false,
  priorityMedia = false,
}: NoteCardProps) {
  const t = useT()
  const navigate = useNavigate()
  const profile = useNostrStore((s) => s.profiles[event.pubkey])
  const reposterProfile = useNostrStore((s) =>
    repostedByPubkey ? s.profiles[repostedByPubkey] : undefined,
  )
  const replyCount = useNostrStore((s) => s.replyCounts[event.id] || 0)
  const reactionCount = useNostrStore((s) => s.reactionCounts[event.id] || 0)
  const emojiCounts = useNostrStore(
    (s) => s.reactionEmojiCounts[event.id] ?? EMPTY_EMOJI_COUNTS,
  )
  const emojiUrls = useNostrStore(
    (s) => s.reactionEmojiUrls[event.id] ?? EMPTY_EMOJI_URLS,
  )
  const liked = useNostrStore((s) => Boolean(s.userLiked[event.id]))
  const myReactions = useNostrStore(
    (s) => s.userReactions[event.id] ?? EMPTY_USER_REACTIONS,
  )
  const repostCount = useNostrStore((s) => s.repostCounts[event.id] || 0)
  const quoteCount = useNostrStore((s) => s.quoteCounts[event.id] || 0)
  const userReposted = useNostrStore((s) => (s.userRepostIds[event.id]?.length || 0) > 0)
  const zapSats = useNostrStore((s) => s.zapTotalsSats[event.id] || 0)
  const zapReceipts = useNostrStore((s) => s.zapReceiptsByNote[event.id])
  const bookmarked = useNostrStore((s) => s.bookmarks.includes(event.id))
  const toggleLike = useNostrStore((s) => s.toggleLike)
  const toggleRepost = useNostrStore((s) => s.toggleRepost)
  const toggleBookmark = useNostrStore((s) => s.toggleBookmark)
  const toggleFollow = useNostrStore((s) => s.toggleFollow)
  const blockPubkey = useNostrStore((s) => s.blockPubkey)
  const unblockPubkey = useNostrStore((s) => s.unblockPubkey)
  const muteHashtagGlobal = useNostrStore((s) => s.muteHashtagGlobal)
  const deleteOwnNote = useNostrStore((s) => s.deleteOwnNote)
  const blossomServers = useSettingsStore((s) => s.blossomServers)
  const isFollowingAuthor = useNostrStore((s) =>
    s.follows.includes(event.pubkey.toLowerCase()),
  )
  const myPubkey = useAuthStore((s) => s.pubkey)
  const signer = useAuthStore((s) => s.signer)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const isAuthorMuted = useSettingsStore((s) => {
    const pk = event.pubkey.toLowerCase()
    return s.mutedPubkeys.includes(pk) || s.privateMutedPubkeys.includes(pk)
  })
  const inlineMediaPlayback = useSettingsStore((s) => s.inlineMediaPlayback)
  const mobileDataSaving = useSettingsStore((s) => s.mobileDataSaving)
  const themeLayoutMode = useSettingsStore((s) => s.themeLayoutMode)
  const location = useLocation()
  const paneSelectedEventId = useThreadPaneStore((s) => s.selectedEventId)
  const openThreadInPane = useThreadPaneStore((s) => s.openThreadInPane)
  // NoteCard is never rendered inside FeedGalleryGrid, so on '/' in 3-column mode it should always
  // open threads in Pane 3 (even when Feed is on Grid while Group By Author is on Full/Compact).
  const isHomeThreeCol =
    location.pathname === '/' &&
    themeLayoutMode !== 'single-column'
  const isSelectedInPane = isHomeThreeCol && paneSelectedEventId === event.id
  const defaultEmotePack = useSettingsStore((s) => s.defaultEmotePack)
  const emotePackStandardEnabled = useSettingsStore((s) => s.emotePackStandardEnabled)
  const emotePackFireWispEnabled = useSettingsStore((s) => s.emotePackFireWispEnabled)
  const emotePackUserNip30Enabled = useSettingsStore((s) => s.emotePackUserNip30Enabled)
  const userEmojiPacks = useNostrStore((s) => s.userEmojiPacks ?? EMPTY_USER_EMOJI_PACKS)
  const hasUserEmojiPacks = emotePackUserNip30Enabled && userEmojiPacks.length > 0
  const defaultReactTab: 'standard' | 'firewisp' | 'custom' =
    defaultEmotePack === 'custom' && hasUserEmojiPacks
      ? 'custom'
      : defaultEmotePack === 'firewisp' && emotePackFireWispEnabled
        ? 'firewisp'
        : emotePackStandardEnabled
          ? 'standard'
          : emotePackFireWispEnabled
            ? 'firewisp'
            : hasUserEmojiPacks
              ? 'custom'
              : 'standard'
  const isMyNote = Boolean(myPubkey && myPubkey.toLowerCase() === event.pubkey.toLowerCase())

  const [lightboxMedia, setLightboxMedia] = useState<MediaAttachment | null>(null)
  const [altPreview, setAltPreview] = useState<string | null>(null)
  const [zapOpen, setZapOpen] = useState(false)
  const [scrupleQrOpen, setScrupleQrOpen] = useState(false)
  const [scrupleModalMode, setScrupleModalMode] = useState<'qr' | 'scrap' | 'both'>('qr')
  const [muteWordOpen, setMuteWordOpen] = useState(false)
  const [saveSetOpen, setSaveSetOpen] = useState(false)
  const [quoteOpen, setQuoteOpen] = useState(false)
  const [inspectorOpen, setInspectorOpen] = useState(false)
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false)
  const [deleteBusy, setDeleteBusy] = useState(false)
  const [mirrorStates, setMirrorStates] = useState<Record<string, 'busy' | 'done'>>({})
  const [revealedMediaUrls, setRevealedMediaUrls] = useState<Record<string, true>>({})
  const [menuOpen, setMenuOpen] = useState(false)
  const [repostMenuOpen, setRepostMenuOpen] = useState(false)
  const [reactPickerOpen, setReactPickerOpen] = useState(false)
  const [zapHoverOpen, setZapHoverOpen] = useState(false)
  const [scrapHoverOpen, setScrapHoverOpen] = useState(false)
  const [reactSearchQuery, setReactSearchQuery] = useState('')
  const [reactPackTab, setReactPackTab] = useState<'standard' | 'firewisp' | 'custom'>(
    defaultReactTab,
  )
  const [expanded, setExpanded] = useState(false)
  const [followBusy, setFollowBusy] = useState(false)
  const menuTriggerRef = useRef<HTMLButtonElement>(null)
  const repostTriggerRef = useRef<HTMLButtonElement>(null)
  const reactTriggerRef = useRef<HTMLButtonElement>(null)
  const zapTriggerRef = useRef<HTMLButtonElement>(null)
  const scrapTriggerRef = useRef<HTMLButtonElement>(null)
  const zapHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrapHoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const reactSearchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    return () => {
      if (zapHoverTimerRef.current) clearTimeout(zapHoverTimerRef.current)
      if (scrapHoverTimerRef.current) clearTimeout(scrapHoverTimerRef.current)
    }
  }, [])

  const openZapHoverSoon = () => {
    if (!zapReceipts || zapReceipts.length === 0) return
    if (zapHoverTimerRef.current) clearTimeout(zapHoverTimerRef.current)
    zapHoverTimerRef.current = setTimeout(() => setZapHoverOpen(true), 180)
  }
  const keepZapHoverOpen = () => {
    if (zapHoverTimerRef.current) clearTimeout(zapHoverTimerRef.current)
  }
  const closeZapHoverSoon = () => {
    if (zapHoverTimerRef.current) clearTimeout(zapHoverTimerRef.current)
    zapHoverTimerRef.current = setTimeout(() => setZapHoverOpen(false), 220)
  }

  const openScrapHoverSoon = () => {
    if (!scrapSummary?.receipts || scrapSummary.receipts.length === 0) return
    if (scrapHoverTimerRef.current) clearTimeout(scrapHoverTimerRef.current)
    scrapHoverTimerRef.current = setTimeout(() => setScrapHoverOpen(true), 180)
  }
  const keepScrapHoverOpen = () => {
    if (scrapHoverTimerRef.current) clearTimeout(scrapHoverTimerRef.current)
  }
  const closeScrapHoverSoon = () => {
    if (scrapHoverTimerRef.current) clearTimeout(scrapHoverTimerRef.current)
    scrapHoverTimerRef.current = setTimeout(() => setScrapHoverOpen(false), 220)
  }

  const matchingCustomReactions = useMemo(() => {
    const q = reactSearchQuery.trim()
    if (!q || !emotePackFireWispEnabled) return []
    return searchCustomEmotes(q, 15)
  }, [reactSearchQuery, emotePackFireWispEnabled])

  const matchingUserPackReactions = useMemo(() => {
    const q = reactSearchQuery.trim()
    if (!q || !hasUserEmojiPacks) return []
    return searchAllEmotes(q, userPacksToEmoteDefs(userEmojiPacks), 15)
  }, [reactSearchQuery, hasUserEmojiPacks, userEmojiPacks])

  const matchingUnicodeReactions = useMemo<UnicodeEmoteDef[]>(() => {
    const q = reactSearchQuery.trim()
    if (!q || !emotePackStandardEnabled) return []
    return searchEmotes(q, 16).filter((e): e is UnicodeEmoteDef => e.kind === 'unicode')
  }, [reactSearchQuery, emotePackStandardEnabled])

  const scrupleFromStore = useScrupleStore(
    (s) => s.addressesByPubkey[event.pubkey.toLowerCase()],
  )

  useEffect(() => {
    useScrupleStore.getState().queueScrupleLookup(event.pubkey)
  }, [event.pubkey])

  // kind:9323 L1 Scrap receipts for this note (count + total grains + "mine" highlight).
  const scrapSummary = useScrapStore((s) => s.byNote[event.id.toLowerCase()])
  useEffect(() => {
    useScrapStore.getState().queueScrapLookup(event.id)
  }, [event.id])

  const noteScrupleAddress =
    scrupleFromStore || extractScrupleAddressFromText(profile?.about) || null

  const npub = useMemo(() => encodeNpubCached(event.pubkey), [event.pubkey])
  const displayName =
    profile?.display_name || profile?.name || `${npub.slice(0, 12)}…`
  const powBits = useMemo(() => verifyEventPow(event.id, event.tags), [event.id, event.tags])
  const blockHeight = useMemo(() => extractEventBlockHeight(event), [event])
  const parsed = useMemo(() => parseNoteContent(event), [event])
  const displayedContent = useDisplayedNoteContent(event.id, event.content)
  const bodySegments = useMemo(
    () =>
      displayedContent === event.content
        ? parsed.segments
        : parseNoteContent({ content: displayedContent, tags: event.tags, kind: event.kind }).segments,
    [displayedContent, event, parsed]
  )
  const eventEmojiMap = useMemo(() => extractNip30EmojiMap(event.tags), [event.tags])
  const authorEmojiMap = useMemo(
    () => buildEmojiMapFromRecord(profile?.emojis),
    [profile?.emojis],
  )

  // Pre-check locally whether this note is a live announcement so non-announcement notes NEVER
  // re-render when global live chat/heartbeat updates arrive in useLiveStore!
  const isLiveAnnouncement = useMemo(() => {
    if (parsed.segments.some((seg) => seg.type === 'live')) return false
    const lowerContent = (event.content || '').toLowerCase()
    return (
      event.tags.some(
        (t) =>
          (t[0] === 't' && /^(livestream|letsfo_live|live)$/i.test(t[1] || '')) ||
          (t[0] === 'software' && /live/i.test(t[1] || '')),
      ) || /https?:\/\/[^\s]*\/live\b/i.test(lowerContent)
    )
  }, [event, parsed.segments])

  const [mountSec] = useState(() => Math.floor(Date.now() / 1000))

  // Select only a primitive matching aTag string (null for 99.9% of notes -> zero spurious re-renders)
  const matchedAuthorLiveATag = useLiveStore((s) => {
    if (!isLiveAnnouncement) return null
    const authorPk = event.pubkey.toLowerCase()
    for (const entry of Object.values(s.liveStreams)) {
      if (!isLiveStreamFresh(entry, mountSec)) continue
      const matchAuthor =
        entry.activity.hostPubkey.toLowerCase() === authorPk ||
        entry.activity.streamerPubkey?.toLowerCase() === authorPk
      if (!matchAuthor) continue
      if (Math.abs(event.created_at - entry.activity.createdAt) <= 4 * 3600) {
        return entry.aTagValue
      }
    }
    return null
  })

  const matchedAuthorLive = useMemo(() => {
    if (!matchedAuthorLiveATag) return null
    const entry = useLiveStore.getState().liveStreams[matchedAuthorLiveATag]
    if (!entry) return null
    return {
      hostPubkey: entry.activity.hostPubkey,
      dTag: entry.activity.dTag,
      bech32: encodeLiveNaddr(
        entry.activity.hostPubkey,
        entry.activity.dTag,
        entry.activity.relayHints,
      ),
    }
  }, [matchedAuthorLiveATag])

  const hasVisibleBody = useMemo(
    () => parsed.segments.some((seg) => seg.type !== 'text' || seg.text.trim().length > 0),
    [parsed.segments],
  )

  const isLongNote = useMemo(() => {
    const textLen = (event.content || '').length
    if (textLen > LONG_NOTE_CHAR_LIMIT) return true
    const lines = (event.content || '').split('\n').length
    return lines > LONG_NOTE_LINE_LIMIT
  }, [event.content])

  useEffect(() => {
    if (!reactPickerOpen) {
      setReactSearchQuery('')
      return
    }
    setReactPackTab(defaultReactTab)
    const isFinePointer =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: fine)').matches
    if (isFinePointer) {
      requestAnimationFrame(() => reactSearchInputRef.current?.focus())
    }
  }, [reactPickerOpen, defaultReactTab])

  // Lazily fetch quoted events & mentioned author profiles
  useEffect(() => {
    const store = useNostrStore.getState()
    const mentionedPubkeys = parsed.segments
      .filter((seg): seg is { type: 'mention'; bech32: string; pubkey: string } => seg.type === 'mention')
      .map((seg) => seg.pubkey)
    if (mentionedPubkeys.length > 0) {
      void store.fetchProfiles(mentionedPubkeys)
    }

    const missing = parsed.quotes
      .filter((qid) => !store.events[qid] && !requestedQuotes.has(qid))
      .slice(0, 4)
    if (missing.length === 0) return
    for (const qid of missing) requestedQuotes.add(qid)
    const relays = [
      ...new Set([...useSettingsStore.getState().getReadRelays(), ...store.userReadRelays]),
    ].slice(0, 8)
    void nostrPool.query(relays, { ids: missing }, 3500).then((evs) => {
      const st = useNostrStore.getState()
      for (const q of evs) st.ingestEvent(q)
      if (evs.length > 0) void st.fetchProfiles(evs.map((q) => q.pubkey))
    })
  }, [parsed.quotes, parsed.segments])

  // Click anywhere on card body opens the thread (in Pane 3 on desktop 3-column Home, or full page otherwise)
  const handleCardClick = (e: React.MouseEvent<HTMLElement>) => {
    if (e.defaultPrevented) return
    const sel = window.getSelection()?.toString()
    if (sel && sel.length > 0) return
    const target = e.target as HTMLElement | null
    if (
      target?.closest(
        'a, button, img, video, audio, iframe, input, textarea, [role="dialog"], [role="menu"]',
      )
    ) {
      return
    }
    const hasModifier = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey
    const isDesktopLg =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(min-width: 1024px)').matches
    if (!hasModifier && isHomeThreeCol && isDesktopLg) {
      openThreadInPane(event.id, { hintAuthors: [event.pubkey] })
      return
    }
    navigate(`/e/${event.id}`)
  }

  return (
    <article
      onClick={handleCardClick}
      className={`fw-note-card border-b border-fw-outline-variant px-4 py-[var(--fw-note-py,0.875rem)] hover:bg-fw-surface-2/60 transition cursor-pointer ${
        isSelectedInPane ? 'bg-fw-surface-1/80 border-l-2 border-l-fw-primary' : ''
      }`}
    >
      {repostedByPubkey && (
        <div className="flex items-center gap-1.5 text-xs text-fw-muted mb-2 pl-12">
          <Repeat2 className="w-3.5 h-3.5 text-fw-success-text" />
          <span>
            Reposted by{' '}
            <Link
              to={`/p/${repostedByPubkey}`}
              className="hover:underline text-fw-text-secondary"
            >
              {reposterProfile?.display_name ||
                reposterProfile?.name ||
                `${repostedByPubkey.slice(0, 10)}…`}
            </Link>
          </span>
          {repostBlockHeight != null && (
            <>
              <span className="text-fw-muted" aria-hidden="true">·</span>
              <span
                className="text-[11px] font-mono tabular-nums text-fw-muted hover:text-fw-zap-text transition-colors"
                title={`Reposted at Bitcoin block ${repostBlockHeight.toLocaleString()}`}
              >
                {repostBlockHeight.toLocaleString()}
              </span>
            </>
          )}
        </div>
      )}

      <div className="flex gap-3">
        <Link
          to={`/p/${event.pubkey}`}
          onPointerDown={() => prefetchProfileOnIntent(event.pubkey)}
          className="shrink-0"
        >
          <Avatar src={profile?.picture} pubkey={event.pubkey} name={displayName} />
        </Link>

        <div className="flex-1 min-w-0">
          {/* Header */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
              <Link
                to={`/p/${event.pubkey}`}
                onPointerDown={() => prefetchProfileOnIntent(event.pubkey)}
                className="font-semibold text-[15px] text-fw-text hover:underline truncate"
              >
                <EmoteText text={displayName} emojiMap={authorEmojiMap} />
              </Link>
              {profile?.nip05 && (
                <span className="text-xs text-fw-muted truncate max-w-[160px]">
                  {profile.nip05.replace(/^_@/, '')}
                </span>
              )}
              <span className="text-xs text-fw-muted">·</span>
              <Link
                to={`/e/${event.id}`}
                onPointerDown={() => prefetchThreadOnIntent(event.id)}
                onClick={(e) => {
                  const hasModifier = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey
                  const isDesktopLg =
                    typeof window !== 'undefined' &&
                    typeof window.matchMedia === 'function' &&
                    window.matchMedia('(min-width: 1024px)').matches
                  if (!hasModifier && isHomeThreeCol && isDesktopLg) {
                    e.preventDefault()
                    e.stopPropagation()
                    openThreadInPane(event.id, { hintAuthors: [event.pubkey] })
                  }
                }}
                className="text-xs text-fw-muted hover:underline"
                title={new Date(event.created_at * 1000).toLocaleString()}
              >
                {formatRelativeTime(event.created_at)}
              </Link>
              {blockHeight !== null && (
                <>
                  <span className="text-xs text-fw-muted" aria-hidden="true">·</span>
                  <span
                    className="text-[11px] font-mono tabular-nums text-fw-muted hover:text-fw-zap-text transition-colors"
                    title={`Published at Bitcoin block ${blockHeight.toLocaleString()}`}
                  >
                    {blockHeight.toLocaleString()}
                  </span>
                </>
              )}
              {powBits >= 12 && (
                <span
                  className="inline-flex items-center gap-0.5 text-[10px] px-1 py-0.5 bg-fw-zap/10 text-fw-zap-text"
                  title={`Verified NIP-13 Proof-of-Work (${powBits} leading zero bits)`}
                >
                  <Cpu className="w-2.5 h-2.5" />
                  {powBits}b
                </span>
              )}
              {showWotBadge && <WotBadge pubkey={event.pubkey} compact />}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {!isMyNote && (
                <button
                  type="button"
                  disabled={followBusy}
                  onClick={async (e) => {
                    e.stopPropagation()
                    if (followBusy) return
                    setFollowBusy(true)
                    try {
                      await toggleFollow(event.pubkey)
                    } finally {
                      setFollowBusy(false)
                    }
                  }}
                  title={isFollowingAuthor ? `Unfollow ${displayName}` : `Follow ${displayName}`}
                  aria-label={isFollowingAuthor ? `Unfollow ${displayName}` : `Follow ${displayName}`}
                  className={`px-2 py-1 text-[11px] font-medium flex items-center gap-1 transition cursor-pointer disabled:opacity-50 ${
                    isFollowingAuthor
                      ? 'bg-fw-surface-2/75 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text'
                      : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-fw-following-text'
                  }`}
                >
                  {isFollowingAuthor ? (
                    <>
                      <UserMinus className="w-3 h-3" />
                      <span>{followBusy ? '…' : 'Following'}</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-3 h-3" />
                      <span>{followBusy ? '…' : 'Follow'}</span>
                    </>
                  )}
                </button>
              )}

              {!isMyNote && (
                <AddToListButton pubkey={event.pubkey} displayName={displayName} variant="compact" />
              )}

              <div className="relative">
                <button
                  ref={menuTriggerRef}
                  type="button"
                  onClick={() => setMenuOpen((o) => !o)}
                  className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
                  aria-label={t('note.more_options')}
                  aria-expanded={menuOpen}
                >
                  <MoreHorizontal className="w-4 h-4" />
                </button>
                <AnchoredPopover
                  isOpen={menuOpen}
                  anchorRef={menuTriggerRef}
                  onClose={() => setMenuOpen(false)}
                  preferredPlacement="bottom"
                  align="right"
                  role="menu"
                  ariaLabel={t('note.more_options')}
                  className="w-52 rounded-xl bg-fw-surface-2 border border-fw-outline-variant shadow-xl py-1 text-xs"
                >
                    {!isMyNote && (
                      <button
                        type="button"
                        disabled={followBusy}
                        onClick={async () => {
                          if (followBusy) return
                          setFollowBusy(true)
                          setMenuOpen(false)
                          try {
                            await toggleFollow(event.pubkey)
                          } finally {
                            setFollowBusy(false)
                          }
                        }}
                        className="w-full px-3 py-2 text-left text-fw-text-secondary hover:bg-fw-surface-3 hover:text-fw-accent-text font-medium flex items-center gap-2 cursor-pointer disabled:opacity-50"
                      >
                        {isFollowingAuthor ? (
                          <>
                            <UserMinus className="w-3.5 h-3.5 text-fw-accent-text" />
                            <span className="truncate">Unfollow {displayName}</span>
                          </>
                        ) : (
                          <>
                            <UserPlus className="w-3.5 h-3.5 text-fw-accent-text" />
                            <span className="truncate">Follow {displayName}</span>
                          </>
                        )}
                      </button>
                    )}
                    <button
                      onClick={() => {
                        setSaveSetOpen(true)
                        setMenuOpen(false)
                      }}
                      className="w-full px-3 py-2 text-left text-fw-accent-text hover:bg-fw-surface-3 font-medium flex items-center gap-2 cursor-pointer"
                    >
                      <Bookmark className="w-3.5 h-3.5" />
                      Save to bookmark list…
                    </button>
                    <button
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(nip19.noteEncode(event.id))
                          useNostrStore.getState().setToast('Copied note ID')
                        } catch {
                          useNostrStore.getState().setToast('Clipboard permission unavailable')
                        }
                        setMenuOpen(false)
                      }}
                      className="w-full px-3 py-2 text-left text-fw-text-secondary hover:bg-fw-surface-3 flex items-center gap-2 cursor-pointer"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Copy note ID
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setInspectorOpen(true)
                        setMenuOpen(false)
                      }}
                      className="w-full px-3 py-2 text-left text-fw-text-secondary hover:bg-fw-surface-3 flex items-center gap-2 cursor-pointer"
                    >
                      <FileCode2 className="w-3.5 h-3.5" />
                      Inspect raw event
                    </button>
                    {signer?.canSign && parsed.media.length > 0 && (
                      <button
                        type="button"
                        onClick={async () => {
                          setMenuOpen(false)
                          const target = parsed.media[0]
                          if (!target) return
                          setMirrorStates((prev) => ({ ...prev, [target.url]: 'busy' }))
                          try {
                            const res = await mirrorMediaToBlossom(
                              target.url,
                              signer,
                              blossomServers,
                              { sha256: target.sha256, mimeType: target.mime },
                            )
                            setMirrorStates((prev) => ({ ...prev, [target.url]: 'done' }))
                            useNostrStore
                              .getState()
                              .setToast(`Mirrored to ${formatBlossomHost(res.server)}`)
                          } catch (err) {
                            setMirrorStates((prev) => {
                              const next = { ...prev }
                              delete next[target.url]
                              return next
                            })
                            useNostrStore
                              .getState()
                              .setToast(err instanceof Error ? err.message : 'Mirror failed')
                          }
                        }}
                        className="w-full px-3 py-2 text-left text-fw-accent-text hover:bg-fw-surface-3 font-medium flex items-center gap-2 cursor-pointer"
                      >
                        <CloudUpload className="w-3.5 h-3.5 shrink-0" />
                        Mirror media to Blossom
                      </button>
                    )}
                    {isMyNote && event.kind !== 5 && (
                      <>
                        <div className="my-1 border-t border-fw-outline-variant" />
                        <button
                          type="button"
                          onClick={() => {
                            setDeleteConfirmOpen(true)
                            setMenuOpen(false)
                          }}
                          className="w-full px-3 py-2 text-left text-fw-error-text hover:bg-fw-error-container/50 font-medium flex items-center gap-2 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0" />
                          Delete note…
                        </button>
                      </>
                    )}
                    {!isMyNote && (
                      <>
                        <div className="my-1 border-t border-fw-outline-variant" />
                        <button
                          onClick={() => {
                            setMuteWordOpen(true)
                            setMenuOpen(false)
                          }}
                          className="w-full px-3 py-2 text-left text-fw-accent-text hover:bg-fw-surface-3 font-medium flex items-center gap-2 cursor-pointer"
                        >
                          <VolumeX className="w-3.5 h-3.5 shrink-0" />
                          Mute word / domain…
                        </button>
                        <button
                          onClick={() => {
                            if (isAuthorMuted) {
                              void unblockPubkey(event.pubkey, displayName)
                            } else {
                              void blockPubkey(event.pubkey, displayName)
                            }
                            setMenuOpen(false)
                          }}
                          className="w-full px-3 py-2 text-left text-fw-error-text hover:bg-fw-error-container/50 font-medium flex items-center gap-2 cursor-pointer"
                        >
                          <Ban className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">
                            {isAuthorMuted ? `Unblock ${displayName}` : `Block / Mute ${displayName}`}
                          </span>
                        </button>
                      </>
                    )}
                </AnchoredPopover>
              </div>
            </div>
          </div>

          <ReplyContextLine
            event={event}
            hideParentPreview={hideParentPreview}
            onOpenLightbox={setLightboxMedia}
          />

          {/* Body segments (collapses long walls of text cleanly) */}
          {hasVisibleBody && (
            <div className="relative">
              <div
                className={`mt-1.5 fw-note-body text-fw-text whitespace-pre-wrap break-words ${
                  isLongNote && !expanded ? 'max-h-72 overflow-hidden' : ''
                }`}
              >
                {(() => {
                  let blossomProbeCount = 0
                  return bodySegments.map((seg, i) => {
                    if (seg.type === 'text') {
                      return <EmoteText key={i} text={seg.text} emojiMap={eventEmojiMap} />
                    }
                    if (seg.type === 'link') {
                      const publicHttps = sanitizePublicHttpsUrl(seg.url)
                      if (publicHttps && isBlossomHexUrl(publicHttps) && blossomProbeCount < 6) {
                        blossomProbeCount += 1
                        return (
                          <BlossomBlobMedia
                            key={i}
                            url={publicHttps}
                            display={seg.display}
                            onOpenLightbox={setLightboxMedia}
                            variant="note"
                            authorPubkey={event.pubkey}
                            notePath={`/e/${event.id}`}
                          />
                        )
                      }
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
                      <span key={i} className="inline-flex items-center group">
                        <Link
                          to={`/search?q=${encodeURIComponent('#' + seg.tag)}`}
                          className="text-fw-accent-text hover:underline"
                        >
                          #{seg.tag}
                        </Link>
                        <button
                          type="button"
                          onClick={() => void muteHashtagGlobal(seg.tag)}
                          title={`Mute #${seg.tag}`}
                          aria-label={`Mute hashtag ${seg.tag}`}
                          className="ml-0.5 opacity-0 group-hover:opacity-100 text-fw-muted hover:text-fw-error-text transition cursor-pointer"
                        >
                          <VolumeX className="w-3 h-3" />
                        </button>
                      </span>
                    )
                  }
                  if (seg.type === 'mention') {
                    return <MentionChip key={i} pubkey={seg.pubkey} bech32={seg.bech32} />
                  }
                  if (seg.type === 'quote' && seg.eventId) {
                    return <QuotedNoteCard key={i} eventId={seg.eventId} bech32={seg.bech32} />
                  }
                  if (seg.type === 'live') {
                    return (
                      <LiveStreamEmbedCard
                        key={i}
                        hostPubkey={seg.hostPubkey}
                        dTag={seg.dTag}
                        bech32={seg.bech32}
                      />
                    )
                  }
                  if (seg.type === 'music') {
                    return (
                      <NostrMusicCard
                        key={i}
                        kind={seg.kind}
                        pubkey={seg.pubkey}
                        dTag={seg.dTag}
                        bech32={seg.bech32}
                        relays={seg.relays}
                      />
                    )
                  }
                    return null
                  })
                })()}
              </div>
              {isLongNote && !expanded && (
                <div className="pt-4 -mt-10 relative bg-gradient-to-t from-fw-surface-0 via-fw-surface-0/90 to-transparent">
                  <button
                    type="button"
                    onClick={() => setExpanded(true)}
                    className="text-xs font-semibold text-fw-accent-text hover:underline cursor-pointer"
                  >
                    {t('note.show_more')}
                  </button>
                </div>
              )}
            </div>
          )}

          <NoteTranslationRow eventId={event.id} content={event.content} />

          {/* Author's active livestream preview card for #livestream / /live announcement notes */}
          {matchedAuthorLive && (
            <LiveStreamEmbedCard
              hostPubkey={matchedAuthorLive.hostPubkey}
              dTag={matchedAuthorLive.dTag}
              bech32={matchedAuthorLive.bech32}
            />
          )}

          {/* Media gallery with NIP-92 ALT badges */}
          {parsed.media.length > 0 && (
            <div
              className={`relative z-[6] mt-2.5 grid gap-2 ${
                parsed.media.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
              }`}
            >
              {parsed.media.map((m, mediaIdx) => {
                const holdBackAutoLoad =
                  (!inlineMediaPlayback || mobileDataSaving) && !revealedMediaUrls[m.url]
                if (holdBackAutoLoad) {
                  const kindLabel =
                    m.kind === 'video' ? 'Video' : m.kind === 'audio' ? 'Audio' : 'Image'
                  const sizeLabel = m.size ? formatByteSize(m.size) : ''
                  return (
                    <div
                      key={m.url}
                      onClick={(e) => e.stopPropagation()}
                      className="relative rounded-xl border border-fw-outline-variant bg-fw-surface-1 px-3.5 py-3 flex items-center justify-between gap-2 text-xs"
                    >
                      <span className="text-fw-text-secondary font-medium truncate">
                        {sizeLabel ? `${kindLabel} · ${sizeLabel}` : kindLabel}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setRevealedMediaUrls((prev) => ({ ...prev, [m.url]: true }))
                        }
                        className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-fw-accent-text font-semibold shrink-0 cursor-pointer"
                      >
                        Load {kindLabel.toLowerCase()}
                      </button>
                    </div>
                  )
                }
                return (
                  <div
                    key={m.url}
                    className="relative rounded-xl overflow-hidden border border-fw-outline-variant bg-black flex items-center justify-center"
                  >
                    {m.kind === 'image' && (
                      <BlossomImage
                        src={m.url}
                        sha256={m.sha256}
                        authorPubkey={event.pubkey}
                        priority={priorityMedia && mediaIdx === 0}
                        alt={m.alt || 'Note image'}
                        width={m.width}
                        height={m.height}
                        style={
                          m.width && m.height ? { aspectRatio: `${m.width} / ${m.height}` } : undefined
                        }
                        onClick={() => setLightboxMedia(m)}
                        className={`${
                          parsed.media.length === 1
                            ? 'max-h-[var(--fw-note-media-max-h,620px)] max-w-full w-auto h-auto'
                            : 'max-h-80 w-full'
                        } object-contain cursor-zoom-in`}
                      />
                    )}
                    {m.kind === 'video' && (
                      <FireWispVideoPlayer
                        src={m.url}
                        poster={m.poster}
                        sourceLabel={formatAudioSourceLabel(
                          displayName,
                          m.alt || 'Video note',
                          m.url,
                        )}
                        notePath={`/e/${event.id}`}
                        videoClassName="w-full max-h-[560px] object-contain bg-black"
                      />
                    )}
                    {m.kind === 'audio' && (
                      <audio
                        src={m.url}
                        controls
                        preload="none"
                        onPlay={(e) => {
                          const st = useSettingsStore.getState()
                          e.currentTarget.muted = st.mediaMuted || st.mediaVolume <= 0
                          e.currentTarget.volume = Math.min(1, st.mediaVolume)
                          reportVideoSoundActive(
                            e.currentTarget,
                            !e.currentTarget.muted && st.mediaVolume > 0,
                            formatAudioSourceLabel(displayName, m.alt || 'Audio note', m.url),
                          )
                        }}
                        onPause={(e) => reportVideoSoundActive(e.currentTarget, false)}
                        onEnded={(e) => reportVideoSoundActive(e.currentTarget, false)}
                        className="w-full p-2"
                      />
                    )}
                    {m.alt && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          setAltPreview(altPreview === m.alt ? null : m.alt || null)
                        }}
                        className="absolute bottom-2 left-2 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-bold tracking-wide text-fw-zap-text border border-white/15 hover:bg-black cursor-pointer"
                        title="Show image alt text"
                        aria-label="Show image alt text"
                      >
                        ALT
                      </button>
                    )}
                    {signer?.canSign && (
                      <button
                        type="button"
                        disabled={mirrorStates[m.url] === 'busy'}
                        onClick={async (e) => {
                          e.stopPropagation()
                          if (mirrorStates[m.url] === 'busy') return
                          setMirrorStates((prev) => ({ ...prev, [m.url]: 'busy' }))
                          try {
                            const res = await mirrorMediaToBlossom(
                              m.url,
                              signer,
                              blossomServers,
                              { sha256: m.sha256, mimeType: m.mime },
                            )
                            setMirrorStates((prev) => ({ ...prev, [m.url]: 'done' }))
                            useNostrStore
                              .getState()
                              .setToast(`Mirrored to ${formatBlossomHost(res.server)}`)
                          } catch (err) {
                            setMirrorStates((prev) => {
                              const next = { ...prev }
                              delete next[m.url]
                              return next
                            })
                            useNostrStore
                              .getState()
                              .setToast(err instanceof Error ? err.message : 'Mirror failed')
                          }
                        }}
                        title={
                          mirrorStates[m.url] === 'done'
                            ? 'Mirrored to your Blossom server'
                            : 'Mirror to your Blossom server'
                        }
                        aria-label="Mirror media to Blossom"
                        className="absolute top-2 right-2 p-1.5 rounded-lg bg-black/75 hover:bg-black text-white/90 hover:text-white border border-white/15 transition cursor-pointer disabled:opacity-60"
                      >
                        {mirrorStates[m.url] === 'busy' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : mirrorStates[m.url] === 'done' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <CloudUpload className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          )}

          {/* YouTube preview cards (Option 1B — privacy-first thumbnail & title card, zero iframes) */}
          {parsed.youtube.length > 0 && (
            <div
              className={`mt-2.5 grid gap-2 ${
                parsed.youtube.length === 1 ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
              }`}
            >
              {parsed.youtube.map((yt) => (
                <YouTubeCard key={yt.videoId} video={yt} notePath={`/e/${event.id}`} />
              ))}
            </div>
          )}

          {/* song.link / album.link / odesli cards (privacy-first iTunes preview + external link) */}
          {parsed.songLinks.length > 0 && (
            <div
              className={`mt-2.5 grid gap-2 ${
                parsed.songLinks.length === 1 ? 'grid-cols-1' : 'grid-cols-1 sm:grid-cols-2'
              }`}
            >
              {parsed.songLinks.map((song) => (
                <SongLinkCard key={song.url} song={song} authorName={displayName} />
              ))}
            </div>
          )}

          {altPreview && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="mt-2 p-2.5 rounded-xl bg-fw-surface-2 border border-fw-outline-variant text-xs text-fw-text-secondary"
            >
              <span className="font-semibold text-fw-accent-text mr-1.5">ALT:</span>
              {altPreview}
            </div>
          )}

          {event.kind === KIND_POLL && <Nip88PollCard event={event} />}

          {event.kind === KIND_ZAP_POLL && (
            <ZapPollCard
              event={event}
              authorName={displayName}
              authorLud16={profile?.lud16}
            />
          )}

          {(() => {
            const extraChips = Object.entries(emojiCounts)
              .filter(([k, n]) => k !== '+' && n > 0)
              .sort((a, b) => b[1] - a[1])
              .slice(0, 8)
            if (extraChips.length === 0) return null
            return (
              <div className="mt-2.5 flex flex-wrap gap-1.5">
                {extraChips.map(([emoji, count]) => {
                  const mine = Boolean(myReactions[emoji])
                  const builtin = getBuiltinEmoteByKey(emoji)
                  const emoteSrc = resolveReactionEmoteSrc(emoji, undefined, emojiUrls[emoji])
                  const chipLabel = builtin?.label || emoji
                  return (
                    <button
                      key={emoji}
                      type="button"
                      onClick={() => void toggleLike(event, emoji, emojiUrls[emoji])}
                      title={`React with ${chipLabel}`}
                      className={`px-2 py-0.5 rounded-[3px] text-[11px] flex items-center gap-1 transition cursor-pointer ${
                        mine
                          ? 'bg-fw-primary-container text-fw-text'
                          : 'bg-fw-surface-2/60 hover:bg-fw-surface-2 text-fw-text-secondary'
                      }`}
                    >
                      {emoteSrc ? (
                        <ReactionEmote
                          src={emoteSrc}
                          alt={chipLabel}
                          fallback={builtin?.fallback || emoji}
                          className="h-4 w-auto max-w-[36px] object-contain shrink-0"
                        />
                      ) : (
                        <span>{emoji}</span>
                      )}
                      <span>{count}</span>
                    </button>
                  )
                })}
              </div>
            )
          })()}

          {/* 5-action full-width bar (fits cleanly at 360px+) */}
          <div className="mt-3 flex items-center justify-between w-full text-fw-muted">
            <Link
              to={`/e/${event.id}`}
              onPointerDown={() => prefetchThreadOnIntent(event.id)}
              onClick={(e) => {
                const hasModifier = e.metaKey || e.ctrlKey || e.shiftKey || e.altKey
                const isDesktopLg =
                  typeof window !== 'undefined' &&
                  typeof window.matchMedia === 'function' &&
                  window.matchMedia('(min-width: 1024px)').matches
                if (!hasModifier && isHomeThreeCol && isDesktopLg) {
                  e.preventDefault()
                  e.stopPropagation()
                  openThreadInPane(event.id, { hintAuthors: [event.pubkey] })
                }
              }}
              className="flex items-center gap-1.5 text-xs hover:text-fw-accent-text transition p-1.5 -ml-1.5 rounded-lg"
              title={t('note.reply')}
              aria-label={`${t('note.reply')}${replyCount > 0 ? ` (${replyCount})` : ''}`}
            >
              <MessageCircle className="w-4 h-4" />
              {replyCount > 0 && <span className="tabular-nums">{replyCount}</span>}
            </Link>

            {/* Repost / Quote submenu */}
            <div className="relative">
              <button
                ref={repostTriggerRef}
                type="button"
                onClick={() => setRepostMenuOpen((o) => !o)}
                aria-expanded={repostMenuOpen}
                aria-haspopup="menu"
                aria-label="Repost or quote"
                title="Repost or quote post"
                className={`flex items-center gap-1.5 text-xs transition p-1.5 rounded-lg cursor-pointer ${
                  userReposted
                    ? 'text-fw-reposted-text'
                    : 'hover:text-fw-reposted-text'
                }`}
              >
                <Repeat2 className="w-4 h-4" />
                {repostCount + quoteCount > 0 && (
                  <span className="tabular-nums">{repostCount + quoteCount}</span>
                )}
              </button>
              <AnchoredPopover
                isOpen={repostMenuOpen}
                anchorRef={repostTriggerRef}
                onClose={() => setRepostMenuOpen(false)}
                preferredPlacement="top"
                align="center"
                role="menu"
                ariaLabel="Repost or quote options"
                className="w-44 rounded-xl bg-fw-surface-2 border border-fw-outline-variant shadow-xl py-1 text-xs"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setRepostMenuOpen(false)
                    void toggleRepost(event)
                  }}
                  className="w-full px-3 py-2 text-left text-fw-text hover:bg-fw-surface-3 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Repeat2 className="w-3.5 h-3.5 text-fw-reposted-text" />
                    {userReposted ? 'Undo repost' : 'Repost'}
                  </span>
                  {repostCount > 0 && (
                    <span className="text-[11px] text-fw-muted tabular-nums">{repostCount}</span>
                  )}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setRepostMenuOpen(false)
                    if (!signer?.canSign) {
                      openAuthModal()
                      return
                    }
                    setQuoteOpen(true)
                  }}
                  className="w-full px-3 py-2 text-left text-fw-text hover:bg-fw-surface-3 flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="flex items-center gap-2">
                    <Quote className="w-3.5 h-3.5 text-fw-accent-text" />
                    Quote post
                  </span>
                  {quoteCount > 0 && (
                    <span className="text-[11px] text-fw-muted tabular-nums">{quoteCount}</span>
                  )}
                </button>
              </AnchoredPopover>
            </div>

            {/* Reaction picker button */}
            <div className="relative flex items-center">
              {(() => {
                const hasReacted = liked || Object.keys(myReactions).length > 0
                return (
                  <button
                    ref={reactTriggerRef}
                    type="button"
                    onClick={() => setReactPickerOpen((o) => !o)}
                    title={t('note.react')}
                    aria-label={`${t('note.react')}${reactionCount > 0 ? ` (${reactionCount})` : ''}`}
                    aria-expanded={reactPickerOpen}
                    aria-haspopup="menu"
                    className={`flex items-center gap-1.5 text-xs p-1.5 rounded-lg transition cursor-pointer ${
                      reactPickerOpen
                        ? 'text-fw-accent-text bg-fw-surface-2'
                        : hasReacted
                          ? 'text-fw-liked-text hover:bg-fw-surface-3'
                          : 'text-fw-muted hover:text-fw-text hover:bg-fw-surface-3'
                    }`}
                  >
                    <SmilePlus className="w-4 h-4" />
                    {reactionCount > 0 && <span className="tabular-nums">{reactionCount}</span>}
                  </button>
                )
              })()}

              <AnchoredPopover
                isOpen={reactPickerOpen}
                anchorRef={reactTriggerRef}
                onClose={() => setReactPickerOpen(false)}
                preferredPlacement="top"
                align="center"
                role="menu"
                ariaLabel="Emoji reactions"
                className="w-[316px] max-w-[calc(100vw-16px)] rounded-2xl bg-fw-surface-2/98 border border-fw-outline-variant shadow-2xl backdrop-blur-md p-2.5 gap-2"
              >
                <input
                  ref={reactSearchInputRef}
                  type="text"
                  value={reactSearchQuery}
                  onChange={(e) => setReactSearchQuery(e.target.value)}
                  placeholder="Search emoji & custom packs…"
                  aria-label="Search reaction emoji"
                  className="shrink-0 w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text placeholder:text-fw-muted focus:outline-none focus:border-fw-primary"
                />
                {!reactSearchQuery.trim() && (
                  <div
                    role="tablist"
                    aria-label="Reaction pack tabs"
                    className="shrink-0 flex items-center gap-1 border-b border-fw-outline-variant pb-1.5 text-[11px]"
                  >
                    {emotePackStandardEnabled && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={reactPackTab === 'standard'}
                        onClick={() => setReactPackTab('standard')}
                        className={`px-2 py-1 rounded-lg font-medium transition cursor-pointer ${
                          reactPackTab === 'standard'
                            ? 'bg-fw-primary/20 text-fw-accent-text ring-1 ring-fw-primary/40'
                            : 'text-fw-muted hover:text-fw-text hover:bg-fw-surface-3'
                        }`}
                      >
                        😄 Standard
                      </button>
                    )}
                    {emotePackFireWispEnabled && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={reactPackTab === 'firewisp'}
                        onClick={() => setReactPackTab('firewisp')}
                        className={`px-2 py-1 rounded-lg font-medium flex items-center gap-1 transition cursor-pointer ${
                          reactPackTab === 'firewisp'
                            ? 'bg-fw-primary/20 text-fw-accent-text ring-1 ring-fw-primary/40'
                            : 'text-fw-muted hover:text-fw-text hover:bg-fw-surface-3'
                        }`}
                      >
                        <img src="/emotes/small/bolt.webp" alt="" className="w-3.5 h-3.5 object-contain" />
                        Fire Wisp
                      </button>
                    )}
                    {hasUserEmojiPacks && (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={reactPackTab === 'custom'}
                        onClick={() => setReactPackTab('custom')}
                        className={`px-2 py-1 rounded-lg font-medium transition cursor-pointer ${
                          reactPackTab === 'custom'
                            ? 'bg-fw-primary/20 text-fw-accent-text ring-1 ring-fw-primary/40'
                            : 'text-fw-muted hover:text-fw-text hover:bg-fw-surface-3'
                        }`}
                      >
                        ✨ My Packs
                      </button>
                    )}
                  </div>
                )}
                <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
                  {reactSearchQuery.trim() ? (
                    <div className="space-y-2">
                      {matchingCustomReactions.length > 0 && (
                        <div className="grid grid-cols-5 gap-1">
                          {matchingCustomReactions.map((em) => {
                            const mine = Boolean(myReactions[em.key])
                            const cnt = emojiCounts[em.key] || 0
                            return (
                              <button
                                key={em.id}
                                type="button"
                                onClick={() => {
                                  setReactPickerOpen(false)
                                  void toggleLike(event, em.key, em.publicUrl)
                                }}
                                title={`:${em.shortcode}: — ${em.label}`}
                                aria-label={`React with ${em.label}`}
                                className={`relative min-h-[44px] flex items-center justify-center rounded-xl border transition cursor-pointer ${
                                  mine
                                    ? 'bg-fw-primary-container border-fw-primary/70 text-fw-text'
                                    : 'border-transparent hover:bg-fw-surface-3 hover:border-fw-primary/40 text-fw-text'
                                }`}
                              >
                                <img
                                  src={em.localSrc}
                                  alt={em.label}
                                  className={
                                    em.group === 'Words'
                                      ? 'h-7 w-14 object-contain'
                                      : 'h-8 w-8 object-contain'
                                  }
                                />
                                {cnt > 0 && (
                                  <span className="absolute bottom-0.5 right-1 rounded bg-fw-surface-0/90 px-1 text-[9px] font-mono tabular-nums text-fw-muted">
                                    {cnt}
                                  </span>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      )}
                      {matchingUserPackReactions.length > 0 && (
                        <div className="grid grid-cols-6 gap-1 border-t border-fw-outline-variant pt-1.5">
                          {matchingUserPackReactions.map((em) => {
                            if (em.kind !== 'custom') return null
                            const key = `:${em.shortcode}:`
                            const mine = Boolean(myReactions[key])
                            const cnt = emojiCounts[key] || 0
                            return (
                              <button
                                key={em.id}
                                type="button"
                                onClick={() => {
                                  setReactPickerOpen(false)
                                  void toggleLike(event, key, em.publicUrl)
                                }}
                                title={`:${em.shortcode}:`}
                                aria-label={`React with ${em.shortcode}`}
                                className={`relative min-h-[40px] flex items-center justify-center rounded-xl border transition cursor-pointer ${
                                  mine
                                    ? 'bg-fw-primary-container border-fw-primary/70 text-fw-text'
                                    : 'border-transparent hover:bg-fw-surface-3 hover:border-fw-primary/40 text-fw-text'
                                }`}
                              >
                                <img
                                  src={em.localSrc}
                                  alt={em.label}
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                  className="h-7 w-7 object-contain"
                                />
                                {cnt > 0 && (
                                  <span className="absolute bottom-0.5 right-1 rounded bg-fw-surface-0/90 px-1 text-[9px] font-mono tabular-nums text-fw-muted">
                                    {cnt}
                                  </span>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      )}
                      {matchingUnicodeReactions.length > 0 && (
                        <div className="grid grid-cols-8 gap-1 border-t border-fw-outline-variant pt-1.5">
                          {matchingUnicodeReactions.map(({ unicode, label }) => {
                            const mine = Boolean(myReactions[unicode])
                            return (
                              <button
                                key={`${label}-${unicode}`}
                                type="button"
                                onClick={() => {
                                  setReactPickerOpen(false)
                                  void toggleLike(event, unicode)
                                }}
                                title={label}
                                aria-label={`React with ${label}`}
                                className={`h-8 rounded-lg text-base flex items-center justify-center transition cursor-pointer ${
                                  mine
                                    ? 'bg-fw-primary-container ring-1 ring-fw-primary text-fw-text'
                                    : 'hover:bg-fw-surface-3 text-fw-text'
                                }`}
                              >
                                <span className="leading-none">{unicode}</span>
                              </button>
                            )
                          })}
                        </div>
                      )}
                      {matchingCustomReactions.length === 0 &&
                        matchingUserPackReactions.length === 0 &&
                        matchingUnicodeReactions.length === 0 && (
                          <div className="py-4 text-center text-xs text-fw-muted">
                            No matching emoji
                          </div>
                        )}
                    </div>
                  ) : reactPackTab === 'firewisp' && emotePackFireWispEnabled ? (
                    <FireWispEmoteGrid
                      emotes={CUSTOM_REACTION_EMOTES}
                      counts={emojiCounts}
                      selectedKeys={myReactions}
                      onSelect={(em) => {
                        setReactPickerOpen(false)
                        void toggleLike(event, em.key, em.publicUrl)
                      }}
                    />
                  ) : reactPackTab === 'custom' && hasUserEmojiPacks ? (
                    <div className="space-y-2.5">
                      {userEmojiPacks.map((pack) => (
                        <div key={pack.id}>
                          <div className="mb-1 px-0.5 text-[11px] font-semibold text-fw-muted truncate">
                            {pack.title}
                          </div>
                          <div className="grid grid-cols-6 gap-1">
                            {pack.emojis.map((em) => {
                              const key = `:${em.shortcode}:`
                              const mine = Boolean(myReactions[key])
                              const cnt = emojiCounts[key] || 0
                              return (
                                <button
                                  key={`${pack.id}:${em.shortcode}`}
                                  type="button"
                                  onClick={() => {
                                    setReactPickerOpen(false)
                                    void toggleLike(event, key, em.url)
                                  }}
                                  title={key}
                                  aria-label={`React with ${em.shortcode}`}
                                  className={`relative min-h-[40px] flex items-center justify-center rounded-xl border transition cursor-pointer ${
                                    mine
                                      ? 'bg-fw-primary-container border-fw-primary/70 text-fw-text'
                                      : 'border-transparent hover:bg-fw-surface-3 hover:border-fw-primary/40 text-fw-text'
                                  }`}
                                >
                                  <img
                                    src={em.url}
                                    alt={em.shortcode}
                                    loading="lazy"
                                    referrerPolicy="no-referrer"
                                    className="h-7 w-7 object-contain"
                                  />
                                  {cnt > 0 && (
                                    <span className="absolute bottom-0.5 right-1 rounded bg-fw-surface-0/90 px-1 text-[9px] font-mono tabular-nums text-fw-muted">
                                      {cnt}
                                    </span>
                                  )}
                                </button>
                              )
                            })}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div className="grid grid-cols-6 gap-1">
                        {NOTE_REACTION_QUICK_EMOJIS.map(({ emoji, label }) => {
                          const mine = Boolean(myReactions[emoji])
                          const cnt = emojiCounts[emoji] || 0
                          return (
                            <button
                              key={emoji}
                              type="button"
                              onClick={() => {
                                setReactPickerOpen(false)
                                void toggleLike(event, emoji)
                              }}
                              title={label}
                              aria-label={`React with ${label}`}
                              className={`relative h-9 rounded-lg text-lg flex items-center justify-center transition cursor-pointer ${
                                mine
                                  ? 'bg-fw-primary-container ring-1 ring-fw-primary text-fw-text'
                                  : 'hover:bg-fw-surface-3 text-fw-text'
                              }`}
                            >
                              <span className="leading-none">{emoji}</span>
                              {cnt > 0 && (
                                <span className="absolute bottom-0.5 right-1 rounded bg-fw-surface-0/90 px-1 text-[9px] font-mono tabular-nums text-fw-muted">
                                  {cnt}
                                </span>
                              )}
                            </button>
                          )
                        })}
                      </div>
                      <div
                        role="group"
                        aria-label="Animated Pepe and Scruple emotes"
                        data-testid="standard-pepe-row"
                        className="grid grid-cols-8 gap-1 border-t border-fw-outline-variant pt-1.5"
                      >
                        {PEPE_REACTION_EMOTES.map((em) => {
                          const mine = Boolean(myReactions[em.key])
                          const cnt = emojiCounts[em.key] || 0
                          return (
                            <button
                              key={em.id}
                              type="button"
                              onClick={() => {
                                setReactPickerOpen(false)
                                void toggleLike(event, em.key, em.publicUrl)
                              }}
                              title={`:${em.shortcode}: — ${em.label}`}
                              aria-label={`React with ${em.label}`}
                              className={`relative h-9 rounded-lg flex items-center justify-center transition cursor-pointer ${
                                mine
                                  ? 'bg-fw-primary-container ring-1 ring-fw-primary text-fw-text'
                                  : 'hover:bg-fw-surface-3 text-fw-text'
                              }`}
                            >
                              <img
                                src={em.smallSrc}
                                alt={em.label}
                                loading="lazy"
                                decoding="async"
                                className="w-6 h-6 object-contain"
                              />
                              {cnt > 0 && (
                                <span className="absolute bottom-0 right-0.5 rounded bg-fw-surface-0/90 px-0.5 text-[8px] font-mono tabular-nums text-fw-muted">
                                  {cnt}
                                </span>
                              )}
                            </button>
                          )
                        })}
                      </div>
                      <div className="border-t border-fw-outline-variant pt-1.5">
                        <div className="grid grid-cols-7 gap-1">
                          {UNICODE_EMOTES.filter(
                            (em) => em.category === 'smileys' || em.category === 'gestures',
                          )
                            .slice(0, 21)
                            .map((em) => {
                            const mine = Boolean(myReactions[em.unicode])
                            return (
                              <button
                                key={em.shortcode}
                                type="button"
                                onClick={() => {
                                  setReactPickerOpen(false)
                                  void toggleLike(event, em.unicode)
                                }}
                                title={em.label}
                                aria-label={`React with ${em.label}`}
                                className={`h-8 rounded-lg text-base flex items-center justify-center transition cursor-pointer ${
                                  mine
                                    ? 'bg-fw-primary-container ring-1 ring-fw-primary text-fw-text'
                                    : 'hover:bg-fw-surface-3 text-fw-text'
                                }`}
                              >
                                <span className="leading-none">{em.unicode}</span>
                              </button>
                            )
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </AnchoredPopover>
            </div>

            <button
              ref={zapTriggerRef}
              type="button"
              disabled={!profile?.lud16}
              onMouseEnter={openZapHoverSoon}
              onMouseLeave={closeZapHoverSoon}
              onClick={() => {
                if (zapHoverTimerRef.current) clearTimeout(zapHoverTimerRef.current)
                setZapHoverOpen(false)
                setZapOpen(true)
              }}
              className={`flex items-center gap-1.5 text-xs transition p-1.5 rounded-lg ${
                profile?.lud16
                  ? 'hover:text-fw-zap-text cursor-pointer'
                  : 'opacity-30 cursor-not-allowed'
              }`}
              title={
                zapReceipts && zapReceipts.length > 0
                  ? undefined
                  : profile?.lud16
                    ? `Zap ${profile.lud16}`
                    : 'Author has no Lightning Address'
              }
              aria-label={profile?.lud16 ? `Zap ${displayName}` : 'Zap unavailable'}
            >
              <Zap className={`w-4 h-4 ${zapSats > 0 ? 'text-fw-zap-text' : ''}`} />
              {zapSats > 0 && (
                <span className="text-fw-zap-text tabular-nums">{zapSats.toLocaleString()}</span>
              )}
            </button>
            <ZapScrapHoverCard
              mode="zap"
              isOpen={zapHoverOpen}
              anchorRef={zapTriggerRef}
              onClose={() => setZapHoverOpen(false)}
              onMouseEnter={keepZapHoverOpen}
              onMouseLeave={closeZapHoverSoon}
              zapReceipts={zapReceipts}
              zapTotalSats={zapSats}
            />

            {noteScrupleAddress && (
              <>
                <button
                  ref={scrapTriggerRef}
                  type="button"
                  onMouseEnter={openScrapHoverSoon}
                  onMouseLeave={closeScrapHoverSoon}
                  onClick={() => {
                    if (scrapHoverTimerRef.current) clearTimeout(scrapHoverTimerRef.current)
                    setScrapHoverOpen(false)
                    setScrupleModalMode('both')
                    setScrupleQrOpen(true)
                  }}
                  className={`flex items-center gap-1 text-xs transition p-1.5 rounded-lg cursor-pointer ${
                    scrapSummary?.mine
                      ? 'text-fw-accent-text bg-fw-surface-3 ring-1 ring-fw-accent-text/40'
                      : 'hover:text-fw-accent-text'
                  }`}
                  title={
                    scrapSummary?.receipts && scrapSummary.receipts.length > 0
                      ? undefined
                      : scrapSummary && scrapSummary.count > 0
                        ? `Scrap ${displayName} with Scruple (XSL) · ${scrapSummary.count} receipt${
                            scrapSummary.count === 1 ? '' : 's'
                          } · ${(() => {
                            try {
                              return `${formatXsl(BigInt(scrapSummary.totalGrains))} XSL (${scrapSummary.totalGrains} grains)`
                            } catch {
                              return `${scrapSummary.totalGrains} grains`
                            }
                          })()} — unverified relay receipt${scrapSummary.count === 1 ? '' : 's'} until chain-checked`
                        : `Scrap ${displayName} with Scruple (XSL)`
                  }
                  aria-label={`Scrap ${displayName} with Scruple`}
                  data-testid={`scrap-button-${event.id.slice(0, 8)}`}
                >
                  <span aria-hidden="true" className="text-base leading-none font-semibold">
                    ℈
                  </span>
                  {scrapSummary && scrapSummary.count > 0 && (
                    <span
                      className={`tabular-nums text-[11px] font-semibold ${
                        scrapSummary.mine ? 'text-fw-accent-text' : 'text-fw-muted'
                      }`}
                      data-testid="scrap-count"
                      data-scrap-receipts={scrapSummary.count}
                    >
                      {fmtGrainsK(scrapSummary.totalGrains) || String(scrapSummary.count)}
                    </span>
                  )}
                </button>
                <ZapScrapHoverCard
                  mode="scrap"
                  isOpen={scrapHoverOpen}
                  anchorRef={scrapTriggerRef}
                  onClose={() => setScrapHoverOpen(false)}
                  onMouseEnter={keepScrapHoverOpen}
                  onMouseLeave={closeScrapHoverSoon}
                  scrapReceipts={scrapSummary?.receipts}
                  scrapTotalGrains={scrapSummary?.totalGrains}
                  scrapCount={scrapSummary?.count}
                />
              </>
            )}

            <button
              type="button"
              onClick={() => void toggleBookmark(event.id)}
              className={`flex items-center gap-1 text-xs transition p-1.5 rounded-lg cursor-pointer ${
                bookmarked ? 'text-fw-accent-text' : 'hover:text-fw-accent-text'
              }`}
              title={bookmarked ? 'Remove bookmark' : 'Bookmark'}
              aria-label={bookmarked ? 'Remove bookmark' : 'Bookmark note'}
            >
              <Bookmark className={`w-4 h-4 ${bookmarked ? 'fill-current' : ''}`} />
            </button>
          </div>
        </div>
      </div>

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />

      {zapOpen && profile?.lud16 && (
        <Suspense fallback={null}>
          <ZapModal
            recipientPubkey={event.pubkey}
            recipientName={displayName}
            lud16={profile.lud16}
            eventId={event.id}
            onClose={() => setZapOpen(false)}
          />
        </Suspense>
      )}
      {scrupleQrOpen && noteScrupleAddress && (
        <Suspense fallback={null}>
          <ScrupleQrModal
            recipientName={displayName}
            scrupleAddress={noteScrupleAddress}
            recipientPubkey={event.pubkey}
            noteId={event.id}
            mode={scrupleModalMode}
            onScrapSettled={async (info) => {
              // Optimistic receipt FIRST: the L1 payment is settled (mempool or better), and the
              // kind:9323 publish is best-effort social proof. The ℈ must light immediately and
              // survive refresh (sessionStorage) regardless of relay/signer outcomes.
              useScrapStore.getState().optimisticAdd(event.id, {
                txid: info.txid,
                vout: info.vout,
                amountGrains: info.amountGrains,
                pubkey: useAuthStore.getState().pubkey,
              })
              const activeSigner = useAuthStore.getState().signer
              if (!activeSigner?.canSign) return
              const settingsNow = useSettingsStore.getState()
              const writeRelays = [
                ...new Set([
                  // Site relay carries receipts so other users' read queries find them.
                  ...(settingsNow.strictRelayOnly ? [] : [FIREWISP_RELAY]),
                  ...settingsNow.relays.filter((r) => r.write).map((r) => r.url),
                  ...useNostrStore.getState().userWriteRelays,
                ]),
              ]
              await publishScrapReceipt(
                activeSigner,
                async (signed) => {
                  const results = await nostrPool.publish(writeRelays, signed)
                  if (!results.some((r) => r.ok)) {
                    throw new Error('Relays did not accept the Scrap receipt.')
                  }
                },
                {
                  recipientPubkey: event.pubkey,
                  address: noteScrupleAddress,
                  txid: info.txid,
                  vout: info.vout,
                  amountGrains: info.amountGrains,
                  noteId: event.id,
                  ...(info.memo ? { comment: info.memo } : {}),
                },
              )
            }}
            onClose={() => setScrupleQrOpen(false)}
          />
        </Suspense>
      )}
      {muteWordOpen && (
        <Suspense fallback={null}>
          <MuteWordModal noteContent={event.content} onClose={() => setMuteWordOpen(false)} />
        </Suspense>
      )}
      {saveSetOpen && (
        <Suspense fallback={null}>
          <SaveToBookmarkSetMenu noteId={event.id} onClose={() => setSaveSetOpen(false)} />
        </Suspense>
      )}
      {quoteOpen && (
        <Suspense fallback={null}>
          <QuoteNoteModal target={event} onClose={() => setQuoteOpen(false)} />
        </Suspense>
      )}
      {inspectorOpen && (
        <Suspense fallback={null}>
          <EventInspectorModal event={event} onClose={() => setInspectorOpen(false)} />
        </Suspense>
      )}
      {deleteConfirmOpen &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
            onClick={(e) => {
              e.stopPropagation()
              if (!deleteBusy) setDeleteConfirmOpen(false)
            }}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Delete note confirmation"
              className="w-full max-w-sm rounded-2xl bg-fw-surface-1 border border-fw-outline-variant p-5 shadow-2xl space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center gap-2 text-fw-error-text">
                <Trash2 className="w-5 h-5" />
                <h3 className="font-semibold text-base text-fw-text">Delete Note?</h3>
              </div>
              <p className="text-xs text-fw-muted leading-relaxed">
                This broadcasts a signed NIP-09 deletion request (<span className="font-mono">kind: 5</span>) to your write relays and removes the note from Fire Wisp. Third-party relays are not forced to delete copies they have already stored.
              </p>
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={() => setDeleteConfirmOpen(false)}
                  className="px-3.5 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-xs font-medium text-fw-text cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deleteBusy}
                  onClick={async () => {
                    setDeleteBusy(true)
                    try {
                      await deleteOwnNote(event)
                      setDeleteConfirmOpen(false)
                    } finally {
                      setDeleteBusy(false)
                    }
                  }}
                  className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {deleteBusy ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="w-3.5 h-3.5" />
                  )}
                  {deleteBusy ? 'Deleting…' : 'Confirm Delete'}
                </button>
              </div>
            </div>
          </div>,
          document.body,
        )}
    </article>
  )
})
