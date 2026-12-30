import { Component, Suspense, lazy, useEffect, useMemo, useState, type ErrorInfo, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { parseSharedQueryParams } from './lib/shareTarget'
import { getListFeedDTag } from './lib/nostr/followSets'
import { getInterestFeedDTag, getRelaySetFeedDTag } from './lib/nostr/nip51Sets'
import { getWotAuthorsForThreshold } from './lib/nostr/wot'
import { hashStringSet, useStableFeedSubscription } from './hooks/useStableFeedSubscription'
import { useAuthStore } from './lib/store/useAuthStore'
import { useListsStore } from './lib/store/useListsStore'
import { useLiveStore } from './lib/store/useLiveStore'
import { useNostrStore } from './lib/store/useNostrStore'
import { useSettingsStore } from './lib/store/useSettingsStore'
import {
  loadMessagesPageComponent,
  loadSettingsPageComponent,
  preloadMessagesPage,
} from './lib/routePreload'
import { subscribeSystemThemeChange } from './lib/theme'
import { invalidateNwcInspectionCache } from './lib/nostr/scrupleSwc'
import { hexToBytes, parseSWCUri, pubkeyHex } from './lib/nostr/swc-core'
import { useWotStore } from './lib/store/useWotStore'
import { Layout } from './components/Layout'
import { LiveOnlyShell } from './components/LiveOnlyShell'
import { SwcPairingConfirmModal } from './components/SwcPairingConfirmModal'
import { isLiveOnlyHost } from './lib/liveHostMode'
import { parseSwcPairingPush } from './lib/nostr/swcPairing'
import { FeedPage } from './pages/FeedPage'
import { ArcadePage } from './pages/ArcadePage'

const ThreadPage = lazy(() =>
  import('./pages/ThreadPage').then((m) => ({ default: m.ThreadPage })),
)
const ProfilePage = lazy(() =>
  import('./pages/ProfilePage').then((m) => ({ default: m.ProfilePage })),
)
const NotificationsPage = lazy(() =>
  import('./pages/NotificationsPage').then((m) => ({ default: m.NotificationsPage })),
)
const MessagesPage = lazy(loadMessagesPageComponent)
const SearchPage = lazy(() =>
  import('./pages/SearchPage').then((m) => ({ default: m.SearchPage })),
)
const BookmarksPage = lazy(() =>
  import('./pages/BookmarksPage').then((m) => ({ default: m.BookmarksPage })),
)
const DraftsPage = lazy(() =>
  import('./pages/DraftsPage').then((m) => ({ default: m.DraftsPage })),
)
const ListsPage = lazy(() =>
  import('./pages/ListsPage').then((m) => ({ default: m.ListsPage })),
)
const ListDetailPage = lazy(() =>
  import('./pages/ListDetailPage').then((m) => ({ default: m.ListDetailPage })),
)
const SetDetailPage = lazy(() =>
  import('./pages/SetDetailPage').then((m) => ({ default: m.SetDetailPage })),
)
const SettingsPage = lazy(loadSettingsPageComponent)
const LiveDirectoryPage = lazy(() =>
  import('./pages/LiveDirectoryPage').then((m) => ({ default: m.LiveDirectoryPage })),
)
const LiveStreamPage = lazy(() =>
  import('./pages/LiveStreamPage').then((m) => ({ default: m.LiveStreamPage })),
)
const WotPage = lazy(() =>
  import('./pages/WotPage').then((m) => ({ default: m.WotPage })),
)
const MiniCompanionPage = lazy(() =>
  import('./pages/MiniCompanionPage').then((m) => ({ default: m.MiniCompanionPage })),
)

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false }

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true }
  }

  componentDidCatch(_error: Error, _info: ErrorInfo) {
    // Error captured by boundary; keep console clean of sensitive state.
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-fw-surface-0 text-fw-text flex flex-col items-center justify-center p-6 text-center gap-3">
          <img src="/firewisp-logo.png" alt="Fire Wisp" className="w-12 h-12 rounded-xl" />
          <h1 className="text-lg font-bold">Something went wrong</h1>
          <p className="text-sm text-fw-muted max-w-sm">
            Fire Wisp hit an unexpected rendering error. Reloading will recover cleanly.
          </p>
          <button
            onClick={() => window.location.assign('/')}
            className="px-4 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-sm font-semibold cursor-pointer"
          >
            Back to Feed
          </button>
        </div>
      )
    }
    return this.props.children
  }
}

function ShareTargetRoute() {
  const location = useLocation()
  const setPendingShareText = useNostrStore((s) => s.setPendingShareText)

  useEffect(() => {
    const shared = parseSharedQueryParams(location.search)
    if (shared) {
      setPendingShareText(shared)
    }
  }, [location.search, setPendingShareText])

  return <Navigate to="/" replace />
}

function SwcPairingBridge() {
  // Scrapper Wallet "Pair with FireWisp": the extension pushes a fresh SWC pairing URI from
  // its content script via same-origin postMessage. Never persist silently: validate the
  // NIP-47 URI strictly, then ask the user to confirm the client fingerprint before saving
  // it with Remember = true.
  const [pendingSwcPairing, setPendingSwcPairing] = useState<{
    uri: string
    clientPubkey: string
    walletPubkey: string
    relays: string[]
  } | null>(null)
  const swcUri = useSettingsStore((s) => s.swcUri)
  const existingSwcClientPubkey = useMemo(() => {
    if (!swcUri) return null
    try {
      return pubkeyHex(hexToBytes(parseSWCUri(swcUri).secretHex))
    } catch {
      return null
    }
  }, [swcUri])

  useEffect(() => {
    const onScrapperPairing = (ev: MessageEvent) => {
      if (ev.source !== window || ev.origin !== window.location.origin) return
      const data = ev.data as { type?: unknown; uri?: unknown } | null
      if (!data || data.type !== 'fw:set-swc-uri') return
      const pairing = parseSwcPairingPush(data.uri)
      if (!pairing) return
      setPendingSwcPairing(pairing)
    }
    window.addEventListener('message', onScrapperPairing)
    return () => window.removeEventListener('message', onScrapperPairing)
  }, [])

  const confirmSwcPairing = () => {
    if (!pendingSwcPairing) return
    invalidateNwcInspectionCache(pendingSwcPairing.uri)
    useSettingsStore.getState().setSwcUri(pendingSwcPairing.uri, true)
    useNostrStore
      .getState()
      .setToast(`Scruple Wallet Connect paired (Client ${pendingSwcPairing.clientPubkey.slice(0, 8)}…)`)
    setPendingSwcPairing(null)
  }

  if (!pendingSwcPairing) return null
  return (
    <SwcPairingConfirmModal
      clientPubkey={pendingSwcPairing.clientPubkey}
      walletPubkey={pendingSwcPairing.walletPubkey}
      relays={pendingSwcPairing.relays}
      existingClientPubkey={existingSwcClientPubkey}
      onCancel={() => setPendingSwcPairing(null)}
      onConfirm={confirmSwcPairing}
    />
  )
}

function LiveOnlyApp() {
  const pubkey = useAuthStore((s) => s.pubkey)
  const restoreSession = useAuthStore((s) => s.restoreSession)
  const initPoolListener = useNostrStore((s) => s.initPoolListener)
  const loadUserGraph = useNostrStore((s) => s.loadUserGraph)
  const subscribeLiveDiscovery = useLiveStore((s) => s.subscribeLiveDiscovery)
  const toastMessage = useNostrStore((s) => s.toastMessage)
  const setToast = useNostrStore((s) => s.setToast)

  useEffect(() => {
    void useNostrStore.getState().hydrateProfilesFromCache()
    void restoreSession()
    const unsubPool = initPoolListener()
    const unsubLive = subscribeLiveDiscovery()
    const unsubSystemTheme = subscribeSystemThemeChange(() => {
      const s = useSettingsStore.getState()
      return {
        theme: s.themeId,
        mode: s.themeMode,
        accent: s.themeAccent,
        ...(s.themeOledBlack ? { oledBlack: true } : {}),
        ...(s.themeFontScale !== 'default' ? { fontScale: s.themeFontScale } : {}),
      }
    })
    return () => {
      unsubPool()
      unsubLive()
      unsubSystemTheme()
    }
  }, [restoreSession, initPoolListener, subscribeLiveDiscovery])

  useEffect(() => {
    if (pubkey) {
      void loadUserGraph(pubkey)
    }
  }, [pubkey, loadUserGraph])

  useEffect(() => {
    if (!toastMessage) return
    const t = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(t)
  }, [toastMessage, setToast])

  return (
    <ErrorBoundary>
      <BrowserRouter>
        <>
          <LiveOnlyShell>
            <Suspense
              fallback={
                <div className="flex items-center justify-center py-16 text-sm text-fw-muted">
                  Loading Live Streams…
                </div>
              }
            >
              <Routes>
                <Route path="/" element={<LiveDirectoryPage />} />
                <Route path="/live" element={<LiveDirectoryPage />} />
                <Route path="/live/:naddr" element={<LiveStreamPage />} />
                <Route path="/p/:pubkey" element={<ProfilePage />} />
                <Route path="/e/:eventId" element={<ThreadPage />} />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </Suspense>
          </LiveOnlyShell>
          <SwcPairingBridge />
        </>
      </BrowserRouter>
    </ErrorBoundary>
  )
}

export function App() {
  return isLiveOnlyHost() ? <LiveOnlyApp /> : <MainApp />
}

function MainApp() {
  const restoreSession = useAuthStore((s) => s.restoreSession)
  const sessionRestored = useAuthStore((s) => s.sessionRestored)
  const pubkey = useAuthStore((s) => s.pubkey)
  const signer = useAuthStore((s) => s.signer)
  const initPoolListener = useNostrStore((s) => s.initPoolListener)
  const subscribeLiveDiscovery = useLiveStore((s) => s.subscribeLiveDiscovery)
  const loadUserGraph = useNostrStore((s) => s.loadUserGraph)
  const subscribeNotifications = useNostrStore((s) => s.subscribeNotifications)
  const subscribeDms = useNostrStore((s) => s.subscribeDms)
  const subscribeFeed = useNostrStore((s) => s.subscribeFeed)
  const activeFeedTab = useNostrStore((s) => s.activeFeedTab)
  const activeListDTag = getListFeedDTag(activeFeedTab)
  const activeInterestDTag = getInterestFeedDTag(activeFeedTab)
  const activeRelaySetDTag = getRelaySetFeedDTag(activeFeedTab)
  const activeListSyncKey = useListsStore((s) => {
    if (activeListDTag) {
      const list = s.lists[activeListDTag]
      if (!list) return s.loading ? 'loading' : 'missing'
      return `${list.dTag}:${list.members.join(',')}`
    }
    if (activeInterestDTag) {
      const setObj = s.interestSets[activeInterestDTag]
      if (!setObj) return s.loading ? 'loading' : 'missing'
      return `interest:${setObj.dTag}:${setObj.items.join(',')}`
    }
    if (activeRelaySetDTag) {
      const setObj = s.relaySets[activeRelaySetDTag]
      if (!setObj) return s.loading ? 'loading' : 'missing'
      return `relayset:${setObj.dTag}:${setObj.items.join(',')}`
    }
    return ''
  })
  const followsLoaded = useNostrStore((s) => s.followsLoaded)
  const follows = useNostrStore((s) => s.follows)
  const followedHashtags = useNostrStore((s) => s.followedHashtags)
  const extendedAuthors = useNostrStore((s) => s.extendedAuthors)
  const forYouHasItems = useNostrStore((s) => s.forYouFeedIds.length > 0)
  const feedRefreshTick = useNostrStore((s) => s.feedRefreshTick)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const forYouIncludeFollows = useSettingsStore((s) => s.forYouIncludeFollows)
  const forYouIncludeExtended = useSettingsStore((s) => s.forYouIncludeExtended)
  const forYouIncludeFavorites = useSettingsStore((s) => s.forYouIncludeFavorites)
  const forYouIncludeTopics = useSettingsStore((s) => s.forYouIncludeTopics)
  const forYouIncludeWotZapped = useSettingsStore((s) => s.forYouIncludeWotZapped)
  const forYouIncludeTrending = useSettingsStore((s) => s.forYouIncludeTrending)
  const forYouTopicOverrides = useSettingsStore((s) => s.forYouTopicOverrides)
  const mutedHashtags = useSettingsStore((s) => s.mutedHashtags)
  const privateMutedHashtags = useSettingsStore((s) => s.privateMutedHashtags)
  const wotMinVouches = useSettingsStore((s) => s.wotMinVouches)
  const outboxRoutingEnabled = useSettingsStore((s) => s.outboxRoutingEnabled)
  const wotEntries = useWotStore((s) => s.entries)
  const wotHydrated = useWotStore((s) => s.hydrated)
  const wotUpdatedAt = useWotStore((s) => s.updatedAt)
  // Enabled For You topic tags (per-hashtag chips; muted hashtags always excluded) — part of the
  // mix key so toggling a topic re-subscribes the feed query.
  const forYouTopicKey = useMemo(() => {
    if (activeFeedTab !== 'foryou') return ''
    const muted = new Set(
      [...mutedHashtags, ...privateMutedHashtags].map((t) => String(t || '').trim().toLowerCase()),
    )
    const enabled = followedHashtags.filter((raw) => {
      const tag = String(raw || '').trim().toLowerCase()
      return Boolean(tag) && !muted.has(tag) && forYouTopicOverrides[tag] !== false
    })
    return hashStringSet(enabled)
  }, [activeFeedTab, followedHashtags, mutedHashtags, privateMutedHashtags, forYouTopicOverrides])
  const forYouMixKey =
    activeFeedTab === 'foryou'
      ? `${forYouIncludeFollows}:${forYouIncludeExtended}:${forYouIncludeFavorites}:${forYouIncludeWotZapped}:${forYouIncludeTrending}:${forYouTopicKey}`
      : ''
  const toastMessage = useNostrStore((s) => s.toastMessage)
  const setToast = useNostrStore((s) => s.setToast)

  useEffect(() => {
    void useNostrStore.getState().hydrateProfilesFromCache()
    void restoreSession()
    const unsubPool = initPoolListener()
    const unsubLive = subscribeLiveDiscovery()
    const unsubLiveness = useNostrStore.getState().startLivenessWatcher()
    const unsubSystemTheme = subscribeSystemThemeChange(() => {
      const s = useSettingsStore.getState()
      return {
        theme: s.themeId,
        mode: s.themeMode,
        accent: s.themeAccent,
        ...(s.themeOledBlack ? { oledBlack: true } : {}),
        ...(s.themeFontScale !== 'default' ? { fontScale: s.themeFontScale } : {}),
      }
    })
    return () => {
      unsubSystemTheme()
      unsubLiveness()
      unsubPool()
      unsubLive()
    }
  }, [restoreSession, initPoolListener, subscribeLiveDiscovery])

  useEffect(() => {
    if (pubkey) {
      void useWotStore.getState().hydrateForUser(pubkey)
      void loadUserGraph(pubkey)
      void useListsStore.getState().fetchOwnLists(pubkey)
    } else {
      useWotStore.getState().resetSession()
      useListsStore.getState().resetLists()
    }
  }, [pubkey, loadUserGraph])

  useEffect(() => {
    useNostrStore
      .getState()
      .setExtendedAuthors(getWotAuthorsForThreshold(wotEntries, wotMinVouches, 250))
  }, [wotEntries, wotMinVouches])

  useEffect(() => {
    if (!pubkey || !followsLoaded || !wotHydrated) return
    void useWotStore.getState().recordDailySnapshot(pubkey, follows.length)
  }, [pubkey, followsLoaded, follows.length, wotHydrated, wotUpdatedAt, wotMinVouches])

  // Background stale-while-revalidate 2-hop WoT crawl after initial load settles
  useEffect(() => {
    if (!sessionRestored || !pubkey || !followsLoaded || follows.length === 0) return
    const timer = setTimeout(() => {
      const relays = [...new Set([...useSettingsStore.getState().getReadRelays(), ...userReadRelays])]
      void useWotStore.getState().refreshWotGraph({
        ownerPubkey: pubkey,
        follows,
        relays,
        force: false,
      })
    }, 2500)
    return () => clearTimeout(timer)
  }, [sessionRestored, pubkey, followsLoaded, follows, userReadRelays])

  // Keep active feed subscribed globally with order-independent keys so re-ordered arrays never tear down WS sockets
  useStableFeedSubscription({
    sessionRestored,
    activeFeedTab,
    pubkey,
    followsLoaded,
    follows,
    userReadRelays,
    followedHashtags,
    extendedAuthors,
    freezeExtendedAuthors: activeFeedTab === 'foryou' && forYouHasItems,
    outboxRoutingEnabled,
    forYouMixKey,
    activeListSyncKey,
    feedRefreshTick,
    subscribeFeed,
  })

  // Keep notifications subscribed globally while signed in so unread badge updates live on every page
  useEffect(() => {
    if (!pubkey) return
    return subscribeNotifications(pubkey)
  }, [pubkey, userReadRelays, subscribeNotifications])

  // Keep NIP-17 DMs subscribed globally while signed in with NIP-44 capability so unread Chat badges stay live
  useEffect(() => {
    if (!pubkey || !signer?.canEncrypt) return
    return subscribeDms()
  }, [pubkey, signer, userReadRelays, subscribeDms])

  // Lazily resume Marmot MLS in background ONLY if this browser already has a persisted Marmot identity
  useEffect(() => {
    if (!sessionRestored || !pubkey || !signer?.canEncrypt) return
    const timer = setTimeout(() => {
      void import('./lib/store/useMarmotStore')
        .then((mod) => {
          if (mod.hasLocalMarmotProfile(pubkey) && mod.useMarmotStore.getState().status === 'idle') {
            void mod.useMarmotStore.getState().initMarmot()
          }
        })
        .catch(() => {})
    }, 1500)
    return () => clearTimeout(timer)
  }, [sessionRestored, pubkey, signer])

  useEffect(() => {
    if (!toastMessage) return
    const t = setTimeout(() => setToast(null), 3500)
    return () => clearTimeout(t)
  }, [toastMessage, setToast])

  // Warm the Chat chunk during browser idle so the first hop into Chat never flashes Loading…
  useEffect(() => {
    if (typeof window === 'undefined') return
    let cancelled = false
    const warm = () => {
      if (!cancelled) void preloadMessagesPage().catch(() => {})
    }
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(warm, { timeout: 3000 })
      return () => {
        cancelled = true
        window.cancelIdleCallback(id)
      }
    }
    const timer = window.setTimeout(warm, 2000)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [])

  return (
    <ErrorBoundary>
      <BrowserRouter>
        <>
        <Layout>
          <Suspense
            fallback={
              <div className="flex items-center justify-center py-16 text-sm text-fw-muted">
                Loading…
              </div>
            }
          >
            <Routes>
              <Route path="/" element={<FeedPage />} />
              <Route path="/share" element={<ShareTargetRoute />} />
              <Route path="/e/:eventId" element={<ThreadPage />} />
              <Route path="/p/:pubkey" element={<ProfilePage />} />
              <Route path="/notifications" element={<NotificationsPage />} />
              <Route path="/chat" element={<MessagesPage />} />
              <Route path="/chat/:peerPubkey" element={<MessagesPage />} />
              <Route path="/arcade" element={<ArcadePage />} />
              <Route path="/messages" element={<MessagesPage />} />
              <Route path="/messages/:peerPubkey" element={<MessagesPage />} />
              <Route path="/search" element={<SearchPage />} />
              <Route path="/bookmarks" element={<BookmarksPage />} />
              <Route path="/drafts" element={<DraftsPage />} />
              <Route path="/lists" element={<ListsPage />} />
              <Route path="/lists/:setType/:dTag" element={<SetDetailPage />} />
              <Route path="/lists/:dTag" element={<ListDetailPage />} />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/live" element={<LiveDirectoryPage />} />
              <Route path="/live/:naddr" element={<LiveStreamPage />} />
              <Route path="/wot" element={<WotPage />} />
              <Route path="/mini" element={<MiniCompanionPage />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Routes>
          </Suspense>
        </Layout>
        <SwcPairingBridge />
        </>
      </BrowserRouter>
    </ErrorBoundary>
  )
}
