import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import type { Event } from 'nostr-tools/pure'
import { Target, Zap } from 'lucide-react'
import { FIREWISP_RELAY } from '../lib/constants'
import { nostrPool } from '../lib/nostr/pool'
import {
  KIND_ZAP_GOAL,
  parseZapGoal,
  selectActiveProfileGoal,
  tallyZapGoalReceipts,
  type ZapGoal,
} from '../lib/nostr/zapGoals'
import { useSettingsStore } from '../lib/store/useSettingsStore'

const ZapModal = lazy(() =>
  import('./ZapModal').then((m) => ({ default: m.ZapModal })),
)

interface ZapGoalCardProps {
  authorPubkey: string
  authorName: string
  lud16?: string
  /** Optional explicit NIP-75 goal event ID (e.g. from a kind:30311 stream's `goal` tag). */
  goalEventId?: string
  /** Optional stream `a` coordinate (`30311:<host>:<dTag>`) to prioritize stream-bound goals. */
  streamATag?: string
  /** Additional relays to query (e.g. stream relay hints or author write relays). */
  relayHints?: readonly string[]
  compact?: boolean
  className?: string
}

export function ZapGoalCard({
  authorPubkey,
  authorName,
  lud16,
  goalEventId,
  streamATag,
  relayHints,
  compact = false,
  className = '',
}: ZapGoalCardProps) {
  const relays = useSettingsStore((s) => s.relays)
  const [goal, setGoal] = useState<ZapGoal | null>(null)
  const [receipts, setReceipts] = useState<Event[]>([])
  const [zapOpen, setZapOpen] = useState(false)

  const queryRelays = useMemo(() => {
    const out = new Set<string>([FIREWISP_RELAY])
    for (const r of relayHints ?? []) {
      if (r.startsWith('wss://')) out.add(r)
    }
    for (const r of relays) {
      if (r.read && r.url.startsWith('wss://')) out.add(r.url)
    }
    return [...out].slice(0, 8)
  }, [relayHints, relays])

  // 1. Fetch kind:9041 Zap Goal (by explicit ID if provided, else latest active goal by author)
  useEffect(() => {
    const cleanAuthor = authorPubkey.trim().toLowerCase()
    if (!cleanAuthor) {
      setGoal(null)
      return
    }
    let cancelled = false
    setGoal(null)
    setReceipts([])

    void (async () => {
      try {
        const filters = goalEventId
          ? [{ ids: [goalEventId], kinds: [KIND_ZAP_GOAL], limit: 2 }]
          : [{ kinds: [KIND_ZAP_GOAL], authors: [cleanAuthor], limit: 6 }]
        const evs = await nostrPool.queryFast(queryRelays, filters, { maxWaitMs: 4000 })
        if (cancelled) return

        const parsed: ZapGoal[] = []
        for (const ev of evs) {
          const g = parseZapGoal(ev)
          if (!g) continue
          if (!goalEventId && g.pubkey !== cleanAuthor) continue
          parsed.push(g)
        }

        const chosen = goalEventId
          ? parsed[0] ?? null
          : streamATag
            ? selectActiveProfileGoal(
                parsed.filter((g) => g.streamATag === streamATag),
              ) ?? selectActiveProfileGoal(parsed)
            : selectActiveProfileGoal(parsed)

        if (!cancelled) setGoal(chosen)
      } catch {
        // non-fatal
      }
    })()

    return () => {
      cancelled = true
    }
  }, [authorPubkey, goalEventId, streamATag, queryRelays])

  // 2. Fetch + live-subscribe to kind:9735 receipts targeting this goal
  useEffect(() => {
    if (!goal) return
    let active = true
    const goalRelays = [...new Set([...goal.relays, ...queryRelays])].slice(0, 10)
    const seen = new Set<string>()
    const collected: Event[] = []

    const sub = nostrPool.subscribeVerified(
      goalRelays,
      [{ kinds: [9735], '#e': [goal.id], limit: 300 }],
      {
        onevent: (ev) => {
          if (!active || seen.has(ev.id)) return
          seen.add(ev.id)
          collected.push(ev)
          setReceipts([...collected])
        },
      },
    )

    return () => {
      active = false
      sub.close()
    }
  }, [goal, queryRelays])

  const progress = useMemo(
    () => (goal ? tallyZapGoalReceipts(goal, receipts) : null),
    [goal, receipts],
  )

  if (!goal || !progress) return null

  return (
    <>
      <div
        className={`bg-fw-surface-1 ${compact ? 'px-3 py-2' : 'px-3.5 py-2.5'} space-y-1.5 ${className}`.trim()}
        aria-label="Zap Goal"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0">
            <Target className="w-3.5 h-3.5 text-fw-zap-text shrink-0" />
            <span className="text-xs font-semibold text-fw-text truncate">{goal.title}</span>
            {progress.isReached && (
              <span className="px-1.5 py-0.5 bg-emerald-500/20 text-emerald-800 dark:text-emerald-300 text-[9px] font-bold uppercase shrink-0">
                Reached
              </span>
            )}
            {progress.isClosed && !progress.isReached && (
              <span className="px-1.5 py-0.5 bg-fw-surface-3 text-fw-muted text-[9px] font-bold uppercase shrink-0">
                Closed
              </span>
            )}
          </div>
          {lud16 && !progress.isClosed && (
            <button
              type="button"
              onClick={() => setZapOpen(true)}
              className="px-2 py-0.5 bg-fw-zap/20 hover:bg-fw-zap/30 text-fw-zap-text text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer shrink-0 transition"
            >
              <Zap className="w-3 h-3" />
              <span>Zap Goal</span>
            </button>
          )}
        </div>

        <div
          className="h-1.5 w-full bg-fw-surface-3 overflow-hidden"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(progress.progressPct)}
          aria-label={`Zap goal progress: ${Math.round(progress.progressPct)}%`}
        >
          <div
            className={`h-full transition-all duration-300 ${
              progress.isReached ? 'bg-emerald-400' : 'bg-fw-zap'
            }`}
            style={{ width: `${progress.progressPct}%` }}
          />
        </div>

        <div className="flex items-center justify-between gap-2 text-[11px] text-fw-muted tabular-nums">
          <span>
            <strong className="text-fw-zap-text">{progress.raisedSats.toLocaleString()}</strong> /{' '}
            {goal.targetSats.toLocaleString()} sats
            {progress.zapCount > 0 ? ` · ${progress.zapCount} ${progress.zapCount === 1 ? 'zap' : 'zaps'}` : ''}
          </span>
          <span className="font-semibold text-fw-text-secondary">
            {Math.round(progress.progressPct)}%
          </span>
        </div>
      </div>

      {zapOpen && lud16 && (
        <Suspense fallback={null}>
          <ZapModal
            recipientPubkey={goal.pubkey}
            recipientName={authorName}
            lud16={lud16}
            eventId={goal.id}
            extraRelays={goal.relays}
            defaultComment={goal.title}
            onClose={() => setZapOpen(false)}
          />
        </Suspense>
      )}
    </>
  )
}
