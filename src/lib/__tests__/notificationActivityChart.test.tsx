// @vitest-environment jsdom
import { resolve } from 'node:path'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { readFileSync as _readFileSync } from 'node:fs'
import { NotificationActivityChart } from '../../components/NotificationActivityChart'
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
  it('renders the header, 12 buckets + a11y label, and closes', () => {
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
        chartType="reactions"
        timeframe="24h"
        buckets={buckets}
        onClose={onClose}
      />,
    )
    expect(el.querySelector('[data-testid="notif-activity-chart"]')).toBeTruthy()
    expect(el.textContent).toContain('Reactions · 24h')
    expect(el.textContent).toContain('total')
    expect(el.textContent).toContain('peak')
    const svg = el.querySelector('svg[role="img"]')
    expect(svg?.getAttribute('aria-label')).toBe('Reactions activity over 24h: 3 total, peak 2')
    // 12 x-axis labels rendered (one per bucket)
    expect(el.querySelectorAll('.font-mono > span').length).toBe(12)
    const closeBtn = el.querySelector('button[aria-label="Close activity chart"]') as HTMLButtonElement
    act(() => {
      closeBtn.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    })
    expect(onClose).toHaveBeenCalledTimes(1)
  })

  it('7d has 7 buckets and empty timeframe shows the empty message', () => {
    const empty = bucketNotificationActivity([], {
      chartType: 'zaps',
      timeframe: '7d',
      nowSec: NOW,
    })
    const el = mount(
      <NotificationActivityChart
        chartType="zaps"
        timeframe="7d"
        buckets={empty}
        onClose={() => {}}
      />,
    )
    expect(el.querySelectorAll('.font-mono > span').length).toBe(7)
    expect(el.textContent).toContain('No zaps in this timeframe')
  })
})

describe('NotificationsPage summary bar wiring (source pins)', () => {
  const page = _readFileSync(resolve(process.cwd(), 'src/pages/NotificationsPage.tsx'), 'utf8')
  it('has timeframe selector, metric cells, chart card and list isolation', () => {
    expect(page).toContain('data-testid="notif-summary-bar"')
    expect(page).toContain('data-testid={`notif-metric-${spec.key}`}')
    expect(page).toContain('toggleChartType(spec.key)')
    expect(page).toContain('selectedChartTypes.includes(spec.key)')
    expect(page).toContain('<NotificationActivityChart')
    expect(page).toContain('onClose={() => toggleChartType(key)}')
    // metric cells are icon-only (colourful duotone NotifMetricIcon + value), not text labels
    expect(page).toContain('NotifMetricIcon')
    expect(page).not.toContain('<span>{spec.label}</span>')
    expect(page).toContain('displayedNotificationIds')
    expect(page).toContain('aria-pressed={activityTimeframe === tf.key}')
  })
})
