import { useEffect, useState } from 'react'
import { Check, RefreshCw } from 'lucide-react'
import { formatRelativeTime } from '../lib/format'
import {
  acceptListChangeAlert,
  getPendingListChangeAlerts,
  subscribeReplaceableListAlerts,
  type ReplaceableListChangeAlert,
} from '../lib/nostr/replaceableListAlert'
import { useAuthStore } from '../lib/store/useAuthStore'

/**
 * T53 — Compact borderless banner surfacing replaceable list edits made in another Nostr client
 * (mute list kind:10000, follows kind:3, NIP-65 relays kind:10002, DM relays kind:10050).
 */
export function ReplaceableListAlertBanner() {
  const pubkey = useAuthStore((s) => s.pubkey)
  const [alerts, setAlerts] = useState<ReplaceableListChangeAlert[]>(() =>
    pubkey ? getPendingListChangeAlerts(pubkey) : [],
  )

  useEffect(() => {
    if (!pubkey) {
      setAlerts([])
      return
    }
    const sync = () => setAlerts(getPendingListChangeAlerts(pubkey))
    sync()
    return subscribeReplaceableListAlerts(sync)
  }, [pubkey])

  if (!pubkey || alerts.length === 0) return null

  return (
    <div className="space-y-1.5 px-4 py-2.5 border-b border-fw-outline-variant bg-fw-surface-1/60">
      {alerts.map((alert) => (
        <div
          key={alert.id}
          className="flex items-center justify-between gap-3 rounded-xl bg-fw-surface-2/80 px-3 py-2 text-xs"
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 flex-wrap">
              <RefreshCw className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span className="font-semibold text-fw-text">{alert.summary}</span>
              <span className="text-[11px] text-fw-muted">
                Changed in another app · {formatRelativeTime(alert.createdAt)}
              </span>
            </div>
            <div className="flex items-center gap-2 mt-1 flex-wrap">
              {alert.added.length > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-fw-success-text text-[10px] font-semibold uppercase tracking-wide">
                  {alert.added.length} added
                </span>
              )}
              {alert.removed.length > 0 && (
                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-400 text-[10px] font-semibold uppercase tracking-wide">
                  {alert.removed.length} removed
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => acceptListChangeAlert(pubkey, alert.id)}
            className="px-3 py-1.5 rounded-lg bg-fw-primary/15 hover:bg-fw-primary/25 text-fw-accent-text text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition shrink-0"
          >
            <Check className="w-3.5 h-3.5" />
            Accept
          </button>
        </div>
      ))}
    </div>
  )
}
