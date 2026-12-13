import {
  finalizeEvent,
  generateSecretKey,
  getEventHash,
  verifyEvent,
  type Event,
  type UnsignedEvent,
} from 'nostr-tools/pure'
import * as nip44 from 'nostr-tools/nip44'
import { isValidHex64 } from '../sanitize'
import type { FireWispSigner } from './signer'

export const KIND_DM_RUMOR = 14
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
  sealVerified: true
}

function randomPastTimestamp(): number {
  const now = Math.floor(Date.now() / 1000)
  // Cryptographically random jitter up to 1 day in the past per NIP-59 metadata protection
  // while keeping interop with clients (e.g. Amethyst) whose kind-1059 since filters stay tight.
  const buf = new Uint32Array(1)
  crypto.getRandomValues(buf)
  const jitter = buf[0] % 86400
  return now - jitter
}

/**
 * Unwraps a NIP-59/NIP-17 gift wrap (kind 1059) with STRICT seal authentication:
 * 1. Verifies gift-wrap signature.
 * 2. Decrypts seal (kind 13) and verifies seal signature & kind === 13.
 * 3. Decrypts rumor (kind 14) and REQUIRES `rumor.pubkey === seal.pubkey` (prevents author spoofing,
 *    matching Fire Wisp Android #675).
 */
export async function unwrapGiftWrap(
  wrap: Event,
  signer: FireWispSigner,
): Promise<DecryptedDm | null> {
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

  if (rumor.kind !== KIND_DM_RUMOR) return null

  // Reject rumors carrying a non-empty signature
  if (rumor.sig !== undefined && (typeof rumor.sig !== 'string' || rumor.sig.length > 0)) {
    return null
  }

  // CRITICAL: Bind rumor author strictly to the authenticated seal signer.
  if (
    !rumor.pubkey ||
    rumor.pubkey.toLowerCase() !== seal.pubkey.toLowerCase()
  ) {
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

  const pTag = rumor.tags?.find((t) => t[0] === 'p' && t[1])?.[1]?.toLowerCase()
  if (!pTag || !isValidHex64(pTag)) return null

  const myPubkey = signer.pubkey.toLowerCase()
  const sender = seal.pubkey.toLowerCase()
  if (
    sender !== myPubkey &&
    !rumor.tags?.some((t) => t[0] === 'p' && t[1]?.toLowerCase() === myPubkey)
  ) {
    return null
  }
  const peerPubkey = sender === myPubkey ? pTag : sender

  return {
    id: computedId,
    wrapId: wrap.id,
    senderPubkey: sender,
    recipientPubkey: pTag,
    peerPubkey,
    content: rumor.content || '',
    createdAt: rumor.created_at,
    sealVerified: true,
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
): Promise<{ recipientWrap: Event; selfWrap: Event; dm: DecryptedDm }> {
  const now = Math.floor(Date.now() / 1000)
  const sender = signer.pubkey.toLowerCase()
  const recipient = recipientPubkey.toLowerCase()

  const rumor: UnsignedEvent = {
    kind: KIND_DM_RUMOR,
    pubkey: sender,
    created_at: now,
    tags: [['p', recipient]],
    content: plaintext,
  }
  const rumorId = getEventHash(rumor)
  const rumorWithId = { ...rumor, id: rumorId }
  const rumorStr = JSON.stringify(rumorWithId)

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
      sealVerified: true,
    },
  }
}
