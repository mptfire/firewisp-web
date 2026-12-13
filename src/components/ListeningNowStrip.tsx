import { useEffect, useMemo } from 'react'
import { Link } from 'react-router-dom'
import { Music, X } from 'lucide-react'
import { FAVORITES_LIST_DTAG } from '../lib/nostr/followSets'
import { isUserStatusActive, type UserStatusEntry } from '../lib/nostr/nip38'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useListsStore } from '../lib/store/useListsStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useStatusStore } from '../lib/store/useStatusStore'
import { Avatar } from './Avatar'

interface ActiveMusicListener {
  pubkey: string
  entry: UserStatusEntry
  tier: 0 | 1 | 2
}

export function ListeningNowStrip() {
  const showListeningNowStrip = useSettingsStore((s) => s.showListeningNowStrip)
  const setShowListeningNowStrip = useSettingsStore((s) => s.setShowListeningNowStrip)
  const myPubkey = useAuthStore((s) => s.pubkey)?.toLowerCase() ?? null
  const follows = useNostrStore((s) => s.follows)
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const lists = useListsStore((s) => s.lists)
  const statuses = useStatusStore((s) => s.statuses)

  const listeners = useMemo<ActiveMusicListener[]>(() => {
    if (!showListeningNowStrip || !myPubkey) return []
    const favSet = new Set(
      (lists[FAVORITES_LIST_DTAG]?.members ?? []).map((p) => p.toLowerCase()),
    )
    const followSet = new Set(follows.map((p) => p.toLowerCase()))
    const nowSec = Math.floor(Date.now() / 1000)

    const items: ActiveMusicListener[] = []
    for (const [rawPk, rec] of Object.entries(statuses)) {
      const pk = rawPk.toLowerCase()
      const music = rec?.music
      if (!isUserStatusActive(music, nowSec) || !music) continue
      const tier: 0 | 1 | 2 | null = favSet.has(pk)
        ? 0
        : pk === myPubkey
          ? 1
          : followSet.has(pk)
            ? 2
            : null
      if (tier === null) continue
      items.push({ pubkey: pk, entry: music, tier })
    }

    items.sort((a, b) => {
      if (a.tier !== b.tier) return a.tier - b.tier
      return b.entry.createdAt - a.entry.createdAt
    })
    return items.slice(0, 12)
  }, [showListeningNowStrip, myPubkey, lists, follows, statuses])

  useEffect(() => {
    if (listeners.length === 0) return
    const missing = listeners.map((l) => l.pubkey).filter((pk) => !profiles[pk])
    if (missing.length > 0) {
      void fetchProfiles(missing)
    }
  }, [listeners, profiles, fetchProfiles])

  if (!showListeningNowStrip || listeners.length === 0) return null

  return (
    <div className="border-b border-fw-outline-variant bg-fw-surface-0/85 px-3 py-2 flex items-center gap-2 overflow-hidden">
      <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-fw-accent-text shrink-0">
        <Music className="w-3.5 h-3.5" />
        <span>Listening</span>
      </div>
      <div className="flex-1 min-w-0 flex items-center gap-2 overflow-x-auto fw-no-scrollbar">
        {listeners.map(({ pubkey, entry }) => {
          const prof = profiles[pubkey]
          const name = prof?.display_name || prof?.name || `${pubkey.slice(0, 8)}…`
          const pillBody = (
            <>
              <Avatar src={prof?.picture} pubkey={pubkey} name={name} size="sm" />
              <div className="min-w-0 max-w-[175px] leading-tight">
                <div className="text-[11px] font-semibold text-fw-text truncate">{name}</div>
                <div className="text-[11px] text-fw-accent-text truncate">{entry.content}</div>
              </div>
            </>
          )

          return entry.url ? (
            <a
              key={pubkey}
              href={entry.url}
              target="_blank"
              rel="noopener noreferrer"
              title={`${name}: ${entry.content}`}
              className="flex items-center gap-1.5 px-2 py-1 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant transition shrink-0"
            >
              {pillBody}
            </a>
          ) : (
            <Link
              key={pubkey}
              to={`/p/${pubkey}`}
              title={`${name}: ${entry.content}`}
              className="flex items-center gap-1.5 px-2 py-1 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant transition shrink-0"
            >
              {pillBody}
            </Link>
          )
        })}
      </div>
      <button
        type="button"
        onClick={() => {
          setShowListeningNowStrip(false)
          useNostrStore.getState().setToast('Listening Now hidden — re-enable in Settings')
        }}
        title="Hide Listening Now strip"
        aria-label="Hide Listening Now strip"
        className="p-1 rounded-md text-fw-muted hover:text-fw-text hover:bg-fw-surface-2 transition cursor-pointer shrink-0"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  )
}
