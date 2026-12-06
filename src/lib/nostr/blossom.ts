import { bytesToHex } from 'nostr-tools/utils'
import type { FireWispSigner } from './signer'
import {
  DEFAULT_BLOSSOM_FALLBACK,
  DEFAULT_BLOSSOM_PRIMARY,
  MAX_BLOSSOM_UPLOAD_BYTES,
} from '../constants'
import { isValidHex64, sanitizeBlossomUrl, sanitizePublicHttpsUrl } from '../sanitize'

export const KIND_BLOSSOM_AUTH = 24242
export const KIND_BLOSSOM_SERVER_LIST = 10063

export interface BlossomUploadResult {
  url: string
  sha256: string
  size: number
  type: string
  server: string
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
): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  const tags: string[][] = [['t', action]]
  if (fileSha256) {
    tags.push(['x', fileSha256])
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
  for (const raw of [...userServers, DEFAULT_BLOSSOM_PRIMARY, DEFAULT_BLOSSOM_FALLBACK]) {
    const clean = sanitizeBlossomUrl(raw)
    if (clean && !seen.has(clean)) {
      seen.add(clean)
      out.push(clean)
    }
  }
  return out
}

/**
 * Strips EXIF/GPS metadata client-side for JPEG/PNG/WebP images via offscreen canvas before upload,
 * so camera/location metadata never leaves the browser even if a Blossom server falls back to raw /upload.
 * Animated GIFs, videos, audio, and non-browser runtimes pass through cleanly untouched.
 */
export async function stripImageExifClientSide(
  file: File | Blob,
  mimeType: string,
): Promise<{ blob: Blob; mimeType: string }> {
  const cleanMime = mimeType.toLowerCase().split(';')[0].trim()
  if (
    cleanMime !== 'image/jpeg' &&
    cleanMime !== 'image/jpg' &&
    cleanMime !== 'image/png' &&
    cleanMime !== 'image/webp'
  ) {
    return { blob: file, mimeType }
  }
  if (typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return { blob: file, mimeType }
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
            return { blob: file, mimeType }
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
      if (!ctx) return { blob: file, mimeType }
      ctx.drawImage(bitmap, 0, 0)
      const outMime = cleanMime === 'image/jpg' ? 'image/jpeg' : cleanMime
      const qualities =
        outMime === 'image/jpeg' || outMime === 'image/webp' ? [0.92, 0.82, 0.68] : [undefined]
      for (const quality of qualities) {
        const stripped = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), outMime, quality),
        )
        if (stripped && stripped.size > 0 && stripped.size <= MAX_BLOSSOM_UPLOAD_BYTES) {
          return { blob: stripped, mimeType: outMime }
        }
      }
    } finally {
      bitmap.close()
    }
  } catch {
    // Fallback to original blob if canvas decode fails
  }
  return { blob: file, mimeType }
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

  const buffer = await effectiveBlob.arrayBuffer()
  const hash = await sha256Hex(buffer)
  const candidates = buildCandidateServers(userServers)
  const isMediaEndpointEligible = effectiveMime.startsWith('image/') || effectiveMime.startsWith('video/')

  let lastError: Error = new Error('No Blossom servers available')
  // Cache BUD-11 auth headers per action across fallback servers (avoids repeated NIP-07/Bunker prompts)
  const authHeaderCache = new Map<'media' | 'upload', string>()

  for (const server of candidates) {
    // Try BUD-05 /media first for images/videos, then fall back to BUD-02 /upload.
    const endpoints: Array<{ path: '/media' | '/upload'; action: 'media' | 'upload' }> =
      isMediaEndpointEligible
        ? [
            { path: '/media', action: 'media' },
            { path: '/upload', action: 'upload' },
          ]
        : [{ path: '/upload', action: 'upload' }]

    for (const ep of endpoints) {
      try {
        onProgress?.({
          server,
          host: formatBlossomHost(server),
          endpoint: ep.path,
        })
        let auth = authHeaderCache.get(ep.action)
        if (!auth) {
          auth = await buildBlossomAuthHeader(signer, ep.action, hash)
          authHeaderCache.set(ep.action, auth)
        }
        const resp = await fetchImpl(`${server}${ep.path}`, {
          method: 'PUT',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          headers: {
            Authorization: auth,
            'Content-Type': effectiveMime || 'application/octet-stream',
          },
          body: buffer,
        })
        if (!resp.ok) {
          const reason = resp.headers.get('X-Reason') || resp.statusText || `HTTP ${resp.status}`
          lastError = new Error(`${server}${ep.path}: ${reason}`)
          continue
        }

        const data = (await resp.json()) as {
          url?: string
          sha256?: string
          size?: number
          type?: string
        }
        const safeUrl = sanitizePublicHttpsUrl(data.url)
        if (!safeUrl) {
          lastError = new Error(`${server} returned an unsafe, cleartext, or private URL`)
          continue
        }

        // For raw /upload (untransformed), enforce strict SHA-256 descriptor match when returned (fail-closed).
        // For /media (server-side EXIF stripping / transcoding), validate 64-hex if returned.
        const returnedHash = (data.sha256 || '').trim().toLowerCase()
        if (returnedHash && !isValidHex64(returnedHash)) {
          lastError = new Error(`${server} returned invalid SHA-256 descriptor`)
          continue
        }
        if (ep.path === '/upload' && returnedHash && returnedHash !== hash) {
          lastError = new Error(`${server} returned mismatched SHA-256 descriptor`)
          continue
        }

        return {
          url: safeUrl,
          sha256: returnedHash || hash,
          size: typeof data.size === 'number' ? data.size : effectiveBlob.size,
          type: data.type || effectiveMime || 'application/octet-stream',
          server,
        }
      } catch (err) {
        lastError = err instanceof Error ? err : new Error(String(err))
      }
    }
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

/** Lists uploaded blobs for `pubkeyHex` from a Blossom server via BUD-02 `GET /list/<pubkey>`. */
export async function listBlossomBlobs(
  serverUrl: string,
  pubkeyHex: string,
  signer?: FireWispSigner | null,
  fetchImpl: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<BlossomBlobItem[]> {
  const cleanPubkey = (pubkeyHex || '').trim().toLowerCase()
  if (!isValidHex64(cleanPubkey)) {
    throw new Error('Sign in to browse your Blossom Cloud')
  }
  const cleanServer = normalizeBlossomListServer(serverUrl)
  if (!cleanServer) {
    throw new Error('Invalid or insecure Blossom server URL')
  }

  const headers: Record<string, string> = {}
  if (signer?.canSign) {
    try {
      headers.Authorization = await buildBlossomAuthHeader(signer, 'list')
    } catch {
      // Allow public /list/<pubkey> read if user skips or signer declines auth signing.
    }
  }

  const resp = await fetchImpl(`${cleanServer}/list/${cleanPubkey}`, {
    method: 'GET',
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
    signal,
    ...(Object.keys(headers).length > 0 ? { headers } : {}),
  })
  if (!resp.ok) {
    const reason = resp.headers.get('X-Reason') || resp.statusText || `HTTP ${resp.status}`
    throw new Error(`${formatBlossomHost(cleanServer)}: ${reason}`)
  }

  const rawText = await resp.text()
  if (rawText.length > MAX_LIST_BLOBS_JSON_CHARS) {
    throw new Error(`${formatBlossomHost(cleanServer)} list response exceeded size limit`)
  }
  return parseListBlobsJson(rawText, cleanServer)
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
