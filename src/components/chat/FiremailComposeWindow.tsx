import { useMemo, useRef, useState } from 'react'
import {
  ExternalLink,
  Loader2,
  Maximize2,
  Minimize2,
  Minus,
  Paperclip,
  Send,
  X,
} from 'lucide-react'
import { parseDmPeerInput } from '../../lib/nostr/dmView'
import {
  pubkeyToNostrMailAddress,
  type FiremailDraftAttachment,
} from '../../lib/nostr/firemail'
import { parseNip05Handle } from '../../lib/nostr/nip05'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../../lib/nostr/nsecGuard'
import { findMatchingProfiles } from '../../lib/nostr/profileSearch'
import { isValidHex64 } from '../../lib/sanitize'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useNostrStore } from '../../lib/store/useNostrStore'

export interface FiremailComposeSeed {
  toPubkey?: string
  toLabel?: string
  subject?: string
  bodyText?: string
  inReplyTo?: string
}

export function FiremailLogo({ size = 18 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect x="2" y="4.5" width="20" height="15" rx="3" fill="#0ea5e9" fillOpacity="0.18" stroke="#38bdf8" strokeWidth="1.6" />
      <path d="M3.5 6.5L12 12.6L20.5 6.5" stroke="#38bdf8" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      <path
        d="M17.8 2.2c.3 1.8-1 3-1.7 4-.7 1-.9 2-.3 3.1.4-.8 1-1.3 1.7-1.6-.2 1.2.5 2 1.2 2.5.6.4.8 1 .6 1.7-.3.9-1.2 1.4-2.3 1.4-1.9 0-3.4-1.5-3.4-3.5 0-2.3 1.6-4 2.7-5.3.7-.8 1.2-1.5 1.5-2.3z"
        fill="#f97316"
      />
    </svg>
  )
}

export function FiremailComposeWindow({
  open,
  seed,
  onClose,
}: {
  open: boolean
  seed?: FiremailComposeSeed | null
  onClose: () => void
}) {
  const pubkey = useAuthStore((s) => s.pubkey)
  const profiles = useNostrStore((s) => s.profiles)
  const follows = useNostrStore((s) => s.follows)
  const sendFiremail = useNostrStore((s) => s.sendFiremail)

  const [toInput, setToInput] = useState(seed?.toLabel || seed?.toPubkey || '')
  const [selectedPubkey, setSelectedPubkey] = useState<string | null>(seed?.toPubkey || null)
  const [subject, setSubject] = useState(seed?.subject || '')
  const [body, setBody] = useState(seed?.bodyText || '')
  const [attachments, setAttachments] = useState<FiremailDraftAttachment[]>([])
  const [minimized, setMinimized] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  const suggestions = useMemo(() => {
    const q = toInput.trim()
    if (!q || selectedPubkey) return []
    return findMatchingProfiles(q, profiles, { follows, limit: 6 })
  }, [toInput, selectedPubkey, profiles, follows])

  if (!open) return null

  const totalAttachmentBytes = attachments.reduce((sum, a) => sum + a.data.byteLength, 0)

  const handleFilePick = async (files: FileList | null) => {
    if (!files || files.length === 0) return
    const next: FiremailDraftAttachment[] = []
    for (const file of Array.from(files)) {
      if (file.size > 15 * 1024 * 1024) {
        setError(`Attachment "${file.name}" exceeds 15 MB limit.`)
        continue
      }
      const buf = new Uint8Array(await file.arrayBuffer())
      next.push({
        filename: file.name,
        mimeType: file.type || 'application/octet-stream',
        data: buf,
      })
    }
    if (next.length > 0) {
      setAttachments((prev) => [...prev, ...next])
    }
  }

  const handlePopOutWindow = () => {
    // Open a clean dedicated pop-out window pointed at /chat?compose=firemail
    if (typeof window === 'undefined') return
    const params = new URLSearchParams({ compose: 'firemail' })
    if (selectedPubkey) params.set('to', selectedPubkey)
    if (subject.trim()) params.set('subject', subject.trim())
    const popup = window.open(
      `/chat?${params.toString()}`,
      'firewisp_firemail_compose',
      'width=620,height=680,resizable=yes,scrollbars=yes',
    )
    if (popup) {
      onClose()
    } else {
      setExpanded(true)
    }
  }

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!pubkey) return
    setError(null)

    if (containsNsecSecret(subject) || containsNsecSecret(body)) {
      setError(NSEC_BLOCK_MESSAGE)
      return
    }

    let recipientPk = selectedPubkey
    const rawTo = toInput.trim()
    if (!recipientPk) {
      const normalizedPeer = rawTo.replace(/@nostr$/i, '')
      const parsed = parseDmPeerInput(normalizedPeer)
      if (parsed) {
        recipientPk = parsed
      } else if (rawTo.includes('@')) {
        setSending(true)
        try {
          const handle = parseNip05Handle(rawTo)
          if (handle) {
            const resp = await fetch(handle.url, {
              headers: { Accept: 'application/json' },
              credentials: 'omit',
              referrerPolicy: 'no-referrer',
            })
            if (resp.ok) {
              const data = (await resp.json()) as { names?: Record<string, unknown> } | null
              const match = data?.names?.[handle.localPart]
              if (typeof match === 'string' && isValidHex64(match.trim())) {
                recipientPk = match.trim().toLowerCase()
              }
            }
          }
        } catch {
          // handled below
        } finally {
          setSending(false)
        }
      }
    }

    if (!recipientPk) {
      setError('Enter a valid Nostr npub, nprofile, hex pubkey, or NIP-05 address (user@domain).')
      return
    }
    if (!subject.trim() && !body.trim() && attachments.length === 0) {
      setError('Add a subject, message body, or attachment before sending.')
      return
    }

    setSending(true)
    try {
      const myProfile = profiles[pubkey]
      const peerProfile = profiles[recipientPk]
      await sendFiremail({
        recipientPubkey: recipientPk,
        subject: subject.trim() || '(no subject)',
        bodyText: body,
        fromAddress: pubkeyToNostrMailAddress(pubkey, myProfile?.nip05),
        toAddress: pubkeyToNostrMailAddress(recipientPk, peerProfile?.nip05),
        inReplyTo: seed?.inReplyTo,
        attachments,
      })
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send Firemail.')
    } finally {
      setSending(false)
    }
  }

  const containerClass = expanded
    ? 'fixed inset-4 sm:inset-10 z-50 rounded-2xl bg-fw-surface-1 shadow-2xl shadow-black/70 flex flex-col overflow-hidden'
    : minimized
      ? 'fixed bottom-4 right-4 z-50 w-72 rounded-2xl bg-fw-surface-1 shadow-2xl shadow-black/60 overflow-hidden'
      : 'fixed bottom-4 right-4 z-50 w-[min(94vw,520px)] h-[min(78vh,540px)] rounded-2xl bg-fw-surface-1 shadow-2xl shadow-black/70 flex flex-col overflow-hidden'

  return (
    <div className={containerClass} role="dialog" aria-label="Compose Firemail">
      {/* Sky-blue Firemail top bar */}
      <div className="h-1 bg-sky-500/85 shrink-0" />
      <div className="px-3.5 py-2.5 bg-fw-surface-2/80 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <FiremailLogo size={18} />
          <span className="text-xs font-bold text-fw-text truncate">
            {subject.trim() || 'New Firemail'}
          </span>
          <span className="px-1.5 py-0.5 rounded-[2px] bg-sky-500/15 text-sky-800 dark:text-sky-400 text-[10px] font-semibold">
            E2EE · kind:1301
          </span>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setMinimized((v) => !v)}
            title={minimized ? 'Restore composer' : 'Minimize composer'}
            className="p-1 rounded-lg hover:bg-fw-surface-3 text-fw-muted hover:text-fw-text cursor-pointer"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => {
              setMinimized(false)
              setExpanded((v) => !v)
            }}
            title={expanded ? 'Restore dock size' : 'Expand composer'}
            className="p-1 rounded-lg hover:bg-fw-surface-3 text-fw-muted hover:text-fw-text cursor-pointer"
          >
            {expanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
          <button
            type="button"
            onClick={handlePopOutWindow}
            title="Pop out into separate browser window"
            className="p-1 rounded-lg hover:bg-fw-surface-3 text-fw-muted hover:text-fw-text cursor-pointer"
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title="Close composer"
            className="p-1 rounded-lg hover:bg-red-500/15 text-fw-muted hover:text-fw-error-text cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {!minimized && (
        <form onSubmit={(e) => void handleSend(e)} className="flex-1 flex flex-col min-h-0">
          {/* From field (user's automatic Firemail address) */}
          {pubkey && (
            <div className="px-3.5 py-1.5 border-b border-fw-outline-variant/40 flex items-center gap-2 bg-fw-surface-0/50">
              <span className="text-[11px] font-semibold text-fw-muted w-12 shrink-0">From</span>
              <span className="text-[11px] font-mono text-sky-800 dark:text-sky-400 truncate">
                {pubkeyToNostrMailAddress(pubkey, profiles[pubkey]?.nip05)}
              </span>
            </div>
          )}

          {/* To field with autocomplete */}
          <div className="relative px-3.5 py-2 border-b border-fw-outline-variant/60 flex items-center gap-2">
            <span className="text-[11px] font-semibold text-fw-muted w-12 shrink-0">To</span>
            <input
              type="text"
              value={toInput}
              onChange={(e) => {
                setToInput(e.target.value)
                setSelectedPubkey(null)
              }}
              placeholder="npub1…, NIP-05 (user@domain), or contact name"
              className="flex-1 bg-transparent text-xs text-fw-text placeholder:text-fw-muted focus:outline-none"
            />
            {selectedPubkey && (
              <button
                type="button"
                onClick={() => {
                  setSelectedPubkey(null)
                  setToInput('')
                }}
                className="text-[10px] px-1.5 py-0.5 rounded-[2px] bg-sky-500/15 text-sky-800 dark:text-sky-400 cursor-pointer"
              >
                Verified ×
              </button>
            )}
            {suggestions.length > 0 && (
              <div className="absolute left-3 right-3 top-full mt-1 z-20 rounded-xl bg-fw-surface-2 shadow-xl py-1 max-h-40 overflow-y-auto">
                {suggestions.map((m) => (
                  <button
                    key={m.pubkey}
                    type="button"
                    onClick={() => {
                      setSelectedPubkey(m.pubkey)
                      setToInput(m.nip05 || m.display_name || m.name || m.pubkey)
                    }}
                    className="w-full px-3 py-1.5 text-left text-xs hover:bg-fw-surface-3 flex items-center justify-between gap-2 cursor-pointer"
                  >
                    <span className="font-medium text-fw-text truncate">
                      {m.display_name || m.name || `${m.pubkey.slice(0, 12)}…`}
                    </span>
                    {m.nip05 && (
                      <span className="text-[10px] text-fw-muted truncate">{m.nip05}</span>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Subject field */}
          <div className="px-3.5 py-2 border-b border-fw-outline-variant/60 flex items-center gap-2">
            <span className="text-[11px] font-semibold text-fw-muted w-12 shrink-0">Subject</span>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Subject line"
              className="flex-1 bg-transparent text-xs text-fw-text placeholder:text-fw-muted focus:outline-none"
            />
          </div>

          {/* Body */}
          <textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder="Write your encrypted Nostr email…"
            className="flex-1 w-full px-3.5 py-3 bg-transparent text-xs text-fw-text placeholder:text-fw-muted focus:outline-none resize-none leading-relaxed"
          />

          {/* Attachments strip */}
          {attachments.length > 0 && (
            <div className="px-3.5 py-2 border-t border-fw-outline-variant/60 flex flex-wrap gap-1.5">
              {attachments.map((att, idx) => (
                <span
                  key={`${att.filename}-${idx}`}
                  className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-fw-surface-2 text-[11px] text-fw-text"
                >
                  <Paperclip className="w-3 h-3 text-sky-700 dark:text-sky-400" />
                  <span className="truncate max-w-[160px]">{att.filename}</span>
                  <span className="text-fw-muted tabular-nums">
                    {(att.data.byteLength / 1024).toFixed(1)} KB
                  </span>
                  <button
                    type="button"
                    onClick={() => setAttachments((prev) => prev.filter((_, i) => i !== idx))}
                    className="text-fw-muted hover:text-fw-error-text cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          {error && (
            <div className="mx-3.5 mb-2 rounded-lg bg-red-500/15 px-3 py-1.5 text-[11px] text-fw-error-text">
              {error}
            </div>
          )}

          {/* Footer actions */}
          <div className="px-3.5 py-2.5 border-t border-fw-outline-variant/60 bg-fw-surface-2/40 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                className="hidden"
                onChange={(e) => {
                  void handleFilePick(e.target.files)
                  e.target.value = ''
                }}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Paperclip className="w-3.5 h-3.5" />
                Attach
              </button>
              {totalAttachmentBytes > 0 && (
                <span className="text-[10px] text-fw-muted">
                  AES-GCM encrypted via Blossom
                </span>
              )}
            </div>

            <button
              type="submit"
              disabled={sending}
              className="px-4 py-1.5 rounded-[2px] bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-black text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 transition"
            >
              {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
              Send Firemail
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
