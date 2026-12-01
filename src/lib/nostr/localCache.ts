import {
  IDB_PROFILE_PRUNE_TARGET,
  IDB_RELAY_LIST_PRUNE_TARGET,
  MAX_CACHED_PROFILES_IDB,
  MAX_CACHED_RELAY_LISTS_IDB,
  MAX_RELAYS_PER_USER,
} from '../constants'
import { MAX_PROFILE_NIP30_EMOJIS, NIP30_SHORTCODE_RE } from '../emotes/nip30'
import { sanitizePublicHttpsUrl } from '../sanitize'
import { sanitizeOutboxRelayUrl, type CachedRelayList } from './relayHealth'

export interface PublicProfileRecord {
  pubkey: string
  name?: string
  display_name?: string
  about?: string
  picture?: string
  banner?: string
  nip05?: string
  lud16?: string
  website?: string
  emojis?: Record<string, string>
  updatedAt: number
}

interface StoredProfileRow extends PublicProfileRecord {
  cachedAt: number
}

interface StoredRelayListRow extends CachedRelayList {
  cachedAt: number
}

const DB_NAME = 'firewisp_cache_v1'
const DB_VERSION = 2
const STORE_PROFILES = 'profiles'
const STORE_RELAY_LISTS = 'relay_lists'
const INDEX_CACHED_AT = 'by_cachedAt'
const HEX_64_RE = /^[0-9a-f]{64}$/i
const FLUSH_DEBOUNCE_MS = 800

function clipStr(val: unknown, maxLen: number): string | undefined {
  return typeof val === 'string' && val.length > 0 ? val.slice(0, maxLen) : undefined
}

/**
 * Strictly allowlists only public kind-0 profile fields so private mutes,
 * keys, DMs, or arbitrary properties are never persisted to IndexedDB.
 */
export function sanitizePublicProfileRecord(input: PublicProfileRecord): PublicProfileRecord | null {
  if (!input || typeof input.pubkey !== 'string' || !HEX_64_RE.test(input.pubkey)) {
    return null
  }
  const updatedAt =
    typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt) ? input.updatedAt : 0
  const out: PublicProfileRecord = {
    pubkey: input.pubkey.toLowerCase(),
    updatedAt,
  }
  const name = clipStr(input.name, 120)
  const displayName = clipStr(input.display_name, 120)
  const about = clipStr(input.about, 1000)
  const picture = clipStr(input.picture, 500)
  const banner = clipStr(input.banner, 500)
  const nip05 = clipStr(input.nip05, 200)
  const lud16 = clipStr(input.lud16, 200)
  const website = clipStr(input.website, 500)

  if (name) out.name = name
  if (displayName) out.display_name = displayName
  if (about) out.about = about
  if (picture) out.picture = picture
  if (banner) out.banner = banner
  if (nip05) out.nip05 = nip05
  if (lud16) out.lud16 = lud16
  if (website) out.website = website
  if (input.emojis && typeof input.emojis === 'object' && !Array.isArray(input.emojis)) {
    const cleanEmojis: Record<string, string> = {}
    let count = 0
    for (const [k, v] of Object.entries(input.emojis)) {
      if (count >= MAX_PROFILE_NIP30_EMOJIS) break
      if (!NIP30_SHORTCODE_RE.test(k)) continue
      const safeUrl = sanitizePublicHttpsUrl(v)
      if (!safeUrl) continue
      cleanEmojis[k] = safeUrl
      count++
    }
    if (count > 0) out.emojis = cleanEmojis
  }
  return out
}

export function sanitizeCachedRelayList(
  pubkey: string,
  raw: Partial<CachedRelayList>,
): CachedRelayList | null {
  if (!pubkey || !HEX_64_RE.test(pubkey)) return null
  const cleanList = (arr: unknown): string[] => {
    if (!Array.isArray(arr)) return []
    const seen = new Set<string>()
    const out: string[] = []
    for (const item of arr) {
      const clean = sanitizeOutboxRelayUrl(item)
      if (!clean || seen.has(clean)) continue
      seen.add(clean)
      out.push(clean)
      if (out.length >= MAX_RELAYS_PER_USER) break
    }
    return out
  }

  return {
    pubkey: pubkey.toLowerCase(),
    read: cleanList(raw.read),
    write: cleanList(raw.write),
    created_at: typeof raw.created_at === 'number' && Number.isFinite(raw.created_at) ? raw.created_at : 0,
    fetchedAt: typeof raw.fetchedAt === 'number' && Number.isFinite(raw.fetchedAt) ? raw.fetchedAt : Date.now(),
  }
}

export interface ProfileCacheOptions {
  indexedDBFactory?: IDBFactory | null
  maxEntries?: number
  pruneTarget?: number
  maxRelayListEntries?: number
  relayListPruneTarget?: number
  flushDebounceMs?: number
}

export class ProfileLocalCache {
  private readonly customFactory: IDBFactory | null | undefined
  private readonly maxEntries: number
  private readonly pruneTarget: number
  private readonly maxRelayListEntries: number
  private readonly relayListPruneTarget: number
  private readonly flushDebounceMs: number

  private dbPromise: Promise<IDBDatabase | null> | null = null
  private epoch = 0
  private pendingWrites = new Map<string, PublicProfileRecord>()
  private pendingRelayLists = new Map<string, CachedRelayList>()
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private clearChain: Promise<void> = Promise.resolve()

  constructor(options?: ProfileCacheOptions) {
    this.customFactory = options?.indexedDBFactory
    this.maxEntries = options?.maxEntries ?? MAX_CACHED_PROFILES_IDB
    this.pruneTarget = options?.pruneTarget ?? IDB_PROFILE_PRUNE_TARGET
    this.maxRelayListEntries = options?.maxRelayListEntries ?? MAX_CACHED_RELAY_LISTS_IDB
    this.relayListPruneTarget = options?.relayListPruneTarget ?? IDB_RELAY_LIST_PRUNE_TARGET
    this.flushDebounceMs = options?.flushDebounceMs ?? FLUSH_DEBOUNCE_MS

    if (typeof document !== 'undefined' && options?.indexedDBFactory === undefined) {
      document.addEventListener('visibilitychange', () => {
        if (
          document.visibilityState === 'hidden' &&
          (this.pendingWrites.size > 0 || this.pendingRelayLists.size > 0)
        ) {
          void this.flush()
        }
      })
    }
  }

  private getIdbFactory(): IDBFactory | null {
    if (this.customFactory !== undefined) return this.customFactory
    return typeof indexedDB !== 'undefined' ? indexedDB : null
  }

  get currentEpoch(): number {
    return this.epoch
  }

  getEpoch(): number {
    return this.epoch
  }

  get pendingCount(): number {
    return this.pendingWrites.size + this.pendingRelayLists.size
  }

  private scheduleFlush(): void {
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null
        void this.flush()
      }, this.flushDebounceMs)
    }
  }

  private async openDb(): Promise<IDBDatabase | null> {
    const factory = this.getIdbFactory()
    if (!factory) return null
    if (this.dbPromise) return this.dbPromise

    this.dbPromise = new Promise<IDBDatabase | null>((resolve) => {
      try {
        const req = factory.open(DB_NAME, DB_VERSION)
        req.onupgradeneeded = () => {
          const db = req.result
          if (!db.objectStoreNames.contains(STORE_PROFILES)) {
            const store = db.createObjectStore(STORE_PROFILES, { keyPath: 'pubkey' })
            store.createIndex(INDEX_CACHED_AT, 'cachedAt', { unique: false })
          }
          if (!db.objectStoreNames.contains(STORE_RELAY_LISTS)) {
            const relayStore = db.createObjectStore(STORE_RELAY_LISTS, { keyPath: 'pubkey' })
            relayStore.createIndex(INDEX_CACHED_AT, 'cachedAt', { unique: false })
          }
        }
        req.onsuccess = () => {
          const db = req.result
          db.onversionchange = () => {
            db.close()
            this.dbPromise = null
          }
          resolve(db)
        }
        req.onerror = () => {
          this.dbPromise = null
          resolve(null)
        }
        req.onblocked = () => {
          this.dbPromise = null
          resolve(null)
        }
      } catch {
        this.dbPromise = null
        resolve(null)
      }
    })

    return this.dbPromise
  }

  async getAll(): Promise<PublicProfileRecord[]> {
    const startEpoch = this.epoch
    await this.clearChain
    if (this.epoch !== startEpoch) return []

    const db = await this.openDb()
    if (!db || this.epoch !== startEpoch || !db.objectStoreNames.contains(STORE_PROFILES)) {
      return []
    }

    return new Promise<PublicProfileRecord[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_PROFILES, 'readonly')
        const req = tx.objectStore(STORE_PROFILES).getAll()
        req.onsuccess = () => {
          if (this.epoch !== startEpoch) {
            resolve([])
            return
          }
          const rows = Array.isArray(req.result) ? (req.result as StoredProfileRow[]) : []
          const out: PublicProfileRecord[] = []
          for (const row of rows) {
            const clean = sanitizePublicProfileRecord(row)
            if (clean) out.push(clean)
          }
          resolve(out)
        }
        req.onerror = () => resolve([])
      } catch {
        resolve([])
      }
    })
  }

  async loadAllRelayLists(): Promise<Record<string, CachedRelayList>> {
    const startEpoch = this.epoch
    await this.clearChain
    if (this.epoch !== startEpoch) return {}

    const db = await this.openDb()
    if (!db || this.epoch !== startEpoch || !db.objectStoreNames.contains(STORE_RELAY_LISTS)) {
      return {}
    }

    return new Promise<Record<string, CachedRelayList>>((resolve) => {
      try {
        const tx = db.transaction(STORE_RELAY_LISTS, 'readonly')
        const req = tx.objectStore(STORE_RELAY_LISTS).getAll()
        req.onsuccess = () => {
          if (this.epoch !== startEpoch) {
            resolve({})
            return
          }
          const rows = Array.isArray(req.result) ? (req.result as StoredRelayListRow[]) : []
          const out: Record<string, CachedRelayList> = {}
          for (const row of rows) {
            if (!row?.pubkey) continue
            const clean = sanitizeCachedRelayList(row.pubkey, row)
            if (clean) out[clean.pubkey] = clean
          }
          resolve(out)
        }
        req.onerror = () => resolve({})
      } catch {
        resolve({})
      }
    })
  }

  queuePut(profile: PublicProfileRecord): void {
    const clean = sanitizePublicProfileRecord(profile)
    if (!clean) return
    const prev = this.pendingWrites.get(clean.pubkey)
    if (prev && prev.updatedAt > clean.updatedAt) return
    this.pendingWrites.set(clean.pubkey, clean)
    this.scheduleFlush()
  }

  queuePutMany(profiles: readonly PublicProfileRecord[]): void {
    let added = false
    for (const profile of profiles) {
      const clean = sanitizePublicProfileRecord(profile)
      if (!clean) continue
      const prev = this.pendingWrites.get(clean.pubkey)
      if (prev && prev.updatedAt > clean.updatedAt) continue
      this.pendingWrites.set(clean.pubkey, clean)
      added = true
    }
    if (added) this.scheduleFlush()
  }

  queueRelayLists(lists: readonly CachedRelayList[]): void {
    let added = false
    for (const rl of lists) {
      const clean = sanitizeCachedRelayList(rl.pubkey, rl)
      if (!clean) continue
      const prev = this.pendingRelayLists.get(clean.pubkey)
      if (prev && prev.created_at > clean.created_at) continue
      this.pendingRelayLists.set(clean.pubkey, clean)
      added = true
    }
    if (added) this.scheduleFlush()
  }

  async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    const profileBatch = [...this.pendingWrites.values()]
    const relayBatch = [...this.pendingRelayLists.values()]
    this.pendingWrites.clear()
    this.pendingRelayLists.clear()

    if (profileBatch.length === 0 && relayBatch.length === 0) return

    await Promise.all([
      profileBatch.length > 0 ? this.putMany(profileBatch) : Promise.resolve(),
      relayBatch.length > 0 ? this.putManyRelayLists(relayBatch) : Promise.resolve(),
    ])
  }

  async putMany(profiles: readonly PublicProfileRecord[]): Promise<void> {
    if (profiles.length === 0) return
    const startEpoch = this.epoch
    const sanitized: PublicProfileRecord[] = []
    for (const p of profiles) {
      const clean = sanitizePublicProfileRecord(p)
      if (clean) sanitized.push(clean)
    }
    if (sanitized.length === 0) return

    await this.clearChain
    if (this.epoch !== startEpoch) return

    const db = await this.openDb()
    if (!db || this.epoch !== startEpoch || !db.objectStoreNames.contains(STORE_PROFILES)) return

    const now = Date.now()
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_PROFILES, 'readwrite')
        const store = tx.objectStore(STORE_PROFILES)
        for (const clean of sanitized) {
          if (this.epoch !== startEpoch) {
            tx.abort()
            resolve()
            return
          }
          const row: StoredProfileRow = { ...clean, cachedAt: now }
          store.put(row)
        }
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
        tx.onabort = () => resolve()
      } catch {
        resolve()
      }
    })

    if (this.epoch !== startEpoch) return
    await this.pruneStoreIfNeeded(db, STORE_PROFILES, this.maxEntries, this.pruneTarget, startEpoch)
  }

  async putManyRelayLists(lists: readonly CachedRelayList[]): Promise<void> {
    if (lists.length === 0) return
    const startEpoch = this.epoch
    const sanitized: CachedRelayList[] = []
    for (const rl of lists) {
      const clean = sanitizeCachedRelayList(rl.pubkey, rl)
      if (clean) sanitized.push(clean)
    }
    if (sanitized.length === 0) return

    await this.clearChain
    if (this.epoch !== startEpoch) return

    const db = await this.openDb()
    if (!db || this.epoch !== startEpoch || !db.objectStoreNames.contains(STORE_RELAY_LISTS)) return

    const now = Date.now()
    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_RELAY_LISTS, 'readwrite')
        const store = tx.objectStore(STORE_RELAY_LISTS)
        for (const clean of sanitized) {
          if (this.epoch !== startEpoch) {
            tx.abort()
            resolve()
            return
          }
          const row: StoredRelayListRow = { ...clean, cachedAt: now }
          store.put(row)
        }
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
        tx.onabort = () => resolve()
      } catch {
        resolve()
      }
    })

    if (this.epoch !== startEpoch) return
    await this.pruneStoreIfNeeded(
      db,
      STORE_RELAY_LISTS,
      this.maxRelayListEntries,
      this.relayListPruneTarget,
      startEpoch,
    )
  }

  private async pruneStoreIfNeeded(
    db: IDBDatabase,
    storeName: string,
    maxEntries: number,
    pruneTarget: number,
    startEpoch: number,
  ): Promise<void> {
    if (this.epoch !== startEpoch || !db.objectStoreNames.contains(storeName)) return
    const total = await new Promise<number>((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readonly')
        const req = tx.objectStore(storeName).count()
        req.onsuccess = () => resolve(typeof req.result === 'number' ? req.result : 0)
        req.onerror = () => resolve(0)
      } catch {
        resolve(0)
      }
    })

    if (this.epoch !== startEpoch || total <= maxEntries) return

    const toDelete = total - pruneTarget
    if (toDelete <= 0) return

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(storeName, 'readwrite')
        const store = tx.objectStore(storeName)
        const index = store.index(INDEX_CACHED_AT)
        let deleted = 0
        const req = index.openCursor()
        req.onsuccess = () => {
          if (this.epoch !== startEpoch) {
            tx.abort()
            resolve()
            return
          }
          const cursor = req.result
          if (!cursor || deleted >= toDelete) return
          cursor.delete()
          deleted++
          cursor.continue()
        }
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
        tx.onabort = () => resolve()
      } catch {
        resolve()
      }
    })
  }

  /**
   * Synchronously bumps the monotonic epoch barrier & drops queued writes,
   * then clears BOTH `profiles` and `relay_lists` atomically in one transaction.
   */
  clear(): Promise<void> {
    this.epoch++
    this.pendingWrites.clear()
    this.pendingRelayLists.clear()
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }

    const task = (async () => {
      const db = await this.openDb()
      if (this.customFactory === undefined) {
        this.dbPromise = null
      }
      if (!db) return

      const stores = [STORE_PROFILES, STORE_RELAY_LISTS].filter((s) =>
        db.objectStoreNames.contains(s),
      )
      if (stores.length === 0) return

      await new Promise<void>((resolve) => {
        try {
          const tx = db.transaction(stores, 'readwrite')
          for (const storeName of stores) {
            tx.objectStore(storeName).clear()
          }
          tx.oncomplete = () => resolve()
          tx.onerror = () => resolve()
          tx.onabort = () => resolve()
        } catch {
          resolve()
        }
      })
    })()

    this.clearChain = this.clearChain.then(
      () => task,
      () => task,
    )
    return this.clearChain
  }
}

export const profileLocalCache = new ProfileLocalCache()
