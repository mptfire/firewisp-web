import { describe, expect, it } from 'vitest'
import {
  NOTIFICATION_TIMEFRAMES,
  bucketNotificationActivity,
  chartTypeForNotification,
  summariseNotificationActivity,
  type NotificationChartItem,
} from '../nostr/notificationChart'

const NOW = 1_800_000_000

describe('notificationChart mapping', () => {
  it('maps classifier types to chart types', () => {
    expect(chartTypeForNotification('reply-to-you')).toBe('replies')
    expect(chartTypeForNotification('thread-reply')).toBe('replies')
    expect(chartTypeForNotification('reaction-own')).toBe('reactions')
    expect(chartTypeForNotification('reaction-reference')).toBe('reactions')
    expect(chartTypeForNotification('zap-note')).toBe('zaps')
    expect(chartTypeForNotification('zap-you')).toBe('zaps')
    expect(chartTypeForNotification('repost-own')).toBe('reposts')
    expect(chartTypeForNotification('mention')).toBe('mentions')
    expect(chartTypeForNotification('thread-participation')).toBe('mentions')
    expect(chartTypeForNotification('quote')).toBe('quotes')
    expect(chartTypeForNotification('scrap')).toBe('scraps')
    expect(chartTypeForNotification('unknown')).toBeNull()
  })
})

describe('bucketNotificationActivity', () => {
  it('buckets per timeframe: 12 / 7 / 15 / 12 points', () => {
    for (const tf of NOTIFICATION_TIMEFRAMES) {
      const res = bucketNotificationActivity([], {
        chartType: 'replies',
        timeframe: tf.key,
        nowSec: NOW,
      })
      expect(res.points).toHaveLength(tf.buckets)
      expect(res.total).toBe(0)
      expect(res.peak).toBe(0)
    }
  })

  it('24h: places items into the right bucket, last label is "now"', () => {
    const items: NotificationChartItem[] = [
      { ts: NOW - 60, type: 'reply-to-you' }, // last bucket (idx 11)
      { ts: NOW - 60, type: 'thread-reply' }, // last bucket too
      { ts: NOW - 12 * 3600 + 1, type: 'reply-to-you' }, // ~middle (idx 5/6)
      { ts: NOW - 3 * 86400, type: 'reply-to-you' }, // outside 24h
    ]
    const res = bucketNotificationActivity(items, {
      chartType: 'replies',
      timeframe: '24h',
      nowSec: NOW,
    })
    expect(res.total).toBe(3)
    expect(res.peak).toBe(2)
    expect(res.points[11].value).toBe(2)
    expect(res.points[11].label).toBe('now')
    expect(res.points.some((p) => p.label === '-24h')).toBe(true)
  })

  it('zaps sum sats (not count)', () => {
    const items: NotificationChartItem[] = [
      { ts: NOW - 10, type: 'zap-note', sats: 21 },
      { ts: NOW - 20, type: 'zap-you', sats: 500 },
      { ts: NOW - 30, type: 'zap-note', sats: 0 },
    ]
    const res = bucketNotificationActivity(items, {
      chartType: 'zaps',
      timeframe: '24h',
      nowSec: NOW,
    })
    expect(res.unit).toBe('sats')
    expect(res.total).toBe(521)
    expect(res.peak).toBe(521)
    expect(res.points[11].value).toBe(521)
  })

  it('7d and 30d window filtering + labels', () => {
    const items: NotificationChartItem[] = [
      { ts: NOW - 60, type: 'reaction-own' },
      { ts: NOW - 2 * 86400, type: 'reaction-own' },
      { ts: NOW - 20 * 86400, type: 'reaction-own' },
    ]
    const week = bucketNotificationActivity(items, {
      chartType: 'reactions',
      timeframe: '7d',
      nowSec: NOW,
    })
    expect(week.total).toBe(2)
    expect(week.points).toHaveLength(7)
    expect(week.points.some((p) => p.label === '-7d')).toBe(true)
    expect(week.points[week.points.length - 1].label).toBe('now')

    const month = bucketNotificationActivity(items, {
      chartType: 'reactions',
      timeframe: '30d',
      nowSec: NOW,
    })
    expect(month.total).toBe(3)
    expect(month.points).toHaveLength(15)
    expect(month.points[0].label).toBe('-30d')
  })

  it('all: anchor = oldest item (min 24h back), 12 buckets', () => {
    const items: NotificationChartItem[] = [
      { ts: NOW - 60, type: 'mention' },
      { ts: NOW - 10 * 86400, type: 'mention' },
    ]
    const res = bucketNotificationActivity(items, {
      chartType: 'mentions',
      timeframe: 'all',
      nowSec: NOW,
    })
    expect(res.total).toBe(2)
    expect(res.points).toHaveLength(12)
    expect(res.points[0].label).toBe('-10d')
    expect(res.points[11].label).toBe('now')

    // Only recent item → anchor at least 24 h back (label -1d)
    const shortRes = bucketNotificationActivity([items[0]], {
      chartType: 'mentions',
      timeframe: 'all',
      nowSec: NOW,
    })
    expect(shortRes.points[0].label).toBe('-1d')
  })

  it('scraps are counted, boundary items (exact start / now) included', () => {
    const start = NOW - 86400
    const items: NotificationChartItem[] = [
      { ts: start, type: 'scrap' },
      { ts: NOW, type: 'scrap' },
    ]
    const res = bucketNotificationActivity(items, {
      chartType: 'scraps',
      timeframe: '24h',
      nowSec: NOW,
    })
    expect(res.total).toBe(2)
    expect(res.unit).toBe('count')
  })
})

describe('summariseNotificationActivity', () => {
  it('counts per type within the timeframe and sums zap sats', () => {
    const items: NotificationChartItem[] = [
      { ts: NOW - 60, type: 'reply-to-you' },
      { ts: NOW - 60, type: 'reaction-own' },
      { ts: NOW - 60, type: 'zap-note', sats: 100 },
      { ts: NOW - 60, type: 'zap-you', sats: 50 },
      { ts: NOW - 60, type: 'scrap' },
      { ts: NOW - 30 * 86400, type: 'reply-to-you' }, // outside 24h
    ]
    const day = summariseNotificationActivity(items, '24h', NOW)
    expect(day.replies.count).toBe(1)
    expect(day.reactions.count).toBe(1)
    expect(day.zaps.count).toBe(2)
    expect(day.zaps.sats).toBe(150)
    expect(day.scraps.count).toBe(1)
    expect(day.quotes.count).toBe(0)

    const all = summariseNotificationActivity(items, 'all', NOW)
    expect(all.replies.count).toBe(2)
    expect(all.zaps.sats).toBe(150)
  })
})
