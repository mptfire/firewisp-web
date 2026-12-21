import { describe, expect, it } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { encodeLiveNaddr } from '../nostr/nip53'
import { buildNotificationsInboxQuery } from '../nostr/publishOutbox'
import {
  classifyNotification,
  getNotificationActionText,
  getNotificationReactionSuffix,
  isValidNotificationScrapReceipt,
  scrapOutpointKeyOf,
} from '../nostr/notificationClassifier'

function sk() {
  return generateSecretKey()
}
function pkOf(sk: Uint8Array) {
  return getPublicKey(sk)
}
function sign(sk: Uint8Array, kind: number, tags: string[][], content = '', created = 1_700_000_000): Event {
  return finalizeEvent({ kind, created_at: created, tags, content }, sk)
}

const ME_SK = sk()
const ME = pkOf(ME_SK)
const ALICE_SK = sk()
const ALICE = pkOf(ALICE_SK)
const JL_SK = sk()
const JL = pkOf(JL_SK)

function ctx(events: Event[] = []) {
  const map: Record<string, Event> = {}
  for (const e of events) map[e.id] = e
  return { ownPubkey: ME, events: map }
}

describe('notificationClassifier — reposts (kind 6/16)', () => {
  it('R01: repost of own note → repost-own ("reposted your note")', () => {
    const note = sign(ME_SK, 1, [], 'hello')
    const repost = sign(JL_SK, 6, [['e', note.id, '', 'root'], ['p', ME]], JSON.stringify(note))
    const cls = classifyNotification(repost, ctx([note]))
    expect(cls.type).toBe('repost-own')
    expect(cls.ownership).toBe('self')
    expect(getNotificationActionText(repost, cls)).toBe('reposted your note')
  })

  it('R02: repost of another author note that explicitly mentions me → repost-mention', async () => {
    const { nprofileEncode } = await import('nostr-tools/nip19')
    const nprofile = nprofileEncode({ pubkey: ME })
    const aliceNote = sign(ALICE_SK, 1, [['p', ME]], `hey nostr:${nprofile}`)
    const repost = sign(JL_SK, 6, [['e', aliceNote.id], ['p', ALICE], ['p', ME]], JSON.stringify(aliceNote))
    const cls = classifyNotification(repost, ctx([aliceNote]))
    expect(cls.type).toBe('repost-mention')
    expect(getNotificationActionText(repost, cls)).toBe('reposted a note that mentions you')
  })

  it('R03: JL inherited-p regression — repost of a reply mentioning me is NEVER "your note"', () => {
    const myNote = sign(ME_SK, 1, [], 'my thread root')
    const reply = sign(ALICE_SK, 1, [['e', myNote.id, '', 'root'], ['p', ME]], 'reply mentioning @you')
    const jlRepost = sign(JL_SK, 6, [['e', reply.id], ['p', ALICE], ['p', ME]], JSON.stringify(reply))
    const cls = classifyNotification(jlRepost, ctx([myNote, reply]))
    expect(cls.type).not.toBe('repost-own')
    expect(['repost-mention', 'repost-reference']).toContain(cls.type)
    expect(getNotificationActionText(jlRepost, cls)).not.toBe('reposted your note')
  })

  it('R04/R05/R08: missing target / malformed JSON / empty content → conservative "reposted a note"', () => {
    const malformed = sign(JL_SK, 6, [['e', 'b'.repeat(64)]], '{not json')
    expect(getNotificationActionText(malformed, classifyNotification(malformed, ctx()))).toBe('reposted a note')
    const emptyContent = sign(JL_SK, 6, [['e', 'c'.repeat(64)]], '')
    expect(getNotificationActionText(emptyContent, classifyNotification(emptyContent, ctx()))).toBe('reposted a note')
  })

  it('R06: embedded event id mismatching the e tag is not trusted', () => {
    const realNote = sign(ALICE_SK, 1, [], 'real')
    const forged = JSON.stringify({ ...sign(ME_SK, 1, [], 'fake'), id: 'd'.repeat(64) })
    const repost = sign(JL_SK, 6, [['e', realNote.id]], forged)
    const cls = classifyNotification(repost, ctx([realNote]))
    expect(cls.type).not.toBe('repost-own')
    expect(cls.ownership).not.toBe('self')
  })

  it('R07: resolved target author takes precedence over inherited p membership', () => {
    const aliceNote = sign(ALICE_SK, 1, [['p', ME]], 'alice reply mentioning me')
    const repost = sign(JL_SK, 6, [['e', aliceNote.id], ['p', ALICE], ['p', ME]], JSON.stringify(aliceNote))
    const cls = classifyNotification(repost, ctx([aliceNote]))
    expect(cls.ownership).toBe('other')
    expect(cls.type).not.toBe('repost-own')
  })

  it('cold-cache: verified embedded repost resolves own-note with EMPTY events map', () => {
    const myNote = sign(ME_SK, 1, [], 'mine')
    const repost = sign(JL_SK, 6, [['e', myNote.id]], JSON.stringify(myNote))
    const cls = classifyNotification(repost, ctx([]))
    expect(cls.type).toBe('repost-own')
    expect(cls.attribution).toBe('confirmed')
    expect(getNotificationActionText(repost, cls)).toBe('reposted your note')
  })

  it('kind 16 handled like kind 6', () => {
    const myNote = sign(ME_SK, 1, [], 'mine')
    const repost = sign(JL_SK, 16, [['e', myNote.id]], JSON.stringify(myNote))
    expect(classifyNotification(repost, ctx([myNote])).type).toBe('repost-own')
  })
})

describe('notificationClassifier — reactions (kind 7)', () => {
  it('A01: reaction to own note → reaction-own', () => {
    const note = sign(ME_SK, 1, [], 'mine')
    const reaction = sign(ALICE_SK, 7, [['e', note.id], ['p', ME], ['k', '1']], '🤙')
    const cls = classifyNotification(reaction, ctx([note]))
    expect(cls.type).toBe('reaction-own')
    expect(getNotificationActionText(reaction, cls, { reactionDisplay: '🤙' })).toBe('reacted 🤙 to your note')
    expect(getNotificationReactionSuffix(cls)).toBe('to your note')
  })

  it('A03: reaction to a reply to my note → reaction-reply wording', () => {
    const myNote = sign(ME_SK, 1, [], 'root')
    const reply = sign(ALICE_SK, 1, [['e', myNote.id, '', 'root'], ['p', ME]], 'reply')
    const reaction = sign(JL_SK, 7, [['e', reply.id], ['p', ALICE], ['k', '1']], '💜')
    const cls = classifyNotification(reaction, ctx([myNote, reply]))
    expect(cls.type).toBe('reaction-reply')
    expect(getNotificationActionText(reaction, cls, { reactionDisplay: '💜' })).toBe('reacted 💜 to a reply to your note')
  })

  it('reaction to a deeper reply in my thread → reaction-thread wording', () => {
    const myNote = sign(ME_SK, 1, [], 'root')
    const reply = sign(ALICE_SK, 1, [['e', myNote.id, '', 'root'], ['p', ME]], 'reply')
    const deeper = sign(JL_SK, 1, [['e', myNote.id, '', 'root'], ['e', reply.id, '', 'reply'], ['p', ME]], 'deeper')
    const reaction = sign(sk(), 7, [['e', deeper.id], ['p', ALICE], ['k', '1']], '🔥')
    const cls = classifyNotification(reaction, ctx([myNote, reply, deeper]))
    expect(cls.type).toBe('reaction-thread')
    expect(getNotificationActionText(reaction, cls, { reactionDisplay: '🔥' })).toBe('reacted 🔥 to a reply in your thread')
  })

  it('A04/A08: last non-root e tag is the reacted-to event (NIP-25 thread copy)', () => {
    const root = sign(ME_SK, 1, [], 'root')
    const replyByAlice = sign(ALICE_SK, 1, [['e', root.id, '', 'root'], ['p', ME]], 'reply')
    const reaction = sign(JL_SK, 7, [
      ['e', root.id, '', 'root'],
      ['e', replyByAlice.id, '', 'reply'],
      ['p', ME],
      ['p', ALICE],
      ['k', '1'],
    ], '🙂')
    const cls = classifyNotification(reaction, ctx([root, replyByAlice]))
    expect(cls.targetEventId).toBe(replyByAlice.id)
    expect(cls.ownership).toBe('other')
    expect(getNotificationActionText(reaction, cls, { reactionDisplay: '🙂' })).not.toBe('reacted 🙂 to your note')
  })

  it('A05: missing target → reaction-other fallback', () => {
    const reaction = sign(ALICE_SK, 7, [['e', 'e'.repeat(64)], ['p', ME], ['k', '1']], '👍')
    expect(getNotificationActionText(reaction, classifyNotification(reaction, ctx()), { reactionDisplay: '👍' })).toBe('reacted 👍')
  })
})

describe('notificationClassifier — notes/comments (kind 1/1111)', () => {
  it('N01: direct reply to my note → replied to your note', () => {
    const myNote = sign(ME_SK, 1, [], 'root')
    const reply = sign(ALICE_SK, 1, [['e', myNote.id, '', 'root'], ['p', ME]], 'gm')
    expect(classifyNotification(reply, ctx([myNote])).type).toBe('reply-to-you')
  })

  it('N02/N04: mention without reply refs → mention; inherited p in a foreign thread → thread-participation', () => {
    const mention = sign(ALICE_SK, 1, [['p', ME]], 'gm ${me}')
    expect(classifyNotification(mention, ctx()).type).toBe('mention')
    const foreignRoot = sign(ALICE_SK, 1, [], 'foreign thread')
    const inherited = sign(JL_SK, 1, [['e', foreignRoot.id, '', 'root'], ['p', ALICE], ['p', ME]], 'gm')
    expect(classifyNotification(inherited, ctx([foreignRoot])).type).toBe('thread-participation')
  })

  it('N03: reply deeper in my thread → thread-reply', () => {
    const myRoot = sign(ME_SK, 1, [], 'root')
    const mid = sign(ALICE_SK, 1, [['e', myRoot.id, '', 'root'], ['p', ME]], 'mid')
    const deeper = sign(JL_SK, 1, [['e', myRoot.id, '', 'root'], ['e', mid.id, '', 'reply'], ['p', ALICE]], 'deeper')
    expect(classifyNotification(deeper, ctx([myRoot, mid])).type).toBe('thread-reply')
  })

  it('N06: quote of another author note mentioning me is NOT "quoted your note"', () => {
    const aliceNote = sign(ALICE_SK, 1, [['p', ME]], 'mentioning me')
    const quote = sign(JL_SK, 1, [['q', aliceNote.id, '', ALICE], ['p', ALICE], ['p', ME]], `nostr:nevent1… ${aliceNote.id}`)
    const cls = classifyNotification(quote, ctx([aliceNote]))
    expect(cls.type).not.toBe('quote')
  })

  it('N08/N09: NIP-22 parent vs root distinction (kind 1111)', () => {
    const myNote = sign(ME_SK, 1, [], 'my note')
    const otherNote = sign(ALICE_SK, 1, [], 'other note')
    const commentOnMine = sign(ALICE_SK, 1111, [['e', myNote.id, '', 'reply'], ['p', ME], ['E', myNote.id, '', 'root'], ['P', ME]], 'c')
    expect(classifyNotification(commentOnMine, ctx([myNote])).type).toBe('reply-to-you')
    const commentInMyThread = sign(ALICE_SK, 1111, [['e', otherNote.id, '', 'reply'], ['p', ALICE], ['E', myNote.id, '', 'root'], ['P', ME]], 'c')
    expect(classifyNotification(commentInMyThread, ctx([myNote, otherNote])).type).toBe('thread-reply')
  })

  it('N10: external/addressable comment root does not crash', () => {
    const comment = sign(ALICE_SK, 1111, [['a', '30023:alice:article'], ['p', ME], ['A', '30023:alice:article']], 'c')
    expect(() => classifyNotification(comment, ctx())).not.toThrow()
  })
})

describe('notificationClassifier — zaps (kind 9735)', () => {
  it('Z01: note zap → zap-note; Z02: profile zap → zap-you', () => {
    const noteZap = sign(ALICE_SK, 9735, [['p', ME], ['e', 'f'.repeat(64)], ['bolt11', 'lnbc…'], ['description', '{}']], '')
    const cls = classifyNotification(noteZap, ctx())
    expect(cls.type).toBe('zap-note')
    expect(getNotificationActionText(noteZap, cls, { zapSats: 21 })).toBe('zapped 21 sats')
    const profileZap = sign(ALICE_SK, 9735, [['p', ME], ['bolt11', 'lnbc…'], ['description', '{}']], '')
    expect(getNotificationActionText(profileZap, classifyNotification(profileZap, ctx()), { zapSats: 21 })).toBe('zapped you 21 sats')
  })

  it('Z03: addressable (a-tag) zap is not classified as a profile note zap', () => {
    const streamZap = sign(ALICE_SK, 9735, [['p', ME], ['a', `30311:${'a'.repeat(64)}:stream`], ['bolt11', 'lnbc…'], ['description', '{}']], '')
    const cls = classifyNotification(streamZap, ctx())
    expect(cls.type).toBe('zap-you')
    expect(cls.streamCoordinate).toBe(`30311:${'a'.repeat(64)}:stream`)
  })
})

describe('notificationClassifier — scraps (kind 9323)', () => {
  const scrapTags = (me: string) => [
    ['p', me],
    ['txid', 'ab'.repeat(32)],
    ['vout', '0'],
    ['amount', '25000'],
    ['payto', 'scruple', 'xsl1qexamplescrapaddress0000000000000000000000000000000000000000'],
  ]

  it('S01: valid receipt to me → scrap with grains display', () => {
    const receipt = sign(ALICE_SK, 9323, scrapTags(ME), '')
    const cls = classifyNotification(receipt, ctx())
    expect(cls.type).toBe('scrap')
    expect(cls.ownership).toBe('self')
    expect(getNotificationActionText(receipt, cls, { scrapAmountText: '25k' })).toBe('scrapped 25k grains')
    expect(getNotificationActionText(receipt, cls, { scrapAmountText: '5k' })).not.toContain('on your stream')
  })

  it('stream scrap (a tag) → "on your stream" wording + stream link coordinate', () => {
    const aTag = `30311:${'a'.repeat(64)}:stream-1`
    const receipt = sign(ALICE_SK, 9323, [['a', aTag], ...scrapTags(ME)], '')
    const cls = classifyNotification(receipt, ctx())
    expect(cls.streamCoordinate).toBe(aTag)
    expect(getNotificationActionText(receipt, cls, { scrapAmountText: '5k' })).toBe('scrapped 5k grains on your stream')
    expect(encodeLiveNaddr('a'.repeat(64), 'stream-1', [])).toBeTruthy()
  })

  it('S02/S04: receipt for someone else / malformed → invalid', () => {
    const other = 'bb'.repeat(32)
    expect(isValidNotificationScrapReceipt(sign(ALICE_SK, 9323, scrapTags(other), ''), ME)).toBe(false)
    const badAmount = sign(ALICE_SK, 9323, [['p', ME], ['txid', 'ab'.repeat(32)], ['vout', '0'], ['amount', '0'], ['payto', 'scruple', 'x']], '')
    expect(isValidNotificationScrapReceipt(badAmount, ME)).toBe(false)
    const badVout = sign(ALICE_SK, 9323, [['p', ME], ['txid', 'ab'.repeat(32)], ['vout', '1234567'], ['amount', '25000'], ['payto', 'scruple', 'x']], '')
    expect(isValidNotificationScrapReceipt(badVout, ME)).toBe(false)
    const base = sign(ALICE_SK, 9323, scrapTags(ME), '')
    const unsigned = { kind: base.kind, created_at: base.created_at, tags: base.tags.map((t) => [...t]), content: base.content, pubkey: base.pubkey, id: base.id, sig: '0'.repeat(128) } as unknown as Event
    expect(isValidNotificationScrapReceipt(unsigned, ME)).toBe(false)
  })

  it('S03: outpoint key stable for (txid, vout) dedupe', () => {
    const receipt = sign(ALICE_SK, 9323, scrapTags(ME), '')
    expect(scrapOutpointKeyOf(receipt)).toBe(`${'ab'.repeat(32)}:0`)
  })
})

describe('notificationClassifier — inbox filter + cross-surface parity', () => {
  it('I08: subscription filter includes kind 9323 for both queries', () => {
    const q = buildNotificationsInboxQuery({ ownPubkey: ME, userReadRelays: ['wss://relay.damus.io'], limit: 80 })
    expect(q.filter.kinds).toContain(9323)
    expect(q.filter.kinds).toEqual([1, 6, 7, 16, 1111, 1311, 9323, 9735])
    expect(q.filter['#p']).toEqual([ME])
  })

  it('I01/I10: classification is pure — same event + same ctx → identical result, no events-map mutation', () => {
    const myNote = sign(ME_SK, 1, [], 'mine')
    const repost = sign(JL_SK, 6, [['e', myNote.id]], JSON.stringify(myNote))
    const c = ctx([myNote])
    const before = JSON.stringify(c.events)
    const a = classifyNotification(repost, c)
    const b = classifyNotification(repost, c)
    expect(JSON.stringify(c.events)).toBe(before)
    expect(a).toEqual(b)
  })

  it('I02: late target arrival improves attribution without re-subscription', () => {
    const target = sign(ME_SK, 1, [], 'late-arriving mine')
    const repost = sign(JL_SK, 6, [['e', target.id]], '')
    const before = classifyNotification(repost, ctx())
    expect(before.type).toBe('repost-other')
    const events: Record<string, Event> = {}
    events[target.id] = target
    const after = classifyNotification(repost, { ownPubkey: ME, events })
    expect(after.type).toBe('repost-own')
  })
})
