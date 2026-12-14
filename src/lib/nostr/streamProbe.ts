import { sanitizePublicHttpsUrl } from '../sanitize'
import { isWhepStreamUrl } from './nip53'

export type StreamLiveness = 'live' | 'ended' | 'offline' | 'unknown'

const PROBE_CACHE_TTL_MS = 45_000
const DEFAULT_PROBE_TIMEOUT_MS = 5_000

interface ProbeCacheEntry {
  status: StreamLiveness
  checkedAt: number
}

const probeCache = new Map<string, ProbeCacheEntry>()

/**
 * Clears cached HLS liveness responses (used by unit tests).
 */
export function clearStreamProbeCacheForTests(): void {
  probeCache.clear()
}

function classifyManifestText(body: string): StreamLiveness {
  const trimmed = body.trimStart()
  if (!trimmed) return 'unknown'
  if (trimmed.includes('#EXTM3U')) {
    const isMasterPlaylist = trimmed.includes('#EXT-X-STREAM-INF')
    if (!isMasterPlaylist && trimmed.includes('#EXT-X-ENDLIST')) {
      return 'ended'
    }
    return 'live'
  }
  if (/^<(?:!doctype\s+html|html)\b/i.test(trimmed)) {
    return 'unknown'
  }
  return 'live'
}

/**
 * Privacy-safe, opt-in HLS manifest probe: sends no cookies or referrer and fails open
 * (`'unknown'`) on CORS/network/5xx errors so live streams behind strict CDNs are never hidden.
 */
export async function probeHlsManifestLiveness(
  rawUrl?: string | null,
  opts: { timeoutMs?: number; bypassCache?: boolean } = {},
): Promise<StreamLiveness> {
  const safeUrl = sanitizePublicHttpsUrl(rawUrl)
  if (!safeUrl) return 'offline'
  if (isWhepStreamUrl(safeUrl)) return 'unknown'

  const now = Date.now()
  if (!opts.bypassCache) {
    const cached = probeCache.get(safeUrl)
    if (cached && now - cached.checkedAt < PROBE_CACHE_TTL_MS) {
      return cached.status
    }
  }

  const controller = new AbortController()
  const timeoutId = setTimeout(() => controller.abort(), opts.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS)

  try {
    const res = await fetch(safeUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/vnd.apple.mpegurl, application/x-mpegurl, text/plain, */*',
      },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: controller.signal,
    })

    let status: StreamLiveness
    if (res.status === 404 || res.status === 410) {
      status = 'offline'
    } else if (!res.ok) {
      status = 'unknown'
    } else {
      const text = (await res.text()).slice(0, 16_384)
      status = classifyManifestText(text)
    }

    probeCache.set(safeUrl, { status, checkedAt: Date.now() })
    return status
  } catch {
    return 'unknown'
  } finally {
    clearTimeout(timeoutId)
  }
}

/**
 * Probes multiple stream URLs with bounded concurrency to avoid connection storms.
 */
export async function probeLiveStreamsBatch(
  items: Array<{ aTag: string; url?: string }>,
  opts: { concurrency?: number; bypassCache?: boolean; timeoutMs?: number } = {},
): Promise<Record<string, StreamLiveness>> {
  const results: Record<string, StreamLiveness> = {}
  if (items.length === 0) return results

  const limit = Math.max(1, Math.min(6, opts.concurrency ?? 4))
  let nextIdx = 0

  const worker = async () => {
    while (nextIdx < items.length) {
      const current = items[nextIdx++]
      results[current.aTag] = await probeHlsManifestLiveness(current.url, {
        bypassCache: opts.bypassCache,
        timeoutMs: opts.timeoutMs,
      })
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()))
  return results
}
