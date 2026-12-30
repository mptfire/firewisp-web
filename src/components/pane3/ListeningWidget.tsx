import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { Music } from 'lucide-react'
import { FAVORITES_LIST_DTAG } from '../../lib/nostr/followSets'
import { selectActiveMusicListeners } from '../../lib/nostr/nip38'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useListsStore } from '../../lib/store/useListsStore'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useStatusStore } from '../../lib/store/useStatusStore'
import { Avatar } from '../Avatar'

export function ListeningWidget() {
  const statuses = useStatusStore((s) => s.statuses)
  const myPubkey = useAuthStore((s) => s.pubkey)
  const follows = useNostrStore((s) => s.follows)
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const lists = useListsStore((s) => s.lists)
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000))

  useEffect(() => {
    const t = setInterval(() => setNowSec(Math.floor(Date.now() / 1000)), 30_000)
    return () => clearInterval(t)
  }, [])

  const listeners = useMemo(() => {
    return selectActiveMusicListeners({
      statuses,
      myPubkey,
      favoritePubkeys: lists[FAVORITES_LIST_DTAG]?.members ?? [],
      followPubkeys: follows,
      nowSec,
    }).slice(0, 6)
  }, [statuses, myPubkey, lists, follows, nowSec])

  useEffect(() => {
    const current = useNostrStore.getState().profiles
    const missing = listeners.map((l) => l.pubkey).filter((pk) => !current[pk])
    if (missing.length > 0) void fetchProfiles([...new Set(missing)])
  }, [listeners, fetchProfiles])

  if (listeners.length === 0) {
    return <p className="text-xs text-fw-muted py-1">No one in your follows is listening right now.</p>
  }

  return (
    <ul className="space-y-0.5">
      {listeners.map(({ pubkey, entry }) => {
        const prof = profiles[pubkey]
        const name = prof?.display_name || prof?.name || `${pubkey.slice(0, 7)}…`
        const inner = (
          <>
            <Avatar src={prof?.picture} pubkey={pubkey} name={name} size="xs" disableHoverPreview />
            <div className="min-w-0 flex-1">
              <div className="truncate text-xs font-semibold text-fw-text">{name}</div>
              <div className="truncate text-[11px] text-fw-muted">{entry.content}</div>
            </div>
            <Music className="w-3 h-3 text-fw-accent-text shrink-0" />
          </>
        )
        return (
          <li key={pubkey}>
            {entry.url ? (
              <a
                href={entry.url}
                target="_blank"
                rel="noopener noreferrer"
                title={`${name}: ${entry.content}`}
                className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 hover:bg-fw-surface-2/60 transition-colors"
              >
                {inner}
              </a>
            ) : (
              <Link
                to={`/p/${pubkey}`}
                title={`${name}: ${entry.content}`}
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
