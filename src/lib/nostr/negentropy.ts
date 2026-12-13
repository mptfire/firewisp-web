import type { Filter } from 'nostr-tools/filter'
import { sanitizePublicRelayUrl } from '../sanitize'
import { createGuardedWebSocket } from './wsGuard'

export const NEGENTROPY_PROTOCOL_VERSION = 0x61
const MODE_SKIP = 0
const MODE_FINGERPRINT = 1
const MODE_IDLIST = 2
const BOUND_INFINITY_TS = Number.MAX_SAFE_INTEGER
const ID_LIST_THRESHOLD = 32
const SPLIT_BUCKETS = 16
const MAX_ROUNDS = 16

export interface NegentropyItem {
  createdAt: number
  id: string
}

interface InternalItem {
  createdAt: number
  idBytes: Uint8Array
  idHex: string
}

interface Bound {
  createdAt: number
  idPrefix: Uint8Array
}

export function encodeVarint(n: number): number[] {
  if (!Number.isFinite(n) || n < 0) {
    throw new Error('Negentropy varint must be non-negative')
  }
  let v = BigInt(Math.floor(n))
  if (v === 0n) return [0]
  const out: number[] = []
  while (v > 0n) {
    out.push(Number(v & 0x7fn))
    v >>= 7n
  }
  out.reverse()
  for (let i = 0; i < out.length - 1; i++) {
    out[i] |= 0x80
  }
  return out
}

export const MAX_NEG_MSG_HEX_CHARS = 256_000
export const MAX_NEG_RANGES_PER_FRAME = 2_000
export const MAX_COLLECTED_NEED_IDS = 5_000

export function decodeVarint(bytes: Uint8Array, offset: number): { value: number; next: number } {
  let acc = 0n
  let i = offset
  while (i < bytes.length) {
    const b = bytes[i++]!
    acc = (acc << 7n) | BigInt(b & 0x7f)
    if (acc > BigInt(Number.MAX_SAFE_INTEGER)) {
      throw new Error('Negentropy varint exceeds safe integer range')
    }
    if ((b & 0x80) === 0) {
      return { value: Number(acc), next: i }
    }
    if (i - offset > 10) {
      throw new Error('Negentropy varint overflow')
    }
  }
  throw new Error('Truncated Negentropy varint')
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.trim().toLowerCase()
  if (clean.length % 2 !== 0 || !/^[0-9a-f]*$/.test(clean)) {
    throw new Error('Invalid hex string')
  }
  const out = new Uint8Array(clean.length / 2)
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
  }
  return out
}

function bytesToHex(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0')
  }
  return out
}

function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const len = Math.min(a.length, b.length)
  for (let i = 0; i < len; i++) {
    if (a[i]! !== b[i]!) return a[i]! < b[i]! ? -1 : 1
  }
  return a.length - b.length
}

function compareItemToBound(item: InternalItem, bound: Bound): number {
  if (item.createdAt !== bound.createdAt) {
    return item.createdAt < bound.createdAt ? -1 : 1
  }
  const cmp = compareBytes(item.idBytes, bound.idPrefix)
  return cmp === 0 ? 0 : cmp < 0 ? -1 : 1
}

function normalizeItems(items: readonly NegentropyItem[]): InternalItem[] {
  const out: InternalItem[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const idHex = item.id.trim().toLowerCase()
    if (!/^[0-9a-f]{64}$/.test(idHex) || seen.has(idHex)) continue
    seen.add(idHex)
    out.push({
      createdAt: Math.max(0, Math.floor(item.createdAt)),
      idBytes: hexToBytes(idHex),
      idHex,
    })
  }
  out.sort((a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt
    return compareBytes(a.idBytes, b.idBytes)
  })
  return out
}

function minimalPrefix(prev: InternalItem, curr: InternalItem): Uint8Array {
  if (prev.createdAt !== curr.createdAt) return new Uint8Array(0)
  for (let i = 0; i < 32; i++) {
    if (prev.idBytes[i] !== curr.idBytes[i]) {
      return curr.idBytes.slice(0, i + 1)
    }
  }
  return curr.idBytes
}

function addIdToAccumulator(acc: Uint8Array, idBytes: Uint8Array): void {
  let carry = 0
  for (let i = 0; i < 32; i++) {
    const sum = acc[i]! + idBytes[i]! + carry
    acc[i] = sum & 0xff
    carry = sum >> 8
  }
}

export async function computeNegentropyFingerprint(
  items: readonly NegentropyItem[] | readonly InternalItem[],
): Promise<Uint8Array> {
  const acc = new Uint8Array(32)
  for (const raw of items) {
    const idBytes = 'idBytes' in raw ? raw.idBytes : hexToBytes(raw.id)
    addIdToAccumulator(acc, idBytes)
  }
  const countVarint = encodeVarint(items.length)
  const payload = new Uint8Array(32 + countVarint.length)
  payload.set(acc, 0)
  payload.set(countVarint, 32)
  const digest = await crypto.subtle.digest('SHA-256', payload)
  return new Uint8Array(digest).slice(0, 16)
}

function encodeBound(out: number[], bound: Bound, lastTimestamp: number): number {
  if (bound.createdAt >= BOUND_INFINITY_TS) {
    out.push(...encodeVarint(0))
    out.push(...encodeVarint(0))
    return lastTimestamp
  }
  const delta = 1 + Math.max(0, bound.createdAt - lastTimestamp)
  out.push(...encodeVarint(delta))
  out.push(...encodeVarint(bound.idPrefix.length))
  for (let i = 0; i < bound.idPrefix.length; i++) {
    out.push(bound.idPrefix[i]!)
  }
  return bound.createdAt
}

function decodeBound(
  bytes: Uint8Array,
  offset: number,
  lastTimestamp: number,
): { bound: Bound; next: number; lastTimestamp: number } {
  const tsRes = decodeVarint(bytes, offset)
  const lenRes = decodeVarint(bytes, tsRes.next)
  const idLen = lenRes.value
  if (idLen > 32 || lenRes.next + idLen > bytes.length) {
    throw new Error('Invalid Negentropy bound length')
  }
  const idPrefix = bytes.slice(lenRes.next, lenRes.next + idLen)
  const next = lenRes.next + idLen

  if (tsRes.value === 0) {
    return {
      bound: { createdAt: BOUND_INFINITY_TS, idPrefix },
      next,
      lastTimestamp,
    }
  }
  const createdAt = lastTimestamp + tsRes.value - 1
  return {
    bound: { createdAt, idPrefix },
    next,
    lastTimestamp: createdAt,
  }
}

async function appendRange(
  out: number[],
  items: readonly InternalItem[],
  startIdx: number,
  endIdx: number,
  upperBound: Bound,
  lastTimestamp: number,
  skipIfEmpty = false,
): Promise<number> {
  const count = endIdx - startIdx
  let ts = lastTimestamp
  if (count === 0 && skipIfEmpty) {
    ts = encodeBound(out, upperBound, ts)
    out.push(MODE_SKIP)
    return ts
  }
  if (count <= ID_LIST_THRESHOLD) {
    ts = encodeBound(out, upperBound, ts)
    out.push(MODE_IDLIST)
    out.push(...encodeVarint(count))
    for (let i = startIdx; i < endIdx; i++) {
      const id = items[i]!.idBytes
      for (let j = 0; j < 32; j++) out.push(id[j]!)
    }
    return ts
  }

  const perBucket = Math.ceil(count / SPLIT_BUCKETS)
  for (let pos = startIdx; pos < endIdx; pos += perBucket) {
    const bucketEnd = Math.min(endIdx, pos + perBucket)
    const isLast = bucketEnd === endIdx
    const bucketBound: Bound = isLast
      ? upperBound
      : {
          createdAt: items[bucketEnd]!.createdAt,
          idPrefix: minimalPrefix(items[bucketEnd - 1]!, items[bucketEnd]!),
        }
    const fp = await computeNegentropyFingerprint(items.slice(pos, bucketEnd))
    ts = encodeBound(out, bucketBound, ts)
    out.push(MODE_FINGERPRINT)
    for (let j = 0; j < fp.length; j++) out.push(fp[j]!)
  }
  return ts
}

export async function encodeInitialNegentropyMessage(
  localItems: readonly NegentropyItem[] = [],
): Promise<string> {
  const items = normalizeItems(localItems)
  const out: number[] = [NEGENTROPY_PROTOCOL_VERSION]
  await appendRange(
    out,
    items,
    0,
    items.length,
    { createdAt: BOUND_INFINITY_TS, idPrefix: new Uint8Array(0) },
    0,
    false,
  )
  return bytesToHex(new Uint8Array(out))
}

function findUpperBoundIndex(
  items: readonly InternalItem[],
  startIdx: number,
  bound: Bound,
): number {
  let lo = startIdx
  let hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (compareItemToBound(items[mid]!, bound) < 0) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  return lo
}

export async function reconcileNegentropyMessage(
  localItems: readonly NegentropyItem[],
  hexMsg: string,
): Promise<{ nextMsgHex: string | null; needIds: string[]; haveIds: string[] }> {
  if (hexMsg.length > MAX_NEG_MSG_HEX_CHARS) {
    throw new Error('Negentropy message exceeds maximum frame size')
  }
  const items = normalizeItems(localItems)
  const bytes = hexToBytes(hexMsg)
  if (bytes.length === 0 || bytes[0] !== NEGENTROPY_PROTOCOL_VERSION) {
    throw new Error('Unsupported Negentropy protocol version')
  }

  let offset = 1
  let inLastTs = 0
  let outLastTs = 0
  let prevIndex = 0
  let rangeCount = 0
  const out: number[] = [NEGENTROPY_PROTOCOL_VERSION]
  const needIds: string[] = []
  const haveIds: string[] = []
  let hasOutgoing = false

  while (offset < bytes.length) {
    rangeCount += 1
    if (rangeCount > MAX_NEG_RANGES_PER_FRAME) {
      throw new Error('Negentropy frame exceeds maximum range count')
    }
    const bRes = decodeBound(bytes, offset, inLastTs)
    offset = bRes.next
    inLastTs = bRes.lastTimestamp
    if (offset >= bytes.length) break

    const mode = bytes[offset++]!
    const nextIndex = findUpperBoundIndex(items, prevIndex, bRes.bound)

    if (mode === MODE_SKIP) {
      outLastTs = encodeBound(out, bRes.bound, outLastTs)
      out.push(MODE_SKIP)
    } else if (mode === MODE_FINGERPRINT) {
      if (offset + 16 > bytes.length) {
        throw new Error('Truncated Negentropy fingerprint')
      }
      const theirFp = bytes.slice(offset, offset + 16)
      offset += 16
      const localSlice = items.slice(prevIndex, nextIndex)
      const ourFp = await computeNegentropyFingerprint(localSlice)
      if (compareBytes(ourFp, theirFp) === 0) {
        outLastTs = encodeBound(out, bRes.bound, outLastTs)
        out.push(MODE_SKIP)
      } else {
        hasOutgoing = true
        outLastTs = await appendRange(
          out,
          items,
          prevIndex,
          nextIndex,
          bRes.bound,
          outLastTs,
          false,
        )
      }
    } else if (mode === MODE_IDLIST) {
      const cntRes = decodeVarint(bytes, offset)
      offset = cntRes.next
      const count = cntRes.value
      if (offset + count * 32 > bytes.length) {
        throw new Error('Truncated Negentropy ID list')
      }
      const theirHexSet = new Set<string>()
      for (let i = 0; i < count; i++) {
        const idHex = bytesToHex(bytes.slice(offset, offset + 32))
        offset += 32
        theirHexSet.add(idHex)
      }

      const localHexSet = new Set<string>()
      for (let i = prevIndex; i < nextIndex; i++) {
        localHexSet.add(items[i]!.idHex)
      }

      for (const theirId of theirHexSet) {
        if (!localHexSet.has(theirId)) {
          needIds.push(theirId)
        }
      }
      for (let i = prevIndex; i < nextIndex; i++) {
        if (!theirHexSet.has(items[i]!.idHex)) {
          haveIds.push(items[i]!.idHex)
        }
      }

      outLastTs = encodeBound(out, bRes.bound, outLastTs)
      out.push(MODE_SKIP)
    } else {
      throw new Error(`Unknown Negentropy mode: ${mode}`)
    }

    prevIndex = nextIndex
  }

  return {
    nextMsgHex: hasOutgoing ? bytesToHex(new Uint8Array(out)) : null,
    needIds: [...new Set(needIds)],
    haveIds: [...new Set(haveIds)],
  }
}

export async function negentropySyncIds(params: {
  relayUrl: string
  filter: Filter
  localItems?: readonly NegentropyItem[]
  timeoutMs?: number
}): Promise<{ ok: boolean; needIds: string[]; error?: string }> {
  const cleanUrl = sanitizePublicRelayUrl(params.relayUrl)
  if (!cleanUrl) {
    return { ok: false, needIds: [], error: 'Invalid public relay URL' }
  }
  const WsCtor = createGuardedWebSocket(undefined, params.timeoutMs ?? 4500)
  if (!WsCtor) {
    return { ok: false, needIds: [], error: 'WebSocket unavailable' }
  }

  const localItems = params.localItems ?? []
  const initHex = await encodeInitialNegentropyMessage(localItems)
  const subId = `neg_${Math.random().toString(36).slice(2, 10)}`
  const timeoutMs = params.timeoutMs ?? 4500

  return new Promise((resolve) => {
    let settled = false
    let rounds = 0
    let inFlight = false
    const collectedNeedIds = new Set<string>()
    let ws: WebSocket | null = null

    const finish = (res: { ok: boolean; needIds: string[]; error?: string }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        if (ws && ws.readyState === 1) {
          ws.send(JSON.stringify(['NEG-CLOSE', subId]))
        }
      } catch {
        // ignore close send errors
      }
      try {
        ws?.close()
      } catch {
        // ignore socket close errors
      }
      resolve(res)
    }

    const timer = setTimeout(() => {
      finish({ ok: false, needIds: [...collectedNeedIds], error: 'Negentropy sync timeout' })
    }, timeoutMs)

    try {
      ws = new WsCtor(cleanUrl)
    } catch (err) {
      finish({
        ok: false,
        needIds: [],
        error: err instanceof Error ? err.message : 'WebSocket open failed',
      })
      return
    }

    ws.addEventListener('open', () => {
      try {
        ws?.send(JSON.stringify(['NEG-OPEN', subId, params.filter, initHex]))
      } catch (err) {
        finish({
          ok: false,
          needIds: [],
          error: err instanceof Error ? err.message : 'Failed to send NEG-OPEN',
        })
      }
    })

    ws.addEventListener('error', () => {
      finish({ ok: false, needIds: [], error: 'Negentropy relay socket error' })
    })

    ws.addEventListener('close', () => {
      if (!settled) {
        finish({ ok: false, needIds: [...collectedNeedIds], error: 'Socket closed before completion' })
      }
    })

    ws.addEventListener('message', (ev) => {
      if (settled) return
      try {
        const msg = JSON.parse(String((ev as MessageEvent).data)) as unknown
        if (!Array.isArray(msg) || msg[1] !== subId) return
        if (msg[0] === 'NEG-ERR') {
          finish({
            ok: false,
            needIds: [...collectedNeedIds],
            error: typeof msg[2] === 'string' ? msg[2] : 'NEG-ERR',
          })
          return
        }
        if (msg[0] === 'NEG-MSG' && typeof msg[2] === 'string') {
          if (inFlight || rounds >= MAX_ROUNDS) return
          inFlight = true
          rounds += 1
          void reconcileNegentropyMessage(localItems, msg[2])
            .then(({ nextMsgHex, needIds }) => {
              inFlight = false
              for (const id of needIds) {
                if (collectedNeedIds.size >= MAX_COLLECTED_NEED_IDS) break
                collectedNeedIds.add(id)
              }
              if (settled) return
              if (
                nextMsgHex &&
                rounds < MAX_ROUNDS &&
                collectedNeedIds.size < MAX_COLLECTED_NEED_IDS &&
                ws &&
                ws.readyState === 1
              ) {
                ws.send(JSON.stringify(['NEG-MSG', subId, nextMsgHex]))
              } else {
                finish({ ok: true, needIds: [...collectedNeedIds] })
              }
            })
            .catch((err) => {
              inFlight = false
              finish({
                ok: false,
                needIds: [...collectedNeedIds],
                error: err instanceof Error ? err.message : 'Negentropy reconciliation failed',
              })
            })
        }
      } catch {
        // ignore non-JSON frames
      }
    })
  })
}
