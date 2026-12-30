import { Suspense, lazy, useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react'
import {
  DRAFTS_UPDATED_EVENT,
  listSavedDrafts,
  listScheduledPosts,
  requeueScheduledPost,
  takeDueScheduledPosts,
} from '../lib/scheduledPosts'
import { containsNsecSecret } from '../lib/nostr/nsecGuard'
import { useComposerUiStore } from '../lib/store/useComposerUiStore'
import { Link, NavLink, matchPath, useLocation, useNavigate } from 'react-router-dom'
import {
  Smartphone,
  LogOut,
  LogIn,
  Cpu,
  Radio,
  ChevronDown,
  ChevronUp,
  Menu,
  MessageSquare,
  Music,
  PanelLeftClose,
  PanelLeftOpen,
  Play,
  Share,
  ShieldCheck,
  X,
  Gamepad2,
  CalendarClock,
} from 'lucide-react'
import {
  NavFeedIcon,
  NavListsIcon,
  NavLiveIcon,
  NavMessagesIcon,
  NavNotificationsIcon,
  NavProfileIcon,
  NavSearchIcon,
  NavSettingsIcon,
  type NavIconProps,
} from './NavIcons'
import {
  ANDROID_APP_URL,
  FIREWISP_RELAY,
} from '../lib/constants'
import { isIosDevice, pauseMediaInsideElement } from '../lib/mediaAudio'
import { useT } from '../lib/i18n'
import {
  classifyDmConversation,
  countUnreadMessages,
  groupDmConversations,
  loadChatMeta,
  loadChatPrefs,
} from '../lib/nostr/dmView'
import { FAVORITES_LIST_DTAG, makeListFeedKey } from '../lib/nostr/followSets'
import { Sparkles, Users, Heart, TrendingUp, Globe, Network, type LucideIcon } from 'lucide-react'
import { filterActiveLiveStreams } from '../lib/nostr/nip53'
import { isUserStatusActive } from '../lib/nostr/nip38'
import { resolveProfileHexPubkey } from '../lib/nostr/profileView'
import { isTopLevelNote, evaluateNoteSpam } from '../lib/nostr/spamFilter'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useListsStore } from '../lib/store/useListsStore'
import { useLiveStore } from '../lib/store/useLiveStore'
import { useMarmotStore } from '../lib/store/useMarmotStore'
import { parseZapReceiptInfo, useNostrStore, type FeedTab } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { STATUS_SUB_MAX_AUTHORS, useStatusStore } from '../lib/store/useStatusStore'
import { useThreadPaneStore } from '../lib/store/useThreadPaneStore'
import { Avatar } from './Avatar'
import { AccountSwitcher } from './AccountSwitcher'
import { EmoteContextMenu } from './emotes/EmoteContextMenu'
import { BlockClock } from './BlockClock'
import { LiveNowRow } from './LiveNowRow'
import { QuickSearchBar } from './QuickSearchBar'
import { SquarePen } from 'lucide-react'
import { ProfileHoverCard } from './ProfileHoverCard'
import { getUnhealthyRelays, useRelayHealthVersion } from './settings/RelayHealthBadge'
import { StreamTopZappersCard } from './StreamTopZappersCard'
import { Pane3WidgetStack } from './pane3/Pane3WidgetStack'
import { ThemeBrandLogo } from './ThemeBrandLogo'
import { prefetchWorkspaceRoute } from '../lib/routePreload'
import {
  getSavedFeedScrollPosition,
  getShellMaxWidthClass,
  getWorkspaceFadeKey,
  recordFeedScrollPosition,
} from '../lib/workspaceTransition'

const AuthModal = lazy(() => import('./AuthModal').then((m) => ({ default: m.AuthModal })))
const FloatingStreamPlayer = lazy(() =>
  import('./FloatingStreamPlayer').then((m) => ({ default: m.FloatingStreamPlayer })),
)
const ProfileSidebar = lazy(() =>
  import('./ProfileSidebar').then((m) => ({ default: m.ProfileSidebar })),
)
const SidebarAudioDeck = lazy(() =>
  import('./SidebarAudioDeck').then((m) => ({ default: m.SidebarAudioDeck })),
)
const ThreadView = lazy(() =>
  import('../pages/ThreadPage').then((m) => ({ default: m.ThreadView })),
)

export function Layout({ children }: { children: ReactNode }) {
  const t = useT()
  const location = useLocation()
  const navigate = useNavigate()
  const isMiniRoute = location.pathname === '/mini' || location.pathname.startsWith('/mini/')
  const isFeedPage = location.pathname === '/'
  const paneThreadEventId = useThreadPaneStore((s) => s.selectedEventId)
  const paneThreadExpanded = useThreadPaneStore((s) => s.expanded)
  const paneThreadHintRelays = useThreadPaneStore((s) => s.hintRelays)
  const paneThreadHintAuthors = useThreadPaneStore((s) => s.hintAuthors)
  const toggleExpandThreadPane = useThreadPaneStore((s) => s.toggleExpandThreadPane)
  const setExpandedThreadPane = useThreadPaneStore((s) => s.setExpandedThreadPane)
  const closeThreadPane = useThreadPaneStore((s) => s.closeThreadPane)

  useEffect(() => {
    if (!isFeedPage && paneThreadEventId) {
      closeThreadPane()
    }
  }, [isFeedPage, paneThreadEventId, closeThreadPane])

  // Auto-revert Pane 3 back to widgets when clicking outside Pane 2/Pane 3 (e.g. left rail nav)
  // Never yank Pane 3 shut on pointerdown inside Pane 2 (<main>), or clicks on note smileys/buttons shift & drop!
  useEffect(() => {
    if (!isFeedPage || !paneThreadEventId || typeof document === 'undefined') return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (!target || typeof target.closest !== 'function') return
      if (
        target.closest(
          '[data-testid="right-pane-3"], main, [role="dialog"], [role="menu"], [role="listbox"], #consensus-clock',
        )
      ) {
        return
      }
      closeThreadPane()
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [isFeedPage, paneThreadEventId, closeThreadPane])

  useEffect(() => {
    if (!isFeedPage || !paneThreadEventId || typeof window === 'undefined') return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        const tag = (e.target as HTMLElement | null)?.tagName
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
        if (paneThreadExpanded) {
          setExpandedThreadPane(false)
        } else {
          closeThreadPane()
        }
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isFeedPage, paneThreadEventId, paneThreadExpanded, setExpandedThreadPane, closeThreadPane])
  const newPostOpen = useComposerUiStore((st) => st.newPostOpen)
  const draftText = useComposerUiStore((st) => st.draftText)
  const draftPubkey = useComposerUiStore((st) => st.draftPubkey)
  const toggleNewPost = useComposerUiStore((st) => st.toggleNewPost)
  const handleToggleNewPost = () => {
    const opening = !newPostOpen
    toggleNewPost()
    if (opening && typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }
  const isTheaterMode = location.pathname.startsWith('/live/')
  const profileRouteMatch = matchPath('/p/:pubkey', location.pathname)
  const sidebarProfilePubkey = useMemo(
    () =>
      profileRouteMatch?.params.pubkey
        ? resolveProfileHexPubkey(profileRouteMatch.params.pubkey)
        : '',
    [profileRouteMatch?.params.pubkey],
  )
  const pubkey = useAuthStore((s) => s.pubkey)

  // Scheduled posts runner (local queue): every 30 s publish any due post owned by the active pubkey.
  useEffect(() => {
    if (!pubkey) return
    const ownerPk = pubkey.toLowerCase()
    const sweep = () => {
      const auth = useAuthStore.getState()
      if (!auth.pubkey || auth.pubkey.toLowerCase() !== ownerPk || !auth.signer?.canSign) return
      const due = takeDueScheduledPosts(ownerPk)
      if (due.length === 0) return
      for (const post of due) {
        if (containsNsecSecret(post.text)) continue
        void useNostrStore
          .getState()
          .publishNote({ kind: 1, content: post.text })
          .then(() => {
            useNostrStore.getState().setToast('Published scheduled post')
          })
          .catch(() => {
            requeueScheduledPost(post)
          })
      }
    }
    sweep()
    const timer = setInterval(sweep, 30_000)
    return () => clearInterval(timer)
  }, [pubkey])
  const method = useAuthStore((s) => s.method)
  const bunkerStatus = useAuthStore((s) => s.bunkerStatus)
  const bunkerLastPingAt = useAuthStore((s) => s.bunkerLastPingAt)
  const bunkerError = useAuthStore((s) => s.bunkerError)
  const pingBunker = useAuthStore((s) => s.pingBunker)
  const reconnectBunker = useAuthStore((s) => s.reconnectBunker)
  const ensureBunkerConnected = useAuthStore((s) => s.ensureBunkerConnected)
  const accounts = useAuthStore((s) => s.accounts)
  const authModalOpen = useAuthStore((s) => s.authModalOpen)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const softLogout = useAuthStore((s) => s.softLogout)
  const profile = useNostrStore((s) => (pubkey ? s.profiles[pubkey] : undefined))
  const relayStatuses = useNostrStore((s) => s.relayStatuses)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const inlineMediaPlayback = useSettingsStore((s) => s.inlineMediaPlayback)
  const setInlineMediaPlayback = useSettingsStore((s) => s.setInlineMediaPlayback)
  const showLiveZaps = useSettingsStore((s) => s.showLiveZaps)
  const showTopZappers = useSettingsStore((s) => s.showTopZappers)
  const showLiveNowBar = useSettingsStore((s) => s.showLiveNowBar)
  const liveBarPlacement = useSettingsStore((s) => s.liveBarPlacement)
  const feedViewMode = useSettingsStore((s) => s.feedViewMode)
  const themeLayoutMode = useSettingsStore((s) => s.themeLayoutMode)
  const isGalleryWideMode =
    location.pathname === '/' && (feedViewMode === 'grid' || feedViewMode === 'masonry')
  const isChatRoute =
    location.pathname === '/chat' ||
    location.pathname.startsWith('/chat/') ||
    location.pathname === '/messages' ||
    location.pathname.startsWith('/messages/')
  const isSettingsRoute =
    location.pathname === '/settings' || location.pathname.startsWith('/settings/')
  const isArcadeRoute =
    location.pathname === '/arcade' || location.pathname.startsWith('/arcade/')
  const isThreadRoute =
    location.pathname === '/e' || location.pathname.startsWith('/e/')
  const isStudioRoute = isChatRoute || isSettingsRoute
  const [chatRailCollapsed, setChatRailCollapsed] = useState<boolean>(() => {
    if (typeof localStorage === 'undefined') return false
    try {
      return localStorage.getItem('firewisp_chat_rail_collapsed_v1') === '1'
    } catch {
      return false
    }
  })
  const toggleChatRailCollapsed = () => {
    setChatRailCollapsed((prev) => {
      const next = !prev
      try {
        localStorage.setItem('firewisp_chat_rail_collapsed_v1', next ? '1' : '0')
      } catch {
        // ignore
      }
      return next
    })
  }
  // Settings keeps the full 240px labeled app rail so rail width/labels never shrink on Feed ↔ Settings
  const isSlimRail = isChatRoute && chatRailCollapsed
  const hideRightSidebar =
    isTheaterMode ||
    isGalleryWideMode ||
    isStudioRoute ||
    isThreadRoute ||
    themeLayoutMode === 'single-column'
  const showBlockClock = useSettingsStore((s) => s.showBlockClock)
  const showGlobalAudio = useSettingsStore((s) => s.showGlobalAudio)
  const hideRepliesInExplore = useSettingsStore((s) => s.hideRepliesInExplore)
  const spamFilterEnabled = useSettingsStore((s) => s.spamFilterEnabled)
  const follows = useNostrStore((s) => s.follows)
  const dms = useNostrStore((s) => s.dms)
  const firemails = useNostrStore((s) => s.firemails)
  const lists = useListsStore((s) => s.lists)
  const myStatusRecord = useStatusStore((s) =>
    pubkey ? s.statuses[pubkey.toLowerCase()] : undefined,
  )
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const mutedHashtags = useSettingsStore((s) => s.mutedHashtags)
  const mutedWords = useSettingsStore((s) => s.mutedWords)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const privateMutedHashtags = useSettingsStore((s) => s.privateMutedHashtags)
  const privateMutedWords = useSettingsStore((s) => s.privateMutedWords)
  const activeFeedTab = useNostrStore((s) => s.activeFeedTab)
  const setActiveFeedTab = useNostrStore((s) => s.setActiveFeedTab)
  const showRepliesInFollows = useNostrStore((s) => s.showRepliesInFollows)
  const setShowRepliesInFollows = useNostrStore((s) => s.setShowRepliesInFollows)
  const pendingFeedIds = useNostrStore((s) => s.pendingFeedIds[s.activeFeedTab])
  const flushPendingFeed = useNostrStore((s) => s.flushPendingFeed)
  const notificationIds = useNostrStore((s) => s.notificationIds)
  const notificationsLastSeenAt = useNostrStore((s) => s.notificationsLastSeenAt)
  const readNotificationIds = useNostrStore((s) => s.readNotificationIds)
  const events = useNostrStore((s) => s.events)
  const deletedByAuthor = useNostrStore((s) => s.deletedByAuthor)
  const isEventMuted = useNostrStore((s) => s.isEventMuted)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)

  const pendingFeedCount = useMemo(() => {
    if (!pendingFeedIds || pendingFeedIds.length === 0) return 0
    const seen = new Set<string>()
    let count = 0
    for (const id of pendingFeedIds) {
      const ev = events[id]
      if (!ev || isEventDeleted(ev) || isEventMuted(ev)) continue
      let targetEv = ev
      if (ev.kind === 6) {
        const targetId = ev.tags.find((t) => t[0] === 'e' && t[1])?.[1]
        const inner = targetId ? events[targetId] : undefined
        if (!inner || isEventDeleted(inner) || isEventMuted(inner)) continue
        targetEv = inner
      }
      if (seen.has(targetEv.id)) continue
      if (
        (activeFeedTab === 'following' ||
          activeFeedTab === 'foryou' ||
          activeFeedTab === 'extended' ||
          activeFeedTab === 'firewisp') &&
        !showRepliesInFollows &&
        targetEv.kind === 1 &&
        !isTopLevelNote(targetEv)
      ) {
        continue
      }
      if (
        (activeFeedTab === 'global' || activeFeedTab === 'trending') &&
        hideRepliesInExplore &&
        targetEv.kind === 1 &&
        !isTopLevelNote(targetEv)
      ) {
        continue
      }
      seen.add(targetEv.id)
      count++
    }
    return count
  }, [
    pendingFeedIds,
    activeFeedTab,
    showRepliesInFollows,
    hideRepliesInExplore,
    events,
    deletedByAuthor,
    isEventDeleted,
    isEventMuted,
    mutedPubkeys,
    mutedHashtags,
    mutedWords,
    privateMutedPubkeys,
    privateMutedHashtags,
    privateMutedWords,
  ])

  const powBusyMessage = useNostrStore((s) => s.powBusyMessage)
  const toastMessage = useNostrStore((s) => s.toastMessage)
  const setToast = useNostrStore((s) => s.setToast)
  const hasMiniPlayer = useLiveStore((s) => s.miniPlayers.length > 0)
  const liveVideoSize = useLiveStore((s) => s.liveVideoSize)
  const collapseLeftForLive = isTheaterMode && liveVideoSize === 'xl'
  const liveShellMaxWidth = isStudioRoute
    ? 'max-w-none'
    : !isTheaterMode
      ? (isFeedPage && !hideRightSidebar) || isThreadRoute
        ? 'max-w-[1560px]'
        : 'max-w-[1440px]'
      : liveVideoSize === 's'
        ? 'max-w-[1680px]'
        : 'max-w-none'
  const liveShellStyle =
    isTheaterMode && liveVideoSize === 'm'
      ? { maxWidth: 'clamp(1680px, calc(756px + 55vw), 2180px)' }
      : undefined
  // Unified 1560px centered frame for non-theater routes (theater keeps its own widths)
  const shellMaxWidth = getShellMaxWidthClass({
    isTheaterMode,
    theaterShellMaxWidth: liveShellMaxWidth,
  })
  const liveStreams = useLiveStore((s) => s.liveStreams)
  const hasComposerDraft = Boolean(draftText.trim() && draftPubkey === (pubkey ?? null))
  const liveCount = useMemo(
    () => filterActiveLiveStreams(liveStreams, [...mutedPubkeys, ...privateMutedPubkeys]).length,
    [liveStreams, mutedPubkeys, privateMutedPubkeys],
  )

  const followSet = useMemo(() => new Set(follows.map((f) => f.toLowerCase())), [follows])

  const unreadNotificationCount = useMemo(() => {
    if (!pubkey || notificationsLastSeenAt <= 0) {
      return 0
    }
    const allMutedPks =
      privateMutedPubkeys.length > 0 ? [...mutedPubkeys, ...privateMutedPubkeys] : mutedPubkeys
    let count = 0
    for (const id of notificationIds) {
      const ev = events[id]
      if (!ev) continue
      if (ev.created_at <= notificationsLastSeenAt) break
      if (readNotificationIds[id]) continue
      if (isEventDeleted(ev) || isEventMuted(ev)) continue
      if (ev.kind === 9735) {
        const actorPk = parseZapReceiptInfo(
          ev,
          pubkey ? { expectedRecipientPubkey: pubkey } : undefined,
        ).senderPubkey.toLowerCase()
        if (allMutedPks.includes(actorPk)) continue
      } else if (
        spamFilterEnabled &&
        (ev.kind === 1 || ev.kind === 1111) &&
        evaluateNoteSpam(ev, { myPubkey: pubkey, follows: followSet }).isSpam
      ) {
        continue
      }
      count++
    }
    return count
  }, [
    pubkey,
    notificationIds,
    notificationsLastSeenAt,
    readNotificationIds,
    events,
    deletedByAuthor,
    isEventDeleted,
    isEventMuted,
    mutedPubkeys,
    mutedHashtags,
    mutedWords,
    privateMutedPubkeys,
    privateMutedHashtags,
    privateMutedWords,
    spamFilterEnabled,
    followSet,
  ])

  // Clicking Feed flushes any queued new posts and smooth-scrolls to top when already on Feed
  const scrollTopIfCurrent = (e: MouseEvent, to: string) => {
    if (to === '/' && pendingFeedCount > 0) {
      flushPendingFeed(activeFeedTab)
    }
    if (location.pathname === to) {
      if (!location.search && !location.hash) {
        e.preventDefault()
      }
      window.scrollTo({ top: 0, behavior: 'smooth' })
    }
  }

  // T6: remember Feed window scroll while on Feed (layout effect flags route change BEFORE
  // browser clamps scroll on Chat mount, so post-commit scroll events never overwrite it)
  const isFeedPageRef = useRef(isFeedPage)
  const lastPathnameRef = useRef(location.pathname)
  const mainRef = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const prevPathname = lastPathnameRef.current
    lastPathnameRef.current = location.pathname
    isFeedPageRef.current = isFeedPage
    if (location.pathname !== '/' || prevPathname === '/') return

    const savedY = getSavedFeedScrollPosition()
    if (savedY <= 0) return

    // Feed hydrates cached posts asynchronously right after commit, so initial document
    // height may still be 1 viewport here — retry over a few frames until scrollHeight fits.
    let rafId = 0
    let frames = 0
    const applyRestore = () => {
      const maxScroll = Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
      if (maxScroll >= savedY || frames >= 15) {
        window.scrollTo({ top: Math.min(savedY, maxScroll), left: 0, behavior: 'instant' })
        return
      }
      frames += 1
      rafId = requestAnimationFrame(applyRestore)
    }
    applyRestore()
    return () => cancelAnimationFrame(rafId)
  }, [location.pathname, isFeedPage])

  useEffect(() => {
    if (!isFeedPage) return
    recordFeedScrollPosition(window.scrollY)
    const onScroll = () => {
      if (isFeedPageRef.current) recordFeedScrollPosition(window.scrollY)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [isFeedPage])

  useEffect(() => {
    if (typeof document === 'undefined') return
    document.title =
      unreadNotificationCount > 0
        ? `(${unreadNotificationCount > 99 ? '99+' : unreadNotificationCount}) Fire Wisp`
        : 'Fire Wisp — Privacy-Focused Nostr Web Client'
  }, [unreadNotificationCount])

  useEffect(() => {
    if (typeof document === 'undefined') return
    const syncVisibility = () => {
      document.documentElement.classList.toggle('fw-tab-hidden', document.hidden)
    }
    syncVisibility()
    document.addEventListener('visibilitychange', syncVisibility)
    return () => {
      document.removeEventListener('visibilitychange', syncVisibility)
      document.documentElement.classList.remove('fw-tab-hidden')
    }
  }, [])

  useEffect(() => {
    if (typeof window === 'undefined') return
    const onAccountChanged = () => {
      const auth = useAuthStore.getState()
      if (auth.method !== 'nip07' || !auth.pubkey) return
      void window.nostr
        ?.getPublicKey()
        .then((nextPk) => {
          if (nextPk && nextPk.toLowerCase() !== auth.pubkey?.toLowerCase()) {
            useNostrStore
              .getState()
              .setToast(
                'Extension switched accounts. Use Switch Account or Sign In to update Fire Wisp.',
              )
          }
        })
        .catch(() => {})
    }
    window.addEventListener('nostr:accountChanged', onAccountChanged)
    return () => window.removeEventListener('nostr:accountChanged', onAccountChanged)
  }, [])
  const [relaysExpanded, setRelaysExpanded] = useState(false)
  const [feedsTreeOpen, setFeedsTreeOpen] = useState<boolean>(() => {
    try {
      return localStorage.getItem('firewisp_feeds_tree_open_v1') !== '0'
    } catch {
      return true
    }
  })
 useEffect(() => {
    if (!relaysExpanded || typeof window === 'undefined') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setRelaysExpanded(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [relaysExpanded])
  const [iosInstallOpen, setIosInstallOpen] = useState(false)
  const [statusNowSec, setStatusNowSec] = useState(() => Math.floor(Date.now() / 1000))

  const favoriteMembers = lists[FAVORITES_LIST_DTAG]?.members ?? []
  const statusTargetsKey = useMemo(
    () =>
      `${favoriteMembers.join(',')}|${follows.length}|${follows.slice(0, STATUS_SUB_MAX_AUTHORS).join(',')}`,
    [favoriteMembers, follows],
  )

  useEffect(() => {
    if (!pubkey) return
    return useStatusStore
      .getState()
      .subscribeStatuses(pubkey, [...favoriteMembers, ...follows])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pubkey, statusTargetsKey])

  const hasExpiringOwnStatus = Boolean(myStatusRecord?.music?.expiration)
  useEffect(() => {
    if (!hasExpiringOwnStatus) return
    setStatusNowSec(Math.floor(Date.now() / 1000))
    const timer = setInterval(() => setStatusNowSec(Math.floor(Date.now() / 1000)), 30_000)
    return () => clearInterval(timer)
  }, [hasExpiringOwnStatus])

  const activeMyMusic = isUserStatusActive(myStatusRecord?.music, statusNowSec)
    ? myStatusRecord?.music
    : undefined

  useEffect(() => {
    if (method !== 'bunker' || typeof window === 'undefined' || typeof document === 'undefined') {
      return
    }
    const maybeHeal = () => {
      if (document.hidden) return
      if (
        bunkerStatus === 'disconnected' ||
        !bunkerLastPingAt ||
        Date.now() - bunkerLastPingAt > 15_000
      ) {
        void ensureBunkerConnected()
      }
    }
    document.addEventListener('visibilitychange', maybeHeal)
    window.addEventListener('online', maybeHeal)
    return () => {
      document.removeEventListener('visibilitychange', maybeHeal)
      window.removeEventListener('online', maybeHeal)
    }
  }, [method, bunkerStatus, bunkerLastPingAt, ensureBunkerConnected])
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false)
  const mobileMoreBtnRef = useRef<HTMLButtonElement | null>(null)
  const closeMobileMore = (restoreFocus = false) => {
    setMobileMoreOpen(false)
    if (restoreFocus && typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => mobileMoreBtnRef.current?.focus())
    }
  }
  useEffect(() => {
    if (!mobileMoreOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setMobileMoreOpen(false)
        requestAnimationFrame(() => mobileMoreBtnRef.current?.focus())
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [mobileMoreOpen])
  const isIos = useMemo(() => isIosDevice(), [])
  const isStandalonePwa = useMemo(() => {
    if (typeof window === 'undefined') return false
    return Boolean(
      window.matchMedia?.('(display-mode: standalone)').matches ||
        (navigator as unknown as { standalone?: boolean }).standalone === true,
    )
  }, [])
  const [screenGoldSats, setScreenGoldSats] = useState(0)
  const screenGoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Pulse the gold perimeter frame around the main Fire Wisp screen when a live zap > 100 sats arrives
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onBigZap = (ev: Event) => {
      const detail = (ev as CustomEvent<{ sats?: number }>).detail
      const sats = typeof detail?.sats === 'number' ? detail.sats : 0
      if (sats <= 100) return
      setScreenGoldSats(sats)
      if (screenGoldTimerRef.current) clearTimeout(screenGoldTimerRef.current)
      screenGoldTimerRef.current = setTimeout(() => {
        screenGoldTimerRef.current = null
        setScreenGoldSats(0)
      }, 3200)
    }
    window.addEventListener('fw-big-zap', onBigZap)
    return () => {
      window.removeEventListener('fw-big-zap', onBigZap)
      if (screenGoldTimerRef.current) clearTimeout(screenGoldTimerRef.current)
    }
  }, [])
  const [isDesktopMd, setIsDesktopMd] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 768px)').matches
      : true,
  )
  const [isDesktopLg, setIsDesktopLg] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : true,
  )

  useEffect(() => {
    if (isFeedPage && paneThreadEventId && paneThreadExpanded && isDesktopLg && !hideRightSidebar) {
      pauseMediaInsideElement(mainRef.current)
    }
  }, [isFeedPage, paneThreadEventId, paneThreadExpanded, isDesktopLg, hideRightSidebar])

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
    const mqMd = window.matchMedia('(min-width: 768px)')
    const mqLg = window.matchMedia('(min-width: 1024px)')
    const onChangeMd = (e: MediaQueryListEvent) => setIsDesktopMd(e.matches)
    const onChangeLg = (e: MediaQueryListEvent) => setIsDesktopLg(e.matches)
    setIsDesktopMd(mqMd.matches)
    setIsDesktopLg(mqLg.matches)
    mqMd.addEventListener('change', onChangeMd)
    mqLg.addEventListener('change', onChangeLg)
    return () => {
      mqMd.removeEventListener('change', onChangeMd)
      mqLg.removeEventListener('change', onChangeLg)
    }
  }, [])

  const [chatMetaTick, setChatMetaTick] = useState(0)
  useEffect(() => {
    if (typeof window === 'undefined') return
    const onChatMeta = () => setChatMetaTick((n) => n + 1)
    window.addEventListener('fw-chat-meta-updated', onChatMeta)
    window.addEventListener('fw-firemail-meta-updated', onChatMeta)
    return () => {
      window.removeEventListener('fw-chat-meta-updated', onChatMeta)
      window.removeEventListener('fw-firemail-meta-updated', onChatMeta)
    }
  }, [])

  const marmotMessagesByPeer = useMarmotStore((s) => s.messagesByPeer)
  const unreadDmCount = useMemo(() => {
    if (!pubkey) return 0
    void chatMetaTick
    const myPk = pubkey.toLowerCase()
    const muted = new Set([...mutedPubkeys, ...privateMutedPubkeys].map((p) => p.toLowerCase()))
    const favSet = new Set(favoriteMembers.map((p) => p.toLowerCase()))
    const meta = loadChatMeta(pubkey)
    const prefs = loadChatPrefs(pubkey)
    const acceptedSet = new Set(meta.acceptedPeers.map((p) => p.toLowerCase()))
    const mutedThreads = new Set(prefs.mutedThreads)
    const convs = groupDmConversations(dms, muted, meta.hiddenBeforeByPeer)
    let total = 0
    for (const c of convs) {
      if (mutedThreads.has(c.peerPubkey)) continue
      const bucket = classifyDmConversation({
        conv: c,
        myPubkey: pubkey,
        favoritesSet: favSet,
        followsSet: followSet,
        acceptedPeers: acceptedSet,
        wotEntries: {},
        wotMinVouches: 2,
      })
      if (bucket !== 'inbox') continue
      total += countUnreadMessages(c, pubkey, meta.lastReadByPeer[c.peerPubkey] ?? 0)
    }
    for (const [rawPeer, list] of Object.entries(marmotMessagesByPeer)) {
      const peerPk = rawPeer.toLowerCase()
      if (muted.has(peerPk) || mutedThreads.has(peerPk)) continue
      const lastRead = meta.lastReadByPeer[peerPk] ?? 0
      for (const m of list) {
        if (m.senderPubkey.toLowerCase() !== myPk && m.createdAt > lastRead) {
          total += 1
        }
      }
    }
    return total
  }, [pubkey, dms, marmotMessagesByPeer, mutedPubkeys, privateMutedPubkeys, favoriteMembers, followSet, chatMetaTick])

  const unreadFiremailCount = useMemo(() => {
    if (!pubkey || firemails.length === 0) return 0
    void chatMetaTick
    const myPk = pubkey.toLowerCase()
    const muted = new Set([...mutedPubkeys, ...privateMutedPubkeys].map((p) => p.toLowerCase()))
    let readIds = new Set<string>()
    let archivedIds = new Set<string>()
    let deletedIds = new Set<string>()
    try {
      const raw =
        typeof localStorage !== 'undefined'
          ? localStorage.getItem(`fw_firemail_meta_v1:${myPk}`)
          : null
      if (raw) {
        const parsed = JSON.parse(raw) as {
          readIds?: string[]
          archivedIds?: string[]
          deletedIds?: string[]
        }
        if (Array.isArray(parsed.readIds)) readIds = new Set(parsed.readIds)
        if (Array.isArray(parsed.archivedIds)) archivedIds = new Set(parsed.archivedIds)
        if (Array.isArray(parsed.deletedIds)) deletedIds = new Set(parsed.deletedIds)
      }
    } catch {
      // ignore storage errors
    }
    let count = 0
    for (const mail of firemails) {
      if (mail.senderPubkey.toLowerCase() === myPk) continue
      if (muted.has(mail.senderPubkey.toLowerCase())) continue
      if (readIds.has(mail.id) || archivedIds.has(mail.id) || deletedIds.has(mail.id)) continue
      count += 1
    }
    return count
  }, [pubkey, firemails, mutedPubkeys, privateMutedPubkeys, chatMetaTick])

  const [draftsTick, setDraftsTick] = useState(0)
  useEffect(() => {
    const onDrafts = () => setDraftsTick((v) => v + 1)
    window.addEventListener(DRAFTS_UPDATED_EVENT, onDrafts)
    return () => window.removeEventListener(DRAFTS_UPDATED_EVENT, onDrafts)
  }, [])
  const draftsAndScheduledCount = useMemo(() => {
    if (!pubkey) return 0
    void draftsTick
    return listScheduledPosts(pubkey).length + listSavedDrafts(pubkey).length
  }, [pubkey, draftsTick])

  const connectedCount = Object.values(relayStatuses).filter((s) => s === 'connected').length
  const totalCount = Math.max(Object.keys(relayStatuses).length, 1)
  const firewispRelayUp = relayStatuses[FIREWISP_RELAY] === 'connected'
  const settingsRelays = useSettingsStore((s) => s.relays)
  const userDmRelays = useNostrStore((s) => s.userDmRelays)
  useRelayHealthVersion()
  const unhealthyConfiguredRelays = getUnhealthyRelays(
    [...settingsRelays.map((r) => r.url), ...userReadRelays, ...userDmRelays],
    relayStatuses,
  )
  const sortedRelayEntries = Object.entries(relayStatuses).sort((a, b) => {
    if (a[1] === 'connected' && b[1] !== 'connected') return -1
    if (b[1] === 'connected' && a[1] !== 'connected') return 1
    return a[0].localeCompare(b[0])
  })

  const navItems: Array<{
    to: string
    label: string
    icon: (props: NavIconProps) => ReactNode
    end?: boolean
    badge?: string | number
    badgeTone?: 'red' | 'green' | 'orange'
    secondaryBadge?: string | number
    secondaryBadgeTitle?: string
  }> = [
    ...(pubkey
      ? [
          {
            to: '/notifications',
            label: t('nav.notifications'),
            icon: NavNotificationsIcon,
            end: true,
            badge:
              unreadNotificationCount > 0
                ? unreadNotificationCount > 99
                  ? '99+'
                  : unreadNotificationCount
                : undefined,
            badgeTone: 'orange' as const,
          },
          {
            to: '/chat',
            label: 'Chat',
            icon: NavMessagesIcon,
            badge:
              unreadDmCount + unreadFiremailCount > 0
                ? unreadDmCount + unreadFiremailCount > 99
                  ? '99+'
                  : unreadDmCount + unreadFiremailCount
                : undefined,
            badgeTone: 'orange' as const,
            secondaryBadgeTitle: `${unreadDmCount} messages · ${unreadFiremailCount} Firemail unread`,
          },
        ]
      : []),
    { to: '/search', label: t('nav.search'), icon: NavSearchIcon },
    {
      to: '/live',
      label: t('nav.live'),
      icon: NavLiveIcon,
      badge: liveCount > 0 ? liveCount : undefined,
      badgeTone: 'orange',
    },
    ...(pubkey ? [{ to: '/lists', label: t('nav.lists'), icon: NavListsIcon }] : []),
    ...(pubkey ? [{ to: `/p/${pubkey}`, label: t('nav.profile'), icon: NavProfileIcon }] : []),
    { to: '/settings', label: t('nav.settings'), icon: NavSettingsIcon },
  ]

  if (isMiniRoute) {
    return (
      <div data-fw-shell="" className="min-h-dvh bg-fw-surface-0 text-fw-text">
        {children}
        {toastMessage && !powBusyMessage && (
          <button
            onClick={() => setToast(null)}
            className="fixed bottom-4 right-4 z-50 px-3.5 py-2 rounded-xl bg-fw-surface-2 border border-fw-outline-variant shadow-xl text-xs text-fw-text hover:border-fw-primary cursor-pointer"
          >
            {toastMessage}
          </button>
        )}
        {hasMiniPlayer && (
          <Suspense fallback={null}>
            <FloatingStreamPlayer />
          </Suspense>
        )}
        {authModalOpen && (
          <Suspense fallback={null}>
            <AuthModal />
          </Suspense>
        )}
        <EmoteContextMenu />
      </div>
    )
  }

  return (
    <div data-fw-shell="" className="min-h-dvh bg-fw-surface-0 text-fw-text flex justify-center">
      <div
        className={`w-full ${shellMaxWidth} flex min-h-dvh transition-[max-width] duration-200 ease-out`}
        style={liveShellStyle}
      >
        {/* Left Sidebar (inside unified centered shell so rail and content stay flush & centered on every route) */}
        <aside
          data-testid={isSlimRail ? 'chat-slim-app-rail' : 'desktop-app-sidebar'}
          className={`${
            collapseLeftForLive ? 'hidden' : 'hidden md:flex'
          } flex-col shrink-0 border-r border-fw-outline-variant bg-fw-surface-0 sticky top-0 h-dvh overflow-y-auto fw-no-scrollbar transition-[width,padding] duration-200 ease-out ${
            isSlimRail
              ? 'w-[58px] items-center justify-between px-0 py-3.5'
              : 'w-60 px-3 py-4 gap-3.5'
          }`}
        >
          <div className={isSlimRail ? 'flex flex-col items-center gap-1.5 w-full' : 'w-full'}>
            {isSlimRail ? (
              <div className="flex flex-col items-center gap-1.5 mb-2 shrink-0 w-full">
                {isChatRoute && (
                  <button
                    type="button"
                    data-testid="toggle-chat-rail-btn"
                    onClick={toggleChatRailCollapsed}
                    title="Expand sidebar with text"
                    aria-label="Expand sidebar with text"
                    className="w-8 h-7 flex items-center justify-center text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 transition cursor-pointer"
                  >
                    <PanelLeftOpen className="w-4 h-4" />
                  </button>
                )}
              </div>
            ) : (
              <div className="fw-flame-box mb-3 group">
                <div className="fw-flame-box-inner flex items-center justify-between gap-2.5 px-3 py-2.5">
                  <Link
                    to="/"
                    onClick={(e) => scrollTopIfCurrent(e, '/')}
                    aria-label="Fire Wisp Home"
                    title="Fire Wisp Home"
                    className="shrink-0"
                  >
                    <img
                      src="/firewisp-sprite.png"
                      alt=""
                      className="w-11 h-11 object-contain select-none"
                      aria-hidden="true"
                    />
                  </Link>
                  <div className="min-w-0 flex-1">
                    <Link
                      to="/"
                      data-fw-brand=""
                      aria-label="Fire Wisp Home"
                      onClick={(e) => scrollTopIfCurrent(e, '/')}
                      className="inline-flex items-baseline gap-1 font-extrabold text-[22px] leading-none tracking-[-0.03em] text-fw-text group-hover:text-fw-accent-text transition select-none"
                    >
                      <span>
                        <span className="inline-block origin-bottom -rotate-[7deg] mr-[0.5px]">F</span>ire
                      </span>
                      <span>Wisp</span>
                    </Link>
                    <BlockClock enabled={showBlockClock} />
                  </div>
                  {isChatRoute && (
                    <button
                      type="button"
                      data-testid="toggle-chat-rail-btn"
                      onClick={toggleChatRailCollapsed}
                      title="Collapse sidebar to icons"
                      aria-label="Collapse sidebar to icons"
                      className="relative z-[6] p-1 text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 transition cursor-pointer shrink-0"
                    >
                      <PanelLeftClose className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            )}

            {!isSlimRail && pubkey && activeMyMusic && (
              <div className="mb-3">
                <div className="px-2.5 py-1.5 bg-fw-surface-1/85 text-[11px]">
                  <div className="flex items-center gap-1.5 min-w-0 overflow-hidden text-fw-accent-text">
                    <Music className="w-3 h-3 shrink-0" />
                    <div className="min-w-0 flex-1 overflow-hidden">
                      {activeMyMusic.url ? (
                        <a
                          href={activeMyMusic.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`hover:underline ${
                            activeMyMusic.content.length > 24
                              ? 'fw-status-marquee'
                              : 'truncate block'
                          }`}
                        >
                          {activeMyMusic.content}
                        </a>
                      ) : (
                        <span
                          className={
                            activeMyMusic.content.length > 24
                              ? 'fw-status-marquee'
                              : 'truncate block'
                          }
                        >
                          {activeMyMusic.content}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            <nav
              data-fw-nav=""
              className={isSlimRail ? 'flex flex-col items-center gap-1 w-full' : 'space-y-0.5'}
            >
                            {/* Feeds group: parent expands indented feed tree (colorful icons + accent active box) */}
              <div className="space-y-0.5">
                <div
                  className={`flex items-center justify-between gap-1 rounded-lg transition-colors ${
                    location.pathname === '/' ? 'bg-fw-primary/5 text-fw-accent-text' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      const next = !feedsTreeOpen
                      setFeedsTreeOpen(next)
                      try {
                        localStorage.setItem('firewisp_feeds_tree_open_v1', next ? '1' : '0')
                      } catch {
                        // ignore storage errors
                      }
                      if (location.pathname !== '/') navigate('/')
                    }}
                    aria-expanded={feedsTreeOpen}
                    data-testid="nav-feeds-group-btn"
                    className={`flex-1 flex items-center justify-between gap-3 px-3 py-2 text-sm font-medium text-left rounded-lg cursor-pointer ${
                      location.pathname === '/' ? 'text-fw-accent-text font-semibold' : 'text-fw-text-secondary hover:text-fw-text'
                    }`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <NavFeedIcon className="w-4 h-4 shrink-0" />
                      <span className="truncate">{t('nav.feeds')}</span>
                    </span>
                    {feedsTreeOpen ? (
                      <ChevronUp className="w-3.5 h-3.5 text-fw-muted shrink-0" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-fw-muted shrink-0" />
                    )}
                  </button>
                </div>

                {feedsTreeOpen && (
                  <div className="ml-4 pl-3 border-l border-fw-outline-variant/70 space-y-0.5">
                    {(
                      [
                        { feedTab: 'foryou', label: 'For You', Icon: Sparkles, color: 'text-amber-600 dark:text-amber-400' },
                        {
                          feedTab: makeListFeedKey(FAVORITES_LIST_DTAG),
                          label: 'Favorites',
                          Icon: Heart,
                          color: 'text-rose-600 dark:text-rose-400',
                        },
                        { feedTab: 'following', label: 'Follows', Icon: Users, color: 'text-sky-600 dark:text-sky-400' },
                        {
                          feedTab: 'conversations',
                          label: 'Conversations',
                          Icon: MessageSquare,
                          color: 'text-teal-600 dark:text-teal-400',
                        },
                        { feedTab: 'trending', label: 'Trending', Icon: TrendingUp, color: 'text-orange-600 dark:text-orange-400' },
                        { feedTab: 'extended', label: 'Extended', Icon: Network, color: 'text-indigo-600 dark:text-indigo-400' },
                        { feedTab: 'global', label: 'Explore', Icon: Globe, color: 'text-cyan-600 dark:text-cyan-400' },
                      ] as Array<{ feedTab: FeedTab; label: string; Icon: LucideIcon; color: string }>
                    ).map(({ feedTab, label, Icon, color }) => {
                      const active = location.pathname === '/' && activeFeedTab === feedTab
                      return (
                        <button
                          key={feedTab}
                          type="button"
                          aria-current={active ? 'page' : undefined}
                          onClick={() => {
                            setActiveFeedTab(feedTab)
                            if (location.pathname !== '/') navigate('/')
                            window.scrollTo({ top: 0, behavior: 'auto' })
                          }}
                          className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-left transition-colors cursor-pointer ${
                            active
                              ? 'bg-fw-primary/12 text-fw-accent-text font-semibold'
                              : 'text-fw-text-secondary hover:bg-fw-surface-2 hover:text-fw-text'
                          }`}
                        >
                          <Icon className={`w-4 h-4 shrink-0 ${color}`} />
                          <span className="truncate">{label}</span>
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

{navItems.map(
                ({
                  to,
                  label,
                  icon: Icon,
                  end,
                  badge,
                  badgeTone,
                  secondaryBadge,
                  secondaryBadgeTitle,
                }) => (
                <NavLink
                  key={to}
                  to={to}
                  end={end}
                  title={
                    isSlimRail
                      ? [
                          label,
                          badge !== undefined ? `${badge} unread` : null,
                          secondaryBadgeTitle ?? null,
                        ]
                          .filter(Boolean)
                          .join(' · ')
                      : secondaryBadgeTitle
                        ? `${label} · ${secondaryBadgeTitle}`
                        : undefined
                  }
                  aria-label={label}
                  onClick={(e) => scrollTopIfCurrent(e, to)}
                  onPointerEnter={() => prefetchWorkspaceRoute(to)}
                  onFocus={() => prefetchWorkspaceRoute(to)}
                  onTouchStart={() => prefetchWorkspaceRoute(to)}
                  className={({ isActive }) =>
                    isSlimRail
                      ? `relative w-full h-10 flex items-center justify-center transition-[background-color,color] duration-150 ${
                          isActive
                            ? 'bg-fw-surface-1 text-fw-accent-text border-l-2 border-l-fw-primary'
                            : 'text-fw-muted hover:bg-fw-surface-2 hover:text-fw-text border-l-2 border-l-transparent'
                        }`
                      : `flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-[background-color,color] duration-200 ease-out ${
                          isActive
                            ? 'bg-fw-primary/10 text-fw-accent-text font-semibold'
                            : 'bg-transparent text-fw-text-secondary hover:bg-fw-surface-2 hover:text-fw-text'
                        }`
                  }
                >
                  {isSlimRail ? (
                    <>
                      <Icon className="w-[18px] h-[18px] shrink-0" />
                      {badge !== undefined && (
                        <span
                          className={`absolute top-1.5 right-1.5 min-w-[14px] h-[14px] px-0.5 flex items-center justify-center text-[8px] font-bold tabular-nums leading-none ${
                            badgeTone === 'green'
                              ? 'bg-emerald-500 text-black'
                              : badgeTone === 'orange'
                                ? 'bg-fw-primary text-fw-on-primary'
                                : 'bg-red-600 text-white'
                          }`}
                        >
                          {typeof badge === 'number' && badge > 99 ? '99+' : badge}
                        </span>
                      )}
                      {secondaryBadge !== undefined && (
                        <span
                          title={secondaryBadgeTitle}
                          className="absolute bottom-1 right-1.5 min-w-[14px] h-[14px] px-0.5 flex items-center justify-center text-[8px] font-bold tabular-nums leading-none bg-sky-600 dark:bg-sky-500 text-white dark:text-black"
                        >
                          {secondaryBadge}
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="flex items-center gap-3 min-w-0">
                        <Icon className="w-4 h-4 shrink-0" />
                        <span className="truncate">{label}</span>
                      </span>
                      {badge !== undefined && (
                        <span className="inline-flex items-center gap-1 shrink-0">
                          {badge !== undefined && (
                            <span
                              className={`px-1.5 py-0.5 text-[10px] font-bold tabular-nums leading-none ${
                                badgeTone === 'green'
                                  ? 'bg-emerald-500/20 text-fw-success-text'
                                  : badgeTone === 'orange'
                                    ? 'bg-fw-primary-container text-fw-accent-text'
                                    : 'bg-red-600/20 text-fw-error-text'
                              }`}
                            >
                              {badge}
                            </span>
                          )}
                        </span>
                      )}
                    </>
                  )}
                </NavLink>
              ))}
              <NavLink
                to="/arcade"
                end
                onClick={(e) => scrollTopIfCurrent(e, '/arcade')}
                title={isSlimRail ? 'Arcade (Beta)' : undefined}
                aria-label="Arcade"
                className={({ isActive }) =>
                  isSlimRail
                    ? `w-full h-10 flex items-center justify-center border-l-2 border-l-transparent transition ${isActive ? 'bg-fw-surface-2 text-fw-accent-text' : 'text-fw-verified-text hover:bg-fw-surface-2 hover:text-fw-text'}`
                    : `flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-sm font-medium transition-[background-color,color] duration-200 ease-out ${isActive ? 'bg-fw-primary/10 text-fw-accent-text font-semibold' : 'bg-transparent text-fw-text-secondary hover:bg-fw-surface-2 hover:text-fw-text'}`
                }
              >
                {isSlimRail ? (
                  <Gamepad2 className="w-[18px] h-[18px] shrink-0" />
                ) : (
                  <span className="flex items-center gap-3 min-w-0">
                    <Gamepad2 className="w-4 h-4 shrink-0" />
                    <span className="truncate">Arcade</span>
                    <span className="px-1.5 py-0.5 bg-fw-verified/20 text-[9px] font-bold uppercase tracking-wider text-fw-verified-text leading-none">
                      Beta
                    </span>
                  </span>
                )}
              </NavLink>
            </nav>

            {!isSlimRail && (
            <div className="pt-2 space-y-1.5">
              {pubkey && draftsAndScheduledCount > 0 && (
                <Link
                  to="/drafts"
                  data-testid="drafts-quick-button"
                  title={`${t('nav.drafts')} (${draftsAndScheduledCount})`}
                  aria-label={`${t('nav.drafts')} (${draftsAndScheduledCount})`}
                  className="flex w-full items-center justify-between rounded-xl border border-fw-outline-variant bg-fw-surface-1 px-3 py-1.5 text-xs font-semibold text-fw-text-secondary hover:bg-fw-surface-2 hover:text-fw-text transition"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarClock className="w-3.5 h-3.5 text-fw-accent-text" />
                    {t('nav.drafts')}
                  </span>
                  <span className="tabular-nums text-fw-accent-text">{draftsAndScheduledCount}</span>
                </Link>
              )}
              <button
                type="button"
                data-testid="new-post-button"
                onClick={handleToggleNewPost}
                aria-pressed={newPostOpen}
                aria-label={
                  newPostOpen
                    ? 'Close new post'
                    : hasComposerDraft
                      ? 'Resume new post draft'
                      : 'New post'
                }
                className="w-full py-2.5 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer"
              >
                {newPostOpen ? (
                  <X className="w-4 h-4 shrink-0" />
                ) : (
                  <SquarePen className="w-4 h-4 shrink-0" />
                )}
                <span>{newPostOpen ? t('btn.close') : t('compose.new_post')}</span>
              </button>
            </div>
            )}

            {!isSlimRail && (
            <>
            <div className="mt-3 pt-3 border-t border-fw-outline-variant px-1">
              <button
                type="button"
                aria-expanded={relaysExpanded}
                onClick={() => setRelaysExpanded((v) => !v)}
                className="w-full flex items-center justify-between mb-1.5 cursor-pointer group"
                title="Click to inspect all connected relays"
              >
                <span className="text-[11px] font-semibold uppercase tracking-wider text-fw-muted group-hover:text-fw-text flex items-center gap-1.5 transition">
                  <Radio className="w-3.5 h-3.5 text-fw-accent-text" />
                  Relay Network
                </span>
                <span className="text-[11px] text-fw-success-text font-medium flex items-center gap-0.5">
                  {connectedCount}/{totalCount} live
                  {relaysExpanded ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </span>
              </button>
              <div className="text-xs text-fw-text-secondary space-y-1">
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-[11px]">
                    {userReadRelays.length > 0
                      ? `${userReadRelays.length} NIP-65 + Fire Wisp`
                      : 'relay.firewisp.de'}
                  </span>
                  <span
                    className={`w-2 h-2 shrink-0 ${
                      firewispRelayUp ? 'bg-emerald-400' : 'bg-amber-400'
                    }`}
                  />
                </div>
                {unhealthyConfiguredRelays.length > 0 && (
                  <Link
                    to="/settings?section=relays&checkHealth=1"
                    className="mt-1.5 flex items-center justify-between gap-1.5 px-2 py-1 bg-amber-500/12 hover:bg-amber-500/20 text-[11px] text-fw-warning-text transition"
                    title={`Unhealthy relays: ${unhealthyConfiguredRelays.map((u) => u.replace(/^wss:\/\//, '')).join(', ')}`}
                  >
                    <span className="truncate font-medium">
                      {unhealthyConfiguredRelays.length}{' '}
                      {unhealthyConfiguredRelays.length === 1 ? 'relay' : 'relays'} unhealthy
                    </span>
                    <span className="shrink-0 font-semibold">Check →</span>
                  </Link>
                )}
                {method === 'bunker' && bunkerStatus && (
                  <div
                    className="flex items-center justify-between gap-1.5 pt-1 text-[11px]"
                    title={bunkerError || 'NIP-46 remote bunker signer connection status'}
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      <span
                        className={`w-2 h-2 shrink-0 ${
                          bunkerStatus === 'connected'
                            ? 'bg-emerald-400'
                            : bunkerStatus === 'checking'
                              ? 'bg-amber-400 animate-pulse'
                              : 'bg-red-500'
                        }`}
                      />
                      <span
                        className={`truncate font-medium ${
                          bunkerStatus === 'connected'
                            ? 'text-fw-success-text'
                            : bunkerStatus === 'checking'
                              ? 'text-fw-warning-text'
                              : 'text-fw-error-text'
                        }`}
                      >
                        {bunkerStatus === 'connected'
                          ? 'Bunker · Live'
                          : bunkerStatus === 'checking'
                            ? 'Bunker · Checking…'
                            : 'Bunker · Offline'}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={bunkerStatus === 'checking'}
                      onClick={() =>
                        void (bunkerStatus === 'disconnected' ? reconnectBunker() : pingBunker())
                      }
                      className="px-1.5 py-0.5 bg-fw-surface-1 hover:bg-fw-surface-2 text-[11px] font-medium text-fw-text-secondary hover:text-fw-text disabled:opacity-50 cursor-pointer shrink-0 transition"
                    >
                      {bunkerStatus === 'disconnected' ? 'Reconnect' : 'Ping'}
                    </button>
                  </div>
                )}

              </div>
            </div>

            <div className="mt-3 pt-3 border-t border-fw-outline-variant">
              {pubkey ? (
                <div className="flex items-center justify-between gap-1.5 px-1 py-1">
                  <Link to={`/p/${pubkey}`} className="flex items-center gap-2 min-w-0 flex-1">
                    <Avatar
                      src={profile?.picture}
                      pubkey={pubkey}
                      name={profile?.display_name || profile?.name}
                      size="sm"
                      disableHoverPreview
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">
                        {profile?.display_name || profile?.name || `${pubkey.slice(0, 10)}…`}
                      </div>
                      <div className="text-[10px] text-fw-muted uppercase">{method}</div>
                    </div>
                  </Link>
                  <div className="flex items-center gap-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof window !== 'undefined') {
                          const popup = window.open(
                            '/mini',
                            'firewisp-mini',
                            'width=420,height=780,resizable=yes,scrollbars=yes',
                          )
                          if (popup) popup.focus()
                        }
                      }}
                      title="Pop out Fire Wisp Mini companion window"
                      aria-label="Pop out Fire Wisp Mini"
                      className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 cursor-pointer transition"
                    >
                      <Smartphone className="w-4 h-4" />
                    </button>
                    <AccountSwitcher />
                    <button
                      type="button"
                      onClick={softLogout}
                      title="Lock / Sign out (keeps saved accounts & local cache)"
                      aria-label="Sign out"
                      className="p-1.5 rounded-lg text-fw-muted hover:text-fw-error-text hover:bg-fw-surface-3 cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={openAuthModal}
                    className="flex-1 py-2.5 rounded-xl ember-gradient hover:opacity-95 text-fw-on-primary font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <LogIn className="w-4 h-4" />
                    Sign In
                  </button>
                  {accounts.length > 0 && (
                    <div className="rounded-xl bg-fw-surface-1 border border-fw-outline-variant p-1">
                      <AccountSwitcher />
                    </div>
                  )}
                </div>
              )}
            </div>

            {isDesktopMd && showGlobalAudio && (
              <div className="mt-3 pt-3 border-t border-fw-outline-variant">
                <Suspense fallback={null}>
                  <SidebarAudioDeck />
                </Suspense>
              </div>
            )}

            {isDesktopMd && isTheaterMode && showTopZappers ? (
              <div className="mt-3 pt-3 border-t border-fw-outline-variant">
                <StreamTopZappersCard />
              </div>
            ) : null}
            </>
            )}
          </div>

          {isSlimRail && (
            <div className="flex flex-col items-center gap-2">
              {pubkey ? (
                <Link
                  to={`/p/${pubkey}`}
                  title={profile?.display_name || profile?.name || 'My Profile'}
                  aria-label="My Profile"
                >
                  <Avatar
                    src={profile?.picture}
                    pubkey={pubkey}
                    name={profile?.display_name || profile?.name}
                    size="sm"
                    disableHoverPreview
                  />
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={openAuthModal}
                  title="Sign In"
                  aria-label="Sign In"
                  className="w-9 h-9 bg-fw-primary text-fw-on-primary flex items-center justify-center cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                </button>
              )}
            </div>
          )}
        </aside>

        {/* Relay Network inspector modal — full table lives in dialog, not inline in nav rail */}
        {relaysExpanded && (
          <div
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4"
            onClick={() => setRelaysExpanded(false)}
          >
            <div
              role="dialog"
              aria-modal="true"
              aria-label="Relay Network"
              className="w-full max-w-md max-h-[80vh] overflow-y-auto rounded-xl border border-fw-outline-variant bg-fw-surface-1 p-4 shadow-2xl space-y-3"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 border-b border-fw-outline-variant pb-2.5">
                <h2 className="text-sm font-bold text-fw-text flex items-center gap-2">
                  <Radio className="w-4 h-4 text-fw-accent-text" />
                  Relay Network · {connectedCount}/{totalCount} connected
                </h2>
                <button
                  type="button"
                  onClick={() => setRelaysExpanded(false)}
                  aria-label="Close relay network"
                  className="p-1 text-fw-muted hover:text-fw-text cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="max-h-72 overflow-y-auto space-y-1 pr-0.5">
                {sortedRelayEntries.map(([url, st]) => (
                  <div
                    key={url}
                    className="flex items-center justify-between gap-2 px-2 py-1.5 rounded-lg bg-fw-surface-2/50"
                  >
                    <span className="truncate font-mono text-xs text-fw-text-secondary">
                      {url.replace(/^wss?:\/\//, '')}
                    </span>
                    <span className="flex items-center gap-1.5 text-[11px] text-fw-muted shrink-0">
                      <span
                        className={`w-2 h-2 rounded-full ${
                          st === 'connected'
                            ? 'bg-emerald-400'
                            : st === 'connecting'
                              ? 'bg-amber-400'
                              : 'bg-red-400'
                        }`}
                      />
                      {st}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Main Center Column (glides smoothly to 0 when Pane 3 Thread is expanded to Full, preserving Feed scroll) */}
        <main
          ref={mainRef}
          aria-hidden={isFeedPage && Boolean(paneThreadEventId) && paneThreadExpanded && isDesktopLg && !hideRightSidebar}
          className={`min-w-0 transition-[flex-grow,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            isFeedPage && paneThreadEventId && paneThreadExpanded && isDesktopLg && !hideRightSidebar
              ? 'grow-0 shrink basis-0 overflow-hidden opacity-0 pointer-events-none max-h-dvh'
              : `grow shrink basis-0 opacity-100 ${hideRightSidebar ? '' : 'border-r border-fw-outline-variant'}`
          } pb-[calc(5rem+env(safe-area-inset-bottom,0px))] ${isChatRoute ? 'md:pb-0' : 'md:pb-6'}`}
        >
          {/* Mobile top bar */}
          <header className="md:hidden sticky top-0 z-30 bg-fw-surface-0/90 backdrop-blur-md border-b border-fw-outline-variant fw-safe-top">
            <div className="px-4 h-[52px] flex items-center justify-between">
              <Link
                to="/"
                onClick={(e) => scrollTopIfCurrent(e, '/')}
                className="flex items-center gap-2"
              >
                <ThemeBrandLogo className="w-7 h-7 rounded-lg" />
                <span data-fw-brand="" className="font-bold text-base">Fire Wisp</span>
              </Link>
              <div className="flex items-center gap-2">
                {isIos ? (
                  !isStandalonePwa && (
                    <button
                      type="button"
                      onClick={() => setIosInstallOpen(true)}
                      className="px-2.5 py-1 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-accent-text flex items-center gap-1 cursor-pointer"
                    >
                      <Share className="w-3.5 h-3.5" />
                      Install
                    </button>
                  )
                ) : (
                  <a
                    href={ANDROID_APP_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-accent-text flex items-center gap-1"
                  >
                    <Smartphone className="w-3.5 h-3.5" />
                    App
                  </a>
                )}
                {pubkey ? (
                  <Link to={`/p/${pubkey}`}>
                    <Avatar
                      src={profile?.picture}
                      pubkey={pubkey}
                      name={profile?.display_name || profile?.name}
                      size="sm"
                      disableHoverPreview
                    />
                  </Link>
                ) : (
                  <button
                    onClick={openAuthModal}
                    className="px-3 py-1 rounded-lg bg-fw-primary text-fw-on-primary text-xs font-semibold cursor-pointer"
                  >
                    Sign In
                  </button>
                )}
              </div>
            </div>
          </header>

          <div key={getWorkspaceFadeKey(isChatRoute ? 'chat' : isArcadeRoute ? 'arcade' : 'main')} className="fw-workspace-fade">
            {children}
          </div>

          {/* Mobile-only floating New Post CTA (desktop uses full-width New Post button in left rail) */}
          {isFeedPage && (
            <div
              data-testid="new-post-fab-wrap"
              className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] right-4 z-30 pointer-events-none md:bottom-5 md:hidden"
            >
              <div className="flex flex-col items-end gap-1.5">
                {pubkey && draftsAndScheduledCount > 0 && (
                  <Link
                    to="/drafts"
                    title={`${t('nav.drafts')} (${draftsAndScheduledCount})`}
                    aria-label={`${t('nav.drafts')} (${draftsAndScheduledCount})`}
                    className="pointer-events-auto px-3 py-1.5 bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-accent-text text-xs font-bold tracking-wide inline-flex items-center gap-1.5 shadow-lg shadow-black/35 transition"
                  >
                    <CalendarClock className="w-3.5 h-3.5 shrink-0" />
                    <span>{t('nav.drafts')}</span>
                    <span className="px-1 py-0.5 bg-fw-primary/20 text-fw-accent-text text-[10px] font-bold tabular-nums leading-none">
                      {draftsAndScheduledCount}
                    </span>
                  </Link>
                )}
                <button
                  type="button"
                  onClick={handleToggleNewPost}
                  aria-pressed={newPostOpen}
                  aria-label={
                    newPostOpen
                      ? 'Close new post'
                      : hasComposerDraft
                        ? 'Resume new post draft'
                        : 'New post'
                  }
                  title={
                    newPostOpen
                      ? 'Close new post (keeps draft)'
                      : hasComposerDraft
                        ? 'Resume draft (N)'
                        : 'New post (N)'
                  }
                  className="relative pointer-events-auto px-4 py-2.5 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-bold tracking-wide flex items-center gap-2 shadow-xl shadow-black/35 transition focus-visible:ring-2 focus-visible:ring-fw-primary/40 cursor-pointer"
                >
                  {newPostOpen ? (
                    <>
                      <X className="w-4 h-4 shrink-0" />
                      <span>{t('btn.close')}</span>
                    </>
                  ) : (
                    <>
                      <SquarePen className="w-4 h-4 shrink-0" />
                      <span>{t('compose.new_post')}</span>
                    </>
                  )}
                  {!newPostOpen && hasComposerDraft && (
                    <span
                      data-testid="new-post-draft-dot"
                      className="w-2 h-2 bg-fw-zap shrink-0"
                    />
                  )}
                </button>
              </div>
            </div>
          )}
        </main>

        {/* Right Pane 3 (Master-Detail Thread Drawer on Home when a post is selected, Trending by default; glides smoothly across Panes 2+3 on Full) */}
        {!hideRightSidebar && isDesktopLg && (
          <aside
            data-testid="right-pane-3"
            className={`hidden lg:flex flex-col sticky top-0 h-dvh overflow-y-auto fw-no-scrollbar transition-[flex-grow,flex-basis,width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              isFeedPage && paneThreadEventId
                ? paneThreadExpanded
                  ? 'grow basis-[420px] xl:basis-[460px] min-w-0 bg-fw-surface-0'
                  : 'grow-0 shrink-0 basis-[420px] xl:basis-[460px] bg-fw-surface-0'
                : isFeedPage
                  ? 'grow-0 shrink-0 basis-[380px] xl:basis-[420px] px-4 py-4 gap-3.5'
                  : 'grow-0 shrink-0 basis-[340px] px-4 py-4 gap-3.5'
            }`}
          >
            {isFeedPage && paneThreadEventId ? (
              <div className="flex flex-col min-h-full">
                <div className="px-4 pt-3 pb-2.5 border-b border-fw-outline-variant bg-fw-surface-0 shrink-0 flex items-center justify-end">
                  <div
                    className={`w-full transition-[max-width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      paneThreadExpanded ? 'max-w-[380px]' : 'max-w-none'
                    }`}
                  >
                    <QuickSearchBar />
                  </div>
                </div>
                <div className="flex-1 min-h-0">
                  <Suspense
                    fallback={
                      <div className="p-4 space-y-3">
                        <div className="fw-live-progress" />
                        <div className="h-24 bg-fw-surface-1 border border-fw-outline-variant animate-pulse" />
                      </div>
                    }
                  >
                    <ThreadView
                      rawEventId={paneThreadEventId}
                      hintRelays={paneThreadHintRelays}
                      hintAuthors={paneThreadHintAuthors}
                      variant="pane"
                      expanded={paneThreadExpanded}
                      onClose={closeThreadPane}
                      onOpenFullPage={toggleExpandThreadPane}
                    />
                  </Suspense>
                </div>
              </div>
            ) : (
              <>
                <QuickSearchBar />
                {location.pathname === '/' && showLiveNowBar && liveBarPlacement === 'sidebar' && (
                  <LiveNowRow variant="sidebar" />
                )}
                {sidebarProfilePubkey ? (
                  <Suspense
                    fallback={
                      <div className="h-40 rounded-2xl bg-fw-surface-1 border border-fw-outline-variant animate-pulse" />
                    }
                  >
                    <ProfileSidebar pubkey={sidebarProfilePubkey} />
                  </Suspense>
                ) : (
                  <Pane3WidgetStack />
                )}

                <footer className="text-[11px] text-fw-muted px-1 space-y-1">
                  <div>Zero analytics · Zero trackers · Zero Google Sign-In</div>
                  <div>
                    Relay: <span className="font-mono">{FIREWISP_RELAY.replace('wss://', '')}</span>
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5">
                    <a
                      href="https://scrapper.firewisp.de"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hover:text-fw-accent-text"
                    >
                      Scrapper Wallet
                    </a>
                    <a
                      href="https://scruplewalletconnect.firewisp.de"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hover:text-fw-accent-text"
                    >
                      SWC Protocol
                    </a>
                  </div>
                </footer>
              </>
            )}
          </aside>
        )}
      </div>

      {/* 5-slot Mobile Bottom Nav + Accessible More Sheet */}
      <nav
        aria-label="Mobile primary navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-30 bg-fw-surface-0/95 backdrop-blur-md border-t border-fw-outline-variant flex justify-around pt-2 fw-safe-bottom"
      >
        {[
          {
            to: '/',
            icon: NavFeedIcon,
            label: t('nav.feeds'),
            end: true,
            badge:
              pendingFeedCount > 0
                ? pendingFeedCount > 99
                  ? '99+'
                  : pendingFeedCount
                : (undefined as string | number | undefined),
            badgeLabel:
              pendingFeedCount > 0 ? `${pendingFeedCount} new feed posts` : undefined,
            tone: 'orange' as 'red' | 'green' | 'orange' | undefined,
          },
          { to: '/search', icon: NavSearchIcon, label: t('nav.search') },
          {
            to: '/live',
            icon: NavLiveIcon,
            label: t('nav.live'),
            badge: liveCount > 0 ? liveCount : undefined,
            badgeLabel: liveCount > 0 ? `${liveCount} live streams` : undefined,
            tone: 'red' as const,
          },
          {
            to: '/notifications',
            icon: NavNotificationsIcon,
            label: t('nav.notifications'),
            badge:
              unreadNotificationCount > 0
                ? unreadNotificationCount > 99
                  ? '99+'
                  : unreadNotificationCount
                : undefined,
            badgeLabel:
              unreadNotificationCount > 0
                ? `${unreadNotificationCount} unread notifications`
                : undefined,
            tone: 'green' as const,
          },
        ].map(({ to, icon: Icon, label, end, badge, badgeLabel, tone }) => (
          <NavLink
            key={to}
            to={to}
            end={end}
            aria-label={badgeLabel ? `${label}, ${badgeLabel}` : label}
            onClick={(e) => {
              closeMobileMore(false)
              scrollTopIfCurrent(e, to)
            }}
            className={({ isActive }) =>
              `flex flex-col items-center gap-0.5 text-[10px] px-2 py-0.5 min-w-0 ${
                isActive ? 'text-fw-accent-text font-semibold' : 'text-fw-muted'
              }`
            }
          >
            <span className="relative inline-flex">
              <Icon className="w-5 h-5" />
              {badge !== undefined && (
                <span
                  aria-hidden="true"
                  className={`absolute -top-1.5 -right-2.5 px-1 min-w-[16px] h-4 text-[9px] font-bold flex items-center justify-center tabular-nums leading-none ${
                    tone === 'green'
                      ? 'bg-emerald-500 text-black'
                      : tone === 'orange'
                        ? 'bg-fw-primary text-fw-on-primary'
                        : 'bg-red-600 text-white'
                  }`}
                >
                  {badge}
                </span>
              )}
            </span>
            <span className="truncate max-w-[68px]">{label}</span>
          </NavLink>
        ))}

        <button
          ref={mobileMoreBtnRef}
          type="button"
          aria-expanded={mobileMoreOpen}
          aria-haspopup="dialog"
          aria-label="More destinations and controls"
          onClick={() => setMobileMoreOpen((o) => !o)}
          className={`flex flex-col items-center gap-0.5 text-[10px] px-2 py-0.5 min-w-0 cursor-pointer ${
            mobileMoreOpen ? 'text-fw-accent-text' : 'text-fw-muted'
          }`}
        >
          <Menu className="w-5 h-5" />
          <span>More</span>
        </button>
      </nav>

      {/* Mobile More Navigation & Controls Sheet */}
      {mobileMoreOpen && (
        <div
          onClick={() => closeMobileMore(true)}
          role="dialog"
          aria-modal="true"
          aria-label="More navigation and controls"
          className="md:hidden fixed inset-0 z-40 bg-black/70 backdrop-blur-xs flex items-end justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-t-2xl bg-fw-surface-1 border-t border-x border-fw-outline-variant p-4 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))] space-y-3 shadow-2xl max-h-[85dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <ThemeBrandLogo className="w-6 h-6 rounded-lg" />
                <span className="font-bold text-sm text-fw-text">Fire Wisp Menu</span>
                <span className="text-[11px] text-fw-success-text font-medium tabular-nums">
                  · {connectedCount}/{totalCount} relays
                </span>
              </div>
              <button
                type="button"
                onClick={() => closeMobileMore(true)}
                aria-label="Close More menu"
                className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Account strip */}
            {pubkey ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-fw-surface-2 border border-fw-outline-variant">
                <Link
                  to={`/p/${pubkey}`}
                  onClick={() => closeMobileMore(false)}
                  className="flex items-center gap-2.5 min-w-0 flex-1"
                >
                  <Avatar
                    src={profile?.picture}
                    pubkey={pubkey}
                    name={profile?.display_name || profile?.name}
                    size="sm"
                    disableHoverPreview
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-fw-text truncate">
                      {profile?.display_name || profile?.name || `${pubkey.slice(0, 10)}…`}
                    </div>
                    <div className="text-[10px] text-fw-muted uppercase">{method}</div>
                  </div>
                </Link>
                <div className="flex items-center gap-1 shrink-0">
                  <AccountSwitcher />
                  <button
                    type="button"
                    onClick={() => {
                      closeMobileMore(false)
                      softLogout()
                    }}
                    title="Lock / Sign out (keeps saved accounts & local cache)"
                    aria-label="Sign out"
                    className="p-1.5 rounded-lg text-fw-muted hover:text-fw-error-text hover:bg-fw-surface-3 cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    closeMobileMore(false)
                    openAuthModal()
                  }}
                  className="flex-1 py-2.5 rounded-xl ember-gradient text-fw-on-primary font-semibold text-xs flex items-center justify-center gap-2 cursor-pointer"
                >
                  <LogIn className="w-4 h-4" />
                  Sign In
                </button>
                {accounts.length > 0 && (
                  <div className="rounded-xl bg-fw-surface-2 border border-fw-outline-variant p-1">
                    <AccountSwitcher />
                  </div>
                )}
              </div>
            )}

            {/* Destinations grid (same account gates as desktop + Appearance shortcut inside Settings) */}
            <div className="grid grid-cols-2 gap-2">
              <NavLink
                to="/arcade"
                onClick={() => closeMobileMore(false)}
                className={({ isActive }) => `flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-xs font-semibold ${isActive ? 'bg-fw-primary-container border-fw-primary/50 text-fw-accent-text' : 'bg-fw-surface-2 hover:bg-fw-surface-3 border-fw-outline-variant text-[#c084fc]'}`}
              >
                <Gamepad2 className="w-4 h-4 shrink-0" />
                <span>Arcade</span>
                <span className="ml-auto px-1.5 py-0.5 rounded-md border border-[#c084fc]/45 bg-[#c084fc]/10 text-[9px] font-bold uppercase tracking-wider text-[#c084fc] leading-none">Beta</span>
              </NavLink>
              {pubkey && (
                <NavLink
                  to="/chat"
                  onClick={() => closeMobileMore(false)}
                  onPointerEnter={() => prefetchWorkspaceRoute('/chat')}
                  onFocus={() => prefetchWorkspaceRoute('/chat')}
                  onTouchStart={() => prefetchWorkspaceRoute('/chat')}
                  className={({ isActive }) =>
                    `flex items-center justify-between gap-2.5 px-3 py-2.5 rounded-xl border text-xs font-medium ${
                      isActive
                        ? 'bg-fw-primary-container border-fw-primary/50 text-fw-accent-text'
                        : 'bg-fw-surface-2 hover:bg-fw-surface-3 border-fw-outline-variant text-fw-text'
                    }`
                  }
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <NavMessagesIcon className="w-4 h-4 shrink-0" />
                    <span>Chat</span>
                  </span>
                  {unreadDmCount > 0 && (
                    <span className="px-1.5 py-0.5 bg-fw-primary text-fw-on-primary text-[10px] font-semibold">
                      {unreadDmCount > 99 ? '99+' : unreadDmCount}
                    </span>
                  )}
                </NavLink>
              )}
              {pubkey && (
                <NavLink
                  to="/lists"
                  onClick={() => closeMobileMore(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-xs font-medium ${
                      isActive
                        ? 'bg-fw-primary-container border-fw-primary/50 text-fw-accent-text'
                        : 'bg-fw-surface-2 hover:bg-fw-surface-3 border-fw-outline-variant text-fw-text'
                    }`
                  }
                >
                  <NavListsIcon className="w-4 h-4 shrink-0" />
                  <span>Lists</span>
                </NavLink>
              )}
              {pubkey && (
                <NavLink
                  to={`/p/${pubkey}`}
                  onClick={() => closeMobileMore(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium ${
                      isActive
                        ? 'bg-fw-primary-container text-fw-accent-text'
                        : 'bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text'
                    }`
                  }
                >
                  <NavProfileIcon className="w-4 h-4 shrink-0" />
                  <span>{t('nav.profile')}</span>
                </NavLink>
              )}
              <NavLink
                to="/settings"
                onClick={() => closeMobileMore(false)}
                onPointerEnter={() => prefetchWorkspaceRoute('/settings')}
                onFocus={() => prefetchWorkspaceRoute('/settings')}
                onTouchStart={() => prefetchWorkspaceRoute('/settings')}
                className={({ isActive }) =>
                  `flex items-center gap-2.5 px-3 py-2.5 text-xs font-medium col-span-2 ${
                    isActive
                      ? 'bg-fw-primary-container text-fw-accent-text'
                      : 'bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-text'
                  }`
                }
              >
                <NavSettingsIcon className="w-4 h-4 shrink-0" />
                <span>{t('nav.settings')}</span>
              </NavLink>
            </div>

            {/* Quick privacy & feed controls */}
            <div className="p-3 rounded-xl bg-fw-surface-2 border border-fw-outline-variant space-y-2.5 text-xs">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="font-medium text-fw-text">Media previews</div>
                  <div className="text-[11px] text-fw-muted">
                    Links only blocks external requests until clicked
                  </div>
                </div>
                <div className="inline-flex rounded-lg bg-fw-surface-0 border border-fw-outline-variant p-0.5 gap-0.5 shrink-0">
                  <button
                    type="button"
                    aria-pressed={inlineMediaPlayback}
                    onClick={() => setInlineMediaPlayback(true)}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                      inlineMediaPlayback
                        ? 'bg-fw-primary-container text-fw-accent-text'
                        : 'text-fw-muted'
                    }`}
                  >
                    Inline
                  </button>
                  <button
                    type="button"
                    aria-pressed={!inlineMediaPlayback}
                    onClick={() => setInlineMediaPlayback(false)}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                      !inlineMediaPlayback
                        ? 'bg-emerald-600/20 text-fw-success-text'
                        : 'text-fw-muted'
                    }`}
                  >
                    Links only
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-fw-outline-variant">
                <div className="font-medium text-fw-text">Feed Replies</div>
                <div className="inline-flex rounded-lg bg-fw-surface-0 border border-fw-outline-variant p-0.5 gap-0.5 shrink-0">
                  <button
                    type="button"
                    aria-pressed={showRepliesInFollows}
                    onClick={() => setShowRepliesInFollows(true)}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                      showRepliesInFollows
                        ? 'bg-emerald-600/20 text-fw-success-text'
                        : 'text-fw-muted'
                    }`}
                  >
                    On
                  </button>
                  <button
                    type="button"
                    aria-pressed={!showRepliesInFollows}
                    onClick={() => setShowRepliesInFollows(false)}
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                      !showRepliesInFollows
                        ? 'bg-fw-surface-3 text-fw-text'
                        : 'text-fw-muted'
                    }`}
                  >
                    Off
                  </button>
                </div>
              </div>
            </div>

            {isIos ? (
              !isStandalonePwa && (
                <button
                  type="button"
                  onClick={() => {
                    closeMobileMore(false)
                    setIosInstallOpen(true)
                  }}
                  className="w-full py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-xs font-medium text-fw-accent-text flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <Share className="w-3.5 h-3.5" />
                  Install Fire Wisp on iOS
                </button>
              )
            ) : (
              <a
                href={ANDROID_APP_URL}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-xs font-medium text-fw-accent-text flex items-center justify-center gap-1.5"
              >
                <Smartphone className="w-3.5 h-3.5" />
                Get Fire Wisp for Android
              </a>
            )}
          </div>
        </div>
      )}

      {/* PoW Mining Status Bar */}
      {powBusyMessage && (
        <div className="fixed bottom-[calc(4.25rem+env(safe-area-inset-bottom,0px))] md:bottom-5 left-1/2 -translate-x-1/2 z-50 px-4 py-2 bg-fw-surface-2 shadow-xl flex items-center gap-2 text-xs text-fw-accent-text">
          <Cpu className="w-4 h-4 animate-pulse" />
          {powBusyMessage}
        </div>
      )}

      {/* Toast Notification */}
      {toastMessage && !powBusyMessage && (
        <button
          onClick={() => setToast(null)}
          className={`fixed z-50 px-4 py-2.5 rounded-xl bg-fw-surface-2 border border-fw-outline-variant shadow-xl text-xs text-fw-text hover:border-fw-primary cursor-pointer ${
            hasMiniPlayer
              ? 'bottom-[calc(4.25rem+env(safe-area-inset-bottom,0px))] md:bottom-5 left-1/2 -translate-x-1/2'
              : 'bottom-[calc(4.25rem+env(safe-area-inset-bottom,0px))] md:bottom-5 right-5'
          }`}
        >
          {toastMessage}
        </button>
      )}

      {hasMiniPlayer && (
        <Suspense fallback={null}>
          <FloatingStreamPlayer />
        </Suspense>
      )}
      {authModalOpen && (
        <Suspense fallback={null}>
          <AuthModal />
        </Suspense>
      )}
      <ProfileHoverCard />

      {/* iOS Safari Home-Screen PWA Install Guide (only ever opened on iOS Safari) */}
      {iosInstallOpen && (
        <div
          onClick={() => setIosInstallOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Install Fire Wisp on iOS"
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-fw-surface-1 border border-fw-outline-variant p-4 space-y-3 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ThemeBrandLogo className="w-7 h-7 rounded-lg" />
                <h2 className="font-bold text-sm text-fw-text">Install Fire Wisp on iOS</h2>
              </div>
              <button
                type="button"
                onClick={() => setIosInstallOpen(false)}
                aria-label="Close install instructions"
                className="p-1 rounded-lg text-fw-muted hover:text-fw-text cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-xs text-fw-text-secondary leading-relaxed">
              Add Fire Wisp to your iPhone or iPad Home Screen to run it full-screen like a native app (no App Store required):
            </p>
            <ol className="text-xs text-fw-text space-y-2 pl-4 list-decimal">
              <li>
                Tap Safari&apos;s <span className="font-semibold text-fw-accent-text">Share</span> button{' '}
                <Share className="w-3.5 h-3.5 inline-block text-fw-accent-text -mt-0.5" /> at the bottom of the screen.
              </li>
              <li>
                Scroll down and tap <span className="font-semibold text-fw-text">Add to Home Screen</span>, then tap <span className="font-semibold text-fw-text">Add</span>.
              </li>
            </ol>
            <button
              type="button"
              onClick={() => setIosInstallOpen(false)}
              className="w-full py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-xs font-semibold text-fw-on-primary cursor-pointer"
            >
              Got it
            </button>
          </div>
        </div>
      )}

      {/* Full-screen gold circuit aura on live zaps > 100 sats */}
      <div
        aria-hidden="true"
        className={`fw-screen-gold-glow ${
          screenGoldSats > 100 ? 'fw-screen-gold-active' : ''
        } ${screenGoldSats >= 1000 ? 'fw-screen-gold-mega' : ''}`}
      />
      <div
        aria-hidden="true"
        className={`fw-screen-gold-frame ${
          screenGoldSats > 100 ? 'fw-screen-gold-active' : ''
        } ${screenGoldSats >= 1000 ? 'fw-screen-gold-mega' : ''}`}
      />
      <EmoteContextMenu />
    </div>
  )
}
