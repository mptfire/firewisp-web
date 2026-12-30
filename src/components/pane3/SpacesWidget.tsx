import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Mic } from 'lucide-react'
import {
  encodeLiveNaddr,
  filterActiveAudioSpaces,
  isAudioOnlyLiveActivity,
  liveActivityToAudioSpace,
  type AudioSpace,
} from '../../lib/nostr/nip53'
import { useLiveStore } from '../../lib/store/useLiveStore'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import { Avatar } from '../Avatar'

export function SpacesWidget() {
  const liveStreams = useLiveStore((s) => s.liveStreams)
  const audioSpacesMap = useLiveStore((s) => s.audioSpaces)
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))

  useEffect(() => {
    const t = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 60_000)
    return () => clearInterval(t)
  }, [])

  const spaces = useMemo<AudioSpace[]>(() => {
    const merged: Record<string, AudioSpace> = { ...audioSpacesMap }
    for (const entry of Object.values(liveStreams)) {
      if (isAudioOnlyLiveActivity(entry.activity)) {
        const mapped = liveActivityToAudioSpace(entry.activity)
        if (!merged[mapped.aTag]) merged[mapped.aTag] = mapped
      }
    }
    return filterActiveAudioSpaces(merged, [...mutedPubkeys, ...privateMutedPubkeys], nowSec).slice(0, 5)
  }, [audioSpacesMap, liveStreams, mutedPubkeys, privateMutedPubkeys, nowSec])

  useEffect(() => {
    const current = useNostrStore.getState().profiles
    const missing = spaces.map((s) => s.hostPubkey).filter((pk) => pk && !current[pk])
    if (missing.length > 0) void fetchProfiles([...new Set(missing)])
  }, [spaces, fetchProfiles])

  if (spaces.length === 0) {
    return <p className="text-xs text-fw-muted py-1">No live audio Spaces right now.</p>
  }

  return (
    <ul className="space-y-0.5">
      {spaces.map((space) => {
        const prof = profiles[space.hostPubkey]
        const hostName = prof?.display_name || prof?.name || `${space.hostPubkey.slice(0, 7)}…`
        const title = space.title || 'Live Audio Space'
        const count = space.currentParticipants ?? space.participants?.length ?? 0
        const naddr = encodeLiveNaddr(space.hostPubkey, space.dTag, space.relayHints)
        const externalUrl = space.kind !== 30311 ? space.serviceUrl || space.streamingUrl : undefined
        const inner = (
          <>
            <Avatar src={prof?.picture} pubkey={space.hostPubkey} name={hostName} size="xs" disableHoverPreview />
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-fw-text">{title}</div>
              <div className="truncate text-[11px] text-fw-muted">
                {hostName}
                {count > 0 ? ` · ${count} listening` : ''}
              </div>
            </div>
            <Mic className="w-3 h-3 text-fw-accent-text shrink-0" />
          </>
        )
        return (
          <li key={space.aTag}>
            {externalUrl ? (
              <a
                href={externalUrl}
                target="_blank"
                rel="noopener noreferrer"
                title={title}
                className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 hover:bg-fw-surface-2/60 transition-colors"
              >
                {inner}
              </a>
            ) : (
              <Link
                to={`/live/${naddr}`}
                title={title}
                className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 hover:bg-fw-surface-2/60 transition-colors"
              >
                {inner}
              </Link>
            )}
          </li>
        )
      })}
    </ul>
  )
}
