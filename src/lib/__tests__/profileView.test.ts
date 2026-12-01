import { describe, expect, it } from 'vitest'
import * as nip19 from 'nostr-tools/nip19'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import {
  buildProfileQueryRelays,
  buildProfileRelayRows,
  buildProfileZapEntries,
  buildUpdatedPinListEvent,
  computeFollowOverlap,
  extractFollowingPubkeys,
  extractPinnedNoteIds,
  extractProfileMediaGridItems,
  hydrateCachedProfileEvents,
  parseBioSegments,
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
        ['bolt11', 'lnbc21u1p3example'],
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
        ['bolt11', 'lnbc10u1p3example'],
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
})
