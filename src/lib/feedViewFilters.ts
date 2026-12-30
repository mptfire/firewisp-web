import type { Event } from 'nostr-tools/pure'

// Pure client-side feed view helpers: full Kinds groups (Notes, Comments, Highlights, Wikis,
// Bookmarks, Articles, Media, Reposts, Polls), author filter, Group By Author and row previews.

export type FeedKindGroupKey =
  | 'notes'
  | 'comments'
  | 'highlights'
  | 'wikis'
  | 'bookmarks'
  | 'articles'
  | 'media'
  | 'reposts'
  | 'polls'

export type FeedKindGroupState = Record<FeedKindGroupKey, boolean>

// Default feed shows Fire Wisp's existing subscribed mix; extra content types opt in via Kinds.
export const DEFAULT_FEED_KIND_GROUPS: FeedKindGroupState = {
  notes: true,
  comments: false,
  highlights: false,
  wikis: false,
  bookmarks: false,
  articles: false,
  media: true,
  reposts: true,
  polls: true,
}

export const FEED_KIND_GROUPS_META: ReadonlyArray<{
  key: FeedKindGroupKey
  label: string
  kindsLabel: string
}> = [
  { key: 'notes', label: 'Notes', kindsLabel: 'kind 1' },
  { key: 'comments', label: 'Comments', kindsLabel: 'kind 1111' },
  { key: 'highlights', label: 'Highlights', kindsLabel: 'kind 9802' },
  { key: 'wikis', label: 'Wikis', kindsLabel: 'kind 30818' },
  { key: 'bookmarks', label: 'Bookmarks', kindsLabel: 'kind 39701' },
  { key: 'articles', label: 'Articles', kindsLabel: 'kind 30023' },
  { key: 'media', label: 'Media', kindsLabel: 'kind 20, 21, 22' },
  { key: 'reposts', label: 'Reposts', kindsLabel: 'kind 6' },
  { key: 'polls', label: 'Polls', kindsLabel: 'kind 1068, 6969' },
]

// Extra groups not in the base feed subscription — fetched on demand when enabled & applied.
const EXTRA_GROUP_KINDS: Partial<Record<FeedKindGroupKey, number[]>> = {
  comments: [1111],
  highlights: [9802],
  wikis: [30818],
  bookmarks: [39701],
  articles: [30023],
}

export function getExtraKindsToFetch(g: FeedKindGroupState): number[] {
  const out = new Set<number>()
  for (const [k, kinds] of Object.entries(EXTRA_GROUP_KINDS)) {
    if (g[k as FeedKindGroupKey]) {
      for (const kind of kinds!) out.add(kind)
    }
  }
  return [...out].sort((a, b) => a - b)
}

export function isDefaultFeedKindGroups(g: FeedKindGroupState): boolean {
  for (const key of Object.keys(DEFAULT_FEED_KIND_GROUPS) as FeedKindGroupKey[]) {
    if (g[key] !== DEFAULT_FEED_KIND_GROUPS[key]) return false
  }
  return true
}

export function matchesFeedKindGroups(
  item: { event: Event; repostedBy?: string },
  g: FeedKindGroupState,
): boolean {
  const kind = item.event.kind
  if (item.repostedBy != null || kind === 6 || kind === 16) return g.reposts
  if (kind === 1111) return g.comments
  if (kind === 9802) return g.highlights
  if (kind === 30818) return g.wikis
  if (kind === 39701) return g.bookmarks
  if (kind === 30023) return g.articles
  if (kind === 20 || kind === 21 || kind === 22) return g.media
  if (kind === 1068 || kind === 6969) return g.polls
  return g.notes
}

export function filterFeedItemsByKinds<T extends { event: Event; repostedBy?: string }>(
  items: readonly T[],
  g: FeedKindGroupState,
): T[] {
  return items.filter((it) => matchesFeedKindGroups(it, g))
}

/** Resolve the feed actor pubkey for an item (reposter for reposts, otherwise original author). */
export function getFeedItemActorPubkey(item: { event: Event; repostedBy?: string }): string {
  return (item.repostedBy || item.event.pubkey).toLowerCase()
}

export function filterFeedItemsByAuthor<T extends { event: Event; repostedBy?: string }>(
  items: readonly T[],
  query: string,
  profiles: Record<string, { display_name?: string; name?: string; nip05?: string } | undefined>,
): T[] {
  const q = query.trim().toLowerCase()
  if (!q) return items as T[]
  const matchesPubkey = (rawPk: string): boolean => {
    const pk = rawPk.toLowerCase()
    if (pk.startsWith(q)) return true
    const p = profiles[pk] || profiles[rawPk]
    if (!p) return false
    return Boolean(
      (p.display_name && p.display_name.toLowerCase().includes(q)) ||
        (p.name && p.name.toLowerCase().includes(q)) ||
        (p.nip05 && p.nip05.toLowerCase().includes(q)),
    )
  }
  return items.filter(
    (it) => matchesPubkey(getFeedItemActorPubkey(it)) || matchesPubkey(it.event.pubkey),
  )
}

/** Group feed items by feed actor pubkey (reposter if reposted, else author), preserving feed order. */
export function groupFeedItemsByAuthor<T extends { event: Event; repostedBy?: string }>(
  items: readonly T[],
): Array<{ pubkey: string; items: T[] }> {
  const order: string[] = []
  const map = new Map<string, T[]>()
  for (const item of items) {
    const pk = getFeedItemActorPubkey(item)
    let arr = map.get(pk)
    if (!arr) {
      arr = []
      map.set(pk, arr)
      order.push(pk)
    }
    arr.push(item)
  }
  return order.map((pubkey) => ({ pubkey, items: map.get(pubkey)! }))
}

/** Short uniform preview line (handles articles/wikis titles and bookmark URLs cleanly). */
export function getFeedItemPreview(ev: Event, maxLen = 160): string {
  const titleTag = ev.tags.find((t) => t[0] === 'title' && t[1])?.[1]?.trim()
  const rTagUrl = ev.tags.find((t) => t[0] === 'r' && t[1])?.[1]?.trim()
  const cleanContent = ev.content
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/nostr:[0-9a-z]+/gi, '')
    .replace(/[#*_\[\]]+/g, '')
    .replace(/\s+/g, ' ')
    .trim()
  const parts: string[] = []
  if (titleTag && !cleanContent.startsWith(titleTag)) parts.push(titleTag)
  if (cleanContent) parts.push(cleanContent)
  if (!cleanContent && rTagUrl) parts.push(rTagUrl.replace(/^https?:\/\//, '').slice(0, 60))
  const hasImage = ev.kind === 20 || ev.kind === 21 || ev.kind === 22 || ev.tags.some((t) => t[0] === 'imeta')
  if (parts.length === 0) parts.push(hasImage ? '«media»' : rTagUrl ? rTagUrl.replace(/^https?:\/\//, '').slice(0, 60) : '«post»')
  const joined = parts.join(' · ')
  return joined.length > maxLen ? `${joined.slice(0, maxLen - 1)}…` : joined
}
