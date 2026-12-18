import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Trophy, Zap } from 'lucide-react'
import { formatCompactCount } from '../lib/format'
import { rankTopScrapZappers, rankTopZappers } from '../lib/nostr/nip53'
import {
  filterUnmutedStreamScraps,
  filterUnmutedStreamZappers,
  useLiveStore,
} from '../lib/store/useLiveStore'
import { fmtGrainsK } from '../lib/store/useScrapStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { Avatar } from './Avatar'

export function StreamTopZappersCard({ compact = false }: { compact?: boolean }) {
  const streamZappers = useLiveStore((s) => s.streamZappers)
  const streamScrapZappers = useLiveStore((s) => s.streamScrapZappers)
  const focusedChatTitle = useLiveStore((s) => s.focusedChatTitle)
  const profiles = useNostrStore((s) => s.profiles)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)

  const { topZappers, visibleZapTotal, topScrappers, visibleScrapTotalGrains } = useMemo(() => {
    const muted = [...mutedPubkeys, ...privateMutedPubkeys]
    const filtered = filterUnmutedStreamZappers(streamZappers, muted)
    const filteredScraps = filterUnmutedStreamScraps(streamScrapZappers, muted)
    return {
      topZappers: rankTopZappers(filtered.zappers, compact ? 6 : 10),
      visibleZapTotal: filtered.totalSats,
      topScrappers: rankTopScrapZappers(filteredScraps.zappers, compact ? 6 : 10),
      visibleScrapTotalGrains: filteredScraps.totalGrains,
    }
  }, [streamZappers, streamScrapZappers, mutedPubkeys, privateMutedPubkeys, compact])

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

      {/* Scruple (L1) Scrap zaps — separate leaderboard under the Lightning one */}
      <div className="pt-2 border-t border-fw-zap/20 space-y-1.5" data-testid="top-scrappers-section">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-fw-accent-text flex items-center gap-1.5">
            <span aria-hidden="true" className="text-sm leading-none font-semibold">
              ℈
            </span>
            Top Scrappers
            <span
              data-testid="top-scrappers-unverified"
              className="px-1 py-0.5 rounded bg-fw-surface-2 border border-fw-outline-variant text-[9px] font-medium normal-case tracking-normal text-fw-muted"
              title="Totals come from public kind:9323 Scrap receipts and are not yet verified on-chain"
            >
              unverified
            </span>
          </span>
          {visibleScrapTotalGrains !== '0' && (
            <span
              className="px-1.5 py-0.5 rounded-md bg-fw-accent-text/10 border border-fw-accent-text/30 text-fw-accent-text text-[10px] font-bold shrink-0"
              title={`${visibleScrapTotalGrains} grains`}
            >
              {fmtGrainsK(visibleScrapTotalGrains)} grains
            </span>
          )}
        </div>

        {topScrappers.length === 0 ? (
          <p className="text-[11px] text-fw-muted py-1">No Scraps yet for this stream.</p>
        ) : (
          <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
            {topScrappers.map((z, idx) => {
              const prof = profiles[z.pubkey]
              const name = prof?.display_name || prof?.name || `${z.pubkey.slice(0, 8)}…`
              const rankBadge =
                idx === 0
                  ? 'bg-fw-accent-text/20 text-fw-accent-text border-fw-accent-text/45'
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
                  title={`${name} · ${z.totalGrains} grains (${z.scrapCount} ${z.scrapCount === 1 ? 'Scrap' : 'Scraps'})`}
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
                      {z.scrapCount > 1 && (
                        <div className="text-[9px] text-fw-muted leading-tight">
                          {z.scrapCount} Scraps
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="text-[11px] font-bold text-fw-accent-text flex items-center gap-0.5 shrink-0">
                    <span aria-hidden="true" className="text-sm leading-none font-semibold">
                      ℈
                    </span>
                    {fmtGrainsK(z.totalGrains)}
                  </span>
                </Link>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
