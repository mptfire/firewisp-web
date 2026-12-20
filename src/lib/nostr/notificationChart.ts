import type { NotificationType } from './notificationClassifier'

/**
 * Notifications activity summary + chart maths (parity with Fire Wisp Android
 * NotificationsViewModel.computeSummaryForItems / computeChartBuckets).
 * Pure, no React/store imports — bucket math mirrors the Android implementation:
 *   idx = floor((ts - start) / span * buckets)
 * Timeframes only affect the summary + chart (never the list itself).
 */

export type NotificationChartType =
  | 'replies'
  | 'reactions'
  | 'zaps'
  | 'reposts'
  | 'mentions'
  | 'quotes'
  | 'scraps'

export type NotificationTimeframe = '24h' | '7d' | '30d' | 'all'

export interface NotificationChartTypeSpec {
  key: NotificationChartType
  label: string
  types: NotificationType[]
  unit: 'count' | 'sats'
}

export const NOTIFICATION_CHART_TYPES: NotificationChartTypeSpec[] = [
  { key: 'replies', label: 'Replies', types: ['reply-to-you', 'thread-reply'], unit: 'count' },
  {
    key: 'reactions',
    label: 'Reactions',
    types: [
      'reaction-own',
      'reaction-reply',
      'reaction-thread',
      'reaction-mention',
      'reaction-reference',
      'reaction-other',
    ],
    unit: 'count',
  },
  { key: 'zaps', label: 'Zaps', types: ['zap-note', 'zap-you'], unit: 'sats' },
  {
    key: 'reposts',
    label: 'Reposts',
    types: ['repost-own', 'repost-mention', 'repost-reference', 'repost-other'],
    unit: 'count',
  },
  { key: 'mentions', label: 'Mentions', types: ['mention', 'thread-participation'], unit: 'count' },
  { key: 'quotes', label: 'Quotes', types: ['quote'], unit: 'count' },
  { key: 'scraps', label: 'Scraps', types: ['scrap'], unit: 'count' },
]

export interface NotificationTimeframeSpec {
  key: NotificationTimeframe
  label: string
  /** Window length in seconds; null = all items (anchored at the oldest item, min 24 h). */
  seconds: number | null
  buckets: number
}

export const NOTIFICATION_TIMEFRAMES: NotificationTimeframeSpec[] = [
  { key: '24h', label: '24h', seconds: 86400, buckets: 12 },
  { key: '7d', label: '7d', seconds: 7 * 86400, buckets: 7 },
  { key: '30d', label: '30d', seconds: 30 * 86400, buckets: 15 },
  { key: 'all', label: 'All', seconds: null, buckets: 12 },
]

export interface NotificationChartItem {
  id?: string
  /** Event created_at (unix seconds). */
  ts: number
  type: NotificationType
  /** Zap amount in sats (kind:9735 receipts). */
  sats?: number
}

export interface NotificationBucketPoint {
  label: string
  value: number
}

export interface NotificationBuckets {
  points: NotificationBucketPoint[]
  total: number
  peak: number
  unit: 'count' | 'sats'
}

export interface NotificationChartTypeSummary {
  count: number
  sats: number
}

const TYPE_TO_CHART = new Map<NotificationType, NotificationChartType>()
for (const spec of NOTIFICATION_CHART_TYPES) {
  for (const t of spec.types) TYPE_TO_CHART.set(t, spec.key)
}

export function chartTypeForNotification(type: NotificationType): NotificationChartType | null {
  return TYPE_TO_CHART.get(type) ?? null
}

export function chartTypeSpec(key: NotificationChartType): NotificationChartTypeSpec {
  return NOTIFICATION_CHART_TYPES.find((s) => s.key === key)!
}

export function timeframeSpec(key: NotificationTimeframe): NotificationTimeframeSpec {
  return NOTIFICATION_TIMEFRAMES.find((s) => s.key === key)!
}

function valueForType(type: NotificationChartType, item: NotificationChartItem): number {
  if (type === 'zaps') {
    const sats = Number(item.sats || 0)
    return Number.isFinite(sats) && sats > 0 ? Math.round(sats) : 0
  }
  return 1
}

function bucketLabel(
  i: number,
  buckets: number,
  timeframe: NotificationTimeframe,
  spanSec: number,
): string {
  if (i === buckets - 1) return 'now'
  if (timeframe === '24h') {
    if (i % 3 !== 0) return ''
    return `-${Math.round(24 - i * 2)}h`
  }
  if (timeframe === '7d') {
    if (i % 2 !== 0) return ''
    return `-${Math.round(7 - i)}d`
  }
  if (timeframe === '30d') {
    if (i % 5 !== 0) return ''
    return `-${Math.round(30 - i * 2)}d`
  }
  // all: first bucket only
  if (i === 0) return `-${Math.max(1, Math.round(spanSec / 86400))}d`
  return ''
}

export function bucketNotificationActivity(
  items: NotificationChartItem[],
  opts: { chartType: NotificationChartType; timeframe: NotificationTimeframe; nowSec?: number },
): NotificationBuckets {
  const tf = timeframeSpec(opts.timeframe)
  const spec = chartTypeSpec(opts.chartType)
  const nowSec = typeof opts.nowSec === 'number' ? opts.nowSec : Math.floor(Date.now() / 1000)
  const relevant = items.filter(
    (it) => chartTypeForNotification(it.type) === opts.chartType && Number.isFinite(it.ts),
  )

  const values = new Array<number>(tf.buckets).fill(0)
  let spanSec: number
  if (tf.seconds === null) {
    let oldest = nowSec
    for (const it of relevant) {
      if (it.ts < nowSec && it.ts < oldest) oldest = it.ts
    }
    spanSec = Math.max(86400, nowSec - oldest)
  } else {
    spanSec = tf.seconds
  }
  const start = nowSec - spanSec

  for (const it of relevant) {
    if (it.ts < start || it.ts > nowSec) continue
    const raw = Math.floor(((it.ts - start) / spanSec) * tf.buckets)
    const idx = Math.min(tf.buckets - 1, Math.max(0, raw))
    values[idx] += valueForType(opts.chartType, it)
  }

  const points = values.map((value, i) => ({
    label: bucketLabel(i, tf.buckets, opts.timeframe, spanSec),
    value,
  }))
  let total = 0
  let peak = 0
  for (const v of values) {
    total += v
    if (v > peak) peak = v
  }
  return { points, total, peak, unit: spec.unit }
}

export function summariseNotificationActivity(
  items: NotificationChartItem[],
  timeframe: NotificationTimeframe,
  nowSec?: number,
): Record<NotificationChartType, NotificationChartTypeSummary> {
  const tf = timeframeSpec(timeframe)
  const now = typeof nowSec === 'number' ? nowSec : Math.floor(Date.now() / 1000)
  const start = tf.seconds === null ? -Infinity : now - tf.seconds
  const out = {} as Record<NotificationChartType, NotificationChartTypeSummary>
  for (const spec of NOTIFICATION_CHART_TYPES) {
    out[spec.key] = { count: 0, sats: 0 }
  }
  for (const it of items) {
    if (!Number.isFinite(it.ts) || it.ts < start || it.ts > now) continue
    const key = chartTypeForNotification(it.type)
    if (!key) continue
    out[key].count += 1
    if (key === 'zaps') {
      const sats = Number(it.sats || 0)
      if (Number.isFinite(sats) && sats > 0) out[key].sats += Math.round(sats)
    }
  }
  return out
}

/** Compact sats label (e.g. 1234 → "1.2k sats"). */
export function formatNotificationChartValue(value: number, unit: 'count' | 'sats'): string {
  if (unit === 'sats') {
    if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M sats`
    if (value >= 10_000) return `${Math.round(value / 1000)}k sats`
    if (value >= 1000) return `${(value / 1000).toFixed(1)}k sats`
    return `${value.toLocaleString()} sats`
  }
  return value.toLocaleString()
}
