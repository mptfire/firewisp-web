import { useEffect, useState } from 'react'
import type { RelayStatus } from '../../lib/nostr/pool'
import {
  classifyRelayHealth,
  relayHealth,
  type RelayHealthRating,
  type RelayHealthTier,
} from '../../lib/nostr/relayHealth'

/** Subscribes a Settings/DM component to local relayHealth updates without polling. */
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

function gradeBadgeClass(tier: RelayHealthTier): string {
  switch (tier) {
    case 'fast':
    case 'ok':
      return 'bg-emerald-500/15 text-fw-success-text'
    case 'slow':
    case 'degraded':
    case 'checking':
      return 'bg-amber-500/15 text-fw-warning-text'
    case 'down':
      return 'bg-red-500/15 text-fw-error-text'
    default:
      return 'bg-fw-surface-2 text-fw-muted'
  }
}

interface RelayHealthBadgeProps {
  rating: RelayHealthRating
  compact?: boolean
}

/** Borderless inline health indicator: flat tinted grade + monospace RTT + capability flags. */
export function RelayHealthBadge({ rating, compact = false }: RelayHealthBadgeProps) {
  return (
    <div
      className="flex items-center gap-1 shrink-0"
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
        <span className="text-[10px] font-mono tabular-nums text-fw-muted">
          {rating.latencyLabel}
        </span>
      )}
      <span
        className={`px-1.5 py-0.5 rounded text-[10px] font-semibold leading-none ${gradeBadgeClass(rating.tier)}`}
      >
        {rating.label}
      </span>
    </div>
  )
}
