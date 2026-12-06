import { describe, expect, it } from 'vitest'
import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import { FIREWISP_RELAY } from '../constants'
import {
  buildQuoteNotePayload,
  extractQuoteTagsFromContent,
  isQuoteNotification,
  stripTrailingQuoteUris,
} from '../nostr/quote'

const MY_PK = 'a'.repeat(64)
const OTHER_PK = 'b'.repeat(64)
const THIRD_PK = 'c'.repeat(64)
const TARGET_ID = '1'.repeat(64)
const OTHER_ID = '2'.repeat(64)

function makeEvent(overrides: Partial<Event> = {}): Event {
  return {
    id: OTHER_ID,
    pubkey: OTHER_PK,
    created_at: 1_750_000_000,
    kind: 1,
    tags: [],
    content: '',
    sig: '0'.repeat(128),
    ...overrides,
  }
}

describe('buildQuoteNotePayload', () => {
  it('emits nostr:nevent1, NIP-18 q + p tags, and zero e tags when comment is empty', () => {
    const payload = buildQuoteNotePayload({
      comment: '   ',
      target: { id: TARGET_ID, pubkey: MY_PK },
    })
    expect(payload.content).toBe(payload.nostrUri)
    expect(payload.nostrUri).toMatch(/^nostr:nevent1/)
    expect(payload.extraTags).toEqual([
      ['q', TARGET_ID, FIREWISP_RELAY, MY_PK],
      ['p', MY_PK],
    ])
    expect(payload.extraTags.some((t) => t[0] === 'e')).toBe(false)
  })

  it('places commentary above the quoted nostr:nevent1 URI', () => {
    const payload = buildQuoteNotePayload({
      comment: 'Spot on analysis.',
      target: { id: TARGET_ID, pubkey: MY_PK },
      relayHint: 'wss://relay.damus.io/',
    })
    expect(payload.content).toBe(`Spot on analysis.\n\n${payload.nostrUri}`)
    expect(payload.extraTags).toEqual([
      ['q', TARGET_ID, 'wss://relay.damus.io', MY_PK],
      ['p', MY_PK],
    ])
  })

  it('places quoted nostr:nevent1 URI above commentary when placement is above', () => {
    const payload = buildQuoteNotePayload({
      comment: 'My take below.',
      target: { id: TARGET_ID, pubkey: MY_PK },
      placement: 'above',
    })
    expect(payload.content).toBe(`${payload.nostrUri}\n\nMy take below.`)
    expect(payload.extraTags).toEqual([
      ['q', TARGET_ID, FIREWISP_RELAY, MY_PK],
      ['p', MY_PK],
    ])
  })
})

describe('extractQuoteTagsFromContent', () => {
  it('parses nevent1 and note1 URIs, resolves known author pubkey, deduplicates, and ignores malformed tokens', () => {
    const nevent = nip19.neventEncode({
      id: TARGET_ID,
      author: MY_PK,
      relays: ['wss://nos.lol'],
    })
    const note = nip19.noteEncode(OTHER_ID)
    const knownEvents: Record<string, Event> = {
      [OTHER_ID]: makeEvent({ id: OTHER_ID, pubkey: THIRD_PK }),
    }
    const content = [
      `Check nostr:${nevent}`,
      `and again nostr:${nevent}`,
      `plus ${note}`,
      `ignore https://njump.me/${note}`,
      'and bad nostr:nevent1invalidtokenhere',
    ].join(' ')

    const refs = extractQuoteTagsFromContent(content, knownEvents)
    expect(refs).toHaveLength(2)
    expect(refs[0]).toEqual({
      eventId: TARGET_ID,
      qTag: ['q', TARGET_ID, 'wss://nos.lol', MY_PK],
      authorPubkey: MY_PK,
    })
    expect(refs[1]).toEqual({
      eventId: OTHER_ID,
      qTag: ['q', OTHER_ID, FIREWISP_RELAY, THIRD_PK],
      authorPubkey: THIRD_PK,
    })
  })
})

describe('isQuoteNotification', () => {
  it('detects q tag with 4th-element author matching myPubkey', () => {
    const ev = makeEvent({
      pubkey: OTHER_PK,
      tags: [
        ['q', TARGET_ID, FIREWISP_RELAY, MY_PK],
        ['p', MY_PK],
      ],
      content: 'Great thread nostr:nevent1...',
    })
    expect(isQuoteNotification(ev, MY_PK)).toEqual({
      isQuote: true,
      quotedEventId: TARGET_ID,
    })
  })

  it('detects q tag matching knownEvents[id].pubkey when 4th element is omitted', () => {
    const ev = makeEvent({
      pubkey: OTHER_PK,
      tags: [
        ['q', TARGET_ID, FIREWISP_RELAY],
        ['p', MY_PK],
      ],
    })
    const known = { [TARGET_ID]: makeEvent({ id: TARGET_ID, pubkey: MY_PK }) }
    expect(isQuoteNotification(ev, MY_PK, known)).toEqual({
      isQuote: true,
      quotedEventId: TARGET_ID,
    })
  })

  it('detects q tag without 4th element or cached target when p tag matches and no reply e tag exists', () => {
    const ev = makeEvent({
      pubkey: OTHER_PK,
      tags: [
        ['q', TARGET_ID, FIREWISP_RELAY],
        ['p', MY_PK],
      ],
    })
    expect(isQuoteNotification(ev, MY_PK)).toEqual({
      isQuote: true,
      quotedEventId: TARGET_ID,
    })
  })

  it('detects addressable 30311:<myPubkey>:<dTag> q-tag quotes', () => {
    const ev = makeEvent({
      pubkey: OTHER_PK,
      tags: [
        ['q', `30311:${MY_PK}:live-show`, FIREWISP_RELAY],
        ['p', MY_PK],
      ],
    })
    expect(isQuoteNotification(ev, MY_PK)).toEqual({ isQuote: true })
  })

  it('rejects normal replies (e tag) and mentions on another user quote', () => {
    const normalReply = makeEvent({
      pubkey: OTHER_PK,
      tags: [
        ['e', TARGET_ID, FIREWISP_RELAY, 'reply'],
        ['p', MY_PK],
      ],
    })
    expect(isQuoteNotification(normalReply, MY_PK)).toEqual({ isQuote: false })

    const quoteSomeoneElseMentioningMe = makeEvent({
      pubkey: OTHER_PK,
      tags: [
        ['q', TARGET_ID, FIREWISP_RELAY, THIRD_PK],
        ['p', THIRD_PK],
        ['p', MY_PK],
      ],
    })
    expect(isQuoteNotification(quoteSomeoneElseMentioningMe, MY_PK)).toEqual({
      isQuote: false,
    })
  })

  it('rejects self-quotes', () => {
    const selfQuote = makeEvent({
      pubkey: MY_PK,
      tags: [
        ['q', TARGET_ID, FIREWISP_RELAY, MY_PK],
        ['p', MY_PK],
      ],
    })
    expect(isQuoteNotification(selfQuote, MY_PK)).toEqual({ isQuote: false })
  })
})

describe('stripTrailingQuoteUris', () => {
  it('strips standalone nostr:nevent1 / note1 URIs while preserving commentary', () => {
    const nevent = nip19.neventEncode({ id: TARGET_ID, author: MY_PK })
    expect(stripTrailingQuoteUris(`Interesting take\n\nnostr:${nevent}`)).toBe(
      'Interesting take',
    )
  })

  it('falls back to original trimmed content when no commentary text remains', () => {
    const nevent = nip19.neventEncode({ id: TARGET_ID, author: MY_PK })
    expect(stripTrailingQuoteUris(`nostr:${nevent}`)).toBe(`nostr:${nevent}`)
  })
})
