// @vitest-environment jsdom
import { resolve } from 'node:path'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync as _readFileSync } from 'node:fs'
import { NotificationActivityChart } from '../../components/NotificationActivityChart'
import { NOTIF_METRIC_ACCENTS, NotifMetricIcon } from '../../components/NotifMetricIcon'
import { bucketNotificationActivity, type NotificationChartItem } from '../nostr/notificationChart'

const NOW = 1_800_000_000
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement | null = null
let root: Root | null = null

function mount(node: React.ReactNode) {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  act(() => {
    root?.render(node)
  })
  return container
}

afterEach(() => {
  if (root) {
    act(() => root?.unmount())
    root = null
  }
  container?.remove()
  container = null
})

describe('NotificationActivityChart', () => {
  it('renders a single ultra-light line chart with 12 buckets + a11y label and closes cleanly', () => {
    const items: NotificationChartItem[] = [
      { ts: NOW - 60, type: 'reaction-own' },
      { ts: NOW - 90, type: 'reaction-reply' },
      { ts: NOW - 12 * 3600, type: 'reaction-own' },
    ]
    const buckets = bucketNotificationActivity(items, {
      chartType: 'reactions',
      timeframe: '24h',
      nowSec: NOW,
    })
    const onClose = vi.fn()
    const el = mount(
      <NotificationActivityChart
        timeframe="24h"
        series={[{ chartType: 'reactions', buckets }]}
        onClose={onClose}
      />,
    )
    expect(el.querySelectorAll('[data-testid="notif-activity-chart"]').length).toBe(1)
    expect(el.textContent).toContain('24h')
    expect(el.textContent).toContain('Reactions')
    expect(el.textContent).toContain('3')
    const svg = el.querySelector('svg[role="img"]')
    expect(svg?.getAttribute('aria-label')).toBe('Reactions activity over 24h: 3 total, peak 2')
    // No chunky visible bar rects (only transparent hover hit rects)
    const nonTransparentRects = Array.from(el.querySelectorAll('svg rect')).filter(
      (r) => r.getAttribute('fill') !== 'transparent',
    )
    expect(nonTransparentRects.length).toBe(0)
    // 12 x-axis labels rendered (one per bucket)
    expect(el.querySelectorAll('.font-mono.tabular-nums > span').length).toBe(12)
    const closeBtn = el.querySelector('button[aria-label="Close activity chart"]') as HTMLButtonElement
    act(() => {
      closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('plots multiple selected series on ONE chart instance with mixed-unit scaling', () => {
    const items: NotificationChartItem[] = [
      { ts: NOW - 60, type: 'reaction-own' },
      { ts: NOW - 120, type: 'zap-note', sats: 2100 },
      { ts: NOW - 3600, type: 'reply-to-you' },
    ]
    const reactions = bucketNotificationActivity(items, {
      chartType: 'reactions',
      timeframe: '24h',
      nowSec: NOW,
    })
    const zaps = bucketNotificationActivity(items, {
      chartType: 'zaps',
      timeframe: '24h',
      nowSec: NOW,
    })
    const onToggleSeries = vi.fn()
    const el = mount(
      <NotificationActivityChart
        timeframe="24h"
        series={[
          { chartType: 'reactions', buckets: reactions },
          { chartType: 'zaps', buckets: zaps },
        ]}
        onToggleSeries={onToggleSeries}
        onClose={() => {}}
      />,
    )
    expect(el.querySelectorAll('[data-testid="notif-activity-chart"]').length).toBe(1)
    expect(el.querySelector('[data-testid="notif-series-reactions"]')).toBeTruthy()
    expect(el.querySelector('[data-testid="notif-series-zaps"]')).toBeTruthy()
    expect(el.textContent).toContain('scaled')
    const svg = el.querySelector('svg[role="img"]')
    expect(svg?.getAttribute('aria-label')).toContain('Reactions 1')
    expect(svg?.getAttribute('aria-label')).toContain('Zaps 2.1k sats')
    // Clicking a legend chip calls onToggleSeries
    const zapLegendBtn = Array.from(el.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Zaps'),
    ) as HTMLButtonElement
    act(() => {
      zapLegendBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onToggleSeries).toHaveBeenCalledWith('zaps')
  })

  it('7d has 7 buckets and empty timeframe shows the empty message', () => {
    const empty = bucketNotificationActivity([], {
      chartType: 'zaps',
      timeframe: '7d',
      nowSec: NOW,
    })
    const el = mount(
      <NotificationActivityChart
        timeframe="7d"
        series={[{ chartType: 'zaps', buckets: empty }]}
        onClose={() => {}}
      />,
    )
    expect(el.querySelectorAll('.font-mono.tabular-nums > span').length).toBe(7)
    expect(el.textContent).toContain('No zaps in this timeframe')
  })
})

describe('NotifMetricIcon web SVG color & geometry integrity', () => {
  it('uses distinct accents for all 7 metrics and zero Android 8-digit #AARRGGBB hex fills', () => {
    const iconSrc = _readFileSync(resolve(process.cwd(), 'src/components/NotifMetricIcon.tsx'), 'utf8')
    // Never allow 8-digit hex fills (Android #AARRGGBB pasted into Web SVG #RRGGBBAA breaks colors)
    expect(iconSrc).not.toMatch(/fill="#[0-9a-fA-F]{8}"/)
    // Valid Android outer @ arc on mentions
    expect(iconSrc).toContain('A8.5,8.5 0 1,0 16.2,19.3')
    // All 7 accents are unique
    const values = Object.values(NOTIF_METRIC_ACCENTS)
    expect(new Set(values).size).toBe(7)
    const el = mount(
      <div>
        {(Object.keys(NOTIF_METRIC_ACCENTS) as Array<keyof typeof NOTIF_METRIC_ACCENTS>).map(
          (k) => (
            <NotifMetricIcon key={k} type={k} />
          ),
        )}
      </div>,
    )
    expect(el.querySelectorAll('svg').length).toBe(7)
  })
})

describe('NotificationsPage summary bar wiring (source pins)', () => {
  const page = _readFileSync(resolve(process.cwd(), 'src/pages/NotificationsPage.tsx'), 'utf8')
  it('has timeframe selector, metric cells, single combined chart and list isolation', () => {
    expect(page).toContain('data-testid="notif-summary-bar"')
    expect(page).toContain('data-testid={`notif-metric-${spec.key}`}')
    expect(page).toContain('toggleChartType(spec.key)')
    expect(page).toContain('selectedChartTypes.includes(spec.key)')
    expect(page).toContain('<NotificationActivityChart')
    expect(page).toContain('onToggleSeries={toggleChartType}')
    expect(page).toContain('onClose={() => setSelectedChartTypes([])}')
    // metric cells are icon-only (colourful duotone NotifMetricIcon + value), not text labels
    expect(page).toContain('NotifMetricIcon')
    expect(page).not.toContain('<span>{spec.label}</span>')
    expect(page).toContain('displayedNotificationIds')
    expect(page).toContain('aria-pressed={activityTimeframe === tf.key}')
  })
})
