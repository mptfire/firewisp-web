import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as nip19 from 'nostr-tools/nip19'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import {
  ARCHIVE_HISTORY_RELAYS,
  ARCHIVE_SEARCH_KINDS,
  buildArchiveExportFilename,
  clearArchiveCache,
  computeArchiveQueryBounds,
  computeArchiveScanSince,
  estimateBlockHeightFromTimestamp,
  exportArchiveAsJsonl,
  exportArchiveAsText,
  extractArchiveYears,
  fetchArchiveEngagement,
  filterAndSortArchiveItems,
  getCachedArchive,
  isBoundsCovered,
  matchArchiveNotes,
  mergeAuthorArchiveRelays,
  parseBlockHeightFilter,
  resolveArchiveDisplayEvent,
  scanAuthorArchive,
  setCachedArchive,
} from '../nostr/archiveSearch'
import {
  findMatchingProfiles,
  normalizeSearchText,
  resolveAuthorFromProfiles,
} from '../nostr/profileSearch'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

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

  it('paginates each relay independently so sparse old relays never skip recent years on archival relays', async () => {
    const evNewest = makeEvent({ id: '1'.repeat(64), created_at: 3000, content: 'newest' })
    const evMiddle = makeEvent({ id: '2'.repeat(64), created_at: 2000, content: 'middle' })
    const evOldest = makeEvent({ id: '3'.repeat(64), created_at: 1000, content: 'oldest' })
    const evForeign = makeEvent({
      id: '4'.repeat(64),
      pubkey: PK_OTHER,
      created_at: 2500,
      content: 'someone else',
    })

    const queryMock = vi.fn().mockImplementation(async (relays: string[], filter: { until?: number }) => {
      const u = filter.until
      if (relays[0] === 'ws://127.0.0.1:4869') {
        if (u === undefined) return [evNewest, evMiddle, evForeign]
        if (u === 1999) return [evOldest, evMiddle]
        return []
      }
      if (relays[0] === 'wss://relay.firewisp.de') {
        if (u === undefined) return [evNewest]
        return []
      }
      return []
    })

    const result = await scanAuthorArchive({
      authorPubkey: PK_ALICE,
      relays: ['ws://127.0.0.1:4869', 'wss://relay.firewisp.de'],
      queryFn: queryMock,
      pageLimit: 50,
    })

    expect(result.relaysUsed).toEqual(['ws://127.0.0.1:4869', 'wss://relay.firewisp.de'])
    expect(result.pages).toBe(5)
    expect(result.reachedEnd).toBe(true)
    expect(result.cancelled).toBe(false)
    expect(result.oldestCreatedAt).toBe(1000)
    expect(result.events.map((e) => e.id)).toEqual([evNewest.id, evMiddle.id, evOldest.id])
    expect(queryMock).toHaveBeenCalledWith(
      ['ws://127.0.0.1:4869'],
      expect.objectContaining({ until: 1999, authors: [PK_ALICE] }),
      expect.any(Number),
    )

    // Regression: sparse relay with Feb 2023 event must NOT skip Dec 2025 on archival relay
    const tsDec2026 = Math.floor(Date.UTC(2026, 11, 6) / 1000)
    const tsDec2025 = Math.floor(Date.UTC(2025, 11, 15) / 1000)
    const tsFeb2023 = Math.floor(Date.UTC(2023, 1, 10) / 1000)

    const evDec2026 = makeEvent({ id: 'aa'.repeat(32), created_at: tsDec2026, content: 'Dec 2026' })
    const evDec2025 = makeEvent({
      id: 'bb'.repeat(32),
      created_at: tsDec2025,
      content: 'Extensionless Blossom https://blossom.firewisp.de/' + '9'.repeat(64),
    })
    const evFeb2023 = makeEvent({ id: 'cc'.repeat(32), created_at: tsFeb2023, content: 'Feb 2023' })

    const multiRelayRes = await scanAuthorArchive({
      authorPubkey: PK_ALICE,
      relays: ['wss://sparse.example.com', 'wss://archive.example.com'],
      queryFn: async (relays, filter) => {
        if (relays[0] === 'wss://sparse.example.com') {
          return filter.until === undefined ? [evFeb2023] : []
        }
        if (filter.until === undefined) return [evDec2026]
        if (filter.until === tsDec2026 - 1) return [evDec2025]
        return []
      },
    })
    expect(multiRelayRes.events.map((e) => e.id)).toEqual([evDec2026.id, evDec2025.id, evFeb2023.id])

    const dec2025Media = filterAndSortArchiveItems({
      events: multiRelayRes.events,
      query: '',
      sortMode: 'newest',
      mediaFilter: 'media',
      repostFilter: 'all',
      dateRange: 'any',
      year: 2025,
      month: 12,
    })
    expect(dec2025Media.map((i) => i.rawEvent.id)).toEqual([evDec2025.id])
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

  it('filters archive notes by calendar year, month, and exact or estimated Bitcoin block height', () => {
    expect(parseBlockHeightFilter('840,000')).toEqual({ min: 840_000, max: 840_000 })
    expect(parseBlockHeightFilter('840000-880000')).toEqual({ min: 840_000, max: 880_000 })
    expect(parseBlockHeightFilter('840000..880000')).toEqual({ min: 840_000, max: 880_000 })
    expect(parseBlockHeightFilter('840000+')).toEqual({ min: 840_000, max: null })
    expect(parseBlockHeightFilter('<=880000')).toEqual({ min: null, max: 880_000 })
    expect(parseBlockHeightFilter('not-a-block')).toBeNull()

    const ts2024Apr = Math.floor(Date.UTC(2024, 3, 20, 12, 0, 0) / 1000) // Apr 2024 (~block 840000)
    const ts2024May = Math.floor(Date.UTC(2024, 4, 15, 12, 0, 0) / 1000) // May 2024
    const ts2025Jan = Math.floor(Date.UTC(2025, 0, 20, 12, 0, 0) / 1000) // Jan 2025 (~block 880000)

    const tagged2024 = makeEvent({
      id: 'd1'.repeat(32),
      created_at: ts2024Apr,
      tags: [['blockheight', '840000']],
      content: 'Halving day block',
    })
    const untagged2024May = makeEvent({
      id: 'd2'.repeat(32),
      created_at: ts2024May,
      tags: [],
      content: 'Untagged May 2024 note',
    })
    const tagged2025 = makeEvent({
      id: 'd3'.repeat(32),
      created_at: ts2025Jan,
      tags: [['blockheight', '880100']],
      content: 'Jan 2025 note',
    })

    const allEvents = [tagged2024, untagged2024May, tagged2025]
    expect(extractArchiveYears(allEvents)).toEqual([2025, 2024])

    const year = new Date(ts2024Apr * 1000).getFullYear()
    const monthApr = new Date(ts2024Apr * 1000).getMonth() + 1

    const byYear = filterAndSortArchiveItems({
      events: allEvents,
      query: '',
      sortMode: 'newest',
      mediaFilter: 'all',
      repostFilter: 'all',
      dateRange: 'any',
      year,
    })
    expect(byYear.map((i) => i.rawEvent.id)).toEqual([untagged2024May.id, tagged2024.id])

    const byMonth = filterAndSortArchiveItems({
      events: allEvents,
      query: '',
      sortMode: 'newest',
      mediaFilter: 'all',
      repostFilter: 'all',
      dateRange: 'any',
      year,
      month: monthApr,
    })
    expect(byMonth.map((i) => i.rawEvent.id)).toEqual([tagged2024.id])

    const strictBlock = filterAndSortArchiveItems({
      events: allEvents,
      query: '',
      sortMode: 'newest',
      mediaFilter: 'all',
      repostFilter: 'all',
      dateRange: 'any',
      blockHeightFilter: '839000-860000',
      estimateUntaggedBlocks: false,
    })
    expect(strictBlock.map((i) => i.rawEvent.id)).toEqual([tagged2024.id])

    const estBlockMay = estimateBlockHeightFromTimestamp(ts2024May)
    expect(estBlockMay).toBeGreaterThan(840_000)
    expect(estBlockMay).toBeLessThan(860_000)

    const estimatedBlock = filterAndSortArchiveItems({
      events: allEvents,
      query: '',
      sortMode: 'newest',
      mediaFilter: 'all',
      repostFilter: 'all',
      dateRange: 'any',
      blockHeightFilter: '839000-860000',
      estimateUntaggedBlocks: true,
    })
    expect(estimatedBlock.map((i) => i.rawEvent.id)).toEqual([untagged2024May.id, tagged2024.id])
  })

  it('filters prev_year strictly by calendar year, resumes older scans with startUntil, and exports JSONL/TXT', async () => {
    const tsDec2026 = Math.floor(Date.UTC(2026, 11, 6, 12, 0, 0) / 1000)
    const tsMay2025 = Math.floor(Date.UTC(2025, 4, 10, 12, 0, 0) / 1000)

    const todayEv = makeEvent({
      id: 'e1'.repeat(32),
      created_at: tsDec2026,
      tags: [['blockheight', '920000']],
      content: 'Note from today',
    })
    const prevYearEv = makeEvent({
      id: 'e2'.repeat(32),
      created_at: tsMay2025,
      content: 'Note from May 2025',
    })

    const prevYearOnly = filterAndSortArchiveItems({
      events: [todayEv, prevYearEv],
      query: '',
      sortMode: 'newest',
      mediaFilter: 'all',
      repostFilter: 'all',
      dateRange: 'prev_year',
      nowSec: tsDec2026,
    })
    expect(prevYearOnly.map((i) => i.rawEvent.id)).toEqual([prevYearEv.id])

    const queryMock = vi.fn().mockResolvedValueOnce([prevYearEv]).mockResolvedValueOnce([])
    const resumed = await scanAuthorArchive({
      authorPubkey: PK_ALICE,
      relays: ['wss://relay.firewisp.de'],
      initialEvents: [todayEv],
      startUntil: todayEv.created_at - 1,
      queryFn: queryMock,
    })
    expect(resumed.events.map((e) => e.id)).toEqual([todayEv.id, prevYearEv.id])
    expect(queryMock).toHaveBeenNthCalledWith(
      1,
      ['wss://relay.firewisp.de'],
      expect.objectContaining({ until: todayEv.created_at - 1 }),
      expect.any(Number),
    )

    const exportedItems = filterAndSortArchiveItems({
      events: [todayEv, prevYearEv],
      query: '',
      sortMode: 'newest',
      mediaFilter: 'all',
      repostFilter: 'all',
      dateRange: 'any',
    })
    const jsonl = exportArchiveAsJsonl(exportedItems)
    expect(jsonl.split('\n')).toHaveLength(2)
    expect(JSON.parse(jsonl.split('\n')[0]).id).toBe(todayEv.id)

    const txt = exportArchiveAsText(exportedItems)
    expect(txt).toContain('Block #920000')
    expect(txt).toContain('Note from today')
    expect(txt).toContain('Note from May 2025')

    expect(
      buildArchiveExportFilename('jsonl', { year: '2025', month: '5', query: 'Bitcoin #nostr' }),
    ).toBe('firewisp-archive-2025-05-bitcoin-nostr.jsonl')
  })

  it('filters archive items by npub, hex pubkey, or person name across authors, reposts, p-tags, and inline mentions', () => {
    const skOrig = generateSecretKey()
    const pkOrig = getPublicKey(skOrig)
    const npubOrig = nip19.npubEncode(pkOrig)

    const innerFromOrig = finalizeEvent(
      {
        kind: 1,
        created_at: 1_900_000_050,
        tags: [],
        content: 'Inner post from original author',
      },
      skOrig,
    )
    const repostByAlice = makeEvent({
      id: 'f1'.repeat(32),
      pubkey: PK_ALICE,
      kind: 6,
      created_at: 1_900_000_300,
      tags: [
        ['e', innerFromOrig.id],
        ['p', pkOrig],
      ],
      content: JSON.stringify(innerFromOrig),
    })
    const replyToOrig = makeEvent({
      id: 'f2'.repeat(32),
      pubkey: PK_ALICE,
      created_at: 1_900_000_200,
      tags: [['p', pkOrig]],
      content: 'Great point!',
    })
    const mentionOrig = makeEvent({
      id: 'f3'.repeat(32),
      pubkey: PK_ALICE,
      created_at: 1_900_000_150,
      tags: [],
      content: `Shoutout to nostr:${npubOrig}`,
    })
    const unrelatedNote = makeEvent({
      id: 'f4'.repeat(32),
      pubkey: PK_ALICE,
      created_at: 1_900_000_100,
      tags: [],
      content: 'Just cooking dinner',
    })

    const byNpub = filterAndSortArchiveItems({
      events: [repostByAlice, replyToOrig, mentionOrig, unrelatedNote],
      query: '',
      sortMode: 'newest',
      mediaFilter: 'all',
      repostFilter: 'all',
      dateRange: 'any',
      personFilter: npubOrig,
    })
    expect(byNpub.map((i) => i.rawEvent.id)).toEqual([
      repostByAlice.id,
      replyToOrig.id,
      mentionOrig.id,
    ])

    const byName = filterAndSortArchiveItems({
      events: [repostByAlice, replyToOrig, mentionOrig, unrelatedNote],
      query: '',
      sortMode: 'newest',
      mediaFilter: 'all',
      repostFilter: 'all',
      dateRange: 'any',
      personFilter: 'satoshi',
      profiles: {
        [pkOrig]: { display_name: 'Hal Satoshi' },
      },
    })
    expect(byName.map((i) => i.rawEvent.id)).toEqual([
      repostByAlice.id,
      replyToOrig.id,
      mentionOrig.id,
    ])
  })

  it('includes NIP-71 video kinds 21 and 22 in archive scan kinds and filters extensionless Blossom videos accurately', () => {
    expect(ARCHIVE_SEARCH_KINDS).toContain(21)
    expect(ARCHIVE_SEARCH_KINDS).toContain(22)

    const blossomVideoHash = '9'.repeat(64)
    const nip71VideoEv = makeEvent({
      id: 'aa'.repeat(32),
      kind: 21,
      created_at: 1_900_000_400,
      content: `Check out https://blossom.primal.net/${blossomVideoHash}`,
      tags: [['imeta', `url https://blossom.primal.net/${blossomVideoHash}`]],
    })

    const videoMatches = filterAndSortArchiveItems({
      events: [nip71VideoEv],
      query: '',
      sortMode: 'newest',
      mediaFilter: 'videos',
      repostFilter: 'all',
      dateRange: 'any',
    })
    expect(videoMatches.map((i) => i.rawEvent.id)).toEqual([nip71VideoEv.id])

    const photoMatches = filterAndSortArchiveItems({
      events: [nip71VideoEv],
      query: '',
      sortMode: 'newest',
      mediaFilter: 'photos',
      repostFilter: 'all',
      dateRange: 'any',
    })
    expect(photoMatches).toEqual([])
  })

  it('normalizes stylized Unicode names like 𝕞ptf for archive author lookup and person filtering', () => {
    expect(normalizeSearchText('𝕞ptf')).toBe('mptf')

    const profiles = {
      [PK_OTHER]: { display_name: '𝕞ptf', name: 'mptf_fan' },
      [PK_ALICE]: { display_name: '𝕞ptf', name: 'mptf' },
    }
    const matches = findMatchingProfiles('mptf', profiles, { myPubkey: PK_ALICE })
    expect(matches.map((m) => m.pubkey)).toEqual([PK_ALICE, PK_OTHER])
    expect(resolveAuthorFromProfiles('@mptf', profiles, { myPubkey: PK_ALICE })).toBe(PK_ALICE)

    const taggedNote = makeEvent({
      id: 'bb'.repeat(32),
      pubkey: PK_OTHER,
      created_at: 1_900_000_500,
      tags: [['p', PK_ALICE]],
      content: 'Shoutout',
    })
    const otherNote = makeEvent({
      id: 'bc'.repeat(32),
      pubkey: PK_OTHER,
      created_at: 1_900_000_400,
      tags: [],
      content: 'Unrelated',
    })
    const personMatches = filterAndSortArchiveItems({
      events: [taggedNote, otherNote],
      query: '',
      sortMode: 'newest',
      mediaFilter: 'all',
      repostFilter: 'all',
      dateRange: 'any',
      personFilter: 'mptf',
      profiles: {
        [PK_ALICE]: { display_name: '𝕞ptf' },
      },
    })
    expect(personMatches.map((i) => i.rawEvent.id)).toEqual([taggedNote.id])
  })

  it('keeps existing notes and merges new + older events on additive deeper rescan (mergeWithExisting)', async () => {
    const existingEv = makeEvent({
      id: 'cc'.repeat(32),
      created_at: 1_750_000_000,
      content: 'Existing archive note',
    })
    const newerEv = makeEvent({
      id: 'cd'.repeat(32),
      created_at: 1_800_000_000,
      content: 'Brand new note since last scan',
    })
    const olderEv = makeEvent({
      id: 'ce'.repeat(32),
      created_at: 1_650_000_000,
      content: 'Deeper older note from relay',
    })

    const queryMock = vi
      .fn()
      .mockResolvedValueOnce([newerEv, existingEv, olderEv])
      .mockResolvedValueOnce([])

    const res = await scanAuthorArchive({
      authorPubkey: PK_ALICE,
      relays: ['wss://relay.firewisp.de'],
      initialEvents: [existingEv],
      mergeWithExisting: true,
      queryFn: queryMock,
    })

    expect(queryMock).toHaveBeenNthCalledWith(
      1,
      ['wss://relay.firewisp.de'],
      expect.not.objectContaining({ until: existingEv.created_at - 1 }),
      expect.any(Number),
    )
    expect(res.events.map((e) => e.id)).toEqual([newerEv.id, existingEv.id, olderEv.id])
  })

  it('merges sanitized author NIP-65 outbox relays and historical archives while enforcing strictRelayOnly', () => {
    const merged = mergeAuthorArchiveRelays({
      configuredRelays: ['ws://127.0.0.1:4869', 'wss://relay.firewisp.de'],
      authorWriteRelays: [
        'wss://author.archive.example',
        'ws://127.0.0.1:8080',
        'wss://192.168.1.5:4869',
        'wss://purplepag.es',
      ],
      includePublicArchives: false,
      strictRelayOnly: false,
    })

    expect(merged.addedAuthorRelays).toEqual(['wss://author.archive.example'])
    expect(merged.addedPublicArchives).toEqual([])
    expect(merged.relays).toEqual([
      'wss://author.archive.example',
      'ws://127.0.0.1:4869',
      'wss://relay.firewisp.de',
    ])

    const deepMerged = mergeAuthorArchiveRelays({
      configuredRelays: ['wss://relay.firewisp.de'],
      authorWriteRelays: ['wss://author.archive.example'],
      includePublicArchives: true,
      strictRelayOnly: false,
    })
    expect(deepMerged.addedPublicArchives).toEqual([...ARCHIVE_HISTORY_RELAYS])
    expect(deepMerged.relays).toContain('wss://relay.nostr.band')
    // Regression guard: nostr.wine is paywalled (NIP-11 payment_required: true) with
    // created_at_upper_limit: 300, so unauthenticated clients see only the last five
    // minutes. It can never serve deep-archive history and must not come back.
    expect(deepMerged.relays).not.toContain('wss://nostr.wine')

    const strictMerged = mergeAuthorArchiveRelays({
      configuredRelays: ['ws://127.0.0.1:4869', 'wss://relay.firewisp.de'],
      authorWriteRelays: ['wss://author.archive.example'],
      includePublicArchives: true,
      strictRelayOnly: true,
    })
    expect(strictMerged.addedAuthorRelays).toEqual([])
    expect(strictMerged.addedPublicArchives).toEqual([])
    expect(strictMerged.relays).toEqual(['ws://127.0.0.1:4869', 'wss://relay.firewisp.de'])
  })

  it('computes scan since horizons from timeframe or older selected year and tracks relay progress', async () => {
    const nowDec2026 = Math.floor(Date.UTC(2026, 11, 6, 12, 0, 0) / 1000)
    expect(computeArchiveScanSince('current_year', null, nowDec2026)).toBe(
      Math.floor(Date.UTC(2026, 0, 1, 0, 0, 0) / 1000),
    )
    expect(computeArchiveScanSince('last_2_years', null, nowDec2026)).toBe(
      Math.floor(Date.UTC(2025, 0, 1, 0, 0, 0) / 1000),
    )
    expect(computeArchiveScanSince('last_3_years', null, nowDec2026)).toBe(
      Math.floor(Date.UTC(2024, 0, 1, 0, 0, 0) / 1000),
    )
    expect(computeArchiveScanSince('all_history', 2022, nowDec2026)).toBeUndefined()
    expect(computeArchiveScanSince('current_year', 2022, nowDec2026)).toBe(
      Math.floor(Date.UTC(2022, 0, 1, 0, 0, 0) / 1000),
    )

    const since2026 = Math.floor(Date.UTC(2026, 0, 1, 0, 0, 0) / 1000)
    const evIn2026 = makeEvent({
      id: 'd8'.repeat(32),
      created_at: since2026 + 3600,
      content: 'In 2026',
    })
    const evAtBoundary = makeEvent({
      id: 'd9'.repeat(32),
      created_at: since2026 - 10,
      content: 'Before horizon',
    })
    const queryMock = vi.fn().mockResolvedValueOnce([evIn2026, evAtBoundary])
    const progresses: Array<{ completedRelays?: number; totalRelays?: number; phase: string }> = []

    const res = await scanAuthorArchive({
      authorPubkey: PK_ALICE,
      relays: ['wss://relay.firewisp.de'],
      since: since2026,
      queryFn: queryMock,
      onProgress: (p) => progresses.push(p),
    })

    expect(queryMock).toHaveBeenCalledTimes(1)
    expect(queryMock).toHaveBeenCalledWith(
      ['wss://relay.firewisp.de'],
      expect.objectContaining({ since: since2026 }),
      expect.any(Number),
    )
    expect(res.reachedEnd).toBe(false)
    expect(progresses[progresses.length - 1]).toMatchObject({
      phase: 'done',
      completedRelays: 1,
      totalRelays: 1,
    })
  })

  it('computes targeted query bounds from existing Year/Month/Date Window filters and checks interval coverage', () => {
    const nowDec2026 = Math.floor(Date.UTC(2026, 11, 6, 12, 0, 0) / 1000)
    const DAY = 86_400

    const cur2026 = computeArchiveQueryBounds({ dateRange: 'any', year: 2026, nowSec: nowDec2026 })
    expect(cur2026.label).toBe('2026')
    expect(cur2026.isHistorical).toBe(false)
    expect(cur2026.until).toBeUndefined()
    expect(cur2026.since).toBe(Math.floor(Date.UTC(2026, 0, 1, 0, 0, 0) / 1000) - DAY)

    const y2023 = computeArchiveQueryBounds({ dateRange: 'any', year: 2023, nowSec: nowDec2026 })
    expect(y2023.label).toBe('2023')
    expect(y2023.isHistorical).toBe(true)
    expect(y2023.since).toBe(Math.floor(Date.UTC(2023, 0, 1, 0, 0, 0) / 1000) - DAY)
    expect(y2023.until).toBe(Math.floor(Date.UTC(2024, 0, 1, 0, 0, 0) / 1000) + DAY)

    const mar2023 = computeArchiveQueryBounds({
      dateRange: 'any',
      year: 2023,
      month: 3,
      nowSec: nowDec2026,
    })
    expect(mar2023.label).toBe('Mar 2023')
    expect(mar2023.isHistorical).toBe(true)
    expect(mar2023.since).toBe(Math.floor(Date.UTC(2023, 2, 1, 0, 0, 0) / 1000) - DAY)
    expect(mar2023.until).toBe(Math.floor(Date.UTC(2023, 3, 1, 0, 0, 0) / 1000) + DAY)

    const rolling30d = computeArchiveQueryBounds({ dateRange: '30d', nowSec: nowDec2026 })
    expect(rolling30d.label).toBe('past 30d')
    expect(rolling30d.until).toBeUndefined()
    expect(rolling30d.since).toBe(nowDec2026 - 30 * DAY - 3600)

    const allHist = computeArchiveQueryBounds({ dateRange: 'any', year: null, nowSec: nowDec2026 })
    expect(allHist).toEqual({
      since: undefined,
      until: undefined,
      label: 'all history',
      isHistorical: true,
    })

    const covered2026 = [{ since: cur2026.since ?? null, until: null }]
    expect(isBoundsCovered(covered2026, cur2026)).toBe(true)
    expect(isBoundsCovered(covered2026, rolling30d)).toBe(true)
    expect(isBoundsCovered(covered2026, y2023)).toBe(false)
    expect(isBoundsCovered(covered2026, allHist)).toBe(false)

    const covered2023 = [{ since: y2023.since ?? null, until: y2023.until ?? null }]
    expect(isBoundsCovered(covered2023, mar2023)).toBe(true)
    expect(isBoundsCovered(covered2023, cur2026)).toBe(false)

    const coveredAll = [{ since: null, until: null }]
    expect(isBoundsCovered(coveredAll, allHist)).toBe(true)
    expect(isBoundsCovered(coveredAll, y2023)).toBe(true)
  })

  it('validates and isolates personal archivalRelay per account in useSettingsStore', () => {
    const prevStorage = globalThis.localStorage
    const mem = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => mem.get(k) ?? null,
        setItem: (k: string, v: string) => {
          mem.set(k, v)
        },
        removeItem: (k: string) => {
          mem.delete(k)
        },
        clear: () => {
          mem.clear()
        },
        key: (i: number) => [...mem.keys()][i] ?? null,
        get length() {
          return mem.size
        },
      },
    })

    try {
      const settings = useSettingsStore.getState()
      settings.clearAllAccountSettings()

      settings.switchSettingsAccount(PK_ALICE)
      expect(useSettingsStore.getState().archivalRelay).toBe('')
      expect(settings.setArchivalRelay('http://insecure.example')).toBe(false)
      expect(settings.setArchivalRelay('wss://archive.example.com/')).toBe(true)
      expect(useSettingsStore.getState().archivalRelay).toBe('wss://archive.example.com')

      settings.switchSettingsAccount(PK_OTHER)
      expect(useSettingsStore.getState().archivalRelay).toBe('')
      expect(settings.setArchivalRelay('ws://127.0.0.1:4869')).toBe(true)
      expect(useSettingsStore.getState().archivalRelay).toBe('ws://127.0.0.1:4869')

      settings.switchSettingsAccount(PK_ALICE)
      expect(useSettingsStore.getState().archivalRelay).toBe('wss://archive.example.com')

      expect(settings.setArchivalRelay('')).toBe(true)
      expect(useSettingsStore.getState().archivalRelay).toBe('')
      settings.clearAllAccountSettings()
    } finally {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: prevStorage,
      })
    }
  })

  it('filters Archival Search results by replyFilter across root notes, NIP-10 replies, NIP-22 comments, and reposts', () => {
    const rootNote = makeEvent({
      id: 'a1'.repeat(32),
      kind: 1,
      created_at: 4000,
      tags: [],
      content: 'Original root thought',
    })
    const nip10Reply = makeEvent({
      id: 'a2'.repeat(32),
      kind: 1,
      created_at: 3000,
      tags: [['e', 'f'.repeat(64), '', 'reply']],
      content: 'Direct reply in thread',
    })
    const nip22Comment = makeEvent({
      id: 'a3'.repeat(32),
      kind: 1111,
      created_at: 2000,
      tags: [['e', 'e'.repeat(64)]],
      content: 'Comment event',
    })
    const repostEvent = makeEvent({
      id: 'a4'.repeat(32),
      kind: 6,
      created_at: 1000,
      tags: [['e', 'd'.repeat(64)]],
      content: '',
    })

    const base = {
      events: [rootNote, nip10Reply, nip22Comment, repostEvent],
      query: '',
      sortMode: 'newest' as const,
      mediaFilter: 'all' as const,
      repostFilter: 'all' as const,
      dateRange: 'any' as const,
    }

    expect(filterAndSortArchiveItems({ ...base, replyFilter: 'all' }).map((i) => i.rawEvent.id)).toEqual([
      rootNote.id,
      nip10Reply.id,
      nip22Comment.id,
      repostEvent.id,
    ])
    expect(
      filterAndSortArchiveItems({ ...base, replyFilter: 'notes_only' }).map((i) => i.rawEvent.id),
    ).toEqual([rootNote.id, repostEvent.id])
    expect(
      filterAndSortArchiveItems({ ...base, replyFilter: 'replies_only' }).map((i) => i.rawEvent.id),
    ).toEqual([nip10Reply.id, nip22Comment.id])
  })
})
