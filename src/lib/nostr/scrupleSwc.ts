/**
 * NWC / SWC capability detection for firewisp.de.
 *
 * A single `nostr+walletconnect://` URI can point at a Lightning NWC wallet, a Scruple L1 SWC
 * wallet (NIP-47 `scruple_l1` extension), or both. This inspects the wallet's replaceable
 * `kind:13194` info event on the URI's (SSRF-guarded `wss://`) relays and reports which rail(s)
 * the wallet supports, so Scruple L1 Scraps and Lightning Zaps never cross-fire.
 */
import { verifyEvent, type Event } from 'nostr-tools/pure'
import {
  KIND_SWC_INFO,
  SWC_ENCRYPTION,
  createIndependentRelayPool,
  parseSWCUri,
  type ParsedSWCUri,
  type RelayPoolHandle,
} from './swc-core/index'

export interface NwcRailSupport {
  uri: ParsedSWCUri
  supportsScrupleL1: boolean
  supportsLightning: boolean
  supportsNip44V2: boolean
  methods: Set<string>
  extensions: Set<string>
}

export interface InspectNwcOptions {
  timeoutMs?: number
  /** Grace period after the first info event for a newer replaceable event from another relay. */
  graceMs?: number
  /** Injected relay transport for tests. */
  poolFactory?: (relays: string[]) => RelayPoolHandle
}

function splitTokens(values: string[]): string[] {
  return values.flatMap((v) => v.trim().split(/\s+/)).filter(Boolean)
}

function tagTokens(evt: Event, name: string): string[] {
  const out: string[] = []
  for (const tag of evt.tags) {
    if (tag[0] !== name) continue
    for (let i = 1; i < tag.length; i++) {
      const v = tag[i]
      if (typeof v === 'string') out.push(v)
    }
  }
  return splitTokens(out)
}

export async function inspectNwcConnection(
  rawUri: string,
  opts: InspectNwcOptions = {},
): Promise<NwcRailSupport> {
  // Enforces wss:// + SSRF / parser-differential guard before opening any socket.
  const uri = parseSWCUri(rawUri)
  const pool = (opts.poolFactory ?? createIndependentRelayPool)(uri.relays)
  const timeoutMs = opts.timeoutMs ?? 10_000
  const graceMs = opts.graceMs ?? 600

  try {
    const infoEvent = await new Promise<Event | null>((resolve) => {
      let best: Event | null = null
      let done = false
      let timer: ReturnType<typeof setTimeout> | null = null
      let graceTimer: ReturnType<typeof setTimeout> | null = null
      let unsub: () => void = () => {}
      const finish = () => {
        if (done) return
        done = true
        if (timer) clearTimeout(timer)
        if (graceTimer) clearTimeout(graceTimer)
        try {
          unsub()
        } catch {
          /* ignore */
        }
        resolve(best)
      }
      timer = setTimeout(finish, timeoutMs)
      unsub = pool.subscribe(
        { kinds: [KIND_SWC_INFO], authors: [uri.walletPubkey], limit: 1 },
        (evt: Event) => {
          if (!evt || evt.kind !== KIND_SWC_INFO || evt.pubkey !== uri.walletPubkey) return
          if (!verifyEvent(evt)) return
          if (!best || evt.created_at > best.created_at) {
            best = evt
            if (graceTimer) clearTimeout(graceTimer)
            graceTimer = setTimeout(finish, graceMs)
          }
        },
      )
    })

    if (!infoEvent) {
      throw new Error('Wallet info event (kind:13194) not found on paired relays')
    }

    const methods = new Set(splitTokens([infoEvent.content]))
    const extensions = new Set(tagTokens(infoEvent, 'extensions'))
    const encryptions = new Set(tagTokens(infoEvent, 'encryption'))

    const supportsNip44V2 = encryptions.has(SWC_ENCRYPTION)
    const supportsScrupleL1 =
      supportsNip44V2 && extensions.has('scruple_l1') && methods.has('pay_scruple')
    const supportsLightning = methods.has('pay_invoice')

    if (!supportsScrupleL1 && !supportsLightning) {
      throw new Error('Connected wallet advertises neither scruple_l1 nor Lightning pay_invoice')
    }

    return {
      uri,
      supportsScrupleL1,
      supportsLightning,
      supportsNip44V2,
      methods,
      extensions,
    }
  } finally {
    try {
      pool.close()
    } catch {
      /* ignore */
    }
  }
}

// ---------------------------------------------------------------------------
// Shared inspection cache (rail-cross-firing fix)
//
// WalletSection (settings) and ScrupleQrModal (Scrap button) must agree on what
// the saved NWC URI supports. A Lightning-only NWC wallet (Alby/Primal/CoinOS/
// Zeus) MUST never receive `pay_scruple` RPCs and MUST NOT shadow an installed
// `window.scruple` extension: callers gate SWC routing on
// `supportsScrupleL1 === true` from this cache, and fall back otherwise.
// Inspection results (including failures) are cached per URI with a short TTL;
// failed inspections are cached too so an unknown wallet fail-safes to the
// static-QR/window.scruple fallback instead of retrying sockets per modal open.
// ---------------------------------------------------------------------------

export interface CachedNwcInspection {
  uri: string
  supportsScrupleL1: boolean
  supportsLightning: boolean
  supportsNip44V2: boolean
  /** false when inspection failed (treated as "no SWC routing" by callers). */
  ok: boolean
  error?: string
  at: number
}

const inspectionCache = new Map<string, CachedNwcInspection>()
const inspectionInFlight = new Map<string, Promise<CachedNwcInspection>>()
/**
 * Success TTL shortened from 5 min to 60 s (audit run-2 batch E, lb12.13194-cache-stale-rail-window):
 * a wallet that revoked `scruple_l1` was still routed as SWC-capable for up to 5 minutes; 60 s bounds
 * the stale window while keeping one relay sweep per minute per URI (callers fail safe on stale).
 */
export const INSPECTION_TTL_MS = 60_000
/** A failed inspection is only a transient relay miss until proven otherwise: short TTL + 1 retry. */
const FAILURE_TTL_MS = 15_000
const FAILURE_RETRY_DELAY_MS = 500

export function getCachedNwcInspection(uri: string): CachedNwcInspection | null {
  const hit = inspectionCache.get(uri)
  if (!hit) return null
  const ttl = hit.ok ? INSPECTION_TTL_MS : FAILURE_TTL_MS
  if (Date.now() - hit.at > ttl) {
    inspectionCache.delete(uri)
    return null
  }
  return hit
}

/** Drop a cached inspection (e.g. when the user saves a new NWC/SWC URI). */
export function invalidateNwcInspectionCache(uri: string): void {
  inspectionCache.delete(uri)
  inspectionInFlight.delete(uri)
}

export function clearNwcInspectionCacheForTests(): void {
  inspectionCache.clear()
  inspectionInFlight.clear()
}

/** Test-only seeding (no sockets). */
export function seedNwcInspectionCacheForTests(
  uri: string,
  result: { supportsScrupleL1: boolean; supportsLightning: boolean; supportsNip44V2?: boolean; ok?: boolean; error?: string },
): void {
  inspectionCache.set(uri, {
    uri,
    supportsScrupleL1: result.supportsScrupleL1,
    supportsLightning: result.supportsLightning,
    supportsNip44V2: result.supportsNip44V2 ?? true,
    ok: result.ok ?? true,
    error: result.error,
    at: Date.now(),
  })
}

/**
 * Cached/shared inspectNwcConnection: identical rail semantics, one relay sweep
 * per URI per TTL regardless of how many components ask. Never throws — an
 * inspection failure is cached as ok:false (no SWC routing).
 */
export async function inspectNwcConnectionCached(
  rawUri: string,
  opts: InspectNwcOptions = {},
): Promise<CachedNwcInspection> {
  const hit = getCachedNwcInspection(rawUri)
  if (hit) return hit
  const flying = inspectionInFlight.get(rawUri)
  if (flying) return flying
  const promise = (async () => {
    try {
      // One retry before caching a failure: a new pairing's kind:13194 may not have
      // propagated to the relays yet when the first sweep runs.
      let res
      try {
        res = await inspectNwcConnection(rawUri, opts)
      } catch {
        await new Promise((r) => setTimeout(r, FAILURE_RETRY_DELAY_MS))
        res = await inspectNwcConnection(rawUri, opts)
      }
      const entry: CachedNwcInspection = {
        uri: rawUri,
        supportsScrupleL1: res.supportsScrupleL1,
        supportsLightning: res.supportsLightning,
        supportsNip44V2: res.supportsNip44V2,
        ok: true,
        at: Date.now(),
      }
      inspectionCache.set(rawUri, entry)
      return entry
    } catch (e) {
      const entry: CachedNwcInspection = {
        uri: rawUri,
        supportsScrupleL1: false,
        supportsLightning: false,
        supportsNip44V2: false,
        ok: false,
        error: e instanceof Error ? e.message : String(e),
        at: Date.now(),
      }
      inspectionCache.set(rawUri, entry)
      return entry
    } finally {
      inspectionInFlight.delete(rawUri)
    }
  })()
  inspectionInFlight.set(rawUri, promise)
  return promise
}
