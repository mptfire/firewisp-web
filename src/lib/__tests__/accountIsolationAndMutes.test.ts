import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { MUTE_DECRYPT_TIMEOUT_MS, PROFILES_CACHE_KEY } from '../constants'
import { profileLocalCache, type PublicProfileRecord } from '../nostr/localCache'
import { nostrPool } from '../nostr/pool'
import { LocalKeySigner, type FireWispSigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

interface Deferred<T = void> {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (err: unknown) => void
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

function createMockIndexedDB() {
  const rows = new Map<string, PublicProfileRecord & { cachedAt: number }>()
  let nextGetAllBarrier: Deferred<void> | null = null
  let nextOpenBarrier: Deferred<void> | null = null

  const schedule = (fn: () => void, barrier: Deferred<void> | null = null) => {
    if (barrier) {
      void barrier.promise.then(() => queueMicrotask(fn))
    } else {
      queueMicrotask(fn)
    }
  }

  const makeObjectStore = (tx: { aborted?: boolean }, txDoneCallbacks: Array<() => void>) => {
    const finishTx = () => {
      queueMicrotask(() => {
        if (tx.aborted) return
        for (const cb of txDoneCallbacks) cb()
      })
    }

    return {
      createIndex: vi.fn(),
      put(rec: PublicProfileRecord & { cachedAt: number }) {
        if (!tx.aborted) {
          rows.set(rec.pubkey, structuredClone(rec))
        }
        finishTx()
        return {}
      },
      clear() {
        rows.clear()
        finishTx()
        return {}
      },
      count() {
        const req: { result: number; onsuccess: (() => void) | null } = {
          result: rows.size,
          onsuccess: null,
        }
        schedule(() => {
          req.onsuccess?.()
          finishTx()
        })
        return req
      },
      getAll() {
        const barrier = nextGetAllBarrier
        nextGetAllBarrier = null
        const snapshot = Array.from(rows.values()).map((r) => structuredClone(r))
        const req: {
          result: Array<PublicProfileRecord & { cachedAt: number }>
          onsuccess: (() => void) | null
          onerror: (() => void) | null
        } = {
          result: snapshot,
          onsuccess: null,
          onerror: null,
        }
        schedule(() => {
          req.onsuccess?.()
          finishTx()
        }, barrier)
        return req
      },
      index() {
        return {
          openCursor() {
            const req: { result: null; onsuccess: (() => void) | null } = {
              result: null,
              onsuccess: null,
            }
            schedule(() => {
              req.onsuccess?.()
              finishTx()
            })
            return req
          },
        }
      },
    }
  }

  const mockDb = {
    objectStoreNames: {
      contains: () => true,
    },
    onversionchange: null as (() => void) | null,
    close: vi.fn(),
    createObjectStore: vi.fn(),
    transaction() {
      const doneCallbacks: Array<() => void> = []
      const tx: {
        aborted: boolean
        oncomplete: (() => void) | null
        onerror: (() => void) | null
        onabort: (() => void) | null
        abort: () => void
        objectStore: () => ReturnType<typeof makeObjectStore>
      } = {
        aborted: false,
        oncomplete: null,
        onerror: null,
        onabort: null,
        abort() {
          tx.aborted = true
          tx.onabort?.()
        },
        objectStore: () => makeObjectStore(tx, doneCallbacks),
      }
      doneCallbacks.push(() => {
        if (!tx.aborted && tx.oncomplete) {
          const cb = tx.oncomplete
          tx.oncomplete = null
          cb()
        }
      })
      return tx
    },
  }

  const idbFactory = {
    open() {
      const barrier = nextOpenBarrier
      nextOpenBarrier = null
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
      schedule(() => {
        req.onupgradeneeded?.()
        req.onsuccess?.()
      }, barrier)
      return req
    },
  } as unknown as IDBFactory

  return {
    idbFactory,
    seed(profile: PublicProfileRecord) {
      rows.set(profile.pubkey, {
        ...structuredClone(profile),
        cachedAt: Date.now(),
      })
    },
    dumpProfiles(): Record<string, PublicProfileRecord> {
      const out: Record<string, PublicProfileRecord> = {}
      for (const [k, v] of rows.entries()) out[k] = v
      return out
    },
    pauseNextGetAll(): Deferred<void> {
      nextGetAllBarrier = createDeferred<void>()
      return nextGetAllBarrier
    },
    pauseNextOpen(): Deferred<void> {
      nextOpenBarrier = createDeferred<void>()
      return nextOpenBarrier
    },
  }
}

function signedEvent(
  sk: Uint8Array,
  kind: number,
  content: string,
  tags: string[][] = [],
  createdAt = 1_795_800_000,
): Event {
  return finalizeEvent({ kind, content, tags, created_at: createdAt }, sk)
}

async function flushMicrotasks(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await Promise.resolve()
  }
}

describe('resetUserState IndexedDB Epoch Isolation & Late NIP-07 Mute Decryption', () => {
  let mockIdb: ReturnType<typeof createMockIndexedDB>
  const origIndexedDB = (globalThis as { indexedDB?: IDBFactory }).indexedDB
  const origLocalStorage = (globalThis as { localStorage?: Storage }).localStorage
  const origQueryFast = nostrPool.queryFast.bind(nostrPool)
  let localStorageRemoveSpy: ReturnType<typeof vi.fn>

  beforeEach(async () => {
    vi.useRealTimers()
    mockIdb = createMockIndexedDB()
    Object.defineProperty(globalThis, 'indexedDB', {
      value: mockIdb.idbFactory,
      configurable: true,
      writable: true,
    })

    localStorageRemoveSpy = vi.fn()
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: vi.fn(() => null),
        setItem: vi.fn(),
        removeItem: localStorageRemoveSpy,
        clear: vi.fn(),
      },
      configurable: true,
      writable: true,
    })

    await profileLocalCache.clear()
    useNostrStore.getState().resetUserState()
    useSettingsStore.setState({
      relays: [{ url: 'wss://relay1.example', read: true, write: true }],
      mutedPubkeys: [],
      mutedHashtags: [],
      mutedWords: [],
      privateMutedPubkeys: [],
      privateMutedHashtags: [],
      privateMutedWords: [],
    })
  })

  afterEach(async () => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    nostrPool.queryFast = origQueryFast
    useNostrStore.getState().resetUserState()
    await profileLocalCache.clear()
    useAuthStore.setState({ signer: null, pubkey: null, method: null })
    useSettingsStore.setState({
      privateMutedPubkeys: [],
      privateMutedHashtags: [],
      privateMutedWords: [],
    })
    if (origIndexedDB === undefined) {
      delete (globalThis as { indexedDB?: IDBFactory }).indexedDB
    } else {
      Object.defineProperty(globalThis, 'indexedDB', {
        value: origIndexedDB,
        configurable: true,
        writable: true,
      })
    }
    if (origLocalStorage === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        value: origLocalStorage,
        configurable: true,
        writable: true,
      })
    }
  })

  it('drops debounced Account A profile writes when resetUserState() clears before flush timer fires', async () => {
    vi.useFakeTimers()
    const pkA = getPublicKey(generateSecretKey())

    const epochBefore = profileLocalCache.getEpoch()
    profileLocalCache.queuePut({ pubkey: pkA, name: 'Account A Contact', updatedAt: 500 })

    // Advance partway through the 800ms write debounce
    await vi.advanceTimersByTimeAsync(400)
    expect(mockIdb.dumpProfiles()).toEqual({})

    // Logout / account switch occurs before debounce finishes
    useNostrStore.getState().resetUserState()
    expect(profileLocalCache.getEpoch()).toBe(epochBefore + 1)
    expect(localStorageRemoveSpy).toHaveBeenCalledWith(PROFILES_CACHE_KEY)

    // Advance past original debounce deadline -> zero writes land in IDB
    await vi.advanceTimersByTimeAsync(2_000)
    await flushMicrotasks()
    expect(mockIdb.dumpProfiles()).toEqual({})
  })

  it('aborts an in-flight hydrateProfilesFromCache() read when resetUserState() bumps epoch mid-flight', async () => {
    const pkA = getPublicKey(generateSecretKey())
    mockIdb.seed({ pubkey: pkA, name: 'Stale Account A', updatedAt: 200 })

    // Pause IDB getAll() mid-flight
    const getAllGate = mockIdb.pauseNextGetAll()
    const hydratePromise = useNostrStore.getState().hydrateProfilesFromCache()
    await flushMicrotasks()

    const epochBeforeReset = profileLocalCache.getEpoch()
    useNostrStore.getState().resetUserState()
    expect(profileLocalCache.getEpoch()).toBe(epochBeforeReset + 1)

    // Release stale getAll() resolution from Account A
    getAllGate.resolve()
    await hydratePromise
    await flushMicrotasks()

    expect(useNostrStore.getState().profiles[pkA]).toBeUndefined()
    expect(mockIdb.dumpProfiles()).toEqual({})
  })

  it('cancels an in-flight flush() that races with resetUserState() clear()', async () => {
    const pkA = getPublicKey(generateSecretKey())

    const openGate = mockIdb.pauseNextOpen()
    profileLocalCache.queuePut({ pubkey: pkA, name: 'Leaking Profile', updatedAt: 300 })
    const flushPromise = profileLocalCache.flush()
    await flushMicrotasks()

    const epochBeforeReset = profileLocalCache.getEpoch()
    useNostrStore.getState().resetUserState()
    expect(profileLocalCache.getEpoch()).toBe(epochBeforeReset + 1)

    // Release openDb() -> stale write sees epoch mismatch and aborts; clear() wipes DB
    openGate.resolve()
    await flushPromise
    await flushMicrotasks()

    expect(mockIdb.dumpProfiles()).toEqual({})
  })

  it('resets followsLoaded, all 3 deletion maps, and feed arrays synchronously on resetUserState()', () => {
    const sk = generateSecretKey()
    const pk = getPublicKey(sk)
    const note = signedEvent(sk, 1, 'hello', [], 100)

    useNostrStore.setState({
      followsLoaded: true,
      follows: ['follow-1'],
      profiles: { [pk]: { pubkey: pk, name: 'Me', updatedAt: 100 } },
      events: { [note.id]: note },
      forYouFeedIds: [note.id],
      pendingFeedIds: { ...useNostrStore.getState().pendingFeedIds, foryou: [note.id] },
      confirmedDeletedIds: { 'dead-1': true },
      pendingEventDeletions: { [`${pk}:dead-2`]: true },
      addressDeletions: { [`30023:${pk}:post`]: 500 },
      deletedEventIds: { 'dead-1': true },
    })

    const prevEpoch = profileLocalCache.getEpoch()
    useNostrStore.getState().resetUserState()

    const s = useNostrStore.getState()
    expect(profileLocalCache.getEpoch()).toBe(prevEpoch + 1)
    expect(localStorageRemoveSpy).toHaveBeenCalledWith(PROFILES_CACHE_KEY)
    expect(s.followsLoaded).toBe(false)
    expect(s.follows).toEqual([])
    expect(s.profiles).toEqual({})
    expect(s.forYouFeedIds).toEqual([])
    expect(s.pendingFeedIds.foryou).toEqual([])
    expect(s.confirmedDeletedIds).toEqual({})
    expect(s.pendingEventDeletions).toEqual({})
    expect(s.addressDeletions).toEqual({})
    expect(s.deletedEventIds).toEqual({})
  })

  it('unblocks followsLoaded after MUTE_DECRYPT_TIMEOUT_MS and purges rendered & pending feedIds when NIP-07 resolves late', async () => {
    vi.useFakeTimers()

    const skMe = generateSecretKey()
    const mePub = getPublicKey(skMe)
    const skMuted = generateSecretKey()
    const mutedPub = getPublicKey(skMuted)
    const skClean = generateSecretKey()
    const cleanPub = getPublicKey(skClean)

    const followsEv = signedEvent(
      skMe,
      3,
      '',
      [
        ['p', mutedPub],
        ['p', cleanPub],
      ],
      100,
    )
    const encryptedMuteEv = signedEvent(skMe, 10000, 'nip44-encrypted-private-mutes', [], 101)

    const nip07DecryptDeferred = createDeferred<string>()
    const signer: FireWispSigner = {
      pubkey: mePub,
      method: 'nip07',
      canSign: true,
      canEncrypt: true,
      signEvent: async (u) => new LocalKeySigner(skMe).signEvent(u),
      nip44Encrypt: async () => 'ciphertext',
      nip44Decrypt: async () => nip07DecryptDeferred.promise,
      destroy: () => {},
    }

    useAuthStore.setState({ signer, pubkey: mePub, method: 'nip07' })
    nostrPool.queryFast = (async () => [followsEv, encryptedMuteEv]) as typeof nostrPool.queryFast

    const graphPromise = useNostrStore.getState().loadUserGraph(mePub)

    // Before timeout: still waiting on NIP-07 decrypt prompt
    await vi.advanceTimersByTimeAsync(1_400)
    expect(useNostrStore.getState().followsLoaded).toBe(false)

    // Hit MUTE_DECRYPT_TIMEOUT_MS (1,500ms) -> cold load unblocks
    await vi.advanceTimersByTimeAsync(200)
    await graphPromise
    expect(useNostrStore.getState().followsLoaded).toBe(true)
    expect(useSettingsStore.getState().privateMutedPubkeys).toEqual([])

    // Feed renders notes from both authors before user approves NIP-07 dialog
    const mutedRendered = signedEvent(skMuted, 1, 'privately muted note', [], 200)
    const cleanRendered = signedEvent(skClean, 1, 'clean note', [], 201)
    const mutedPending = signedEvent(skMuted, 1, 'muted live note', [], 202)
    const cleanPending = signedEvent(skClean, 1, 'clean live note', [], 203)

    useNostrStore.setState({
      events: {
        [mutedRendered.id]: mutedRendered,
        [cleanRendered.id]: cleanRendered,
        [mutedPending.id]: mutedPending,
        [cleanPending.id]: cleanPending,
      },
      forYouFeedIds: [cleanRendered.id, mutedRendered.id],
      pendingFeedIds: {
        ...useNostrStore.getState().pendingFeedIds,
        foryou: [cleanPending.id, mutedPending.id],
      },
    })

    // User approves NIP-07 decrypt prompt late -> purges rendered & queued notes by mutedPub immediately
    nip07DecryptDeferred.resolve(JSON.stringify([['p', mutedPub]]))
    await flushMicrotasks()

    expect(useSettingsStore.getState().privateMutedPubkeys).toContain(mutedPub)
    expect(useNostrStore.getState().muteListSyncStatus).toBe('synced')
    expect(useNostrStore.getState().forYouFeedIds).toEqual([cleanRendered.id])
    expect(useNostrStore.getState().pendingFeedIds.foryou).toEqual([cleanPending.id])
  })

  it('ignores late NIP-07 mute decryption if the user switched accounts after timeout', async () => {
    vi.useFakeTimers()

    const skAccountA = generateSecretKey()
    const pubAccountA = getPublicKey(skAccountA)
    const skAccountB = generateSecretKey()
    const pubAccountB = getPublicKey(skAccountB)
    const skTarget = generateSecretKey()
    const pubTarget = getPublicKey(skTarget)

    const muteEvA = signedEvent(skAccountA, 10000, 'encrypted-mutes-for-A', [], 100)
    const staleNip07Deferred = createDeferred<string>()

    const signerA: FireWispSigner = {
      pubkey: pubAccountA,
      method: 'nip07',
      canSign: true,
      canEncrypt: true,
      signEvent: async (u) => new LocalKeySigner(skAccountA).signEvent(u),
      nip44Encrypt: async () => 'ciphertext',
      nip44Decrypt: async () => staleNip07Deferred.promise,
      destroy: () => {},
    }

    useAuthStore.setState({ signer: signerA, pubkey: pubAccountA, method: 'nip07' })
    nostrPool.queryFast = (async () => [muteEvA]) as typeof nostrPool.queryFast

    const graphPromise = useNostrStore.getState().loadUserGraph(pubAccountA)
    await vi.advanceTimersByTimeAsync(MUTE_DECRYPT_TIMEOUT_MS + 50)
    await graphPromise
    expect(useNostrStore.getState().followsLoaded).toBe(true)

    // Switch to Account B where pubTarget is visible
    useNostrStore.getState().resetUserState()
    const noteForB = signedEvent(skTarget, 1, 'visible to Account B', [], 300)
    useAuthStore.setState({
      signer: new LocalKeySigner(skAccountB),
      pubkey: pubAccountB,
      method: 'local',
    })
    useNostrStore.setState({
      followsLoaded: true,
      events: { [noteForB.id]: noteForB },
      forYouFeedIds: [noteForB.id],
    })

    // Account A's stale NIP-07 decryption finally resolves
    staleNip07Deferred.resolve(JSON.stringify([['p', pubTarget]]))
    await flushMicrotasks()

    expect(useSettingsStore.getState().privateMutedPubkeys).toEqual([])
    expect(useNostrStore.getState().forYouFeedIds).toEqual([noteForB.id])
  })

  it('commits immediately with 0ms decrypt wait for unencrypted kind:10000, and handles NIP-07 rejection cleanly', async () => {
    vi.useFakeTimers()
    const sk = generateSecretKey()
    const pub = getPublicKey(sk)
    const pubMuted = getPublicKey(generateSecretKey())

    // Case 1: Public-only kind: 10000 (empty content) -> never calls nip44Decrypt
    const publicOnlyMuteEv = signedEvent(sk, 10000, '', [['p', pubMuted]], 100)
    const decryptSpy = vi.fn(async () => '[]')
    const signer1: FireWispSigner = {
      pubkey: pub,
      method: 'nip07',
      canSign: true,
      canEncrypt: true,
      signEvent: async (u) => new LocalKeySigner(sk).signEvent(u),
      nip44Encrypt: async () => 'ciphertext',
      nip44Decrypt: decryptSpy,
      destroy: () => {},
    }

    useAuthStore.setState({ signer: signer1, pubkey: pub, method: 'nip07' })
    nostrPool.queryFast = (async () => [publicOnlyMuteEv]) as typeof nostrPool.queryFast

    const t0 = Date.now()
    await useNostrStore.getState().loadUserGraph(pub)
    const elapsedMs = Date.now() - t0

    expect(decryptSpy).not.toHaveBeenCalled()
    expect(elapsedMs).toBeLessThan(100)
    expect(useNostrStore.getState().followsLoaded).toBe(true)
    expect(useSettingsStore.getState().mutedPubkeys).toContain(pubMuted)

    // Case 2: Encrypted kind: 10000 where NIP-07 rejects -> commits cleanly with zero unhandled rejections
    useNostrStore.getState().resetUserState()
    useSettingsStore.setState({ mutedPubkeys: [], privateMutedPubkeys: [] })
    const encryptedMuteEv = signedEvent(sk, 10000, 'ciphertext', [['p', pubMuted]], 101)
    const signer2: FireWispSigner = {
      ...signer1,
      nip44Decrypt: async () => {
        throw new Error('NIP-07 permission denied')
      },
    }
    useAuthStore.setState({ signer: signer2, pubkey: pub, method: 'nip07' })
    nostrPool.queryFast = (async () => [encryptedMuteEv]) as typeof nostrPool.queryFast

    await useNostrStore.getState().loadUserGraph(pub)
    expect(useNostrStore.getState().followsLoaded).toBe(true)
    expect(useNostrStore.getState().muteListSyncStatus).toBe('locked')
    expect(useSettingsStore.getState().mutedPubkeys).toContain(pubMuted)
    expect(useSettingsStore.getState().privateMutedPubkeys).toEqual([])
  })
})
