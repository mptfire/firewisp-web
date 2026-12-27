import { useEffect, useState } from 'react'
import type { RelayStatus } from '../../lib/nostr/pool'
import {
  classifyRelayHealth,
  relayHealth,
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

/** Returns unique relay URLs currently classified as down / error / in-cooldown. */
export function getUnhealthyRelays(
  urls: readonly string[],
  relayStatuses: Record<string, RelayStatus | string | undefined>,
): string[] {
  const seen = new Set<string>()
  const unhealthy: string[] = []
  for (const url of urls) {
    if (!url || seen.has(url)) continue
    seen.add(url)
    const rating = getRelayHealthRating(url, relayStatuses[url])
    if (rating.tier === 'down') {
      unhealthy.push(url)
    }
  }
  return unhealthy
}

export function relayHealthRowBg(tier: RelayHealthTier): string {
  switch (tier) {
    case 'fast':
    case 'ok':
      return 'bg-emerald-500/8'
    case 'slow':
    case 'degraded':
    case 'checking':
      return 'bg-amber-500/10'
    case 'down':
      return 'bg-red-500/10'
    default:
      return 'bg-fw-surface-1'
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

function barFillClass(tier: RelayHealthTier, score: number | null): string {
  if (tier === 'down' || (score !== null && score < 40)) return 'bg-red-400'
  if (tier === 'slow' || tier === 'degraded' || tier === 'checking' || (score !== null && score < 75)) {
    return 'bg-amber-400'
  }
  if (tier === 'fast' || tier === 'ok') return 'bg-emerald-400'
  return 'bg-fw-surface-3'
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

interface RelayHealthBadgeProps {
  rating: RelayHealthRating
  compact?: boolean
}

/**
 * Borderless inline relay health meter:
 * capability flags (AUTH / Meta / Paid / PoW) + RTT + color-coded health bar + health %.
 */
export function RelayHealthBadge({ rating, compact = false }: RelayHealthBadgeProps) {
  const pct = rating.score
  const barWidth =
    pct !== null ? `${Math.max(pct === 0 ? 0 : 12, Math.min(100, pct))}%` : rating.tier === 'checking' ? '45%' : '0%'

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
        <span className="hidden sm:inline text-[10px] font-mono tabular-nums text-fw-muted">
          {rating.latencyLabel}
        </span>
      )}
      <span
        className="w-10 h-1.5 rounded-full bg-fw-surface-3 overflow-hidden shrink-0"
        aria-hidden="true"
      >
        <span
          className={`block h-full rounded-full transition-all duration-300 ${barFillClass(rating.tier, pct)} ${
            rating.tier === 'checking' ? 'animate-pulse' : ''
          }`}
          style={{ width: barWidth }}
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
