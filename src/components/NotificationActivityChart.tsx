import { X } from 'lucide-react'
import { NOTIF_METRIC_ACCENTS, NotifMetricIcon } from './NotifMetricIcon'
import {
  chartTypeSpec,
  formatNotificationChartValue,
  timeframeSpec,
  type NotificationBuckets,
  type NotificationChartType,
  type NotificationTimeframe,
} from '../lib/nostr/notificationChart'

/**
 * Inline SVG activity chart card for the Notifications summary bar (parity with Fire Wisp
 * Android NotificationActivityChartCard): 3 guide lines, per-bucket rounded bars, polyline,
 * gradient area fill, dots for non-zero buckets (peak larger), x labels.
 * No new dependencies — plain SVG, viewBox 0 0 320 90, width 100%.
 */

const W = 320
const H = 90
const PAD_X = 6
const PAD_TOP = 6
const PAD_BOTTOM = 16

interface NotificationActivityChartProps {
  chartType: NotificationChartType
  timeframe: NotificationTimeframe
  buckets: NotificationBuckets
  onClose: () => void
}

export function NotificationActivityChart({
  chartType,
  timeframe,
  buckets,
  onClose,
}: NotificationActivityChartProps) {
  const spec = chartTypeSpec(chartType)
  const tf = timeframeSpec(timeframe)
  const accent = NOTIF_METRIC_ACCENTS[chartType]
  const { points, total, peak, unit } = buckets
  const n = points.length
  const usableW = W - PAD_X * 2
  const usableH = H - PAD_TOP - PAD_BOTTOM
  const maxValue = Math.max(peak, 1)

  const xAt = (i: number) => PAD_X + (n <= 1 ? usableW / 2 : (i / (n - 1)) * usableW)
  const yAt = (v: number) => PAD_TOP + usableH - (v / maxValue) * usableH
  const baseY = PAD_TOP + usableH

  const barSlot = usableW / Math.max(1, n)
  const barW = Math.min(16, Math.max(4, barSlot * 0.46))

  const linePoints = points.map((p, i) => `${xAt(i).toFixed(1)},${yAt(p.value).toFixed(1)}`).join(' ')
  const areaPath =
    n > 0
      ? `M ${xAt(0).toFixed(1)} ${baseY.toFixed(1)} ` +
        points.map((p, i) => `L ${xAt(i).toFixed(1)} ${yAt(p.value).toFixed(1)}`).join(' ') +
        ` L ${xAt(n - 1).toFixed(1)} ${baseY.toFixed(1)} Z`
      : ''

  const ariaLabel = `${spec.label} activity over ${tf.label}: ${formatNotificationChartValue(total, unit)} total, peak ${formatNotificationChartValue(peak, unit)}`
  const unitSuffix = unit === 'sats' ? ' sats' : ''

  return (
    <div
      data-testid="notif-activity-chart"
      className="mx-4 mt-3 rounded-xl border bg-fw-surface-1 p-3"
      style={{ borderColor: `${accent}73` }}
    >
      <div className="flex items-start justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-2 min-w-0">
          <NotifMetricIcon type={chartType} className="w-[18px] h-[18px] shrink-0" />
          <div className="text-xs font-semibold min-w-0" style={{ color: accent }}>
            {spec.label} · {tf.label}
          </div>
        </div>
        <div className="flex items-start gap-2 shrink-0">
          <span className="text-[11px] font-normal text-fw-muted tabular-nums whitespace-nowrap">
            ({formatNotificationChartValue(total, unit)} total · peak{' '}
            {formatNotificationChartValue(peak, unit)})
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close activity chart"
            title="Close activity chart"
            className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <svg
        role="img"
        aria-label={ariaLabel}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto block"
        preserveAspectRatio="none"
      >
        <defs>
          <linearGradient id={`notif-grad-${chartType}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={accent} stopOpacity="0.26" />
            <stop offset="100%" stopColor={accent} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* 3 guide lines at 0.25 / 0.55 / 0.88 height */}
        {[0.25, 0.55, 0.88].map((frac) => (
          <line
            key={frac}
            x1={PAD_X}
            x2={W - PAD_X}
            y1={PAD_TOP + usableH * frac}
            y2={PAD_TOP + usableH * frac}
            stroke="currentColor"
            strokeOpacity="0.12"
            strokeWidth="1"
            className="text-fw-muted"
          />
        ))}

        {n > 0 && (
          <>
            <path d={areaPath} fill={`url(#notif-grad-${chartType})`} />
            {points.map((p, i) => {
              if (p.value <= 0) return null
              const h = Math.max(1, baseY - yAt(p.value))
              return (
                <rect
                  key={`b-${i}`}
                  x={xAt(i) - barW / 2}
                  y={baseY - h}
                  width={barW}
                  height={h}
                  rx={Math.min(3, barW / 2)}
                  fill={accent}
                  fillOpacity="0.28"
                >
                  <title>{`${p.label || `bucket ${i + 1}`}: ${formatNotificationChartValue(p.value, unit)}`}</title>
                </rect>
              )
            })}
            <polyline
              points={linePoints}
              fill="none"
              stroke={accent}
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            {points.map((p, i) => {
              if (p.value <= 0) return null
              const isPeak = p.value === peak && peak > 0
              return (
                <circle
                  key={`d-${i}`}
                  cx={xAt(i)}
                  cy={yAt(p.value)}
                  r={isPeak ? 3.5 : 2.2}
                  fill={accent}
                  stroke="#090807"
                  strokeWidth="0.75"
                />
              )
            })}
          </>
        )}

        {n === 0 && (
          <text
            x={W / 2}
            y={H / 2}
            textAnchor="middle"
            className="fill-current text-fw-muted"
            fontSize="10"
          >
            No {spec.label.toLowerCase()} in this timeframe
          </text>
        )}
      </svg>

      {total === 0 && n > 0 && (
        <div className="mt-1 text-[11px] text-fw-muted">
          No {spec.label.toLowerCase()} in this timeframe{unitSuffix ? ` (${unitSuffix.trim()})` : ''}.
        </div>
      )}

      <div className="flex justify-between mt-1 text-[9px] leading-none text-fw-muted font-mono tabular-nums">
        {points.map((p, i) => (
          <span key={`l-${i}`} className="min-w-0 truncate">
            {p.label}
          </span>
        ))}
      </div>
    </div>
  )
}
