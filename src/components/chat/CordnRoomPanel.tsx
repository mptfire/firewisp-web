import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import {
  ArrowLeft,
  Check,
  Copy,
  Loader2,
  RefreshCw,
  Send,
  Shield,
  Trash2,
  UserCheck,
  UserMinus,
  Users,
} from 'lucide-react'
import { formatChatTime, formatRelativeTime } from '../../lib/format'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../../lib/nostr/nsecGuard'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useCordnStore } from '../../lib/store/useCordnStore'
import { useNostrStore, type NostrProfile } from '../../lib/store/useNostrStore'
import type { CordnPendingJoinRequest, CordnRoomSummary } from '../../messaging/cordn/cordnRuntime'
import { Avatar } from '../Avatar'

function formatMemberName(pk: string, profile?: NostrProfile): string {
  if (profile?.display_name?.trim()) return profile.display_name.trim()
  if (profile?.name?.trim()) return profile.name.trim()
  try {
    return `${nip19.npubEncode(pk).slice(0, 14)}…`
  } catch {
    return `${pk.slice(0, 12)}…`
  }
}

interface CordnRoomPanelProps {
  room: CordnRoomSummary
  onBack: () => void
  onLeftRoom: () => void
}

export function CordnRoomPanel({ room, onBack, onLeftRoom }: CordnRoomPanelProps) {
  const myPubkey = useAuthStore((s) => s.pubkey)?.toLowerCase() ?? ''
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)

  const messages = useCordnStore((s) => s.messagesByGid[room.gid] ?? [])
  const syncingGid = useCordnStore((s) => s.syncingGid)
  const syncRoom = useCordnStore((s) => s.syncRoom)
  const sendMessage = useCordnStore((s) => s.sendMessage)
  const approveJoinRequest = useCordnStore((s) => s.approveJoinRequest)
  const kickMember = useCordnStore((s) => s.kickMember)
  const leaveRoom = useCordnStore((s) => s.leaveRoom)

  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [rosterOpen, setRosterOpen] = useState(room.pendingRequests.length > 0)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [copiedInvite, setCopiedInvite] = useState(false)
  const [hideShareHint, setHideShareHint] = useState(false)
  const bottomRef = useRef<HTMLDivElement>(null)

  const isSyncing = syncingGid === room.gid

  useEffect(() => {
    const missing = [
      ...room.members,
      ...room.pendingRequests.map((r) => r.pubkey),
      ...messages.map((m) => m.senderPubkey).filter(Boolean),
    ].filter((pk) => pk && !profiles[pk])
    if (missing.length > 0) {
      void fetchProfiles([...new Set(missing)])
    }
  }, [room.members, room.pendingRequests, messages, profiles, fetchProfiles])

  useEffect(() => {
    void syncRoom(room.gid).catch((err) => {
      setError(err instanceof Error ? err.message : 'Failed to sync Cordn room')
    })
  }, [room.gid, syncRoom])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages.length])

  const handleCopyInvite = async () => {
    try {
      await navigator.clipboard.writeText(room.inviteCode)
      setCopiedInvite(true)
      useNostrStore.getState().setToast('Copied cordn1… room invite link')
      setTimeout(() => setCopiedInvite(false), 1800)
    } catch {
      useNostrStore.getState().setToast(room.inviteCode)
    }
  }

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
      await sendMessage(room.gid, clean)
      setDraft('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send Cordn message')
    } finally {
      setSending(false)
    }
  }

  const handleApprove = async (req: CordnPendingJoinRequest) => {
    setBusyAction(`approve:${req.pubkey}`)
    setError(null)
    try {
      await approveJoinRequest(room.gid, req)
      useNostrStore
        .getState()
        .setToast(`Approved ${formatMemberName(req.pubkey, profiles[req.pubkey])} (MLS epoch rotated)`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to approve join request')
    } finally {
      setBusyAction(null)
    }
  }

  const handleKick = async (targetPk: string) => {
    const label = formatMemberName(targetPk, profiles[targetPk])
    setBusyAction(`kick:${targetPk}`)
    setError(null)
    try {
      await kickMember(room.gid, targetPk)
      useNostrStore.getState().setToast(`Kicked ${label} — MLS epoch rotated immediately`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to kick member')
    } finally {
      setBusyAction(null)
    }
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Colored protocol header bar */}
      <div className="px-3.5 py-1 bg-violet-500/15 text-violet-800 dark:text-violet-300 text-[10px] font-bold uppercase tracking-wider flex items-center justify-between gap-2 shrink-0">
        <span>Cordn · Coordinator MLS · Epoch {room.epoch}</span>
        <span>{room.isAdmin ? 'Admin' : 'Member'}</span>
      </div>

      {/* Room header */}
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
            <div className="text-sm font-semibold text-fw-text truncate">{room.name}</div>
            {room.description && (
              <div className="text-[11px] text-fw-muted truncate">{room.description}</div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0 text-xs">
          <button
            type="button"
            onClick={() => void handleCopyInvite()}
            title="Copy cordn1… invite link to share with others"
            className="px-2 py-1 bg-violet-500/20 hover:bg-violet-500/30 text-violet-800 dark:text-violet-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            {copiedInvite ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedInvite ? 'Copied' : 'Invite'}</span>
          </button>
          <button
            type="button"
            onClick={() => setRosterOpen((o) => !o)}
            aria-pressed={rosterOpen}
            className={`px-2 py-1 font-semibold inline-flex items-center gap-1 cursor-pointer ${
              rosterOpen
                ? 'bg-fw-primary/20 text-fw-accent-text'
                : 'bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-text-secondary'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span className="tabular-nums">{room.members.length}</span>
            {room.pendingRequests.length > 0 && (
              <span className="px-1 bg-amber-500/25 text-amber-800 dark:text-amber-300 text-[10px] tabular-nums">
                +{room.pendingRequests.length}
              </span>
            )}
          </button>
          <button
            type="button"
            disabled={isSyncing}
            onClick={() => {
              setError(null)
              void syncRoom(room.gid).catch((err) =>
                setError(err instanceof Error ? err.message : 'Sync failed'),
              )
            }}
            title="Sync messages & pending join requests"
            aria-label="Sync Cordn room"
            className="p-1.5 bg-fw-surface-1 hover:bg-fw-surface-2 text-fw-muted hover:text-fw-text cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={async () => {
              await leaveRoom(room.gid)
              onLeftRoom()
              useNostrStore.getState().setToast(`Removed ${room.name} locally`)
            }}
            title="Remove room from this browser"
            aria-label="Leave Cordn room"
            className="p-1.5 bg-fw-surface-1 hover:bg-red-500/20 text-fw-muted hover:text-fw-error-text cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </header>

      {/* First-time room share guidance for admins when alone in the room */}
      {room.isAdmin && room.members.length <= 1 && !hideShareHint && (
        <div className="px-3.5 py-2.5 border-b border-fw-outline-variant bg-violet-500/10 text-xs space-y-2 shrink-0">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-violet-800 dark:text-violet-300">
              Room created — share this invite link to start chatting
            </span>
            <button
              type="button"
              onClick={() => setHideShareHint(true)}
              className="text-[11px] text-fw-muted hover:text-fw-text cursor-pointer"
            >
              Hide
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <code className="flex-1 min-w-0 px-2 py-1 bg-fw-surface-0 text-[11px] font-mono text-fw-text truncate">
              {room.inviteCode}
            </code>
            <button
              type="button"
              onClick={() => void handleCopyInvite()}
              className="px-2.5 py-1 bg-violet-600 hover:bg-violet-700 dark:bg-violet-500 dark:hover:bg-violet-400 text-white dark:text-black text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
            >
              {copiedInvite ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copiedInvite ? 'Copied' : 'Copy Invite'}</span>
            </button>
          </div>
          <p className="text-[11px] text-fw-muted leading-relaxed">
            1. Send the <span className="font-mono text-fw-text">cordn1…</span> link to the other party (via DM, Nostr, or in person). 2. When they request to join, click <span className="text-fw-text font-medium">Approve</span> in Members above (or 1-tap <span className="text-fw-text font-medium">Kick</span> anytime).
          </p>
        </div>
      )}

      {/* Collapsible Members & Admin Approval / Kick drawer */}
      {rosterOpen && (
        <div className="px-3.5 py-2.5 border-b border-fw-outline-variant bg-fw-surface-1 space-y-2.5 shrink-0 max-h-64 overflow-y-auto text-xs">
          {room.isAdmin && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 dark:text-amber-300 inline-flex items-center gap-1">
                  <UserCheck className="w-3.5 h-3.5" />
                  <span>Pending Join Requests ({room.pendingRequests.length})</span>
                </span>
              </div>
              {room.pendingRequests.length === 0 ? (
                <div className="text-[11px] text-fw-muted">
                  No pending requests. Share the Invite link — anyone requesting to join will appear here for 1-click approval.
                </div>
              ) : (
                <div className="space-y-1">
                  {room.pendingRequests.map((req) => {
                    const prof = profiles[req.pubkey]
                    const label = formatMemberName(req.pubkey, prof)
                    const busy = busyAction === `approve:${req.pubkey}`
                    return (
                      <div
                        key={req.pubkey}
                        className="px-2.5 py-1.5 bg-fw-surface-0 flex items-center justify-between gap-2"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar src={prof?.picture} pubkey={req.pubkey} name={label} size="sm" disableHoverPreview />
                          <div className="min-w-0">
                            <Link
                              to={`/p/${req.pubkey}`}
                              className="text-xs font-medium text-fw-text hover:underline truncate block"
                            >
                              {label}
                            </Link>
                            <span className="text-[10px] text-fw-muted">
                              Requested {formatRelativeTime(Math.floor(req.at > 1e12 ? req.at / 1000 : req.at), { underMinuteLabel: 'now' })}
                            </span>
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={Boolean(busyAction)}
                          onClick={() => void handleApprove(req)}
                          className="px-2.5 py-1 bg-emerald-500/20 hover:bg-emerald-500/30 disabled:opacity-50 text-emerald-800 dark:text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <Check className="w-3 h-3" />}
                          <span>Approve</span>
                        </button>
                      </div>
                    )
                  })}
                </div>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <div className="text-[10px] font-bold uppercase tracking-wider text-fw-muted">
              Members ({room.members.length})
            </div>
            <div className="space-y-1">
              {room.members.map((pk) => {
                const prof = profiles[pk]
                const label = formatMemberName(pk, prof)
                const isSelf = pk === myPubkey
                const memberIsAdmin = room.admins.includes(pk)
                const busy = busyAction === `kick:${pk}`
                return (
                  <div
                    key={pk}
                    className="px-2.5 py-1.5 bg-fw-surface-0 flex items-center justify-between gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <Avatar src={prof?.picture} pubkey={pk} name={label} size="sm" disableHoverPreview />
                      <Link
                        to={`/p/${pk}`}
                        className="text-xs font-medium text-fw-text hover:underline truncate"
                      >
                        {label}
                      </Link>
                      {isSelf && <span className="text-[10px] text-fw-muted">(you)</span>}
                      {memberIsAdmin && (
                        <span className="px-1 py-0.5 bg-violet-500/20 text-violet-800 dark:text-violet-300 text-[9px] font-bold uppercase inline-flex items-center gap-0.5">
                          <Shield className="w-2.5 h-2.5" />
                          Admin
                        </span>
                      )}
                    </div>
                    {room.isAdmin && !isSelf && (
                      <button
                        type="button"
                        disabled={Boolean(busyAction)}
                        onClick={() => void handleKick(pk)}
                        title="Remove from MLS group and rotate epoch keys immediately"
                        className="px-2 py-1 bg-red-500/15 hover:bg-red-500/25 disabled:opacity-50 text-fw-error-text text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0"
                      >
                        {busy ? <Loader2 className="w-3 h-3 animate-spin" /> : <UserMinus className="w-3 h-3" />}
                        <span>Kick</span>
                      </button>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {/* Message stream */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 min-h-0">
        {messages.length === 0 ? (
          <div className="h-full max-w-4xl mx-auto flex flex-col items-center justify-center text-center space-y-2 text-xs text-fw-muted">
            <p>End-to-end encrypted Cordn MLS room (Epoch {room.epoch}).</p>
            <p className="text-[11px]">
              Copy the <span className="text-violet-800 dark:text-violet-300 font-semibold">Invite</span> link above to invite members.
            </p>
          </div>
        ) : (
          <div className="max-w-5xl mx-auto space-y-2.5">
            {messages.map((msg) => {
              const isMine = msg.senderPubkey === myPubkey
              const prof = msg.senderPubkey ? profiles[msg.senderPubkey] : undefined
              const label = isMine
                ? 'You'
                : msg.senderPubkey
                  ? formatMemberName(msg.senderPubkey, prof)
                  : 'Member'
              return (
                <div key={msg.id} className="flex items-start gap-2.5">
                  <Avatar
                    src={prof?.picture}
                    pubkey={msg.senderPubkey || room.gid}
                    name={label}
                    size="sm"
                    disableHoverPreview
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-baseline gap-2">
                      <span className={`text-xs font-semibold ${isMine ? 'text-violet-800 dark:text-violet-300' : 'text-fw-text'}`}>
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

      {/* Composer */}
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
          placeholder={`Message ${room.name} (Cordn MLS)…`}
          className="flex-1 min-w-0 resize-none px-3 py-2 bg-fw-surface-1 text-sm text-fw-text placeholder:text-fw-muted focus:outline-none"
        />
        <button
          type="submit"
          disabled={!draft.trim() || sending}
          aria-label="Send Cordn message"
          className="px-3.5 py-2 bg-violet-600 hover:bg-violet-700 dark:bg-violet-500 dark:hover:bg-violet-400 disabled:opacity-40 text-white dark:text-black text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
        >
          {sending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          <span>Send</span>
        </button>
      </form>
    </div>
  )
}
