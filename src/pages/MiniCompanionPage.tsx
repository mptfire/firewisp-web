import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  Bell,
  ExternalLink,
  Flame,
  Heart,
  Loader2,
  Lock,
  MessageCircle,
  MessageSquare,
  Mic,
  Music,
  PenSquare,
  PictureInPicture2,
  Radio,
  RefreshCw,
  Repeat2,
  Send,
  Zap,
  Coins,
} from 'lucide-react'
import { formatChatTime, formatCompactCount, formatRelativeTime } from '../lib/format'
import { extractReplyRefs } from '../lib/nostr/content'
import { classifyNotification, getNotificationActionText } from '../lib/nostr/notificationClassifier'
import { fmtGrainsK } from '../lib/store/useScrapStore'
import {
  countUnreadMessages,
  formatDmLastMessagePreview,
  formatGroupDmTitle,
  groupDmConversations,
  loadChatMeta,
  loadChatPrefs,
  saveChatMeta,
  type ChatMetaState,
  type ChatPrefsState,
} from '../lib/nostr/dmView'
import {
  encodeLiveNaddr,
  filterActiveAudioSpaces,
  filterActiveLiveStreams,
  getStreamPrimaryPubkey,
  isPlayableStreamUrl,
  isStreamFollowed,
  liveActivityToAudioSpace,
  sortLiveStreams,
  liveNaddrFromATag,
} from '../lib/nostr/nip53'
import { selectActiveMusicListeners } from '../lib/nostr/nip38'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../lib/nostr/nsecGuard'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useListsStore } from '../lib/store/useListsStore'
import { FAVORITES_LIST_DTAG } from '../lib/nostr/followSets'
import { useLiveStore } from '../lib/store/useLiveStore'
import { parseZapReceiptInfo, useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useStatusStore } from '../lib/store/useStatusStore'
import { Avatar } from '../components/Avatar'
import { Composer } from '../components/Composer'
import { EmoteText } from '../components/emotes/EmoteText'
import { NoteCard } from '../components/NoteCard'
import { ThemeBrandLogo } from '../components/ThemeBrandLogo'
import { buildEmojiMapFromRecord } from '../lib/emotes/nip30'

type MiniTab = 'feed' | 'alerts' | 'chat' | 'live'
type MiniFeedSource = 'foryou' | 'following' | 'trending'

export function MiniCompanionPage() {
  const pubkey = useAuthStore((s) => s.pubkey)
  const signer = useAuthStore((s) => s.signer)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)

  const events = useNostrStore((s) => s.events)
  const profiles = useNostrStore((s) => s.profiles)
  const follows = useNostrStore((s) => s.follows)
  const dms = useNostrStore((s) => s.dms)
  const forYouFeedIds = useNostrStore((s) => s.forYouFeedIds)
  const followingFeedIds = useNostrStore((s) => s.followingFeedIds)
  const sidebarTrendingIds = useNostrStore((s) => s.sidebarFeedIds.trending ?? [])
  const notificationIds = useNostrStore((s) => s.notificationIds)
  const notificationsLastSeenAt = useNostrStore((s) => s.notificationsLastSeenAt)
  const readNotificationIds = useNostrStore((s) => s.readNotificationIds)
  const markNotificationRead = useNostrStore((s) => s.markNotificationRead)
  const loadingFeed = useNostrStore((s) => s.loadingFeed)
  const bumpFeedRefresh = useNostrStore((s) => s.bumpFeedRefresh)
  const isEventMuted = useNostrStore((s) => s.isEventMuted)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const deletedByAuthor = useNostrStore((s) => s.deletedByAuthor)
  const sendDm = useNostrStore((s) => s.sendDm)

  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)

  const lists = useListsStore((s) => s.lists)
  const statuses = useStatusStore((s) => s.statuses)
  const liveStreams = useLiveStore((s) => s.liveStreams)
  const audioSpacesMap = useLiveStore((s) => s.audioSpaces)
  const openMiniPlayer = useLiveStore((s) => s.openMiniPlayer)

  const [tab, setTab] = useState<MiniTab>('feed')
  const [feedSource, setFeedSource] = useState<MiniFeedSource>(pubkey ? 'foryou' : 'trending')
  const [composeOpen, setComposeOpen] = useState(false)
  const [activeChatPeer, setActiveChatPeer] = useState<string | null>(null)
  const [dmDraft, setDmDraft] = useState('')
  const [dmSending, setDmSending] = useState(false)
  const [dmError, setDmError] = useState<string | null>(null)
  const [chatMeta, setChatMeta] = useState<ChatMetaState>(() =>
    pubkey ? loadChatMeta(pubkey) : { lastReadByPeer: {}, acceptedPeers: [] },
  )
  const [chatPrefs, setChatPrefs] = useState<ChatPrefsState>(() =>
    pubkey ? loadChatPrefs(pubkey) : { pinnedThreads: [], mutedThreads: [] },
  )
  const dmEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setActiveChatPeer(null)
    setDmDraft('')
    setDmError(null)
    setComposeOpen(false)
    if (pubkey) {
      setChatMeta(loadChatMeta(pubkey))
      setChatPrefs(loadChatPrefs(pubkey))
    } else {
      setChatMeta({ lastReadByPeer: {}, acceptedPeers: [] })
      setChatPrefs({ pinnedThreads: [], mutedThreads: [] })
      setFeedSource('trending')
    }
  }, [pubkey])

  useEffect(() => {
    if (!pubkey || typeof window === 'undefined') return
    const syncPrefs = () => {
      setChatMeta(loadChatMeta(pubkey))
      setChatPrefs(loadChatPrefs(pubkey))
    }
    window.addEventListener('fw-chat-meta-updated', syncPrefs)
    return () => window.removeEventListener('fw-chat-meta-updated', syncPrefs)
  }, [pubkey])

  const followSet = useMemo(() => new Set(follows.map((f) => f.toLowerCase())), [follows])
  const favoriteSet = useMemo(
    () => new Set((lists[FAVORITES_LIST_DTAG]?.members ?? []).map((f) => f.toLowerCase())),
    [lists],
  )
  const mutedSet = useMemo(
    () => new Set([...mutedPubkeys, ...privateMutedPubkeys].map((p) => p.toLowerCase())),
    [mutedPubkeys, privateMutedPubkeys],
  )

  const visibleFeedEvents = useMemo(() => {
    const rawIds =
      feedSource === 'foryou' && pubkey
        ? forYouFeedIds
        : feedSource === 'following' && pubkey
          ? followingFeedIds
          : sidebarTrendingIds.length > 0
            ? sidebarTrendingIds
            : forYouFeedIds
    const out = []
    const seen = new Set<string>()
    for (const id of rawIds) {
      if (seen.has(id)) continue
      const ev = events[id]
      if (!ev || isEventDeleted(ev) || isEventMuted(ev)) continue
      seen.add(id)
      out.push(ev)
      if (out.length >= 40) break
    }
    return out
  }, [
    feedSource,
    pubkey,
    forYouFeedIds,
    followingFeedIds,
    sidebarTrendingIds,
    events,
    deletedByAuthor,
    isEventMuted,
    isEventDeleted,
  ])

  const visibleAlerts = useMemo(() => {
    const out = []
    for (const id of notificationIds) {
      const ev = events[id]
      if (!ev || isEventDeleted(ev) || isEventMuted(ev)) continue
      out.push(ev)
      if (out.length >= 40) break
    }
    return out
  }, [notificationIds, events, deletedByAuthor, isEventMuted, isEventDeleted])

  const unreadAlertsCount = useMemo(() => {
    if (!pubkey || notificationsLastSeenAt <= 0) return 0
    return visibleAlerts.filter(
      (ev) => ev.created_at > notificationsLastSeenAt && !readNotificationIds[ev.id],
    ).length
  }, [pubkey, visibleAlerts, notificationsLastSeenAt, readNotificationIds])

  const conversations = useMemo(
    () => groupDmConversations(dms, mutedSet),
    [dms, mutedSet],
  )

  const unreadDmCount = useMemo(() => {
    if (!pubkey) return 0
    const mutedThreads = new Set(chatPrefs.mutedThreads)
    let total = 0
    for (const conv of conversations) {
      if (mutedThreads.has(conv.peerPubkey)) continue
      total += countUnreadMessages(conv, pubkey, chatMeta.lastReadByPeer[conv.peerPubkey] ?? 0)
    }
    return total
  }, [pubkey, conversations, chatMeta.lastReadByPeer, chatPrefs.mutedThreads])

  const activeConversation = useMemo(
    () =>
      activeChatPeer
        ? conversations.find((c) => c.peerPubkey === activeChatPeer) ?? null
        : null,
    [conversations, activeChatPeer],
  )

  useEffect(() => {
    if (!pubkey || !activeChatPeer || !activeConversation) return
    const latestAt = Math.max(activeConversation.latestAt, Math.floor(Date.now() / 1000))
    const prevRead = chatMeta.lastReadByPeer[activeChatPeer] ?? 0
    if (prevRead >= activeConversation.latestAt) return
    const nextMeta: ChatMetaState = {
      ...chatMeta,
      lastReadByPeer: {
        ...chatMeta.lastReadByPeer,
        [activeChatPeer]: latestAt,
      },
    }
    setChatMeta(nextMeta)
    saveChatMeta(pubkey, nextMeta)
  }, [pubkey, activeChatPeer, activeConversation, chatMeta])

  useEffect(() => {
    if (tab === 'chat' && activeChatPeer) {
      dmEndRef.current?.scrollIntoView({ behavior: 'auto' })
    }
  }, [tab, activeChatPeer, activeConversation?.messages.length])

  const nowSec = Math.floor(Date.now() / 1000)
  const activeStreams = useMemo(() => {
    const filtered = filterActiveLiveStreams(liveStreams, mutedSet, nowSec)
    return sortLiveStreams(filtered, followSet, {})
  }, [liveStreams, mutedSet, nowSec, followSet])

  const activeSpaces = useMemo(() => {
    const native = filterActiveAudioSpaces(audioSpacesMap, mutedSet, nowSec)
    const audioStreams = activeStreams
      .filter((s) => isStreamFollowed(s.activity, followSet) && !isPlayableStreamUrl(s.activity.streamingUrl))
      .map((s) => liveActivityToAudioSpace(s.activity))
    return [...native, ...audioStreams].slice(0, 16)
  }, [audioSpacesMap, activeStreams, mutedSet, nowSec, followSet])

  const activeListeners = useMemo(
    () =>
      selectActiveMusicListeners({
        statuses,
        myPubkey: pubkey,
        favoritePubkeys: Array.from(favoriteSet),
        followPubkeys: Array.from(followSet),
        nowSec,
        limit: 12,
      }).filter((item) => !mutedSet.has(item.pubkey)),
    [statuses, pubkey, favoriteSet, followSet, mutedSet, nowSec],
  )

  const handleSendQuickDm = async () => {
    if (!activeChatPeer || dmSending) return
    const clean = dmDraft.trim()
    if (!clean) return
    if (containsNsecSecret(clean)) {
      setDmError(NSEC_BLOCK_MESSAGE)
      return
    }
    setDmError(null)
    setDmSending(true)
    try {
      await sendDm(activeChatPeer, clean)
      setDmDraft('')
    } catch (err) {
      setDmError(err instanceof Error ? err.message : 'Failed to send message')
    } finally {
      setDmSending(false)
    }
  }

  return (
    <div className="h-dvh w-full max-w-[540px] mx-auto flex flex-col bg-fw-surface-0 text-fw-text border-x border-fw-outline-variant/60 overflow-hidden pb-[env(safe-area-inset-bottom,0px)]">
      {/* Compact Header */}
      <header className="fw-safe-top px-3 pb-2.5 pt-[max(0.625rem,env(safe-area-inset-top,0px))] border-b border-fw-outline-variant bg-fw-surface-0/95 backdrop-blur-md flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <ThemeBrandLogo className="w-6 h-6 rounded-md shrink-0" />
          <span data-fw-brand="" className="font-bold text-sm truncate">
            Fire Wisp
          </span>
          <span className="px-1.5 py-0.5 rounded bg-fw-primary/15 border border-fw-primary/35 text-[9px] font-bold uppercase tracking-wider text-fw-accent-text shrink-0">
            Mini
          </span>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {signer?.canSign ? (
            <button
              type="button"
              aria-pressed={composeOpen}
              onClick={() => {
                setTab('feed')
                setComposeOpen((v) => !v)
              }}
              className={`px-2 py-1 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer ${
                composeOpen
                  ? 'bg-fw-primary text-fw-on-primary border-fw-primary'
                  : 'bg-fw-surface-1 hover:bg-fw-surface-2 border-fw-outline-variant text-fw-text'
              }`}
              title="Quick Post"
            >
              <PenSquare className="w-3 h-3" />
              <span>Post</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={openAuthModal}
              className="px-2.5 py-1 rounded-lg bg-fw-primary text-fw-on-primary text-[11px] font-semibold cursor-pointer"
            >
              {pubkey ? 'Read-only' : 'Sign In'}
            </button>
          )}
          <Link
            to="/"
            className="px-2 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-[11px] font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1 transition"
            title="Open full Fire Wisp web app"
          >
            <ExternalLink className="w-3 h-3" />
            <span>Full</span>
          </Link>
        </div>
      </header>

      {/* 4 Companion Tabs */}
      <nav
        role="tablist"
        aria-label="Mini Companion Sections"
        className="px-2 py-1.5 border-b border-fw-outline-variant bg-fw-surface-1 grid grid-cols-4 gap-1 shrink-0 text-[11px]"
      >
        {(
          [
            { id: 'feed', label: 'Feed', icon: Flame, badge: undefined },
            {
              id: 'alerts',
              label: 'Alerts',
              icon: Bell,
              badge: unreadAlertsCount > 0 ? unreadAlertsCount : undefined,
            },
            {
              id: 'chat',
              label: 'Chat',
              icon: MessageSquare,
              badge: unreadDmCount > 0 ? unreadDmCount : undefined,
            },
            {
              id: 'live',
              label: 'Live',
              icon: Radio,
              badge: activeStreams.length > 0 ? activeStreams.length : undefined,
            },
          ] as const
        ).map(({ id, label, icon: Icon, badge }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={`px-1.5 py-1.5 rounded-lg font-semibold inline-flex items-center justify-center gap-1 transition cursor-pointer ${
              tab === id
                ? 'bg-fw-primary text-fw-on-primary'
                : 'text-fw-muted hover:text-fw-text hover:bg-fw-surface-2'
            }`}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{label}</span>
            {badge !== undefined && (
              <span
                className={`px-1 rounded-full text-[9px] tabular-nums ${
                  tab === id
                    ? 'bg-black/25 text-fw-on-primary'
                    : id === 'live'
                      ? 'bg-red-600 text-white'
                      : 'bg-fw-surface-3 text-fw-accent-text'
                }`}
              >
                {badge > 99 ? '99+' : badge}
              </span>
            )}
          </button>
        ))}
      </nav>

      {/* Active Tab Content */}
      <div className="flex-1 overflow-y-auto min-h-0">
        {tab === 'feed' && (
          <div>
            <div className="px-3 py-2 border-b border-fw-outline-variant bg-fw-surface-0 flex items-center justify-between gap-2">
              <div className="inline-flex items-center rounded-lg bg-fw-surface-1 border border-fw-outline-variant p-0.5 text-[11px] font-medium">
                {(
                  [
                    ...(pubkey
                      ? ([
                          ['foryou', 'For You'],
                          ['following', 'Follows'],
                        ] as const)
                      : []),
                    ['trending', 'Trending'] as const,
                  ]
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={feedSource === id}
                    onClick={() => setFeedSource(id)}
                    className={`px-2 py-0.5 rounded-md transition cursor-pointer ${
                      feedSource === id
                        ? 'bg-fw-primary/20 text-fw-accent-text'
                        : 'text-fw-muted hover:text-fw-text'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={bumpFeedRefresh}
                className="text-[11px] text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1 cursor-pointer"
              >
                <RefreshCw className={`w-3 h-3 ${loadingFeed ? 'animate-spin text-fw-accent-text' : ''}`} />
                <span>Refresh</span>
              </button>
            </div>

            {composeOpen && signer?.canSign && (
              <div className="border-b border-fw-outline-variant">
                <Composer compact onPublished={() => setComposeOpen(false)} />
              </div>
            )}

            {visibleFeedEvents.length === 0 ? (
              <div className="p-8 text-center text-xs text-fw-muted space-y-2">
                <p>No notes loaded in this slice yet.</p>
                <Link to="/" className="inline-block text-fw-accent-text font-medium hover:underline">
                  Open full feed →
                </Link>
              </div>
            ) : (
              <div>
                {visibleFeedEvents.map((ev) => (
                  <NoteCard key={ev.id} event={ev} />
                ))}
                <div className="p-4 text-center border-t border-fw-outline-variant">
                  <Link to="/" className="text-xs font-medium text-fw-accent-text hover:underline">
                    Open full feed for replies, galleries &amp; lists →
                  </Link>
                </div>
              </div>
            )}
          </div>
        )}

        {tab === 'alerts' && (
          <div className="divide-y divide-fw-outline-variant">
            {!pubkey ? (
              <div className="p-8 text-center space-y-3 text-xs text-fw-muted">
                <p>Sign in to view replies, zaps, reposts, and mentions.</p>
                <button
                  type="button"
                  onClick={openAuthModal}
                  className="px-4 py-1.5 rounded-xl bg-fw-primary text-fw-on-primary font-semibold cursor-pointer"
                >
                  Sign In
                </button>
              </div>
            ) : visibleAlerts.length === 0 ? (
              <div className="p-8 text-center text-xs text-fw-muted">No notifications yet.</div>
            ) : (
              visibleAlerts.map((ev) => {
                const isZap = ev.kind === 9735
                const zapInfo = isZap
                  ? parseZapReceiptInfo(ev, pubkey ? { expectedRecipientPubkey: pubkey } : undefined)
                  : null
                const actorPk = (zapInfo?.senderPubkey || ev.pubkey).toLowerCase()
                const prof = profiles[actorPk]
                const actorLabel = prof?.display_name || prof?.name || `${actorPk.slice(0, 10)}…`
                const refs = extractReplyRefs(ev)
                const targetId = refs.replyId || refs.rootId || ev.id
                // Live-stream chat messages (kind:1311) have no note thread — route to the stream chat.
                const targetEventForLink = events[targetId]
                const targetLiveNaddr =
                  targetEventForLink?.kind === 1311
                    ? liveNaddrFromATag(targetEventForLink.tags.find((t) => t[0] === 'a')?.[1])
                    : null
                const isUnread =
                  notificationsLastSeenAt > 0 &&
                  ev.created_at > notificationsLastSeenAt &&
                  !readNotificationIds[ev.id]
                const icon =
                  ev.kind === 9735 ? (
                    <Zap className="w-3.5 h-3.5 text-fw-zap-text shrink-0" />
                  ) : ev.kind === 9323 ? (
                    <Coins className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />
                  ) : ev.kind === 7 ? (
                    <Heart className="w-3.5 h-3.5 text-rose-700 dark:text-rose-400 shrink-0" />
                  ) : ev.kind === 6 || ev.kind === 16 ? (
                    <Repeat2 className="w-3.5 h-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" />
                  ) : (
                    <MessageCircle className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />
                  )
                const cls = classifyNotification(ev, { ownPubkey: pubkey ?? '', events })
                const baseSummary = getNotificationActionText(ev, cls, {
                  reactionDisplay: ev.kind === 7 ? ev.content || '+' : undefined,
                  zapSats: ev.kind === 9735 ? zapInfo?.sats ?? 0 : undefined,
                  scrapAmountText:
                    cls.scrap ? fmtGrainsK(cls.scrap.amountGrains) : undefined,
                })
                const summary =
                  ev.kind === 9735 && zapInfo?.comment
                    ? `${baseSummary.charAt(0).toUpperCase()}${baseSummary.slice(1)} · ${zapInfo.comment}`
                    : `${baseSummary.charAt(0).toUpperCase()}${baseSummary.slice(1)}`
                return (
                  <Link
                    key={ev.id}
                    to={targetLiveNaddr ? `/live/${targetLiveNaddr}` : `/e/${targetId}`}
                    onClick={() => {
                      if (pubkey) markNotificationRead(pubkey, ev.id)
                    }}
                    className={`px-3.5 py-2.5 flex items-start gap-2.5 hover:bg-fw-surface-1 transition ${
                      isUnread ? 'bg-fw-primary/8' : ''
                    }`}
                  >
                    <Avatar src={prof?.picture} pubkey={actorPk} name={actorLabel} size="sm" disableHoverPreview />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center justify-between gap-2 text-xs">
                        <span className="font-semibold text-fw-text truncate flex items-center gap-1.5">
                          {icon}
                          <span className="truncate">{actorLabel}</span>
                        </span>
                        <span className="text-[10px] text-fw-muted shrink-0">
                          {formatRelativeTime(ev.created_at, { underMinuteLabel: 'now' })}
                        </span>
                      </div>
                      <p className="text-xs text-fw-text-secondary line-clamp-2 break-words">{summary}</p>
                    </div>
                  </Link>
                )
              })
            )}
          </div>
        )}

        {tab === 'chat' && (
          <div className="h-full flex flex-col min-h-0">
            {!pubkey || !signer?.canEncrypt ? (
              <div className="p-8 text-center space-y-3 text-xs text-fw-muted">
                <Lock className="w-7 h-7 mx-auto text-fw-warning-text" />
                <p>
                  {pubkey
                    ? 'Current session cannot decrypt NIP-17 DMs. Use a signing key or NIP-46 bunker.'
                    : 'Sign in with a key, extension, or NIP-46 bunker to read NIP-17 DMs.'}
                </p>
                <div className="flex items-center justify-center gap-2">
                  {!pubkey && (
                    <button
                      type="button"
                      onClick={openAuthModal}
                      className="px-3.5 py-1.5 rounded-xl bg-fw-primary text-fw-on-primary font-semibold cursor-pointer"
                    >
                      Sign In
                    </button>
                  )}
                  <Link
                    to="/chat"
                    className="px-3.5 py-1.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-fw-text font-medium"
                  >
                    Open Full Chat
                  </Link>
                </div>
              </div>
            ) : activeChatPeer ? (
              <>
                {(() => {
                  const firstParticipant =
                    activeConversation?.isGroup && activeConversation.participants?.[0]
                      ? activeConversation.participants[0]
                      : activeChatPeer
                  const prof = profiles[firstParticipant]
                  const label =
                    activeConversation?.isGroup && activeConversation.participants?.length
                      ? formatGroupDmTitle(
                          activeConversation.participants,
                          profiles,
                          activeConversation.subject,
                        )
                      : prof?.display_name || prof?.name || `${activeChatPeer.slice(0, 12)}…`
                  return (
                    <div className="px-3 py-2 border-b border-fw-outline-variant bg-fw-surface-1 flex items-center justify-between gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setActiveChatPeer(null)
                          setDmError(null)
                        }}
                        className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 cursor-pointer"
                        aria-label="Back to conversations"
                      >
                        <ArrowLeft className="w-4 h-4" />
                      </button>
                      <Link
                        to={`/chat/${encodeURIComponent(activeChatPeer)}`}
                        className="flex items-center gap-2 min-w-0 flex-1 hover:underline"
                      >
                        <Avatar src={prof?.picture} pubkey={firstParticipant} name={label} size="sm" disableHoverPreview />
                        <span className="text-xs font-semibold truncate">{label}</span>
                      </Link>
                    </div>
                  )
                })()}
                <div className="flex-1 overflow-y-auto p-3 space-y-2 min-h-0">
                  {(activeConversation?.messages ?? []).map((dm) => {
                    const isMine = dm.senderPubkey.toLowerCase() === pubkey.toLowerCase()
                    const displayBody = formatDmLastMessagePreview(dm)
                    return (
                      <div key={dm.id} className={`flex ${isMine ? 'justify-end' : 'justify-start'}`}>
                        <div
                          className={`max-w-[85%] rounded-2xl px-3 py-2 text-xs border ${
                            isMine
                              ? 'bg-fw-primary/20 border-fw-primary/40 text-fw-text'
                              : 'bg-fw-surface-1 border-fw-outline-variant text-fw-text'
                          }`}
                        >
                          <div className="whitespace-pre-wrap break-words leading-relaxed">
                            <EmoteText
                              text={displayBody}
                              emojiMap={buildEmojiMapFromRecord(profiles[dm.senderPubkey]?.emojis)}
                            />
                          </div>
                          <div className="text-[9px] text-fw-muted mt-1 text-right">
                            {formatChatTime(dm.createdAt)}
                          </div>
                        </div>
                      </div>
                    )
                  })}
                  <div ref={dmEndRef} />
                </div>
                {dmError && (
                  <div className="px-3 py-1.5 bg-red-500/10 border-t border-red-500/30 text-[11px] text-fw-error-text">
                    {dmError}
                  </div>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    void handleSendQuickDm()
                  }}
                  className="p-2.5 border-t border-fw-outline-variant bg-fw-surface-0 flex items-center gap-2 shrink-0"
                >
                  <input
                    type="text"
                    value={dmDraft}
                    onChange={(e) => {
                      setDmDraft(e.target.value)
                      if (dmError) setDmError(null)
                    }}
                    placeholder="Encrypted reply…"
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant focus:border-fw-primary text-xs text-fw-text focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={dmSending || !dmDraft.trim()}
                    aria-label="Send DM"
                    className="px-3 py-1.5 rounded-xl bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-45 text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    {dmSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  </button>
                </form>
              </>
            ) : conversations.length === 0 ? (
              <div className="p-8 text-center text-xs text-fw-muted space-y-2">
                <p>No NIP-17 conversations loaded yet.</p>
                <Link to="/chat" className="inline-block text-fw-accent-text font-medium hover:underline">
                  Open full Chat &amp; Contacts →
                </Link>
              </div>
            ) : (
              <div className="divide-y divide-fw-outline-variant">
                {conversations.map((conv) => {
                  const firstParticipant =
                    conv.isGroup && conv.participants?.[0] ? conv.participants[0] : conv.peerPubkey
                  const prof = profiles[firstParticipant]
                  const label =
                    conv.isGroup && conv.participants?.length
                      ? formatGroupDmTitle(conv.participants, profiles, conv.subject)
                      : prof?.display_name || prof?.name || `${conv.peerPubkey.slice(0, 12)}…`
                  const isMuted = chatPrefs.mutedThreads.includes(conv.peerPubkey)
                  const unread = countUnreadMessages(
                    conv,
                    pubkey,
                    chatMeta.lastReadByPeer[conv.peerPubkey] ?? 0,
                  )
                  return (
                    <button
                      key={conv.peerPubkey}
                      type="button"
                      onClick={() => setActiveChatPeer(conv.peerPubkey)}
                      className="w-full px-3.5 py-2.5 flex items-center gap-2.5 text-left hover:bg-fw-surface-1 transition cursor-pointer"
                    >
                      <Avatar src={prof?.picture} pubkey={firstParticipant} name={label} size="sm" disableHoverPreview />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-fw-text truncate">{label}</span>
                          {unread > 0 && (
                            <span
                              className={`px-1.5 py-0.5 rounded-full text-[9px] font-bold tabular-nums ${
                                isMuted
                                  ? 'bg-fw-surface-3 text-fw-muted'
                                  : 'bg-fw-primary text-fw-on-primary'
                              }`}
                            >
                              {unread}
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-fw-muted truncate">
                          {formatDmLastMessagePreview(conv.lastMessage)}
                        </p>
                      </div>
                    </button>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {tab === 'live' && (
          <div className="p-3 space-y-3">
            {activeStreams.length === 0 && activeSpaces.length === 0 && activeListeners.length === 0 ? (
              <div className="p-6 text-center text-xs text-fw-muted space-y-2">
                <p>No active streams or audio rooms right now.</p>
                <Link to="/live" className="inline-block text-fw-accent-text font-medium hover:underline">
                  Browse Live Directory →
                </Link>
              </div>
            ) : (
              <>
                {activeStreams.length > 0 && (
                  <div className="space-y-2">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-red-700 dark:text-red-400 flex items-center gap-1.5">
                      <Radio className="w-3.5 h-3.5 animate-pulse" />
                      <span>Live Streams ({activeStreams.length})</span>
                    </div>
                    {activeStreams.slice(0, 12).map((stream) => {
                      const hostPk = getStreamPrimaryPubkey(stream.activity)
                      const prof = profiles[hostPk]
                      const hostName = prof?.display_name || prof?.name || `${hostPk.slice(0, 10)}…`
                      const title = stream.activity.title || `${hostName}'s stream`
                      const naddr = encodeLiveNaddr(
                        stream.activity.hostPubkey,
                        stream.activity.dTag,
                        stream.activity.relayHints,
                      )
                      return (
                        <div
                          key={stream.aTagValue}
                          className="p-2.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant flex items-center justify-between gap-2"
                        >
                          <Link to={`/live/${naddr}`} className="flex items-center gap-2.5 min-w-0 flex-1 group">
                            <Avatar src={prof?.picture} pubkey={hostPk} name={hostName} size="sm" disableHoverPreview />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-fw-text group-hover:text-fw-accent-text truncate">
                                {title}
                              </div>
                              <div className="text-[11px] text-fw-muted truncate">
                                {hostName}
                                {stream.activity.currentParticipants
                                  ? ` · ${stream.activity.currentParticipants.toLocaleString()} watching`
                                  : ''}
                              </div>
                            </div>
                          </Link>
                          {stream.activity.streamingUrl && (
                            <button
                              type="button"
                              onClick={() =>
                                openMiniPlayer({
                                  aTag: stream.aTagValue,
                                  naddr,
                                  streamUrl: stream.activity.streamingUrl!,
                                  posterUrl: stream.activity.image,
                                  title,
                                  hostName,
                                  isLive: true,
                                })
                              }
                              title="Pop out mini stream player"
                              className="p-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-primary hover:text-fw-on-primary text-fw-text-secondary transition cursor-pointer shrink-0"
                            >
                              <PictureInPicture2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}

                {activeSpaces.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-violet-800 dark:text-violet-300 flex items-center gap-1.5">
                      <Mic className="w-3.5 h-3.5" />
                      <span>Spaces ({activeSpaces.length})</span>
                    </div>
                    {activeSpaces.map((space) => {
                      const title = space.title || 'Live Audio Space'
                      if (space.kind === 30311 && !space.serviceUrl) {
                        const naddr = encodeLiveNaddr(space.hostPubkey, space.dTag, space.relayHints)
                        return (
                          <Link
                            key={space.aTag}
                            to={`/live/${naddr}`}
                            className="px-3 py-2 rounded-xl bg-violet-500/10 hover:bg-violet-500/20 border border-violet-500/35 flex items-center justify-between gap-2 text-xs transition"
                          >
                            <span className="font-medium text-fw-text truncate">{title}</span>
                            <span className="text-[11px] text-violet-800 dark:text-violet-300 shrink-0">Open</span>
                          </Link>
                        )
                      }
                      return (
                        <a
                          key={space.aTag}
                          href={space.serviceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-2 rounded-xl bg-violet-500/10 hover:bg-violet-500/20 border border-violet-500/35 flex items-center justify-between gap-2 text-xs transition"
                        >
                          <span className="font-medium text-fw-text truncate">{title}</span>
                          <ExternalLink className="w-3.5 h-3.5 text-violet-800 dark:text-violet-300 shrink-0" />
                        </a>
                      )
                    })}
                  </div>
                )}

                {activeListeners.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
                      <Music className="w-3.5 h-3.5" />
                      <span>Listening ({activeListeners.length})</span>
                    </div>
                    {activeListeners.map(({ pubkey: listenerPk, entry }) => {
                      const prof = profiles[listenerPk]
                      const name = prof?.display_name || prof?.name || `${listenerPk.slice(0, 10)}…`
                      return entry.url ? (
                        <a
                          key={listenerPk}
                          href={entry.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-3 py-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/35 flex items-center justify-between gap-2 text-xs transition"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-fw-text truncate">{name}</div>
                            <div className="text-[11px] text-emerald-800 dark:text-emerald-300 truncate">{entry.content}</div>
                          </div>
                          <ExternalLink className="w-3.5 h-3.5 text-emerald-800 dark:text-emerald-300 shrink-0" />
                        </a>
                      ) : (
                        <Link
                          key={listenerPk}
                          to={`/p/${listenerPk}`}
                          className="px-3 py-2 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 border border-emerald-500/35 block text-xs transition"
                        >
                          <div className="font-semibold text-fw-text truncate">{name}</div>
                          <div className="text-[11px] text-emerald-800 dark:text-emerald-300 truncate">{entry.content}</div>
                        </Link>
                      )
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
