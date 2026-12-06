import { verifyEvent, type Event } from 'nostr-tools/pure'
import { DEFAULT_BLOSSOM_FALLBACK, DEFAULT_BLOSSOM_PRIMARY } from '../constants'
import { isValidHex64, sanitizeBlossomUrl, sanitizePublicHttpsUrl } from '../sanitize'
import { formatBlossomHost, KIND_BLOSSOM_SERVER_LIST, sha256Hex } from './blossom'
import { extractBlossomSha256 } from './content'
import { nostrPool, type FireWispPool } from './pool'

export const MAX_FAILOVER_BLOB_BYTES = 15 * 1024 * 1024
const AUTHOR_SERVER_CACHE_MAX = 200
const AUTHOR_SERVER_TTL_MS = 10 * 60 * 1000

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

  const servers: string[] = []
  const seenServers = new Set<string>()
  for (const raw of [
    ...params.authorServers,
    ...(params.userServers ?? []),
    DEFAULT_BLOSSOM_PRIMARY,
    DEFAULT_BLOSSOM_FALLBACK,
  ]) {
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

/**
 * Attempts to recover a missing/broken Blossom media blob from the author's other
 * BUD-03 servers (plus default Blossom hosts), verifying the SHA-256 digest before
 * returning the Blob (fail-closed).
 */
export async function resolveBlossomFailover(params: {
  failedUrl: string
  sha256?: string
  authorPubkey?: string
  userServers?: readonly string[]
  readRelays?: readonly string[]
  fetchImpl?: typeof fetch
  pool?: FireWispPool
  signal?: AbortSignal
}): Promise<BlossomFailoverSuccess | null> {
  const expectedHash = (params.sha256 ?? extractBlossomSha256(params.failedUrl) ?? '')
    .trim()
    .toLowerCase()
  if (!isValidHex64(expectedHash)) return null

  const fetchImpl = params.fetchImpl ?? (typeof fetch === 'function' ? fetch : undefined)
  if (!fetchImpl) return null

  const authorServers =
    params.authorPubkey && params.readRelays && params.readRelays.length > 0
      ? await fetchAuthorBlossomServers(params.authorPubkey, params.readRelays, params.pool)
      : []
  if (params.signal?.aborted) return null

  const candidates = buildFailoverCandidateUrls({
    failedUrl: params.failedUrl,
    sha256: expectedHash,
    authorServers,
    userServers: params.userServers,
  })

  for (const candidateUrl of candidates) {
    if (params.signal?.aborted) return null
    try {
      const resp = await fetchImpl(candidateUrl, {
        method: 'GET',
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: params.signal,
      })
      if (!resp.ok) continue

      const declaredLen = Number(resp.headers.get('content-length') ?? 0)
      if (Number.isFinite(declaredLen) && declaredLen > MAX_FAILOVER_BLOB_BYTES) continue

      const buf = await resp.arrayBuffer()
      if (buf.byteLength === 0 || buf.byteLength > MAX_FAILOVER_BLOB_BYTES) continue

      const actualHash = await sha256Hex(buf)
      if (actualHash !== expectedHash) continue

      const contentType = resp.headers.get('content-type')?.split(';')[0].trim() || 'application/octet-stream'
      const server = new URL(candidateUrl).origin
      return {
        blob: new Blob([buf], { type: contentType }),
        server,
        host: formatBlossomHost(server),
        sha256: actualHash,
        url: candidateUrl,
      }
    } catch {
      if (params.signal?.aborted) return null
    }
  }
  return null
}
