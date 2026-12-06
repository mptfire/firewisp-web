import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Trophy, Zap } from 'lucide-react'
import { formatCompactCount } from '../lib/format'
import { rankTopZappers } from '../lib/nostr/nip53'
import { filterUnmutedStreamZappers, useLiveStore } from '../lib/store/useLiveStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { Avatar } from './Avatar'

export function StreamTopZappersCard({ compact = false }: { compact?: boolean }) {
  const streamZappers = useLiveStore((s) => s.streamZappers)
  const focusedChatTitle = useLiveStore((s) => s.focusedChatTitle)
  const profiles = useNostrStore((s) => s.profiles)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)

  const { topZappers, visibleZapTotal } = useMemo(() => {
    const filtered = filterUnmutedStreamZappers(streamZappers, [
      ...mutedPubkeys,
      ...privateMutedPubkeys,
    ])
    return {
      topZappers: rankTopZappers(filtered.zappers, compact ? 6 : 10),
      visibleZapTotal: filtered.totalSats,
    }
  }, [streamZappers, mutedPubkeys, privateMutedPubkeys, compact])

  return (
    <div className="p-3 rounded-2xl bg-fw-surface-1 border border-fw-zap/25 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-fw-zap-text flex items-center gap-1.5">
          <Trophy className="w-3.5 h-3.5 text-fw-zap-text shrink-0" />
          Top Zappers
        </span>
        {visibleZapTotal > 0 && (
          <span className="px-1.5 py-0.5 rounded-md bg-fw-zap/15 text-fw-zap-text text-[10px] font-bold flex items-center gap-0.5 shrink-0">
            <Zap className="w-2.5 h-2.5 fill-fw-zap" />
            {formatCompactCount(visibleZapTotal, { kThreshold: 10_000, formatPlain: true })}
          </span>
        )}
      </div>

      {focusedChatTitle && (
        <div className="text-[10px] text-fw-muted truncate -mt-1" title={focusedChatTitle}>
          {focusedChatTitle}
        </div>
      )}

      {topZappers.length === 0 ? (
        <p className="text-[11px] text-fw-muted py-1">
          No zaps yet for this stream.
        </p>
      ) : (
        <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
          {topZappers.map((z, idx) => {
            const prof = profiles[z.pubkey]
            const name = prof?.display_name || prof?.name || `${z.pubkey.slice(0, 8)}…`
            const rankBadge =
              idx === 0
                ? 'bg-fw-zap/25 text-fw-zap-text border-fw-zap/45'
                : idx === 1
                  ? 'bg-fw-surface-2 text-fw-text-secondary border-fw-outline-variant'
                  : idx === 2
                    ? 'bg-fw-primary/25 text-fw-accent-text border-fw-primary/40'
                    : 'bg-fw-surface-2 text-fw-muted border-fw-outline-variant'

            return (
              <Link
                key={z.pubkey}
                to={`/p/${z.pubkey}`}
                className="flex items-center justify-between gap-2 px-1.5 py-1 rounded-xl hover:bg-fw-surface-2/60 transition group"
                title={`${name} · ${z.totalSats.toLocaleString()} sats (${z.zapCount} ${z.zapCount === 1 ? 'zap' : 'zaps'})`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span
                    className={`w-5 h-5 rounded-md border text-[10px] font-bold flex items-center justify-center shrink-0 ${rankBadge}`}
                  >
                    {idx + 1}
                  </span>
                  <Avatar src={prof?.picture} pubkey={z.pubkey} name={name} size="sm" />
                  <div className="min-w-0">
                    <div className="text-[11px] font-semibold text-fw-text group-hover:text-fw-accent-text truncate leading-tight transition">
                      {name}
                    </div>
                    {z.zapCount > 1 && (
                      <div className="text-[9px] text-fw-muted leading-tight">
                        {z.zapCount} zaps
                      </div>
                    )}
                  </div>
                </div>
                <span className="text-[11px] font-bold text-fw-zap-text flex items-center gap-0.5 shrink-0">
                  <Zap className="w-2.5 h-2.5 fill-fw-zap" />
                  {formatCompactCount(z.totalSats, { kThreshold: 10_000, formatPlain: true })}
                </span>
              </Link>
            )
          })}
        </div>
      )}
    </div>
  )
}
