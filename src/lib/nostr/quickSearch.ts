import * as nip19 from 'nostr-tools/nip19'
import { findMatchingProfiles, normalizeSearchText } from './profileSearch'

export interface QuickSearchEntityAction {
  kind: 'profile' | 'thread' | 'live' | 'hashtag' | 'nip05' | 'search'
  label: string
  sublabel: string
  to: string
}

export interface RankedQuickProfileHit {
  pubkey: string
  name?: string
  display_name?: string
  picture?: string
  nip05?: string
  tier: 'favorite' | 'follow' | 'wot' | 'cached'
  vouches: number
}

const SIMPLE_NIP05_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Resolves direct Nostr entity pastes, hashtags, and NIP-05 handles for Quick Search. */
export function resolveQuickSearchEntity(raw: string): QuickSearchEntityAction | null {
  const trimmed = raw.trim().replace(/^nostr:/i, '')
  if (!trimmed) return null
  const lower = trimmed.toLowerCase()

  if (lower.startsWith('npub1') || lower.startsWith('nprofile1')) {
    try {
      const dec = nip19.decode(trimmed)
      if (dec.type === 'npub' || dec.type === 'nprofile') {
        return {
          kind: 'profile',
          label: 'Open profile',
          sublabel: trimmed,
          to: `/p/${encodeURIComponent(trimmed)}`,
        }
      }
    } catch {
      return null
    }
  }

  if (lower.startsWith('note1') || lower.startsWith('nevent1')) {
    try {
      const dec = nip19.decode(trimmed)
      if (dec.type === 'note' || dec.type === 'nevent') {
        return {
          kind: 'thread',
          label: 'Open note / thread',
          sublabel: trimmed,
          to: `/e/${encodeURIComponent(trimmed)}`,
        }
      }
    } catch {
      return null
    }
  }

  if (lower.startsWith('naddr1')) {
    try {
      const dec = nip19.decode(trimmed)
      if (dec.type === 'naddr' && dec.data.kind === 30311) {
        return {
          kind: 'live',
          label: 'Open live stream',
          sublabel: trimmed,
          to: `/live/${encodeURIComponent(trimmed)}`,
        }
      }
      if (dec.type === 'naddr') {
        return {
          kind: 'search',
          label: 'Search Nostr address',
          sublabel: trimmed,
          to: `/search?q=${encodeURIComponent(trimmed)}`,
        }
      }
    } catch {
      return null
    }
  }

  if (trimmed.startsWith('#') && trimmed.length > 1) {
    return {
      kind: 'hashtag',
      label: `Search ${trimmed}`,
      sublabel: 'Hashtag feed',
      to: `/search?q=${encodeURIComponent(trimmed)}`,
    }
  }

  if (SIMPLE_NIP05_RE.test(trimmed)) {
    return {
      kind: 'nip05',
      label: `Resolve ${trimmed}`,
      sublabel: 'NIP-05 lookup on Search',
      to: `/search?q=${encodeURIComponent(trimmed)}`,
    }
  }

  return null
}

const TIER_RANK: Record<RankedQuickProfileHit['tier'], number> = {
  favorite: 0,
  follow: 1,
  wot: 2,
  cached: 3,
}

/**
 * Ranks locally cached profiles incrementally without network calls:
 * FireWisp Favorites -> Follows -> 2-Hop WoT (by vouch count) -> Cached.
 */
export interface QuickSearchProfileLike {
  name?: string
  display_name?: string
  picture?: string
  nip05?: string
}

export function rankQuickSearchProfiles(params: {
  query: string
  profiles: Readonly<Record<string, QuickSearchProfileLike>>
  favorites: readonly string[]
  follows: readonly string[]
  wotEntries: Readonly<Record<string, { vouches: number }>>
  mutedPubkeys?: ReadonlySet<string>
  limit?: number
}): RankedQuickProfileHit[] {
  const needle = normalizeSearchText(params.query.replace(/^@+/, ''))
  if (!needle) return []

  const favSet = new Set(params.favorites.map((p) => p.toLowerCase()))
  const followSet = new Set(params.follows.map((p) => p.toLowerCase()))
  const muted = params.mutedPubkeys
  const limit = params.limit ?? 8

  const byPk = new Map<string, QuickSearchProfileLike>()
  const baseHits = findMatchingProfiles(params.query, params.profiles, {
    follows: params.follows,
    limit: 120,
  })
  for (const hit of baseHits) {
    const pk = hit.pubkey.toLowerCase()
    if (!muted?.has(pk)) byPk.set(pk, params.profiles[pk] || hit)
  }

  // Also support partial `npub1...` or hex prefix filtering against known profiles.
  if (needle.startsWith('npub1') || /^[0-9a-f]{4,}$/i.test(needle)) {
    for (const [rawPk, prof] of Object.entries(params.profiles)) {
      const pk = rawPk.toLowerCase()
      if (byPk.has(pk) || muted?.has(pk)) continue
      if (pk.startsWith(needle)) {
        byPk.set(pk, prof)
        continue
      }
      if (needle.startsWith('npub1')) {
        try {
          if (nip19.npubEncode(pk).startsWith(needle)) {
            byPk.set(pk, prof)
          }
        } catch {
          // ignore malformed pubkey keys
        }
      }
    }
  }

  const ranked: RankedQuickProfileHit[] = []
  for (const [pk, prof] of byPk) {
    const vouches = params.wotEntries[pk]?.vouches ?? 0
    const tier: RankedQuickProfileHit['tier'] = favSet.has(pk)
      ? 'favorite'
      : followSet.has(pk)
        ? 'follow'
        : vouches > 0
          ? 'wot'
          : 'cached'
    ranked.push({
      pubkey: pk,
      name: prof?.name,
      display_name: prof?.display_name,
      picture: prof?.picture,
      nip05: prof?.nip05,
      tier,
      vouches,
    })
  }

  ranked.sort((a, b) => {
    const tierDiff = TIER_RANK[a.tier] - TIER_RANK[b.tier]
    if (tierDiff !== 0) return tierDiff
    if (a.tier === 'wot' && b.vouches !== a.vouches) {
      return b.vouches - a.vouches
    }
    const labelA = normalizeSearchText(a.display_name || a.name || a.nip05 || a.pubkey)
    const labelB = normalizeSearchText(b.display_name || b.name || b.nip05 || b.pubkey)
    const prefixA = labelA.startsWith(needle) ? 0 : 1
    const prefixB = labelB.startsWith(needle) ? 0 : 1
    if (prefixA !== prefixB) return prefixA - prefixB
    return labelA.localeCompare(labelB)
  })

  return ranked.slice(0, limit)
}
