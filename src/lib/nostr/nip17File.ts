import { bytesToHex } from 'nostr-tools/utils'
import { MAX_BLOSSOM_UPLOAD_BYTES } from '../constants'
import { sanitizePublicHttpsUrl } from '../sanitize'
import { sha256Hex, stripImageExifClientSide } from './blossom'
import { decodeKeyOrNonceBytes, type Nip17EncryptedFileMeta } from './nip17'

export const MAX_ENCRYPTED_FILE_UPLOAD_BYTES = MAX_BLOSSOM_UPLOAD_BYTES - 64
export const MAX_ENCRYPTED_FILE_DOWNLOAD_BYTES = 25 * 1024 * 1024

export type EncryptedFilePreviewKind = 'image' | 'video' | 'audio' | 'file'

const SAFE_RASTER_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/jxl',
])

const SAFE_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
  'video/ogg',
])

const SAFE_AUDIO_MIMES = new Set([
  'audio/mpeg',
  'audio/mp4',
  'audio/ogg',
  'audio/opus',
  'audio/wav',
  'audio/webm',
  'audio/flac',
  'audio/aac',
])

export function validateAesGcmParams(
  keyHexOrB64: string,
  nonceHexOrB64: string,
): { keyBytes: Uint8Array; nonceBytes: Uint8Array } | null {
  const keyBytes = decodeKeyOrNonceBytes(keyHexOrB64)
  const nonceBytes = decodeKeyOrNonceBytes(nonceHexOrB64)
  if (!keyBytes || (keyBytes.length !== 16 && keyBytes.length !== 32)) return null
  if (!nonceBytes || nonceBytes.length < 12 || nonceBytes.length > 16) return null
  return { keyBytes, nonceBytes }
}

/**
 * Classifies an encrypted file MIME type for safe inline preview.
 * SVG (`image/svg+xml`) and HTML (`text/html`) deliberately return `'file'` (download-only)
 * so active content cannot render inline.
 */
export function classifySafeEncryptedPreview(mimeType: string): EncryptedFilePreviewKind {
  const clean = mimeType.toLowerCase().split(';')[0].trim()
  if (SAFE_RASTER_IMAGE_MIMES.has(clean)) return 'image'
  if (SAFE_VIDEO_MIMES.has(clean)) return 'video'
  if (SAFE_AUDIO_MIMES.has(clean)) return 'audio'
  return 'file'
}

function toArrayBufferCopy(bytes: Uint8Array): ArrayBuffer {
  const buf = new ArrayBuffer(bytes.byteLength)
  new Uint8Array(buf).set(bytes)
  return buf
}

function sanitizeLocalFileName(raw?: string): string | undefined {
  if (!raw) return undefined
  // eslint-disable-next-line no-control-regex
  const clean = raw.replace(/[/\\]/g, '_').replace(/[\u0000-\u001f\u007f]/g, '').trim()
  return clean ? clean.slice(0, 120) : undefined
}

export async function encryptFileForNip17(
  file: File | Blob,
  mimeType?: string,
  fileName?: string,
): Promise<{
  ciphertextBlob: Blob
  ciphertextBytes: Uint8Array
  plaintextBlob: Blob
  meta: Omit<Nip17EncryptedFileMeta, 'url'>
}> {
  if (file.size <= 0) {
    throw new Error('File is empty')
  }
  if (file.size > MAX_ENCRYPTED_FILE_UPLOAD_BYTES) {
    throw new Error('File exceeds the 10 MB encrypted upload limit')
  }

  const rawMime =
    (mimeType || (file instanceof File ? file.type : '') || 'application/octet-stream')
      .split(';')[0]
      .trim()
      .toLowerCase() || 'application/octet-stream'

  const sanitized = await stripImageExifClientSide(file, rawMime)
  if (sanitized.blob.size > MAX_ENCRYPTED_FILE_UPLOAD_BYTES) {
    throw new Error('Processed file exceeds the 10 MB encrypted upload limit')
  }

  const plainBytes = new Uint8Array(await sanitized.blob.arrayBuffer())
  const originalSha256 = await sha256Hex(plainBytes)

  const keyBytes = new Uint8Array(32)
  const nonceBytes = new Uint8Array(12)
  crypto.getRandomValues(keyBytes)
  crypto.getRandomValues(nonceBytes)

  const keyCopy = toArrayBufferCopy(keyBytes)
  const nonceCopy = toArrayBufferCopy(nonceBytes)
  const plainCopy = toArrayBufferCopy(plainBytes)

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyCopy,
    { name: 'AES-GCM' },
    false,
    ['encrypt'],
  )
  const encryptedBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonceCopy },
    cryptoKey,
    plainCopy,
  )
  const ciphertextBytes = new Uint8Array(encryptedBuf)
  const encryptedSha256 = await sha256Hex(ciphertextBytes)

  const cleanFileName = sanitizeLocalFileName(
    fileName || (file instanceof File ? file.name : undefined),
  )
  const effectiveMime =
    sanitized.mimeType.split(';')[0].trim().toLowerCase() || 'application/octet-stream'

  return {
    ciphertextBlob: new Blob([toArrayBufferCopy(ciphertextBytes)], {
      type: 'application/octet-stream',
    }),
    ciphertextBytes,
    plaintextBlob: sanitized.blob,
    meta: {
      mimeType: effectiveMime,
      encryptionAlgorithm: 'aes-gcm',
      decryptionKey: bytesToHex(keyBytes),
      decryptionNonce: bytesToHex(nonceBytes),
      encryptedSha256,
      originalSha256,
      size: ciphertextBytes.byteLength,
      ...(cleanFileName ? { fileName: cleanFileName } : {}),
    },
  }
}

export async function decryptNip17FileBytes(
  ciphertext: ArrayBuffer | Uint8Array,
  meta: Pick<
    Nip17EncryptedFileMeta,
    | 'encryptionAlgorithm'
    | 'decryptionKey'
    | 'decryptionNonce'
    | 'encryptedSha256'
    | 'originalSha256'
    | 'mimeType'
  >,
): Promise<{ bytes: Uint8Array; blob: Blob }> {
  if (meta.encryptionAlgorithm.toLowerCase() !== 'aes-gcm') {
    throw new Error(`Unsupported encryption algorithm: ${meta.encryptionAlgorithm}`)
  }

  const cipherBytes = ciphertext instanceof Uint8Array ? ciphertext : new Uint8Array(ciphertext)
  if (cipherBytes.byteLength <= 16) {
    throw new Error('Encrypted payload is too short')
  }
  if (cipherBytes.byteLength > MAX_ENCRYPTED_FILE_DOWNLOAD_BYTES) {
    throw new Error('Encrypted file exceeds 25 MB download limit')
  }

  const params = validateAesGcmParams(meta.decryptionKey, meta.decryptionNonce)
  if (!params) {
    throw new Error('Invalid AES-GCM key or nonce')
  }

  if (meta.encryptedSha256) {
    const actualCipherHash = await sha256Hex(cipherBytes)
    if (actualCipherHash.toLowerCase() !== meta.encryptedSha256.toLowerCase()) {
      throw new Error('Encrypted file hash mismatch (x)')
    }
  }

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    toArrayBufferCopy(params.keyBytes),
    { name: 'AES-GCM' },
    false,
    ['decrypt'],
  )
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: toArrayBufferCopy(params.nonceBytes) },
    cryptoKey,
    toArrayBufferCopy(cipherBytes),
  )
  const plainBytes = new Uint8Array(plainBuf)

  if (meta.originalSha256) {
    const actualPlainHash = await sha256Hex(plainBytes)
    if (actualPlainHash.toLowerCase() !== meta.originalSha256.toLowerCase()) {
      throw new Error('Decrypted file hash mismatch (ox)')
    }
  }

  const rawMime = meta.mimeType.toLowerCase().split(';')[0].trim()
  const safeBlobType =
    rawMime === 'image/svg+xml' || rawMime === 'text/html' || rawMime === 'application/xhtml+xml'
      ? 'application/octet-stream'
      : rawMime || 'application/octet-stream'

  return {
    bytes: plainBytes,
    blob: new Blob([toArrayBufferCopy(plainBytes)], { type: safeBlobType }),
  }
}

export async function fetchAndDecryptNip17File(
  meta: Nip17EncryptedFileMeta,
  fetchImpl: typeof fetch = fetch,
): Promise<{ bytes: Uint8Array; blob: Blob }> {
  const safeUrl = sanitizePublicHttpsUrl(meta.url)
  if (!safeUrl) {
    throw new Error('Blocked unsafe encrypted file URL')
  }

  const resp = await fetchImpl(safeUrl, {
    credentials: 'omit',
    referrerPolicy: 'no-referrer',
  })
  if (!resp.ok) {
    throw new Error(`Failed to fetch encrypted file (HTTP ${resp.status})`)
  }

  const contentLengthRaw = resp.headers?.get?.('content-length')
  if (contentLengthRaw && /^\d+$/.test(contentLengthRaw)) {
    const declaredSize = Number(contentLengthRaw)
    if (declaredSize > MAX_ENCRYPTED_FILE_DOWNLOAD_BYTES) {
      throw new Error('Encrypted file exceeds 25 MB download limit')
    }
  }

  const buf = await resp.arrayBuffer()
  if (buf.byteLength > MAX_ENCRYPTED_FILE_DOWNLOAD_BYTES) {
    throw new Error('Encrypted file exceeds 25 MB download limit')
  }

  return decryptNip17FileBytes(buf, meta)
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}
