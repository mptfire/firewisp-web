import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { formatChatTime } from '../lib/format'
import {
  CornerDownRight,
  ExternalLink,
  GripVertical,
  ImagePlus,
  Loader2,
  Maximize2,
  MessageCircle,
  Minimize2,
  PictureInPicture2,
  Radio,
  Send,
  Smile,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react'
import { useEmoteInput } from '../hooks/useEmoteInput'
import { buildEmojiMapFromRecord, extractNip30EmojiMap } from '../lib/emotes/nip30'
import { EmoteAutocomplete } from './emotes/EmoteAutocomplete'
import { EmotePicker } from './emotes/EmotePicker'
import { EmoteText } from './emotes/EmoteText'
import {
  buildCandidateServers,
  buildImetaTag,
  formatBlossomHost,
  uploadToBlossom,
  type BlossomUploadResult,
} from '../lib/nostr/blossom'
import { parseNoteContent, withVideoPreviewFragment, type MediaAttachment } from '../lib/nostr/content'
import { formatAudioSourceLabel } from '../lib/mediaAudio'
import { decodeLiveNaddr } from '../lib/nostr/nip53'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../lib/nostr/nsecGuard'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useLiveStore, type LiveChatMessage } from '../lib/store/useLiveStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { HlsVideoPlayer } from './HlsVideoPlayer'
import { MediaLightbox } from './MediaLightbox'
import { YouTubeCard } from './YouTubeCard'

const BLOSSOM_HEX_URL_RE = /^https:\/\/[^/]+(?:\/[^/?#]+)*\/[0-9a-f]{64}(?:[?#].*)?$/i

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

const SIZE_PRESETS: Array<{ label: 'S' | 'M' | 'L'; width: number; chatHeight: number }> = [
  { label: 'S', width: 300, chatHeight: 160 },
  { label: 'M', width: 420, chatHeight: 224 },
  { label: 'L', width: 560, chatHeight: 280 },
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

function loadSavedMiniSize(): MiniPlayerSize {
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
    <Link to={`/p/${pubkey}`} className="text-[#ff922b] hover:underline font-medium">
      @<EmoteText text={label} emojiMap={buildEmojiMapFromRecord(profile?.emojis)} sizeClass="w-3.5 h-3.5 mx-0.5" />
    </Link>
  )
})

function MiniBlossomMedia({
  url,
  display,
  onOpenLightbox,
}: {
  url: string
  display: string
  onOpenLightbox: (m: MediaAttachment) => void
}) {
  const [mode, setMode] = useState<'img' | 'video' | 'link'>('img')
  if (mode === 'link') {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-[#ff8a3d] hover:underline break-all"
      >
        {display}
      </a>
    )
  }
  if (mode === 'video') {
    return (
      <video
        src={withVideoPreviewFragment(url)}
        controls
        playsInline
        preload="metadata"
        onError={() => setMode('link')}
        className="relative z-[6] mt-1 rounded-md max-h-24 max-w-full border border-[#2a2d3d] bg-black"
      />
    )
  }
  return (
    <button
      type="button"
      onClick={() => onOpenLightbox({ url, kind: 'image', alt: 'Chat media' })}
      className="relative z-[6] block mt-1 rounded-md overflow-hidden border border-[#2a2d3d] bg-[#0b0b0e] hover:border-[#e8590c]/60 transition cursor-pointer"
    >
      <img
        src={url}
        alt="Chat media"
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setMode('video')}
        className="max-h-24 max-w-full object-contain"
      />
    </button>
  )
}

const MiniChatRow = memo(function MiniChatRow({
  msg,
  replyParent,
  onReply,
  onOpenLightbox,
}: {
  msg: LiveChatMessage
  replyParent?: LiveChatMessage
  onReply: (m: LiveChatMessage) => void
  onOpenLightbox: (m: MediaAttachment) => void
}) {
  const profile = useNostrStore((s) => s.profiles[msg.senderPubkey])
  const parentProfile = useNostrStore((s) =>
    replyParent ? s.profiles[replyParent.senderPubkey] : undefined,
  )
  const senderName =
    profile?.display_name || profile?.name || `${msg.senderPubkey.slice(0, 8)}…`
  const senderEmojiMap = useMemo(
    () => buildEmojiMapFromRecord(profile?.emojis),
    [profile?.emojis],
  )
  const parsed = useMemo(
    () => parseNoteContent({ content: msg.content, tags: msg.tags }),
    [msg.content, msg.tags],
  )
  const emojiMap = useMemo(() => extractNip30EmojiMap(msg.tags), [msg.tags])
  const parsedMediaUrls = useMemo(
    () => new Set(parsed.media.map((m) => m.url)),
    [parsed.media],
  )
  const hasVisibleSegments = useMemo(
    () =>
      parsed.segments.some((seg) => {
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
        <span className="text-[#e4e1d8] whitespace-pre-wrap break-words">
          {parsed.segments.map((seg, i) => {
            if (seg.type === 'text') {
              return <EmoteText key={i} text={seg.text} emojiMap={emojiMap} sizeClass="w-3.5 h-3.5 mx-0.5" />
            }
            if (seg.type === 'link') {
              const publicHttps = sanitizePublicHttpsUrl(seg.url)
              if (publicHttps && parsedMediaUrls.has(publicHttps)) return null
              if (publicHttps && BLOSSOM_HEX_URL_RE.test(publicHttps)) {
                return (
                  <MiniBlossomMedia
                    key={i}
                    url={publicHttps}
                    display={seg.display}
                    onOpenLightbox={onOpenLightbox}
                  />
                )
              }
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
              return <MiniChatMention key={i} pubkey={seg.pubkey} bech32={seg.bech32} />
            }
            if (seg.type === 'quote' && seg.eventId) {
              return (
                <Link
                  key={i}
                  to={`/e/${seg.eventId}`}
                  className="text-[#ff8a3d] hover:underline"
                >
                  nostr:{seg.bech32.slice(0, 14)}…
                </Link>
              )
            }
            if (seg.type === 'live') {
              return (
                <Link
                  key={i}
                  to={`/live/${seg.bech32}`}
                  className="text-[#ff8a3d] hover:underline"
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
              <button
                key={m.url}
                type="button"
                onClick={() => onOpenLightbox(m)}
                className="block rounded-md overflow-hidden border border-[#2a2d3d] bg-[#0b0b0e] hover:border-[#e8590c]/60 transition cursor-pointer"
              >
                <img
                  src={m.url}
                  alt={m.alt || 'Chat attachment'}
                  loading="lazy"
                  referrerPolicy="no-referrer"
                  className="max-h-24 max-w-full object-contain"
                />
              </button>
            ) : m.kind === 'video' ? (
              <video
                key={m.url}
                src={withVideoPreviewFragment(m.url)}
                poster={m.poster}
                controls
                playsInline
                preload="metadata"
                className="rounded-md max-h-24 max-w-full border border-[#2a2d3d] bg-black"
              />
            ) : (
              <audio key={m.url} src={m.url} controls preload="none" className="w-full h-7" />
            ),
          )}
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

  if (msg.isZapAnnouncement) {
    const hasRichContent = hasVisibleSegments || parsed.media.length > 0 || parsed.youtube.length > 0
    return (
      <div className="px-2 py-1 rounded-lg bg-[#f59f00]/12 border border-[#f59f00]/30 text-[11px] leading-snug">
        <div className="flex items-center justify-between gap-1.5">
          <span className="font-semibold text-[#f59f00] flex items-center gap-1 truncate">
            <Zap className="w-3 h-3 fill-[#f59f00] shrink-0" />
            <Link to={`/p/${msg.senderPubkey}`} className="hover:underline truncate">
              <EmoteText text={senderName} emojiMap={senderEmojiMap} sizeClass="w-3.5 h-3.5 mx-0.5" />
            </Link>
            <span className="shrink-0">· {(msg.zapAmountSats || 0).toLocaleString()} sats</span>
          </span>
          <span className="text-[9px] text-[#8c8a82] shrink-0">{formatChatTime(msg.createdAt)}</span>
        </div>
        {hasRichContent && <div className="mt-0.5">{richBody}</div>}
      </div>
    )
  }

  return (
    <div className="group text-[11px] leading-snug break-words rounded-md px-1 py-0.5 hover:bg-white/[0.03] transition">
      {replyParent && (
        <div className="flex items-center gap-1 text-[9px] text-[#8c8a82] mb-0.5 truncate">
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
          <span className="text-[9px] text-[#6f6d66] mr-1.5">
            {formatChatTime(msg.createdAt)}
            {msg.blockHeight != null && (
              <>
                <span className="mx-1 text-[#55544e]" aria-hidden="true">·</span>
                <span
                  className="font-mono tabular-nums text-[#7c7a72] hover:text-[#d4a359] transition-colors"
                  title={`Sent at Bitcoin block ${msg.blockHeight.toLocaleString()}`}
                >
                  {msg.blockHeight.toLocaleString()}
                </span>
              </>
            )}
          </span>
          <Link
            to={`/p/${msg.senderPubkey}`}
            className="font-semibold text-[#ff922b] hover:underline mr-1.5"
          >
            <EmoteText text={senderName} emojiMap={senderEmojiMap} sizeClass="w-3.5 h-3.5 mx-0.5" />
          </Link>
          {richBody}
        </div>
        <button
          type="button"
          onClick={() => onReply(msg)}
          title={`Reply to ${senderName}`}
          aria-label={`Reply to ${senderName}`}
          className="opacity-0 group-hover:opacity-100 p-0.5 rounded text-[#8c8a82] hover:text-white hover:bg-white/10 transition shrink-0 cursor-pointer"
        >
          <MessageCircle className="w-3 h-3" />
        </button>
      </div>
    </div>
  )
})

/**
 * Persistent draggable floating Picture-in-Picture mini-player with compact Live Chat,
 * mounted in Layout.tsx so streams & chat stay live while browsing anywhere in Fire Wisp.
 * Also supports OS-level browser Picture-in-Picture across tabs/apps.
 */
export function FloatingStreamPlayer() {
  const miniPlayer = useLiveStore((s) => s.miniPlayer)
  const audioOwner = useLiveStore((s) => s.audioOwner)
  const setAudioOwner = useLiveStore((s) => s.setAudioOwner)
  const mainPlayerActive = useLiveStore((s) => s.mainPlayerActive)
  const hasInlineStream = useLiveStore((s) => Boolean(s.activeInlineStreamKey))
  const rawMiniMessages = useLiveStore((s) => s.miniChatMessages)
  const closeMiniPlayer = useLiveStore((s) => s.closeMiniPlayer)
  const markStreamOffline = useLiveStore((s) => s.markStreamOffline)
  const markStreamOnline = useLiveStore((s) => s.markStreamOnline)
  const subscribeMiniChat = useLiveStore((s) => s.subscribeMiniChat)
  const sendChatMessage = useLiveStore((s) => s.sendChatMessage)

  const signer = useAuthStore((s) => s.signer)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const blossomServers = useSettingsStore((s) => s.blossomServers)
  const asciiEmoticonsEnabled = useSettingsStore((s) => s.asciiEmoticonsEnabled)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const mutedWords = useSettingsStore((s) => s.mutedWords)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const privateMutedWords = useSettingsStore((s) => s.privateMutedWords)

  const [size, setSize] = useState<MiniPlayerSize>(() => loadSavedMiniSize())
  const latestSizeRef = useRef(size)
  latestSizeRef.current = size
  const [chatOpen, setChatOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 640 : true,
  )
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [replyTarget, setReplyTarget] = useState<LiveChatMessage | null>(null)
  const [attachments, setAttachments] = useState<BlossomUploadResult[]>([])
  const [uploading, setUploading] = useState(false)
  const [uploadingHost, setUploadingHost] = useState<string | null>(null)
  const [dragOver, setDragOver] = useState(false)
  const [lightboxMedia, setLightboxMedia] = useState<MediaAttachment | null>(null)
  const [nativePipSupported, setNativePipSupported] = useState(false)
  const [pos, setPos] = useState<DragPosition | null>(null)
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
    () => (miniPlayer?.naddr ? decodeLiveNaddr(miniPlayer.naddr) : null),
    [miniPlayer?.naddr],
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
    }
  }, [])

  // Reset per-stream transient UI state & exit leaked native PiP on stream switch or close
  useEffect(() => {
    setDraft('')
    setReplyTarget(null)
    setAttachments([])
    setDragOver(false)
    closeEmotePicker()
    setDragging(false)
    dragStateRef.current = null
    stickToBottomRef.current = true
    if (!miniPlayer) {
      setLightboxMedia(null)
      if (
        typeof document !== 'undefined' &&
        document.pictureInPictureElement &&
        document.pictureInPictureElement === videoElRef.current
      ) {
        void document.exitPictureInPicture().catch(() => {})
      }
    }
  }, [miniPlayer?.aTag, closeEmotePicker])

  // Subscribe to live chat & zaps whenever a mini-player stream is active
  useEffect(() => {
    if (!miniPlayer || !decoded) return
    return subscribeMiniChat(decoded.hostPubkey, decoded.dTag, decoded.relays)
  }, [miniPlayer?.aTag, decoded, subscribeMiniChat])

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
    if (!pos || !miniPlayer) return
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
  }, [pos !== null, Boolean(miniPlayer), size.width, size.chatHeight, chatOpen])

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

  if (!miniPlayer) return null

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
      } else if (typeof video.requestPictureInPicture === 'function') {
        await video.requestPictureInPicture()
      }
    } catch {
      // Browser may block PiP until metadata is ready; user can retry once playing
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
        useNostrStore.getState().setToast(`Uploaded to ${formatBlossomHost(res.server)}`)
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

  const currentPresetIdx = size.width <= 355 ? 0 : size.width <= 485 ? 1 : 2
  const currentPresetLabel = SIZE_PRESETS[currentPresetIdx].label
  const handleCycleSizePreset = () => {
    const nextPreset = SIZE_PRESETS[(currentPresetIdx + 1) % SIZE_PRESETS.length]
    const clamped = clampSize(nextPreset.width, nextPreset.chatHeight)
    setSize(clamped)
    saveMiniSize(clamped)
  }

  const hasCompetingPlayer = mainPlayerActive || hasInlineStream
  const miniHasAudio = audioOwner === 'mini'
  const showChatPanel = chatOpen && Boolean(decoded)

  return (
    <>
      <div
        ref={containerRef}
        style={{
          width: `${size.width}px`,
          ...(pos ? { left: `${pos.x}px`, top: `${pos.y}px` } : {}),
        }}
        className={`fixed z-40 rounded-2xl overflow-visible bg-[#12131a]/95 backdrop-blur-md border shadow-2xl shadow-black/75 max-w-[calc(100vw-16px)] max-h-[calc(100dvh-16px)] flex flex-col ${
          pos ? '' : 'bottom-[calc(4rem+env(safe-area-inset-bottom,0px))] md:bottom-4 right-2 sm:right-4'
        } ${
          dragging || resizing
            ? 'border-[#ff922b] select-none'
            : miniHasAudio
              ? 'border-[#e8590c]/60 transition-[width]'
              : 'border-[#2f3344] transition-[width]'
        }`}
      >
        {/* Top-left corner drag-to-resize handle (ideal when docked at bottom-right) */}
        <div
          data-no-drag
          onPointerDown={(e) => handleResizePointerDown('tl', e)}
          title="Drag corner to resize mini-player"
          aria-label="Resize mini-player from top-left corner"
          className="absolute top-0 left-0 w-3.5 h-3.5 z-30 cursor-nwse-resize touch-none"
        />

        {/* Draggable compact control header (double-click to snap back to corner) */}
        <div
          onPointerDown={handleHeaderPointerDown}
          onDoubleClick={() => setPos(null)}
          title="Drag to move · Double-click to snap back to corner"
          className={`rounded-t-2xl px-2 py-1.5 bg-[#161822] border-b border-[#252836] flex items-center justify-between gap-1.5 touch-none select-none shrink-0 ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="flex items-center gap-1 min-w-0 flex-1">
            <GripVertical className="w-3.5 h-3.5 text-[#6f6d66] shrink-0" />
            <Link
              to={`/live/${miniPlayer.naddr}`}
              draggable={false}
              onClick={(e) => {
                if (suppressNextLinkClickRef.current) {
                  e.preventDefault()
                  e.stopPropagation()
                }
              }}
              className="flex items-center gap-1.5 min-w-0 flex-1 group"
              title="Click to return to full stream & live chat · Drag to move"
            >
              {miniPlayer.isLive && (
                <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[9px] font-bold uppercase flex items-center gap-1 shrink-0">
                  <Radio className="w-2.5 h-2.5 animate-pulse" />
                  LIVE
                </span>
              )}
              <div className="min-w-0">
                <div className="text-[11px] font-semibold text-white group-hover:text-[#ff922b] truncate leading-tight transition">
                  {miniPlayer.title}
                </div>
                <div className="text-[10px] text-[#8c8a82] truncate leading-tight">
                  {miniPlayer.hostName}
                </div>
              </div>
            </Link>
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            {(hasCompetingPlayer || !miniHasAudio) && (
              <button
                type="button"
                onClick={() => setAudioOwner(miniHasAudio ? 'main' : 'mini')}
                title={
                  miniHasAudio
                    ? 'Mini-player audio is on — click to swap audio to main stream'
                    : 'Swap audio to mini-player (mutes main stream)'
                }
                aria-label={miniHasAudio ? 'Swap audio to main stream' : 'Swap audio to mini-player'}
                className={`px-1.5 py-1 rounded-lg flex items-center gap-1 text-[10px] font-semibold transition cursor-pointer ${
                  miniHasAudio
                    ? 'bg-[#e8590c] hover:bg-[#d9480f] text-white'
                    : 'bg-[#1e202c] hover:bg-[#2a2d3d] text-[#c7c4bc] hover:text-white'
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
                    <span>Swap</span>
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
                    ? 'bg-[#e8590c]/20 text-[#ff922b]'
                    : 'text-[#9a9890] hover:text-white hover:bg-white/5'
                }`}
              >
                <MessageCircle className="w-3.5 h-3.5" />
                {messages.length > 0 && <span>{messages.length}</span>}
              </button>
            )}
            {nativePipSupported && (
              <button
                type="button"
                onClick={() => void toggleNativePip()}
                title="Float in browser Picture-in-Picture window (works across browser tabs)"
                aria-label="Browser Picture-in-Picture"
                className="p-1 rounded-lg text-[#9a9890] hover:text-[#ff922b] hover:bg-white/5 cursor-pointer"
              >
                <PictureInPicture2 className="w-3.5 h-3.5" />
              </button>
            )}
            <button
              type="button"
              onClick={handleCycleSizePreset}
              title={`Resize mini-player (Current: ${currentPresetLabel} · Click for S / M / L or drag corners)`}
              aria-label={`Resize mini-player (current size ${currentPresetLabel})`}
              className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-lg text-[10px] font-semibold text-[#9a9890] hover:text-white hover:bg-white/5 cursor-pointer"
            >
              {currentPresetIdx === 2 ? (
                <Minimize2 className="w-3 h-3" />
              ) : (
                <Maximize2 className="w-3 h-3" />
              )}
              <span>{currentPresetLabel}</span>
            </button>
            <Link
              to={`/live/${miniPlayer.naddr}`}
              data-no-drag
              title="Open full stream & chat"
              aria-label="Open full stream & chat"
              className="p-1 rounded-lg text-[#9a9890] hover:text-white hover:bg-white/5"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </Link>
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
                closeMiniPlayer()
              }}
              title="Close mini-player"
              aria-label="Close mini-player"
              className="p-1 rounded-lg text-[#9a9890] hover:text-red-400 hover:bg-white/5 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Persistent HLS video player */}
        <div className={`shrink-0 ${showChatPanel ? 'overflow-hidden' : 'overflow-hidden rounded-b-2xl'}`}>
          <HlsVideoPlayer
            key={miniPlayer.aTag}
            streamUrl={miniPlayer.streamUrl}
            posterUrl={miniPlayer.posterUrl}
            title={miniPlayer.title}
            sourceLabel={formatAudioSourceLabel(miniPlayer.hostName, miniPlayer.title, miniPlayer.streamUrl)}
            isLive={miniPlayer.isLive}
            autoStart
            compact
            forceMuted={!miniHasAudio}
            onRequestFocus={() => setAudioOwner('mini')}
            onVideoElement={handleVideoElement}
            onPlaybackReady={() => markStreamOnline(miniPlayer.aTag)}
            onStreamOffline={() => markStreamOffline(miniPlayer.aTag)}
          />
        </div>

        {/* Compact Collapsible Live Chat (full emote, upload & reply parity) */}
        {showChatPanel && (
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
            className="relative border-t border-[#222532] bg-[#101118] flex flex-col min-h-0 flex-1 rounded-b-2xl"
          >
            {dragOver && (
              <div className="absolute inset-0 z-20 bg-[#0e0e11]/90 backdrop-blur-sm flex flex-col items-center justify-center gap-1.5 p-3 text-center pointer-events-none rounded-b-2xl">
                <ImagePlus className="w-6 h-6 text-[#ff8a3d]" />
                <p className="text-[11px] font-semibold text-white">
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
                <div className="h-full flex items-center justify-center text-[11px] text-[#6f6d66]">
                  No live chat messages yet.
                </div>
              ) : (
                messages.map((m) => (
                  <MiniChatRow
                    key={m.id}
                    msg={m}
                    replyParent={m.replyToId ? messageById.get(m.replyToId) : undefined}
                    onReply={(target) => {
                      setReplyTarget(target)
                      chatInputRef.current?.focus()
                    }}
                    onOpenLightbox={setLightboxMedia}
                  />
                ))
              )}
            </div>

            {uploading && uploadingHost && (
              <div className="px-2.5 py-1 bg-[#161822] border-t border-[#232530] flex items-center gap-1.5 text-[10px] text-[#ff922b] shrink-0">
                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                <span className="truncate font-mono">Uploading to {uploadingHost}…</span>
              </div>
            )}

            {attachments.length > 0 && (
              <div className="px-2 py-1.5 bg-[#161822] border-t border-[#232530] flex flex-wrap gap-1.5 shrink-0">
                {attachments.map((att, idx) => (
                  <div
                    key={att.url}
                    title={`Hosted on ${formatBlossomHost(att.server)}`}
                    className="relative w-10 h-10 rounded-lg overflow-hidden border border-[#2d3042] bg-[#0e0e11]"
                  >
                    {att.type.startsWith('image/') ? (
                      <img
                        src={att.url}
                        alt="Uploaded preview"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center text-[9px] text-[#9a9890] p-1 text-center">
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
              <div className="px-2.5 py-1 bg-[#181a22] border-t border-[#232530] flex items-center justify-between gap-2 text-[10px] text-[#c2bfb7] shrink-0">
                <span className="truncate">
                  Replying to: <span className="text-[#8c8a82]">{replyTarget.content}</span>
                </span>
                <button
                  type="button"
                  onClick={() => setReplyTarget(null)}
                  className="p-0.5 text-[#8c8a82] hover:text-white cursor-pointer"
                  aria-label="Cancel reply"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            )}

            <div className="relative px-2 py-1.5 border-t border-[#20222c] bg-[#14151e] shrink-0 rounded-b-2xl">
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
                    className="p-1 rounded-lg text-[#9a9890] hover:text-[#ff922b] hover:bg-white/5 disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    {uploading ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-[#e8590c]" />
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
                        ? 'bg-[#e8590c]/15 text-[#ff922b]'
                        : 'text-[#9a9890] hover:text-[#ff922b] hover:bg-white/5'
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
                    className="flex-1 min-w-0 px-2 py-1 rounded-lg bg-[#0e0e11] border border-[#262938] focus:border-[#e8590c] text-xs text-white placeholder-[#6f6d66] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={sending || uploading || (!draft.trim() && attachments.length === 0)}
                    aria-label="Send chat message"
                    className="p-1.5 rounded-lg bg-[#e8590c] hover:bg-[#d9480f] disabled:opacity-40 text-white shrink-0 transition cursor-pointer disabled:cursor-default"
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
                  className="w-full py-1 rounded-lg bg-[#1d1f29] hover:bg-[#262936] text-[11px] font-medium text-[#ff922b] cursor-pointer"
                >
                  Sign in to chat
                </button>
              )}
            </div>
          </div>
        )}

        {/* Bottom-right corner drag-to-resize handle with subtle visual grip */}
        <div
          data-no-drag
          onPointerDown={(e) => handleResizePointerDown('br', e)}
          title="Drag corner to resize mini-player"
          aria-label="Resize mini-player from bottom-right corner"
          className="absolute bottom-0 right-0 w-4 h-4 z-30 cursor-nwse-resize touch-none flex items-end justify-end p-0.5 opacity-60 hover:opacity-100 transition"
        >
          <svg viewBox="0 0 10 10" className="w-2.5 h-2.5 text-[#9a9890] pointer-events-none">
            <path d="M9 1L1 9M9 5L5 9" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </div>
      </div>

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
    </>
  )
}
