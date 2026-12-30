import { useEffect, useMemo, useState } from 'react'
import {
  Archive,
  ArrowLeft,
  Check,
  Copy,
  Download,
  ExternalLink,
  Forward,
  Inbox,
  Landmark,
  Loader2,
  Lock,
  MessageSquare,
  Paperclip,
  Plus,
  Reply,
  Search,
  Send,
  Shield,
  ShieldCheck,
  Star,
  Trash2,
  Users,
  X,
} from 'lucide-react'
import { formatRelativeTime } from '../../lib/format'
import {
  FIREMAIL_META_UPDATED_EVENT,
  decryptFiremailMimeFromBlossom,
  loadFiremailMeta,
  parseRfc2822Email,
  pubkeyToNostrMailAddress,
  saveFiremailMeta,
  triggerAttachmentDownload,
  type FiremailLocalMeta,
  type FiremailMessage,
} from '../../lib/nostr/firemail'
import { FAVORITES_LIST_DTAG } from '../../lib/nostr/followSets'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../../lib/nostr/nsecGuard'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useListsStore } from '../../lib/store/useListsStore'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import { useWotStore } from '../../lib/store/useWotStore'
import { Avatar } from '../Avatar'
import { FiremailLogo, type FiremailComposeSeed } from './FiremailComposeWindow'

type MailFolder = 'inbox' | 'starred' | 'sent' | 'archive'
type MailFilter = 'all' | 'unread' | 'attachments'

export function FiremailPanel({
  onCompose,
  onSwitchSpace,
  dmUnreadCount = 0,
  showMlsSpaces = false,
  marmotUnreadCount = 0,
  cordnPendingCount = 0,
  dmRelaySummary,
  unhealthyDmRelays = [],
  onManageDmRelays,
  initialSelectedId = null,
}: {
  onCompose: (seed?: FiremailComposeSeed) => void
  onSwitchSpace?: (space: 'dms' | 'marmot' | 'cordn' | 'forums' | 'groups') => void
  dmUnreadCount?: number
  showMlsSpaces?: boolean
  marmotUnreadCount?: number
  cordnPendingCount?: number
  dmRelaySummary?: string
  unhealthyDmRelays?: string[]
  onManageDmRelays?: () => void
  initialSelectedId?: string | null
}) {
  const pubkey = useAuthStore((s) => s.pubkey)
  const firemails = useNostrStore((s) => s.firemails)
  const sendFiremail = useNostrStore((s) => s.sendFiremail)
  const updateFiremailDecrypted = useNostrStore((s) => s.updateFiremailDecrypted)
  const profiles = useNostrStore((s) => s.profiles)
  const follows = useNostrStore((s) => s.follows)
  const lists = useListsStore((s) => s.lists)
  const wotEntries = useWotStore((s) => s.entries)
  const wotMinVouches = useSettingsStore((s) => s.wotMinVouches)
  const blossomServers = useSettingsStore((s) => s.blossomServers)

  const myPk = pubkey?.toLowerCase() ?? ''
  const [folder, setFolder] = useState<MailFolder>('inbox')
  const [listFilter, setListFilter] = useState<MailFilter>('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedId, setSelectedId] = useState<string | null>(initialSelectedId)
  const [decryptingId, setDecryptingId] = useState<string | null>(null)
  const [decryptError, setDecryptError] = useState<string | null>(null)
  const [copiedAddr, setCopiedAddr] = useState(false)
  const [quickReply, setQuickReply] = useState('')
  const [quickSending, setQuickSending] = useState(false)
  const [quickError, setQuickError] = useState<string | null>(null)
  const [meta, setMeta] = useState<FiremailLocalMeta>(() => loadFiremailMeta(myPk))

  useEffect(() => {
    setMeta(loadFiremailMeta(myPk))
  }, [myPk])

  useEffect(() => {
    if (initialSelectedId) setSelectedId(initialSelectedId)
  }, [initialSelectedId])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const sync = () => setMeta(loadFiremailMeta(myPk))
    window.addEventListener(FIREMAIL_META_UPDATED_EVENT, sync)
    return () => window.removeEventListener(FIREMAIL_META_UPDATED_EVENT, sync)
  }, [myPk])

  const readSet = useMemo(() => new Set(meta.readIds), [meta.readIds])
  const starredSet = useMemo(() => new Set(meta.starredIds), [meta.starredIds])
  const archivedSet = useMemo(() => new Set(meta.archivedIds), [meta.archivedIds])
  const deletedSet = useMemo(() => new Set(meta.deletedIds), [meta.deletedIds])
  const favSet = useMemo(
    () => new Set((lists[FAVORITES_LIST_DTAG]?.members ?? []).map((p) => p.toLowerCase())),
    [lists],
  )
  const followSet = useMemo(() => new Set(follows.map((p) => p.toLowerCase())), [follows])

  const myProfile = myPk ? profiles[myPk] : undefined
  const myFiremailAddress = myPk ? pubkeyToNostrMailAddress(myPk, myProfile?.nip05) : ''
  const myNpubAddress = myPk ? pubkeyToNostrMailAddress(myPk) : ''

  const updateMeta = (next: FiremailLocalMeta) => {
    setMeta(next)
    saveFiremailMeta(myPk, next)
  }

  const markRead = (id: string) => {
    if (readSet.has(id)) return
    updateMeta({ ...meta, readIds: [...meta.readIds, id] })
  }

  const toggleStar = (id: string) => {
    const next = starredSet.has(id)
      ? meta.starredIds.filter((x) => x !== id)
      : [...meta.starredIds, id]
    updateMeta({ ...meta, starredIds: next })
  }

  const toggleArchive = (id: string) => {
    const isArch = archivedSet.has(id)
    const next = isArch
      ? meta.archivedIds.filter((x) => x !== id)
      : [...meta.archivedIds, id]
    updateMeta({ ...meta, archivedIds: next })
    if (!isArch && selectedId === id) setSelectedId(null)
    useNostrStore.getState().setToast(isArch ? 'Moved back to Inbox' : 'Archived Firemail')
  }

  const deleteMail = (id: string) => {
    if (deletedSet.has(id)) return
    updateMeta({
      ...meta,
      deletedIds: [...meta.deletedIds, id],
      starredIds: meta.starredIds.filter((x) => x !== id),
      archivedIds: meta.archivedIds.filter((x) => x !== id),
    })
    if (selectedId === id) setSelectedId(null)
    useNostrStore.getState().setToast('Firemail deleted from inbox')
  }

  const trustBadgeForPeer = (peerPk: string): { label: string; cls: string } | null => {
    const clean = peerPk.toLowerCase()
    if (favSet.has(clean)) return { label: '★ Fav', cls: 'bg-amber-500/15 text-fw-zap-text' }
    if (followSet.has(clean)) return { label: 'Follow', cls: 'bg-fw-surface-2 text-fw-text-secondary' }
    if ((wotEntries[clean]?.vouches ?? 0) >= wotMinVouches) {
      return { label: 'WoT', cls: 'bg-orange-500/15 text-fw-accent-text' }
    }
    return null
  }

  const counts = useMemo(() => {
    let inbox = 0
    let inboxUnread = 0
    let starred = 0
    let sent = 0
    let archive = 0
    for (const m of firemails) {
      if (deletedSet.has(m.id)) continue
      const isMine = m.senderPubkey === myPk
      const isSelf = isMine && m.recipientPubkey === myPk
      const isArch = archivedSet.has(m.id)
      if (starredSet.has(m.id)) starred++
      if (isArch) {
        archive++
        continue
      }
      if (isMine && !isSelf) {
        sent++
      } else {
        inbox++
        if (!readSet.has(m.id)) inboxUnread++
      }
    }
    return { inbox, inboxUnread, starred, sent, archive }
  }, [firemails, myPk, archivedSet, starredSet, readSet, deletedSet])

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    const list = firemails.filter((m) => {
      if (deletedSet.has(m.id)) return false
      const isMine = m.senderPubkey === myPk
      const isSelf = isMine && m.recipientPubkey === myPk
      const isArch = archivedSet.has(m.id)
      if (folder === 'archive' && !isArch) return false
      if (folder !== 'archive' && isArch) return false
      if (folder === 'sent' && !isMine) return false
      if (folder === 'inbox' && isMine && !isSelf) return false
      if (folder === 'starred' && !starredSet.has(m.id)) return false

      if (listFilter === 'unread' && (isMine || readSet.has(m.id))) return false
      if (listFilter === 'attachments' && m.attachments.length === 0 && !m.requiresBlossomDecrypt) {
        return false
      }
      if (q) {
        const peerPk = isMine ? m.recipientPubkey : m.senderPubkey
        const pName = (profiles[peerPk]?.display_name || profiles[peerPk]?.name || '').toLowerCase()
        return (
          m.subject.toLowerCase().includes(q) ||
          m.bodyText.toLowerCase().includes(q) ||
          m.from.toLowerCase().includes(q) ||
          m.to.toLowerCase().includes(q) ||
          pName.includes(q)
        )
      }
      return true
    })
    return [...list].sort((a, b) => b.createdAt - a.createdAt)
  }, [firemails, folder, listFilter, searchQuery, myPk, archivedSet, starredSet, readSet, deletedSet, profiles])

  const selected: FiremailMessage | null = useMemo(() => {
    if (selectedId && !deletedSet.has(selectedId)) {
      return firemails.find((m) => m.id === selectedId) ?? null
    }
    return filtered[0] ?? null
  }, [firemails, selectedId, filtered, deletedSet])

  useEffect(() => {
    setQuickReply('')
    setQuickError(null)
    setDecryptError(null)
  }, [selected?.id])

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

  const handleSendQuickReply = async () => {
    if (!selected || !quickReply.trim() || quickSending) return
    if (containsNsecSecret(quickReply)) {
      setQuickError(NSEC_BLOCK_MESSAGE)
      return
    }
    const targetPk =
      selected.senderPubkey === myPk ? selected.recipientPubkey : selected.senderPubkey
    const subject = selected.subject.startsWith('Re:')
      ? selected.subject
      : `Re: ${selected.subject}`
    setQuickSending(true)
    setQuickError(null)
    try {
      await sendFiremail({
        recipientPubkey: targetPk,
        subject,
        bodyText: quickReply.trim(),
        inReplyTo: `<${selected.emailId}@firemail.nostr>`,
      })
      setQuickReply('')
      useNostrStore.getState().setToast('Encrypted Firemail reply sent')
    } catch (err) {
      setQuickError(err instanceof Error ? err.message : 'Failed to send reply')
    } finally {
      setQuickSending(false)
    }
  }

  const selectedPeerPk = selected
    ? selected.senderPubkey === myPk
      ? selected.recipientPubkey
      : selected.senderPubkey
    : ''
  const selectedPeerProfile = selectedPeerPk ? profiles[selectedPeerPk] : undefined
  const selectedPeerName = selected
    ? selectedPeerProfile?.display_name ||
      selectedPeerProfile?.name ||
      (selected.senderPubkey === myPk ? selected.to : selected.from)
    : ''
  const selectedTrust = selectedPeerPk ? trustBadgeForPeer(selectedPeerPk) : null

  return (
    <div data-testid="firemail-three-pane" className="flex-1 flex min-w-0 min-h-0 bg-fw-surface-0">
      {/* Pane 2: Dedicated Firemail Folder Rail (desktop lg+) */}
      <aside className="hidden lg:flex flex-col justify-between w-[214px] shrink-0 border-r border-fw-outline-variant bg-fw-surface-0 px-3 py-4 min-h-0">
        <div className="space-y-4 overflow-y-auto fw-no-scrollbar">
          <div className="px-1.5 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-base font-extrabold tracking-tight text-sky-800 dark:text-sky-400">
              <FiremailLogo size={18} />
              <span>Firemail</span>
            </span>
            {onSwitchSpace && (
              <button
                type="button"
                onClick={() => onSwitchSpace('dms')}
                className="text-[11px] font-semibold text-fw-muted hover:text-fw-text transition cursor-pointer"
              >
                ← Chat
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => onCompose()}
            className="w-full py-2.5 px-3 bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-black text-xs font-extrabold tracking-wide inline-flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>New Firemail</span>
          </button>

          {/* Mail Folders */}
          <nav className="space-y-0.5" aria-label="Firemail folders">
            {(
              [
                { id: 'inbox', label: 'Inbox', icon: Inbox, count: counts.inboxUnread || counts.inbox, highlight: counts.inboxUnread > 0 },
                { id: 'starred', label: 'Starred', icon: Star, count: counts.starred },
                { id: 'sent', label: 'Sent', icon: Send, count: counts.sent },
                { id: 'archive', label: 'Archive', icon: Archive, count: counts.archive },
              ] as const
            ).map((f) => {
              const Icon = f.icon
              const active = folder === f.id
              return (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => {
                    setFolder(f.id)
                    setSelectedId(null)
                  }}
                  className={`w-full px-2.5 py-2 text-left text-xs flex items-center justify-between transition cursor-pointer border-l-2 ${
                    active
                      ? 'bg-sky-500/15 text-sky-800 dark:text-sky-400 font-bold border-l-sky-600 dark:border-l-sky-400'
                      : 'border-l-transparent text-fw-text-secondary hover:bg-fw-surface-1 hover:text-fw-text'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span>{f.label}</span>
                  </span>
                  {f.count > 0 && (
                    <span
                      className={`text-[10px] tabular-nums ${
                        active ? 'font-extrabold text-sky-800 dark:text-sky-400' : 'text-fw-muted'
                      }`}
                    >
                      {f.count}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>

          {/* User Address Box */}
          {myFiremailAddress && (
            <div className="pt-3 border-t border-fw-outline-variant space-y-1.5">
              <div className="px-1.5 text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted">
                Your Address
              </div>
              <div className="p-2.5 bg-fw-surface-1 border border-fw-outline-variant space-y-1.5">
                <div
                  className="font-mono text-[11px] font-bold text-sky-800 dark:text-sky-400 truncate"
                  title={myFiremailAddress}
                >
                  {myFiremailAddress}
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] text-fw-muted truncate" title={myNpubAddress}>
                    + npub@nostr
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(myFiremailAddress)
                      setCopiedAddr(true)
                      setTimeout(() => setCopiedAddr(false), 1800)
                    }}
                    className="px-2 py-0.5 bg-fw-surface-2 hover:bg-fw-surface-3 text-[10px] font-semibold text-fw-text inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    {copiedAddr ? <Check className="w-3 h-3 text-emerald-700 dark:text-emerald-400" /> : <Copy className="w-3 h-3" />}
                    <span>{copiedAddr ? 'Copied' : 'Copy'}</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Quick Space Switcher */}
          {onSwitchSpace && (
            <div className="pt-3 border-t border-fw-outline-variant space-y-0.5">
              <div className="px-1.5 pb-1 text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted">
                Switch Space
              </div>
              <button
                type="button"
                onClick={() => onSwitchSpace('dms')}
                className="w-full px-2.5 py-1.5 text-left text-xs text-fw-text-secondary hover:bg-fw-surface-1 hover:text-fw-text flex items-center justify-between cursor-pointer transition"
              >
                <span className="inline-flex items-center gap-2">
                  <MessageSquare className="w-3.5 h-3.5 text-fw-accent-text" />
                  <span>Direct Messages</span>
                </span>
                {dmUnreadCount > 0 && (
                  <span className="text-[10px] font-bold text-fw-accent-text tabular-nums">
                    {dmUnreadCount}
                  </span>
                )}
              </button>
              {showMlsSpaces && (
                <>
                  <button
                    type="button"
                    onClick={() => onSwitchSpace('marmot')}
                    className="w-full px-2.5 py-1.5 text-left text-xs text-fw-text-secondary hover:bg-fw-surface-1 hover:text-fw-text flex items-center justify-between cursor-pointer transition"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Lock className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400" />
                      <span>Marmot</span>
                    </span>
                    {marmotUnreadCount > 0 && (
                      <span className="px-1.5 py-0.5 bg-emerald-600 dark:bg-emerald-500 text-white dark:text-black text-[9px] font-bold tabular-nums leading-none">
                        {marmotUnreadCount}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => onSwitchSpace('cordn')}
                    className="w-full px-2.5 py-1.5 text-left text-xs text-fw-text-secondary hover:bg-fw-surface-1 hover:text-fw-text flex items-center justify-between cursor-pointer transition"
                  >
                    <span className="inline-flex items-center gap-2">
                      <Shield className="w-3.5 h-3.5 text-violet-700 dark:text-violet-400" />
                      <span>Cordn Rooms</span>
                    </span>
                    {cordnPendingCount > 0 && (
                      <span className="px-1 py-0.5 bg-amber-500/20 text-amber-800 dark:text-amber-300 text-[9px] font-bold tabular-nums leading-none">
                        +{cordnPendingCount}
                      </span>
                    )}
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => onSwitchSpace('forums')}
                className="w-full px-2.5 py-1.5 text-left text-xs text-fw-text-secondary hover:bg-fw-surface-1 hover:text-fw-text flex items-center gap-2 cursor-pointer transition"
              >
                <Landmark className="w-3.5 h-3.5 text-fw-muted" />
                <span>Forums</span>
              </button>
              <button
                type="button"
                onClick={() => onSwitchSpace('groups')}
                className="w-full px-2.5 py-1.5 text-left text-xs text-fw-text-secondary hover:bg-fw-surface-1 hover:text-fw-text flex items-center gap-2 cursor-pointer transition"
              >
                <Users className="w-3.5 h-3.5 text-fw-muted" />
                <span>NIP-29 Groups</span>
              </button>
            </div>
          )}
        </div>

        <div className="p-2.5 bg-fw-surface-1 border border-fw-outline-variant/70 text-[10.5px] text-fw-muted leading-snug shrink-0 space-y-1.5">
          <div>
            <div className="text-fw-success-text font-bold inline-flex items-center gap-1 mb-0.5">
              <ShieldCheck className="w-3 h-3" />
              <span>NIP-59 + Blossom E2E</span>
            </div>
            <div>Zero SMTP leak{dmRelaySummary ? ` · ${dmRelaySummary}` : ''}</div>
          </div>
          {unhealthyDmRelays.length > 0 && onManageDmRelays && (
            <button
              type="button"
              onClick={onManageDmRelays}
              title={`Unreachable for 5+ days: ${unhealthyDmRelays.map((u) => u.replace(/^wss?:\/\//, '')).join(', ')}`}
              className="w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded-[2px] bg-amber-500/12 hover:bg-amber-500/20 border-l-2 border-l-amber-600 dark:border-l-amber-400 text-[10.5px] text-fw-warning-text transition cursor-pointer text-left"
            >
              <span className="truncate font-medium">
                {unhealthyDmRelays.length}{' '}
                {unhealthyDmRelays.length === 1 ? 'DM relay' : 'DM relays'} offline 5d+
              </span>
              <span className="shrink-0 font-semibold">Check →</span>
            </button>
          )}
        </div>
      </aside>

      {/* Pane 3: Firemail Message List (360px on desktop, full width on mobile when no email selected) */}
      <section
        className={`${
          selectedId ? 'hidden md:flex' : 'flex'
        } flex-col w-full md:w-[350px] lg:w-[370px] shrink-0 border-r border-fw-outline-variant bg-fw-surface-0 min-h-0`}
      >
        {/* Mobile/tablet folder + compose bar */}
        <div className="lg:hidden px-3 py-2 border-b border-fw-outline-variant flex items-center justify-between gap-2 bg-fw-surface-1/60">
          <div className="flex items-center gap-1.5">
            {onSwitchSpace && (
              <button
                type="button"
                onClick={() => onSwitchSpace('dms')}
                className="p-1 text-fw-muted hover:text-fw-text cursor-pointer"
                aria-label="Back to chat"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <FiremailLogo size={16} />
            <span className="text-xs font-bold text-sky-800 dark:text-sky-400">Firemail</span>
          </div>
          <div className="flex items-center gap-1">
            {(['inbox', 'sent', 'starred'] as const).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => {
                  setFolder(f)
                  setSelectedId(null)
                }}
                className={`px-2 py-1 text-[11px] font-semibold capitalize cursor-pointer ${
                  folder === f ? 'bg-sky-500/20 text-sky-800 dark:text-sky-400' : 'text-fw-muted'
                }`}
              >
                {f}
              </button>
            ))}
            <button
              type="button"
              onClick={() => onCompose()}
              className="px-2.5 py-1 bg-sky-600 dark:bg-sky-500 text-white dark:text-black text-[11px] font-bold cursor-pointer"
            >
              + New
            </button>
          </div>
        </div>

        {/* Search + Flat underline filters */}
        <div className="px-3.5 pt-3 pb-0 border-b border-fw-outline-variant space-y-2.5 shrink-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-fw-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search Firemail (subject, sender, body)…"
              className="w-full pl-8 pr-7 py-1.5 bg-fw-surface-1 border border-fw-outline-variant focus:border-sky-600 dark:focus:border-sky-400 text-xs text-fw-text focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-fw-muted hover:text-fw-text cursor-pointer"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
          <div className="flex items-center gap-4 text-[11px]">
            {(
              [
                { id: 'all', label: `All (${filtered.length})` },
                { id: 'unread', label: 'Unread' },
                { id: 'attachments', label: 'Attachments' },
              ] as const
            ).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setListFilter(t.id)}
                className={`pb-2 font-bold border-b-2 -mb-px transition cursor-pointer ${
                  listFilter === t.id
                    ? 'border-sky-600 dark:border-sky-400 text-sky-800 dark:text-sky-400'
                    : 'border-transparent text-fw-muted hover:text-fw-text'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        </div>

        {/* Message List */}
        <div className="flex-1 overflow-y-auto divide-y divide-fw-outline-variant/60 min-h-0">
          {filtered.length === 0 ? (
            <div className="p-8 text-center space-y-3">
              <FiremailLogo size={28} />
              <div className="space-y-1">
                <div className="text-xs font-bold text-fw-text">
                  {folder === 'inbox'
                    ? 'No emails in Inbox yet'
                    : folder === 'sent'
                      ? 'No sent Firemail yet'
                      : folder === 'starred'
                        ? 'No starred emails'
                        : 'Archive is empty'}
                </div>
                <p className="text-[11px] text-fw-muted leading-relaxed">
                  Send encrypted Firemail with attachments to any Nostr contact or{' '}
                  <span className="font-mono text-fw-text">npub@nostr</span>.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onCompose()}
                className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-black text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Compose Firemail</span>
              </button>
            </div>
          ) : (
            filtered.map((mail) => {
              const peerPk = mail.senderPubkey === myPk ? mail.recipientPubkey : mail.senderPubkey
              const p = profiles[peerPk]
              const name = p?.display_name || p?.name || (mail.senderPubkey === myPk ? mail.to : mail.from)
              const isUnread = mail.senderPubkey !== myPk && !readSet.has(mail.id)
              const isStarred = starredSet.has(mail.id)
              const isSelected = selected?.id === mail.id
              const trust = trustBadgeForPeer(peerPk)
              return (
                <button
                  key={mail.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(mail.id)
                    markRead(mail.id)
                  }}
                  className={`w-full px-3.5 py-3 text-left transition flex items-start gap-2.5 cursor-pointer border-l-2 ${
                    isSelected
                      ? 'bg-sky-500/12 border-l-sky-600 dark:border-l-sky-400'
                      : 'border-l-transparent hover:bg-fw-surface-1/80'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${
                      isUnread ? 'bg-sky-600 dark:bg-sky-400' : 'bg-transparent'
                    }`}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`text-xs truncate ${
                            isUnread ? 'font-extrabold text-fw-text' : 'font-semibold text-fw-text'
                          }`}
                        >
                          {name}
                        </span>
                        {trust && (
                          <span className={`px-1 py-0.5 text-[9px] font-bold leading-none shrink-0 ${trust.cls}`}>
                            {trust.label}
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] text-fw-muted tabular-nums shrink-0">
                        {formatRelativeTime(mail.createdAt)}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span
                        className={`text-xs truncate ${
                          isUnread ? 'font-bold text-fw-text' : 'font-medium text-fw-text-secondary'
                        }`}
                      >
                        {mail.subject}
                      </span>
                      {(mail.attachments.length > 0 || mail.requiresBlossomDecrypt) && (
                        <Paperclip className="w-3 h-3 text-sky-700 dark:text-sky-400 shrink-0" />
                      )}
                      {isStarred && <Star className="w-3 h-3 text-fw-zap-text fill-current shrink-0" />}
                    </div>
                    <p className="text-[11px] text-fw-muted line-clamp-1 mt-0.5">
                      {mail.requiresBlossomDecrypt
                        ? 'Encrypted Blossom email payload — open to decrypt'
                        : mail.bodyText || '(no preview)'}
                    </p>
                  </div>
                </button>
              )
            })
          )}
        </div>
      </section>

      {/* Pane 4: Spacious Reading Pane + Inline Quick Reply */}
      <main
        className={`${
          selectedId ? 'flex' : 'hidden md:flex'
        } flex-col flex-1 min-w-0 bg-fw-surface-1 dark:bg-fw-surface-0 min-h-0`}
      >
        {!selected ? (
          <div className="flex-1 flex flex-col items-center justify-center p-10 text-center space-y-4">
            <FiremailLogo size={42} />
            <div className="space-y-1.5 max-w-sm">
              <h2 className="text-base font-extrabold text-fw-text">Your encrypted Nostr mailbox</h2>
              <p className="text-xs text-fw-muted leading-relaxed">
                Select an email on the left to read it here, or compose a new NIP-59 encrypted Firemail with Blossom attachments.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onCompose()}
              className="px-4 py-2 bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-black text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Compose Firemail</span>
            </button>
          </div>
        ) : (
          <>
            {/* Top Action Toolbar */}
            <header className="px-5 py-2.5 border-b border-fw-outline-variant bg-fw-surface-0/70 dark:bg-fw-surface-1/50 flex items-center justify-between gap-2 flex-wrap shrink-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="md:hidden p-1.5 bg-fw-surface-2 text-fw-text cursor-pointer"
                  aria-label="Back to mail list"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onCompose({
                      toPubkey: selectedPeerPk,
                      toLabel: selectedPeerName,
                      subject: selected.subject.startsWith('Re:')
                        ? selected.subject
                        : `Re: ${selected.subject}`,
                      bodyText: `\n\n--- On ${new Date(selected.createdAt * 1000).toLocaleString()}, ${selected.from} wrote: ---\n${selected.bodyText}`,
                      inReplyTo: `<${selected.emailId}@firemail.nostr>`,
                    })
                  }
                  className="px-3 py-1.5 bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-black text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Reply className="w-3.5 h-3.5" />
                  <span>Reply</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onCompose({
                      subject: selected.subject.startsWith('Fwd:')
                        ? selected.subject
                        : `Fwd: ${selected.subject}`,
                      bodyText: `\n\n--- Forwarded Firemail ---\nFrom: ${selected.from}\nSubject: ${selected.subject}\n\n${selected.bodyText}`,
                    })
                  }
                  className="px-2.5 py-1.5 bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Forward className="w-3.5 h-3.5" />
                  <span>Forward</span>
                </button>
                <button
                  type="button"
                  onClick={() => toggleStar(selected.id)}
                  className={`px-2.5 py-1.5 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition ${
                    starredSet.has(selected.id)
                      ? 'bg-amber-500/15 text-fw-zap-text'
                      : 'bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text'
                  }`}
                >
                  <Star
                    className={`w-3.5 h-3.5 ${starredSet.has(selected.id) ? 'fill-current' : ''}`}
                  />
                  <span>{starredSet.has(selected.id) ? 'Starred' : 'Star'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => toggleArchive(selected.id)}
                  className="px-2.5 py-1.5 bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>{archivedSet.has(selected.id) ? 'Unarchive' : 'Archive'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => deleteMail(selected.id)}
                  title="Delete email from Firemail"
                  className="px-2.5 py-1.5 bg-fw-surface-2 hover:bg-fw-error/15 text-fw-text-secondary hover:text-fw-error-text text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-1 bg-emerald-500/15 text-fw-success-text text-[10px] font-bold inline-flex items-center gap-1">
                  <ShieldCheck className="w-3 h-3" />
                  <span>NIP-59 Seal Verified</span>
                </span>
              </div>
            </header>

            {/* Email Content Scroll Area */}
            <div className="flex-1 overflow-y-auto px-6 sm:px-9 py-6 space-y-5 min-h-0">
              <div className="flex items-center gap-2.5 flex-wrap">
                <h2 className="text-xl font-extrabold tracking-tight text-fw-text">
                  {selected.subject}
                </h2>
                <span className="px-2 py-0.5 bg-sky-500/15 text-sky-800 dark:text-sky-400 text-[10px] font-bold uppercase">
                  {folder}
                </span>
              </div>

              <div className="p-4 bg-fw-surface-0 dark:bg-fw-surface-1 border border-fw-outline-variant flex items-center justify-between gap-3 flex-wrap">
                <div className="flex items-center gap-3 min-w-0">
                  <Avatar
                    src={selectedPeerProfile?.picture}
                    pubkey={selectedPeerPk}
                    name={selectedPeerName}
                    size="md"
                  />
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-fw-text truncate">
                        {selectedPeerName}
                      </span>
                      {selectedTrust && (
                        <span className={`px-1.5 py-0.5 text-[10px] font-bold ${selectedTrust.cls}`}>
                          {selectedTrust.label}
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-fw-muted mt-0.5 break-all">
                      From: <span className="font-mono text-fw-text-secondary">{selected.from}</span>{' '}
                      · To: <span className="font-mono text-sky-800 dark:text-sky-400">{selected.to}</span>
                    </div>
                  </div>
                </div>
                <div className="text-right text-[11px] text-fw-muted shrink-0">
                  <div className="tabular-nums">
                    {new Date(selected.createdAt * 1000).toLocaleString()}
                  </div>
                  <div className="text-fw-success-text font-semibold mt-0.5">E2E Encrypted</div>
                </div>
              </div>

              {selected.requiresBlossomDecrypt && selected.blossomRef ? (
                <div className="bg-fw-surface-0 dark:bg-fw-surface-1 border border-fw-outline-variant p-6 text-center space-y-3">
                  <Lock className="w-6 h-6 text-sky-700 dark:text-sky-400 mx-auto" />
                  <p className="text-xs text-fw-text-secondary max-w-md mx-auto leading-relaxed">
                    This Firemail payload / attachment bundle is AES-256-GCM encrypted on Blossom.
                    Click below to fetch and decrypt locally in your browser.
                  </p>
                  <button
                    type="button"
                    disabled={decryptingId === selected.id}
                    onClick={() => void handleDecryptBlossomMail(selected)}
                    className="px-4 py-2 bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-black text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {decryptingId === selected.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>Decrypt &amp; Load Email</span>
                  </button>
                  {decryptError && <p className="text-xs text-fw-error-text">{decryptError}</p>}
                </div>
              ) : (
                <pre className="whitespace-pre-wrap break-words font-sans text-sm text-fw-text leading-relaxed">
                  {selected.bodyText || '(empty body)'}
                </pre>
              )}

              {selected.attachments.length > 0 && (
                <div className="pt-4 border-t border-fw-outline-variant space-y-2.5">
                  <div className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted">
                    Encrypted Attachments ({selected.attachments.length}) · AES-256-GCM Blossom
                  </div>
                  <div className="flex flex-wrap gap-2.5">
                    {selected.attachments.map((att, i) => (
                      <button
                        key={`${att.filename}-${i}`}
                        type="button"
                        disabled={!att.base64Data}
                        onClick={() => triggerAttachmentDownload(att)}
                        className="px-3.5 py-2.5 bg-fw-surface-0 dark:bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs text-fw-text inline-flex items-center gap-2.5 cursor-pointer disabled:opacity-50 transition"
                      >
                        <Paperclip className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" />
                        <div className="text-left">
                          <div className="font-bold">{att.filename}</div>
                          <div className="text-[10px] text-fw-muted tabular-nums">
                            {(att.sizeBytes / 1024).toFixed(1)} KB
                          </div>
                        </div>
                        {att.base64Data && <Download className="w-3.5 h-3.5 text-fw-muted ml-1" />}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Inline Quick Reply Dock */}
            <div className="px-6 sm:px-9 py-3.5 border-t border-fw-outline-variant bg-fw-surface-0/70 dark:bg-fw-surface-1/40 shrink-0">
              <div className="bg-fw-surface-1 border border-fw-outline-variant p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[11px] text-fw-muted">
                  <span className="truncate">
                    Quick Reply to <strong className="text-fw-text">{selectedPeerName}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onCompose({
                        toPubkey: selectedPeerPk,
                        toLabel: selectedPeerName,
                        subject: selected.subject.startsWith('Re:')
                          ? selected.subject
                          : `Re: ${selected.subject}`,
                        bodyText: quickReply,
                        inReplyTo: `<${selected.emailId}@firemail.nostr>`,
                      })
                    }
                    className="inline-flex items-center gap-1 text-sky-800 dark:text-sky-400 hover:underline shrink-0 cursor-pointer"
                  >
                    <ExternalLink className="w-3 h-3" />
                    <span>Open full composer</span>
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={quickReply}
                  onChange={(e) => {
                    setQuickReply(e.target.value)
                    if (quickError) setQuickError(null)
                  }}
                  onKeyDown={(e) => {
                    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                      e.preventDefault()
                      void handleSendQuickReply()
                    }
                  }}
                  placeholder={`Write an encrypted Firemail reply to ${selectedPeerName}… (Ctrl+Enter to send)`}
                  className="w-full bg-transparent text-xs text-fw-text placeholder:text-fw-muted focus:outline-none resize-none"
                />
                {quickError && <div className="text-[11px] text-fw-error-text">{quickError}</div>}
                <div className="flex items-center justify-between gap-2 pt-2 border-t border-fw-outline-variant/60">
                  <span className="text-[10px] text-fw-muted">
                    NIP-59 gift-wrapped · Use full composer to attach files
                  </span>
                  <button
                    type="button"
                    disabled={!quickReply.trim() || quickSending}
                    onClick={() => void handleSendQuickReply()}
                    className="px-3.5 py-1.5 bg-sky-500 hover:bg-sky-400 disabled:opacity-45 text-black text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    {quickSending ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Send className="w-3.5 h-3.5" />
                    )}
                    <span>{quickSending ? 'Sending…' : 'Send Reply'}</span>
                  </button>
                </div>
              </div>
            </div>
          </>
        )}
      </main>
    </div>
  )
}
