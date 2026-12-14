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
import type { FireWispSigner } from './signer'

export const KIND_DM_RUMOR = 14
export const KIND_DM_REACTION = 7
export const KIND_SEAL = 13
export const KIND_GIFT_WRAP = 1059
export const KIND_DM_RELAYS = 10050

export interface DecryptedDm {
  id: string
  wrapId: string
  senderPubkey: string
  recipientPubkey: string
  peerPubkey: string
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

function randomPastTimestamp(): number {
  const now = Math.floor(Date.now() / 1000)
  // Cryptographically random jitter up to 1 day in the past per NIP-59 metadata protection
  // while keeping interop with clients (e.g. Amethyst) whose kind-1059 since filters stay tight.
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

async function wrapRumorForPair(
  signer: FireWispSigner,
  recipientPubkey: string,
  rumor: UnsignedEvent,
): Promise<{ rumorId: string; recipientWrap: Event; selfWrap: Event }> {
  const sender = signer.pubkey.toLowerCase()
  const recipient = recipientPubkey.toLowerCase()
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

  const recipientWrap = await makeWrapFor(recipient)
  const selfWrap = await makeWrapFor(sender)
  return { rumorId, recipientWrap, selfWrap }
}

/**
 * Unwraps a NIP-59/NIP-17 gift wrap (kind 1059) into either a kind-14 DM rumor or a kind-7 reaction
 * with STRICT seal authentication:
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

  if (rumor.kind !== KIND_DM_RUMOR && rumor.kind !== KIND_DM_REACTION) return null

  // Reject rumors carrying a non-empty signature
  if (rumor.sig !== undefined && (typeof rumor.sig !== 'string' || rumor.sig.length > 0)) {
    return null
  }

  // CRITICAL: Bind rumor author strictly to the authenticated seal signer.
  if (!rumor.pubkey || rumor.pubkey.toLowerCase() !== seal.pubkey.toLowerCase()) {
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

  const pTag = extractFirstValidHexTag(rumor.tags, 'p')
  if (!pTag) return null

  const myPubkey = signer.pubkey.toLowerCase()
  const sender = seal.pubkey.toLowerCase()
  if (
    sender !== myPubkey &&
    !rumor.tags?.some((t) => t[0] === 'p' && t[1]?.toLowerCase() === myPubkey)
  ) {
    return null
  }
  const peerPubkey = sender === myPubkey ? pTag : sender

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
        peerPubkey,
        emoji,
        ...(emojiUrl ? { emojiUrl } : {}),
        createdAt: rumor.created_at,
        sealVerified: true,
      },
    }
  }

  const replyToId = extractFirstValidHexTag(rumor.tags, 'e')
  const clonedTags = Array.isArray(rumor.tags)
    ? rumor.tags.map((row) => (Array.isArray(row) ? [...row] : []))
    : undefined

  return {
    type: 'dm',
    dm: {
      id: computedId,
      wrapId: wrap.id,
      senderPubkey: sender,
      recipientPubkey: pTag,
      peerPubkey,
      content: rumor.content || '',
      createdAt: rumor.created_at,
      ...(replyToId ? { replyToId } : {}),
      ...(clonedTags ? { tags: clonedTags } : {}),
      sealVerified: true,
    },
  }
}

/**
 * Unwraps a NIP-59/NIP-17 gift wrap (kind 1059) into a decrypted kind-14 DM rumor.
 */
export async function unwrapGiftWrap(
  wrap: Event,
  signer: FireWispSigner,
): Promise<DecryptedDm | null> {
  const payload = await unwrapGiftWrapPayload(wrap, signer)
  return payload?.type === 'dm' ? payload.dm : null
}

/**
 * Wraps a NIP-17 DM rumor into two kind-1059 gift wraps:
 * one addressed to the recipient, and a self-copy addressed to the sender so sent DMs sync across devices.
 */
export async function createGiftWrappedDm(
  signer: FireWispSigner,
  recipientPubkey: string,
  plaintext: string,
  opts?: { replyToId?: string; extraTags?: string[][] },
): Promise<{ recipientWrap: Event; selfWrap: Event; dm: DecryptedDm }> {
  const now = Math.floor(Date.now() / 1000)
  const sender = signer.pubkey.toLowerCase()
  const recipient = recipientPubkey.toLowerCase()

  const tags: string[][] = [['p', recipient]]
  const cleanReplyId = opts?.replyToId?.trim().toLowerCase()
  if (cleanReplyId && isValidHex64(cleanReplyId)) {
    tags.push(['e', cleanReplyId])
  }
  if (opts?.extraTags) {
    for (const row of opts.extraTags) {
      if (!Array.isArray(row) || row.length === 0 || row[0] === 'p') continue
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
  const { rumorId, recipientWrap, selfWrap } = await wrapRumorForPair(signer, recipient, rumor)

  return {
    recipientWrap,
    selfWrap,
    dm: {
      id: rumorId,
      wrapId: selfWrap.id,
      senderPubkey: sender,
      recipientPubkey: recipient,
      peerPubkey: recipient,
      content: plaintext,
      createdAt: now,
      ...(cleanReplyId && isValidHex64(cleanReplyId) ? { replyToId: cleanReplyId } : {}),
      tags: tags.map((r) => [...r]),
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
  const cleanTargetId = targetMessageId.trim().toLowerCase()
  if (!isValidHex64(cleanTargetId)) {
    throw new Error('Invalid target message ID for reaction')
  }
  const now = Math.floor(Date.now() / 1000)
  const sender = signer.pubkey.toLowerCase()
  const recipient = recipientPubkey.toLowerCase()
  const cleanEmoji = emoji.trim().slice(0, 64) || '👍'

  const tags: string[][] = [
    ['p', recipient],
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
  const { rumorId, recipientWrap, selfWrap } = await wrapRumorForPair(signer, recipient, rumor)

  return {
    recipientWrap,
    selfWrap,
    reaction: {
      id: rumorId,
      wrapId: selfWrap.id,
      targetMessageId: cleanTargetId,
      senderPubkey: sender,
      peerPubkey: recipient,
      emoji: cleanEmoji,
      ...(cleanEmojiUrl ? { emojiUrl: cleanEmojiUrl } : {}),
      createdAt: now,
      sealVerified: true,
    },
  }
}
