import { useEffect, useState } from 'react'
import type { RelayStatus } from '../../lib/nostr/pool'
import {
  classifyRelayHealth,
  isRelayPersistentlyUnhealthy,
  relayHealth,
  type RelayDayTrendPoint,
  type RelayHealthRating,
  type RelayHealthTier,
} from '../../lib/nostr/relayHealth'

/** Subscribes a Settings/DM/Layout component to local relayHealth updates without polling. */
export function useRelayHealthVersion(): number {
  const [version, setVersion] = useState(0)
  useEffect(() => relayHealth.subscribe(() => setVersion((v) => v + 1)), [])
  return version
}

export function getRelayHealthRating(
  url: string,
  status: RelayStatus | string | undefined,
): RelayHealthRating {
  return classifyRelayHealth(url, status, relayHealth.getSnapshot(url))
}

/**
 * Returns unique relay URLs that have been persistently unreachable across 5+ days
 * (zero successful connections across the 5-day history window). Transient maintenance
 * blips still show their live status dot in Settings -> Relays without firing warnings.
 */
export function getUnhealthyRelays(
  urls: readonly string[],
  relayStatuses: Record<string, RelayStatus | string | undefined>,
): string[] {
  const seen = new Set<string>()
  const unhealthy: string[] = []
  for (const url of urls) {
    if (!url || seen.has(url)) continue
    seen.add(url)
    const status = relayStatuses[url] ?? relayStatuses[url.replace(/\/+$/, '')]
    const rating = getRelayHealthRating(url, status)
    if (isRelayPersistentlyUnhealthy(rating)) {
      unhealthy.push(url)
    }
  }
  return unhealthy
}

/** Neutral row container — no full-width colored wash. */
export function relayHealthRowBg(_tier: RelayHealthTier): string {
  return 'bg-fw-surface-1'
}

/** Text-width tint tightly hugging only the relay URL text (borderless). */
export function relayUrlChipClass(tier: RelayHealthTier): string {
  switch (tier) {
    case 'fast':
    case 'ok':
      return 'bg-emerald-500/14 text-fw-text'
    case 'slow':
    case 'degraded':
    case 'checking':
      return 'bg-amber-500/15 text-fw-text'
    case 'down':
      return 'bg-red-500/15 text-fw-error-text'
    default:
      return 'bg-fw-surface-2/70 text-fw-text-secondary'
  }
}

export function relayHealthDotClass(tier: RelayHealthTier): string {
  switch (tier) {
    case 'fast':
    case 'ok':
      return 'bg-emerald-400'
    case 'slow':
    case 'degraded':
    case 'checking':
      return 'bg-amber-400'
    case 'down':
      return 'bg-red-400'
    default:
      return 'bg-fw-surface-3'
  }
}

function scoreTextClass(tier: RelayHealthTier): string {
  switch (tier) {
    case 'fast':
    case 'ok':
      return 'text-fw-success-text'
    case 'slow':
    case 'degraded':
    case 'checking':
      return 'text-fw-warning-text'
    case 'down':
      return 'text-fw-error-text'
    default:
      return 'text-fw-muted'
  }
}

function trendBarColor(point: RelayDayTrendPoint): string {
  switch (point.status) {
    case 'good':
      return 'bg-emerald-400'
    case 'warn':
      return 'bg-amber-400'
    case 'bad':
      return 'bg-red-400'
    default:
      return 'bg-fw-surface-3/70'
  }
}

function trendBarHeightClass(point: RelayDayTrendPoint): string {
  if (point.status === 'none') return 'h-1'
  if (point.score === null) return 'h-1.5'
  if (point.score >= 85) return 'h-3'
  if (point.score >= 55) return 'h-2'
  return 'h-1.5'
}

interface RelayHealthBadgeProps {
  rating: RelayHealthRating
  compact?: boolean
}

/**
 * Borderless inline relay health meter:
 * capability flags (AUTH / Meta / Paid / PoW) + RTT + 5-day trend sparkbars + traffic-light + %.
 */
export function RelayHealthBadge({ rating, compact = false }: RelayHealthBadgeProps) {
  const pct = rating.score
  const isRed = rating.tier === 'down'
  const isAmber =
    rating.tier === 'slow' || rating.tier === 'degraded' || rating.tier === 'checking'
  const isGreen = rating.tier === 'fast' || rating.tier === 'ok'

  return (
    <div
      className="flex items-center gap-1.5 shrink-0"
      title={rating.tooltip}
      aria-label={rating.tooltip}
    >
      {!compact &&
        rating.flags.map((flag) => (
          <span
            key={flag}
            className="px-1.5 py-0.5 rounded bg-fw-surface-2 text-[10px] font-medium text-fw-muted leading-none"
          >
            {flag}
          </span>
        ))}
      {rating.latencyLabel && (
        <span className="hidden md:inline text-[10px] font-mono tabular-nums text-fw-muted">
          {rating.latencyLabel}
        </span>
      )}
      {/* Last 5-day local health trend (oldest -> today) */}
      <span
        className="hidden sm:inline-flex items-end gap-0.5 h-3.5 px-1 py-0.5 rounded bg-fw-surface-2/60 shrink-0"
        title={rating.trend5d
          .map((d) => `${d.day.slice(5)}: ${d.score !== null ? `${d.score}%` : 'no data'}`)
          .join(' · ')}
        aria-label="Last 5 days relay health trend"
      >
        {rating.trend5d.map((point) => (
          <span
            key={point.day}
            className={`w-1 rounded-full ${trendBarHeightClass(point)} ${trendBarColor(point)}`}
          />
        ))}
      </span>
      {/* Traffic-light indicator (Red / Amber / Green) */}
      <span
        className="inline-flex items-center gap-0.5 px-1.5 py-1 rounded-full bg-fw-surface-2 shrink-0"
        aria-hidden="true"
      >
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            isRed ? 'bg-red-400 shadow-[0_0_5px_rgba(248,113,113,0.75)]' : 'bg-fw-surface-3/60'
          }`}
        />
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            isAmber
              ? `bg-amber-400 shadow-[0_0_5px_rgba(251,191,36,0.75)] ${rating.tier === 'checking' ? 'animate-pulse' : ''}`
              : 'bg-fw-surface-3/60'
          }`}
        />
        <span
          className={`w-1.5 h-1.5 rounded-full ${
            isGreen ? 'bg-emerald-400 shadow-[0_0_5px_rgba(52,211,153,0.75)]' : 'bg-fw-surface-3/60'
          }`}
        />
      </span>
      <span
        className={`min-w-[2.25rem] text-right text-[10px] font-mono font-semibold tabular-nums leading-none ${scoreTextClass(rating.tier)}`}
      >
        {pct !== null ? `${pct}%` : rating.tier === 'checking' ? '…' : '—'}
      </span>
    </div>
  )
}
