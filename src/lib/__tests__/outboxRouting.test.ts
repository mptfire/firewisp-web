import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import {
  MAX_OUTBOX_SOCKETS,
  MAX_PUBLISH_RELAYS,
  MAX_RELAYS_PER_USER,
} from '../constants'
import {
  parseNip65RelayListEvent,
  RelayHealthTracker,
  sanitizeOutboxRelayUrl,
  type CachedRelayList,
} from '../nostr/relayHealth'
import {
  computeDeltaOutboxPlan,
  computeOutboxChunkLimit,
  MAX_LIVE_REQS_PER_RELAY,
  planOutboxFeedRouting,
  selectEngagementRelays,
  startOutboxFeedSubscription,
} from '../nostr/outboxRouter'
import {
  fetchProfilesAndRelayListsStreamed,
  fetchRelayListsBackfill,
} from '../nostr/outboxFetcher'
import {
  buildNotificationsInboxQuery,
  publishWithOutboxFanout,
  selectPublishRelays,
} from '../nostr/publishOutbox'
import { ProfileLocalCache } from '../nostr/localCache'
import { FireWispPool, type RelaySubscribeFn } from '../nostr/pool'

function signed(
  sk: Uint8Array,
  kind: number,
  content: string,
  tags: string[][] = [],
  createdAt = Math.floor(Date.now() / 1000),
): Event {
  return finalizeEvent({ kind, content, tags, created_at: createdAt }, sk)
}

function makeRelayList(
  pubkey: string,
  write: string[],
  read: string[] = write,
  createdAt = 1_000,
): CachedRelayList {
  return { pubkey, write, read, created_at: createdAt, fetchedAt: Date.now() }
}

function createMultiStoreMockIdb(initialVersion = 1) {
  let dbVersion = initialVersion
  const stores = new Map<string, Map<string, unknown>>()
  if (initialVersion >= 1) {
    stores.set('profiles', new Map())
  }

  const makeStoreApi = (storeName: string, tx: { aborted: boolean }, doneCbs: Array<() => void>) => {
    const map = stores.get(storeName)!
    const finish = () =>
      queueMicrotask(() => {
        if (!tx.aborted) doneCbs.forEach((cb) => cb())
      })
    return {
      createIndex: vi.fn(),
      put(rec: { pubkey: string }) {
        if (!tx.aborted) map.set(rec.pubkey, structuredClone(rec))
        finish()
        return {}
      },
      clear() {
        map.clear()
        finish()
        return {}
      },
      count() {
        const req: { result: number; onsuccess: (() => void) | null } = {
          result: map.size,
          onsuccess: null,
        }
        queueMicrotask(() => {
          req.onsuccess?.()
          finish()
        })
        return req
      },
      getAll() {
        const req: { result: unknown[]; onsuccess: (() => void) | null; onerror: (() => void) | null } = {
          result: Array.from(map.values()).map((v) => structuredClone(v)),
          onsuccess: null,
          onerror: null,
        }
        queueMicrotask(() => {
          req.onsuccess?.()
          finish()
        })
        return req
      },
      index: () => ({
        openCursor: () => {
          const req: { result: null; onsuccess: (() => void) | null } = {
            result: null,
            onsuccess: null,
          }
          queueMicrotask(() => {
            req.onsuccess?.()
            finish()
          })
          return req
        },
      }),
    }
  }

  const mockDb = {
    objectStoreNames: {
      contains: (name: string) => stores.has(name),
    },
    onversionchange: null as (() => void) | null,
    close: vi.fn(),
    createObjectStore(name: string) {
      if (!stores.has(name)) stores.set(name, new Map())
      return { createIndex: vi.fn() }
    },
    transaction(storeNames: string | string[]) {
      const doneCbs: Array<() => void> = []
      const tx: {
        aborted: boolean
        oncomplete: (() => void) | null
        onerror: (() => void) | null
        onabort: (() => void) | null
        abort: () => void
        objectStore: (name: string) => ReturnType<typeof makeStoreApi>
      } = {
        aborted: false,
        oncomplete: null,
        onerror: null,
        onabort: null,
        abort() {
          tx.aborted = true
          tx.onabort?.()
        },
        objectStore: (name: string) => {
          const allowed = Array.isArray(storeNames) ? storeNames : [storeNames]
          if (!allowed.includes(name)) throw new Error(`Store ${name} not in tx`)
          return makeStoreApi(name, tx, doneCbs)
        },
      }
      doneCbs.push(() => {
        if (!tx.aborted && tx.oncomplete) {
          const cb = tx.oncomplete
          tx.oncomplete = null
          cb()
        }
      })
      return tx
    },
  }

  const factory = {
    open(_name: string, requestedVersion: number) {
      const req: {
        result: typeof mockDb
        onupgradeneeded: (() => void) | null
        onsuccess: (() => void) | null
        onerror: (() => void) | null
        onblocked: (() => void) | null
      } = {
        result: mockDb,
        onupgradeneeded: null,
        onsuccess: null,
        onerror: null,
        onblocked: null,
      }
      queueMicrotask(() => {
        if (requestedVersion > dbVersion) {
          dbVersion = requestedVersion
          req.onupgradeneeded?.()
        }
        req.onsuccess?.()
      })
      return req
    },
  } as unknown as IDBFactory

  return { factory, stores }
}

describe('Fire Wisp Speed Pass Part #3 — NIP-65 Outbox Routing', () => {
  beforeEach(() => {
    vi.useRealTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  // 1. SSRF sanitizer & NIP-65 parser
  it('sanitizeOutboxRelayUrl rejects insecure/private/local/credential URLs and caps kind:10002 to 6 read + 6 write', () => {
    expect(sanitizeOutboxRelayUrl('wss://Relay.Primal.Net/')).toBe('wss://relay.primal.net')
    expect(sanitizeOutboxRelayUrl('wss://alice.nostr.de/relay/')).toBe('wss://alice.nostr.de/relay')
    expect(sanitizeOutboxRelayUrl('wss://relay.example.com:8443/')).toBe('wss://relay.example.com:8443')

    const rejected = [
      'ws://relay.primal.net',
      'https://relay.primal.net',
      'wss://localhost',
      'wss://sub.localhost',
      'wss://printer.local',
      'wss://db.internal',
      'wss://intranet',
      'wss://127.0.0.1',
      'wss://10.0.0.5',
      'wss://172.16.0.1',
      'wss://192.168.1.10',
      'wss://169.254.169.254',
      'wss://[::1]',
      'wss://[fc00::1]',
      'wss://[fe80::1]',
      'wss://[::ffff:127.0.0.1]',
      'wss://user:pass@relay.primal.net',
      'wss://relay.primal.net/?token=123',
      'wss://relay.primal.net/#frag',
    ]
    for (const bad of rejected) {
      expect(sanitizeOutboxRelayUrl(bad), `expected reject: ${bad}`).toBeNull()
    }

    const sk = generateSecretKey()
    const tags: string[][] = Array.from({ length: 12 }, (_, i) => [
      'r',
      `wss://r${i}.example.com/`,
    ])
    tags.push(['r', 'wss://127.0.0.1/'])
    const ev = signed(sk, 10002, '', tags, 500)
    const parsed = parseNip65RelayListEvent(ev, 999)

    expect(parsed).not.toBeNull()
    expect(parsed!.read).toHaveLength(MAX_RELAYS_PER_USER)
    expect(parsed!.write).toHaveLength(MAX_RELAYS_PER_USER)
    expect(parsed!.write).not.toContain('wss://127.0.0.1')
  })

  // 2. Greedy set-cover respects MAX_OUTBOX_SOCKETS, MAX_LIVE_REQS_PER_RELAY, direct priority, and fallback
  it('planOutboxFeedRouting enforces socket cap, <= 3 REQs/socket, direct-follow priority, mute exclusion, and fallback', () => {
    const follows = Array.from({ length: 300 }, (_, i) => (i + 1).toString(16).padStart(64, '0'))
    const wot = Array.from({ length: 1_100 }, (_, i) => (i + 10_000).toString(16).padStart(64, '0'))
    const mutedPk = follows[0]

    const relayLists: Record<string, CachedRelayList> = {}
    follows.forEach((pk, i) => {
      if (i < 250) {
        const primary = `wss://hub${i % 4}.example.com`
        const secondary = `wss://niche${i % 20}.example.com`
        relayLists[pk] = makeRelayList(pk, [primary, secondary])
      }
    })
    wot.forEach((pk, i) => {
      relayLists[pk] = makeRelayList(pk, [`wss://wot${i % 30}.example.com`])
    })

    const plan = planOutboxFeedRouting({
      directFollows: follows,
      extendedAuthors: wot,
      mutedPubkeys: new Set([mutedPk]),
      relayLists,
      fallbackReadRelays: ['wss://fallback1.example.com', 'wss://fallback2.example.com'],
      getHealthWeight: () => 1.0,
      maxSockets: MAX_OUTBOX_SOCKETS,
    })

    expect(plan.stats.selectedSockets).toBeLessThanOrEqual(MAX_OUTBOX_SOCKETS)
    expect(plan.stats.maxReqsOnAnySocket).toBeLessThanOrEqual(MAX_LIVE_REQS_PER_RELAY)
    expect(plan.stats.fellBackToReadRelays).toBeGreaterThanOrEqual(50)

    for (const filters of plan.livePlanByRelay.values()) {
      for (const f of filters) {
        expect(f.authors ?? []).not.toContain(mutedPk)
      }
    }

    const totalOverflow = Array.from(plan.oneShotPlanByRelay.values())
      .flat()
      .reduce((acc, f) => acc + (f.authors?.length ?? 0), 0)
    expect(totalOverflow).toBe(199)
  })

  // 3. Health circuit breaker skips dead relays and recovers after cooldown
  it('RelayHealthTracker excludes relays in cooldown and restores them after backoff expires', () => {
    const tracker = new RelayHealthTracker()
    const t0 = 10_000

    tracker.recordSuccess('wss://fast.example.com', 120)
    tracker.recordSuccess('wss://slow.example.com', 2_000)
    expect(tracker.getHealthWeight('wss://fast.example.com', t0)).toBeGreaterThan(
      tracker.getHealthWeight('wss://slow.example.com', t0),
    )

    tracker.recordFailure('wss://dead.example.com', t0)
    expect(tracker.isInCooldown('wss://dead.example.com', t0 + 10_000)).toBe(true)
    expect(tracker.getHealthWeight('wss://dead.example.com', t0 + 10_000)).toBe(0)

    const pk = 'a'.repeat(64)
    const plan = planOutboxFeedRouting({
      directFollows: [pk],
      extendedAuthors: [],
      mutedPubkeys: new Set(),
      relayLists: {
        [pk]: makeRelayList(pk, ['wss://dead.example.com', 'wss://fast.example.com']),
      },
      fallbackReadRelays: ['wss://fallback.example.com'],
      getHealthWeight: (u) => tracker.getHealthWeight(u, t0 + 10_000),
    })

    expect(plan.livePlanByRelay.has('wss://dead.example.com')).toBe(false)
    expect(plan.livePlanByRelay.has('wss://fast.example.com')).toBe(true)

    expect(tracker.isInCooldown('wss://dead.example.com', t0 + 31_000)).toBe(false)
    expect(tracker.getHealthWeight('wss://dead.example.com', t0 + 31_000)).toBeGreaterThan(0)
  })

  // 4. Delta catch-up & engagement relay selection (D5 + D6 Option A)
  it('computeDeltaOutboxPlan caps catch-up at 4 relays and selectEngagementRelays caps at 6', () => {
    const fallbackAuthors = Array.from({ length: 10 }, (_, i) => i.toString(16).padStart(64, 'c'))
    const updatedLists: Record<string, CachedRelayList> = {}
    fallbackAuthors.forEach((pk, i) => {
      updatedLists[pk] = makeRelayList(pk, [`wss://niche${i}.example.com`])
    })

    const delta = computeDeltaOutboxPlan({
      previouslyFallbackAuthors: fallbackAuthors,
      activeRelays: new Set(['wss://niche0.example.com']),
      updatedRelayLists: updatedLists,
      getHealthWeight: () => 1.0,
    })

    expect(delta.size).toBe(4)
    expect(delta.has('wss://niche0.example.com')).toBe(false)

    const engagementRelays = selectEngagementRelays({
      userReadRelays: [
        'wss://read1.example.com',
        'wss://read2.example.com',
        'wss://read3.example.com',
        'wss://read4.example.com',
      ],
      noteOriginRelays: [
        'wss://out1.example.com',
        'wss://out1.example.com',
        'wss://out2.example.com',
        'wss://out3.example.com',
        'wss://out4.example.com',
      ],
      getHealthWeight: () => 1.0,
    })

    expect(engagementRelays).toHaveLength(6)
    expect(engagementRelays.slice(0, 3)).toEqual([
      'wss://read1.example.com',
      'wss://read2.example.com',
      'wss://read3.example.com',
    ])
    expect(engagementRelays).toContain('wss://out1.example.com')
  })

  // 5. IDB v1 -> v2 upgrade preserves profiles, stores relay_lists, and clears both atomically under epoch
  it('migrates firewisp_cache_v1 from v1 to v2 preserving profiles and wipes both stores on clear()', async () => {
    const mockIdb = createMultiStoreMockIdb(1)
    const pk1 = '1'.repeat(64)
    mockIdb.stores.get('profiles')!.set(pk1, {
      pubkey: pk1,
      name: 'Existing v1 Profile',
      updatedAt: 100,
      cachedAt: 100,
    })

    const cache = new ProfileLocalCache({ indexedDBFactory: mockIdb.factory })
    const existingProfiles = await cache.getAll()
    expect(existingProfiles.find((p) => p.pubkey === pk1)?.name).toBe('Existing v1 Profile')
    expect(mockIdb.stores.has('relay_lists')).toBe(true)

    cache.queueRelayLists([
      makeRelayList(pk1, ['wss://alice.nostr.de/', 'wss://127.0.0.1/']),
    ])
    await cache.flush()

    const loadedLists = await cache.loadAllRelayLists()
    expect(loadedLists[pk1]?.write).toEqual(['wss://alice.nostr.de'])

    const prevEpoch = cache.getEpoch()
    await cache.clear()
    expect(cache.getEpoch()).toBe(prevEpoch + 1)
    expect(await cache.getAll()).toEqual([])
    expect(await cache.loadAllRelayLists()).toEqual({})
  })

  // 6. Piggybacked [0, 10002] discovery & background backfill
  it('piggybacks kind:10002 onto profile batches in 1 REQ and splits results cleanly', async () => {
    const sk = generateSecretKey()
    const pk = getPublicKey(sk)
    const profileEv = signed(sk, 0, JSON.stringify({ name: 'Alice' }), [], 200)
    const relayListEv = signed(sk, 10002, '', [['r', 'wss://alice.nostr.de', 'write']], 200)

    const seenFilters: Filter[][] = []
    const mockSub: RelaySubscribeFn = async (_url, filters, cbs) => {
      seenFilters.push(filters)
      setTimeout(() => {
        cbs.onevent(profileEv)
        cbs.onevent(relayListEv)
        cbs.oneose()
      }, 5)
      return { close: () => {} }
    }

    const pool = new FireWispPool({ subscribeRelayImpl: mockSub })
    const gotProfiles: Event[] = []
    const gotLists: CachedRelayList[] = []

    await fetchProfilesAndRelayListsStreamed({
      pubkeys: [pk],
      userReadRelays: [],
      existingProfiles: {},
      existingRelayLists: {},
      inFlightPubkeys: new Set(),
      pool,
      onProfileBatch: (evs) => gotProfiles.push(...evs),
      onRelayListsUpdated: (lists) => gotLists.push(...lists),
    })

    expect(seenFilters[0][0].kinds).toEqual([0, 10002])
    expect(gotProfiles.map((e) => e.id)).toEqual([profileEv.id])
    expect(gotLists[0]?.write).toEqual(['wss://alice.nostr.de'])

    const skipped = await fetchRelayListsBackfill({
      pubkeys: [pk],
      existingRelayLists: { [pk]: gotLists[0] },
      onRelayListsUpdated: () => {
        throw new Error('Should skip fresh cached relay list')
      },
      pool,
    })
    expect(skipped).toEqual([])
  })

  // 7. Per-relay outbox subscription quorum ignores 1 hung niche relay
  it('startOutboxFeedSubscription clears loading via EOSE quorum even if 1 niche relay hangs', async () => {
    vi.useFakeTimers()
    const sk = generateSecretKey()
    const note = signed(sk, 1, 'from fast relay', [], 500)

    const mockPool = new FireWispPool()
    vi.spyOn(mockPool, 'subscribeVerified').mockImplementation((relays, _filter, handlers) => {
      const url = relays[0]
      if (url !== 'wss://hung.example.com') {
        setTimeout(() => {
          if (url === 'wss://fast1.example.com') handlers.onevent(note)
          handlers.oneose?.()
        }, 40)
      }
      return { close: vi.fn() }
    })

    let loadingCleared = false
    const flushed: Event[] = []
    const livePlan = new Map<string, Filter[]>([
      ['wss://fast1.example.com', [{ kinds: [1], authors: [note.pubkey], limit: 20 }]],
      ['wss://fast2.example.com', [{ kinds: [1], authors: ['b'.repeat(64)], limit: 20 }]],
      ['wss://fast3.example.com', [{ kinds: [1], authors: ['c'.repeat(64)], limit: 20 }]],
      ['wss://hung.example.com', [{ kinds: [1], authors: ['d'.repeat(64)], limit: 20 }]],
    ])

    const sub = startOutboxFeedSubscription({
      livePlanByRelay: livePlan,
      oneShotPlanByRelay: new Map(),
      isAllowedEvent: () => true,
      onInitialBatchFlush: (evs, clear) => {
        flushed.push(...evs)
        if (clear) loadingCleared = true
      },
      onLivePostEoseEvent: () => {},
      onHydrateEngagements: () => {},
      onLoadingCleared: () => {
        loadingCleared = true
      },
      pool: mockPool,
    })

    await vi.advanceTimersByTimeAsync(500)
    expect(loadingCleared).toBe(true)
    expect(flushed.map((e) => e.id)).toEqual([note.id])
    sub.close()
  })

  // 8. NIP-65 inbox fan-out publishing & notifications inbox query
  it('selectPublishRelays and publishWithOutboxFanout confirm on first write relay and fan out to recipient inboxes capped at 10', async () => {
    const skMe = generateSecretKey()
    const mePub = getPublicKey(skMe)
    const alicePub = getPublicKey(generateSecretKey())
    const bobPub = getPublicKey(generateSecretKey())

    const replyEv = signed(
      skMe,
      1,
      'replying to Alice and Bob',
      [
        ['p', bobPub],
        ['p', alicePub],
      ],
      300,
    )

    const relayLists: Record<string, CachedRelayList> = {
      [alicePub]: makeRelayList(alicePub, ['wss://alice.write.com'], ['wss://alice.inbox1.com', 'wss://alice.inbox2.com']),
      [bobPub]: makeRelayList(bobPub, ['wss://bob.write.com'], ['wss://bob.inbox1.com', 'wss://bob.inbox2.com']),
    }

    const sel = selectPublishRelays({
      event: replyEv,
      ownPubkey: mePub,
      userWriteRelays: ['wss://me.write1.com', 'wss://me.write2.com'],
      relayLists,
      replyTargetPubkey: alicePub,
      getHealthWeight: () => 1.0,
    })

    expect(sel.allRelays.length).toBeLessThanOrEqual(MAX_PUBLISH_RELAYS)
    expect(sel.writeRelays).toEqual(['wss://me.write1.com', 'wss://me.write2.com'])
    expect(sel.recipientInboxRelays.slice(0, 2)).toEqual([
      'wss://alice.inbox1.com',
      'wss://alice.inbox2.com',
    ])

    const publishedOrder: string[] = []
    const result = await publishWithOutboxFanout({
      event: replyEv,
      ownPubkey: mePub,
      userWriteRelays: ['wss://me.write1.com'],
      relayLists,
      replyTargetPubkey: alicePub,
      health: new RelayHealthTracker(),
      publishRelayImpl: async (url) => {
        if (url === 'wss://me.write1.com') {
          publishedOrder.push(url)
          return
        }
        await new Promise((r) => setTimeout(r, 30))
        publishedOrder.push(url)
      },
    })

    expect(result.confirmed).toBe(true)
    expect(result.confirmedRelay).toBe('wss://me.write1.com')

    const settled = await result.allSettled
    expect(settled.succeeded).toContain('wss://alice.inbox1.com')
    expect(settled.failed).toEqual([])

    const inbox = buildNotificationsInboxQuery({
      ownPubkey: mePub,
      userReadRelays: ['wss://me.inbox.com'],
    })
    expect(inbox.relays).toEqual(['wss://me.inbox.com'])
    expect(inbox.filter['#p']).toEqual([mePub])
  })

  // Part #3.1 Regression A (Q1 + S1): Cold boot uses up to 4 healthy content fallbacks & skips purplepag.es
  it('cold boot with empty relayLists uses up to 4 healthy content fallbacks and excludes purplepag.es', () => {
    const follows = Array.from({ length: 120 }, (_, i) => (i + 1).toString(16).padStart(64, '0'))

    const plan = planOutboxFeedRouting({
      directFollows: follows,
      extendedAuthors: [],
      mutedPubkeys: new Set(),
      relayLists: {},
      fallbackReadRelays: [
        'wss://purplepag.es',
        'wss://relay.firewisp.de',
        'wss://relay.damus.io',
        'wss://relay.primal.net',
        'wss://nos.lol',
        'wss://extra.example.com',
      ],
      getHealthWeight: () => 1.0,
    })

    expect(plan.livePlanByRelay.has('wss://purplepag.es')).toBe(false)
    expect(plan.livePlanByRelay.size).toBe(4)
    expect(Array.from(plan.livePlanByRelay.keys())).toEqual([
      'wss://relay.firewisp.de',
      'wss://relay.damus.io',
      'wss://relay.primal.net',
      'wss://nos.lol',
    ])
  })

  // Part #3.1 Regression B (Q2 + S3): Dynamic chunk limit scales up for hubs and down for niche relays
  it('scales chunk limit up to 160 for large hub chunks and down to 20 for tiny niche relays', () => {
    expect(computeOutboxChunkLimit(2, 80)).toBe(20)
    expect(computeOutboxChunkLimit(10, 80)).toBe(60)
    expect(computeOutboxChunkLimit(200, 80)).toBe(100)
    expect(computeOutboxChunkLimit(350, 80)).toBe(160)
    expect(computeOutboxChunkLimit(400, 100)).toBe(160)

    const hubFollows = Array.from({ length: 320 }, (_, i) =>
      (i + 1_000).toString(16).padStart(64, '0'),
    )
    const nicheFollow = 'f'.repeat(64)
    const relayLists: Record<string, CachedRelayList> = {}
    for (const pk of hubFollows) {
      relayLists[pk] = makeRelayList(pk, ['wss://hub.example.com'])
    }
    relayLists[nicheFollow] = makeRelayList(nicheFollow, ['wss://niche.example.com'])

    const plan = planOutboxFeedRouting({
      directFollows: [...hubFollows, nicheFollow],
      extendedAuthors: [],
      mutedPubkeys: new Set(),
      relayLists,
      fallbackReadRelays: ['wss://fallback.example.com'],
      getHealthWeight: () => 1.0,
      limitPerRelay: 80,
    })

    expect(plan.livePlanByRelay.get('wss://hub.example.com')?.[0].limit).toBe(160)
    expect(plan.livePlanByRelay.get('wss://niche.example.com')?.[0].limit).toBe(20)
  })

  // Part #3.1 Regression C (Q3 + S2): Slow relay historical backfill merges directly; post-EOSE goes to onLivePostEoseEvent
  it('merges slow-relay historical backfill into onInitialBatchFlush after global quorum, then routes post-EOSE to onLivePostEoseEvent', async () => {
    vi.useFakeTimers()
    const sk = generateSecretKey()
    const fastNote = signed(sk, 1, 'fast note', [], 500)
    const slowHistNote = signed(sk, 1, 'slow historical note', [], 501)
    const slowLiveNote = signed(sk, 1, 'slow live note', [], 502)

    const mockPool = new FireWispPool()
    vi.spyOn(mockPool, 'subscribeVerified').mockImplementation((relays, _filter, handlers) => {
      const url = relays[0]
      if (url === 'wss://slow.example.com') {
        // Arrives at 900ms — AFTER 3 fast relays already triggered global EOSE quorum + 450ms grace
        setTimeout(() => handlers.onevent(slowHistNote), 900)
        setTimeout(() => handlers.oneose?.(), 950)
        // Arrives AFTER slow relay emitted its own EOSE -> truly live
        setTimeout(() => handlers.onevent(slowLiveNote), 1_200)
      } else {
        setTimeout(() => {
          if (url === 'wss://fast1.example.com') handlers.onevent(fastNote)
          handlers.oneose?.()
        }, 40)
      }
      return { close: vi.fn() }
    })

    const directFlushed: string[] = []
    const postEoseLive: string[] = []
    const hydratedIds: string[] = []

    const livePlan = new Map<string, Filter[]>([
      ['wss://fast1.example.com', [{ kinds: [1], authors: [fastNote.pubkey], limit: 20 }]],
      ['wss://fast2.example.com', [{ kinds: [1], authors: ['b'.repeat(64)], limit: 20 }]],
      ['wss://fast3.example.com', [{ kinds: [1], authors: ['c'.repeat(64)], limit: 20 }]],
      ['wss://slow.example.com', [{ kinds: [1], authors: [slowHistNote.pubkey], limit: 20 }]],
    ])

    const sub = startOutboxFeedSubscription({
      livePlanByRelay: livePlan,
      oneShotPlanByRelay: new Map(),
      isAllowedEvent: () => true,
      onInitialBatchFlush: (evs) => directFlushed.push(...evs.map((e) => e.id)),
      onLivePostEoseEvent: (ev) => postEoseLive.push(ev.id),
      onHydrateEngagements: (ids) => hydratedIds.push(...ids),
      onLoadingCleared: () => {},
      pool: mockPool,
    })

    // Global quorum finishes at 40 + 450 = 490ms
    await vi.advanceTimersByTimeAsync(600)
    expect(directFlushed).toEqual([fastNote.id])

    // Slow relay historical note at 900ms merges directly (NOT pendingFeedIds) + hydrates engagement
    await vi.advanceTimersByTimeAsync(700)
    expect(directFlushed).toEqual([fastNote.id, slowHistNote.id])
    expect(postEoseLive).toEqual([slowLiveNote.id])
    expect(hydratedIds).toContain(slowHistNote.id)
    sub.close()
  })

  // Part #3.1 Regression D (Q4): Delta catch-up covers direct follows with only 1 active overlap + broadens backfill relays
  it('delta catch-up still targets direct follows with only 1 active cold-boot overlap and backfill includes read relays', async () => {
    const alice = 'a'.repeat(64)
    const updatedLists: Record<string, CachedRelayList> = {
      [alice]: makeRelayList(alice, ['wss://relay.damus.io', 'wss://alice.nostr.de']),
    }

    const delta = computeDeltaOutboxPlan({
      previouslyFallbackAuthors: [alice],
      activeRelays: new Set(['wss://relay.damus.io']), // only 1 of 2 coverage pips active
      updatedRelayLists: updatedLists,
      directFollows: new Set([alice]),
      getHealthWeight: () => 1.0,
    })

    expect(delta.has('wss://alice.nostr.de')).toBe(true)
    expect(delta.get('wss://alice.nostr.de')?.[0].authors).toEqual([alice])

    // Verify fetchRelayListsBackfill queries user read relays behind indexers (capped at 6)
    const queriedRelays = new Set<string>()
    const mockSub: RelaySubscribeFn = async (url, _filters, cbs) => {
      queriedRelays.add(url)
      setTimeout(() => cbs.oneose(), 5)
      return { close: () => {} }
    }

    await fetchRelayListsBackfill({
      pubkeys: [alice],
      existingRelayLists: {},
      userReadRelays: ['wss://relay.damus.io', 'wss://nos.lol'],
      defaultRelays: ['wss://relay.primal.net'],
      pool: new FireWispPool({ subscribeRelayImpl: mockSub }),
      onRelayListsUpdated: () => {},
    })

    expect(queriedRelays.has('wss://relay.damus.io')).toBe(true)
    expect(queriedRelays.has('wss://nos.lol')).toBe(true)
    expect(queriedRelays.size).toBeLessThanOrEqual(6)
  })
})
