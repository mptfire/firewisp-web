import { IDB_PROFILE_PRUNE_TARGET, MAX_CACHED_PROFILES_IDB } from '../constants'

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
  updatedAt: number
}

interface StoredProfileRow extends PublicProfileRecord {
  cachedAt: number
}

const DB_NAME = 'firewisp_cache_v1'
const DB_VERSION = 1
const STORE_PROFILES = 'profiles'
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
  const updatedAt = typeof input.updatedAt === 'number' && Number.isFinite(input.updatedAt) ? input.updatedAt : 0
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
  return out
}

export interface ProfileCacheOptions {
  indexedDBFactory?: IDBFactory | null
  maxEntries?: number
  pruneTarget?: number
  flushDebounceMs?: number
}

export class ProfileLocalCache {
  private readonly customFactory: IDBFactory | null | undefined
  private readonly maxEntries: number
  private readonly pruneTarget: number
  private readonly flushDebounceMs: number

  private dbPromise: Promise<IDBDatabase | null> | null = null
  private epoch = 0
  private pendingWrites = new Map<string, PublicProfileRecord>()
  private flushTimer: ReturnType<typeof setTimeout> | null = null

  constructor(options?: ProfileCacheOptions) {
    this.customFactory = options?.indexedDBFactory
    this.maxEntries = options?.maxEntries ?? MAX_CACHED_PROFILES_IDB
    this.pruneTarget = options?.pruneTarget ?? IDB_PROFILE_PRUNE_TARGET
    this.flushDebounceMs = options?.flushDebounceMs ?? FLUSH_DEBOUNCE_MS

    if (typeof document !== 'undefined' && options?.indexedDBFactory === undefined) {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden' && this.pendingWrites.size > 0) {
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
    return this.pendingWrites.size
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
    const db = await this.openDb()
    if (!db || this.epoch !== startEpoch) return []

    return new Promise<PublicProfileRecord[]>((resolve) => {
      try {
        const tx = db.transaction(STORE_PROFILES, 'readonly')
        const store = tx.objectStore(STORE_PROFILES)
        const req = store.getAll()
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

  queuePut(profile: PublicProfileRecord): void {
    const clean = sanitizePublicProfileRecord(profile)
    if (!clean) return
    const prev = this.pendingWrites.get(clean.pubkey)
    if (prev && prev.updatedAt > clean.updatedAt) return
    this.pendingWrites.set(clean.pubkey, clean)
    if (!this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null
        void this.flush()
      }, this.flushDebounceMs)
    }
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
    if (added && !this.flushTimer) {
      this.flushTimer = setTimeout(() => {
        this.flushTimer = null
        void this.flush()
      }, this.flushDebounceMs)
    }
  }

  async flush(): Promise<void> {
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }
    if (this.pendingWrites.size === 0) return

    const batch = [...this.pendingWrites.values()]
    this.pendingWrites.clear()
    await this.putMany(batch)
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

    const db = await this.openDb()
    if (!db || this.epoch !== startEpoch) return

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
    await this.pruneIfNeeded(db, startEpoch)
  }

  private async pruneIfNeeded(db: IDBDatabase, startEpoch: number): Promise<void> {
    if (this.epoch !== startEpoch) return
    const total = await new Promise<number>((resolve) => {
      try {
        const tx = db.transaction(STORE_PROFILES, 'readonly')
        const req = tx.objectStore(STORE_PROFILES).count()
        req.onsuccess = () => resolve(typeof req.result === 'number' ? req.result : 0)
        req.onerror = () => resolve(0)
      } catch {
        resolve(0)
      }
    })

    if (this.epoch !== startEpoch || total <= this.maxEntries) return

    const toDelete = total - this.pruneTarget
    if (toDelete <= 0) return

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_PROFILES, 'readwrite')
        const store = tx.objectStore(STORE_PROFILES)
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
   * Increments the monotonic epoch barrier synchronously, drops any queued writes,
   * cancels pending flush timers, and clears persisted records asynchronously.
   */
  async clear(): Promise<void> {
    this.epoch++
    this.pendingWrites.clear()
    if (this.flushTimer) {
      clearTimeout(this.flushTimer)
      this.flushTimer = null
    }

    const db = await this.openDb()
    // Reset cached DB handle when global indexedDB may be swapped in tests
    if (this.customFactory === undefined) {
      this.dbPromise = null
    }
    if (!db) return

    await new Promise<void>((resolve) => {
      try {
        const tx = db.transaction(STORE_PROFILES, 'readwrite')
        tx.objectStore(STORE_PROFILES).clear()
        tx.oncomplete = () => resolve()
        tx.onerror = () => resolve()
        tx.onabort = () => resolve()
      } catch {
        resolve()
      }
    })
  }
}

export const profileLocalCache = new ProfileLocalCache()
