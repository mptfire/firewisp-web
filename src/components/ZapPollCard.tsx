import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Event } from 'nostr-tools/pure'
import { BarChart3, CheckCircle2, RefreshCw, Zap } from 'lucide-react'
import { resolveLnurlNostrPubkey } from '../lib/nostr/nip57'
import { nostrPool } from '../lib/nostr/pool'
import {
  formatPollTimeRemaining,
  parseZapPollEvent,
  tallyZapPollVotes,
  type ZapPollOption,
} from '../lib/nostr/zapPolls'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'

const ZapModal = lazy(() => import('./ZapModal').then((m) => ({ default: m.ZapModal })))

interface ZapPollCardProps {
  event: Event
  authorName: string
  authorLud16?: string
}

function receiptTargetsEvent(ev: Event, eventIdLower: string): boolean {
  if (!ev || ev.kind !== 9735) return false
  return ev.tags.some(
    (t) => t[0] === 'e' && typeof t[1] === 'string' && t[1].trim().toLowerCase() === eventIdLower,
  )
}

function collectCachedPollReceipts(eventIdLower: string): Event[] {
  const cached = useNostrStore.getState().events
  const out: Event[] = []
  for (const ev of Object.values(cached)) {
    if (receiptTargetsEvent(ev, eventIdLower)) {
      out.push(ev)
    }
  }
  return out
}

function mergeReceipts(prev: readonly Event[], incoming: readonly Event[]): Event[] {
  if (incoming.length === 0) return prev as Event[]
  const map = new Map<string, Event>()
  for (const ev of prev) map.set(ev.id, ev)
  let changed = false
  for (const ev of incoming) {
    if (!map.has(ev.id)) {
      map.set(ev.id, ev)
      changed = true
    }
  }
  return changed ? [...map.values()] : (prev as Event[])
}

export function ZapPollCard({ event, authorName, authorLud16 }: ZapPollCardProps) {
  const poll = useMemo(() => parseZapPollEvent(event), [event])
  const zapTotalSats = useNostrStore((s) => s.zapTotalsSats[event.id] || 0)
  const myPubkey = useAuthStore((s) => s.pubkey)
  const relays = useSettingsStore((s) => s.relays)

  const readRelays = useMemo(
    () =>
      [...new Set([...relays.filter((r) => r.read).map((r) => r.url), ...useNostrStore.getState().userReadRelays])].slice(
        0,
        10,
      ),
    [relays],
  )

  const [receipts, setReceipts] = useState<Event[]>(() =>
    collectCachedPollReceipts(event.id.toLowerCase()),
  )
  const [tallyMode, setTallyMode] = useState<'sats' | 'voters'>('sats')
  const [refreshing, setRefreshing] = useState(false)
  const [selectedOption, setSelectedOption] = useState<ZapPollOption | null>(null)
  const [authorizedReceiptPubkey, setAuthorizedReceiptPubkey] = useState<string | null>(null)
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))
  const strictRelayOnly = useSettingsStore((s) => s.strictRelayOnly)

  useEffect(() => {
    let active = true
    setAuthorizedReceiptPubkey(null)
    if (!authorLud16 || strictRelayOnly) return
    void resolveLnurlNostrPubkey(authorLud16).then((pk) => {
      if (active) setAuthorizedReceiptPubkey(pk)
    })
    return () => {
      active = false
    }
  }, [authorLud16, strictRelayOnly])

  const abortRef = useRef<AbortController | null>(null)
  const refreshTimersRef = useRef<ReturnType<typeof setTimeout>[]>([])

  // Re-merge cached zap receipts when store zapTotalSats changes without subscribing to s.events
  useEffect(() => {
    const cached = collectCachedPollReceipts(event.id.toLowerCase())
    if (cached.length > 0) {
      setReceipts((prev) => mergeReceipts(prev, cached))
    }
  }, [event.id, zapTotalSats])

  const fetchPollReceipts = useCallback(async () => {
    if (readRelays.length === 0) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setRefreshing(true)
    try {
      const fetched = await nostrPool.queryFast(
        readRelays,
        { kinds: [9735], '#e': [event.id], limit: 200 },
        { maxWaitMs: 3200, eoseGraceMs: 300, signal: controller.signal },
      )
      if (controller.signal.aborted) return
      const evs = fetched as Event[]
      if (evs.length > 0) {
        useNostrStore.getState().ingestEventsBatch(evs)
        setReceipts((prev) => mergeReceipts(prev, evs))
      }
    } catch {
      // Ignore transient relay query errors
    } finally {
      if (abortRef.current === controller) {
        setRefreshing(false)
      }
    }
  }, [event.id, readRelays])

  useEffect(() => {
    void fetchPollReceipts()
    return () => {
      abortRef.current?.abort()
      for (const timer of refreshTimersRef.current) clearTimeout(timer)
      refreshTimersRef.current = []
    }
  }, [fetchPollReceipts])

  // Refresh remaining countdown text once a minute while open
  useEffect(() => {
    if (!poll?.closedAt) return
    if (nowSec >= poll.closedAt) return
    const timer = setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000))
    }, 30_000)
    return () => clearInterval(timer)
  }, [poll?.closedAt, nowSec])

  const tally = useMemo(() => {
    if (!poll) return null
    return tallyZapPollVotes(poll, receipts, myPubkey, { authorizedReceiptPubkey })
  }, [poll, receipts, myPubkey, authorizedReceiptPubkey])

  if (!poll || !tally) return null

  const timeStatus = formatPollTimeRemaining(poll.closedAt, nowSec)
  const canVote = !timeStatus.closed && Boolean(authorLud16)

  const handleOptionClick = (opt: ZapPollOption) => {
    if (timeStatus.closed) return
    if (!authorLud16) return
    const auth = useAuthStore.getState()
    if (!auth.signer?.canSign) {
      auth.openAuthModal()
      return
    }
    setSelectedOption(opt)
  }

  const handlePaid = () => {
    for (const timer of refreshTimersRef.current) clearTimeout(timer)
    refreshTimersRef.current = [
      setTimeout(() => void fetchPollReceipts(), 1800),
      setTimeout(() => void fetchPollReceipts(), 4500),
    ]
  }

  const hasMetaConstraints =
    poll.valueMinimum !== null || poll.valueMaximum !== null || poll.pollType === 'multiplechoice'

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="mt-2.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant p-3"
    >
      {/* Header row */}
      <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-fw-primary/15 border border-fw-primary/30 text-[10px] font-semibold text-fw-accent-text">
            <BarChart3 className="w-3 h-3" />
            Zap Poll
          </span>
          <span
            className={`text-[11px] font-medium ${
              timeStatus.closed ? 'text-fw-muted' : 'text-fw-text-secondary'
            }`}
          >
            {timeStatus.closed ? 'Closed' : `Open · ${timeStatus.label}`}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <div className="inline-flex rounded-lg bg-fw-surface-0 border border-fw-outline-variant p-0.5 text-[10px] font-semibold">
            <button
              type="button"
              onClick={() => setTallyMode('sats')}
              className={`px-2 py-0.5 rounded-md transition cursor-pointer ${
                tallyMode === 'sats'
                  ? 'bg-fw-primary/25 text-fw-accent-text'
                  : 'text-fw-muted hover:text-fw-text'
              }`}
            >
              Sats
            </button>
            <button
              type="button"
              onClick={() => setTallyMode('voters')}
              className={`px-2 py-0.5 rounded-md transition cursor-pointer ${
                tallyMode === 'voters'
                  ? 'bg-fw-primary/25 text-fw-accent-text'
                  : 'text-fw-muted hover:text-fw-text'
              }`}
            >
              Voters
            </button>
          </div>
          <button
            type="button"
            onClick={() => void fetchPollReceipts()}
            disabled={refreshing}
            title="Refresh poll tally"
            aria-label="Refresh poll tally"
            className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 transition cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-fw-accent-text' : ''}`} />
          </button>
        </div>
      </div>

      {/* Optional poll constraints */}
      {hasMetaConstraints && (
        <div className="flex flex-wrap items-center gap-1.5 mb-2 text-[10px] text-fw-muted">
          {poll.valueMinimum !== null && (
            <span className="px-1.5 py-0.5 rounded bg-fw-surface-2 border border-fw-outline-variant">
              Min {poll.valueMinimum.toLocaleString()} sats
            </span>
          )}
          {poll.valueMaximum !== null && (
            <span className="px-1.5 py-0.5 rounded bg-fw-surface-2 border border-fw-outline-variant">
              Max {poll.valueMaximum.toLocaleString()} sats
            </span>
          )}
          {poll.pollType === 'multiplechoice' && (
            <span className="px-1.5 py-0.5 rounded bg-fw-surface-2 border border-fw-outline-variant">
              Multi-choice
            </span>
          )}
        </div>
      )}

      {/* Option rows */}
      <div className="space-y-1.5">
        {tally.options.map((opt) => {
          const pct = tallyMode === 'sats' ? opt.satsPct : opt.votersPct
          const voted = tally.myVotedOptions.includes(opt.id)
          return (
            <button
              key={opt.id}
              type="button"
              disabled={!canVote}
              onClick={() => handleOptionClick(opt)}
              title={
                timeStatus.closed
                  ? 'Poll closed'
                  : !authorLud16
                    ? 'Poll author has no Lightning Address'
                    : `Vote "${opt.label}" with a zap`
              }
              className={`relative w-full text-left rounded-lg overflow-hidden border px-3 py-2 transition ${
                voted
                  ? 'border-fw-primary/60 bg-fw-surface-1'
                  : 'border-fw-outline-variant bg-fw-surface-1'
              } ${
                canVote
                  ? 'hover:border-fw-primary/75 cursor-pointer'
                  : 'opacity-85 cursor-default'
              }`}
            >
              <div
                aria-hidden="true"
                className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                  voted ? 'bg-fw-primary/25' : 'bg-fw-zap/15'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, pct))}%` }}
              />
              <div className="relative flex items-center justify-between gap-2 text-xs">
                <span className="flex items-center gap-1.5 min-w-0 font-medium text-fw-text">
                  <span className="truncate">{opt.label}</span>
                  {voted && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-fw-primary/20 text-fw-accent-text text-[10px] font-semibold shrink-0">
                      <CheckCircle2 className="w-2.5 h-2.5" />
                      Voted
                    </span>
                  )}
                </span>
                <span className="shrink-0 font-mono tabular-nums text-[11px] text-fw-text-secondary">
                  {pct}% ·{' '}
                  {tallyMode === 'sats'
                    ? `${opt.sats.toLocaleString()} sats`
                    : `${opt.voters} ${opt.voters === 1 ? 'voter' : 'voters'}`}
                </span>
              </div>
            </button>
          )
        })}
      </div>

      {/* Footer */}
      <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-fw-muted flex-wrap">
        <span className="inline-flex items-center gap-1 font-medium text-fw-text-secondary">
          <Zap className="w-3 h-3 text-fw-zap-text" />
          {tally.totalSats.toLocaleString()} sats · {tally.totalVoters}{' '}
          {tally.totalVoters === 1 ? 'voter' : 'voters'}
          {tally.totalVoters > 0 && (
            <span
              className={`ml-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                tally.receiptSignerVerified
                  ? 'bg-emerald-500/12 text-fw-success-text'
                  : 'bg-fw-surface-2 text-fw-muted'
              }`}
            >
              {tally.receiptSignerVerified ? 'LNURL verified' : 'Unverified receipt signer'}
            </span>
          )}
        </span>
        {!authorLud16 ? (
          <span className="text-[10px] text-fw-muted">
            Author has no Lightning Address (read-only tally)
          </span>
        ) : !timeStatus.closed ? (
          <span className="text-[10px] text-fw-muted">Click an option to vote with sats</span>
        ) : null}
      </div>

      {selectedOption && authorLud16 && (
        <Suspense fallback={null}>
          <ZapModal
            recipientPubkey={event.pubkey}
            recipientName={authorName}
            lud16={authorLud16}
            eventId={event.id}
            pollOption={selectedOption}
            minSats={poll.valueMinimum}
            maxSats={poll.valueMaximum}
            onPaid={handlePaid}
            onClose={() => setSelectedOption(null)}
          />
        </Suspense>
      )}
    </div>
  )
}
