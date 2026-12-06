import { forwardRef, useId, useMemo } from 'react'
import { createPortal } from 'react-dom'
import {
  clockArcPoint,
  computeTimechainMetrics,
  describeClockArc,
} from '../lib/timechain'

const CENTER = 110
const CARD_WIDTH = 324
const ESTIMATED_CARD_HEIGHT = 254

const DIAL_TICKS = Array.from({ length: 120 }, (_, index) => {
  const major = index % 10 === 0
  const inside = clockArcPoint(CENTER, major ? 98 : 101, index / 120)
  const outside = clockArcPoint(CENTER, 106, index / 120)
  return {
    key: index,
    x1: inside.x.toFixed(2),
    y1: inside.y.toFixed(2),
    x2: outside.x.toFixed(2),
    y2: outside.y.toFixed(2),
    opacity: major ? 0.9 : 0.45,
  }
})

interface TimechainHoverWheelProps {
  height: number
  anchorRect: DOMRect
  onPointerEnter: () => void
  onPointerLeave: (e: React.PointerEvent<HTMLElement>) => void
}

export const TimechainHoverWheel = forwardRef<HTMLElement, TimechainHoverWheelProps>(
  function TimechainHoverWheel({ height, anchorRect, onPointerEnter, onPointerLeave }, ref) {
    const uid = useId().replace(/:/g, '')
    const gradId = `fw-tc-halving-${uid}`
    const glowId = `fw-tc-glow-${uid}`

    const metrics = useMemo(() => computeTimechainMetrics(height), [height])
    const halvingArc = useMemo(
      () => describeClockArc(CENTER, 91, metrics.halvingProgress),
      [metrics.halvingProgress],
    )
    const difficultyArc = useMemo(
      () => describeClockArc(CENTER, 63, metrics.difficultyProgress),
      [metrics.difficultyProgress],
    )

    if (typeof document === 'undefined' || typeof window === 'undefined') return null

    const viewportW = window.innerWidth
    const viewportH = window.innerHeight
    const left = Math.max(12, Math.min(anchorRect.right + 20, viewportW - CARD_WIDTH - 12))
    const top = Math.max(
      12,
      Math.min(anchorRect.top - 52, viewportH - ESTIMATED_CARD_HEIGHT - 12),
    )
    const triggerMidY = anchorRect.top + anchorRect.height / 2
    const arrowTop = Math.max(20, Math.min(triggerMidY - top - 5, ESTIMATED_CARD_HEIGHT - 36))

    const card = (
      <section
        ref={ref}
        id="consensus-clock"
        role="dialog"
        aria-label={`Timechain consensus clock at block ${metrics.height.toLocaleString('en-US')}`}
        onPointerEnter={onPointerEnter}
        onPointerLeave={onPointerLeave}
        style={{ left: `${left}px`, top: `${top}px`, width: `${CARD_WIDTH}px` }}
        className="fixed z-[60] rounded-2xl border border-fw-outline-variant bg-fw-surface-0 text-fw-text shadow-[0_20px_46px_rgba(0,0,0,0.62),0_3px_10px_rgba(0,0,0,0.42)] select-none"
      >
        {/* Top ember accent line */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-2.5 top-0 h-px"
          style={{
            background:
              'linear-gradient(90deg, transparent, var(--color-primary) 50%, transparent)',
          }}
        />

        {/* Left pointer diamond aligned to BlockClock trigger */}
        <div
          aria-hidden="true"
          style={{ top: `${arrowTop}px` }}
          className="pointer-events-none absolute -left-[5.5px] w-2.5 h-2.5 bg-fw-surface-0 border-l border-b border-fw-outline-variant rotate-45"
        />

        {/* Invisible hover bridge across the 20px gap so pointer travel stays open */}
        <div
          aria-hidden="true"
          style={{ top: `${Math.max(0, arrowTop - 24)}px` }}
          className="absolute right-full w-[26px] h-[56px]"
        />

        {/* Wheel + 4-corner Timechain Calendar stage */}
        <div className="relative h-[252px] mx-3">
          {/* Top-Left: TO HALVING */}
          <div className="absolute top-[17px] left-[3px] grid gap-[3px] font-mono leading-[1.25]">
            <span className="text-[8px] font-bold tracking-[0.07em] text-fw-muted flex items-center gap-[5px]">
              <i className="w-[5px] h-[5px] rounded-[1px] bg-fw-primary inline-block" />
              TO HALVING
            </span>
            <strong className="text-[12px] font-semibold text-fw-text tabular-nums">
              {metrics.blocksToHalving.toLocaleString('en-US')}
            </strong>
            <span className="text-[9px] text-fw-muted">est. {metrics.estHalvingLabel}</span>
          </div>

          {/* Top-Right: TO ADJUST */}
          <div className="absolute top-[17px] right-[3px] grid gap-[3px] font-mono leading-[1.25] text-right">
            <span className="text-[8px] font-bold tracking-[0.07em] text-fw-muted flex items-center justify-end gap-[5px]">
              <i className="w-[5px] h-[5px] rounded-[1px] bg-fw-error inline-block" />
              TO ADJUST
            </span>
            <strong className="text-[12px] font-semibold text-fw-text tabular-nums">
              {metrics.blocksToAdjust.toLocaleString('en-US')}
            </strong>
            <span className="text-[9px] text-fw-muted">~{metrics.adjustDays.toFixed(1)}d</span>
          </div>

          {/* Concentric Dual-Ring Wheel */}
          <div className="w-[176px] h-[176px] absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
            <svg
              viewBox="0 0 220 220"
              role="img"
              aria-label={`Halving epoch ${metrics.epochRoman} ${(metrics.halvingProgress * 100).toFixed(1)}% complete. Difficulty epoch ${(metrics.difficultyProgress * 100).toFixed(1)}% complete.`}
              className="block w-full h-full"
            >
              <defs>
                <linearGradient
                  id={gradId}
                  gradientUnits="userSpaceOnUse"
                  x1="182"
                  y1="31"
                  x2="46"
                  y2="171"
                >
                  <stop stopColor="var(--color-primary)" />
                  <stop offset="0.54" stopColor="var(--color-primary-hover)" />
                  <stop offset="1" stopColor="var(--color-zap)" />
                </linearGradient>
                <filter
                  id={glowId}
                  x="0"
                  y="0"
                  width="220"
                  height="220"
                  filterUnits="userSpaceOnUse"
                >
                  <feGaussianBlur stdDeviation="3" />
                </filter>
              </defs>

              <circle cx={CENTER} cy={CENTER} r="109" fill="none" stroke="var(--color-outline-variant)" />
              <g stroke="var(--color-muted)" strokeWidth="1">
                {DIAL_TICKS.map((t) => (
                  <line
                    key={t.key}
                    x1={t.x1}
                    y1={t.y1}
                    x2={t.x2}
                    y2={t.y2}
                    opacity={t.opacity}
                  />
                ))}
              </g>
              <circle cx={CENTER} cy={CENTER} r="91" fill="none" stroke="var(--color-surface-2)" strokeWidth="10" />
              <circle cx={CENTER} cy={CENTER} r="74.5" fill="none" stroke="var(--color-outline-variant)" />
              <circle cx={CENTER} cy={CENTER} r="63" fill="none" stroke="var(--color-surface-2)" strokeWidth="6" />
              <circle cx={CENTER} cy={CENTER} r="52" fill="var(--color-surface-1)" stroke="var(--color-outline-variant)" />

              <path
                d={halvingArc.d}
                fill="none"
                stroke="var(--color-primary)"
                strokeWidth="11"
                opacity="0.23"
                filter={`url(#${glowId})`}
              />
              <path
                d={halvingArc.d}
                fill="none"
                stroke={`url(#${gradId})`}
                strokeWidth="9"
                strokeLinecap="round"
              />
              <path
                d={difficultyArc.d}
                fill="none"
                stroke="var(--color-error)"
                strokeWidth="5.5"
                strokeLinecap="round"
              />
              <circle
                cx={halvingArc.endX}
                cy={halvingArc.endY}
                r="3"
                fill="var(--color-surface-1)"
                stroke="var(--color-primary)"
                strokeWidth="1.3"
              />
            </svg>

            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-[5px]">
              <span className="font-mono text-[8px] font-semibold leading-[1.1] tracking-[0.13em] text-fw-text-secondary px-1.5 py-1 border border-fw-outline-variant rounded bg-fw-surface-2">
                EPOCH {metrics.epochRoman}
              </span>
              <strong className="font-mono text-[22px] font-bold leading-[1.16] tracking-[-0.06em] tabular-nums text-fw-text">
                {metrics.height.toLocaleString('en-US')}
              </strong>
              <span className="font-mono text-[10px] font-semibold leading-[1.1] text-fw-zap-text">
                {metrics.subsidyBtc} BTC
              </span>
            </div>
          </div>

          {/* Bottom-Left: SUPPLY */}
          <div className="absolute bottom-[17px] left-[3px] grid gap-[3px] font-mono leading-[1.25]">
            <span className="text-[8px] font-bold tracking-[0.07em] text-fw-muted">SUPPLY</span>
            <strong className="text-[12px] font-semibold text-fw-text tabular-nums">
              {(metrics.supplyMinedBtc / 1_000_000).toFixed(2)}M BTC
            </strong>
            <span className="text-[9px] text-fw-muted">
              {metrics.issuedPercent.toFixed(2)}% issued
            </span>
          </div>

          {/* Bottom-Right: SUBSIDY */}
          <div className="absolute bottom-[17px] right-[3px] grid gap-[3px] font-mono leading-[1.25] text-right">
            <span className="text-[8px] font-bold tracking-[0.07em] text-fw-muted">SUBSIDY</span>
            <strong className="text-[12px] font-semibold text-fw-text tabular-nums">
              {metrics.subsidyBtc} BTC
            </strong>
            <span className="text-[9px] text-fw-muted">next {metrics.nextSubsidyBtc}</span>
          </div>
        </div>
      </section>
    )

    return createPortal(card, document.body)
  },
)
