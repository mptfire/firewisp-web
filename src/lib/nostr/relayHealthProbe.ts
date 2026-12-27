import {
  relayHealth,
  sanitizeOutboxRelayUrl,
  type RelayHealthTracker,
  type RelayNip11Summary,
} from './relayHealth'

export interface RelayProbeResult {
  url: string
  ok: boolean
  rttMs: number | null
  authRequired: boolean
  error?: string
  nip11?: RelayNip11Summary | null
}

export interface ProbeRelayOptions {
  timeoutMs?: number
  fetchNip11?: boolean
  signal?: AbortSignal
  tracker?: RelayHealthTracker
  WebSocketCtor?: typeof WebSocket
  fetchImpl?: typeof fetch
}

function parseNip11Doc(raw: unknown): RelayNip11Summary | null {
  if (!raw || typeof raw !== 'object') return null
  const doc = raw as Record<string, unknown>
  const lim =
    doc.limitation && typeof doc.limitation === 'object'
      ? (doc.limitation as Record<string, unknown>)
      : {}

  const rawSoftware = typeof doc.software === 'string' ? doc.software.trim() : ''
  const cleanSoftware = rawSoftware
    ? rawSoftware.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '').slice(0, 60)
    : undefined

  const rawName = typeof doc.name === 'string' ? doc.name.trim().slice(0, 60) : undefined
  const minPow =
    typeof lim.min_pow_difficulty === 'number' && Number.isFinite(lim.min_pow_difficulty)
      ? Math.max(0, Math.min(64, Math.floor(lim.min_pow_difficulty)))
      : 0

  return {
    ...(rawName ? { name: rawName } : {}),
    ...(cleanSoftware ? { software: cleanSoftware } : {}),
    authRequired: Boolean(lim.auth_required),
    paymentRequired: Boolean(lim.payment_required),
    restrictedWrites: Boolean(lim.restricted_writes),
    ...(minPow > 0 ? { minPowDifficulty: minPow } : {}),
  }
}

async function fetchRelayNip11(
  cleanWssUrl: string,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  fetchImpl: typeof fetch,
): Promise<RelayNip11Summary | null> {
  const httpsUrl = cleanWssUrl.replace(/^wss:\/\//i, 'https://')
  const controller = new AbortController()
  const onAbort = () => controller.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => controller.abort(), Math.min(timeoutMs, 3_000))
  try {
    const resp = await fetchImpl(httpsUrl, {
      method: 'GET',
      headers: { Accept: 'application/nostr+json' },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    })
    if (!resp.ok) return null
    const text = await resp.text()
    if (!text || text.length > 64_000) return null
    return parseNip11Doc(JSON.parse(text))
  } catch {
    return null
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onAbort)
  }
}

/**
 * Privacy-preserving local relay health probe.
 * Connects directly to the specified public wss:// relay (no third-party monitoring APIs,
 * no user pubkey sent) to measure REQ -> EOSE/AUTH RTT and optionally fetch its NIP-11 doc.
 */
export async function probeRelayHealth(
  rawUrl: string,
  options: ProbeRelayOptions = {},
): Promise<RelayProbeResult> {
  const clean = sanitizeOutboxRelayUrl(rawUrl)
  if (!clean) {
    return { url: rawUrl, ok: false, rttMs: null, authRequired: false, error: 'invalid url' }
  }

  const timeoutMs = Math.max(1_000, Math.min(options.timeoutMs ?? 4_500, 10_000))
  const tracker = options.tracker ?? relayHealth
  const WsCtor = options.WebSocketCtor ?? (typeof WebSocket !== 'undefined' ? WebSocket : undefined)
  const fetchImpl = options.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined)
  const fetchNip11 = options.fetchNip11 !== false

  if (!WsCtor) {
    return { url: clean, ok: false, rttMs: null, authRequired: false, error: 'no websocket' }
  }

  const nip11Promise =
    fetchNip11 && fetchImpl
      ? fetchRelayNip11(clean, timeoutMs, options.signal, fetchImpl)
      : Promise.resolve<RelayNip11Summary | null>(null)

  const wsResult = await new Promise<{
    ok: boolean
    rttMs: number | null
    authRequired: boolean
    error?: string
  }>((resolve) => {
    if (options.signal?.aborted) {
      resolve({ ok: false, rttMs: null, authRequired: false, error: 'aborted' })
      return
    }

    const startedAt = Date.now()
    let settled = false
    let ws: WebSocket | null = null

    const finish = (res: {
      ok: boolean
      rttMs: number | null
      authRequired: boolean
      error?: string
    }) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      try {
        ws?.close()
      } catch {
        // ignore close error
      }
      resolve(res)
    }

    const onAbort = () =>
      finish({ ok: false, rttMs: null, authRequired: false, error: 'aborted' })
    options.signal?.addEventListener('abort', onAbort, { once: true })

    const timer = setTimeout(() => {
      finish({ ok: false, rttMs: null, authRequired: false, error: 'timeout' })
    }, timeoutMs)

    try {
      ws = new WsCtor(clean)
    } catch {
      finish({ ok: false, rttMs: null, authRequired: false, error: 'connect error' })
      return
    }

    ws.addEventListener('open', () => {
      try {
        ws?.send(JSON.stringify(['REQ', 'fw-health', { kinds: [0], limit: 1 }]))
      } catch {
        finish({ ok: false, rttMs: null, authRequired: false, error: 'send failed' })
      }
    })

    ws.addEventListener('message', (ev) => {
      const rttMs = Math.max(1, Date.now() - startedAt)
      try {
        const msg = JSON.parse(String(ev.data))
        if (!Array.isArray(msg) || typeof msg[0] !== 'string') return
        if (msg[0] === 'EOSE' || msg[0] === 'EVENT') {
          finish({ ok: true, rttMs, authRequired: false })
        } else if (msg[0] === 'AUTH') {
          finish({ ok: true, rttMs, authRequired: true })
        } else if (msg[0] === 'CLOSED') {
          const reason = typeof msg[2] === 'string' ? msg[2] : ''
          if (/auth-required/i.test(reason)) {
            finish({ ok: true, rttMs, authRequired: true })
          } else if (/rate-?limit/i.test(reason)) {
            finish({ ok: false, rttMs, authRequired: false, error: 'rate-limited' })
          } else {
            finish({ ok: true, rttMs, authRequired: false })
          }
        }
      } catch {
        // ignore non-JSON frames
      }
    })

    ws.addEventListener('error', () => {
      finish({ ok: false, rttMs: null, authRequired: false, error: 'ws error' })
    })

    ws.addEventListener('close', (ev) => {
      finish({
        ok: false,
        rttMs: null,
        authRequired: false,
        error: ev.code ? `closed (${ev.code})` : 'closed',
      })
    })
  })

  const nip11 = await nip11Promise
  const mergedNip11: RelayNip11Summary | null =
    nip11 || wsResult.authRequired
      ? {
          ...(nip11 ?? {
            authRequired: false,
            paymentRequired: false,
            restrictedWrites: false,
          }),
          authRequired: Boolean(nip11?.authRequired || wsResult.authRequired),
        }
      : null

  if (mergedNip11) {
    tracker.recordNip11(clean, mergedNip11)
  }

  if (wsResult.error !== 'aborted') {
    if (wsResult.ok) {
      tracker.recordSuccess(clean, wsResult.rttMs ?? undefined)
    } else if (wsResult.error === 'rate-limited') {
      tracker.recordRateLimit(clean)
    } else {
      tracker.recordFailure(clean, Date.now(), wsResult.error ?? 'unreachable')
    }
  }

  return {
    url: clean,
    ok: wsResult.ok,
    rttMs: wsResult.rttMs,
    authRequired: Boolean(mergedNip11?.authRequired),
    ...(wsResult.error ? { error: wsResult.error } : {}),
    nip11: mergedNip11,
  }
}

export async function probeRelaysBatch(
  urls: readonly string[],
  options: ProbeRelayOptions & {
    concurrency?: number
    onProgress?: (completed: number, total: number, result: RelayProbeResult) => void
  } = {},
): Promise<RelayProbeResult[]> {
  const unique: string[] = []
  const seen = new Set<string>()
  for (const raw of urls) {
    const clean = sanitizeOutboxRelayUrl(raw)
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    unique.push(clean)
  }
  if (unique.length === 0) return []

  const concurrency = Math.max(1, Math.min(options.concurrency ?? 4, 6))
  const results: RelayProbeResult[] = new Array(unique.length)
  let nextIdx = 0
  let completed = 0

  const worker = async () => {
    while (nextIdx < unique.length && !options.signal?.aborted) {
      const idx = nextIdx++
      const res = await probeRelayHealth(unique[idx], options)
      results[idx] = res
      completed++
      options.onProgress?.(completed, unique.length, res)
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, unique.length) }, () => worker()))
  return results.filter(Boolean)
}
