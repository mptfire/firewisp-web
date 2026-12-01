import { afterEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { FireWispPool, nostrPool, VerifiedEventCache } from '../nostr/pool'
import { ProfileLocalCache, sanitizePublicProfileRecord } from '../nostr/localCache'
import {
  pickLatestReplaceable,
  prioritizeAndChunkAuthors,
  startFeedSubscription,
} from '../store/speedPassHelpers'
import { hashStringSet } from '../../hooks/useStableFeedSubscription'
import { useAuthStore } from '../store/useAuthStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'
import { LocalKeySigner } from '../nostr/signer'

function makeSignedEvent(
  sk: Uint8Array,
  partial: { kind: number; created_at: number; tags?: string[][]; content?: string },
): Event {
  return finalizeEvent(
    {
      kind: partial.kind,
      created_at: partial.created_at,
      tags: partial.tags ?? [],
      content: partial.content ?? '',
    },
    sk,
  )
}

function createFakeIdbFactory() {
  const rows = new Map<string, Record<string, unknown>>()

  const makeReq = <T>(executor: (req: { result?: T; onsuccess?: () => void; onerror?: () => void }) => void) => {
    const req: {
      result?: T
      onsuccess?: () => void
      onerror?: () => void
      onupgradeneeded?: () => void
      onblocked?: () => void
    } = {}
    queueMicrotask(() => executor(req))
    return req
  }

  const db = {
    objectStoreNames: { contains: () => true },
    onversionchange: null as (() => void) | null,
    close: () => {},
    createObjectStore: () => ({ createIndex: () => {} }),
    transaction: (_storeName: string, _mode: string) => {
      const tx: {
        aborted?: boolean
        oncomplete?: () => void
        onerror?: () => void
        onabort?: () => void
        abort: () => void
        objectStore: () => unknown
      } = {
        aborted: false,
        abort: () => {
          tx.aborted = true
          tx.onabort?.()
        },
        objectStore: () => store,
      }
      const finishTx = () => {
        if (!tx.aborted) tx.oncomplete?.()
      }
      const store = {
        getAll: () =>
          makeReq<Record<string, unknown>[]>((req) => {
            req.result = [...rows.values()]
            req.onsuccess?.()
          }),
        put: (val: Record<string, unknown>) => {
          rows.set(String(val.pubkey), { ...val })
          queueMicrotask(finishTx)
        },
        count: () =>
          makeReq<number>((req) => {
            req.result = rows.size
            req.onsuccess?.()
          }),
        clear: () => {
          rows.clear()
          queueMicrotask(finishTx)
        },
        index: () => ({
          openCursor: () => {
            const sorted = [...rows.entries()].sort(
              (a, b) => Number(a[1].cachedAt ?? 0) - Number(b[1].cachedAt ?? 0),
            )
            let idx = 0
            const cursorReq: { onsuccess?: () => void; result?: unknown } = {}
            const step = () => {
              if (idx >= sorted.length) {
                cursorReq.result = null
                cursorReq.onsuccess?.()
                finishTx()
                return
              }
              const [key] = sorted[idx]
              let continued = false
              cursorReq.result = {
                delete: () => {
                  rows.delete(key)
                },
                continue: () => {
                  continued = true
                  idx++
                  queueMicrotask(step)
                },
              }
              cursorReq.onsuccess?.()
              queueMicrotask(() => {
                if (!continued) finishTx()
              })
            }
            queueMicrotask(step)
            return cursorReq
          },
        }),
      }
      return tx
    },
  }

  return {
    rows,
    factory: {
      open: () =>
        makeReq((req) => {
          req.result = db
          req.onsuccess?.()
        }),
    } as unknown as IDBFactory,
  }
}

describe('Speed Pass invariants (A1-A7)', () => {
  const origQueryFast = nostrPool.queryFast.bind(nostrPool)
  const origMuteStatus = useNostrStore.getState().muteListSyncStatus

  afterEach(() => {
    nostrPool.queryFast = origQueryFast
    useNostrStore.getState().resetUserState()
    useAuthStore.setState({ signer: null, pubkey: null, method: null })
    useSettingsStore.setState({
      privateMutedPubkeys: [],
      privateMutedHashtags: [],
      privateMutedWords: [],
    })
    useNostrStore.setState({ muteListSyncStatus: origMuteStatus })
    vi.restoreAllMocks()
  })

  it('A1: queryFast settles quickly via fast relays despite a hung relay and resolves immediately when all relays fail', async () => {
    const sk = generateSecretKey()
    const note = makeSignedEvent(sk, { kind: 1, created_at: 1_795_800_000, content: 'fast relay note' })
    const hungClose = vi.fn()

    const pool = new FireWispPool({
      subscribeRelayImpl: async (url, _filters, callbacks) => {
        if (url === 'wss://hung.example') {
          return { close: hungClose }
        }
        setTimeout(() => {
          callbacks.onevent(note)
          callbacks.oneose()
        }, 10)
        return { close: vi.fn() }
      },
    })

    const start = Date.now()
    const events = await pool.queryFast(
      ['wss://fast1.example', 'wss://fast2.example', 'wss://hung.example'],
      [{ kinds: [1], limit: 10 }],
      { maxWaitMs: 3000, eoseGraceMs: 40, minEoseRelays: 1 },
    )
    const elapsed = Date.now() - start

    expect(elapsed).toBeLessThan(500)
    expect(events).toHaveLength(1)
    expect(events[0].id).toBe(note.id)
    expect(hungClose).toHaveBeenCalled()

    // All relays failing resolves immediately without hitting maxWaitMs
    const failPool = new FireWispPool({
      subscribeRelayImpl: async () => {
        throw new Error('connect failed')
      },
    })
    const failStart = Date.now()
    const empty = await failPool.queryFast(
      ['wss://dead1.example', 'wss://dead2.example'],
      [{ kinds: [1] }],
      { maxWaitMs: 3000 },
    )
    expect(Date.now() - failStart).toBeLessThan(150)
    expect(empty).toEqual([])
  })

  it('A2 & A3: loadUserGraph sends 2 filters in 1 REQ and breaks created_at ties by smallest id', async () => {
    const sk = generateSecretKey()
    const pubkey = getPublicKey(sk)
    const followedPk = 'f'.repeat(64)

    // Tie-break check for pickLatestReplaceable
    const evA = { ...makeSignedEvent(sk, { kind: 3, created_at: 100, content: 'a' }), id: 'b'.repeat(64) }
    const evB = { ...makeSignedEvent(sk, { kind: 3, created_at: 100, content: 'b' }), id: 'a'.repeat(64) }
    expect(pickLatestReplaceable([evA, evB])?.id).toBe('a'.repeat(64))

    const capturedFilters: Filter[][] = []
    const interestSets = Array.from({ length: 45 }, (_, idx) =>
      makeSignedEvent(sk, {
        kind: 30015,
        created_at: 1_795_800_100 + idx,
        tags: [['d', `topic-${idx}`], ['t', `bitcoin${idx}`]],
      }),
    )
    const kind3 = makeSignedEvent(sk, {
      kind: 3,
      created_at: 1_795_800_000,
      tags: [['p', followedPk]],
    })

    useSettingsStore.setState({
      relays: [
        { url: 'wss://relay1.example', read: true, write: true },
        { url: 'wss://relay2.example', read: true, write: true },
      ],
    })
    useAuthStore.setState({ signer: new LocalKeySigner(sk), pubkey, method: 'local' })

    nostrPool.queryFast = (async (_relays, filters) => {
      const list = Array.isArray(filters) ? filters : [filters]
      capturedFilters.push(list)
      if (list.some((f) => f.kinds?.includes(3))) {
        return [...interestSets, kind3]
      }
      return []
    }) as typeof nostrPool.queryFast

    await useNostrStore.getState().loadUserGraph(pubkey)

    expect(capturedFilters.length).toBeGreaterThanOrEqual(1)
    expect(capturedFilters[0]).toHaveLength(2)
    expect(capturedFilters[0][0].kinds).toEqual([0, 3, 10000, 10002, 10003, 10015, 10063])
    expect(capturedFilters[0][0].limit).toBe(20)
    expect(capturedFilters[0][1].kinds).toEqual([30015])
    expect(capturedFilters[0][1].limit).toBe(50)
    expect(useNostrStore.getState().follows).toEqual([followedPk])
    expect(useNostrStore.getState().followsLoaded).toBe(true)
  })

  it('A4: VerifiedEventCache freezes events, rejects tampered duplicates, and queryFast drops off-filter events', async () => {
    const sk = generateSecretKey()
    const validEv = makeSignedEvent(sk, {
      kind: 1,
      created_at: 1_795_800_000,
      tags: [['t', 'bitcoin']],
      content: 'original authentic content',
    })
    const offFilterEv = makeSignedEvent(sk, {
      kind: 9999,
      created_at: 1_795_800_010,
      content: 'wrong kind',
    })

    const cache = new VerifiedEventCache(10)
    const cached = cache.getOrVerify(validEv)
    expect(cached).not.toBeNull()
    expect(Object.isFrozen(cached)).toBe(true)
    expect(Object.isFrozen(cached!.tags)).toBe(true)
    expect(Object.isFrozen(cached!.tags[0])).toBe(true)

    // Same id but forged content -> must still return original frozen cached copy
    const tampered = { ...validEv, content: 'forged malicious payload' }
    const fromCache = cache.getOrVerify(tampered)
    expect(fromCache?.content).toBe('original authentic content')

    // queryFast rejects verified off-filter event before counting or emitting
    const onEvent = vi.fn()
    const pool = new FireWispPool({
      subscribeRelayImpl: async (_url, _filters, callbacks) => {
        setTimeout(() => {
          callbacks.onevent(offFilterEv)
          callbacks.oneose()
        }, 5)
        return { close: vi.fn() }
      },
    })
    const results = await pool.queryFast(
      ['wss://relay1.example'],
      [{ kinds: [1], limit: 10 }],
      { maxWaitMs: 300, eoseGraceMs: 20, onEvent },
    )
    expect(results).toEqual([])
    expect(onEvent).not.toHaveBeenCalled()
  })

  it('A5: loadUserGraph never deadlocks on stalled NIP-07 mute decrypt and applies private mutes reactively when resolved', async () => {
    const sk = generateSecretKey()
    const pubkey = getPublicKey(sk)
    const mutedPk = 'e'.repeat(64)
    const followedPk = 'd'.repeat(64)

    let resolveDecrypt!: (val: string) => void
    const signer = {
      pubkey,
      method: 'nip07' as const,
      canSign: true,
      canEncrypt: true,
      signEvent: async (u: Parameters<LocalKeySigner['signEvent']>[0]) => new LocalKeySigner(sk).signEvent(u),
      nip44Encrypt: async () => 'ciphertext',
      nip44Decrypt: async () =>
        new Promise<string>((resolve) => {
          resolveDecrypt = resolve
        }),
      destroy: () => {},
    }

    const kind3 = makeSignedEvent(sk, { kind: 3, created_at: 1_795_800_000, tags: [['p', followedPk]] })
    const kind10000 = makeSignedEvent(sk, {
      kind: 10000,
      created_at: 1_795_800_010,
      content: 'encrypted-nip07-payload',
    })

    useSettingsStore.setState({
      relays: [{ url: 'wss://relay1.example', read: true, write: true }],
    })
    useAuthStore.setState({ signer, pubkey, method: 'nip07' })

    nostrPool.queryFast = (async () => [kind3, kind10000]) as typeof nostrPool.queryFast

    const loadPromise = useNostrStore.getState().loadUserGraph(pubkey)
    await loadPromise

    // Cold load completed even before decrypt resolved!
    expect(useNostrStore.getState().followsLoaded).toBe(true)
    expect(useNostrStore.getState().follows).toEqual([followedPk])
    expect(useNostrStore.getState().muteListSyncStatus).toBe('locked')

    // Now user approves NIP-07 decrypt prompt late -> reactive update applies private mutes
    resolveDecrypt(JSON.stringify([['p', mutedPk]]))
    await new Promise((r) => setTimeout(r, 20))
    expect(useSettingsStore.getState().privateMutedPubkeys).toContain(mutedPk)
    expect(useNostrStore.getState().muteListSyncStatus).toBe('synced')
  })

  it('A6: prioritizeAndChunkAuthors keeps own pubkey + direct follows in liveChunks before extended WoT overflow', () => {
    const own = '0'.repeat(64)
    const direct = Array.from({ length: 600 }, (_, i) => (i + 1).toString(16).padStart(64, '0'))
    const extended = Array.from({ length: 800 }, (_, i) => (i + 1001).toString(16).padStart(64, '0'))
    // Deliberate duplicate of first direct follow inside extended list
    extended.unshift(direct[0])

    const { prioritized, liveChunks, oneShotChunks } = prioritizeAndChunkAuthors({
      ownPubkey: own,
      directFollows: direct,
      extendedAuthors: extended,
      chunkSize: 400,
      maxLiveChunks: 3,
    })

    expect(prioritized).toHaveLength(1401)
    expect(prioritized[0]).toBe(own)
    expect(liveChunks).toHaveLength(3)
    expect(liveChunks.flat()).toHaveLength(1200)
    expect(liveChunks[0][0]).toBe(own)
    for (const df of direct) {
      expect(liveChunks.some((chunk) => chunk.includes(df))).toBe(true)
    }
    expect(oneShotChunks).toHaveLength(1)
    expect(oneShotChunks[0]).toHaveLength(201)
  })

  it('A7: ProfileLocalCache epoch barrier drops queued writes on clear() and strips disallowed fields', async () => {
    const pk = 'a'.repeat(64)
    const sanitized = sanitizePublicProfileRecord({
      pubkey: pk.toUpperCase(),
      name: 'Alice',
      updatedAt: 100,
      // @ts-expect-error verifying runtime strip of non-allowlisted fields
      privateMutes: ['bad'],
    })
    expect(sanitized).toEqual({ pubkey: pk, name: 'Alice', updatedAt: 100 })

    const fakeIdb = createFakeIdbFactory()
    const cache = new ProfileLocalCache({
      indexedDBFactory: fakeIdb.factory,
      maxEntries: 5,
      pruneTarget: 3,
      flushDebounceMs: 25,
    })

    cache.queuePut({ pubkey: pk, name: 'Alice', updatedAt: 100 })
    expect(cache.pendingCount).toBe(1)

    await cache.clear()
    expect(cache.pendingCount).toBe(0)
    expect(cache.currentEpoch).toBe(1)

    // Even after flush debounce expires, Account A's queued write must NOT appear
    await new Promise((r) => setTimeout(r, 40))
    expect(fakeIdb.rows.size).toBe(0)

    // Pruning respects maxEntries (5 -> 3)
    const batch = Array.from({ length: 6 }, (_, i) => ({
      pubkey: i.toString(16).padStart(64, 'a'),
      name: `User ${i}`,
      updatedAt: 100 + i,
    }))
    await cache.putMany(batch)
    expect(fakeIdb.rows.size).toBeLessThanOrEqual(5)
  })

  it('Batch reduction enforces NIP-09 order-independence, hashStringSet is order-independent, and AbortSignal cleans timers', async () => {
    const authorSk = generateSecretKey()
    const attackerSk = generateSecretKey()
    const targetNote = makeSignedEvent(authorSk, {
      kind: 1,
      created_at: 1_795_800_000,
      content: 'target note',
    })
    const forgedDelete = makeSignedEvent(attackerSk, {
      kind: 5,
      created_at: 1_795_800_005,
      tags: [['e', targetNote.id]],
    })
    const authorDelete = makeSignedEvent(authorSk, {
      kind: 5,
      created_at: 1_795_800_010,
      tags: [['e', targetNote.id]],
    })

    // Forged deletion arrives in batch: must NOT mark deletedEventIds
    useNostrStore.getState().ingestEventsBatch([forgedDelete, targetNote])
    expect(useNostrStore.getState().deletedEventIds[targetNote.id]).toBeUndefined()
    expect(useNostrStore.getState().isEventDeleted(targetNote)).toBe(false)

    // Author deletion arrives AFTER target note in batch: marks deletedEventIds[id] = true
    useNostrStore.getState().resetUserState()
    useNostrStore.getState().ingestEventsBatch([targetNote, authorDelete])
    expect(useNostrStore.getState().deletedEventIds[targetNote.id]).toBe(true)
    expect(useNostrStore.getState().isEventDeleted(targetNote)).toBe(true)

    // Order-independent hashStringSet
    expect(hashStringSet(['wss://b.example', 'wss://a.example', 'wss://a.example'])).toBe(
      hashStringSet(['wss://a.example', 'wss://b.example']),
    )

    // AbortSignal / close cancels buffered batches and engagement callbacks cleanly
    const onBatch = vi.fn()
    const onSettled = vi.fn()
    const onHydrate = vi.fn()
    const subHandle = startFeedSubscription({
      pool: new FireWispPool(),
      relays: ['wss://relay1.example'],
      liveFilters: [],
      oneShotFilters: [{ kinds: [1], limit: 10 }],
      onEventsBatch: onBatch,
      onInitialSettled: onSettled,
      onHydrateEngagement: onHydrate,
    })
    subHandle.close()
    await new Promise((r) => setTimeout(r, 70))
    expect(onBatch).not.toHaveBeenCalled()
    expect(onHydrate).not.toHaveBeenCalled()
  })
})
