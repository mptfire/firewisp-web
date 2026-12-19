import { verifyEvent, type Event } from 'nostr-tools/pure'
import { nostrPool, type FireWispPool } from './pool'
import { parseNwcUri } from './nip57'
import type { FireWispSigner } from './signer'
import { sanitizePublicRelayUrl } from '../sanitize'

export const KIND_NIP78_APP_DATA = 30078
export const NWC_BACKUP_D_TAG = 'nwc-wallet-backup'

export interface RestoredNwcBackup {
  uri: string
  createdAt: number
  clientTag: string | null
}

/**
 * Builds and signs a cross-platform NIP-78 (kind 30078, d=nwc-wallet-backup) event
 * containing the NWC URI encrypted with NIP-44 to the user's own public key.
 * Compatible with Fire Wisp Android, Amethyst, zap.cooking, and Sidecar.
 */
export async function createNwcBackupEvent(
  signer: Pick<FireWispSigner, 'pubkey' | 'canSign' | 'canEncrypt' | 'signEvent' | 'nip44Encrypt'>,
  nwcUri: string,
): Promise<Event> {
  const trimmed = nwcUri.trim()
  if (!parseNwcUri(trimmed)) {
    throw new Error('Enter a valid nostr+walletconnect:// URI before backing up')
  }
  if (!signer.canSign || !signer.canEncrypt) {
    throw new Error('Your sign-in method does not support NIP-44 encryption')
  }
  const encrypted = await signer.nip44Encrypt(signer.pubkey, trimmed)
  // Audit run-2 batch F (lb10.backup-relay-metadata-signal): the plaintext `client` tag is omitted
  // (it advertised "Fire Wisp" + wallet usage to every public relay); the d-tag is required for the
  // fetch filter and `encryption` documents the cipher. The content itself is NIP-44 to self.
  return signer.signEvent({
    kind: KIND_NIP78_APP_DATA,
    created_at: Math.floor(Date.now() / 1000),
    tags: [
      ['d', NWC_BACKUP_D_TAG],
      ['encryption', 'nip44'],
    ],
    content: encrypted,
  })
}

/**
 * Verifies and decrypts a NIP-78 NWC wallet backup event fail-closed.
 * Returns null if signature, author, d-tag, decryption, or NWC URI parsing fails.
 */
export async function decryptNwcBackupEvent(
  signer: Pick<FireWispSigner, 'pubkey' | 'canEncrypt' | 'nip44Decrypt'>,
  event: Event,
): Promise<string | null> {
  if (!signer.canEncrypt) return null
  if (event.kind !== KIND_NIP78_APP_DATA) return null
  if (event.pubkey.toLowerCase() !== signer.pubkey.toLowerCase()) return null
  const dTag = event.tags.find((t) => t[0] === 'd')?.[1]
  if (dTag !== NWC_BACKUP_D_TAG) return null
  if (!event.content || !event.content.trim()) return null
  if (!verifyEvent({
    id: event.id,
    pubkey: event.pubkey,
    created_at: event.created_at,
    kind: event.kind,
    tags: event.tags,
    content: event.content,
    sig: event.sig,
  })) {
    return null
  }

  try {
    const decrypted = (await signer.nip44Decrypt(event.pubkey, event.content)).trim()
    return parseNwcUri(decrypted) ? decrypted : null
  } catch {
    return null
  }
}

export async function publishNwcBackup(
  signer: Pick<FireWispSigner, 'pubkey' | 'canSign' | 'canEncrypt' | 'signEvent' | 'nip44Encrypt'>,
  nwcUri: string,
  relays: readonly string[],
  pool: FireWispPool = nostrPool,
): Promise<{ okCount: number; totalRelays: number; event: Event }> {
  const targets = [
    ...new Set(
      relays
        .map((r) => sanitizePublicRelayUrl(r))
        .filter((r): r is string => Boolean(r)),
    ),
  ].slice(0, 10)
  if (targets.length === 0) {
    throw new Error('No public wss:// write relays configured for backup')
  }
  const event = await createNwcBackupEvent(signer, nwcUri)
  const results = await pool.publish(targets, event)
  const okCount = results.filter((r) => r.ok).length
  if (okCount === 0) {
    throw new Error('Relays did not confirm encrypted NWC backup')
  }
  return { okCount, totalRelays: targets.length, event }
}

export async function fetchNwcBackup(
  signer: Pick<FireWispSigner, 'pubkey' | 'canEncrypt' | 'nip44Decrypt'>,
  relays: readonly string[],
  pool: FireWispPool = nostrPool,
): Promise<RestoredNwcBackup | null> {
  if (!signer.canEncrypt) {
    throw new Error('Your sign-in method does not support NIP-44 decryption')
  }
  const targets = [
    ...new Set(
      relays
        .map((r) => sanitizePublicRelayUrl(r))
        .filter((r): r is string => Boolean(r)),
    ),
  ].slice(0, 10)
  if (targets.length === 0) {
    throw new Error('No public wss:// read relays configured')
  }
  const events = await pool.query(
    targets,
    {
      kinds: [KIND_NIP78_APP_DATA],
      authors: [signer.pubkey.toLowerCase()],
      '#d': [NWC_BACKUP_D_TAG],
      limit: 5,
    },
    4500,
  )
  const sorted = [...events].sort((a, b) => b.created_at - a.created_at || a.id.localeCompare(b.id))
  for (const ev of sorted) {
    const uri = await decryptNwcBackupEvent(signer, ev)
    if (uri) {
      const clientTag = ev.tags.find((t) => t[0] === 'client' && t[1])?.[1]?.trim() || null
      return { uri, createdAt: ev.created_at, clientTag }
    }
  }
  return null
}
