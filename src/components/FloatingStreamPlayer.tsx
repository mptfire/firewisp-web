import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatChatTime } from '../lib/format'
import {
  CornerDownRight,
  GripVertical,
  ImagePlus,
  Loader2,
  Maximize,
  Maximize2,
  MessageCircle,
  Minimize2,
  PictureInPicture2,
  Play,
  Radio,
  Send,
  Smile,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react'
import { useEmoteInput } from '../hooks/useEmoteInput'
import { buildEmojiMapFromRecord, extractNip30EmojiMap, mergeEmojiMaps } from '../lib/emotes/nip30'
import { buildBuiltinEmojiMapFromText } from '../lib/nostr/customEmotes'
import { EmoteAutocomplete } from './emotes/EmoteAutocomplete'
import { EmotePicker } from './emotes/EmotePicker'
import { EmoteText } from './emotes/EmoteText'
import {
  buildCandidateServers,
  buildImetaTag,
  formatBlossomHost,
  formatBlossomUploadToast,
  uploadToBlossom,
  type BlossomUploadResult,
} from '../lib/nostr/blossom'
import {
  isBlossomHexUrl,
  parseNoteContent,
  withVideoPreviewFragment,
  type MediaAttachment,
} from '../lib/nostr/content'
import { formatAudioSourceLabel } from '../lib/mediaAudio'
import {
  addFullscreenChangeListener,
  exitDocumentFullscreen,
  isDocumentFullscreen,
  toggleElementFullscreen,
} from '../lib/videoPlayerHelpers'
import { decodeLiveNaddr } from '../lib/nostr/nip53'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../lib/nostr/nsecGuard'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useLiveStore, type LiveChatMessage, type MiniPlayerStream } from '../lib/store/useLiveStore'
import { fmtGrainsK } from '../lib/store/useScrapStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { BlossomBlobMedia } from './BlossomBlobMedia'
import { ChatQuotedNoteCard } from './ChatQuotedNoteCard'
import { FireWispVideoPlayer } from './FireWispVideoPlayer'
import { GatedMedia } from './GatedMedia'
import { HlsVideoPlayer } from './HlsVideoPlayer'
import { MediaLightbox } from './MediaLightbox'
import { YouTubeCard } from './YouTubeCard'

const ZapModal = lazy(() => import('./ZapModal').then((m) => ({ default: m.ZapModal })))

interface ChatZapTarget {
  pubkey: string
  name: string
  lud16: string
  eventId?: string
}

interface DragPosition {
  x: number
  y: number
}

interface MiniPlayerSize {
  width: number
  chatHeight: number
}

const EDGE_MARGIN = 8
const MINI_SIZE_STORAGE_KEY = 'firewisp_mini_player_size_v1'
const MIN_MINI_WIDTH = 260
const MAX_MINI_WIDTH = 760
const MIN_CHAT_HEIGHT = 96
const MAX_CHAT_HEIGHT = 480
const EMPTY_MINI_CHAT: LiveChatMessage[] = []

const SIZE_PRESETS: Array<{ label: 'M' | 'L' | 'XL'; width: number; chatHeight: number }> = [
  { label: 'M', width: 350, chatHeight: 176 },
  { label: 'L', width: 480, chatHeight: 240 },
  { label: 'XL', width: 680, chatHeight: 320 },
]

function clampSize(width: number, chatHeight: number): MiniPlayerSize {
  const maxW =
    typeof window !== 'undefined'
      ? Math.max(MIN_MINI_WIDTH, Math.min(MAX_MINI_WIDTH, window.innerWidth - EDGE_MARGIN * 2))
      : MAX_MINI_WIDTH
  const maxH =
    typeof window !== 'undefined'
      ? Math.max(MIN_CHAT_HEIGHT, Math.min(MAX_CHAT_HEIGHT, window.innerHeight - 260))
      : MAX_CHAT_HEIGHT
  return {
    width: Math.round(Math.min(Math.max(MIN_MINI_WIDTH, width), maxW)),
    chatHeight: Math.round(Math.min(Math.max(MIN_CHAT_HEIGHT, chatHeight), maxH)),
  }
}

function loadSavedMiniSize(compactOverrideWidth?: number): MiniPlayerSize {
  if (compactOverrideWidth) {
    return clampSize(
      typeof window !== 'undefined' && window.innerWidth < 640 ? 290 : compactOverrideWidth,
      152,
    )
  }
  const defaultWidth = typeof window !== 'undefined' && window.innerWidth < 640 ? 300 : 350
  const fallback = clampSize(defaultWidth, 176)
  if (typeof localStorage === 'undefined') return fallback
  try {
    const raw = localStorage.getItem(MINI_SIZE_STORAGE_KEY)
    if (!raw) return fallback
    const parsed = JSON.parse(raw) as Partial<MiniPlayerSize>
    if (
      typeof parsed.width === 'number' &&
      Number.isFinite(parsed.width) &&
      typeof parsed.chatHeight === 'number' &&
      Number.isFinite(parsed.chatHeight)
    ) {
      return clampSize(parsed.width, parsed.chatHeight)
    }
  } catch {
    // ignore storage errors
  }
  return fallback
}

function saveMiniSize(size: MiniPlayerSize) {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(MINI_SIZE_STORAGE_KEY, JSON.stringify(size))
  } catch {
    // ignore storage errors
  }
}

function clampPosition(x: number, y: number, width: number, height: number): DragPosition {
  if (typeof window === 'undefined') return { x, y }
  const maxX = Math.max(EDGE_MARGIN, window.innerWidth - width - EDGE_MARGIN)
  const maxY = Math.max(EDGE_MARGIN, window.innerHeight - height - EDGE_MARGIN)
  return {
    x: Math.min(Math.max(EDGE_MARGIN, x), maxX),
    y: Math.min(Math.max(EDGE_MARGIN, y), maxY),
  }
}

const MiniChatMention = memo(function MiniChatMention({
  pubkey,
  bech32,
}: {
  pubkey: string
  bech32: string
}) {
  const profile = useNostrStore((s) => s.profiles[pubkey])
  const label = profile?.display_name || profile?.name || `${bech32.slice(0, 8)}…`
  return (
    <Link to={`/p/${pubkey}`} className="text-fw-accent-text hover:underline font-medium">
      @<EmoteText text={label} emojiMap={buildEmojiMapFromRecord(profile?.emojis)} sizeClass="w-3.5 h-3.5 mx-0.5" />
    </Link>
  )
})

const MiniChatRow = memo(function MiniChatRow({
  msg,
  replyParent,
  myPubkey,
  onReply,
  onZap,
  onOpenLightbox,
}: {
  msg: LiveChatMessage
  replyParent?: LiveChatMessage
  myPubkey: string | null
  onReply: (m: LiveChatMessage) => void
  onZap: (target: ChatZapTarget) => void
  onOpenLightbox: (m: MediaAttachment) => void
}) {
  const profile = useNostrStore((s) => s.profiles[msg.senderPubkey])
  const parentProfile = useNostrStore((s) =>
    replyParent ? s.profiles[replyParent.senderPubkey] : undefined,
  )
  const senderName =
    profile?.display_name || profile?.name || `${msg.senderPubkey.slice(0, 8)}…`
  const isMe = Boolean(myPubkey && myPubkey.toLowerCase() === msg.senderPubkey.toLowerCase())
  const senderEmojiMap = useMemo(
    () => buildEmojiMapFromRecord(profile?.emojis),
    [profile?.emojis],
  )
  const parsed = useMemo(
    () => parseNoteContent({ content: msg.content, tags: msg.tags }),
    [msg.content, msg.tags],
  )
  const emojiMap = useMemo(
    () =>
      mergeEmojiMaps(
        buildBuiltinEmojiMapFromText(msg.content),
        extractNip30EmojiMap(msg.tags),
      ),
    [msg.content, msg.tags],
  )
  const parsedMediaUrls = useMemo(
    () => new Set(parsed.media.map((m) => m.url)),
    [parsed.media],
  )
  const quoteSegments = useMemo(() => {
    const out: Array<{ bech32: string; eventId: string }> = []
    const seen = new Set<string>()
    for (const seg of parsed.segments) {
      if (seg.type !== 'quote' || !seg.eventId || seen.has(seg.eventId)) continue
      seen.add(seg.eventId)
      out.push({ bech32: seg.bech32, eventId: seg.eventId })
      if (out.length >= 2) break
    }
    return out
  }, [parsed.segments])
  const hasVisibleSegments = useMemo(
    () =>
      parsed.segments.some((seg) => {
        if (seg.type === 'quote') return false
        if (seg.type === 'text') return seg.text.trim().length > 0
        if (seg.type === 'link') {
          const pub = sanitizePublicHttpsUrl(seg.url)
          if (pub && parsedMediaUrls.has(pub)) return false
        }
        return true
      }),
    [parsed.segments, parsedMediaUrls],
  )

  const richBody = (
    <>
      {hasVisibleSegments && (
        <span className="text-fw-text whitespace-pre-wrap break-words">
          {parsed.segments.map((seg, i) => {
            if (seg.type === 'text') {
              return <EmoteText key={i} text={seg.text} emojiMap={emojiMap} sizeClass="w-3.5 h-3.5 mx-0.5" />
            }
            if (seg.type === 'link') {
              const publicHttps = sanitizePublicHttpsUrl(seg.url)
              if (publicHttps && parsedMediaUrls.has(publicHttps)) return null
              if (publicHttps && isBlossomHexUrl(publicHttps)) {
                return (
                  <BlossomBlobMedia
                    key={i}
                    url={publicHttps}
                    display={seg.display}
                    onOpenLightbox={onOpenLightbox}
                    variant="mini"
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
              return <MiniChatMention key={i} pubkey={seg.pubkey} bech32={seg.bech32} />
            }
            if (seg.type === 'quote' && seg.eventId) {
              return null
            }
            if (seg.type === 'live') {
              return (
                <Link
                  key={i}
                  to={`/live/${seg.bech32}`}
                  className="text-fw-accent-text hover:underline"
                >
                  Watch stream
                </Link>
              )
            }
            return null
          })}
        </span>
      )}
      {parsed.media.length > 0 && (
        <div className="mt-1 space-y-1 relative z-[6]">
          {parsed.media.map((m) =>
            m.kind === 'image' ? (
              <GatedMedia key={m.url} url={m.url} kind="image" compact>
                <button
                  type="button"
                  onClick={() => onOpenLightbox(m)}
                  className="block rounded-md overflow-hidden border border-fw-outline-variant bg-fw-surface-0 hover:border-fw-primary/60 transition cursor-pointer"
                >
                  <img
                    src={m.url}
                    alt={m.alt || 'Chat attachment'}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="max-h-24 max-w-full object-contain"
                  />
                </button>
              </GatedMedia>
            ) : m.kind === 'video' ? (
              <GatedMedia key={m.url} url={m.url} kind="video" compact>
                <video
                  src={withVideoPreviewFragment(m.url)}
                  poster={m.poster}
                  controls
                  playsInline
                  preload="metadata"
                  className="rounded-md max-h-24 max-w-full border border-fw-outline-variant bg-black"
                />
              </GatedMedia>
            ) : (
              <GatedMedia key={m.url} url={m.url} kind="audio" compact>
                <audio src={m.url} controls preload="none" className="w-full h-7" />
              </GatedMedia>
            ),
          )}
        </div>
      )}
      {quoteSegments.length > 0 && (
        <div className="mt-1 space-y-1 relative z-[6]">
          {quoteSegments.map((q) => (
            <ChatQuotedNoteCard
              key={q.eventId}
              eventId={q.eventId}
              bech32={q.bech32}
              compact
              onOpenLightbox={onOpenLightbox}
            />
          ))}
        </div>
      )}
      {parsed.youtube.length > 0 && (
        <div className="mt-1 space-y-1">
          {parsed.youtube.map((yt) => (
            <YouTubeCard key={yt.videoId} video={yt} compact />
          ))}
        </div>
      )}
    </>
  )

  if (msg.isScrapAnnouncement) {
    const hasRichContent =
      hasVisibleSegments ||
      parsed.media.length > 0 ||
      parsed.youtube.length > 0 ||
      quoteSegments.length > 0
    const grains = msg.scrapAmountGrains || '0'
    return (
      <div
        className="group px-2 py-1 rounded-lg bg-fw-accent-text/10 border border-fw-accent-text/35 text-[11px] leading-snug"
        data-testid="mini-chat-scrap-alert"
        title="Scrap receipt from a public kind:9323 announcement — not yet verified on-chain"
      >
        <div className="flex items-center justify-between gap-1.5">
          <span className="font-semibold text-fw-accent-text flex items-center gap-1 truncate">
            <span aria-hidden="true" className="text-sm leading-none font-semibold shrink-0">
              ℈
            </span>
            <Link to={`/p/${msg.senderPubkey}`} className="hover:underline truncate">
              <EmoteText text={senderName} emojiMap={senderEmojiMap} sizeClass="w-3.5 h-3.5 mx-0.5" />
            </Link>
            <span className="shrink-0">
              scrapped {fmtGrainsK(grains)} grains
            </span>
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <span className="text-[9px] text-fw-muted">{formatChatTime(msg.createdAt)}</span>
            {msg.scrapTxid && (
              <a
                href={`https://explorer.scruple.money/tx/${msg.scrapTxid}`}
                target="_blank"
                rel="noopener noreferrer"
                title="View Scrap transaction on Scruple Explorer"
                aria-label="View Scrap transaction on Scruple Explorer"
                className="text-[9px] font-semibold text-fw-accent-text hover:underline"
              >
                tx ↗
              </a>
            )}
            <button
              type="button"
              onClick={() => onReply(msg)}
              title={`Reply to ${senderName}`}
              aria-label={`Reply to ${senderName}`}
              className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 p-0.5 rounded text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 transition cursor-pointer"
            >
              <MessageCircle className="w-3 h-3" />
            </button>
          </div>
        </div>
        {hasRichContent && <div className="mt-0.5">{richBody}</div>}
      </div>
    )
  }

  if (msg.isZapAnnouncement) {
    const hasRichContent =
      hasVisibleSegments ||
      parsed.media.length > 0 ||
      parsed.youtube.length > 0 ||
      quoteSegments.length > 0
    return (
      <div className="group px-2 py-1 rounded-lg bg-fw-zap/12 border border-fw-zap/30 text-[11px] leading-snug">
        <div className="flex items-center justify-between gap-1.5">
          <span className="font-semibold text-fw-zap-text flex items-center gap-1 truncate">
            <Zap className="w-3 h-3 fill-fw-zap shrink-0" />
            <Link to={`/p/${msg.senderPubkey}`} className="hover:underline truncate">
              <EmoteText text={senderName} emojiMap={senderEmojiMap} sizeClass="w-3.5 h-3.5 mx-0.5" />
            </Link>
            <span className="shrink-0">· {(msg.zapAmountSats || 0).toLocaleString()} sats</span>
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <span className="text-[9px] text-fw-muted">{formatChatTime(msg.createdAt)}</span>
            {!isMe && (
              <button
                type="button"
                disabled={!profile?.lud16}
                onClick={() => {
                  if (profile?.lud16) {
                    onZap({
                      pubkey: msg.senderPubkey,
                      name: senderName,
                      lud16: profile.lud16,
                    })
                  }
                }}
                title={
                  profile?.lud16
                    ? `Zap ${senderName} (${profile.lud16})`
                    : 'Author has no Lightning Address'
                }
                aria-label={profile?.lud16 ? `Zap ${senderName}` : 'Zap unavailable'}
                className={
                  profile?.lud16
                    ? 'opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 p-0.5 rounded text-fw-muted hover:text-fw-zap-text hover:bg-fw-zap/15 transition cursor-pointer'
                    : 'opacity-30 p-0.5 rounded text-fw-muted cursor-not-allowed'
                }
              >
                <Zap className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
        {hasRichContent && <div className="mt-0.5">{richBody}</div>}
      </div>
    )
  }

  return (
    <div className="group text-[11px] leading-snug break-words rounded-md px-1 py-0.5 hover:bg-fw-surface-2/60 transition">
      {replyParent && (
        <div className="flex items-center gap-1 text-[9px] text-fw-muted mb-0.5 truncate">
          <CornerDownRight className="w-2.5 h-2.5 shrink-0" />
          <span className="font-medium">
            {parentProfile?.display_name ||
              parentProfile?.name ||
              `${replyParent.senderPubkey.slice(0, 8)}…`}
            :
          </span>
          <span className="truncate">{replyParent.content}</span>
        </div>
      )}
      <div className="flex items-start justify-between gap-1">
        <div className="min-w-0 flex-1">
          <span className="text-[9px] text-fw-muted mr-1.5">
            {formatChatTime(msg.createdAt)}
            {msg.blockHeight != null && (
              <>
                <span className="mx-1 text-fw-muted" aria-hidden="true">·</span>
                <span
                  className="font-mono tabular-nums text-fw-muted hover:text-fw-zap-text transition-colors"
                  title={`Sent at Bitcoin block ${msg.blockHeight.toLocaleString()}`}
                >
                  {msg.blockHeight.toLocaleString()}
                </span>
              </>
            )}
          </span>
          <Link
            to={`/p/${msg.senderPubkey}`}
            className="font-semibold text-fw-accent-text hover:underline mr-1.5"
          >
            <EmoteText text={senderName} emojiMap={senderEmojiMap} sizeClass="w-3.5 h-3.5 mx-0.5" />
          </Link>
          {richBody}
        </div>
        <div className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-0.5 transition shrink-0">
          <button
            type="button"
            onClick={() => onReply(msg)}
            title={`Reply to ${senderName}`}
            aria-label={`Reply to ${senderName}`}
            className="p-0.5 rounded text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
          >
            <MessageCircle className="w-3 h-3" />
          </button>
          {!isMe && (
            <button
              type="button"
              disabled={!profile?.lud16}
              onClick={() => {
                if (profile?.lud16) {
                  onZap({
                    pubkey: msg.senderPubkey,
                    name: senderName,
                    lud16: profile.lud16,
                    eventId: msg.id,
                  })
                }
              }}
              title={
                profile?.lud16
                  ? `Zap ${senderName} (${profile.lud16})`
                  : 'Author has no Lightning Address'
              }
              aria-label={profile?.lud16 ? `Zap ${senderName}` : 'Zap unavailable'}
              className={
                profile?.lud16
                  ? 'p-0.5 rounded text-fw-muted hover:text-fw-zap-text hover:bg-fw-zap/15 cursor-pointer'
                  : 'p-0.5 rounded text-fw-muted opacity-30 cursor-not-allowed'
              }
            >
              <Zap className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>
    </div>
  )
})

/**
 * Persistent draggable floating Picture-in-Picture mini-player manager supporting up to 2 simultaneous streams
 * stacked along the right edge (slot #2 pops out cleanly above slot #1) with 1-click audio switching.
 */
export function FloatingStreamPlayer() {
  const miniPlayers = useLiveStore((s) => s.miniPlayers)
  const [frontATag, setFrontATag] = useState<string | null>(null)
  const [slot0Height, setSlot0Height] = useState(232)
  const [viewportMetrics, setViewportMetrics] = useState(() =>
    typeof window !== 'undefined'
      ? { width: window.innerWidth, height: window.innerHeight }
      : { width: 1280, height: 800 },
  )

  useEffect(() => {
    const onResize = () => {
      setViewportMetrics({ width: window.innerWidth, height: window.innerHeight })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  if (miniPlayers.length === 0) return null

  const baseBottom = viewportMetrics.width < 768 ? 68 : 16
  const slot1DockBottomPx = baseBottom + slot0Height + 12

  return (
    <>
      {miniPlayers.map((stream, idx) => (
        <FloatingMiniWindow
          key={stream.aTag}
          stream={stream}
          slotIndex={idx === 0 ? 0 : 1}
          totalSlots={miniPlayers.length}
          isFront={
            frontATag
              ? frontATag === stream.aTag
              : idx === miniPlayers.length - 1
          }
          dockBottomPx={idx === 1 ? slot1DockBottomPx : undefined}
          viewportHeight={viewportMetrics.height}
          onBringToFront={() => setFrontATag(stream.aTag)}
          onHeightChange={idx === 0 ? setSlot0Height : undefined}
        />
      ))}
    </>
  )
}

function FloatingMiniWindow({
  stream,
  slotIndex,
  totalSlots,
  isFront,
  dockBottomPx,
  viewportHeight,
  onBringToFront,
  onHeightChange,
}: {
  stream: MiniPlayerStream
  slotIndex: 0 | 1
  totalSlots: number
  isFront: boolean
  dockBottomPx?: number
  viewportHeight: number
  onBringToFront: () => void
  onHeightChange?: (height: number) => void
}) {
  const audioOwner = useLiveStore((s) => s.audioOwner)
  const setAudioOwner = useLiveStore((s) => s.setAudioOwner)
  const swapAudioFromMini = useLiveStore((s) => s.swapAudioFromMini)
  const mainPlayerActive = useLiveStore((s) => s.mainPlayerActive)
  const hasInlineStream = useLiveStore((s) => Boolean(s.activeInlineStreamKey))
  const rawMiniMessages = useLiveStore((s) => s.miniChatByATag[stream.aTag] ?? EMPTY_MINI_CHAT)
  const closeMiniPlayer = useLiveStore((s) => s.closeMiniPlayer)
  const markStreamOffline = useLiveStore((s) => s.markStreamOffline)
  const markStreamOnline = useLiveStore((s) => s.markStreamOnline)
  const subscribeMiniChat = useLiveStore((s) => s.subscribeMiniChat)
  const sendChatMessage = useLiveStore((s) => s.sendChatMessage)

  const signer = useAuthStore((s) => s.signer)
  const myPubkey = useAuthStore((s) => s.pubkey)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const blossomServers = useSettingsStore((s) => s.blossomServers)
  const asciiEmoticonsEnabled = useSettingsStore((s) => s.asciiEmoticonsEnabled)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const mutedWords = useSettingsStore((s) => s.mutedWords)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const privateMutedWords = useSettingsStore((s) => s.privateMutedWords)

  const [size, setSize] = useState<MiniPlayerSize>(() =>
    loadSavedMiniSize(slotIndex === 1 ? 310 : undefined),
  )
  const latestSizeRef = useRef(size)
  latestSizeRef.current = size
  const [chatOpen, setChatOpen] = useState(() =>
    slotIndex === 0 && typeof window !== 'undefined' ? window.innerWidth >= 640 : false,
  )
  const [selfHeight, setSelfHeight] = useState(220)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [replyTarget, setReplyTarget] = useState<LiveChatMessage | null>(null)
  const [attachments, setAttachments] = useState<BlossomUploadResult[]>([])
  const [uploading, setUploading] = useState(false)
  const [uploadingHost, setUploadingHost] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [lightboxMedia, setLightboxMedia] = useState<MediaAttachment | null>(null)
  const [chatZapTarget, setChatZapTarget] = useState<ChatZapTarget | null>(null)
  const [nativePipSupported, setNativePipSupported] = useState(false)
  const [pos, setPos] = useState<DragPosition | null>(null)
  const [nativePipActive, setNativePipActive] = useState(false)
  const [miniFullscreen, setMiniFullscreen] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [resizing, setResizing] = useState(false)

  const containerRef = useRef<HTMLDivElement | null>(null)
  const videoElRef = useRef<HTMLVideoElement | null>(null)
  const chatScrollRef = useRef<HTMLDivElement | null>(null)
  const chatInputRef = useRef<HTMLInputElement | null>(null)
  const emoteBtnRef = useRef<HTMLButtonElement | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const stickToBottomRef = useRef(true)
  const suppressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const miniEmotes = useEmoteInput({
    value: draft,
    onChange: setDraft,
    inputRef: chatInputRef,
    asciiConvertEnabled: asciiEmoticonsEnabled,
  })
  const closeEmotePicker = miniEmotes.closePicker

  const dragStateRef = useRef<{
    pointerId: number
    startPointerX: number
    startPointerY: number
    startLeft: number
    startTop: number
    width: number
    height: number
    moved: boolean
  } | null>(null)
  const resizeStateRef = useRef<{
    pointerId: number
    corner: 'tl' | 'br'
    startPointerX: number
    startPointerY: number
    startWidth: number
    startChatHeight: number
    startLeft: number
    startTop: number
    startRight: number
    startBottom: number
    wasPositioned: boolean
    chatWasOpen: boolean
  } | null>(null)
  const suppressNextLinkClickRef = useRef(false)

  const decoded = useMemo(
    () => (stream.naddr ? decodeLiveNaddr(stream.naddr) : null),
    [stream.naddr],
  )
  const primaryBlossomHost = useMemo(
    () => formatBlossomHost(buildCandidateServers(blossomServers)[0]),
    [blossomServers],
  )

  useEffect(() => {
    setNativePipSupported(
      typeof document !== 'undefined' &&
        'pictureInPictureEnabled' in document &&
        Boolean(document.pictureInPictureEnabled),
    )
    return () => {
      if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current)
      if (
        typeof document !== 'undefined' &&
        document.pictureInPictureElement &&
        document.pictureInPictureElement === videoElRef.current
      ) {
        void document.exitPictureInPicture().catch(() => {})
      }
    }
  }, [])

  // Measure rendered container height so slot #2 stays positioned cleanly above slot #1
  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const measure = () => {
      const h = Math.round(el.getBoundingClientRect().height)
      if (h > 0) {
        setSelfHeight(h)
        onHeightChange?.(h)
      }
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [onHeightChange, size.width, size.chatHeight, chatOpen, stream.aTag])

  // Collapse chat automatically on slot #2 when viewport is tight (<640px)
  useEffect(() => {
    if (slotIndex === 1 && typeof window !== 'undefined' && window.innerWidth < 640) {
      setChatOpen(false)
    }
  }, [slotIndex])

  // Reset per-stream transient UI state on unmount or stream swap
  useEffect(() => {
    setDraft('')
    setReplyTarget(null)
    setChatZapTarget(null)
    setAttachments([])
    setDragOver(false)
    closeEmotePicker()
    setDragging(false)
    dragStateRef.current = null
    stickToBottomRef.current = true
  }, [stream.aTag, closeEmotePicker])

  // Subscribe to live chat & zaps for this mini-player slot
  useEffect(() => {
    if (!decoded) return
    return subscribeMiniChat(decoded.hostPubkey, decoded.dTag, decoded.relays)
  }, [stream.aTag, decoded, subscribeMiniChat])

  const messages = useMemo(() => {
    const mutedPkSet = new Set(
      [...mutedPubkeys, ...privateMutedPubkeys].map((p) => p.trim().toLowerCase()).filter(Boolean),
    )
    const allMutedWords = (
      privateMutedWords.length > 0 ? [...mutedWords, ...privateMutedWords] : mutedWords
    )
      .map((w) => w.trim().toLowerCase())
      .filter((w) => w.length >= 2)
    return rawMiniMessages.filter((m) => {
      if (mutedPkSet.has(m.senderPubkey.toLowerCase())) return false
      if (allMutedWords.length > 0 && m.content) {
        const lower = m.content.toLowerCase()
        if (allMutedWords.some((w) => lower.includes(w))) return false
      }
      return true
    })
  }, [rawMiniMessages, mutedPubkeys, mutedWords, privateMutedPubkeys, privateMutedWords])

  const messageById = useMemo(() => {
    const map = new Map<string, LiveChatMessage>()
    for (const m of messages) map.set(m.id, m)
    return map
  }, [messages])

  const lastMessageId = messages[messages.length - 1]?.id

  // Auto-scroll mini chat when pinned to bottom (tracks lastMessageId so it keeps working past the 150-msg cap)
  useEffect(() => {
    if (!chatOpen || !stickToBottomRef.current) return
    const el = chatScrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length, lastMessageId, chatOpen])

  // Keep custom size clamped to viewport across window resizes
  useEffect(() => {
    const onResize = () => {
      setSize((prev) => {
        const clamped = clampSize(prev.width, prev.chatHeight)
        return clamped.width === prev.width && clamped.chatHeight === prev.chatHeight
          ? prev
          : clamped
      })
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  // Continuously keep dragged mini-player clamped inside the viewport across resizes, reopen, size changes, or chat toggle
  useEffect(() => {
    if (!pos) return
    const el = containerRef.current
    if (!el) return
    const reclamp = () => {
      const rect = el.getBoundingClientRect()
      if (rect.width === 0 || rect.height === 0) return
      setPos((prev) => {
        if (!prev) return null
        const clamped = clampPosition(prev.x, prev.y, rect.width, rect.height)
        return clamped.x === prev.x && clamped.y === prev.y ? prev : clamped
      })
    }
    reclamp()
    let ro: ResizeObserver | null = null
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(reclamp)
      ro.observe(el)
    }
    window.addEventListener('resize', reclamp)
    return () => {
      ro?.disconnect()
      window.removeEventListener('resize', reclamp)
    }
  }, [pos !== null, stream.aTag, size.width, size.chatHeight, chatOpen])

  // Corner drag-to-resize listeners
  useEffect(() => {
    if (!resizing) return

    const onPointerMove = (e: PointerEvent) => {
      const st = resizeStateRef.current
      if (!st || e.pointerId !== st.pointerId) return
      const dx = e.clientX - st.startPointerX
      const dy = e.clientY - st.startPointerY

      const rawWidth = st.corner === 'br' ? st.startWidth + dx : st.startWidth - dx
      const videoHeightDelta = ((rawWidth - st.startWidth) * 9) / 16
      const rawChatHeight = st.chatWasOpen
        ? st.corner === 'br'
          ? st.startChatHeight + dy - videoHeightDelta
          : st.startChatHeight - dy - videoHeightDelta
        : st.startChatHeight

      const next = clampSize(rawWidth, rawChatHeight)
      latestSizeRef.current = next
      setSize(next)

      if (st.corner === 'tl' && st.wasPositioned) {
        const nextTotalHeight =
          st.startBottom - st.startTop + (next.width - st.startWidth) * (9 / 16) +
          (st.chatWasOpen ? next.chatHeight - st.startChatHeight : 0)
        setPos(
          clampPosition(
            st.startRight - next.width,
            st.startBottom - nextTotalHeight,
            next.width,
            nextTotalHeight,
          ),
        )
      }
    }

    const onPointerUp = (e: PointerEvent) => {
      const st = resizeStateRef.current
      if (st && e.pointerId !== st.pointerId) return
      resizeStateRef.current = null
      setResizing(false)
      if (st) saveMiniSize(latestSizeRef.current)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
    }
  }, [resizing])

  // Pointer drag listeners (filtered by pointerId so multi-touch or iframes never corrupt drag)
  useEffect(() => {
    if (!dragging) return

    const onPointerMove = (e: PointerEvent) => {
      const st = dragStateRef.current
      if (!st || e.pointerId !== st.pointerId) return
      const dx = e.clientX - st.startPointerX
      const dy = e.clientY - st.startPointerY
      if (!st.moved && Math.hypot(dx, dy) < 4) return
      st.moved = true
      setPos(clampPosition(st.startLeft + dx, st.startTop + dy, st.width, st.height))
    }

    const onPointerUp = (e: PointerEvent) => {
      const st = dragStateRef.current
      if (st && e.pointerId !== st.pointerId) return
      if (st?.moved) {
        suppressNextLinkClickRef.current = true
        if (suppressTimerRef.current) clearTimeout(suppressTimerRef.current)
        suppressTimerRef.current = setTimeout(() => {
          suppressTimerRef.current = null
          suppressNextLinkClickRef.current = false
        }, 120)
      }
      dragStateRef.current = null
      setDragging(false)
    }

    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onPointerUp)
    window.addEventListener('pointercancel', onPointerUp)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
    }
  }, [dragging])

  const handleVideoElement = useCallback((el: HTMLVideoElement | null) => {
    videoElRef.current = el
  }, [])

  const handleHeaderPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement | null
    if (target?.closest('button') || target?.closest('[data-no-drag]')) return
    const el = containerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore if capture unsupported
    }
    dragStateRef.current = {
      pointerId: e.pointerId,
      startPointerX: e.clientX,
      startPointerY: e.clientY,
      startLeft: rect.left,
      startTop: rect.top,
      width: rect.width,
      height: rect.height,
      moved: false,
    }
    setDragging(true)
  }

  const toggleNativePip = async () => {
    const video = videoElRef.current
    if (!video || !nativePipSupported) return
    try {
      if (document.pictureInPictureElement === video) {
        await document.exitPictureInPicture()
        setNativePipActive(false)
      } else if (typeof video.requestPictureInPicture === 'function') {
        await video.requestPictureInPicture()
        setNativePipActive(true)
      }
    } catch {
      // Browser may block PiP until metadata is ready; user can retry once playing
    }
  }

  // Browser PiP (native Picture-in-Picture window): while it is open, park the in-page floating
  // mini player off-screen so the user never gets two floating players at once.
  useEffect(() => {
    const onEnter = () => {
      if (videoElRef.current && document.pictureInPictureElement === videoElRef.current) {
        setNativePipActive(true)
      }
    }
    const onLeave = () => setNativePipActive(false)
    document.addEventListener('enterpictureinpicture', onEnter, true)
    document.addEventListener('leavepictureinpicture', onLeave, true)
    return () => {
      document.removeEventListener('enterpictureinpicture', onEnter, true)
      document.removeEventListener('leavepictureinpicture', onLeave, true)
    }
  }, [])

  // Mini-player fullscreen (yellow Full button)
  useEffect(() => {
    const onFs = () => setMiniFullscreen(isDocumentFullscreen(containerRef.current))
    return addFullscreenChangeListener(onFs)
  }, [])

  const toggleMiniFullscreen = () => {
    toggleElementFullscreen(containerRef.current, videoElRef.current)
  }

  /** Capture live play/audio state before navigating from mini-player back to docked /live/:naddr. */
  const prepareDockHandoff = (closeNow: boolean) => {
    const video = videoElRef.current
    const wasPlaying = video ? !video.paused && !video.ended : true
    const wasAudible = useLiveStore.getState().audioOwner === stream.aTag
    useLiveStore.getState().setDockResumeState({
      aTag: stream.aTag,
      wasPlaying,
      wasAudible,
    })
    if (miniFullscreen) {
      exitDocumentFullscreen(containerRef.current)
    }
    if (closeNow) {
      closeMiniPlayer(stream.aTag)
    }
  }

  const handleUploadFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return
    if (!signer?.canSign) {
      openAuthModal()
      return
    }
    const list = Array.from(files).filter(
      (f) => f.type.startsWith('image/') || f.type.startsWith('video/'),
    )
    if (list.length === 0) {
      useNostrStore.getState().setToast('Drop an image or video to upload via Blossom')
      return
    }
    setUploading(true)
    setUploadingHost(primaryBlossomHost)
    try {
      for (const file of list.slice(0, 3)) {
        const res = await uploadToBlossom(
          file,
          file.type || 'application/octet-stream',
          signer,
          blossomServers,
          fetch,
          ({ host }) => setUploadingHost(host),
        )
        setAttachments((prev) => [...prev, res])
        useNostrStore.getState().setToast(formatBlossomUploadToast(res))
      }
    } catch (err) {
      useNostrStore
        .getState()
        .setToast(err instanceof Error ? err.message : 'Blossom upload failed')
    } finally {
      setUploading(false)
      setUploadingHost(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handleSendMiniChat = async () => {
    const cleanText = draft.trim()
    if ((!cleanText && attachments.length === 0) || !decoded || sending || uploading) return
    if (containsNsecSecret(cleanText)) {
      useNostrStore.getState().setToast(NSEC_BLOCK_MESSAGE)
      return
    }
    setSending(true)
    try {
      const mediaUrls = attachments.map((a) => a.url).join('\n')
      const fullContent = [cleanText, mediaUrls].filter(Boolean).join('\n')
      const imetaTags = attachments.map((a) => buildImetaTag(a))
      await sendChatMessage(
        decoded.hostPubkey,
        decoded.dTag,
        fullContent,
        replyTarget?.id,
        imetaTags,
      )
      setDraft('')
      setAttachments([])
      setReplyTarget(null)
      stickToBottomRef.current = true
    } catch (err) {
      useNostrStore
        .getState()
        .setToast(err instanceof Error ? err.message : 'Failed to send chat message')
    } finally {
      setSending(false)
    }
  }

  const handleResizePointerDown = (
    corner: 'tl' | 'br',
    e: React.PointerEvent<HTMLDivElement>,
  ) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const el = containerRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // ignore if capture unsupported
    }
    resizeStateRef.current = {
      pointerId: e.pointerId,
      corner,
      startPointerX: e.clientX,
      startPointerY: e.clientY,
      startWidth: rect.width,
      startChatHeight: size.chatHeight,
      startLeft: rect.left,
      startTop: rect.top,
      startRight: rect.right,
      startBottom: rect.bottom,
      wasPositioned: pos !== null,
      chatWasOpen: chatOpen && Boolean(decoded),
    }
    setResizing(true)
  }

  const currentPresetIdx = size.width <= 380 ? 0 : size.width <= 520 ? 1 : 2
  const currentPresetLabel = SIZE_PRESETS[currentPresetIdx].label
  const handleCycleSizePreset = () => {
    const nextPreset = SIZE_PRESETS[(currentPresetIdx + 1) % SIZE_PRESETS.length]
    const clamped = clampSize(nextPreset.width, nextPreset.chatHeight)
    setSize(clamped)
    saveMiniSize(clamped)
  }

  const hasCompetingPlayer = mainPlayerActive || hasInlineStream
  const miniHasAudio = audioOwner === stream.aTag
  const canSwapAudio =
    stream.kind !== 'youtube' && (totalSlots > 1 || hasCompetingPlayer || !miniHasAudio)
  const showChatPanel = chatOpen && Boolean(decoded)
  const clampedDockBottomPx =
    dockBottomPx !== undefined
      ? Math.min(dockBottomPx, Math.max(EDGE_MARGIN, viewportHeight - selfHeight - EDGE_MARGIN))
      : undefined

  return (
    <>
      <div
        ref={containerRef}
        onPointerDownCapture={onBringToFront}
        style={
          miniFullscreen
            ? undefined
            : {
                width: `${size.width}px`,
                ...(pos
                  ? { left: `${pos.x}px`, top: `${pos.y}px` }
                  : clampedDockBottomPx !== undefined
                    ? { bottom: `${clampedDockBottomPx}px` }
                    : {}),
                ...(nativePipActive
                  ? { left: '-10000px', top: '-10000px', opacity: 0, pointerEvents: 'none' as const }
                  : {}),
              }
        }
        aria-hidden={nativePipActive || undefined}
        data-native-pip={nativePipActive ? 'active' : undefined}
        className={`fw-fs-host ${
          miniFullscreen
            ? 'fixed inset-0 z-50 w-screen h-screen max-w-none max-h-none rounded-none border-0 bg-black flex flex-col overflow-hidden'
            : `fixed ${isFront ? 'z-[42]' : 'z-40'} rounded-2xl overflow-visible bg-fw-surface-1/95 backdrop-blur-md border shadow-2xl shadow-black/75 max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] flex flex-col ${
                pos
                  ? ''
                  : clampedDockBottomPx !== undefined
                    ? 'right-2 sm:right-4'
                    : 'bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] md:bottom-4 right-2 sm:right-4'
              } ${
                dragging || resizing
                  ? 'border-fw-primary select-none'
                  : miniHasAudio
                    ? 'border-fw-primary/65 ring-1 ring-fw-primary/25 transition-[width]'
                    : 'border-fw-outline-variant transition-[width]'
              }`
        }`}
      >
        {/* Top-left corner drag-to-resize handle (ideal when docked at bottom-right) */}
        {!miniFullscreen && (
          <div
            data-no-drag
            onPointerDown={(e) => handleResizePointerDown('tl', e)}
            title="Drag corner to resize mini-player"
            aria-label="Resize mini-player from top-left corner"
            className="absolute top-0 left-0 w-3.5 h-3.5 z-30 cursor-nwse-resize touch-none"
          />
        )}

        {/* Draggable compact control header (hidden in fullscreen so video fills 100% of screen) */}
        {!miniFullscreen && (
        <div
          onPointerDown={handleHeaderPointerDown}
          onDoubleClick={() => setPos(null)}
          title="Drag to move · Double-click to snap back to corner"
          className={`rounded-t-2xl px-2 py-1.5 bg-fw-surface-1 border-b border-fw-outline-variant flex items-center justify-between gap-1.5 touch-none select-none shrink-0 ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="flex items-center gap-1 min-w-0 flex-1">
            <GripVertical className="w-3.5 h-3.5 text-fw-muted shrink-0" />
            {totalSlots > 1 && (
              <span className="px-1 py-0.5 rounded bg-fw-surface-3 border border-fw-outline-variant text-[9px] font-mono font-bold text-fw-muted shrink-0">
                #{slotIndex + 1}
              </span>
            )}
            {stream.naddr || stream.notePath ? (
              <Link
                to={stream.naddr ? `/live/${stream.naddr}` : stream.notePath!}
                draggable={false}
                onClick={(e) => {
                  if (suppressNextLinkClickRef.current) {
                    e.preventDefault()
                    e.stopPropagation()
                    return
                  }
                  if (stream.naddr) {
                    prepareDockHandoff(false)
                  }
                }}
                className="flex items-center gap-1.5 min-w-0 flex-1 group"
                title={
                  stream.naddr
                    ? 'Click to return to full stream & live chat · Drag to move'
                    : 'Click to open note · Drag to move'
                }
              >
                {stream.isLive && (
                  <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[9px] font-bold uppercase flex items-center gap-1 shrink-0">
                    <Radio className="w-2.5 h-2.5 animate-pulse" />
                    LIVE
                  </span>
                )}
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-fw-text group-hover:text-fw-accent-text truncate leading-tight transition">
                    {stream.title}
                  </div>
                  {stream.hostName && (
                    <div className="text-[10px] text-fw-muted truncate leading-tight">
                      {stream.hostName}
                    </div>
                  )}
                </div>
              </Link>
            ) : (
              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-fw-text truncate leading-tight">
                    {stream.title}
                  </div>
                  {stream.hostName && (
                    <div className="text-[10px] text-fw-muted truncate leading-tight">
                      {stream.hostName}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {canSwapAudio && (
              <button
                type="button"
                onClick={() => swapAudioFromMini(stream.aTag)}
                title={
                  miniHasAudio
                    ? totalSlots > 1
                      ? 'Audio playing here — click to switch audio to the other mini-player'
                      : 'Mini-player audio is on — click to swap audio to main stream'
                    : 'Switch audio to this mini-player (mutes other streams)'
                }
                aria-label={miniHasAudio ? 'Audio active — switch audio' : 'Switch audio to this mini-player'}
                className={`px-1.5 py-1 rounded-lg flex items-center gap-1 text-[10px] font-semibold transition cursor-pointer ${
                  miniHasAudio
                    ? 'bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary'
                    : 'bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text'
                }`}
              >
                {miniHasAudio ? (
                  <>
                    <Volume2 className="w-3 h-3" />
                    <span>Audio</span>
                  </>
                ) : (
                  <>
                    <VolumeX className="w-3 h-3" />
                    <span>{totalSlots > 1 ? 'Listen' : 'Swap'}</span>
                  </>
                )}
              </button>
            )}
            {decoded && (
              <button
                type="button"
                onClick={() => setChatOpen((v) => !v)}
                title={chatOpen ? 'Hide mini chat' : 'Show mini chat'}
                aria-label={chatOpen ? 'Hide mini chat' : 'Show mini chat'}
                className={`px-1.5 py-1 rounded-lg flex items-center gap-1 text-[10px] font-semibold transition cursor-pointer ${
                  chatOpen
                    ? 'bg-fw-primary/20 text-fw-accent-text'
                    : 'text-fw-muted hover:text-fw-text hover:bg-fw-surface-3'
                }`}
              >
                <MessageCircle className="w-3.5 h-3.5" />
                {messages.length > 0 && <span>{messages.length}</span>}
              </button>
            )}
            {nativePipSupported && stream.kind !== 'youtube' && (
              <button
                type="button"
                onClick={() => void toggleNativePip()}
                title="Float in browser Picture-in-Picture window (works across browser tabs)"
                aria-label="Browser Picture-in-Picture"
                className="p-1 rounded-lg text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 cursor-pointer"
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (
                  typeof document !== 'undefined' &&
                  document.pictureInPictureElement &&
                  document.pictureInPictureElement === videoElRef.current
                ) {
                  void document.exitPictureInPicture().catch(() => {})
                }
                closeMiniPlayer(stream.aTag)
              }}
              title="Close mini-player"
              aria-label="Close mini-player"
              className="p-1 rounded-lg text-fw-muted hover:text-fw-error-text hover:bg-fw-surface-3 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
        )}

        {/* Persistent video / stream / YouTube player — hover group scoped strictly to the video frame */}
        <div
          className={`group/mini relative ${
            miniFullscreen
              ? 'flex-1 min-h-0 w-full h-full overflow-hidden bg-black'
              : `shrink-0 ${showChatPanel ? 'overflow-hidden' : 'overflow-hidden rounded-b-2xl'}`
          }`}
        >
          {/* Top-corner actions (floating mini player): top-left = yellow Full/Live + red Live/Mini;
              top-right = green screen-size M / L / XL (hidden in fullscreen). Revealed on video hover
              or keyboard focus-visible (always on touch); clicks blur so buttons never stick visible. */}
          <div className="pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between p-2">
            <div className="flex items-center gap-2 pointer-events-auto sm:pointer-events-none sm:opacity-0 sm:group-hover/mini:opacity-100 sm:group-hover/mini:pointer-events-auto has-[:focus-visible]:opacity-100 sm:has-[:focus-visible]:pointer-events-auto transition">
              {miniFullscreen ? (
                <>
                  {/* Fullscreen mode: yellow = Live screen page (docked), red = back to the floating Mini
                      player (exit fullscreen). No resize button in fullscreen. */}
                  {(stream.naddr || stream.notePath) && (
                    <Link
                      to={stream.naddr ? `/live/${stream.naddr}` : stream.notePath!}
                      data-no-drag
                      onClick={(e) => {
                        e.stopPropagation()
                        if (suppressNextLinkClickRef.current) {
                          e.preventDefault()
                          return
                        }
                        if (stream.naddr) {
                          prepareDockHandoff(true)
                        } else {
                          closeMiniPlayer(stream.aTag)
                        }
                      }}
                      title={stream.naddr ? 'Live screen page (docked)' : 'Open note thread'}
                      aria-label="Live screen page"
                      data-testid="mini-fullscreen-live-button"
                      className="pointer-events-auto w-11 h-11 rounded-full bg-yellow-400/95 hover:bg-yellow-300 text-black flex flex-col items-center justify-center gap-[1px] border border-yellow-200/70 shadow-lg transition hover:scale-105"
                    >
                      <Radio className="w-4 h-4" />
                      <span className="text-[8.5px] font-extrabold leading-none tracking-tight">Live</span>
                    </Link>
                  )}
                  <button
                    type="button"
                    data-no-drag
                    onClick={(e) => {
                      e.stopPropagation()
                      e.currentTarget.blur()
                      toggleMiniFullscreen()
                    }}
                    title="Return to Mini player"
                    aria-label="Return to Mini player"
                    data-testid="mini-fullscreen-exit-button"
                    className="pointer-events-auto w-9 h-9 rounded-full bg-red-600/90 hover:bg-red-500 border border-red-300/50 text-white flex flex-col items-center justify-center gap-[1px] shadow-lg transition hover:scale-105 cursor-pointer"
                  >
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span className="text-[8px] font-bold leading-none tracking-tight">Mini</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    data-no-drag
                    onClick={(e) => {
                      e.stopPropagation()
                      e.currentTarget.blur()
                      toggleMiniFullscreen()
                    }}
                    title="Fullscreen"
                    aria-label="Fullscreen"
                    data-testid="mini-fullscreen-button"
                    className="pointer-events-auto w-11 h-11 rounded-full bg-yellow-400/95 hover:bg-yellow-300 text-black flex flex-col items-center justify-center gap-[1px] border border-yellow-200/70 shadow-lg transition hover:scale-105 cursor-pointer"
                  >
                    <Maximize className="w-4 h-4" />
                    <span className="text-[8.5px] font-extrabold leading-none tracking-tight">Full</span>
                  </button>
                  {(stream.naddr || stream.notePath) && (
                    <Link
                      to={stream.naddr ? `/live/${stream.naddr}` : stream.notePath!}
                      data-no-drag
                      onClick={(e) => {
                        e.stopPropagation()
                        if (suppressNextLinkClickRef.current) {
                          e.preventDefault()
                          return
                        }
                        if (stream.naddr) {
                          prepareDockHandoff(true)
                        } else {
                          closeMiniPlayer(stream.aTag)
                        }
                      }}
                      title={stream.naddr ? 'Back to Live Streams (docked)' : 'Open note thread (docked)'}
                      aria-label={stream.naddr ? 'Back to Live Streams docked' : 'Open note thread'}
                      data-testid="mini-dock-live-button"
                      className="pointer-events-auto w-9 h-9 rounded-full bg-red-600/90 hover:bg-red-500 border border-red-300/50 text-white flex flex-col items-center justify-center gap-[1px] shadow-lg transition hover:scale-105"
                    >
                      <Radio className="w-3 h-3" />
                      <span className="text-[8px] font-bold leading-none tracking-tight">Live</span>
                    </Link>
                  )}
                </>
              )}
            </div>

            {!miniFullscreen && (
              <div className="flex items-center pointer-events-auto sm:pointer-events-none sm:opacity-0 sm:group-hover/mini:opacity-100 sm:group-hover/mini:pointer-events-auto has-[:focus-visible]:opacity-100 sm:has-[:focus-visible]:pointer-events-auto transition">
                <button
                  type="button"
                  data-no-drag
                  onClick={(e) => {
                    e.stopPropagation()
                    e.currentTarget.blur()
                    handleCycleSizePreset()
                  }}
                  title={`Screen size: ${currentPresetLabel} (click for M / L / XL)`}
                  aria-label={`Screen size ${currentPresetLabel} — click to change`}
                  data-testid="mini-size-button"
                  className="pointer-events-auto w-9 h-9 rounded-full bg-emerald-500/95 hover:bg-emerald-400 border border-emerald-200/70 text-black flex flex-col items-center justify-center gap-[1px] shadow-lg transition hover:scale-105 cursor-pointer"
                >
                  {currentPresetIdx === 2 ? (
                    <Minimize2 className="w-3 h-3" />
                  ) : (
                    <Maximize2 className="w-3 h-3" />
                  )}
                  <span className="text-[8px] font-extrabold leading-none tracking-tight">{currentPresetLabel}</span>
                </button>
              </div>
            )}
          </div>
          {stream.kind === 'youtube' ? (
            <div className={miniFullscreen ? 'w-full h-full bg-black' : 'w-full aspect-video bg-black'}>
              <iframe
                key={stream.aTag}
                src={stream.streamUrl}
                title={stream.title}
                referrerPolicy="strict-origin-when-cross-origin"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                allowFullScreen
                className="w-full h-full border-0"
              />
            </div>
          ) : stream.kind === 'video' ? (
            <FireWispVideoPlayer
              key={stream.aTag}
              src={stream.streamUrl}
              poster={stream.posterUrl}
              sourceLabel={stream.title}
              notePath={stream.notePath}
              compact={!miniFullscreen}
              autoPlay
              disablePopOut
              forceMuted={!miniHasAudio}
              initialTimeSec={stream.initialTimeSec}
              onRequestFocus={() => setAudioOwner(stream.aTag)}
              onVideoElement={handleVideoElement}
              className={miniFullscreen ? 'w-full h-full flex items-center justify-center' : ''}
              videoClassName={
                miniFullscreen
                  ? 'w-full h-full object-contain bg-black'
                  : 'w-full max-h-[280px] object-contain bg-black'
              }
            />
          ) : (
            <HlsVideoPlayer
              key={stream.aTag}
              streamUrl={stream.streamUrl}
              whepUrl={stream.whepUrl}
              posterUrl={stream.posterUrl}
              title={stream.title}
              sourceLabel={formatAudioSourceLabel(stream.hostName, stream.title, stream.streamUrl)}
              isLive={stream.isLive}
              autoStart
              compact={!miniFullscreen}
              fillContainer={miniFullscreen}
              forceMuted={!miniHasAudio}
              centerOverlay={<></>}
              onRequestFocus={() => setAudioOwner(stream.aTag)}
              onVideoElement={handleVideoElement}
              onPlaybackReady={() => markStreamOnline(stream.aTag)}
              onStreamOffline={() => markStreamOffline(stream.aTag)}
            />
          )}
        </div>

        {/* Compact Collapsible Live Chat (full emote, upload & reply parity) */}
        {!miniFullscreen && showChatPanel && (
          <div
            onDragOver={(e) => {
              if (e.dataTransfer.types.includes('Files')) {
                e.preventDefault()
                setDragOver(true)
              }
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDragOver(false)
              }
            }}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(false)
              if (e.dataTransfer.files?.length) {
                void handleUploadFiles(e.dataTransfer.files)
              }
            }}
            className="relative border-t border-fw-outline-variant bg-fw-surface-0 flex flex-col min-h-0 flex-1 rounded-b-2xl"
          >
            {dragOver && (
              <div className="absolute inset-0 z-20 bg-fw-surface-0/90 backdrop-blur-sm flex flex-col items-center justify-center gap-1.5 p-3 text-center pointer-events-none rounded-b-2xl">
                <ImagePlus className="w-6 h-6 text-fw-accent-text" />
                <p className="text-[11px] font-semibold text-fw-text">
                  Drop media → {primaryBlossomHost}
                </p>
              </div>
            )}

            <div
              ref={chatScrollRef}
              onScroll={() => {
                const el = chatScrollRef.current
                if (!el) return
                stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48
              }}
              style={{ height: `${size.chatHeight}px` }}
              className="min-h-[96px] overflow-y-auto px-2.5 py-2 space-y-1.5"
            >
              {messages.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[11px] text-fw-muted">
                  No live chat messages yet.
                </div>
              ) : (
                messages.map((m) => (
                  <MiniChatRow
                    key={m.id}
                    msg={m}
                    replyParent={m.replyToId ? messageById.get(m.replyToId) : undefined}
                    myPubkey={myPubkey}
                    onReply={(target) => {
                      setReplyTarget(target)
                      chatInputRef.current?.focus()
                    }}
                    onZap={setChatZapTarget}
                    onOpenLightbox={setLightboxMedia}
                  />
                ))
              )}
            </div>

            {uploading && uploadingHost && (
              <div className="px-2.5 py-1 bg-fw-surface-1 border-t border-fw-outline-variant flex items-center gap-1.5 text-[10px] text-fw-accent-text shrink-0">
                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                <span className="truncate font-mono">Uploading to {uploadingHost}…</span>
              </div>
            )}

            {attachments.length > 0 && (
              <div className="px-2 py-1.5 bg-fw-surface-1 border-t border-fw-outline-variant flex flex-wrap gap-1.5 shrink-0">
                {attachments.map((att, idx) => (
                  <div
                    key={att.url}
                    title={`Hosted on ${formatBlossomHost(att.server)}`}
                    className="relative w-10 h-10 rounded-lg overflow-hidden border border-fw-outline-variant bg-fw-surface-0"
                  >
                    {att.type.startsWith('image/') ? (
                      <img
                        src={att.url}
                        alt="Uploaded preview"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[9px] text-fw-muted p-1 text-center">
                        video
                      </div>
                    )}
                    <button
                      type="button"
                      onClick={() => setAttachments((p) => p.filter((_, i) => i !== idx))}
                      className="absolute top-0.5 right-0.5 p-0.5 rounded-full bg-black/80 text-white hover:bg-red-600 cursor-pointer"
                      aria-label="Remove attachment"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {replyTarget && (
              <div className="px-2.5 py-1 bg-fw-surface-2 border-t border-fw-outline-variant flex items-center justify-between gap-2 text-[10px] text-fw-text-secondary shrink-0">
                <span className="truncate">
                  Replying to: <span className="text-fw-muted">{replyTarget.content}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  className="p-0.5 text-fw-muted hover:text-fw-text cursor-pointer"
                  aria-label="Cancel reply"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            <div className="relative px-2 py-1.5 border-t border-fw-outline-variant bg-fw-surface-1 shrink-0 rounded-b-2xl">
              {signer?.canSign ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void handleSendMiniChat()
                  }}
                  className="flex items-center gap-1"
                >
                  <EmoteAutocomplete
                    isOpen={miniEmotes.autocompleteOpen}
                    query={miniEmotes.autocompleteQuery}
                    results={miniEmotes.autocompleteResults}
                    activeIndex={miniEmotes.autocompleteActiveIndex}
                    onSelect={miniEmotes.selectAutocompleteEmote}
                    onHoverIndex={miniEmotes.setAutocompleteActiveIndex}
                    position="top"
                  />
                  <EmotePicker
                    isOpen={miniEmotes.pickerOpen}
                    onClose={miniEmotes.closePicker}
                    onSelect={miniEmotes.insertEmote}
                    recentEmotes={miniEmotes.recentEmotes}
                    anchorRef={emoteBtnRef}
                    position="top"
                    align="left"
                  />
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,video/*"
                    multiple
                    className="hidden"
                    onChange={(e) => void handleUploadFiles(e.target.files)}
                  />
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    title="Upload image via Blossom (or drag & drop / paste)"
                    aria-label="Upload image via Blossom"
                    className="p-1 rounded-lg text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    {uploading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-accent-text" />
                    ) : (
                      <ImagePlus className="w-3.5 h-3.5" />
                    )}
                  </button>
                  <button
                    ref={emoteBtnRef}
                    type="button"
                    onClick={miniEmotes.togglePicker}
                    title="Insert emoji (or type :shortcode)"
                    aria-label="Insert emoji"
                    className={`p-1 rounded-lg cursor-pointer shrink-0 ${
                      miniEmotes.pickerOpen
                        ? 'bg-fw-primary/15 text-fw-accent-text'
                        : 'text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3'
                    }`}
                  >
                    <Smile className="w-3.5 h-3.5" />
                  </button>
                  <input
                    ref={chatInputRef}
                    type="text"
                    value={draft}
                    onChange={miniEmotes.inputProps.onChange}
                    onKeyDown={miniEmotes.inputProps.onKeyDown}
                    onSelect={miniEmotes.inputProps.onSelect}
                    onClick={miniEmotes.inputProps.onClick}
                    onPaste={(e) => {
                      const dt = e.clipboardData
                      if (!dt) return
                      const files: File[] = []
                      if (dt.files && dt.files.length > 0) {
                        files.push(...Array.from(dt.files))
                      } else if (dt.items) {
                        for (const item of Array.from(dt.items)) {
                          if (item.kind === 'file') {
                            const f = item.getAsFile()
                            if (f) files.push(f)
                          }
                        }
                      }
                      if (files.length > 0) {
                        e.preventDefault()
                        void handleUploadFiles(files)
                        return
                      }
                      const pastedText = dt.getData('text/plain')
                      if (pastedText && containsNsecSecret(pastedText)) {
                        e.preventDefault()
                        useNostrStore.getState().setToast(NSEC_BLOCK_MESSAGE)
                      }
                    }}
                    placeholder={
                      uploading
                        ? uploadingHost
                          ? `Uploading to ${uploadingHost}…`
                          : 'Uploading…'
                        : 'Chat in stream…'
                    }
                    maxLength={500}
                    className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-primary text-xs text-fw-text placeholder-fw-muted focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={sending || uploading || (!draft.trim() && attachments.length === 0)}
                    aria-label="Send chat message"
                    className="p-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-40 text-fw-on-primary shrink-0 transition cursor-pointer disabled:cursor-default"
                  >
                    {sending ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={openAuthModal}
                  className="w-full py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-[11px] font-medium text-fw-accent-text cursor-pointer"
                >
                  Sign in to chat
                </button>
              )}
            </div>
          </div>
        )}

        {/* Bottom-right corner drag-to-resize handle with subtle visual grip */}
        {!miniFullscreen && (
          <div
            data-no-drag
            onPointerDown={(e) => handleResizePointerDown('br', e)}
            title="Drag corner to resize mini-player"
            aria-label="Resize mini-player from bottom-right corner"
            className="absolute bottom-0 right-0 w-4 h-4 z-30 cursor-nwse-resize touch-none flex items-end justify-end p-0.5 opacity-60 hover:opacity-100 transition"
          >
            <svg viewBox="0 0 10 10" className="w-2.5 h-2.5 text-fw-muted pointer-events-none">
              <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </div>
        )}
      </div>

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
      {chatZapTarget && (
        <Suspense fallback={null}>
          <ZapModal
            recipientPubkey={chatZapTarget.pubkey}
            recipientName={chatZapTarget.name}
            lud16={chatZapTarget.lud16}
            eventId={chatZapTarget.eventId}
            onClose={() => setChatZapTarget(null)}
          />
        </Suspense>
      )}
    </>
  )
}
