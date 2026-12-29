import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import { Ban, Check, ChevronDown, ChevronUp, Heart, Plus, Shuffle, Users, VolumeX } from 'lucide-react'
import { FAVORITES_LIST_DTAG } from '../../lib/nostr/followSets'
import type { WotEntry } from '../../lib/nostr/wot'
import { useListsStore } from '../../lib/store/useListsStore'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import { useWotStore } from '../../lib/store/useWotStore'
import { Avatar } from '../Avatar'

interface WotSocialGraphPanelProps {
  ownerPubkey: string
  follows: readonly string[]
  entries: Record<string, WotEntry>
  hop3Entries: Record<string, WotEntry>
  muteCounts: Record<string, number>
  wotMinVouches: number
}

const STRIP_LIMIT = 16

function pickSample(
  items: readonly string[],
  seed: number,
  limit = STRIP_LIMIT,
): string[] {
  if (items.length <= limit) return [...items]
  if (seed === 0) return items.slice(0, limit)
  const copy = [...items]
  let s = seed >>> 0
  for (let i = copy.length - 1; i > 0; i--) {
    s = (s * 1664525 + 1013904223) >>> 0
    const j = s % (i + 1)
    const tmp = copy[i]!
    copy[i] = copy[j]!
    copy[j] = tmp
  }
  return copy.slice(0, limit)
}

function formatShortName(
  pk: string,
  profiles: Record<string, { display_name?: string; name?: string }>,
): string {
  const p = profiles[pk]
  if (p?.display_name?.trim()) return p.display_name.trim()
  if (p?.name?.trim()) return p.name.trim()
  try {
    return `${nip19.npubEncode(pk).slice(0, 12)}…`
  } catch {
    return `${pk.slice(0, 10)}…`
  }
}

export function WotSocialGraphPanel({
  ownerPubkey,
  follows,
  entries,
  hop3Entries,
  muteCounts,
  wotMinVouches,
}: WotSocialGraphPanelProps) {
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const toggleFollow = useNostrStore((s) => s.toggleFollow)
  const blockPubkey = useNostrStore((s) => s.blockPubkey)
  const unblockPubkey = useNostrStore((s) => s.unblockPubkey)
  const lists = useListsStore((s) => s.lists)
  const mutedPubkeys = useSettingsStore((s) => s.mutedPubkeys)
  const privateMutedPubkeys = useSettingsStore((s) => s.privateMutedPubkeys)
  const mutesCrawled = useWotStore((s) => s.mutesCrawled)

  const [shuffleSeed, setShuffleSeed] = useState(0)
  const [topTab, setTopTab] = useState<'followed' | 'muted'>('followed')
  const [topFollowedLimit, setTopFollowedLimit] = useState(10)
  const [topMutedLimit, setTopMutedLimit] = useState(10)
  const [actionBusyPk, setActionBusyPk] = useState<string | null>(null)

  const followSet = useMemo(() => new Set(follows.map((p) => p.toLowerCase())), [follows])

  const favorites = useMemo(
    () => lists[FAVORITES_LIST_DTAG]?.members ?? [],
    [lists],
  )

  const trusted2HopList = useMemo(() => {
    const min = Math.max(1, Math.floor(wotMinVouches))
    return Object.entries(entries)
      .filter(([, e]) => e && e.vouches >= min)
      .sort((a, b) => b[1].vouches - a[1].vouches)
      .map(([pk]) => pk)
  }, [entries, wotMinVouches])

  const hop3List = useMemo(
    () =>
      Object.entries(hop3Entries)
        .sort((a, b) => b[1].vouches - a[1].vouches)
        .map(([pk]) => pk),
    [hop3Entries],
  )

  const allOwnMuted = useMemo(
    () => [...new Set([...mutedPubkeys, ...privateMutedPubkeys].map((p) => p.toLowerCase()))],
    [mutedPubkeys, privateMutedPubkeys],
  )

  const favSample = useMemo(
    () => pickSample(favorites, shuffleSeed),
    [favorites, shuffleSeed],
  )
  const hop1Sample = useMemo(
    () => pickSample(follows, shuffleSeed),
    [follows, shuffleSeed],
  )
  const hop2Sample = useMemo(
    () => pickSample(trusted2HopList, shuffleSeed),
    [trusted2HopList, shuffleSeed],
  )
  const hop3Sample = useMemo(
    () => pickSample(hop3List, shuffleSeed),
    [hop3List, shuffleSeed],
  )
  const mutedSample = useMemo(
    () => pickSample(allOwnMuted, shuffleSeed),
    [allOwnMuted, shuffleSeed],
  )

  const allOwnMutedSet = useMemo(() => new Set(allOwnMuted), [allOwnMuted])

  const allTopFollowedSorted = useMemo(
    () => Object.entries(entries).sort((a, b) => b[1].vouches - a[1].vouches),
    [entries],
  )
  const topFollowed = useMemo(
    () => allTopFollowedSorted.slice(0, topFollowedLimit),
    [allTopFollowedSorted, topFollowedLimit],
  )

  const allTopMutedSorted = useMemo(
    () => Object.entries(muteCounts).sort((a, b) => b[1] - a[1]),
    [muteCounts],
  )
  const topMuted = useMemo(
    () => allTopMutedSorted.slice(0, topMutedLimit),
    [allTopMutedSorted, topMutedLimit],
  )

  const visiblePubkeys = useMemo(() => {
    const out = new Set<string>([ownerPubkey])
    for (const pk of favSample) out.add(pk)
    for (const pk of hop1Sample) out.add(pk)
    for (const pk of hop2Sample) out.add(pk)
    for (const pk of hop3Sample) out.add(pk)
    for (const pk of mutedSample) out.add(pk)
    for (const [pk] of topFollowed) out.add(pk)
    for (const [pk] of topMuted) out.add(pk)
    return [...out]
  }, [ownerPubkey, favSample, hop1Sample, hop2Sample, hop3Sample, mutedSample, topFollowed, topMuted])

  useEffect(() => {
    const missing = visiblePubkeys.filter((pk) => !profiles[pk])
    if (missing.length > 0) {
      void fetchProfiles(missing.slice(0, 80))
    }
  }, [visiblePubkeys, profiles, fetchProfiles])

  const distanceRows: Array<{
    key: string
    label: string
    countText: string
    pubkeys: string[]
    accentClass?: string
  }> = [
    {
      key: 'd0',
      label: 'Distance 0 (You)',
      countText: '1',
      pubkeys: [ownerPubkey],
    },
    ...(favorites.length > 0
      ? [
          {
            key: 'fav',
            label: 'Favorites (2× weight)',
            countText: favorites.length.toLocaleString(),
            pubkeys: favSample,
            accentClass: 'text-rose-700 dark:text-rose-400',
          },
        ]
      : []),
    {
      key: 'd1',
      label: 'Distance 1 (Follows)',
      countText: follows.length.toLocaleString(),
      pubkeys: hop1Sample,
    },
    {
      key: 'd2',
      label: 'Distance 2 (Trusted)',
      countText: trusted2HopList.length.toLocaleString(),
      pubkeys: hop2Sample,
    },
    ...(hop3List.length > 0
      ? [
          {
            key: 'd3',
            label: 'Distance 3 (3rd-hop)',
            countText: hop3List.length.toLocaleString(),
            pubkeys: hop3Sample,
          },
        ]
      : []),
    {
      key: 'muted',
      label: 'Muted',
      countText: `${allOwnMuted.length.toLocaleString()} own · ${Object.keys(muteCounts).length.toLocaleString()} graph`,
      pubkeys: mutedSample,
    },
  ]

  return (
    <div className="p-3 rounded-xl bg-fw-surface-0 space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-semibold text-fw-text">
          <Users className="w-3.5 h-3.5 text-fw-success-text" />
          <span>Follow Distances &amp; Social Graph</span>
        </div>
        <button
          type="button"
          onClick={() => setShuffleSeed((s) => (s + 1) | 0 || 1)}
          className="px-2.5 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 text-[11px] font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1 cursor-pointer transition"
        >
          <Shuffle className="w-3 h-3 text-fw-accent-text" />
          Shuffle
        </button>
      </div>

      <div className="space-y-2">
        {distanceRows.map((row) => (
          <div
            key={row.key}
            className="p-2 rounded-lg bg-fw-surface-1 space-y-1.5"
          >
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className={`font-medium inline-flex items-center gap-1 ${row.accentClass ?? 'text-fw-text'}`}>
                {row.key === 'fav' && <Heart className="w-3 h-3 fill-current" />}
                {row.label}
              </span>
              <span className="tabular-nums text-fw-muted">{row.countText}</span>
            </div>
            {row.pubkeys.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {row.pubkeys.map((pk) => {
                  const prof = profiles[pk]
                  const label = formatShortName(pk, profiles)
                  return (
                    <Link
                      key={pk}
                      to={`/p/${pk}`}
                      title={label}
                      className="rounded-full ring-1 ring-fw-outline-variant hover:ring-fw-primary transition"
                    >
                      <Avatar
                        src={prof?.picture}
                        pubkey={pk}
                        name={label}
                        size="sm"
                      />
                    </Link>
                  )
                })}
              </div>
            ) : (
              <div className="text-[11px] text-fw-muted">None yet</div>
            )}
          </div>
        ))}
      </div>

      <div className="pt-1 border-t border-fw-outline-variant space-y-2">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div
            role="tablist"
            aria-label="Top profiles in Web of Trust"
            className="inline-flex items-center rounded-lg bg-fw-surface-1 p-0.5 gap-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={topTab === 'followed'}
              onClick={() => setTopTab('followed')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer ${
                topTab === 'followed'
                  ? 'bg-fw-primary text-fw-on-primary'
                  : 'text-fw-muted hover:text-fw-text'
              }`}
            >
              Top Followed
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={topTab === 'muted'}
              onClick={() => setTopTab('muted')}
              className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition cursor-pointer inline-flex items-center gap-1 ${
                topTab === 'muted'
                  ?'bg-red-500/20 text-fw-error-text'
                  : 'text-fw-muted hover:text-fw-text'
              }`}
            >
              <VolumeX className="w-3 h-3" />
              Most Muted by Follows
            </button>
          </div>
          {topTab === 'muted' && (
            <span className="text-[11px] text-fw-muted">
              Sampled {mutesCrawled.toLocaleString()} follow mute lists
            </span>
          )}
        </div>

        {topTab === 'followed' ? (
          topFollowed.length > 0 ? (
            <div className="space-y-2">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {topFollowed.map(([pk, entry]) => {
                  const cleanPk = pk.toLowerCase()
                  const prof = profiles[pk]
                  const label = formatShortName(pk, profiles)
                  const isFollowed = followSet.has(cleanPk)
                  const isSelf = cleanPk === ownerPubkey.toLowerCase()
                  return (
                    <div
                      key={pk}
                      className="flex items-center justify-between gap-2 p-1.5 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 transition min-w-0"
                    >
                      <Link to={`/p/${pk}`} className="flex items-center gap-2 min-w-0 flex-1">
                        <Avatar src={prof?.picture} pubkey={pk} name={label} size="sm" />
                        <span className="truncate font-medium text-fw-text hover:underline">{label}</span>
                      </Link>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className="px-1.5 py-0.5 rounded-md bg-emerald-500/15 text-fw-success-text text-[10px] font-semibold tabular-nums"
                          title={`${entry.vouches} follows vouch for ${label}`}
                        >
                          {entry.vouches}
                        </span>
                        {!isSelf && (
                          <button
                            type="button"
                            disabled={actionBusyPk === cleanPk}
                            onClick={async () => {
                              setActionBusyPk(cleanPk)
                              try {
                                await toggleFollow(cleanPk)
                              } finally {
                                setActionBusyPk(null)
                              }
                            }}
                            title={isFollowed ? `Unfollow ${label}` : `Follow ${label}`}
                            aria-label={isFollowed ? `Unfollow ${label}` : `Follow ${label}`}
                            className={`px-2 py-1 rounded-md text-[10px] font-bold inline-flex items-center gap-0.5 transition cursor-pointer disabled:opacity-50 ${
                              isFollowed
                                ? 'bg-fw-surface-2 text-fw-success-text hover:bg-fw-surface-3'
                                : 'bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary'
                            }`}
                          >
                            {isFollowed ? (
                              <>
                                <Check className="w-3 h-3" />
                                <span>Following</span>
                              </>
                            ) : (
                              <>
                                <Plus className="w-3 h-3" />
                                <span>Follow</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
              {allTopFollowedSorted.length > 10 && (
                <div className="flex items-center justify-between gap-2 pt-0.5">
                  <span className="text-[11px] text-fw-muted">
                    Showing {topFollowed.length} of {allTopFollowedSorted.length.toLocaleString()}
                  </span>
                  <div className="flex items-center gap-1.5">
                    {topFollowedLimit > 10 && (
                      <button
                        type="button"
                        onClick={() => setTopFollowedLimit(10)}
                        className="px-2.5 py-1 rounded-md bg-fw-surface-1 hover:bg-fw-surface-2 text-[11px] font-semibold text-fw-text-secondary inline-flex items-center gap-1 cursor-pointer transition"
                      >
                        <ChevronUp className="w-3 h-3" />
                        <span>Collapse</span>
                      </button>
                    )}
                    {topFollowedLimit < Math.min(allTopFollowedSorted.length, 60) && (
                      <button
                        type="button"
                        onClick={() => setTopFollowedLimit((n) => Math.min(n + 20, 60))}
                        className="px-2.5 py-1 rounded-md bg-fw-surface-1 hover:bg-fw-surface-2 text-[11px] font-semibold text-fw-accent-text inline-flex items-center gap-1 cursor-pointer transition"
                      >
                        <ChevronDown className="w-3 h-3" />
                        <span>Expand (+20)</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          ) : (
            <p className="text-[11px] text-fw-muted">
              Refresh WoT to populate top followed 2-hop profiles.
            </p>
          )
        ) : topMuted.length > 0 ? (
          <div className="space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              {topMuted.map(([pk, cnt]) => {
                const cleanPk = pk.toLowerCase()
                const prof = profiles[pk]
                const label = formatShortName(pk, profiles)
                const isBlocked = allOwnMutedSet.has(cleanPk)
                const isSelf = cleanPk === ownerPubkey.toLowerCase()
                return (
                  <div
                    key={pk}
                    className="flex items-center justify-between gap-2 p-1.5 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 transition min-w-0"
                  >
                    <Link to={`/p/${pk}`} className="flex items-center gap-2 min-w-0 flex-1">
                      <Avatar src={prof?.picture} pubkey={pk} name={label} size="sm" />
                      <span className="truncate font-medium text-fw-text hover:underline">{label}</span>
                    </Link>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className="px-1.5 py-0.5 rounded-md bg-red-500/15 text-fw-error-text text-[10px] font-semibold tabular-nums"
                        title={`Muted by ${cnt} of your follows`}
                      >
                        {cnt}
                      </span>
                      {!isSelf && (
                        <button
                          type="button"
                          disabled={actionBusyPk === cleanPk}
                          onClick={async () => {
                            setActionBusyPk(cleanPk)
                            try {
                              if (isBlocked) {
                                await unblockPubkey(cleanPk, label)
                              } else {
                                await blockPubkey(cleanPk, label)
                              }
                            } finally {
                              setActionBusyPk(null)
                            }
                          }}
                          title={isBlocked ? `Unblock ${label}` : `Block & mute ${label}`}
                          aria-label={isBlocked ? `Unblock ${label}` : `Block ${label}`}
                          className={`px-2 py-1 rounded-md text-[10px] font-bold inline-flex items-center gap-0.5 transition cursor-pointer disabled:opacity-50 ${
                            isBlocked
                              ? 'bg-red-600/20 dark:bg-red-600/30 text-red-800 dark:text-red-200 hover:bg-red-600/30 dark:hover:bg-red-600/40'
                              : 'bg-red-500/15 text-fw-error-text hover:bg-red-500/25'
                          }`}
                        >
                          <Ban className="w-3 h-3" />
                          <span>{isBlocked ? 'Blocked' : 'Block'}</span>
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
            {allTopMutedSorted.length > 10 && (
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <span className="text-[11px] text-fw-muted">
                  Showing {topMuted.length} of {allTopMutedSorted.length.toLocaleString()}
                </span>
                <div className="flex items-center gap-1.5">
                  {topMutedLimit > 10 && (
                    <button
                      type="button"
                      onClick={() => setTopMutedLimit(10)}
                      className="px-2.5 py-1 rounded-md bg-fw-surface-1 hover:bg-fw-surface-2 text-[11px] font-semibold text-fw-text-secondary inline-flex items-center gap-1 cursor-pointer transition"
                    >
                      <ChevronUp className="w-3 h-3" />
                      <span>Collapse</span>
                    </button>
                  )}
                  {topMutedLimit < Math.min(allTopMutedSorted.length, 60) && (
                    <button
                      type="button"
                      onClick={() => setTopMutedLimit((n) => Math.min(n + 20, 60))}
                      className="px-2.5 py-1 rounded-md bg-fw-surface-1 hover:bg-fw-surface-2 text-[11px] font-semibold text-fw-accent-text inline-flex items-center gap-1 cursor-pointer transition"
                    >
                      <ChevronDown className="w-3 h-3" />
                      <span>Expand (+20)</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          <p className="text-[11px] text-fw-muted">
            No collective follow mutes cached yet — click Refresh WoT now to sample follow mute lists.
          </p>
        )}
      </div>
    </div>
  )
}
