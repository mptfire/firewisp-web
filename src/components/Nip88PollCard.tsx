import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { verifyEvent, type Event } from 'nostr-tools/pure'
import { BarChart3, CheckCircle2, RefreshCw } from 'lucide-react'
import { nostrPool } from '../lib/nostr/pool'
import { formatPollTimeRemaining } from '../lib/nostr/zapPolls'
import {
  buildNip88VoteTags,
  KIND_POLL_RESPONSE,
  parseNip88PollEvent,
  tallyNip88PollVotes,
} from '../lib/nostr/nip88Polls'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'

interface Nip88PollCardProps {
  event: Event
}

function responseTargetsPoll(ev: Event, eventIdLower: string): boolean {
  if (!ev || ev.kind !== KIND_POLL_RESPONSE) return false
  return ev.tags.some(
    (t) => t[0] === 'e' && typeof t[1] === 'string' && t[1].trim().toLowerCase() === eventIdLower,
  )
}

const MAX_POLL_RESPONSES = 2000

function mergeResponses(prev: readonly Event[], incoming: readonly Event[]): Event[] {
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
  if (!changed) return prev as Event[]
  const merged = [...map.values()]
  if (merged.length <= MAX_POLL_RESPONSES) return merged
  return merged
    .sort((a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id))
    .slice(0, MAX_POLL_RESPONSES)
}

export function Nip88PollCard({ event }: Nip88PollCardProps) {
  const poll = useMemo(() => parseNip88PollEvent(event), [event])
  const myPubkey = useAuthStore((s) => s.pubkey)
  const relays = useSettingsStore((s) => s.relays)
  const strictRelayOnly = useSettingsStore((s) => s.strictRelayOnly)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const userWriteRelays = useNostrStore((s) => s.userWriteRelays)

  const readRelays = useMemo(() => {
    const base = [
      ...relays.filter((r) => r.read).map((r) => r.url),
      ...userReadRelays,
      ...(strictRelayOnly || !poll ? [] : poll.relays),
    ]
    return [...new Set(base)].slice(0, 12)
  }, [relays, userReadRelays, strictRelayOnly, poll])

  const writeRelays = useMemo(() => {
    const base = [
      ...relays.filter((r) => r.write).map((r) => r.url),
      ...userWriteRelays,
      ...(strictRelayOnly || !poll ? [] : poll.relays),
    ]
    return [...new Set(base)].slice(0, 12)
  }, [relays, userWriteRelays, strictRelayOnly, poll])

  const [responses, setResponses] = useState<Event[]>([])
  const [refreshing, setRefreshing] = useState(false)
  const [voting, setVoting] = useState(false)
  const [voteError, setVoteError] = useState<string | null>(null)
  const [selectedMulti, setSelectedMulti] = useState<string[]>([])
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))
  const abortRef = useRef<AbortController | null>(null)

  const fetchResponses = useCallback(async () => {
    if (readRelays.length === 0) return
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setRefreshing(true)
    try {
      const fetched = await nostrPool.queryFast(
        readRelays,
        { kinds: [KIND_POLL_RESPONSE], '#e': [event.id], limit: 300 },
        { maxWaitMs: 3200, eoseGraceMs: 300, signal: controller.signal },
      )
      if (controller.signal.aborted) return
      const valid = (fetched as Event[]).filter((ev) => responseTargetsPoll(ev, event.id.toLowerCase()))
      if (valid.length > 0) {
        setResponses((prev) => mergeResponses(prev, valid))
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
    void fetchResponses()
    return () => {
      abortRef.current?.abort()
    }
  }, [fetchResponses])

  useEffect(() => {
    if (!poll?.endsAt || nowSec >= poll.endsAt) return
    const timer = setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000))
    }, 30_000)
    return () => clearInterval(timer)
  }, [poll?.endsAt, nowSec])

  const tally = useMemo(() => {
    if (!poll) return null
    return tallyNip88PollVotes(poll, responses, myPubkey)
  }, [poll, responses, myPubkey])

  useEffect(() => {
    if (poll?.pollType === 'multiplechoice' && tally?.myVotedOptions.length) {
      setSelectedMulti((prev) => (prev.length > 0 ? prev : tally.myVotedOptions))
    }
  }, [poll?.pollType, tally?.myVotedOptions])

  if (!poll || !tally) return null

  const timeStatus = formatPollTimeRemaining(poll.endsAt, nowSec)
  const canVote = !timeStatus.closed && !voting

  const castVote = async (optionIds: readonly string[]) => {
    if (timeStatus.closed || voting) return
    const auth = useAuthStore.getState()
    if (!auth.signer?.canSign) {
      auth.openAuthModal()
      return
    }
    if (writeRelays.length === 0) {
      setVoteError('No write relays configured')
      return
    }
    setVoteError(null)
    setVoting(true)
    try {
      const tags = buildNip88VoteTags(event.id, optionIds)
      const signed = await auth.signer.signEvent({
        kind: KIND_POLL_RESPONSE,
        created_at: Math.floor(Date.now() / 1000),
        tags,
        content: '',
      })
      if (!verifyEvent(signed)) {
        throw new Error('Signed vote event failed verification')
      }
      const results = await nostrPool.publish(writeRelays, signed)
      if (!results.some((r) => r.ok)) {
        throw new Error('Relays did not accept your vote')
      }
      setResponses((prev) => mergeResponses(prev, [signed]))
      useNostrStore.getState().setToast('Vote recorded')
    } catch (err) {
      setVoteError(err instanceof Error ? err.message : 'Failed to cast vote')
    } finally {
      setVoting(false)
    }
  }

  const handleOptionClick = (optId: string) => {
    if (!canVote) return
    if (poll.pollType === 'multiplechoice') {
      setSelectedMulti((prev) =>
        prev.includes(optId) ? prev.filter((id) => id !== optId) : [...prev, optId],
      )
      return
    }
    void castVote([optId])
  }

  return (
    <div
      onClick={(e) => e.stopPropagation()}
      className="mt-2.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant p-3"
    >
      <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-fw-primary/15 border border-fw-primary/30 text-[10px] font-semibold text-fw-accent-text">
            <BarChart3 className="w-3 h-3" />
            Poll · NIP-88
          </span>
          <span
            className={`text-[11px] font-medium ${
              timeStatus.closed ? 'text-fw-muted' : 'text-fw-text-secondary'
            }`}
          >
            {timeStatus.closed ? 'Closed' : `Open · ${timeStatus.label}`}
          </span>
        </div>

        <button
          type="button"
          onClick={() => void fetchResponses()}
          disabled={refreshing}
          title="Refresh poll tally"
          aria-label="Refresh poll tally"
          className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 transition cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin text-fw-accent-text' : ''}`} />
        </button>
      </div>

      {poll.pollType === 'multiplechoice' && (
        <div className="mb-2 text-[10px] text-fw-muted">
          <span className="px-1.5 py-0.5 rounded bg-fw-surface-2 border border-fw-outline-variant">
            Multi-choice
          </span>
        </div>
      )}

      <div className="space-y-1.5">
        {tally.options.map((opt) => {
          const voted = tally.myVotedOptions.includes(opt.id)
          const pendingSelect =
            poll.pollType === 'multiplechoice' && selectedMulti.includes(opt.id)
          const highlighted = voted || pendingSelect
          return (
            <button
              key={opt.id}
              type="button"
              disabled={!canVote}
              onClick={() => handleOptionClick(opt.id)}
              title={timeStatus.closed ? 'Poll closed' : `Vote for "${opt.label}"`}
              className={`relative w-full text-left rounded-lg overflow-hidden border px-3 py-2 transition ${
                highlighted
                  ? 'border-fw-primary/60 bg-fw-surface-1'
                  : 'border-fw-outline-variant bg-fw-surface-1'
              } ${canVote ? 'hover:border-fw-primary/75 cursor-pointer' : 'opacity-85 cursor-default'}`}
            >
              <div
                aria-hidden="true"
                className={`absolute inset-y-0 left-0 transition-all duration-300 ${
                  highlighted ? 'bg-fw-primary/25' : 'bg-fw-primary/12'
                }`}
                style={{ width: `${Math.min(100, Math.max(0, opt.pct))}%` }}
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
                  {opt.pct}% · {opt.votes} {opt.votes === 1 ? 'vote' : 'votes'}
                </span>
              </div>
            </button>
          )
        })}
      </div>

      {voteError && <div className="mt-2 text-[11px] text-fw-error-text">{voteError}</div>}

      <div className="mt-2.5 flex items-center justify-between gap-2 text-[11px] text-fw-muted flex-wrap">
        <span className="font-medium text-fw-text-secondary">
          {tally.totalVoters} {tally.totalVoters === 1 ? 'voter' : 'voters'} · Free vote
        </span>
        {poll.pollType === 'multiplechoice' && !timeStatus.closed ? (
          <button
            type="button"
            disabled={!canVote || selectedMulti.length === 0}
            onClick={() => void castVote(selectedMulti)}
            className="px-3 py-1 rounded-lg bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-45 text-fw-on-primary text-[11px] font-semibold cursor-pointer transition"
          >
            {voting ? 'Voting…' : 'Cast Vote'}
          </button>
        ) : !timeStatus.closed ? (
          <span className="text-[10px] text-fw-muted">Click an option to vote</span>
        ) : null}
      </div>
    </div>
  )
}
