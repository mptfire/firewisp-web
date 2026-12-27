import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Event } from 'nostr-tools/pure'
import {
  ArrowDownUp,
  Cloud,
  Cpu,
  Eye,
  FileText,
  Film,
  ImagePlus,
  Loader2,
  Music,
  Pencil,
  Quote,
  Send,
  Smile,
  X,
  Youtube,
} from 'lucide-react'
import { useEmoteInput } from '../hooks/useEmoteInput'
import { extractNip30EmojiMap } from '../lib/emotes/nip30'
import { EmoteAutocomplete } from './emotes/EmoteAutocomplete'
import { EmotePicker } from './emotes/EmotePicker'
import { EmoteText } from './emotes/EmoteText'
import { GatedMedia } from './GatedMedia'
import { formatRelativeTime } from '../lib/format'
import {
  blobItemToUploadResult,
  buildImetaTag,
  formatBlossomHost,
  formatBlossomUploadToast,
  uploadToBlossom,
  type BlossomUploadResult,
} from '../lib/nostr/blossom'
import { parseNoteContent } from '../lib/nostr/content'
import { buildQuoteNotePayload } from '../lib/nostr/quote'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { Avatar } from './Avatar'
import { BlossomGalleryModal } from './BlossomGalleryModal'

interface UploadedDraft {
  upload: BlossomUploadResult
  alt: string
}

interface QuoteNoteModalProps {
  target: Event
  onClose: () => void
  onPublished?: (ev: Event) => void
}

export function QuoteNoteModal({ target, onClose, onPublished }: QuoteNoteModalProps) {
  const signer = useAuthStore((s) => s.signer)
  const myPubkey = useAuthStore((s) => s.pubkey)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const myProfile = useNostrStore((s) => (myPubkey ? s.profiles[myPubkey] : undefined))
  const targetProfile = useNostrStore((s) => s.profiles[target.pubkey])
  const publishNote = useNostrStore((s) => s.publishNote)
  const notePowEnabled = useSettingsStore((s) => s.notePowEnabled)
  const notePowBits = useSettingsStore((s) => s.notePowBits)
  const blossomServers = useSettingsStore((s) => s.blossomServers)
  const asciiEmoticonsEnabled = useSettingsStore((s) => s.asciiEmoticonsEnabled)

  const [comment, setComment] = useState('')
  const [attachments, setAttachments] = useState<UploadedDraft[]>([])
  const [editingAltUrl, setEditingAltUrl] = useState<string | null>(null)
  const [placement, setPlacement] = useState<'below' | 'above'>('below')
  const [previewMode, setPreviewMode] = useState(false)
  const [quoteExpanded, setQuoteExpanded] = useState(false)
  const [uploading, setUploading] = useState(false)
  const [uploadingHost, setUploadingHost] = useState<string | null>(null)
  const [blossomGalleryOpen, setBlossomGalleryOpen] = useState(false)
  const [publishing, setPublishing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement | null>(null)
  const fileRef = useRef<HTMLInputElement | null>(null)
  const pickerBtnRef = useRef<HTMLButtonElement | null>(null)
  const handlePublishRef = useRef<() => Promise<void>>(async () => {})

  const emotes = useEmoteInput({
    value: comment,
    onChange: setComment,
    inputRef: textareaRef,
    asciiConvertEnabled: asciiEmoticonsEnabled,
    onExtraKeyDown: (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !publishing && !uploading) {
        e.preventDefault()
        void handlePublishRef.current()
      }
    },
  })
  const targetEmojiMap = useMemo(() => extractNip30EmojiMap(target.tags), [target.tags])

  const editingAttachment = useMemo(
    () => (editingAltUrl ? attachments.find((a) => a.upload.url === editingAltUrl) ?? null : null),
    [editingAltUrl, attachments],
  )

  useEffect(() => {
    if (editingAltUrl && !editingAttachment) setEditingAltUrl(null)
  }, [editingAltUrl, editingAttachment])

  const parsedTarget = useMemo(() => parseNoteContent(target), [target])
  const targetImages = useMemo(
    () => parsedTarget.media.filter((m) => m.kind === 'image'),
    [parsedTarget.media],
  )
  const firstImage = targetImages[0]
  const extraImageCount = Math.max(0, targetImages.length - 1)
  const hasVideo = parsedTarget.media.some((m) => m.kind === 'video')
  const hasAudio = parsedTarget.media.some((m) => m.kind === 'audio')
  const firstYoutube = parsedTarget.youtube[0]
  const firstSongLink = parsedTarget.songLinks[0]

  const targetName =
    targetProfile?.display_name ||
    targetProfile?.name ||
    `${target.pubkey.slice(0, 12)}…`

  const targetSnippet = useMemo(() => {
    const cleaned = (target.content || '')
      .replace(/https?:\/\/\S+\.(?:png|jpe?g|gif|webp|avif|jxl|mp4|webm|mov|m4v)([?#]\S*)?/gi, '')
      .trim()
    return cleaned || target.content
  }, [target.content])

  const isLongQuote = useMemo(() => {
    if (targetSnippet.length > 320) return true
    return targetSnippet.split('\n').length > 6
  }, [targetSnippet])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    if (signer?.canSign && !previewMode) {
      requestAnimationFrame(() => textareaRef.current?.focus())
    }
  }, [signer?.canSign, previewMode])

  // Auto-resize commentary textarea smoothly between 120px and 280px
  useEffect(() => {
    const el = textareaRef.current
    if (!el || previewMode) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(280, Math.max(120, el.scrollHeight))}px`
  }, [comment, previewMode])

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
        useNostrStore.getState().setToast(formatBlossomUploadToast(res))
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
    if (publishing || uploading) return
    setError(null)
    setPublishing(true)
    try {
      const mediaUrls = attachments.map((a) => a.upload.url).join('\n')
      const commentWithMedia = [comment.trim(), mediaUrls].filter(Boolean).join('\n\n')
      const imetaTags = attachments.map((a) => buildImetaTag(a.upload, a.alt))
      const { content, extraTags: quoteExtraTags } = buildQuoteNotePayload({
        comment: commentWithMedia,
        target,
        placement,
      })
      const published = await publishNote({
        content,
        extraTags: [...imetaTags, ...quoteExtraTags],
      })
      useNostrStore.getState().setToast('Quote posted!')
      onPublished?.(published)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish quote post')
    } finally {
      setPublishing(false)
    }
  }

  useEffect(() => {
    handlePublishRef.current = handlePublish
  })

  const quotedCardPreview = (
    <div className="p-3.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-sm space-y-2.5">
      <div className="flex items-center gap-2">
        <Avatar
          src={targetProfile?.picture}
          pubkey={target.pubkey}
          name={targetProfile?.display_name || targetProfile?.name}
          size="sm"
        />
        <span className="text-xs font-medium text-fw-text-secondary truncate">{targetName}</span>
        <span className="text-[11px] text-fw-muted">
          · {formatRelativeTime(target.created_at)}
        </span>
      </div>

      {targetSnippet && (
        <div className="space-y-1">
          <p
            className={`text-fw-text text-[13px] whitespace-pre-wrap break-words leading-relaxed ${
              isLongQuote && !quoteExpanded ? 'line-clamp-6' : ''
            }`}
          >
            <EmoteText text={targetSnippet} emojiMap={targetEmojiMap} />
          </p>
          {isLongQuote && (
            <button
              type="button"
              onClick={() => setQuoteExpanded((v) => !v)}
              className="text-[11px] font-semibold text-fw-accent-text hover:underline cursor-pointer"
            >
              {quoteExpanded ? 'Show less' : 'Show more'}
            </button>
          )}
        </div>
      )}

      {firstImage && (
        <div className="relative inline-block">
          <GatedMedia kind="image" url={firstImage.url} compact>
            <img
              src={firstImage.url}
              alt={firstImage.alt || 'Quoted image'}
              loading="lazy"
              referrerPolicy="no-referrer"
              className="rounded-lg max-h-56 max-w-full w-auto h-auto object-contain bg-fw-surface-0 border border-fw-outline-variant"
            />
          </GatedMedia>
          {extraImageCount > 0 && (
            <span className="absolute bottom-1.5 right-1.5 px-1.5 py-0.5 rounded bg-black/80 border border-white/15 text-[10px] font-semibold text-white">
              +{extraImageCount} more
            </span>
          )}
        </div>
      )}

      {(hasVideo || hasAudio || firstYoutube || firstSongLink) && (
        <div className="flex flex-wrap gap-1.5 pt-0.5">
          {hasVideo && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-fw-surface-2 border border-fw-outline-variant text-[11px] text-fw-text-secondary">
              <Film className="w-3 h-3 text-fw-accent-text" />
              Video attachment
            </span>
          )}
          {hasAudio && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-fw-surface-2 border border-fw-outline-variant text-[11px] text-fw-text-secondary">
              <Music className="w-3 h-3 text-fw-accent-text" />
              Audio attachment
            </span>
          )}
          {firstYoutube && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-fw-surface-2 border border-fw-outline-variant text-[11px] text-fw-text-secondary">
              <Youtube className="w-3 h-3 text-fw-error-text" />
              YouTube video
            </span>
          )}
          {firstSongLink && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-fw-surface-2 border border-fw-outline-variant text-[11px] text-fw-text-secondary">
              <Music className="w-3 h-3 text-fw-success-text" />
              Song link
            </span>
          )}
        </div>
      )}
    </div>
  )

  const commentarySection = signer?.canSign ? (
    previewMode ? (
      <div className="rounded-xl bg-fw-surface-0 border border-fw-outline-variant p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2 pb-2 border-b border-fw-outline-variant">
          <div className="flex items-center gap-2 min-w-0">
            <Avatar
              src={myProfile?.picture}
              pubkey={myPubkey || ''}
              name={myProfile?.display_name || myProfile?.name}
              size="sm"
            />
            <span className="text-xs font-semibold text-fw-text truncate">
              {myProfile?.display_name ||
                myProfile?.name ||
                (myPubkey ? `${myPubkey.slice(0, 10)}…` : 'You')}
            </span>
            <span className="text-[11px] text-fw-muted">· now</span>
          </div>
          <span className="px-2 py-0.5 rounded-full bg-fw-primary/15 border border-fw-primary/30 text-[10px] font-semibold text-fw-accent-text shrink-0">
            Preview
          </span>
        </div>

        {comment.trim() ? (
          <p className="text-sm leading-relaxed text-fw-text whitespace-pre-wrap break-words">
            {comment.trim()}
          </p>
        ) : (
          <p className="text-xs italic text-fw-muted">No commentary added (quoting note directly)</p>
        )}

        {attachments.length > 0 && (
          <div className={`grid gap-2 ${attachments.length === 1 ? 'grid-cols-1' : 'grid-cols-2'}`}>
            {attachments.map((att) =>
              att.upload.type.startsWith('image/') ? (
                <div
                  key={att.upload.url}
                  className="relative rounded-xl overflow-hidden border border-fw-outline-variant bg-fw-surface-0 flex items-center justify-center"
                >
                  <img
                    src={att.upload.url}
                    alt={att.alt || 'Quote attachment preview'}
                    referrerPolicy="no-referrer"
                    className="max-h-60 max-w-full w-auto h-auto object-contain"
                  />
                  {att.alt && (
                    <span className="absolute bottom-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-semibold text-emerald-300">
                      ALT
                    </span>
                  )}
                </div>
              ) : (
                <div
                  key={att.upload.url}
                  className="px-3 py-2 rounded-lg border border-fw-outline-variant bg-fw-surface-0 text-xs text-fw-muted truncate"
                >
                  {att.upload.url}
                </div>
              ),
            )}
          </div>
        )}
      </div>
    ) : (
      <div className="flex gap-3">
        <Avatar
          src={myProfile?.picture}
          pubkey={myPubkey || ''}
          name={myProfile?.display_name || myProfile?.name}
          size="md"
        />
        <div className="flex-1 min-w-0 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-fw-text truncate">
              {myProfile?.display_name ||
                myProfile?.name ||
                (myPubkey ? `${myPubkey.slice(0, 10)}…` : 'You')}
            </span>
            <span className="text-[11px] font-mono tabular-nums text-fw-muted">
              {comment.length} chars
            </span>
          </div>
          <div className="relative">
            <EmoteAutocomplete
              isOpen={emotes.autocompleteOpen}
              query={emotes.autocompleteQuery}
              results={emotes.autocompleteResults}
              activeIndex={emotes.autocompleteActiveIndex}
              onSelect={emotes.selectAutocompleteEmote}
              onHoverIndex={emotes.setAutocompleteActiveIndex}
              position="bottom"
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
              value={comment}
              onChange={emotes.inputProps.onChange}
              onKeyDown={emotes.inputProps.onKeyDown}
              onSelect={emotes.inputProps.onSelect}
              onClick={emotes.inputProps.onClick}
              onPaste={(e) => {
                const files = e.clipboardData?.files
                if (files && files.length > 0) {
                  e.preventDefault()
                  void handleFiles(files)
                }
              }}
              rows={5}
              placeholder="Add a comment… (optional · Ctrl+Enter to post)"
              className="w-full min-h-[120px] max-h-[280px] rounded-xl bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-primary px-3.5 py-2.5 text-sm leading-relaxed text-fw-text placeholder-fw-muted resize-y focus:outline-none"
            />
          </div>

          {attachments.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-0.5">
              {attachments.map((att) => (
                <div
                  key={att.upload.url}
                  title={`Hosted on ${formatBlossomHost(att.upload.server)}`}
                  className="relative group rounded-xl overflow-hidden border border-fw-outline-variant bg-fw-surface-0 w-24 h-24 flex items-center justify-center"
                >
                  {att.upload.type.startsWith('image/') ? (
                    <img
                      src={att.upload.url}
                      alt={att.alt || 'Uploaded media'}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span className="text-[10px] text-fw-muted px-1.5 text-center truncate">
                      {att.upload.type.split('/')[0] || 'media'}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setAttachments((prev) => prev.filter((x) => x.upload.url !== att.upload.url))
                      if (editingAltUrl === att.upload.url) setEditingAltUrl(null)
                    }}
                    aria-label="Remove attachment"
                    className="absolute top-1 right-1 p-0.5 rounded-full bg-black/80 text-white hover:bg-red-500 transition cursor-pointer"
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
            <div className="p-2.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant flex items-center gap-2">
              <input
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
                className="px-2.5 py-1 rounded-lg bg-fw-primary text-xs font-medium text-fw-on-primary cursor-pointer"
              >
                Save
              </button>
            </div>
          )}
        </div>
      </div>
    )
  ) : (
    <div className="rounded-xl bg-fw-surface-1 border border-fw-outline-variant p-3 flex items-center justify-between gap-3">
      <p className="text-xs text-fw-text-secondary">
        Sign in with NIP-07, Bunker, or your key to publish a quote post.
      </p>
      <button
        type="button"
        onClick={openAuthModal}
        className="px-3.5 py-1.5 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-xs font-semibold text-fw-on-primary shrink-0 cursor-pointer"
      >
        Sign In
      </button>
    </div>
  )

  const modal = (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Quote Post"
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-fw-surface-1 border border-fw-outline-variant shadow-2xl shadow-black/70 overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-fw-outline-variant bg-fw-surface-1 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-7 h-7 rounded-lg ember-gradient flex items-center justify-center text-fw-on-primary shrink-0">
              <Quote className="w-3.5 h-3.5" />
            </span>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-fw-text leading-tight truncate">Quote Post</h2>
              <p className="text-[11px] text-fw-muted truncate">
                Add your commentary and quote this note via NIP-18
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quote dialog"
            className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div
          className="p-4 sm:p-5 space-y-3.5 overflow-y-auto"
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            if (e.dataTransfer?.files?.length) {
              e.preventDefault()
              void handleFiles(e.dataTransfer.files)
            }
          }}
        >
          {placement === 'above' ? (
            <>
              {quotedCardPreview}
              {commentarySection}
            </>
          ) : (
            <>
              {commentarySection}
              {quotedCardPreview}
            </>
          )}

          {error && (
            <p className="text-xs text-fw-error-text bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">
              {error}
            </p>
          )}
        </div>

        {/* Footer Toolbar */}
        <div className="px-4 py-3 border-t border-fw-outline-variant bg-fw-surface-1 flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            <input
              ref={fileRef}
              type="file"
              accept="image/*,video/*,audio/*"
              multiple
              className="hidden"
              onChange={(e) => void handleFiles(e.target.files)}
            />
            {signer?.canSign && (
              <>
                <button
                  type="button"
                  disabled={uploading || publishing}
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

                <button
                  type="button"
                  disabled={uploading || publishing}
                  onClick={() => setBlossomGalleryOpen(true)}
                  className="p-2 rounded-lg text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 transition flex items-center gap-1.5 text-xs cursor-pointer shrink-0"
                  title="Browse Blossom Cloud uploads"
                  aria-label="Browse Blossom Cloud"
                >
                  <Cloud className="w-4 h-4" />
                  <span className="hidden sm:inline">Cloud</span>
                </button>

                <button
                  ref={pickerBtnRef}
                  type="button"
                  disabled={previewMode || uploading || publishing}
                  onClick={emotes.togglePicker}
                  aria-label="Insert emoji"
                  title="Insert emoji & custom emotes (or type :shortcode)"
                  className={`px-2 py-1.5 rounded-lg transition flex items-center gap-1.5 text-xs font-medium cursor-pointer shrink-0 disabled:opacity-35 ${
                    emotes.pickerOpen
                      ? 'bg-fw-primary/15 text-fw-accent-text'
                      : 'text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3'
                  }`}
                >
                  <Smile className="w-4 h-4" />
                  <span className="hidden sm:inline">Emoji</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPlacement((p) => (p === 'below' ? 'above' : 'below'))}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
                    placement === 'above'
                      ? 'bg-fw-primary/15 text-fw-accent-text'
                      : 'bg-fw-surface-2 text-fw-text-secondary hover:text-fw-text'
                  }`}
                  title="Toggle whether quoted note sits below or above your commentary"
                >
                  <ArrowDownUp className="w-3.5 h-3.5" />
                  <span>{placement === 'below' ? 'Quote below' : 'Quote above'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => setPreviewMode((v) => !v)}
                  className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition cursor-pointer shrink-0 ${
                    previewMode
                      ? 'bg-fw-primary/15 text-fw-accent-text'
                      : 'bg-transparent text-fw-muted hover:text-fw-text hover:bg-fw-surface-3'
                  }`}
                  title={previewMode ? 'Return to editing quote' : 'Preview how your quote post will look'}
                >
                  {previewMode ? (
                    <Pencil className="w-3.5 h-3.5" />
                  ) : (
                    <Eye className="w-3.5 h-3.5" />
                  )}
                  <span>{previewMode ? 'Edit' : 'Preview'}</span>
                </button>
              </>
            )}

            {notePowEnabled && (
              <span
                className="inline-flex items-center gap-1 text-[10px] text-fw-zap-text/90 bg-fw-zap/10 border border-fw-zap/20 px-2 py-0.5 rounded-full shrink-0"
                title="NIP-13 anti-spam proof-of-work mined automatically in a background Web Worker"
              >
                <Cpu className="w-3 h-3" />
                PoW {notePowBits}b
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-medium text-fw-text-secondary cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={!signer?.canSign || publishing || uploading}
              onClick={() => void handlePublish()}
              className="px-4 py-1.5 rounded-xl bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-40 text-xs font-semibold text-fw-on-primary flex items-center gap-1.5 transition cursor-pointer"
            >
              {publishing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
              {publishing ? 'Posting…' : 'Quote Post'}
            </button>
          </div>
        </div>
      </div>
      <BlossomGalleryModal
        isOpen={blossomGalleryOpen}
        onClose={() => setBlossomGalleryOpen(false)}
        onInsertBlob={(blob) => {
          setAttachments((prev) =>
            prev.some((a) => a.upload.url === blob.url)
              ? prev
              : [...prev, { upload: blobItemToUploadResult(blob), alt: '' }],
          )
          requestAnimationFrame(() => textareaRef.current?.focus())
        }}
      />
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : null
}
