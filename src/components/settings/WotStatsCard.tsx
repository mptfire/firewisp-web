import { useMemo, useState } from 'react'
import { Download, RotateCcw, TrendingUp } from 'lucide-react'
import {
  computeWotStatsSummary,
  formatWotHistoryCsv,
  type WotStatsPoint,
  type WotStatsRange,
} from '../../lib/nostr/wot'

interface WotStatsCardProps {
  pubkey: string
  followsCount: number
  trusted2HopCount: number
  total2HopCount: number
  wotMinVouches: number
  history: readonly WotStatsPoint[]
  onClearHistory: (pubkey: string) => Promise<void>
}

type SeriesMode = 'both' | 'follows' | 'secondHop'

const RANGE_OPTIONS: ReadonlyArray<{ id: WotStatsRange; label: string }> = [
  { id: '7d', label: '7D' },
  { id: '28d', label: '28D' },
  { id: '6m', label: '6M' },
  { id: '1y', label: '1Y' },
  { id: 'all', label: 'All' },
]

const SERIES_OPTIONS: ReadonlyArray<{ id: SeriesMode; label: string }> = [
  { id: 'both', label: 'Both' },
  { id: 'follows', label: 'Follows' },
  { id: 'secondHop', label: '2nd Hop' },
]

function formatDeltaBadge(delta: number | null): { text: string; tone: string } {
  if (delta === null) {
    return { text: 'baseline', tone: 'text-fw-muted' }
  }
  if (delta > 0) {
    return { text: `+${delta.toLocaleString()}`, tone: 'text-fw-success-text' }
  }
  if (delta < 0) {
    return { text: delta.toLocaleString(), tone: 'text-fw-error-text' }
  }
  return { text: '0', tone: 'text-fw-muted' }
}

function buildNormalizedCoords(
  values: readonly number[],
  width: number,
  height: number,
  padX: number,
  padTop: number,
  padBottom: number,
): Array<{ x: number; y: number }> {
  if (values.length === 0) return []
  const plotW = width - padX * 2
  const plotH = height - padTop - padBottom
  const minVal = Math.min(...values)
  const maxVal = Math.max(...values)
  const span = maxVal - minVal

  return values.map((v, idx) => {
    const x =
      values.length === 1
        ? padX + plotW / 2
        : padX + (idx / (values.length - 1)) * plotW
    const ratio = span === 0 ? 0.5 : (v - minVal) / span
    const y = padTop + plotH - ratio * plotH
    return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) }
  })
}

export function WotStatsCard({
  pubkey,
  followsCount,
  trusted2HopCount,
  total2HopCount,
  wotMinVouches,
  history,
  onClearHistory,
}: WotStatsCardProps) {
  const [range, setRange] = useState<WotStatsRange>('28d')
  const [seriesMode, setSeriesMode] = useState<SeriesMode>('both')
  const [selectedDay, setSelectedDay] = useState<string | null>(null)
  const [confirmReset, setConfirmReset] = useState(false)

  const summary = useMemo(() => computeWotStatsSummary(history, range), [history, range])

  const activePoint = useMemo(() => {
    if (summary.points.length === 0) return null
    if (selectedDay) {
      const found = summary.points.find((p) => p.day === selectedDay)
      if (found) return found
    }
    return summary.points[summary.points.length - 1] ?? null
  }, [selectedDay, summary.points])

  const svgWidth = 560
  const svgHeight = 150
  const padX = 14
  const padTop = 14
  const padBottom = 16

  const followsCoords = useMemo(
    () =>
      buildNormalizedCoords(
        summary.points.map((p) => p.follows),
        svgWidth,
        svgHeight,
        padX,
        padTop,
        padBottom,
      ),
    [summary.points],
  )

  const secondHopCoords = useMemo(
    () =>
      buildNormalizedCoords(
        summary.points.map((p) => p.trusted2Hop),
        svgWidth,
        svgHeight,
        padX,
        padTop,
        padBottom,
      ),
    [summary.points],
  )

  const showFollows = seriesMode === 'both' || seriesMode === 'follows'
  const showSecondHop = seriesMode === 'both' || seriesMode === 'secondHop'

  const followsDelta = formatDeltaBadge(summary.followsDelta)
  const trustedDelta = formatDeltaBadge(summary.trusted2HopDelta)
  const totalDelta = formatDeltaBadge(summary.total2HopDelta)

  const liveFollows = summary.latest?.follows ?? followsCount
  const liveTrusted = summary.latest?.trusted2Hop ?? trusted2HopCount
  const liveTotal = summary.latest?.total2Hop ?? total2HopCount

  const handleExportCsv = () => {
    if (history.length === 0) return
    const csv = formatWotHistoryCsv(history)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `firewisp-wot-history-${pubkey.slice(0, 8)}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <div className="p-3 rounded-xl bg-fw-surface-0 border border-fw-outline-variant space-y-3 text-xs">
      {/* Header + Range / Series Switchers */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <TrendingUp className="w-3.5 h-3.5 text-fw-accent-text shrink-0" />
          <span className="font-semibold text-fw-text">WoT Growth &amp; Stats History</span>
          <span className="text-[11px] text-fw-muted">
            ({history.length} {history.length === 1 ? 'day' : 'days'} recorded)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div
            role="group"
            aria-label="WoT stats date range"
            className="inline-flex items-center rounded-lg bg-fw-surface-1 border border-fw-outline-variant p-0.5 gap-0.5"
          >
            {RANGE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={range === opt.id}
                onClick={() => {
                  setRange(opt.id)
                  setSelectedDay(null)
                }}
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                  range === opt.id
                    ? 'bg-fw-primary text-fw-on-primary'
                    : 'text-fw-muted hover:text-fw-text'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div
            role="group"
            aria-label="WoT chart series"
            className="inline-flex items-center rounded-lg bg-fw-surface-1 border border-fw-outline-variant p-0.5 gap-0.5"
          >
            {SERIES_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={seriesMode === opt.id}
                onClick={() => setSeriesMode(opt.id)}
                className={`px-2 py-0.5 rounded-md text-[11px] font-medium transition cursor-pointer ${
                  seriesMode === opt.id
                    ? 'bg-fw-surface-3 text-fw-text border border-fw-outline-variant'
                    : 'text-fw-muted hover:text-fw-text border border-transparent'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 3 Metric Tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        <div className="p-2.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant">
          <div className="text-[11px] text-fw-muted">Follows (1st hop)</div>
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="text-base font-bold text-fw-text tabular-nums">
              {liveFollows.toLocaleString()}
            </span>
            <span className={`text-[11px] font-semibold tabular-nums ${followsDelta.tone}`}>
              {followsDelta.text}
            </span>
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant">
          <div className="text-[11px] text-fw-muted">
            Trusted 2nd Hop (≥{wotMinVouches} vouches)
          </div>
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="text-base font-bold text-fw-text tabular-nums">
              {liveTrusted.toLocaleString()}
            </span>
            <span className={`text-[11px] font-semibold tabular-nums ${trustedDelta.tone}`}>
              {trustedDelta.text}
            </span>
          </div>
        </div>

        <div className="p-2.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant">
          <div className="text-[11px] text-fw-muted">Total 2nd Hop (1+ vouch)</div>
          <div className="mt-0.5 flex items-baseline justify-between gap-2">
            <span className="text-base font-bold text-fw-text tabular-nums">
              {liveTotal.toLocaleString()}
            </span>
            <span className={`text-[11px] font-semibold tabular-nums ${totalDelta.tone}`}>
              {totalDelta.text}
            </span>
          </div>
        </div>
      </div>

      {/* Trend Chart */}
      {summary.points.length >= 2 ? (
        <div className="p-2.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-3">
              {showFollows && (
                <span className="inline-flex items-center gap-1.5 text-fw-text-secondary">
                  <span
                    className="w-2.5 h-0.5 rounded-full inline-block"
                    style={{ backgroundColor: 'var(--color-accent-text)' }}
                  />
                  <span>Follows</span>
                </span>
              )}
              {showSecondHop && (
                <span className="inline-flex items-center gap-1.5 text-fw-text-secondary">
                  <span
                    className="w-2.5 h-0.5 rounded-full inline-block"
                    style={{ backgroundColor: 'var(--color-success-text)' }}
                  />
                  <span>Trusted 2nd Hop</span>
                </span>
              )}
            </div>

            {activePoint && (
              <div className="text-fw-muted tabular-nums">
                <span className="font-medium text-fw-text">{activePoint.day}</span>
                {' · '}
                <span>{activePoint.follows.toLocaleString()} follows</span>
                {' · '}
                <span>{activePoint.trusted2Hop.toLocaleString()} trusted 2-hop</span>
              </div>
            )}
          </div>

          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            className="w-full h-36 overflow-visible select-none"
            role="img"
            aria-label={`WoT growth chart over ${range}`}
            onMouseLeave={() => setSelectedDay(null)}
          >
            {/* Subtle horizontal guide lines */}
            {[padTop, svgHeight / 2, svgHeight - padBottom].map((yPos, i) => (
              <line
                key={i}
                x1={padX}
                y1={yPos}
                x2={svgWidth - padX}
                y2={yPos}
                stroke="var(--color-outline-variant)"
                strokeWidth="1"
                strokeDasharray="3 3"
              />
            ))}

            {showSecondHop && secondHopCoords.length >= 2 && (
              <>
                <polyline
                  fill="none"
                  stroke="var(--color-success-text)"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={secondHopCoords.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                />
                {secondHopCoords.map((pt, idx) => {
                  const pointDay = summary.points[idx]?.day
                  const isSelected = pointDay && activePoint?.day === pointDay
                  return (
                    <circle
                      key={`2h-${pointDay}`}
                      cx={pt.x}
                      cy={pt.y}
                      r={isSelected ? 4.2 : 2.5}
                      fill="var(--color-success-text)"
                    />
                  )
                })}
              </>
            )}

            {showFollows && followsCoords.length >= 2 && (
              <>
                <polyline
                  fill="none"
                  stroke="var(--color-accent-text)"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  points={followsCoords.map((pt) => `${pt.x},${pt.y}`).join(' ')}
                />
                {followsCoords.map((pt, idx) => {
                  const pointDay = summary.points[idx]?.day
                  const isSelected = pointDay && activePoint?.day === pointDay
                  return (
                    <circle
                      key={`f-${pointDay}`}
                      cx={pt.x}
                      cy={pt.y}
                      r={isSelected ? 4.2 : 2.5}
                      fill="var(--color-accent-text)"
                    />
                  )
                })}
              </>
            )}

            {/* Wide hit zones for hover & click selection per day */}
            {summary.points.map((p, idx) => {
              const xCenter = followsCoords[idx]?.x ?? padX
              const sliceW =
                summary.points.length > 1 ? (svgWidth - padX * 2) / summary.points.length : svgWidth
              const hitW = Math.max(10, sliceW)
              return (
                <rect
                  key={`hit-${p.day}`}
                  x={Math.max(0, xCenter - hitW / 2)}
                  y={0}
                  width={hitW}
                  height={svgHeight}
                  fill="transparent"
                  className="cursor-pointer"
                  onMouseEnter={() => setSelectedDay(p.day)}
                  onClick={() => setSelectedDay(p.day)}
                >
                  <title>{`${p.day}: ${p.follows} follows, ${p.trusted2Hop} trusted 2-hop, ${p.total2Hop} total 2-hop`}</title>
                </rect>
              )
            })}
          </svg>

          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-fw-muted">
            <span>
              {summary.points[0]?.day} → {summary.points[summary.points.length - 1]?.day}
            </span>
            {seriesMode !== 'both' ? (
              <span className="tabular-nums">
                {seriesMode === 'follows'
                  ? `Range: ${Math.min(...summary.points.map((p) => p.follows)).toLocaleString()}–${summary.peakFollows.toLocaleString()} follows`
                  : `Range: ${Math.min(...summary.points.map((p) => p.trusted2Hop)).toLocaleString()}–${summary.peakTrusted2Hop.toLocaleString()} trusted 2-hop`}
              </span>
            ) : (
              <span className="tabular-nums">
                Peak in range: {summary.peakFollows.toLocaleString()} follows ·{' '}
                {summary.peakTrusted2Hop.toLocaleString()} trusted 2-hop
              </span>
            )}
          </div>
        </div>
      ) : (
        <div className="p-3 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-[11px] text-fw-muted">
          Baseline recorded for today ({summary.latest?.day ?? 'UTC'}). Daily snapshots save privately
          in your browser&apos;s IndexedDB whenever you visit or refresh your Web of Trust, filling
          in 7-day, 28-day, 6-month, and 1-year trend curves automatically.
        </div>
      )}

      {/* Footer Export / Reset */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <button
          type="button"
          disabled={history.length === 0}
          onClick={handleExportCsv}
          className="px-2.5 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-fw-text-secondary disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Download className="w-3 h-3 text-fw-accent-text" />
          Export CSV
        </button>

        {!confirmReset ? (
          <button
            type="button"
            disabled={history.length === 0}
            onClick={() => setConfirmReset(true)}
            className="px-2.5 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-fw-muted hover:text-fw-error-text disabled:opacity-40 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Reset history
          </button>
        ) : (
          <div className="inline-flex items-center gap-1.5">
            <button
              type="button"
              onClick={async () => {
                setConfirmReset(false)
                setSelectedDay(null)
                await onClearHistory(pubkey)
              }}
              className="px-2.5 py-1 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/40 text-fw-error-text font-semibold cursor-pointer"
            >
              Confirm reset
            </button>
            <button
              type="button"
              onClick={() => setConfirmReset(false)}
              className="px-2 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-fw-text-secondary cursor-pointer"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  )
}
