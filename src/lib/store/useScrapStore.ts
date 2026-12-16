import { create } from 'zustand'
import { verifyEvent, type Event } from 'nostr-tools/pure'
import { FIREWISP_RELAY } from '../constants'
import { nostrPool } from '../nostr/pool'
import { isValidHex64, sanitizePublicRelayUrl } from '../sanitize'
import { useAuthStore } from './useAuthStore'
import { useNostrStore } from './useNostrStore'
import { useSettingsStore } from './useSettingsStore'

/** kind:9323 Scruple Layer 1 Scrap receipts (draft NIP, nips#2585). */
export const KIND_SCRAP_RECEIPT = 9323

const TTL_MS = 5 * 60_000
const DEBOUNCE_MS = 250
const BATCH_SIZE = 40
const QUERY_TIMEOUT_MS = 3_000
const MAX_ENTRIES = 2_000

const fetchedAtByNote = new Map<string, number>()
const inFlightNotes = new Set<string>()
const pendingQueue = new Set<string>()
let batchTimer: ReturnType<typeof setTimeout> | null = null

export interface ScrapReceipt {
  id: string
  pubkey: string
  txid: string
  vout: number
  amountGrains: string
  payto?: string
  createdAt: number
}

export interface ScrapNoteSummary {
  /** Unique (txid, vout) receipts for this note. */
  count: number
  /** Total grains across unique receipts (base-10 string). */
  totalGrains: string
  /** True when the signed-in user's pubkey authored a receipt on this note. */
  mine: boolean
  /** Dedupe keys `${txid}:${vout}` already counted. */
  keys: string[]
}

interface ScrapStoreState {
  byNote: Record<string, ScrapNoteSummary>
  queueScrapLookup: (noteId: string) => void
  addReceipts: (noteId: string, receipts: ScrapReceipt[], minePubkey?: string | null) => void
  optimisticAdd: (noteId: string, r: { txid: string; vout: number; amountGrains: string; pubkey?: string | null }) => void
  resetForTests: () => void
}

function emptySummary(): ScrapNoteSummary {
  return { count: 0, totalGrains: '0', mine: false, keys: [] }
}

function myPubkey(fallback?: string | null): string | null {
  const direct = fallback ?? useAuthStore.getState().pubkey
  if (typeof direct === 'string' && isValidHex64(direct.toLowerCase())) return direct.toLowerCase()
  return null
}

/** Parse one verified kind:9323 receipt into a ScrapReceipt (dedupe key = txid:vout). */
export function parseScrapReceipt(ev: Event): ScrapReceipt | null {
  if (!ev || ev.kind !== KIND_SCRAP_RECEIPT || !Array.isArray(ev.tags)) return null
  if (!verifyEvent(ev)) return null
  const get = (name: string): string | undefined => ev.tags.find((t) => t[0] === name)?.[1]
  const txid = (get('txid') ?? '').toLowerCase()
  const voutRaw = get('vout') ?? ''
  const amount = get('amount') ?? ''
  if (!/^[0-9a-f]{64}$/.test(txid)) return null
  if (!/^\d+$/.test(voutRaw)) return null
  if (!/^\d+$/.test(amount)) return null
  return {
    id: ev.id,
    pubkey: ev.pubkey.toLowerCase(),
    txid,
    vout: Number(voutRaw),
    amountGrains: amount,
    payto: get('payto'),
    createdAt: ev.created_at,
  }
}

function targetNotes(ev: Event): string[] {
  return ev.tags.filter((t) => t[0] === 'e' && typeof t[1] === 'string').map((t) => t[1]!.toLowerCase())
}

async function flushBatch(): Promise<void> {
  batchTimer = null
  const batch = [...pendingQueue].slice(0, BATCH_SIZE)
  for (const id of batch) pendingQueue.delete(id)
  if (pendingQueue.size > 0 && !batchTimer) {
    batchTimer = setTimeout(() => void flushBatch(), 150)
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

  const startedAt = Date.now()
  for (const id of batch) inFlightNotes.add(id)
  try {
    const evs = await nostrPool.query(
      relays,
      { kinds: [KIND_SCRAP_RECEIPT], '#e': batch, limit: batch.length * 4 },
      QUERY_TIMEOUT_MS,
    )
    const byNote = new Map<string, ScrapReceipt[]>()
    for (const ev of evs) {
      const receipt = parseScrapReceipt(ev)
      if (!receipt) continue
      for (const noteId of targetNotes(ev)) {
        const list = byNote.get(noteId) ?? []
        list.push(receipt)
        byNote.set(noteId, list)
      }
    }
    const now = Date.now()
    for (const id of batch) {
      const updatedAt = fetchedAtByNote.get(id)
      if (updatedAt === undefined || updatedAt < startedAt) fetchedAtByNote.set(id, now)
    }
    useScrapStore.setState((state) => {
      const next = { ...state.byNote }
      let changed = false
      for (const id of batch) {
        const receipts = byNote.get(id) ?? []
        const summary = summarise(receipts)
        const prev = next[id]
        if (!prev || prev.count !== summary.count || prev.totalGrains !== summary.totalGrains || prev.mine !== summary.mine) {
          next[id] = summary
          changed = true
        }
      }
      if (!changed) return state
      const keys = Object.keys(next)
      if (keys.length > MAX_ENTRIES) {
        for (let i = 0; i < keys.length - MAX_ENTRIES; i++) {
          const oldKey = keys[i]
          if (oldKey) {
            delete next[oldKey]
            fetchedAtByNote.delete(oldKey)
          }
        }
      }
      return { byNote: next }
    })
  } catch {
    // transient relay failure: keep previous cached summary
  } finally {
    for (const id of batch) inFlightNotes.delete(id)
  }
}

function summarise(receipts: ScrapReceipt[]): ScrapNoteSummary {
  const mine = myPubkey()
  const keys: string[] = []
  let total = 0n
  let mineFlag = false
  for (const r of receipts) {
    const key = `${r.txid}:${r.vout}`
    if (keys.includes(key)) continue
    keys.push(key)
    total += BigInt(r.amountGrains)
    if (mine && r.pubkey === mine) mineFlag = true
  }
  return { count: keys.length, totalGrains: total.toString(10), mine: mineFlag, keys }
}

export const useScrapStore = create<ScrapStoreState>(() => ({
  byNote: {},

  queueScrapLookup: (noteId: string) => {
    const id = noteId.trim().toLowerCase()
    if (!isValidHex64(id)) return
    if (inFlightNotes.has(id) || pendingQueue.has(id)) return
    const fetchedAt = fetchedAtByNote.get(id)
    if (fetchedAt !== undefined && Date.now() - fetchedAt < TTL_MS) return
    pendingQueue.add(id)
    if (!batchTimer) batchTimer = setTimeout(() => void flushBatch(), DEBOUNCE_MS)
  },

  addReceipts: (noteId: string, receipts: ScrapReceipt[], minePubkey?: string | null) => {
    const id = noteId.trim().toLowerCase()
    if (!isValidHex64(id)) return
    const mine = myPubkey(minePubkey)
    useScrapStore.setState((state) => {
      const prev = state.byNote[id] ?? emptySummary()
      const keys = [...prev.keys]
      let total = BigInt(prev.totalGrains || '0')
      let mineFlag = prev.mine
      for (const r of receipts) {
        const key = `${r.txid}:${r.vout}`
        if (keys.includes(key)) continue
        keys.push(key)
        total += BigInt(r.amountGrains)
        if (mine && r.pubkey.toLowerCase() === mine) mineFlag = true
      }
      return { byNote: { ...state.byNote, [id]: { count: keys.length, totalGrains: total.toString(10), mine: mineFlag, keys } } }
    })
  },

  /** Instant visual confirmation when onScrapSettled publishes a receipt (before relay fetch catches up). */
  optimisticAdd: (noteId, r) => {
    const id = noteId.trim().toLowerCase()
    if (!isValidHex64(id)) return
    const mine = myPubkey(r.pubkey)
    useScrapStore.setState((state) => {
      const prev = state.byNote[id] ?? emptySummary()
      const key = `${r.txid.toLowerCase()}:${r.vout}`
      if (prev.keys.includes(key)) return state
      const total = BigInt(prev.totalGrains || '0') + BigInt(r.amountGrains || '0')
      return {
        byNote: {
          ...state.byNote,
          [id]: {
            count: prev.count + 1,
            totalGrains: total.toString(10),
            mine: prev.mine || Boolean(mine),
            keys: [...prev.keys, key],
          },
        },
      }
    })
  },

  resetForTests: () => {
    if (batchTimer) {
      clearTimeout(batchTimer)
      batchTimer = null
    }
    pendingQueue.clear()
    inFlightNotes.clear()
    fetchedAtByNote.clear()
    useScrapStore.setState({ byNote: {} })
  },
}))
