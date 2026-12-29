import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  Activity,
  Check,
  Clock,
  Copy,
  Film,
  Loader2,
  Play,
  RefreshCw,
  Server,
} from 'lucide-react'
import { FIREWISP_RELAY } from '../lib/constants'
import { formatRelativeTime } from '../lib/format'
import {
  buildLiveATag,
  encodeLiveNaddr,
  getReplayTimestamp,
  getStreamPrimaryPubkey,
  isLiveActivityNsfw,
  KIND_LIVE_ACTIVITY,
  LIVE_DISCOVERY_RELAYS,
  LIVELIER_DISCOVERY_RELAY,
  parseLiveActivity,
  sortReplaysByRecency,
  type LiveReplayItem,
} from '../lib/nostr/nip53'
import { nostrPool } from '../lib/nostr/pool'
import { probeReplaysBatch, type ReplayVideoHealth } from '../lib/nostr/streamProbe'
import { useLiveStore } from '../lib/store/useLiveStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { Avatar } from './Avatar'

type ReplayTimeframe = '24h' | '7d' | '30d' | 'all'

const TIMEFRAME_SECONDS: Record<ReplayTimeframe, number | null> = {
  '24h': 86_400,
  '7d': 7 * 86_400,
  '30d': 30 * 86_400,
  all: null,
}

function relayShortHost(url: string): string {
  return url.replace(/^wss?:\/\//i, '').replace(/\/+$/, '')
}

function healthBadgeStyle(health: ReplayVideoHealth | undefined): {
  label: string
  dot: string
  chip: string
} {
  if (health === 'healthy') {
    return {
      label: 'Playable',
      dot: 'bg-emerald-500 dark:bg-emerald-400',
      chip: 'bg-emerald-500/20 text-emerald-900 dark:text-emerald-200',
    }
  }
  if (health === 'unavailable') {
    return {
      label: 'Unavailable',
      dot: 'bg-red-500 dark:bg-red-400',
      chip: 'bg-red-500/20 text-red-900 dark:text-red-200',
    }
  }
  return {
    label: 'Unchecked',
    dot: 'bg-fw-muted',
    chip: 'bg-black/70 text-white/80',
  }
}

interface LiveReplaysPanelProps {
  query: string
  showNsfw: boolean
  includeLivelier: boolean
}

/**
 * On-demand NIP-53 Replay browser (`status=ended` + `recording` URLs as `naddr` events).
 * Tracks exact source relay per replay, sorts most recent first by timeframe, and offers
 * an opt-in video health check (zero background polling).
 */
export function LiveReplaysPanel({
  query,
  showNsfw,
  includeLivelier,
}: LiveReplaysPanelProps) {
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const getReadRelays = useSettingsStore((s) => s.getReadRelays)
  const openMiniPlayer = useLiveStore((s) => s.openMiniPlayer)

  const [timeframe, setTimeframe] = useState<ReplayTimeframe>('30d')
  const [replays, setReplays] = useState<LiveReplayItem[]>([])
  const [loading, setLoading] = useState(false)
  const [probingHealth, setProbingHealth] = useState(false)
  const [healthMap, setHealthMap] = useState<Record<string, ReplayVideoHealth>>({})
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const lastLoadKeyRef = useRef<string | null>(null)

  const loadReplays = useCallback(async () => {
    const relaySet = new Set<string>([
      FIREWISP_RELAY,
      ...LIVE_DISCOVERY_RELAYS,
      ...(includeLivelier ? [LIVELIER_DISCOVERY_RELAY] : []),
      ...getReadRelays().filter((u) => !/^wss:\/\/purplepag\.es/i.test(u)),
      ...userReadRelays.filter((u) => !/^wss:\/\/purplepag\.es/i.test(u)),
    ])
    const relays = Array.from(relaySet).slice(0, 8)
    if (relays.length === 0) return

    setLoading(true)
    const nowSec = Math.floor(Date.now() / 1000)
    const windowSec = TIMEFRAME_SECONDS[timeframe]
    const filter = {
      kinds: [KIND_LIVE_ACTIVITY],
      ...(windowSec ? { since: nowSec - windowSec } : {}),
      limit: 120,
    }

    try {
      const byATag = new Map<string, LiveReplayItem>()
      const authors = new Set<string>()

      await Promise.all(
        relays.map(async (relayUrl) => {
          try {
            const evs = await nostrPool.query([relayUrl], filter, 4500)
            for (const ev of evs) {
              const act = parseLiveActivity(ev)
              if (!act || !act.recordingUrl) continue
              // Replays are ended streams with a recording (or explicit recording archive)
              if (act.status === 'live') continue
              const aTag = buildLiveATag(act.hostPubkey, act.dTag)
              const ts = getReplayTimestamp(act)
              const prev = byATag.get(aTag)
              if (!prev || act.createdAt > prev.activity.createdAt) {
                const hints = Array.from(new Set([relayUrl, ...act.relayHints])).slice(0, 5)
                byATag.set(aTag, {
                  aTag,
                  activity: act,
                  sourceRelay: relayUrl,
                  naddr: encodeLiveNaddr(act.hostPubkey, act.dTag, hints),
                  timestamp: ts,
                })
              }
              authors.add(getStreamPrimaryPubkey(act))
            }
          } catch {
            // ignore individual relay errors
          }
        }),
      )

      const sorted = sortReplaysByRecency(Array.from(byATag.values()))
      setReplays(sorted)
      if (authors.size > 0) {
        void fetchProfiles(Array.from(authors))
      }
    } finally {
      setLoading(false)
    }
  }, [timeframe, includeLivelier, getReadRelays, userReadRelays, fetchProfiles])

  useEffect(() => {
    const key = `${timeframe}:${includeLivelier}`
    if (lastLoadKeyRef.current === key) return
    lastLoadKeyRef.current = key
    void loadReplays()
  }, [timeframe, includeLivelier, loadReplays])

  const { visibleReplays, hiddenNsfwCount } = useMemo(() => {
    const mutedSet = new Set([...mutedPubkeys, ...privateMutedPubkeys].map((p) => p.toLowerCase()))
    const cleanQ = query.trim().toLowerCase()
    const nowSec = Math.floor(Date.now() / 1000)
    const windowSec = TIMEFRAME_SECONDS[timeframe]
    let nsfwHidden = 0

    const list = replays.filter((item) => {
      const pk = getStreamPrimaryPubkey(item.activity)
      if (mutedSet.has(pk) || mutedSet.has(item.activity.hostPubkey.toLowerCase())) return false
      if (windowSec && item.timestamp < nowSec - windowSec) return false
      if (!showNsfw && isLiveActivityNsfw(item.activity)) {
        nsfwHidden++
        return false
      }
      if (!cleanQ) return true
      const prof = profiles[pk]
      const hay = [
        item.activity.title,
        item.activity.summary,
        prof?.display_name,
        prof?.name,
        item.sourceRelay,
        ...(item.activity.hashtags || []),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase()
      return hay.includes(cleanQ)
    })

    return { visibleReplays: list, hiddenNsfwCount: nsfwHidden }
  }, [replays, mutedPubkeys, privateMutedPubkeys, query, timeframe, showNsfw, profiles])

  const handleCheckVideoHealth = async () => {
    if (probingHealth || visibleReplays.length === 0) return
    setProbingHealth(true)
    try {
      const batch = visibleReplays.slice(0, 30).map((r) => ({
        aTag: r.aTag,
        url: r.activity.recordingUrl,
      }))
      const results = await probeReplaysBatch(batch, { concurrency: 4, bypassCache: true })
      setHealthMap((prev) => ({ ...prev, ...results }))
    } finally {
      setProbingHealth(false)
    }
  }

  return (
    <div className="p-4 space-y-3.5">
      {/* Controls strip */}
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1 flex-wrap">
          <span className="text-xs font-semibold text-fw-text-secondary inline-flex items-center gap-1.5 mr-1">
            <Film className="w-3.5 h-3.5 text-fw-accent-text" />
            Replays ({visibleReplays.length})
          </span>
          {(['24h', '7d', '30d', 'all'] as const).map((tf) => (
            <button
              key={tf}
              type="button"
              onClick={() => setTimeframe(tf)}
              className={`px-2 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                timeframe === tf
                  ? 'bg-fw-primary text-fw-on-primary'
                  : 'bg-fw-surface-2/70 text-fw-muted hover:text-fw-text'
              }`}
            >
              {tf === 'all' ? 'All' : tf}
            </button>
          ))}
          {hiddenNsfwCount > 0 && (
            <span className="text-[11px] text-fw-muted ml-1">
              · {hiddenNsfwCount} NSFW hidden
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={probingHealth || visibleReplays.length === 0}
            onClick={() => void handleCheckVideoHealth()}
            className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 disabled:opacity-50 text-xs font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1.5 cursor-pointer transition"
            title="Check which replay recordings are currently playable (privacy-safe direct probe)"
          >
            {probingHealth ? (
              <Loader2 className="w-3 h-3 animate-spin text-fw-accent-text" />
            ) : (
              <Activity className="w-3 h-3 text-fw-accent-text" />
            )}
            <span>{probingHealth ? 'Checking…' : 'Check video health'}</span>
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadReplays()}
            className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 disabled:opacity-50 text-xs font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1 cursor-pointer transition"
            title="Reload replays from relays"
          >
            {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {loading && visibleReplays.length === 0 ? (
        <div className="py-16 flex items-center justify-center gap-2 text-xs text-fw-muted">
          <Loader2 className="w-4 h-4 animate-spin text-fw-accent-text" />
          Loading NIP-53 replays from relays…
        </div>
      ) : visibleReplays.length === 0 ? (
        <div className="py-16 text-center space-y-2">
          <Film className="w-8 h-8 text-fw-muted mx-auto" />
          <p className="text-sm font-medium text-fw-text-secondary">
            No recorded replays found for this timeframe.
          </p>
          {timeframe !== 'all' && (
            <button
              type="button"
              onClick={() => setTimeframe('all')}
              className="px-3 py-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-semibold text-fw-accent-text cursor-pointer"
            >
              Show all replays
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
          {visibleReplays.map((item) => {
            const pk = getStreamPrimaryPubkey(item.activity)
            const prof = profiles[pk]
            const hostName = prof?.display_name || prof?.name || `${pk.slice(0, 10)}…`
            const title = item.activity.title || `${hostName}'s replay`
            const health = healthBadgeStyle(healthMap[item.aTag])
            const relayHost = relayShortHost(item.sourceRelay)
            const isNsfw = isLiveActivityNsfw(item.activity)

            return (
              <div
                key={item.aTag}
                className="flex flex-col rounded-xl bg-fw-surface-1/60 hover:bg-fw-surface-1 transition overflow-hidden group"
              >
                <div className="relative aspect-video w-full bg-gradient-to-br from-neutral-900 via-fw-surface-2 to-fw-surface-0 overflow-hidden">
                  <Link to={`/live/${item.naddr}`} className="block w-full h-full">
                    {item.activity.image ? (
                      <img
                        src={item.activity.image}
                        alt={title}
                        loading="lazy"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                      />
                    ) : (
                      <div className="w-full h-full flex items-center justify-center opacity-80">
                        <Avatar src={prof?.picture} pubkey={pk} name={hostName} size="lg" />
                      </div>
                    )}
                  </Link>

                  <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-black/25 pointer-events-none" />

                  <div className="absolute top-2 left-2 flex items-center gap-1.5 pointer-events-none">
                    <span className="px-2 py-0.5 rounded bg-fw-surface-0/85 text-fw-text text-[10px] font-bold uppercase tracking-wider">
                      REPLAY
                    </span>
                    {isNsfw && (
                      <span className="px-1.5 py-0.5 rounded bg-red-600/90 text-white text-[10px] font-bold uppercase">
                        NSFW
                      </span>
                    )}
                  </div>

                  {/* Video health indicator */}
                  <span
                    className={`absolute top-2 right-2 px-2 py-0.5 rounded text-[10px] font-semibold inline-flex items-center gap-1 backdrop-blur-sm ${health.chip}`}
                    title={`Video health: ${health.label}`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${health.dot}`} />
                    {health.label}
                  </span>

                  {/* Center play controls */}
                  <div className="absolute inset-0 flex items-center justify-center gap-2 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus-within:opacity-100 transition pointer-events-none">
                    <Link
                      to={`/live/${item.naddr}`}
                      className="pointer-events-auto w-11 h-11 rounded-full bg-yellow-400/95 hover:bg-yellow-300 text-black flex flex-col items-center justify-center shadow-xl transition hover:scale-105"
                      title={`Watch replay: ${title}`}
                    >
                      <Play className="w-4 h-4 fill-black ml-0.5" />
                      <span className="text-[8px] font-extrabold leading-none">Play</span>
                    </Link>
                    {item.activity.recordingUrl && (
                      <button
                        type="button"
                        onClick={() =>
                          openMiniPlayer({
                            aTag: item.aTag,
                            naddr: item.naddr,
                            streamUrl: item.activity.recordingUrl!,
                            posterUrl: item.activity.image,
                            title,
                            hostName,
                            isLive: false,
                          })
                        }
                        className="pointer-events-auto w-9 h-9 rounded-full bg-red-600/90 hover:bg-red-500 text-white flex flex-col items-center justify-center shadow-xl transition hover:scale-105 cursor-pointer"
                        title="Play replay in Mini-player"
                      >
                        <Play className="w-3 h-3 fill-white ml-0.5" />
                        <span className="text-[8px] font-bold leading-none">Mini</span>
                      </button>
                    )}
                  </div>

                  <span className="absolute bottom-2 right-2 px-2 py-0.5 rounded bg-black/75 text-[10px] text-white/90 inline-flex items-center gap-1 pointer-events-none">
                    <Clock className="w-2.5 h-2.5" />
                    {formatRelativeTime(item.timestamp, { includeWeeks: false })}
                  </span>
                </div>

                <div className="p-2.5 flex-1 flex flex-col gap-1.5">
                  <div className="flex items-start gap-2 min-w-0">
                    <Link to={`/p/${pk}`} className="shrink-0 mt-0.5">
                      <Avatar src={prof?.picture} pubkey={pk} name={hostName} size="xs" />
                    </Link>
                    <div className="min-w-0 flex-1">
                      <Link
                        to={`/live/${item.naddr}`}
                        className="block text-xs font-semibold text-fw-text hover:text-fw-accent-text line-clamp-1 transition"
                      >
                        {title}
                      </Link>
                      <Link
                        to={`/p/${pk}`}
                        className="block text-[11px] text-fw-muted hover:underline truncate"
                      >
                        {hostName}
                      </Link>
                    </div>
                  </div>

                  <div className="mt-auto pt-1 flex items-center justify-between gap-2 text-[10px] text-fw-muted">
                    <span
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-fw-surface-2/80 font-mono truncate max-w-[75%]"
                      title={`Relay source: ${item.sourceRelay}`}
                    >
                      <Server className="w-2.5 h-2.5 shrink-0 text-fw-accent-text" />
                      <span className="truncate">{relayHost}</span>
                    </span>
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await navigator.clipboard.writeText(`nostr:${item.naddr}`)
                          setCopiedId(item.aTag)
                          setTimeout(() => setCopiedId((cur) => (cur === item.aTag ? null : cur)), 1500)
                        } catch {
                          // ignore clipboard error
                        }
                      }}
                      className="px-1.5 py-0.5 rounded bg-fw-surface-2/70 hover:bg-fw-surface-3 text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1 cursor-pointer shrink-0 transition"
                      title="Copy NIP-19 naddr link"
                    >
                      {copiedId === item.aTag ? (
                        <>
                          <Check className="w-2.5 h-2.5 text-emerald-700 dark:text-emerald-400" />
                          <span>naddr</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-2.5 h-2.5" />
                          <span>naddr</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
