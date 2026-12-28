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
/** Session-scoped persistence for optimistic receipts (public data: txid/vout/amount/keys). */
const OPTIMISTIC_KEY = 'fw_scrap_optimistic_v1'

const fetchedAtByNote = new Map<string, number>()
const fetchedAtByCoord = new Map<string, number>()
const inFlightNotes = new Set<string>()
const pendingQueue = new Set<string>()
const pendingCoordQueue = new Set<string>()
let batchTimer: ReturnType<typeof setTimeout> | null = null

/** Compact grain display next to the ℈ icon: 5k / 25k / 100k / 1.5M (owner roadmap 2026-12-17). */
export function fmtGrainsK(totalGrains: string): string {
  try {
    const g = BigInt(totalGrains || '0');
    if (g <= 0n) return '';
    if (g < 1000n) return g.toString(10);
    const oneDec = (n: bigint, d: bigint) => {
      const whole = n / d;
      const frac = ((n % d) * 10n) / d;
      return frac === 0n ? whole.toString(10) : `${whole}.${frac}`;
    };
    if (g < 1_000_000n) return `${oneDec(g, 1000n)}k`;
    if (g < 1_000_000_000n) return `${oneDec(g, 1_000_000n)}M`;
    return `${oneDec(g, 1_000_000_000n)}B`;
  } catch {
    return '';
  }
}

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
  /** Deduplicated receipts sorted by highest amount then newest first (for hover/detail lists). */
  receipts?: ScrapReceipt[]
}

interface ScrapStoreState {
  byNote: Record<string, ScrapNoteSummary>
  /** Addressable ("a"-tag) targets — live-stream / kind:3xxxxx coordinate Scraps. */
  byCoordinate: Record<string, ScrapNoteSummary>
  queueScrapLookup: (noteId: string) => void
  queueScrapLookupForCoordinate: (coordinate: string) => void
  addReceipts: (noteId: string, receipts: ScrapReceipt[], minePubkey?: string | null) => void
  optimisticAdd: (noteId: string, r: { txid: string; vout: number; amountGrains: string; pubkey?: string | null }) => void
  optimisticAddCoordinate: (
    coordinate: string,
    r: { txid: string; vout: number; amountGrains: string; pubkey?: string | null },
  ) => void
  resetForTests: () => void
}

function emptySummary(): ScrapNoteSummary {
  return { count: 0, totalGrains: '0', mine: false, keys: [], receipts: [] }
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

function targetCoordinates(ev: Event): string[] {
  return ev.tags.filter((t) => t[0] === 'a' && typeof t[1] === 'string').map((t) => t[1]!.trim().toLowerCase())
}

/** NIP-33 addressable coordinate: "kind:pubkey" or "kind:pubkey:d". */
function isValidCoordinate(coord: string): boolean {
  return /^\d+:[0-9a-f]{64}(:[^:\s]*)?$/i.test(coord.trim())
}

// ---------------------------------------------------------------------------
// Optimistic receipts: visible immediately after a settled L1 Scrap, kept in
// sessionStorage so a refresh keeps the ℈ lit until the relay fetch confirms
// (relay receipts dedupe by the same `${txid}:${vout}` key). Receipts are
// public social data — no secrets in this storage.
// ---------------------------------------------------------------------------
const optimisticByNote = new Map<string, ScrapReceipt[]>()
const optimisticByCoord = new Map<string, ScrapReceipt[]>()

function loadOptimistic(): void {
  try {
    const raw = sessionStorage.getItem(OPTIMISTIC_KEY)
    if (!raw) return
    const parsed = JSON.parse(raw) as { notes?: [string, ScrapReceipt[]][]; coords?: [string, ScrapReceipt[]][] }
    if (!parsed || typeof parsed !== 'object') return
    for (const [id, list] of parsed.notes ?? []) {
      if (isValidHex64(id) && Array.isArray(list)) optimisticByNote.set(id.toLowerCase(), list)
    }
    for (const [coord, list] of parsed.coords ?? []) {
      if (isValidCoordinate(coord) && Array.isArray(list)) optimisticByCoord.set(coord.trim().toLowerCase(), list)
    }
  } catch {
    /* private browsing / corrupt entry: start clean */
  }
}

function saveOptimistic(): void {
  try {
    const notes = [...optimisticByNote.entries()].slice(-200)
    const coords = [...optimisticByCoord.entries()].slice(-200)
    sessionStorage.setItem(OPTIMISTIC_KEY, JSON.stringify({ notes, coords }))
  } catch {
    /* ignore quota errors */
  }
}

function optimisticReceipt(r: { txid: string; vout: number; amountGrains: string; pubkey?: string | null }): ScrapReceipt {
  return {
    id: `optimistic:${r.txid.toLowerCase()}:${r.vout}`,
    pubkey: (r.pubkey ?? '').toLowerCase(),
    txid: r.txid.toLowerCase(),
    vout: r.vout,
    amountGrains: r.amountGrains,
    createdAt: Math.floor(Date.now() / 1000),
  }
}

const MAX_RECEIPTS_PER_SUMMARY = 50

function sortScrapReceipts(list: ScrapReceipt[]): ScrapReceipt[] {
  return [...list]
    .sort((a, b) => {
      try {
        const diff = BigInt(b.amountGrains || '0') - BigInt(a.amountGrains || '0')
        if (diff !== 0n) return diff > 0n ? 1 : -1
      } catch {
        // fall through to timestamp sort
      }
      return b.createdAt - a.createdAt
    })
    .slice(0, MAX_RECEIPTS_PER_SUMMARY)
}

function summarise(receipts: ScrapReceipt[]): ScrapNoteSummary {
  const mine = myPubkey()
  const keys: string[] = []
  const unique: ScrapReceipt[] = []
  let total = 0n
  let mineFlag = false
  for (const r of receipts) {
    const key = `${r.txid}:${r.vout}`
    if (keys.includes(key)) continue
    keys.push(key)
    unique.push(r)
    total += BigInt(r.amountGrains)
    if (mine && r.pubkey === mine) mineFlag = true
  }
  return {
    count: keys.length,
    totalGrains: total.toString(10),
    mine: mineFlag,
    keys,
    receipts: sortScrapReceipts(unique),
  }
}

// Last fetched relay receipts per target (needed to rebuild merged views after optimistic adds).
const relayNoteReceipts = new Map<string, ScrapReceipt[]>()
const relayCoordReceipts = new Map<string, ScrapReceipt[]>()

/** Relay receipts merged with session-persisted optimistic receipts (dedupe by txid:vout). */
function mergedNoteSummary(noteId: string): ScrapNoteSummary {
  return summarise([...(relayNoteReceipts.get(noteId) ?? []), ...(optimisticByNote.get(noteId) ?? [])])
}

function mergedCoordSummary(coord: string): ScrapNoteSummary {
  return summarise([...(relayCoordReceipts.get(coord) ?? []), ...(optimisticByCoord.get(coord) ?? [])])
}

function writeMergedNote(noteId: string, summary: ScrapNoteSummary): void {
  useScrapStore.setState((state) => ({ byNote: { ...state.byNote, [noteId]: summary } }))
}

function writeMergedCoord(coord: string, summary: ScrapNoteSummary): void {
  useScrapStore.setState((state) => ({ byCoordinate: { ...state.byCoordinate, [coord]: summary } }))
}

async function flushBatch(): Promise<void> {
  batchTimer = null
  const batch = [...pendingQueue].slice(0, BATCH_SIZE)
  for (const id of batch) pendingQueue.delete(id)
  const coordBatch = [...pendingCoordQueue].slice(0, BATCH_SIZE)
  for (const c of coordBatch) pendingCoordQueue.delete(c)
  if (pendingQueue.size > 0 || pendingCoordQueue.size > 0) {
    if (!batchTimer) batchTimer = setTimeout(() => void flushBatch(), 150)
  }
  if (batch.length === 0 && coordBatch.length === 0) return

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
    const [noteEvs, coordEvs] = await Promise.all([
      batch.length > 0
        ? nostrPool.query(relays, { kinds: [KIND_SCRAP_RECEIPT], '#e': batch, limit: batch.length * 4 }, QUERY_TIMEOUT_MS)
        : Promise.resolve([] as Event[]),
      coordBatch.length > 0
        ? nostrPool.query(
            relays,
            { kinds: [KIND_SCRAP_RECEIPT], '#a': coordBatch, limit: coordBatch.length * 4 },
            QUERY_TIMEOUT_MS,
          )
        : Promise.resolve([] as Event[]),
    ])

    const byNote = new Map<string, ScrapReceipt[]>()
    for (const ev of noteEvs) {
      const receipt = parseScrapReceipt(ev)
      if (!receipt) continue
      for (const noteId of targetNotes(ev)) {
        const list = byNote.get(noteId) ?? []
        list.push(receipt)
        byNote.set(noteId, list)
      }
    }
    const byCoord = new Map<string, ScrapReceipt[]>()
    for (const ev of coordEvs) {
      const receipt = parseScrapReceipt(ev)
      if (!receipt) continue
      for (const coord of targetCoordinates(ev)) {
        const list = byCoord.get(coord) ?? []
        list.push(receipt)
        byCoord.set(coord, list)
      }
    }

    const now = Date.now()
    for (const id of batch) {
      const updatedAt = fetchedAtByNote.get(id)
      if (updatedAt === undefined || updatedAt < startedAt) fetchedAtByNote.set(id, now)
    }
    for (const c of coordBatch) {
      const updatedAt = fetchedAtByCoord.get(c)
      if (updatedAt === undefined || updatedAt < startedAt) fetchedAtByCoord.set(c, now)
    }

    useScrapStore.setState((state) => {
      const next = { ...state.byNote }
      let changed = false
      for (const id of batch) {
        // Merge with optimistic receipts so a slow/failed relay fetch never un-lights ℈;
        // once the relay receipt arrives it dedupes against the optimistic entry by key.
        const relay = byNote.get(id) ?? []
        relayNoteReceipts.set(id, relay)
        const summary = mergedNoteSummary(id)
        const prev = next[id]
        if (
          !prev ||
          prev.count !== summary.count ||
          prev.totalGrains !== summary.totalGrains ||
          prev.mine !== summary.mine ||
          (prev.receipts?.length ?? 0) !== (summary.receipts?.length ?? 0)
        ) {
          next[id] = summary
          changed = true
        }
      }
      const nextCoords = { ...state.byCoordinate }
      let changedCoords = false
      for (const c of coordBatch) {
        const relay = byCoord.get(c) ?? []
        relayCoordReceipts.set(c, relay)
        const summary = mergedCoordSummary(c)
        const prev = nextCoords[c]
        if (
          !prev ||
          prev.count !== summary.count ||
          prev.totalGrains !== summary.totalGrains ||
          prev.mine !== summary.mine
        ) {
          nextCoords[c] = summary
          changedCoords = true
        }
      }
      if (!changed && !changedCoords) return state
      if (changed) {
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
      }
      return changedCoords ? { byNote: next, byCoordinate: nextCoords } : { byNote: next }
    })
  } catch {
    // transient relay failure: keep previous cached summaries
  } finally {
    for (const id of batch) inFlightNotes.delete(id)
  }
}

function optimisticInto(
  map: Map<string, ScrapReceipt[]>,
  key: string,
  viewOf: (id: string) => ScrapNoteSummary | undefined,
  write: (id: string, s: ScrapNoteSummary) => void,
  relayMap: Map<string, ScrapReceipt[]>,
  mergedOf: (id: string) => ScrapNoteSummary,
  r: { txid: string; vout: number; amountGrains: string; pubkey?: string | null },
): void {
  const receipt = optimisticReceipt(r)
  const key0 = `${receipt.txid}:${receipt.vout}`
  // Caller-supplied pubkey = the user's own receipt (optimistic receipts are self-authored).
  const selfAuthored = Boolean(myPubkey(receipt.pubkey))
  // Already visible in the current view (relay echo or duplicate)? Keep the stored optimistic
  // entry (so a refresh keeps the light) but never double-count.
  const list = map.get(key) ?? []
  if (!list.some((x) => `${x.txid}:${x.vout}` === key0)) {
    list.push(receipt)
    map.set(key, list)
    saveOptimistic()
  }
  const prev = viewOf(key)
  if (!prev) {
    write(key, { ...mergedOf(key), mine: mergedOf(key).mine || selfAuthored })
    return
  }
  if (prev.keys.includes(key0)) return
  relayMap.set(key, relayMap.get(key) ?? [])
  const merged = { ...mergedOf(key), mine: mergedOf(key).mine || selfAuthored }
  // If the current view holds receipts the maps have never seen (externally seeded state),
  // merge additively onto it instead of rebuilding from the maps alone.
  const baseKeys = new Set(merged.keys)
  const external = prev.keys.filter((k) => !baseKeys.has(k))
  if (external.length === 0) {
    write(key, merged)
    return
  }
  write(key, {
    count: prev.count + 1,
    totalGrains: (BigInt(prev.totalGrains || '0') + BigInt(receipt.amountGrains || '0')).toString(10),
    mine: prev.mine || selfAuthored,
    keys: [...prev.keys, key0],
    receipts: sortScrapReceipts([...(prev.receipts ?? []), receipt]),
  })
}

loadOptimistic()
// Re-light immediately after a page refresh (relay fetches catch up afterwards).
export const useScrapStore = create<ScrapStoreState>(() => ({
  byNote: {},
  byCoordinate: {},

  queueScrapLookup: (noteId: string) => {
    const id = noteId.trim().toLowerCase()
    if (!isValidHex64(id)) return
    if (inFlightNotes.has(id) || pendingQueue.has(id)) return
    const fetchedAt = fetchedAtByNote.get(id)
    if (fetchedAt !== undefined && Date.now() - fetchedAt < TTL_MS) return
    pendingQueue.add(id)
    if (!batchTimer) batchTimer = setTimeout(() => void flushBatch(), DEBOUNCE_MS)
  },

  queueScrapLookupForCoordinate: (coordinate: string) => {
    const coord = coordinate.trim().toLowerCase()
    if (!isValidCoordinate(coord)) return
    if (pendingCoordQueue.has(coord)) return
    const fetchedAt = fetchedAtByCoord.get(coord)
    if (fetchedAt !== undefined && Date.now() - fetchedAt < TTL_MS) return
    pendingCoordQueue.add(coord)
    if (!batchTimer) batchTimer = setTimeout(() => void flushBatch(), DEBOUNCE_MS)
  },

  addReceipts: (noteId: string, receipts: ScrapReceipt[], minePubkey?: string | null) => {
    const id = noteId.trim().toLowerCase()
    if (!isValidHex64(id)) return
    const mine = myPubkey(minePubkey)
    useScrapStore.setState((state) => {
      const prev = state.byNote[id] ?? emptySummary()
      const keys = [...prev.keys]
      const unique = [...(prev.receipts ?? [])]
      let total = BigInt(prev.totalGrains || '0')
      let mineFlag = prev.mine
      for (const r of receipts) {
        const key = `${r.txid}:${r.vout}`
        if (keys.includes(key)) continue
        keys.push(key)
        unique.push(r)
        total += BigInt(r.amountGrains)
        if (mine && r.pubkey.toLowerCase() === mine) mineFlag = true
      }
      return {
        byNote: {
          ...state.byNote,
          [id]: {
            count: keys.length,
            totalGrains: total.toString(10),
            mine: mineFlag,
            keys,
            receipts: sortScrapReceipts(unique),
          },
        },
      }
    })
  },

  /** Instant visual confirmation on the ℈ icon — fires the moment the L1 payment settles. */
  optimisticAdd: (noteId, r) => {
    const id = noteId.trim().toLowerCase()
    if (!isValidHex64(id)) return
    optimisticInto(
      optimisticByNote,
      id,
      (k) => useScrapStore.getState().byNote[k],
      writeMergedNote,
      relayNoteReceipts,
      mergedNoteSummary,
      r,
    )
  },

  optimisticAddCoordinate: (coordinate, r) => {
    const coord = coordinate.trim().toLowerCase()
    if (!isValidCoordinate(coord)) return
    optimisticInto(
      optimisticByCoord,
      coord,
      (k) => useScrapStore.getState().byCoordinate[k],
      writeMergedCoord,
      relayCoordReceipts,
      mergedCoordSummary,
      r,
    )
  },

  resetForTests: () => {
    if (batchTimer) {
      clearTimeout(batchTimer)
      batchTimer = null
    }
    pendingQueue.clear()
    pendingCoordQueue.clear()
    inFlightNotes.clear()
    fetchedAtByNote.clear()
    fetchedAtByCoord.clear()
    optimisticByNote.clear()
    optimisticByCoord.clear()
    relayNoteReceipts.clear()
    relayCoordReceipts.clear()
    try {
      sessionStorage.removeItem(OPTIMISTIC_KEY)
    } catch {
      /* ignore */
    }
    useScrapStore.setState({ byNote: {}, byCoordinate: {} })
  },
}))

// Re-light immediately after a page refresh (relay fetches catch up afterwards).
// Runs after store creation — these merges call useScrapStore.setState().
for (const id of optimisticByNote.keys()) {
  relayNoteReceipts.set(id, relayNoteReceipts.get(id) ?? [])
  writeMergedNote(id, mergedNoteSummary(id))
}
for (const coord of optimisticByCoord.keys()) {
  relayCoordReceipts.set(coord, relayCoordReceipts.get(coord) ?? [])
  writeMergedCoord(coord, mergedCoordSummary(coord))
}
