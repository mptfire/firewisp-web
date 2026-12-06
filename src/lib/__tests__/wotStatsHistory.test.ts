import { describe, expect, it } from 'vitest'
import {
  computeWotStatsSummary,
  countWotAuthorsForThreshold,
  formatUtcDayKey,
  formatWotHistoryCsv,
  parseWotSnapshotJson,
  sanitizeWotStatsHistory,
  serializeWotSnapshot,
  upsertWotStatsPoint,
  type WotGraphSnapshot,
  type WotStatsPoint,
} from '../nostr/wot'

const OWNER_PK = 'a'.repeat(64)
const VOUCH_PK = 'b'.repeat(64)
const ENDORSER_PK = 'c'.repeat(64)

function makePoint(day: string, follows: number, trusted2Hop: number, total2Hop = trusted2Hop * 2): WotStatsPoint {
  return {
    day,
    recordedAt: Math.floor(Date.parse(`${day}T12:00:00Z`) / 1000),
    follows,
    trusted2Hop,
    total2Hop,
    followsCrawled: follows,
  }
}

describe('WoT stats history helpers', () => {
  it('formats UTC days and counts 2-hop threshold authors accurately', () => {
    const ts = Math.floor(Date.parse('2026-12-06T18:30:00Z') / 1000)
    expect(formatUtcDayKey(ts)).toBe('2026-12-06')

    const entries = {
      ['1'.repeat(64)]: { vouches: 1, by: [ENDORSER_PK] },
      ['2'.repeat(64)]: { vouches: 2, by: [ENDORSER_PK, VOUCH_PK] },
      ['3'.repeat(64)]: { vouches: 4, by: [ENDORSER_PK, VOUCH_PK] },
    }
    expect(countWotAuthorsForThreshold(entries, 1)).toBe(3)
    expect(countWotAuthorsForThreshold(entries, 2)).toBe(2)
    expect(countWotAuthorsForThreshold(entries, 3)).toBe(1)
  })

  it('merges same-day points, sorts chronologically, sanitizes invalid entries, and caps maxDays', () => {
    const initial: WotStatsPoint[] = [
      makePoint('2026-12-03', 105, 840),
      makePoint('2026-12-01', 100, 800),
    ]
    const updated = upsertWotStatsPoint(initial, makePoint('2026-12-03', 108, 860))
    expect(updated.map((p) => p.day)).toEqual(['2026-12-01', '2026-12-03'])
    expect(updated[1]).toMatchObject({ day: '2026-12-03', follows: 108, trusted2Hop: 860 })

    const capped = upsertWotStatsPoint(updated, makePoint('2026-12-04', 112, 900), 2)
    expect(capped.map((p) => p.day)).toEqual(['2026-12-03', '2026-12-04'])

    const cleaned = sanitizeWotStatsHistory([
      null,
      { day: 'bad-day', recordedAt: 1, follows: 1, trusted2Hop: 1, total2Hop: 1, followsCrawled: 1 },
      { day: '2026-02-30', recordedAt: 1, follows: 1, trusted2Hop: 1, total2Hop: 1, followsCrawled: 1 },
      { day: '2026-12-05', recordedAt: 10, follows: -3, trusted2Hop: 1, total2Hop: 1, followsCrawled: 1 },
      makePoint('2026-12-06', 120, 950),
    ])
    expect(cleaned).toHaveLength(1)
    expect(cleaned[0]?.day).toBe('2026-12-06')
  })

  it('computes 7d, 28d, 6m, 1y, and all summaries with pre-window baseline comparisons and peaks', () => {
    const nowSec = Math.floor(Date.parse('2026-12-06T12:00:00Z') / 1000)
    const history: WotStatsPoint[] = [
      makePoint('2025-10-01', 50, 300, 700),
      makePoint('2026-01-15', 70, 500, 1000),
      makePoint('2026-07-01', 85, 650, 1300),
      makePoint('2026-11-20', 95, 760, 1500),
      makePoint('2026-12-02', 102, 820, 1650),
      makePoint('2026-12-06', 110, 900, 1780),
    ]

    // 7d window starts at 2026-11-30; pre-window baseline is 2026-11-20 (95 / 760 / 1500)
    const s7 = computeWotStatsSummary(history, '7d', nowSec)
    expect(s7.points.map((p) => p.day)).toEqual(['2026-12-02', '2026-12-06'])
    expect(s7.baseline?.day).toBe('2026-11-20')
    expect(s7.followsDelta).toBe(15)
    expect(s7.trusted2HopDelta).toBe(140)
    expect(s7.total2HopDelta).toBe(280)
    expect(s7.peakFollows).toBe(110)

    // 28d window starts at 2026-11-09; pre-window baseline is 2026-07-01 (85 / 650 / 1300)
    const s28 = computeWotStatsSummary(history, '28d', nowSec)
    expect(s28.points.map((p) => p.day)).toEqual(['2026-11-20', '2026-12-02', '2026-12-06'])
    expect(s28.baseline?.day).toBe('2026-07-01')
    expect(s28.followsDelta).toBe(25)

    // 6m window compares against 2026-01-15 (pre-window)
    const s6m = computeWotStatsSummary(history, '6m', nowSec)
    expect(s6m.baseline?.day).toBe('2026-01-15')
    expect(s6m.followsDelta).toBe(40)

    // 1y window compares against 2025-10-01 (pre-window)
    const s1y = computeWotStatsSummary(history, '1y', nowSec)
    expect(s1y.baseline?.day).toBe('2025-10-01')
    expect(s1y.trusted2HopDelta).toBe(600)

    // All window uses first recorded point
    const sAll = computeWotStatsSummary(history, 'all', nowSec)
    expect(sAll.points).toHaveLength(6)
    expect(sAll.baseline?.day).toBe('2025-10-01')
    expect(sAll.followsDelta).toBe(60)

    // Single distinct day yields null deltas (baseline)
    const single = computeWotStatsSummary([makePoint('2026-12-06', 42, 310, 600)], '28d', nowSec)
    expect(single.points).toHaveLength(1)
    expect(single.followsDelta).toBeNull()
    expect(single.trusted2HopDelta).toBeNull()
    expect(single.total2HopDelta).toBeNull()
  })

  it('round-trips optional history inside WotGraphSnapshot JSON while staying backwards-compatible', () => {
    const legacySnap: WotGraphSnapshot = {
      version: 1,
      ownerPubkey: OWNER_PK,
      updatedAt: 1_765_000_000,
      followsCrawled: 12,
      totalFollows: 15,
      entries: {
        [VOUCH_PK]: { vouches: 3, by: [ENDORSER_PK] },
      },
    }
    const parsedLegacy = parseWotSnapshotJson(serializeWotSnapshot(legacySnap), OWNER_PK)
    expect(parsedLegacy).not.toBeNull()
    expect(parsedLegacy?.history).toBeUndefined()

    const withHistory: WotGraphSnapshot = {
      ...legacySnap,
      history: [
        makePoint('2026-12-05', 14, 100, 210),
        makePoint('2026-12-06', 15, 110, 225),
      ],
    }
    const parsedWithHistory = parseWotSnapshotJson(serializeWotSnapshot(withHistory), OWNER_PK)
    expect(parsedWithHistory?.history).toHaveLength(2)
    expect(parsedWithHistory?.history?.[1]?.follows).toBe(15)
  })

  it('exports sorted CSV rows for local WoT history', () => {
    const csv = formatWotHistoryCsv([
      makePoint('2026-12-06', 110, 900, 1780),
      makePoint('2026-12-01', 100, 800, 1600),
    ])
    const lines = csv.trim().split('\n')
    expect(lines[0]).toBe('day,recorded_at,follows,trusted_2hop,total_2hop,follows_crawled')
    expect(lines[1]).toContain('2026-12-01,')
    expect(lines[1]).toContain(',100,800,1600,100')
    expect(lines[2]).toContain('2026-12-06,')
    expect(lines[2]).toContain(',110,900,1780,110')
  })
})
