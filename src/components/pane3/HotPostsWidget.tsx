import { useEffect, useMemo, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { Event } from 'nostr-tools/pure'
import { formatRelativeTime } from '../../lib/format'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useThreadPaneStore } from '../../lib/store/useThreadPaneStore'
import { Avatar } from '../Avatar'

const EMPTY_IDS: string[] = []

function plainPreview(raw: string): string {
  const clean = raw
    .replace(/https?:\/\/[^\s]+/gi, '')
    .replace(/nostr:[0-9a-z]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
  return clean || 'Shared media or link post'
}

export function HotPostsWidget() {
  const [sort, setSort] = useState<'hot' | 'latest'>('hot')
  const postIds = useNostrStore((s) => s.sidebarFeedIds.trending ?? EMPTY_IDS)
  const events = useNostrStore((s) => s.events)
  const profiles = useNostrStore((s) => s.profiles)
  const loadSidebarFeed = useNostrStore((s) => s.loadSidebarFeed)
  const isEventMuted = useNostrStore((s) => s.isEventMuted)
  const isEventDeleted = useNostrStore((s) => s.isEventDeleted)
  const openThreadInPane = useThreadPaneStore((s) => s.openThreadInPane)
  const navigate = useNavigate()
  const location = useLocation()
  const [nowSec] = useState(() => Math.floor(Date.now() / 1000))

  useEffect(() => {
    if ((useNostrStore.getState().sidebarFeedIds.trending?.length ?? 0) === 0) {
      void loadSidebarFeed('trending')
    }
  }, [loadSidebarFeed])

  const rows = useMemo(() => {
    const list: Event[] = []
    for (const id of postIds) {
      const ev = events[id]
      if (!ev || isEventMuted(ev) || isEventDeleted(ev)) continue
      list.push(ev)
      if (list.length >= 30) break
    }
    if (sort === 'latest') {
      list.sort((a, b) => b.created_at - a.created_at)
    }
    return list.slice(0, 5)
  }, [postIds, events, sort, isEventMuted, isEventDeleted])

  const openPost = (ev: Event) => {
    if (location.pathname === '/') {
      openThreadInPane(ev.id, { hintAuthors: [ev.pubkey] })
    } else {
      navigate(`/e/${ev.id}`)
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between -mt-0.5">
        <div
          role="group"
          aria-label="Hot posts order"
          className="inline-flex items-center bg-fw-surface-2/80 rounded-lg p-0.5"
        >
          {(['hot', 'latest'] as const).map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={sort === s}
              onClick={() => setSort(s)}
              className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition cursor-pointer ${
                sort === s ? 'bg-fw-primary/12 text-fw-accent-text' : 'text-fw-muted hover:text-fw-text'
              }`}
            >
              {s === 'hot' ? 'Hot' : 'Latest'}
            </button>
          ))}
        </div>
      </div>

      {rows.length === 0 ? (
        <p className="text-xs text-fw-muted py-2">Loading trending notes…</p>
      ) : (
        <div className="divide-y divide-fw-outline-variant/60">
          {rows.map((ev) => {
            const prof = profiles[ev.pubkey]
            const name = prof?.display_name || prof?.name || `${ev.pubkey.slice(0, 7)}…`
            return (
              <button
                key={ev.id}
                type="button"
                onClick={() => openPost(ev)}
                className="w-full text-left py-2 space-y-1 hover:bg-fw-surface-2/40 rounded-md px-1 -mx-1 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Avatar
                      src={prof?.picture}
                      pubkey={ev.pubkey}
                      name={name}
                      size="xs"
                      disableHoverPreview
                    />
                    <span className="truncate text-xs font-semibold text-fw-text">{name}</span>
                  </div>
                  <span className="text-[11px] text-fw-muted tabular-nums shrink-0">
                    {formatRelativeTime(ev.created_at, {
                      nowSec,
                      underMinuteLabel: 'now',
                      includeWeeks: false,
                    })}
                  </span>
                </div>
                <p className="pl-[26px] text-[11px] text-fw-text-secondary leading-snug line-clamp-2 break-words">
                  {plainPreview(ev.content)}
                </p>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
