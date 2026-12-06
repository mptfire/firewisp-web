import type { Event } from 'nostr-tools/pure'
import { isValidHex64 } from '../sanitize'

export const KIND_NIP85_USER_ASSERTION = 30382

export interface WotEntry {
  vouches: number
  by: string[]
}

export type WotStatsRange = '7d' | '28d' | '6m' | '1y' | 'all'

export interface WotStatsPoint {
  day: string
  recordedAt: number
  follows: number
  trusted2Hop: number
  total2Hop: number
  followsCrawled: number
}

export interface WotStatsSummary {
  range: WotStatsRange
  points: WotStatsPoint[]
  latest: WotStatsPoint | null
  baseline: WotStatsPoint | null
  followsDelta: number | null
  trusted2HopDelta: number | null
  total2HopDelta: number | null
  peakFollows: number
  peakTrusted2Hop: number
  peakTotal2Hop: number
}

export interface WotGraphSnapshot {
  version: 1
  ownerPubkey: string
  updatedAt: number
  followsCrawled: number
  totalFollows: number
  entries: Record<string, WotEntry>
  history?: WotStatsPoint[]
}

export interface Nip85TrustScore {
  rank: number
  updatedAt: number
  providerPubkey: string
}

export interface WotEvaluation {
  trusted: boolean
  hop: 0 | 1 | 2 | null
  vouches: number
  by: string[]
  nip85Rank?: number
}

const MAX_SNAPSHOT_ENTRIES = 3000
const MAX_SAMPLE_VOUCHERS = 3
const MAX_NIP85_CACHE_ENTRIES = 5000
const MAX_WOT_HISTORY_DAYS = 1825
const DAY_KEY_RE = /^\d{4}-\d{2}-\d{2}$/

const RANGE_DAYS: Record<Exclude<WotStatsRange, 'all'>, number> = {
  '7d': 7,
  '28d': 28,
  '6m': 180,
  '1y': 365,
}

const DB_NAME = 'firewisp_wot_v1'
const DB_VERSION = 2
const GRAPH_STORE = 'graphs'
const NIP85_STORE = 'nip85'
const HISTORY_STORE = 'history'

function openWotDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null)
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(GRAPH_STORE)) {
          db.createObjectStore(GRAPH_STORE, { keyPath: 'ownerPubkey' })
        }
        if (!db.objectStoreNames.contains(NIP85_STORE)) {
          db.createObjectStore(NIP85_STORE, { keyPath: 'cacheKey' })
        }
        if (!db.objectStoreNames.contains(HISTORY_STORE)) {
          db.createObjectStore(HISTORY_STORE, { keyPath: 'ownerPubkey' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
      req.onblocked = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export function buildWotGraphFromContactLists(params: {
  ownerPubkey: string
  follows: readonly string[]
  contactEvents: readonly Event[]
  maxEntries?: number
}): WotGraphSnapshot {
  const ownerPk = params.ownerPubkey.toLowerCase()
  const maxEntries = Math.max(100, Math.min(10000, params.maxEntries ?? MAX_SNAPSHOT_ENTRIES))

  const followSet = new Set<string>()
  for (const f of params.follows) {
    const clean = f.trim().toLowerCase()
    if (isValidHex64(clean) && clean !== ownerPk) followSet.add(clean)
  }

  const latestByAuthor = new Map<string, Event>()
  for (const ev of params.contactEvents) {
    if (!ev || ev.kind !== 3) continue
    const authorPk = ev.pubkey.toLowerCase()
    if (!followSet.has(authorPk)) continue
    const prev = latestByAuthor.get(authorPk)
    if (!prev || ev.created_at > prev.created_at) {
      latestByAuthor.set(authorPk, ev)
    }
  }

  const counts = new Map<string, WotEntry>()
  for (const [endorserPk, ev] of latestByAuthor) {
    const seenInList = new Set<string>()
    for (const t of ev.tags) {
      if (t[0] !== 'p' || !t[1]) continue
      const targetPk = t[1].trim().toLowerCase()
      if (
        seenInList.has(targetPk) ||
        targetPk === ownerPk ||
        followSet.has(targetPk) ||
        !isValidHex64(targetPk)
      ) {
        continue
      }
      seenInList.add(targetPk)
      const cur = counts.get(targetPk)
      if (cur) {
        cur.vouches += 1
        if (cur.by.length < MAX_SAMPLE_VOUCHERS) {
          cur.by.push(endorserPk)
        }
      } else {
        counts.set(targetPk, {
          vouches: 1,
          by: [endorserPk],
        })
      }
    }
  }

  const sorted = [...counts.entries()]
    .sort((a, b) => b[1].vouches - a[1].vouches)
    .slice(0, maxEntries)

  const entries: Record<string, WotEntry> = {}
  for (const [pk, entry] of sorted) {
    entries[pk] = entry
  }

  return {
    version: 1,
    ownerPubkey: ownerPk,
    updatedAt: Math.floor(Date.now() / 1000),
    followsCrawled: latestByAuthor.size,
    totalFollows: followSet.size,
    entries,
  }
}

export function getWotAuthorsForThreshold(
  entries: Record<string, WotEntry>,
  minVouches: number,
  limit = 200,
): string[] {
  const threshold = Math.max(1, Math.floor(minVouches))
  const list: Array<[string, number]> = []
  for (const [pk, entry] of Object.entries(entries)) {
    if (entry && entry.vouches >= threshold) {
      list.push([pk, entry.vouches])
    }
  }
  list.sort((a, b) => b[1] - a[1])
  return list.slice(0, limit).map(([pk]) => pk)
}

export function formatUtcDayKey(timestampSec: number): string {
  const sec = Number.isFinite(timestampSec) && timestampSec >= 0 ? Math.floor(timestampSec) : 0
  return new Date(sec * 1000).toISOString().slice(0, 10)
}

export function countWotAuthorsForThreshold(
  entries: Record<string, WotEntry>,
  minVouches: number,
): number {
  const threshold = Math.max(1, Math.floor(minVouches))
  let count = 0
  for (const entry of Object.values(entries)) {
    if (entry && entry.vouches >= threshold) count += 1
  }
  return count
}

function normalizeWotStatsPoint(raw: unknown): WotStatsPoint | null {
  if (!raw || typeof raw !== 'object') return null
  const c = raw as Partial<WotStatsPoint>
  if (typeof c.day !== 'string' || !DAY_KEY_RE.test(c.day)) return null
  const parsedMs = Date.parse(`${c.day}T00:00:00Z`)
  if (!Number.isFinite(parsedMs) || new Date(parsedMs).toISOString().slice(0, 10) !== c.day) {
    return null
  }
  const intOrNull = (val: unknown): number | null =>
    typeof val === 'number' && Number.isFinite(val) && val >= 0 ? Math.floor(val) : null

  const recordedAt = intOrNull(c.recordedAt)
  const follows = intOrNull(c.follows)
  const trusted2Hop = intOrNull(c.trusted2Hop)
  const total2Hop = intOrNull(c.total2Hop)
  const followsCrawled = intOrNull(c.followsCrawled)
  if (
    recordedAt === null ||
    follows === null ||
    trusted2Hop === null ||
    total2Hop === null ||
    followsCrawled === null
  ) {
    return null
  }
  return { day: c.day, recordedAt, follows, trusted2Hop, total2Hop, followsCrawled }
}

export function upsertWotStatsPoint(
  points: readonly WotStatsPoint[],
  next: WotStatsPoint,
  maxDays = MAX_WOT_HISTORY_DAYS,
): WotStatsPoint[] {
  const byDay = new Map<string, WotStatsPoint>()
  for (const item of points) {
    const clean = normalizeWotStatsPoint(item)
    if (clean) byDay.set(clean.day, clean)
  }
  const cleanNext = normalizeWotStatsPoint(next)
  if (cleanNext) {
    byDay.set(cleanNext.day, cleanNext)
  }
  const sorted = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day))
  const cap = Math.max(1, Math.floor(maxDays))
  return sorted.length > cap ? sorted.slice(sorted.length - cap) : sorted
}

export function sanitizeWotStatsHistory(
  raw: unknown,
  maxDays = MAX_WOT_HISTORY_DAYS,
): WotStatsPoint[] {
  if (!Array.isArray(raw)) return []
  const byDay = new Map<string, WotStatsPoint>()
  for (const item of raw) {
    const clean = normalizeWotStatsPoint(item)
    if (clean) byDay.set(clean.day, clean)
  }
  const sorted = [...byDay.values()].sort((a, b) => a.day.localeCompare(b.day))
  const cap = Math.max(1, Math.floor(maxDays))
  return sorted.length > cap ? sorted.slice(sorted.length - cap) : sorted
}

export function computeWotStatsSummary(
  points: readonly WotStatsPoint[],
  range: WotStatsRange,
  nowSec = Math.floor(Date.now() / 1000),
): WotStatsSummary {
  const sorted = sanitizeWotStatsHistory(points, Number.MAX_SAFE_INTEGER)
  if (sorted.length === 0) {
    return {
      range,
      points: [],
      latest: null,
      baseline: null,
      followsDelta: null,
      trusted2HopDelta: null,
      total2HopDelta: null,
      peakFollows: 0,
      peakTrusted2Hop: 0,
      peakTotal2Hop: 0,
    }
  }

  let inWindow: WotStatsPoint[]
  let preWindowBaseline: WotStatsPoint | null = null

  if (range === 'all') {
    inWindow = sorted
  } else {
    const days = RANGE_DAYS[range]
    const todayStartSec = Math.floor(nowSec / 86400) * 86400
    const windowStartDay = formatUtcDayKey(todayStartSec - (days - 1) * 86400)
    inWindow = []
    for (const p of sorted) {
      if (p.day < windowStartDay) {
        preWindowBaseline = p
      } else {
        inWindow.push(p)
      }
    }
  }

  if (inWindow.length === 0) {
    return {
      range,
      points: [],
      latest: null,
      baseline: null,
      followsDelta: null,
      trusted2HopDelta: null,
      total2HopDelta: null,
      peakFollows: 0,
      peakTrusted2Hop: 0,
      peakTotal2Hop: 0,
    }
  }

  const latest = inWindow[inWindow.length - 1]!
  const baseline = preWindowBaseline ?? inWindow[0]!
  const hasComparison = baseline.day !== latest.day

  let peakFollows = 0
  let peakTrusted2Hop = 0
  let peakTotal2Hop = 0
  for (const p of inWindow) {
    if (p.follows > peakFollows) peakFollows = p.follows
    if (p.trusted2Hop > peakTrusted2Hop) peakTrusted2Hop = p.trusted2Hop
    if (p.total2Hop > peakTotal2Hop) peakTotal2Hop = p.total2Hop
  }

  return {
    range,
    points: inWindow,
    latest,
    baseline,
    followsDelta: hasComparison ? latest.follows - baseline.follows : null,
    trusted2HopDelta: hasComparison ? latest.trusted2Hop - baseline.trusted2Hop : null,
    total2HopDelta: hasComparison ? latest.total2Hop - baseline.total2Hop : null,
    peakFollows,
    peakTrusted2Hop,
    peakTotal2Hop,
  }
}

export function formatWotHistoryCsv(points: readonly WotStatsPoint[]): string {
  const sorted = sanitizeWotStatsHistory(points, Number.MAX_SAFE_INTEGER)
  const lines = ['day,recorded_at,follows,trusted_2hop,total_2hop,follows_crawled']
  for (const p of sorted) {
    lines.push(
      `${p.day},${p.recordedAt},${p.follows},${p.trusted2Hop},${p.total2Hop},${p.followsCrawled}`,
    )
  }
  return `${lines.join('\n')}\n`
}

export function evaluateWotStatus(params: {
  targetPubkey: string
  myPubkey: string | null
  followsSet: ReadonlySet<string>
  entries: Record<string, WotEntry>
  minVouches: number
  nip85Scores?: Record<string, Nip85TrustScore>
  nip85MinRank?: number
}): WotEvaluation {
  const cleanTarget = params.targetPubkey.trim().toLowerCase()
  const cleanMe = params.myPubkey?.trim().toLowerCase() || ''
  const nip85Score = params.nip85Scores?.[cleanTarget]
  const nip85Rank = nip85Score?.rank
  const minRank = Math.max(1, Math.min(100, params.nip85MinRank ?? 20))
  const nip85Trusted = nip85Rank !== undefined && nip85Rank >= minRank

  if (cleanMe && cleanTarget === cleanMe) {
    return { trusted: true, hop: 0, vouches: 0, by: [], nip85Rank }
  }
  if (params.followsSet.has(cleanTarget)) {
    return { trusted: true, hop: 1, vouches: 0, by: [], nip85Rank }
  }

  const entry = params.entries[cleanTarget]
  if (entry) {
    const trusted = entry.vouches >= Math.max(1, Math.floor(params.minVouches)) || nip85Trusted
    return {
      trusted,
      hop: 2,
      vouches: entry.vouches,
      by: entry.by,
      nip85Rank,
    }
  }

  return {
    trusted: nip85Trusted,
    hop: null,
    vouches: 0,
    by: [],
    nip85Rank,
  }
}

export function serializeWotSnapshot(snapshot: WotGraphSnapshot): string {
  return JSON.stringify(snapshot)
}

export function parseWotSnapshotJson(
  raw: string,
  expectedOwnerPubkey: string,
): WotGraphSnapshot | null {
  const expectedPk = expectedOwnerPubkey.trim().toLowerCase()
  if (!isValidHex64(expectedPk)) return null
  try {
    const parsed = JSON.parse(raw) as Partial<WotGraphSnapshot> | null
    if (!parsed || typeof parsed !== 'object') return null
    if (parsed.version !== 1) return null
    if (typeof parsed.ownerPubkey !== 'string') return null
    if (parsed.ownerPubkey.trim().toLowerCase() !== expectedPk) return null

    const updatedAt =
      typeof parsed.updatedAt === 'number' && Number.isFinite(parsed.updatedAt) && parsed.updatedAt >= 0
        ? Math.floor(parsed.updatedAt)
        : 0
    const followsCrawled =
      typeof parsed.followsCrawled === 'number' &&
      Number.isFinite(parsed.followsCrawled) &&
      parsed.followsCrawled >= 0
        ? Math.floor(parsed.followsCrawled)
        : 0
    const totalFollows =
      typeof parsed.totalFollows === 'number' &&
      Number.isFinite(parsed.totalFollows) &&
      parsed.totalFollows >= 0
        ? Math.floor(parsed.totalFollows)
        : 0

    if (!parsed.entries || typeof parsed.entries !== 'object' || Array.isArray(parsed.entries)) {
      return null
    }

    const validatedList: Array<[string, WotEntry]> = []
    for (const [rawPk, rawEntry] of Object.entries(parsed.entries)) {
      const pk = rawPk.trim().toLowerCase()
      if (!isValidHex64(pk) || pk === expectedPk) continue
      if (!rawEntry || typeof rawEntry !== 'object') continue
      const candidate = rawEntry as { vouches?: unknown; by?: unknown }
      const vouches =
        typeof candidate.vouches === 'number' &&
        Number.isFinite(candidate.vouches) &&
        candidate.vouches >= 1
          ? Math.floor(candidate.vouches)
          : 0
      if (vouches < 1) continue

      const by: string[] = []
      if (Array.isArray(candidate.by)) {
        for (const rawVoucher of candidate.by) {
          if (typeof rawVoucher !== 'string') continue
          const vPk = rawVoucher.trim().toLowerCase()
          if (isValidHex64(vPk) && !by.includes(vPk)) {
            by.push(vPk)
            if (by.length >= MAX_SAMPLE_VOUCHERS) break
          }
        }
      }
      validatedList.push([pk, { vouches, by }])
    }

    validatedList.sort((a, b) => b[1].vouches - a[1].vouches)
    const entries: Record<string, WotEntry> = {}
    for (const [pk, entry] of validatedList.slice(0, MAX_SNAPSHOT_ENTRIES)) {
      entries[pk] = entry
    }

    const history = sanitizeWotStatsHistory(parsed.history)

    const result: WotGraphSnapshot = {
      version: 1,
      ownerPubkey: expectedPk,
      updatedAt,
      followsCrawled,
      totalFollows,
      entries,
    }
    if (history.length > 0) {
      result.history = history
    }
    return result
  } catch {
    return null
  }
}

export function parseNip85AssertionEvent(
  ev: Pick<Event, 'kind' | 'pubkey' | 'tags' | 'created_at'>,
  expectedProviderPubkey: string,
): { targetPubkey: string; score: Nip85TrustScore } | null {
  if (!ev || ev.kind !== KIND_NIP85_USER_ASSERTION) return null
  const expectedProvider = expectedProviderPubkey.trim().toLowerCase()
  const actualProvider = ev.pubkey?.trim().toLowerCase() || ''
  if (!isValidHex64(expectedProvider) || actualProvider !== expectedProvider) return null

  const dTag = ev.tags.find((t) => t[0] === 'd' && t[1])?.[1]?.trim().toLowerCase()
  if (!dTag || !isValidHex64(dTag)) return null

  const rawRank = ev.tags.find((t) => t[0] === 'rank' && t[1])?.[1]
  if (rawRank === undefined) return null
  const numericRank = Number(rawRank)
  if (!Number.isFinite(numericRank)) return null

  const rank = Math.min(100, Math.max(0, Math.round(numericRank)))
  return {
    targetPubkey: dTag,
    score: {
      rank,
      updatedAt: ev.created_at,
      providerPubkey: expectedProvider,
    },
  }
}

export async function loadWotSnapshotFromDb(
  ownerPubkey: string,
): Promise<WotGraphSnapshot | null> {
  const cleanPk = ownerPubkey.trim().toLowerCase()
  if (!isValidHex64(cleanPk)) return null
  const db = await openWotDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(GRAPH_STORE, 'readonly')
      const req = tx.objectStore(GRAPH_STORE).get(cleanPk)
      req.onsuccess = () => {
        const res = req.result as WotGraphSnapshot | undefined
        if (!res || res.version !== 1 || res.ownerPubkey !== cleanPk || !res.entries) {
          resolve(null)
          return
        }
        resolve(res)
      }
      req.onerror = () => resolve(null)
      tx.oncomplete = () => db.close()
    } catch {
      db.close()
      resolve(null)
    }
  })
}

export async function saveWotSnapshotToDb(snapshot: WotGraphSnapshot): Promise<void> {
  if (!isValidHex64(snapshot.ownerPubkey)) return
  if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
    void navigator.storage.persist().catch(() => {})
  }
  const db = await openWotDb()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(GRAPH_STORE, 'readwrite')
      tx.objectStore(GRAPH_STORE).put(snapshot)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
      tx.onabort = () => {
        db.close()
        resolve()
      }
    } catch {
      db.close()
      resolve()
    }
  })
}

export async function deleteWotSnapshotFromDb(ownerPubkey: string): Promise<void> {
  const cleanPk = ownerPubkey.trim().toLowerCase()
  if (!isValidHex64(cleanPk)) return
  const db = await openWotDb()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(GRAPH_STORE, 'readwrite')
      tx.objectStore(GRAPH_STORE).delete(cleanPk)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
    } catch {
      db.close()
      resolve()
    }
  })
}

export async function loadNip85CacheFromDb(
  cacheKey: string,
): Promise<Record<string, Nip85TrustScore>> {
  if (!cacheKey) return {}
  const db = await openWotDb()
  if (!db) return {}
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(NIP85_STORE, 'readonly')
      const req = tx.objectStore(NIP85_STORE).get(cacheKey)
      req.onsuccess = () => {
        const res = req.result as { cacheKey?: string; scores?: Record<string, Nip85TrustScore> } | undefined
        resolve(res?.scores && typeof res.scores === 'object' ? res.scores : {})
      }
      req.onerror = () => resolve({})
      tx.oncomplete = () => db.close()
    } catch {
      db.close()
      resolve({})
    }
  })
}

export async function saveNip85CacheToDb(
  cacheKey: string,
  scores: Record<string, Nip85TrustScore>,
): Promise<void> {
  if (!cacheKey) return
  const db = await openWotDb()
  if (!db) return
  const entries = Object.entries(scores)
    .sort((a, b) => b[1].updatedAt - a[1].updatedAt)
    .slice(0, MAX_NIP85_CACHE_ENTRIES)
  const trimmed: Record<string, Nip85TrustScore> = {}
  for (const [k, v] of entries) trimmed[k] = v

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(NIP85_STORE, 'readwrite')
      tx.objectStore(NIP85_STORE).put({ cacheKey, scores: trimmed })
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
    } catch {
      db.close()
      resolve()
    }
  })
}

export async function loadWotHistoryFromDb(ownerPubkey: string): Promise<WotStatsPoint[]> {
  const cleanPk = ownerPubkey.trim().toLowerCase()
  if (!isValidHex64(cleanPk)) return []
  const db = await openWotDb()
  if (!db) return []
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(HISTORY_STORE, 'readonly')
      const req = tx.objectStore(HISTORY_STORE).get(cleanPk)
      req.onsuccess = () => {
        const res = req.result as { ownerPubkey?: string; points?: unknown } | undefined
        resolve(sanitizeWotStatsHistory(res?.points))
      }
      req.onerror = () => resolve([])
      tx.oncomplete = () => db.close()
    } catch {
      db.close()
      resolve([])
    }
  })
}

export async function saveWotHistoryToDb(
  ownerPubkey: string,
  points: readonly WotStatsPoint[],
): Promise<void> {
  const cleanPk = ownerPubkey.trim().toLowerCase()
  if (!isValidHex64(cleanPk)) return
  const db = await openWotDb()
  if (!db) return
  const cleanPoints = sanitizeWotStatsHistory(points)
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(HISTORY_STORE, 'readwrite')
      tx.objectStore(HISTORY_STORE).put({ ownerPubkey: cleanPk, points: cleanPoints })
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
      tx.onabort = () => {
        db.close()
        resolve()
      }
    } catch {
      db.close()
      resolve()
    }
  })
}

export async function deleteWotHistoryFromDb(ownerPubkey: string): Promise<void> {
  const cleanPk = ownerPubkey.trim().toLowerCase()
  if (!isValidHex64(cleanPk)) return
  const db = await openWotDb()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(HISTORY_STORE, 'readwrite')
      tx.objectStore(HISTORY_STORE).delete(cleanPk)
      tx.oncomplete = () => {
        db.close()
        resolve()
      }
      tx.onerror = () => {
        db.close()
        resolve()
      }
    } catch {
      db.close()
      resolve()
    }
  })
}
