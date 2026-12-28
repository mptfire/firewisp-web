import { describe, expect, it } from 'vitest'
import type { Event } from 'nostr-tools/pure'
import {
  describeAddressableSource,
  extractReplyRefs,
  parseAddressableCoord,
} from '../nostr/content'
import { classifyNotification } from '../nostr/notificationClassifier'
import { notificationLinkTarget } from '../nostr/notificationLink'

const ME = '1'.repeat(64)
const ALICE = '2'.repeat(64)
const APP_PUBLISHER = '4'.repeat(64)
const ROOT_NOTE_ID = 'a'.repeat(64)
const FORUM_TOPIC_ID = 'b'.repeat(64)
const STREAM_COORD = `30311:${ALICE}:friday-stream`
const APP_COORD = `32267:${APP_PUBLISHER}:de.rtard.wisp`
const ARTICLE_COORD = `30023:${ME}:sovereign-nostr-guide`

function makeEv(overrides: Partial<Event> & Pick<Event, 'id' | 'kind'>): Event {
  return {
    pubkey: ALICE,
    created_at: 1_798_478_422,
    tags: [],
    content: '',
    sig: '0'.repeat(128),
    ...overrides,
  }
}

describe('Notification -> Link -> Thread Round-Trip Matrix (all subscribed kinds)', () => {
  it('resolves NIP-22 kind:1111 Zapstore app reviews (A/K=32267, no e-tags) to source context', () => {
    const review = makeEv({
      id: 'c'.repeat(64),
      kind: 1111,
      tags: [
        ['A', APP_COORD],
        ['K', '32267'],
        ['P', ME],
        ['a', APP_COORD],
        ['k', '32267'],
        ['p', ME],
        ['i', 'de.rtard.wisp'],
        ['v', '1.3.18'],
      ],
      content: 'Great improvement of the UI',
    })

    const cls = classifyNotification(review, { ownPubkey: ME, events: {} })
    const link = notificationLinkTarget(review, cls, {}, ALICE)
    expect(link).toBe(`/e/${review.id}`)

    const refs = extractReplyRefs(review)
    expect(refs.rootAddress).toBe(APP_COORD)
    expect(refs.rootKind).toBe(32267)
    expect(refs.externalId).toBe('de.rtard.wisp')
    expect(refs.version).toBe('1.3.18')

    const ctx = describeAddressableSource(refs)
    expect(ctx).toEqual({
      kind: 32267,
      kindLabel: 'Zapstore App Review',
      title: 'de.rtard.wisp',
      subtitle: undefined,
      version: '1.3.18',
      authorPubkey: APP_PUBLISHER,
      externalUrl: 'https://zapstore.dev/apps/de.rtard.wisp',
      externalUrlLabel: 'Open on Zapstore',
    })
  })

  it('resolves NIP-22 kind:1111 uppercase E/e replies (e.g. forum kind:11 / gallery kind:20)', () => {
    const comment = makeEv({
      id: 'd'.repeat(64),
      kind: 1111,
      tags: [
        ['E', FORUM_TOPIC_ID],
        ['K', '11'],
        ['P', ME],
        ['e', FORUM_TOPIC_ID],
        ['k', '11'],
        ['p', ME],
      ],
      content: 'Nice forum topic!',
    })

    const refs = extractReplyRefs(comment)
    expect(refs.rootId).toBe(FORUM_TOPIC_ID)
    expect(refs.replyId).toBe(FORUM_TOPIC_ID)
    expect(refs.rootKind).toBe(11)

    const cls = classifyNotification(comment, { ownPubkey: ME, events: {} })
    expect(notificationLinkTarget(comment, cls, {}, ALICE)).toBe(`/e/${comment.id}`)
  })

  it('resolves NIP-22 kind:1111 comments on NIP-23 articles (30023) and NIP-53 live streams (30311)', () => {
    const articleComment = makeEv({
      id: 'e'.repeat(64),
      kind: 1111,
      tags: [
        ['A', ARTICLE_COORD],
        ['K', '30023'],
        ['p', ME],
      ],
      content: 'Loved this writeup',
    })
    const articleRoot = makeEv({
      id: 'f'.repeat(64),
      kind: 30023,
      pubkey: ME,
      tags: [
        ['d', 'sovereign-nostr-guide'],
        ['title', 'Sovereign Nostr Guide'],
        ['summary', 'Self-hosting relays and Blossom'],
      ],
    })
    const artCtx = describeAddressableSource(extractReplyRefs(articleComment), articleRoot)
    expect(artCtx?.kindLabel).toBe('Long-Form Article')
    expect(artCtx?.title).toBe('Sovereign Nostr Guide')
    expect(artCtx?.subtitle).toBe('Self-hosting relays and Blossom')

    const streamComment = makeEv({
      id: '9'.repeat(64),
      kind: 1111,
      tags: [
        ['A', STREAM_COORD],
        ['K', '30311'],
        ['p', ME],
      ],
      content: 'Great stream!',
    })
    const streamCtx = describeAddressableSource(extractReplyRefs(streamComment))
    expect(streamCtx?.kindLabel).toBe('Live Stream')
    expect(streamCtx?.internalLink?.startsWith('/live/naddr1')).toBe(true)
  })

  it('keeps kind:1 NIP-10 replies, kind:6/7/16 target links, and kind:1311 stream chat links intact', () => {
    const myNote = makeEv({ id: ROOT_NOTE_ID, kind: 1, pubkey: ME, content: 'Hello Nostr' })
    const events = { [ROOT_NOTE_ID]: myNote }

    const reply = makeEv({
      id: '5'.repeat(64),
      kind: 1,
      tags: [
        ['e', ROOT_NOTE_ID, '', 'root'],
        ['p', ME],
      ],
      content: 'GM!',
    })
    expect(extractReplyRefs(reply)).toEqual({ rootId: ROOT_NOTE_ID, replyId: ROOT_NOTE_ID })
    expect(
      notificationLinkTarget(reply, classifyNotification(reply, { ownPubkey: ME, events }), events, ALICE),
    ).toBe(`/e/${reply.id}`)

    for (const kind of [6, 7, 16] as const) {
      const ev = makeEv({
        id: `${kind}`.padEnd(64, '0'),
        kind,
        tags: [
          ['e', ROOT_NOTE_ID],
          ['p', ME],
        ],
        content: kind === 7 ? '+' : '',
      })
      const cls = classifyNotification(ev, { ownPubkey: ME, events })
      expect(notificationLinkTarget(ev, cls, events, ALICE)).toBe(`/e/${ROOT_NOTE_ID}`)
    }

    const liveChat = makeEv({
      id: '8'.repeat(64),
      kind: 1311,
      tags: [
        ['a', STREAM_COORD],
        ['p', ME],
      ],
      content: 'Hey there',
    })
    const chatCls = classifyNotification(liveChat, { ownPubkey: ME, events })
    expect(notificationLinkTarget(liveChat, chatCls, events, ALICE).startsWith('/live/naddr1')).toBe(
      true,
    )
  })

  it('validates addressable coordinates strictly', () => {
    expect(parseAddressableCoord(APP_COORD)).toEqual({
      kind: 32267,
      pubkey: APP_PUBLISHER,
      dTag: 'de.rtard.wisp',
      raw: APP_COORD,
    })
    expect(parseAddressableCoord('not-valid')).toBeNull()
    expect(parseAddressableCoord('32267:short:foo')).toBeNull()
  })
})
