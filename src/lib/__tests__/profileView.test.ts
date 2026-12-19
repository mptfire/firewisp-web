import { describe, expect, it } from 'vitest'
import * as nip19 from 'nostr-tools/nip19'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'
import {
  buildProfileQueryRelays,
  buildProfileReactionEntries,
  buildProfileReceivedAndSentZaps,
  buildProfileRelayRows,
  buildProfileZapActivity,
  buildProfileZapEntries,
  buildUpdatedPinListEvent,
  computeFollowOverlap,
  extractFollowingPubkeys,
  extractPinnedNoteIds,
  extractProfileMediaGridItems,
  filterProfileNotesByQuery,
  hydrateCachedProfileEvents,
  parseBioSegments,
  rankPopularProfilePosts,
  resolveProfileHexPubkey,
  selectLatestReplaceableEvent,
} from '../nostr/profileView'
import type { CachedRelayList } from '../nostr/relayHealth'

function signEv(
  sk: Uint8Array,
  kind: number,
  content: string,
  tags: string[][] = [],
  createdAt = 1_700_000_000,
): Event {
  return finalizeEvent({ kind, created_at: createdAt, tags, content }, sk)
}

describe('profileView helpers (P0)', () => {
  it('hydrateCachedProfileEvents returns only target author note kinds sorted newest-first and skips deleted events', () => {
    const skAlice = generateSecretKey()
    const pkAlice = getPublicKey(skAlice)
    const skBob = generateSecretKey()

    const oldNote = signEv(skAlice, 1, 'old note', [], 100)
    const deletedNote = signEv(skAlice, 1, 'deleted note', [], 250)
    const newerMedia = signEv(skAlice, 20, 'gallery', [['imeta', 'url https://cdn.example.com/a.jpg']], 200)
    const aliceProfile = signEv(skAlice, 0, '{"name":"alice"}', [], 300)
    const aliceReplyOrReaction = signEv(skAlice, 7, '+', [], 300)
    const bobNote = signEv(skBob, 1, 'bob note', [], 400)

    const map: Record<string, Event> = {
      [oldNote.id]: oldNote,
      [deletedNote.id]: deletedNote,
      [newerMedia.id]: newerMedia,
      [aliceProfile.id]: aliceProfile,
      [aliceReplyOrReaction.id]: aliceReplyOrReaction,
      [bobNote.id]: bobNote,
    }

    const hydrated = hydrateCachedProfileEvents(
      map,
      pkAlice.toUpperCase(),
      (ev) => ev.id === deletedNote.id,
    )

    expect(hydrated.map((e) => e.id)).toEqual([newerMedia.id, oldNote.id])
  })

  it('selectLatestReplaceableEvent picks highest verified created_at and rejects wrong pubkey, wrong kind, and forged sig', () => {
    const skAlice = generateSecretKey()
    const pkAlice = getPublicKey(skAlice)
    const skBob = generateSecretKey()

    const older = signEv(skAlice, 3, '', [['p', 'a'.repeat(64)]], 100)
    const latestValid = signEv(skAlice, 3, '', [['p', 'b'.repeat(64)]], 200)
    const wrongKind = signEv(skAlice, 1, 'not contact list', [], 500)
    const wrongAuthor = signEv(skBob, 3, '', [], 600)
    const forgedBase = JSON.parse(JSON.stringify(signEv(skAlice, 3, '', [], 900))) as Event
    const forgedLatest = {
      ...forgedBase,
      content: 'tampered',
    }

    const picked = selectLatestReplaceableEvent(
      [older, forgedLatest, wrongKind, wrongAuthor, latestValid],
      pkAlice,
      3,
    )

    expect(picked?.id).toBe(latestValid.id)
  })

  it('extractFollowingPubkeys and computeFollowOverlap deduplicate hex pubkeys and compute followsMe + mutuals', () => {
    const skTarget = generateSecretKey()
    const pkTarget = getPublicKey(skTarget)
    const pkMe = getPublicKey(generateSecretKey())
    const pkMutual = getPublicKey(generateSecretKey())
    const pkOther = getPublicKey(generateSecretKey())

    const contactEv = signEv(skTarget, 3, '', [
      ['p', pkMutual.toUpperCase()],
      ['p', 'not-a-hex-pubkey'],
      ['p', pkMutual],
      ['p', pkMe],
      ['p', pkOther],
      ['e', 'c'.repeat(64)],
    ])

    const extracted = extractFollowingPubkeys(contactEv)
    expect(extracted).toEqual([pkMutual, pkMe, pkOther])

    const overlap = computeFollowOverlap(
      extracted,
      [pkMutual, getPublicKey(generateSecretKey()), pkTarget],
      pkMe,
      pkTarget,
    )

    expect(overlap).toEqual({
      followingCount: 3,
      followsMe: true,
      mutualPubkeys: [pkMutual],
    })
  })

  it('buildProfileQueryRelays picks newer NIP-65 list, excludes purplepag.es, merges up to 6 write relays + fallbacks capped at 12', () => {
    const pk = 'a'.repeat(64)
    const cached: CachedRelayList = {
      pubkey: pk,
      read: ['wss://old-read.example.com'],
      write: ['wss://old-write.example.com'],
      created_at: 100,
      fetchedAt: 100_000,
    }
    const fetched: CachedRelayList = {
      pubkey: pk,
      read: [],
      write: [
        'wss://purplepag.es/',
        'wss://w1.example.com/',
        'wss://w2.example.com',
        'wss://w3.example.com',
        'wss://w4.example.com',
        'wss://w5.example.com',
        'wss://w6.example.com',
        'wss://w7.example.com',
      ],
      created_at: 200,
      fetchedAt: 200_000,
    }
    const readRelays = [
      'wss://purplepag.es',
      'wss://w2.example.com',
      'wss://f1.example.com',
      'wss://f2.example.com',
      'wss://f3.example.com',
      'wss://f4.example.com',
      'wss://f5.example.com',
      'wss://f6.example.com',
      'wss://f7.example.com',
    ]

    const result = buildProfileQueryRelays(readRelays, cached, fetched, 12)

    expect(result).not.toContain('wss://purplepag.es')
    expect(result).toHaveLength(12)
    expect(result.slice(0, 6)).toEqual([
      'wss://w1.example.com',
      'wss://w2.example.com',
      'wss://w3.example.com',
      'wss://w4.example.com',
      'wss://w5.example.com',
      'wss://w6.example.com',
    ])
    expect(result).not.toContain('wss://w7.example.com')
    expect(result).toContain('wss://f1.example.com')
  })

  it('extractProfileMediaGridItems flattens multi-media and video notes with indices and deduplicates identical URLs per note', () => {
    const sk = generateSecretKey()
    const multiImgNote = signEv(
      sk,
      1,
      'photos https://cdn.example.com/1.jpg https://cdn.example.com/2.png https://cdn.example.com/1.jpg',
    )
    const videoNote = signEv(
      sk,
      21,
      'video post',
      [['imeta', 'url https://cdn.example.com/clip.mp4', 'm video/mp4', 'image https://cdn.example.com/poster.jpg']],
    )

    const tiles = extractProfileMediaGridItems([
      { event: multiImgNote },
      { event: videoNote, repostedBy: getPublicKey(sk) },
    ])

    expect(tiles).toHaveLength(3)
    expect(tiles[0]).toMatchObject({
      media: { url: 'https://cdn.example.com/1.jpg', kind: 'image' },
      mediaIndex: 0,
      mediaCountInNote: 2,
    })
    expect(tiles[1]).toMatchObject({
      media: { url: 'https://cdn.example.com/2.png', kind: 'image' },
      mediaIndex: 1,
      mediaCountInNote: 2,
    })
    expect(tiles[2]).toMatchObject({
      media: {
        url: 'https://cdn.example.com/clip.mp4',
        kind: 'video',
        poster: 'https://cdn.example.com/poster.jpg',
      },
      mediaIndex: 0,
      mediaCountInNote: 1,
    })
  })

  it('parseBioSegments preserves image & YouTube URLs as links, strips tracking params, blocks unsafe schemes, and decodes nostr + hashtag tokens', () => {
    const alicePk = getPublicKey(generateSecretKey())
    const hostPk = getPublicKey(generateSecretKey())
    const noteId = 'd'.repeat(64)

    const npub = nip19.npubEncode(alicePk)
    const nprofile = nip19.nprofileEncode({ pubkey: alicePk, relays: ['wss://relay.damus.io'] })
    const nevent = nip19.neventEncode({ id: noteId })
    const naddr = nip19.naddrEncode({ kind: 30311, pubkey: hostPk, identifier: 'stream-1' })

    const about = [
      'Site https://example.com/photo.jpg?utm_source=x,',
      'vid https://youtu.be/dQw4w9WgXcQ?si=trackme',
      'bad javascript:alert(1)',
      `hi nostr:${npub} & nostr:${nprofile}`,
      `pin nostr:${nevent} live nostr:${naddr} #Bitcoin!`,
    ].join(' ')

    const segs = parseBioSegments(about)

    expect(segs).toContainEqual({
      type: 'link',
      url: 'https://example.com/photo.jpg',
      display: 'example.com/photo.jpg',
    })
    expect(segs).toContainEqual({
      type: 'link',
      url: 'https://youtu.be/dQw4w9WgXcQ',
      display: 'youtu.be/dQw4w9WgXcQ',
    })
    expect(segs.some((s) => s.type === 'link' && s.url.includes('javascript:'))).toBe(false)
    expect(segs).toContainEqual({ type: 'mention', bech32: npub, pubkey: alicePk })
    expect(segs).toContainEqual({ type: 'mention', bech32: nprofile, pubkey: alicePk })
    expect(segs).toContainEqual({ type: 'note', bech32: nevent, eventId: noteId })
    expect(segs).toContainEqual({
      type: 'live',
      bech32: naddr,
      hostPubkey: hostPk,
      dTag: 'stream-1',
    })
    expect(segs).toContainEqual({ type: 'hashtag', tag: 'bitcoin' })
  })

  it('extractPinnedNoteIds and buildUpdatedPinListEvent preserve non-e tags, prepend without duplicates, unpin cleanly, and bump created_at', () => {
    const sk = generateSecretKey()
    const idA = 'a'.repeat(64)
    const idB = 'b'.repeat(64)
    const idC = 'c'.repeat(64)

    const existingPinEv = signEv(
      sk,
      10001,
      '',
      [
        ['alt', 'Pinned notes'],
        ['e', idA],
        ['e', idB],
        ['e', idA.toUpperCase()],
        ['e', 'invalid-id'],
      ],
      1_700_000_500,
    )

    expect(extractPinnedNoteIds(existingPinEv)).toEqual([idA, idB])

    const updatedPin = buildUpdatedPinListEvent(existingPinEv, idC, true, 1_700_000_400)
    expect(updatedPin.kind).toBe(10001)
    expect(updatedPin.created_at).toBe(1_700_000_501)
    expect(updatedPin.tags).toEqual([
      ['alt', 'Pinned notes'],
      ['e', idC],
      ['e', idA],
      ['e', idB],
    ])

    const rePinned = buildUpdatedPinListEvent(existingPinEv, idB, true, 1_700_000_600)
    expect(rePinned.tags).toEqual([
      ['alt', 'Pinned notes'],
      ['e', idB],
      ['e', idA],
    ])

    const unpinned = buildUpdatedPinListEvent(existingPinEv, idA, false, 1_700_000_600)
    expect(unpinned.tags).toEqual([
      ['alt', 'Pinned notes'],
      ['e', idB],
    ])
  })

  it('buildProfileRelayRows merges read/write directions and sorts both -> write -> read', () => {
    const rows = buildProfileRelayRows({
      pubkey: 'a'.repeat(64),
      read: ['wss://read-only.example.com/', 'wss://both.example.com'],
      write: ['wss://both.example.com/', 'wss://write-only.example.com'],
      created_at: 100,
      fetchedAt: 200,
    })

    expect(rows).toEqual([
      { url: 'wss://both.example.com', read: true, write: true, mode: 'both' },
      { url: 'wss://write-only.example.com', read: false, write: true, mode: 'write' },
      { url: 'wss://read-only.example.com', read: true, write: false, mode: 'read' },
    ])
  })

  it('buildProfileZapEntries extracts verified zap receipts, targetEventId, sums totalSats, and drops mismatched amounts', () => {
    const skRelay = generateSecretKey()
    const skSender = generateSecretKey()
    const senderPk = getPublicKey(skSender)
    const targetPk = getPublicKey(generateSecretKey())
    const targetEventId = 'e'.repeat(64)

    const validZap = signEv(
      skRelay,
      9735,
      '',
      [
        ['p', targetPk],
        ['e', targetEventId],
        ['bolt11', encodeBolt11ForTests({ amountMsats: 2_100_000 })],
        [
          'description',
          JSON.stringify({
            pubkey: senderPk,
            content: 'Great post!',
            tags: [
              ['amount', '2100000'],
              ['p', targetPk],
              ['e', targetEventId],
            ],
          }),
        ],
      ],
      2_000,
    )

    const mismatchedZap = signEv(
      skRelay,
      9735,
      '',
      [
        ['p', targetPk],
        ['bolt11', encodeBolt11ForTests({ amountMsats: 1_000_000 })],
        [
          'description',
          JSON.stringify({
            pubkey: senderPk,
            content: 'fake amount',
            tags: [['amount', '999000000']],
          }),
        ],
      ],
      2_500,
    )

    const result = buildProfileZapEntries([mismatchedZap, validZap], targetPk)
    expect(result.totalSats).toBe(2100)
    expect(result.entries).toEqual([
      {
        id: validZap.id,
        createdAt: 2_000,
        senderPubkey: senderPk,
        sats: 2100,
        comment: 'Great post!',
        targetEventId,
      },
    ])
  })

  it('resolveProfileHexPubkey decodes hex, npub, and nprofile to lowercase hex and rejects invalid values', () => {
    const pk = getPublicKey(generateSecretKey())
    const npub = nip19.npubEncode(pk)
    const nprofile = nip19.nprofileEncode({ pubkey: pk, relays: ['wss://relay.damus.io'] })

    expect(resolveProfileHexPubkey(pk.toUpperCase())).toBe(pk)
    expect(resolveProfileHexPubkey(npub)).toBe(pk)
    expect(resolveProfileHexPubkey(nprofile)).toBe(pk)
    expect(resolveProfileHexPubkey('not-a-pubkey')).toBe('')
    expect(resolveProfileHexPubkey(undefined)).toBe('')
  })

  it('filterProfileNotesByQuery matches multi-word tokens across content and #t tags case-insensitively', () => {
    const sk = generateSecretKey()
    const matchBoth = signEv(sk, 1, 'Building Sovereign Nostr tools', [['t', 'Bitcoin']], 100)
    const partialOnly = signEv(sk, 1, 'Sovereign relays only', [], 200)
    const deletedOrOther = signEv(sk, 1, 'Unrelated coffee post', [], 300)

    const hits = filterProfileNotesByQuery(
      [matchBoth, partialOnly, deletedOrOther],
      'sovereign #bitcoin',
    )
    expect(hits.map((e) => e.id)).toEqual([matchBoth.id])
  })

  it('rankPopularProfilePosts ranks top-level notes by engagement score and excludes replies, reposts, deleted, and zero-score notes', () => {
    const skAlice = generateSecretKey()
    const pkAlice = getPublicKey(skAlice)

    const midPost = signEv(skAlice, 1, 'mid engaged post', [], 100)
    const topZapped = signEv(skAlice, 1, 'heavily zapped post', [], 200)
    const zeroPost = signEv(skAlice, 1, 'zero engagement', [], 300)
    const replyPost = signEv(skAlice, 1, 'reply to someone', [['e', 'a'.repeat(64)]], 400)
    const repostPost = signEv(skAlice, 6, '', [['e', 'b'.repeat(64)]], 500)
    const deletedTop = signEv(skAlice, 1, 'deleted top post', [], 600)

    const ranked = rankPopularProfilePosts({
      events: [midPost, topZapped, zeroPost, replyPost, repostPost, deletedTop],
      authorPubkey: pkAlice,
      reactionCounts: { [midPost.id]: 5, [topZapped.id]: 2, [deletedTop.id]: 99 },
      repostCounts: { [midPost.id]: 2, [repostPost.id]: 50 },
      replyCounts: { [midPost.id]: 1, [replyPost.id]: 50 },
      zapTotalsSats: { [topZapped.id]: 1000 },
      isEventDeleted: (ev) => ev.id === deletedTop.id,
      limit: 5,
    })

    expect(ranked.map((r) => r.event.id)).toEqual([topZapped.id, midPost.id])
    expect(ranked[0].zapSats).toBe(1000)
    expect(ranked[1].score).toBe(2 * 12 + 1 * 10 + 5 * 4)
  })

  it('buildProfileReactionEntries normalizes +, -, and custom emoji, verifies signatures, and extracts last e/p tags', () => {
    const skAlice = generateSecretKey()
    const pkAlice = getPublicKey(skAlice)
    const skOther = generateSecretKey()
    const ev1 = 'a'.repeat(64)
    const ev2 = 'b'.repeat(64)
    const pkTarget = 'c'.repeat(64)

    const likeEv = signEv(skAlice, 7, '+', [['e', ev1], ['p', pkTarget]], 100)
    const fireEv = signEv(skAlice, 7, '🔥', [['e', ev2], ['p', pkTarget]], 300)
    const dislikeEv = signEv(skAlice, 7, '-', [['e', ev1]], 200)
    const otherUserEv = signEv(skOther, 7, '+', [['e', ev1]], 400)

    const entries = buildProfileReactionEntries(
      [likeEv, otherUserEv, dislikeEv, fireEv],
      pkAlice,
      10,
    )

    expect(entries).toEqual([
      { id: fireEv.id, createdAt: 300, emoji: '🔥', targetEventId: ev2, targetPubkey: pkTarget },
      { id: dislikeEv.id, createdAt: 200, emoji: '👎', targetEventId: ev1, targetPubkey: undefined },
      { id: likeEv.id, createdAt: 100, emoji: '❤️', targetEventId: ev1, targetPubkey: pkTarget },
    ])
  })

  it('buildProfileZapActivity combines received and sent zaps, deduplicates self-zaps, and drops mismatched amounts', () => {
    const skRelay = generateSecretKey()
    const profilePk = getPublicKey(generateSecretKey())
    const fanPk = getPublicKey(generateSecretKey())
    const creatorPk = getPublicKey(generateSecretKey())
    const noteId = 'f'.repeat(64)

    const recdZap = signEv(
      skRelay,
      9735,
      '',
      [
        ['p', profilePk],
        ['e', noteId],
        ['bolt11', encodeBolt11ForTests({ amountMsats: 5_000_000 })],
        ['description', JSON.stringify({ pubkey: fanPk, content: 'Nice!', tags: [['amount', '5000000']] })],
      ],
      2_000,
    )
    const sentZap = signEv(
      skRelay,
      9735,
      '',
      [
        ['p', creatorPk],
        ['P', profilePk],
        ['e', noteId],
        ['bolt11', encodeBolt11ForTests({ amountMsats: 2_100_000 })],
        ['description', JSON.stringify({ pubkey: profilePk, content: 'Cheers', tags: [['amount', '2100000']] })],
      ],
      3_000,
    )
    const selfZap = signEv(
      skRelay,
      9735,
      '',
      [
        ['p', profilePk],
        ['P', profilePk],
        ['bolt11', encodeBolt11ForTests({ amountMsats: 1_000_000 })],
        ['description', JSON.stringify({ pubkey: profilePk, content: 'Self test', tags: [['amount', '1000000']] })],
      ],
      1_500,
    )

    const activity = buildProfileZapActivity([recdZap, selfZap], [sentZap, selfZap], profilePk, 15)

    expect(activity.receivedSats).toBe(6000)
    expect(activity.sentSats).toBe(2100)
    expect(activity.entries).toHaveLength(3)
    expect(activity.entries[0]).toMatchObject({
      id: sentZap.id,
      direction: 'sent',
      counterpartyPubkey: creatorPk,
      sats: 2100,
    })
    expect(activity.entries[1]).toMatchObject({
      id: recdZap.id,
      direction: 'received',
      counterpartyPubkey: fanPk,
      sats: 5000,
    })
    expect(activity.entries[2]).toMatchObject({
      id: selfZap.id,
      direction: 'received',
      sats: 1000,
    })
  })

  it('buildProfileReactionEntries captures optional valid blockHeight and buildProfileReceivedAndSentZaps splits received/sent columns', () => {
    const skAlice = generateSecretKey()
    const pkAlice = getPublicKey(skAlice)
    const skRelay = generateSecretKey()
    const fanPk = getPublicKey(generateSecretKey())
    const creatorPk = getPublicKey(generateSecretKey())
    const targetId = 'e'.repeat(64)

    const stampedReact = signEv(
      skAlice,
      7,
      '+',
      [
        ['e', targetId],
        ['p', creatorPk],
        ['blockheight', '978241'],
      ],
      1_700_000_500,
    )
    const [reactEntry] = buildProfileReactionEntries([stampedReact], pkAlice, 10)
    expect(reactEntry?.blockHeight).toBe(978241)

    const recdZap = signEv(
      skRelay,
      9735,
      '',
      [
        ['p', pkAlice],
        ['bolt11', encodeBolt11ForTests({ amountMsats: 5_000_000 })],
        ['description', JSON.stringify({ pubkey: fanPk, content: 'Great post', tags: [['amount', '5000000']] })],
      ],
      2_000,
    )
    const sentZap = signEv(
      skRelay,
      9735,
      '',
      [
        ['p', creatorPk],
        ['P', pkAlice],
        ['bolt11', encodeBolt11ForTests({ amountMsats: 2_100_000 })],
        ['description', JSON.stringify({ pubkey: pkAlice, content: 'Nice!', tags: [['amount', '2100000']] })],
      ],
      3_000,
    )

    const cols = buildProfileReceivedAndSentZaps([recdZap, recdZap], [sentZap], pkAlice)
    expect(cols.receivedSats).toBe(5000)
    expect(cols.sentSats).toBe(2100)
    expect(cols.received).toHaveLength(1)
    expect(cols.sent).toHaveLength(1)
    expect(cols.received[0]?.counterpartyPubkey).toBe(fanPk)
    expect(cols.sent[0]?.counterpartyPubkey).toBe(creatorPk)
  })
})
