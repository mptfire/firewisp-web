import { memo, useEffect, useMemo } from 'react'
import { Heart, ShieldAlert, ShieldCheck } from 'lucide-react'
import { FAVORITES_LIST_DTAG } from '../lib/nostr/followSets'
import { evaluateWotStatus } from '../lib/nostr/wot'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useListsStore } from '../lib/store/useListsStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useWotStore } from '../lib/store/useWotStore'

interface WotBadgeProps {
  pubkey: string
  compact?: boolean
  showFollowing?: boolean
}

export const WotBadge = memo(function WotBadge({
  pubkey,
  compact = false,
  showFollowing = false,
}: WotBadgeProps) {
  const myPubkey = useAuthStore((s) => s.pubkey)
  const follows = useNostrStore((s) => s.follows)
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)

  const lists = useListsStore((s) => s.lists)
  const wotEntries = useWotStore((s) => s.entries)
  const hop3Entries = useWotStore((s) => s.hop3Entries)
  const muteCounts = useWotStore((s) => s.muteCounts)
  const nip85Scores = useWotStore((s) => s.nip85Scores)
  const fetchNip85Scores = useWotStore((s) => s.fetchNip85Scores)

  const wotMinVouches = useSettingsStore((s) => s.wotMinVouches)
  const wotCollectiveMuteDownrank = useSettingsStore((s) => s.wotCollectiveMuteDownrank)
  const wotCollectiveMuteThreshold = useSettingsStore((s) => s.wotCollectiveMuteThreshold)
  const nip85Enabled = useSettingsStore((s) => s.nip85Enabled)
  const nip85ProviderPubkey = useSettingsStore((s) => s.nip85ProviderPubkey)
  const nip85RelayUrl = useSettingsStore((s) => s.nip85RelayUrl)
  const nip85MinRank = useSettingsStore((s) => s.nip85MinRank)

  const cleanPk = pubkey.trim().toLowerCase()
  const followSet = useMemo(() => new Set(follows.map((p) => p.toLowerCase())), [follows])
  const favoritesSet = useMemo(
    () => new Set((lists[FAVORITES_LIST_DTAG]?.members ?? []).map((p) => p.toLowerCase())),
    [lists],
  )

  const status = useMemo(
    () =>
      evaluateWotStatus({
        targetPubkey: cleanPk,
        myPubkey,
        followsSet: followSet,
        favoritesSet,
        entries: wotEntries,
        hop3Entries,
        muteCounts,
        minVouches: wotMinVouches,
        nip85Scores: nip85Enabled ? nip85Scores : undefined,
        nip85MinRank,
        collectiveMuteDownrank: wotCollectiveMuteDownrank,
        collectiveMuteThreshold: wotCollectiveMuteThreshold,
      }),
    [
      cleanPk,
      myPubkey,
      followSet,
      favoritesSet,
      wotEntries,
      hop3Entries,
      muteCounts,
      wotMinVouches,
      nip85Enabled,
      nip85Scores,
      nip85MinRank,
      wotCollectiveMuteDownrank,
      wotCollectiveMuteThreshold,
    ],
  )

  // Lazy-fetch missing mutual voucher profiles and opt-in NIP-85 rank
  useEffect(() => {
    if (!myPubkey) return
    const missing = status.by.filter((pk) => !profiles[pk])
    if (missing.length > 0) void fetchProfiles(missing)
    if (nip85Enabled && nip85ProviderPubkey && nip85RelayUrl && status.nip85Rank === undefined) {
      fetchNip85Scores([cleanPk])
    }
  }, [
    myPubkey,
    cleanPk,
    status.by,
    status.nip85Rank,
    profiles,
    fetchProfiles,
    nip85Enabled,
    nip85ProviderPubkey,
    nip85RelayUrl,
    fetchNip85Scores,
  ])

  if (!myPubkey || status.hop === 0) return null

  if (status.hop === 1) {
    if (status.isFavorite) {
      if (!showFollowing && status.nip85Rank === undefined) return null
      return (
        <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-rose-500/15 border border-rose-500/35 text-rose-700 dark:text-rose-400 shrink-0">
          <Heart className="w-2.5 h-2.5 shrink-0 fill-current" />
          {showFollowing ? 'Favorite' : `WoT ${status.nip85Rank}`}
        </span>
      )
    }
    if (!showFollowing && status.nip85Rank === undefined) return null
    return (
      <span className="inline-flex items-center gap-1 text-[10px] font-medium px-1.5 py-0.5 rounded-md bg-emerald-500/12 border border-emerald-500/30 text-fw-success-text shrink-0">
        <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
        {showFollowing ? 'Following' : `WoT ${status.nip85Rank}`}
      </span>
    )
  }

  if (status.downrankedByMutes) {
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md border shrink-0 bg-red-500/10 border-red-500/30 text-fw-error-text ${
          compact ? 'text-[10px] px-1.5 py-0.5' : 'text-[11px] px-2 py-0.5'
        }`}
        title={`Muted by ${status.mutedByFollows} follows`}
      >
        <ShieldAlert className="w-2.5 h-2.5 shrink-0" />
        <span>Muted by {status.mutedByFollows}</span>
      </span>
    )
  }

  if (status.hop === 2 && status.vouches > 0) {
    const names = status.by
      .slice(0, compact ? 1 : 2)
      .map((pk) => profiles[pk]?.display_name || profiles[pk]?.name || `${pk.slice(0, 6)}…`)
    const rest = Math.max(0, status.vouches - names.length)
    const text =
      names.length > 0
        ? `Followed by ${names.join(', ')}${rest > 0 ? ` +${rest}` : ''}`
        : `Followed by ${status.vouches} ${status.vouches === 1 ? 'follow' : 'follows'}`
    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md border shrink-0 max-w-full truncate ${
          compact ? 'text-[10px] px-1.5 py-0.5' : 'text-[11px] px-2 py-0.5'
        } ${
          status.trusted
            ? 'bg-emerald-500/10 border-emerald-500/25 text-fw-success-text/90'
            : 'bg-fw-surface-2 border-fw-outline-variant text-fw-muted'
        }`}
        title={
          status.nip85Rank !== undefined
            ? `${text} · NIP-85 rank ${status.nip85Rank}`
            : text
        }
      >
        <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
        <span className="truncate">{text}</span>
        {status.nip85Rank !== undefined && (
          <span className="text-fw-zap-text font-semibold">· {status.nip85Rank}</span>
        )}
      </span>
    )
  }

  if (status.nip85Rank !== undefined && nip85Enabled) {
    const score = nip85Scores[cleanPk]
    const reporters = score?.reporters ?? 0
    const muters = score?.muters ?? 0
    const flagged = reporters >= 3 || muters >= 10
    const warnTip = [
      `NIP-85 WoT rank ${status.nip85Rank}`,
      score?.followers !== undefined ? `${score.followers.toLocaleString()} followers` : null,
      muters > 0 ? `${muters} muters` : null,
      reporters > 0 ? `${reporters} reporters` : null,
    ]
      .filter(Boolean)
      .join(' · ')

    if (flagged) {
      return (
        <span
          className={`inline-flex items-center gap-1 rounded-md shrink-0 bg-red-500/15 text-fw-error-text ${
            compact ? 'text-[10px] px-1.5 py-0.5' : 'text-[11px] px-2 py-0.5'
          }`}
          title={warnTip}
        >
          <ShieldAlert className="w-2.5 h-2.5 shrink-0" />
          <span>{reporters >= 3 ? `Reported (${reporters})` : `Muted (${muters})`}</span>
        </span>
      )
    }

    return (
      <span
        className={`inline-flex items-center gap-1 rounded-md shrink-0 ${
          compact ? 'text-[10px] px-1.5 py-0.5' : 'text-[11px] px-2 py-0.5'
        } ${
          status.trusted
            ? 'bg-emerald-500/10 text-fw-success-text'
            : 'bg-fw-surface-2 text-fw-muted'
        }`}
        title={warnTip}
      >
        <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
        WoT {status.nip85Rank}
      </span>
    )
  }

  return null
})
