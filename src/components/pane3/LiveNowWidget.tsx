import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Eye, Users } from 'lucide-react'
import {
  encodeLiveNaddr,
  filterActiveLiveStreams,
  getStreamPrimaryPubkey,
} from '../../lib/nostr/nip53'
import { useLiveStore } from '../../lib/store/useLiveStore'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import { Avatar } from '../Avatar'

export function LiveNowWidget() {
  const liveStreams = useLiveStore((s) => s.liveStreams)
  const profiles = useNostrStore((s) => s.profiles)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)

  // Dedupe by host pubkey so the same channel does not render duplicate cards
  const streams = useMemo(() => {
    const active = filterActiveLiveStreams(liveStreams, [
      ...mutedPubkeys,
      ...privateMutedPubkeys,
    ])
    const seenHosts = new Set<string>()
    const out = []
    for (const s of active) {
      const host = getStreamPrimaryPubkey(s.activity).toLowerCase()
      if (seenHosts.has(host)) continue
      seenHosts.add(host)
      out.push(s)
      if (out.length >= 4) break
    }
    return out
  }, [liveStreams, mutedPubkeys, privateMutedPubkeys])

  if (streams.length === 0) {
    return <p className="text-xs text-fw-muted py-1">No live streams right now.</p>
  }

  return (
    <div className="space-y-2">
      <ul className="space-y-0.5">
        {streams.map((s) => {
          const pk = getStreamPrimaryPubkey(s.activity)
          const prof = profiles[pk]
          const hostName = prof?.display_name || prof?.name || `${pk.slice(0, 7)}…`
          const title = s.activity.title || `${hostName}'s stream`
          const viewers = s.activity.currentParticipants || 0
          const naddr = encodeLiveNaddr(
            s.activity.hostPubkey,
            s.activity.dTag,
            s.activity.relayHints,
          )
          return (
            <li key={s.aTagValue}>
              <Link
                to={`/live/${naddr}`}
                className="flex items-center gap-2 rounded-lg p-1.5 hover:bg-fw-surface-2/60 transition-colors"
              >
                <Avatar src={prof?.picture} pubkey={pk} name={hostName} size="xs" disableHoverPreview />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-xs font-semibold text-fw-text">{title}</div>
                  <div className="truncate text-[11px] text-fw-muted">{hostName}</div>
                </div>
                {viewers > 0 && (
                  <span className="inline-flex items-center gap-0.5 text-[11px] text-fw-muted tabular-nums shrink-0">
                    <Eye className="w-3 h-3" />
                    {viewers}
                  </span>
                )}
              </Link>
            </li>
          )
        })}
      </ul>
      <Link
        to="/live"
        className="flex items-center gap-1.5 text-[11px] font-medium text-fw-accent-text hover:underline"
      >
        <Users className="w-3 h-3" />
        Browse all live streams
      </Link>
    </div>
  )
}
