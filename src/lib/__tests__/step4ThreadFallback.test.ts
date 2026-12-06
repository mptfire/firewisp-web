import { describe, expect, it } from 'vitest'
import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import {
  collectThreadFallbackRelays,
  extractEventTagHints,
  extractNeventHintsFromBech32,
  getBroadSweepRelays,
  parseThreadRouteParam,
} from '../nostr/threadFallback'
import type { CachedRelayList } from '../nostr/relayHealth'

const PK_ALICE = 'a'.repeat(64)
const PK_BOB = 'b'.repeat(64)
const PK_CAROL = 'c'.repeat(64)
const EVT_ROOT = '1'.repeat(64)
const EVT_REPLY = '2'.repeat(64)

function makeEvent(overrides: Partial<Event>): Event {
  return {
    id: overrides.id ?? EVT_REPLY,
    pubkey: overrides.pubkey ?? PK_BOB,
    created_at: overrides.created_at ?? 1_700_000_000,
    kind: overrides.kind ?? 1,
    tags: overrides.tags ?? [],
    content: overrides.content ?? '',
    sig: overrides.sig ?? 'f'.repeat(128),
  }
}

describe('Step 4: Thread Missing-Note Outbox Fallback & Relay Sweep', () => {
  it('parses raw hex64, note1, nevent1, and nostr:nevent1 route params', () => {
    expect(parseThreadRouteParam(EVT_ROOT)).toEqual({
      eventId: EVT_ROOT,
      neventRelays: [],
      neventAuthor: null,
    })

    const noteEncoded = nip19.noteEncode(EVT_ROOT)
    expect(parseThreadRouteParam(noteEncoded)).toEqual({
      eventId: EVT_ROOT,
      neventRelays: [],
      neventAuthor: null,
    })

    const neventEncoded = nip19.neventEncode({
      id: EVT_ROOT,
      relays: ['wss://relay.damus.io', 'wss://nos.lol'],
      author: PK_ALICE,
    })
    expect(parseThreadRouteParam(`nostr:${neventEncoded}`)).toEqual({
      eventId: EVT_ROOT,
      neventRelays: ['wss://relay.damus.io', 'wss://nos.lol'],
      neventAuthor: PK_ALICE,
    })

    expect(extractNeventHintsFromBech32(neventEncoded)).toEqual({
      relays: ['wss://relay.damus.io', 'wss://nos.lol'],
      author: PK_ALICE,
    })
  })

  it('skips automatic third-party fallback completely when strictRelayOnly is true', () => {
    const neventEncoded = nip19.neventEncode({
      id: EVT_ROOT,
      relays: ['wss://relay.nostr.band'],
      author: PK_ALICE,
    })
    const reply = makeEvent({
      tags: [
        ['e', EVT_ROOT, 'wss://relay.snort.social', 'root', PK_ALICE],
        ['p', PK_ALICE],
      ],
      content: `See nostr:${neventEncoded}`,
    })
    const relayLists: Record<string, CachedRelayList> = {
      [PK_ALICE]: {
        pubkey: PK_ALICE,
        read: ['wss://relay.damus.io'],
        write: ['wss://nostr.wine'],
        created_at: 100,
        fetchedAt: Date.now(),
      },
    }

    const plan = collectThreadFallbackRelays({
      targetIds: [EVT_ROOT],
      alreadyQueriedRelays: ['wss://relay.firewisp.de'],
      strictRelayOnly: true,
      neventRelays: ['wss://relay.nostr.band'],
      neventAuthor: PK_ALICE,
      navHintRelays: ['wss://nos.lol'],
      navHintAuthors: [PK_ALICE],
      sourceEvents: [reply],
      relayLists,
    })

    expect(plan.relays).toEqual([])
    expect(plan.missingRelayListAuthors).toEqual([])
  })

  it('sanitizes outbox hints (blocks ws://, localhost, private IPs, purplepag.es), dedupes already queried, and caps at 3', () => {
    const reply = makeEvent({
      tags: [
        ['e', EVT_ROOT, 'http://127.0.0.1:7777', 'root', PK_ALICE],
        ['e', EVT_ROOT, 'wss://localhost:8080', 'mention'],
        ['e', EVT_ROOT, 'wss://192.168.1.50', 'mention'],
        ['e', EVT_ROOT, 'wss://10.0.0.12', 'mention'],
        ['e', EVT_ROOT, 'wss://[::1]', 'mention'],
        ['e', EVT_ROOT, 'wss://my-relay.local', 'mention'],
        ['e', EVT_ROOT, 'wss://purplepag.es', 'mention'],
        ['e', EVT_ROOT, 'wss://user:pass@relay.damus.io', 'mention'],
        ['e', EVT_ROOT, 'wss://relay.snort.social?token=1', 'mention'],
        ['e', EVT_ROOT, 'wss://nos.lol/', 'reply'],
        ['p', PK_CAROL],
      ],
    })

    const relayLists: Record<string, CachedRelayList> = {
      [PK_ALICE]: {
        pubkey: PK_ALICE,
        read: [],
        write: ['wss://nostr.wine', 'wss://offchain.pub'],
        created_at: 100,
        fetchedAt: Date.now(),
      },
      [PK_CAROL]: {
        pubkey: PK_CAROL,
        read: [],
        write: ['wss://relay.nostr.band', 'wss://nostr.mom'],
        created_at: 100,
        fetchedAt: Date.now(),
      },
    }

    const plan = collectThreadFallbackRelays({
      targetIds: [EVT_ROOT],
      alreadyQueriedRelays: ['wss://relay.damus.io', 'wss://relay.firewisp.de'],
      strictRelayOnly: false,
      neventRelays: ['wss://relay.damus.io', 'wss://relay.primal.net'],
      neventAuthor: PK_ALICE,
      sourceEvents: [reply],
      relayLists,
      getHealthWeight: () => 1,
    })

    expect(plan.relays).toEqual([
      'wss://relay.primal.net',
      'wss://nos.lol',
      'wss://nostr.wine',
    ])
    expect(plan.relays).toHaveLength(3)
    expect(plan.missingRelayListAuthors).toEqual([])
  })

  it('reports hinted authors missing NIP-65 write relays when fewer than 3 relays were collected', () => {
    const reply = makeEvent({
      tags: [
        ['e', EVT_ROOT, '', 'root', PK_ALICE],
        ['p', PK_CAROL],
      ],
    })

    const plan = collectThreadFallbackRelays({
      targetIds: [EVT_ROOT],
      alreadyQueriedRelays: ['wss://relay.firewisp.de'],
      strictRelayOnly: false,
      sourceEvents: [reply],
      relayLists: {},
      getHealthWeight: () => 1,
    })

    expect(plan.relays).toEqual([])
    expect(plan.missingRelayListAuthors).toEqual([PK_ALICE, PK_CAROL, PK_BOB])
  })

  it('extracts inline nevent hints and builds sanitized broad sweep relays excluding already queried ones', () => {
    const neventEncoded = nip19.neventEncode({
      id: EVT_ROOT,
      relays: ['wss://relay.nostr.band'],
      author: PK_ALICE,
    })
    const note = makeEvent({
      pubkey: PK_BOB,
      content: `Quote nostr:${neventEncoded}`,
    })
    const hints = extractEventTagHints([EVT_ROOT], [note])
    expect(hints.hintRelays).toEqual(['wss://relay.nostr.band'])
    expect(hints.hintAuthors).toEqual([PK_ALICE, PK_BOB])

    const sweep = getBroadSweepRelays(['wss://relay.damus.io', 'wss://nos.lol'])
    expect(sweep).not.toContain('wss://relay.damus.io')
    expect(sweep).not.toContain('wss://nos.lol')
    expect(sweep.every((u) => u.startsWith('wss://'))).toBe(true)
    expect(sweep.length).toBeGreaterThan(0)
    expect(sweep.length).toBeLessThanOrEqual(6)
  })
})
