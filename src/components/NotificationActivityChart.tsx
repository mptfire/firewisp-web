import { useState } from 'react'
import { X } from 'lucide-react'
import { NOTIF_METRIC_ACCENTS } from './NotifMetricIcon'
import {
  chartTypeSpec,
  formatNotificationChartValue,
  timeframeSpec,
  type NotificationBuckets,
  type NotificationChartType,
  type NotificationTimeframe,
} from '../lib/nostr/notificationChart'

/**
 * Single ultra-light Amethyst-style multi-series SVG line chart for the Notifications summary
 * bar. Plots 1..N selected metrics on one shared canvas using smooth hairline monotone curves,
 * whisper-light area fades, and crisp non-distorted proportions (zero chunky bars).
 */

const W = 600
const H = 104
const PAD_X = 8
const PAD_TOP = 10
const PAD_BOTTOM = 8

export interface NotificationChartSeries {
  chartType: NotificationChartType
  buckets: NotificationBuckets
}

interface NotificationActivityChartProps {
  timeframe: NotificationTimeframe
  series: NotificationChartSeries[]
  onToggleSeries?: (key: NotificationChartType) => void
  onClose: () => void
}

/**
 * Builds a smooth cubic-bezier path (Fritsch-Carlson monotone tangents) that never overshoots
 * below the baseline or above local extrema.
 */
function buildSmoothPath(coords: Array<{ x: number; y: number }>, minY: number, maxY: number): string {
  const n = coords.length
  if (n === 0) return ''
  if (n === 1) return `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`

  const slopes: number[] = []
  for (let i = 0; i < n - 1; i++) {
    const dx = coords[i + 1].x - coords[i].x || 1
    slopes.push((coords[i + 1].y - coords[i].y) / dx)
  }

  const tangents: number[] = new Array<number>(n).fill(0)
  tangents[0] = slopes[0]
  tangents[n - 1] = slopes[n - 2]
  for (let i = 1; i < n - 1; i++) {
    if (slopes[i - 1] * slopes[i] <= 0) {
      tangents[i] = 0
    } else {
      tangents[i] = (slopes[i - 1] + slopes[i]) / 2
    }
  }

  const clampY = (y: number) => Math.min(maxY, Math.max(minY, y))
  let d = `M ${coords[0].x.toFixed(1)} ${coords[0].y.toFixed(1)}`
  for (let i = 0; i < n - 1; i++) {
    const p0 = coords[i]
    const p1 = coords[i + 1]
    const dx = (p1.x - p0.x) / 3
    const cp1x = p0.x + dx
    const cp1y = clampY(p0.y + tangents[i] * dx)
    const cp2x = p1.x - dx
    const cp2y = clampY(p1.y - tangents[i + 1] * dx)
    d += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${p1.x.toFixed(1)} ${p1.y.toFixed(1)}`
  }
  return d
}

export function NotificationActivityChart({
  timeframe,
  series,
  onToggleSeries,
  onClose,
}: NotificationActivityChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null)
  if (series.length === 0) return null

  const tf = timeframeSpec(timeframe)
  const isSingle = series.length === 1
  const firstPoints = series[0].buckets.points
  const n = firstPoints.length
  const usableW = W - PAD_X * 2
  const usableH = H - PAD_TOP - PAD_BOTTOM
  const baseY = PAD_TOP + usableH

  const hasZaps = series.some((s) => s.buckets.unit === 'sats')
  const hasCounts = series.some((s) => s.buckets.unit === 'count')
  const hasMixedUnits = hasZaps && hasCounts
  const sharedMax = !hasMixedUnits
    ? Math.max(1, ...series.map((s) => s.buckets.peak))
    : 1

  const xAt = (i: number) => PAD_X + (n <= 1 ? usableW / 2 : (i / (n - 1)) * usableW)

  const allEmpty = series.every((s) => s.buckets.total === 0)
  const singleSeries = isSingle ? series[0] : null
  const ariaLabel = singleSeries
    ? `${chartTypeSpec(singleSeries.chartType).label} activity over ${tf.label}: ${formatNotificationChartValue(singleSeries.buckets.total, singleSeries.buckets.unit)} total, peak ${formatNotificationChartValue(singleSeries.buckets.peak, singleSeries.buckets.unit)}`
    : `Activity over ${tf.label}: ${series
        .map(
          (s) =>
            `${chartTypeSpec(s.chartType).label} ${formatNotificationChartValue(s.buckets.total, s.buckets.unit)}`,
        )
        .join(', ')}`

  const slotW = n > 0 ? usableW / n : usableW

  return (
    <div
      data-testid="notif-activity-chart"
      className="px-4 py-2.5 border-b border-fw-outline-variant/60 bg-fw-surface-0/60"
    >
      {/* Compact single-row Amethyst-style legend */}
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <div className="flex items-center gap-2.5 flex-wrap min-w-0">
          <span className="text-[10px] font-mono font-semibold text-fw-muted uppercase tracking-wide shrink-0">
            {tf.label}
          </span>
          {series.map(({ chartType, buckets }) => {
            const spec = chartTypeSpec(chartType)
            const accent = NOTIF_METRIC_ACCENTS[chartType]
            const hoverPoint =
              hoveredIdx !== null && hoveredIdx < buckets.points.length
                ? buckets.points[hoveredIdx]
                : null
            const displayVal = hoverPoint
              ? formatNotificationChartValue(hoverPoint.value, buckets.unit)
              : formatNotificationChartValue(buckets.total, buckets.unit)
            return (
              <button
                key={chartType}
                type="button"
                onClick={() => onToggleSeries?.(chartType)}
                disabled={!onToggleSeries}
                title={
                  onToggleSeries
                    ? `${spec.label} (${formatNotificationChartValue(buckets.total, buckets.unit)} total · peak ${formatNotificationChartValue(buckets.peak, buckets.unit)}) — click to hide`
                    : spec.label
                }
                className={`inline-flex items-center gap-1.5 text-[11px] leading-none transition ${
                  onToggleSeries ? 'cursor-pointer hover:opacity-80' : ''
                }`}
              >
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: accent }}
                />
                <span className="text-fw-text-secondary font-medium">{spec.label}</span>
                <span
                  className="font-mono font-semibold tabular-nums"
                  style={{ color: accent }}
                >
                  {displayVal}
                </span>
              </button>
            )
          })}
          {hasMixedUnits && (
            <span className="text-[10px] text-fw-muted/80 font-mono">· scaled</span>
          )}
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Close activity chart"
          title="Clear chart selection"
          className="p-1 rounded-md text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 cursor-pointer shrink-0 transition"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <svg
        role="img"
        aria-label={ariaLabel}
        viewBox={`0 0 ${W} ${H}`}
        className="w-full h-auto block select-none"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        <defs>
          {series.map(({ chartType }) => {
            const accent = NOTIF_METRIC_ACCENTS[chartType]
            return (
              <linearGradient
                key={`grad-${chartType}`}
                id={`notif-grad-${chartType}`}
                x1="0"
                y1="0"
                x2="0"
                y2="1"
              >
                <stop offset="0%" stopColor={accent} stopOpacity={isSingle ? '0.13' : '0.05'} />
                <stop offset="100%" stopColor={accent} stopOpacity="0" />
              </linearGradient>
            )
          })}
        </defs>

        {/* 3 whisper-light dashed horizontal guide lines */}
        {[0.2, 0.55, 0.9].map((frac) => (
          <line
            key={frac}
            x1={PAD_X}
            x2={W - PAD_X}
            y1={PAD_TOP + usableH * frac}
            y2={PAD_TOP + usableH * frac}
            stroke="currentColor"
            strokeOpacity="0.09"
            strokeWidth="0.75"
            strokeDasharray="2 4"
            className="text-fw-muted"
          />
        ))}

        {/* Baseline hairline */}
        <line
          x1={PAD_X}
          x2={W - PAD_X}
          y1={baseY}
          y2={baseY}
          stroke="currentColor"
          strokeOpacity="0.14"
          strokeWidth="0.75"
          className="text-fw-muted"
        />

        {/* Hover vertical hairline */}
        {hoveredIdx !== null && hoveredIdx < n && (
          <line
            x1={xAt(hoveredIdx)}
            x2={xAt(hoveredIdx)}
            y1={PAD_TOP}
            y2={baseY}
            stroke="currentColor"
            strokeOpacity="0.2"
            strokeWidth="0.75"
            className="text-fw-muted"
          />
        )}

        {/* Multi-series smooth hairline curves (no heavy bars) */}
        {n > 0 &&
          series.map(({ chartType, buckets }) => {
            const accent = NOTIF_METRIC_ACCENTS[chartType]
            const maxValue = hasMixedUnits ? Math.max(1, buckets.peak) : sharedMax
            const coords = buckets.points.map((p, i) => ({
              x: xAt(i),
              y: PAD_TOP + usableH - (p.value / maxValue) * usableH,
            }))
            const linePath = buildSmoothPath(coords, PAD_TOP, baseY)
            const areaPath =
              coords.length > 0
                ? `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${baseY.toFixed(1)} L ${coords[0].x.toFixed(1)} ${baseY.toFixed(1)} Z`
                : ''
            const peakIdx =
              buckets.peak > 0
                ? buckets.points.findIndex((p) => p.value === buckets.peak)
                : -1

            return (
              <g key={chartType} data-testid={`notif-series-${chartType}`}>
                {buckets.total > 0 && (
                  <path d={areaPath} fill={`url(#notif-grad-${chartType})`} />
                )}
                <path
                  d={linePath}
                  fill="none"
                  stroke={accent}
                  strokeWidth={isSingle ? '1.5' : '1.35'}
                  strokeOpacity={buckets.total > 0 ? '0.92' : '0.3'}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  vectorEffect="non-scaling-stroke"
                />
                {/* Subtle peak marker when idle */}
                {hoveredIdx === null && peakIdx >= 0 && (
                  <circle
                    cx={coords[peakIdx].x}
                    cy={coords[peakIdx].y}
                    r="2.4"
                    fill={accent}
                  />
                )}
                {/* Crisp point marker on hovered bucket */}
                {hoveredIdx !== null && hoveredIdx < coords.length && (
                  <circle
                    cx={coords[hoveredIdx].x}
                    cy={coords[hoveredIdx].y}
                    r="2.6"
                    fill={accent}
                  />
                )}
              </g>
            )
          })}

        {/* Invisible per-bucket hover hit targets */}
        {n > 0 &&
          firstPoints.map((p, i) => (
            <rect
              key={`hit-${i}`}
              x={Math.max(0, xAt(i) - slotW / 2)}
              y={0}
              width={slotW}
              height={H}
              fill="transparent"
              onMouseEnter={() => setHoveredIdx(i)}
            >
              <title>
                {series
                  .map(
                    (s) =>
                      `${chartTypeSpec(s.chartType).label}: ${formatNotificationChartValue(s.buckets.points[i]?.value ?? 0, s.buckets.unit)}`,
                  )
                  .join(' · ') + (p.label ? ` (${p.label})` : '')}
              </title>
            </rect>
          ))}
      </svg>

      {allEmpty && n > 0 && (
        <div className="mt-1 text-[11px] text-fw-muted">
          No{' '}
          {singleSeries
            ? chartTypeSpec(singleSeries.chartType).label.toLowerCase()
            : 'selected activity'}{' '}
          in this timeframe.
        </div>
      )}

      <div className="flex justify-between mt-1 text-[9px] leading-none text-fw-muted/80 font-mono tabular-nums">
        {firstPoints.map((p, i) => (
          <span key={`l-${i}`} className="min-w-0 truncate">
            {p.label}
          </span>
        ))}
      </div>
    </div>
  )
}
