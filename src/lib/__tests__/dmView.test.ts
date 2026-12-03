import * as nip19 from 'nostr-tools/nip19'
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure'
import { describe, expect, it } from 'vitest'
import type { DecryptedDm } from '../nostr/nip17'
import {
  extractDmRelayUrls,
  groupDmConversations,
  parseDmPeerInput,
} from '../nostr/dmView'

function makeDm(overrides: Partial<DecryptedDm> & { id: string; peerPubkey: string; createdAt: number }): DecryptedDm {
  return {
    wrapId: `wrap-${overrides.id}`,
    senderPubkey: overrides.peerPubkey.toLowerCase(),
    recipientPubkey: '0'.repeat(64),
    content: `msg-${overrides.id}`,
    sealVerified: true,
    ...overrides,
  }
}

describe('groupDmConversations', () => {
  const peerA = 'a'.repeat(64)
  const peerB = 'b'.repeat(64)
  const peerMuted = 'c'.repeat(64)

  it('groups by lowercase peerPubkey, sorts threads newest-first and messages chronologically', () => {
    const dms: DecryptedDm[] = [
      makeDm({ id: 'm3', peerPubkey: peerA.toUpperCase(), createdAt: 300 }),
      makeDm({ id: 'm1', peerPubkey: peerA, createdAt: 100 }),
      makeDm({ id: 'm2', peerPubkey: peerA, createdAt: 200 }),
      makeDm({ id: 'b1', peerPubkey: peerB, createdAt: 250 }),
    ]

    const convs = groupDmConversations(dms, new Set())
    expect(convs).toHaveLength(2)
    expect(convs[0].peerPubkey).toBe(peerA)
    expect(convs[0].latestAt).toBe(300)
    expect(convs[0].lastMessage.id).toBe('m3')
    expect(convs[0].messages.map((m) => m.id)).toEqual(['m1', 'm2', 'm3'])

    expect(convs[1].peerPubkey).toBe(peerB)
    expect(convs[1].latestAt).toBe(250)
  })

  it('filters out muted peers case-insensitively', () => {
    const dms: DecryptedDm[] = [
      makeDm({ id: 'a1', peerPubkey: peerA, createdAt: 100 }),
      makeDm({ id: 'c1', peerPubkey: peerMuted, createdAt: 500 }),
    ]

    const convs = groupDmConversations(dms, new Set([peerMuted.toUpperCase()]))
    expect(convs).toHaveLength(1)
    expect(convs[0].peerPubkey).toBe(peerA)
  })
})

describe('parseDmPeerInput', () => {
  const hex = 'f'.repeat(64)

  it('decodes npub, nostr:npub, nprofile, and 64-char hex', () => {
    const npub = nip19.npubEncode(hex)
    const nprofile = nip19.nprofileEncode({ pubkey: hex, relays: ['wss://relay.firewisp.de'] })

    expect(parseDmPeerInput(npub)).toBe(hex)
    expect(parseDmPeerInput(`nostr:${npub}`)).toBe(hex)
    expect(parseDmPeerInput(`NOSTR:${nprofile}`)).toBe(hex)
    expect(parseDmPeerInput(hex.toUpperCase())).toBe(hex)
  })

  it('rejects invalid inputs and non-profile bech32 types', () => {
    const note = nip19.noteEncode('e'.repeat(64))
    expect(parseDmPeerInput('')).toBeNull()
    expect(parseDmPeerInput('not-a-pubkey')).toBeNull()
    expect(parseDmPeerInput('abcd')).toBeNull()
    expect(parseDmPeerInput(note)).toBeNull()
  })
})

describe('extractDmRelayUrls', () => {
  it('picks the latest verified kind-10050 event and strips unsafe/local relay URLs', () => {
    const sk = generateSecretKey()

    const older = finalizeEvent(
      {
        kind: 10050,
        created_at: 1000,
        tags: [['relay', 'wss://old.relay.example']],
        content: '',
      },
      sk,
    )

    const newer = finalizeEvent(
      {
        kind: 10050,
        created_at: 2000,
        tags: [
          ['relay', 'ws://127.0.0.1:4869'],
          ['relay', 'ws://insecure.example.com'],
          ['relay', 'wss://192.168.1.10'],
          ['relay', 'wss://auth.nostr1.com/'],
          ['r', 'wss://relay.firewisp.de'],
          ['relay', 'wss://auth.nostr1.com'],
        ],
        content: '',
      },
      sk,
    )

    const tampered = { ...newer, created_at: 9999 }

    expect(extractDmRelayUrls([older, tampered, newer])).toEqual([
      'wss://auth.nostr1.com',
      'wss://relay.firewisp.de',
    ])
  })
})
