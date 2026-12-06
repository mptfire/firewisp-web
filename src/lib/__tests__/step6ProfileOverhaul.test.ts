import { describe, expect, it } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import type { LiveActivity } from '../nostr/nip53'
import {
  chunkIds,
  collectProfileMetadataTargetIds,
  extractBookmarkNoteIds,
  extractFollowerPubkeys,
  extractProfileLikedEntries,
  findProfileLiveStreams,
} from '../nostr/profileView'

function signEv(
  sk: Uint8Array,
  kind: number,
  content: string,
  tags: string[][] = [],
  createdAt = 1_700_000_000,
): Event {
  return finalizeEvent({ kind, created_at: createdAt, tags, content }, sk)
}

describe('Step 6 Profile Overhaul helpers', () => {
  it('extractFollowerPubkeys keeps latest kind-3 per follower, drops unfollowers/self-follows, and sorts newest first', () => {
    const skTarget = generateSecretKey()
    const pkTarget = getPublicKey(skTarget)

    const skBob = generateSecretKey()
    const pkBob = getPublicKey(skBob)
    const skCarol = generateSecretKey()
    const pkCarol = getPublicKey(skCarol)
    const skDave = generateSecretKey()
    const pkDave = getPublicKey(skDave)

    const bobOlderFollow = signEv(skBob, 3, '', [['p', pkTarget]], 100)
    const bobNewerUnfollow = signEv(skBob, 3, '', [['p', pkCarol]], 200)
    const carolFollow = signEv(skCarol, 3, '', [['p', pkTarget.toUpperCase()]], 150)
    const daveFollow = signEv(skDave, 3, '', [['p', pkTarget]], 300)
    const selfFollow = signEv(skTarget, 3, '', [['p', pkTarget]], 400)

    const followers = extractFollowerPubkeys(
      [bobOlderFollow, bobNewerUnfollow, carolFollow, daveFollow, selfFollow],
      pkTarget,
    )

    expect(followers).toEqual([pkDave, pkCarol])
  })

  it('extractBookmarkNoteIds deduplicates valid hex64 e-tags and ignores malformed tags', () => {
    const skAlice = generateSecretKey()
    const noteA = 'a'.repeat(64)
    const noteB = 'b'.repeat(64)

    const bmEv = signEv(skAlice, 10003, '', [
      ['e', noteA.toUpperCase()],
      ['e', 'not-a-hex-id'],
      ['p', 'c'.repeat(64)],
      ['e', noteA],
      ['e', noteB],
    ])

    expect(extractBookmarkNoteIds(bmEv)).toEqual([noteA, noteB])
    expect(extractBookmarkNoteIds(null)).toEqual([])
  })

  it('extractProfileLikedEntries excludes downvotes (-) and deduplicates by target note keeping newest', () => {
    const skAlice = generateSecretKey()
    const pkAlice = getPublicKey(skAlice)
    const noteA = '1'.repeat(64)
    const noteB = '2'.repeat(64)
    const noteC = '3'.repeat(64)

    const olderLikeA = signEv(skAlice, 7, '+', [['e', noteA]], 100)
    const newerFireA = signEv(skAlice, 7, '🔥', [['e', noteA]], 300)
    const downvoteB = signEv(skAlice, 7, '-', [['e', noteB]], 400)
    const emptyLikeC = signEv(skAlice, 7, '', [['e', noteC]], 200)

    const liked = extractProfileLikedEntries(
      [olderLikeA, newerFireA, downvoteB, emptyLikeC],
      pkAlice,
    )

    expect(liked.map((entry) => ({ id: entry.targetEventId, emoji: entry.emoji }))).toEqual([
      { id: noteA, emoji: '🔥' },
      { id: noteC, emoji: '❤️' },
    ])
  })

  it('findProfileLiveStreams merges store & kind-30311 events, applies tombstones, and detects activeLive', () => {
    const nowSec = 1_750_000_000
    const skHost = generateSecretKey()
    const pkHost = getPublicKey(skHost)
    const skStreamer = generateSecretKey()
    const pkStreamer = getPublicKey(skStreamer)

    const staleLiveStoreAct: LiveActivity = {
      eventId: 'e1'.repeat(32),
      dTag: 'morning-show',
      hostPubkey: pkHost,
      title: 'Morning Show',
      status: 'live',
      streamingUrl: 'https://stream.example.com/morning.m3u8',
      starts: nowSec - 3600,
      participants: [],
      relayHints: [],
      createdAt: nowSec - 1800,
    }

    const endedTombstone = signEv(
      skHost,
      30311,
      '',
      [
        ['d', 'morning-show'],
        ['title', 'Morning Show'],
        ['status', 'ended'],
        ['streaming', 'https://stream.example.com/morning.m3u8'],
        ['recording', 'https://cdn.example.com/morning-vod.mp4'],
        ['starts', String(nowSec - 3600)],
      ],
      nowSec - 600,
    )

    const coStreamLive = signEv(
      skHost,
      30311,
      '',
      [
        ['d', 'night-jam'],
        ['title', 'Night Jam'],
        ['status', 'live'],
        ['streaming', 'https://stream.example.com/night.m3u8'],
        ['p', pkStreamer, '', 'host'],
        ['current_participants', '42'],
        ['starts', String(nowSec - 300)],
      ],
      nowSec - 120,
    )

    const resultForStreamer = findProfileLiveStreams(
      { [`30311:${pkHost}:morning-show`]: { activity: staleLiveStoreAct } },
      [coStreamLive],
      pkStreamer,
      nowSec,
    )
    expect(resultForStreamer.streams).toHaveLength(1)
    expect(resultForStreamer.activeLive?.dTag).toBe('night-jam')

    const resultForHost = findProfileLiveStreams(
      { [`30311:${pkHost}:morning-show`]: { activity: staleLiveStoreAct } },
      [endedTombstone, coStreamLive],
      pkHost,
      nowSec,
    )
    expect(resultForHost.streams.map((s) => s.dTag)).toEqual(['night-jam', 'morning-show'])
    expect(resultForHost.streams[1].status).toBe('ended')
    expect(resultForHost.activeLive?.dTag).toBe('night-jam')
  })

  it('collects profile metadata target IDs in top-level -> repost target -> reply priority order and chunks cleanly', () => {
    const sk = generateSecretKey()
    const targetNote = signEv(sk, 1, 'Reposted target note', [], 1_700_000_050)
    const olderNote = signEv(sk, 1, 'Older root note', [], 1_700_000_100)
    const newerNote = signEv(sk, 1, 'Newer root note', [], 1_700_000_300)
    const replyNote = signEv(
      sk,
      1,
      'Reply note',
      [['e', olderNote.id, '', 'reply']],
      1_700_000_400,
    )
    const repostWrapper = signEv(
      sk,
      6,
      JSON.stringify(targetNote),
      [['e', targetNote.id, '']],
      1_700_000_250,
    )
    const duplicateRepost = signEv(
      sk,
      6,
      JSON.stringify(newerNote),
      [['e', newerNote.id, '']],
      1_700_000_350,
    )

    const ids = collectProfileMetadataTargetIds(
      [olderNote, replyNote, repostWrapper, newerNote, duplicateRepost],
      [targetNote, newerNote],
      20,
    )
    expect(ids).toEqual([newerNote.id, olderNote.id, targetNote.id, replyNote.id])
    expect(ids).not.toContain(repostWrapper.id)

    const sample = Array.from({ length: 26 }, (_, i) => i + 1)
    const chunks = chunkIds(sample, 12)
    expect(chunks.map((c) => c.length)).toEqual([12, 12, 2])
  })
})
