import {
  finalizeEvent,
  generateSecretKey,
  getEventHash,
  verifyEvent,
  type Event,
  type UnsignedEvent,
} from 'nostr-tools/pure'
import * as nip44 from 'nostr-tools/nip44'
import { isValidHex64, sanitizePublicHttpsUrl } from '../sanitize'
import {
  buildRfc2822Email,
  encryptFiremailMimeForBlossom,
  FIREMAIL_INLINE_MAX_BYTES,
  generateFiremailUuid,
  KIND_FIREMAIL_RUMOR,
  parseFiremailRumor,
  pubkeyToNostrMailAddress,
  type FiremailDraftAttachment,
  type FiremailMessage,
} from './firemail'
import type { FireWispSigner } from './signer'

export const KIND_DM_RUMOR = 14
export const KIND_DM_FILE = 15
export const KIND_DM_REACTION = 7
export const KIND_SEAL = 13
export const KIND_MARMOT_WELCOME = 444
export const KIND_GIFT_WRAP = 1059
export const KIND_DM_RELAYS = 10050
export const MAX_DM_GROUP_PARTICIPANTS = 24
export const MAX_DM_RUMOR_CONTENT_LEN = 32_768
export const MAX_MARMOT_WELCOME_CONTENT_LEN = 512 * 1024
export const MAX_DM_RUMOR_TAGS = 128

export interface MarmotWelcomeRumor {
  id: string
  kind: 444
  pubkey: string
  created_at: number
  tags: string[][]
  content: string
}

export interface Nip17EncryptedFileMeta {
  url: string
  mimeType: string
  encryptionAlgorithm: 'aes-gcm'
  decryptionKey: string
  decryptionNonce: string
  encryptedSha256?: string
  originalSha256?: string
  size?: number
  dim?: string
  fileName?: string
}

export interface DecryptedDm {
  id: string
  wrapId: string
  senderPubkey: string
  recipientPubkey: string
  peerPubkey: string
  participants?: string[]
  isGroupDm?: boolean
  subject?: string
  kind?: 14 | 15
  encryptedFile?: Nip17EncryptedFileMeta
  content: string
  createdAt: number
  replyToId?: string
  tags?: string[][]
  sealVerified: true
}

export interface DecryptedDmReaction {
  id: string
  wrapId: string
  targetMessageId: string
  senderPubkey: string
  peerPubkey: string
  emoji: string
  emojiUrl?: string
  createdAt: number
  sealVerified: true
}

export type UnwrappedGiftWrap =
  | { type: 'dm'; dm: DecryptedDm }
  | { type: 'reaction'; reaction: DecryptedDmReaction }
  | { type: 'firemail'; mail: FiremailMessage }
  | { type: 'marmotWelcome'; wrapId: string; rumor: MarmotWelcomeRumor }

function randomPastTimestamp(): number {
  const now = Math.floor(Date.now() / 1000)
  // Cryptographically random jitter up to 1 day in the past per NIP-59 metadata protection
  // while keeping interop with NIP-17 clients whose kind-1059 since filters stay tight.
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  const jitter = buf[0] % 86400
  return now - jitter
}

function extractFirstValidHexTag(tags: readonly string[][] | undefined, name: string): string | undefined {
  if (!Array.isArray(tags)) return undefined
  for (const tag of tags) {
    if (!Array.isArray(tag) || tag[0] !== name || typeof tag[1] !== 'string') continue
    const candidate = tag[1].trim().toLowerCase()
    if (isValidHex64(candidate)) return candidate
  }
  return undefined
}

function extractValidHexTags(tags: readonly string[][] | undefined, name: string): string[] {
  if (!Array.isArray(tags)) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const tag of tags) {
    if (!Array.isArray(tag) || tag[0] !== name || typeof tag[1] !== 'string') continue
    const candidate = tag[1].trim().toLowerCase()
    if (!isValidHex64(candidate) || seen.has(candidate)) continue
    seen.add(candidate)
    out.push(candidate)
  }
  return out
}

function extractFirstTagValue(tags: readonly string[][] | undefined, name: string): string | undefined {
  if (!Array.isArray(tags)) return undefined
  for (const tag of tags) {
    if (!Array.isArray(tag) || tag[0] !== name || typeof tag[1] !== 'string') continue
    const val = tag[1].trim()
    if (val) return val
  }
  return undefined
}

function extractSubjectTag(tags: readonly string[][] | undefined): string | undefined {
  const raw = extractFirstTagValue(tags, 'subject')
  if (!raw) return undefined
  const collapsed = raw.replace(/\s+/g, ' ').trim().slice(0, 120)
  return collapsed || undefined
}

export function decodeKeyOrNonceBytes(raw: string): Uint8Array | null {
  const clean = raw.trim()
  if (!clean) return null
  if (/^[0-9a-f]+$/i.test(clean) && clean.length % 2 === 0) {
    const out = new Uint8Array(clean.length / 2)
    for (let i = 0; i < out.length; i++) {
      out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16)
    }
    return out
  }
  try {
    const normalized = clean.replace(/-/g, '+').replace(/_/g, '/')
    const padded =
      normalized.length % 4 === 0
        ? normalized
        : `${normalized}${'='.repeat(4 - (normalized.length % 4))}`
    const binary = atob(padded)
    const out = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i)
    }
    return out
  } catch {
    return null
  }
}

export function makeDmRoomKey(otherPubkeys: readonly string[], myPubkey?: string): string {
  const me = myPubkey?.trim().toLowerCase()
  const unique = new Set<string>()
  for (const pk of otherPubkeys) {
    const clean = pk.trim().toLowerCase()
    if (!isValidHex64(clean)) continue
    if (me && clean === me) continue
    unique.add(clean)
  }
  const sorted = [...unique].sort().slice(0, MAX_DM_GROUP_PARTICIPANTS)
  if (sorted.length === 0) {
    return me && isValidHex64(me) ? me : ''
  }
  if (sorted.length === 1) return sorted[0]
  return `room:${sorted.join(',')}`
}

export function parseDmRoomKey(raw: string): string[] | null {
  const clean = raw.trim().toLowerCase()
  if (!clean.startsWith('room:')) return null
  const body = clean.slice(5)
  if (!body) return null
  const parts = body.split(',').map((s) => s.trim())
  const unique = new Set<string>()
  for (const part of parts) {
    if (!isValidHex64(part)) return null
    unique.add(part)
  }
  if (unique.size < 2 || unique.size > MAX_DM_GROUP_PARTICIPANTS) return null
  return [...unique].sort()
}

export function isValidDmConversationKey(raw: string): boolean {
  return isValidHex64(raw) || parseDmRoomKey(raw) !== null
}

export function computeDmConversationId(
  myPubkey: string,
  allParticipantPubkeys: readonly string[],
): { conversationId: string; otherParticipants: string[]; isGroup: boolean } {
  const me = myPubkey.trim().toLowerCase()
  const uniqueOthers = new Set<string>()
  for (const pk of allParticipantPubkeys) {
    const clean = pk.trim().toLowerCase()
    if (!isValidHex64(clean) || clean === me) continue
    uniqueOthers.add(clean)
  }
  const otherParticipants = [...uniqueOthers].sort().slice(0, MAX_DM_GROUP_PARTICIPANTS)
  if (otherParticipants.length === 0) {
    return {
      conversationId: me,
      otherParticipants: isValidHex64(me) ? [me] : [],
      isGroup: false,
    }
  }
  if (otherParticipants.length === 1) {
    return {
      conversationId: otherParticipants[0],
      otherParticipants,
      isGroup: false,
    }
  }
  return {
    conversationId: `room:${otherParticipants.join(',')}`,
    otherParticipants,
    isGroup: true,
  }
}

function sanitizeEncryptedFileName(raw: string | undefined): string | undefined {
  if (!raw) return undefined
  // eslint-disable-next-line no-control-regex
  const stripped = raw.replace(/[/\\]/g, '_').replace(/[\u0000-\u001f\u007f]/g, '').trim()
  return stripped ? stripped.slice(0, 120) : undefined
}

function parseImetaKeyValues(tags: readonly string[][] | undefined): Record<string, string> | null {
  if (!Array.isArray(tags)) return null
  for (const tag of tags) {
    if (!Array.isArray(tag) || tag[0] !== 'imeta' || tag.length < 2) continue
    const map: Record<string, string> = {}
    for (let i = 1; i < tag.length; i++) {
      const entry = typeof tag[i] === 'string' ? tag[i].trim() : ''
      const sp = entry.indexOf(' ')
      if (sp <= 0) continue
      const k = entry.slice(0, sp).trim().toLowerCase()
      const v = entry.slice(sp + 1).trim()
      if (k && v && !map[k]) map[k] = v
    }
    if (map['encryption-algorithm'] || map['decryption-key'] || map['decryption-nonce']) {
      return map
    }
  }
  return null
}

function extractHttpsUrlFromText(raw: string): string | null {
  const direct = sanitizePublicHttpsUrl((raw || '').trim())
  if (direct) return direct
  const match = (raw || '').match(/https:\/\/[^\s<>"'`]+/i)
  if (!match) return null
  return sanitizePublicHttpsUrl(match[0])
}

export function parseNip17FileMeta(
  content: string,
  tags: readonly string[][] | undefined,
): Nip17EncryptedFileMeta | null {
  if (!Array.isArray(tags)) return null
  const imeta = parseImetaKeyValues(tags)

  const url =
    sanitizePublicHttpsUrl(imeta?.url ?? '') ||
    sanitizePublicHttpsUrl(extractFirstTagValue(tags, 'url') ?? '') ||
    extractHttpsUrlFromText(content)
  if (!url) return null

  const algo = (
    extractFirstTagValue(tags, 'encryption-algorithm') ||
    imeta?.['encryption-algorithm']
  )?.toLowerCase()
  if (algo !== 'aes-gcm') return null

  const decryptionKey =
    extractFirstTagValue(tags, 'decryption-key') || imeta?.['decryption-key']
  const decryptionNonce =
    extractFirstTagValue(tags, 'decryption-nonce') || imeta?.['decryption-nonce']
  if (!decryptionKey || !decryptionNonce) return null

  const keyBytes = decodeKeyOrNonceBytes(decryptionKey)
  const nonceBytes = decodeKeyOrNonceBytes(decryptionNonce)
  if (!keyBytes || (keyBytes.length !== 16 && keyBytes.length !== 32)) return null
  if (!nonceBytes || nonceBytes.length < 12 || nonceBytes.length > 16) return null

  const rawMime =
    extractFirstTagValue(tags, 'file-type') ||
    imeta?.['file-type'] ||
    imeta?.m ||
    'application/octet-stream'
  const mimeType = rawMime.split(';')[0].trim().toLowerCase().slice(0, 120) || 'application/octet-stream'
  const encryptedSha256 =
    extractFirstValidHexTag(tags, 'x') ||
    (imeta?.x && isValidHex64(imeta.x.toLowerCase()) ? imeta.x.toLowerCase() : undefined)
  const originalSha256 =
    extractFirstValidHexTag(tags, 'ox') ||
    (imeta?.ox && isValidHex64(imeta.ox.toLowerCase()) ? imeta.ox.toLowerCase() : undefined)

  const rawSize = extractFirstTagValue(tags, 'size') || imeta?.size
  let size: number | undefined
  if (rawSize && /^\d+$/.test(rawSize)) {
    const parsedSize = Number(rawSize)
    if (Number.isSafeInteger(parsedSize) && parsedSize > 0) size = parsedSize
  }

  const rawDim = extractFirstTagValue(tags, 'dim') || imeta?.dim
  const dim = rawDim && /^\d{1,5}x\d{1,5}$/.test(rawDim) ? rawDim : undefined
  const fileName = sanitizeEncryptedFileName(
    extractFirstTagValue(tags, 'alt') || imeta?.alt,
  )

  return {
    url,
    mimeType,
    encryptionAlgorithm: 'aes-gcm',
    decryptionKey,
    decryptionNonce,
    ...(encryptedSha256 ? { encryptedSha256 } : {}),
    ...(originalSha256 ? { originalSha256 } : {}),
    ...(size !== undefined ? { size } : {}),
    ...(dim ? { dim } : {}),
    ...(fileName ? { fileName } : {}),
  }
}

function extractReactionEmojiUrl(
  emoji: string,
  tags: readonly string[][] | undefined,
): string | undefined {
  if (!Array.isArray(tags) || !emoji.startsWith(':') || !emoji.endsWith(':') || emoji.length <= 2) {
    return undefined
  }
  const shortcode = emoji.slice(1, -1).trim()
  if (!shortcode) return undefined
  for (const tag of tags) {
    if (!Array.isArray(tag) || tag[0] !== 'emoji' || tag[1] !== shortcode || typeof tag[2] !== 'string') {
      continue
    }
    const clean = sanitizePublicHttpsUrl(tag[2])
    if (clean) return clean
  }
  return undefined
}

async function wrapRumorForRecipients(
  signer: FireWispSigner,
  recipientPubkeys: readonly string[],
  rumor: UnsignedEvent,
): Promise<{
  rumorId: string
  recipientWraps: Array<{ pubkey: string; wrap: Event }>
  selfWrap: Event
}> {
  const sender = signer.pubkey.toLowerCase()
  const uniqueRecipients: string[] = []
  const seen = new Set<string>()
  for (const raw of recipientPubkeys) {
    const clean = raw.trim().toLowerCase()
    if (!isValidHex64(clean) || clean === sender || seen.has(clean)) continue
    seen.add(clean)
    uniqueRecipients.push(clean)
    if (uniqueRecipients.length >= MAX_DM_GROUP_PARTICIPANTS) break
  }
  if (uniqueRecipients.length === 0) {
    uniqueRecipients.push(sender)
  }

  const rumorId = getEventHash(rumor)
  const rumorStr = JSON.stringify({ ...rumor, id: rumorId })

  const makeWrapFor = async (targetPubkey: string): Promise<Event> => {
    const encryptedRumor = await signer.nip44Encrypt(targetPubkey, rumorStr)
    const seal = await signer.signEvent({
      kind: KIND_SEAL,
      created_at: randomPastTimestamp(),
      tags: [],
      content: encryptedRumor,
    })

    const ephemeralSk = generateSecretKey()
    try {
      const convKey = nip44.v2.utils.getConversationKey(ephemeralSk, targetPubkey)
      const encryptedSeal = nip44.v2.encrypt(JSON.stringify(seal), convKey)
      return finalizeEvent(
        {
          kind: KIND_GIFT_WRAP,
          created_at: randomPastTimestamp(),
          tags: [['p', targetPubkey]],
          content: encryptedSeal,
        },
        ephemeralSk,
      )
    } finally {
      ephemeralSk.fill(0)
    }
  }

  const recipientWraps: Array<{ pubkey: string; wrap: Event }> = []
  for (const target of uniqueRecipients) {
    recipientWraps.push({
      pubkey: target,
      wrap: await makeWrapFor(target),
    })
  }
  const selfWrap = await makeWrapFor(sender)
  return { rumorId, recipientWraps, selfWrap }
}

/**
 * Unwraps a NIP-59/NIP-17 gift wrap (kind 1059) into a kind-14 DM rumor, kind-15 file rumor,
 * or kind-7 reaction with STRICT seal authentication:
 * 1. Verifies gift-wrap signature.
 * 2. Decrypts seal (kind 13) and verifies seal signature & kind === 13.
 * 3. Decrypts rumor and REQUIRES `rumor.pubkey === seal.pubkey` (prevents author spoofing,
 *    matching Fire Wisp Android #675).
 */
export async function unwrapGiftWrapPayload(
  wrap: Event,
  signer: FireWispSigner,
): Promise<UnwrappedGiftWrap | null> {
  if (wrap.kind !== KIND_GIFT_WRAP) return null
  if (!verifyEvent(wrap)) return null

  const sealJson = await signer.nip44Decrypt(wrap.pubkey, wrap.content)
  let seal: Event
  try {
    seal = JSON.parse(sealJson) as Event
  } catch {
    return null
  }

  if (seal.kind !== KIND_SEAL) return null
  if (!Array.isArray(seal.tags) || seal.tags.length > 0) return null
  if (!verifyEvent(seal)) return null

  const rumorJson = await signer.nip44Decrypt(seal.pubkey, seal.content)
  let rumor: UnsignedEvent & { id?: unknown; sig?: unknown }
  try {
    rumor = JSON.parse(rumorJson) as UnsignedEvent & { id?: unknown; sig?: unknown }
  } catch {
    return null
  }

  if (
    rumor.kind !== KIND_DM_RUMOR &&
    rumor.kind !== KIND_DM_FILE &&
    rumor.kind !== KIND_DM_REACTION &&
    rumor.kind !== KIND_FIREMAIL_RUMOR &&
    rumor.kind !== KIND_MARMOT_WELCOME
  ) {
    return null
  }

  // Reject rumors carrying a non-empty signature
  if (rumor.sig !== undefined && (typeof rumor.sig !== 'string' || rumor.sig.length > 0)) {
    return null
  }

  // CRITICAL: Bind rumor author strictly to the authenticated seal signer.
  if (!rumor.pubkey || rumor.pubkey.toLowerCase() !== seal.pubkey.toLowerCase()) {
    return null
  }
  if (
    typeof rumor.created_at !== 'number' ||
    !Number.isSafeInteger(rumor.created_at) ||
    rumor.created_at < 0 ||
    rumor.created_at > 4_102_444_800
  ) {
    return null
  }

  // Reject rumors carrying oversized tags arrays or excessive payloads before hashing
  if (Array.isArray(rumor.tags) && rumor.tags.length > 512) {
    return null
  }
  const maxContentLen =
    rumor.kind === KIND_MARMOT_WELCOME ? MAX_MARMOT_WELCOME_CONTENT_LEN : MAX_DM_RUMOR_CONTENT_LEN * 2
  if (typeof rumor.content === 'string' && rumor.content.length > maxContentLen) {
    return null
  }

  let computedId: string
  try {
    computedId = getEventHash(rumor)
  } catch {
    return null
  }
  if (rumor.id !== undefined && (typeof rumor.id !== 'string' || rumor.id !== computedId)) {
    return null
  }

  if (rumor.kind === KIND_MARMOT_WELCOME) {
    // Marmot Welcome rumors (kind: 444) carry NO `p` tags — only singleton `e` (KeyPackage event id)
    // and singleton non-empty `relays` tags. Recipient routing is bound to the outer kind:1059 wrap.
    if (!Array.isArray(rumor.tags) || typeof rumor.content !== 'string' || !rumor.content.trim()) {
      return null
    }
    const eTags = rumor.tags.filter((t) => Array.isArray(t) && t[0] === 'e')
    const relaysTags = rumor.tags.filter((t) => Array.isArray(t) && t[0] === 'relays')
    if (
      eTags.length !== 1 ||
      typeof eTags[0]?.[1] !== 'string' ||
      !isValidHex64(eTags[0][1]) ||
      relaysTags.length !== 1 ||
      relaysTags[0].length < 2 ||
      relaysTags[0].slice(1).some((v) => typeof v !== 'string' || !v.trim())
    ) {
      return null
    }
    return {
      type: 'marmotWelcome',
      wrapId: wrap.id,
      rumor: {
        id: computedId,
        kind: 444,
        pubkey: rumor.pubkey.toLowerCase(),
        created_at: rumor.created_at,
        tags: rumor.tags.map((row) => row.map(String)),
        content: rumor.content,
      },
    }
  }

  const allPTags = extractValidHexTags(rumor.tags, 'p')
  if (allPTags.length === 0 && rumor.kind !== KIND_FIREMAIL_RUMOR) return null

  const myPubkey = signer.pubkey.toLowerCase()
  const sender = seal.pubkey.toLowerCase()
  if (rumor.kind === KIND_FIREMAIL_RUMOR) {
    const recipientPk = allPTags[0] ?? (sender === myPubkey ? myPubkey : myPubkey)
    if (sender !== myPubkey && allPTags.length > 0 && !allPTags.includes(myPubkey)) {
      return null
    }
    const mail = parseFiremailRumor({
      id: computedId,
      wrapId: wrap.id,
      senderPubkey: sender,
      recipientPubkey: recipientPk,
      tags: Array.isArray(rumor.tags) ? rumor.tags : [],
      content: typeof rumor.content === 'string' ? rumor.content : '',
      createdAt: rumor.created_at,
    })
    return mail ? { type: 'firemail', mail } : null
  }

  if (sender !== myPubkey && !allPTags.includes(myPubkey)) {
    return null
  }

  const { conversationId, otherParticipants, isGroup } = computeDmConversationId(myPubkey, [
    sender,
    ...allPTags,
  ])
  if (!conversationId) return null

  if (rumor.kind === KIND_DM_REACTION) {
    const targetMessageId = extractFirstValidHexTag(rumor.tags, 'e')
    if (!targetMessageId) return null
    const emoji = (rumor.content || '').trim().slice(0, 64) || '👍'
    const emojiUrl = extractReactionEmojiUrl(emoji, rumor.tags)
    return {
      type: 'reaction',
      reaction: {
        id: computedId,
        wrapId: wrap.id,
        targetMessageId,
        senderPubkey: sender,
        peerPubkey: conversationId,
        emoji,
        ...(emojiUrl ? { emojiUrl } : {}),
        createdAt: rumor.created_at,
        sealVerified: true,
      },
    }
  }

  const replyToId = extractFirstValidHexTag(rumor.tags, 'e')
  const subject = extractSubjectTag(rumor.tags)
  const clonedTags = Array.isArray(rumor.tags)
    ? rumor.tags
        .slice(0, MAX_DM_RUMOR_TAGS)
        .map((row) => (Array.isArray(row) ? row.slice(0, 16) : []))
    : undefined

  if (rumor.kind === KIND_DM_FILE) {
    const encryptedFile = parseNip17FileMeta(rumor.content || '', rumor.tags)
    if (!encryptedFile) return null
    return {
      type: 'dm',
      dm: {
        id: computedId,
        wrapId: wrap.id,
        senderPubkey: sender,
        recipientPubkey: allPTags[0],
        peerPubkey: conversationId,
        participants: otherParticipants,
        ...(isGroup ? { isGroupDm: true } : {}),
        ...(subject ? { subject } : {}),
        kind: KIND_DM_FILE,
        encryptedFile,
        content: encryptedFile.url,
        createdAt: rumor.created_at,
        ...(replyToId ? { replyToId } : {}),
        ...(clonedTags ? { tags: clonedTags } : {}),
        sealVerified: true,
      },
    }
  }

  const kind14EncryptedFile = parseNip17FileMeta(rumor.content || '', rumor.tags)

  return {
    type: 'dm',
    dm: {
      id: computedId,
      wrapId: wrap.id,
      senderPubkey: sender,
      recipientPubkey: allPTags[0],
      peerPubkey: conversationId,
      participants: otherParticipants,
      ...(isGroup ? { isGroupDm: true } : {}),
      ...(subject ? { subject } : {}),
      kind: KIND_DM_RUMOR,
      ...(kind14EncryptedFile ? { encryptedFile: kind14EncryptedFile } : {}),
      content: (rumor.content || '').slice(0, MAX_DM_RUMOR_CONTENT_LEN),
      createdAt: rumor.created_at,
      ...(replyToId ? { replyToId } : {}),
      ...(clonedTags ? { tags: clonedTags } : {}),
      sealVerified: true,
    },
  }
}

/**
 * Unwraps a NIP-59/NIP-17 gift wrap (kind 1059) into a decrypted kind-14 DM or kind-15 file rumor.
 */
export async function unwrapGiftWrap(
  wrap: Event,
  signer: FireWispSigner,
): Promise<DecryptedDm | null> {
  const payload = await unwrapGiftWrapPayload(wrap, signer)
  return payload?.type === 'dm' ? payload.dm : null
}

function buildGroupDmParticipants(
  sender: string,
  recipientPubkeys: readonly string[],
): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const raw of recipientPubkeys) {
    const clean = raw.trim().toLowerCase()
    if (!isValidHex64(clean) || clean === sender || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
    if (out.length >= MAX_DM_GROUP_PARTICIPANTS) break
  }
  return out.length > 0 ? out : [sender]
}

/**
 * Wraps a multi-recipient NIP-17 DM rumor (kind 14) for one or more recipients plus a self-copy.
 */
export async function createGiftWrappedGroupDm(
  signer: FireWispSigner,
  recipientPubkeys: readonly string[],
  plaintext: string,
  opts?: { replyToId?: string; subject?: string; extraTags?: string[][] },
): Promise<{
  recipientWraps: Array<{ pubkey: string; wrap: Event }>
  selfWrap: Event
  dm: DecryptedDm
}> {
  const now = Math.floor(Date.now() / 1000)
  const sender = signer.pubkey.toLowerCase()
  const recipients = buildGroupDmParticipants(sender, recipientPubkeys)

  const tags: string[][] = recipients.map((pk) => ['p', pk])
  const cleanReplyId = opts?.replyToId?.trim().toLowerCase()
  if (cleanReplyId && isValidHex64(cleanReplyId)) {
    tags.push(['e', cleanReplyId])
  }
  const cleanSubject = opts?.subject?.replace(/\s+/g, ' ').trim().slice(0, 120)
  if (cleanSubject) {
    tags.push(['subject', cleanSubject])
  }
  if (opts?.extraTags) {
    for (const row of opts.extraTags) {
      if (!Array.isArray(row) || row.length === 0 || row[0] === 'p' || row[0] === 'subject') {
        continue
      }
      tags.push([...row])
    }
  }

  const rumor: UnsignedEvent = {
    kind: KIND_DM_RUMOR,
    pubkey: sender,
    created_at: now,
    tags,
    content: plaintext,
  }
  const { rumorId, recipientWraps, selfWrap } = await wrapRumorForRecipients(
    signer,
    recipients,
    rumor,
  )
  const { conversationId, otherParticipants, isGroup } = computeDmConversationId(
    sender,
    recipients,
  )

  return {
    recipientWraps,
    selfWrap,
    dm: {
      id: rumorId,
      wrapId: selfWrap.id,
      senderPubkey: sender,
      recipientPubkey: recipients[0],
      peerPubkey: conversationId,
      participants: otherParticipants,
      ...(isGroup ? { isGroupDm: true } : {}),
      ...(cleanSubject ? { subject: cleanSubject } : {}),
      kind: KIND_DM_RUMOR,
      content: plaintext,
      createdAt: now,
      ...(cleanReplyId && isValidHex64(cleanReplyId) ? { replyToId: cleanReplyId } : {}),
      tags: tags.map((r) => [...r]),
      sealVerified: true,
    },
  }
}

/**
 * Wraps a NIP-17 DM rumor into two kind-1059 gift wraps:
 * one addressed to the recipient, and a self-copy addressed to the sender so sent DMs sync across devices.
 */
export async function createGiftWrappedDm(
  signer: FireWispSigner,
  recipientPubkey: string,
  plaintext: string,
  opts?: { replyToId?: string; subject?: string; extraTags?: string[][] },
): Promise<{ recipientWrap: Event; selfWrap: Event; dm: DecryptedDm }> {
  const { recipientWraps, selfWrap, dm } = await createGiftWrappedGroupDm(
    signer,
    [recipientPubkey],
    plaintext,
    opts,
  )
  return {
    recipientWrap: recipientWraps[0].wrap,
    selfWrap,
    dm,
  }
}

/**
 * Wraps a NIP-17 kind-7 reaction rumor for one or more recipients plus self.
 */
export async function createGiftWrappedGroupDmReaction(
  signer: FireWispSigner,
  recipientPubkeys: readonly string[],
  targetMessageId: string,
  emoji: string,
  opts?: { emojiUrl?: string },
): Promise<{
  recipientWraps: Array<{ pubkey: string; wrap: Event }>
  selfWrap: Event
  reaction: DecryptedDmReaction
}> {
  const cleanTargetId = targetMessageId.trim().toLowerCase()
  if (!isValidHex64(cleanTargetId)) {
    throw new Error('Invalid target message ID for reaction')
  }
  const now = Math.floor(Date.now() / 1000)
  const sender = signer.pubkey.toLowerCase()
  const recipients = buildGroupDmParticipants(sender, recipientPubkeys)
  const cleanEmoji = emoji.trim().slice(0, 64) || '👍'

  const tags: string[][] = [
    ...recipients.map((pk) => ['p', pk]),
    ['e', cleanTargetId],
  ]
  const cleanEmojiUrl = opts?.emojiUrl ? sanitizePublicHttpsUrl(opts.emojiUrl) : null
  if (
    cleanEmojiUrl &&
    cleanEmoji.startsWith(':') &&
    cleanEmoji.endsWith(':') &&
    cleanEmoji.length > 2
  ) {
    tags.push(['emoji', cleanEmoji.slice(1, -1), cleanEmojiUrl])
  }

  const rumor: UnsignedEvent = {
    kind: KIND_DM_REACTION,
    pubkey: sender,
    created_at: now,
    tags,
    content: cleanEmoji,
  }
  const { rumorId, recipientWraps, selfWrap } = await wrapRumorForRecipients(
    signer,
    recipients,
    rumor,
  )
  const { conversationId } = computeDmConversationId(sender, recipients)

  return {
    recipientWraps,
    selfWrap,
    reaction: {
      id: rumorId,
      wrapId: selfWrap.id,
      targetMessageId: cleanTargetId,
      senderPubkey: sender,
      peerPubkey: conversationId,
      emoji: cleanEmoji,
      ...(cleanEmojiUrl ? { emojiUrl: cleanEmojiUrl } : {}),
      createdAt: now,
      sealVerified: true,
    },
  }
}

/**
 * Wraps a NIP-17 kind-7 reaction rumor into two kind-1059 gift wraps (recipient + self).
 */
export async function createGiftWrappedDmReaction(
  signer: FireWispSigner,
  recipientPubkey: string,
  targetMessageId: string,
  emoji: string,
  opts?: { emojiUrl?: string },
): Promise<{ recipientWrap: Event; selfWrap: Event; reaction: DecryptedDmReaction }> {
  const { recipientWraps, selfWrap, reaction } = await createGiftWrappedGroupDmReaction(
    signer,
    [recipientPubkey],
    targetMessageId,
    emoji,
    opts,
  )
  return {
    recipientWrap: recipientWraps[0].wrap,
    selfWrap,
    reaction,
  }
}

/**
 * Wraps a NIP-17 kind-15 AES-GCM encrypted file rumor for one or more recipients plus self.
 */
export async function createGiftWrappedDmFile(
  signer: FireWispSigner,
  recipientPubkeys: readonly string[],
  fileMeta: Nip17EncryptedFileMeta,
  opts?: { replyToId?: string; subject?: string },
): Promise<{
  recipientWraps: Array<{ pubkey: string; wrap: Event }>
  selfWrap: Event
  dm: DecryptedDm
}> {
  const cleanUrl = sanitizePublicHttpsUrl(fileMeta.url)
  if (!cleanUrl) {
    throw new Error('Encrypted file URL must be a valid public HTTPS URL')
  }
  const cleanKeyBytes = decodeKeyOrNonceBytes(fileMeta.decryptionKey)
  const cleanNonceBytes = decodeKeyOrNonceBytes(fileMeta.decryptionNonce)
  if (!cleanKeyBytes || (cleanKeyBytes.length !== 16 && cleanKeyBytes.length !== 32)) {
    throw new Error('Invalid AES-GCM decryption key length')
  }
  if (!cleanNonceBytes || cleanNonceBytes.length < 12 || cleanNonceBytes.length > 16) {
    throw new Error('Invalid AES-GCM decryption nonce length')
  }

  const now = Math.floor(Date.now() / 1000)
  const sender = signer.pubkey.toLowerCase()
  const recipients = buildGroupDmParticipants(sender, recipientPubkeys)

  const tags: string[][] = recipients.map((pk) => ['p', pk])
  const cleanReplyId = opts?.replyToId?.trim().toLowerCase()
  if (cleanReplyId && isValidHex64(cleanReplyId)) {
    tags.push(['e', cleanReplyId])
  }
  const cleanSubject = opts?.subject?.replace(/\s+/g, ' ').trim().slice(0, 120)
  if (cleanSubject) {
    tags.push(['subject', cleanSubject])
  }

  const cleanMime =
    fileMeta.mimeType.split(';')[0].trim().toLowerCase().slice(0, 120) || 'application/octet-stream'
  tags.push(['file-type', cleanMime])
  tags.push(['encryption-algorithm', 'aes-gcm'])
  tags.push(['decryption-key', fileMeta.decryptionKey.trim()])
  tags.push(['decryption-nonce', fileMeta.decryptionNonce.trim()])
  if (fileMeta.encryptedSha256 && isValidHex64(fileMeta.encryptedSha256)) {
    tags.push(['x', fileMeta.encryptedSha256.toLowerCase()])
  }
  if (fileMeta.originalSha256 && isValidHex64(fileMeta.originalSha256)) {
    tags.push(['ox', fileMeta.originalSha256.toLowerCase()])
  }
  if (fileMeta.size !== undefined && Number.isSafeInteger(fileMeta.size) && fileMeta.size > 0) {
    tags.push(['size', String(fileMeta.size)])
  }
  if (fileMeta.dim && /^\d{1,5}x\d{1,5}$/.test(fileMeta.dim)) {
    tags.push(['dim', fileMeta.dim])
  }
  const cleanFileName = sanitizeEncryptedFileName(fileMeta.fileName)
  if (cleanFileName) {
    tags.push(['alt', cleanFileName])
  }

  const normalizedMeta: Nip17EncryptedFileMeta = {
    url: cleanUrl,
    mimeType: cleanMime,
    encryptionAlgorithm: 'aes-gcm',
    decryptionKey: fileMeta.decryptionKey.trim(),
    decryptionNonce: fileMeta.decryptionNonce.trim(),
    ...(fileMeta.encryptedSha256 && isValidHex64(fileMeta.encryptedSha256)
      ? { encryptedSha256: fileMeta.encryptedSha256.toLowerCase() }
      : {}),
    ...(fileMeta.originalSha256 && isValidHex64(fileMeta.originalSha256)
      ? { originalSha256: fileMeta.originalSha256.toLowerCase() }
      : {}),
    ...(fileMeta.size !== undefined && Number.isSafeInteger(fileMeta.size) && fileMeta.size > 0
      ? { size: fileMeta.size }
      : {}),
    ...(fileMeta.dim && /^\d{1,5}x\d{1,5}$/.test(fileMeta.dim) ? { dim: fileMeta.dim } : {}),
    ...(cleanFileName ? { fileName: cleanFileName } : {}),
  }

  const rumor: UnsignedEvent = {
    kind: KIND_DM_FILE,
    pubkey: sender,
    created_at: now,
    tags,
    content: cleanUrl,
  }
  const { rumorId, recipientWraps, selfWrap } = await wrapRumorForRecipients(
    signer,
    recipients,
    rumor,
  )
  const { conversationId, otherParticipants, isGroup } = computeDmConversationId(
    sender,
    recipients,
  )

  return {
    recipientWraps,
    selfWrap,
    dm: {
      id: rumorId,
      wrapId: selfWrap.id,
      senderPubkey: sender,
      recipientPubkey: recipients[0],
      peerPubkey: conversationId,
      participants: otherParticipants,
      ...(isGroup ? { isGroupDm: true } : {}),
      ...(cleanSubject ? { subject: cleanSubject } : {}),
      kind: KIND_DM_FILE,
      encryptedFile: normalizedMeta,
      content: cleanUrl,
      createdAt: now,
      ...(cleanReplyId && isValidHex64(cleanReplyId) ? { replyToId: cleanReplyId } : {}),
      tags: tags.map((r) => [...r]),
      sealVerified: true,
    },
  }
}


/**
 * Wraps a Firemail (`kind: 1301`) RFC 2822 email rumor into NIP-59 gift wraps
 * for the recipient and a self-copy. Automatically switches to AES-256-GCM Blossom MIME when
 * the payload exceeds 30 KB or carries file attachments and `uploadEncryptedBlob` is provided.
 */
export async function createGiftWrappedFiremail(params: {
  signer: FireWispSigner
  recipientPubkey: string
  subject: string
  bodyText: string
  fromAddress?: string
  toAddress?: string
  inReplyTo?: string
  attachments?: readonly FiremailDraftAttachment[]
  uploadEncryptedBlob?: (bytes: Uint8Array, sha256Hex: string) => Promise<string>
}): Promise<{ recipientWrap: Event; selfWrap: Event; mail: FiremailMessage }> {
  const { signer } = params
  const sender = signer.pubkey.toLowerCase()
  const recipient = params.recipientPubkey.trim().toLowerCase()
  if (!isValidHex64(recipient)) {
    throw new Error('Invalid recipient pubkey for Firemail')
  }

  const now = Math.floor(Date.now() / 1000)
  const emailId = generateFiremailUuid()
  const from = params.fromAddress?.trim() || pubkeyToNostrMailAddress(sender)
  const to = params.toAddress?.trim() || pubkeyToNostrMailAddress(recipient)
  const subject = params.subject.trim() || '(no subject)'
  const attachments = params.attachments ?? []

  const mimeText = buildRfc2822Email({
    from,
    to,
    subject,
    bodyText: params.bodyText,
    dateSec: now,
    emailId,
    inReplyTo: params.inReplyTo,
    attachments,
  })
  const mimeBytes = new TextEncoder().encode(mimeText)

  const tags: string[][] = [
    ['p', recipient],
    ['email-id', emailId],
    ['subject', subject],
    ['from', from],
    ['to', to],
    ['date', String(now)],
  ]

  let content = mimeText
  let blossomRef: FiremailMessage['blossomRef']

  if (mimeBytes.byteLength >= FIREMAIL_INLINE_MAX_BYTES) {
    if (!params.uploadEncryptedBlob) {
      throw new Error(
        'Email exceeds 30 KB inline limit — configure a Blossom server to send large emails/attachments.',
      )
    }
    const enc = await encryptFiremailMimeForBlossom(mimeText)
    const uploadedUrl = await params.uploadEncryptedBlob(enc.encryptedBytes, enc.sha256Hex)
    tags.push(
      ['encryption-algorithm', 'aes-gcm'],
      ['decryption-key', enc.decryptionKeyBase64],
      ['decryption-nonce', enc.decryptionNonceBase64],
      ['x', enc.sha256Hex],
      ['size', String(enc.encryptedBytes.byteLength)],
      ['url', uploadedUrl],
    )
    content = ''
    blossomRef = {
      url: uploadedUrl,
      sha256: enc.sha256Hex,
      decryptionKey: enc.decryptionKeyBase64,
      decryptionNonce: enc.decryptionNonceBase64,
      sizeBytes: enc.encryptedBytes.byteLength,
    }
  }

  const rumor: UnsignedEvent = {
    kind: KIND_FIREMAIL_RUMOR,
    pubkey: sender,
    created_at: now,
    tags,
    content,
  }

  const { rumorId, recipientWraps, selfWrap } = await wrapRumorForRecipients(
    signer,
    [recipient],
    rumor,
  )

  return {
    recipientWrap: recipientWraps[0].wrap,
    selfWrap,
    mail: {
      id: rumorId,
      wrapId: selfWrap.id,
      emailId,
      senderPubkey: sender,
      recipientPubkey: recipient,
      from,
      to,
      subject,
      bodyText: params.bodyText,
      ...(params.inReplyTo ? { inReplyTo: params.inReplyTo } : {}),
      createdAt: now,
      attachments: attachments.map((a) => ({
        filename: a.filename,
        mimeType: a.mimeType,
        sizeBytes: a.data.byteLength,
      })),
      ...(blossomRef ? { blossomRef } : {}),
      sealVerified: true,
    },
  }
}
