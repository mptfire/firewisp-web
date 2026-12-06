import { beforeEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import {
  clearArchiveCache,
  fetchArchiveEngagement,
  filterAndSortArchiveItems,
  getCachedArchive,
  matchArchiveNotes,
  resolveArchiveDisplayEvent,
  scanAuthorArchive,
  setCachedArchive,
} from '../nostr/archiveSearch'
import { useNostrStore } from '../store/useNostrStore'

const PK_ALICE = 'a'.repeat(64)
const PK_OTHER = 'b'.repeat(64)

function makeEvent(overrides: Partial<Event>): Event {
  return {
    id: overrides.id ?? Math.random().toString(16).slice(2).padEnd(64, '0'),
    pubkey: overrides.pubkey ?? PK_ALICE,
    created_at: overrides.created_at ?? 1_700_000_000,
    kind: overrides.kind ?? 1,
    tags: overrides.tags ?? [],
    content: overrides.content ?? '',
    sig: overrides.sig ?? 'f'.repeat(128),
  }
}

describe('Step 5b: Deep Archive Search', () => {
  beforeEach(() => {
    clearArchiveCache()
    useNostrStore.getState().resetUserState()
  })

  it('paginates author history backward via until across local/public relays and skips foreign authors', async () => {
    const evNewest = makeEvent({ id: '1'.repeat(64), created_at: 3000, content: 'newest' })
    const evMiddle = makeEvent({ id: '2'.repeat(64), created_at: 2000, content: 'middle' })
    const evOldest = makeEvent({ id: '3'.repeat(64), created_at: 1000, content: 'oldest' })
    const evForeign = makeEvent({
      id: '4'.repeat(64),
      pubkey: PK_OTHER,
      created_at: 2500,
      content: 'someone else',
    })

    const queryMock = vi
      .fn()
      .mockResolvedValueOnce([evNewest, evMiddle, evForeign])
      .mockResolvedValueOnce([evOldest, evMiddle])
      .mockResolvedValueOnce([])

    const result = await scanAuthorArchive({
      authorPubkey: PK_ALICE,
      relays: ['ws://127.0.0.1:4869', 'wss://relay.firewisp.de'],
      queryFn: queryMock,
      pageLimit: 50,
    })

    expect(result.relaysUsed).toEqual(['ws://127.0.0.1:4869', 'wss://relay.firewisp.de'])
    expect(result.pages).toBe(3)
    expect(result.reachedEnd).toBe(true)
    expect(result.cancelled).toBe(false)
    expect(result.oldestCreatedAt).toBe(1000)
    expect(result.events.map((e) => e.id)).toEqual([evNewest.id, evMiddle.id, evOldest.id])
    expect(queryMock).toHaveBeenNthCalledWith(
      2,
      ['ws://127.0.0.1:4869', 'wss://relay.firewisp.de'],
      expect.objectContaining({ until: 1999, authors: [PK_ALICE] }),
      expect.any(Number),
    )
  })

  it('stops cleanly when a relay ignores until and repeats existing events, and supports AbortSignal', async () => {
    const ev1 = makeEvent({ id: 'a'.repeat(64), created_at: 500 })
    const repeatMock = vi.fn().mockResolvedValue([ev1])
    const repeatRes = await scanAuthorArchive({
      authorPubkey: PK_ALICE,
      relays: ['wss://relay.firewisp.de'],
      queryFn: repeatMock,
      maxPages: 10,
    })
    expect(repeatRes.pages).toBe(2)
    expect(repeatRes.reachedEnd).toBe(true)

    const ctrl = new AbortController()
    const abortMock = vi.fn().mockImplementation(async () => {
      ctrl.abort()
      return [ev1]
    })
    const abortRes = await scanAuthorArchive({
      authorPubkey: PK_ALICE,
      relays: ['wss://relay.firewisp.de'],
      queryFn: abortMock,
      signal: ctrl.signal,
    })
    expect(abortRes.cancelled).toBe(true)
  })

  it('matches multi-word keywords and #hashtags offline over scanned archive notes', () => {
    const n1 = makeEvent({
      id: '1'.repeat(64),
      created_at: 200,
      content: 'Running a sovereign archival #relay for bitcoin nodes',
      tags: [['t', 'bitcoin']],
    })
    const n2 = makeEvent({
      id: '2'.repeat(64),
      created_at: 300,
      content: 'Just coffee #morning https://example.com/#bitcoin',
      tags: [],
    })

    expect(matchArchiveNotes([n1, n2], '').map((e) => e.id)).toEqual([n2.id, n1.id])
    expect(matchArchiveNotes([n1, n2], 'sovereign archival').map((e) => e.id)).toEqual([n1.id])
    expect(matchArchiveNotes([n1, n2], '#bitcoin').map((e) => e.id)).toEqual([n1.id])
    expect(matchArchiveNotes([n1, n2], 'relay #bitcoin').map((e) => e.id)).toEqual([n1.id])
  })

  it('caches scanned archives in memory and clears cache on soft logout', () => {
    setCachedArchive({
      authorPubkey: PK_ALICE,
      relayKey: 'wss://relay.firewisp.de',
      events: [makeEvent({ id: '9'.repeat(64) })],
      oldestCreatedAt: 1000,
      reachedEnd: true,
      scannedAt: Date.now(),
    })

    expect(getCachedArchive(PK_ALICE, 'wss://relay.firewisp.de')?.events).toHaveLength(1)
    useNostrStore.getState().resetUserSessionSoft()
    expect(getCachedArchive(PK_ALICE, 'wss://relay.firewisp.de')).toBeNull()
  })

  it('filters archive notes by photos, videos, web links, chronological oldest, most popular, most zapped, and reposts', () => {
    const skOrig = generateSecretKey()
    const pkOrig = getPublicKey(skOrig)
    const validInner = finalizeEvent(
      {
        kind: 1,
        created_at: 1_900_000_050,
        tags: [],
        content: 'Inner note with video https://example.com/clip.mp4',
      },
      skOrig,
    )
    const repostValid = makeEvent({
      id: 'aa'.repeat(32),
      kind: 6,
      created_at: 1_900_000_500,
      tags: [['e', validInner.id]],
      content: JSON.stringify(validInner),
    })
    const repostTampered = makeEvent({
      id: 'bb'.repeat(32),
      kind: 6,
      created_at: 1_900_000_450,
      tags: [['e', validInner.id]],
      content: JSON.stringify({ ...validInner, content: 'forged content' }),
    })

    expect(resolveArchiveDisplayEvent(repostValid).displayEvent?.id).toBe(validInner.id)
    expect(resolveArchiveDisplayEvent(repostTampered).displayEvent).toBeNull()
    expect(pkOrig).toHaveLength(64)

    const photoNote = makeEvent({
      id: '11'.repeat(32),
      created_at: 1_900_000_100,
      content: 'Photo link https://img.example.com/photo.jpg',
    })
    const videoNote = makeEvent({
      id: '22'.repeat(32),
      created_at: 1_900_000_200,
      content: 'Watch https://youtu.be/dQw4w9WgXcQ',
    })
    const webLinkNote = makeEvent({
      id: '33'.repeat(32),
      created_at: 1_900_000_300,
      content: 'Article https://bitcoin.org/en/',
    })

    const engagement = {
      zapSatsById: { [photoNote.id]: 1500, [videoNote.id]: 200 },
      reactionsById: { [webLinkNote.id]: 25 },
      repostsById: { [videoNote.id]: 3 },
      repliesById: {},
    }

    const baseOpts = {
      events: [webLinkNote, repostValid, photoNote, videoNote],
      query: '',
      mediaFilter: 'all' as const,
      repostFilter: 'all' as const,
      dateRange: 'any' as const,
      engagement,
      nowSec: 1_900_001_000,
    }

    expect(
      filterAndSortArchiveItems({ ...baseOpts, sortMode: 'oldest' }).map((i) => i.rawEvent.id),
    ).toEqual([photoNote.id, videoNote.id, webLinkNote.id, repostValid.id])

    expect(
      filterAndSortArchiveItems({ ...baseOpts, sortMode: 'most_zapped' })
        .slice(0, 2)
        .map((i) => i.rawEvent.id),
    ).toEqual([photoNote.id, videoNote.id])

    expect(
      filterAndSortArchiveItems({ ...baseOpts, sortMode: 'popular' })[0].rawEvent.id,
    ).toBe(photoNote.id)

    expect(
      filterAndSortArchiveItems({ ...baseOpts, sortMode: 'newest', mediaFilter: 'photos' }).map(
        (i) => i.rawEvent.id,
      ),
    ).toEqual([photoNote.id])

    expect(
      filterAndSortArchiveItems({ ...baseOpts, sortMode: 'newest', mediaFilter: 'videos' }).map(
        (i) => i.rawEvent.id,
      ),
    ).toEqual([repostValid.id, videoNote.id])

    expect(
      filterAndSortArchiveItems({ ...baseOpts, sortMode: 'newest', mediaFilter: 'links' }).map(
        (i) => i.rawEvent.id,
      ),
    ).toEqual([webLinkNote.id])

    expect(
      filterAndSortArchiveItems({ ...baseOpts, sortMode: 'newest', repostFilter: 'reposts' }).map(
        (i) => i.rawEvent.id,
      ),
    ).toEqual([repostValid.id])

    expect(
      filterAndSortArchiveItems({
        ...baseOpts,
        sortMode: 'newest',
        repostFilter: 'reposted_by_others',
      }).map((i) => i.rawEvent.id),
    ).toEqual([videoNote.id])

    expect(
      filterAndSortArchiveItems({ ...baseOpts, sortMode: 'newest', repostFilter: 'not_reposted' }).map(
        (i) => i.rawEvent.id,
      ),
    ).toEqual([webLinkNote.id, photoNote.id])
  })

  it('fetches and tallies archive engagement stats per note ID', async () => {
    const targetId = '55'.repeat(32)
    const react1 = makeEvent({ id: 'r1'.repeat(32), kind: 7, pubkey: PK_ALICE, tags: [['e', targetId]] })
    const reactDup = makeEvent({ id: 'r2'.repeat(32), kind: 7, pubkey: PK_ALICE, tags: [['e', targetId]] })
    const repost1 = makeEvent({ id: 'rp'.repeat(32), kind: 6, pubkey: PK_OTHER, tags: [['e', targetId]] })
    const reply1 = makeEvent({ id: 'cm'.repeat(32), kind: 1, pubkey: PK_OTHER, tags: [['e', targetId]] })

    const stats = await fetchArchiveEngagement({
      eventIds: [targetId],
      relays: ['wss://relay.firewisp.de'],
      queryFn: async () => [react1, reactDup, repost1, reply1],
    })

    expect(stats.reactionsById[targetId]).toBe(1)
    expect(stats.repostsById[targetId]).toBe(1)
    expect(stats.repliesById[targetId]).toBe(1)
  })
})
