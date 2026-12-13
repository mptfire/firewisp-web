import { verifyEvent, type Event } from 'nostr-tools/pure'
import { DEFAULT_BLOSSOM_FALLBACK, DEFAULT_BLOSSOM_PRIMARY } from '../constants'
import { isValidHex64, sanitizeBlossomUrl, sanitizePublicHttpsUrl } from '../sanitize'
import { formatBlossomHost, KIND_BLOSSOM_SERVER_LIST, sha256Hex } from './blossom'
import { extractBlossomSha256 } from './content'
import { nostrPool, type FireWispPool } from './pool'

export const MAX_FAILOVER_BLOB_BYTES = 15 * 1024 * 1024
export const FAILOVER_FETCH_TIMEOUT_MS = 4_500
export const MAX_BUD03_AUTHOR_SERVERS = 6
export const MAX_FAILOVER_CANDIDATE_URLS = 8
const FAILOVER_CONCURRENCY = 4
const AUTHOR_SERVER_CACHE_MAX = 200
const AUTHOR_SERVER_TTL_MS = 10 * 60 * 1000

const SAFE_FAILOVER_MIME_TYPES = new Set([
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/jxl',
  'image/bmp',
  'image/heic',
  'image/heif',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
  'video/x-m4v',
  'video/3gpp',
  'video/x-matroska',
  'audio/mpeg',
  'audio/mp3',
  'audio/ogg',
  'audio/wav',
  'audio/x-wav',
  'audio/webm',
  'audio/aac',
  'audio/mp4',
  'audio/flac',
  'audio/opus',
  'audio/x-m4a',
])

const ACTIVE_SCRIPT_MIME_RE = /(svg|html|xml|script)/i

const authorBlossomCache = new Map<string, { servers: string[]; fetchedAt: number }>()

export function clearBlossomFailoverCacheForTests(): void {
  authorBlossomCache.clear()
}

export function extractBud03ServersFromEvent(ev: Pick<Event, 'tags'>): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const tag of ev.tags) {
    if (tag[0] !== 'server' || typeof tag[1] !== 'string') continue
    const clean = sanitizeBlossomUrl(tag[1])
    if (clean && !seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
      if (out.length >= MAX_BUD03_AUTHOR_SERVERS) break
    }
  }
  return out
}

export async function fetchAuthorBlossomServers(
  authorPubkey: string,
  readRelays: readonly string[],
  pool: FireWispPool = nostrPool,
): Promise<string[]> {
  const pk = authorPubkey.trim().toLowerCase()
  if (!isValidHex64(pk)) return []

  const cached = authorBlossomCache.get(pk)
  if (cached && Date.now() - cached.fetchedAt < AUTHOR_SERVER_TTL_MS) {
    authorBlossomCache.delete(pk)
    authorBlossomCache.set(pk, cached)
    return cached.servers
  }

  if (readRelays.length === 0) return []
  try {
    const events = await pool.query(
      readRelays.slice(0, 8),
      { kinds: [KIND_BLOSSOM_SERVER_LIST], authors: [pk], limit: 2 },
      3000,
    )
    const newest = events
      .filter((e) => e.pubkey.toLowerCase() === pk && verifyEvent(e))
      .sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))[0]
    const servers = newest ? extractBud03ServersFromEvent(newest) : []
    if (authorBlossomCache.size >= AUTHOR_SERVER_CACHE_MAX) {
      const oldest = authorBlossomCache.keys().next().value
      if (oldest !== undefined) authorBlossomCache.delete(oldest)
    }
    authorBlossomCache.set(pk, { servers, fetchedAt: Date.now() })
    return servers
  } catch {
    return []
  }
}

export function buildFailoverCandidateUrls(params: {
  failedUrl: string
  sha256: string
  authorServers: readonly string[]
  userServers?: readonly string[]
  strictRelayOnly?: boolean
}): string[] {
  const hash = params.sha256.trim().toLowerCase()
  if (!isValidHex64(hash)) return []

  let failedHost = ''
  let ext = ''
  try {
    const parsed = new URL(params.failedUrl)
    failedHost = parsed.hostname.toLowerCase()
    const m = /\.[a-z0-9]{2,5}$/i.exec(parsed.pathname)
    if (m) ext = m[0].toLowerCase()
  } catch {
    // keep empty
  }

  const rawPool = params.strictRelayOnly
    ? [...(params.userServers ?? [])]
    : [
        ...params.authorServers.slice(0, MAX_BUD03_AUTHOR_SERVERS),
        ...(params.userServers ?? []),
        DEFAULT_BLOSSOM_FALLBACK,
        DEFAULT_BLOSSOM_PRIMARY,
      ]

  const servers: string[] = []
  const seenServers = new Set<string>()
  for (const raw of rawPool) {
    const clean = sanitizeBlossomUrl(raw)
    if (!clean || seenServers.has(clean)) continue
    if (failedHost && formatBlossomHost(clean).toLowerCase() === failedHost) continue
    seenServers.add(clean)
    servers.push(clean)
  }

  const urls: string[] = []
  const seenUrls = new Set<string>()
  for (const server of servers) {
    const paths = ext ? [`${server}/${hash}${ext}`, `${server}/${hash}`] : [`${server}/${hash}`]
    for (const candidate of paths) {
      const safe = sanitizePublicHttpsUrl(candidate)
      if (safe && !seenUrls.has(safe)) {
        seenUrls.add(safe)
        urls.push(safe)
        if (urls.length >= MAX_FAILOVER_CANDIDATE_URLS) {
          return urls
        }
      }
    }
  }
  return urls
}

export interface BlossomFailoverSuccess {
  blob: Blob
  server: string
  host: string
  sha256: string
  url: string
}

async function probeAndVerifyCandidate(
  candidateUrl: string,
  expectedHash: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
  parentSignal?: AbortSignal,
): Promise<BlossomFailoverSuccess> {
  if (parentSignal?.aborted) throw new Error('Aborted')
  const ctrl = new AbortController()
  const onParentAbort = () => ctrl.abort()
  if (parentSignal) {
    parentSignal.addEventListener('abort', onParentAbort, { once: true })
  }
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const resp = await fetchImpl(candidateUrl, {
      method: 'GET',
      mode: 'cors',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: ctrl.signal,
    })
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`)

    const declaredLen = Number(resp.headers.get('content-length') ?? 0)
    if (Number.isFinite(declaredLen) && declaredLen > MAX_FAILOVER_BLOB_BYTES) {
      throw new Error('Blob exceeds size limit')
    }

    const buf = await resp.arrayBuffer()
    if (buf.byteLength === 0 || buf.byteLength > MAX_FAILOVER_BLOB_BYTES) {
      throw new Error('Invalid blob size')
    }

    const actualHash = await sha256Hex(buf)
    if (actualHash !== expectedHash) {
      throw new Error('SHA-256 mismatch')
    }

    const rawMime =
      resp.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ||
      'application/octet-stream'
    if (ACTIVE_SCRIPT_MIME_RE.test(rawMime)) {
      throw new Error('Unsupported active media MIME type')
    }
    const contentType = SAFE_FAILOVER_MIME_TYPES.has(rawMime)
      ? rawMime
      : 'application/octet-stream'
    const server = new URL(candidateUrl).origin
    return {
      blob: new Blob([buf], { type: contentType }),
      server,
      host: formatBlossomHost(server),
      sha256: actualHash,
      url: candidateUrl,
    }
  } finally {
    clearTimeout(timer)
    if (parentSignal) {
      parentSignal.removeEventListener('abort', onParentAbort)
    }
  }
}

/**
 * Attempts to recover a missing/broken Blossom media blob from the author's other
 * BUD-03 servers (plus default Blossom hosts), verifying the SHA-256 digest before
 * returning the Blob (fail-closed). Races up to FAILOVER_CONCURRENCY mirrors at a
 * time with a per-host timeout so one stalled server cannot block recovery.
 */
export async function resolveBlossomFailover(params: {
  failedUrl: string
  sha256?: string
  authorPubkey?: string
  userServers?: readonly string[]
  readRelays?: readonly string[]
  strictRelayOnly?: boolean
  fetchImpl?: typeof fetch
  pool?: FireWispPool
  signal?: AbortSignal
  timeoutMs?: number
}): Promise<BlossomFailoverSuccess | null> {
  const expectedHash = (params.sha256 ?? extractBlossomSha256(params.failedUrl) ?? '')
    .trim()
    .toLowerCase()
  if (!isValidHex64(expectedHash)) return null

  const fetchImpl = params.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined)
  if (!fetchImpl) return null

  const authorServers =
    !params.strictRelayOnly &&
    params.authorPubkey &&
    params.readRelays &&
    params.readRelays.length > 0
      ? await fetchAuthorBlossomServers(params.authorPubkey, params.readRelays, params.pool)
      : []
  if (params.signal?.aborted) return null

  const candidates = buildFailoverCandidateUrls({
    failedUrl: params.failedUrl,
    sha256: expectedHash,
    authorServers,
    userServers: params.userServers,
    strictRelayOnly: params.strictRelayOnly,
  })
  const timeoutMs = params.timeoutMs ?? FAILOVER_FETCH_TIMEOUT_MS

  for (let i = 0; i < candidates.length; i += FAILOVER_CONCURRENCY) {
    if (params.signal?.aborted) return null
    const batch = candidates.slice(i, i + FAILOVER_CONCURRENCY)
    const batchCtrl = new AbortController()
    const onAbort = () => batchCtrl.abort()
    if (params.signal) {
      params.signal.addEventListener('abort', onAbort, { once: true })
    }
    try {
      const winner = await Promise.any(
        batch.map(async (candidateUrl) => {
          const ok = await probeAndVerifyCandidate(
            candidateUrl,
            expectedHash,
            fetchImpl,
            timeoutMs,
            batchCtrl.signal,
          )
          batchCtrl.abort()
          return ok
        }),
      )
      return winner
    } catch {
      if (params.signal?.aborted) return null
    } finally {
      if (params.signal) {
        params.signal.removeEventListener('abort', onAbort)
      }
    }
  }
  return null
}
