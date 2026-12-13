import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { ArrowRight, Radio, X, Zap } from 'lucide-react'
import { formatCompactCount, formatRelativeTime } from '../lib/format'
import { isBlossomHexUrl, parseNoteContent } from '../lib/nostr/content'
import { LIVE_DISCOVERY_RELAYS } from '../lib/nostr/nip53'
import { nostrPool } from '../lib/nostr/pool'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import {
  computeLiveZapsStats,
  parseLiveZapReceipt,
  type LiveZapItem,
} from '../lib/nostr/zapsFeed'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { AddToListButton } from './AddToListButton'
import { Avatar } from './Avatar'

const MAX_LIVE_ZAPS = 600
const MAX_VISIBLE_ROWS = 60
const PERIOD_OPTIONS = [1, 8, 24] as const
type PeriodHours = (typeof PERIOD_OPTIONS)[number]
const PERIOD_QUERY_LIMIT: Record<PeriodHours, number> = { 1: 150, 8: 400, 24: 600 }

function ZapCommentThumb({ url }: { url: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-fw-accent-text hover:underline break-all"
      >
        {url.replace(/^https?:\/\//, '').slice(0, 48)}
      </a>
    )
  }
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="relative z-[6] block mt-1"
    >
      <img
        src={url}
        alt="Zap media"
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="rounded-md max-h-20 max-w-full object-contain border border-fw-outline-variant bg-fw-surface-0"
      />
    </a>
  )
}

function ZapCommentBody({ comment }: { comment: string }) {
  const parsed = useMemo(() => parseNoteContent({ content: comment, tags: [] }), [comment])
  const mediaUrls = useMemo(() => new Set(parsed.media.map((m) => m.url)), [parsed.media])
  const firstImg = parsed.media.find((m) => m.kind === 'image')?.url

  return (
    <div className="text-xs text-fw-text-secondary leading-snug break-words pl-1 space-y-1">
      <div className="line-clamp-2">
        {parsed.segments.map((seg, idx) => {
          if (seg.type === 'text') return <span key={idx}>{seg.text}</span>
          if (seg.type === 'link') {
            const pub = sanitizePublicHttpsUrl(seg.url)
            if (pub && mediaUrls.has(pub)) return null
            if (pub && isBlossomHexUrl(pub)) {
              return <ZapCommentThumb key={idx} url={pub} />
            }
            return (
              <a
                key={idx}
                href={seg.url}
                target="_blank"
                rel="noopener noreferrer"
                className="text-fw-accent-text hover:underline break-all"
              >
                {seg.display}
              </a>
            )
          }
          if (seg.type === 'hashtag') return <span key={idx} className="text-fw-accent-text">#{seg.tag}</span>
          return null
        })}
      </div>
      {firstImg && <ZapCommentThumb url={firstImg} />}
      {parsed.youtube.map((yt) => (
        <a
          key={yt.videoId}
          href={yt.url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-red-500/15 border border-red-500/35 text-[11px] font-medium text-fw-error-text hover:bg-red-500/25"
        >
          YouTube · {yt.videoId}
        </a>
      ))}
    </div>
  )
}

export function LiveZapsCard({ compact = false }: { compact?: boolean }) {
  const profiles = useNostrStore((s) => s.profiles)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)

  const [rawZaps, setRawZaps] = useState<LiveZapItem[]>([])
  const [loading, setLoading] = useState(true)
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))
  const [periodHours, setPeriodHours] = useState<PeriodHours>(1)
  const [circuitActive, setCircuitActive] = useState(false)
  const [latestPulsedId, setLatestPulsedId] = useState<string | null>(null)
  const circuitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const t = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 30_000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    setRawZaps([])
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
    let active = true

    const triggerYellowCircuit = (zapId: string) => {
      if (!active) return
      setCircuitActive(true)
      setLatestPulsedId(zapId)
      if (circuitTimerRef.current) clearTimeout(circuitTimerRef.current)
      circuitTimerRef.current = setTimeout(() => {
        circuitTimerRef.current = null
        setCircuitActive(false)
        setLatestPulsedId(null)
      }, 2800)
    }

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
          if (eoseReached || parsed.createdAt >= startSec - 5) {
            const st = useSettingsStore.getState()
            const isMutedZap =
              st.mutedPubkeys.includes(parsed.senderPubkey) ||
              st.privateMutedPubkeys.includes(parsed.senderPubkey) ||
              st.mutedPubkeys.includes(parsed.recipientPubkey) ||
              st.privateMutedPubkeys.includes(parsed.recipientPubkey)
            if (!isMutedZap) {
              triggerYellowCircuit(parsed.id)
              if (parsed.sats > 100 && typeof window !== 'undefined') {
                window.dispatchEvent(
                  new CustomEvent('fw-big-zap', {
                    detail: { id: parsed.id, sats: parsed.sats },
                  }),
                )
              }
            }
          }
          setRawZaps((prev) => {
            if (prev.some((z) => z.id === parsed.id)) return prev
            return [parsed, ...prev]
              .sort((a, b) => b.createdAt - a.createdAt)
              .slice(0, MAX_LIVE_ZAPS)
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
      if (circuitTimerRef.current) clearTimeout(circuitTimerRef.current)
      sub.close()
    }
  }, [periodHours])

  const visibleZaps = useMemo(() => {
    const mutedSet = new Set([...mutedPubkeys, ...privateMutedPubkeys])
    if (mutedSet.size === 0) return rawZaps
    return rawZaps.filter(
      (z) => !mutedSet.has(z.senderPubkey) && !mutedSet.has(z.recipientPubkey),
    )
  }, [rawZaps, mutedPubkeys, privateMutedPubkeys])

  const stats = useMemo(
    () => computeLiveZapsStats(visibleZaps, nowSec),
    [visibleZaps, nowSec],
  )

  return (
    <div className={`fw-zap-circuit ${circuitActive ? 'fw-zap-circuit-active' : ''}`}>
      <div className="fw-zap-circuit-inner p-3 space-y-2">
        {/* Header */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-fw-text flex items-center gap-1.5">
            <Zap
              className={`w-3.5 h-3.5 shrink-0 transition ${
                circuitActive
                  ? 'text-fw-zap-text fill-fw-zap scale-110'
                  : 'text-fw-zap-text fill-fw-zap/40'
              }`}
            />
            Live Zaps
          </span>
          <div className="flex items-center gap-1 shrink-0">
            <span
              className={`px-1.5 py-0.5 rounded border text-[11px] font-bold tracking-wider uppercase flex items-center gap-0.5 transition-all duration-200 ${
                circuitActive
                  ? 'bg-fw-zap/25 border-fw-zap/80 text-fw-zap-text shadow-[0_0_10px_rgba(255,212,59,0.55)]'
                  : 'bg-fw-surface-2 border-fw-outline-variant text-fw-muted'
              }`}
            >
              <Zap
                className={`w-2.5 h-2.5 transition ${
                  circuitActive ? 'text-fw-zap-text fill-fw-zap' : 'text-fw-muted'
                }`}
              />
              ZAP
            </span>
            <button
              type="button"
              onClick={() => {
                useSettingsStore.getState().setShowLiveZaps(false)
                useNostrStore.getState().setToast('Live Zaps hidden — re-enable in Settings')
              }}
              aria-label="Hide Live Zaps"
              title="Hide Live Zaps"
              className="p-0.5 rounded-md text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 cursor-pointer transition"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

      {/* Total-zaps period selector (active = green) */}
      <div
        role="group"
        aria-label="Live zaps period"
        className="flex items-center gap-1"
      >
        {PERIOD_OPTIONS.map((h) => (
          <button
            key={h}
            type="button"
            aria-pressed={periodHours === h}
            onClick={() => setPeriodHours(h)}
            className={`flex-1 py-0.5 rounded-md border text-[11px] font-semibold tabular-nums transition cursor-pointer ${
              periodHours === h
                ? 'bg-emerald-500/20 border-emerald-500/50 text-fw-success-text'
                : 'bg-transparent border-fw-outline-variant text-fw-muted hover:text-fw-text-secondary hover:border-fw-outline'
            }`}
          >
            {h}hr
          </button>
        ))}
      </div>

      {/* Compact Scoreboard Strip */}
      {stats.zapCount > 0 && (
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-fw-surface-0 border border-fw-outline-variant p-1.5 text-center">
          <div className="min-w-0">
            <div className="text-xs font-bold text-fw-zap-text truncate">
              {formatCompactCount(stats.totalSats, {
                kThreshold: 10_000,
                lowercaseK: true,
                formatPlain: true,
              })}
            </div>
            <div className="text-[11px] text-fw-muted leading-tight">sats</div>
          </div>
          <div className="min-w-0 border-x border-fw-outline-variant">
            <div className="text-xs font-bold text-fw-text truncate">
              {stats.zapCount}
            </div>
            <div className="text-[11px] text-fw-muted leading-tight">zaps</div>
          </div>
          <div className="min-w-0">
            <div className="text-xs font-bold text-fw-accent-text truncate">
              {stats.zapsPerMinute}
            </div>
            <div className="text-[11px] text-fw-muted leading-tight">/min</div>
          </div>
        </div>
      )}

      {/* Live Zap Rows */}
      {loading && visibleZaps.length === 0 ? (
        <div className="space-y-1.5 py-1">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-10 rounded-xl bg-fw-surface-2 animate-pulse" />
          ))}
        </div>
      ) : visibleZaps.length === 0 ? (
        <p className="text-[11px] text-fw-muted py-1">
          Listening for live NIP-57 zaps on relays…
        </p>
      ) : (
        <div
          className={`space-y-1.5 overflow-y-auto pr-0.5 ${
            compact ? 'max-h-56' : 'max-h-64'
          }`}
        >
          {visibleZaps.slice(0, MAX_VISIBLE_ROWS).map((z) => {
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

            return (
              <div
                key={z.id}
                className={`group/zap px-2 py-1.5 rounded-xl border transition space-y-1 ${
                  isFreshHit
                    ? 'bg-fw-zap/15 border-fw-zap/65'
                    : isBigZap
                      ? 'bg-fw-zap/10 border-fw-zap/35'
                      : 'bg-fw-surface-0 border-fw-outline-variant hover:border-fw-outline-variant'
                }`}
              >
                {/* Row 1: Sender + Sats + Time */}
                <div className="flex items-center justify-between gap-1.5">
                  <Link
                    to={`/p/${z.senderPubkey}`}
                    className="flex items-center gap-1.5 min-w-0 group"
                    title={senderName}
                  >
                    <Avatar
                      src={senderProf?.picture}
                      pubkey={z.senderPubkey}
                      name={senderName}
                      size="sm"
                    />
                    <span className="text-xs font-semibold text-fw-text group-hover:text-fw-accent-text truncate transition">
                      {senderName}
                    </span>
                  </Link>
                  <div className="flex items-center gap-1 shrink-0">
                    <span
                      className={`px-1.5 py-0.5 rounded-md text-[11px] font-bold flex items-center gap-0.5 ${
                        isBigZap
                          ? 'bg-fw-zap/25 text-fw-zap-text'
                          : 'bg-fw-zap/15 text-fw-zap-text'
                      }`}
                    >
                      <Zap className="w-2.5 h-2.5 fill-current" />
                      {formatCompactCount(z.sats, {
                        kThreshold: 10_000,
                        lowercaseK: true,
                        formatPlain: true,
                      })}
                    </span>
                    <AddToListButton
                      pubkey={z.senderPubkey}
                      displayName={senderName}
                      variant="icon"
                      className="opacity-0 group-hover/zap:opacity-100 focus-within:opacity-100"
                    />
                    {z.blockHeight != null && (
                      <span
                        className="text-[11px] font-mono tabular-nums text-fw-muted hover:text-fw-zap-text transition-colors shrink-0"
                        title={`Bitcoin block ${z.blockHeight.toLocaleString()}`}
                      >
                        {z.blockHeight.toLocaleString()}
                      </span>
                    )}
                    <span className="text-[11px] text-fw-muted">
                      {formatRelativeTime(z.createdAt, {
                        nowSec,
                        underMinuteLabel: 'now',
                        includeWeeks: false,
                      })}
                    </span>
                  </div>
                </div>

                {/* Row 2: -> Recipient + Target link (note / stream) */}
                <div className="flex items-center justify-between gap-1.5 pl-1">
                  <Link
                    to={`/p/${z.recipientPubkey}`}
                    className="flex items-center gap-1 min-w-0 text-[11px] text-fw-muted hover:text-fw-text transition"
                    title={`Zapped ${recipientName}`}
                  >
                    <ArrowRight className="w-2.5 h-2.5 text-fw-zap-text/70 shrink-0" />
                    <span className="truncate">{recipientName}</span>
                  </Link>

                  {z.targetLiveNaddr ? (
                    <Link
                      to={`/live/${z.targetLiveNaddr}`}
                      className="px-1.5 py-0.5 rounded bg-red-600/20 hover:bg-red-600/35 border border-red-500/35 text-[11px] font-semibold text-red-300 flex items-center gap-0.5 shrink-0"
                    >
                      <Radio className="w-2.5 h-2.5" />
                      stream
                    </Link>
                  ) : z.targetEventId ? (
                    <Link
                      to={`/e/${z.targetEventId}`}
                      className="px-1.5 py-0.5 rounded bg-fw-surface-2 hover:bg-fw-surface-3 text-[11px] font-medium text-fw-text-secondary hover:text-fw-text shrink-0"
                    >
                      note
                    </Link>
                  ) : null}
                </div>

                {/* Row 3: Optional zap comment */}
                {z.comment && <ZapCommentBody comment={z.comment} />}
              </div>
            )
          })}
        </div>
      )}

        <div className="text-[11px] text-fw-muted flex items-center justify-between px-0.5">
          <span>Past {periodHours === 1 ? 'hour' : `${periodHours} hours`} · NIP-57 receipts</span>
          <span>Relay direct</span>
        </div>
      </div>
    </div>
  )
}
