import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import {
  AlertTriangle,
  Archive,
  ArrowDown,
  ArrowLeft,
  Ban,
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronUp,
  Cloud,
  Compass,
  Copy,
  CornerUpLeft,
  FileText,
  Film,
  Flame,
  Heart,
  ImagePlus,
  Landmark,
  Loader2,
  Lock,
  Mail,
  Maximize2,
  MessageSquare,
  Minimize2,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Radio,
  RefreshCw,
  Search,
  Send,
  Settings,
  Shield,
  ShieldCheck,
  Smile,
  Trash2,
  Unlock,
  Users,
  VolumeX,
  X,
} from 'lucide-react'
import type { EmoteDef } from '../lib/emotes/catalog'
import { buildEmojiMapFromRecord } from '../lib/emotes/nip30'
import { formatChatTime, formatRelativeTime } from '../lib/format'
import type { MediaAttachment } from '../lib/nostr/content'
import {
  aggregateChatReactions,
  findMatchingMessageIds,
  formatReplyPreviewText,
  isGroupedWithPrevious,
  type AggregatedReaction,
} from '../lib/nostr/chatUi'
import {
  classifyDmConversation,
  countUnreadMessages,
  formatChatDayLabel,
  formatDmLastMessagePreview,
  formatGroupDmTitle,
  groupDmConversations,
  loadChatMeta,
  loadChatPrefs,
  parseDmConversationRoute,
  saveChatMeta,
  saveChatPrefs,
  sortChatContacts,
  type ChatMetaState,
  type ChatPrefsState,
  type DmConversation,
  type DmTrustBucket,
} from '../lib/nostr/dmView'
import { FAVORITES_LIST_DTAG } from '../lib/nostr/followSets'
import {
  KIND_DM_FILE,
  makeDmRoomKey,
  parseDmRoomKey,
  type DecryptedDm,
  type Nip17EncryptedFileMeta,
} from '../lib/nostr/nip17'
import { classifySafeEncryptedPreview, encryptFileForNip17 } from '../lib/nostr/nip17File'
import {
  CURATED_NIP29_DISCOVERY_RELAYS,
  makeGroupKey,
  normalizeDiscoveryRelayInput,
  parseGroupInput,
  type Nip29DiscoveredGroup,
  type Nip29GroupMessage,
} from '../lib/nostr/nip29'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../lib/nostr/nsecGuard'
import { NewChatStage, type NewChatTab } from '../components/chat/NewChatStage'
import {
  formatBlossomHost,
  formatBlossomUploadToast,
  isEncryptedBlobUploadUnsupportedError,
  uploadToBlossom,
} from '../lib/nostr/blossom'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import { useMentionInput } from '../hooks/useMentionInput'
import { useAuthStore } from '../lib/store/useAuthStore'
import { hasLocalCordnActivity, useCordnStore } from '../lib/store/useCordnStore'
import { useGroupsStore } from '../lib/store/useGroupsStore'
import { useListsStore } from '../lib/store/useListsStore'
import { hasLocalMarmotProfile, useMarmotStore } from '../lib/store/useMarmotStore'
import { useNostrStore, type NostrProfile } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useStatusStore } from '../lib/store/useStatusStore'
import { useWotStore } from '../lib/store/useWotStore'
import { Avatar } from '../components/Avatar'
import { BlossomGalleryModal } from '../components/BlossomGalleryModal'
import { MentionAutocomplete } from '../components/MentionAutocomplete'
import {
  MessageActionBar,
  MessageReactionPills,
  ReplyQuoteBanner,
} from '../components/chat/ChatMessageActions'
import { ChatMessageContent } from '../components/chat/ChatMessageContent'
import { EncryptedChatFileCard } from '../components/chat/EncryptedChatFileCard'
import { EmoteAutocomplete } from '../components/emotes/EmoteAutocomplete'
import { EmotePicker } from '../components/emotes/EmotePicker'
import { EmoteText } from '../components/emotes/EmoteText'
import { useEmoteInput } from '../hooks/useEmoteInput'
import { MediaLightbox } from '../components/MediaLightbox'
import { ChatContextMenu, type ContextMenuState } from '../components/chat/ChatContextMenu'
import { ChatSettingsModal } from '../components/chat/ChatSettingsModal'
import { CordnRoomPanel } from '../components/chat/CordnRoomPanel'
import { MarmotGroupPanel } from '../components/chat/MarmotGroupPanel'
import {
  FiremailComposeWindow,
  type FiremailComposeSeed,
} from '../components/chat/FiremailComposeWindow'
import { FiremailPanel } from '../components/chat/FiremailPanel'
import {
  FIREMAIL_META_UPDATED_EVENT,
  loadFiremailMeta,
  saveFiremailMeta,
  type FiremailLocalMeta,
} from '../lib/nostr/firemail'
import { ForumsPanel } from '../components/chat/ForumsPanel'
import { PROTOCOL_META, type TransportProtocol } from '../messaging/api/transport'
import {
  WELCOME_FIREWISP_GID,
  WELCOME_FIREWISP_INVITE_CODE,
  WELCOME_FIREWISP_ROOM_DESC,
  WELCOME_FIREWISP_ROOM_NAME,
} from '../messaging/cordn/cordnConstants'

type ChatTab = DmTrustBucket | 'groups' | 'firemail' | 'forums'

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
  if (!Number.isFinite(tsSec)) return 'unknown'
  const d = new Date(tsSec * 1000)
  if (Number.isNaN(d.getTime())) return 'unknown'
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
}

function DayDivider({ timestampSec }: { timestampSec: number }) {
  return (
    <div className="flex items-center gap-2 py-1">
      <div className="h-px flex-1 bg-fw-outline-variant" />
      <span className="px-2 py-0.5 bg-fw-surface-1 text-[10px] font-medium text-fw-muted">
        {formatChatDayLabel(timestampSec)}
      </span>
      <div className="h-px flex-1 bg-fw-outline-variant" />
    </div>
  )
}

export function extractPastedMediaFiles(
  dt: DataTransfer | null | undefined,
  allowAnyFiles = false,
): File[] {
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
  if (allowAnyFiles) return files
  return files.filter((f) => f.type.startsWith('image/') || f.type.startsWith('video/'))
}

function UnreadDivider() {
  return (
    <div className="flex items-center gap-2 py-1">
      <div className="h-px flex-1 bg-fw-primary/50" />
      <span className="px-2 py-0.5 bg-fw-primary/15 text-[10px] font-semibold uppercase tracking-wider text-fw-accent-text">
        New messages
      </span>
      <div className="h-px flex-1 bg-fw-primary/50" />
    </div>
  )
}

function ThreadHeaderControls({
  searchOpen,
  onToggleSearch,
  isPinned,
  onTogglePin,
  isMuted,
  onToggleMute,
}: {
  searchOpen: boolean
  onToggleSearch: () => void
  isPinned: boolean
  onTogglePin: () => void
  isMuted: boolean
  onToggleMute: () => void
}) {
  return (
    <div className="flex items-center gap-1 shrink-0">
      <button
        type="button"
        onClick={onToggleSearch}
        aria-pressed={searchOpen}
        aria-label="Search in conversation"
        title="Search in conversation"
        className={`p-1.5 transition cursor-pointer ${
          searchOpen
            ? 'bg-fw-primary/20 text-fw-accent-text'
            : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-muted hover:text-fw-text'
        }`}
      >
        <Search className="w-3.5 h-3.5" />
      </button>
      <button
        type="button"
        onClick={onTogglePin}
        aria-pressed={isPinned}
        aria-label={isPinned ? 'Unpin conversation' : 'Pin conversation'}
        title={isPinned ? 'Unpin conversation' : 'Pin conversation'}
        className={`p-1.5 transition cursor-pointer ${
          isPinned
            ? 'bg-fw-primary/20 text-fw-accent-text'
            : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-muted hover:text-fw-text'
        }`}
      >
        {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
      </button>
      <button
        type="button"
        onClick={onToggleMute}
        aria-pressed={isMuted}
        aria-label={isMuted ? 'Unmute notifications' : 'Mute notifications'}
        title={isMuted ? 'Unmute notifications' : 'Mute notifications'}
        className={`p-1.5 transition cursor-pointer ${
          isMuted
            ? 'bg-amber-500/15 text-fw-warning-text'
            : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-muted hover:text-fw-text'
        }`}
      >
        {isMuted ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />}
      </button>
    </div>
  )
}

function ThreadSearchBar({
  query,
  onChangeQuery,
  matchCount,
  currentIndex,
  onStep,
  onClose,
}: {
  query: string
  onChangeQuery: (value: string) => void
  matchCount: number
  currentIndex: number
  onStep: (delta: number) => void
  onClose: () => void
}) {
  return (
    <div className="px-3.5 py-2 border-b border-fw-outline-variant bg-fw-surface-1 flex items-center gap-2 shrink-0">
      <div className="relative flex-1 min-w-0">
        <Search className="w-3.5 h-3.5 text-fw-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={query}
          onChange={(e) => onChangeQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              onClose()
            } else if (e.key === 'Enter') {
              e.preventDefault()
              onStep(e.shiftKey ? -1 : 1)
            }
          }}
          placeholder="Search messages or filenames in this thread…"
          aria-label="Search messages in thread"
          className="w-full pl-8 pr-3 py-1.5 bg-fw-surface-0 text-xs text-fw-text focus:outline-none"
          autoFocus
        />
      </div>
      <span className="text-[11px] text-fw-muted tabular-nums whitespace-nowrap shrink-0">
        {!query.trim()
          ? 'Type to search'
          : matchCount === 0
            ? '0 matches'
            : `${Math.min(currentIndex + 1, matchCount)} / ${matchCount}`}
      </span>
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          disabled={matchCount === 0}
          onClick={() => onStep(-1)}
          aria-label="Previous match"
          title="Previous match (Shift+Enter)"
          className="p-1 bg-fw-surface-0 hover:bg-fw-surface-2 disabled:opacity-40 text-fw-text cursor-pointer"
        >
          <ChevronUp className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          disabled={matchCount === 0}
          onClick={() => onStep(1)}
          aria-label="Next match"
          title="Next match (Enter)"
          className="p-1 bg-fw-surface-0 hover:bg-fw-surface-2 disabled:opacity-40 text-fw-text cursor-pointer"
        >
          <ChevronDown className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close thread search"
          className="p-1 text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 cursor-pointer"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  )
}

interface PendingChatAttachment {
  url: string
  kind: 'image' | 'video' | 'audio' | 'file'
  server: string
  encryptedFile?: Nip17EncryptedFileMeta
  previewUrl?: string
  fileName?: string
}

interface ChatReplyTarget {
  id: string
  pubkey: string
  authorLabel: string
  content: string
  threadKey: string
}

interface ChatComposerProps {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  onUploadFiles: (files: FileList | File[] | null) => void
  pendingAttachments: readonly PendingChatAttachment[]
  onRemoveAttachment: (url: string) => void
  replyTarget: ChatReplyTarget | null
  onCancelReply: () => void
  onOpenCloud: () => void
  onToggleEmotes: () => void
  onNsecBlocked: () => void
  sending: boolean
  uploading: boolean
  placeholder: string
  sendAriaLabel: string
  expanded: boolean
  onToggleExpanded: () => void
  isDm?: boolean
  e2eFilesEnabled?: boolean
  onToggleE2eFiles?: () => void
  sendProtocol?: 'nip17' | 'marmot'
  onChangeSendProtocol?: (proto: 'nip17' | 'marmot') => void
  showMlsProtocols?: boolean
  mentionChatterPubkeys?: readonly string[]
  followPubkeys?: readonly string[]
  excludePubkey?: string | null
  textareaRef: React.RefObject<HTMLTextAreaElement | null>
  emoteBtnRef: React.RefObject<HTMLButtonElement | null>
}

function ChatComposer({
  value,
  onChange,
  onSubmit,
  onUploadFiles,
  pendingAttachments,
  onRemoveAttachment,
  replyTarget,
  onCancelReply,
  onOpenCloud,
  onToggleEmotes,
  onNsecBlocked,
  sending,
  uploading,
  placeholder,
  sendAriaLabel,
  expanded,
  onToggleExpanded,
  isDm = false,
  e2eFilesEnabled = false,
  onToggleE2eFiles,
  sendProtocol = 'nip17',
  onChangeSendProtocol,
  showMlsProtocols = true,
  mentionChatterPubkeys,
  followPubkeys,
  excludePubkey,
  textareaRef,
  emoteBtnRef,
}: ChatComposerProps) {
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [dragOver, setDragOver] = useState(false)
  const canSend = !sending && !uploading && (Boolean(value.trim()) || pendingAttachments.length > 0)
  const allowAnyFiles = isDm && e2eFilesEnabled
  const asciiEmoticonsEnabled = useSettingsStore((s) => s.asciiEmoticonsEnabled)
  const mentions = useMentionInput<HTMLTextAreaElement>({
    value,
    onChange,
    inputRef: textareaRef,
    chatterPubkeys: mentionChatterPubkeys,
    followPubkeys,
    excludePubkey,
  })
  const emotes = useEmoteInput({
    value,
    onChange,
    inputRef: textareaRef,
    asciiConvertEnabled: asciiEmoticonsEnabled,
  })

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
        if (canSend) onSubmit()
      }}
      onDragOver={(e) => {
        if (e.dataTransfer?.types?.includes('Files')) {
          e.preventDefault()
          setDragOver(true)
        }
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        setDragOver(false)
        const files = extractPastedMediaFiles(e.dataTransfer, allowAnyFiles)
        if (files.length > 0) {
          e.preventDefault()
          onUploadFiles(files)
        }
      }}
      className="px-3.5 sm:px-5 pt-3 pb-5 border-t border-fw-outline-variant bg-fw-surface-0 shrink-0"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept={allowAnyFiles ? '*/*' : 'image/*,video/*'}
        multiple
        className="hidden"
        onChange={(e) => {
          onUploadFiles(e.target.files)
          e.target.value = ''
        }}
      />
      <div
        className={`relative max-w-5xl mx-auto w-full bg-fw-surface-1 transition ${
          dragOver ? 'ring-1 ring-fw-primary' : ''
        }`}
      >
        {dragOver && (
          <div className="px-4 py-2 border-b border-fw-primary/30 bg-fw-primary/10 text-xs font-medium text-fw-accent-text">
            {allowAnyFiles
              ? 'Drop file, image, or video to AES-GCM encrypt & upload via Blossom'
              : 'Drop image or video to upload via Blossom (EXIF stripped)'}
          </div>
        )}

        {replyTarget && (
          <div className="px-3.5 py-2 border-b border-fw-outline-variant/70 bg-fw-surface-2/60 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 text-xs">
              <CornerUpLeft className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />
              <div className="min-w-0 truncate">
                <span className="font-semibold text-fw-accent-text">
                  Replying to {replyTarget.authorLabel}:{' '}
                </span>
                <span className="text-fw-muted">
                  {formatReplyPreviewText(replyTarget.content, 85)}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={onCancelReply}
              aria-label="Cancel reply"
              title="Cancel reply (Esc)"
              className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {pendingAttachments.length > 0 && (
          <div className="px-3 pt-2.5 flex flex-wrap items-center gap-2">
            {pendingAttachments.map((att) => {
              const safeUrl = sanitizePublicHttpsUrl(att.url)
              if (!safeUrl) return null
              const thumbSrc = att.previewUrl || (att.kind === 'image' && !att.encryptedFile ? safeUrl : null)
              return (
                <div
                  key={att.url}
                  className="relative group/att flex items-center gap-1.5 pr-1.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant overflow-hidden text-[11px]"
                >
                  {thumbSrc ? (
                    <img
                      src={thumbSrc}
                      alt={att.fileName || 'Pending upload'}
                      className="w-11 h-11 object-cover shrink-0"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="w-11 h-11 bg-fw-surface-2 flex items-center justify-center shrink-0 text-fw-accent-text">
                      {att.kind === 'video' ? (
                        <Film className="w-4 h-4" />
                      ) : (
                        <FileText className="w-4 h-4" />
                      )}
                    </div>
                  )}
                  <div className="min-w-0 flex items-center gap-1">
                    {att.encryptedFile && (
                      <Lock
                        className="w-3 h-3 text-fw-success-text shrink-0"
                        aria-label="End-to-end encrypted"
                      />
                    )}
                    <span className="max-w-[120px] truncate text-fw-muted">
                      {att.fileName || att.server}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onRemoveAttachment(att.url)}
                    aria-label="Remove attachment"
                    title="Remove attachment"
                    className="p-0.5 rounded-full bg-fw-surface-2 hover:bg-red-500/20 text-fw-muted hover:text-fw-error-text cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              )
            })}
          </div>
        )}

        <MentionAutocomplete
          isOpen={mentions.isOpen}
          query={mentions.query}
          results={mentions.results}
          activeIndex={mentions.activeIndex}
          onSelect={mentions.selectCandidate}
          onHoverIndex={mentions.setActiveIndex}
          position="top"
        />
        <EmoteAutocomplete
          isOpen={emotes.autocompleteOpen}
          query={emotes.autocompleteQuery}
          results={emotes.autocompleteResults}
          activeIndex={emotes.autocompleteActiveIndex}
          onSelect={emotes.selectAutocompleteEmote}
          onHoverIndex={emotes.setAutocompleteActiveIndex}
          position="top"
        />

        <textarea
          ref={textareaRef}
          rows={expanded ? 6 : 3}
          value={value}
          onChange={(e) => {
            emotes.inputProps.onChange(e)
            const nextVal = e.target.value
            mentions.syncFromText(nextVal, e.target.selectionStart ?? nextVal.length)
          }}
          onSelect={(e) => {
            emotes.inputProps.onSelect(e)
            mentions.syncFromElement(e.currentTarget, value)
          }}
          onClick={(e) => {
            emotes.inputProps.onClick(e)
            mentions.syncFromElement(e.currentTarget, value)
          }}
          onKeyUp={(e) => {
            if (
              e.key !== 'ArrowDown' &&
              e.key !== 'ArrowUp' &&
              e.key !== 'Enter' &&
              e.key !== 'Tab' &&
              e.key !== 'Escape'
            ) {
              mentions.syncFromElement(e.currentTarget, value)
            }
          }}
          onKeyDown={(e) => {
            if (mentions.handleKeyDown(e)) return
            if (emotes.autocompleteOpen) {
              emotes.inputProps.onKeyDown(e)
              if (e.defaultPrevented) return
            }
            if (e.key === 'Escape' && replyTarget) {
              e.preventDefault()
              onCancelReply()
              return
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              if (canSend) {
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
            const mediaFiles = extractPastedMediaFiles(dt, allowAnyFiles)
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
        <div className="px-2.5 pb-2 pt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-fw-outline-variant/60">
          <div className="flex flex-wrap items-center gap-1 min-w-0">
            <button
              type="button"
              disabled={sending || uploading}
              onClick={() => fileInputRef.current?.click()}
              title={
                allowAnyFiles
                  ? 'Encrypt file (AES-GCM, EXIF stripped) & upload via Blossom'
                  : 'Upload image or video via Blossom (EXIF stripped)'
              }
              aria-label={allowAnyFiles ? 'Attach encrypted file' : 'Upload media'}
              className="px-2 py-1 text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 disabled:opacity-40 inline-flex items-center gap-1 text-xs font-medium cursor-pointer shrink-0 transition"
            >
              {uploading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : allowAnyFiles ? (
                <Paperclip className="w-3.5 h-3.5" />
              ) : (
                <ImagePlus className="w-3.5 h-3.5" />
              )}
              <span className="hidden sm:inline">
                {uploading ? 'Uploading…' : allowAnyFiles ? 'File' : 'Media'}
              </span>
            </button>
            {isDm && onChangeSendProtocol && showMlsProtocols && (
              <div
                role="group"
                aria-label="Send protocol"
                className="inline-flex items-stretch bg-fw-surface-0 shrink-0"
              >
                {(
                  [
                    { id: 'nip17', label: 'E2E', activeCls: 'bg-amber-500/20 text-amber-300' },
                    { id: 'marmot', label: 'Marmot', activeCls: 'bg-emerald-500/20 text-emerald-300' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={sendProtocol === opt.id}
                    onClick={() => onChangeSendProtocol(opt.id)}
                    className={`px-2 py-1 text-[11px] font-semibold cursor-pointer transition ${
                      sendProtocol === opt.id
                        ? opt.activeCls
                        : 'text-fw-muted hover:text-fw-text hover:bg-fw-surface-2'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}
            {isDm && onToggleE2eFiles && (
              <button
                type="button"
                aria-pressed={e2eFilesEnabled}
                onClick={onToggleE2eFiles}
                title={
                  e2eFilesEnabled
                    ? 'Attachments are AES-GCM encrypted (kind: 15) before Blossom upload — click to switch to plain Blossom URLs'
                    : 'Plain Blossom image/video URLs — click to enable AES-GCM E2E file encryption (kind: 15)'
                }
                className={`px-2 py-1 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 transition ${
                  e2eFilesEnabled
                    ? 'bg-emerald-500/15 text-fw-success-text'
                    : 'bg-fw-surface-2 text-fw-muted hover:text-fw-text'
                }`}
              >
                {e2eFilesEnabled ? (
                  <Lock className="w-3 h-3" />
                ) : (
                  <Unlock className="w-3 h-3" />
                )}
                <span>{e2eFilesEnabled ? 'Enc' : 'Plain'}</span>
              </button>
            )}
            <button
              type="button"
              disabled={sending || uploading}
              onClick={onOpenCloud}
              title="Browse Blossom Cloud uploads"
              aria-label="Browse Blossom Cloud"
              className="px-2 py-1 text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 disabled:opacity-40 inline-flex items-center gap-1 text-xs font-medium cursor-pointer shrink-0 transition"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Cloud</span>
            </button>
            <button
              ref={emoteBtnRef}
              type="button"
              disabled={sending}
              onClick={onToggleEmotes}
              title="Insert emote"
              aria-label="Insert emote"
              className="px-2 py-1 text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 disabled:opacity-40 inline-flex items-center gap-1 text-xs font-medium cursor-pointer shrink-0 transition"
            >
              <Smile className="w-3.5 h-3.5" />
              <span className="hidden xl:inline">Emotes</span>
            </button>
            <button
              type="button"
              aria-pressed={expanded}
              onClick={onToggleExpanded}
              title={expanded ? 'Compact composer' : 'Expand composer'}
              aria-label={expanded ? 'Compact composer' : 'Expand composer'}
              className="p-1 text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 cursor-pointer shrink-0 transition"
            >
              {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          </div>
          <div className="flex items-center gap-2 ml-auto shrink-0">
            {value.length > 200 && (
              <span className="text-[11px] text-fw-muted tabular-nums">
                {value.length} chars
              </span>
            )}
            <button
              type="submit"
              disabled={!canSend}
              title="Enter to send · Shift+Enter newline"
              aria-label={sendAriaLabel}
              className="px-3.5 py-1.5 bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-45 text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
            >
              {sending ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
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
  chatLayout = 'stream',
  groupedWithPrev,
  showSenderHeader = false,
  senderLabel,
  senderProfile,
  replyParent,
  reactions,
  highlighted,
  dmAutoLoadMedia,
  revealedMediaUrls,
  onRevealMedia,
  onOpenLightbox,
  onReply,
  onReact,
  onOpenFullReactPicker,
  onJumpToMessage,
  onContextMenu,
}: {
  dm: DecryptedDm
  isMine: boolean
  chatLayout?: 'stream' | 'bubbles'
  groupedWithPrev: boolean
  showSenderHeader?: boolean
  senderLabel?: string
  senderProfile?: NostrProfile
  replyParent?: { id: string; authorLabel: string; content: string }
  reactions: readonly AggregatedReaction[]
  highlighted: boolean
  dmAutoLoadMedia: boolean
  revealedMediaUrls: ReadonlySet<string>
  onRevealMedia: (url: string) => void
  onOpenLightbox: (m: MediaAttachment) => void
  onReply: () => void
  onReact: (emoji: string, emojiUrl?: string) => void
  onOpenFullReactPicker: (anchorEl: HTMLButtonElement) => void
  onJumpToMessage: (messageId: string) => void
  onContextMenu?: (e: React.MouseEvent) => void
}) {
  const profiles = useNostrStore((s) => s.profiles)
  const effectiveLabel = senderLabel || formatPeerLabel(dm.senderPubkey, senderProfile)

  if (chatLayout === 'stream') {
    return (
      <div
        id={`msg-${dm.id}`}
        onContextMenu={onContextMenu}
        className={`group/msg flex items-start gap-2.5 px-2 py-1 rounded-xl hover:bg-fw-surface-1/70 transition ${
          highlighted ? 'ring-2 ring-fw-primary bg-fw-primary/10' : ''
        }`}
      >
        <div className="w-7 shrink-0 pt-0.5">
          {!groupedWithPrev ? (
            <Link to={`/p/${dm.senderPubkey}`} aria-label={`View ${effectiveLabel} profile`}>
              <Avatar
                src={senderProfile?.picture}
                pubkey={dm.senderPubkey}
                name={effectiveLabel}
                size="xs"
                disableHoverPreview
              />
            </Link>
          ) : (
            <span className="text-[9px] text-fw-muted/0 group-hover/msg:text-fw-muted tabular-nums block text-right pr-0.5 pt-1">
              {formatChatTime(dm.createdAt)}
            </span>
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-1">
          {!groupedWithPrev && (
            <div className="flex items-baseline gap-2">
              <span className={`text-xs font-semibold ${isMine ? 'text-fw-accent-text' : 'text-fw-text'}`}>
                {effectiveLabel}
              </span>
              <span
                className="text-[10px] text-fw-muted tabular-nums"
                title={new Date(dm.createdAt * 1000).toLocaleString()}
              >
                {formatChatTime(dm.createdAt)}
              </span>
            </div>
          )}
          {replyParent && (
            <ReplyQuoteBanner
              replyToId={replyParent.id}
              authorLabel={replyParent.authorLabel}
              content={replyParent.content}
              isMine={false}
              onJumpToMessage={onJumpToMessage}
            />
          )}
          <div className="text-sm text-fw-text">
            {dm.kind === KIND_DM_FILE && dm.encryptedFile ? (
              <EncryptedChatFileCard
                file={dm.encryptedFile}
                autoLoadMedia={dmAutoLoadMedia}
                revealedMediaUrls={revealedMediaUrls}
                onRevealMedia={onRevealMedia}
                onOpenLightbox={onOpenLightbox}
              />
            ) : (
              <ChatMessageContent
                content={dm.content}
                tags={dm.tags}
                profiles={profiles}
                autoLoadMedia={dmAutoLoadMedia}
                allowRelayHints={false}
                revealedMediaUrls={revealedMediaUrls}
                onRevealMedia={onRevealMedia}
                onOpenLightbox={onOpenLightbox}
                mediaGateLabel="external"
              />
            )}
          </div>
          {reactions.length > 0 && (
            <MessageReactionPills
              reactions={reactions}
              alignRight={false}
              onReact={(emoji, emojiUrl) => onReact(emoji, emojiUrl)}
            />
          )}
        </div>
        <MessageActionBar
          content={dm.kind === KIND_DM_FILE && dm.encryptedFile ? dm.encryptedFile.fileName || dm.content : dm.content}
          alignRight={false}
          onReply={onReply}
          onQuickReact={(emoji) => onReact(emoji)}
          onOpenFullReactPicker={onOpenFullReactPicker}
        />
      </div>
    )
  }

  return (
    <div
      id={`msg-${dm.id}`}
      onContextMenu={onContextMenu}
      className={`group/msg flex flex-col ${isMine ? 'items-end' : 'items-start'}`}
    >
      <div
        className={`flex items-end gap-1.5 max-w-[92%] sm:max-w-[82%] ${
          isMine ? 'flex-row-reverse' : 'flex-row'
        }`}
      >
        <div
          className={`min-w-0 rounded-2xl px-3.5 py-2 text-sm space-y-1.5 border transition ${
            isMine
              ? 'bg-fw-primary/20 border-fw-primary/40 text-fw-text rounded-br-sm'
              : 'bg-fw-surface-1 border-fw-outline-variant text-fw-text rounded-bl-sm'
          } ${highlighted ? 'ring-2 ring-fw-primary shadow-md' : ''}`}
        >
          {showSenderHeader && !isMine && !groupedWithPrev && (
            <Link
              to={`/p/${dm.senderPubkey}`}
              className="flex items-center gap-1.5 text-[11px] font-semibold text-fw-accent-text hover:underline"
            >
              <Avatar
                src={senderProfile?.picture}
                pubkey={dm.senderPubkey}
                name={effectiveLabel}
                size="sm"
                disableHoverPreview
              />
              <span className="truncate">{effectiveLabel}</span>
            </Link>
          )}

          {replyParent && (
            <ReplyQuoteBanner
              replyToId={replyParent.id}
              authorLabel={replyParent.authorLabel}
              content={replyParent.content}
              isMine={isMine}
              onJumpToMessage={onJumpToMessage}
            />
          )}

          {dm.kind === KIND_DM_FILE && dm.encryptedFile ? (
            <EncryptedChatFileCard
              file={dm.encryptedFile}
              autoLoadMedia={dmAutoLoadMedia}
              revealedMediaUrls={revealedMediaUrls}
              onRevealMedia={onRevealMedia}
              onOpenLightbox={onOpenLightbox}
            />
          ) : (
            <ChatMessageContent
              content={dm.content}
              tags={dm.tags}
              profiles={profiles}
              autoLoadMedia={dmAutoLoadMedia}
              allowRelayHints={false}
              revealedMediaUrls={revealedMediaUrls}
              onRevealMedia={onRevealMedia}
              onOpenLightbox={onOpenLightbox}
              mediaGateLabel="external"
            />
          )}

          {!groupedWithPrev || !dm.content ? (
            <div className="flex items-center justify-end gap-1.5 text-[10px] text-fw-muted">
              <span title={new Date(dm.createdAt * 1000).toLocaleString()}>
                {formatChatTime(dm.createdAt)}
              </span>
            </div>
          ) : (
            <div className="flex items-center justify-end gap-1.5 text-[10px] text-fw-muted/80">
              <span title={new Date(dm.createdAt * 1000).toLocaleString()}>
                {formatChatTime(dm.createdAt)}
              </span>
            </div>
          )}
        </div>

        <MessageActionBar
          content={dm.kind === KIND_DM_FILE && dm.encryptedFile ? dm.encryptedFile.fileName || dm.content : dm.content}
          alignRight={isMine}
          onReply={onReply}
          onQuickReact={(emoji) => onReact(emoji)}
          onOpenFullReactPicker={onOpenFullReactPicker}
        />
      </div>

      <MessageReactionPills reactions={reactions} alignRight={isMine} onReact={onReact} />
    </div>
  )
}

function GroupBubble({
  msg,
  isMine,
  profile,
  groupedWithPrev,
  replyParent,
  reactions,
  highlighted,
  autoLoadMedia,
  revealedMediaUrls,
  onRevealMedia,
  onOpenLightbox,
  onReply,
  onReact,
  onOpenFullReactPicker,
  onJumpToMessage,
  onDelete,
}: {
  msg: Nip29GroupMessage
  isMine: boolean
  profile?: NostrProfile
  groupedWithPrev: boolean
  replyParent?: { id: string; authorLabel: string; content: string }
  reactions: readonly AggregatedReaction[]
  highlighted: boolean
  autoLoadMedia: boolean
  revealedMediaUrls: ReadonlySet<string>
  onRevealMedia: (url: string) => void
  onOpenLightbox: (m: MediaAttachment) => void
  onReply: () => void
  onReact: (emoji: string, emojiUrl?: string) => void
  onOpenFullReactPicker: (anchorEl: HTMLButtonElement) => void
  onJumpToMessage: (messageId: string) => void
  onDelete?: () => void
}) {
  const profiles = useNostrStore((s) => s.profiles)
  const senderLabel = formatPeerLabel(msg.pubkey, profile)
  return (
    <div id={`msg-${msg.id}`} className="group/msg flex flex-col">
      <div className={`flex items-start gap-2 ${isMine ? 'flex-row-reverse' : ''}`}>
        {groupedWithPrev ? (
          <div className="w-7 shrink-0" aria-hidden="true" />
        ) : (
          <Link to={`/p/${msg.pubkey}`} className="shrink-0 mt-0.5">
            <Avatar src={profile?.picture} pubkey={msg.pubkey} name={senderLabel} size="sm" />
          </Link>
        )}

        <div
          className={`flex items-end gap-1.5 max-w-[88%] sm:max-w-[80%] ${
            isMine ? 'flex-row-reverse' : 'flex-row'
          }`}
        >
          <div
            className={`min-w-0 rounded-2xl px-3.5 py-2 text-sm space-y-1.5 border transition ${
              isMine
                ? 'bg-fw-primary/20 border-fw-primary/40 text-fw-text rounded-br-sm'
                : 'bg-fw-surface-1 border-fw-outline-variant text-fw-text rounded-bl-sm'
            } ${highlighted ? 'ring-2 ring-fw-primary shadow-md' : ''}`}
          >
            {!groupedWithPrev && (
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
            )}

            {replyParent && (
              <ReplyQuoteBanner
                replyToId={replyParent.id}
                authorLabel={replyParent.authorLabel}
                content={replyParent.content}
                isMine={isMine}
                onJumpToMessage={onJumpToMessage}
              />
            )}

            <ChatMessageContent
              content={msg.content}
              tags={msg.tags}
              profiles={profiles}
              autoLoadMedia={autoLoadMedia}
              revealedMediaUrls={revealedMediaUrls}
              onRevealMedia={onRevealMedia}
              onOpenLightbox={onOpenLightbox}
              mediaGateLabel="group"
            />

            {groupedWithPrev && (
              <div className="flex items-center justify-end text-[10px] text-fw-muted/80">
                <span title={new Date(msg.createdAt * 1000).toLocaleString()}>
                  {formatChatTime(msg.createdAt)}
                </span>
              </div>
            )}
          </div>

          <MessageActionBar
            content={msg.content}
            alignRight={isMine}
            onReply={onReply}
            onQuickReact={(emoji) => onReact(emoji)}
            onOpenFullReactPicker={onOpenFullReactPicker}
            onDelete={onDelete}
          />
        </div>
      </div>

      <div className={isMine ? 'pr-9' : 'pl-9'}>
        <MessageReactionPills reactions={reactions} alignRight={isMine} onReact={onReact} />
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
  const relayStatuses = useNostrStore((s) => s.relayStatuses)
  const dmReactions = useNostrStore((s) => s.dmReactions)
  const subscribeDms = useNostrStore((s) => s.subscribeDms)
  const refreshDms = useNostrStore((s) => s.refreshDms)
  const sendDm = useNostrStore((s) => s.sendDm)
  const sendDmFile = useNostrStore((s) => s.sendDmFile)
  const sendDmReaction = useNostrStore((s) => s.sendDmReaction)
  const publishDmRelayList = useNostrStore((s) => s.publishDmRelayList)
  const blockPubkey = useNostrStore((s) => s.blockPubkey)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const firemails = useNostrStore((s) => s.firemails)
  const loadOlderDms = useNostrStore((s) => s.loadOlderDms)
  const loadingOlderDms = useNostrStore((s) => s.loadingOlderDms)
  const clearLocalMessagingState = useNostrStore((s) => s.clearLocalMessagingState)
  const [searchParams, setSearchParams] = useSearchParams()

  const lists = useListsStore((s) => s.lists)
  const wotEntries = useWotStore((s) => s.entries)
  const wotMuteCounts = useWotStore((s) => s.muteCounts)

  const marmotStatus = useMarmotStore((s) => s.status)
  const marmotError = useMarmotStore((s) => s.error)
  const marmotKeyPackagePublished = useMarmotStore((s) => s.keyPackagePublished)
  const marmotRelayListPublished = useMarmotStore((s) => s.keyPackageRelayListPublished)
  const marmotKeyPackageOwner = useMarmotStore((s) => s.keyPackageOwner)
  const marmotGroups = useMarmotStore((s) => s.groups)
  const marmotMessagesByPeer = useMarmotStore((s) => s.messagesByPeer)
  const marmotMessagesByGroup = useMarmotStore((s) => s.messagesByGroup)
  const marmotPeerKpStatus = useMarmotStore((s) => s.peerKeyPackageStatus)
  const initMarmot = useMarmotStore((s) => s.initMarmot)
  const publishMarmotKeyPackage = useMarmotStore((s) => s.publishKeyPackage)
  const refreshMarmotOwner = useMarmotStore((s) => s.refreshKeyPackageOwner)
  const checkPeerMarmotKeyPackage = useMarmotStore((s) => s.checkPeerKeyPackage)
  const sendMarmotDirect = useMarmotStore((s) => s.sendDirectMessage)

  const cordnStatus = useCordnStore((s) => s.status)
  const cordnRooms = useCordnStore((s) => s.rooms)
  const cordnOutboundJoins = useCordnStore((s) => s.outboundJoins)
  const initCordn = useCordnStore((s) => s.initCordn)
  const createCordnRoom = useCordnStore((s) => s.createRoom)
  const requestJoinCordnRoom = useCordnStore((s) => s.requestJoinRoom)
  const pollCordnWelcomes = useCordnStore((s) => s.pollWelcomes)

  const groups = useGroupsStore((s) => s.groups)
  const groupMetadataByKey = useGroupsStore((s) => s.metadataByKey)
  const groupRosterByKey = useGroupsStore((s) => s.rosterByKey)
  const groupMessagesByKey = useGroupsStore((s) => s.messagesByKey)
  const groupReactionsByKey = useGroupsStore((s) => s.reactionsByKey)
  const groupConnectionByKey = useGroupsStore((s) => s.connectionByKey)
  const groupsLoading = useGroupsStore((s) => s.loading)
  const groupSending = useGroupsStore((s) => s.sending)
  const discoveredGroups = useGroupsStore((s) => s.discoveredGroups)
  const discoveryLoading = useGroupsStore((s) => s.discoveryLoading)
  const discoveryRelayStatus = useGroupsStore((s) => s.discoveryRelayStatus)
  const fetchSubscribedGroups = useGroupsStore((s) => s.fetchSubscribedGroups)
  const subscribeGroupChat = useGroupsStore((s) => s.subscribeGroupChat)
  const sendGroupMessage = useGroupsStore((s) => s.sendGroupMessage)
  const sendGroupReaction = useGroupsStore((s) => s.sendGroupReaction)
  const deleteGroupMessage = useGroupsStore((s) => s.deleteGroupMessage)
  const discoverGroups = useGroupsStore((s) => s.discoverGroups)
  const seedGroupMetadata = useGroupsStore((s) => s.seedGroupMetadata)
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
    () => (rawPeer ? parseDmConversationRoute(rawPeer) : null),
    [rawPeer],
  )
  const activeRoomParticipants = useMemo(
    () => (activePeer ? parseDmRoomKey(activePeer) : null),
    [activePeer],
  )
  const isActiveGroupDm = Boolean(activeRoomParticipants)

  const [activeTab, setActiveTab] = useState<ChatTab>('inbox')
  const [lastDmTab, setLastDmTab] = useState<DmTrustBucket>('inbox')
  const isGroupsSection = activeTab === 'groups'
  const isFiremailSection = activeTab === 'firemail'
  const isForumsSection = activeTab === 'forums'
  const isSpecialRightSection = isFiremailSection || isForumsSection
  const [chatLayout, setChatLayout] = useState<'stream' | 'bubbles'>(() => {
    if (typeof localStorage === 'undefined') return 'stream'
    return localStorage.getItem('firewisp_chat_layout_v1') === 'bubbles' ? 'bubbles' : 'stream'
  })
  const [experimentalProtocols, setExperimentalProtocols] = useState<boolean>(() => {
    if (typeof localStorage === 'undefined') return true
    return localStorage.getItem('firewisp_chat_experimental_v1') !== '0'
  })
  const [chatSettingsOpen, setChatSettingsOpen] = useState(false)
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null)
  const [firemailCompose, setFiremailCompose] = useState<{
    open: boolean
    seed?: FiremailComposeSeed | null
  }>({ open: false, seed: null })
  const [selectedFiremailId, setSelectedFiremailId] = useState<string | null>(null)
  const [firemailMeta, setFiremailMeta] = useState<FiremailLocalMeta>(() =>
    loadFiremailMeta(pubkey ?? ''),
  )
  useEffect(() => {
    setFiremailMeta(loadFiremailMeta(pubkey ?? ''))
  }, [pubkey])
  useEffect(() => {
    if (typeof window === 'undefined') return
    const sync = () => setFiremailMeta(loadFiremailMeta(pubkey ?? ''))
    window.addEventListener(FIREMAIL_META_UPDATED_EVENT, sync)
    return () => window.removeEventListener(FIREMAIL_META_UPDATED_EVENT, sync)
  }, [pubkey])
  const visibleFiremails = useMemo(() => {
    const hidden = new Set([...firemailMeta.archivedIds, ...firemailMeta.deletedIds])
    return firemails.filter((m) => !hidden.has(m.id))
  }, [firemails, firemailMeta.archivedIds, firemailMeta.deletedIds])
  const archiveInboxFiremail = (mailId: string) => {
    if (!pubkey) return
    const cur = loadFiremailMeta(pubkey)
    if (cur.archivedIds.includes(mailId)) return
    saveFiremailMeta(pubkey, { ...cur, archivedIds: [...cur.archivedIds, mailId] })
    useNostrStore.getState().setToast('Archived Firemail')
  }
  const deleteInboxFiremail = (mailId: string) => {
    if (!pubkey) return
    const cur = loadFiremailMeta(pubkey)
    if (cur.deletedIds.includes(mailId)) return
    saveFiremailMeta(pubkey, {
      ...cur,
      deletedIds: [...cur.deletedIds, mailId],
      archivedIds: cur.archivedIds.filter((x) => x !== mailId),
      starredIds: cur.starredIds.filter((x) => x !== mailId),
    })
    useNostrStore.getState().setToast('Firemail deleted from inbox')
  }
  const [newProtocol, setNewProtocol] = useState<TransportProtocol>('nip17')
  const [sendProtocol, setSendProtocol] = useState<'nip17' | 'marmot'>('nip17')
  const [inboxProtoFilter, setInboxProtoFilter] = useState<'all' | TransportProtocol>('all')
  const [cordnInviteInput, setCordnInviteInput] = useState('')
  const [activeCordnGid, setActiveCordnGid] = useState<string | null>(null)
  const [activeMarmotGroupId, setActiveMarmotGroupId] = useState<string | null>(null)
  const [cordnCreateOpen, setCordnCreateOpen] = useState(false)
  const [cordnNewName, setCordnNewName] = useState('')
  const [cordnNewDesc, setCordnNewDesc] = useState('')
  const [cordnBusy, setCordnBusy] = useState(false)

  useEffect(() => {
    if (sendProtocol !== 'marmot' || !activePeer || isActiveGroupDm) return
    void checkPeerMarmotKeyPackage(activePeer)
  }, [sendProtocol, activePeer, isActiveGroupDm, checkPeerMarmotKeyPackage])

  // Auto-resume Marmot ONLY if this browser already has a persisted Marmot identity
  // (zero bundle cost for read-only visitors or standard NIP-17 users).
  useEffect(() => {
    if (marmotStatus !== 'idle' || !pubkey || !signer?.canEncrypt) return
    if (inboxProtoFilter === 'marmot' || hasLocalMarmotProfile(pubkey)) {
      void initMarmot()
    }
  }, [inboxProtoFilter, marmotStatus, pubkey, signer, initMarmot])

  // Passive 15-minute cached check when returning to /chat with Marmot already active
  useEffect(() => {
    if (marmotStatus !== 'ready' || !pubkey) return
    void refreshMarmotOwner()
  }, [marmotStatus, pubkey, refreshMarmotOwner])

  useEffect(() => {
    if (cordnStatus !== 'idle' || !pubkey || !signer?.canSign) return
    if (inboxProtoFilter === 'cordn' || newProtocol === 'cordn' || hasLocalCordnActivity(pubkey)) {
      void initCordn()
    }
  }, [inboxProtoFilter, newProtocol, cordnStatus, pubkey, signer, initCordn])

  const hasJoinedWelcomeCordn = useMemo(
    () => cordnRooms.some((r) => r.gid === WELCOME_FIREWISP_GID),
    [cordnRooms],
  )
  const hasPendingWelcomeCordn = useMemo(
    () => cordnOutboundJoins.some((j) => j.gid === WELCOME_FIREWISP_GID),
    [cordnOutboundJoins],
  )

  const activeCordnRoom = useMemo(
    () => (activeCordnGid ? cordnRooms.find((r) => r.gid === activeCordnGid) ?? null : null),
    [activeCordnGid, cordnRooms],
  )
  const marmotMultiGroups = useMemo(
    () => marmotGroups.filter((g) => !g.isDirect),
    [marmotGroups],
  )
  const marmotDirectPeers = useMemo(() => {
    const peerSet = new Set<string>(Object.keys(marmotMessagesByPeer))
    for (const g of marmotGroups) {
      if (g.isDirect && g.peerPubkey) {
        peerSet.add(g.peerPubkey.toLowerCase())
      }
    }
    return [...peerSet].sort((a, b) => {
      const aMsgs = marmotMessagesByPeer[a]
      const bMsgs = marmotMessagesByPeer[b]
      const aTs = aMsgs?.[aMsgs.length - 1]?.createdAt ?? 0
      const bTs = bMsgs?.[bMsgs.length - 1]?.createdAt ?? 0
      return bTs - aTs
    })
  }, [marmotGroups, marmotMessagesByPeer])
  const activeMarmotGroup = useMemo(
    () =>
      activeMarmotGroupId
        ? marmotMultiGroups.find((g) => g.id === activeMarmotGroupId) ?? null
        : null,
    [activeMarmotGroupId, marmotMultiGroups],
  )

  useEffect(() => {
    if (searchParams.get('compose') !== 'firemail') return
    const to = searchParams.get('to') || undefined
    const subject = searchParams.get('subject') || undefined
    setActiveTab('firemail')
    setFiremailCompose({ open: true, seed: { toPubkey: to, subject } })
    const next = new URLSearchParams(searchParams)
    next.delete('compose')
    next.delete('to')
    next.delete('subject')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])
  const [activeGroupKey, setActiveGroupKey] = useState<string | null>(null)
  const [listFilterQuery, setListFilterQuery] = useState('')
  const [newChatOpen, setNewChatOpen] = useState(false)
  const [newChatInitialTab, setNewChatInitialTab] = useState<NewChatTab>('dm')
  const [pendingSubjectByRoom, setPendingSubjectByRoom] = useState<Record<string, string>>({})
  const [editingRoomSubject, setEditingRoomSubject] = useState(false)
  const [roomSubjectInput, setRoomSubjectInput] = useState('')
  const [showGroupParticipants, setShowGroupParticipants] = useState(false)
  const [joinGroupOpen, setJoinGroupOpen] = useState(false)
  const [groupInput, setGroupInput] = useState('')
  const [groupError, setGroupError] = useState<string | null>(null)
  const [groupRetryNonce, setGroupRetryNonce] = useState(0)
  const [groupDraft, setGroupDraft] = useState('')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [refreshingDms, setRefreshingDms] = useState(false)
  const [mediaUploading, setMediaUploading] = useState(false)
  const [e2eFilesEnabled, setE2eFilesEnabled] = useState(true)
  const [publishingDmRelays, setPublishingDmRelays] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  // Files that failed as AES-GCM encrypted (application/octet-stream) Blossom uploads — lets the
  // error banner offer an explicit "Retry as Plain (unencrypted)" action (no silent downgrade).
  const [encryptedRetryFiles, setEncryptedRetryFiles] = useState<File[] | null>(null)
  const [blossomGalleryOpen, setBlossomGalleryOpen] = useState(false)
  const [emotePickerMode, setEmotePickerMode] = useState<
    | { type: 'composer' }
    | { type: 'react'; targetId: string; targetPubkey: string; isGroup: boolean }
    | null
  >(null)
  const [composerExpanded, setComposerExpanded] = useState(false)
  const [contactsRailOpen, setContactsRailOpen] = useState(() => {
    if (typeof localStorage === 'undefined') return false
    return localStorage.getItem('firewisp_chat_contacts_rail_v2') === '1'
  })
  const [contactsDrawerOpen, setContactsDrawerOpen] = useState(false)
  const [groupMembersOpen, setGroupMembersOpen] = useState(false)
  const [groupMembersFilter, setGroupMembersFilter] = useState('')
  const [discoverGroupsOpen, setDiscoverGroupsOpen] = useState(false)
  const [discoverySearch, setDiscoverySearch] = useState('')
  const [discoveryRelayFilter, setDiscoveryRelayFilter] = useState<string>('all')
  const [customDiscoveryRelay, setCustomDiscoveryRelay] = useState('')
  const [customDiscoveryError, setCustomDiscoveryError] = useState<string | null>(null)
  const [joiningGroupKey, setJoiningGroupKey] = useState<string | null>(null)
  const [contactsFilter, setContactsFilter] = useState('')
  const [replyTarget, setReplyTarget] = useState<ChatReplyTarget | null>(null)
  const [pendingAttachments, setPendingAttachments] = useState<PendingChatAttachment[]>([])
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null)
  const [threadSearchOpen, setThreadSearchOpen] = useState(false)
  const [threadSearchQuery, setThreadSearchQuery] = useState('')
  const [threadSearchIdx, setThreadSearchIdx] = useState(0)
  const [isNearBottom, setIsNearBottom] = useState(true)
  const [unseenBelowCount, setUnseenBelowCount] = useState(0)
  const [entryReadCutoff, setEntryReadCutoff] = useState<{ peer: string; cutoff: number } | null>(
    null,
  )
  const [revealedMediaUrls, setRevealedMediaUrls] = useState<Set<string>>(() => new Set())
  const [lightboxMedia, setLightboxMedia] = useState<MediaAttachment | null>(null)
  const [chatMeta, setChatMeta] = useState<ChatMetaState>(() =>
    pubkey ? loadChatMeta(pubkey) : { lastReadByPeer: {}, acceptedPeers: [] },
  )
  const [chatPrefs, setChatPrefs] = useState<ChatPrefsState>(() =>
    pubkey ? loadChatPrefs(pubkey) : { pinnedThreads: [], mutedThreads: [] },
  )

  const scrollViewportRef = useRef<HTMLDivElement>(null)
  const threadBottomRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const emoteBtnRef = useRef<HTMLButtonElement>(null)
  const reactAnchorRef = useRef<HTMLElement | null>(null)
  const prevThreadKeyRef = useRef<string | null>(null)
  const prevMsgCountRef = useRef(0)
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const pendingAttachmentsRef = useRef<PendingChatAttachment[]>([])
  pendingAttachmentsRef.current = pendingAttachments

  const revokeAttachmentPreview = (att: PendingChatAttachment) => {
    if (att.previewUrl) {
      URL.revokeObjectURL(att.previewUrl)
    }
  }

  useEffect(() => {
    return () => {
      pendingAttachmentsRef.current.forEach(revokeAttachmentPreview)
    }
  }, [])

  useEffect(() => {
    setDraft('')
    setGroupDraft('')
    setActiveGroupKey(null)
    setReplyTarget(null)
    setPendingAttachments((prev) => {
      prev.forEach(revokeAttachmentPreview)
      return []
    })
    setHighlightedMsgId(null)
    setThreadSearchOpen(false)
    setThreadSearchQuery('')
    setThreadSearchIdx(0)
    setPendingSubjectByRoom({})
    setEditingRoomSubject(false)
    setShowGroupParticipants(false)
    setEntryReadCutoff(null)
    setSendError(null)
    setGroupError(null)
    setRevealedMediaUrls(new Set())
    if (pubkey) {
      setChatMeta(loadChatMeta(pubkey))
      setChatPrefs(loadChatPrefs(pubkey))
      void fetchSubscribedGroups(pubkey)
    } else {
      setChatMeta({ lastReadByPeer: {}, acceptedPeers: [] })
      setChatPrefs({ pinnedThreads: [], mutedThreads: [] })
    }
  }, [pubkey, fetchSubscribedGroups])

  useEffect(() => {
    if (!pubkey || typeof window === 'undefined') return
    const syncMeta = () => {
      setChatMeta(loadChatMeta(pubkey))
      setChatPrefs(loadChatPrefs(pubkey))
    }
    window.addEventListener('fw-chat-meta-updated', syncMeta)
    return () => window.removeEventListener('fw-chat-meta-updated', syncMeta)
  }, [pubkey])

  useEffect(() => {
    if (!signer?.canEncrypt) return
    return subscribeDms()
  }, [signer, subscribeDms])

  useEffect(() => {
    if (!activePeer) return
    const targets = activeRoomParticipants ?? [activePeer]
    const missing = targets.filter((pk) => !profiles[pk])
    if (missing.length > 0) {
      void fetchProfiles(missing)
    }
  }, [activePeer, activeRoomParticipants, profiles, fetchProfiles])

  useEffect(() => {
    if (activePeer) {
      setActiveGroupKey(null)
      setActiveCordnGid(null)
      setActiveMarmotGroupId(null)
      setDiscoverGroupsOpen(false)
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
  const pinnedThreadSet = useMemo(() => new Set(chatPrefs.pinnedThreads), [chatPrefs.pinnedThreads])
  const mutedThreadSet = useMemo(() => new Set(chatPrefs.mutedThreads), [chatPrefs.mutedThreads])

  const conversations = useMemo(
    () => groupDmConversations(dms, mutedSet, chatMeta.hiddenBeforeByPeer),
    [dms, mutedSet, chatMeta.hiddenBeforeByPeer],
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
      if (!mutedThreadSet.has(conv.peerPubkey)) {
        unreadByBucket[bucket] += unread
      }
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
    mutedThreadSet,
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

  const activeMessages = useMemo(() => {
    const base = activeConversation?.messages ?? []
    if (!activePeer || isActiveGroupDm) return base
    const marmotList = marmotMessagesByPeer[activePeer.toLowerCase()] ?? []
    if (marmotList.length === 0) return base
    const merged: DecryptedDm[] = [
      ...base,
      ...marmotList.map((m) => ({
        id: m.id,
        wrapId: `marmot:${m.groupId}:${m.id}`,
        senderPubkey: m.senderPubkey,
        recipientPubkey: m.senderPubkey === pubkey?.toLowerCase() ? activePeer : (pubkey?.toLowerCase() ?? ''),
        peerPubkey: activePeer,
        kind: 14 as const,
        content: m.content,
        createdAt: m.createdAt,
        tags: [['marmot', '1']],
        sealVerified: true as const,
      })),
    ]
    merged.sort((a, b) => a.createdAt - b.createdAt)
    return merged
  }, [activeConversation?.messages, activePeer, isActiveGroupDm, marmotMessagesByPeer, pubkey])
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
    if (
      activeRoomParticipants
        ? activeRoomParticipants.some((pk) => favoritesSet.has(pk) || followSet.has(pk)) ||
          acceptedSet.has(activePeer)
        : favoritesSet.has(activePeer) || followSet.has(activePeer) || acceptedSet.has(activePeer)
    ) {
      return 'inbox'
    }
    return null
  }, [
    activePeer,
    activeRoomParticipants,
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

  useEffect(() => {
    if (!pubkey || !activePeer) {
      setEntryReadCutoff(null)
      return
    }
    const stored = loadChatMeta(pubkey)
    setEntryReadCutoff({
      peer: activePeer,
      cutoff: stored.lastReadByPeer[activePeer] ?? 0,
    })
  }, [pubkey, activePeer])

  // Mark active DM thread read when viewing or receiving new messages (NIP-17 and 1:1 Marmot)
  useEffect(() => {
    if (!pubkey || !activePeer) return
    const marmotPeerMsgs = !isActiveGroupDm ? marmotMessagesByPeer[activePeer.toLowerCase()] : undefined
    const latestMarmotAt = marmotPeerMsgs?.[marmotPeerMsgs.length - 1]?.createdAt ?? 0
    const latestThreadAt = Math.max(activeConversation?.latestAt ?? 0, latestMarmotAt)
    if (latestThreadAt === 0) return
    const prevRead = chatMeta.lastReadByPeer[activePeer] ?? 0
    if (prevRead >= latestThreadAt) return
    const latestAt = Math.max(latestThreadAt, Math.floor(Date.now() / 1000))
    const nextMeta: ChatMetaState = {
      ...chatMeta,
      lastReadByPeer: {
        ...chatMeta.lastReadByPeer,
        [activePeer]: latestAt,
      },
    }
    setChatMeta(nextMeta)
    saveChatMeta(pubkey, nextMeta)
  }, [pubkey, activePeer, isActiveGroupDm, activeConversation, marmotMessagesByPeer, chatMeta])

  const currentThreadKey = activeGroupKey
    ? `group:${activeGroupKey}`
    : activePeer
      ? `dm:${activePeer}`
      : null
  const currentMessageCount = activeGroupKey ? activeGroupMessages.length : activeMessages.length

  useEffect(() => {
    if (!currentThreadKey) {
      prevThreadKeyRef.current = null
      prevMsgCountRef.current = 0
      return
    }
    const threadChanged = prevThreadKeyRef.current !== currentThreadKey
    const prevCount = prevMsgCountRef.current
    prevThreadKeyRef.current = currentThreadKey
    prevMsgCountRef.current = currentMessageCount

    if (threadChanged) {
      setIsNearBottom(true)
      setUnseenBelowCount(0)
      requestAnimationFrame(() => {
        threadBottomRef.current?.scrollIntoView({ behavior: 'auto' })
      })
      return
    }

    if (currentMessageCount > prevCount) {
      if (isNearBottom) {
        threadBottomRef.current?.scrollIntoView({ behavior: 'smooth' })
      } else {
        setUnseenBelowCount((c) => c + (currentMessageCount - prevCount))
      }
    }
  }, [currentThreadKey, currentMessageCount, isNearBottom])

  useEffect(() => {
    setSendError(null)
    setEmotePickerMode(null)
    setThreadSearchOpen(false)
    setThreadSearchQuery('')
    setThreadSearchIdx(0)
    setEditingRoomSubject(false)
    setShowGroupParticipants(false)
    setGroupMembersOpen(false)
    setGroupMembersFilter('')
    if (activePeer || activeGroupKey) {
      setNewChatOpen(false)
      setDiscoverGroupsOpen(false)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [activePeer, activeGroupKey])

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    }
  }, [])

  const dmById = useMemo(() => {
    const map: Record<string, DecryptedDm> = {}
    for (const dm of activeMessages) map[dm.id] = dm
    return map
  }, [activeMessages])

  const groupMsgById = useMemo(() => {
    const map: Record<string, Nip29GroupMessage> = {}
    for (const msg of activeGroupMessages) map[msg.id] = msg
    return map
  }, [activeGroupMessages])

  const activeGroupReactions = activeGroupKey ? groupReactionsByKey[activeGroupKey] ?? {} : {}

  const unreadDividerMsgId = useMemo(() => {
    if (!pubkey || !activePeer || !entryReadCutoff || entryReadCutoff.peer !== activePeer) {
      return null
    }
    if (entryReadCutoff.cutoff <= 0) return null
    const myPk = pubkey.toLowerCase()
    const firstUnread = activeMessages.find(
      (dm) => dm.senderPubkey.toLowerCase() !== myPk && dm.createdAt > entryReadCutoff.cutoff,
    )
    return firstUnread?.id ?? null
  }, [pubkey, activePeer, entryReadCutoff, activeMessages])

  const filteredConvs = useMemo(() => {
    if (activeTab === 'groups' || activeTab === 'firemail' || activeTab === 'forums') return []
    const list = bucketed.byBucket[activeTab]
    const needle = listFilterQuery.trim().toLowerCase()
    const matched = !needle
      ? list
      : list.filter(({ conv }) => {
          const title =
            conv.isGroup && conv.participants?.length
              ? formatGroupDmTitle(conv.participants, profiles, conv.subject).toLowerCase()
              : formatPeerLabel(conv.peerPubkey, profiles[conv.peerPubkey]).toLowerCase()
          const preview = formatDmLastMessagePreview(conv.lastMessage).toLowerCase()
          return (
            title.includes(needle) ||
            conv.peerPubkey.includes(needle) ||
            conv.lastMessage.content.toLowerCase().includes(needle) ||
            preview.includes(needle)
          )
        })
    return [...matched].sort((a, b) => {
      const aPinned = pinnedThreadSet.has(a.conv.peerPubkey) ? 1 : 0
      const bPinned = pinnedThreadSet.has(b.conv.peerPubkey) ? 1 : 0
      if (bPinned !== aPinned) return bPinned - aPinned
      return b.conv.latestAt - a.conv.latestAt
    })
  }, [activeTab, bucketed.byBucket, listFilterQuery, profiles, pinnedThreadSet])

  const filteredGroups = useMemo(() => {
    const needle = listFilterQuery.trim().toLowerCase()
    const matched = !needle
      ? groups
      : groups.filter((g) => {
          const key = makeGroupKey(g.relay, g.id)
          const meta = groupMetadataByKey[key]
          const title = (meta?.name || g.name || g.id).toLowerCase()
          return (
            title.includes(needle) ||
            g.relay.toLowerCase().includes(needle) ||
            g.id.toLowerCase().includes(needle)
          )
        })
    return [...matched].sort((a, b) => {
      const aPinned = pinnedThreadSet.has(`group:${makeGroupKey(a.relay, a.id)}`) ? 1 : 0
      const bPinned = pinnedThreadSet.has(`group:${makeGroupKey(b.relay, b.id)}`) ? 1 : 0
      return bPinned - aPinned
    })
  }, [groups, groupMetadataByKey, listFilterQuery, pinnedThreadSet])

  const threadSearchMatches = useMemo(() => {
    if (!threadSearchOpen || !threadSearchQuery.trim()) return []
    if (activeGroupKey) {
      return findMatchingMessageIds(activeGroupMessages, threadSearchQuery)
    }
    return findMatchingMessageIds(
      activeMessages.map((dm) => ({
        id: dm.id,
        content: dm.kind === KIND_DM_FILE ? '' : dm.content,
        fileName: dm.encryptedFile?.fileName,
      })),
      threadSearchQuery,
    )
  }, [threadSearchOpen, threadSearchQuery, activeGroupKey, activeGroupMessages, activeMessages])

  useEffect(() => {
    setThreadSearchIdx(0)
  }, [threadSearchQuery, currentThreadKey])

  const activeGroupRoster = activeGroupKey ? groupRosterByKey[activeGroupKey] : undefined
  const isActiveGroupAdmin = Boolean(
    pubkey && activeGroupRoster?.admins.some((a) => a.pubkey === pubkey.toLowerCase()),
  )
  const rosterSummary = useMemo(() => {
    const admins = activeGroupRoster?.admins ?? []
    const adminSet = new Set(admins.map((a) => a.pubkey))
    const membersOnly = (activeGroupRoster?.members ?? []).filter((pk) => !adminSet.has(pk))
    const fallbackActive =
      admins.length === 0 && membersOnly.length === 0
        ? [...new Set(activeGroupMessages.map((m) => m.pubkey.toLowerCase()))]
        : []
    const totalCount =
      admins.length + membersOnly.length > 0
        ? admins.length + membersOnly.length
        : fallbackActive.length
    const needle = groupMembersFilter.trim().toLowerCase()
    const matchPk = (pk: string) => {
      if (!needle) return true
      const p = profiles[pk]
      const label = (p?.display_name || p?.name || '').toLowerCase()
      return label.includes(needle) || pk.includes(needle)
    }
    return {
      admins: admins.filter((a) => matchPk(a.pubkey)),
      membersOnly: membersOnly.filter(matchPk),
      fallbackActive: fallbackActive.filter(matchPk),
      totalCount,
      hasPublishedRoster: admins.length + membersOnly.length > 0,
    }
  }, [activeGroupRoster, activeGroupMessages, groupMembersFilter, profiles])

  const activeMentionChatters = useMemo(() => {
    if (activeGroupKey) {
      return [
        ...new Set([
          ...(activeGroupRoster?.admins.map((a) => a.pubkey) ?? []),
          ...(activeGroupRoster?.members ?? []),
          ...activeGroupMessages.slice(-40).map((m) => m.pubkey.toLowerCase()),
        ]),
      ]
    }
    if (activeRoomParticipants) {
      return [
        ...new Set([
          ...activeRoomParticipants,
          ...activeMessages.slice(-30).map((m) => m.senderPubkey.toLowerCase()),
        ]),
      ]
    }
    return activePeer ? [activePeer] : []
  }, [
    activeGroupKey,
    activeGroupRoster,
    activeGroupMessages,
    activeRoomParticipants,
    activeMessages,
    activePeer,
  ])

  const subscribedGroupKeys = useMemo(
    () => new Set(groups.map((g) => makeGroupKey(g.relay, g.id))),
    [groups],
  )

  const discoveryFollowsCount = useMemo(
    () => discoveredGroups.filter((g) => g.followerCount > 0).length,
    [discoveredGroups],
  )

  const filteredDiscoveredGroups = useMemo(() => {
    const needle = discoverySearch.trim().toLowerCase()
    return discoveredGroups.filter((g) => {
      if (discoveryRelayFilter === 'follows' && g.followerCount === 0) return false
      if (
        discoveryRelayFilter !== 'all' &&
        discoveryRelayFilter !== 'follows' &&
        g.relay.toLowerCase() !== discoveryRelayFilter.toLowerCase()
      ) {
        return false
      }
      if (!needle) return true
      return (
        g.name.toLowerCase().includes(needle) ||
        g.id.toLowerCase().includes(needle) ||
        g.relay.toLowerCase().includes(needle) ||
        (g.about && g.about.toLowerCase().includes(needle))
      )
    })
  }, [discoveredGroups, discoveryRelayFilter, discoverySearch])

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

  if (!signer?.canEncrypt && activeTab !== 'groups' && activeTab !== 'forums') {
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

  const activeProfile = activePeer && !isActiveGroupDm ? profiles[activePeer] : undefined
  const activeGroupDmSubject =
    activePeer && isActiveGroupDm
      ? (pendingSubjectByRoom[activePeer] ?? activeConversation?.subject ?? '')
      : ''
  const activePeerName = activePeer
    ? isActiveGroupDm && activeRoomParticipants
      ? formatGroupDmTitle(activeRoomParticipants, profiles, activeGroupDmSubject)
      : formatPeerLabel(activePeer, activeProfile)
    : ''
  const isThreadSelected = Boolean(
    newChatOpen ||
      activePeer ||
      activeGroup ||
      activeCordnRoom ||
      activeMarmotGroup ||
      discoverGroupsOpen ||
      isSpecialRightSection,
  )
  const scopedReplyTarget =
    replyTarget && currentThreadKey && replyTarget.threadKey === currentThreadKey
      ? replyTarget
      : null

  const toggleContactsRail = () => {
    setContactsRailOpen((prev) => {
      const next = !prev
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem('firewisp_chat_contacts_rail_v2', next ? '1' : '0')
        } catch {
          // ignore storage errors
        }
      }
      return next
    })
  }

  const openGroupDiscovery = () => {
    setActiveGroupKey(null)
    setActiveTab('groups')
    setDiscoverGroupsOpen(true)
    if (activePeer) {
      navigate('/chat')
    }
    if (discoveredGroups.length === 0 && !discoveryLoading) {
      void discoverGroups({ follows })
    }
  }

  const handleScanCustomRelay = async () => {
    const normalized = normalizeDiscoveryRelayInput(customDiscoveryRelay)
    if (!normalized) {
      setCustomDiscoveryError("Enter a valid public relay host or wss:// URL (e.g. pyramid.fiatjaf.com)")
      return
    }
    setCustomDiscoveryError(null)
    setCustomDiscoveryRelay('')
    setDiscoveryRelayFilter(normalized)
    try {
      await discoverGroups({ customRelay: normalized, follows })
    } catch (err) {
      setCustomDiscoveryError(err instanceof Error ? err.message : 'Failed to scan relay')
    }
  }

  const handleJoinDiscoveredGroup = async (g: Nip29DiscoveredGroup) => {
    const key = makeGroupKey(g.relay, g.id)
    if (subscribedGroupKeys.has(key)) {
      setDiscoverGroupsOpen(false)
      setActiveTab('groups')
      setActiveGroupKey(key)
      navigate('/chat')
      return
    }
    setJoiningGroupKey(key)
    try {
      seedGroupMetadata(g)
      const ok = await addGroup({ id: g.id, relay: g.relay, name: g.name })
      if (ok) {
        setDiscoverGroupsOpen(false)
        setActiveTab('groups')
        setActiveGroupKey(key)
        navigate('/chat')
        useNostrStore.getState().setToast(`Joined ${g.name}`)
      }
    } catch (err) {
      useNostrStore
        .getState()
        .setToast(err instanceof Error ? err.message : 'Failed to join group')
    } finally {
      setJoiningGroupKey(null)
    }
  }

  const handleDeleteGroupMessage = async (targetMessageId: string) => {
    if (!activeGroup) return
    try {
      await deleteGroupMessage(activeGroup, targetMessageId)
      useNostrStore.getState().setToast('Message deleted')
    } catch (err) {
      useNostrStore
        .getState()
        .setToast(err instanceof Error ? err.message : 'Failed to delete group message')
    }
  }

  const togglePinThread = (threadPrefKey: string) => {
    if (!pubkey) return
    const exists = pinnedThreadSet.has(threadPrefKey)
    const nextPinned = exists
      ? chatPrefs.pinnedThreads.filter((k) => k !== threadPrefKey)
      : [threadPrefKey, ...chatPrefs.pinnedThreads]
    const nextPrefs: ChatPrefsState = { ...chatPrefs, pinnedThreads: nextPinned }
    setChatPrefs(nextPrefs)
    saveChatPrefs(pubkey, nextPrefs)
    useNostrStore.getState().setToast(exists ? 'Conversation unpinned' : 'Conversation pinned')
  }

  const toggleMuteThread = (threadPrefKey: string) => {
    if (!pubkey) return
    const exists = mutedThreadSet.has(threadPrefKey)
    const nextMuted = exists
      ? chatPrefs.mutedThreads.filter((k) => k !== threadPrefKey)
      : [threadPrefKey, ...chatPrefs.mutedThreads]
    const nextPrefs: ChatPrefsState = { ...chatPrefs, mutedThreads: nextMuted }
    setChatPrefs(nextPrefs)
    saveChatPrefs(pubkey, nextPrefs)
    useNostrStore.getState().setToast(exists ? 'Notifications unmuted' : 'Conversation muted')
  }

  const stepThreadSearch = (delta: number) => {
    if (threadSearchMatches.length === 0) return
    const nextIdx =
      (threadSearchIdx + delta + threadSearchMatches.length) % threadSearchMatches.length
    setThreadSearchIdx(nextIdx)
    const targetId = threadSearchMatches[nextIdx]
    if (targetId) jumpToMessage(targetId)
  }

  const removePendingAttachment = (url: string) => {
    setPendingAttachments((prev) => {
      const removed = prev.find((p) => p.url === url)
      if (removed) revokeAttachmentPreview(removed)
      return prev.filter((p) => p.url !== url)
    })
  }

  const handleThreadScroll = () => {
    const el = scrollViewportRef.current
    if (!el) return
    const near = el.scrollHeight - el.scrollTop - el.clientHeight < 140
    setIsNearBottom(near)
    if (near && unseenBelowCount > 0) {
      setUnseenBelowCount(0)
    }
  }

  const jumpToBottom = () => {
    setIsNearBottom(true)
    setUnseenBelowCount(0)
    threadBottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }

  const jumpToMessage = (messageId: string) => {
    const el = document.getElementById(`msg-${messageId}`)
    if (!el) {
      useNostrStore.getState().setToast('Original message is outside loaded history')
      return
    }
    el.scrollIntoView({ behavior: 'smooth', block: 'center' })
    setHighlightedMsgId(messageId)
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current)
    highlightTimerRef.current = setTimeout(() => setHighlightedMsgId(null), 1600)
  }

  const handleSend = async () => {
    if (!activePeer || sending) return
    if (sendProtocol === 'marmot') {
      if (isActiveGroupDm) {
        setSendError('Switch to E2E for NIP-17 multi-participant DMs, or start a 1:1 Marmot chat.')
        return
      }
      const textPart = draft.trim()
      if (!textPart) return
      if (containsNsecSecret(textPart)) {
        setSendError(NSEC_BLOCK_MESSAGE)
        return
      }
      setSendError(null)
      setSending(true)
      try {
        await sendMarmotDirect(activePeer, textPart)
        setDraft('')
        if (scopedReplyTarget) setReplyTarget(null)
        requestAnimationFrame(() => inputRef.current?.focus())
      } catch (err) {
        setSendError(err instanceof Error ? err.message : 'Failed to send Marmot MLS message')
      } finally {
        setSending(false)
      }
      return
    }
    const encryptedFiles = pendingAttachments.filter((a) => Boolean(a.encryptedFile))
    const plainUrls = pendingAttachments.filter((a) => !a.encryptedFile).map((a) => a.url)
    const textPart = draft.trim()
    const combined = [textPart, ...plainUrls].filter(Boolean).join('\n').trim()
    if (!combined && encryptedFiles.length === 0) return
    if (combined && containsNsecSecret(combined)) {
      setSendError(NSEC_BLOCK_MESSAGE)
      return
    }
    const pendingSubject =
      isActiveGroupDm && pendingSubjectByRoom[activePeer]
        ? pendingSubjectByRoom[activePeer].trim()
        : undefined
    setSendError(null)
    setSending(true)
    try {
      let usedReplyId = scopedReplyTarget?.id
      for (const att of encryptedFiles) {
        if (!att.encryptedFile) continue
        await sendDmFile(activePeer, att.encryptedFile, {
          replyToId: usedReplyId,
          ...(pendingSubject ? { subject: pendingSubject } : {}),
        })
        usedReplyId = undefined
      }
      if (combined) {
        await sendDm(activePeer, combined, {
          replyToId: usedReplyId,
          ...(pendingSubject ? { subject: pendingSubject } : {}),
        })
      }
      if (pendingSubject && activePeer) {
        setPendingSubjectByRoom((prev) => {
          const next = { ...prev }
          delete next[activePeer]
          return next
        })
      }
      setDraft('')
      setPendingAttachments((prev) => {
        prev.forEach(revokeAttachmentPreview)
        return []
      })
      if (scopedReplyTarget) setReplyTarget(null)
      requestAnimationFrame(() => inputRef.current?.focus())
    } catch (err) {
      setSendError(err instanceof Error ? err.message : 'Failed to send encrypted message')
    } finally {
      setSending(false)
    }
  }

  const handleSendGroup = async () => {
    if (!activeGroup || groupSending) return
    const textPart = groupDraft.trim()
    const attachmentPart = pendingAttachments.map((a) => a.url).join('\n')
    const combined = [textPart, attachmentPart].filter(Boolean).join('\n').trim()
    if (!combined) return
    if (containsNsecSecret(combined)) {
      setSendError(NSEC_BLOCK_MESSAGE)
      return
    }
    setSendError(null)
    try {
      await sendGroupMessage(
        activeGroup,
        combined,
        scopedReplyTarget ? { replyTo: { id: scopedReplyTarget.id, pubkey: scopedReplyTarget.pubkey } } : undefined,
      )
      setGroupDraft('')
      setPendingAttachments((prev) => {
        prev.forEach(revokeAttachmentPreview)
        return []
      })
      if (scopedReplyTarget) setReplyTarget(null)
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

  const handleRefreshDms = async () => {
    if (refreshingDms) return
    setRefreshingDms(true)
    try {
      const { foundCount, relayCount } = await refreshDms()
      useNostrStore
        .getState()
        .setToast(
          foundCount > 0
            ? `Checked ${relayCount} relays — ${foundCount} new ${foundCount === 1 ? 'message' : 'messages'}`
            : `Inbox up to date (${relayCount} relays checked)`,
        )
    } catch (err) {
      useNostrStore
        .getState()
        .setToast(err instanceof Error ? err.message : 'Failed to refresh inbox')
    } finally {
      setRefreshingDms(false)
    }
  }

  const handleDeleteConversation = (peerKey: string, latestAt: number, peerName: string) => {
    if (!pubkey) return
    const cleanPeer = peerKey.toLowerCase()
    const cutoff = Math.max(latestAt, Math.floor(Date.now() / 1000))
    const nextMeta: ChatMetaState = {
      ...chatMeta,
      lastReadByPeer: {
        ...chatMeta.lastReadByPeer,
        [cleanPeer]: Math.max(chatMeta.lastReadByPeer[cleanPeer] ?? 0, cutoff),
      },
      hiddenBeforeByPeer: {
        ...(chatMeta.hiddenBeforeByPeer ?? {}),
        [cleanPeer]: latestAt,
      },
    }
    setChatMeta(nextMeta)
    saveChatMeta(pubkey, nextMeta)
    if (activePeer === cleanPeer) {
      navigate('/chat')
    }
    useNostrStore.getState().setToast(`Removed ${peerName} from chat list`)
  }

  const appendPendingAttachment = (att: PendingChatAttachment) => {
    const cleanUrl = sanitizePublicHttpsUrl(att.url)
    if (!cleanUrl) {
      revokeAttachmentPreview(att)
      return
    }
    setPendingAttachments((prev) => {
      if (prev.some((p) => p.url === cleanUrl) || prev.length >= 4) {
        revokeAttachmentPreview(att)
        return prev
      }
      return [...prev, { ...att, url: cleanUrl }]
    })
  }

  const handleUploadFiles = async (files: FileList | File[] | null, opts?: { forcePlain?: boolean }) => {
    if (!files || files.length === 0) return
    if (!signer?.canSign) {
      openAuthModal()
      return
    }
    const useEncryptedDmFile = Boolean(activePeer) && !activeGroup && e2eFilesEnabled && !opts?.forcePlain
    // The explicit "Retry as Plain (unencrypted)" consent path keeps the user's original file list
    // unfiltered — a non-media encrypted file must not dead-end on the image/video filter.
    const list = useEncryptedDmFile || opts?.forcePlain
      ? Array.from(files)
      : Array.from(files).filter(
          (f) => f.type.startsWith('image/') || f.type.startsWith('video/'),
        )
    if (list.length === 0) {
      useNostrStore.getState().setToast('Pick an image or video to upload via Blossom')
      return
    }
    setSendError(null)
    setEncryptedRetryFiles(null)
    setMediaUploading(true)
    try {
      for (const file of list.slice(0, 3)) {
        if (useEncryptedDmFile) {
          const encrypted = await encryptFileForNip17(file, file.type, file.name)
          const res = await uploadToBlossom(
            encrypted.ciphertextBlob,
            'application/octet-stream',
            signer,
            blossomServers,
            fetch,
          )
          const hostLabel = formatBlossomHost(res.server)
          const previewKind = classifySafeEncryptedPreview(encrypted.meta.mimeType)
          const previewUrl =
            previewKind === 'image' ? URL.createObjectURL(encrypted.plaintextBlob) : undefined
          appendPendingAttachment({
            url: res.url,
            kind: previewKind,
            server: hostLabel,
            encryptedFile: { ...encrypted.meta, url: res.url },
            previewUrl,
            fileName: encrypted.meta.fileName || file.name,
          })
          useNostrStore.getState().setToast(formatBlossomUploadToast(res, 'Encrypted & uploaded'))
        } else {
          const res = await uploadToBlossom(
            file,
            file.type || 'application/octet-stream',
            signer,
            blossomServers,
            fetch,
          )
          const hostLabel = formatBlossomHost(res.server)
          appendPendingAttachment({
            url: res.url,
            kind: file.type.startsWith('video/') ? 'video' : 'image',
            server: hostLabel,
          })
          useNostrStore.getState().setToast(formatBlossomUploadToast(res))
        }
      }
      requestAnimationFrame(() => inputRef.current?.focus())
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Blossom upload failed'
      setSendError(msg)
      if (useEncryptedDmFile && isEncryptedBlobUploadUnsupportedError(err)) {
        setEncryptedRetryFiles(list)
      }
      useNostrStore.getState().setToast(msg)
    } finally {
      setMediaUploading(false)
    }
  }

  const retryEncryptedAsPlain = () => {
    const files = encryptedRetryFiles
    if (!files || files.length === 0) return
    setEncryptedRetryFiles(null)
    void handleUploadFiles(files, { forcePlain: true })
  }

  const handleReactDm = async (targetMessageId: string, emoji: string, emojiUrl?: string) => {
    if (!activePeer) return
    try {
      await sendDmReaction(activePeer, targetMessageId, emoji, emojiUrl)
    } catch (err) {
      useNostrStore
        .getState()
        .setToast(err instanceof Error ? err.message : 'Failed to send reaction')
    }
  }

  const handleReactGroup = async (
    targetMessageId: string,
    targetPubkey: string,
    emoji: string,
    emojiUrl?: string,
  ) => {
    if (!activeGroup) return
    try {
      await sendGroupReaction(activeGroup, targetMessageId, targetPubkey, emoji, emojiUrl)
    } catch (err) {
      useNostrStore
        .getState()
        .setToast(err instanceof Error ? err.message : 'Failed to send group reaction')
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

  const handleEmoteSelect = (em: EmoteDef) => {
    const token = em.kind === 'unicode' ? em.unicode : `:${em.shortcode}:`
    if (emotePickerMode?.type === 'react') {
      const emojiUrl = em.kind === 'unicode' ? undefined : em.publicUrl
      if (emotePickerMode.isGroup) {
        void handleReactGroup(
          emotePickerMode.targetId,
          emotePickerMode.targetPubkey,
          token,
          emojiUrl,
        )
      } else {
        void handleReactDm(emotePickerMode.targetId, token, emojiUrl)
      }
      setEmotePickerMode(null)
      return
    }
    if (activeGroup) {
      setGroupDraft((prev) => (prev ? `${prev}${prev.endsWith(' ') ? '' : ' '}${token} ` : `${token} `))
    } else {
      setDraft((prev) => (prev ? `${prev}${prev.endsWith(' ') ? '' : ' '}${token} ` : `${token} `))
    }
    setEmotePickerMode(null)
    requestAnimationFrame(() => inputRef.current?.focus())
  }

  const contactsAsideBody = (
    <>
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
            placeholder="Quick search contacts…"
            className="w-full pl-8 pr-7 py-1.5 bg-fw-surface-1 text-xs text-fw-text focus:outline-none"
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
                    setContactsDrawerOpen(false)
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
    </>
  )

  const liveDmRelayCount = userDmRelays.filter(
    (u) => relayStatuses[u] === 'connected' || relayStatuses[u.replace(/\/+$/, '')] === 'connected',
  ).length
  const wotPubkeysList = useMemo(
    () =>
      Object.entries(wotEntries)
        .filter(([pk, entry]) => !mutedSet.has(pk.toLowerCase()) && entry.vouches >= wotMinVouches)
        .sort((a, b) => b[1].vouches - a[1].vouches)
        .slice(0, 60)
        .map(([pk]) => pk.toLowerCase()),
    [wotEntries, mutedSet, wotMinVouches],
  )

  const openWideNewChat = (tab: NewChatTab = 'dm') => {
    setNewChatInitialTab(tab)
    if (isFiremailSection || isForumsSection || isGroupsSection) {
      setActiveTab(lastDmTab)
    }
    setActiveGroupKey(null)
    setActiveCordnGid(null)
    setActiveMarmotGroupId(null)
    setDiscoverGroupsOpen(false)
    setNewChatOpen(true)
  }

  const newChatStageEl = (
    <NewChatStage
      pubkey={pubkey}
      initialTab={newChatInitialTab}
      experimentalProtocols={experimentalProtocols}
      profiles={profiles}
      sortedContacts={sortedContacts}
      favoritePubkeys={lists[FAVORITES_LIST_DTAG]?.members ?? []}
      followSet={followSet}
      mutedSet={mutedSet}
      wotPubkeys={wotPubkeysList}
      marmotPeerKpStatus={marmotPeerKpStatus}
      marmotDirectPeers={marmotDirectPeers}
      hasJoinedWelcomeCordn={hasJoinedWelcomeCordn}
      hasPendingWelcomeCordn={hasPendingWelcomeCordn}
      welcomeRoomName={WELCOME_FIREWISP_ROOM_NAME}
      welcomeInviteCode={WELCOME_FIREWISP_INVITE_CODE}
      cordnBusy={cordnBusy}
      onSelectProtocol={(proto) => {
        setNewProtocol(proto)
        if (proto === 'nip17' || proto === 'marmot') setSendProtocol(proto)
      }}
      onStartDirectChat={(peerPk, proto) => {
        setSendProtocol(proto)
        setNewChatOpen(false)
        setActiveGroupKey(null)
        setActiveCordnGid(null)
        setActiveMarmotGroupId(null)
        navigate(`/chat/${encodeURIComponent(peerPk)}`)
      }}
      onStartGroupDm={(peerPks, subject) => {
        const roomKey = makeDmRoomKey(peerPks, pubkey)
        if (!roomKey) return
        const cleanSubj = subject.replace(/\s+/g, ' ').trim().slice(0, 120)
        if (cleanSubj) {
          setPendingSubjectByRoom((prev) => ({ ...prev, [roomKey]: cleanSubj }))
        }
        setSendProtocol('nip17')
        setNewChatOpen(false)
        setActiveGroupKey(null)
        setActiveCordnGid(null)
        setActiveMarmotGroupId(null)
        navigate(`/chat/${encodeURIComponent(roomKey)}`)
      }}
      onComposeFiremail={(seed) => {
        setNewChatOpen(false)
        setFiremailCompose({ open: true, seed })
      }}
      onRequestJoinCordn={async (inviteOrId) => {
        setCordnBusy(true)
        try {
          await requestJoinCordnRoom(inviteOrId)
          setNewChatOpen(false)
          setInboxProtoFilter('cordn')
          useNostrStore
            .getState()
            .setToast('Join request sent to Cordn room — waiting for admin approval')
        } catch (err) {
          useNostrStore
            .getState()
            .setToast(err instanceof Error ? err.message : 'Failed to request Cordn join')
        } finally {
          setCordnBusy(false)
        }
      }}
      onCreateCordnRoom={async (name, description) => {
        setCordnBusy(true)
        try {
          const room = await createCordnRoom({ name, description })
          setNewChatOpen(false)
          setInboxProtoFilter('cordn')
          setActiveGroupKey(null)
          setActiveMarmotGroupId(null)
          navigate('/chat')
          setActiveCordnGid(room.gid)
          useNostrStore
            .getState()
            .setToast(`Created "${room.name}" — copy & share the cordn1… invite link`)
        } catch (err) {
          useNostrStore
            .getState()
            .setToast(err instanceof Error ? err.message : 'Failed to create room')
        } finally {
          setCordnBusy(false)
        }
      }}
      onClose={() => setNewChatOpen(false)}
      showCloseButton={newChatOpen}
    />
  )

  const getInboxTrustTag = (peerPk: string): { label: string; cls: string } => {
    const clean = peerPk.toLowerCase()
    if (favoritesSet.has(clean)) {
      return { label: '★ Fav', cls: 'bg-amber-500/15 text-fw-zap-text' }
    }
    if (followSet.has(clean)) {
      return { label: 'Follow', cls: 'bg-fw-surface-2 text-fw-muted' }
    }
    const vouches = wotEntries[clean]?.vouches ?? 0
    if (vouches >= Math.max(1, wotMinVouches)) {
      return { label: 'WoT', cls: 'bg-fw-primary/15 text-fw-accent-text' }
    }
    return { label: 'Req', cls: 'bg-fw-surface-2 text-fw-muted' }
  }

  return (
    <div className="h-[calc(100dvh-52px-5rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] md:h-dvh flex overflow-hidden">
      {/* Nested Chat Navigation Rail (desktop lg+; hidden in Firemail which provides its own dedicated Folder Rail) */}
      {!isFiremailSection && (
      <aside
        data-testid="chat-nav-rail"
        className="hidden lg:flex flex-col justify-between w-52 shrink-0 border-r border-fw-outline-variant bg-fw-surface-0 px-3 py-4 min-h-0"
      >
        <div className="flex-1 overflow-y-auto fw-no-scrollbar space-y-4">
          <div className="px-2 flex items-baseline justify-between gap-2">
            <h1 className="font-extrabold text-lg tracking-tight text-fw-text">Chat</h1>
            <button
              type="button"
              onClick={() => setChatSettingsOpen(true)}
              title="Manage DM inbox relays (kind: 10050) & chat settings"
              className={`text-[10px] font-bold cursor-pointer hover:underline ${
                userDmRelays.length > 0 ? 'text-fw-success-text' : 'text-fw-warning-text'
              }`}
            >
              {userDmRelays.length > 0
                ? `${liveDmRelayCount}/${userDmRelays.length} live`
                : 'No DM relays'}
            </button>
          </div>

          {/* Direct Messages tree */}
          <div className="space-y-0.5">
            <button
              type="button"
              onClick={() => {
                setActiveTab('inbox')
                setLastDmTab('inbox')
                setInboxProtoFilter('all')
                setNewChatOpen(false)
                setJoinGroupOpen(false)
                setDiscoverGroupsOpen(false)
                setActiveGroupKey(null)
              }}
              className={`w-full px-2.5 py-1.5 text-left text-xs font-bold flex items-center justify-between transition cursor-pointer ${
                !isGroupsSection && !isFiremailSection && !isForumsSection
                  ? 'bg-fw-primary-container text-fw-accent-text'
                  : 'text-fw-text-secondary hover:bg-fw-surface-2 hover:text-fw-text'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <MessageSquare className="w-3.5 h-3.5 shrink-0" />
                <span>Direct Messages</span>
              </span>
              {totalUnreadCount > 0 && (
                <span className="px-1.5 py-0.5 bg-fw-primary text-fw-on-primary text-[9px] font-bold tabular-nums">
                  {totalUnreadCount > 99 ? '99+' : totalUnreadCount}
                </span>
              )}
            </button>
            {(
              [
                {
                  id: 'inbox',
                  label: 'Inbox',
                  badge: inboxProtoFilter === 'all' ? 'All' : undefined,
                  count: bucketed.unreadByBucket.inbox,
                },
                {
                  id: 'wot',
                  label: 'Web of Trust',
                  count: bucketed.unreadByBucket.wot || bucketed.byBucket.wot.length,
                },
                {
                  id: 'requests',
                  label: 'Requests',
                  count: bucketed.byBucket.requests.length,
                },
              ] as Array<{
                id: 'inbox' | 'wot' | 'requests'
                label: string
                count: number
                badge?: string
              }>
            ).map((sub) => {
              const active =
                !isGroupsSection &&
                !isFiremailSection &&
                !isForumsSection &&
                activeTab === sub.id &&
                inboxProtoFilter === 'all'
              return (
                <button
                  key={sub.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(sub.id)
                    setLastDmTab(sub.id)
                    setInboxProtoFilter('all')
                    setNewChatOpen(false)
                    setJoinGroupOpen(false)
                    setDiscoverGroupsOpen(false)
                    setActiveGroupKey(null)
                  }}
                  className={`w-full pl-7 pr-2.5 py-1 text-left text-xs flex items-center justify-between transition cursor-pointer ${
                    active
                      ? 'text-fw-text font-semibold'
                      : 'text-fw-muted hover:text-fw-text'
                  }`}
                >
                  <span>{sub.label}</span>
                  {sub.count > 0 ? (
                    <span className="text-[10px] font-bold tabular-nums text-fw-accent-text">
                      {sub.count > 99 ? '99+' : sub.count}
                    </span>
                  ) : sub.badge && active ? (
                    <span className="text-[10px] font-bold text-fw-accent-text">{sub.badge}</span>
                  ) : null}
                </button>
              )
            })}
          </div>

          {/* Protocols filter */}
          <div className="space-y-0.5">
            <div className="px-2.5 pb-1 text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted">
              Protocols
            </div>
            {(
              [
                {
                  id: 'nip17' as const,
                  label: 'E2E (NIP-17)',
                  dot: 'bg-amber-400',
                  count: conversations.length,
                },
                ...(experimentalProtocols
                  ? [
                      {
                        id: 'marmot' as const,
                        label: 'Marmot MLS',
                        dot: 'bg-emerald-400',
                        lock: true,
                        count: marmotDirectPeers.length + marmotMultiGroups.length,
                      },
                      {
                        id: 'cordn' as const,
                        label: 'Cordn Rooms',
                        dot: 'bg-violet-400',
                        count: cordnRooms.length,
                      },
                    ]
                  : []),
              ] as Array<{
                id: TransportProtocol
                label: string
                dot: string
                lock?: boolean
                count: number
              }>
            ).map((p) => {
              const active =
                !isGroupsSection &&
                !isFiremailSection &&
                !isForumsSection &&
                inboxProtoFilter === p.id
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(lastDmTab)
                    setInboxProtoFilter(p.id)
                    setNewChatOpen(false)
                    setJoinGroupOpen(false)
                    setDiscoverGroupsOpen(false)
                    setActiveGroupKey(null)
                  }}
                  className={`w-full px-2.5 py-1 text-left text-xs flex items-center justify-between transition cursor-pointer ${
                    active
                      ? 'bg-fw-surface-2 text-fw-text font-semibold'
                      : 'text-fw-muted hover:text-fw-text hover:bg-fw-surface-1'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 min-w-0">
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${p.dot}`} />
                    <span className="truncate">{p.label}</span>
                    {p.lock && <Lock className="w-3 h-3 text-emerald-400 shrink-0" />}
                  </span>
                  {p.count > 0 && (
                    <span className="text-[10px] tabular-nums text-fw-muted">{p.count}</span>
                  )}
                </button>
              )
            })}
          </div>

          {/* Spaces: Firemail, Forums, NIP-29 Groups */}
          <div className="space-y-0.5">
            <div className="px-2.5 pb-1 text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted">
              Spaces
            </div>
            <button
              type="button"
              onClick={() => {
                setActiveTab('firemail')
                setNewChatOpen(false)
                setJoinGroupOpen(false)
                setDiscoverGroupsOpen(false)
                setActiveGroupKey(null)
              }}
              className={`w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between transition cursor-pointer ${
                isFiremailSection
                  ? 'bg-sky-500/15 text-sky-400 font-bold'
                  : 'text-fw-text-secondary hover:bg-fw-surface-1 hover:text-fw-text'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Mail className="w-3.5 h-3.5 shrink-0" />
                <span>Firemail</span>
              </span>
              {visibleFiremails.length > 0 && (
                <span className="text-[10px] tabular-nums text-fw-muted">{visibleFiremails.length}</span>
              )}
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('forums')
                setNewChatOpen(false)
                setJoinGroupOpen(false)
                setDiscoverGroupsOpen(false)
                setActiveGroupKey(null)
              }}
              className={`w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between transition cursor-pointer ${
                isForumsSection
                  ? 'bg-fw-primary-container text-fw-accent-text font-bold'
                  : 'text-fw-text-secondary hover:bg-fw-surface-1 hover:text-fw-text'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Landmark className="w-3.5 h-3.5 shrink-0" />
                <span>Forums</span>
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTab('groups')
                setNewChatOpen(false)
                setContactsDrawerOpen(false)
              }}
              className={`w-full px-2.5 py-1.5 text-left text-xs flex items-center justify-between transition cursor-pointer ${
                isGroupsSection
                  ? 'bg-fw-primary-container text-fw-accent-text font-bold'
                  : 'text-fw-text-secondary hover:bg-fw-surface-1 hover:text-fw-text'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span>NIP-29 Groups</span>
              </span>
              {groups.length > 0 && (
                <span className="text-[10px] tabular-nums text-fw-muted">{groups.length}</span>
              )}
            </button>
          </div>

          {/* Elevated New Chat CTA (~3/4 up rail, directly below Spaces instead of buried at bottom) */}
          <div className="pt-2">
            <button
              type="button"
              onClick={() => openWideNewChat(inboxProtoFilter === 'marmot' ? 'marmot' : inboxProtoFilter === 'cordn' ? 'cordn' : 'dm')}
              data-testid="rail-new-chat-btn"
              className="w-full py-2.5 px-3 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-extrabold tracking-wide inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New Chat</span>
            </button>
          </div>

          {/* Relay Inbox quick status */}
          <div className="space-y-0.5 pt-1 border-t border-fw-outline-variant/60">
            <div className="px-2.5 pt-2 pb-1 text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted">
              Relay Inbox
            </div>
            {userDmRelays.slice(0, 3).map((r) => {
              const up =
                relayStatuses[r] === 'connected' ||
                relayStatuses[r.replace(/\/+$/, '')] === 'connected'
              return (
                <div
                  key={r}
                  className="px-2.5 py-0.5 text-[11px] text-fw-muted flex items-center justify-between gap-1.5"
                >
                  <span className="truncate font-mono">{r.replace(/^wss?:\/\//, '')}</span>
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      up ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                  />
                </div>
              )
            })}
            <button
              type="button"
              onClick={() => setChatSettingsOpen(true)}
              className="w-full px-2.5 py-1 text-left text-[11px] text-fw-muted hover:text-fw-accent-text transition cursor-pointer flex items-center justify-between"
            >
              <span>Manage DM relays →</span>
              <Settings className="w-3 h-3 shrink-0" />
            </button>
          </div>
        </div>
      </aside>
      )}

      {/* Middle pane: Clean Thread Column (hidden in Firemail/Forums so they use the full width without an empty DM placeholder) */}
      {!isSpecialRightSection && (
      <section
        className={`${
          isThreadSelected ? 'hidden md:flex' : 'flex'
        } flex-col w-full md:w-80 lg:w-[340px] shrink-0 border-r border-fw-outline-variant bg-fw-surface-0 min-h-0`}
      >
        <div className="lg:hidden border-b border-fw-outline-variant shrink-0">
          <div className="px-3.5 pt-3 pb-2 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <h1 className="font-bold text-base truncate">Chat</h1>
              {!isGroupsSection ? (
                <span
                  className="px-1.5 py-0.5 bg-emerald-500/15 text-[10px] font-semibold text-fw-success-text inline-flex items-center gap-1 shrink-0"
                  title="NIP-17 / NIP-44 gift-wrapped direct messages with strict seal verification"
                >
                  <ShieldCheck className="w-3 h-3" />
                  <span>NIP-17 · NIP-44</span>
                </span>
              ) : (
                <span
                  className="px-1.5 py-0.5 bg-fw-surface-2 text-[10px] font-semibold text-fw-accent-text inline-flex items-center gap-1 shrink-0"
                  title="NIP-29 relay-hosted group chats"
                >
                  <Users className="w-3 h-3" />
                  <span>NIP-29</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {isGroupsSection ? (
                <button
                  type="button"
                  onClick={() => {
                    setJoinGroupOpen((o) => !o)
                    setGroupError(null)
                  }}
                  className={`px-2.5 py-1 text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer ${
                    joinGroupOpen
                      ? 'bg-fw-primary/20 text-fw-accent-text'
                      : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-text'
                  }`}
                >
                  {joinGroupOpen ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                  <span>{joinGroupOpen ? 'Close' : 'Join'}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => openWideNewChat()}
                  className="px-2.5 py-1 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-bold inline-flex items-center gap-1 transition cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New</span>
                </button>
              )}
            </div>
          </div>

          {/* Primary section switch: DMs | Mail | Forums | Groups (square, borderless) */}
          <div className="px-2.5 pb-2 grid grid-cols-4 gap-0.5 text-[11px]">
            <button
              type="button"
              aria-pressed={!isGroupsSection && !isFiremailSection && !isForumsSection}
              onClick={() => {
                setActiveTab(lastDmTab)
                setJoinGroupOpen(false)
                setDiscoverGroupsOpen(false)
                setActiveGroupKey(null)
              }}
              className={`py-1.5 px-1.5 font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                !isGroupsSection && !isFiremailSection && !isForumsSection
                  ? 'bg-fw-primary text-fw-on-primary'
                  : 'bg-fw-surface-1 text-fw-muted hover:text-fw-text hover:bg-fw-surface-2'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
              <span>DMs</span>
              {totalUnreadCount > 0 && (
                <span className="px-1 text-[9px] tabular-nums bg-black/20">
                  {totalUnreadCount > 99 ? '99+' : totalUnreadCount}
                </span>
              )}
            </button>
            <button
              type="button"
              aria-pressed={isFiremailSection}
              onClick={() => {
                setActiveTab('firemail')
                setNewChatOpen(false)
                setJoinGroupOpen(false)
                setDiscoverGroupsOpen(false)
                setActiveGroupKey(null)
              }}
              className={`py-1.5 px-1.5 font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                isFiremailSection
                  ? 'bg-sky-500 text-black'
                  : 'bg-fw-surface-1 text-fw-muted hover:text-fw-text hover:bg-fw-surface-2'
              }`}
            >
              <Mail className="w-3.5 h-3.5 shrink-0" />
              <span>Mail</span>
              {visibleFiremails.length > 0 && (
                <span className="px-1 text-[9px] tabular-nums bg-black/20">
                  {visibleFiremails.length > 99 ? '99+' : visibleFiremails.length}
                </span>
              )}
            </button>
            <button
              type="button"
              aria-pressed={isForumsSection}
              onClick={() => {
                setActiveTab('forums')
                setNewChatOpen(false)
                setJoinGroupOpen(false)
                setDiscoverGroupsOpen(false)
                setActiveGroupKey(null)
              }}
              className={`py-1.5 px-1.5 font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                isForumsSection
                  ? 'bg-orange-500 text-black'
                  : 'bg-fw-surface-1 text-fw-muted hover:text-fw-text hover:bg-fw-surface-2'
              }`}
            >
              <Landmark className="w-3.5 h-3.5 shrink-0" />
              <span>Forums</span>
            </button>
            <button
              type="button"
              aria-pressed={isGroupsSection}
              onClick={() => {
                setActiveTab('groups')
                setNewChatOpen(false)
                setContactsDrawerOpen(false)
              }}
              className={`py-1.5 px-1.5 font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                isGroupsSection
                  ? 'bg-fw-primary text-fw-on-primary'
                  : 'bg-fw-surface-1 text-fw-muted hover:text-fw-text hover:bg-fw-surface-2'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>Groups</span>
            </button>
          </div>

          {/* Section-specific utility bar (square, borderless) */}
          <div className="px-2.5 pb-2 flex flex-wrap items-center gap-1">
            {isGroupsSection ? (
              <button
                type="button"
                onClick={() => {
                  if (discoverGroupsOpen) {
                    setDiscoverGroupsOpen(false)
                  } else {
                    openGroupDiscovery()
                  }
                }}
                title="Discover public NIP-29 groups"
                className={`px-2.5 py-1 text-[11px] font-medium inline-flex items-center gap-1 transition cursor-pointer ${
                  discoverGroupsOpen
                    ? 'bg-fw-primary/20 text-fw-accent-text'
                    : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-text-secondary hover:text-fw-text'
                }`}
              >
                <Compass className="w-3.5 h-3.5 text-fw-accent-text" />
                <span>Discover groups</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void handleRefreshDms()}
                  disabled={refreshingDms}
                  title="Recheck relays for new messages"
                  aria-label="Refresh chat inbox"
                  className="px-2 py-1 bg-fw-surface-1 hover:bg-fw-surface-2 disabled:opacity-50 text-[11px] font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1 transition cursor-pointer"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 text-fw-accent-text ${
                      refreshingDms ? 'animate-spin' : ''
                    }`}
                  />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={() => setChatSettingsOpen(true)}
                  title="Manage DM inbox relays (kind: 10050) & chat settings"
                  aria-label="Manage DM inbox relays and chat settings"
                  className="px-2 py-1 bg-fw-surface-1 hover:bg-fw-surface-2 text-[11px] font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1 transition cursor-pointer"
                >
                  <Radio className="w-3.5 h-3.5 text-fw-accent-text" />
                  <span>Manage DM</span>
                  {userDmRelays.length > 0 && (
                    <span className="tabular-nums opacity-80">({userDmRelays.length})</span>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setChatSettingsOpen(true)}
                  title="Chat settings (layout, Firemail bridge, cache)"
                  aria-label="Open chat settings"
                  className="p-1.5 bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-muted hover:text-fw-text transition cursor-pointer"
                >
                  <Settings className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={toggleContactsRail}
                  aria-pressed={contactsRailOpen}
                  aria-label={contactsRailOpen ? 'Hide contacts rail' : 'Show contacts rail'}
                  title={contactsRailOpen ? 'Hide contacts rail' : 'Show contacts rail'}
                  className={`hidden lg:inline-flex px-2 py-1 text-[11px] font-medium items-center gap-1 transition cursor-pointer ${
                    contactsRailOpen
                      ? 'bg-fw-primary/15 text-fw-accent-text'
                      : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-text-secondary hover:text-fw-text'
                  }`}
                >
                  {contactsRailOpen ? (
                    <PanelRightClose className="w-3.5 h-3.5" />
                  ) : (
                    <PanelRightOpen className="w-3.5 h-3.5" />
                  )}
                  <span>Contacts</span>
                </button>
                <button
                  type="button"
                  onClick={() => setContactsDrawerOpen((o) => !o)}
                  aria-pressed={contactsDrawerOpen}
                  aria-label={contactsDrawerOpen ? 'Hide contacts' : 'Show contacts'}
                  title={contactsDrawerOpen ? 'Hide contacts' : 'Show contacts'}
                  className={`inline-flex lg:hidden px-2 py-1 text-[11px] font-medium items-center gap-1 transition cursor-pointer ${
                    contactsDrawerOpen
                      ? 'bg-fw-primary/15 text-fw-accent-text'
                      : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-text-secondary hover:text-fw-text'
                  }`}
                >
                  {contactsDrawerOpen ? (
                    <PanelRightClose className="w-3.5 h-3.5" />
                  ) : (
                    <PanelRightOpen className="w-3.5 h-3.5" />
                  )}
                  <span>Contacts</span>
                </button>
                {totalUnreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    title="Mark all conversations read"
                    aria-label="Mark all conversations read"
                    className="ml-auto px-2 py-1 bg-fw-surface-1 hover:bg-fw-surface-2 text-[11px] font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1 transition cursor-pointer"
                  >
                    <CheckCheck className="w-3.5 h-3.5 text-fw-success-text" />
                    <span>Mark read</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {/* DM Trust Tabs (mobile/tablet < lg; desktop lg+ uses the Nested Chat Rail) */}
        {!isGroupsSection && !isSpecialRightSection && (
          <div
            role="tablist"
            aria-label="Chat categories"
            className="lg:hidden px-2 py-1.5 border-b border-fw-outline-variant bg-fw-surface-1 grid grid-cols-3 gap-0.5 shrink-0 text-[11px]"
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
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={activeTab === t.id}
                onClick={() => {
                  setActiveTab(t.id)
                  setLastDmTab(t.id)
                  setJoinGroupOpen(false)
                }}
                className={`px-1.5 py-1.5 font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
                  activeTab === t.id
                    ? 'bg-fw-primary text-fw-on-primary'
                    : 'text-fw-muted hover:text-fw-text hover:bg-fw-surface-2'
                }`}
              >
                <span className="truncate">{t.label}</span>
                {t.count > 0 && (
                  <span
                    className={`px-1 text-[9px] tabular-nums ${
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
        )}

        {/* Protocol filter (mobile/tablet < lg; desktop lg+ uses the Nested Chat Rail) */}
        {!isGroupsSection && !isSpecialRightSection && (
          <div
            role="group"
            aria-label="Filter inbox by protocol"
            className="lg:hidden px-2 py-1.5 border-b border-fw-outline-variant bg-fw-surface-0 grid grid-cols-5 gap-0.5 shrink-0 text-[10px]"
          >
            {(
              [
                { id: 'all' as const, label: 'All', activeCls: 'bg-fw-surface-3 text-fw-text' },
                { id: 'nip17' as const, label: 'E2E', activeCls: 'bg-amber-500/20 text-amber-300' },
                { id: 'firemail' as const, label: 'Mail', activeCls: 'bg-sky-500/20 text-sky-400' },
                ...(experimentalProtocols
                  ? [
                      { id: 'marmot' as const, label: 'Marmot', activeCls: 'bg-emerald-500/20 text-emerald-400' },
                      { id: 'cordn' as const, label: 'Cordn', activeCls: 'bg-violet-500/20 text-violet-300' },
                    ]
                  : []),
              ] satisfies Array<{ id: 'all' | TransportProtocol; label: string; activeCls: string }>
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={inboxProtoFilter === f.id}
                onClick={() => setInboxProtoFilter(f.id)}
                className={`py-1 px-1 font-semibold transition cursor-pointer ${
                  inboxProtoFilter === f.id
                    ? f.activeCls
                    : 'bg-fw-surface-1 text-fw-muted hover:text-fw-text hover:bg-fw-surface-2'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}

        {/* Search conversations / groups + quiet desktop refresh/actions */}
        {!isSpecialRightSection && (
          <div className="px-3 py-2.5 border-b border-fw-outline-variant shrink-0 flex items-center gap-1.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-3.5 h-3.5 text-fw-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={listFilterQuery}
                onChange={(e) => setListFilterQuery(e.target.value)}
                placeholder={
                  activeTab === 'groups'
                    ? 'Search groups…'
                    : inboxProtoFilter === 'marmot'
                      ? 'Search Marmot MLS…'
                      : inboxProtoFilter === 'cordn'
                        ? 'Search Cordn rooms…'
                        : 'Search Inbox…'
                }
                className="w-full pl-8 pr-7 py-1.5 bg-fw-surface-1 border border-fw-outline-variant/60 focus:border-fw-primary text-xs text-fw-text focus:outline-none"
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
            {isGroupsSection ? (
              <div className="hidden lg:flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => (discoverGroupsOpen ? setDiscoverGroupsOpen(false) : openGroupDiscovery())}
                  title="Discover public NIP-29 groups"
                  className="p-1.5 bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-accent-text cursor-pointer transition"
                >
                  <Compass className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setJoinGroupOpen((o) => !o)
                    setGroupError(null)
                  }}
                  title="Join NIP-29 group by ID"
                  className="p-1.5 bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-text cursor-pointer transition"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            ) : (
              <div className="hidden lg:flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleRefreshDms()}
                  disabled={refreshingDms}
                  title="Refresh inbox from relays"
                  aria-label="Refresh chat inbox"
                  className="p-1.5 bg-fw-surface-1 hover:bg-fw-surface-2 disabled:opacity-50 text-fw-text-secondary hover:text-fw-text cursor-pointer transition"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${refreshingDms ? 'animate-spin' : ''}`} />
                </button>
                {totalUnreadCount > 0 && (
                  <button
                    type="button"
                    onClick={handleMarkAllRead}
                    title="Mark all read"
                    aria-label="Mark all conversations read"
                    className="p-1.5 bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-success-text cursor-pointer transition"
                  >
                    <CheckCheck className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {/* NIP-17 kind:10050 warning banner */}
        {!isGroupsSection && !isSpecialRightSection && userDmRelays.length === 0 && (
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
              className="px-2 py-1 bg-amber-500/20 hover:bg-amber-500/30 font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50 shrink-0"
            >
              {publishingDmRelays ? 'Publishing…' : 'Publish DM Relays'}
            </button>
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
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={openGroupDiscovery}
                    className="px-3 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Compass className="w-3.5 h-3.5" />
                    <span>Discover groups</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setJoinGroupOpen(true)}
                    className="px-3 py-1.5 rounded-lg bg-fw-primary/15 hover:bg-fw-primary/25 border border-fw-primary/40 text-xs font-semibold text-fw-accent-text cursor-pointer"
                  >
                    Join by ID
                  </button>
                </div>
              </div>
            ) : (
              filteredGroups.map((g) => {
                const key = makeGroupKey(g.relay, g.id)
                const prefKey = `group:${key}`
                const isPinned = pinnedThreadSet.has(prefKey)
                const isMuted = mutedThreadSet.has(prefKey)
                const meta = groupMetadataByKey[key]
                const title = meta?.name || g.name || g.id
                const isSelected = activeGroupKey === key && !activePeer
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setDiscoverGroupsOpen(false)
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
                      <div className="flex items-center justify-between gap-1.5">
                        <span className="text-sm font-semibold text-fw-text truncate">{title}</span>
                        <div className="flex items-center gap-1 shrink-0">
                          {isPinned && <Pin className="w-3 h-3 text-fw-accent-text" />}
                          {isMuted && <BellOff className="w-3 h-3 text-fw-muted" />}
                          {meta?.isPrivate && (
                            <Lock className="w-3 h-3 text-fw-warning-text" />
                          )}
                        </div>
                      </div>
                      <p className="text-[11px] text-fw-muted truncate mt-0.5">
                        {getHostname(g.relay)} · #{g.id}
                      </p>
                    </div>
                  </button>
                )
              })
            )
          ) : inboxProtoFilter === 'cordn' ? (
            <div className="divide-y divide-fw-outline-variant">
              <div className="p-3 bg-fw-surface-1/60 space-y-2">
                <div className="flex items-center justify-between gap-1.5 text-[11px]">
                  <span className="font-semibold text-violet-300">
                    {cordnStatus === 'loading' ? 'Loading Cordn MLS…' : 'Cordn MLS Rooms'}
                  </span>
                  <button
                    type="button"
                    disabled={cordnBusy}
                    onClick={async () => {
                      setCordnBusy(true)
                      try {
                        const joined = await pollCordnWelcomes()
                        useNostrStore
                          .getState()
                          .setToast(
                            joined.length > 0
                              ? `Joined ${joined.length} Cordn room${joined.length === 1 ? '' : 's'}!`
                              : 'No pending Cordn welcomes yet',
                          )
                      } catch (err) {
                        useNostrStore
                          .getState()
                          .setToast(err instanceof Error ? err.message : 'Failed checking welcomes')
                      } finally {
                        setCordnBusy(false)
                      }
                    }}
                    className="px-2 py-1 bg-fw-surface-0 hover:bg-fw-surface-2 text-fw-text-secondary font-semibold cursor-pointer disabled:opacity-50"
                  >
                    Check Welcomes
                  </button>
                </div>

                {/* 1. Join an existing room via cordn1… invite link */}
                <div className="flex gap-1">
                  <input
                    type="text"
                    value={cordnInviteInput}
                    onChange={(e) => setCordnInviteInput(e.target.value)}
                    placeholder="Paste cordn1… invite link or room ID"
                    className="flex-1 min-w-0 px-2 py-1.5 bg-fw-surface-0 text-xs font-mono text-fw-text placeholder:text-fw-muted focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={!cordnInviteInput.trim() || cordnBusy}
                    onClick={async () => {
                      setCordnBusy(true)
                      try {
                        await requestJoinCordnRoom(cordnInviteInput)
                        setCordnInviteInput('')
                        useNostrStore
                          .getState()
                          .setToast('Join request sent — tap Check Welcomes once approved')
                      } catch (err) {
                        useNostrStore
                          .getState()
                          .setToast(err instanceof Error ? err.message : 'Failed to request join')
                      } finally {
                        setCordnBusy(false)
                      }
                    }}
                    className="px-2.5 py-1.5 bg-violet-500/20 hover:bg-violet-500/30 disabled:opacity-40 text-violet-300 text-xs font-semibold cursor-pointer shrink-0"
                  >
                    Join
                  </button>
                </div>

                {/* 2. Start a new Cordn chat/room directly under Paste */}
                <button
                  type="button"
                  onClick={() => setCordnCreateOpen((o) => !o)}
                  className="w-full py-1.5 bg-violet-500/20 hover:bg-violet-500/30 text-violet-300 text-xs font-semibold cursor-pointer"
                >
                  {cordnCreateOpen ? 'Close New Room Form' : '+ Start New Cordn Chat / Room'}
                </button>

                {cordnCreateOpen && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault()
                      if (!cordnNewName.trim() || cordnBusy) return
                      setCordnBusy(true)
                      try {
                        const room = await createCordnRoom({
                          name: cordnNewName,
                          description: cordnNewDesc,
                        })
                        setCordnNewName('')
                        setCordnNewDesc('')
                        setCordnCreateOpen(false)
                        setActiveGroupKey(null)
                        setActiveMarmotGroupId(null)
                        navigate('/chat')
                        setActiveCordnGid(room.gid)
                        useNostrStore
                          .getState()
                          .setToast(`Created "${room.name}" — copy & share the cordn1… invite link`)
                      } catch (err) {
                        useNostrStore
                          .getState()
                          .setToast(err instanceof Error ? err.message : 'Failed to create room')
                      } finally {
                        setCordnBusy(false)
                      }
                    }}
                    className="space-y-1.5 pt-1"
                  >
                    <input
                      type="text"
                      value={cordnNewName}
                      onChange={(e) => setCordnNewName(e.target.value)}
                      placeholder="Chat or room name…"
                      className="w-full px-2.5 py-1.5 bg-fw-surface-0 text-xs text-fw-text placeholder:text-fw-muted focus:outline-none"
                      autoFocus
                    />
                    <input
                      type="text"
                      value={cordnNewDesc}
                      onChange={(e) => setCordnNewDesc(e.target.value)}
                      placeholder="Description (optional)…"
                      className="w-full px-2.5 py-1.5 bg-fw-surface-0 text-xs text-fw-text placeholder:text-fw-muted focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!cordnNewName.trim() || cordnBusy}
                      className="w-full py-1.5 bg-violet-500 hover:bg-violet-400 disabled:opacity-40 text-black text-xs font-semibold cursor-pointer"
                    >
                      {cordnBusy ? 'Creating…' : 'Create Room & Get Invite Link'}
                    </button>
                    <p className="text-[10px] text-fw-muted leading-snug">
                      After creating, share the <span className="font-mono">cordn1…</span> invite link with the other party and approve their join request.
                    </p>
                  </form>
                )}

                {!hasJoinedWelcomeCordn && (
                  <div className="bg-fw-surface-0 p-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-fw-text">
                        {WELCOME_FIREWISP_ROOM_NAME}
                      </span>
                      <span className="px-1.5 py-0.5 bg-violet-500/20 text-violet-300 text-[9px] font-bold uppercase tracking-wider">
                        Official
                      </span>
                    </div>
                    <p className="text-[11px] text-fw-muted leading-snug">
                      {WELCOME_FIREWISP_ROOM_DESC}
                    </p>
                    {hasPendingWelcomeCordn ? (
                      <button
                        type="button"
                        disabled={cordnBusy}
                        onClick={async () => {
                          setCordnBusy(true)
                          try {
                            const joined = await pollCordnWelcomes()
                            useNostrStore
                              .getState()
                              .setToast(
                                joined.length > 0
                                  ? `Welcome to ${WELCOME_FIREWISP_ROOM_NAME}!`
                                  : 'Still awaiting admin approval — check back shortly',
                              )
                          } catch (err) {
                            useNostrStore
                              .getState()
                              .setToast(err instanceof Error ? err.message : 'Failed checking welcomes')
                          } finally {
                            setCordnBusy(false)
                          }
                        }}
                        className="w-full py-1.5 bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-40 text-amber-300 text-xs font-semibold cursor-pointer"
                      >
                        Request Sent · Check Approval
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={cordnBusy}
                        onClick={async () => {
                          setCordnBusy(true)
                          try {
                            await requestJoinCordnRoom(WELCOME_FIREWISP_INVITE_CODE)
                            useNostrStore
                              .getState()
                              .setToast(
                                `Join request sent to "${WELCOME_FIREWISP_ROOM_NAME}" — tap Check Approval once admitted`,
                              )
                          } catch (err) {
                            useNostrStore
                              .getState()
                              .setToast(err instanceof Error ? err.message : 'Failed requesting join')
                          } finally {
                            setCordnBusy(false)
                          }
                        }}
                        className="w-full py-1.5 bg-violet-500 hover:bg-violet-400 disabled:opacity-40 text-black text-xs font-semibold cursor-pointer"
                      >
                        {cordnBusy ? 'Sending request…' : `Join "${WELCOME_FIREWISP_ROOM_NAME}"`}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {cordnOutboundJoins.length > 0 && (
                <div className="p-2.5 bg-amber-500/10 text-[11px] text-amber-300 space-y-1">
                  <div className="font-semibold">Awaiting admin approval ({cordnOutboundJoins.length})</div>
                  {cordnOutboundJoins.map((pj) => (
                    <div key={pj.gid} className="font-mono text-[10px] truncate text-fw-muted">
                      Room {pj.gid.slice(0, 12)}…
                    </div>
                  ))}
                </div>
              )}

              {cordnRooms.length === 0 ? (
                <div className="p-6 text-center text-xs text-fw-muted">
                  No Cordn rooms on this browser yet. Create a room or paste a{' '}
                  <span className="font-mono">cordn1…</span> invite link above.
                </div>
              ) : (
                cordnRooms.map((room) => {
                  const isSelected = activeCordnGid === room.gid
                  return (
                    <button
                      key={`cordn:${room.gid}`}
                      type="button"
                      onClick={() => {
                        setNewChatOpen(false)
                        setActiveGroupKey(null)
                        navigate('/chat')
                        setActiveCordnGid(room.gid)
                      }}
                      className={`relative w-full px-3.5 pt-4 pb-3 flex items-center gap-2.5 text-left transition cursor-pointer ${
                        isSelected
                          ? 'bg-violet-500/15 border-l-2 border-l-violet-400'
                          : 'hover:bg-fw-surface-2/60'
                      }`}
                    >
                      <span className="absolute top-0 right-0 px-1.5 py-0.5 bg-violet-500/20 text-violet-300 text-[9px] font-bold uppercase tracking-wider leading-none pointer-events-none">
                        Cordn
                      </span>
                      <div className="w-10 h-10 bg-violet-500/15 flex items-center justify-center shrink-0 text-violet-300 font-bold text-xs">
                        MLS
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-semibold text-fw-text truncate">{room.name}</span>
                          {room.pendingRequests.length > 0 && (
                            <span className="px-1 py-0.5 bg-amber-500/25 text-amber-300 text-[9px] font-bold tabular-nums shrink-0">
                              +{room.pendingRequests.length}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-fw-muted truncate mt-0.5">
                          {room.members.length} {room.members.length === 1 ? 'member' : 'members'} · {room.lastMessagePreview}
                        </p>
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          ) : inboxProtoFilter === 'marmot' ? (
            <div className="divide-y divide-fw-outline-variant">
              <div className="p-3 bg-fw-surface-1/60 space-y-2 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <span
                      className={`font-semibold block truncate ${
                        marmotStatus === 'error' ? 'text-fw-error-text' : 'text-emerald-300'
                      }`}
                    >
                      {marmotStatus === 'loading'
                        ? 'Starting Marmot MLS…'
                        : marmotStatus === 'error'
                          ? 'Marmot MLS error'
                          : marmotKeyPackagePublished
                            ? marmotRelayListPublished
                              ? 'KeyPackage + 10051 active ✓'
                              : 'Marmot KeyPackage active ✓'
                            : 'Marmot MLS ready'}
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={marmotStatus === 'loading'}
                    onClick={async () => {
                      try {
                        await publishMarmotKeyPackage()
                        useNostrStore
                          .getState()
                          .setToast('Published Marmot KeyPackage (30443) + relay list (10051)')
                      } catch (err) {
                        useNostrStore
                          .getState()
                          .setToast(err instanceof Error ? err.message : 'Failed to publish KeyPackage')
                      }
                    }}
                    className="px-2 py-1 bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 font-semibold cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    {marmotKeyPackageOwner === 'other_device'
                      ? 'Make Active'
                      : marmotKeyPackagePublished
                        ? 'Rotate Key'
                        : 'Publish Key'}
                  </button>
                </div>
                {marmotError && (
                  <div className="p-2 bg-red-500/10 text-fw-error-text flex items-center justify-between gap-2">
                    <span className="break-words">{marmotError}</span>
                    <button
                      type="button"
                      onClick={() => void initMarmot()}
                      className="px-2 py-0.5 bg-red-500/20 hover:bg-red-500/30 font-semibold cursor-pointer shrink-0"
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!marmotError && marmotKeyPackageOwner === 'other_device' && (
                  <div className="p-2 bg-amber-500/10 text-amber-300 leading-snug">
                    Another device holds your newest KeyPackage — new invites will route there until you click <strong>Make Active</strong>.
                  </div>
                )}
                <p className="text-[10px] text-fw-muted leading-snug">
                  Single-device MLS — use E2E for multi-device sync.
                </p>
              </div>
              {marmotDirectPeers.length === 0 && marmotMultiGroups.length === 0 ? (
                <div className="p-8 text-center space-y-2">
                  <MessageSquare className="w-7 h-7 mx-auto text-emerald-400/70" />
                  <p className="text-xs text-fw-muted">
                    No Marmot MLS threads yet. Open any contact and flip the composer switch to Marmot, or accept an invite on this browser.
                  </p>
                </div>
              ) : (
                <>
                  {marmotMultiGroups.map((g) => {
                    const gMsgs = marmotMessagesByGroup[g.id] ?? []
                    const last = gMsgs[gMsgs.length - 1]
                    const isSelected = activeMarmotGroupId === g.id
                    return (
                      <button
                        key={`marmot-grp:${g.id}`}
                        type="button"
                        onClick={() => {
                          setNewChatOpen(false)
                          setActiveGroupKey(null)
                          setActiveCordnGid(null)
                          navigate('/chat')
                          setActiveMarmotGroupId(g.id)
                        }}
                        className={`relative w-full px-3.5 pt-4 pb-3 flex items-center gap-2.5 text-left transition cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-500/15 border-l-2 border-l-emerald-400'
                            : 'hover:bg-fw-surface-2/60'
                        }`}
                      >
                        <span className="absolute top-0 right-0 px-1.5 py-0.5 bg-emerald-500/20 text-emerald-300 text-[9px] font-bold uppercase tracking-wider leading-none pointer-events-none">
                          Marmot
                        </span>
                        <div className="w-10 h-10 bg-emerald-500/15 flex items-center justify-center shrink-0 text-emerald-300 font-bold text-xs">
                          <Users className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="inline-flex items-center gap-1 min-w-0 text-sm font-semibold text-fw-text">
                              <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
                              <span className="truncate">{g.name}</span>
                            </span>
                            {last && (
                              <span className="text-[10px] text-fw-muted shrink-0">
                                {formatRelativeTime(last.createdAt, { underMinuteLabel: 'now' })}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-fw-muted truncate mt-0.5">
                            {g.members.length} members{last ? ` · ${last.content}` : ''}
                          </p>
                        </div>
                      </button>
                    )
                  })}
                  {marmotDirectPeers.map((peerPk) => {
                    const msgs = marmotMessagesByPeer[peerPk] ?? []
                    const last = msgs[msgs.length - 1]
                    const peerProfile = profiles[peerPk]
                    const peerName = formatPeerLabel(peerPk, peerProfile)
                    const lastRead = chatMeta.lastReadByPeer[peerPk] ?? 0
                    const unreadCount = msgs.filter(
                      (m) => m.senderPubkey.toLowerCase() !== pubkey.toLowerCase() && m.createdAt > lastRead,
                    ).length
                    const isSelected = activePeer === peerPk
                    return (
                      <button
                        key={`marmot:${peerPk}`}
                        type="button"
                        onClick={() => {
                          setSendProtocol('marmot')
                          setNewChatOpen(false)
                          setActiveGroupKey(null)
                          setActiveCordnGid(null)
                          setActiveMarmotGroupId(null)
                          navigate(`/chat/${encodeURIComponent(peerPk)}`)
                        }}
                        className={`relative w-full px-3.5 pt-4 pb-3 flex items-center gap-2.5 text-left transition cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-500/15 border-l-2 border-l-emerald-400'
                            : 'hover:bg-fw-surface-2/60'
                        }`}
                      >
                        <span className="absolute top-0 right-0 px-1.5 py-0.5 bg-emerald-500/20 text-emerald-300 text-[9px] font-bold uppercase tracking-wider leading-none pointer-events-none">
                          Marmot
                        </span>
                        <Avatar src={peerProfile?.picture} pubkey={peerPk} name={peerName} size="md" disableHoverPreview />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="inline-flex items-center gap-1 min-w-0 text-sm font-semibold text-fw-text">
                              <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
                              <span className="truncate">{peerName}</span>
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              {unreadCount > 0 && (
                                <span className="px-1.5 py-0.5 bg-fw-primary text-fw-on-primary text-[10px] font-bold tabular-nums">
                                  {unreadCount}
                                </span>
                              )}
                              {last && (
                                <span className="text-[10px] text-fw-muted">
                                  {formatRelativeTime(last.createdAt, { underMinuteLabel: 'now' })}
                                </span>
                              )}
                            </div>
                          </div>
                          <p className="text-xs text-fw-muted truncate mt-0.5">
                            {last
                              ? `${last.senderPubkey.toLowerCase() === pubkey.toLowerCase() ? 'You: ' : ''}${last.content}`
                              : 'MLS direct session ready'}
                          </p>
                        </div>
                      </button>
                    )
                  })}
                </>
              )}
            </div>
          ) : inboxProtoFilter === 'firemail' ? (
            visibleFiremails.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <Mail className="w-7 h-7 mx-auto text-sky-400/70" />
                <p className="text-xs text-fw-muted">No Firemail messages in inbox.</p>
                <button
                  type="button"
                  onClick={() => setFiremailCompose({ open: true, seed: null })}
                  className="px-3 py-1.5 bg-sky-500/15 hover:bg-sky-500/25 text-xs font-semibold text-sky-400 cursor-pointer"
                >
                  Compose Firemail
                </button>
              </div>
            ) : (
              visibleFiremails.map((mail) => {
                const peerPk = mail.senderPubkey === pubkey.toLowerCase() ? mail.recipientPubkey : mail.senderPubkey
                const peerProfile = profiles[peerPk]
                const peerName = formatPeerLabel(peerPk, peerProfile)
                return (
                  <div
                    key={`fm:${mail.id}`}
                    className="group relative flex items-center hover:bg-fw-surface-2/60 transition"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFiremailId(mail.id)
                        setActiveTab('firemail')
                        setActiveGroupKey(null)
                      }}
                      className="flex-1 min-w-0 px-3.5 pt-4 pb-3 flex items-center gap-2.5 text-left cursor-pointer"
                    >
                      <span className="absolute top-0 right-0 px-1.5 py-0.5 bg-sky-500/20 text-sky-400 text-[9px] font-bold uppercase tracking-wider leading-none pointer-events-none">
                        Mail
                      </span>
                      <Avatar src={peerProfile?.picture} pubkey={peerPk} name={peerName} size="md" disableHoverPreview />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-semibold text-fw-text truncate">{peerName}</span>
                          <span className="text-[10px] text-fw-muted shrink-0">
                            {formatRelativeTime(mail.createdAt, { underMinuteLabel: 'now' })}
                          </span>
                        </div>
                        <p className="text-xs text-fw-muted truncate mt-0.5">{mail.subject}</p>
                      </div>
                    </button>
                    <div className="hidden group-hover:flex items-center gap-0.5 pr-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => archiveInboxFiremail(mail.id)}
                        title="Archive Firemail"
                        aria-label="Archive Firemail"
                        className="p-1.5 text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
                      >
                        <Archive className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteInboxFiremail(mail.id)}
                        title="Delete Firemail"
                        aria-label="Delete Firemail"
                        className="p-1.5 text-fw-muted hover:text-fw-error-text hover:bg-fw-error/15 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                )
              })
            )
          ) : filteredConvs.length === 0 && (inboxProtoFilter !== 'all' || (visibleFiremails.length === 0 && cordnRooms.length === 0 && marmotMultiGroups.length === 0 && marmotDirectPeers.length === 0)) ? (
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
                  className="px-3 py-1.5 bg-fw-primary/15 hover:bg-fw-primary/25 text-xs font-semibold text-fw-accent-text cursor-pointer"
                >
                  Start a conversation
                </button>
              )}
            </div>
          ) : (
            <>
              {inboxProtoFilter === 'all' &&
                marmotMultiGroups
                  .filter((g) => {
                    const q = listFilterQuery.trim().toLowerCase()
                    if (!q) return true
                    return g.name.toLowerCase().includes(q) || g.description.toLowerCase().includes(q)
                  })
                  .map((g) => {
                    const gMsgs = marmotMessagesByGroup[g.id] ?? []
                    const last = gMsgs[gMsgs.length - 1]
                    return (
                      <button
                        key={`all-marmot:${g.id}`}
                        type="button"
                        onClick={() => {
                          setNewChatOpen(false)
                          setActiveGroupKey(null)
                          setActiveCordnGid(null)
                          navigate('/chat')
                          setActiveMarmotGroupId(g.id)
                        }}
                        className={`relative w-full px-3.5 pt-4 pb-3 flex items-center gap-2.5 text-left transition cursor-pointer ${
                          activeMarmotGroupId === g.id
                            ? 'bg-emerald-500/15 border-l-2 border-l-emerald-400'
                            : 'hover:bg-fw-surface-2/60'
                        }`}
                      >
                        <span className="absolute top-0 right-0 px-1.5 py-0.5 bg-emerald-500/20 text-emerald-300 text-[9px] font-bold uppercase tracking-wider leading-none pointer-events-none">
                          Marmot
                        </span>
                        <div className="w-10 h-10 bg-emerald-500/15 flex items-center justify-center shrink-0 text-emerald-300">
                          <Users className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="inline-flex items-center gap-1 min-w-0 text-sm font-semibold text-fw-text">
                              <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
                              <span className="truncate">{g.name}</span>
                            </span>
                            {last && (
                              <span className="text-[10px] text-fw-muted shrink-0">
                                {formatRelativeTime(last.createdAt, { underMinuteLabel: 'now' })}
                              </span>
                            )}
                          </div>
                          <p className="text-xs text-fw-muted truncate mt-0.5">
                            {g.members.length} members{last ? ` · ${last.content}` : ''}
                          </p>
                        </div>
                      </button>
                    )
                  })}
              {inboxProtoFilter === 'all' &&
                activeTab === 'inbox' &&
                marmotDirectPeers
                  .filter((peerPk) => {
                    if (mutedSet.has(peerPk)) return false
                    if (filteredConvs.some((item) => item.conv.peerPubkey.toLowerCase() === peerPk)) {
                      return false
                    }
                    const q = listFilterQuery.trim().toLowerCase()
                    if (!q) return true
                    const peerName = formatPeerLabel(peerPk, profiles[peerPk]).toLowerCase()
                    const lastContent = (
                      marmotMessagesByPeer[peerPk]?.[marmotMessagesByPeer[peerPk].length - 1]
                        ?.content ?? ''
                    ).toLowerCase()
                    return peerName.includes(q) || peerPk.includes(q) || lastContent.includes(q)
                  })
                  .map((peerPk) => {
                    const msgs = marmotMessagesByPeer[peerPk] ?? []
                    const last = msgs[msgs.length - 1]
                    const peerProfile = profiles[peerPk]
                    const peerName = formatPeerLabel(peerPk, peerProfile)
                    const lastRead = chatMeta.lastReadByPeer[peerPk] ?? 0
                    const unreadCount = msgs.filter(
                      (m) => m.senderPubkey.toLowerCase() !== pubkey.toLowerCase() && m.createdAt > lastRead,
                    ).length
                    const isSelected = activePeer === peerPk
                    const isMuted = mutedThreadSet.has(peerPk)
                    const trustTag = getInboxTrustTag(peerPk)
                    return (
                      <button
                        key={`all-marmot-dm:${peerPk}`}
                        type="button"
                        onClick={() => {
                          setSendProtocol('marmot')
                          setNewChatOpen(false)
                          setActiveGroupKey(null)
                          setActiveCordnGid(null)
                          setActiveMarmotGroupId(null)
                          navigate(`/chat/${encodeURIComponent(peerPk)}`)
                        }}
                        className={`relative w-full px-3.5 pt-4 pb-3 flex items-center gap-2.5 text-left transition cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-500/15 border-l-2 border-l-emerald-400'
                            : 'hover:bg-fw-surface-2/60'
                        }`}
                      >
                        <span className="absolute top-0 right-0 px-1.5 py-0.5 bg-emerald-500/20 text-emerald-300 text-[9px] font-bold uppercase tracking-wider leading-none pointer-events-none">
                          Marmot
                        </span>
                        <Avatar
                          src={peerProfile?.picture}
                          pubkey={peerPk}
                          name={peerName}
                          size="md"
                          disableHoverPreview
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="inline-flex items-center gap-1 min-w-0 text-sm font-semibold text-fw-text">
                              <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
                              <span className="truncate">
                                <EmoteText
                                  text={peerName}
                                  emojiMap={buildEmojiMapFromRecord(peerProfile?.emojis)}
                                />
                              </span>
                              <span className={`px-1 py-0.5 text-[9px] font-bold leading-none shrink-0 ${trustTag.cls}`}>
                                {trustTag.label}
                              </span>
                            </span>
                            <div className="flex items-center gap-1 shrink-0">
                              {isMuted && <BellOff className="w-3 h-3 text-fw-muted" />}
                              {unreadCount > 0 && (
                                <span
                                  className={`px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                                    isMuted
                                      ? 'bg-fw-surface-3 text-fw-muted'
                                      : 'bg-fw-primary text-fw-on-primary'
                                  }`}
                                >
                                  {unreadCount}
                                </span>
                              )}
                              {last && (
                                <span className="text-[10px] text-fw-muted">
                                  {formatRelativeTime(last.createdAt, { underMinuteLabel: 'now' })}
                                </span>
                              )}
                            </div>
                          </div>
                          <p className="text-xs text-fw-muted truncate mt-0.5">
                            {last
                              ? `${last.senderPubkey.toLowerCase() === pubkey.toLowerCase() ? 'You: ' : ''}${last.content}`
                              : 'MLS direct session ready'}
                          </p>
                        </div>
                      </button>
                    )
                  })}
              {inboxProtoFilter === 'all' &&
                cordnRooms
                  .filter((room) => {
                    const q = listFilterQuery.trim().toLowerCase()
                    if (!q) return true
                    return (
                      room.name.toLowerCase().includes(q) ||
                      room.description.toLowerCase().includes(q)
                    )
                  })
                  .map((room) => (
                    <button
                      key={`all-cordn:${room.gid}`}
                      type="button"
                      onClick={() => {
                        setNewChatOpen(false)
                        setActiveGroupKey(null)
                        navigate('/chat')
                        setActiveCordnGid(room.gid)
                      }}
                      className={`relative w-full px-3.5 pt-4 pb-3 flex items-center gap-2.5 text-left transition cursor-pointer ${
                        activeCordnGid === room.gid
                          ? 'bg-violet-500/15 border-l-2 border-l-violet-400'
                          : 'hover:bg-fw-surface-2/60'
                      }`}
                    >
                      <span className="absolute top-0 right-0 px-1.5 py-0.5 bg-violet-500/20 text-violet-300 text-[9px] font-bold uppercase tracking-wider leading-none pointer-events-none">
                        Cordn
                      </span>
                      <div className="w-10 h-10 bg-violet-500/15 flex items-center justify-center shrink-0 text-violet-300 font-bold text-xs">
                        MLS
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-semibold text-fw-text truncate">
                            {room.name}
                          </span>
                          <span className="text-[10px] text-fw-muted shrink-0">
                            {formatRelativeTime(room.lastMessageAt, { underMinuteLabel: 'now' })}
                          </span>
                        </div>
                        <p className="text-xs text-fw-muted truncate mt-0.5">
                          {room.lastMessagePreview}
                        </p>
                      </div>
                    </button>
                  ))}
              {inboxProtoFilter === 'all' &&
                visibleFiremails
                  .filter((mail) => {
                    const q = listFilterQuery.trim().toLowerCase()
                    if (!q) return true
                    return (
                      mail.subject.toLowerCase().includes(q) ||
                      mail.from.toLowerCase().includes(q) ||
                      mail.to.toLowerCase().includes(q)
                    )
                  })
                  .slice(0, 15)
                  .map((mail) => {
                    const peerPk =
                      mail.senderPubkey === pubkey.toLowerCase()
                        ? mail.recipientPubkey
                        : mail.senderPubkey
                    const peerProfile = profiles[peerPk]
                    const peerName = formatPeerLabel(peerPk, peerProfile)
                    const trustTag = getInboxTrustTag(peerPk)
                    return (
                      <div
                        key={`all-fm:${mail.id}`}
                        className="group relative flex items-center hover:bg-fw-surface-2/60 transition"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedFiremailId(mail.id)
                            setActiveTab('firemail')
                            setActiveGroupKey(null)
                          }}
                          className="flex-1 min-w-0 px-3.5 pt-4 pb-3 flex items-center gap-2.5 text-left cursor-pointer"
                        >
                          <span className="absolute top-0 right-0 px-1.5 py-0.5 bg-sky-500/20 text-sky-400 text-[9px] font-bold uppercase tracking-wider leading-none pointer-events-none">
                            Mail
                          </span>
                          <Avatar
                            src={peerProfile?.picture}
                            pubkey={peerPk}
                            name={peerName}
                            size="md"
                            disableHoverPreview
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="inline-flex items-center gap-1 min-w-0 text-sm font-semibold text-fw-text">
                                <span className="truncate">{peerName}</span>
                                <span className={`px-1 py-0.5 text-[9px] font-bold leading-none shrink-0 ${trustTag.cls}`}>
                                  {trustTag.label}
                                </span>
                              </span>
                              <span className="text-[10px] text-fw-muted shrink-0">
                                {formatRelativeTime(mail.createdAt, { underMinuteLabel: 'now' })}
                              </span>
                            </div>
                            <p className="text-xs text-fw-muted truncate mt-0.5">{mail.subject}</p>
                          </div>
                        </button>
                        <div className="hidden group-hover:flex items-center gap-0.5 pr-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => archiveInboxFiremail(mail.id)}
                            title="Archive Firemail"
                            aria-label="Archive Firemail"
                            className="p-1.5 text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
                          >
                            <Archive className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteInboxFiremail(mail.id)}
                            title="Delete Firemail"
                            aria-label="Delete Firemail"
                            className="p-1.5 text-fw-muted hover:text-fw-error-text hover:bg-fw-error/15 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )
                  })}
              {filteredConvs.map(({ conv, unread }) => {
              const isGroupConv = Boolean(conv.isGroup && conv.participants?.length)
              const participants = conv.participants ?? []
              const firstParticipant = isGroupConv ? participants[0] : conv.peerPubkey
              const secondParticipant = isGroupConv ? participants[1] : undefined
              const peerProfile = profiles[firstParticipant]
              const peerName = isGroupConv
                ? formatGroupDmTitle(participants, profiles, conv.subject)
                : formatPeerLabel(conv.peerPubkey, peerProfile)
              const isSelected = activePeer === conv.peerPubkey
              const isPinned = pinnedThreadSet.has(conv.peerPubkey)
              const isMuted = mutedThreadSet.has(conv.peerPubkey)
              const peerMarmotList = !isGroupConv
                ? marmotMessagesByPeer[conv.peerPubkey.toLowerCase()]
                : undefined
              const lastMarmotMsg = peerMarmotList?.[peerMarmotList.length - 1]
              const isMarmotLatest = Boolean(lastMarmotMsg && lastMarmotMsg.createdAt >= conv.latestAt)
              const lastReadCutoff = chatMeta.lastReadByPeer[conv.peerPubkey] ?? 0
              const marmotUnread = peerMarmotList
                ? peerMarmotList.filter(
                    (m) =>
                      m.senderPubkey.toLowerCase() !== pubkey.toLowerCase() &&
                      m.createdAt > lastReadCutoff,
                  ).length
                : 0
              const totalUnread = unread + marmotUnread
              const displayLatestAt = isMarmotLatest && lastMarmotMsg ? lastMarmotMsg.createdAt : conv.latestAt
              const prefix = isMarmotLatest && lastMarmotMsg
                ? lastMarmotMsg.senderPubkey.toLowerCase() === pubkey.toLowerCase()
                  ? 'You: '
                  : ''
                : conv.lastMessage.senderPubkey === pubkey.toLowerCase()
                  ? 'You: '
                  : isGroupConv
                    ? `${formatPeerLabel(conv.lastMessage.senderPubkey, profiles[conv.lastMessage.senderPubkey]).split(' ')[0]}: `
                    : ''
              const lastPreview =
                isMarmotLatest && lastMarmotMsg
                  ? lastMarmotMsg.content
                  : formatDmLastMessagePreview(conv.lastMessage)
              const trustTag = !isGroupConv ? getInboxTrustTag(conv.peerPubkey) : null
              return (
                <div
                  key={conv.peerPubkey}
                  onContextMenu={(e) => {
                    e.preventDefault()
                    setContextMenu({
                      x: e.clientX,
                      y: e.clientY,
                      title: peerName,
                      items: [
                        {
                          id: 'pin',
                          label: isPinned ? 'Unpin conversation' : 'Pin conversation',
                          icon: isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />,
                          onSelect: () => togglePinThread(conv.peerPubkey),
                        },
                        {
                          id: 'mute',
                          label: isMuted ? 'Unmute conversation' : 'Mute conversation',
                          icon: isMuted ? <Bell className="w-3.5 h-3.5" /> : <BellOff className="w-3.5 h-3.5" />,
                          onSelect: () => toggleMuteThread(conv.peerPubkey),
                        },
                        ...(!isGroupConv
                          ? [
                              {
                                id: 'firemail',
                                label: 'Send Firemail',
                                icon: <Mail className="w-3.5 h-3.5" />,
                                onSelect: () => {
                                  setFiremailCompose({
                                    open: true,
                                    seed: { toPubkey: conv.peerPubkey, toLabel: peerName },
                                  })
                                },
                              },
                              {
                                id: 'copy-npub',
                                label: 'Copy npub',
                                icon: <Copy className="w-3.5 h-3.5" />,
                                onSelect: () => {
                                  try {
                                    const npub = nip19.npubEncode(conv.peerPubkey)
                                    void navigator.clipboard?.writeText(npub)
                                    useNostrStore.getState().setToast('Copied npub')
                                  } catch {
                                    // ignore
                                  }
                                },
                              },
                            ]
                          : []),
                        {
                          id: 'remove',
                          label: 'Remove from inbox',
                          icon: <Trash2 className="w-3.5 h-3.5" />,
                          danger: true,
                          onSelect: () =>
                            handleDeleteConversation(conv.peerPubkey, conv.latestAt, peerName),
                        },
                      ],
                    })
                  }}
                  className={`relative group/conv flex items-stretch transition ${
                    isSelected
                      ? 'bg-fw-primary/12 border-l-2 border-l-fw-primary'
                      : 'hover:bg-fw-surface-2/60'
                  }`}
                >
                  {isMarmotLatest ? (
                    <span className="absolute top-0 right-0 z-10 px-1.5 py-0.5 bg-emerald-500/20 text-emerald-300 text-[9px] font-bold uppercase tracking-wider leading-none pointer-events-none">
                      Marmot
                    </span>
                  ) : (
                    <span className="absolute top-0 right-0 z-10 px-1.5 py-0.5 bg-amber-500/20 text-amber-300 text-[9px] font-bold uppercase tracking-wider leading-none pointer-events-none">
                      E2E
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      if (isMarmotLatest) setSendProtocol('marmot')
                      setNewChatOpen(false)
                      setActiveGroupKey(null)
                      navigate(`/chat/${encodeURIComponent(conv.peerPubkey)}`)
                    }}
                    className="flex-1 min-w-0 px-3.5 pt-4 pb-3 flex items-center gap-2.5 text-left cursor-pointer"
                  >
                    {isGroupConv && secondParticipant ? (
                      <div className="relative w-10 h-10 shrink-0">
                        <div className="absolute top-0 left-0">
                          <Avatar
                            src={profiles[firstParticipant]?.picture}
                            pubkey={firstParticipant}
                            name={formatPeerLabel(firstParticipant, profiles[firstParticipant])}
                            size="sm"
                            disableHoverPreview
                          />
                        </div>
                        <div className="absolute bottom-0 right-0 ring-2 ring-fw-surface-0 rounded-full">
                          <Avatar
                            src={profiles[secondParticipant]?.picture}
                            pubkey={secondParticipant}
                            name={formatPeerLabel(secondParticipant, profiles[secondParticipant])}
                            size="sm"
                            disableHoverPreview
                          />
                        </div>
                      </div>
                    ) : (
                      <Avatar
                        src={peerProfile?.picture}
                        pubkey={firstParticipant}
                        name={peerName}
                        size="md"
                        disableHoverPreview
                      />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <div className="flex items-center gap-1 min-w-0">
                          {isGroupConv ? (
                            <Users className="w-3 h-3 text-fw-accent-text shrink-0" />
                          ) : isMarmotLatest ? (
                            <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
                          ) : null}
                          <span className="text-sm font-semibold text-fw-text truncate">
                            <EmoteText
                              text={peerName}
                              emojiMap={buildEmojiMapFromRecord(peerProfile?.emojis)}
                            />
                          </span>
                          {trustTag && (
                            <span className={`px-1 py-0.5 text-[9px] font-bold leading-none shrink-0 ${trustTag.cls}`}>
                              {trustTag.label}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {isPinned && <Pin className="w-3 h-3 text-fw-accent-text" />}
                          {isMuted && <BellOff className="w-3 h-3 text-fw-muted" />}
                          {totalUnread > 0 && (
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-bold tabular-nums ${
                                isMuted
                                  ? 'bg-fw-surface-3 text-fw-muted'
                                  : 'bg-fw-primary text-fw-on-primary'
                              }`}
                            >
                              {totalUnread}
                            </span>
                          )}
                          <span className="text-[10px] text-fw-muted">
                            {formatRelativeTime(displayLatestAt, { underMinuteLabel: 'now' })}
                          </span>
                        </div>
                      </div>
                      <p className="text-xs text-fw-muted truncate mt-0.5">
                        {prefix}
                        {lastPreview}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDeleteConversation(conv.peerPubkey, conv.latestAt, peerName)}
                    aria-label={`Remove conversation with ${peerName}`}
                    title="Remove from inbox"
                    className="px-2.5 pt-3 flex items-center justify-center text-fw-muted opacity-65 sm:opacity-0 sm:group-hover/conv:opacity-100 focus:opacity-100 hover:text-fw-error-text hover:bg-red-500/10 transition cursor-pointer shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )
            })}
            </>
          )}

          {!isGroupsSection && !isSpecialRightSection && (
            <div className="p-2.5 text-center">
              <button
                type="button"
                disabled={loadingOlderDms}
                onClick={async () => {
                  const added = await loadOlderDms()
                  useNostrStore
                    .getState()
                    .setToast(
                      added > 0
                        ? `Loaded ${added} older message${added === 1 ? '' : 's'}`
                        : 'No older messages found on your DM relays',
                    )
                }}
                className="w-full py-1.5 bg-fw-surface-1 hover:bg-fw-surface-2 disabled:opacity-50 text-[11px] font-medium text-fw-text-secondary inline-flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                {loadingOlderDms ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3 h-3" />
                )}
                <span>{loadingOlderDms ? 'Loading older DMs…' : 'Load older DMs'}</span>
              </button>
            </div>
          )}
        </div>
      </section>
      )}

      {/* Right pane: Wide New Chat Stage, Firemail, Forums, active DM thread, or NIP-29 group chat */}
      <section
        className={`${
          isThreadSelected || isSpecialRightSection ? 'flex' : 'hidden md:flex'
        } flex-col flex-1 min-w-0 bg-fw-surface-0 min-h-0`}
      >
        {newChatOpen ? (
          newChatStageEl
        ) : isFiremailSection ? (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="md:hidden px-3 py-2 border-b border-fw-outline-variant bg-fw-surface-0 flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab(lastDmTab)}
                className="p-1 text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 cursor-pointer"
                aria-label="Back to chat sidebar"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-semibold text-fw-text">Firemail</span>
            </div>
            <FiremailPanel
              initialSelectedId={selectedFiremailId}
              onCompose={(seed) => setFiremailCompose({ open: true, seed: seed ?? null })}
              onSwitchSpace={(space) => {
                setNewChatOpen(false)
                setJoinGroupOpen(false)
                setDiscoverGroupsOpen(false)
                setActiveGroupKey(null)
                if (space === 'dms') setActiveTab(lastDmTab)
                else if (space === 'forums') setActiveTab('forums')
                else if (space === 'groups') setActiveTab('groups')
              }}
              dmUnreadCount={totalUnreadCount}
              dmRelaySummary={
                userDmRelays.length > 0
                  ? `${liveDmRelayCount}/${userDmRelays.length} DM relays live`
                  : undefined
              }
            />
          </div>
        ) : isForumsSection ? (
          <div className="flex-1 flex flex-col min-h-0">
            <div className="md:hidden px-3 py-2 border-b border-fw-outline-variant bg-fw-surface-0 flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => setActiveTab(lastDmTab)}
                className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 cursor-pointer"
                aria-label="Back to chat sidebar"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <span className="text-xs font-semibold text-fw-text">Forums</span>
            </div>
            <ForumsPanel />
          </div>
        ) : activeCordnRoom ? (
          <CordnRoomPanel
            room={activeCordnRoom}
            onBack={() => setActiveCordnGid(null)}
            onLeftRoom={() => setActiveCordnGid(null)}
          />
        ) : activeMarmotGroup ? (
          <MarmotGroupPanel
            group={activeMarmotGroup}
            onBack={() => setActiveMarmotGroupId(null)}
          />
        ) : activeGroup ? (
          <>
            {(() => {
              const gKey = makeGroupKey(activeGroup.relay, activeGroup.id)
              const prefKey = `group:${gKey}`
              const meta = groupMetadataByKey[gKey]
              const title = meta?.name || activeGroup.name || activeGroup.id
              return (
                <>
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
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => setGroupMembersOpen((o) => !o)}
                        aria-pressed={groupMembersOpen}
                        aria-label="Toggle group members and admins"
                        title="Group members & admins"
                        className={`px-2 py-1 rounded-lg border text-xs font-medium inline-flex items-center gap-1 transition cursor-pointer ${
                          groupMembersOpen
                            ? 'bg-fw-primary/20 border-fw-primary text-fw-accent-text'
                            : 'bg-fw-surface-1 hover:bg-fw-surface-2 border-fw-outline-variant text-fw-muted hover:text-fw-text'
                        }`}
                      >
                        <Users className="w-3.5 h-3.5" />
                        {rosterSummary.totalCount > 0 && (
                          <span className="tabular-nums text-[11px]">{rosterSummary.totalCount}</span>
                        )}
                      </button>
                      <ThreadHeaderControls
                        searchOpen={threadSearchOpen}
                        onToggleSearch={() => setThreadSearchOpen((o) => !o)}
                        isPinned={pinnedThreadSet.has(prefKey)}
                        onTogglePin={() => togglePinThread(prefKey)}
                        isMuted={mutedThreadSet.has(prefKey)}
                        onToggleMute={() => toggleMuteThread(prefKey)}
                      />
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
                    </div>
                  </header>
                  {threadSearchOpen && (
                    <ThreadSearchBar
                      query={threadSearchQuery}
                      onChangeQuery={setThreadSearchQuery}
                      matchCount={threadSearchMatches.length}
                      currentIndex={threadSearchIdx}
                      onStep={stepThreadSearch}
                      onClose={() => {
                        setThreadSearchOpen(false)
                        setThreadSearchQuery('')
                      }}
                    />
                  )}
                  {groupMembersOpen && (
                    <div
                      aria-label="Group members and admins"
                      className="px-3.5 py-2.5 border-b border-fw-outline-variant bg-fw-surface-1 space-y-2 shrink-0 max-h-60 overflow-y-auto"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-fw-text inline-flex items-center gap-1.5">
                          <Users className="w-3.5 h-3.5 text-fw-accent-text" />
                          <span>
                            {rosterSummary.hasPublishedRoster ? 'Roster' : 'Active in thread'} (
                            {rosterSummary.totalCount})
                          </span>
                        </span>
                        <div className="flex items-center gap-1.5">
                          {rosterSummary.totalCount > 6 && (
                            <input
                              type="text"
                              value={groupMembersFilter}
                              onChange={(e) => setGroupMembersFilter(e.target.value)}
                              placeholder="Filter roster…"
                              className="px-2 py-0.5 rounded-md bg-fw-surface-0 border border-fw-outline-variant text-[11px] text-fw-text focus:outline-none focus:border-fw-primary w-36"
                            />
                          )}
                          <button
                            type="button"
                            onClick={() => setGroupMembersOpen(false)}
                            aria-label="Close group roster"
                            className="p-0.5 text-fw-muted hover:text-fw-text cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {rosterSummary.admins.length > 0 && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-fw-accent-text flex items-center gap-1">
                            <Shield className="w-3 h-3" />
                            <span>Admins ({rosterSummary.admins.length})</span>
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {rosterSummary.admins.map((admin) => {
                              const prof = profiles[admin.pubkey]
                              const label = formatPeerLabel(admin.pubkey, prof)
                              return (
                                <Link
                                  key={admin.pubkey}
                                  to={`/p/${admin.pubkey}`}
                                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full bg-fw-surface-0 hover:bg-fw-surface-2 border border-fw-primary/35 text-[11px] text-fw-text transition"
                                >
                                  <Avatar
                                    src={prof?.picture}
                                    pubkey={admin.pubkey}
                                    name={label}
                                    size="sm"
                                    disableHoverPreview
                                  />
                                  <span className="max-w-[120px] truncate font-medium">{label}</span>
                                  {admin.roles[0] && (
                                    <span className="px-1 py-0.2 rounded bg-fw-primary/15 text-[9px] text-fw-accent-text">
                                      {admin.roles[0]}
                                    </span>
                                  )}
                                </Link>
                              )
                            })}
                          </div>
                        </div>
                      )}

                      {(rosterSummary.membersOnly.length > 0 || rosterSummary.fallbackActive.length > 0) && (
                        <div className="space-y-1">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-fw-muted">
                            {rosterSummary.hasPublishedRoster
                              ? `Members (${rosterSummary.membersOnly.length})`
                              : `Chatters (${rosterSummary.fallbackActive.length})`}
                          </div>
                          <div className="flex flex-wrap gap-1.5">
                            {(rosterSummary.hasPublishedRoster
                              ? rosterSummary.membersOnly
                              : rosterSummary.fallbackActive
                            ).map((memberPk) => {
                              const prof = profiles[memberPk]
                              const label = formatPeerLabel(memberPk, prof)
                              return (
                                <Link
                                  key={memberPk}
                                  to={`/p/${memberPk}`}
                                  className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-fw-surface-0 hover:bg-fw-surface-2 border border-fw-outline-variant text-[11px] text-fw-text transition"
                                >
                                  <Avatar
                                    src={prof?.picture}
                                    pubkey={memberPk}
                                    name={label}
                                    size="sm"
                                    disableHoverPreview
                                  />
                                  <span className="max-w-[120px] truncate">{label}</span>
                                </Link>
                              )
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )
            })()}

            <div className="relative flex-1 min-h-0 flex flex-col">
              <div
                ref={scrollViewportRef}
                onScroll={handleThreadScroll}
                className="flex-1 overflow-y-auto p-4 sm:p-5 min-h-0"
              >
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
                  <div className="max-w-4xl mx-auto w-full">
                    {activeGroupMessages.map((msg, idx) => {
                      const prev = activeGroupMessages[idx - 1]
                      const showDay =
                        !prev || getLocalDayKey(prev.createdAt) !== getLocalDayKey(msg.createdAt)
                      const groupedWithPrev = isGroupedWithPrevious(
                        prev ? { sender: prev.pubkey, createdAt: prev.createdAt } : undefined,
                        { sender: msg.pubkey, createdAt: msg.createdAt },
                        !showDay,
                      )
                      const rawParent = msg.replyToId ? groupMsgById[msg.replyToId] : undefined
                      const replyParent = rawParent
                        ? {
                            id: rawParent.id,
                            authorLabel:
                              rawParent.pubkey.toLowerCase() === pubkey.toLowerCase()
                                ? 'You'
                                : formatPeerLabel(rawParent.pubkey, profiles[rawParent.pubkey]),
                            content: rawParent.content,
                          }
                        : undefined
                      const reactions = aggregateChatReactions(
                        (activeGroupReactions[msg.id] ?? []).map((r) => ({
                          senderPubkey: r.pubkey,
                          emoji: r.emoji,
                          emojiUrl: r.emojiUrl,
                        })),
                        pubkey,
                      )
                      return (
                        <div key={msg.id} className={groupedWithPrev ? 'mt-0.5' : idx === 0 ? '' : 'mt-2.5'}>
                          {showDay && (
                            <div className="my-2">
                              <DayDivider timestampSec={msg.createdAt} />
                            </div>
                          )}
                          <GroupBubble
                            msg={msg}
                            isMine={msg.pubkey.toLowerCase() === pubkey.toLowerCase()}
                            profile={profiles[msg.pubkey]}
                            groupedWithPrev={groupedWithPrev}
                            replyParent={replyParent}
                            reactions={reactions}
                            highlighted={highlightedMsgId === msg.id}
                            autoLoadMedia={dmAutoLoadMedia}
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
                            onReply={() => {
                              if (!currentThreadKey) return
                              setReplyTarget({
                                id: msg.id,
                                pubkey: msg.pubkey,
                                authorLabel:
                                  msg.pubkey.toLowerCase() === pubkey.toLowerCase()
                                    ? 'You'
                                    : formatPeerLabel(msg.pubkey, profiles[msg.pubkey]),
                                content: msg.content,
                                threadKey: currentThreadKey,
                              })
                              requestAnimationFrame(() => inputRef.current?.focus())
                            }}
                            onReact={(emoji, emojiUrl) => {
                              void handleReactGroup(msg.id, msg.pubkey, emoji, emojiUrl)
                            }}
                            onOpenFullReactPicker={(anchorEl) => {
                              reactAnchorRef.current = anchorEl
                              setEmotePickerMode({
                                type: 'react',
                                targetId: msg.id,
                                targetPubkey: msg.pubkey,
                                isGroup: true,
                              })
                            }}
                            onJumpToMessage={jumpToMessage}
                            onDelete={
                              msg.pubkey.toLowerCase() === pubkey.toLowerCase() || isActiveGroupAdmin
                                ? () => {
                                    void handleDeleteGroupMessage(msg.id)
                                  }
                                : undefined
                            }
                          />
                        </div>
                      )
                    })}
                  </div>
                )}
                <div ref={threadBottomRef} />
              </div>

              {!isNearBottom && activeGroupMessages.length > 0 && (
                <button
                  type="button"
                  onClick={jumpToBottom}
                  className="absolute bottom-3 right-5 z-20 px-3 py-1.5 bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-semibold text-fw-text shadow-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowDown className="w-3.5 h-3.5 text-fw-accent-text" />
                  <span>{unseenBelowCount > 0 ? `${unseenBelowCount} new` : 'Jump to latest'}</span>
                </button>
              )}
            </div>

            {sendError && (
              <div className="px-3.5 py-2 bg-red-500/10 border-t border-red-500/30 text-xs text-fw-error-text flex items-center justify-between gap-2 shrink-0">
                <span className="truncate">{sendError}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {encryptedRetryFiles && encryptedRetryFiles.length > 0 && (
                    <button
                      type="button"
                      data-testid="retry-as-plain"
                      onClick={retryEncryptedAsPlain}
                      className="px-2 py-0.5 rounded-md border border-fw-error-text/40 hover:bg-fw-error-text/10 font-semibold cursor-pointer"
                      title="Upload the image without AES-GCM encryption (plain Blossom URL)"
                    >
                      Retry as Plain (unencrypted)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSendError(null)
                      setEncryptedRetryFiles(null)
                    }}
                    className="text-fw-error-text hover:text-fw-text cursor-pointer"
                    aria-label="Dismiss send error"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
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
              pendingAttachments={pendingAttachments}
              onRemoveAttachment={removePendingAttachment}
              replyTarget={scopedReplyTarget}
              onCancelReply={() => setReplyTarget(null)}
              onOpenCloud={() => setBlossomGalleryOpen(true)}
              onToggleEmotes={() => {
                reactAnchorRef.current = emoteBtnRef.current
                setEmotePickerMode((prev) => (prev?.type === 'composer' ? null : { type: 'composer' }))
              }}
              onNsecBlocked={() => setSendError(NSEC_BLOCK_MESSAGE)}
              sending={groupSending}
              uploading={mediaUploading}
              placeholder={`Message #${activeGroup.id}…`}
              sendAriaLabel="Send group message"
              expanded={composerExpanded}
              onToggleExpanded={() => setComposerExpanded((prev) => !prev)}
              mentionChatterPubkeys={activeMentionChatters}
              followPubkeys={follows}
              excludePubkey={pubkey}
              textareaRef={inputRef}
              emoteBtnRef={emoteBtnRef}
            />
          </>
        ) : !activePeer && discoverGroupsOpen ? (
          <div className="flex-1 flex flex-col min-h-0">
            <header className="px-4 py-3 border-b border-fw-outline-variant flex items-center justify-between gap-2 bg-fw-surface-0 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => setDiscoverGroupsOpen(false)}
                  aria-label="Back to chats"
                  className="md:hidden p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <Compass className="w-5 h-5 text-fw-accent-text shrink-0" />
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-fw-text truncate">
                    Discover NIP-29 Groups
                  </h2>
                  <p className="text-[11px] text-fw-muted truncate">
                    Browse live relay-hosted communities and groups joined by accounts you follow.
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={discoveryLoading}
                  onClick={() => void discoverGroups({ follows })}
                  className="px-2.5 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 disabled:opacity-50 border border-fw-outline-variant text-xs font-medium text-fw-text inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${discoveryLoading ? 'animate-spin' : ''}`} />
                  <span>{discoveryLoading ? 'Scanning…' : 'Refresh'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setDiscoverGroupsOpen(false)}
                  aria-label="Close group discovery"
                  className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </header>

            <div className="px-4 py-3 border-b border-fw-outline-variant bg-fw-surface-1 space-y-2.5 shrink-0">
              <div className="flex flex-col sm:flex-row gap-2">
                <div className="relative flex-1 min-w-0">
                  <Search className="w-3.5 h-3.5 text-fw-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={discoverySearch}
                    onChange={(e) => setDiscoverySearch(e.target.value)}
                    placeholder="Filter groups by name, topic, or relay…"
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-primary text-xs text-fw-text focus:outline-none"
                  />
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void handleScanCustomRelay()
                  }}
                  className="flex items-center gap-1.5 shrink-0"
                >
                  <input
                    type="text"
                    value={customDiscoveryRelay}
                    onChange={(e) => {
                      setCustomDiscoveryRelay(e.target.value)
                      if (customDiscoveryError) setCustomDiscoveryError(null)
                    }}
                    placeholder="Scan relay (e.g. pyramid.fiatjaf.com)"
                    className="w-52 sm:w-60 px-2.5 py-1.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-primary text-xs font-mono text-fw-text focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={discoveryLoading}
                    className="px-3 py-1.5 rounded-lg bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-fw-on-primary text-xs font-semibold cursor-pointer"
                  >
                    Scan
                  </button>
                </form>
              </div>
              {customDiscoveryError && (
                <div className="text-[11px] text-fw-error-text">{customDiscoveryError}</div>
              )}

              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setDiscoveryRelayFilter('all')}
                  className={`px-2.5 py-1 rounded-full border font-medium cursor-pointer transition ${
                    discoveryRelayFilter === 'all'
                      ? 'bg-fw-primary text-fw-on-primary border-fw-primary'
                      : 'bg-fw-surface-0 hover:bg-fw-surface-2 border-fw-outline-variant text-fw-text-secondary'
                  }`}
                >
                  All ({discoveredGroups.length})
                </button>
                <button
                  type="button"
                  onClick={() => setDiscoveryRelayFilter('follows')}
                  className={`px-2.5 py-1 rounded-full border font-medium cursor-pointer transition ${
                    discoveryRelayFilter === 'follows'
                      ? 'bg-fw-primary text-fw-on-primary border-fw-primary'
                      : 'bg-fw-surface-0 hover:bg-fw-surface-2 border-fw-outline-variant text-fw-text-secondary'
                  }`}
                >
                  From Follows ({discoveryFollowsCount})
                </button>
                {[
                  ...new Set([
                    ...CURATED_NIP29_DISCOVERY_RELAYS,
                    ...Object.keys(discoveryRelayStatus),
                  ]),
                ].map((relayUrl) => {
                  const st = discoveryRelayStatus[relayUrl]
                  const active = discoveryRelayFilter === relayUrl
                  return (
                    <button
                      key={relayUrl}
                      type="button"
                      onClick={() => setDiscoveryRelayFilter(relayUrl)}
                      title={st?.error || relayUrl}
                      className={`px-2.5 py-1 rounded-full border font-medium inline-flex items-center gap-1.5 cursor-pointer transition ${
                        active
                          ? 'bg-fw-primary text-fw-on-primary border-fw-primary'
                          : 'bg-fw-surface-0 hover:bg-fw-surface-2 border-fw-outline-variant text-fw-text-secondary'
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          st?.status === 'loading'
                            ? 'bg-amber-400 animate-pulse'
                            : st?.status === 'error'
                              ? 'bg-red-400'
                              : 'bg-emerald-400'
                        }`}
                      />
                      <span>{getHostname(relayUrl)}</span>
                      {st && st.status === 'ok' && (
                        <span className="opacity-75 tabular-nums">{st.count}</span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto p-4 min-h-0">
              {discoveryLoading && discoveredGroups.length === 0 ? (
                <div className="h-full flex items-center justify-center gap-2 text-xs text-fw-muted">
                  <Loader2 className="w-4 h-4 animate-spin text-fw-accent-text" />
                  <span>Scanning live NIP-29 group relays…</span>
                </div>
              ) : filteredDiscoveredGroups.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center gap-2 text-center text-xs text-fw-muted">
                  <Compass className="w-7 h-7 text-fw-muted" />
                  <p>No matching public NIP-29 groups found on the selected relays.</p>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 max-w-5xl mx-auto">
                  {filteredDiscoveredGroups.map((g) => {
                    const key = makeGroupKey(g.relay, g.id)
                    const isJoined = subscribedGroupKeys.has(key)
                    const isJoining = joiningGroupKey === key
                    return (
                      <div
                        key={key}
                        className="p-3.5 rounded-2xl bg-fw-surface-1 border border-fw-outline-variant flex items-start gap-3"
                      >
                        {g.picture ? (
                          <img
                            src={g.picture}
                            alt={g.name}
                            className="w-11 h-11 rounded-full object-cover border border-fw-outline-variant shrink-0"
                          />
                        ) : (
                          <div className="w-11 h-11 rounded-full bg-fw-surface-2 border border-fw-outline-variant flex items-center justify-center shrink-0">
                            <Users className="w-5 h-5 text-fw-accent-text" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <div className="text-sm font-semibold text-fw-text truncate">
                                {g.name}
                              </div>
                              <div className="text-[10px] text-fw-muted truncate font-mono">
                                {getHostname(g.relay)} · #{g.id}
                              </div>
                            </div>
                            <button
                              type="button"
                              disabled={isJoining}
                              onClick={() => void handleJoinDiscoveredGroup(g)}
                              className={`px-3 py-1 rounded-lg text-xs font-semibold shrink-0 cursor-pointer transition ${
                                isJoined
                                  ? 'bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-fw-text'
                                  : 'bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-fw-on-primary'
                              }`}
                            >
                              {isJoining ? 'Joining…' : isJoined ? 'Open' : 'Join'}
                            </button>
                          </div>
                          {g.about && (
                            <p className="text-xs text-fw-text-secondary line-clamp-2">{g.about}</p>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5 pt-0.5 text-[10px]">
                            <span
                              className={`px-1.5 py-0.5 rounded-full border font-medium ${
                                g.isPrivate
                                  ? 'bg-amber-500/15 border-amber-500/35 text-fw-warning-text'
                                  : g.isClosed
                                    ? 'bg-fw-surface-2 border-fw-outline-variant text-fw-muted'
                                    : 'bg-emerald-500/12 border-emerald-500/30 text-fw-success-text'
                              }`}
                            >
                              {g.isPrivate ? 'Private' : g.isClosed ? 'Closed' : 'Open'}
                            </span>
                            {g.followerCount > 0 && (
                              <span className="px-1.5 py-0.5 rounded-full bg-fw-primary/15 border border-fw-primary/35 text-fw-accent-text font-medium">
                                {g.followerCount} {g.followerCount === 1 ? 'follow' : 'follows'}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          </div>
        ) : !activePeer ? (
          isGroupsSection ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-4">
              <div className="w-16 h-16 rounded-full bg-fw-surface-1 border border-fw-outline-variant flex items-center justify-center">
                <Users className="w-7 h-7 text-fw-accent-text" />
              </div>
              <div className="space-y-1">
                <p className="text-sm font-semibold text-fw-text">Select a NIP-29 group</p>
                <p className="text-xs text-fw-muted max-w-xs mx-auto">
                  Pick a joined group on the left, join by relay ID, or discover public rooms.
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={openGroupDiscovery}
                  className="px-4 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Compass className="w-3.5 h-3.5" />
                  <span>Discover groups</span>
                </button>
                <button
                  type="button"
                  onClick={() => setJoinGroupOpen(true)}
                  className="px-3.5 py-2 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-semibold text-fw-text cursor-pointer transition"
                >
                  Join by ID
                </button>
              </div>
            </div>
          ) : (
            newChatStageEl
          )
        ) : (
          <>
            {/* Colored protocol header bar */}
            <div className="shrink-0">
              <div className={`h-1 w-full ${PROTOCOL_META[sendProtocol].barClass}`} />
              <div className="px-3.5 py-1 bg-fw-surface-1/70 border-b border-fw-outline-variant flex items-center justify-between gap-2 text-[10px]">
                <span className={`inline-flex items-center gap-1.5 font-semibold px-1.5 py-0.5 ${PROTOCOL_META[sendProtocol].badgeClass}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${PROTOCOL_META[sendProtocol].dotClass}`} />
                  <span>{PROTOCOL_META[sendProtocol].fullLabel}</span>
                  {sendProtocol === 'marmot' && !isActiveGroupDm && (
                    <span className="opacity-80 font-normal">
                      ·{' '}
                      {marmotPeerKpStatus[activePeer.toLowerCase()] === 'ready'
                        ? 'KeyPackage ready ✓'
                        : marmotPeerKpStatus[activePeer.toLowerCase()] === 'checking'
                          ? 'Checking KeyPackage…'
                          : 'No KeyPackage found'}{' '}
                      · Single-device MLS
                    </span>
                  )}
                </span>
                <div className="flex items-center gap-2 text-fw-muted">
                  <button
                    type="button"
                    onClick={() => {
                      const next = chatLayout === 'stream' ? 'bubbles' : 'stream'
                      setChatLayout(next)
                      try {
                        localStorage.setItem('firewisp_chat_layout_v1', next)
                      } catch {
                        // ignore
                      }
                    }}
                    className="hover:text-fw-text transition cursor-pointer"
                    title="Toggle flat stream vs bubble chat layout"
                  >
                    {chatLayout === 'stream' ? 'Flat stream' : 'Bubbles'}
                  </button>
                  {!isActiveGroupDm && (
                    <button
                      type="button"
                      onClick={() =>
                        setFiremailCompose({
                          open: true,
                          seed: { toPubkey: activePeer, toLabel: activePeerName },
                        })
                      }
                      className="inline-flex items-center gap-1 text-sky-400 hover:text-sky-300 transition cursor-pointer"
                      title="Send encrypted Firemail to this contact"
                    >
                      <Mail className="w-3 h-3" />
                      <span>Firemail</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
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
                {isActiveGroupDm && activeRoomParticipants && activeRoomParticipants.length >= 2 ? (
                  <div className="relative w-8 h-8 shrink-0">
                    <div className="absolute top-0 left-0">
                      <Avatar
                        src={profiles[activeRoomParticipants[0]]?.picture}
                        pubkey={activeRoomParticipants[0]}
                        name={formatPeerLabel(
                          activeRoomParticipants[0],
                          profiles[activeRoomParticipants[0]],
                        )}
                        size="sm"
                        disableHoverPreview
                      />
                    </div>
                    <div className="absolute bottom-0 right-0 ring-2 ring-fw-surface-0 rounded-full">
                      <Avatar
                        src={profiles[activeRoomParticipants[1]]?.picture}
                        pubkey={activeRoomParticipants[1]}
                        name={formatPeerLabel(
                          activeRoomParticipants[1],
                          profiles[activeRoomParticipants[1]],
                        )}
                        size="sm"
                        disableHoverPreview
                      />
                    </div>
                  </div>
                ) : (
                  <Link to={`/p/${activePeer}`} className="shrink-0">
                    <Avatar
                      src={activeProfile?.picture}
                      pubkey={activePeer}
                      name={activePeerName}
                      size="sm"
                    />
                  </Link>
                )}
                <div className="min-w-0">
                  {isActiveGroupDm && activeRoomParticipants ? (
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="text-sm font-semibold text-fw-text truncate">
                        {activePeerName}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setRoomSubjectInput(activeGroupDmSubject)
                          setEditingRoomSubject((o) => !o)
                        }}
                        title="Rename room on next message"
                        aria-label="Edit room title"
                        className="p-1 rounded-md text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-2 cursor-pointer shrink-0"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    </div>
                  ) : (
                    <Link
                      to={`/p/${activePeer}`}
                      className="block text-sm font-semibold text-fw-text hover:underline truncate"
                    >
                      <EmoteText
                        text={activePeerName}
                        emojiMap={buildEmojiMapFromRecord(activeProfile?.emojis)}
                      />
                    </Link>
                  )}
                  {isActiveGroupDm && activeRoomParticipants ? (
                    <button
                      type="button"
                      onClick={() => setShowGroupParticipants((o) => !o)}
                      className="text-[10px] text-fw-muted hover:text-fw-accent-text inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Users className="w-3 h-3" />
                      <span>{activeRoomParticipants.length + 1} members</span>
                    </button>
                  ) : (
                    activeProfile?.nip05 && (
                      <span className="block text-[10px] text-fw-muted truncate">
                        {activeProfile.nip05.replace(/^_@/, '')}
                      </span>
                    )
                  )}
                </div>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <ThreadHeaderControls
                  searchOpen={threadSearchOpen}
                  onToggleSearch={() => setThreadSearchOpen((o) => !o)}
                  isPinned={pinnedThreadSet.has(activePeer)}
                  onTogglePin={() => togglePinThread(activePeer)}
                  isMuted={mutedThreadSet.has(activePeer)}
                  onToggleMute={() => toggleMuteThread(activePeer)}
                />
                <span
                  className="hidden sm:inline-flex px-2 py-0.5 bg-emerald-500/12 text-[10px] font-medium text-fw-success-text items-center gap-1 shrink-0"
                  title="Messages are verified against the authenticated NIP-17 seal pubkey"
                >
                  <ShieldCheck className="w-3 h-3" />
                  <span>Seal verified</span>
                </span>
              </div>
            </header>

            {isActiveGroupDm && editingRoomSubject && (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  const clean = roomSubjectInput.replace(/\s+/g, ' ').trim().slice(0, 120)
                  setPendingSubjectByRoom((prev) => ({ ...prev, [activePeer]: clean }))
                  setEditingRoomSubject(false)
                  useNostrStore
                    .getState()
                    .setToast(
                      clean
                        ? 'Room title queued — included on your next message'
                        : 'Room title cleared',
                    )
                }}
                className="px-3.5 py-2 border-b border-fw-outline-variant bg-fw-surface-1 flex items-center gap-2 shrink-0 text-xs"
              >
                <input
                  type="text"
                  value={roomSubjectInput}
                  onChange={(e) => setRoomSubjectInput(e.target.value)}
                  maxLength={120}
                  placeholder="Room title (sent as NIP-17 subject)…"
                  className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-primary text-xs text-fw-text focus:outline-none"
                  autoFocus
                />
                <button
                  type="submit"
                  className="px-2.5 py-1 rounded-lg bg-fw-primary text-fw-on-primary text-xs font-semibold cursor-pointer"
                >
                  Apply
                </button>
                <button
                  type="button"
                  onClick={() => setEditingRoomSubject(false)}
                  className="p-1 text-fw-muted hover:text-fw-text cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            )}

            {isActiveGroupDm && showGroupParticipants && activeRoomParticipants && (
              <div className="px-3.5 py-2 border-b border-fw-outline-variant bg-fw-surface-1 flex flex-wrap items-center gap-1.5 shrink-0">
                {activeRoomParticipants.map((pk) => {
                  const prof = profiles[pk]
                  const label = formatPeerLabel(pk, prof)
                  return (
                    <Link
                      key={pk}
                      to={`/p/${pk}`}
                      className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-fw-surface-0 hover:bg-fw-surface-2 border border-fw-outline-variant text-[11px] text-fw-text transition"
                    >
                      <Avatar src={prof?.picture} pubkey={pk} name={label} size="sm" disableHoverPreview />
                      <span className="max-w-[120px] truncate">{label}</span>
                    </Link>
                  )
                })}
              </div>
            )}

            {threadSearchOpen && (
              <ThreadSearchBar
                query={threadSearchQuery}
                onChangeQuery={setThreadSearchQuery}
                matchCount={threadSearchMatches.length}
                currentIndex={threadSearchIdx}
                onStep={stepThreadSearch}
                onClose={() => {
                  setThreadSearchOpen(false)
                  setThreadSearchQuery('')
                }}
              />
            )}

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
                      className="px-2.5 py-1 bg-emerald-500/15 hover:bg-emerald-500/25 text-fw-success-text font-semibold inline-flex items-center gap-1 cursor-pointer"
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
                      className="px-2.5 py-1 bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary inline-flex items-center gap-1 cursor-pointer"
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
                      className="px-2.5 py-1 bg-red-500/10 hover:bg-red-500/20 text-fw-error-text inline-flex items-center gap-1 cursor-pointer"
                    >
                    <Ban className="w-3.5 h-3.5" />
                    Block
                  </button>
                </div>
              </div>
            )}

            <div className="relative flex-1 min-h-0 flex flex-col">
              <div
                ref={scrollViewportRef}
                onScroll={handleThreadScroll}
                className="flex-1 overflow-y-auto p-4 sm:p-5 min-h-0"
              >
                {activeMessages.length === 0 ? (
                  <div className="h-full max-w-4xl mx-auto w-full flex items-center justify-center text-xs text-fw-muted text-center px-6">
                    No messages with {activePeerName} yet. Say hello — messages are NIP-44 encrypted
                    and gift-wrapped per NIP-17.
                  </div>
                ) : (
                  <div className="max-w-5xl mx-auto w-full">
                    <div className="mb-3 flex justify-center">
                      <button
                        type="button"
                        disabled={loadingOlderDms}
                        onClick={async () => {
                          const added = await loadOlderDms()
                          useNostrStore
                            .getState()
                            .setToast(
                              added > 0
                                ? `Loaded ${added} older message${added === 1 ? '' : 's'}`
                                : 'No older messages found on your DM relays',
                            )
                        }}
                        className="px-3 py-1 bg-fw-surface-1 hover:bg-fw-surface-2 disabled:opacity-50 text-[11px] font-medium text-fw-muted hover:text-fw-text inline-flex items-center gap-1.5 cursor-pointer transition"
                      >
                        {loadingOlderDms ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <RefreshCw className="w-3 h-3" />
                        )}
                        <span>{loadingOlderDms ? 'Loading older…' : 'Load older messages'}</span>
                      </button>
                    </div>
                    {activeMessages.map((dm, idx) => {
                      const prev = activeMessages[idx - 1]
                      const showDay =
                        !prev || getLocalDayKey(prev.createdAt) !== getLocalDayKey(dm.createdAt)
                      const showUnread = unreadDividerMsgId === dm.id
                      const groupedWithPrev = isGroupedWithPrevious(
                        prev ? { sender: prev.senderPubkey, createdAt: prev.createdAt } : undefined,
                        { sender: dm.senderPubkey, createdAt: dm.createdAt },
                        !showDay && !showUnread,
                      )
                      const rawParent = dm.replyToId ? dmById[dm.replyToId] : undefined
                      const senderProfile = profiles[dm.senderPubkey]
                      const senderLabel =
                        dm.senderPubkey.toLowerCase() === pubkey.toLowerCase()
                          ? 'You'
                          : isActiveGroupDm
                            ? formatPeerLabel(dm.senderPubkey, senderProfile)
                            : activePeerName
                      const replyParent = rawParent
                        ? {
                            id: rawParent.id,
                            authorLabel:
                              rawParent.senderPubkey.toLowerCase() === pubkey.toLowerCase()
                                ? 'You'
                                : isActiveGroupDm
                                  ? formatPeerLabel(
                                      rawParent.senderPubkey,
                                      profiles[rawParent.senderPubkey],
                                    )
                                  : activePeerName,
                            content:
                              rawParent.kind === KIND_DM_FILE
                                ? formatDmLastMessagePreview(rawParent)
                                : rawParent.content,
                          }
                        : undefined
                      const reactions = aggregateChatReactions(
                        dmReactions[dm.id]?.map((r) => ({
                          senderPubkey: r.senderPubkey,
                          emoji: r.emoji,
                          emojiUrl: r.emojiUrl,
                        })),
                        pubkey,
                      )
                      return (
                        <div key={dm.id} className={groupedWithPrev ? 'mt-0.5' : idx === 0 ? '' : 'mt-2.5'}>
                          {showDay && (
                            <div className="my-2">
                              <DayDivider timestampSec={dm.createdAt} />
                            </div>
                          )}
                          {showUnread && (
                            <div className="my-2">
                              <UnreadDivider />
                            </div>
                          )}
                          <DmBubble
                            dm={dm}
                            isMine={dm.senderPubkey.toLowerCase() === pubkey.toLowerCase()}
                            chatLayout={chatLayout}
                            groupedWithPrev={groupedWithPrev}
                            showSenderHeader={isActiveGroupDm}
                            senderLabel={senderLabel}
                            senderProfile={senderProfile}
                            replyParent={replyParent}
                            reactions={reactions}
                            highlighted={highlightedMsgId === dm.id}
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
                            onReply={() => {
                              if (!currentThreadKey) return
                              setReplyTarget({
                                id: dm.id,
                                pubkey: dm.senderPubkey,
                                authorLabel: senderLabel,
                                content:
                                  dm.kind === KIND_DM_FILE
                                    ? formatDmLastMessagePreview(dm)
                                    : dm.content,
                                threadKey: currentThreadKey,
                              })
                              requestAnimationFrame(() => inputRef.current?.focus())
                            }}
                            onReact={(emoji, emojiUrl) => {
                              void handleReactDm(dm.id, emoji, emojiUrl)
                            }}
                            onOpenFullReactPicker={(anchorEl) => {
                              reactAnchorRef.current = anchorEl
                              setEmotePickerMode({
                                type: 'react',
                                targetId: dm.id,
                                targetPubkey: dm.senderPubkey,
                                isGroup: false,
                              })
                            }}
                            onJumpToMessage={jumpToMessage}
                            onContextMenu={(e) => {
                              e.preventDefault()
                              const plainText =
                                dm.kind === KIND_DM_FILE
                                  ? formatDmLastMessagePreview(dm)
                                  : dm.content
                              setContextMenu({
                                x: e.clientX,
                                y: e.clientY,
                                title: senderLabel,
                                items: [
                                  {
                                    id: 'reply',
                                    label: 'Reply',
                                    icon: <CornerUpLeft className="w-3.5 h-3.5" />,
                                    onSelect: () => {
                                      if (!currentThreadKey) return
                                      setReplyTarget({
                                        id: dm.id,
                                        pubkey: dm.senderPubkey,
                                        authorLabel: senderLabel,
                                        content: plainText,
                                        threadKey: currentThreadKey,
                                      })
                                      requestAnimationFrame(() => inputRef.current?.focus())
                                    },
                                  },
                                  {
                                    id: 'react-fire',
                                    label: 'React 🔥',
                                    icon: <Flame className="w-3.5 h-3.5" />,
                                    onSelect: () => {
                                      void handleReactDm(dm.id, '🔥')
                                    },
                                  },
                                  {
                                    id: 'copy-text',
                                    label: 'Copy message',
                                    icon: <Copy className="w-3.5 h-3.5" />,
                                    onSelect: () => {
                                      void navigator.clipboard?.writeText(plainText)
                                      useNostrStore.getState().setToast('Copied message')
                                    },
                                  },
                                  {
                                    id: 'forward-firemail',
                                    label: 'Forward via Firemail',
                                    icon: <Mail className="w-3.5 h-3.5" />,
                                    onSelect: () => {
                                      setFiremailCompose({
                                        open: true,
                                        seed: {
                                          subject: `Fwd: Message from ${senderLabel}`,
                                          bodyText: `> ${plainText}\n\n`,
                                        },
                                      })
                                    },
                                  },
                                ],
                              })
                            }}
                          />
                        </div>
                      )
                    })}
                  </div>
                )}
                <div ref={threadBottomRef} />
              </div>

              {!isNearBottom && activeMessages.length > 0 && (
                <button
                  type="button"
                  onClick={jumpToBottom}
                  className="absolute bottom-3 right-5 z-20 px-3 py-1.5 bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-semibold text-fw-text shadow-lg inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <ArrowDown className="w-3.5 h-3.5 text-fw-accent-text" />
                  <span>{unseenBelowCount > 0 ? `${unseenBelowCount} new` : 'Jump to latest'}</span>
                </button>
              )}
            </div>

            {sendError && (
              <div className="px-3.5 py-2 bg-red-500/10 border-t border-red-500/30 text-xs text-fw-error-text flex items-center justify-between gap-2 shrink-0">
                <span className="truncate">{sendError}</span>
                <div className="flex items-center gap-2 shrink-0">
                  {encryptedRetryFiles && encryptedRetryFiles.length > 0 && (
                    <button
                      type="button"
                      data-testid="retry-as-plain"
                      onClick={retryEncryptedAsPlain}
                      className="px-2 py-0.5 rounded-md border border-fw-error-text/40 hover:bg-fw-error-text/10 font-semibold cursor-pointer"
                      title="Upload the image without AES-GCM encryption (plain Blossom URL)"
                    >
                      Retry as Plain (unencrypted)
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setSendError(null)
                      setEncryptedRetryFiles(null)
                    }}
                    className="text-fw-error-text hover:text-fw-text cursor-pointer"
                    aria-label="Dismiss send error"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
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
              pendingAttachments={pendingAttachments}
              onRemoveAttachment={removePendingAttachment}
              replyTarget={scopedReplyTarget}
              onCancelReply={() => setReplyTarget(null)}
              onOpenCloud={() => setBlossomGalleryOpen(true)}
              onToggleEmotes={() => {
                reactAnchorRef.current = emoteBtnRef.current
                setEmotePickerMode((prev) => (prev?.type === 'composer' ? null : { type: 'composer' }))
              }}
              onNsecBlocked={() => setSendError(NSEC_BLOCK_MESSAGE)}
              sending={sending}
              uploading={mediaUploading}
              placeholder={
                isActiveGroupDm
                  ? `Message ${activePeerName}…`
                  : 'Write an encrypted message…'
              }
              sendAriaLabel="Send encrypted message"
              expanded={composerExpanded}
              onToggleExpanded={() => setComposerExpanded((prev) => !prev)}
              isDm
              e2eFilesEnabled={e2eFilesEnabled}
              onToggleE2eFiles={() => setE2eFilesEnabled((prev) => !prev)}
              sendProtocol={sendProtocol}
              onChangeSendProtocol={(proto) => {
                setSendProtocol(proto)
                if (sendError) setSendError(null)
              }}
              showMlsProtocols={experimentalProtocols}
              mentionChatterPubkeys={activeMentionChatters}
              followPubkeys={follows}
              excludePubkey={pubkey}
              textareaRef={inputRef}
              emoteBtnRef={emoteBtnRef}
            />
          </>
        )}
      </section>

      {/* Right pane (desktop lg+, Chats section only): collapsible Favorites -> Following contacts rail */}
      {!isGroupsSection && !isSpecialRightSection && contactsRailOpen && (
        <aside
          aria-label="Chat contacts"
          className="hidden lg:flex flex-col w-56 xl:w-64 shrink-0 border-l border-fw-outline-variant bg-fw-surface-0 min-h-0"
        >
          {contactsAsideBody}
        </aside>
      )}

      {/* Slide-over contacts drawer on narrower viewports (< lg, Chats section only) */}
      {!isGroupsSection && !isSpecialRightSection && contactsDrawerOpen && (
        <>
          <div
            className="fixed inset-0 z-30 bg-black/50 lg:hidden"
            onClick={() => setContactsDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside
            aria-label="Chat contacts"
            className="fixed inset-y-0 right-0 z-40 flex lg:hidden flex-col w-72 max-w-[85vw] border-l border-fw-outline-variant bg-fw-surface-0 shadow-2xl min-h-0"
          >
            {contactsAsideBody}
          </aside>
        </>
      )}

      <ChatContextMenu menu={contextMenu} onClose={() => setContextMenu(null)} />
      <ChatSettingsModal
        open={chatSettingsOpen}
        onClose={() => setChatSettingsOpen(false)}
        chatLayout={chatLayout}
        onChangeChatLayout={(next) => {
          setChatLayout(next)
          try {
            localStorage.setItem('firewisp_chat_layout_v1', next)
          } catch {
            // ignore
          }
        }}
        experimentalProtocols={experimentalProtocols}
        onToggleExperimentalProtocols={(enabled) => {
          setExperimentalProtocols(enabled)
          try {
            localStorage.setItem('firewisp_chat_experimental_v1', enabled ? '1' : '0')
          } catch {
            // ignore
          }
        }}
        onWipedLocalCache={() => {
          clearLocalMessagingState()
          useMarmotStore.getState().resetMarmot()
          useCordnStore.getState().resetCordn()
          setActiveCordnGid(null)
          setActiveMarmotGroupId(null)
        }}
      />
      {firemailCompose.open && (
        <FiremailComposeWindow
          key={`${firemailCompose.seed?.toPubkey ?? ''}:${firemailCompose.seed?.subject ?? ''}:${firemailCompose.seed?.inReplyTo ?? ''}`}
          open
          seed={firemailCompose.seed}
          onClose={() => setFiremailCompose({ open: false, seed: null })}
        />
      )}

      <EmotePicker
        isOpen={Boolean(emotePickerMode)}
        onClose={() => setEmotePickerMode(null)}
        onSelect={handleEmoteSelect}
        anchorRef={emotePickerMode?.type === 'react' ? reactAnchorRef : emoteBtnRef}
        position={emotePickerMode?.type === 'react' ? 'bottom' : 'top'}
        align={emotePickerMode?.type === 'react' ? 'right' : 'left'}
      />
      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
      <BlossomGalleryModal
        isOpen={blossomGalleryOpen}
        onClose={() => setBlossomGalleryOpen(false)}
        onInsertBlob={(blob) => {
          const isVideo = blob.mimeType?.toLowerCase().startsWith('video/')
          appendPendingAttachment({
            url: blob.url,
            kind: isVideo ? 'video' : 'image',
            server: formatBlossomHost(blob.server),
          })
          if (sendError) setSendError(null)
          requestAnimationFrame(() => inputRef.current?.focus())
        }}
      />
    </div>
  )
}
