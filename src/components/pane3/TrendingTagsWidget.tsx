import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useSettingsStore } from '../../lib/store/useSettingsStore'

const EMPTY_IDS: string[] = []

export function computeTopHashtags(
  eventsMap: Record<string, { tags: string[][] } | undefined>,
  postIds: readonly string[],
  mutedTags: readonly string[],
  limit = 7,
): Array<{ tag: string; notes: number }> {
  const muted = new Set(mutedTags.map((t) => t.toLowerCase()))
  const counts = new Map<string, number>()
  for (const id of postIds.slice(0, 150)) {
    const ev = eventsMap[id]
    if (!ev) continue
    const seenInNote = new Set<string>()
    for (const tagPair of ev.tags) {
      if (tagPair[0] !== 't' || !tagPair[1]) continue
      const tag = tagPair[1].trim().toLowerCase()
      if (!tag || tag.length > 32 || muted.has(tag) || seenInNote.has(tag)) continue
      seenInNote.add(tag)
    }
    for (const tag of seenInNote) {
      counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([tag, notes]) => ({ tag, notes }))
}

export function TrendingTagsWidget() {
  const postIds = useNostrStore((s) => s.sidebarFeedIds.trending ?? EMPTY_IDS)
  const events = useNostrStore((s) => s.events)
  const mutedHashtags = useSettingsStore((s) => s.mutedHashtags)
  const privateMutedHashtags = useSettingsStore((s) => s.privateMutedHashtags)

  const tags = useMemo(
    () =>
      computeTopHashtags(
        events,
        postIds,
        [...mutedHashtags, ...privateMutedHashtags],
        7,
      ),
    [events, postIds, mutedHashtags, privateMutedHashtags],
  )

  if (tags.length === 0) {
    return <p className="text-xs text-fw-muted py-1">No trending hashtags right now.</p>
  }

  return (
    <ul className="space-y-0.5">
      {tags.map(({ tag, notes }) => (
        <li key={tag}>
          <Link
            to={`/search?q=${encodeURIComponent('#' + tag)}`}
            className="flex items-center justify-between gap-2 rounded-md px-1.5 py-1 hover:bg-fw-surface-2/60 transition-colors"
          >
            <span className="truncate text-xs font-semibold text-fw-text">#{tag}</span>
            <span className="text-[11px] text-fw-muted tabular-nums shrink-0">
              {notes} {notes === 1 ? 'note' : 'notes'}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  )
}
