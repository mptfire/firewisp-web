import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import { ArrowLeft, Loader2, Send, Users } from 'lucide-react'
import { formatChatTime } from '../../lib/format'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../../lib/nostr/nsecGuard'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useMarmotStore } from '../../lib/store/useMarmotStore'
import { useNostrStore, type NostrProfile } from '../../lib/store/useNostrStore'
import type { MarmotGroupSummary } from '../../messaging/marmot/marmotRuntime'
import { Avatar } from '../Avatar'

function formatMemberLabel(pk: string, profile?: NostrProfile): string {
  if (profile?.display_name?.trim()) return profile.display_name.trim()
  if (profile?.name?.trim()) return profile.name.trim()
  try {
    return `${nip19.npubEncode(pk).slice(0, 14)}…`
  } catch {
    return `${pk.slice(0, 12)}…`
  }
}

export function MarmotGroupPanel({
  group,
  onBack,
}: {
  group: MarmotGroupSummary
  onBack: () => void
}) {
  const myPubkey = useAuthStore((s) => s.pubkey)?.toLowerCase() ?? ''
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const messages = useMarmotStore((s) => s.messagesByGroup[group.id] ?? [])
  const sendGroupMessage = useMarmotStore((s) => s.sendGroupMessage)

  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rosterOpen, setRosterOpen] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const missing = [
      ...group.members,
      ...messages.map((m) => m.senderPubkey),
    ].filter((pk) => pk && !profiles[pk])
    if (missing.length > 0) {
      void fetchProfiles([...new Set(missing)])
    }
  }, [group.members, messages, profiles, fetchProfiles])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length])

  const handleSend = async () => {
    const clean = draft.trim()
    if (!clean || sending) return
    if (containsNsecSecret(clean)) {
      setError(NSEC_BLOCK_MESSAGE)
      return
    }
    setError(null)
    setSending(true)
    try {
      await sendGroupMessage(group.id, clean)
      setDraft('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send Marmot group message')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      <div className="px-3.5 py-1 bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold uppercase tracking-wider flex items-center justify-between gap-2 shrink-0">
        <span>Marmot · RFC 9420 MLS Group · Epoch {group.epoch}</span>
        <span>{group.members.length} members</span>
      </div>

      <header className="px-3.5 py-2.5 border-b border-fw-outline-variant bg-fw-surface-0 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            aria-label="Back to inbox"
            className="md:hidden p-1.5 text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <div className="text-sm font-semibold text-fw-text truncate">{group.name}</div>
            {group.description && (
              <div className="text-[11px] text-fw-muted truncate">{group.description}</div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setRosterOpen((o) => !o)}
          aria-pressed={rosterOpen}
          className={`px-2 py-1 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
            rosterOpen
              ? 'bg-emerald-500/20 text-emerald-800 dark:text-emerald-300'
              : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-text-secondary'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span className="tabular-nums">{group.members.length}</span>
        </button>
      </header>

      {rosterOpen && (
        <div className="px-3.5 py-2 border-b border-fw-outline-variant bg-fw-surface-1 space-y-1.5 shrink-0 max-h-48 overflow-y-auto">
          <div className="text-[10px] font-bold uppercase tracking-wider text-fw-muted">
            Members ({group.members.length})
          </div>
          <div className="flex flex-wrap gap-1.5">
            {group.members.map((pk) => {
              const prof = profiles[pk]
              const label = formatMemberLabel(pk, prof)
              return (
                <Link
                  key={pk}
                  to={`/p/${pk}`}
                  className="inline-flex items-center gap-1.5 px-2 py-1 bg-fw-surface-0 hover:bg-fw-surface-2 text-[11px] text-fw-text"
                >
                  <Avatar src={prof?.picture} pubkey={pk} name={label} size="sm" disableHoverPreview />
                  <span className="max-w-[140px] truncate">{label}</span>
                  {pk === myPubkey && <span className="text-[10px] text-fw-muted">(you)</span>}
                </Link>
              )
            })}
          </div>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4 sm:p-5 min-h-0">
        {messages.length === 0 ? (
          <div className="h-full max-w-4xl mx-auto flex items-center justify-center text-center text-xs text-fw-muted">
            Marmot MLS group ready (Epoch {group.epoch}). Messages sent from this epoch forward will appear here.
          </div>
        ) : (
          <div className="max-w-5xl mx-auto space-y-2.5">
            {messages.map((msg) => {
              const isMine = msg.senderPubkey === myPubkey
              const prof = profiles[msg.senderPubkey]
              const label = isMine ? 'You' : formatMemberLabel(msg.senderPubkey, prof)
              return (
                <div key={msg.id} className="flex items-start gap-2.5">
                  <Avatar
                    src={prof?.picture}
                    pubkey={msg.senderPubkey}
                    name={label}
                    size="sm"
                    disableHoverPreview
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className={`text-xs font-semibold ${isMine ? 'text-emerald-800 dark:text-emerald-300' : 'text-fw-text'}`}>
                        {label}
                      </span>
                      <span className="text-[10px] text-fw-muted tabular-nums">
                        {formatChatTime(msg.createdAt)}
                      </span>
                    </div>
                    <p className="text-sm text-fw-text whitespace-pre-wrap break-words mt-0.5">
                      {msg.content}
                    </p>
                  </div>
                </div>
              )
            })}
            <div ref={bottomRef} />
          </div>
        )}
      </div>

      {error && (
        <div className="px-3.5 py-2 bg-red-500/10 border-t border-red-500/30 text-xs text-fw-error-text flex items-center justify-between gap-2 shrink-0">
          <span className="truncate">{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-fw-error-text hover:text-fw-text cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault()
          void handleSend()
        }}
        className="p-3 border-t border-fw-outline-variant bg-fw-surface-0 flex items-end gap-2 shrink-0"
      >
        <textarea
          rows={1}
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value)
            if (error) setError(null)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void handleSend()
            }
          }}
          placeholder={`Message ${group.name} (Marmot MLS)…`}
          className="flex-1 min-w-0 resize-none px-3 py-2 bg-fw-surface-1 text-sm text-fw-text placeholder:text-fw-muted focus:outline-none"
        />
        <button
          type="submit"
          disabled={!draft.trim() || sending}
          aria-label="Send Marmot group message"
          className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 dark:bg-emerald-500 dark:hover:bg-emerald-400 disabled:opacity-40 text-white dark:text-black text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          <span>Send</span>
        </button>
      </form>
    </div>
  )
}
