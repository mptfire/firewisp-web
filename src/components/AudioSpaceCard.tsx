import { useState } from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink, Mic, Music } from 'lucide-react'
import {
  encodeLiveNaddr,
  isListeningPartySpace,
  selectSpaceDisplayParticipants,
  type AudioSpace,
} from '../lib/nostr/nip53'
import { sanitizePublicHttpsUrl } from '../lib/sanitize'
import { useNostrStore } from '../lib/store/useNostrStore'
import { Avatar } from './Avatar'

interface AudioSpaceCardProps {
  space: AudioSpace
  favoritePubkeys: readonly string[]
  followPubkeys: readonly string[]
}

function ListenerMiniAvatar({
  pubkey,
  picture,
  label,
}: {
  pubkey: string
  picture?: string
  label: string
}) {
  const [failed, setFailed] = useState(false)
  const safeSrc = sanitizePublicHttpsUrl(picture)
  const initial = (label || pubkey).trim().slice(0, 1).toUpperCase() || '?'

  return (
    <span
      title={label}
      className="w-5 h-5 rounded-full ring-2 ring-fw-surface-0 bg-fw-surface-2 overflow-hidden flex items-center justify-center text-[9px] font-semibold text-fw-text-secondary shrink-0"
    >
      {safeSrc && !failed ? (
        <img
          src={safeSrc}
          alt={label}
          className="w-full h-full object-cover"
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <span>{initial}</span>
      )}
    </span>
  )
}

export function AudioSpaceCard({ space, favoritePubkeys, followPubkeys }: AudioSpaceCardProps) {
  const profiles = useNostrStore((s) => s.profiles)
  const isParty = isListeningPartySpace(space)
  const { hostPubkey, visibleListeners, overflowCount, totalCount } = selectSpaceDisplayParticipants({
    space,
    favoritePubkeys,
    followPubkeys,
    limit: 4,
  })

  const hostProfile = profiles[hostPubkey]
  const hostName = hostProfile?.display_name || hostProfile?.name || `${hostPubkey.slice(0, 8)}…`
  const roomTitle = space.title || (isParty ? 'Listening Party' : 'Live Audio Space')
  const countLabel =
    totalCount > 0
      ? `${totalCount.toLocaleString()} listening`
      : isParty
        ? 'Listening party'
        : 'Audio room'

  const innerContent = (
    <>
      <div className="relative shrink-0">
        <div className="rounded-full ring-2 ring-violet-400/60">
          <Avatar
            src={hostProfile?.picture}
            pubkey={hostPubkey}
            name={hostName}
            size="sm"
            disableHoverPreview
          />
        </div>
        <span
          aria-hidden="true"
          className="w-3.5 h-3.5 rounded-full bg-violet-600 text-white border border-fw-surface-0 flex items-center justify-center absolute -bottom-0.5 -right-0.5"
        >
          {isParty ? <Music className="w-2 h-2" /> : <Mic className="w-2 h-2" />}
        </span>
      </div>

      <div className="min-w-0 flex-1">
        <div className="font-semibold text-fw-text truncate">{roomTitle}</div>
        <div className="text-[11px] text-fw-muted truncate">
          {hostName} · {countLabel}
        </div>
        {(visibleListeners.length > 0 || overflowCount > 0) && (
          <div className="flex items-center -space-x-1.5 mt-1">
            {visibleListeners.map((pk) => {
              const p = profiles[pk]
              const listenerName = p?.display_name || p?.name || `${pk.slice(0, 8)}…`
              return (
                <ListenerMiniAvatar
                  key={pk}
                  pubkey={pk}
                  picture={p?.picture}
                  label={listenerName}
                />
              )
            })}
            {overflowCount > 0 && (
              <span className="px-1.5 h-5 rounded-full ring-2 ring-fw-surface-0 bg-fw-surface-2 text-[10px] font-semibold text-fw-text-secondary flex items-center justify-center">
                +{overflowCount}
              </span>
            )}
          </div>
        )}
      </div>
    </>
  )

  const cardClass =
    'flex items-center gap-2.5 px-3 py-2 rounded-xl bg-violet-500/10 hover:bg-violet-500/20 border border-violet-500/35 text-xs shrink-0 max-w-[290px] transition'

  if (space.kind === 30311 && !space.serviceUrl) {
    const naddr = encodeLiveNaddr(space.hostPubkey, space.dTag, space.relayHints)
    return (
      <Link key={space.aTag} to={`/live/${naddr}`} className={cardClass}>
        {innerContent}
      </Link>
    )
  }

  return (
    <a
      key={space.aTag}
      href={space.serviceUrl}
      target="_blank"
      rel="noopener noreferrer"
      className={cardClass}
    >
      {innerContent}
      <ExternalLink className="w-3 h-3 text-violet-700 dark:text-violet-300 shrink-0" />
    </a>
  )
}
