import { bytesToHex } from 'nostr-tools/utils'
import type { FireWispSigner } from './signer'
import {
  DEFAULT_BLOSSOM_FALLBACK,
  DEFAULT_BLOSSOM_PRIMARY,
  DEFAULT_BLOSSOM_SERVERS,
  MAX_BLOSSOM_UPLOAD_BYTES,
} from '../constants'
import { isValidHex64, sanitizeBlossomUrl, sanitizePublicHttpsUrl } from '../sanitize'

export const KIND_BLOSSOM_AUTH = 24242
export const KIND_BLOSSOM_SERVER_LIST = 10063

/**
 * Encrypted DM blobs (NIP-17 kind:15, AES-GCM ciphertext) are uploaded as `application/octet-stream`.
 * The two default Blossom servers reject that MIME with 415, so when the user has NOT configured a
 * custom Blossom server list we append this octet-stream-capable server as an extra candidate
 * (2026-12-19). Never appended to a user's custom server list.
 */
export const ENCRYPTED_BLOB_FALLBACK_SERVER = 'https://blossom.ditto.pub'
/** Error code set on the thrown Error when every candidate rejected an octet-stream (encrypted) upload. */
export const BLOSSOM_OCTET_STREAM_UNSUPPORTED_CODE = 'BLOSSOM_OCTET_STREAM_UNSUPPORTED'

/** True when the given server list is empty or exactly the built-in default pair (order-insensitive). */
export function isDefaultBlossomServerList(userServers: readonly string[]): boolean {
  const clean = userServers.map((u) => sanitizeBlossomUrl(u)).filter((u): u is string => Boolean(u))
  if (clean.length === 0) return true
  const defaults = DEFAULT_BLOSSOM_SERVERS.map((u) => sanitizeBlossomUrl(u)).filter(
    (u): u is string => Boolean(u),
  )
  return clean.length === defaults.length && clean.every((u) => defaults.includes(u))
}

/** True when the upload MIME marks an opaque binary blob (encrypted DM ciphertext). */
export function isEncryptedBlobMime(mimeType: string | undefined | null): boolean {
  return (mimeType || '').toLowerCase().split(';')[0].trim() === 'application/octet-stream'
}

/** Type guard for the octet-stream (encrypted blob) rejection error from uploadToBlossom. */
export function isEncryptedBlobUploadUnsupportedError(err: unknown): boolean {
  return Boolean(
    err && typeof err === 'object' && (err as { code?: string }).code === BLOSSOM_OCTET_STREAM_UNSUPPORTED_CODE,
  )
}

/** Base time budget for one PUT attempt to a Blossom server (plus a size allowance below). */
export const BLOSSOM_UPLOAD_ATTEMPT_TIMEOUT_MS = 15_000
/** Minimum assumed uplink throughput for sizing the per-attempt timeout (200 KB/s ≈ 1.6 Mbps). */
export const BLOSSOM_UPLOAD_BYTES_PER_SECOND_FLOOR = 200_000
/** Delay before retrying a transient (network / 5xx) upload failure once. */
export const BLOSSOM_UPLOAD_RETRY_DELAY_MS = 300

/**
 * Per-attempt upload timeout: a stalled server is abandoned after 15 s (+ 1 s per 200 KB),
 * so a 10 MB file gets ~65 s on slow mobile uplinks instead of hanging for minutes.
 */
export function blossomUploadAttemptTimeoutMs(byteLength: number): number {
  const bytes = Math.max(0, Number.isFinite(byteLength) ? byteLength : 0)
  return BLOSSOM_UPLOAD_ATTEMPT_TIMEOUT_MS + Math.ceil(bytes / BLOSSOM_UPLOAD_BYTES_PER_SECOND_FLOOR) * 1000
}

/** Servers observed to reject BUD-05 /media (e.g. 404 "not offered" or 401 "invalid action"). */
const mediaUnsupportedServers = new Set<string>()

export function clearBlossomServerCapabilitiesForTests(): void {
  mediaUnsupportedServers.clear()
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function isTransientHttpStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status >= 500
}

export interface BlossomUploadResult {
  url: string
  sha256: string
  size: number
  type: string
  server: string
  exifStripped?: boolean
  exifWarning?: string
  fallbackFrom?: {
    server: string
    host: string
    reason: string
  }
}

export function formatBlossomUploadToast(res: BlossomUploadResult, verb = 'Uploaded'): string {
  const host = formatBlossomHost(res.server)
  const base = res.fallbackFrom
    ? `${res.fallbackFrom.host} failed (${res.fallbackFrom.reason}) — ${verb.toLowerCase()} to ${host}`
    : `${verb} to ${host}`
  if (res.exifStripped === false && res.exifWarning) {
    return `${base} — ${res.exifWarning}`
  }
  return base
}

export interface BlossomUploadProgress {
  server: string
  host: string
  endpoint: '/media' | '/upload'
}

export interface BlossomBlobItem {
  url: string
  sha256: string
  mimeType: string
  size: number
  uploaded: number
  server: string
}

export function formatBlossomHost(serverUrl: string): string {
  try {
    return new URL(serverUrl).hostname
  } catch {
    return serverUrl.replace(/^https?:\/\//i, '').replace(/\/.*$/, '')
  }
}

export async function sha256Hex(data: ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data)
  // Pass an ArrayBuffer copy so WebCrypto accepts it across strict TS DOM/Node types.
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer)
  return bytesToHex(new Uint8Array(digest))
}

/**
 * Builds a BUD-11 authorization header (`Nostr <base64-json>`).
 * Uses `t=media` for `/media` (BUD-05) and `t=upload` for `/upload` (BUD-02),
 * matching Fire Wisp Android #104.
 */
export async function buildBlossomAuthHeader(
  signer: FireWispSigner,
  action: 'upload' | 'media' | 'delete' | 'list',
  fileSha256?: string,
  description = action === 'list' ? 'List blobs' : 'Fire Wisp media upload',
  serverHost?: string,
): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const tags: string[][] = [['t', action]]
  if (fileSha256) {
    tags.push(['x', fileSha256])
  }
  const cleanHost = serverHost?.trim().toLowerCase()
  if (cleanHost) {
    tags.push(['server', cleanHost])
  }
  tags.push(['expiration', String(now + 300)])
  const signed = await signer.signEvent({
    kind: KIND_BLOSSOM_AUTH,
    created_at: now,
    content: description,
    tags,
  })
  const json = JSON.stringify(signed)
  const utf8Bytes = new TextEncoder().encode(json)
  let binary = ''
  for (let i = 0; i < utf8Bytes.length; i++) {
    binary += String.fromCharCode(utf8Bytes[i])
  }
  const encoded = btoa(binary)
  return `Nostr ${encoded}`
}

export function buildCandidateServers(userServers: string[]): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of userServers) {
    const clean = sanitizeBlossomUrl(raw)
    if (clean && !seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
    }
  }
  if (out.length > 0) return out
  for (const raw of [DEFAULT_BLOSSOM_PRIMARY, DEFAULT_BLOSSOM_FALLBACK]) {
    const clean = sanitizeBlossomUrl(raw)
    if (clean && !seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
    }
  }
  return out
}

const MULTI_PART_PUBLIC_SUFFIXES = new Set([
  'co.uk',
  'org.uk',
  'ac.uk',
  'gov.uk',
  'com.au',
  'net.au',
  'org.au',
  'co.nz',
  'co.jp',
  'com.br',
])

function extractRegistrableDomain(hostname: string): string {
  const parts = hostname.toLowerCase().replace(/\.+$/, '').split('.').filter(Boolean)
  if (parts.length <= 2) return parts.join('.')
  const lastTwo = parts.slice(-2).join('.')
  if (MULTI_PART_PUBLIC_SUFFIXES.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.')
  }
  return lastTwo
}

const COMPATIBLE_OPERATOR_DOMAIN_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['nostr.build', 'blossom.band'],
]

/**
 * Verifies a Blossom descriptor URL matches the issuing server origin or shares its
 * registrable parent domain (or known same-operator alias such as `blossom.nostr.build`
 * serving via `*.blossom.band`), while rejecting unrelated third-party hosts.
 */
export function isCompatibleBlossomDescriptorOrigin(
  descriptorUrl: string,
  serverUrl: string,
): boolean {
  const cleanDescriptor = sanitizePublicHttpsUrl(descriptorUrl)
  const cleanServer = sanitizePublicHttpsUrl(serverUrl)
  if (!cleanDescriptor || !cleanServer) return false
  try {
    const descHost = new URL(cleanDescriptor).hostname.toLowerCase()
    const srvHost = new URL(cleanServer).hostname.toLowerCase()
    if (descHost === srvHost) return true
    const descDomain = extractRegistrableDomain(descHost)
    const srvDomain = extractRegistrableDomain(srvHost)
    if (descDomain === srvDomain) return true
    return COMPATIBLE_OPERATOR_DOMAIN_PAIRS.some(
      ([a, b]) => (descDomain === a && srvDomain === b) || (descDomain === b && srvDomain === a),
    )
  } catch {
    return false
  }
}

/**
 * Strips EXIF/GPS metadata client-side for JPEG/PNG/WebP images via offscreen canvas before upload,
 * so camera/location metadata never leaves the browser even if a Blossom server falls back to raw /upload.
 * Animated GIFs, videos, audio, and non-browser runtimes pass through with `stripped: false`.
 */
export async function stripImageExifClientSide(
  file: File | Blob,
  mimeType: string,
): Promise<{ blob: Blob; mimeType: string; stripped: boolean; reason?: string }> {
  const cleanMime = mimeType.toLowerCase().split(';')[0].trim()
  if (
    cleanMime !== 'image/jpeg' &&
    cleanMime !== 'image/jpg' &&
    cleanMime !== 'image/png' &&
    cleanMime !== 'image/webp'
  ) {
    return { blob: file, mimeType, stripped: false, reason: 'EXIF stripping unavailable for this format' }
  }
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return { blob: file, mimeType, stripped: false, reason: 'EXIF stripping unavailable in this environment' }
  }
  if (cleanMime === 'image/webp') {
    try {
      const header = new Uint8Array(await file.slice(0, 4096).arrayBuffer())
      if (
        header.length >= 16 &&
        header[0] === 0x52 &&
        header[1] === 0x49 &&
        header[2] === 0x46 &&
        header[3] === 0x46 &&
        header[8] === 0x57 &&
        header[9] === 0x45 &&
        header[10] === 0x42 &&
        header[11] === 0x50
      ) {
        for (let i = 12; i + 4 <= header.length; i++) {
          if (
            header[i] === 0x41 &&
            header[i + 1] === 0x4e &&
            header[i + 2] === 0x49 &&
            header[i + 3] === 0x4d
          ) {
            return { blob: file, mimeType, stripped: false, reason: 'Animated WebP uploaded without EXIF stripping' }
          }
        }
      }
    } catch {
      // fall through to standard processing if slice read fails
    }
  }
  try {
    const bitmap = await createImageBitmap(file)
    try {
      const canvas = document.createElement('canvas')
      canvas.width = bitmap.width
      canvas.height = bitmap.height
      const ctx = canvas.getContext('2d')
      if (!ctx) return { blob: file, mimeType, stripped: false, reason: 'Canvas context unavailable for EXIF stripping' }
      ctx.drawImage(bitmap, 0, 0)
      const outMime = cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime
      const qualities =
        outMime === 'image/jpeg' || outMime === 'image/webp' ? [0.92, 0.82, 0.68] : [undefined]
      for (const quality of qualities) {
        const stripped = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), outMime, quality),
        )
        if (stripped && stripped.size > 0 && stripped.size <= MAX_BLOSSOM_UPLOAD_BYTES) {
          return { blob: stripped, mimeType: outMime, stripped: true }
        }
      }
    } finally {
      bitmap.close()
    }
  } catch {
    // Fallback to original blob if canvas decode fails
  }
  return { blob: file, mimeType, stripped: false, reason: 'Uploaded original image without EXIF stripping' }
}

export async function uploadToBlossom(
  file: File | Blob,
  mimeType: string,
  signer: FireWispSigner,
  userServers: string[] = [],
  fetchImpl: typeof fetch = fetch,
  onProgress?: (info: BlossomUploadProgress) => void,
): Promise<BlossomUploadResult> {
  if (file.size === 0) throw new Error('File is empty')
  if (file.size > MAX_BLOSSOM_UPLOAD_BYTES) {
    throw new Error('File exceeds the 10 MB upload limit')
  }

  const sanitized = await stripImageExifClientSide(file, mimeType)
  const effectiveBlob = sanitized.blob
  const effectiveMime = sanitized.mimeType
  const isImageInput = mimeType.toLowerCase().startsWith('image/')

  const buffer = await effectiveBlob.arrayBuffer()
  const hash = await sha256Hex(buffer)
  const isEncryptedBlob = isEncryptedBlobMime(effectiveMime)
  let candidates = buildCandidateServers(userServers)
  if (isEncryptedBlob && isDefaultBlossomServerList(userServers)) {
    const fallback = sanitizeBlossomUrl(ENCRYPTED_BLOB_FALLBACK_SERVER)
    if (fallback && !candidates.includes(fallback)) candidates = [...candidates, fallback]
  }
  const isMediaEndpointEligible = effectiveMime.startsWith('image/') || effectiveMime.startsWith('video/')
  const primaryServer = candidates[0]
  let primaryError: string | null = null

  let lastError: Error = new Error('No Blossom servers available')
  // Cache BUD-11 auth headers per server AND action (never replay across fallback hosts)
  const authHeaderCache = new Map<string, string>()
  // Per-server failure diagnostics (which candidate was tried and what it answered) — surfaced in
  // the encrypted-upload error so a user can see whether their own Blossom server was tried.
  const serverFailureReasons = new Map<string, string>()

  const recordFailure = (server: string, reason: string) => {
    lastError = new Error(reason)
    const compact = (reason.startsWith(server) ? reason.slice(server.length) : reason)
      .replace(/^[/:]+/, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80)
    serverFailureReasons.set(server, compact || 'upload failed')
    if (server === primaryServer) {
      primaryError = reason.startsWith(server) ? reason.slice(server.length) : reason
    }
  }

  for (const server of candidates) {
    // Try BUD-05 /media first for images/videos, then fall back to BUD-02 /upload.
    // Servers already observed to reject /media (e.g. 404 "not offered", 401 "invalid action")
    // are remembered for the session and go straight to /upload — no repeated dead round-trip.
    const mediaSupported = !mediaUnsupportedServers.has(server)
    const endpoints: Array<{ path: '/media' | '/upload'; action: 'media' | 'upload' }> =
      isMediaEndpointEligible && mediaSupported
        ? [
            { path: '/media', action: 'media' },
            { path: '/upload', action: 'upload' },
          ]
        : [{ path: '/upload', action: 'upload' }]

    const serverHost = formatBlossomHost(server)
    for (const ep of endpoints) {
      // At most two attempts per endpoint: timeout/4xx never retry; transient 5xx/network retry once.
      for (let attempt = 0; attempt < 2; attempt++) {
        const attemptTimeoutMs = blossomUploadAttemptTimeoutMs(buffer.byteLength)
        try {
          onProgress?.({
            server,
            host: serverHost,
            endpoint: ep.path,
          })
          const cacheKey = `${server}:${ep.action}`
          let auth = authHeaderCache.get(cacheKey)
          if (!auth) {
            auth = await buildBlossomAuthHeader(signer, ep.action, hash, 'Fire Wisp media upload', serverHost)
            authHeaderCache.set(cacheKey, auth)
          }
          const controller = new AbortController()
          const timeoutId = setTimeout(() => controller.abort(), attemptTimeoutMs)
          let resp: Response
          try {
            resp = await fetchImpl(`${server}${ep.path}`, {
              method: 'PUT',
              credentials: 'omit',
              referrerPolicy: 'no-referrer',
              headers: {
                Authorization: auth,
                'Content-Type': effectiveMime || 'application/octet-stream',
              },
              body: buffer,
              signal: controller.signal,
            })
          } finally {
            clearTimeout(timeoutId)
          }
          if (!resp.ok) {
            let reason = resp.headers.get('X-Reason') || ''
            if (!reason) {
              try {
                const bodyText = (await resp.text()).trim()
                if (bodyText && bodyText.length <= 200 && !bodyText.startsWith('{')) reason = bodyText
              } catch {
                // ignore unreadable error body
              }
            }
            reason = reason || resp.statusText || `HTTP ${resp.status}`
            if (
              ep.path === '/media' &&
              (resp.status === 404 ||
                resp.status === 405 ||
                resp.status === 501 ||
                (resp.status === 401 && /invalid action|bud-?05|media optimi[sz]ation/i.test(reason)))
            ) {
              mediaUnsupportedServers.add(server)
            }
            recordFailure(server, `${server}${ep.path}: ${reason}`)
            if (isTransientHttpStatus(resp.status) && attempt === 0) {
              await sleepMs(BLOSSOM_UPLOAD_RETRY_DELAY_MS)
              continue
            }
            break
          }

          const data = (await resp.json()) as {
            url?: string
            sha256?: string
            size?: number
            type?: string
          }
          const safeUrl = sanitizePublicHttpsUrl(data.url)
          if (!safeUrl || !isCompatibleBlossomDescriptorOrigin(safeUrl, server)) {
            recordFailure(server, `${server} returned an unsafe, cleartext, or mismatched-origin URL`)
            break
          }

          // For raw /upload (untransformed), enforce strict SHA-256 descriptor match when returned (fail-closed).
          // For /media (server-side EXIF stripping / transcoding), validate 64-hex if returned.
          const returnedHash = (data.sha256 || '').trim().toLowerCase()
          if (returnedHash && !isValidHex64(returnedHash)) {
            recordFailure(server, `${server} returned invalid SHA-256 descriptor`)
            break
          }
          if (ep.path === '/upload' && returnedHash && returnedHash !== hash) {
            recordFailure(server, `${server} returned mismatched SHA-256 descriptor`)
            break
          }

        return {
          url: safeUrl,
          sha256: returnedHash || hash,
          size: typeof data.size === 'number' ? data.size : effectiveBlob.size,
          type: data.type || effectiveMime || 'application/octet-stream',
          server,
          ...(isImageInput
            ? {
                exifStripped: sanitized.stripped,
                ...(sanitized.reason ? { exifWarning: sanitized.reason } : {}),
              }
            : {}),
          ...(primaryServer && server !== primaryServer
            ? {
                fallbackFrom: {
                  server: primaryServer,
                  host: formatBlossomHost(primaryServer),
                  reason: primaryError || 'upload failed',
                },
              }
            : {}),
        }
        } catch (err) {
          const isAbort =
            err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')
          const msg = isAbort
            ? `request timed out after ${Math.round(attemptTimeoutMs / 1000)}s`
            : err instanceof Error
              ? err.message
              : String(err)
          recordFailure(server, `${ep.path}: ${msg}`)
          lastError = new Error(`${server}${ep.path}: ${msg}`)
          if (!isAbort && attempt === 0) {
            await sleepMs(BLOSSOM_UPLOAD_RETRY_DELAY_MS)
            continue
          }
          break
        }
      }
    }
  }

  if (isEncryptedBlob) {
    // List every candidate tried with what it answered (e.g. "blossom.mptfire.de (upload: 415 …)").
    const failureSummary = [...serverFailureReasons.entries()]
      .map(([server, why]) => `${formatBlossomHost(server)} (${why})`)
      .join('; ')
    const baseMessage =
      'Current Blossom servers do not accept encrypted binary uploads (application/octet-stream).'
    const encErr = new Error(
      failureSummary ? `${baseMessage} Tried: ${failureSummary}` : baseMessage,
    ) as Error & { code?: string; detail?: string; failures?: Array<{ server: string; reason: string }> }
    encErr.code = BLOSSOM_OCTET_STREAM_UNSUPPORTED_CODE
    encErr.detail = lastError.message
    encErr.failures = [...serverFailureReasons.entries()].map(([server, reason]) => ({
      server,
      reason,
    }))
    throw encErr
  }
  throw lastError
}

/**
 * Builds a NIP-92 `imeta` tag carrying URL, MIME type, SHA-256 hash, size, and optional alt text.
 */
export function buildImetaTag(upload: BlossomUploadResult, altText?: string): string[] {
  const tag = ['imeta', `url ${upload.url}`]
  if (upload.type) {
    tag.push(`m ${upload.type}`)
  }
  if (upload.sha256) {
    tag.push(`x ${upload.sha256}`)
  }
  if (upload.size > 0) {
    tag.push(`size ${upload.size}`)
  }
  const cleanAlt = altText?.trim()
  if (cleanAlt) {
    tag.push(`alt ${cleanAlt}`)
  }
  return tag
}

const MAX_LIST_BLOBS_JSON_CHARS = 2 * 1024 * 1024

/** Normalizes a configured Blossom server URL for BUD-02 `/list/<pubkey>` queries. */
export function normalizeBlossomListServer(serverUrl: string): string | null {
  const clean = sanitizeBlossomUrl(serverUrl)
  if (!clean) return null
  if (clean.toLowerCase() === 'https://nostr.build') {
    return 'https://blossom.band'
  }
  return clean
}

/** Parses and validates a BUD-02 `GET /list/<pubkey>` JSON response array. */
export function parseListBlobsJson(rawJson: string, serverBaseUrl: string): BlossomBlobItem[] {
  const cleanBase = sanitizeBlossomUrl(serverBaseUrl)
  if (!cleanBase || !rawJson) return []
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson.slice(0, MAX_LIST_BLOBS_JSON_CHARS))
  } catch {
    return []
  }
  if (!Array.isArray(parsed)) return []

  const items: BlossomBlobItem[] = []
  const seenUrls = new Set<string>()
  for (const entry of parsed) {
    if (!entry || typeof entry !== 'object') continue
    const obj = entry as Record<string, unknown>
    const rawSha = typeof obj.sha256 === 'string' ? obj.sha256.trim().toLowerCase() : ''
    const sha256 = isValidHex64(rawSha) ? rawSha : ''
    const candidateUrl =
      typeof obj.url === 'string' && obj.url.trim()
        ? obj.url.trim()
        : sha256
          ? `${cleanBase}/${sha256}`
          : ''
    const safeUrl = sanitizePublicHttpsUrl(candidateUrl)
    if (!safeUrl || seenUrls.has(safeUrl)) continue
    seenUrls.add(safeUrl)

    const mimeType = typeof obj.type === 'string' ? obj.type.trim().toLowerCase() : ''
    const size = typeof obj.size === 'number' && Number.isFinite(obj.size) && obj.size > 0
      ? Math.floor(obj.size)
      : 0
    const uploaded =
      typeof obj.uploaded === 'number' && Number.isFinite(obj.uploaded) && obj.uploaded > 0
        ? Math.floor(obj.uploaded)
        : 0

    items.push({
      url: safeUrl,
      sha256,
      mimeType,
      size,
      uploaded,
      server: cleanBase,
    })
  }

  return items.sort((a, b) => b.uploaded - a.uploaded)
}

export type BlossomBlobMediaKind = 'image' | 'video' | 'audio' | 'other'
export type BlossomBlobFilter = 'all' | BlossomBlobMediaKind
export type BlossomBlobSort = 'newest' | 'oldest' | 'largest' | 'smallest'

export interface ListBlossomBlobsOptions {
  signer?: FireWispSigner | null
  authHeader?: string
  fetchImpl?: typeof fetch
  signal?: AbortSignal
  limit?: number
  cursor?: string
  until?: number
}

export interface ListBlossomBlobsPageResult {
  items: BlossomBlobItem[]
  rawCount: number
  nextCursor: string | null
  nextUntil: number | null
  authHeaderUsed?: string
}

const IMAGE_EXT_RE = /\.(?:jpe?g|png|gif|webp|avif|jxl|svg|bmp|ico)$/i
const VIDEO_EXT_RE = /\.(?:mp4|webm|mov|m4v|ogv|mkv|avi|m3u8)$/i
const AUDIO_EXT_RE = /\.(?:mp3|wav|ogg|oga|opus|flac|m4a|aac)$/i

function extractBlobPathFilename(urlStr: string): string {
  try {
    const u = new URL(urlStr)
    const seg = u.pathname.split('/').filter(Boolean).pop() || ''
    return decodeURIComponent(seg)
  } catch {
    return ''
  }
}

/** Formats a blob filename or SHA-256 hash cleanly for Blossom Cloud tiles (e.g. `96d0525e…6a6f.webp`). */
export function formatBlossomBlobLabel(blob: Pick<BlossomBlobItem, 'url' | 'sha256'>): string {
  const filename = extractBlobPathFilename(blob.url)
  const raw = filename || blob.sha256 || 'blob'
  const hashExtMatch = raw.match(/^([0-9a-f]{24,64})(\.[a-z0-9]{1,8})?$/i)
  if (hashExtMatch) {
    const [, hex, ext = ''] = hashExtMatch
    return `${hex.slice(0, 8)}…${hex.slice(-4)}${ext}`
  }
  return raw.length > 28 ? `${raw.slice(0, 14)}…${raw.slice(-10)}` : raw
}

/** Classifies a Blossom blob into `image`, `video`, `audio`, or `other` using MIME type or extension. */
export function classifyBlossomBlobKind(
  blob: Pick<BlossomBlobItem, 'url' | 'mimeType'>,
): BlossomBlobMediaKind {
  const mime = (blob.mimeType || '').toLowerCase()
  if (mime.startsWith('image/')) return 'image'
  if (mime.startsWith('video/')) return 'video'
  if (mime.startsWith('audio/')) return 'audio'

  const filename = extractBlobPathFilename(blob.url)
  if (IMAGE_EXT_RE.test(filename)) return 'image'
  if (VIDEO_EXT_RE.test(filename)) return 'video'
  if (AUDIO_EXT_RE.test(filename)) return 'audio'
  return 'other'
}

/** Applies search (`name` / `sha256` / `mimeType`), media kind filter, and sort order to Blossom blobs. */
export function filterAndSortBlossomBlobs(
  blobs: readonly BlossomBlobItem[],
  {
    query = '',
    filter = 'all',
    sort = 'newest',
  }: {
    query?: string
    filter?: BlossomBlobFilter
    sort?: BlossomBlobSort
  } = {},
): BlossomBlobItem[] {
  const q = query.trim().toLowerCase()
  const filtered = blobs.filter((blob) => {
    if (filter !== 'all' && classifyBlossomBlobKind(blob) !== filter) {
      return false
    }
    if (!q) return true
    const filename = extractBlobPathFilename(blob.url).toLowerCase()
    return (
      filename.includes(q) ||
      blob.sha256.toLowerCase().includes(q) ||
      blob.mimeType.toLowerCase().includes(q) ||
      blob.url.toLowerCase().includes(q)
    )
  })

  return [...filtered].sort((a, b) => {
    if (sort === 'oldest') return a.uploaded - b.uploaded
    if (sort === 'largest') return b.size - a.size || b.uploaded - a.uploaded
    if (sort === 'smallest') return a.size - b.size || b.uploaded - a.uploaded
    return b.uploaded - a.uploaded
  })
}

/** Fetches a single page of uploaded blobs for `pubkeyHex` via BUD-02/12 `GET /list/<pubkey>`. */
export async function listBlossomBlobsPage(
  serverUrl: string,
  pubkeyHex: string,
  options: ListBlossomBlobsOptions = {},
): Promise<ListBlossomBlobsPageResult> {
  const { signer, authHeader, fetchImpl = fetch, signal, limit, cursor, until } = options
  const cleanPubkey = (pubkeyHex || '').trim().toLowerCase()
  if (!isValidHex64(cleanPubkey)) {
    throw new Error('Sign in to browse your Blossom Cloud')
  }
  const cleanServer = normalizeBlossomListServer(serverUrl)
  if (!cleanServer) {
    throw new Error('Invalid or insecure Blossom server URL')
  }

  let effectiveAuth = authHeader
  if (!effectiveAuth && signer?.canSign) {
    try {
      effectiveAuth = await buildBlossomAuthHeader(
        signer,
        'list',
        undefined,
        'List blobs',
        formatBlossomHost(cleanServer),
      )
    } catch {
      // Allow public /list/<pubkey> read if user skips or signer declines auth signing.
    }
  }

  const endpoint = new URL(`${cleanServer}/list/${cleanPubkey}`)
  if (typeof limit === 'number' && limit > 0) {
    endpoint.searchParams.set('limit', String(Math.floor(limit)))
  }
  if (cursor) {
    endpoint.searchParams.set('cursor', cursor)
  }
  if (typeof until === 'number' && until > 0) {
    endpoint.searchParams.set('until', String(Math.floor(until)))
  }

  const resp = await fetchImpl(endpoint.toString(), {
    method: 'GET',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal,
    ...(effectiveAuth ? { headers: { Authorization: effectiveAuth } } : {}),
  })
  if (!resp.ok) {
    const reason = resp.headers.get('X-Reason') || resp.statusText || `HTTP ${resp.status}`
    throw new Error(`${formatBlossomHost(cleanServer)}: ${reason}`)
  }

  const rawText = await resp.text()
  if (rawText.length > MAX_LIST_BLOBS_JSON_CHARS) {
    throw new Error(`${formatBlossomHost(cleanServer)} list response exceeded size limit`)
  }
  const items = parseListBlobsJson(rawText, cleanServer)
  const oldest = items.reduce((min, b) => (b.uploaded > 0 && b.uploaded < min ? b.uploaded : min), Infinity)
  const lastWithSha = [...items].reverse().find((b) => Boolean(b.sha256))

  return {
    items,
    rawCount: items.length,
    nextCursor: lastWithSha?.sha256 ?? null,
    nextUntil: Number.isFinite(oldest) ? oldest : null,
    ...(effectiveAuth ? { authHeaderUsed: effectiveAuth } : {}),
  }
}

/** Lists uploaded blobs for `pubkeyHex` from a Blossom server via BUD-02 `GET /list/<pubkey>`. */
export async function listBlossomBlobs(
  serverUrl: string,
  pubkeyHex: string,
  signer?: FireWispSigner | null,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<BlossomBlobItem[]> {
  const page = await listBlossomBlobsPage(serverUrl, pubkeyHex, { signer, fetchImpl, signal })
  return page.items
}

/** Converts a Blossom Cloud blob descriptor into a `BlossomUploadResult` for attachments & `imeta`. */
export function blobItemToUploadResult(blob: BlossomBlobItem): BlossomUploadResult {
  return {
    url: blob.url,
    sha256: blob.sha256,
    size: blob.size,
    type: blob.mimeType || 'application/octet-stream',
    server: blob.server,
  }
}

export interface MirrorMediaOptions {
  sha256?: string
  mimeType?: string
  fetchImpl?: typeof fetch
}

/**
 * Mirrors a remote public HTTPS media file to the user's Blossom server.
 * Tries BUD-04 `PUT /mirror` first, then falls back to client fetch + `uploadToBlossom`.
 */
export async function mirrorMediaToBlossom(
  sourceUrl: string,
  signer: FireWispSigner,
  userServers: string[] = [],
  options: MirrorMediaOptions = {},
): Promise<BlossomUploadResult> {
  const cleanUrl = sanitizePublicHttpsUrl(sourceUrl)
  if (!cleanUrl) {
    throw new Error('Cannot mirror unsafe or non-HTTPS media URL')
  }
  const fetchImpl = options.fetchImpl || fetch
  const candidates = buildCandidateServers(userServers)
  const validShaHint =
    options.sha256 && isValidHex64(options.sha256.trim().toLowerCase())
      ? options.sha256.trim().toLowerCase()
      : undefined

  let lastError: Error = new Error('No Blossom servers available')

  if (validShaHint) {
    for (const server of candidates) {
      try {
        const authHeader = await buildBlossomAuthHeader(
          signer,
          'upload',
          validShaHint,
          'Mirror media to Blossom',
          formatBlossomHost(server),
        )
        const resp = await fetchImpl(`${server}/mirror`, {
          method: 'PUT',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          headers: {
            Authorization: authHeader,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ url: cleanUrl }),
        })
        if (!resp.ok) {
          const reason = resp.headers.get('X-Reason') || resp.statusText || `HTTP ${resp.status}`
          lastError = new Error(`${server}/mirror: ${reason}`)
          continue
        }

        const data = (await resp.json()) as {
          url?: string
          sha256?: string
          size?: number
          type?: string
        }
        const safeUrl = sanitizePublicHttpsUrl(data.url)
        if (!safeUrl || !isCompatibleBlossomDescriptorOrigin(safeUrl, server)) {
          lastError = new Error(`${server}/mirror returned an unsafe or mismatched-origin URL`)
          continue
        }
        const returnedHash = (data.sha256 || '').trim().toLowerCase()
        if (returnedHash && !isValidHex64(returnedHash)) {
          lastError = new Error(`${server}/mirror returned an invalid SHA-256 descriptor`)
          continue
        }
        if (returnedHash && returnedHash !== validShaHint) {
          lastError = new Error(`${server}/mirror returned a mismatched SHA-256 descriptor`)
          continue
        }

        return {
          url: safeUrl,
          sha256: returnedHash || validShaHint,
          size: typeof data.size === 'number' && data.size > 0 ? data.size : 0,
          type: data.type || options.mimeType || 'application/octet-stream',
          server,
        }
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err))
      }
    }
  } else {
    lastError = new Error('Skipped /mirror without SHA-256 digest; fetching source directly')
  }

  // Fallback: fetch public URL client-side and upload directly (strips EXIF on images)
  const srcResp = await fetchImpl(cleanUrl, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    redirect: 'error',
  })
  if (!srcResp.ok) {
    throw new Error(
      `Mirror failed (${lastError.message}); source fetch returned HTTP ${srcResp.status}`,
    )
  }
  const declaredLen = Number(srcResp.headers.get('content-length') || '0')
  if (Number.isFinite(declaredLen) && declaredLen > MAX_BLOSSOM_UPLOAD_BYTES) {
    throw new Error('Remote media exceeds the 10 MB Blossom limit')
  }
  const blob = await srcResp.blob()
  if (blob.size === 0) {
    throw new Error('Remote media returned an empty payload')
  }
  if (blob.size > MAX_BLOSSOM_UPLOAD_BYTES) {
    throw new Error('Remote media exceeds the 10 MB Blossom limit')
  }
  const effectiveMime =
    blob.type ||
    srcResp.headers.get('content-type')?.split(';')[0]?.trim() ||
    options.mimeType ||
    'application/octet-stream'

  return uploadToBlossom(blob, effectiveMime, signer, userServers, fetchImpl)
}
