import { useMemo, useState } from 'react'
import {
  ArrowLeft,
  Check,
  Copy,
  Download,
  Forward,
  Inbox,
  Loader2,
  Lock,
  Paperclip,
  Plus,
  Reply,
  Send,
  ShieldCheck,
} from 'lucide-react'
import { formatRelativeTime } from '../../lib/format'
import {
  decryptFiremailMimeFromBlossom,
  parseRfc2822Email,
  pubkeyToNostrMailAddress,
  triggerAttachmentDownload,
  type FiremailMessage,
} from '../../lib/nostr/firemail'
import { PROTOCOL_META } from '../../messaging/api/transport'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import { Avatar } from '../Avatar'
import { FiremailLogo, type FiremailComposeSeed } from './FiremailComposeWindow'

export function FiremailPanel({
  onCompose,
}: {
  onCompose: (seed?: FiremailComposeSeed) => void
}) {
  const pubkey = useAuthStore((s) => s.pubkey)
  const firemails = useNostrStore((s) => s.firemails)
  const updateFiremailDecrypted = useNostrStore((s) => s.updateFiremailDecrypted)
  const profiles = useNostrStore((s) => s.profiles)
  const blossomServers = useSettingsStore((s) => s.blossomServers)

  const [folder, setFolder] = useState<'inbox' | 'sent'>('inbox')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [decryptingId, setDecryptingId] = useState<string | null>(null)
  const [decryptError, setDecryptError] = useState<string | null>(null)
  const [copiedAddr, setCopiedAddr] = useState(false)

  const myPk = pubkey?.toLowerCase() ?? ''
  const myProfile = myPk ? profiles[myPk] : undefined
  const myFiremailAddress = myPk ? pubkeyToNostrMailAddress(myPk, myProfile?.nip05) : ''
  const myNpubAddress = myPk ? pubkeyToNostrMailAddress(myPk) : ''

  const filtered = useMemo(() => {
    const list = firemails.filter((m) =>
      folder === 'sent' ? m.senderPubkey === myPk : m.senderPubkey !== myPk || m.recipientPubkey === myPk,
    )
    return [...list].sort((a, b) => b.createdAt - a.createdAt)
  }, [firemails, folder, myPk])

  const selected: FiremailMessage | null = useMemo(
    () => firemails.find((m) => m.id === selectedId) ?? null,
    [firemails, selectedId],
  )

  const handleDecryptBlossomMail = async (mail: FiremailMessage) => {
    if (!mail.blossomRef) return
    setDecryptingId(mail.id)
    setDecryptError(null)
    try {
      const mimeText = await decryptFiremailMimeFromBlossom(mail.blossomRef, blossomServers)
      const parsed = parseRfc2822Email(mimeText)
      updateFiremailDecrypted(mail.id, {
        bodyText: parsed.bodyText,
        subject: parsed.subject || mail.subject,
        attachments: parsed.attachments,
      })
    } catch (err) {
      setDecryptError(err instanceof Error ? err.message : 'Failed to decrypt Blossom email.')
    } finally {
      setDecryptingId(null)
    }
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Colored protocol indicator bar */}
      <div className={`h-1 w-full ${PROTOCOL_META.firemail.barClass} shrink-0`} />
      <div className="px-4 py-2 bg-fw-surface-1/60 border-b border-fw-outline-variant flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-2">
          <FiremailLogo size={18} />
          <span className="text-xs font-bold text-fw-text">Firemail</span>
          <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${PROTOCOL_META.firemail.badgeClass}`}>
            {PROTOCOL_META.firemail.fullLabel}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setFolder('inbox')
              setSelectedId(null)
            }}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
              folder === 'inbox' ? 'bg-sky-500/15 text-sky-400' : 'bg-fw-surface-2 text-fw-muted hover:text-fw-text'
            }`}
          >
            <Inbox className="w-3.5 h-3.5" /> Inbox
          </button>
          <button
            type="button"
            onClick={() => {
              setFolder('sent')
              setSelectedId(null)
            }}
            className={`px-2.5 py-1 rounded-lg text-xs font-medium inline-flex items-center gap-1 cursor-pointer ${
              folder === 'sent' ? 'bg-sky-500/15 text-sky-400' : 'bg-fw-surface-2 text-fw-muted hover:text-fw-text'
            }`}
          >
            <Send className="w-3.5 h-3.5" /> Sent
          </button>
          <button
            type="button"
            onClick={() => onCompose()}
            className="px-3 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-black text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition"
          >
            <Plus className="w-3.5 h-3.5" /> Compose
          </button>
        </div>
      </div>

      {/* User's Firemail address bar */}
      {myFiremailAddress && (
        <div className="px-4 py-2 bg-fw-surface-0 border-b border-fw-outline-variant/60 flex items-center justify-between gap-2 flex-wrap text-xs shrink-0">
          <div className="min-w-0 flex items-center gap-2 flex-wrap">
            <span className="text-[11px] font-semibold text-fw-muted shrink-0">Your address:</span>
            <code className="text-sky-400 font-mono text-[11px] truncate max-w-[280px] sm:max-w-[420px]">
              {myFiremailAddress}
            </code>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(myFiremailAddress)
                setCopiedAddr(true)
                setTimeout(() => setCopiedAddr(false), 1800)
              }}
              className="px-2 py-0.5 bg-fw-surface-2 hover:bg-fw-surface-3 text-[10px] font-medium text-fw-text inline-flex items-center gap-1 cursor-pointer"
              title="Copy your Firemail address"
            >
              {copiedAddr ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
              {copiedAddr ? 'Copied' : 'Copy'}
            </button>
          </div>
          {myNpubAddress !== myFiremailAddress && (
            <span className="text-[10px] text-fw-muted truncate max-w-[220px]" title={myNpubAddress}>
              Also accepts npub@nostr
            </span>
          )}
        </div>
      )}

      {selected ? (
        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => {
                setSelectedId(null)
                setDecryptError(null)
              }}
              className="px-2.5 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 text-xs font-medium text-fw-text inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to {folder}
            </button>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  onCompose({
                    toPubkey: selected.senderPubkey === myPk ? selected.recipientPubkey : selected.senderPubkey,
                    toLabel: selected.senderPubkey === myPk ? selected.to : selected.from,
                    subject: selected.subject.startsWith('Re:') ? selected.subject : `Re: ${selected.subject}`,
                    bodyText: `\n\n--- On ${new Date(selected.createdAt * 1000).toLocaleString()}, ${selected.from} wrote: ---\n${selected.bodyText}`,
                    inReplyTo: `<${selected.emailId}@firemail.nostr>`,
                  })
                }
                className="px-2.5 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 text-xs font-medium text-fw-text inline-flex items-center gap-1 cursor-pointer"
              >
                <Reply className="w-3.5 h-3.5" /> Reply
              </button>
              <button
                type="button"
                onClick={() =>
                  onCompose({
                    subject: selected.subject.startsWith('Fwd:') ? selected.subject : `Fwd: ${selected.subject}`,
                    bodyText: `\n\n--- Forwarded Firemail ---\nFrom: ${selected.from}\nSubject: ${selected.subject}\n\n${selected.bodyText}`,
                  })
                }
                className="px-2.5 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 text-xs font-medium text-fw-text inline-flex items-center gap-1 cursor-pointer"
              >
                <Forward className="w-3.5 h-3.5" /> Forward
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-fw-surface-1 p-4 space-y-3">
            <h2 className="text-base font-bold text-fw-text">{selected.subject}</h2>
            <div className="flex items-center justify-between gap-2 text-xs text-fw-muted flex-wrap">
              <div className="space-y-0.5">
                <div>
                  <span className="font-semibold text-fw-text-secondary">From:</span> {selected.from}
                </div>
                <div>
                  <span className="font-semibold text-fw-text-secondary">To:</span> {selected.to}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center gap-1 text-[11px] text-fw-success-text">
                  <ShieldCheck className="w-3.5 h-3.5" /> NIP-59 Verified
                </span>
                <span className="tabular-nums">{new Date(selected.createdAt * 1000).toLocaleString()}</span>
              </div>
            </div>

            {selected.requiresBlossomDecrypt && selected.blossomRef ? (
              <div className="rounded-xl bg-fw-surface-2 p-4 text-center space-y-2">
                <Lock className="w-5 h-5 text-sky-400 mx-auto" />
                <p className="text-xs text-fw-text-secondary">
                  This large Firemail / attachment payload is AES-256-GCM encrypted on Blossom.
                  Click below to fetch and decrypt locally.
                </p>
                <button
                  type="button"
                  disabled={decryptingId === selected.id}
                  onClick={() => void handleDecryptBlossomMail(selected)}
                  className="px-4 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-black text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {decryptingId === selected.id ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  Decrypt &amp; Load Email
                </button>
                {decryptError && <p className="text-xs text-fw-error-text">{decryptError}</p>}
              </div>
            ) : (
              <pre className="whitespace-pre-wrap break-words font-sans text-xs text-fw-text leading-relaxed pt-2 border-t border-fw-outline-variant/60">
                {selected.bodyText || '(empty body)'}
              </pre>
            )}

            {selected.attachments.length > 0 && (
              <div className="pt-3 border-t border-fw-outline-variant/60 space-y-1.5">
                <div className="text-[11px] font-semibold text-fw-muted">
                  Attachments ({selected.attachments.length})
                </div>
                <div className="flex flex-wrap gap-2">
                  {selected.attachments.map((att, i) => (
                    <button
                      key={`${att.filename}-${i}`}
                      type="button"
                      disabled={!att.base64Data}
                      onClick={() => triggerAttachmentDownload(att)}
                      className="px-3 py-1.5 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 text-xs text-fw-text inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    >
                      <Paperclip className="w-3.5 h-3.5 text-sky-400" />
                      <span>{att.filename}</span>
                      <span className="text-[10px] text-fw-muted tabular-nums">
                        {(att.sizeBytes / 1024).toFixed(1)} KB
                      </span>
                      {att.base64Data && <Download className="w-3 h-3 text-fw-muted" />}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : filtered.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
          <FiremailLogo size={36} />
          <div className="space-y-1 max-w-sm">
            <h3 className="text-sm font-bold text-fw-text">
              {folder === 'inbox' ? 'Your Firemail inbox is empty' : 'No sent Firemail yet'}
            </h3>
            <p className="text-xs text-fw-muted leading-relaxed">
              Your Nostr identity already has a Firemail address above. Send encrypted emails with attachments to any contact, NIP-05, or <code className="text-fw-text">npub@nostr</code>.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onCompose()}
            className="px-4 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-black text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
          >
            <Plus className="w-3.5 h-3.5" /> Compose Firemail
          </button>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto divide-y divide-fw-outline-variant/60">
          {filtered.map((mail) => {
            const peerPk = mail.senderPubkey === myPk ? mail.recipientPubkey : mail.senderPubkey
            const p = profiles[peerPk]
            const name = p?.display_name || p?.name || mail.from
            return (
              <button
                key={mail.id}
                type="button"
                onClick={() => setSelectedId(mail.id)}
                className="w-full px-4 py-3 text-left hover:bg-fw-surface-1/80 transition flex items-start gap-3 cursor-pointer"
              >
                <Avatar src={p?.picture} pubkey={peerPk} name={name} size="sm" />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="text-xs font-bold text-fw-text truncate">{name}</span>
                    <span className="text-[11px] text-fw-muted tabular-nums shrink-0">
                      {formatRelativeTime(mail.createdAt)}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="text-xs font-semibold text-fw-text-secondary truncate">
                      {mail.subject}
                    </span>
                    {(mail.attachments.length > 0 || mail.requiresBlossomDecrypt) && (
                      <Paperclip className="w-3 h-3 text-sky-400 shrink-0" />
                    )}
                  </div>
                  <p className="text-[11px] text-fw-muted line-clamp-1 mt-0.5">
                    {mail.requiresBlossomDecrypt
                      ? 'Encrypted Blossom email payload — click to decrypt'
                      : mail.bodyText || '(no preview)'}
                  </p>
                </div>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
