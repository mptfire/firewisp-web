import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import {
  ArrowLeft,
  Cloud,
  Eye,
  Loader2,
  Lock,
  MessageSquare,
  Plus,
  Search,
  Send,
  ShieldCheck,
  X,
} from 'lucide-react'
import { buildEmojiMapFromRecord } from '../lib/emotes/nip30'
import { formatChatTime, formatRelativeTime } from '../lib/format'
import { parseNoteContent, withVideoPreviewFragment, type MediaAttachment } from '../lib/nostr/content'
import { groupDmConversations, parseDmPeerInput } from '../lib/nostr/dmView'
import type { DecryptedDm } from '../lib/nostr/nip17'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../lib/nostr/nsecGuard'
import { matchProfilesLocally } from '../lib/nostr/profileSearch'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore, type NostrProfile } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { Avatar } from '../components/Avatar'
import { BlossomGalleryModal } from '../components/BlossomGalleryModal'
import { ChatQuotedNoteCard } from '../components/ChatQuotedNoteCard'
import { MediaLightbox } from '../components/MediaLightbox'
import { EmoteText } from '../components/emotes/EmoteText'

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
              if (seg.type === 'text') return <span key={idx}>{seg.text}</span>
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

export function MessagesPage() {
  const { peerPubkey: rawPeer } = useParams<{ peerPubkey?: string }>()
  const navigate = useNavigate()
  const pubkey = useAuthStore((s) => s.pubkey)
  const signer = useAuthStore((s) => s.signer)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)

  const dms = useNostrStore((s) => s.dms)
  const profiles = useNostrStore((s) => s.profiles)
  const follows = useNostrStore((s) => s.follows)
  const subscribeDms = useNostrStore((s) => s.subscribeDms)
  const sendDm = useNostrStore((s) => s.sendDm)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)

  const dmAutoLoadMedia = useSettingsStore((s) => s.dmAutoLoadMedia)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)

  const activePeer = useMemo(
    () => (rawPeer ? parseDmPeerInput(rawPeer) : null),
    [rawPeer],
  )

  const [newChatOpen, setNewChatOpen] = useState(false)
  const [peerQuery, setPeerQuery] = useState('')
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<string | null>(null)
  const [blossomGalleryOpen, setBlossomGalleryOpen] = useState(false)
  const [revealedMediaUrls, setRevealedMediaUrls] = useState<Set<string>>(() => new Set())
  const [lightboxMedia, setLightboxMedia] = useState<MediaAttachment | null>(null)

  const threadBottomRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!signer?.canEncrypt) return
    return subscribeDms()
  }, [signer, subscribeDms])

  useEffect(() => {
    if (!activePeer || profiles[activePeer]) return
    void fetchProfiles([activePeer])
  }, [activePeer, profiles, fetchProfiles])

  const mutedSet = useMemo(
    () => new Set([...mutedPubkeys, ...privateMutedPubkeys].map((p) => p.toLowerCase())),
    [mutedPubkeys, privateMutedPubkeys],
  )

  const conversations = useMemo(
    () => groupDmConversations(dms, mutedSet),
    [dms, mutedSet],
  )

  const activeConversation = useMemo(
    () =>
      activePeer
        ? conversations.find((c) => c.peerPubkey === activePeer) ?? null
        : null,
    [conversations, activePeer],
  )

  const activeMessages = activeConversation?.messages ?? []

  useEffect(() => {
    threadBottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [activePeer, activeMessages.length])

  useEffect(() => {
    setSendError(null)
    if (activePeer) {
      setNewChatOpen(false)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [activePeer])

  const directParsedPeer = useMemo(() => parseDmPeerInput(peerQuery), [peerQuery])
  const followSet = useMemo(() => new Set(follows.map((f) => f.toLowerCase())), [follows])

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

  if (!pubkey) {
    return (
      <div className="p-10 text-center space-y-3">
        <Lock className="w-8 h-8 mx-auto text-fw-accent-text" />
        <h1 className="text-lg font-bold">Encrypted Direct Messages (NIP-17)</h1>
        <p className="text-sm text-fw-muted max-w-sm mx-auto">
          End-to-end encrypted NIP-44 messages wrapped with NIP-59 metadata protection.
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

  if (!signer?.canEncrypt) {
    return (
      <div className="p-10 text-center space-y-3">
        <Lock className="w-8 h-8 mx-auto text-fw-warning-text" />
        <h1 className="text-lg font-bold">NIP-44 Encryption Required</h1>
        <p className="text-sm text-fw-muted max-w-md mx-auto">
          Your current session cannot encrypt or decrypt NIP-17 DMs. Sign in with a NIP-07
          extension that supports NIP-44, a NIP-46 bunker, or a local key.
        </p>
      </div>
    )
  }

  const activeProfile = activePeer ? profiles[activePeer] : undefined
  const activePeerName = activePeer ? formatPeerLabel(activePeer, activeProfile) : ''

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

  return (
    <div className="h-[calc(100dvh-52px-5rem-env(safe-area-inset-top,0px)-env(safe-area-inset-bottom,0px))] md:h-[calc(100dvh-1.5rem)] flex overflow-hidden">
      {/* Left pane: conversation list */}
      <section
        className={`${
          activePeer ? 'hidden md:flex' : 'flex'
        } flex-col w-full md:w-72 lg:w-80 shrink-0 border-r border-fw-outline-variant bg-fw-surface-0 min-h-0`}
      >
        <div className="px-4 py-3 border-b border-fw-outline-variant flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="font-bold text-base truncate">Messages</h1>
            <span
              className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-semibold text-fw-success-text inline-flex items-center gap-1 shrink-0"
              title="NIP-17 NIP-44 gift-wrapped direct messages with strict seal verification"
            >
              <ShieldCheck className="w-3 h-3" />
              NIP-17
            </span>
          </div>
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

        {newChatOpen && (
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
                        navigate(`/messages/${hit.pubkey}`)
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

        <div className="flex-1 overflow-y-auto divide-y divide-fw-outline-variant min-h-0">
          {conversations.length === 0 ? (
            <div className="p-8 text-center space-y-2">
              <MessageSquare className="w-7 h-7 mx-auto text-fw-muted" />
              <p className="text-xs text-fw-muted">No encrypted DMs loaded yet.</p>
              <button
                type="button"
                onClick={() => setNewChatOpen(true)}
                className="px-3 py-1.5 rounded-lg bg-fw-primary/15 hover:bg-fw-primary/25 border border-fw-primary/40 text-xs font-semibold text-fw-accent-text cursor-pointer"
              >
                Start a conversation
              </button>
            </div>
          ) : (
            conversations.map((conv) => {
              const peerProfile = profiles[conv.peerPubkey]
              const peerName = formatPeerLabel(conv.peerPubkey, peerProfile)
              const isSelected = activePeer === conv.peerPubkey
              const prefix =
                conv.lastMessage.senderPubkey === pubkey.toLowerCase() ? 'You: ' : ''
              return (
                <button
                  key={conv.peerPubkey}
                  type="button"
                  onClick={() => navigate(`/messages/${conv.peerPubkey}`)}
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
                      <span className="text-[10px] text-fw-muted shrink-0">
                        {formatRelativeTime(conv.latestAt, { underMinuteLabel: 'now' })}
                      </span>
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

      {/* Right pane: active thread */}
      <section
        className={`${
          activePeer ? 'flex' : 'hidden md:flex'
        } flex-col flex-1 min-w-0 bg-fw-surface-0 min-h-0`}
      >
        {!activePeer ? (
          <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-3">
            <Lock className="w-8 h-8 text-fw-muted" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-fw-text">Select a conversation</p>
              <p className="text-xs text-fw-muted">
                Or click <strong>New</strong> to start a NIP-17 encrypted conversation.
              </p>
            </div>
          </div>
        ) : (
          <>
            <header className="px-3.5 py-2.5 border-b border-fw-outline-variant flex items-center justify-between gap-2 bg-fw-surface-0 shrink-0">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={() => navigate('/messages')}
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

            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5 min-h-0">
              {activeMessages.length === 0 ? (
                <div className="h-full flex items-center justify-center text-xs text-fw-muted text-center px-6">
                  No messages with {activePeerName} yet. Say hello — messages are NIP-44 encrypted
                  and gift-wrapped per NIP-17.
                </div>
              ) : (
                activeMessages.map((dm) => (
                  <DmBubble
                    key={dm.id}
                    dm={dm}
                    isMine={dm.senderPubkey.toLowerCase() === pubkey.toLowerCase()}
                    dmAutoLoadMedia={dmAutoLoadMedia}
                    revealedMediaUrls={revealedMediaUrls}
                    onRevealMedia={(url) =>
                      setRevealedMediaUrls((prev) => {
                        if (prev.has(url)) return prev
                        const next = new Set(prev)
                        next.add(url)
                        return next
                      })
                    }
                    onOpenLightbox={setLightboxMedia}
                  />
                ))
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

            <form
              onSubmit={(e) => {
                e.preventDefault()
                void handleSend()
              }}
              className="p-2.5 border-t border-fw-outline-variant bg-fw-surface-0 flex items-center gap-2 shrink-0"
            >
              <button
                type="button"
                disabled={sending}
                onClick={() => setBlossomGalleryOpen(true)}
                title="Browse Blossom Cloud uploads"
                aria-label="Browse Blossom Cloud"
                className="p-2 rounded-xl text-fw-muted hover:text-fw-accent-text hover:bg-fw-surface-3 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Cloud className="w-4 h-4" />
              </button>
              <input
                ref={inputRef}
                type="text"
                value={draft}
                onChange={(e) => {
                  setDraft(e.target.value)
                  if (sendError) setSendError(null)
                }}
                onPaste={(e) => {
                  const pastedText = e.clipboardData?.getData('text/plain')
                  if (pastedText && containsNsecSecret(pastedText)) {
                    e.preventDefault()
                    setSendError(NSEC_BLOCK_MESSAGE)
                  }
                }}
                autoComplete="off"
                placeholder="Write an encrypted message…"
                className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-primary text-sm text-fw-text focus:outline-none"
              />
              <button
                type="submit"
                disabled={sending || !draft.trim()}
                aria-label="Send encrypted message"
                className="px-3.5 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-45 text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer shrink-0"
              >
                {sending ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Send className="w-4 h-4" />
                )}
                <span className="hidden sm:inline">{sending ? 'Sending…' : 'Send'}</span>
              </button>
            </form>
          </>
        )}
      </section>

      <MediaLightbox media={lightboxMedia} onClose={() => setLightboxMedia(null)} />
      <BlossomGalleryModal
        isOpen={blossomGalleryOpen}
        onClose={() => setBlossomGalleryOpen(false)}
        onInsertBlob={(blob) => {
          setDraft((prev) => (prev.trim() ? `${prev.trim()} ${blob.url}` : blob.url))
          if (sendError) setSendError(null)
          requestAnimationFrame(() => inputRef.current?.focus())
        }}
      />
    </div>
  )
}
