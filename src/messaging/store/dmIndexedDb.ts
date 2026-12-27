/**
 * Isolated per-pubkey IndexedDB persistence for decrypted NIP-17 DMs and Firemail messages.
 * Never merged into Fire Wisp's public relay/event cache; wiped cleanly on Lock / Hard Logout.
 */
import type { DecryptedDm } from '../../lib/nostr/nip17'
import type { FiremailMessage } from '../../lib/nostr/firemail'

const DB_VERSION = 1
const STORE_ITEMS = 'items'
const STORE_META = 'meta'
const MAX_STORED_DMS = 2000
const MAX_STORED_MAILS = 1000

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined' && typeof indexedDB.open === 'function'
}

export function nip17DbName(pubkey: string): string {
  return `fw-msg-nip17-${pubkey.trim().toLowerCase()}`
}

export function firemailDbName(pubkey: string): string {
  return `fw-msg-firemail-${pubkey.trim().toLowerCase()}`
}

function openMsgDb(name: string): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(name, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_ITEMS)) {
          db.createObjectStore(STORE_ITEMS, { keyPath: 'id' })
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: 'key' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function loadCachedNip17Dms(
  pubkey: string,
): Promise<{ dms: DecryptedDm[]; oldestWrapCreatedAt: number | null }> {
  const cleanPk = pubkey.trim().toLowerCase()
  if (!cleanPk) return { dms: [], oldestWrapCreatedAt: null }
  const db = await openMsgDb(nip17DbName(cleanPk))
  if (!db) return { dms: [], oldestWrapCreatedAt: null }
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction([STORE_ITEMS, STORE_META], 'readonly')
      const itemsReq = tx.objectStore(STORE_ITEMS).getAll()
      const metaReq = tx.objectStore(STORE_META).get('oldestWrapCreatedAt')
      tx.oncomplete = () => {
        const rawItems = Array.isArray(itemsReq.result) ? (itemsReq.result as DecryptedDm[]) : []
        const sorted = rawItems
          .filter((item) => item && typeof item.id === 'string' && typeof item.createdAt === 'number')
          .sort((a, b) => a.createdAt - b.createdAt)
          .slice(-MAX_STORED_DMS)
        const metaVal = (metaReq.result as { value?: unknown } | undefined)?.value
        resolve({
          dms: sorted,
          oldestWrapCreatedAt:
            typeof metaVal === 'number' && Number.isFinite(metaVal) ? metaVal : null,
        })
      }
      tx.onerror = () => resolve({ dms: [], oldestWrapCreatedAt: null })
    })
  } finally {
    db.close()
  }
}

export async function persistNip17Dms(
  pubkey: string,
  dms: readonly DecryptedDm[],
  oldestWrapCreatedAt?: number | null,
): Promise<void> {
  const cleanPk = pubkey.trim().toLowerCase()
  if (!cleanPk || (dms.length === 0 && oldestWrapCreatedAt === undefined)) return
  const db = await openMsgDb(nip17DbName(cleanPk))
  if (!db) return
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_ITEMS, STORE_META], 'readwrite')
      const store = tx.objectStore(STORE_ITEMS)
      const trimmed = dms.slice(-MAX_STORED_DMS)
      for (const dm of trimmed) {
        if (dm?.id) store.put(dm)
      }
      if (typeof oldestWrapCreatedAt === 'number' && Number.isFinite(oldestWrapCreatedAt)) {
        tx.objectStore(STORE_META).put({ key: 'oldestWrapCreatedAt', value: oldestWrapCreatedAt })
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } finally {
    db.close()
  }
}

export async function loadCachedFiremail(pubkey: string): Promise<FiremailMessage[]> {
  const cleanPk = pubkey.trim().toLowerCase()
  if (!cleanPk) return []
  const db = await openMsgDb(firemailDbName(cleanPk))
  if (!db) return []
  try {
    return await new Promise((resolve) => {
      const tx = db.transaction([STORE_ITEMS], 'readonly')
      const req = tx.objectStore(STORE_ITEMS).getAll()
      tx.oncomplete = () => {
        const items = Array.isArray(req.result) ? (req.result as FiremailMessage[]) : []
        resolve(
          items
            .filter((m) => m && typeof m.id === 'string' && typeof m.createdAt === 'number')
            .sort((a, b) => b.createdAt - a.createdAt)
            .slice(0, MAX_STORED_MAILS),
        )
      }
      tx.onerror = () => resolve([])
    })
  } finally {
    db.close()
  }
}

export async function persistFiremailMessages(
  pubkey: string,
  mails: readonly FiremailMessage[],
): Promise<void> {
  const cleanPk = pubkey.trim().toLowerCase()
  if (!cleanPk || mails.length === 0) return
  const db = await openMsgDb(firemailDbName(cleanPk))
  if (!db) return
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction([STORE_ITEMS], 'readwrite')
      const store = tx.objectStore(STORE_ITEMS)
      for (const mail of mails.slice(0, MAX_STORED_MAILS)) {
        if (mail?.id) store.put(mail)
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
    })
  } finally {
    db.close()
  }
}

function deleteDb(name: string): Promise<void> {
  if (!hasIndexedDb()) return Promise.resolve()
  return new Promise((resolve) => {
    try {
      const req = indexedDB.deleteDatabase(name)
      req.onsuccess = () => resolve()
      req.onerror = () => resolve()
      req.onblocked = () => resolve()
    } catch {
      resolve()
    }
  })
}

export async function wipeAccountMessagingDatabases(pubkey: string): Promise<void> {
  const cleanPk = pubkey.trim().toLowerCase()
  if (!cleanPk) return
  await Promise.all([
    deleteDb(nip17DbName(cleanPk)),
    deleteDb(firemailDbName(cleanPk)),
    deleteDb(`fw-msg-marmot-${cleanPk}`),
    deleteDb(`fw-msg-cordn-${cleanPk}`),
  ])
}
