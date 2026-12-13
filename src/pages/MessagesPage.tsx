import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Check,
  CheckCheck,
  Cloud,
  Eye,
  Heart,
  ImagePlus,
  Loader2,
  Lock,
  Maximize2,
  MessageSquare,
  MessageSquarePlus,
  Minimize2,
  Plus,
  Radio,
  Search,
  Send,
  ShieldCheck,
  Smile,
  Users,
  VolumeX,
  X,
} from 'lucide-react'
import type { EmoteDef } from '../lib/emotes/catalog'
import { buildEmojiMapFromRecord, extractNip30EmojiMap } from '../lib/emotes/nip30'
import { buildEmojiMapFromText } from '../lib/nostr/customEmotes'
import { formatChatTime, formatRelativeTime } from '../lib/format'
import { parseNoteContent, withVideoPreviewFragment, type MediaAttachment } from '../lib/nostr/content'
import {
  classifyDmConversation,
  countUnreadMessages,
  formatChatDayLabel,
  groupDmConversations,
  loadChatMeta,
  parseDmPeerInput,
  saveChatMeta,
  sortChatContacts,
  type ChatMetaState,
  type DmConversation,
  type DmTrustBucket,
} from '../lib/nostr/dmView'
import { FAVORITES_LIST_DTAG } from '../lib/nostr/followSets'
import type { DecryptedDm } from '../lib/nostr/nip17'
import { makeGroupKey, parseGroupInput, type Nip29GroupMessage } from '../lib/nostr/nip29'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../lib/nostr/nsecGuard'
import { matchProfilesLocally } from '../lib/nostr/profileSearch'
import { formatBlossomHost, uploadToBlossom } from '../lib/nostr/blossom'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useGroupsStore } from '../lib/store/useGroupsStore'
import { useListsStore } from '../lib/store/useListsStore'
import { useNostrStore, type NostrProfile } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useStatusStore } from '../lib/store/useStatusStore'
import { useWotStore } from '../lib/store/useWotStore'
import { Avatar } from '../components/Avatar'
import { BlossomGalleryModal } from '../components/BlossomGalleryModal'
import { ChatQuotedNoteCard } from '../components/ChatQuotedNoteCard'
import { EmotePicker } from '../components/emotes/EmotePicker'
import { EmoteText } from '../components/emotes/EmoteText'
import { MediaLightbox } from '../components/MediaLightbox'

type ChatTab = DmTrustBucket | 'groups'

function formatPeerLabel(pubkey: string, profile?: NostrProfile): string {
  if (profile?.display_name?.trim()) return profile.display_name.trim()
  if (profile?.name?.trim()) return profile.name.trim()
  try {
    return `${nip19.npubEncode(pubkey).slice(0, 14)}…`
  } catch {
    return `${pubkey.slice(0, 12)}…`
  }
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return 'external host'
  }
}

function getLocalDayKey(tsSec: number): string {
  const d = new Date(tsSec * 1000)
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function DayDivider({ timestampSec }: { timestampSec: number }) {
  return (
    <div className="flex items-center gap-2 py-1">
      <div className="h-px flex-1 bg-fw-outline-variant" />
      <span className="px-2 py-0.5 rounded-full bg-fw-surface-1 border border-fw-outline-variant text-[10px] font-medium text-fw-muted">
        {formatChatDayLabel(timestampSec)}
      </span>
      <div className="h-px flex-1 bg-fw-outline-variant" />
    </div>
  )
}

export function extractPastedMediaFiles(dt: DataTransfer | null | undefined): File[] {
  if (!dt) return []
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
  return files.filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'))
}

interface ChatComposerProps {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  onUploadFiles: (files: FileList | File[] | null) => void
  onOpenCloud: () => void
  onToggleEmotes: () => void
  onNsecBlocked: () => void
  sending: boolean
  uploading: boolean
  placeholder: string
  sendAriaLabel: string
  expanded: boolean
  onToggleExpanded: () => void
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  emoteBtnRef: React.RefObject<HTMLButtonElement | null>
}

function ChatComposer({
  value,
  onChange,
  onSubmit,
  onUploadFiles,
  onOpenCloud,
  onToggleEmotes,
  onNsecBlocked,
  sending,
  uploading,
  placeholder,
  sendAriaLabel,
  expanded,
  onToggleExpanded,
  textareaRef,
  emoteBtnRef,
}: ChatComposerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const el = textareaRef.current
    if (!el) return
    el.style.height = 'auto'
    const maxHeight = expanded ? 360 : 240
    el.style.height = `${Math.min(el.scrollHeight, maxHeight)}px`
  }, [value, expanded, textareaRef])

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onSubmit()
      }}
      className="px-3.5 sm:px-5 pt-3 pb-5 border-t border-fw-outline-variant bg-fw-surface-0 shrink-0"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*,video/*"
        multiple
        className="hidden"
        onChange={(e) => {
          onUploadFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <div className="max-w-4xl mx-auto w-full rounded-2xl bg-fw-surface-1 border border-fw-outline-variant focus-within:border-fw-primary focus-within:ring-1 focus-within:ring-fw-primary/30 shadow-sm transition">
        <textarea
          ref={textareaRef}
          rows={expanded ? 6 : 3}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              if (!sending && !uploading && value.trim()) {
                onSubmit()
              }
            }
          }}
          onPaste={(e) => {
            const dt = e.clipboardData
            const pastedText = dt?.getData('text/plain')
            if (pastedText && containsNsecSecret(pastedText)) {
              e.preventDefault()
              onNsecBlocked()
              return
            }
            if (sending || uploading) return
            const mediaFiles = extractPastedMediaFiles(dt)
            if (mediaFiles.length > 0) {
              e.preventDefault()
              onUploadFiles(mediaFiles)
            }
          }}
          autoComplete="off"
          placeholder={placeholder}
          className={`w-full px-4 pt-3.5 pb-2.5 bg-transparent text-[15px] leading-relaxed text-fw-text placeholder:text-fw-muted focus:outline-none resize-none ${
            expanded ? 'min-h-[180px] max-h-[360px]' : 'min-h-[88px] max-h-[240px]'
          }`}
        />
        <div className="px-2.5 pb-2 pt-1.5 flex items-center justify-between gap-2 border-t border-fw-outline-variant/60">
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={sending || uploading}
              onClick={() => fileInputRef.current?.click()}
              title="Upload image or video via Blossom (EXIF stripped)"
              aria-label="Upload media"
              className="px-2 py-1.5 rounded-xl text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 disabled:opacity-40 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer shrink-0 transition"
            >
              {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <ImagePlus className="w-4 h-4" />}
              <span className="hidden sm:inline">{uploading ? 'Uploading…' : 'Media'}</span>
            </button>
            <button
              type="button"
              disabled={sending || uploading}
              onClick={onOpenCloud}
              title="Browse Blossom Cloud uploads"
              aria-label="Browse Blossom Cloud"
              className="px-2 py-1.5 rounded-xl text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 disabled:opacity-40 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer shrink-0 transition"
            >
              <Cloud className="w-4 h-4" />
              <span className="hidden sm:inline">Cloud</span>
            </button>
            <button
              ref={emoteBtnRef}
              type="button"
              disabled={sending}
              onClick={onToggleEmotes}
              title="Insert emote"
              aria-label="Insert emote"
              className="px-2 py-1.5 rounded-xl text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 disabled:opacity-40 inline-flex items-center gap-1.5 text-xs font-medium cursor-pointer shrink-0 transition"
            >
              <Smile className="w-4 h-4" />
              <span className="hidden sm:inline">Emotes</span>
            </button>
            <button
              type="button"
              aria-pressed={expanded}
              onClick={onToggleExpanded}
              title={expanded ? 'Compact composer' : 'Expand composer'}
              aria-label={expanded ? 'Compact composer' : 'Expand composer'}
              className="p-1.5 rounded-xl text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 cursor-pointer shrink-0 transition"
            >
              {expanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
          <div className="flex items-center gap-2.5">
            {value.length > 200 && (
              <span className="text-[11px] text-fw-muted tabular-nums">
                {value.length} chars
              </span>
            )}
            <span className="hidden md:inline text-[11px] text-fw-muted">
              Enter to send · Shift+Enter newline
            </span>
            <button
              type="submit"
              disabled={sending || uploading || !value.trim()}
              aria-label={sendAriaLabel}
              className="px-4 py-1.5 rounded-xl bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-45 text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
            >
              {sending ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-4 h-4" />
              )}
              <span>{sending ? 'Sending…' : 'Send'}</span>
            </button>
          </div>
        </div>
      </div>
    </form>
  )
}

function DmBubble({
  dm,
  isMine,
  dmAutoLoadMedia,
  revealedMediaUrls,
  onRevealMedia,
  onOpenLightbox,
}: {
  dm: DecryptedDm
  isMine: boolean
  dmAutoLoadMedia: boolean
  revealedMediaUrls: ReadonlySet<string>
  onRevealMedia: (url: string) => void
  onOpenLightbox: (m: MediaAttachment) => void
}) {
  const profiles = useNostrStore((s) => s.profiles)
  const dmEmojiMap = useMemo(() => buildEmojiMapFromText(dm.content), [dm.content])
  const parsed = useMemo(
    () => parseNoteContent({ content: dm.content, tags: [] }),
    [dm.content],
  )
  const mediaUrlSet = useMemo(() => new Set(parsed.media.map((m) => m.url)), [parsed.media])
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
  const hasVisibleTextSegments = useMemo(
    () =>
      parsed.segments.some((seg) => {
        if (seg.type === 'quote') return false
        if (seg.type === 'text') return seg.text.trim().length > 0
        if (seg.type === 'link') {
          const pub = sanitizePublicHttpsUrl(seg.url)
          if (pub && mediaUrlSet.has(pub)) return false
        }
        return true
      }),
    [parsed.segments, mediaUrlSet],
  )

  return (
    <div className={`flex flex-col ${isMine ? 'items-end' : 'items-start'}`}>
      <div
        className={`max-w-[85%] sm:max-w-[75%] rounded-2xl px-3.5 py-2 text-sm space-y-2 border ${
          isMine
            ? 'bg-fw-primary/20 border-fw-primary/40 text-fw-text rounded-br-sm'
            : 'bg-fw-surface-1 border-fw-outline-variant text-fw-text rounded-bl-sm'
        }`}
      >
        {hasVisibleTextSegments && (
          <div className="whitespace-pre-wrap break-words leading-relaxed">
            {parsed.segments.map((seg, idx) => {
              if (seg.type === 'text') {
                return <EmoteText key={idx} text={seg.text} emojiMap={dmEmojiMap} />
              }
              if (seg.type === 'link') {
                const pub = sanitizePublicHttpsUrl(seg.url)
                if (pub && mediaUrlSet.has(pub)) return null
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
                const p = profiles[seg.pubkey]
                const label = p?.display_name || p?.name || `${seg.bech32.slice(0, 12)}…`
                return (
                  <Link
                    key={idx}
                    to={`/p/${seg.pubkey}`}
                    className="text-fw-accent-text hover:underline font-medium"
                  >
                    @{label}
                  </Link>
                )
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

        {parsed.media.length > 0 && (
          <div className="space-y-1.5">
            {parsed.media.map((m) => {
              const safeUrl = sanitizePublicHttpsUrl(m.url)
              if (!safeUrl) return null
              const isRevealed = dmAutoLoadMedia || revealedMediaUrls.has(safeUrl)
              if (!isRevealed) {
                return (
                  <button
                    key={safeUrl}
                    type="button"
                    onClick={() => onRevealMedia(safeUrl)}
                    className="w-full px-2.5 py-2 rounded-xl bg-fw-surface-0 hover:bg-fw-surface-2 border border-fw-outline-variant text-left flex items-center gap-2 text-xs text-fw-text-secondary hover:text-fw-text transition cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5 text-fw-success-text shrink-0" />
                    <span className="truncate">
                      Show external {m.kind} ({getHostname(safeUrl)} — reveals IP)
                    </span>
                  </button>
                )
              }
              if (m.kind === 'image') {
                return (
                  <button
                    key={safeUrl}
                    type="button"
                    onClick={() => onOpenLightbox({ ...m, url: safeUrl })}
                    className="block rounded-xl overflow-hidden border border-fw-outline-variant bg-fw-surface-0 hover:border-fw-primary/60 transition cursor-pointer"
                  >
                    <img
                      src={safeUrl}
                      alt={m.alt || 'DM attachment'}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="max-h-56 max-w-full object-contain"
                    />
                  </button>
                )
              }
              if (m.kind === 'video') {
                return (
                  <video
                    key={safeUrl}
                    src={withVideoPreviewFragment(safeUrl)}
                    controls
                    playsInline
                    preload="metadata"
                    className="max-h-56 max-w-full rounded-xl border border-fw-outline-variant bg-black"
                  />
                )
              }
              return (
                <audio
                  key={safeUrl}
                  src={safeUrl}
                  controls
                  preload="none"
                  className="w-full h-8"
                />
              )
            })}
          </div>
        )}

        {parsed.youtube.length > 0 && (
          <div className="space-y-1">
            {parsed.youtube.map((yt) => (
              <a
                key={yt.videoId}
                href={yt.url}
                target="_blank"
                rel="noopener noreferrer"
                className="block text-xs text-fw-accent-text hover:underline break-all"
              >
                {yt.url}
              </a>
            ))}
          </div>
        )}

        {quoteSegments.length > 0 && (
          <div className="space-y-1.5">
            {quoteSegments.map((q) => (
              <ChatQuotedNoteCard
                key={q.eventId}
                eventId={q.eventId}
                bech32={q.bech32}
                allowAutoMedia={dmAutoLoadMedia}
                revealedMediaUrls={revealedMediaUrls}
                onRevealMedia={onRevealMedia}
                onOpenLightbox={onOpenLightbox}
              />
            ))}
          </div>
        )}

        <div className="flex items-center justify-end gap-1.5 text-[10px] text-fw-muted">
          <span title={new Date(dm.createdAt * 1000).toLocaleString()}>
            {formatChatTime(dm.createdAt)}
          </span>
        </div>
      </div>
    </div>
  )
}

function GroupBubble({
  msg,
  isMine,
  profile,
}: {
  msg: Nip29GroupMessage
  isMine: boolean
  profile?: NostrProfile
}) {
  const emojiMap = useMemo(() => extractNip30EmojiMap(msg.tags), [msg.tags])
  const senderLabel = formatPeerLabel(msg.pubkey, profile)
  return (
    <div className={`flex items-start gap-2 ${isMine ? 'flex-row-reverse' : ''}`}>
      <Link to={`/p/${msg.pubkey}`} className="shrink-0 mt-0.5">
        <Avatar src={profile?.picture} pubkey={msg.pubkey} name={senderLabel} size="sm" />
      </Link>
      <div
        className={`max-w-[82%] sm:max-w-[74%] rounded-2xl px-3.5 py-2 text-sm space-y-1 border ${
          isMine
            ? 'bg-fw-primary/20 border-fw-primary/40 text-fw-text rounded-br-sm'
            : 'bg-fw-surface-1 border-fw-outline-variant text-fw-text rounded-bl-sm'
        }`}
      >
        <div className="flex items-center justify-between gap-2 text-[11px]">
          <Link
            to={`/p/${msg.pubkey}`}
            className="font-semibold text-fw-accent-text hover:underline truncate"
          >
            {senderLabel}
          </Link>
          <span className="text-[10px] text-fw-muted shrink-0">
            {formatChatTime(msg.createdAt)}
          </span>
        </div>
        <div className="whitespace-pre-wrap break-words leading-relaxed">
          <EmoteText text={msg.content} emojiMap={emojiMap} />
        </div>
      </div>
    </div>
  )
}

export function MessagesPage() {
  const { peerPubkey: rawPeer } = useParams<{ peerPubkey?: string }>()
  const navigate = useNavigate()
  const pubkey = useAuthStore((s) => s.pubkey)
  const signer = useAuthStore((s) => s.signer)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)

  const dms = useNostrStore((s) => s.dms)
  const events = useNostrStore((s) => s.events)
  const profiles = useNostrStore((s) => s.profiles)
  const follows = useNostrStore((s) => s.follows)
  const statuses = useStatusStore((s) => s.statuses)
  const userDmRelays = useNostrStore((s) => s.userDmRelays)
  const subscribeDms = useNostrStore((s) => s.subscribeDms)
  const sendDm = useNostrStore((s) => s.sendDm)
  const publishDmRelayList = useNostrStore((s) => s.publishDmRelayList)
  const blockPubkey = useNostrStore((s) => s.blockPubkey)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)

  const lists = useListsStore((s) => s.lists)
  const wotEntries = useWotStore((s) => s.entries)
  const wotMuteCounts = useWotStore((s) => s.muteCounts)

  const groups = useGroupsStore((s) => s.groups)
  const groupMetadataByKey = useGroupsStore((s) => s.metadataByKey)
  const groupMessagesByKey = useGroupsStore((s) => s.messagesByKey)
  const groupConnectionByKey = useGroupsStore((s) => s.connectionByKey)
  const groupsLoading = useGroupsStore((s) => s.loading)
  const groupSending = useGroupsStore((s) => s.sending)
  const fetchSubscribedGroups = useGroupsStore((s) => s.fetchSubscribedGroups)
  const subscribeGroupChat = useGroupsStore((s) => s.subscribeGroupChat)
  const sendGroupMessage = useGroupsStore((s) => s.sendGroupMessage)
  const addGroup = useGroupsStore((s) => s.addGroup)
  const removeGroup = useGroupsStore((s) => s.removeGroup)

  const dmAutoLoadMedia = useSettingsStore((s) => s.dmAutoLoadMedia)
  const blossomServers = useSettingsStore((s) => s.blossomServers)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const mutePubkey = useSettingsStore((s) => s.mutePubkey)
  const wotMinVouches = useSettingsStore((s) => s.wotMinVouches)
  const wotCollectiveMuteDownrank = useSettingsStore((s) => s.wotCollectiveMuteDownrank)
  const wotCollectiveMuteThreshold = useSettingsStore((s) => s.wotCollectiveMuteThreshold)

  const activePeer = useMemo(
    () => (rawPeer ? parseDmPeerInput(rawPeer) : null),
    [rawPeer],
  )

  const [activeTab, setActiveTab] = useState<ChatTab>('inbox')
  const [activeGroupKey, setActiveGroupKey] = useState<string | null>(null)
  const [listFilterQuery, setListFilterQuery] = useState('')
  const [newChatOpen, setNewChatOpen] = useState(false)
  const [peerQuery, setPeerQuery] = useState('')
  const [joinGroupOpen, setJoinGroupOpen] = useState(false)
  const [groupInput, setGroupInput] = useState('')
  const [groupError, setGroupError] = useState<string | null>(null)
  const [groupRetryNonce, setGroupRetryNonce] = useState(0)
  const [groupDraft, setGroupDraft] = useState('')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [mediaUploading, setMediaUploading] = useState(false)
  const [publishingDmRelays, setPublishingDmRelays] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [blossomGalleryOpen, setBlossomGalleryOpen] = useState(false)
  const [emotePickerOpen, setEmotePickerOpen] = useState(false)
  const [composerExpanded, setComposerExpanded] = useState(false)
  const [contactsFilter, setContactsFilter] = useState('')
  const [revealedMediaUrls, setRevealedMediaUrls] = useState<Set<string>>(() => new Set())
  const [lightboxMedia, setLightboxMedia] = useState<MediaAttachment | null>(null)
  const [chatMeta, setChatMeta] = useState<ChatMetaState>(() =>
    pubkey ? loadChatMeta(pubkey) : { lastReadByPeer: {}, acceptedPeers: [] },
  )

  const threadBottomRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const emoteBtnRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    setDraft('')
    setGroupDraft('')
    setActiveGroupKey(null)
    setSendError(null)
    setGroupError(null)
    setRevealedMediaUrls(new Set())
    if (pubkey) {
      setChatMeta(loadChatMeta(pubkey))
      void fetchSubscribedGroups(pubkey)
    } else {
      setChatMeta({ lastReadByPeer: {}, acceptedPeers: [] })
    }
  }, [pubkey, fetchSubscribedGroups])

  useEffect(() => {
    if (!signer?.canEncrypt) return
    return subscribeDms()
  }, [signer, subscribeDms])

  useEffect(() => {
    if (!activePeer || profiles[activePeer]) return
    void fetchProfiles([activePeer])
  }, [activePeer, profiles, fetchProfiles])

  useEffect(() => {
    if (activePeer) {
      setActiveGroupKey(null)
    }
  }, [activePeer])

  const activeGroup = useMemo(
    () =>
      activeGroupKey
        ? groups.find((g) => makeGroupKey(g.relay, g.id) === activeGroupKey) ?? null
        : null,
    [groups, activeGroupKey],
  )
  const activeGroupConn = activeGroup
    ? groupConnectionByKey[makeGroupKey(activeGroup.relay, activeGroup.id)]
    : undefined

  useEffect(() => {
    if (!activeGroup) return
    return subscribeGroupChat(activeGroup)
  }, [activeGroup, subscribeGroupChat, groupRetryNonce])

  const mutedSet = useMemo(
    () => new Set([...mutedPubkeys, ...privateMutedPubkeys].map((p) => p.toLowerCase())),
    [mutedPubkeys, privateMutedPubkeys],
  )
  const followSet = useMemo(() => new Set(follows.map((f) => f.toLowerCase())), [follows])
  const favoritesSet = useMemo(
    () => new Set((lists[FAVORITES_LIST_DTAG]?.members ?? []).map((f) => f.toLowerCase())),
    [lists],
  )
  const acceptedSet = useMemo(() => new Set(chatMeta.acceptedPeers), [chatMeta.acceptedPeers])

  const conversations = useMemo(
    () => groupDmConversations(dms, mutedSet),
    [dms, mutedSet],
  )

  const bucketed = useMemo(() => {
    const out: Record<DmTrustBucket, Array<{ conv: DmConversation; unread: number }>> = {
      inbox: [],
      wot: [],
      requests: [],
    }
    const unreadByBucket: Record<DmTrustBucket, number> = {
      inbox: 0,
      wot: 0,
      requests: 0,
    }
    if (!pubkey) return { byBucket: out, unreadByBucket }

    for (const conv of conversations) {
      const bucket = classifyDmConversation({
        conv,
        myPubkey: pubkey,
        favoritesSet,
        followsSet: followSet,
        acceptedPeers: acceptedSet,
        wotEntries,
        wotMinVouches,
        muteCounts: wotMuteCounts,
        collectiveMuteDownrank: wotCollectiveMuteDownrank,
        collectiveMuteThreshold: wotCollectiveMuteThreshold,
      })
      const unread = countUnreadMessages(
        conv,
        pubkey,
        chatMeta.lastReadByPeer[conv.peerPubkey] ?? 0,
      )
      out[bucket].push({ conv, unread })
      unreadByBucket[bucket] += unread
    }
    return { byBucket: out, unreadByBucket }
  }, [
    pubkey,
    conversations,
    favoritesSet,
    followSet,
    acceptedSet,
    wotEntries,
    wotMinVouches,
    wotMuteCounts,
    wotCollectiveMuteDownrank,
    wotCollectiveMuteThreshold,
    chatMeta.lastReadByPeer,
  ])

  const totalUnreadCount =
    bucketed.unreadByBucket.inbox +
    bucketed.unreadByBucket.wot +
    bucketed.unreadByBucket.requests

  const lastContactByPeer = useMemo(() => {
    const map: Record<string, number> = {}
    for (const conv of conversations) {
      if (conv.latestAt > (map[conv.peerPubkey] ?? 0)) {
        map[conv.peerPubkey] = conv.latestAt
      }
    }
    return map
  }, [conversations])

  const lastActiveByPubkey = useMemo(() => {
    const map: Record<string, number> = {}
    for (const ev of Object.values(events)) {
      const pk = ev.pubkey.toLowerCase()
      if (Number.isFinite(ev.created_at) && ev.created_at > (map[pk] ?? 0)) {
        map[pk] = ev.created_at
      }
    }
    for (const [rawPk, entry] of Object.entries(statuses)) {
      const pk = rawPk.toLowerCase()
      const ts = Math.max(entry?.general?.createdAt ?? 0, entry?.music?.createdAt ?? 0)
      if (Number.isFinite(ts) && ts > (map[pk] ?? 0)) {
        map[pk] = ts
      }
    }
    for (const [rawPk, prof] of Object.entries(profiles)) {
      const pk = rawPk.toLowerCase()
      const ts = prof?.updatedAt ?? 0
      if (Number.isFinite(ts) && ts > 0 && ts > (map[pk] ?? 0)) {
        map[pk] = ts
      }
    }
    return map
  }, [events, statuses, profiles])

  const sortedContacts = useMemo(() => {
    const combined = sortChatContacts({
      myPubkey: pubkey,
      favoritePubkeys: lists[FAVORITES_LIST_DTAG]?.members ?? [],
      followPubkeys: follows,
      mutedSet,
      lastContactByPeer,
      lastActiveByPubkey,
      profiles,
    })
    const needle = contactsFilter.trim().toLowerCase()
    if (!needle) return combined
    return combined.filter((c) => {
      const p = profiles[c.pubkey]
      const label = (p?.display_name || p?.name || '').toLowerCase()
      const nip05 = (p?.nip05 || '').toLowerCase()
      return label.includes(needle) || nip05.includes(needle) || c.pubkey.includes(needle)
    })
  }, [pubkey, lists, follows, mutedSet, lastContactByPeer, lastActiveByPubkey, profiles, contactsFilter])

  useEffect(() => {
    if (!pubkey) return
    const missing = sortedContacts
      .slice(0, 40)
      .map((c) => c.pubkey)
      .filter((pk) => !profiles[pk])
    if (missing.length > 0) {
      void fetchProfiles(missing)
    }
  }, [pubkey, sortedContacts, profiles, fetchProfiles])

  const activeConversation = useMemo(
    () =>
      activePeer
        ? conversations.find((c) => c.peerPubkey === activePeer) ?? null
        : null,
    [conversations, activePeer],
  )

  const activeMessages = activeConversation?.messages ?? []
  const activeGroupMessages = activeGroupKey ? groupMessagesByKey[activeGroupKey] ?? [] : []

  const activePeerBucket = useMemo<DmTrustBucket | null>(() => {
    if (!activePeer || !pubkey) return null
    if (activeConversation) {
      return classifyDmConversation({
        conv: activeConversation,
        myPubkey: pubkey,
        favoritesSet,
        followsSet: followSet,
        acceptedPeers: acceptedSet,
        wotEntries,
        wotMinVouches,
        muteCounts: wotMuteCounts,
        collectiveMuteDownrank: wotCollectiveMuteDownrank,
        collectiveMuteThreshold: wotCollectiveMuteThreshold,
      })
    }
    if (favoritesSet.has(activePeer) || followSet.has(activePeer) || acceptedSet.has(activePeer)) {
      return 'inbox'
    }
    return null
  }, [
    activePeer,
    pubkey,
    activeConversation,
    favoritesSet,
    followSet,
    acceptedSet,
    wotEntries,
    wotMinVouches,
    wotMuteCounts,
    wotCollectiveMuteDownrank,
    wotCollectiveMuteThreshold,
  ])

  // Mark active DM thread read when viewing or receiving new messages
  useEffect(() => {
    if (!pubkey || !activePeer || !activeConversation) return
    const latestAt = Math.max(activeConversation.latestAt, Math.floor(Date.now() / 1000))
    const prevRead = chatMeta.lastReadByPeer[activePeer] ?? 0
    if (prevRead >= activeConversation.latestAt) return
    const nextMeta: ChatMetaState = {
      ...chatMeta,
      lastReadByPeer: {
        ...chatMeta.lastReadByPeer,
        [activePeer]: latestAt,
      },
    }
    setChatMeta(nextMeta)
    saveChatMeta(pubkey, nextMeta)
  }, [pubkey, activePeer, activeConversation, chatMeta])

  useEffect(() => {
    threadBottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [activePeer, activeGroupKey, activeMessages.length, activeGroupMessages.length])

  useEffect(() => {
    setSendError(null)
    setEmotePickerOpen(false)
    if (activePeer || activeGroupKey) {
      setNewChatOpen(false)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [activePeer, activeGroupKey])

  const directParsedPeer = useMemo(() => parseDmPeerInput(peerQuery), [peerQuery])

  const pickerCandidates = useMemo(() => {
    if (!newChatOpen) return []
    const q = peerQuery.trim()
    if (!q) {
      return follows
        .slice(0, 12)
        .map((pk) => pk.toLowerCase())
        .filter((pk) => !mutedSet.has(pk))
        .map((pk) => ({
          pubkey: pk,
          name: profiles[pk]?.name,
          display_name: profiles[pk]?.display_name,
          picture: profiles[pk]?.picture,
          nip05: profiles[pk]?.nip05,
        }))
    }
    const localHits = matchProfilesLocally(q, profiles)
      .filter((hit) => !mutedSet.has(hit.pubkey.toLowerCase()))
      .sort((a, b) => {
        const fa = followSet.has(a.pubkey) ? 1 : 0
        const fb = followSet.has(b.pubkey) ? 1 : 0
        return fb - fa
      })
    if (directParsedPeer && !localHits.some((h) => h.pubkey === directParsedPeer)) {
      const p = profiles[directParsedPeer]
      return [
        {
          pubkey: directParsedPeer,
          name: p?.name,
          display_name: p?.display_name,
          picture: p?.picture,
          nip05: p?.nip05,
        },
        ...localHits,
      ]
    }
    return localHits.slice(0, 12)
  }, [newChatOpen, peerQuery, follows, profiles, mutedSet, followSet, directParsedPeer])

  const filteredConvs = useMemo(() => {
    if (activeTab === 'groups') return []
    const list = bucketed.byBucket[activeTab]
    const needle = listFilterQuery.trim().toLowerCase()
    if (!needle) return list
    return list.filter(({ conv }) => {
      const label = formatPeerLabel(conv.peerPubkey, profiles[conv.peerPubkey]).toLowerCase()
      return (
        label.includes(needle) ||
        conv.peerPubkey.includes(needle) ||
        conv.lastMessage.content.toLowerCase().includes(needle)
      )
    })
  }, [activeTab, bucketed.byBucket, listFilterQuery, profiles])

  const filteredGroups = useMemo(() => {
    const needle = listFilterQuery.trim().toLowerCase()
    if (!needle) return groups
    return groups.filter((g) => {
      const key = makeGroupKey(g.relay, g.id)
      const meta = groupMetadataByKey[key]
      const title = (meta?.name || g.name || g.id).toLowerCase()
      return title.includes(needle) || g.relay.toLowerCase().includes(needle) || g.id.toLowerCase().includes(needle)
    })
  }, [groups, groupMetadataByKey, listFilterQuery])

  if (!pubkey) {
    return (
      <div className="p-10 text-center space-y-3">
        <Lock className="w-8 h-8 mx-auto text-fw-accent-text" />
        <h1 className="text-lg font-bold">Encrypted Chat (NIP-17 &amp; NIP-29)</h1>
        <p className="text-sm text-fw-muted max-w-sm mx-auto">
          End-to-end encrypted NIP-44 messages wrapped with NIP-59 metadata protection, plus NIP-29 relay groups.
        </p>
        <button
          type="button"
          onClick={openAuthModal}
          className="px-4 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-sm font-semibold text-fw-on-primary cursor-pointer"
        >
          Sign in
        </button>
      </div>
    )
  }

  if (!signer?.canEncrypt && activeTab !== 'groups') {
    return (
      <div className="p-10 text-center space-y-3">
        <Lock className="w-8 h-8 mx-auto text-fw-warning-text" />
        <h1 className="text-lg font-bold">NIP-44 Encryption Required</h1>
        <p className="text-sm text-fw-muted max-w-md mx-auto">
          Your current session cannot encrypt or decrypt NIP-17 DMs. Sign in with a NIP-07
          extension that supports NIP-44, a NIP-46 bunker, or a local key.
        </p>
        <button
          type="button"
          onClick={() => setActiveTab('groups')}
          className="px-4 py-2 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-semibold text-fw-text cursor-pointer"
        >
          Open NIP-29 Groups
        </button>
      </div>
    )
  }

  const activeProfile = activePeer ? profiles[activePeer] : undefined
  const activePeerName = activePeer ? formatPeerLabel(activePeer, activeProfile) : ''
  const isThreadSelected = Boolean(activePeer || activeGroup)

  const handleSend = async () => {
    if (!activePeer || sending) return
    const clean = draft.trim()
    if (!clean) return
    if (containsNsecSecret(clean)) {
      setSendError(NSEC_BLOCK_MESSAGE)
      return
    }
    setSendError(null)
    setSending(true)
    try {
      await sendDm(activePeer, clean)
      setDraft('')
      requestAnimationFrame(() => inputRef.current?.focus())
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Failed to send encrypted message')
    } finally {
      setSending(false)
    }
  }

  const handleSendGroup = async () => {
    if (!activeGroup || groupSending) return
    const clean = groupDraft.trim()
    if (!clean) return
    if (containsNsecSecret(clean)) {
      setSendError(NSEC_BLOCK_MESSAGE)
      return
    }
    setSendError(null)
    try {
      await sendGroupMessage(activeGroup, clean)
      setGroupDraft('')
      requestAnimationFrame(() => inputRef.current?.focus())
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Failed to send group message')
    }
  }

  const handleMarkAllRead = () => {
    if (!pubkey || conversations.length === 0) return
    const nowSec = Math.floor(Date.now() / 1000)
    const nextRead: Record<string, number> = { ...chatMeta.lastReadByPeer }
    for (const conv of conversations) {
      nextRead[conv.peerPubkey] = Math.max(nextRead[conv.peerPubkey] ?? 0, conv.latestAt, nowSec)
    }
    const nextMeta: ChatMetaState = {
      ...chatMeta,
      lastReadByPeer: nextRead,
    }
    setChatMeta(nextMeta)
    saveChatMeta(pubkey, nextMeta)
    useNostrStore.getState().setToast('Marked all conversations read')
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
      useNostrStore.getState().setToast('Pick an image or video to upload via Blossom')
      return
    }
    setSendError(null)
    setMediaUploading(true)
    try {
      for (const file of list.slice(0, 3)) {
        const res = await uploadToBlossom(
          file,
          file.type || 'application/octet-stream',
          signer,
          blossomServers,
          fetch,
        )
        if (activeGroup) {
          setGroupDraft((prev) => (prev.trim() ? `${prev.trim()} ${res.url}` : res.url))
        } else {
          setDraft((prev) => (prev.trim() ? `${prev.trim()} ${res.url}` : res.url))
        }
        useNostrStore.getState().setToast(`Uploaded to ${formatBlossomHost(res.server)}`)
      }
      requestAnimationFrame(() => inputRef.current?.focus())
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Blossom upload failed'
      setSendError(msg)
      useNostrStore.getState().setToast(msg)
    } finally {
      setMediaUploading(false)
    }
  }

  const handleAcceptPeer = (peer: string) => {
    if (!pubkey) return
    const cleanPeer = peer.toLowerCase()
    if (acceptedSet.has(cleanPeer)) return
    const nextMeta: ChatMetaState = {
      ...chatMeta,
      acceptedPeers: [...chatMeta.acceptedPeers, cleanPeer],
    }
    setChatMeta(nextMeta)
    saveChatMeta(pubkey, nextMeta)
    useNostrStore.getState().setToast(`Accepted ${activePeerName} into Inbox`)
  }

  const handleInsertEmote = (em: EmoteDef) => {
    const token = em.kind === 'unicode' ? em.unicode : `:${em.shortcode}:`
    if (activeGroup) {
      setGroupDraft((prev) => (prev ? `${prev}${prev.endsWith(' ') ? '' : ' '}${token} ` : `${token} `))
    } else {
      setDraft((prev) => (prev ? `${prev}${prev.endsWith(' ') ? '' : ' '}${token} ` : `${token} `))
    }
    setEmotePickerOpen(false)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  return (
    <div className="h-[calc(100dvh-52px-5rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] md:h-dvh flex overflow-hidden">
      {/* Left pane: Trust Inbox / WoT / Requests / Groups */}
      <section
        className={`${
          isThreadSelected ? 'hidden md:flex' : 'flex'
        } flex-col w-full md:w-72 lg:w-80 shrink-0 border-r border-fw-outline-variant bg-fw-surface-0 min-h-0`}
      >
        <div className="px-4 py-3 border-b border-fw-outline-variant flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="font-bold text-base truncate">Chat</h1>
            <span
              className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-semibold text-fw-success-text inline-flex items-center gap-1 shrink-0"
              title="NIP-17 NIP-44 gift-wrapped direct messages with strict seal verification"
            >
              <ShieldCheck className="w-3 h-3" />
              NIP-17
            </span>
          </div>
          {activeTab === 'groups' ? (
            <button
              type="button"
              onClick={() => {
                setJoinGroupOpen((o) => !o)
                setGroupError(null)
              }}
              className={`px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer ${
                joinGroupOpen
                  ? 'bg-fw-primary/20 border-fw-primary text-fw-accent-text'
                  : 'bg-fw-surface-1 hover:bg-fw-surface-2 border-fw-outline-variant text-fw-text'
              }`}
            >
              {joinGroupOpen ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
              <span>{joinGroupOpen ? 'Close' : 'Join'}</span>
            </button>
          ) : (
            <div className="flex items-center gap-1.5 shrink-0">
              <Link
                to="/settings?section=relays"
                title="Manage DM inbox relays (kind: 10050)"
                aria-label="Manage DM inbox relays"
                className="px-2 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-[11px] font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1 transition"
              >
                <Radio className="w-3.5 h-3.5 text-fw-accent-text" />
                {userDmRelays.length > 0 && (
                  <span className="tabular-nums">{userDmRelays.length}</span>
                )}
              </Link>
              {totalUnreadCount > 0 && (
                <button
                  type="button"
                  onClick={handleMarkAllRead}
                  title="Mark all conversations read"
                  aria-label="Mark all conversations read"
                  className="px-2 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-[11px] font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1 transition cursor-pointer"
                >
                  <CheckCheck className="w-3.5 h-3.5 text-fw-success-text" />
                  <span>Mark read</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setNewChatOpen((o) => !o)
                  setPeerQuery('')
                }}
                className={`px-2.5 py-1 rounded-lg border text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer ${
                  newChatOpen
                    ? 'bg-fw-primary/20 border-fw-primary text-fw-accent-text'
                    : 'bg-fw-surface-1 hover:bg-fw-surface-2 border-fw-outline-variant text-fw-text'
                }`}
              >
                {newChatOpen ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                <span>{newChatOpen ? 'Close' : 'New'}</span>
              </button>
            </div>
          )}
        </div>

        {/* 4 Tabs: Inbox | WoT | Requests | Groups */}
        <div
          role="tablist"
          aria-label="Chat categories"
          className="px-2 py-1.5 border-b border-fw-outline-variant bg-fw-surface-1 grid grid-cols-4 gap-1 shrink-0 text-[11px]"
        >
          {(
            [
              {
                id: 'inbox',
                label: 'Inbox',
                count: bucketed.unreadByBucket.inbox,
              },
              {
                id: 'wot',
                label: 'WoT',
                count: bucketed.unreadByBucket.wot || bucketed.byBucket.wot.length,
              },
              {
                id: 'requests',
                label: 'Requests',
                count: bucketed.byBucket.requests.length,
              },
              {
                id: 'groups',
                label: 'Groups',
                count: groups.length,
              },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeTab === t.id}
              onClick={() => {
                setActiveTab(t.id)
                if (t.id !== 'groups') {
                  setJoinGroupOpen(false)
                }
              }}
              className={`px-1.5 py-1.5 rounded-lg font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                activeTab === t.id
                  ? 'bg-fw-primary text-fw-on-primary'
                  : 'text-fw-muted hover:text-fw-text hover:bg-fw-surface-2'
              }`}
            >
              <span className="truncate">{t.label}</span>
              {t.count > 0 && (
                <span
                  className={`px-1 rounded-full text-[9px] tabular-nums ${
                    activeTab === t.id
                      ? 'bg-black/20 text-fw-on-primary'
                      : 'bg-fw-surface-3 text-fw-text-secondary'
                  }`}
                >
                  {t.count > 99 ? '99+' : t.count}
                </span>
              )}
            </button>
          ))}
        </div>

        {/* Search conversations / groups */}
        <div className="px-2.5 py-2 border-b border-fw-outline-variant shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-fw-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={listFilterQuery}
              onChange={(e) => setListFilterQuery(e.target.value)}
              placeholder={activeTab === 'groups' ? 'Search groups…' : 'Search conversations…'}
              className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant focus:border-fw-primary text-xs text-fw-text focus:outline-none"
            />
            {listFilterQuery && (
              <button
                type="button"
                onClick={() => setListFilterQuery('')}
                aria-label="Clear search"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-fw-muted hover:text-fw-text cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>

        {/* NIP-17 kind:10050 warning banner */}
        {activeTab !== 'groups' && userDmRelays.length === 0 && (
          <div className="px-3 py-2 border-b border-fw-outline-variant bg-amber-500/10 text-[11px] text-fw-warning-text flex items-center justify-between gap-2 shrink-0">
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">No DM relays (kind: 10050) set</span>
            </span>
            <button
              type="button"
              disabled={publishingDmRelays}
              onClick={async () => {
                setPublishingDmRelays(true)
                try {
                  const res = await publishDmRelayList()
                  useNostrStore
                    .getState()
                    .setToast(`Published DM relays (${res.okCount}/${res.totalRelays} relays)`)
                } catch (err) {
                  useNostrStore
                    .getState()
                    .setToast(err instanceof Error ? err.message : 'Failed to publish DM relays')
                } finally {
                  setPublishingDmRelays(false)
                }
              }}
              className="px-2 py-1 rounded-md bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/40 font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50 shrink-0"
            >
              {publishingDmRelays ? 'Publishing…' : 'Publish DM Relays'}
            </button>
          </div>
        )}

        {newChatOpen && activeTab !== 'groups' && (
          <div className="border-b border-fw-outline-variant bg-fw-surface-1 p-2.5 space-y-2 shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-fw-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={peerQuery}
                onChange={(e) => setPeerQuery(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="Search follow or paste npub / hex…"
                className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-primary text-xs text-fw-text focus:outline-none"
                autoFocus
              />
            </div>
            <div className="max-h-56 overflow-y-auto divide-y divide-fw-outline-variant rounded-lg border border-fw-outline-variant bg-fw-surface-0">
              {pickerCandidates.length === 0 ? (
                <div className="p-3 text-[11px] text-fw-muted text-center">
                  Paste a valid <span className="font-mono">npub1…</span>,{' '}
                  <span className="font-mono">nprofile1…</span>, or 64-hex pubkey to start a chat.
                </div>
              ) : (
                pickerCandidates.map((hit) => {
                  const label = hit.display_name || hit.name || `${hit.pubkey.slice(0, 12)}…`
                  return (
                    <button
                      key={hit.pubkey}
                      type="button"
                      onClick={() => {
                        setNewChatOpen(false)
                        setPeerQuery('')
                        setActiveGroupKey(null)
                        navigate(`/chat/${hit.pubkey}`)
                      }}
                      className="w-full px-2.5 py-2 flex items-center gap-2 hover:bg-fw-surface-2/60 text-left transition cursor-pointer"
                    >
                      <Avatar
                        src={hit.picture}
                        pubkey={hit.pubkey}
                        name={label}
                        size="sm"
                        disableHoverPreview
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-medium text-fw-text truncate">{label}</div>
                        {hit.nip05 && (
                          <div className="text-[10px] text-fw-muted truncate">
                            {hit.nip05.replace(/^_@/, '')}
                          </div>
                        )}
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </div>
        )}

        {joinGroupOpen && activeTab === 'groups' && (
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              setGroupError(null)
              const parsed = parseGroupInput(groupInput)
              if (!parsed) {
                setGroupError("Use relay'groupId (e.g. wss://relay.example.com'mygroup)")
                return
              }
              try {
                await addGroup(parsed)
                const key = makeGroupKey(parsed.relay, parsed.id)
                setGroupInput('')
                setJoinGroupOpen(false)
                navigate('/chat')
                setActiveGroupKey(key)
              } catch (err) {
                setGroupError(err instanceof Error ? err.message : 'Failed to join group')
              }
            }}
            className="border-b border-fw-outline-variant bg-fw-surface-1 p-2.5 space-y-2 shrink-0 text-xs"
          >
            <input
              type="text"
              value={groupInput}
              onChange={(e) => setGroupInput(e.target.value)}
              placeholder="wss://relay.example.com'group-id"
              aria-label="NIP-29 group address"
              className="w-full px-2.5 py-1.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-primary text-xs text-fw-text font-mono focus:outline-none"
              autoFocus
            />
            {groupError && <div className="text-[11px] text-fw-error-text">{groupError}</div>}
            <div className="flex justify-end">
              <button
                type="submit"
                className="px-3 py-1 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer"
              >
                Add Group
              </button>
            </div>
          </form>
        )}

        <div className="flex-1 overflow-y-auto divide-y divide-fw-outline-variant min-h-0">
          {activeTab === 'groups' ? (
            groupsLoading && groups.length === 0 ? (
              <div className="p-8 text-center text-xs text-fw-muted flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin text-fw-accent-text" />
                Loading NIP-29 groups…
              </div>
            ) : filteredGroups.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <Users className="w-7 h-7 mx-auto text-fw-muted" />
                <p className="text-xs text-fw-muted">No NIP-29 groups added yet.</p>
                <button
                  type="button"
                  onClick={() => setJoinGroupOpen(true)}
                  className="px-3 py-1.5 rounded-lg bg-fw-primary/15 hover:bg-fw-primary/25 border border-fw-primary/40 text-xs font-semibold text-fw-accent-text cursor-pointer"
                >
                  Join a NIP-29 group
                </button>
              </div>
            ) : (
              filteredGroups.map((g) => {
                const key = makeGroupKey(g.relay, g.id)
                const meta = groupMetadataByKey[key]
                const title = meta?.name || g.name || g.id
                const isSelected = activeGroupKey === key && !activePeer
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      navigate('/chat')
                      setActiveGroupKey(key)
                    }}
                    className={`w-full px-3.5 py-3 flex items-center gap-2.5 text-left transition cursor-pointer ${
                      isSelected
                        ? 'bg-fw-primary/12 border-l-2 border-l-fw-primary'
                        : 'hover:bg-fw-surface-2/60'
                    }`}
                  >
                    {meta?.picture ? (
                      <img
                        src={meta.picture}
                        alt={title}
                        className="w-10 h-10 rounded-full object-cover border border-fw-outline-variant shrink-0"
                      />
                    ) : (
                      <div className="w-10 h-10 rounded-full bg-fw-surface-2 border border-fw-outline-variant flex items-center justify-center shrink-0">
                        <Users className="w-4 h-4 text-fw-accent-text" />
                      </div>
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-fw-text truncate">{title}</span>
                        {meta?.isPrivate && (
                          <Lock className="w-3 h-3 text-fw-warning-text shrink-0" />
                        )}
                      </div>
                      <p className="text-[11px] text-fw-muted truncate mt-0.5">
                        {getHostname(g.relay)} · #{g.id}
                      </p>
                    </div>
                  </button>
                )
              })
            )
          ) : filteredConvs.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <MessageSquare className="w-7 h-7 mx-auto text-fw-muted" />
              <p className="text-xs text-fw-muted">
                {activeTab === 'inbox'
                  ? 'No conversations in Inbox yet.'
                  : activeTab === 'wot'
                    ? 'No WoT chats.'
                    : 'No pending chat requests.'}
              </p>
              {activeTab === 'inbox' && (
                <button
                  type="button"
                  onClick={() => setNewChatOpen(true)}
                  className="px-3 py-1.5 rounded-lg bg-fw-primary/15 hover:bg-fw-primary/25 border border-fw-primary/40 text-xs font-semibold text-fw-accent-text cursor-pointer"
                >
                  Start a conversation
                </button>
              )}
            </div>
          ) : (
            filteredConvs.map(({ conv, unread }) => {
              const peerProfile = profiles[conv.peerPubkey]
              const peerName = formatPeerLabel(conv.peerPubkey, peerProfile)
              const isSelected = activePeer === conv.peerPubkey
              const prefix =
                conv.lastMessage.senderPubkey === pubkey.toLowerCase() ? 'You: ' : ''
              return (
                <button
                  key={conv.peerPubkey}
                  type="button"
                  onClick={() => {
                    setActiveGroupKey(null)
                    navigate(`/chat/${conv.peerPubkey}`)
                  }}
                  className={`w-full px-3.5 py-3 flex items-center gap-2.5 text-left transition cursor-pointer ${
                    isSelected
                      ? 'bg-fw-primary/12 border-l-2 border-l-fw-primary'
                      : 'hover:bg-fw-surface-2/60'
                  }`}
                >
                  <Avatar
                    src={peerProfile?.picture}
                    pubkey={conv.peerPubkey}
                    name={peerName}
                    size="md"
                    disableHoverPreview
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-semibold text-fw-text truncate">
                        <EmoteText
                          text={peerName}
                          emojiMap={buildEmojiMapFromRecord(peerProfile?.emojis)}
                        />
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {unread > 0 && (
                          <span className="px-1.5 py-0.5 rounded-full bg-fw-primary text-fw-on-primary text-[10px] font-bold tabular-nums">
                            {unread}
                          </span>
                        )}
                        <span className="text-[10px] text-fw-muted">
                          {formatRelativeTime(conv.latestAt, { underMinuteLabel: 'now' })}
                        </span>
                      </div>
                    </div>
                    <p className="text-xs text-fw-muted truncate mt-0.5">
                      {prefix}
                      {conv.lastMessage.content}
                    </p>
                  </div>
                </button>
              )
            })
          )}
        </div>
      </section>

      {/* Right pane: active DM thread or NIP-29 group chat */}
      <section
        className={`${
          isThreadSelected ? 'flex' : 'hidden md:flex'
        } flex-col flex-1 min-w-0 bg-fw-surface-0 min-h-0`}
      >
        {activeGroup ? (
          <>
            {(() => {
              const gKey = makeGroupKey(activeGroup.relay, activeGroup.id)
              const meta = groupMetadataByKey[gKey]
              const title = meta?.name || activeGroup.name || activeGroup.id
              return (
                <header className="px-3.5 py-2.5 border-b border-fw-outline-variant flex items-center justify-between gap-2 bg-fw-surface-0 shrink-0">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <button
                      type="button"
                      onClick={() => setActiveGroupKey(null)}
                      aria-label="Back to groups"
                      className="md:hidden p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" />
                    </button>
                    {meta?.picture ? (
                      <img
                        src={meta.picture}
                        alt={title}
                        className="w-8 h-8 rounded-full object-cover border border-fw-outline-variant shrink-0"
                      />
                    ) : (
                      <div className="w-8 h-8 rounded-full bg-fw-surface-2 border border-fw-outline-variant flex items-center justify-center shrink-0">
                        <Users className="w-4 h-4 text-fw-accent-text" />
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <div className="text-sm font-semibold text-fw-text truncate">{title}</div>
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[10px] font-medium shrink-0 ${
                            activeGroupConn?.status === 'connected'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : activeGroupConn?.status === 'error'
                                ? 'bg-red-500/15 text-fw-error-text'
                                : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              activeGroupConn?.status === 'connected'
                                ? 'bg-emerald-400'
                                : activeGroupConn?.status === 'error'
                                  ? 'bg-red-400'
                                  : 'bg-amber-400 animate-pulse'
                            }`}
                          />
                          {activeGroupConn?.status === 'connected'
                            ? 'Connected'
                            : activeGroupConn?.status === 'error'
                              ? 'Unreachable'
                              : 'Connecting…'}
                        </span>
                      </div>
                      <div className="text-[10px] text-fw-muted truncate">
                        {getHostname(activeGroup.relay)} · #{activeGroup.id}
                        {meta?.about ? ` · ${meta.about}` : ''}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      const ok = await removeGroup(gKey)
                      if (ok) {
                        setActiveGroupKey(null)
                        useNostrStore.getState().setToast(`Removed ${title} from your groups`)
                      }
                    }}
                    className="px-2.5 py-1 rounded-lg bg-fw-surface-1 hover:bg-red-500/20 border border-fw-outline-variant hover:border-red-500/40 text-xs text-fw-error-text cursor-pointer shrink-0"
                  >
                    Leave
                  </button>
                </header>
              )
            })()}

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 min-h-0">
              {activeGroupMessages.length === 0 ? (
                <div className="h-full max-w-4xl mx-auto w-full flex items-center justify-center text-xs text-fw-muted text-center px-6">
                  {activeGroupConn?.status === 'error' ? (
                    <div className="max-w-sm rounded-xl bg-red-500/10 border border-red-500/30 p-3.5 space-y-2 text-left">
                      <div className="flex items-center gap-1.5 font-semibold text-fw-error-text">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>Group relay unreachable</span>
                      </div>
                      <p className="text-xs text-fw-text-secondary leading-relaxed">
                        {activeGroupConn.reason}
                      </p>
                      <button
                        type="button"
                        onClick={() => setGroupRetryNonce((n) => n + 1)}
                        className="px-2.5 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-medium text-fw-text cursor-pointer"
                      >
                        Retry
                      </button>
                    </div>
                  ) : !activeGroupConn || activeGroupConn.status === 'connecting' ? (
                    <span className="inline-flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin text-fw-accent-text" />
                      <span>Connecting to {getHostname(activeGroup.relay)}…</span>
                    </span>
                  ) : (
                    <span>
                      Connected to {getHostname(activeGroup.relay)}. No messages yet in #
                      {activeGroup.id}.
                    </span>
                  )}
                </div>
              ) : (
                <div className="max-w-4xl mx-auto w-full space-y-2.5">
                  {activeGroupMessages.map((msg, idx) => {
                    const prev = activeGroupMessages[idx - 1]
                    const showDay =
                      !prev || getLocalDayKey(prev.createdAt) !== getLocalDayKey(msg.createdAt)
                    return (
                      <div key={msg.id} className="space-y-2">
                        {showDay && <DayDivider timestampSec={msg.createdAt} />}
                        <GroupBubble
                          msg={msg}
                          isMine={msg.pubkey.toLowerCase() === pubkey.toLowerCase()}
                          profile={profiles[msg.pubkey]}
                        />
                      </div>
                    )
                  })}
                </div>
              )}
              <div ref={threadBottomRef} />
            </div>

            {sendError && (
              <div className="px-3.5 py-2 bg-red-500/10 border-t border-red-500/30 text-xs text-fw-error-text flex items-center justify-between gap-2 shrink-0">
                <span className="truncate">{sendError}</span>
                <button
                  type="button"
                  onClick={() => setSendError(null)}
                  className="text-fw-error-text hover:text-fw-text cursor-pointer"
                  aria-label="Dismiss send error"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <ChatComposer
              value={groupDraft}
              onChange={(val) => {
                setGroupDraft(val)
                if (sendError) setSendError(null)
              }}
              onSubmit={() => {
                void handleSendGroup()
              }}
              onUploadFiles={(files) => {
                void handleUploadFiles(files)
              }}
              onOpenCloud={() => setBlossomGalleryOpen(true)}
              onToggleEmotes={() => setEmotePickerOpen((o) => !o)}
              onNsecBlocked={() => setSendError(NSEC_BLOCK_MESSAGE)}
              sending={groupSending}
              uploading={mediaUploading}
              placeholder={`Message #${activeGroup.id}…`}
              sendAriaLabel="Send group message"
              expanded={composerExpanded}
              onToggleExpanded={() => setComposerExpanded((prev) => !prev)}
              textareaRef={inputRef}
              emoteBtnRef={emoteBtnRef}
            />
          </>
        ) : !activePeer ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
            <button
              type="button"
              onClick={() => {
                setActiveTab('inbox')
                setNewChatOpen(true)
              }}
              aria-label="Start new encrypted conversation"
              className="w-24 h-24 rounded-full bg-red-600 hover:bg-red-500 active:scale-95 text-white shadow-lg shadow-red-600/30 ring-4 ring-red-500/20 flex flex-col items-center justify-center gap-1 transition hover:scale-105 cursor-pointer"
            >
              <MessageSquarePlus className="w-8 h-8" />
              <span className="text-xs font-extrabold uppercase tracking-wider">New</span>
            </button>
            <div className="space-y-1">
              <p className="text-sm font-semibold text-fw-text">Select a conversation or group</p>
              <p className="text-xs text-fw-muted max-w-xs mx-auto">
                Tap <strong>New</strong> or pick a contact on the right to start a NIP-17 encrypted chat.
              </p>
            </div>
          </div>
        ) : (
          <>
            <header className="px-3.5 py-2.5 border-b border-fw-outline-variant flex items-center justify-between gap-2 bg-fw-surface-0 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => navigate('/chat')}
                  aria-label="Back to conversations"
                  className="md:hidden p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <Link to={`/p/${activePeer}`} className="shrink-0">
                  <Avatar
                    src={activeProfile?.picture}
                    pubkey={activePeer}
                    name={activePeerName}
                    size="sm"
                  />
                </Link>
                <div className="min-w-0">
                  <Link
                    to={`/p/${activePeer}`}
                    className="block text-sm font-semibold text-fw-text hover:underline truncate"
                  >
                    <EmoteText
                      text={activePeerName}
                      emojiMap={buildEmojiMapFromRecord(activeProfile?.emojis)}
                    />
                  </Link>
                  {activeProfile?.nip05 && (
                    <span className="block text-[10px] text-fw-muted truncate">
                      {activeProfile.nip05.replace(/^_@/, '')}
                    </span>
                  )}
                </div>
              </div>
              <span
                className="px-2 py-0.5 rounded-full bg-emerald-500/12 border border-emerald-500/30 text-[10px] font-medium text-fw-success-text inline-flex items-center gap-1 shrink-0"
                title="Messages are verified against the authenticated NIP-17 seal pubkey"
              >
                <ShieldCheck className="w-3 h-3" />
                <span>Seal verified</span>
              </span>
            </header>

            {activePeerBucket && activePeerBucket !== 'inbox' && (
              <div className="px-3.5 py-2 border-b border-fw-outline-variant bg-fw-surface-1 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
                <span className="text-fw-muted">
                  {activePeerBucket === 'wot'
                    ? 'From your 2-hop Web of Trust — accept into Inbox?'
                    : 'Message request from outside your follows & WoT.'}
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleAcceptPeer(activePeer)}
                    className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-fw-success-text font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      mutePubkey(activePeer)
                      navigate('/chat')
                      useNostrStore.getState().setToast(`Muted ${activePeerName}`)
                    }}
                    className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-fw-text-secondary inline-flex items-center gap-1 cursor-pointer"
                  >
                    <VolumeX className="w-3.5 h-3.5" />
                    Mute
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void blockPubkey(activePeer, activePeerName)
                      navigate('/chat')
                    }}
                    className="px-2.5 py-1 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 text-fw-error-text inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    Block
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-4 sm:p-5 min-h-0">
              {activeMessages.length === 0 ? (
                <div className="h-full max-w-4xl mx-auto w-full flex items-center justify-center text-xs text-fw-muted text-center px-6">
                  No messages with {activePeerName} yet. Say hello — messages are NIP-44 encrypted
                  and gift-wrapped per NIP-17.
                </div>
              ) : (
                <div className="max-w-4xl mx-auto w-full space-y-2.5">
                  {activeMessages.map((dm, idx) => {
                    const prev = activeMessages[idx - 1]
                    const showDay =
                      !prev || getLocalDayKey(prev.createdAt) !== getLocalDayKey(dm.createdAt)
                    return (
                      <div key={dm.id} className="space-y-2.5">
                        {showDay && <DayDivider timestampSec={dm.createdAt} />}
                        <DmBubble
                          dm={dm}
                          isMine={dm.senderPubkey.toLowerCase() === pubkey.toLowerCase()}
                          dmAutoLoadMedia={dmAutoLoadMedia}
                          revealedMediaUrls={revealedMediaUrls}
                          onRevealMedia={(url) =>
                            setRevealedMediaUrls((prevSet) => {
                              if (prevSet.has(url)) return prevSet
                              const next = new Set(prevSet)
                              next.add(url)
                              return next
                            })
                          }
                          onOpenLightbox={setLightboxMedia}
                        />
                      </div>
                    )
                  })}
                </div>
              )}
              <div ref={threadBottomRef} />
            </div>

            {sendError && (
              <div className="px-3.5 py-2 bg-red-500/10 border-t border-red-500/30 text-xs text-fw-error-text flex items-center justify-between gap-2 shrink-0">
                <span className="truncate">{sendError}</span>
                <button
                  type="button"
                  onClick={() => setSendError(null)}
                  className="text-fw-error-text hover:text-fw-text cursor-pointer"
                  aria-label="Dismiss send error"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <ChatComposer
              value={draft}
              onChange={(val) => {
                setDraft(val)
                if (sendError) setSendError(null)
              }}
              onSubmit={() => {
                void handleSend()
              }}
              onUploadFiles={(files) => {
                void handleUploadFiles(files)
              }}
              onOpenCloud={() => setBlossomGalleryOpen(true)}
              onToggleEmotes={() => setEmotePickerOpen((o) => !o)}
              onNsecBlocked={() => setSendError(NSEC_BLOCK_MESSAGE)}
              sending={sending}
              uploading={mediaUploading}
              placeholder="Write an encrypted message…"
              sendAriaLabel="Send encrypted message"
              expanded={composerExpanded}
              onToggleExpanded={() => setComposerExpanded((prev) => !prev)}
              textareaRef={inputRef}
              emoteBtnRef={emoteBtnRef}
            />
          </>
        )}
      </section>

      {/* Right pane (desktop xl+): Favorites -> Following contacts rail */}
      <aside
        aria-label="Chat contacts"
        className="hidden xl:flex flex-col w-64 shrink-0 border-l border-fw-outline-variant bg-fw-surface-0 min-h-0"
      >
        <div className="px-3.5 py-3 border-b border-fw-outline-variant space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wider text-fw-text">Contacts</h2>
            <span className="text-[11px] text-fw-muted tabular-nums">
              {sortedContacts.length.toLocaleString()}
            </span>
          </div>
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-fw-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={contactsFilter}
              onChange={(e) => setContactsFilter(e.target.value)}
              placeholder="Filter contacts…"
              className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant focus:border-fw-primary text-xs text-fw-text focus:outline-none"
            />
            {contactsFilter && (
              <button
                type="button"
                onClick={() => setContactsFilter('')}
                aria-label="Clear contacts filter"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-fw-muted hover:text-fw-text cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
        <div className="flex-1 overflow-y-auto divide-y divide-fw-outline-variant/50 min-h-0">
          {sortedContacts.length === 0 ? (
            <div className="p-6 text-center text-xs text-fw-muted">
              {contactsFilter.trim()
                ? 'No matching contacts.'
                : 'Follow accounts or star Fire Wisp Favorites to quick-start chats here.'}
            </div>
          ) : (
            sortedContacts.map((contact, idx) => {
              const prev = sortedContacts[idx - 1]
              const showFavHeader = contact.isFavorite && idx === 0
              const showFollowHeader =
                !contact.isFavorite && (idx === 0 || Boolean(prev?.isFavorite))
              const cProfile = profiles[contact.pubkey]
              const cLabel = formatPeerLabel(contact.pubkey, cProfile)
              const isSelected = activePeer === contact.pubkey && !activeGroup
              return (
                <div key={contact.pubkey}>
                  {showFavHeader && (
                    <div className="px-3 py-1.5 bg-fw-surface-1 text-[10px] font-semibold uppercase tracking-wider text-rose-300 flex items-center gap-1 border-b border-fw-outline-variant/60">
                      <Heart className="w-3 h-3 text-rose-400 fill-current" />
                      <span>Fire Wisp Favorites</span>
                    </div>
                  )}
                  {showFollowHeader && (
                    <div className="px-3 py-1.5 bg-fw-surface-1 text-[10px] font-semibold uppercase tracking-wider text-fw-muted border-b border-fw-outline-variant/60">
                      Following
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setActiveGroupKey(null)
                      navigate(`/chat/${contact.pubkey}`)
                    }}
                    className={`w-full px-3 py-2 flex items-center gap-2.5 text-left transition cursor-pointer ${
                      isSelected
                        ? 'bg-fw-primary/12 border-l-2 border-l-fw-primary'
                        : 'hover:bg-fw-surface-2/60'
                    }`}
                  >
                    <Avatar
                      src={cProfile?.picture}
                      pubkey={contact.pubkey}
                      name={cLabel}
                      size="sm"
                      disableHoverPreview
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1 min-w-0">
                          <span className="text-xs font-medium text-fw-text truncate">
                            <EmoteText
                              text={cLabel}
                              emojiMap={buildEmojiMapFromRecord(cProfile?.emojis)}
                            />
                          </span>
                          {contact.isFavorite && (
                            <Heart className="w-2.5 h-2.5 text-rose-400 fill-current shrink-0" />
                          )}
                        </div>
                        {(contact.lastContactAt > 0 || contact.lastActiveAt > 0) && (
                          <span
                            title={
                              contact.lastContactAt > 0
                                ? `Last messaged ${formatRelativeTime(contact.lastContactAt, { underMinuteLabel: 'now' })}`
                                : `Last active on Nostr ${formatRelativeTime(contact.lastActiveAt, { underMinuteLabel: 'now' })}`
                            }
                            className={`text-[10px] tabular-nums shrink-0 ${
                              contact.lastContactAt > 0 ? 'text-fw-accent-text' : 'text-fw-muted'
                            }`}
                          >
                            {formatRelativeTime(contact.lastContactAt || contact.lastActiveAt, {
                              underMinuteLabel: 'now',
                            })}
                          </span>
                        )}
                      </div>
                      {cProfile?.nip05 && (
                        <div className="text-[10px] text-fw-muted truncate">
                          {cProfile.nip05.replace(/^_@/, '')}
                        </div>
                      )}
                    </div>
                  </button>
                </div>
              )
            })
          )}
        </div>
      </aside>

      <EmotePicker
        isOpen={emotePickerOpen}
        onClose={() => setEmotePickerOpen(false)}
        onSelect={handleInsertEmote}
        anchorRef={emoteBtnRef}
        position="top"
        align="left"
      />
      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
      <BlossomGalleryModal
        isOpen={blossomGalleryOpen}
        onClose={() => setBlossomGalleryOpen(false)}
        onInsertBlob={(blob) => {
          if (activeGroup) {
            setGroupDraft((prev) => (prev.trim() ? `${prev.trim()} ${blob.url}` : blob.url))
          } else {
            setDraft((prev) => (prev.trim() ? `${prev.trim()} ${blob.url}` : blob.url))
          }
          if (sendError) setSendError(null)
          requestAnimationFrame(() => inputRef.current?.focus())
        }}
      />
    </div>
  )
}
