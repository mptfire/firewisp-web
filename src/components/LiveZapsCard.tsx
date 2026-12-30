import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Radio, Zap } from 'lucide-react'
import { formatCompactCount, formatRelativeTime } from '../lib/format'
import { LIVE_DISCOVERY_RELAYS } from '../lib/nostr/nip53'
import { nostrPool } from '../lib/nostr/pool'
import {
  computeLiveZapsStats,
  parseLiveZapReceipt,
  type LiveZapItem,
} from '../lib/nostr/zapsFeed'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { Avatar } from './Avatar'

const MAX_LIVE_ZAPS = 800
const PERIOD_OPTIONS = [1, 8, 24] as const
type PeriodHours = (typeof PERIOD_OPTIONS)[number]
const PERIOD_QUERY_LIMIT: Record<PeriodHours, number> = { 1: 300, 8: 500, 24: 800 }

type ZapSource = 'friends' | 'global'

/** Plain single-line comment preview — strips raw URLs/nostr refs so rows stay compact and clean. */
export function formatZapCommentPreview(comment: string): string {
  return comment
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/nostr:[0-9a-z]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Live Zaps widget body. Rendered inside the standardized Pane 3 widget card on desktop
 * and inside the mobile Feed Live Zaps collapsible (pass compact on mobile).
 */
export function LiveZapsCard({ compact = false }: { compact?: boolean }) {
  const profiles = useNostrStore((s) => s.profiles)
  const follows = useNostrStore((s) => s.follows)
  const pubkey = useAuthStore((s) => s.pubkey)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)

  const hasFollows = Boolean(pubkey && follows.length > 0)
  const [rawZaps, setRawZaps] = useState<{ forPeriod: PeriodHours; items: LiveZapItem[] }>({
    forPeriod: 1,
    items: [],
  })
  const [loading, setLoading] = useState(true)
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))
  const [periodHours, setPeriodHours] = useState<PeriodHours>(1)
  const [source, setSource] = useState<ZapSource>(() =>
    typeof window !== 'undefined' && pubkey ? 'friends' : 'global',
  )
  const [expanded, setExpanded] = useState(false)
  const [latestPulsedId, setLatestPulsedId] = useState<string | null>(null)
  const pulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const effectiveSource: ZapSource = source === 'friends' && hasFollows ? 'friends' : 'global'

  useEffect(() => {
    const t = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 30_000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    let active = true
    setLoading(true)
    const relays = [
      ...new Set([
        ...LIVE_DISCOVERY_RELAYS,
        ...useSettingsStore.getState().getReadRelays(),
      ]),
    ].slice(0, 6)
    const startSec = Math.floor(Date.now() / 1000)
    const since = startSec - periodHours * 3600
    const seenIds = new Set<string>()
    const profileQueue = new Set<string>()
    let profileTimer: ReturnType<typeof setTimeout> | null = null
    let eoseReached = false

    const queueProfiles = (pks: string[]) => {
      const existing = useNostrStore.getState().profiles
      for (const pk of pks) {
        if (!existing[pk]) profileQueue.add(pk)
      }
      if (profileQueue.size > 0 && !profileTimer) {
        profileTimer = setTimeout(() => {
          profileTimer = null
          const batch = [...profileQueue]
          profileQueue.clear()
          if (batch.length > 0) void useNostrStore.getState().fetchProfiles(batch)
        }, 350)
      }
    }

    const fallbackDone = setTimeout(() => {
      if (active) {
        eoseReached = true
        setLoading(false)
      }
    }, 3500)

    const sub = nostrPool.subscribe(
      relays,
      { kinds: [9735], since, limit: PERIOD_QUERY_LIMIT[periodHours] },
      {
        onevent: (ev) => {
          if (!active || seenIds.has(ev.id)) return
          seenIds.add(ev.id)
          const parsed = parseLiveZapReceipt(ev)
          if (!parsed) return
          queueProfiles([parsed.senderPubkey, parsed.recipientPubkey])
          setLoading(false)
          const st = useSettingsStore.getState()
          const isMutedZap =
            st.mutedPubkeys.includes(parsed.senderPubkey) ||
            st.privateMutedPubkeys.includes(parsed.senderPubkey) ||
            st.mutedPubkeys.includes(parsed.recipientPubkey) ||
            st.privateMutedPubkeys.includes(parsed.recipientPubkey)
          const isLiveHit = eoseReached || parsed.createdAt >= startSec - 5
          if (isLiveHit && !isMutedZap) {
            if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current)
            setLatestPulsedId(parsed.id)
            pulseTimerRef.current = setTimeout(() => {
              pulseTimerRef.current = null
              setLatestPulsedId(null)
            }, 2500)
            if (parsed.sats > 100 && typeof window !== 'undefined') {
              window.dispatchEvent(
                new CustomEvent('fw-big-zap', { detail: { id: parsed.id, sats: parsed.sats } }),
              )
            }
          }
          setRawZaps((prev) => {
            const base = prev.forPeriod === periodHours ? prev.items : []
            if (base.some((z) => z.id === parsed.id)) return prev
            return {
              forPeriod: periodHours,
              items: [parsed, ...base]
                .sort((a, b) => b.createdAt - a.createdAt)
                .slice(0, MAX_LIVE_ZAPS),
            }
          })
        },
        oneose: () => {
          if (active) {
            eoseReached = true
            setLoading(false)
          }
        },
      },
    )

    return () => {
      active = false
      clearTimeout(fallbackDone)
      if (profileTimer) clearTimeout(profileTimer)
      sub.close()
    }
  }, [periodHours])

  useEffect(() => {
    return () => {
      if (pulseTimerRef.current) clearTimeout(pulseTimerRef.current)
    }
  }, [])

  const followSet = useMemo(() => new Set(follows.map((f) => f.toLowerCase())), [follows])

  const visibleZaps = useMemo(() => {
    const mutedSet = new Set([...mutedPubkeys, ...privateMutedPubkeys])
    return rawZaps.items.filter((z) => {
      if (mutedSet.has(z.senderPubkey) || mutedSet.has(z.recipientPubkey)) {
        return false
      }
      if (effectiveSource === 'friends') {
        return followSet.has(z.senderPubkey) || followSet.has(z.recipientPubkey)
      }
      return true
    })
  }, [rawZaps.items, mutedPubkeys, privateMutedPubkeys, effectiveSource, followSet])

  const stats = useMemo(
    () => computeLiveZapsStats(visibleZaps, nowSec),
    [visibleZaps, nowSec],
  )
  const isStalePeriod = rawZaps.forPeriod !== periodHours
  const defaultCount = compact ? 3 : 4
  const shownZaps = expanded ? visibleZaps.slice(0, 24) : visibleZaps.slice(0, defaultCount)

  return (
    <div data-testid="live-zaps-widget" className="space-y-2.5">
      {/* Controls: accent-colored period segmented control + Friends/Global source toggle */}
      <div className="flex items-center justify-between gap-2">
        <div
          role="group"
          aria-label="Live zaps period"
          className="inline-flex items-center bg-fw-surface-2/80 rounded-lg p-0.5"
        >
          {PERIOD_OPTIONS.map((h) => {
            const active = periodHours === h
            return (
              <button
                key={h}
                type="button"
                aria-pressed={active}
                onClick={() => setPeriodHours(h)}
                className={`px-2.5 py-1 text-[11px] font-semibold tabular-nums rounded-md transition cursor-pointer ${
                  active
                    ? 'bg-fw-primary/12 text-fw-accent-text'
                    : 'text-fw-muted hover:text-fw-text'
                }`}
              >
                {h}h
              </button>
            )
          })}
        </div>
        {hasFollows && (
          <div
            role="group"
            aria-label="Live zaps source"
            className="inline-flex items-center gap-2.5 text-[11px]"
          >
            {(['friends', 'global'] as const).map((s) => (
              <button
                key={s}
                type="button"
                aria-pressed={effectiveSource === s}
                onClick={() => setSource(s)}
                title={
                  s === 'friends'
                    ? 'Show zaps sent by or received by accounts you follow'
                    : 'Show all NIP-57 zaps across configured relays'
                }
                className={`transition cursor-pointer ${
                  effectiveSource === s
                    ? 'font-semibold text-fw-accent-text'
                    : 'text-fw-muted hover:text-fw-text'
                }`}
              >
                {s === 'friends' ? 'Friends' : 'Global'}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Slim one-line stats strip */}
      <div className="flex items-baseline justify-between text-xs border-b border-fw-outline-variant/60 pb-2">
        <div className="tabular-nums">
          <span className="font-bold text-fw-zap-text">
            {formatCompactCount(stats.totalSats, {
              kThreshold: 10_000,
              lowercaseK: true,
              formatPlain: true,
            })}
          </span>{' '}
          <span className="text-fw-muted">sats</span>
          <span className="mx-1.5 text-fw-outline">·</span>
          <span className="font-semibold text-fw-text tabular-nums">{stats.zapCount}</span>{' '}
          <span className="text-fw-muted">zaps</span>
        </div>
        <span className="text-[11px] text-fw-muted tabular-nums">{stats.zapsPerMinute}/min</span>
      </div>

      {/* Rows */}
      {loading && visibleZaps.length === 0 ? (
        <div className="space-y-2 py-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-9 rounded-lg bg-fw-surface-2/70 animate-pulse" />
          ))}
        </div>
      ) : visibleZaps.length === 0 ? (
        <p className="text-xs text-fw-muted py-2 leading-relaxed">
          {effectiveSource === 'friends'
            ? 'No zaps from or to your follows in this window yet. Switch to Global to see network-wide zaps.'
            : 'Listening for NIP-57 zap receipts on relays…'}
        </p>
      ) : (
        <div className={isStalePeriod ? 'opacity-60 transition-opacity' : 'transition-opacity'}>
          <div
            className={
              expanded ? 'max-h-80 overflow-y-auto pr-1 space-y-0.5' : 'space-y-0.5'
            }
          >
            {shownZaps.map((z) => {
              const senderProf = profiles[z.senderPubkey]
              const recipientProf = profiles[z.recipientPubkey]
              const senderName =
                senderProf?.display_name || senderProf?.name || `${z.senderPubkey.slice(0, 7)}…`
              const recipientName =
                recipientProf?.display_name ||
                recipientProf?.name ||
                `${z.recipientPubkey.slice(0, 7)}…`
              const isBigZap = z.sats >= 1000
              const isFreshHit = latestPulsedId === z.id
              const targetTo = z.targetLiveNaddr
                ? `/live/${z.targetLiveNaddr}`
                : z.targetEventId
                  ? `/e/${z.targetEventId}`
                  : `/p/${z.recipientPubkey}`
              const commentPreview = z.comment ? formatZapCommentPreview(z.comment) : ''

              return (
                <Link
                  key={z.id}
                  to={targetTo}
                  title={`${senderName} zapped ${recipientName} ${z.sats.toLocaleString()} sats${z.comment ? `\n${z.comment}` : ''}${z.blockHeight ? `\nBlock ${z.blockHeight.toLocaleString()}` : ''}`}
                  className={`block rounded-lg px-1.5 py-1.5 transition-colors hover:bg-fw-surface-2/70 ${
                    isFreshHit ? 'bg-fw-zap/10' : ''
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Avatar
                        src={senderProf?.picture}
                        pubkey={z.senderPubkey}
                        name={senderName}
                        size="xs"
                        disableHoverPreview
                      />
                      <span className="truncate text-xs font-semibold text-fw-text">
                        {senderName}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        className={`text-xs font-bold text-fw-zap-text tabular-nums inline-flex items-center gap-0.5 ${
                          isBigZap ? 'bg-fw-zap/15 rounded px-1' : ''
                        }`}
                      >
                        <Zap className="w-3 h-3 fill-current" />
                        {formatCompactCount(z.sats, {
                          kThreshold: 10_000,
                          lowercaseK: true,
                          formatPlain: true,
                        })}
                      </span>
                      <span className="text-[11px] text-fw-muted tabular-nums w-7 text-right">
                        {formatRelativeTime(z.createdAt, {
                          nowSec,
                          underMinuteLabel: 'now',
                          includeWeeks: false,
                        })}
                      </span>
                    </div>
                  </div>
                  <div className="pl-[26px] pr-9 flex items-center gap-1 text-[11px] text-fw-muted min-w-0 mt-0.5">
                    <ArrowRight className="w-2.5 h-2.5 text-fw-muted/70 shrink-0" />
                    <span className="truncate shrink">{recipientName}</span>
                    {commentPreview && (
                      <span className="text-fw-text-secondary/75 truncate min-w-0">
                        · {commentPreview}
                      </span>
                    )}
                    {z.targetLiveNaddr && (
                      <Radio className="w-3 h-3 text-fw-accent-text shrink-0 ml-auto" />
                    )}
                  </div>
                </Link>
              )
            })}
          </div>
          {visibleZaps.length > defaultCount && (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              className="mt-1.5 w-full text-center text-[11px] font-medium text-fw-accent-text hover:underline cursor-pointer py-1"
            >
              {expanded
                ? 'Show less'
                : `Show more (${Math.min(24, visibleZaps.length) - defaultCount} more)`}
            </button>
          )}
        </div>
      )}

      <div className="text-[10px] text-fw-muted">
        {effectiveSource === 'friends' ? 'By or to your follows' : 'NIP-57 zap receipts'} · Past{' '}
        {periodHours}h
      </div>
    </div>
  )
}
