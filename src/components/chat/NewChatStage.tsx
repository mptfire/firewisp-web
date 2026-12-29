import { useMemo, useState } from 'react'
import {
  ArrowLeft,
  Check,
  Lock,
  Mail,
  MessageSquare,
  Plus,
  Search,
  Star,
  Users,
  X,
} from 'lucide-react'
import { buildEmojiMapFromRecord } from '../../lib/emotes/nip30'
import { formatRelativeTime } from '../../lib/format'
import { parseDmPeerInput, type ChatContactItem } from '../../lib/nostr/dmView'
import { MAX_DM_GROUP_PARTICIPANTS } from '../../lib/nostr/nip17'
import { matchProfilesLocally } from '../../lib/nostr/profileSearch'
import type { NostrProfile } from '../../lib/store/useNostrStore'
import type { TransportProtocol } from '../../messaging/api/transport'
import { Avatar } from '../Avatar'
import { EmoteText } from '../emotes/EmoteText'

export type NewChatTab = 'dm' | 'group' | 'firemail' | 'marmot' | 'cordn'
type DirectoryTab = 'following' | 'recent' | 'mutuals' | 'wot'

interface NewChatStageProps {
  pubkey: string
  initialTab?: NewChatTab
  experimentalProtocols: boolean
  profiles: Record<string, NostrProfile>
  sortedContacts: ChatContactItem[]
  favoritePubkeys: readonly string[]
  followSet: ReadonlySet<string>
  mutedSet: ReadonlySet<string>
  wotPubkeys: readonly string[]
  marmotPeerKpStatus: Record<string, 'checking' | 'ready' | 'missing'>
  marmotDirectPeers: readonly string[]
  hasJoinedWelcomeCordn: boolean
  hasPendingWelcomeCordn: boolean
  welcomeRoomName: string
  welcomeInviteCode: string
  cordnBusy: boolean
  onStartDirectChat: (peerPubkey: string, protocol: 'nip17' | 'marmot') => void
  onStartGroupDm: (peerPubkeys: string[], subject: string) => void
  onComposeFiremail: (seed: { toPubkey?: string; toLabel?: string } | null) => void
  onRequestJoinCordn: (inviteOrId: string) => Promise<void>
  onCreateCordnRoom: (name: string, description: string) => Promise<void>
  onSelectProtocol?: (proto: TransportProtocol) => void
  onClose?: () => void
  showCloseButton?: boolean
}

function formatLabel(pk: string, profile?: NostrProfile): string {
  return profile?.display_name || profile?.name || `${pk.slice(0, 12)}…`
}

export function NewChatStage({
  pubkey,
  initialTab = 'dm',
  experimentalProtocols,
  profiles,
  sortedContacts,
  favoritePubkeys,
  followSet,
  mutedSet,
  wotPubkeys,
  marmotPeerKpStatus,
  marmotDirectPeers,
  hasJoinedWelcomeCordn,
  hasPendingWelcomeCordn,
  welcomeRoomName,
  welcomeInviteCode,
  cordnBusy,
  onStartDirectChat,
  onStartGroupDm,
  onComposeFiremail,
  onRequestJoinCordn,
  onCreateCordnRoom,
  onSelectProtocol,
  onClose,
  showCloseButton = false,
}: NewChatStageProps) {
  const myPk = pubkey.toLowerCase()
  const [modeTab, setModeTab] = useState<NewChatTab>(initialTab)
  const [dirTab, setDirTab] = useState<DirectoryTab>('following')
  const [query, setQuery] = useState('')
  const [showAllFavs, setShowAllFavs] = useState(false)
  const [selectedGroupPeers, setSelectedGroupPeers] = useState<string[]>([])
  const [groupSubject, setGroupSubject] = useState('')
  const [cordnInvite, setCordnInvite] = useState('')
  const [cordnName, setCordnName] = useState('')
  const [cordnDesc, setCordnDesc] = useState('')

  const favoriteSet = useMemo(
    () => new Set(favoritePubkeys.map((p) => p.toLowerCase())),
    [favoritePubkeys],
  )
  const marmotKnownSet = useMemo(() => {
    const s = new Set<string>(marmotDirectPeers.map((p) => p.toLowerCase()))
    for (const [pk, st] of Object.entries(marmotPeerKpStatus)) {
      if (st === 'ready') s.add(pk.toLowerCase())
    }
    return s
  }, [marmotDirectPeers, marmotPeerKpStatus])

  const contactByPk = useMemo(() => {
    const map = new Map<string, ChatContactItem>()
    for (const c of sortedContacts) map.set(c.pubkey.toLowerCase(), c)
    return map
  }, [sortedContacts])

  const favoriteTiles = useMemo(() => {
    const list: string[] = []
    for (const raw of favoritePubkeys) {
      const pk = raw.toLowerCase()
      if (pk === myPk || mutedSet.has(pk) || list.includes(pk)) continue
      list.push(pk)
      if (list.length >= 10) break
    }
    return list
  }, [favoritePubkeys, myPk, mutedSet])

  const directParsedPeer = useMemo(() => parseDmPeerInput(query), [query])

  const directoryRows = useMemo(() => {
    const trimmed = query.trim().toLowerCase()
    if (trimmed) {
      const hits = matchProfilesLocally(trimmed, profiles)
        .filter((h) => {
          const pk = h.pubkey.toLowerCase()
          return pk !== myPk && !mutedSet.has(pk)
        })
        .sort((a, b) => {
          const fa = favoriteSet.has(a.pubkey.toLowerCase()) ? 2 : followSet.has(a.pubkey.toLowerCase()) ? 1 : 0
          const fb = favoriteSet.has(b.pubkey.toLowerCase()) ? 2 : followSet.has(b.pubkey.toLowerCase()) ? 1 : 0
          return fb - fa
        })
        .map((h) => h.pubkey.toLowerCase())

      const out: string[] = []
      if (directParsedPeer && directParsedPeer !== myPk && !mutedSet.has(directParsedPeer)) {
        out.push(directParsedPeer)
      }
      for (const pk of hits) {
        if (!out.includes(pk)) out.push(pk)
        if (out.length >= 50) break
      }
      return out
    }

    if (dirTab === 'recent') {
      return sortedContacts
        .filter((c) => c.lastContactAt > 0 && c.pubkey !== myPk)
        .sort((a, b) => b.lastContactAt - a.lastContactAt)
        .slice(0, 40)
        .map((c) => c.pubkey)
    }

    if (dirTab === 'mutuals') {
      return sortedContacts
        .filter((c) => c.pubkey !== myPk && (c.isFavorite || c.lastContactAt > 0))
        .slice(0, 40)
        .map((c) => c.pubkey)
    }

    if (dirTab === 'wot') {
      const out: string[] = []
      for (const raw of wotPubkeys) {
        const pk = raw.toLowerCase()
        if (pk === myPk || mutedSet.has(pk) || out.includes(pk)) continue
        out.push(pk)
        if (out.length >= 40) break
      }
      return out
    }

    return sortedContacts
      .filter((c) => c.pubkey !== myPk)
      .slice(0, 50)
      .map((c) => c.pubkey)
  }, [query, profiles, myPk, mutedSet, favoriteSet, followSet, directParsedPeer, dirTab, sortedContacts, wotPubkeys])

  const handleModeSelect = (next: NewChatTab) => {
    setModeTab(next)
    if (next === 'dm' || next === 'group') onSelectProtocol?.('nip17')
    else if (next === 'marmot') onSelectProtocol?.('marmot')
    else if (next === 'firemail') onSelectProtocol?.('firemail')
    else if (next === 'cordn') onSelectProtocol?.('cordn')
  }

  const toggleGroupPeer = (cleanPk: string) => {
    if (cleanPk === myPk) return
    setSelectedGroupPeers((prev) => {
      if (prev.includes(cleanPk)) return prev.filter((p) => p !== cleanPk)
      if (prev.length >= MAX_DM_GROUP_PARTICIPANTS) return prev
      return [...prev, cleanPk]
    })
  }

  const handlePickContact = (cleanPk: string) => {
    const label = formatLabel(cleanPk, profiles[cleanPk])
    if (modeTab === 'group') {
      toggleGroupPeer(cleanPk)
      return
    }
    if (modeTab === 'firemail') {
      onComposeFiremail({ toPubkey: cleanPk, toLabel: label })
      return
    }
    onStartDirectChat(cleanPk, modeTab === 'marmot' ? 'marmot' : 'nip17')
  }

  const tabs: Array<{ id: NewChatTab; label: string; toneClass?: string; lock?: boolean }> = [
    { id: 'dm', label: 'Direct 1:1' },
    { id: 'group', label: 'Group DM' },
    { id: 'firemail', label: 'Firemail', toneClass: 'text-sky-800 dark:text-sky-400' },
    ...(experimentalProtocols
      ? [
          { id: 'marmot' as const, label: 'Marmot', toneClass: 'text-emerald-800 dark:text-emerald-400', lock: true },
          { id: 'cordn' as const, label: 'Cordn', toneClass: 'text-violet-800 dark:text-violet-300' },
        ]
      : []),
  ]

  const visibleFavorites = showAllFavs ? favoriteTiles : favoriteTiles.slice(0, 5)

  return (
    <div
      data-testid="new-chat-stage"
      className="flex-1 flex flex-col min-w-0 min-h-0 bg-fw-surface-1 dark:bg-fw-surface-0 overflow-y-auto"
    >
      {/* Top spacious stage header — aligned cleanly with body width on ultrawide monitors */}
      <div className="border-b border-fw-outline-variant shrink-0">
        <div className="px-5 sm:px-9 pt-6 pb-4 max-w-[1160px] w-full flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 mb-1">
              {showCloseButton && onClose && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label="Back to conversations"
                  className="p-1 text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 transition cursor-pointer"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
              )}
              <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-accent-text">
                Start New Conversation
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-fw-text">
              Pick a person or create a room
            </h2>
          </div>

          {/* Flat borderless underline protocol tabs (zero rounded pills) */}
          <div role="tablist" aria-label="New conversation protocol" className="flex flex-wrap items-center gap-5">
            {tabs.map((tab) => {
              const active = modeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleModeSelect(tab.id)}
                  className={`pb-1.5 text-xs font-bold inline-flex items-center gap-1.5 border-b-2 transition cursor-pointer ${
                    active
                      ? 'border-fw-primary text-fw-accent-text'
                      : `border-transparent ${tab.toneClass ?? 'text-fw-muted'} hover:text-fw-text`
                  }`}
                >
                  {tab.lock && <Lock className="w-3 h-3 shrink-0" />}
                  <span>{tab.label}</span>
                </button>
              )
            })}
            {showCloseButton && onClose && (
              <button
                type="button"
                onClick={onClose}
                className="hidden sm:inline-flex items-center gap-1 pb-1.5 text-xs text-fw-muted hover:text-fw-text cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
                <span>Close</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main spacious body */}
      <div className="flex-1 px-5 sm:px-9 py-6 space-y-6 max-w-[1160px] w-full">
        {modeTab === 'cordn' ? (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Join existing room */}
            <div className="bg-fw-surface-1 border border-fw-outline-variant p-5 space-y-3">
              <div className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-violet-800 dark:text-violet-300">
                Join Cordn MLS Room
              </div>
              <p className="text-xs text-fw-muted leading-relaxed">
                Paste a <span className="font-mono text-fw-text">cordn1…</span> invite code or room ID to send an encrypted join request.
              </p>
              <input
                type="text"
                value={cordnInvite}
                onChange={(e) => setCordnInvite(e.target.value)}
                placeholder="Paste cordn1… invite link or room ID"
                className="w-full px-3 py-2.5 bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-primary text-xs font-mono text-fw-text placeholder:text-fw-muted focus:outline-none"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!cordnInvite.trim() || cordnBusy}
                  onClick={async () => {
                    await onRequestJoinCordn(cordnInvite)
                    setCordnInvite('')
                  }}
                  className="px-4 py-2 bg-violet-500/20 hover:bg-violet-500/30 disabled:opacity-40 text-violet-900 dark:text-violet-200 text-xs font-bold cursor-pointer transition"
                >
                  {cordnBusy ? 'Sending…' : 'Request Join'}
                </button>
                {!hasJoinedWelcomeCordn && !hasPendingWelcomeCordn && (
                  <button
                    type="button"
                    disabled={cordnBusy}
                    onClick={() => void onRequestJoinCordn(welcomeInviteCode)}
                    className="px-4 py-2 bg-fw-surface-2 hover:bg-fw-surface-3 disabled:opacity-40 text-fw-text text-xs font-semibold cursor-pointer transition"
                  >
                    Join {welcomeRoomName}
                  </button>
                )}
              </div>
            </div>

            {/* Create new room */}
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                if (!cordnName.trim() || cordnBusy) return
                await onCreateCordnRoom(cordnName, cordnDesc)
                setCordnName('')
                setCordnDesc('')
              }}
              className="bg-fw-surface-1 border border-fw-outline-variant p-5 space-y-3"
            >
              <div className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-violet-800 dark:text-violet-300">
                Create New Cordn Chat / Room
              </div>
              <p className="text-xs text-fw-muted leading-relaxed">
                Start a fresh MLS room where you hold admin approval and instant epoch kick. Share the generated <span className="font-mono text-fw-text">cordn1…</span> invite link.
              </p>
              <input
                type="text"
                value={cordnName}
                onChange={(e) => setCordnName(e.target.value)}
                placeholder="Room name…"
                className="w-full px-3 py-2.5 bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-primary text-xs text-fw-text placeholder:text-fw-muted focus:outline-none"
              />
              <input
                type="text"
                value={cordnDesc}
                onChange={(e) => setCordnDesc(e.target.value)}
                placeholder="Description (optional)…"
                className="w-full px-3 py-2.5 bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-primary text-xs text-fw-text placeholder:text-fw-muted focus:outline-none"
              />
              <button
                type="submit"
                disabled={!cordnName.trim() || cordnBusy}
                className="px-4 py-2 bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-40 text-fw-on-primary text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{cordnBusy ? 'Creating…' : 'Create Room & Get Invite Link'}</span>
              </button>
            </form>
          </div>
        ) : (
          <>
            {modeTab === 'marmot' && (
              <div className="px-4 py-2.5 bg-emerald-500/12 border-l-2 border-l-emerald-600 dark:border-l-emerald-400 text-xs text-emerald-900 dark:text-emerald-300 flex items-center justify-between gap-3">
                <span className="inline-flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    <strong>Marmot MLS</strong> — forward-secret single-device encryption. Contacts need a published kind:30443 KeyPackage; use Direct 1:1 (E2E) for multi-device sync.
                  </span>
                </span>
              </div>
            )}

            {modeTab === 'firemail' && (
              <div className="px-4 py-2.5 bg-sky-500/12 border-l-2 border-l-sky-600 dark:border-l-sky-400 text-xs text-sky-900 dark:text-sky-300 flex flex-wrap items-center justify-between gap-3">
                <span>
                  Pick any contact below to pre-fill an encrypted <strong>Firemail</strong>, or open a blank composer.
                </span>
                <button
                  type="button"
                  onClick={() => onComposeFiremail(null)}
                  className="px-3 py-1 bg-sky-600 hover:bg-sky-700 dark:bg-sky-500 dark:hover:bg-sky-400 text-white dark:text-black text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>Blank Firemail</span>
                </button>
              </div>
            )}

            {/* Group DM builder bar */}
            {modeTab === 'group' && (
              <div className="bg-fw-surface-1 border border-fw-outline-variant p-4 space-y-3">
                <div className="flex flex-wrap items-center gap-3">
                  <input
                    type="text"
                    value={groupSubject}
                    onChange={(e) => setGroupSubject(e.target.value)}
                    maxLength={120}
                    placeholder="Encrypted Group DM room title (optional)…"
                    aria-label="Encrypted group DM title"
                    className="flex-1 min-w-[220px] px-3 py-2 bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-primary text-xs text-fw-text focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={selectedGroupPeers.length < 2}
                    onClick={() => {
                      onStartGroupDm(selectedGroupPeers, groupSubject)
                      setSelectedGroupPeers([])
                      setGroupSubject('')
                    }}
                    className="px-4 py-2 bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-45 text-fw-on-primary text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>Start Encrypted Group ({selectedGroupPeers.length})</span>
                  </button>
                </div>
                {selectedGroupPeers.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {selectedGroupPeers.map((pk) => {
                      const label = formatLabel(pk, profiles[pk])
                      return (
                        <span
                          key={pk}
                          className="inline-flex items-center gap-1.5 pl-2 pr-1 py-1 bg-fw-primary-container border border-fw-primary/40 text-[11px] font-semibold text-fw-accent-text"
                        >
                          <span className="max-w-[140px] truncate">{label}</span>
                          <button
                            type="button"
                            onClick={() => toggleGroupPeer(pk)}
                            aria-label={`Remove ${label}`}
                            className="p-0.5 hover:bg-fw-primary/25 cursor-pointer"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      )
                    })}
                  </div>
                ) : (
                  <p className="text-[11px] text-fw-muted">
                    Select 2 or more contacts below to create a NIP-17 encrypted group chat.
                  </p>
                )}
              </div>
            )}

            {/* Big breathable search bar */}
            <div className="relative">
              <Search className="w-4 h-4 text-fw-accent-text absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoComplete="off"
                spellCheck={false}
                placeholder="Search by name, NIP-05, or paste npub1… / nprofile1… / hex pubkey"
                aria-label="Search contacts or paste npub"
                className="w-full pl-11 pr-28 py-3.5 bg-fw-surface-1 border border-fw-outline-variant focus:border-fw-primary text-sm text-fw-text placeholder:text-fw-muted focus:outline-none transition"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear contact search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1.5 text-fw-muted hover:text-fw-text cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              {directParsedPeer && directParsedPeer !== myPk && (
                <button
                  type="button"
                  onClick={() => handlePickContact(directParsedPeer)}
                  className="absolute right-10 top-1/2 -translate-y-1/2 px-3 py-1.5 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-bold cursor-pointer"
                >
                  {modeTab === 'group' ? 'Add' : 'Open →'}
                </button>
              )}
            </div>

            {/* ★ Fire Wisp Favorites card strip (1 crisp row of 5 by default) */}
            {!query.trim() && favoriteTiles.length > 0 && (
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-extrabold uppercase tracking-[0.09em] text-fw-muted inline-flex items-center gap-1.5">
                    <Star className="w-3 h-3 text-fw-zap-text fill-current" />
                    <span>Fire Wisp Favorites</span>
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="text-[11px] text-fw-muted hidden sm:inline">
                      {modeTab === 'group' ? 'Click to add/remove member' : 'Click to open immediately'}
                    </span>
                    {favoriteTiles.length > 5 && (
                      <button
                        type="button"
                        onClick={() => setShowAllFavs((v) => !v)}
                        className="text-[11px] font-semibold text-fw-accent-text hover:underline cursor-pointer"
                      >
                        {showAllFavs ? 'Show less' : `Show all (${favoriteTiles.length})`}
                      </button>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-2.5">
                  {visibleFavorites.map((pk) => {
                    const prof = profiles[pk]
                    const label = formatLabel(pk, prof)
                    const isPicked = modeTab === 'group' && selectedGroupPeers.includes(pk)
                    const isMls = marmotKnownSet.has(pk)
                    return (
                      <button
                        key={`fav:${pk}`}
                        type="button"
                        onClick={() => handlePickContact(pk)}
                        className={`p-3.5 bg-fw-surface-1 border text-center flex flex-col items-center gap-2 transition cursor-pointer ${
                          isPicked
                            ? 'border-fw-primary bg-fw-primary-container'
                            : 'border-fw-outline-variant hover:border-fw-primary hover:bg-fw-surface-2'
                        }`}
                      >
                        <Avatar
                          src={prof?.picture}
                          pubkey={pk}
                          name={label}
                          size="md"
                          disableHoverPreview
                        />
                        <div className="w-full min-w-0">
                          <div className="text-xs font-bold text-fw-text truncate">
                            <EmoteText
                              text={label}
                              emojiMap={buildEmojiMapFromRecord(prof?.emojis)}
                            />
                          </div>
                          <div
                            className={`text-[10px] mt-0.5 truncate ${
                              isMls ? 'text-emerald-800 dark:text-emerald-400' : 'text-fw-muted'
                            }`}
                          >
                            {isMls ? '🔒 MLS + E2E' : 'E2E ready'}
                          </div>
                        </div>
                      </button>
                    )
                  })}
                </div>
              </section>
            )}

            {/* Full-width Contact Directory */}
            <section className="space-y-3">
              {!query.trim() && (
                <div
                  role="tablist"
                  aria-label="Contact directory filter"
                  className="flex items-center gap-6 border-b border-fw-outline-variant"
                >
                  {(
                    [
                      { id: 'following', label: `Following (${sortedContacts.length})` },
                      { id: 'recent', label: 'Recent Chats' },
                      { id: 'mutuals', label: 'Favorites & Active' },
                      { id: 'wot', label: `Web of Trust (${wotPubkeys.length})` },
                    ] as const
                  ).map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="tab"
                      aria-selected={dirTab === t.id}
                      onClick={() => setDirTab(t.id)}
                      className={`pb-2 text-xs font-bold border-b-2 -mb-px transition cursor-pointer ${
                        dirTab === t.id
                          ? 'border-fw-primary text-fw-accent-text'
                          : 'border-transparent text-fw-muted hover:text-fw-text'
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              )}

              <div className="border border-fw-outline-variant bg-fw-surface-0 divide-y divide-fw-outline-variant">
                {directoryRows.length === 0 ? (
                  <div className="p-10 text-center space-y-2">
                    <MessageSquare className="w-7 h-7 mx-auto text-fw-muted" />
                    <p className="text-xs text-fw-muted">
                      No matching contacts found. Paste any valid{' '}
                      <span className="font-mono text-fw-text">npub1…</span>,{' '}
                      <span className="font-mono text-fw-text">nprofile1…</span>, or 64-hex pubkey above to start a chat.
                    </p>
                  </div>
                ) : (
                  directoryRows.map((pk) => {
                    const prof = profiles[pk]
                    const label = formatLabel(pk, prof)
                    const contact = contactByPk.get(pk)
                    const isPicked = modeTab === 'group' && selectedGroupPeers.includes(pk)
                    const isMls = marmotKnownSet.has(pk)
                    const isFav = favoriteSet.has(pk)
                    const isFollow = followSet.has(pk)
                    const subMeta = contact?.lastContactAt
                      ? `Chatted ${formatRelativeTime(contact.lastContactAt, { underMinuteLabel: 'just now' })}`
                      : contact?.lastActiveAt
                        ? `Active ${formatRelativeTime(contact.lastActiveAt, { underMinuteLabel: 'just now' })}`
                        : isFollow
                          ? 'Following'
                          : 'Nostr contact'
                    return (
                      <div
                        key={`dir:${pk}`}
                        onClick={() => handlePickContact(pk)}
                        className={`group/row px-4 py-3 flex items-center gap-3.5 transition cursor-pointer ${
                          isPicked
                            ? 'bg-fw-surface-1 border-l-2 border-l-fw-primary'
                            : 'hover:bg-fw-surface-1'
                        }`}
                      >
                        {modeTab === 'group' && (
                          <span
                            className={`w-4 h-4 border flex items-center justify-center shrink-0 ${
                              isPicked
                                ? 'bg-fw-primary border-fw-primary text-fw-on-primary'
                                : 'border-fw-outline text-transparent'
                            }`}
                          >
                            <Check className="w-3 h-3" />
                          </span>
                        )}
                        <Avatar
                          src={prof?.picture}
                          pubkey={pk}
                          name={label}
                          size="md"
                          disableHoverPreview
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-bold text-fw-text truncate">
                              <EmoteText
                                text={label}
                                emojiMap={buildEmojiMapFromRecord(prof?.emojis)}
                              />
                            </span>
                            {isFav && (
                              <span className="px-1.5 py-0.5 bg-amber-500/15 text-fw-zap-text text-[10px] font-bold">
                                ★ Fav
                              </span>
                            )}
                            {prof?.nip05 && (
                              <span className="text-xs text-fw-muted truncate">
                                {prof.nip05.replace(/^_@/, '')}
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-fw-muted mt-0.5">
                            {isFollow ? 'Following' : 'Web of Trust'} · {subMeta}
                          </div>
                        </div>

                        <div
                          className="flex items-center gap-2 shrink-0"
                          onClick={(e) => e.stopPropagation()}
                        >
                          {isMls && (
                            <span className="hidden sm:inline-flex items-center gap-1 px-2 py-1 bg-emerald-500/15 text-emerald-800 dark:text-emerald-400 text-[10px] font-bold">
                              <Lock className="w-3 h-3" />
                              <span>Marmot Ready</span>
                            </span>
                          )}
                          {modeTab !== 'group' && (
                            <>
                              <button
                                type="button"
                                onClick={() => onComposeFiremail({ toPubkey: pk, toLabel: label })}
                                title={`Send Firemail to ${label}`}
                                className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text text-xs font-semibold cursor-pointer transition"
                              >
                                <Mail className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" />
                                <span>Mail</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onStartDirectChat(pk, modeTab === 'marmot' ? 'marmot' : 'nip17')
                                }
                                className="px-3 py-1.5 bg-fw-surface-2 text-fw-text group-hover/row:bg-fw-primary group-hover/row:text-fw-on-primary hover:bg-fw-primary-hover hover:text-fw-on-primary text-xs font-bold cursor-pointer transition"
                              >
                                {modeTab === 'marmot' ? '🔒 Marmot' : 'Message'}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  )
}
