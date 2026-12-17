import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import {
  createFeedLivenessWatcher,
  createMultiDomainLivenessWatcher,
  DROP_DEBOUNCE_MS,
  FOREGROUND_HEALTH_CHECK_MS,
  WAKE_RESYNC_HIDDEN_MS,
} from '../nostr/feedLiveness'
import { FireWispPool, type RelaySubscribeFn } from '../nostr/pool'
import { RelayHealthTracker } from '../nostr/relayHealth'
import { startOutboxFeedSubscription } from '../nostr/outboxRouter'
import { buildNotificationsInboxQuery } from '../nostr/publishOutbox'
import { startLiveStreamSubscription } from '../nostr/liveStreamSub'

function signed(
  sk: Uint8Array,
  kind: number,
  content: string,
  tags: string[][] = [],
  createdAt = Math.floor(Date.now() / 1000),
): Event {
  return finalizeEvent({ kind, content, tags, created_at: createdAt }, sk)
}

function installMockDocument() {
  let visState: DocumentVisibilityState = 'visible'
  const listeners = new Map<string, Set<() => void>>()
  const mockDoc = {
    get visibilityState() {
      return visState
    },
    addEventListener(type: string, fn: () => void) {
      if (!listeners.has(type)) listeners.set(type, new Set())
      listeners.get(type)!.add(fn)
    },
    removeEventListener(type: string, fn: () => void) {
      listeners.get(type)?.delete(fn)
    },
  }
  const origDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'document')
  Object.defineProperty(globalThis, 'document', {
    value: mockDoc,
    configurable: true,
    writable: true,
  })
  return {
    setVisibility(next: DocumentVisibilityState) {
      visState = next
      listeners.get('visibilitychange')?.forEach((fn) => fn())
    },
    restore() {
      if (origDescriptor) {
        Object.defineProperty(globalThis, 'document', origDescriptor)
      } else {
        delete (globalThis as { document?: unknown }).document
      }
    },
  }
}

describe('Part #3.2 Feed Stability Pass (F1-F5)', () => {
  let mockDoc: ReturnType<typeof installMockDocument> | null = null

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    mockDoc?.restore()
    mockDoc = null
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // F1: Foreground idle drop + wake-up resync
  it('FeedLivenessWatcher triggers resync on sustained relay drop and on foreground idle dead sockets', async () => {
    const openSet = new Set(['wss://r1.example.com', 'wss://r2.example.com'])
    const resyncCalls: Array<{ reason: string; dead: string[] }> = []

    const watcher = createFeedLivenessWatcher({
      getActiveRelays: () => ['wss://r1.example.com', 'wss://r2.example.com'],
      isRelayOpen: (url) => openSet.has(url),
      onResyncRequired: (reason, dead) => resyncCalls.push({ reason, dead }),
    })

    // 1. Relay r1 drops and stays closed past DROP_DEBOUNCE_MS (2.5s) -> triggers relay-drop resync
    openSet.delete('wss://r1.example.com')
    watcher.notifyRelayDrop('wss://r1.example.com')
    await vi.advanceTimersByTimeAsync(DROP_DEBOUNCE_MS + 50)

    expect(resyncCalls).toHaveLength(1)
    expect(resyncCalls[0].reason).toBe('relay-drop')
    expect(resyncCalls[0].dead).toEqual(['wss://r1.example.com'])

    // 2. Both relays later go silently dead while window stays open -> foreground audit catches it
    openSet.clear()
    await vi.advanceTimersByTimeAsync(FOREGROUND_HEALTH_CHECK_MS + 100)
    expect(resyncCalls.some((c) => c.reason === 'idle-audit')).toBe(true)

    watcher.dispose()
  })

  // F1: Wake from hidden tab >= 45s triggers visibility resync
  it('FeedLivenessWatcher triggers visibility resync when tab returns after >= 45s hidden', () => {
    mockDoc = installMockDocument()
    let fakeNow = 100_000

    const resyncs: string[] = []
    const watcher = createFeedLivenessWatcher({
      getActiveRelays: () => ['wss://r1.example.com'],
      isRelayOpen: () => true,
      onResyncRequired: (reason) => resyncs.push(reason),
      now: () => fakeNow,
    })

    mockDoc.setVisibility('hidden')
    fakeNow += WAKE_RESYNC_HIDDEN_MS + 5_000
    mockDoc.setVisibility('visible')

    expect(resyncs).toEqual(['visibility'])
    watcher.dispose()
  })

  // F2: Instant cancellation on hung handshake + onclose rate-limit/failure health penalties + 6s hung timeout
  it('subscribeVerified cancels hung handshakes immediately and records health penalties on CLOSED/timeout', async () => {
    let delayedHandleClosed = false
    let resolveDelayedOpen!: (h: { close: () => void }) => void

    const mockSub: RelaySubscribeFn = (url, _filters, cbs) => {
      if (url === 'wss://hung-handshake.example.com') {
        return new Promise((res) => {
          resolveDelayedOpen = res
        })
      }
      if (url === 'wss://ratelimit.example.com') {
        setTimeout(() => cbs.onclose(['rate-limited: too many concurrent REQs']), 20)
        return Promise.resolve({ close: vi.fn() })
      }
      // Silent zombie relay: connects, never emits event or EOSE
      return Promise.resolve({ close: vi.fn() })
    }

    const pool = new FireWispPool({ subscribeRelayImpl: mockSub })
    const health = new RelayHealthTracker()
    const dropped: string[] = []

    // 1. Instant abort before hung handshake resolves
    const abort = new AbortController()
    const h = pool.subscribeVerified(
      ['wss://hung-handshake.example.com'],
      { kinds: [1], limit: 10 },
      { onevent: () => {}, signal: abort.signal },
    )
    abort.abort()
    resolveDelayedOpen({
      close: () => {
        delayedHandleClosed = true
      },
    })
    await Promise.resolve()
    expect(delayedHandleClosed).toBe(true)
    h.close()

    // 2. Live outbox sub penalizes rate-limited relay onclose AND silent zombie after 6s
    const livePlan = new Map<string, Filter[]>([
      ['wss://ratelimit.example.com', [{ kinds: [1], authors: ['a'.repeat(64)], limit: 20 }]],
      ['wss://zombie.example.com', [{ kinds: [1], authors: ['b'.repeat(64)], limit: 20 }]],
    ])

    const sub = startOutboxFeedSubscription({
      livePlanByRelay: livePlan,
      oneShotPlanByRelay: new Map(),
      isAllowedEvent: () => true,
      onInitialBatchFlush: () => {},
      onLivePostEoseEvent: () => {},
      onHydrateEngagements: () => {},
      onLoadingCleared: () => {},
      onRelayDrop: (url) => dropped.push(url),
      pool,
      health,
    })

    await vi.advanceTimersByTimeAsync(50)
    expect(health.isInCooldown('wss://ratelimit.example.com')).toBe(true)
    expect(dropped).toContain('wss://ratelimit.example.com')

    await vi.advanceTimersByTimeAsync(6_100)
    expect(health.isInCooldown('wss://zombie.example.com')).toBe(true)
    expect(dropped).toContain('wss://zombie.example.com')
    sub.close()
  })

  // F4 + S4: Hidden reply in first 50ms flush must NOT prematurely clear loadingFeed
  it('does not clear loadingFeed on an early batch containing only hidden replies, clearing once a visible note arrives', async () => {
    const sk = generateSecretKey()
    const hiddenReply = signed(sk, 1, 'reply', [['e', 'f'.repeat(64)]], 500)
    const visiblePost = signed(sk, 1, 'top-level post', [], 501)

    const mockSub: RelaySubscribeFn = async (_url, _filters, cbs) => {
      setTimeout(() => cbs.onevent(hiddenReply), 10)
      setTimeout(() => cbs.onevent(visiblePost), 150)
      return { close: vi.fn() }
    }

    const pool = new FireWispPool({ subscribeRelayImpl: mockSub })
    const clearEvents: boolean[] = []

    const sub = startOutboxFeedSubscription({
      livePlanByRelay: new Map([
        ['wss://r1.example.com', [{ kinds: [1], authors: [hiddenReply.pubkey], limit: 20 }]],
      ]),
      oneShotPlanByRelay: new Map(),
      isAllowedEvent: () => true,
      isVisibleNote: (ev) => !ev.tags.some((t) => t[0] === 'e' && t[3] !== 'mention'),
      onInitialBatchFlush: (_evs, clearLoading) => clearEvents.push(clearLoading),
      onLivePostEoseEvent: () => {},
      onHydrateEngagements: () => {},
      onLoadingCleared: () => {},
      pool,
    })

    // First 50ms flush holds only hiddenReply -> clearLoading MUST be false
    await vi.advanceTimersByTimeAsync(80)
    expect(clearEvents).toEqual([false])

    // Next flush at ~200ms holds visiblePost -> clearLoading becomes true
    await vi.advanceTimersByTimeAsync(150)
    expect(clearEvents).toEqual([false, true])
    sub.close()
  })
})

describe('Part #3.2 — Notifications, LiveStream NIP-53 & Intentional Close (N1-N2, L1-L3)', () => {
  let mockDoc: ReturnType<typeof installMockDocument> | null = null

  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    mockDoc?.restore()
    mockDoc = null
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // N1: Independent domain isolation across feed (outbox), notifications (inbox), and livestream
  it('isolates relay-drop recovery by domain: inbox drop resyncs notifications without churning feed or livestream', async () => {
    const openRelays = new Set([
      'wss://outbox1.example.com',
      'wss://outbox2.example.com',
      'wss://inbox1.example.com',
      'wss://stream1.example.com',
    ])

    const feedResyncs: string[] = []
    const notifResyncs: string[] = []
    const streamResyncs: string[] = []

    const watcher = createMultiDomainLivenessWatcher({
      isRelayOpen: (url) => openRelays.has(url),
    })

    const unregFeed = watcher.registerDomain({
      id: 'feed',
      getRelays: () => ['wss://outbox1.example.com', 'wss://outbox2.example.com'],
      onResync: (reason) => feedResyncs.push(reason),
    })
    const unregNotif = watcher.registerDomain({
      id: 'notifications',
      getRelays: () => ['wss://inbox1.example.com'],
      onResync: (reason) => notifResyncs.push(reason),
    })
    const unregStream = watcher.registerDomain({
      id: 'livestream',
      getRelays: () => ['wss://stream1.example.com'],
      onResync: (reason) => streamResyncs.push(reason),
    })

    // 1. Inbox relay drops while outbox & stream sockets remain healthy
    openRelays.delete('wss://inbox1.example.com')
    watcher.notifyRelayDrop('notifications', 'wss://inbox1.example.com')
    await vi.advanceTimersByTimeAsync(DROP_DEBOUNCE_MS + 50)

    expect(notifResyncs).toEqual(['relay-drop'])
    expect(feedResyncs).toEqual([])
    expect(streamResyncs).toEqual([])

    // 2. If nostr-tools enableReconnect restores an outbox socket within 2.5s, do NOT escalate
    openRelays.delete('wss://outbox1.example.com')
    watcher.notifyRelayDrop('feed', 'wss://outbox1.example.com')
    await vi.advanceTimersByTimeAsync(1_000)
    openRelays.add('wss://outbox1.example.com')
    await vi.advanceTimersByTimeAsync(DROP_DEBOUNCE_MS)
    expect(feedResyncs).toEqual([])

    unregFeed()
    unregNotif()
    unregStream()
    watcher.dispose()
  })

  // N2: Seamless notifications inbox resync closes prior #p handle and deduplicates replayed IDs
  it('resyncing notifications closes prior #p handle, applies 60s since overlap, and prevents phantom unread triggers', async () => {
    const skMe = generateSecretKey()
    const mePub = getPublicKey(skMe)
    const skAlice = generateSecretKey()
    const skBob = generateSecretKey()

    const oldReadReply = signed(skAlice, 1, 'already read reply', [['p', mePub]], 2_000)
    const newMissedReply = signed(skBob, 1, 'missed while asleep', [['p', mePub]], 2_090)

    const closedHandles: number[] = []
    const seenFilters: Filter[] = []
    let subSeq = 0

    const mockSub: RelaySubscribeFn = async (_url, filters, cbs) => {
      const id = ++subSeq
      seenFilters.push(filters[0])

      if (id === 1) {
        setTimeout(() => {
          cbs.onevent(oldReadReply)
          cbs.oneose()
        }, 10)
      } else {
        setTimeout(() => {
          cbs.onevent(oldReadReply)
          cbs.onevent(newMissedReply)
          cbs.oneose()
        }, 10)
      }
      return { close: () => closedHandles.push(id) }
    }

    const pool = new FireWispPool({ subscribeRelayImpl: mockSub })

    const knownEvents: Record<string, Event> = {}
    const notificationIds: string[] = []
    const unreadIds: string[] = []
    let lastReadNotificationsAt = 1_500
    let activeHandle = null as { close: () => void } | null

    const subscribeNotifications = (opts: { preserveState?: boolean; since?: number } = {}) => {
      activeHandle?.close()
      const { relays, filter } = buildNotificationsInboxQuery({
        ownPubkey: mePub,
        userReadRelays: ['wss://inbox1.example.com'],
        limit: opts.preserveState ? 40 : 80,
      })
      if (opts.since !== undefined) filter.since = opts.since

      const abort = new AbortController()
      const handle = pool.subscribeVerified(relays, filter, {
        signal: abort.signal,
        onevent: (ev) => {
          const mutable = ev as Event
          const alreadyKnown = Boolean(knownEvents[mutable.id])
          knownEvents[mutable.id] = mutable
          if (!notificationIds.includes(mutable.id)) notificationIds.push(mutable.id)
          if (!alreadyKnown && mutable.pubkey !== mePub && mutable.created_at > lastReadNotificationsAt) {
            unreadIds.push(mutable.id)
          }
        },
      })
      activeHandle = {
        close: () => {
          abort.abort()
          handle.close()
        },
      }
    }

    subscribeNotifications({ preserveState: false })
    await vi.advanceTimersByTimeAsync(30)
    expect(unreadIds).toEqual([oldReadReply.id])

    unreadIds.length = 0
    lastReadNotificationsAt = 2_010

    const newestTs = notificationIds.reduce((m, id) => Math.max(m, knownEvents[id].created_at), 0)
    subscribeNotifications({ preserveState: true, since: newestTs - 60 })
    await vi.advanceTimersByTimeAsync(30)

    expect(closedHandles).toEqual([1])
    expect(seenFilters[1].since).toBe(1_940)
    expect(seenFilters[1].limit).toBe(40)
    expect(unreadIds).toEqual([newMissedReply.id])

    activeHandle?.close()
  })

  // L1 + L2: Split NIP-53 LiveStreamPage subscription preserves unclamped kind:30311 & 30s chat overlap
  it('splits kind:30311 metadata (no since) from kind:1311 chat (since = newestChatTs - 30) across liveness resyncs', async () => {
    mockDoc = installMockDocument()
    let fakeNow = 500_000

    const skHost = generateSecretKey()
    const hostPub = getPublicKey(skHost)
    const skViewer = generateSecretKey()
    const dTag = 'firewisp-live-1'
    const streamCoord = `30311:${hostPub}:${dTag}`

    const liveMetaEv = signed(
      skHost,
      30311,
      '',
      [
        ['d', dTag],
        ['status', 'live'],
      ],
      3_000,
    )
    const endedSkewedMetaEv = signed(
      skHost,
      30311,
      '',
      [
        ['d', dTag],
        ['status', 'ended'],
      ],
      3_010,
    )
    const chatMsg1 = signed(skViewer, 1311, 'gm stream!', [['a', streamCoord]], 3_050)
    const chatMsg2 = signed(skViewer, 1311, 'zap incoming', [['a', streamCoord]], 3_080)

    const recordedFilters: Filter[] = []
    let metaRound = 0
    let chatRound = 0

    const mockSub: RelaySubscribeFn = async (_url, filters, cbs) => {
      const f = filters[0]
      recordedFilters.push(f)

      if (f.kinds?.includes(30311)) {
        metaRound++
        const ev = metaRound === 1 ? liveMetaEv : endedSkewedMetaEv
        setTimeout(() => {
          cbs.onevent(ev)
          cbs.oneose()
        }, 10)
      } else {
        chatRound++
        setTimeout(() => {
          if (chatRound === 1) {
            cbs.onevent(chatMsg1)
          } else {
            cbs.onevent(chatMsg1)
            cbs.onevent(chatMsg2)
          }
          cbs.oneose()
        }, 10)
      }
      return { close: vi.fn() }
    }

    const pool = new FireWispPool({ subscribeRelayImpl: mockSub })
    const watcher = createMultiDomainLivenessWatcher({
      isRelayOpen: () => true,
      now: () => fakeNow,
    })

    const metaUpdates: Event[] = []
    const chatEvents: Event[] = []

    const streamSub = startLiveStreamSubscription({
      streamCoord,
      hostPubkey: hostPub,
      dTag,
      streamRelays: ['wss://stream.example.com'],
      onActivityUpdate: (ev) => metaUpdates.push(ev),
      onChatOrZapBatch: (batch) => chatEvents.push(...batch),
      registerLivenessDomain: (domain) => watcher.registerDomain(domain),
      notifyRelayDrop: (domainId, url) => watcher.notifyRelayDrop(domainId, url),
      pool,
    })

    await vi.advanceTimersByTimeAsync(100)
    expect(metaUpdates.map((e) => e.id)).toEqual([liveMetaEv.id])
    expect(chatEvents.map((e) => e.id)).toEqual([chatMsg1.id])

    mockDoc.setVisibility('hidden')
    fakeNow += WAKE_RESYNC_HIDDEN_MS + 15_000
    mockDoc.setVisibility('visible')

    await vi.advanceTimersByTimeAsync(100)

    const resyncMetaFilter = recordedFilters[2]
    const resyncChatFilter = recordedFilters[3]
    expect(resyncMetaFilter.kinds).toEqual([30311])
    expect(resyncMetaFilter.since).toBeUndefined()

    expect(resyncChatFilter.kinds).toEqual([1311, 9735, 9323])
    expect(resyncChatFilter.since).toBe(3_020)

    expect(metaUpdates.map((e) => e.id)).toEqual([liveMetaEv.id, endedSkewedMetaEv.id])
    expect(chatEvents.map((e) => e.id)).toEqual([chatMsg1.id, chatMsg2.id])

    streamSub.close()
    watcher.dispose()
  })

  // L3: Intentional local close reasons never poison relayHealth; unexpected drops & rate limits do
  it('suppresses intentional close reasons so navigation never benches healthy relays in relayHealth', async () => {
    const callbacksByRelay = new Map<string, { onclose: (reasons?: string[]) => void }>()

    const mockSub: RelaySubscribeFn = async (url, _filters, cbs) => {
      callbacksByRelay.set(url, { onclose: cbs.onclose })
      return {
        close: () => {
          cbs.onclose(['closed by caller'])
        },
      }
    }

    const pool = new FireWispPool({ subscribeRelayImpl: mockSub })
    const health = new RelayHealthTracker()
    const droppedRelays: string[] = []

    const livePlan = new Map<string, Filter[]>([
      ['wss://clean-unmount.example.com', [{ kinds: [1], authors: ['a'.repeat(64)], limit: 20 }]],
      ['wss://unsub-reason.example.com', [{ kinds: [1], authors: ['b'.repeat(64)], limit: 20 }]],
      ['wss://aborted-reason.example.com', [{ kinds: [1], authors: ['c'.repeat(64)], limit: 20 }]],
      ['wss://unexpected-drop.example.com', [{ kinds: [1], authors: ['d'.repeat(64)], limit: 20 }]],
    ])

    const sub = startOutboxFeedSubscription({
      livePlanByRelay: livePlan,
      oneShotPlanByRelay: new Map(),
      isAllowedEvent: () => true,
      onInitialBatchFlush: () => {},
      onLivePostEoseEvent: () => {},
      onHydrateEngagements: () => {},
      onLoadingCleared: () => {},
      onRelayDrop: (url) => droppedRelays.push(url),
      pool,
      health,
    })

    await Promise.resolve()

    callbacksByRelay.get('wss://unsub-reason.example.com')?.onclose(['unsubscribed'])
    callbacksByRelay.get('wss://aborted-reason.example.com')?.onclose(['aborted'])
    expect(health.isInCooldown('wss://unsub-reason.example.com')).toBe(false)
    expect(health.isInCooldown('wss://aborted-reason.example.com')).toBe(false)
    expect(droppedRelays).toEqual([])

    callbacksByRelay.get('wss://unexpected-drop.example.com')?.onclose(['socket closed unexpectedly'])
    expect(health.isInCooldown('wss://unexpected-drop.example.com')).toBe(true)
    expect(droppedRelays).toEqual(['wss://unexpected-drop.example.com'])

    sub.close()
    expect(health.isInCooldown('wss://clean-unmount.example.com')).toBe(false)
    expect(droppedRelays).toEqual(['wss://unexpected-drop.example.com'])
  })
})
