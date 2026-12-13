import { create } from 'zustand'
import { verifyEvent, type Event } from 'nostr-tools/pure'
import { FIREWISP_RELAY } from '../constants'
import { nostrPool } from '../nostr/pool'
import {
  extractScrupleFromPaymentTargetsEvent,
  KIND_PAYMENT_TARGETS,
  sanitizeScrupleAddress,
} from '../nostr/scruple'
import { isValidHex64, sanitizePublicRelayUrl } from '../sanitize'
import { useNostrStore } from './useNostrStore'
import { useSettingsStore } from './useSettingsStore'

const TTL_MS = 5 * 60_000
const DEBOUNCE_MS = 250
const NEXT_BATCH_DELAY_MS = 150
const BATCH_SIZE = 40
const MAX_ENTRIES = 2_000
const QUERY_TIMEOUT_MS = 3_000

const fetchedAtByPubkey = new Map<string, number>()
const inFlightPubkeys = new Set<string>()
const pendingQueue = new Set<string>()
let batchTimer: ReturnType<typeof setTimeout> | null = null

interface ScrupleStoreState {
  addressesByPubkey: Record<string, string | null>
  queueScrupleLookup: (pubkey: string) => void
  setScrupleAddress: (pubkey: string, address: string | null) => void
  resetScrupleCache: () => void
  resetForTests: () => void
}

async function flushBatch(): Promise<void> {
  batchTimer = null
  const batch = [...pendingQueue].slice(0, BATCH_SIZE)
  for (const pk of batch) pendingQueue.delete(pk)

  if (pendingQueue.size > 0 && !batchTimer) {
    batchTimer = setTimeout(() => {
      void flushBatch()
    }, NEXT_BATCH_DELAY_MS)
  }

  if (batch.length === 0) return

  const settings = useSettingsStore.getState()
  const settingsRead = settings.getReadRelays()
  const userRead = useNostrStore.getState().userReadRelays
  const relays = [
    ...new Set(
      [...(settings.strictRelayOnly ? [] : [FIREWISP_RELAY]), ...settingsRead, ...userRead]
        .map((r) => sanitizePublicRelayUrl(r))
        .filter((r): r is string => Boolean(r)),
    ),
  ].slice(0, 10)

  if (relays.length === 0) return

  const batchSet = new Set(batch)
  const startedAt = Date.now()
  for (const pk of batch) inFlightPubkeys.add(pk)

  try {
    const evs = await nostrPool.query(
      relays,
      { kinds: [KIND_PAYMENT_TARGETS], authors: batch, limit: batch.length * 2 },
      QUERY_TIMEOUT_MS,
    )

    const newestByAuthor = new Map<string, Event>()
    for (const ev of evs) {
      if (!ev || ev.kind !== KIND_PAYMENT_TARGETS) continue
      const pk = ev.pubkey.toLowerCase()
      if (!batchSet.has(pk)) continue
      if (!verifyEvent(ev)) continue
      const prev = newestByAuthor.get(pk)
      if (!prev || ev.created_at > prev.created_at) {
        newestByAuthor.set(pk, ev)
      }
    }

    const writableBatch = batch.filter((pk) => {
      const updatedAt = fetchedAtByPubkey.get(pk)
      return updatedAt === undefined || updatedAt < startedAt
    })
    if (writableBatch.length === 0) return

    const now = Date.now()
    for (const pk of writableBatch) {
      fetchedAtByPubkey.set(pk, now)
    }

    useScrupleStore.setState((state) => {
      let changed = false
      const next: Record<string, string | null> = { ...state.addressesByPubkey }
      for (const pk of writableBatch) {
        const addr = extractScrupleFromPaymentTargetsEvent(newestByAuthor.get(pk))
        if (next[pk] !== addr) {
          next[pk] = addr
          changed = true
        }
      }
      if (!changed) return state

      const keys = Object.keys(next)
      if (keys.length > MAX_ENTRIES) {
        const overflow = keys.length - MAX_ENTRIES
        for (let i = 0; i < overflow; i++) {
          const oldKey = keys[i]
          delete next[oldKey]
          fetchedAtByPubkey.delete(oldKey)
        }
      }
      return { addressesByPubkey: next }
    })
  } catch {
    // Keep prior cached entry (if any) on transient relay failure without throwing.
  } finally {
    for (const pk of batch) inFlightPubkeys.delete(pk)
  }
}

export const useScrupleStore = create<ScrupleStoreState>(() => ({
  addressesByPubkey: {},

  queueScrupleLookup: (pubkey: string) => {
    const pk = pubkey.trim().toLowerCase()
    if (!isValidHex64(pk)) return
    if (inFlightPubkeys.has(pk) || pendingQueue.has(pk)) return

    const fetchedAt = fetchedAtByPubkey.get(pk)
    if (fetchedAt !== undefined && Date.now() - fetchedAt < TTL_MS) return

    pendingQueue.add(pk)
    if (!batchTimer) {
      batchTimer = setTimeout(() => {
        void flushBatch()
      }, DEBOUNCE_MS)
    }
  },

  setScrupleAddress: (pubkey: string, address: string | null) => {
    const pk = pubkey.trim().toLowerCase()
    if (!isValidHex64(pk)) return
    const clean = address ? sanitizeScrupleAddress(address) : null
    fetchedAtByPubkey.set(pk, Date.now())
    pendingQueue.delete(pk)

    useScrupleStore.setState((state) => {
      if (state.addressesByPubkey[pk] === clean) return state
      const next = { ...state.addressesByPubkey, [pk]: clean }
      const keys = Object.keys(next)
      if (keys.length > MAX_ENTRIES) {
        const overflow = keys.length - MAX_ENTRIES
        for (let i = 0; i < overflow; i++) {
          const oldKey = keys[i]
          if (oldKey === pk) continue
          delete next[oldKey]
          fetchedAtByPubkey.delete(oldKey)
        }
      }
      return { addressesByPubkey: next }
    })
  },

  resetScrupleCache: () => {
    if (batchTimer) {
      clearTimeout(batchTimer)
      batchTimer = null
    }
    pendingQueue.clear()
    inFlightPubkeys.clear()
    fetchedAtByPubkey.clear()
    useScrupleStore.setState({ addressesByPubkey: {} })
  },

  resetForTests: () => {
    useScrupleStore.getState().resetScrupleCache()
  },
}))
