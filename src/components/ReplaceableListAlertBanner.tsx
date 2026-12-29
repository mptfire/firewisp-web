import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import { Check, RefreshCw } from 'lucide-react'
import { formatRelativeTime } from '../lib/format'
import {
  acceptListChangeAlert,
  getPendingListChangeAlerts,
  parseListAlertItem,
  subscribeReplaceableListAlerts,
  type MonitoredListKind,
  type ReplaceableListChangeAlert,
} from '../lib/nostr/replaceableListAlert'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { Avatar } from './Avatar'

const DEFAULT_VISIBLE_ITEMS = 5

function shortPubkeyLabel(pubkey: string): string {
  try {
    const npub = nip19.npubEncode(pubkey)
    return `${npub.slice(0, 12)}…${npub.slice(-4)}`
  } catch {
    return `${pubkey.slice(0, 8)}…${pubkey.slice(-4)}`
  }
}

function ListDiffGroup({
  kind,
  direction,
  items,
  expanded,
  onToggleExpand,
}: {
  kind: MonitoredListKind
  direction: 'added' | 'removed'
  items: string[]
  expanded: boolean
  onToggleExpand: () => void
}) {
  const profiles = useNostrStore((s) => s.profiles)
  if (items.length === 0) return null

  const isAdded = direction === 'added'
  const sign = isAdded ? '+' : '−'
  const badgeClass = isAdded
    ? 'bg-emerald-500/15 text-fw-success-text'
    : 'bg-amber-500/15 text-amber-800 dark:text-amber-400'
  const itemTextClass = isAdded ? 'text-fw-success-text' : 'text-amber-800 dark:text-amber-400'
  const visible = expanded ? items : items.slice(0, DEFAULT_VISIBLE_ITEMS)
  const hiddenCount = items.length - visible.length

  return (
    <div className="flex items-center gap-1.5 flex-wrap">
      <span
        className={`px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide shrink-0 ${badgeClass}`}
      >
        {items.length} {direction}
      </span>
      {visible.map((raw) => {
        const parsed = parseListAlertItem(kind, raw)
        if (parsed.type === 'pubkey') {
          const p = profiles[parsed.pubkey]
          const label = p?.display_name?.trim() || p?.name?.trim() || shortPubkeyLabel(parsed.pubkey)
          return (
            <Link
              key={`${direction}-${raw}`}
              to={`/p/${parsed.pubkey}`}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-fw-surface-1/90 hover:bg-fw-surface-3 text-fw-text text-[11px] font-medium transition max-w-[200px]"
              title={`${isAdded ? 'Added' : 'Removed'}: ${label}`}
            >
              <span className={`font-bold shrink-0 ${itemTextClass}`}>{sign}</span>
              <Avatar src={p?.picture} pubkey={parsed.pubkey} name={label} size="xs" />
              <span className="truncate">{label}</span>
            </Link>
          )
        }
        if (parsed.type === 'event') {
          return (
            <Link
              key={`${direction}-${raw}`}
              to={`/e/${parsed.eventId}`}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-fw-surface-1/90 hover:bg-fw-surface-3 text-fw-text text-[11px] font-mono transition"
            >
              <span className={`font-bold ${itemTextClass}`}>{sign}</span>
              <span>{parsed.label}</span>
            </Link>
          )
        }
        return (
          <span
            key={`${direction}-${raw}`}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-fw-surface-1/90 text-fw-text-secondary text-[11px] font-mono break-all"
          >
            <span className={`font-bold ${itemTextClass}`}>{sign}</span>
            <span>{parsed.label}</span>
          </span>
        )
      })}
      {hiddenCount > 0 && (
        <button
          type="button"
          onClick={onToggleExpand}
          className="px-1.5 py-0.5 text-[11px] font-medium text-fw-accent-text hover:underline cursor-pointer"
        >
          +{hiddenCount} more
        </button>
      )}
      {expanded && items.length > DEFAULT_VISIBLE_ITEMS && (
        <button
          type="button"
          onClick={onToggleExpand}
          className="px-1.5 py-0.5 text-[11px] font-medium text-fw-muted hover:text-fw-text cursor-pointer"
        >
          Show less
        </button>
      )}
    </div>
  )
}

/**
 * T53 — Compact borderless banner surfacing replaceable list edits made in another Nostr client
 * (mute list kind:10000, follows kind:3, NIP-65 relays kind:10002, DM relays kind:10050).
 */
export function ReplaceableListAlertBanner() {
  const pubkey = useAuthStore((s) => s.pubkey)
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const [alerts, setAlerts] = useState<ReplaceableListChangeAlert[]>(() =>
    pubkey ? getPendingListChangeAlerts(pubkey) : [],
  )
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({})

  useEffect(() => {
    if (!pubkey) {
      setAlerts([])
      return
    }
    const sync = () => setAlerts(getPendingListChangeAlerts(pubkey))
    sync()
    return subscribeReplaceableListAlerts(sync)
  }, [pubkey])

  const referencedPubkeys = useMemo(() => {
    const out: string[] = []
    const seen = new Set<string>()
    for (const alert of alerts) {
      for (const raw of [...alert.added, ...alert.removed]) {
        const parsed = parseListAlertItem(alert.kind, raw)
        if (parsed.type === 'pubkey' && !seen.has(parsed.pubkey)) {
          seen.add(parsed.pubkey)
          out.push(parsed.pubkey)
        }
      }
    }
    return out
  }, [alerts])

  useEffect(() => {
    const missing = referencedPubkeys.filter((pk) => !profiles[pk]).slice(0, 30)
    if (missing.length > 0) {
      void fetchProfiles(missing)
    }
  }, [referencedPubkeys, profiles, fetchProfiles])

  if (!pubkey || alerts.length === 0) return null

  return (
    <div className="space-y-1.5 px-4 py-2.5 border-b border-fw-outline-variant bg-fw-surface-1/60">
      {alerts.map((alert) => {
        const isExpanded = Boolean(expandedIds[alert.id])
        const toggleExpand = () =>
          setExpandedIds((prev) => ({ ...prev, [alert.id]: !prev[alert.id] }))
        return (
          <div
            key={alert.id}
            className="flex items-start justify-between gap-3 bg-fw-surface-2/80 px-3 py-2 text-xs"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <RefreshCw className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />
                <span className="font-semibold text-fw-text">{alert.summary}</span>
                <span className="text-[11px] text-fw-muted">
                  Changed in another app · {formatRelativeTime(alert.createdAt)}
                </span>
              </div>
              <div className="space-y-1.5 mt-1.5">
                <ListDiffGroup
                  kind={alert.kind}
                  direction="added"
                  items={alert.added}
                  expanded={isExpanded}
                  onToggleExpand={toggleExpand}
                />
                <ListDiffGroup
                  kind={alert.kind}
                  direction="removed"
                  items={alert.removed}
                  expanded={isExpanded}
                  onToggleExpand={toggleExpand}
                />
              </div>
            </div>
            <button
              type="button"
              onClick={() => acceptListChangeAlert(pubkey, alert.id)}
              className="px-3 py-1.5 bg-fw-primary/15 hover:bg-fw-primary/25 text-fw-accent-text text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition shrink-0"
            >
              <Check className="w-3.5 h-3.5" />
              Accept
            </button>
          </div>
        )
      })}
    </div>
  )
}
