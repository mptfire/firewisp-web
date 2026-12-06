import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Event } from 'nostr-tools/pure'
import { nostrPool } from '../nostr/pool'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'
import {
  addSearchHistoryItem,
  clearSearchHistory,
  EXTRA_NIP50_SEARCH_RELAYS,
  extractMatchingHashtags,
  filterAndSortSearchNotes,
  getSearchRelays,
  isReplyNoteEvent,
  loadSearchHistory,
  removeSearchHistoryItem,
  searchLiveStreams,
} from '../nostr/searchHelpers'
import type { LiveActivity } from '../nostr/nip53'

const PK_ME = '1'.repeat(64)
const PK_ALICE = 'a'.repeat(64)
const PK_BOB = 'b'.repeat(64)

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

function createMemStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    removeItem: (k: string) => {
      map.delete(k)
    },
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
  }
}

describe('Step 5: Notifications Load More & Search Overhaul', () => {
  const origLs = (globalThis as { localStorage?: Storage }).localStorage

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: createMemStorage(),
    })
    clearSearchHistory()
    useNostrStore.getState().resetUserState()
    useSettingsStore.getState().clearAllAccountSettings()
  })

  afterEach(() => {
    if (origLs === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: origLs,
      })
    }
  })

  it('paginates older notifications using until cursor, dedupes, skips self-authored, and sets noMoreOlderNotifications on empty', async () => {
    const initialNotif = makeEvent({
      id: '10'.repeat(32),
      pubkey: PK_ALICE,
      created_at: 1000,
      tags: [['p', PK_ME]],
      content: 'Initial reply',
    })
    const olderNotif = makeEvent({
      id: '20'.repeat(32),
      pubkey: PK_BOB,
      created_at: 800,
      tags: [['p', PK_ME]],
      content: 'Older reply',
    })
    const selfNotif = makeEvent({
      id: '30'.repeat(32),
      pubkey: PK_ME,
      created_at: 750,
      tags: [['p', PK_ME]],
      content: 'Self note',
    })

    useNostrStore.setState({
      events: { [initialNotif.id]: initialNotif },
      notificationIds: [initialNotif.id],
      oldestNotificationCursor: null,
      noMoreOlderNotifications: false,
      loadingOlderNotifications: false,
    })

    const querySpy = vi
      .spyOn(nostrPool, 'query')
      .mockResolvedValueOnce([olderNotif, selfNotif, initialNotif])
      .mockResolvedValueOnce([])

    const added = await useNostrStore.getState().loadOlderNotifications(PK_ME)
    expect(added).toBe(1)
    expect(querySpy).toHaveBeenNthCalledWith(
      1,
      expect.any(Array),
      expect.objectContaining({ until: 999, '#p': [PK_ME] }),
      5000,
    )
    expect(useNostrStore.getState().notificationIds).toEqual([initialNotif.id, olderNotif.id])
    expect(useNostrStore.getState().noMoreOlderNotifications).toBe(false)

    const addedEmpty = await useNostrStore.getState().loadOlderNotifications(PK_ME)
    expect(addedEmpty).toBe(0)
    expect(querySpy).toHaveBeenNthCalledWith(
      2,
      expect.any(Array),
      expect.objectContaining({ until: 749, '#p': [PK_ME] }),
      5000,
    )
    expect(useNostrStore.getState().noMoreOlderNotifications).toBe(true)

    querySpy.mockRestore()
  })

  it('includes extra NIP-50 search relays when strictRelayOnly is false and blocks them when true', () => {
    const base = ['wss://relay.firewisp.de', 'wss://relay.damus.io']
    const expanded = getSearchRelays(base, false)
    for (const r of EXTRA_NIP50_SEARCH_RELAYS) {
      expect(expanded).toContain(r)
    }

    const strict = getSearchRelays(base, true)
    expect(strict).toEqual(base)
    for (const r of EXTRA_NIP50_SEARCH_RELAYS) {
      expect(strict).not.toContain(r)
    }
  })

  it('extracts matching hashtags from events + followedHashtags ranked by exactness and frequency', () => {
    const ev1 = makeEvent({ content: 'Hello #bitcoin #nostr', tags: [['t', 'bitcoin']] })
    const ev2 = makeEvent({ content: 'More #bitcoin news #bitcoindev', tags: [] })
    const hits = extractMatchingHashtags('bit', [ev1, ev2], ['lightning', 'bitcoin'])

    expect(hits.map((h) => h.tag)).toEqual(['bitcoin', 'bitcoindev'])
    expect(hits[0]).toEqual({ tag: 'bitcoin', count: 2, isFollowed: true })
  })

  it('filters search notes by author, date range, and media, and sorts by recent vs popular', () => {
    const now = 2_000_000_000
    const imgEv = makeEvent({
      id: 'a1'.repeat(32),
      pubkey: PK_ALICE,
      created_at: now - 3600,
      content: 'Photo https://example.com/pic.jpg',
    })
    const vidEv = makeEvent({
      id: 'b2'.repeat(32),
      pubkey: PK_BOB,
      created_at: now - 2 * 86_400,
      content: 'Video https://example.com/clip.mp4',
    })
    const oldTextEv = makeEvent({
      id: 'c3'.repeat(32),
      pubkey: PK_ALICE,
      created_at: now - 20 * 86_400,
      content: 'Old text post',
    })

    const profiles = {
      [PK_ALICE]: { display_name: 'Alice Satoshi' },
      [PK_BOB]: { name: 'bob' },
    }
    const engagement = {
      zapTotalsSats: { [vidEv.id]: 500, [imgEv.id]: 10 },
      reactionCounts: { [vidEv.id]: 5 },
      repostCounts: {},
      replyCounts: {},
      quoteCounts: {},
    }

    expect(
      filterAndSortSearchNotes({
        events: [oldTextEv, vidEv, imgEv],
        authorFilter: 'alice',
        profiles,
        nowSec: now,
      }).map((e) => e.id),
    ).toEqual([imgEv.id, oldTextEv.id])

    expect(
      filterAndSortSearchNotes({
        events: [oldTextEv, vidEv, imgEv],
        dateRange: '7d',
        mediaFilter: 'videos',
        profiles,
        nowSec: now,
      }).map((e) => e.id),
    ).toEqual([vidEv.id])

    expect(
      filterAndSortSearchNotes({
        events: [imgEv, vidEv],
        sortMode: 'popular',
        profiles,
        engagement,
        nowSec: now,
      }).map((e) => e.id),
    ).toEqual([vidEv.id, imgEv.id])
  })

  it('searches and ranks live streams with active live broadcasts first', () => {
    const ended: LiveActivity = {
      eventId: 'e1'.repeat(32),
      dTag: 'stream-ended',
      hostPubkey: PK_ALICE,
      title: 'Bitcoin Deep Dive Archive',
      status: 'ended',
      currentParticipants: 0,
      participants: [],
      relayHints: [],
      createdAt: 200,
    }
    const active: LiveActivity = {
      eventId: 'e2'.repeat(32),
      dTag: 'stream-live',
      hostPubkey: PK_BOB,
      title: 'Sovereign Nostr Workshop',
      status: 'live',
      hashtags: ['bitcoin'],
      currentParticipants: 42,
      participants: [],
      relayHints: [],
      createdAt: 100,
    }

    const res = searchLiveStreams('bitcoin', [ended, active], {})
    expect(res.map((s) => s.dTag)).toEqual(['stream-live', 'stream-ended'])
  })

  it('persists, removes, and clears local search history cleanly', () => {
    addSearchHistoryItem('bitcoin')
    addSearchHistoryItem('Fire Wisp')
    const afterDedupe = addSearchHistoryItem('BITCOIN')
    expect(afterDedupe).toEqual(['BITCOIN', 'Fire Wisp'])
    expect(loadSearchHistory()).toEqual(['BITCOIN', 'Fire Wisp'])

    const afterRemove = removeSearchHistoryItem('fire wisp')
    expect(afterRemove).toEqual(['BITCOIN'])

    clearSearchHistory()
    expect(loadSearchHistory()).toEqual([])
  })

  it('classifies NIP-10 replies & NIP-22 comments cleanly and filters Search notes by replyFilter', () => {
    const rootEv = makeEvent({ id: 'r1'.repeat(32), kind: 1, tags: [] })
    const mentionOnlyEv = makeEvent({
      id: 'm1'.repeat(32),
      kind: 1,
      tags: [['e', '0'.repeat(64), '', 'mention']],
    })
    const quoteOnlyEv = makeEvent({
      id: 'q1'.repeat(32),
      kind: 1,
      tags: [['e', '0'.repeat(64), '', 'quote']],
    })
    const replyEv = makeEvent({
      id: 'y1'.repeat(32),
      kind: 1,
      tags: [['e', '0'.repeat(64), '', 'reply']],
    })
    const unmarkedReplyEv = makeEvent({
      id: 'u1'.repeat(32),
      kind: 1,
      tags: [['e', '0'.repeat(64)]],
    })
    const commentEv = makeEvent({ id: 'c1'.repeat(32), kind: 1111, tags: [] })
    const repostEv = makeEvent({
      id: 'p1'.repeat(32),
      kind: 6,
      tags: [['e', '0'.repeat(64)]],
    })

    expect(isReplyNoteEvent(rootEv)).toBe(false)
    expect(isReplyNoteEvent(mentionOnlyEv)).toBe(false)
    expect(isReplyNoteEvent(quoteOnlyEv)).toBe(false)
    expect(isReplyNoteEvent(replyEv)).toBe(true)
    expect(isReplyNoteEvent(unmarkedReplyEv)).toBe(true)
    expect(isReplyNoteEvent(commentEv)).toBe(true)
    expect(isReplyNoteEvent(repostEv)).toBe(false)

    const allEvents = [rootEv, mentionOnlyEv, replyEv, commentEv]
    expect(
      filterAndSortSearchNotes({ events: allEvents, profiles: {}, replyFilter: 'all' }).map(
        (e) => e.id,
      ),
    ).toEqual([rootEv.id, mentionOnlyEv.id, replyEv.id, commentEv.id])
    expect(
      filterAndSortSearchNotes({ events: allEvents, profiles: {}, replyFilter: 'notes_only' }).map(
        (e) => e.id,
      ),
    ).toEqual([rootEv.id, mentionOnlyEv.id])
    expect(
      filterAndSortSearchNotes({
        events: allEvents,
        profiles: {},
        replyFilter: 'replies_only',
      }).map((e) => e.id),
    ).toEqual([replyEv.id, commentEv.id])
  })
})
