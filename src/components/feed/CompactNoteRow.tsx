import { useState } from 'react'
import { ChevronDown, ChevronUp, Image as ImageIcon } from 'lucide-react'
import type { Event } from 'nostr-tools/pure'
import { formatRelativeTime } from '../../lib/format'
import { parseNoteContent } from '../../lib/nostr/content'
import { getFeedItemPreview } from '../../lib/feedViewFilters'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { Avatar } from '../Avatar'

interface CompactNoteRowProps {
  event: Event
  onOpen: () => void
}

/**
 * Uniform compact list row: same compact height for every post by default (2-line clamp,
 * no giant inline images), with an inline Extend button for full text + media thumbnails.
 */
export function CompactNoteRow({ event, onOpen }: CompactNoteRowProps) {
  const [expanded, setExpanded] = useState(false)
  const profiles = useNostrStore((s) => s.profiles)
  const prof = profiles[event.pubkey]
  const name = prof?.display_name || prof?.name || `${event.pubkey.slice(0, 7)}…`

  const mediaUrls = expanded
    ? parseNoteContent({ content: event.content, tags: event.tags }).media
        .filter((m) => m.kind === 'image')
        .map((m) => m.url)
        .slice(0, 4)
    : []
  const hasImages =
    event.kind === 20 ||
    event.tags.some((t) => t[0] === 'imeta') ||
    /\.(png|jpe?g|gif|webp)(\?|$)/i.test(event.content)

  return (
    <div className="fw-feed-item border-b border-fw-outline-variant/60 px-4 py-2.5 hover:bg-fw-surface-1/40 transition-colors">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onOpen}
          className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer group"
        >
          <Avatar src={prof?.picture} pubkey={event.pubkey} name={name} size="xs" disableHoverPreview />
          <span className="text-xs font-semibold text-fw-text group-hover:text-fw-accent-text truncate transition-colors">
            {name}
          </span>
          <span className="text-[11px] text-fw-muted tabular-nums shrink-0 ml-1">
            {formatRelativeTime(event.created_at, { underMinuteLabel: 'now', includeWeeks: false })}
          </span>
          {hasImages && !expanded && (
            <ImageIcon className="w-3 h-3 text-fw-muted shrink-0" aria-label="Contains image" />
          )}
        </button>
        <button
          type="button"
          data-testid="compact-extend-button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-fw-accent-text hover:underline shrink-0 cursor-pointer"
        >
          {expanded ? 'Collapse' : 'Extend'}
          {expanded ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
      </div>

      {expanded ? (
        <div className="mt-1.5 pl-6 space-y-2">
          {event.content && (
            <p className="text-xs text-fw-text whitespace-pre-wrap break-words leading-relaxed max-h-96 overflow-y-auto">
              {event.content}
            </p>
          )}
          {mediaUrls.length > 0 && (
            <div className="grid grid-cols-2 gap-1.5 max-w-md">
              {mediaUrls.map((url) => (
                <a key={url} href={url} target="_blank" rel="noopener noreferrer">
                  <img
                    src={url}
                    alt=""
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    className="rounded-lg max-h-40 w-full object-cover bg-fw-surface-2"
                  />
                </a>
              ))}
            </div>
          )}
          <button
            type="button"
            onClick={onOpen}
            className="text-[11px] font-semibold text-fw-accent-text hover:underline cursor-pointer"
          >
            Open thread & replies →
          </button>
        </div>
      ) : (
        <p
          onClick={onOpen}
          title="Open thread"
          className="mt-1 pl-6 min-h-[2.25rem] text-xs text-fw-text-secondary leading-snug line-clamp-2 break-words cursor-pointer hover:text-fw-text transition-colors"
        >
          {getFeedItemPreview(event, 220)}
        </p>
      )}
    </div>
  )
}
