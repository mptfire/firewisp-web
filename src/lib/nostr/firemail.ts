/**
 * Firemail — Encrypted Nostr-to-Nostr Email (`nogringo/protocols/nostr-mail-core.md`
 * & `nostr-mail-large-mime-support.md`).
 *
 * Wire format:
 * - Inner rumor: `kind: 1301` (`["email-id", uuid]`, `["p", recipient]`, `["subject"]`, `["from"]`, `["to"]`, `["date"]`)
 * - Small (< 32 KB): RFC 2822 MIME inline in `content`
 * - Large / attachments (>= 32 KB): RFC 2822 `multipart/mixed` encrypted with AES-256-GCM on Blossom,
 *   referenced via `encryption-algorithm`, `decryption-key`, `decryption-nonce`, `x`, `size`, `url`.
 * - Outer envelope: standard NIP-59 gift wrap (`kind: 1059` -> `kind: 13` seal -> `kind: 1301` rumor)
 *   sent to the recipient's `kind: 10050` DM inbox relays.
 */
import * as nip19 from 'nostr-tools/nip19'
import { isValidHex64, sanitizePublicHttpsUrl } from '../sanitize'

export const KIND_FIREMAIL_RUMOR = 1301
export const FIREMAIL_INLINE_MAX_BYTES = 30_720 // keep safely under 32 KB NIP-44 threshold

export interface FiremailAttachment {
  filename: string
  mimeType: string
  sizeBytes: number
  /** Base64 payload when parsed from inline or decrypted MIME */
  base64Data?: string
}

export interface FiremailBlossomRef {
  url?: string
  sha256: string
  decryptionKey: string
  decryptionNonce: string
  sizeBytes?: number
}

export interface FiremailMessage {
  id: string
  wrapId: string
  emailId: string
  senderPubkey: string
  recipientPubkey: string
  from: string
  to: string
  subject: string
  bodyText: string
  inReplyTo?: string
  createdAt: number
  attachments: FiremailAttachment[]
  blossomRef?: FiremailBlossomRef
  /** True when the body/attachments live on Blossom and have not yet been decrypted */
  requiresBlossomDecrypt?: boolean
  sealVerified: true
}

export interface FiremailDraftAttachment {
  filename: string
  mimeType: string
  data: Uint8Array
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(bin)
}

function base64ToUint8(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '')
  const bin = atob(clean)
  const out = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i)
  }
  return out
}

function wrapBase6476(b64: string): string {
  const lines: string[] = []
  for (let i = 0; i < b64.length; i += 76) {
    lines.push(b64.slice(i, i + 76))
  }
  return lines.join('\r\n')
}

function sanitizeHeaderValue(raw: string, maxLen = 200): string {
  // Strip CR/LF to prevent RFC 2822 header injection
  return raw.replace(/[\r\n]+/g, ' ').trim().slice(0, maxLen)
}

function sanitizeFilename(raw: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = raw.replace(/["\\/\r\n\u0000-\u001f]/g, '_').trim()
  return cleaned.slice(0, 120) || 'attachment.bin'
}

export function pubkeyToNostrMailAddress(pubkeyHex: string, nip05?: string): string {
  const cleanNip05 = nip05?.trim()
  if (cleanNip05 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanNip05)) {
    return cleanNip05
  }
  try {
    return `${nip19.npubEncode(pubkeyHex.toLowerCase())}@nostr`
  } catch {
    return `${pubkeyHex.toLowerCase()}@nostr`
  }
}

export function generateFiremailUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const buf = new Uint8Array(16)
  crypto.getRandomValues(buf)
  return Array.from(buf, (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Builds an RFC 2822 MIME string (plain `text/plain` when no attachments, or `multipart/mixed`
 * with base64-encoded attachments when files are attached).
 */
export function buildRfc2822Email(params: {
  from: string
  to: string
  subject: string
  bodyText: string
  dateSec?: number
  emailId?: string
  inReplyTo?: string
  attachments?: readonly FiremailDraftAttachment[]
}): string {
  const from = sanitizeHeaderValue(params.from, 160)
  const to = sanitizeHeaderValue(params.to, 160)
  const subject = sanitizeHeaderValue(params.subject || '(no subject)', 200)
  const dateStr = new Date((params.dateSec ?? Math.floor(Date.now() / 1000)) * 1000).toUTCString()
  const msgId = `<${sanitizeHeaderValue(params.emailId || generateFiremailUuid(), 96)}@firemail.nostr>`
  const attachments = params.attachments ?? []

  const headers = [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${subject}`,
    `Date: ${dateStr}`,
    `Message-ID: ${msgId}`,
    'MIME-Version: 1.0',
  ]
  if (params.inReplyTo) {
    headers.push(`In-Reply-To: ${sanitizeHeaderValue(params.inReplyTo, 160)}`)
  }

  if (attachments.length === 0) {
    headers.push('Content-Type: text/plain; charset=utf-8')
    return `${headers.join('\r\n')}\r\n\r\n${params.bodyText}`
  }

  const boundary = `----FiremailBoundary_${generateFiremailUuid().replace(/-/g, '').slice(0, 16)}`
  headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`)

  const parts: string[] = []
  parts.push(
    `--${boundary}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n${params.bodyText}`,
  )
  for (const att of attachments) {
    const safeName = sanitizeFilename(att.filename)
    const safeMime = sanitizeHeaderValue(att.mimeType || 'application/octet-stream', 100)
    const b64 = wrapBase6476(uint8ToBase64(att.data))
    parts.push(
      `--${boundary}\r\nContent-Type: ${safeMime}; name="${safeName}"\r\nContent-Disposition: attachment; filename="${safeName}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64}`,
    )
  }
  parts.push(`--${boundary}--`)

  return `${headers.join('\r\n')}\r\n\r\n${parts.join('\r\n')}`
}

/**
 * Parses an RFC 2822 email string (supports plain text and `multipart/mixed` with base64 attachments).
 */
export function parseRfc2822Email(raw: string): {
  from: string
  to: string
  subject: string
  inReplyTo?: string
  bodyText: string
  attachments: FiremailAttachment[]
} {
  const normalized = raw.replace(/\r\n/g, '\n')
  const splitIdx = normalized.indexOf('\n\n')
  const headerBlock = splitIdx >= 0 ? normalized.slice(0, splitIdx) : ''
  const bodyBlock = splitIdx >= 0 ? normalized.slice(splitIdx + 2) : normalized

  const headerMap = new Map<string, string>()
  let lastKey = ''
  for (const line of headerBlock.split('\n')) {
    if (/^[ \t]/.test(line) && lastKey) {
      headerMap.set(lastKey, `${headerMap.get(lastKey) ?? ''} ${line.trim()}`.trim())
      continue
    }
    const colon = line.indexOf(':')
    if (colon <= 0) continue
    const key = line.slice(0, colon).trim().toLowerCase()
    const val = line.slice(colon + 1).trim()
    headerMap.set(key, val)
    lastKey = key
  }

  const from = headerMap.get('from') ?? ''
  const to = headerMap.get('to') ?? ''
  const subject = headerMap.get('subject') ?? '(no subject)'
  const inReplyTo = headerMap.get('in-reply-to')
  const contentType = headerMap.get('content-type') ?? 'text/plain'

  const boundaryMatch = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i)
  if (!boundaryMatch || !/^multipart\//i.test(contentType)) {
    return { from, to, subject, ...(inReplyTo ? { inReplyTo } : {}), bodyText: bodyBlock.trim(), attachments: [] }
  }

  const boundary = boundaryMatch[1] || boundaryMatch[2]
  const rawParts = bodyBlock.split(`--${boundary}`)
  let bodyText = ''
  const attachments: FiremailAttachment[] = []

  for (const part of rawParts) {
    const trimmed = part.trim()
    if (!trimmed || trimmed === '--' || trimmed.startsWith('--\n')) continue
    const pSplit = part.indexOf('\n\n')
    if (pSplit < 0) continue
    const pHeadersRaw = part.slice(0, pSplit)
    const pBody = part.slice(pSplit + 2).replace(/\n$/, '')

    const pHeaders = new Map<string, string>()
    for (const line of pHeadersRaw.split('\n')) {
      const colon = line.indexOf(':')
      if (colon <= 0) continue
      pHeaders.set(line.slice(0, colon).trim().toLowerCase(), line.slice(colon + 1).trim())
    }

    const pType = pHeaders.get('content-type') ?? 'text/plain'
    const pDisp = pHeaders.get('content-disposition') ?? ''
    const pEnc = (pHeaders.get('content-transfer-encoding') ?? '').toLowerCase()
    const isAttachment =
      /^attachment/i.test(pDisp) || (!/^text\/plain/i.test(pType) && !/^text\/html/i.test(pType))

    if (!isAttachment && /^text\/plain/i.test(pType) && !bodyText) {
      bodyText = pBody.trim()
    } else if (isAttachment) {
      const fnMatch =
        pDisp.match(/filename=(?:"([^"]+)"|([^;\s]+))/i) ||
        pType.match(/name=(?:"([^"]+)"|([^;\s]+))/i)
      const filename = sanitizeFilename(fnMatch?.[1] || fnMatch?.[2] || 'attachment.bin')
      const mimeType = pType.split(';')[0].trim().toLowerCase() || 'application/octet-stream'
      const cleanB64 = pEnc === 'base64' ? pBody.replace(/\s+/g, '') : undefined
      const pad = cleanB64?.endsWith('==') ? 2 : cleanB64?.endsWith('=') ? 1 : 0
      const approxSize = cleanB64
        ? Math.max(0, Math.floor((cleanB64.length * 3) / 4) - pad)
        : pBody.length
      attachments.push({
        filename,
        mimeType,
        sizeBytes: approxSize,
        ...(cleanB64 ? { base64Data: cleanB64 } : {}),
      })
    }
  }

  return {
    from,
    to,
    subject,
    ...(inReplyTo ? { inReplyTo } : {}),
    bodyText: bodyText || (attachments.length > 0 ? '' : bodyBlock.trim()),
    attachments,
  }
}

export async function encryptFiremailMimeForBlossom(mimeText: string): Promise<{
  encryptedBytes: Uint8Array
  sha256Hex: string
  decryptionKeyBase64: string
  decryptionNonceBase64: string
}> {
  const plainBytes = new TextEncoder().encode(mimeText)
  const keyBytes = new Uint8Array(32)
  const nonceBytes = new Uint8Array(12)
  crypto.getRandomValues(keyBytes)
  crypto.getRandomValues(nonceBytes)

  const cryptoKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, [
    'encrypt',
  ])
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: nonceBytes },
    cryptoKey,
    plainBytes,
  )
  const encryptedBytes = new Uint8Array(cipherBuf)
  const digestBuf = await crypto.subtle.digest('SHA-256', encryptedBytes)
  const sha256Hex = Array.from(new Uint8Array(digestBuf), (b) =>
    b.toString(16).padStart(2, '0'),
  ).join('')

  return {
    encryptedBytes,
    sha256Hex,
    decryptionKeyBase64: uint8ToBase64(keyBytes),
    decryptionNonceBase64: uint8ToBase64(nonceBytes),
  }
}

export async function decryptFiremailMimeFromBlossom(
  ref: FiremailBlossomRef,
  fallbackBlossomServers: readonly string[] = [],
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const urls: string[] = []
  if (ref.url) {
    const clean = sanitizePublicHttpsUrl(ref.url)
    if (clean) urls.push(clean)
  }
  for (const srv of fallbackBlossomServers) {
    const cleanBase = sanitizePublicHttpsUrl(srv)
    if (cleanBase) {
      urls.push(`${cleanBase.replace(/\/+$/, '')}/${ref.sha256}`)
    }
  }
  const uniqueUrls = [...new Set(urls)]
  if (uniqueUrls.length === 0) {
    throw new Error('No valid HTTPS Blossom URL available for encrypted email attachment')
  }

  let encryptedBytes: Uint8Array | null = null
  for (const url of uniqueUrls) {
    try {
      const res = await fetchImpl(url)
      if (!res.ok) continue
      const buf = new Uint8Array(await res.arrayBuffer())
      // Verify SHA-256 integrity before decrypting
      const digestBuf = await crypto.subtle.digest('SHA-256', buf)
      const actualHex = Array.from(new Uint8Array(digestBuf), (b) =>
        b.toString(16).padStart(2, '0'),
      ).join('')
      if (actualHex !== ref.sha256.toLowerCase()) continue
      encryptedBytes = buf
      break
    } catch {
      // try next server
    }
  }
  if (!encryptedBytes) {
    throw new Error('Could not download or verify encrypted Firemail blob from Blossom')
  }

  const keyBytes = new Uint8Array(base64ToUint8(ref.decryptionKey))
  const nonceBytes = new Uint8Array(base64ToUint8(ref.decryptionNonce))
  const cryptoKey = await crypto.subtle.importKey('raw', keyBytes, { name: 'AES-GCM' }, false, [
    'decrypt',
  ])
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: nonceBytes },
    cryptoKey,
    new Uint8Array(encryptedBytes),
  )
  return new TextDecoder().decode(plainBuf)
}

export function parseFiremailRumor(params: {
  id: string
  wrapId: string
  senderPubkey: string
  recipientPubkey: string
  tags: readonly string[][]
  content: string
  createdAt: number
}): FiremailMessage | null {
  const getTag = (name: string): string | undefined => {
    for (const t of params.tags) {
      if (Array.isArray(t) && t[0] === name && typeof t[1] === 'string' && t[1].trim()) {
        return t[1].trim()
      }
    }
    return undefined
  }

  const emailId = getTag('email-id') || params.id
  const tagSubject = getTag('subject')
  const tagFrom = getTag('from')
  const tagTo = getTag('to')

  // Large MIME on Blossom (empty content + `x` + AES-GCM tags)
  const xHash = getTag('x')?.toLowerCase()
  const encAlgo = getTag('encryption-algorithm')?.toLowerCase()
  const encKey = getTag('decryption-key')
  const encNonce = getTag('decryption-nonce')
  if (!params.content.trim() && xHash && isValidHex64(xHash) && encAlgo === 'aes-gcm' && encKey && encNonce) {
    const rawSize = getTag('size')
    const sizeBytes = rawSize && /^\d+$/.test(rawSize) ? Number(rawSize) : undefined
    const rawUrl = getTag('url')
    const url = rawUrl ? sanitizePublicHttpsUrl(rawUrl) ?? undefined : undefined
    return {
      id: params.id,
      wrapId: params.wrapId,
      emailId,
      senderPubkey: params.senderPubkey,
      recipientPubkey: params.recipientPubkey,
      from: tagFrom || pubkeyToNostrMailAddress(params.senderPubkey),
      to: tagTo || pubkeyToNostrMailAddress(params.recipientPubkey),
      subject: tagSubject || '(encrypted email)',
      bodyText: '',
      createdAt: params.createdAt,
      attachments: [],
      blossomRef: {
        ...(url ? { url } : {}),
        sha256: xHash,
        decryptionKey: encKey,
        decryptionNonce: encNonce,
        ...(sizeBytes ? { sizeBytes } : {}),
      },
      requiresBlossomDecrypt: true,
      sealVerified: true,
    }
  }

  const parsed = parseRfc2822Email(params.content)
  return {
    id: params.id,
    wrapId: params.wrapId,
    emailId,
    senderPubkey: params.senderPubkey,
    recipientPubkey: params.recipientPubkey,
    from: parsed.from || tagFrom || pubkeyToNostrMailAddress(params.senderPubkey),
    to: parsed.to || tagTo || pubkeyToNostrMailAddress(params.recipientPubkey),
    subject: parsed.subject || tagSubject || '(no subject)',
    bodyText: parsed.bodyText,
    ...(parsed.inReplyTo ? { inReplyTo: parsed.inReplyTo } : {}),
    createdAt: params.createdAt,
    attachments: parsed.attachments,
    sealVerified: true,
  }
}

export function triggerAttachmentDownload(att: FiremailAttachment): void {
  if (!att.base64Data) return
  const bytes = new Uint8Array(base64ToUint8(att.base64Data))
  const blob = new Blob([bytes], { type: att.mimeType || 'application/octet-stream' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = sanitizeFilename(att.filename)
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 5000)
}

/** Per-pubkey optional user-configured Firemail SMTP bridge domain (blank/off by default). */
export function loadFiremailBridgeDomain(pubkey: string): string {
  if (typeof localStorage === 'undefined' || !pubkey) return ''
  try {
    return (localStorage.getItem(`firewisp_firemail_bridge_${pubkey.toLowerCase()}`) || '').trim()
  } catch {
    return ''
  }
}

export function saveFiremailBridgeDomain(pubkey: string, domain: string): void {
  if (typeof localStorage === 'undefined' || !pubkey) return
  try {
    const clean = domain.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
    const key = `firewisp_firemail_bridge_${pubkey.toLowerCase()}`
    if (!clean) {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, clean)
    }
  } catch {
    // ignore quota errors
  }
}

export const FIREMAIL_META_UPDATED_EVENT = 'fw-firemail-meta-updated'

export interface FiremailLocalMeta {
  readIds: string[]
  starredIds: string[]
  archivedIds: string[]
  deletedIds: string[]
}

export function loadFiremailMeta(pubkey: string): FiremailLocalMeta {
  if (!pubkey || typeof localStorage === 'undefined') {
    return { readIds: [], starredIds: [], archivedIds: [], deletedIds: [] }
  }
  try {
    const raw = localStorage.getItem(`fw_firemail_meta_v1:${pubkey.toLowerCase()}`)
    if (!raw) return { readIds: [], starredIds: [], archivedIds: [], deletedIds: [] }
    const parsed = JSON.parse(raw) as Partial<FiremailLocalMeta>
    return {
      readIds: Array.isArray(parsed.readIds) ? parsed.readIds.filter((x) => typeof x === 'string') : [],
      starredIds: Array.isArray(parsed.starredIds) ? parsed.starredIds.filter((x) => typeof x === 'string') : [],
      archivedIds: Array.isArray(parsed.archivedIds) ? parsed.archivedIds.filter((x) => typeof x === 'string') : [],
      deletedIds: Array.isArray(parsed.deletedIds) ? parsed.deletedIds.filter((x) => typeof x === 'string') : [],
    }
  } catch {
    return { readIds: [], starredIds: [], archivedIds: [], deletedIds: [] }
  }
}

export function saveFiremailMeta(pubkey: string, meta: FiremailLocalMeta): void {
  if (!pubkey || typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(
      `fw_firemail_meta_v1:${pubkey.toLowerCase()}`,
      JSON.stringify({
        readIds: meta.readIds.slice(-400),
        starredIds: meta.starredIds.slice(-400),
        archivedIds: meta.archivedIds.slice(-400),
        deletedIds: meta.deletedIds.slice(-400),
      }),
    )
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new Event(FIREMAIL_META_UPDATED_EVENT))
    }
  } catch {
    // ignore quota errors
  }
}
