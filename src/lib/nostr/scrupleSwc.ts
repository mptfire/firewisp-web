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
