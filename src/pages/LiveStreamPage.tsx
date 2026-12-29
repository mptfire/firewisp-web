import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import {
  ArrowLeftRight,
  ArrowRight,
  Ban,
  ChevronDown,
  ChevronUp,
  Cloud,
  Columns2,
  CornerDownRight,
  ImagePlus,
  Loader2,
  Maximize2,
  MessageCircle,
  Minimize2,
  PictureInPicture2,
  Radio,
  Send,
  Share2,
  Smile,
  UserMinus,
  UserPlus,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react'
import { useEmoteInput } from '../hooks/useEmoteInput'
import { useMentionInput } from '../hooks/useMentionInput'
import { buildEmojiMapFromRecord, extractNip30EmojiMap, mergeEmojiMaps } from '../lib/emotes/nip30'
import { buildBuiltinEmojiMapFromText } from '../lib/nostr/customEmotes'
import { EmoteAutocomplete } from '../components/emotes/EmoteAutocomplete'
import { EmotePicker } from '../components/emotes/EmotePicker'
import { EmoteText } from '../components/emotes/EmoteText'
import { MentionAutocomplete } from '../components/MentionAutocomplete'
import {
  blobItemToUploadResult,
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
import { formatChatTime } from '../lib/format'
import { formatAudioSourceLabel } from '../lib/mediaAudio'
import { FIREWISP_RELAY } from '../lib/constants'
import {
  buildLiveATag,
  decodeLiveNaddr,
  encodeLiveNaddr,
  isPlayableStreamUrl,
  isWhepStreamUrl,
  KIND_LIVE_RAID,
  LIVE_DISCOVERY_RELAYS,
  parseLiveRaid,
  type LiveRaidEvent,
} from '../lib/nostr/nip53'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../lib/nostr/nsecGuard'
import {
  extractScrupleAddressFromText,
  extractScrupleFromPaymentTargetsEvent,
  fetchPaymentTargetsEvent,
} from '../lib/nostr/scruple'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import { nostrPool } from '../lib/nostr/pool'
import { publishScrapReceipt } from '../lib/nostr/scrupleReceipts'
import { useAuthStore } from '../lib/store/useAuthStore'
import { filterUnmutedStreamZappers, useLiveStore, type LiveChatMessage } from '../lib/store/useLiveStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { fmtGrainsK, useScrapStore } from '../lib/store/useScrapStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { AddToListButton } from '../components/AddToListButton'
import { Avatar } from '../components/Avatar'
import { BlossomGalleryModal } from '../components/BlossomGalleryModal'
import { BlossomBlobMedia } from '../components/BlossomBlobMedia'
import { ChatQuotedNoteCard } from '../components/ChatQuotedNoteCard'
import { GatedMedia } from '../components/GatedMedia'
import { HlsVideoPlayer } from '../components/HlsVideoPlayer'
import { LiveNowRow } from '../components/LiveNowRow'
import { MediaLightbox } from '../components/MediaLightbox'
import { StreamTopZappersCard } from '../components/StreamTopZappersCard'
import { StreamZapBar } from '../components/StreamZapBar'
import type { WatchWithSelection } from '../components/WatchWithModal'
import { YouTubeCard } from '../components/YouTubeCard'
import { ZapGoalCard } from '../components/ZapGoalCard'

const RaidStreamModal = lazy(() =>
  import('../components/RaidStreamModal').then((m) => ({ default: m.RaidStreamModal })),
)
const ShareStreamModal = lazy(() =>
  import('../components/ShareStreamModal').then((m) => ({ default: m.ShareStreamModal })),
)
const WatchWithModal = lazy(() =>
  import('../components/WatchWithModal').then((m) => ({ default: m.WatchWithModal })),
)
const ZapModal = lazy(() =>
  import('../components/ZapModal').then((m) => ({ default: m.ZapModal })),
)
const ScrupleQrModal = lazy(() =>
  import('../components/ScrupleQrModal').then((m) => ({ default: m.ScrupleQrModal })),
)

interface ChatZapTarget {
  pubkey: string
  name: string
  lud16: string
  eventId?: string
}

function ChatMention({ pubkey, bech32 }: { pubkey: string; bech32: string }) {
  const profile = useNostrStore((s) => s.profiles[pubkey])
  const label = profile?.display_name || profile?.name || `${bech32.slice(0, 10)}…`
  return (
    <Link to={`/p/${pubkey}`} className="text-fw-accent-text hover:underline font-medium">
      @{label}
    </Link>
  )
}

export const ChatBubble = memo(function ChatBubble({
  msg,
  replyParent,
  myPubkey,
  isMutedMsg = false,
  onReply,
  onBlock,
  onZap,
  onOpenLightbox,
}: {
  msg: LiveChatMessage
  replyParent?: LiveChatMessage
  myPubkey: string | null
  isMutedMsg?: boolean
  onReply: (m: LiveChatMessage) => void
  onBlock: (pk: string, name: string) => void
  onZap: (target: ChatZapTarget) => void
  onOpenLightbox: (m: MediaAttachment) => void
}) {
  const profile = useNostrStore((s) => s.profiles[msg.senderPubkey])
  const parentProfile = useNostrStore((s) =>
    replyParent ? s.profiles[replyParent.senderPubkey] : undefined,
  )
  const name = profile?.display_name || profile?.name || `${msg.senderPubkey.slice(0, 8)}…`
  const isMe = Boolean(myPubkey && myPubkey.toLowerCase() === msg.senderPubkey)

  const parsed = useMemo(
    () => parseNoteContent({ content: msg.content, tags: msg.tags || [] }),
    [msg.content, msg.tags],
  )
  const emojiMap = useMemo(
    () =>
      mergeEmojiMaps(
        buildBuiltinEmojiMapFromText(msg.content),
        extractNip30EmojiMap(msg.tags || []),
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
      if (out.length >= 3) break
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

  const richContent = (
    <>
      {hasVisibleSegments && (
        <div className="text-xs text-fw-text whitespace-pre-wrap break-words leading-relaxed">
          {parsed.segments.map((seg, idx) => {
            if (seg.type === 'text') {
              return <EmoteText key={idx} text={seg.text} emojiMap={emojiMap} sizeClass="w-4 h-4 mx-0.5" />
            }
            if (seg.type === 'link') {
              const publicHttps = sanitizePublicHttpsUrl(seg.url)
              if (publicHttps && parsedMediaUrls.has(publicHttps)) return null
              if (publicHttps && isBlossomHexUrl(publicHttps)) {
                return (
                  <BlossomBlobMedia
                    key={idx}
                    url={publicHttps}
                    display={seg.display}
                    onOpenLightbox={onOpenLightbox}
                    variant="chat"
                  />
                )
              }
              return (
                <a
                  key={idx}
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
                  key={idx}
                  to={`/search?q=${encodeURIComponent('#' + seg.tag)}`}
                  className="text-fw-accent-text hover:underline"
                >
                  #{seg.tag}
                </Link>
              )
            }
            if (seg.type === 'mention') {
              return <ChatMention key={idx} pubkey={seg.pubkey} bech32={seg.bech32} />
            }
            if (seg.type === 'quote' && seg.eventId) {
              return null
            }
            if (seg.type === 'live') {
              return (
                <Link
                  key={idx}
                  to={`/live/${seg.bech32}`}
                  className="text-fw-accent-text hover:underline"
                >
                  Watch stream
                </Link>
              )
            }
            return null
          })}
        </div>
      )}

      {/* Standard & imeta media attachments (images, gifs, videos, audio) */}
      {parsed.media.length > 0 && (
        <div className="mt-1.5 space-y-1.5 relative z-[6]">
          {parsed.media.map((m) =>
            m.kind === 'image' ? (
              <GatedMedia key={m.url} url={m.url} kind="image" compact>
                <button
                  type="button"
                  onClick={() => onOpenLightbox(m)}
                  className="block rounded-lg overflow-hidden border border-fw-outline-variant bg-fw-surface-0 hover:border-fw-primary/60 transition cursor-pointer"
                >
                  <img
                    src={m.url}
                    alt={m.alt || 'Chat media'}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="max-h-44 max-w-full object-contain"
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
                  className="max-h-44 max-w-full rounded-lg border border-fw-outline-variant bg-black"
                />
              </GatedMedia>
            ) : (
              <GatedMedia key={m.url} url={m.url} kind="audio" compact>
                <audio src={m.url} controls preload="none" className="w-full h-8" />
              </GatedMedia>
            ),
          )}
        </div>
      )}

      {/* Embedded referenced notes (note1… / nevent1…) */}
      {quoteSegments.length > 0 && (
        <div className="mt-1.5 space-y-1.5 relative z-[6]">
          {quoteSegments.map((q) => (
            <ChatQuotedNoteCard
              key={q.eventId}
              eventId={q.eventId}
              bech32={q.bech32}
              onOpenLightbox={onOpenLightbox}
            />
          ))}
        </div>
      )}

      {/* YouTube link preview cards in Live Chat */}
      {parsed.youtube.length > 0 && (
        <div className="mt-1.5 space-y-1.5">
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
        className={`group px-3 py-2 rounded-xl bg-fw-accent-text/10 border border-fw-accent-text/35 text-xs ${
          isMutedMsg ? 'opacity-65' : ''
        }`}
        data-testid="live-chat-scrap-alert"
        title="Scrap receipt from a public kind:9323 announcement — not yet verified on-chain"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-fw-accent-text font-semibold min-w-0">
            <span aria-hidden="true" className="text-base leading-none font-semibold shrink-0">
              ℈
            </span>
            <Link to={`/p/${msg.senderPubkey}`} className="hover:underline font-bold break-words">
              <EmoteText
                text={name}
                emojiMap={buildEmojiMapFromRecord(profile?.emojis)}
                sizeClass="w-3.5 h-3.5 mx-0.5"
              />
            </Link>
            <span className="shrink-0">
              scrapped {fmtGrainsK(grains)} grains
            </span>
            {isMutedMsg && (
              <span className="px-1.5 py-0.5 rounded bg-red-500/15 border border-red-500/30 text-[9px] font-semibold text-fw-error-text shrink-0">
                Muted
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
            <span className="text-[10px] font-normal text-fw-muted">
              {formatChatTime(msg.createdAt)}
            </span>
            {msg.blockHeight != null && (
              <span
                className="text-[10px] font-mono tabular-nums text-fw-accent-text/85"
                title={`Sent at Scruple block height ${msg.blockHeight.toLocaleString()}`}
              >
                · {msg.blockHeight.toLocaleString()}
              </span>
            )}
            {msg.scrapTxid && (
              <a
                href={`https://explorer.scruple.money/tx/${msg.scrapTxid}`}
                target="_blank"
                rel="noopener noreferrer"
                title="View Scrap transaction on Scruple Explorer"
                aria-label="View Scrap transaction on Scruple Explorer"
                className="text-[10px] font-semibold text-fw-accent-text hover:underline"
              >
                tx ↗
              </a>
            )}
            <div className="flex sm:hidden sm:group-hover:flex sm:group-focus-within:flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => onReply(msg)}
                title="Reply"
                aria-label={`Reply to ${name}`}
                className="p-1 rounded text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
              >
                <MessageCircle className="w-3 h-3" />
              </button>
            </div>
          </div>
        </div>
        {hasRichContent && <div className="mt-1">{richContent}</div>}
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
      <div
        className={`group px-3 py-2 rounded-xl bg-fw-zap/12 border border-fw-zap/35 text-xs ${
          isMutedMsg ? 'opacity-65' : ''
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center flex-wrap gap-x-1.5 gap-y-0.5 text-fw-zap-text font-semibold min-w-0">
            <Zap className="w-3.5 h-3.5 fill-fw-zap shrink-0" />
            <Link to={`/p/${msg.senderPubkey}`} className="hover:underline font-bold break-words">
              <EmoteText
                text={name}
                emojiMap={buildEmojiMapFromRecord(profile?.emojis)}
                sizeClass="w-3.5 h-3.5 mx-0.5"
              />
            </Link>
            <span className="shrink-0">zapped {(msg.zapAmountSats || 0).toLocaleString()} sats</span>
            {isMutedMsg && (
              <span className="px-1.5 py-0.5 rounded bg-red-500/15 border border-red-500/30 text-[9px] font-semibold text-fw-error-text shrink-0">
                Muted
              </span>
            )}
          </div>
          <div className="flex items-center gap-1.5 shrink-0 pt-0.5">
            <span className="text-[10px] font-normal text-fw-muted">
              {formatChatTime(msg.createdAt)}
            </span>
            {msg.blockHeight != null && (
              <span
                className="text-[10px] font-mono tabular-nums text-fw-zap-text/85"
                title={`Sent at Bitcoin block ${msg.blockHeight.toLocaleString()}`}
              >
                · {msg.blockHeight.toLocaleString()}
              </span>
            )}
            <div className="flex sm:hidden sm:group-hover:flex sm:group-focus-within:flex items-center gap-0.5">
              <button
                type="button"
                onClick={() => onReply(msg)}
                title="Reply"
                aria-label={`Reply to ${name}`}
                className="p-1 rounded text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
              >
                <MessageCircle className="w-3 h-3" />
              </button>
              {!isMe && (
                <>
                  <button
                    type="button"
                    disabled={!profile?.lud16}
                    onClick={() => {
                      if (profile?.lud16) {
                        onZap({
                          pubkey: msg.senderPubkey,
                          name,
                          lud16: profile.lud16,
                        })
                      }
                    }}
                    title={
                      profile?.lud16 ? `Zap ${name} (${profile.lud16})` : 'Author has no Lightning Address'
                    }
                    aria-label={profile?.lud16 ? `Zap ${name}` : 'Zap unavailable'}
                    className={
                      profile?.lud16
                        ? 'p-1 rounded text-fw-muted hover:text-fw-zap-text hover:bg-fw-zap/15 cursor-pointer'
                        : 'p-1 rounded text-fw-muted opacity-30 cursor-not-allowed'
                    }
                  >
                    <Zap className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onBlock(msg.senderPubkey, name)}
                    title={`Block ${name}`}
                    aria-label={`Block ${name}`}
                    className="p-1 rounded text-fw-error-text hover:bg-red-500/15 cursor-pointer"
                  >
                    <Ban className="w-3 h-3" />
                  </button>
                </>
              )}
            </div>
            <AddToListButton pubkey={msg.senderPubkey} displayName={name} variant="icon" />
          </div>
        </div>
        {hasRichContent && <div className="mt-1">{richContent}</div>}
      </div>
    )
  }

  return (
    <div
      className={`group px-2.5 py-1.5 rounded-xl hover:bg-fw-surface-2/60 transition ${
        isMutedMsg ? 'opacity-65' : ''
      }`}
    >
      {replyParent && (
        <div className="flex items-center gap-1 text-[10px] text-fw-muted mb-0.5 truncate">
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
      <div className="flex items-start gap-2">
        <Link to={`/p/${msg.senderPubkey}`} className="shrink-0 mt-0.5">
          <Avatar src={profile?.picture} pubkey={msg.senderPubkey} name={name} size="sm" />
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-baseline gap-1.5 min-w-0">
              <Link
                to={`/p/${msg.senderPubkey}`}
                className="text-xs font-semibold text-fw-accent-text hover:underline truncate"
              >
                <EmoteText
                  text={name}
                  emojiMap={buildEmojiMapFromRecord(profile?.emojis)}
                  sizeClass="w-3.5 h-3.5 mx-0.5"
                />
              </Link>
              <span className="text-[10px] text-fw-muted shrink-0">
                {formatChatTime(msg.createdAt)}
              </span>
              {msg.blockHeight != null && (
                <>
                  <span className="text-[10px] text-fw-muted shrink-0" aria-hidden="true">·</span>
                  <span
                    className="text-[10px] font-mono tabular-nums text-fw-muted hover:text-fw-zap-text transition-colors shrink-0"
                    title={`Sent at Bitcoin block ${msg.blockHeight.toLocaleString()}`}
                  >
                    {msg.blockHeight.toLocaleString()}
                  </span>
                </>
              )}
              {isMutedMsg && (
                <span className="px-1.5 py-0.5 rounded bg-red-500/15 border border-red-500/30 text-[9px] font-semibold text-fw-error-text shrink-0">
                  Muted
                </span>
              )}
            </div>
            <div className="opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 flex items-center gap-1 transition shrink-0">
              <button
                type="button"
                onClick={() => onReply(msg)}
                title="Reply"
                aria-label={`Reply to ${name}`}
                className="p-1 rounded text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
              >
                <MessageCircle className="w-3 h-3" />
              </button>
              {!isMe && (
                <>
                  <button
                    type="button"
                    disabled={!profile?.lud16}
                    onClick={() => {
                      if (profile?.lud16) {
                        onZap({
                          pubkey: msg.senderPubkey,
                          name,
                          lud16: profile.lud16,
                          eventId: msg.id,
                        })
                      }
                    }}
                    title={
                      profile?.lud16 ? `Zap ${name} (${profile.lud16})` : 'Author has no Lightning Address'
                    }
                    aria-label={profile?.lud16 ? `Zap ${name}` : 'Zap unavailable'}
                    className={
                      profile?.lud16
                        ? 'p-1 rounded text-fw-muted hover:text-fw-zap-text hover:bg-fw-zap/15 cursor-pointer'
                        : 'p-1 rounded text-fw-muted opacity-30 cursor-not-allowed'
                    }
                  >
                    <Zap className="w-3 h-3" />
                  </button>
                  <AddToListButton pubkey={msg.senderPubkey} displayName={name} variant="icon" />
                  <button
                    type="button"
                    onClick={() => onBlock(msg.senderPubkey, name)}
                    title={`Block ${name}`}
                    aria-label={`Block ${name}`}
                    className="p-1 rounded text-fw-error-text hover:bg-red-500/15 cursor-pointer"
                  >
                    <Ban className="w-3 h-3" />
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Rich chat text + inline extensionless Blossom media, attachments & YouTube */}
          {richContent}
        </div>
      </div>
    </div>
  )
})

export function LiveStreamPage() {
  const { naddr } = useParams<{ naddr: string }>()
  const navigate = useNavigate()
  const signer = useAuthStore((s) => s.signer)
  const myPubkey = useAuthStore((s) => s.pubkey)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)

  const decoded = useMemo(() => (naddr ? decodeLiveNaddr(naddr) : null), [naddr])

  const activeActivity = useLiveStore((s) => s.activeActivity)
  const rawMessages = useLiveStore((s) => s.currentChatMessages)
  const loadingOlderChat = useLiveStore((s) => s.loadingOlderChat)
  const noMoreOlderChat = useLiveStore((s) => s.noMoreOlderChat)
  const streamZappers = useLiveStore((s) => s.streamZappers)
  const loadingStream = useLiveStore((s) => s.loadingStream)
  const subscribeActiveStream = useLiveStore((s) => s.subscribeActiveStream)
  const subscribeFocusedChat = useLiveStore((s) => s.subscribeFocusedChat)
  const loadOlderChatMessages = useLiveStore((s) => s.loadOlderChatMessages)
  const sendChatMessage = useLiveStore((s) => s.sendChatMessage)
  const markStreamOffline = useLiveStore((s) => s.markStreamOffline)
  const markStreamOnline = useLiveStore((s) => s.markStreamOnline)
  const openMiniPlayer = useLiveStore((s) => s.openMiniPlayer)
  const closeMiniPlayer = useLiveStore((s) => s.closeMiniPlayer)
  const hasMiniPlayer = useLiveStore((s) => s.miniPlayers.length > 0)
  const mainPlayerActive = useLiveStore((s) => s.mainPlayerActive)
  const audioOwner = useLiveStore((s) => s.audioOwner)
  const setAudioOwner = useLiveStore((s) => s.setAudioOwner)
  const setMainPlayerActive = useLiveStore((s) => s.setMainPlayerActive)
  const [resumedFromMini, setResumedFromMini] = useState(() => {
    if (!decoded) return false
    const aTagInit = buildLiveATag(decoded.hostPubkey, decoded.dTag)
    const st = useLiveStore.getState()
    const dock = st.dockResumeState
    if (dock && dock.aTag === aTagInit && Date.now() - dock.atMs < 10_000) {
      return dock.wasPlaying
    }
    return st.miniPlayers.some((m) => m.aTag === aTagInit)
  })

  const [companion, setCompanion] = useState<WatchWithSelection | null>(null)
  const [audioSlot, setAudioSlot] = useState<'primary' | 'companion'>('primary')
  const [chatSlot, setChatSlot] = useState<'primary' | 'companion'>('primary')
  const [watchWithOpen, setWatchWithOpen] = useState(false)
  const pendingSwapRef = useRef<WatchWithSelection | null>(null)

  const companionATag = companion ? buildLiveATag(companion.hostPubkey, companion.dTag) : ''
  const liveCompanionActivity = useLiveStore((s) =>
    companionATag ? s.liveStreams[companionATag]?.activity : undefined,
  )
  const companionActivity = liveCompanionActivity || companion?.activity || null

  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const showTopZappers = useSettingsStore((s) => s.showTopZappers)
  const liveVideoSize = useLiveStore((s) => s.liveVideoSize)
  const cycleLiveVideoSize = useLiveStore((s) => s.cycleLiveVideoSize)
  const mutedWords = useSettingsStore((s) => s.mutedWords)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const privateMutedWords = useSettingsStore((s) => s.privateMutedWords)
  const blossomServers = useSettingsStore((s) => s.blossomServers)

  const primaryHostPubkey =
    activeActivity?.streamerPubkey || activeActivity?.hostPubkey || decoded?.hostPubkey || ''
  const primaryHostProfile = useNostrStore((s) =>
    primaryHostPubkey ? s.profiles[primaryHostPubkey] : undefined,
  )
  const companionHostPubkey =
    companionActivity?.streamerPubkey || companionActivity?.hostPubkey || companion?.hostPubkey || ''
  const companionHostProfile = useNostrStore((s) =>
    companionHostPubkey ? s.profiles[companionHostPubkey] : undefined,
  )
  const follows = useNostrStore((s) => s.follows)
  const toggleFollow = useNostrStore((s) => s.toggleFollow)
  const blockPubkey = useNostrStore((s) => s.blockPubkey)
  const unblockPubkey = useNostrStore((s) => s.unblockPubkey)
  const handleBlockChatter = useCallback(
    (pk: string, name: string) => {
      void blockPubkey(pk, name)
    },
    [blockPubkey],
  )

  const [draft, setDraft] = useState('')
  const [attachments, setAttachments] = useState<BlossomUploadResult[]>([])
  const [uploading, setUploading] = useState(false)
  const [uploadingHost, setUploadingHost] = useState<string | null>(null)
  const [blossomGalleryOpen, setBlossomGalleryOpen] = useState(false)
  const [dragOver, setDragOver] = useState(false)
  const primaryBlossomHost = useMemo(() => {
    const first = buildCandidateServers(blossomServers)[0]
    return first ? formatBlossomHost(first) : 'Blossom'
  }, [blossomServers])
  const [sending, setSending] = useState(false)
  const [replyTarget, setReplyTarget] = useState<LiveChatMessage | null>(null)
  const [shareOpen, setShareOpen] = useState(false)
  const [raidModalOpen, setRaidModalOpen] = useState(false)
  const [raidCountdown, setRaidCountdown] = useState<{ raid: LiveRaidEvent; secondsLeft: number } | null>(null)
  const [incomingRaid, setIncomingRaid] = useState<LiveRaidEvent | null>(null)
  const handledRaidIdsRef = useRef<Set<string>>(new Set())
  const streamMountedAtSecRef = useRef<number>(Math.floor(Date.now() / 1000))
  const [scrupleScrapOpen, setScrupleScrapOpen] = useState(false)
  const [showMutedChat, setShowMutedChat] = useState(false)
  const [showOtherStreams, setShowOtherStreams] = useState(false)
  const [lightboxMedia, setLightboxMedia] = useState<MediaAttachment | null>(null)
  const [chatZapTarget, setChatZapTarget] = useState<ChatZapTarget | null>(null)

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const chatInputRef = useRef<HTMLInputElement | null>(null)
  const chatEmoteBtnRef = useRef<HTMLButtonElement | null>(null)
  const chatScrollRef = useRef<HTMLDivElement | null>(null)
  const asciiEmoticonsEnabled = useSettingsStore((s) => s.asciiEmoticonsEnabled)
  const chatEmotes = useEmoteInput({
    value: draft,
    onChange: setDraft,
    inputRef: chatInputRef,
    asciiConvertEnabled: asciiEmoticonsEnabled,
    submitOnEnter: true,
  })
  const stickToBottomRef = useRef(true)
  const currentATagStr = decoded ? buildLiveATag(decoded.hostPubkey, decoded.dTag) : ''
  const prevATagRef = useRef(currentATagStr)

  const isSplitView = Boolean(companion && companionATag && companionATag !== currentATagStr)
  const activeAudioSlot: 'primary' | 'companion' = isSplitView ? audioSlot : 'primary'
  const activeChatSlot: 'primary' | 'companion' = isSplitView ? chatSlot : 'primary'
  const focusedChatHost =
    activeChatSlot === 'companion' && companion ? companion.hostPubkey : decoded?.hostPubkey || ''
  const focusedChatDTag =
    activeChatSlot === 'companion' && companion ? companion.dTag : decoded?.dTag || ''
  const focusedChatATag =
    focusedChatHost && focusedChatDTag ? buildLiveATag(focusedChatHost, focusedChatDTag) : ''
  const focusedChatRelays =
    activeChatSlot === 'companion' && companion
      ? companionActivity?.relayHints?.length
        ? companionActivity.relayHints
        : companion.relays
      : activeActivity?.relayHints?.length
        ? activeActivity.relayHints
        : decoded?.relays || []
  const focusedChatTitleRaw =
    activeChatSlot === 'companion'
      ? companionActivity?.title ||
        companionHostProfile?.display_name ||
        companionHostProfile?.name ||
        'Second Stream'
      : activeActivity?.title ||
        primaryHostProfile?.display_name ||
        primaryHostProfile?.name ||
        'Live Stream'
  const focusedChatRelaysRef = useRef(focusedChatRelays)
  const focusedChatTitleRef = useRef(focusedChatTitleRaw)
  focusedChatRelaysRef.current = focusedChatRelays
  focusedChatTitleRef.current = focusedChatTitleRaw

  const activeHostPubkey =
    activeChatSlot === 'companion' ? companionHostPubkey : primaryHostPubkey
  const focusedRelaysKey = focusedChatRelays.join(',')
  const [hostScrupleFromNipA3, setHostScrupleFromNipA3] = useState<string | null>(null)

  useEffect(() => {
    setHostScrupleFromNipA3(null)
    if (!activeHostPubkey) return
    let active = true
    const settings = useSettingsStore.getState()
    const extraRelays =
      !settings.strictRelayOnly && focusedRelaysKey
        ? focusedRelaysKey.split(',').filter(Boolean)
        : []
    const lookupRelays = [
      ...new Set([
        ...(settings.strictRelayOnly ? [] : [FIREWISP_RELAY, ...LIVE_DISCOVERY_RELAYS]),
        ...extraRelays,
        ...settings.getReadRelays(),
        ...useNostrStore.getState().userReadRelays,
      ]),
    ].slice(0, 10)
    void fetchPaymentTargetsEvent(activeHostPubkey, lookupRelays).then((ev) => {
      if (!active) return
      setHostScrupleFromNipA3(extractScrupleFromPaymentTargetsEvent(ev))
    })
    return () => {
      active = false
    }
  }, [activeHostPubkey, focusedRelaysKey])

  useEffect(() => {
    if (!decoded) return
    return subscribeActiveStream(decoded.hostPubkey, decoded.dTag, decoded.relays)
  }, [decoded, subscribeActiveStream])

  // Subscribe chat & Top Zappers strictly to whichever stream currently has audio/chat focus
  useEffect(() => {
    if (!focusedChatHost || !focusedChatDTag) return
    setReplyTarget(null)
    setChatZapTarget(null)
    setShowMutedChat(false)
    stickToBottomRef.current = true
    return subscribeFocusedChat(
      focusedChatHost,
      focusedChatDTag,
      focusedChatRelaysRef.current,
      focusedChatTitleRef.current,
    )
  }, [focusedChatHost, focusedChatDTag, subscribeFocusedChat])

  // Keep Top Zappers card subtitle synced as stream metadata finishes loading without reconnecting chat
  useEffect(() => {
    if (!focusedChatATag) return
    useLiveStore.setState((s) =>
      s.focusedChatATag === focusedChatATag && s.focusedChatTitle !== focusedChatTitleRaw
        ? { focusedChatTitle: focusedChatTitleRaw }
        : s,
    )
  }, [focusedChatATag, focusedChatTitleRaw])

  // Reset per-stream composer/modal state on /live/:naddr navigation and dock mini-player cleanly (StrictMode-safe)
  useEffect(() => {
    const streamChanged = prevATagRef.current !== currentATagStr
    prevATagRef.current = currentATagStr
    if (streamChanged) {
      setDraft('')
      setAttachments([])
      setReplyTarget(null)
      setShareOpen(false)
      setRaidModalOpen(false)
      setRaidCountdown(null)
      setIncomingRaid(null)
      streamMountedAtSecRef.current = Math.floor(Date.now() / 1000)
      setWatchWithOpen(false)
      setLightboxMedia(null)
      stickToBottomRef.current = true
      if (pendingSwapRef.current) {
        setCompanion(pendingSwapRef.current)
        pendingSwapRef.current = null
        setAudioSlot('primary')
        setChatSlot('primary')
      } else {
        setCompanion(null)
        setAudioSlot('primary')
        setChatSlot('primary')
      }
    }
    if (!currentATagStr) {
      setResumedFromMini(false)
      return
    }
    const st = useLiveStore.getState()
    const dock = st.dockResumeState
    const hasFreshDock = Boolean(
      dock && dock.aTag === currentATagStr && Date.now() - dock.atMs < 10_000,
    )
    const hasMatchingMini = st.miniPlayers.some((m) => m.aTag === currentATagStr)
    if (hasFreshDock && dock) {
      setResumedFromMini(dock.wasPlaying)
      if (dock.wasPlaying) {
        setMainPlayerActive(true)
        if (dock.wasAudible) setAudioOwner('main')
      } else {
        setMainPlayerActive(false)
      }
      if (hasMatchingMini) {
        closeMiniPlayer(currentATagStr)
      }
      const handoffAtMs = dock.atMs
      const handoffATag = currentATagStr
      setTimeout(() => {
        const cur = useLiveStore.getState().dockResumeState
        if (cur && cur.aTag === handoffATag && cur.atMs === handoffAtMs) {
          useLiveStore.getState().setDockResumeState(null)
        }
      }, 0)
    } else if (hasMatchingMini) {
      setResumedFromMini(true)
      closeMiniPlayer(currentATagStr)
    } else if (streamChanged) {
      setResumedFromMini(false)
      setMainPlayerActive(false)
    }
  }, [currentATagStr, closeMiniPlayer, setMainPlayerActive, setAudioOwner])

  // Clear mainPlayerActive when leaving the stream page so a floating mini-player automatically reclaims audio
  useEffect(() => {
    return () => {
      useLiveStore.getState().setMainPlayerActive(false)
    }
  }, [])

  // Subscribe to NIP-53 Raids (kind:1312) for the primary stream with mandatory host/streamer verification
  const primaryStreamAuthRef = useRef<{
    aTag: string
    hostPubkey: string
    streamerPubkey?: string
  } | null>(null)
  primaryStreamAuthRef.current = decoded
    ? {
        aTag: currentATagStr,
        hostPubkey: decoded.hostPubkey,
        streamerPubkey:
          activeActivity?.streamerPubkey ||
          useLiveStore.getState().liveStreams[currentATagStr]?.activity?.streamerPubkey,
      }
    : null

  useEffect(() => {
    if (!decoded || !currentATagStr) return
    let active = true
    const settings = useSettingsStore.getState()
    const raidRelays = [
      ...new Set(
        [
          ...(settings.strictRelayOnly ? [] : [FIREWISP_RELAY, ...LIVE_DISCOVERY_RELAYS]),
          ...decoded.relays,
          ...settings.getReadRelays(),
          ...useNostrStore.getState().userReadRelays,
        ].filter((r) => r.startsWith('wss://')),
      ),
    ].slice(0, 10)

    const sub = nostrPool.subscribeVerified(
      raidRelays,
      [{ kinds: [KIND_LIVE_RAID], '#a': [currentATagStr], limit: 10 }],
      {
        onevent: (ev) => {
          if (!active || handledRaidIdsRef.current.has(ev.id)) return
          const streamRef = primaryStreamAuthRef.current
          if (!streamRef || streamRef.aTag !== currentATagStr) return
          const raid = parseLiveRaid(ev, streamRef)
          if (!raid) return

          const profileToFetch =
            raid.direction === 'outgoing' ? raid.targetHostPubkey : raid.pubkey
          void useNostrStore.getState().fetchProfiles([profileToFetch])

          if (raid.canAutoRaid && raid.createdAt >= streamMountedAtSecRef.current - 30) {
            handledRaidIdsRef.current.add(raid.id)
            setRaidCountdown({ raid, secondsLeft: 5 })
          } else if (
            raid.direction === 'incoming' &&
            Math.abs(Math.floor(Date.now() / 1000) - raid.createdAt) <= 300
          ) {
            handledRaidIdsRef.current.add(raid.id)
            setIncomingRaid(raid)
          }
        },
      },
    )

    return () => {
      active = false
      sub.close()
    }
  }, [decoded, currentATagStr])

  useEffect(() => {
    if (!raidCountdown) return
    if (raidCountdown.secondsLeft <= 0) {
      const targetNaddr = raidCountdown.raid.targetNaddr
      setRaidCountdown(null)
      navigate(`/live/${targetNaddr}`)
      return
    }
    const raidId = raidCountdown.raid.id
    const timer = setTimeout(() => {
      setRaidCountdown((prev) =>
        prev && prev.raid.id === raidId
          ? { ...prev, secondsLeft: prev.secondsLeft - 1 }
          : prev,
      )
    }, 1000)
    return () => clearTimeout(timer)
  }, [raidCountdown, navigate])

  const raidTargetProfile = useNostrStore((s) =>
    raidCountdown ? s.profiles[raidCountdown.raid.targetHostPubkey] : undefined,
  )
  const incomingRaidProfile = useNostrStore((s) =>
    incomingRaid ? s.profiles[incomingRaid.pubkey] : undefined,
  )

  const mutedPkSet = useMemo(
    () =>
      new Set(
        [...mutedPubkeys, ...privateMutedPubkeys].map((p) => p.trim().toLowerCase()).filter(Boolean),
      ),
    [mutedPubkeys, privateMutedPubkeys],
  )

  const mutedWordList = useMemo(
    () =>
      [...mutedWords, ...privateMutedWords]
        .map((w) => w.trim().toLowerCase())
        .filter((w) => w.length >= 2),
    [mutedWords, privateMutedWords],
  )

  const { visibleMessages, mutedMessageIds } = useMemo(() => {
    const visible: LiveChatMessage[] = []
    const mutedIds = new Set<string>()
    for (const m of rawMessages) {
      const senderMuted = mutedPkSet.has(m.senderPubkey.toLowerCase())
      const wordMuted =
        !senderMuted &&
        mutedWordList.length > 0 &&
        Boolean(m.content) &&
        mutedWordList.some((w) => m.content.toLowerCase().includes(w))
      if (senderMuted || wordMuted) {
        mutedIds.add(m.id)
      } else {
        visible.push(m)
      }
    }
    return { visibleMessages: visible, mutedMessageIds: mutedIds }
  }, [rawMessages, mutedPkSet, mutedWordList])

  const hiddenMutedCount = mutedMessageIds.size
  const messages = showMutedChat ? rawMessages : visibleMessages

  const visibleZapTotal = useMemo(
    () => filterUnmutedStreamZappers(streamZappers, [...mutedPkSet]).totalSats,
    [streamZappers, mutedPkSet],
  )

  const messageById = useMemo(() => {
    const map = new Map<string, LiveChatMessage>()
    for (const m of messages) map.set(m.id, m)
    return map
  }, [messages])

  const recentChatters = useMemo(() => {
    const out: string[] = []
    const seen = new Set<string>()
    for (let i = visibleMessages.length - 1; i >= 0; i--) {
      const pk = visibleMessages[i].senderPubkey.toLowerCase()
      if (!seen.has(pk)) {
        seen.add(pk)
        out.push(pk)
        if (out.length >= 60) break
      }
    }
    return out
  }, [visibleMessages])

  const chatMentions = useMentionInput<HTMLInputElement>({
    value: draft,
    onChange: setDraft,
    inputRef: chatInputRef,
    hostPubkey: focusedChatHost,
    chatterPubkeys: recentChatters,
    followPubkeys: follows,
    excludePubkey: myPubkey,
    relayHints: focusedChatRelays,
  })

  const lastMessageId = messages[messages.length - 1]?.id
  useEffect(() => {
    if (!stickToBottomRef.current) return
    const el = chatScrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length, lastMessageId])

  if (!decoded) {
    return (
      <div className="p-10 text-center space-y-3">
        <p className="text-sm text-fw-muted">Invalid live stream link.</p>
        <button
          onClick={() => navigate('/')}
          className="px-4 py-2 rounded-xl bg-fw-primary text-fw-on-primary text-xs font-semibold cursor-pointer"
        >
          Back to Feed
        </button>
      </div>
    )
  }

  const primaryHostName =
    primaryHostProfile?.display_name ||
    primaryHostProfile?.name ||
    `${primaryHostPubkey.slice(0, 10)}…`
  const companionHostName =
    companionHostProfile?.display_name ||
    companionHostProfile?.name ||
    `${companionHostPubkey.slice(0, 10)}…`
  const nowSec = Math.floor(Date.now() / 1000)
  const isExpired = Boolean(
    activeActivity?.ends && activeActivity.ends > 0 && activeActivity.ends <= nowSec,
  )
  const isLive = activeActivity?.status === 'live' && !isExpired
  const rawCandidateUrl =
    activeActivity?.status === 'ended' || isExpired
      ? activeActivity?.recordingUrl
      : activeActivity?.streamingUrl || activeActivity?.recordingUrl || activeActivity?.whepUrl
  const playableUrl = isPlayableStreamUrl(rawCandidateUrl) ? rawCandidateUrl : undefined
  const playableWhepUrl =
    isLive && isWhepStreamUrl(activeActivity?.whepUrl) ? activeActivity?.whepUrl : undefined
  const aTag = currentATagStr
  const primaryTitle = activeActivity?.title || `${primaryHostName}'s stream`

  const companionExpired = Boolean(
    companionActivity?.ends && companionActivity.ends > 0 && companionActivity.ends <= nowSec,
  )
  const companionIsLive = companionActivity?.status === 'live' && !companionExpired
  const companionRawUrl =
    companionActivity?.status === 'ended' || companionExpired
      ? companionActivity?.recordingUrl
      : companionActivity?.streamingUrl || companionActivity?.recordingUrl || companionActivity?.whepUrl
  const companionPlayableUrl = isPlayableStreamUrl(companionRawUrl) ? companionRawUrl : undefined
  const companionPlayableWhepUrl =
    companionIsLive && isWhepStreamUrl(companionActivity?.whepUrl)
      ? companionActivity?.whepUrl
      : undefined
  const companionTitle = companionActivity?.title || `${companionHostName}'s stream`

  // Active chat tab drives Stream Info, Zap, Follow, Share, Live Chat & Top Zappers (independent of Audio!)
  const focusedActivity = activeChatSlot === 'companion' ? companionActivity : activeActivity
  const hostPubkey = activeChatSlot === 'companion' ? companionHostPubkey : primaryHostPubkey
  const hostProfile = activeChatSlot === 'companion' ? companionHostProfile : primaryHostProfile
  const hostName = activeChatSlot === 'companion' ? companionHostName : primaryHostName
  const focusedIsLive = activeChatSlot === 'companion' ? companionIsLive : isLive
  const focusedTitle = activeChatSlot === 'companion' ? companionTitle : primaryTitle
  const focusedATag = activeChatSlot === 'companion' && companionATag ? companionATag : aTag
  const focusedPublisherPubkey =
    activeChatSlot === 'companion' && companion ? companion.hostPubkey : decoded.hostPubkey
  const focusedDTag = activeChatSlot === 'companion' && companion ? companion.dTag : decoded.dTag
  const focusedRelays =
    activeChatSlot === 'companion' && companion
      ? companionActivity?.relayHints?.length
        ? companionActivity.relayHints
        : companion.relays
      : activeActivity?.relayHints?.length
        ? activeActivity.relayHints
        : decoded.relays
  const isMe = Boolean(myPubkey && hostPubkey && myPubkey.toLowerCase() === hostPubkey.toLowerCase())
  const canRaidFocusedStream = Boolean(
    signer?.canSign &&
      myPubkey &&
      (isMe || myPubkey.toLowerCase() === focusedPublisherPubkey.toLowerCase()),
  )
  const raidTargetName =
    raidTargetProfile?.display_name ||
    raidTargetProfile?.name ||
    (raidCountdown ? `${raidCountdown.raid.targetHostPubkey.slice(0, 10)}…` : '')
  const incomingRaidName =
    incomingRaidProfile?.display_name ||
    incomingRaidProfile?.name ||
    (incomingRaid ? `${incomingRaid.pubkey.slice(0, 10)}…` : '')
  const isFollowing = Boolean(hostPubkey && follows.includes(hostPubkey.toLowerCase()))
  const isHostMuted = Boolean(
    hostPubkey &&
      (mutedPubkeys.includes(hostPubkey.toLowerCase()) ||
        privateMutedPubkeys.includes(hostPubkey.toLowerCase())),
  )

  const hostScrupleAddress =
    hostScrupleFromNipA3 || extractScrupleAddressFromText(hostProfile?.about) || undefined

  // kind:9323 Scrap receipts on the focused stream's addressable coordinate (a-tag) — lights
  // the StreamZapBar ℈ the same way NoteCard's ℈ lights for note Scraps.
  const hostScrapSummary = useScrapStore((s) =>
    focusedATag ? s.byCoordinate[focusedATag.trim().toLowerCase()] : undefined,
  )
  useEffect(() => {
    if (!focusedATag || !hostScrupleAddress) return
    useScrapStore.getState().queueScrapLookupForCoordinate(focusedATag)
  }, [focusedATag, hostScrupleAddress])

  const handlePopOutMiniPlayer = (slot?: 'primary' | 'companion') => {
    const useCompanion = slot
      ? slot === 'companion' && Boolean(companionPlayableUrl && companion)
      : activeAudioSlot === 'companion' && Boolean(companionPlayableUrl && companion)
    const targetUrl = useCompanion ? companionPlayableUrl : playableUrl
    if (!targetUrl) return
    const targetPub = useCompanion && companion ? companion.hostPubkey : decoded.hostPubkey
    const targetDTag = useCompanion && companion ? companion.dTag : decoded.dTag
    const targetRelays =
      useCompanion && companion
        ? companionActivity?.relayHints?.length
          ? companionActivity.relayHints
          : companion.relays
        : activeActivity?.relayHints?.length
          ? activeActivity.relayHints
          : decoded.relays
    const addr = encodeLiveNaddr(targetPub, targetDTag, targetRelays)
    openMiniPlayer({
      aTag: useCompanion ? companionATag : aTag,
      naddr: addr,
      streamUrl: targetUrl,
      whepUrl: useCompanion ? companionPlayableWhepUrl : playableWhepUrl,
      posterUrl: (useCompanion ? companionActivity : activeActivity)?.image,
      title: useCompanion ? companionTitle : primaryTitle,
      hostName: useCompanion ? companionHostName : primaryHostName,
      isLive: useCompanion ? companionIsLive : isLive,
    })
    navigate('/')
  }

  const handleSwapStreams = () => {
    if (!companion) return
    const prevPrimaryAddr = encodeLiveNaddr(
      decoded.hostPubkey,
      decoded.dTag,
      activeActivity?.relayHints || decoded.relays,
    )
    pendingSwapRef.current = {
      hostPubkey: decoded.hostPubkey,
      dTag: decoded.dTag,
      relays: activeActivity?.relayHints || decoded.relays,
      naddr: prevPrimaryAddr,
      activity: activeActivity,
    }
    navigate(`/live/${companion.naddr}`)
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

  const handleSend = async () => {
    const cleanText = draft.trim()
    if ((!cleanText && attachments.length === 0) || sending || uploading) return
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
        focusedPublisherPubkey,
        focusedDTag,
        fullContent,
        replyTarget?.id,
        imetaTags,
      )
      setDraft('')
      setAttachments([])
      setReplyTarget(null)
    } catch (err) {
      useNostrStore
        .getState()
        .setToast(err instanceof Error ? err.message : 'Failed to send message')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="flex flex-col min-h-[calc(100vh-52px)] md:min-h-screen">
      {/* Top Bar */}
      <div className="sticky top-[calc(52px+env(safe-area-inset-top,0px))] md:top-0 z-20 bg-fw-surface-0/95 backdrop-blur-md border-b border-fw-outline-variant px-3 sm:px-4 py-2.5 flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2 min-w-0">
          {isLive ? (
            <span className="px-2 py-0.5 rounded bg-red-600 text-white text-[10px] font-bold tracking-wider uppercase flex items-center gap-1 shrink-0">
              <Radio className="w-2.5 h-2.5 animate-pulse" />
              LIVE
            </span>
          ) : activeActivity?.status === 'ended' ? (
            <span className="px-2 py-0.5 rounded bg-fw-surface-3 text-fw-muted text-[10px] font-bold uppercase shrink-0">
              ENDED
            </span>
          ) : null}
          <h1 className="font-bold text-sm sm:text-base truncate">
            {activeActivity?.title || 'Live Stream'}
          </h1>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {hasMiniPlayer && mainPlayerActive && !isSplitView && (
            <button
              type="button"
              onClick={() => {
                if (audioOwner === 'main') {
                  const st = useLiveStore.getState()
                  const target =
                    st.miniPlayers.find((m) => m.aTag === st.lastMiniAudioATag)?.aTag ??
                    st.miniPlayers[0]?.aTag
                  if (target) setAudioOwner(target)
                } else {
                  setAudioOwner('main')
                }
              }}
              title={
                audioOwner === 'main'
                  ? 'Main stream audio is on (mini-player muted) — click to swap audio to mini-player'
                  : 'Mini-player audio is on — click to swap audio to this stream'
              }
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer ${
                audioOwner === 'main'
                  ? 'bg-fw-primary hover:bg-fw-primary-hover border-fw-primary/50 text-fw-on-primary'
                  : 'bg-fw-surface-2 hover:bg-fw-surface-2 border-fw-outline-variant text-fw-text-secondary hover:text-fw-text'
              }`}
            >
              {audioOwner === 'main' ? (
                <>
                  <Volume2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Audio On</span>
                </>
              ) : (
                <>
                  <VolumeX className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Audio Swap</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => setWatchWithOpen(true)}
            title={
              isSplitView
                ? 'Change second stream or exit split view'
                : 'Watch With — add a second stream side-by-side (1 audio at a time, switch chats freely)'
            }
            className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
              isSplitView
                ? 'bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary'
                : 'bg-fw-surface-2/70 hover:bg-fw-surface-2 text-fw-text-secondary hover:text-fw-text'
            }`}
          >
            <Columns2 className={`w-3.5 h-3.5 ${isSplitView ? 'text-fw-text' : 'text-fw-accent-text'}`} />
            <span className="hidden sm:inline">{isSplitView ? 'Watching 2' : 'Watch With'}</span>
          </button>
          {(activeAudioSlot === 'companion' ? companionPlayableUrl : playableUrl) && (
            <button
              type="button"
              onClick={() => handlePopOutMiniPlayer()}
              title="Pop out mini-player and keep watching while browsing Fire Wisp"
              className="px-2.5 py-1.5 rounded-lg bg-fw-primary/15 hover:bg-fw-primary text-xs font-medium text-fw-accent-text hover:text-fw-on-primary flex items-center gap-1.5 transition cursor-pointer"
            >
              <PictureInPicture2 className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Mini-player</span>
            </button>
          )}
          {canRaidFocusedStream && (
            <button
              type="button"
              onClick={() => setRaidModalOpen(true)}
              title="Send your viewers to another live stream (NIP-53 Raid)"
              className="px-2.5 py-1.5 bg-fw-primary/20 hover:bg-fw-primary text-xs font-semibold text-fw-accent-text hover:text-fw-on-primary flex items-center gap-1.5 shrink-0 transition cursor-pointer"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Raid</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setShareOpen(true)}
            title="Share stream on Nostr or copy link"
            className="px-2.5 py-1.5 rounded-lg bg-fw-surface-2/70 hover:bg-fw-surface-2 text-xs font-medium text-fw-text-secondary hover:text-fw-text flex items-center gap-1.5 shrink-0 transition cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5 text-fw-accent-text" />
            <span className="hidden sm:inline">Share</span>
          </button>
        </div>
      </div>

      {/* Main Stage: Single or Dual Watch With Video(s) + 1 Active Live Chat */}
      <div className="p-3 sm:p-4 space-y-3">
        {raidCountdown && (
          <div
            role="status"
            aria-live="polite"
            className="px-3.5 py-2.5 bg-fw-primary/20 text-fw-text flex flex-wrap items-center justify-between gap-2.5"
          >
            <div className="flex items-center gap-2 min-w-0">
              <Radio className="w-4 h-4 text-fw-accent-text shrink-0 animate-pulse" />
              <div className="min-w-0 text-xs">
                <span className="font-bold">
                  Raiding {raidTargetName} in {raidCountdown.secondsLeft}s…
                </span>
                {raidCountdown.raid.message && (
                  <span className="text-fw-text-secondary ml-2">{raidCountdown.raid.message}</span>
                )}
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  const targetNaddr = raidCountdown.raid.targetNaddr
                  setRaidCountdown(null)
                  navigate(`/live/${targetNaddr}`)
                }}
                className="px-3 py-1 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer"
              >
                Go now
              </button>
              <button
                type="button"
                onClick={() => setRaidCountdown(null)}
                className="px-2.5 py-1 bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text text-xs font-medium cursor-pointer"
              >
                Stay
              </button>
            </div>
          </div>
        )}

        {incomingRaid && !raidCountdown && (
          <div
            role="status"
            className="px-3.5 py-2 bg-emerald-500/15 text-fw-text flex items-center justify-between gap-2.5"
          >
            <div className="flex items-center gap-2 min-w-0 text-xs">
              <Radio className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
              <span className="font-semibold truncate">
                Incoming raid from {incomingRaidName}
              </span>
              {incomingRaid.message && (
                <span className="text-fw-text-secondary truncate">— {incomingRaid.message}</span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setIncomingRaid(null)}
              aria-label="Dismiss incoming raid notice"
              className="p-1 text-fw-muted hover:text-fw-text cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex flex-col lg:flex-row lg:items-stretch gap-3">
          {/* Video Stage (1 stream normally, 2 streams side-by-side in Watch With mode) */}
          <div
            className={`flex-1 min-w-0 ${
              isSplitView ? 'grid grid-cols-1 xl:grid-cols-2 gap-3 items-start' : ''
            }`}
          >
            {/* Primary Stream Pane */}
            <div
              className={
                isSplitView
                  ? `rounded-xl overflow-hidden border transition bg-fw-surface-1 ${
                      audioOwner === 'main' && activeAudioSlot === 'primary'
                        ? 'border-fw-primary ring-1 ring-fw-primary/45'
                        : 'border-fw-outline-variant'
                    }`
                  : 'group/live-video relative'
              }
            >
              {/* Top-right green screen-size circle (S / M / L / XL), matching the floating mini-player */}
              {!isSplitView && (
                <div className="pointer-events-none absolute top-2 right-2 z-20 hidden md:flex items-center">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation()
                      e.currentTarget.blur()
                      cycleLiveVideoSize()
                    }}
                    data-testid="live-video-size-button"
                    title={
                      liveVideoSize === 's'
                        ? 'Screen size: S (Standard) — click for M / L / XL'
                        : liveVideoSize === 'm'
                          ? 'Screen size: M (Medium) — click for L / XL / S'
                          : liveVideoSize === 'l'
                            ? 'Screen size: L (Large) — click for XL / S / M'
                            : 'Screen size: XL (Expanded) — click for S / M / L'
                    }
                    aria-label={`Live video size ${liveVideoSize.toUpperCase()} — click to change`}
                    className="pointer-events-auto w-9 h-9 rounded-full bg-emerald-500/95 hover:bg-emerald-400 border border-emerald-200/70 text-black flex flex-col items-center justify-center gap-[1px] shadow-lg transition hover:scale-105 cursor-pointer opacity-0 group-hover/live-video:opacity-100 focus-visible:opacity-100"
                  >
                    {liveVideoSize === 'xl' ? (
                      <Minimize2 className="w-3 h-3" />
                    ) : (
                      <Maximize2 className="w-3 h-3" />
                    )}
                    <span className="text-[8px] font-extrabold leading-none tracking-tight uppercase">
                      {liveVideoSize}
                    </span>
                  </button>
                </div>
              )}
              {isSplitView && (
                <div className="px-2.5 py-1.5 bg-fw-surface-1 border-b border-fw-outline-variant flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {isLive && (
                      <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
                    )}
                    <span className="text-xs font-semibold text-fw-text truncate">{primaryTitle}</span>
                    <span className="text-[11px] text-fw-muted truncate hidden sm:inline">
                      · {primaryHostName}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (audioOwner !== 'main') {
                        setAudioOwner('main')
                        setAudioSlot('primary')
                      } else {
                        setAudioSlot((prev) => (prev === 'primary' ? 'companion' : 'primary'))
                      }
                    }}
                    title={
                      audioOwner === 'main' && activeAudioSlot === 'primary'
                        ? 'Audio playing here — click to swap audio to the other stream'
                        : 'Swap audio to this stream (mutes other streams)'
                    }
                    className={`px-2 py-1 rounded-lg text-[10px] font-semibold flex items-center gap-1 shrink-0 transition cursor-pointer ${
                      audioOwner === 'main' && activeAudioSlot === 'primary'
                        ? 'bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary'
                        : 'bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text'
                    }`}
                  >
                    {audioOwner === 'main' && activeAudioSlot === 'primary' ? (
                      <>
                        <Volume2 className="w-3 h-3" />
                        Audio On
                      </>
                    ) : (
                      <>
                        <VolumeX className="w-3 h-3" />
                        Audio Swap
                      </>
                    )}
                  </button>
                </div>
              )}

              {loadingStream && !activeActivity ? (
                <div className="w-full aspect-video rounded-xl bg-fw-surface-1 border border-fw-outline-variant flex items-center justify-center">
                  <Loader2 className="w-7 h-7 animate-spin text-fw-accent-text" />
                </div>
              ) : playableUrl ? (
                <HlsVideoPlayer
                  key={aTag}
                  streamUrl={playableUrl}
                  whepUrl={playableWhepUrl}
                  posterUrl={activeActivity?.image}
                  title={activeActivity?.title}
                  sourceLabel={formatAudioSourceLabel(primaryHostName, primaryTitle, playableUrl)}
                  isLive={isLive}
                  autoStart={resumedFromMini}
                  compact={isSplitView}
                  forceMuted={
                    hasMiniPlayer || isSplitView
                      ? audioOwner !== 'main' || (isSplitView && activeAudioSlot !== 'primary')
                      : undefined
                  }
                  onRequestFocus={
                    hasMiniPlayer || isSplitView
                      ? () => {
                          setAudioOwner('main')
                          if (isSplitView) setAudioSlot('primary')
                        }
                      : undefined
                  }
                  onPlaybackStart={() => {
                    const st = useLiveStore.getState()
                    // Keep any different floating mini-player open, just auto-muted (1 audio at a time)
                    if (st.miniPlayers.some((m) => m.aTag === aTag)) {
                      closeMiniPlayer(aTag)
                    }
                    st.setMainPlayerActive(true)
                    st.setAudioOwner('main')
                    st.setActiveInlineStream(null)
                  }}
                  onPopOut={isSplitView ? () => handlePopOutMiniPlayer('primary') : handlePopOutMiniPlayer}
                  onPlaybackReady={() => markStreamOnline(aTag)}
                  onStreamOffline={() => markStreamOffline(aTag)}
                />
              ) : (
                <div className="w-full aspect-video rounded-xl bg-fw-surface-1 border border-fw-outline-variant flex flex-col items-center justify-center p-6 text-center gap-2">
                  {activeActivity?.image && (
                    <img
                      src={activeActivity.image}
                      alt={activeActivity.title || 'Stream'}
                      referrerPolicy="no-referrer"
                      className="max-h-40 rounded-lg object-contain mb-2"
                    />
                  )}
                  <p className="text-sm font-medium text-fw-text-secondary">
                    {activeActivity?.status === 'ended'
                      ? 'This live stream has ended.'
                      : 'No playable HTTPS stream URL was published for this event.'}
                  </p>
                </div>
              )}
            </div>

            {/* Companion Stream Pane (Watch With mode) */}
            {isSplitView && companion && (
              <div
                className={`rounded-xl overflow-hidden border transition bg-fw-surface-1 ${
                  audioOwner === 'main' && activeAudioSlot === 'companion'
                    ? 'border-fw-primary ring-1 ring-fw-primary/45'
                    : 'border-fw-outline-variant'
                }`}
              >
                <div className="px-2.5 py-1.5 bg-fw-surface-1 border-b border-fw-outline-variant flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {companionIsLive && (
                      <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse shrink-0" />
                    )}
                    <span className="text-xs font-semibold text-fw-text truncate">
                      {companionTitle}
                    </span>
                    <span className="text-[11px] text-fw-muted truncate hidden sm:inline">
                      · {companionHostName}
                    </span>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (audioOwner !== 'main') {
                          setAudioOwner('main')
                          setAudioSlot('companion')
                        } else {
                          setAudioSlot((prev) => (prev === 'companion' ? 'primary' : 'companion'))
                        }
                      }}
                      title={
                        audioOwner === 'main' && activeAudioSlot === 'companion'
                          ? 'Audio playing here — click to swap audio to the other stream'
                          : 'Swap audio to this stream (mutes other streams)'
                      }
                      className={`px-2 py-1 rounded-lg text-[10px] font-semibold flex items-center gap-1 transition cursor-pointer ${
                        audioOwner === 'main' && activeAudioSlot === 'companion'
                          ? 'bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary'
                          : 'bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text'
                      }`}
                    >
                      {audioOwner === 'main' && activeAudioSlot === 'companion' ? (
                        <>
                          <Volume2 className="w-3 h-3" />
                          Audio On
                        </>
                      ) : (
                        <>
                          <VolumeX className="w-3 h-3" />
                          Audio Swap
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={handleSwapStreams}
                      title="Swap streams (make this the main stream)"
                      aria-label="Swap streams"
                      className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
                    >
                      <ArrowLeftRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setWatchWithOpen(true)}
                      title="Pick a different second stream"
                      aria-label="Change second stream"
                      className="p-1 rounded-lg text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 cursor-pointer"
                    >
                      <Columns2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCompanion(null)
                        setAudioSlot('primary')
                        setChatSlot('primary')
                      }}
                      title="Close second stream"
                      aria-label="Close second stream"
                      className="p-1 rounded-lg text-fw-muted hover:text-fw-error-text hover:bg-fw-surface-3 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {companionPlayableUrl ? (
                  <HlsVideoPlayer
                    key={companionATag}
                    streamUrl={companionPlayableUrl}
                    whepUrl={companionPlayableWhepUrl}
                    posterUrl={companionActivity?.image}
                    title={companionTitle}
                    sourceLabel={formatAudioSourceLabel(companionHostName, companionTitle, companionPlayableUrl)}
                    isLive={companionIsLive}
                    autoStart
                    compact
                    forceMuted={audioOwner !== 'main' || activeAudioSlot !== 'companion'}
                    onRequestFocus={() => {
                      setAudioOwner('main')
                      setAudioSlot('companion')
                    }}
                    onPlaybackStart={() => {
                      const st = useLiveStore.getState()
                      if (st.miniPlayers.some((m) => m.aTag === companionATag)) {
                        closeMiniPlayer(companionATag)
                      }
                      st.setMainPlayerActive(true)
                      st.setActiveInlineStream(null)
                    }}
                    onPlaybackReady={() => markStreamOnline(companionATag)}
                    onStreamOffline={() => markStreamOffline(companionATag)}
                    onPopOut={() => handlePopOutMiniPlayer('companion')}
                  />
                ) : (
                  <div className="w-full aspect-video bg-fw-surface-1 flex flex-col items-center justify-center p-6 text-center gap-2">
                    <p className="text-xs font-medium text-fw-text-secondary">
                      No playable stream URL available for this companion stream.
                    </p>
                    <button
                      type="button"
                      onClick={() => setWatchWithOpen(true)}
                      className="px-3 py-1.5 rounded-lg bg-fw-primary text-xs font-semibold text-fw-on-primary cursor-pointer"
                    >
                      Pick another stream
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Live Chat Box — scales cleanly across S / M / L / XL video sizes */}
          <div
            className={`relative shrink-0 h-[360px] lg:h-auto lg:min-h-[360px] ${
              liveVideoSize === 'l'
                ? 'lg:w-64 xl:w-[272px]'
                : liveVideoSize === 'm'
                  ? 'lg:w-64 xl:w-72'
                  : liveVideoSize === 's'
                    ? 'lg:w-72 xl:w-80'
                    : 'lg:w-80 xl:w-96'
            }`}
            onDragOver={(e) => {
              e.preventDefault()
              if (!dragOver) setDragOver(true)
            }}
            onDragLeave={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setDragOver(false)
              }
            }}
            onDrop={(e) => {
              e.preventDefault()
              setDragOver(false)
              if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                void handleUploadFiles(e.dataTransfer.files)
                return
              }
              const droppedUrl =
                e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')
              const cleanUrl = droppedUrl
                .split('\n')
                .map((l) => l.trim())
                .find((l) => l && !l.startsWith('#'))
              if (cleanUrl) {
                setDraft((prev) => (prev.trim() ? `${prev.trim()} ${cleanUrl}` : cleanUrl))
              }
            }}
          >
            <div
              className={`h-full lg:absolute lg:inset-0 lg:border-t-0 lg:border-l border-t flex flex-col overflow-hidden bg-fw-surface-0/40 transition ${
                dragOver ? 'border-fw-primary ring-2 ring-fw-primary/40' : 'border-fw-outline-variant'
              }`}
            >
              <div className="border-b border-fw-outline-variant shrink-0">
                <div className="px-3 py-2 flex items-center justify-between gap-2 text-xs font-semibold text-fw-text-secondary">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <MessageCircle className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />
                    <span className="truncate">Live Chat</span>
                  </span>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {hiddenMutedCount > 0 && (
                      <button
                        type="button"
                        onClick={() => setShowMutedChat((v) => !v)}
                        title="Toggle visibility of messages hidden by your mute list"
                        className={`px-1.5 py-0.5 rounded-md border text-[10px] font-medium transition cursor-pointer ${
                          showMutedChat
                            ? 'bg-red-500/20 border-red-500/45 text-fw-error-text'
                            : 'bg-fw-surface-2 border-fw-outline-variant text-fw-muted hover:text-fw-text'
                        }`}
                      >
                        {showMutedChat ? 'Hide muted' : `${hiddenMutedCount} muted`}
                      </button>
                    )}
                    <span className="text-[11px] font-normal text-fw-muted">
                      {visibleMessages.length}
                    </span>
                  </div>
                </div>

                {/* Independent Chat Tabs in Watch With mode — switch chats freely without changing audio */}
                {isSplitView && (
                  <div
                    role="tablist"
                    aria-label="Switch live stream chat"
                    className="grid grid-cols-2 border-t border-fw-outline-variant bg-fw-surface-0"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeChatSlot === 'primary'}
                      onClick={() => setChatSlot('primary')}
                      title={`View chat for ${primaryTitle}`}
                      className={`px-2.5 py-2 text-[11px] font-semibold flex items-center justify-center gap-1.5 min-w-0 border-b-2 transition cursor-pointer ${
                        activeChatSlot === 'primary'
                          ? 'border-fw-primary bg-fw-surface-1 text-fw-text'
                          : 'border-transparent text-fw-muted hover:text-fw-text hover:bg-fw-surface-2/60'
                      }`}
                    >
                      {activeAudioSlot === 'primary' && (
                        <Volume2 className="w-3 h-3 text-fw-accent-text shrink-0" />
                      )}
                      <span className="truncate">{primaryTitle}</span>
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={activeChatSlot === 'companion'}
                      onClick={() => setChatSlot('companion')}
                      title={`View chat for ${companionTitle}`}
                      className={`px-2.5 py-2 text-[11px] font-semibold flex items-center justify-center gap-1.5 min-w-0 border-b-2 border-l border-l-fw-outline-variant transition cursor-pointer ${
                        activeChatSlot === 'companion'
                          ? 'border-fw-primary bg-fw-surface-1 text-fw-text'
                          : 'border-transparent text-fw-muted hover:text-fw-text hover:bg-fw-surface-2/60'
                      }`}
                    >
                      {activeAudioSlot === 'companion' && (
                        <Volume2 className="w-3 h-3 text-fw-accent-text shrink-0" />
                      )}
                      <span className="truncate">{companionTitle}</span>
                    </button>
                  </div>
                )}
              </div>

              {dragOver && (
                <div className="absolute inset-0 z-20 bg-fw-surface-0/90 backdrop-blur-sm flex flex-col items-center justify-center gap-2 p-4 text-center pointer-events-none">
                  <ImagePlus className="w-8 h-8 text-fw-accent-text" />
                  <p className="text-xs font-semibold text-fw-text">
                    Drop image to upload → {primaryBlossomHost}
                  </p>
                  <p className="text-[11px] text-fw-muted">EXIF metadata stripped client-side</p>
                </div>
              )}

              <div
                ref={chatScrollRef}
                onScroll={(e) => {
                  const el = e.currentTarget
                  stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60
                }}
                className="flex-1 overflow-y-auto p-2 space-y-1 min-h-0"
              >
                {messages.length === 0 ? (
                  <div className="h-full flex items-center justify-center text-xs text-fw-muted text-center px-4">
                    No live chat messages yet. Say hello!
                  </div>
                ) : (
                  <>
                    {messages.length >= 20 && (
                      <div className="flex justify-center py-1">
                        {noMoreOlderChat ? (
                          <span className="text-[10px] text-fw-muted">Start of loaded chat</span>
                        ) : (
                          <button
                            type="button"
                            disabled={loadingOlderChat}
                            onClick={() => void loadOlderChatMessages()}
                            className="px-2.5 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-[10px] font-medium text-fw-text-secondary hover:text-fw-text disabled:opacity-50 inline-flex items-center gap-1 cursor-pointer transition"
                          >
                            {loadingOlderChat && (
                              <Loader2 className="w-3 h-3 animate-spin text-fw-accent-text" />
                            )}
                            {loadingOlderChat ? 'Loading older…' : 'Load older chat'}
                          </button>
                        )}
                      </div>
                    )}
                    {messages.map((m) => (
                      <ChatBubble
                        key={m.id}
                        msg={m}
                        replyParent={m.replyToId ? messageById.get(m.replyToId) : undefined}
                        myPubkey={myPubkey}
                        isMutedMsg={mutedMessageIds.has(m.id)}
                        onReply={setReplyTarget}
                        onBlock={handleBlockChatter}
                        onZap={setChatZapTarget}
                        onOpenLightbox={setLightboxMedia}
                      />
                    ))}
                  </>
                )}
              </div>

              {uploading && uploadingHost && (
                <div className="px-2.5 py-1 bg-fw-surface-1 border-t border-fw-outline-variant flex items-center gap-1.5 text-[11px] text-fw-accent-text shrink-0">
                  <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                  <span className="truncate font-mono">Uploading to {uploadingHost}…</span>
                </div>
              )}

              {/* Uploaded Blossom attachment previews */}
              {attachments.length > 0 && (
                <div className="px-2 py-1.5 bg-fw-surface-1 border-t border-fw-outline-variant flex flex-wrap gap-1.5 shrink-0">
                  {attachments.map((att, idx) => (
                    <div
                      key={att.url}
                      title={`Hosted on ${formatBlossomHost(att.server)}`}
                      className="relative w-12 h-12 rounded-lg overflow-hidden border border-fw-outline-variant bg-fw-surface-0"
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

              {/* Reply quote strip */}
              {replyTarget && (
                <div className="px-2.5 py-1 bg-fw-surface-2 border-t border-fw-outline-variant flex items-center justify-between gap-2 text-[11px] text-fw-text-secondary shrink-0">
                  <span className="truncate">
                    Replying to: <span className="text-fw-muted">{replyTarget.content}</span>
                  </span>
                  <button
                    onClick={() => setReplyTarget(null)}
                    className="p-0.5 text-fw-muted hover:text-fw-text cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* Chat Composer */}
              <div className="relative p-2 border-t border-fw-outline-variant bg-fw-surface-1 shrink-0">
                {signer?.canSign ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      void handleSend()
                    }}
                    className="flex gap-1.5 items-center"
                  >
                    <MentionAutocomplete
                      isOpen={chatMentions.isOpen}
                      query={chatMentions.query}
                      results={chatMentions.results}
                      activeIndex={chatMentions.activeIndex}
                      onSelect={chatMentions.selectCandidate}
                      onHoverIndex={chatMentions.setActiveIndex}
                      position="top"
                    />
                    <EmoteAutocomplete
                      isOpen={chatEmotes.autocompleteOpen}
                      query={chatEmotes.autocompleteQuery}
                      results={chatEmotes.autocompleteResults}
                      activeIndex={chatEmotes.autocompleteActiveIndex}
                      onSelect={chatEmotes.selectAutocompleteEmote}
                      onHoverIndex={chatEmotes.setAutocompleteActiveIndex}
                      position="top"
                    />
                    <EmotePicker
                      isOpen={chatEmotes.pickerOpen}
                      onClose={chatEmotes.closePicker}
                      onSelect={chatEmotes.insertEmote}
                      recentEmotes={chatEmotes.recentEmotes}
                      anchorRef={chatEmoteBtnRef}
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
                      className="p-1.5 rounded-lg text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      {uploading ? (
                        <Loader2 className="w-4 h-4 animate-spin text-fw-accent-text" />
                      ) : (
                        <ImagePlus className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => {
                        if (!signer?.canSign) {
                          openAuthModal()
                          return
                        }
                        setBlossomGalleryOpen(true)
                      }}
                      title="Browse Blossom Cloud uploads"
                      aria-label="Browse Blossom Cloud"
                      className="p-1.5 rounded-lg text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 disabled:opacity-40 cursor-pointer shrink-0"
                    >
                      <Cloud className="w-4 h-4" />
                    </button>
                    <button
                      ref={chatEmoteBtnRef}
                      type="button"
                      onClick={chatEmotes.togglePicker}
                      title="Insert emoji (or type :shortcode)"
                      aria-label="Insert emoji"
                      className={`p-1.5 rounded-lg cursor-pointer shrink-0 ${
                        chatEmotes.pickerOpen
                          ? 'bg-fw-primary/15 text-fw-accent-text'
                          : 'text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3'
                      }`}
                    >
                      <Smile className="w-4 h-4" />
                    </button>
                    <input
                      ref={chatInputRef}
                      type="text"
                      value={draft}
                      onChange={(e) => {
                        chatEmotes.inputProps.onChange(e)
                        chatMentions.syncFromText(
                          e.target.value,
                          e.target.selectionStart ?? e.target.value.length,
                        )
                      }}
                      onKeyDown={(e) => {
                        if (chatMentions.handleKeyDown(e)) return
                        chatEmotes.inputProps.onKeyDown(e)
                      }}
                      onSelect={(e) => {
                        chatMentions.syncFromElement(e.currentTarget, e.currentTarget.value)
                        chatEmotes.inputProps.onSelect(e)
                      }}
                      onClick={(e) => {
                        chatMentions.syncFromElement(e.currentTarget, e.currentTarget.value)
                        chatEmotes.inputProps.onClick(e)
                      }}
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
                            : 'Uploading to Blossom…'
                          : 'Send or drop image…'
                      }
                      maxLength={500}
                      className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary"
                    />
                    <button
                      type="submit"
                      disabled={sending || uploading || (!draft.trim() && attachments.length === 0)}
                      className="px-2.5 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-40 text-fw-on-primary cursor-pointer shrink-0"
                      aria-label="Send message"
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
                    onClick={openAuthModal}
                    className="w-full py-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-medium text-fw-accent-text cursor-pointer"
                  >
                    Sign in to join live chat
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* Stream Info & Actions — Host left, compact Zap + Share + Follow grouped tightly on the right */}
        <div className="py-3 border-y border-fw-outline-variant space-y-2">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <Link to={`/p/${hostPubkey}`} className="flex items-center gap-2.5 min-w-0 shrink-0 group mr-auto">
              <Avatar src={hostProfile?.picture} pubkey={hostPubkey} name={hostName} size="md" />
              <div className="min-w-0">
                <div className="font-semibold text-sm text-fw-text group-hover:text-fw-accent-text truncate">
                  {hostName}
                </div>
                <div className="text-xs text-fw-muted flex items-center gap-2">
                  {focusedActivity?.currentParticipants !== undefined && (
                    <span>{focusedActivity.currentParticipants.toLocaleString()} watching</span>
                  )}
                  {visibleZapTotal > 0 && (
                    <span className="text-fw-zap-text font-medium flex items-center gap-0.5">
                      <Zap className="w-3 h-3 fill-fw-zap" />
                      {visibleZapTotal.toLocaleString()} sats
                    </span>
                  )}
                </div>
              </div>
            </Link>

            {(hostProfile?.lud16 || hostScrupleAddress) && (
              <StreamZapBar
                recipientPubkey={hostPubkey}
                recipientName={hostName}
                lud16={hostProfile?.lud16}
                scrupleAddress={hostScrupleAddress}
                eventId={focusedActivity?.eventId}
                eventATag={focusedATag}
                onScrap={() => setScrupleScrapOpen(true)}
                scrapCount={hostScrapSummary?.count}
                scrapTotalGrains={hostScrapSummary?.totalGrains}
                scrapMine={hostScrapSummary?.mine}
              />
            )}

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setShareOpen(true)}
                className="px-2.5 py-1.5 rounded-lg bg-fw-surface-2/70 hover:bg-fw-surface-2 text-fw-text text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              >
                <Share2 className="w-3.5 h-3.5 text-fw-accent-text" />
                Share Stream
              </button>
              {!isMe && hostPubkey && (
                <>
                  <button
                    type="button"
                    onClick={() => void toggleFollow(hostPubkey)}
                    title={isFollowing ? `Unfollow ${hostName}` : `Follow ${hostName}`}
                    aria-label={isFollowing ? `Unfollow ${hostName}` : `Follow ${hostName}`}
                    className={`px-2 py-1.5 rounded-lg text-[11px] font-medium flex items-center gap-1 transition cursor-pointer whitespace-nowrap ${
                      isFollowing
                        ? 'bg-fw-surface-2/70 hover:bg-amber-500/15 text-fw-text-secondary hover:text-fw-warning-text'
                        : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-fw-success-text'
                    }`}
                  >
                    {isFollowing ? (
                      <>
                        <UserMinus className="w-3 h-3" />
                        <span>Unf</span>
                      </>
                    ) : (
                      <>
                        <UserPlus className="w-3 h-3" />
                        <span>Fol</span>
                      </>
                    )}
                  </button>
                  <AddToListButton pubkey={hostPubkey} displayName={hostName} variant="compact" />
                  <button
                    type="button"
                    onClick={() =>
                      void (isHostMuted
                        ? unblockPubkey(hostPubkey, hostName)
                        : blockPubkey(hostPubkey, hostName))
                    }
                    title={isHostMuted ? `Unblock ${hostName}` : `Block & mute ${hostName}`}
                    aria-label={isHostMuted ? `Unblock ${hostName}` : `Block ${hostName}`}
                    className={`p-1.5 rounded-lg transition cursor-pointer ${
                      isHostMuted
                        ? 'bg-red-600/20 dark:bg-red-600/30 text-red-800 dark:text-red-200 hover:bg-red-600/30 dark:hover:bg-red-600/40'
                        : 'bg-red-500/10 text-fw-error-text hover:bg-red-500/25'
                    }`}
                  >
                    <Ban className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>

          {hostPubkey && (
            <ZapGoalCard
              authorPubkey={hostPubkey}
              authorName={hostName}
              lud16={hostProfile?.lud16}
              goalEventId={focusedActivity?.goalEventId}
              streamATag={focusedATag}
              relayHints={focusedRelays}
              compact
            />
          )}

          {focusedActivity?.summary && (
            <p className="text-xs text-fw-text-secondary leading-relaxed whitespace-pre-wrap">
              {focusedActivity.summary}
            </p>
          )}
        </div>

        {/* Top Zappers & Top Scrappers — shown on mobile AND in desktop XL mode when Left Sidebar collapses */}
        {showTopZappers && (
          <div className={liveVideoSize === 'xl' ? 'py-2 border-b border-fw-outline-variant' : 'md:hidden'}>
            <StreamTopZappersCard compact />
          </div>
        )}

        {/* Reveal other live streams (hidden by default, same carousel as the main page) */}
        <div className="space-y-2">
          <button
            type="button"
            onClick={() => setShowOtherStreams((v) => !v)}
            aria-expanded={showOtherStreams}
            className="w-full py-2 border-b border-fw-outline-variant hover:text-fw-text text-xs font-semibold text-fw-text-secondary flex items-center justify-between gap-2 transition cursor-pointer"
          >
            <span className="flex items-center gap-2">
              <Radio className="w-3.5 h-3.5 text-red-500" />
              {showOtherStreams ? 'Hide other live streams' : 'Show other live streams'}
            </span>
            {showOtherStreams ? (
              <ChevronUp className="w-4 h-4 text-fw-muted" />
            ) : (
              <ChevronDown className="w-4 h-4 text-fw-muted" />
            )}
          </button>
          {showOtherStreams && (
            <div className="overflow-hidden">
              <LiveNowRow
                forceShow
                excludeATag={aTag}
                onWatchWith={(entry) => {
                  const addr = encodeLiveNaddr(
                    entry.activity.hostPubkey,
                    entry.activity.dTag,
                    entry.activity.relayHints,
                  )
                  setCompanion({
                    hostPubkey: entry.activity.hostPubkey,
                    dTag: entry.activity.dTag,
                    relays: entry.activity.relayHints,
                    naddr: addr,
                    activity: entry.activity,
                  })
                  window.scrollTo({ top: 0, behavior: 'smooth' })
                }}
              />
            </div>
          )}
        </div>
      </div>

      {watchWithOpen && (
        <Suspense fallback={null}>
          <WatchWithModal
            primaryATag={aTag}
            currentCompanionATag={companionATag || null}
            onSelect={(sel) => {
              setCompanion(sel)
            }}
            onClearCompanion={() => {
              setCompanion(null)
              setAudioSlot('primary')
              setChatSlot('primary')
            }}
            onClose={() => setWatchWithOpen(false)}
          />
        </Suspense>
      )}

      {raidModalOpen && (
        <Suspense fallback={null}>
          <RaidStreamModal
            sourceATag={focusedATag}
            sourceRelay={focusedRelays[0]}
            sourceTitle={focusedTitle}
            onClose={() => setRaidModalOpen(false)}
          />
        </Suspense>
      )}

      {shareOpen && (
        <Suspense fallback={null}>
          <ShareStreamModal
            naddr={encodeLiveNaddr(focusedPublisherPubkey, focusedDTag, focusedRelays)}
            hostPubkey={focusedPublisherPubkey}
            displayPubkey={hostPubkey}
            dTag={focusedDTag}
            hostName={hostName}
            hostPicture={hostProfile?.picture}
            title={focusedTitle}
            summary={focusedActivity?.summary}
            image={focusedActivity?.image}
            isLive={focusedIsLive}
            viewers={focusedActivity?.currentParticipants}
            relayHint={focusedRelays[0]}
            onClose={() => setShareOpen(false)}
          />
        </Suspense>
      )}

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
      {scrupleScrapOpen && hostScrupleAddress && hostPubkey && (
        <Suspense fallback={null}>
          <ScrupleQrModal
            mode="scrap"
            recipientName={hostName}
            scrupleAddress={hostScrupleAddress}
            recipientPubkey={hostPubkey}
            onScrapSettled={async (info) => {
              // Optimistic receipt FIRST (see NoteCard) — the L1 payment is settled; the
              // kind:9323 publish below is best-effort and must not gate the lit ℈.
              if (focusedATag) {
                useScrapStore.getState().optimisticAddCoordinate(focusedATag, {
                  txid: info.txid,
                  vout: info.vout,
                  amountGrains: info.amountGrains,
                  pubkey: useAuthStore.getState().pubkey,
                })
              }
              const activeSigner = useAuthStore.getState().signer
              if (!activeSigner?.canSign) return
              const settingsNow = useSettingsStore.getState()
              const writeRelays = [
                ...new Set([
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
                  recipientPubkey: hostPubkey,
                  address: hostScrupleAddress,
                  txid: info.txid,
                  vout: info.vout,
                  amountGrains: info.amountGrains,
                  ...(focusedATag ? { eventCoordinate: focusedATag } : {}),
                  ...(info.memo ? { comment: info.memo } : {}),
                },
              )
              // Other NIP-53 clients only read kind:1311 live chat (they don't know our draft
              // kind:9323 receipt). When the Scrapper wrote a memo, cross-post it as a regular
              // live-chat message so everyone sees the text — best-effort, never blocks the alert.
              if (info.memo) {
                try {
                  await useLiveStore
                    .getState()
                    .sendChatMessage(
                      hostPubkey,
                      focusedDTag,
                      `℈ scrapped ${fmtGrainsK(info.amountGrains)} grains — ${info.memo}`,
                      undefined,
                      [['scrap-alert', '1']],
                    )
                } catch {
                  /* chat cross-post failed (relay/signer) — the Scrap alert still exists */
                }
              }
            }}
            onClose={() => setScrupleScrapOpen(false)}
          />
        </Suspense>
      )}
      <BlossomGalleryModal
        isOpen={blossomGalleryOpen}
        onClose={() => setBlossomGalleryOpen(false)}
        onInsertBlob={(blob) => {
          setAttachments((prev) =>
            prev.some((a) => a.url === blob.url)
              ? prev
              : [...prev, blobItemToUploadResult(blob)],
          )
          requestAnimationFrame(() => chatInputRef.current?.focus())
        }}
      />
    </div>
  )
}
