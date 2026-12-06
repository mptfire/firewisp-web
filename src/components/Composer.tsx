import { memo, useEffect, useMemo, useRef, useState } from 'react'
import type { Event } from 'nostr-tools/pure'
import {
  ImagePlus,
  Send,
  Cpu,
  Smile,
  X,
  FileText,
  Loader2,
  Eye,
  Pencil,
  Radio,
  BarChart3,
  Plus,
} from 'lucide-react'
import { useEmoteInput } from '../hooks/useEmoteInput'
import { useMentionInput } from '../hooks/useMentionInput'
import { EmoteAutocomplete } from './emotes/EmoteAutocomplete'
import { EmotePicker } from './emotes/EmotePicker'
import { MentionAutocomplete } from './MentionAutocomplete'
import {
  buildImetaTag,
  formatBlossomHost,
  uploadToBlossom,
  type BlossomUploadResult,
} from '../lib/nostr/blossom'
import { parseNoteContent, withVideoPreviewFragment } from '../lib/nostr/content'
import { buildLiveATag } from '../lib/nostr/nip53'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../lib/nostr/nsecGuard'
import { nostrPool } from '../lib/nostr/pool'
import { stripTrackingParamsInText } from '../lib/nostr/urlClean'
import { extractYouTubeRefsFromText } from '../lib/nostr/youtube'
import { buildZapPollTags, KIND_ZAP_POLL, type ZapPollType } from '../lib/nostr/zapPolls'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useLiveStore } from '../lib/store/useLiveStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { Avatar } from './Avatar'
import { YouTubeCard } from './YouTubeCard'

interface UploadedDraft {
  upload: BlossomUploadResult
  alt: string
}

interface ComposerProps {
  replyTo?: Event
  placeholder?: string
  onPublished?: (ev: Event) => void
  compact?: boolean
}

/**
 * Mounted ONLY while Preview mode is active so typing in Composer never subscribes to
 * global `profiles` / `events` / `liveStreams` maps.
 */
const ComposerPreview = memo(function ComposerPreview({
  text,
  attachments,
  pubkey,
  displayName,
  nip05,
  pollPreview,
}: {
  text: string
  attachments: UploadedDraft[]
  pubkey: string | null
  displayName: string
  nip05?: string
  pollPreview?: {
    options: string[]
    durationHours: number | null
    minSats: number | null
    maxSats: number | null
    pollType: ZapPollType
  } | null
}) {
  const profiles = useNostrStore((s) => s.profiles)
  const events = useNostrStore((s) => s.events)
  const liveStreams = useLiveStore((s) => s.liveStreams)

  const parsedPreview = useMemo(() => {
    const mediaUrls = attachments.map((a) => a.upload.url).join('\n')
    const fullContent = [text.trim(), mediaUrls].filter(Boolean).join('\n\n')
    const imetaTags = attachments.map((a) => buildImetaTag(a.upload, a.alt))
    return parseNoteContent({ content: fullContent, tags: imetaTags })
  }, [text, attachments])

  // Lazily fetch uncached mentioned profiles & quoted notes when previewing
  useEffect(() => {
    const st = useNostrStore.getState()
    const missingProfiles = parsedPreview.segments
      .filter(
        (seg): seg is { type: 'mention'; bech32: string; pubkey: string } =>
          seg.type === 'mention' && !st.profiles[seg.pubkey],
      )
      .map((seg) => seg.pubkey)
    if (missingProfiles.length > 0) {
      void st.fetchProfiles(missingProfiles)
    }

    const missingQuotes = parsedPreview.quotes
      .filter((qid) => !st.events[qid])
      .slice(0, 4)
    if (missingQuotes.length > 0) {
      const relays = [
        ...new Set([...useSettingsStore.getState().getReadRelays(), ...st.userReadRelays]),
      ].slice(0, 8)
      void nostrPool.query(relays, { ids: missingQuotes }, 3000).then((evs) => {
        const store = useNostrStore.getState()
        for (const ev of evs) store.ingestEvent(ev)
        if (evs.length > 0) void store.fetchProfiles(evs.map((e) => e.pubkey))
      })
    }
  }, [parsedPreview])

  return (
    <div className="rounded-xl bg-fw-surface-0 border border-fw-outline-variant p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2 pb-2 border-b border-fw-outline-variant">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="text-xs font-semibold text-fw-text truncate">
            {displayName || (pubkey ? `${pubkey.slice(0, 10)}…` : 'You')}
          </span>
          {nip05 && (
            <span className="text-[11px] text-fw-muted truncate">
              {nip05.replace(/^_@/, '')}
            </span>
          )}
          <span className="text-[11px] text-fw-muted shrink-0">· now</span>
        </div>
        <span className="px-2 py-0.5 rounded-full bg-fw-primary/15 border border-fw-primary/30 text-[10px] font-semibold text-fw-accent-text shrink-0">
          Preview
        </span>
      </div>

      {parsedPreview.segments.some((s) => s.type !== 'text' || s.text.trim().length > 0) && (
        <div className="text-[15px] leading-relaxed text-fw-text whitespace-pre-wrap break-words">
          {parsedPreview.segments.map((seg, i) => {
            if (seg.type === 'text') return <span key={i}>{seg.text}</span>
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
                <span key={i} className="text-fw-accent-text">
                  #{seg.tag}
                </span>
              )
            }
            if (seg.type === 'mention') {
              const mp = profiles[seg.pubkey]
              const label = mp?.display_name || mp?.name || `${seg.bech32.slice(0, 12)}…`
              return (
                <span key={i} className="text-fw-accent-text font-medium">
                  @{label}
                </span>
              )
            }
            if (seg.type === 'quote') {
              const quotedEv = seg.eventId ? events[seg.eventId] : undefined
              const qp = quotedEv ? profiles[quotedEv.pubkey] : undefined
              return (
                <div
                  key={i}
                  className="my-2 p-2.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-xs"
                >
                  {quotedEv ? (
                    <>
                      <div className="font-semibold text-fw-text-secondary mb-1">
                        {qp?.display_name || qp?.name || `${quotedEv.pubkey.slice(0, 12)}…`}
                      </div>
                      <p className="text-fw-text line-clamp-3 whitespace-pre-wrap break-words">
                        {quotedEv.content}
                      </p>
                    </>
                  ) : (
                    <span className="text-fw-accent-text">
                      Quoted note ({seg.bech32.slice(0, 18)}…)
                    </span>
                  )}
                </div>
              )
            }
            if (seg.type === 'live') {
              const entry = liveStreams[buildLiveATag(seg.hostPubkey, seg.dTag)]
              return (
                <div
                  key={i}
                  className="my-2 p-2.5 rounded-xl bg-fw-surface-1 border border-fw-primary/40 flex items-center gap-2 text-xs"
                >
                  <span className="px-1.5 py-0.5 rounded bg-red-600 text-white text-[9px] font-bold uppercase flex items-center gap-1 shrink-0">
                    <Radio className="w-2.5 h-2.5" />
                    LIVE
                  </span>
                  <span className="text-fw-text font-medium truncate">
                    {entry?.activity.title || `Live Stream (${seg.dTag.slice(0, 24)})`}
                  </span>
                </div>
              )
            }
            return null
          })}
        </div>
      )}

      {parsedPreview.media.length > 0 && (
        <div
          className={`grid gap-2 ${
            parsedPreview.media.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
          }`}
        >
          {parsedPreview.media.map((m) =>
            m.kind === 'image' ? (
              <div
                key={m.url}
                className="relative rounded-xl overflow-hidden border border-fw-outline-variant bg-fw-surface-0 flex items-center justify-center"
              >
                <img
                  src={m.url}
                  alt={m.alt || 'Note image preview'}
                  referrerPolicy="no-referrer"
                  className={
                    parsedPreview.media.length === 1
                      ? 'max-h-[480px] max-w-full w-auto h-auto object-contain'
                      : 'max-h-64 max-w-full w-auto h-auto object-contain'
                  }
                />
                {m.alt && (
                  <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-semibold text-emerald-300">
                    ALT
                  </span>
                )}
              </div>
            ) : m.kind === 'video' ? (
              <video
                key={m.url}
                src={m.poster ? m.url : withVideoPreviewFragment(m.url)}
                poster={m.poster}
                controls
                playsInline
                preload="metadata"
                className="rounded-xl max-h-80 w-full bg-black border border-fw-outline-variant"
              />
            ) : (
              <audio key={m.url} src={m.url} controls preload="none" className="w-full" />
            ),
          )}
        </div>
      )}

      {parsedPreview.youtube.length > 0 && (
        <div className="space-y-2">
          {parsedPreview.youtube.map((yt) => (
            <YouTubeCard key={yt.videoId} video={yt} previewOnly />
          ))}
        </div>
      )}

      {pollPreview && (
        <div className="rounded-xl bg-fw-surface-1 border border-fw-outline-variant p-2.5 space-y-1.5">
          <div className="flex items-center justify-between text-[11px] text-fw-muted">
            <span className="inline-flex items-center gap-1 font-semibold text-fw-accent-text">
              <BarChart3 className="w-3 h-3" />
              Zap Poll Preview
            </span>
            <span>
              {pollPreview.durationHours ? `${pollPreview.durationHours}h` : 'No end'} ·{' '}
              {pollPreview.pollType === 'multiplechoice' ? 'Multi-choice' : 'Single choice'}
            </span>
          </div>
          {pollPreview.options
            .map((o) => o.trim())
            .filter(Boolean)
            .map((opt, idx) => (
              <div
                key={idx}
                className="px-2.5 py-1.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text"
              >
                {opt}
              </div>
            ))}
          {(pollPreview.minSats !== null || pollPreview.maxSats !== null) && (
            <div className="text-[10px] text-fw-muted">
              {pollPreview.minSats !== null ? `Min ${pollPreview.minSats.toLocaleString()} sats` : ''}
              {pollPreview.minSats !== null && pollPreview.maxSats !== null ? ' · ' : ''}
              {pollPreview.maxSats !== null ? `Max ${pollPreview.maxSats.toLocaleString()} sats` : ''}
            </div>
          )}
        </div>
      )}
    </div>
  )
})

export function Composer({
  replyTo,
  placeholder = 'What is burning on your mind?',
  onPublished,
  compact = false,
}: ComposerProps) {
  const signer = useAuthStore((s) => s.signer)
  const pubkey = useAuthStore((s) => s.pubkey)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const profile = useNostrStore((s) => (pubkey ? s.profiles[pubkey] : undefined))
  const follows = useNostrStore((s) => s.follows)
  const publishNote = useNostrStore((s) => s.publishNote)
  const pendingShareText = useNostrStore((s) => s.pendingShareText)
  const setPendingShareText = useNostrStore((s) => s.setPendingShareText)
  const notePowEnabled = useSettingsStore((s) => s.notePowEnabled)
  const notePowBits = useSettingsStore((s) => s.notePowBits)
  const blossomServers = useSettingsStore((s) => s.blossomServers)
  const asciiEmoticonsEnabled = useSettingsStore((s) => s.asciiEmoticonsEnabled)

  const [text, setText] = useState('')
  const [attachments, setAttachments] = useState<UploadedDraft[]>([])
  const [editingAltUrl, setEditingAltUrl] = useState<string | null>(null)
  const [previewMode, setPreviewMode] = useState(false)
  const [pollMode, setPollMode] = useState(false)
  const [pollOptions, setPollOptions] = useState<string[]>(['', ''])
  const [pollDurationHours, setPollDurationHours] = useState<number | null>(24)
  const [pollMinSats, setPollMinSats] = useState('')
  const [pollMaxSats, setPollMaxSats] = useState('')
  const [pollType, setPollType] = useState<ZapPollType>('singlechoice')
  const [uploading, setUploading] = useState(false)
  const [uploadingHost, setUploadingHost] = useState<string | null>(null)
  const [publishing, setPublishing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const pickerBtnRef = useRef<HTMLButtonElement>(null)
  const handlePublishRef = useRef<() => Promise<void>>(async () => {})

  const mentions = useMentionInput({
    value: text,
    onChange: setText,
    inputRef: textareaRef,
    followPubkeys: follows,
    excludePubkey: pubkey,
  })

  const emotes = useEmoteInput({
    value: text,
    onChange: setText,
    inputRef: textareaRef,
    asciiConvertEnabled: asciiEmoticonsEnabled,
    onExtraKeyDown: (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !publishing && !uploading) {
        e.preventDefault()
        void handlePublishRef.current()
      }
    },
  })
  const youtubePreviews = useMemo(() => extractYouTubeRefsFromText(text, 2), [text])
  const trimmedPollOptions = useMemo(
    () => pollOptions.map((o) => o.trim()).filter((o) => o.length > 0),
    [pollOptions],
  )
  const parsedMinSats = useMemo(() => {
    const n = parseInt(pollMinSats, 10)
    return Number.isSafeInteger(n) && n >= 1 ? n : null
  }, [pollMinSats])
  const parsedMaxSats = useMemo(() => {
    const n = parseInt(pollMaxSats, 10)
    return Number.isSafeInteger(n) && n >= 1 ? n : null
  }, [pollMaxSats])
  const isPollActive = pollMode && !replyTo
  const canPublishPoll =
    !isPollActive || (Boolean(text.trim()) && trimmedPollOptions.length >= 2)
  const hasDraft = Boolean(text.trim() || attachments.length > 0)

  const editingAttachment = useMemo(
    () => (editingAltUrl ? attachments.find((a) => a.upload.url === editingAltUrl) ?? null : null),
    [editingAltUrl, attachments],
  )

  useEffect(() => {
    if (!hasDraft && previewMode) setPreviewMode(false)
  }, [hasDraft, previewMode])

  useEffect(() => {
    if (editingAltUrl && !editingAttachment) setEditingAltUrl(null)
  }, [editingAltUrl, editingAttachment])

  // Consume incoming Android / OS Web Share Target content once signed in (only top-level composer)
  useEffect(() => {
    if (replyTo || !pendingShareText || !signer?.canSign) return
    const cleaned = stripTrackingParamsInText(pendingShareText)
    setText((prev) => {
      if (!prev.trim()) return cleaned.text
      const sep = prev.endsWith('\n') ? '' : '\n'
      return `${prev}${sep}${cleaned.text}`
    })
    if (cleaned.removedParams.length > 0) {
      useNostrStore
        .getState()
        .setToast(`Removed tracking (${cleaned.removedParams.slice(0, 3).join(', ')})`)
    }
    setPendingShareText(null)
    requestAnimationFrame(() => textareaRef.current?.focus())
  }, [replyTo, pendingShareText, signer?.canSign, setPendingShareText])

  const handleFiles = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0) return
    if (!signer?.canSign) {
      openAuthModal()
      return
    }
    setError(null)
    setUploading(true)
    try {
      for (const file of Array.from(files)) {
        const res = await uploadToBlossom(
          file,
          file.type || 'application/octet-stream',
          signer,
          blossomServers,
          fetch,
          ({ host }) => setUploadingHost(host),
        )
        setAttachments((prev) =>
          prev.some((a) => a.upload.url === res.url || a.upload.sha256 === res.sha256)
            ? prev
            : [...prev, { upload: res, alt: '' }],
        )
        useNostrStore.getState().setToast(`Uploaded to ${formatBlossomHost(res.server)}`)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setUploading(false)
      setUploadingHost(null)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const handlePublish = async () => {
    if (!signer?.canSign) {
      openAuthModal()
      return
    }
    const cleanText = text.trim()
    if (!cleanText && attachments.length === 0) return

    if (containsNsecSecret(cleanText)) {
      setError(NSEC_BLOCK_MESSAGE)
      return
    }

    if (isPollActive) {
      if (!cleanText) {
        setError('Enter a poll question first')
        return
      }
      if (trimmedPollOptions.length < 2) {
        setError('Zap poll must have at least 2 non-empty options')
        return
      }
      if (
        parsedMinSats !== null &&
        parsedMaxSats !== null &&
        parsedMinSats > parsedMaxSats
      ) {
        setError('Minimum sats cannot exceed maximum sats')
        return
      }
    }

    setError(null)
    setPublishing(true)
    try {
      const mediaUrls = attachments.map((a) => a.upload.url).join('\n')
      const fullContent = [cleanText, mediaUrls].filter(Boolean).join('\n\n')
      const imetaTags = attachments.map((a) => buildImetaTag(a.upload, a.alt))
      const pollTags = isPollActive
        ? buildZapPollTags({
            options: trimmedPollOptions,
            valueMinimum: parsedMinSats,
            valueMaximum: parsedMaxSats,
            closedAt:
              pollDurationHours !== null
                ? Math.floor(Date.now() / 1000) + pollDurationHours * 3600
                : null,
            pollType,
          })
        : []

      const published = await publishNote({
        kind: isPollActive ? KIND_ZAP_POLL : 1,
        content: fullContent,
        extraTags: [...imetaTags, ...pollTags],
        replyTo,
      })
      setText('')
      setAttachments([])
      setEditingAltUrl(null)
      setPreviewMode(false)
      setPollMode(false)
      setPollOptions(['', ''])
      setPollDurationHours(24)
      setPollMinSats('')
      setPollMaxSats('')
      setPollType('singlechoice')
      onPublished?.(published)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setPublishing(false)
    }
  }

  useEffect(() => {
    handlePublishRef.current = handlePublish
  })

  if (!signer?.canSign) {
    return (
      <div className="border-b border-fw-outline-variant p-4 flex items-center justify-between gap-3 bg-fw-surface-1">
        <p className="text-sm text-fw-muted">
          {pendingShareText && !replyTo
            ? 'Shared link ready — sign in to post it to Fire Wisp.'
            : signer
              ? 'Watch-only mode active. Sign in with NIP-07, Bunker, or your key to post.'
              : 'Browsing Fire Wisp read-only. Sign in to post, like, or upload media.'}
        </p>
        <button
          onClick={openAuthModal}
          className="px-4 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-sm font-semibold shrink-0 cursor-pointer"
        >
          Sign in
        </button>
      </div>
    )
  }

  return (
    <div
      className={
        compact
          ? 'border-b border-fw-outline-variant p-3 bg-fw-surface-0'
          : 'border-b border-fw-outline-variant px-3 py-3 bg-fw-surface-0'
      }
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault()
        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
          void handleFiles(e.dataTransfer.files)
          return
        }
        const droppedUrl =
          e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain')
        const cleanUrl = droppedUrl
          .split('\n')
          .map((l) => l.trim())
          .find((l) => l && !l.startsWith('#'))
        if (cleanUrl) {
          const cleaned = stripTrackingParamsInText(cleanUrl)
          if (cleaned.removedParams.length > 0) {
            useNostrStore
              .getState()
              .setToast(`Removed tracking (${cleaned.removedParams.slice(0, 3).join(', ')})`)
          }
          setText((prev) => {
            if (!prev.trim()) return cleaned.text
            const sep = prev.endsWith(' ') || prev.endsWith('\n') ? '' : '\n'
            return `${prev}${sep}${cleaned.text}`
          })
        }
      }}
    >
      <div
        className={`flex gap-3 ${
          compact
            ? ''
            : 'rounded-2xl bg-fw-surface-1 border border-fw-outline-variant shadow-sm p-3.5'
        }`}
      >
        <Avatar
          src={profile?.picture}
          pubkey={pubkey || ''}
          name={profile?.display_name || profile?.name}
          size={compact ? 'sm' : 'md'}
          disableHoverPreview
        />
        <div className="flex-1 min-w-0">
          {previewMode ? (
            <ComposerPreview
              text={text}
              attachments={attachments}
              pubkey={pubkey}
              displayName={profile?.display_name || profile?.name || ''}
              nip05={profile?.nip05}
              pollPreview={
                isPollActive
                  ? {
                      options: pollOptions,
                      durationHours: pollDurationHours,
                      minSats: parsedMinSats,
                      maxSats: parsedMaxSats,
                      pollType,
                    }
                  : null
              }
            />
          ) : (
            <>
              <div className="relative">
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
                />
                <EmotePicker
                  isOpen={emotes.pickerOpen}
                  onClose={emotes.closePicker}
                  onSelect={emotes.insertEmote}
                  recentEmotes={emotes.recentEmotes}
                  anchorRef={pickerBtnRef}
                  position="bottom"
                  align="left"
                />
                <textarea
                  ref={textareaRef}
                  value={text}
                  onChange={(e) => {
                    emotes.inputProps.onChange(e)
                    mentions.syncFromText(e.target.value, e.target.selectionStart ?? e.target.value.length)
                  }}
                  onKeyDown={(e) => {
                    if (mentions.handleKeyDown(e)) return
                    emotes.inputProps.onKeyDown(e)
                  }}
                  onSelect={(e) => {
                    mentions.syncFromElement(e.currentTarget, e.currentTarget.value)
                    emotes.inputProps.onSelect(e)
                  }}
                  onClick={(e) => {
                    mentions.syncFromElement(e.currentTarget, e.currentTarget.value)
                    emotes.inputProps.onClick(e)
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
                      void handleFiles(files)
                      return
                    }
                    const pastedText = dt.getData('text/plain')
                    if (pastedText) {
                      if (containsNsecSecret(pastedText)) {
                        e.preventDefault()
                        setError(NSEC_BLOCK_MESSAGE)
                        useNostrStore.getState().setToast(NSEC_BLOCK_MESSAGE)
                        return
                      }
                      const cleaned = stripTrackingParamsInText(pastedText)
                      if (cleaned.removedParams.length > 0) {
                        e.preventDefault()
                        const el = e.currentTarget
                        const start = el.selectionStart ?? text.length
                        const end = el.selectionEnd ?? text.length
                        const nextText = `${text.slice(0, start)}${cleaned.text}${text.slice(end)}`
                        const caret = start + cleaned.text.length
                        setText(nextText)
                        useNostrStore
                          .getState()
                          .setToast(
                            `Removed tracking (${cleaned.removedParams.slice(0, 3).join(', ')})`,
                          )
                        requestAnimationFrame(() => {
                          textareaRef.current?.setSelectionRange(caret, caret)
                        })
                      }
                    }
                  }}
                  rows={compact ? 2 : 3}
                  placeholder={
                    isPollActive
                      ? 'Ask a poll question… (Ctrl+Enter to post)'
                      : `${placeholder} (Ctrl+Enter to post)`
                  }
                  className="w-full rounded-xl bg-fw-surface-0 border-2 border-fw-outline-variant ring-1 ring-fw-outline-variant focus:ring-fw-primary/85 focus:border-fw-primary/45 shadow-[inset_0_2px_8px_rgba(0,0,0,0.75)] px-3.5 py-2.5 resize-none text-[15px] leading-relaxed text-fw-text placeholder-fw-muted focus:outline-none transition"
                />
              </div>

              {isPollActive && (
                <div className="mt-2.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant p-3 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-fw-accent-text">
                      <BarChart3 className="w-3.5 h-3.5" />
                      NIP-69 Zap Poll Options
                    </span>
                    <button
                      type="button"
                      onClick={() => setPollMode(false)}
                      className="text-[11px] text-fw-muted hover:text-fw-text cursor-pointer"
                    >
                      Remove poll
                    </button>
                  </div>

                  {!profile?.lud16 && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-fw-warning-text">
                      No Lightning Address on your profile yet — add one in Edit Profile so voters can zap your poll.
                    </div>
                  )}

                  <div className="space-y-1.5">
                    {pollOptions.map((opt, idx) => (
                      <div key={idx} className="flex items-center gap-1.5">
                        <input
                          id={`fw-compose-poll-option-${idx}`}
                          name={`compose-poll-option-${idx}`}
                          type="text"
                          value={opt}
                          maxLength={120}
                          onChange={(e) => {
                            const val = e.target.value
                            setPollOptions((prev) =>
                              prev.map((item, i) => (i === idx ? val : item)),
                            )
                          }}
                          placeholder={`Option ${idx + 1}`}
                          aria-label={`Poll option ${idx + 1}`}
                          className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text placeholder-fw-muted focus:outline-none focus:border-fw-primary"
                        />
                        {pollOptions.length > 2 && (
                          <button
                            type="button"
                            onClick={() =>
                              setPollOptions((prev) => prev.filter((_, i) => i !== idx))
                            }
                            aria-label={`Remove option ${idx + 1}`}
                            className="p-1.5 rounded-lg text-fw-muted hover:text-fw-error-text hover:bg-fw-surface-3 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  {pollOptions.length < 6 && (
                    <button
                      type="button"
                      onClick={() => setPollOptions((prev) => [...prev, ''])}
                      className="inline-flex items-center gap-1 text-xs font-medium text-fw-accent-text hover:underline cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Add option
                    </button>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-fw-outline-variant">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-fw-muted">
                      <span>Duration</span>
                      <select
                        value={pollDurationHours === null ? 'none' : String(pollDurationHours)}
                        onChange={(e) => {
                          const v = e.target.value
                          setPollDurationHours(v === 'none' ? null : Number(v))
                        }}
                        className="px-2 py-1 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-[11px] text-fw-text focus:outline-none focus:border-fw-primary"
                      >
                        <option value="6">6 hours</option>
                        <option value="24">24 hours</option>
                        <option value="72">3 days</option>
                        <option value="168">7 days</option>
                        <option value="none">No end</option>
                      </select>
                    </label>

                    <input
                      id="fw-compose-poll-min-sats"
                      name="compose-poll-min-sats"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={pollMinSats}
                      onChange={(e) =>
                        setPollMinSats(e.target.value.replace(/\D/g, '').slice(0, 9))
                      }
                      placeholder="Min sats"
                      aria-label="Minimum vote sats"
                      className="w-24 px-2 py-1 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-[11px] text-fw-text placeholder-fw-muted focus:outline-none focus:border-fw-primary"
                    />

                    <input
                      id="fw-compose-poll-max-sats"
                      name="compose-poll-max-sats"
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={pollMaxSats}
                      onChange={(e) =>
                        setPollMaxSats(e.target.value.replace(/\D/g, '').slice(0, 9))
                      }
                      placeholder="Max sats"
                      aria-label="Maximum vote sats"
                      className="w-24 px-2 py-1 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-[11px] text-fw-text placeholder-fw-muted focus:outline-none focus:border-fw-primary"
                    />

                    <div className="inline-flex rounded-lg bg-fw-surface-0 border border-fw-outline-variant p-0.5 text-[10px] font-semibold">
                      <button
                        type="button"
                        onClick={() => setPollType('singlechoice')}
                        className={`px-2 py-0.5 rounded transition cursor-pointer ${
                          pollType === 'singlechoice'
                            ? 'bg-fw-primary/25 text-fw-accent-text'
                            : 'text-fw-muted hover:text-fw-text'
                        }`}
                      >
                        Single
                      </button>
                      <button
                        type="button"
                        onClick={() => setPollType('multiplechoice')}
                        className={`px-2 py-0.5 rounded transition cursor-pointer ${
                          pollType === 'multiplechoice'
                            ? 'bg-fw-primary/25 text-fw-accent-text'
                            : 'text-fw-muted hover:text-fw-text'
                        }`}
                      >
                        Multiple
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {youtubePreviews.length > 0 && (
                <div className="mt-2.5 grid gap-2 grid-cols-1 sm:grid-cols-2">
                  {youtubePreviews.map((yt) => (
                    <YouTubeCard key={yt.videoId} video={yt} compact previewOnly />
                  ))}
                </div>
              )}

              {attachments.length > 0 && (
                <div className="flex flex-wrap gap-2 mt-2">
                  {attachments.map((att) => (
                    <div
                      key={att.upload.url}
                      title={`Hosted on ${formatBlossomHost(att.upload.server)}`}
                      className="relative group rounded-xl overflow-hidden border border-fw-outline-variant bg-fw-surface-0"
                    >
                      {att.upload.type.startsWith('image/') ? (
                        <img
                          src={att.upload.url}
                          alt={att.alt || 'Upload preview'}
                          referrerPolicy="no-referrer"
                          className="w-24 h-24 object-cover"
                        />
                      ) : (
                        <div className="w-24 h-24 flex items-center justify-center text-xs text-fw-muted p-2 text-center">
                          {att.upload.type}
                        </div>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setAttachments((p) => p.filter((a) => a.upload.url !== att.upload.url))
                          if (editingAltUrl === att.upload.url) setEditingAltUrl(null)
                        }}
                        className="absolute top-1 right-1 p-1 rounded-full bg-black/75 text-white hover:bg-red-600 cursor-pointer"
                        aria-label="Remove attachment"
                      >
                        <X className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingAltUrl(att.upload.url)}
                        className={`absolute bottom-1 left-1 px-1.5 py-0.5 rounded text-[10px] font-semibold flex items-center gap-0.5 cursor-pointer ${
                          att.alt
                            ? 'bg-emerald-600/90 text-white'
                            : 'bg-black/75 text-white hover:bg-fw-primary'
                        }`}
                      >
                        <FileText className="w-2.5 h-2.5" />
                        {att.alt ? 'ALT ✓' : '+ ALT'}
                      </button>
                    </div>
                  ))}
                </div>
              )}

              {editingAttachment && (
                <div className="mt-2 p-2.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant flex items-center gap-2">
                  <input
                    id="fw-compose-alt-text"
                    name="compose-alt-text"
                    type="text"
                    value={editingAttachment.alt}
                    onChange={(e) => {
                      const val = e.target.value
                      setAttachments((prev) =>
                        prev.map((a) =>
                          a.upload.url === editingAttachment.upload.url ? { ...a, alt: val } : a,
                        ),
                      )
                    }}
                    placeholder="Describe this image for accessibility (NIP-92 alt text)…"
                    className="flex-1 bg-transparent text-xs text-fw-text focus:outline-none"
                    autoFocus
                  />
                  <button
                    type="button"
                    onClick={() => setEditingAltUrl(null)}
                    className="px-2.5 py-1 rounded-lg bg-fw-primary text-fw-on-primary text-xs font-medium cursor-pointer"
                  >
                    Save
                  </button>
                </div>
              )}
            </>
          )}

          {error && (
            <p className="mt-2 text-xs text-fw-error-text bg-red-500/10 border border-red-500/20 rounded-lg px-2.5 py-1.5">
              {error}
            </p>
          )}

          <div className="flex items-center justify-between gap-2 mt-3 pt-2.5 border-t border-fw-outline-variant flex-wrap">
            <div className="flex items-center gap-2 min-w-0 flex-wrap">
              <input
                ref={fileRef}
                id="fw-compose-file-upload"
                name="compose-file-upload"
                type="file"
                accept="image/*,video/*,audio/*"
                multiple
                className="hidden"
                onChange={(e) => void handleFiles(e.target.files)}
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="p-2 rounded-lg text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 transition flex items-center gap-1.5 text-xs cursor-pointer shrink-0"
                title="Upload media via Blossom (EXIF stripped client-side)"
              >
                {uploading ? (
                  <Loader2 className="w-4 h-4 animate-spin text-fw-accent-text" />
                ) : (
                  <ImagePlus className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">
                  {uploading
                    ? uploadingHost
                      ? `Uploading to ${uploadingHost}…`
                      : 'Uploading…'
                    : 'Media'}
                </span>
              </button>

              {uploading && uploadingHost && (
                <span className="sm:hidden text-[11px] font-mono text-fw-accent-text truncate max-w-[180px]">
                  → {uploadingHost}
                </span>
              )}

              <button
                ref={pickerBtnRef}
                type="button"
                disabled={previewMode}
                onClick={emotes.togglePicker}
                aria-label="Insert emoji"
                title="Insert emoji (or type :shortcode)"
                className={`p-2 rounded-lg transition flex items-center gap-1 text-xs cursor-pointer shrink-0 disabled:opacity-35 ${
                  emotes.pickerOpen
                    ? 'bg-fw-primary/15 text-fw-accent-text'
                    : 'text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3'
                }`}
              >
                <Smile className="w-4 h-4" />
              </button>

              <button
                type="button"
                disabled={!hasDraft}
                onClick={() => setPreviewMode((v) => !v)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition cursor-pointer disabled:opacity-35 disabled:cursor-default shrink-0 border ${
                  previewMode
                    ? 'bg-fw-primary/15 border-fw-primary/40 text-fw-accent-text'
                    : 'bg-transparent border-transparent text-fw-muted hover:text-fw-text hover:bg-fw-surface-3'
                }`}
                title={previewMode ? 'Return to editing note' : 'Preview how your note will look before posting'}
              >
                {previewMode ? <Pencil className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                <span>{previewMode ? 'Edit' : 'Preview'}</span>
              </button>

              {!replyTo && (
                <button
                  type="button"
                  disabled={previewMode}
                  onClick={() => setPollMode((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition cursor-pointer disabled:opacity-35 disabled:cursor-default shrink-0 border ${
                    isPollActive
                      ? 'bg-fw-primary/15 border-fw-primary/40 text-fw-accent-text'
                      : 'bg-transparent border-transparent text-fw-muted hover:text-fw-text hover:bg-fw-surface-3'
                  }`}
                  title={isPollActive ? 'Remove NIP-69 Zap Poll' : 'Create a NIP-69 Zap Poll'}
                >
                  <BarChart3 className="w-3.5 h-3.5" />
                  <span>Poll</span>
                </button>
              )}

              {notePowEnabled && (
                <span
                  className="inline-flex items-center gap-1 text-[11px] text-fw-zap-text/90 bg-fw-zap/10 border border-fw-zap/20 px-2 py-0.5 rounded-full"
                  title="NIP-13 anti-spam proof-of-work mined automatically in a background Web Worker"
                >
                  <Cpu className="w-3 h-3" />
                  PoW {notePowBits}b
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={
                publishing ||
                uploading ||
                (!text.trim() && attachments.length === 0) ||
                !canPublishPoll
              }
              onClick={() => void handlePublish()}
              className="px-4 py-1.5 rounded-xl bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-40 text-fw-on-primary text-sm font-semibold flex items-center gap-1.5 transition cursor-pointer"
            >
              {publishing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {publishing ? 'Publishing…' : replyTo ? 'Reply' : isPollActive ? 'Post Poll' : 'Post'}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
