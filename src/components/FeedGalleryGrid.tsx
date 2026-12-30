import { memo, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import type { Event } from 'nostr-tools/pure'
import { AlertTriangle, Eye, ImageIcon, Layers, Play } from 'lucide-react'
import { parseNoteContent, type MediaAttachment } from '../lib/nostr/content'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { Avatar } from './Avatar'
import { BlossomImage } from './BlossomImage'
import { MediaLightbox } from './MediaLightbox'

export interface FeedGalleryTile {
  key: string
  event: Event
  primary: MediaAttachment
  items: MediaAttachment[]
  mediaCount: number
  hasVideo: boolean
  contentWarning: string | null
}

/**
 * Extracts one visual gallery tile per post containing at least one image or video
 * (`kind: 20` NIP-68 pictures, `kind: 21/22` videos, or `kind: 1` media posts).
 */
export function extractFeedGalleryPosts(
  feedItems: readonly { event: Event; repostedBy?: string }[],
): FeedGalleryTile[] {
  const tiles: FeedGalleryTile[] = []
  for (const item of feedItems) {
    const parsed = parseNoteContent(item.event)
    const visualMedia = parsed.media.filter((m) => m.kind === 'image' || m.kind === 'video')
    if (visualMedia.length === 0) continue

    const cwTag = item.event.tags.find((t) => t[0] === 'content-warning')
    const contentWarning = cwTag ? cwTag[1]?.trim() || 'Content warning' : null

    tiles.push({
      key: `${item.event.id}-${item.repostedBy || 'orig'}`,
      event: item.event,
      primary: visualMedia[0],
      items: visualMedia,
      mediaCount: visualMedia.length,
      hasVideo: visualMedia.some((m) => m.kind === 'video'),
      contentWarning,
    })
  }
  return tiles
}

const GalleryPostTile = memo(function GalleryPostTile({
  tile,
  layout,
  priority,
  holdBackMedia,
  revealed,
  onReveal,
  onOpen,
}: {
  tile: FeedGalleryTile
  layout: 'grid' | 'masonry'
  priority: boolean
  holdBackMedia: boolean
  revealed: boolean
  onReveal: () => void
  onOpen: () => void
}) {
  const authorPk = tile.event.pubkey.toLowerCase()
  const profile = useNostrStore((s) => s.profiles[authorPk])
  const displayName = profile?.display_name || profile?.name || `${authorPk.slice(0, 8)}…`
  const blockedByCw = Boolean(tile.contentWarning && !revealed)
  const blockedByPrivacy = Boolean(holdBackMedia && !revealed)
  const thumbSrc = tile.primary.poster || (tile.primary.kind === 'image' ? tile.primary.url : undefined)
  const isMasonry = layout === 'masonry'
  const caption = isMasonry
    ? (tile.event.tags.find((t) => t[0] === 'title')?.[1] || tile.event.content || '')
        .replace(/https?:\/\/\S+/g, '')
        .trim()
        .slice(0, 90)
    : ''
  const masonryAspectStyle =
    isMasonry && tile.primary.width && tile.primary.height
      ? { aspectRatio: `${tile.primary.width} / ${tile.primary.height}` }
      : undefined

  return (
    <div
      className={
        isMasonry
          ? 'break-inside-avoid mb-2 rounded-xl overflow-hidden bg-fw-surface-1 border border-fw-outline-variant group'
          : 'aspect-square relative rounded-xl overflow-hidden bg-fw-surface-1 border border-fw-outline-variant group'
      }
    >
      <div
        className={isMasonry ? 'relative w-full overflow-hidden bg-fw-surface-0' : 'w-full h-full'}
        style={masonryAspectStyle}
      >
        {blockedByCw || blockedByPrivacy ? (
          <button
            type="button"
            onClick={onReveal}
            className={`w-full ${
              isMasonry && !masonryAspectStyle ? 'min-h-[150px]' : 'h-full'
            } flex flex-col items-center justify-center gap-2 p-3 text-center bg-fw-surface-1 hover:bg-fw-surface-2 transition cursor-pointer`}
          >
            {blockedByCw ? (
              <>
                <AlertTriangle className="w-5 h-5 text-fw-warning-text" />
                <span className="text-[11px] font-semibold text-fw-text line-clamp-2">
                  {tile.contentWarning}
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-fw-surface-2 border border-fw-outline-variant text-[10px] font-semibold text-fw-accent-text">
                  <Eye className="w-3 h-3" />
                  Show media
                </span>
              </>
            ) : (
              <>
                <ImageIcon className="w-5 h-5 text-fw-muted" />
                <span className="text-[11px] font-semibold text-fw-accent-text">
                  Tap to load {tile.primary.kind === 'video' ? 'video' : 'image'}
                </span>
              </>
            )}
          </button>
        ) : (
          <button
            type="button"
            onClick={onOpen}
            aria-label={`Open ${tile.primary.kind} by ${displayName}`}
            className="w-full h-full block cursor-zoom-in text-left"
          >
            {thumbSrc ? (
              <BlossomImage
                src={thumbSrc}
                sha256={
                  tile.primary.kind === 'image' && !tile.primary.poster
                    ? tile.primary.sha256
                    : undefined
                }
                authorPubkey={tile.event.pubkey}
                priority={priority}
                alt={tile.primary.alt || 'Feed gallery media'}
                className={
                  isMasonry
                    ? 'w-full h-auto object-cover group-hover:scale-[1.02] transition duration-200'
                    : 'w-full h-full object-cover group-hover:scale-[1.03] transition duration-200'
                }
              />
            ) : (
              <div
                className={`w-full ${
                  isMasonry ? 'min-h-[150px]' : 'h-full'
                } bg-neutral-900 flex flex-col items-center justify-center gap-1.5 text-fw-text-secondary`}
              >
                <Play className="w-7 h-7 text-fw-accent-text fill-current" />
                <span className="text-[11px] font-medium">Video</span>
              </div>
            )}
          </button>
        )}

        {/* Top-right video & multi-media indicators */}
        {(tile.mediaCount > 1 || tile.hasVideo) && (
          <div className="absolute top-1.5 right-1.5 flex items-center gap-1 pointer-events-none">
            {tile.mediaCount > 1 && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-black/75 text-white text-[10px] font-semibold tabular-nums">
                <Layers className="w-2.5 h-2.5" />
                {tile.mediaCount}
              </span>
            )}
            {tile.hasVideo && (
              <span
                className="inline-flex items-center justify-center w-5 h-5 rounded bg-black/75 text-white"
                aria-label="Video"
              >
                <Play className="w-2.5 h-2.5 fill-current" />
              </span>
            )}
          </div>
        )}

        {/* Grid mode bottom overlay author bar */}
        {!isMasonry && (
          <div className="absolute inset-x-0 bottom-0 px-2 py-1.5 bg-gradient-to-t from-black/80 via-black/45 to-transparent flex items-center gap-1.5 pointer-events-none group-hover:from-black/90 transition">
            <Link
              to={`/p/${tile.event.pubkey}`}
              onClick={(e) => e.stopPropagation()}
              className="pointer-events-auto flex items-center gap-1.5 min-w-0 hover:underline text-white"
            >
              <Avatar
                src={profile?.picture}
                pubkey={authorPk}
                name={displayName}
                size="sm"
                disableHoverPreview
              />
              <span className="text-[11px] font-medium text-white truncate drop-shadow">
                {displayName}
              </span>
            </Link>
          </div>
        )}
      </div>

      {/* Masonry mode card footer below media */}
      {isMasonry && (
        <div className="px-2.5 py-2 space-y-1 bg-fw-surface-1">
          <Link
            to={`/p/${tile.event.pubkey}`}
            onClick={(e) => e.stopPropagation()}
            className="flex items-center gap-1.5 min-w-0 hover:underline"
          >
            <Avatar
              src={profile?.picture}
              pubkey={authorPk}
              name={displayName}
              size="sm"
              disableHoverPreview
            />
            <span className="text-[11px] font-semibold text-fw-text truncate">{displayName}</span>
          </Link>
          {caption && (
            <p className="text-[11px] text-fw-text-secondary line-clamp-2 leading-snug break-words">
              {caption}
            </p>
          )}
        </div>
      )}
    </div>
  )
})

interface FeedGalleryGridProps {
  items: readonly { event: Event; repostedBy?: string }[]
  layout?: 'grid' | 'masonry'
  onSwitchToList: () => void
}

export function FeedGalleryGrid({
  items,
  layout = 'grid',
  onSwitchToList,
}: FeedGalleryGridProps) {
  const inlineMediaPlayback = useSettingsStore((s) => s.inlineMediaPlayback)
  const mobileDataSaving = useSettingsStore((s) => s.mobileDataSaving)
  const holdBackMedia = !inlineMediaPlayback || mobileDataSaving

  const [revealedKeys, setRevealedKeys] = useState<Record<string, boolean>>({})
  const [lightboxState, setLightboxState] = useState<{
    items: MediaAttachment[]
    index: number
    threadEventId: string
  } | null>(null)

  const tiles = useMemo(() => extractFeedGalleryPosts(items), [items])

  if (items.length > 0 && tiles.length === 0) {
    return (
      <div className="py-16 px-6 text-center space-y-3">
        <ImageIcon className="w-7 h-7 mx-auto text-fw-muted" />
        <p className="text-sm text-fw-text-secondary font-medium">
          No photos or videos in this feed slice yet.
        </p>
        <button
          type="button"
          onClick={onSwitchToList}
          className="px-4 py-1.5 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-xs font-medium text-fw-text cursor-pointer"
        >
          Switch to List view
        </button>
      </div>
    )
  }

  return (
    <>
      <div
        data-testid="feed-gallery-grid"
        className={
          layout === 'masonry'
            ? 'columns-2 sm:columns-3 lg:columns-4 gap-2 p-2'
            : 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-1.5 p-2'
        }
      >
        {tiles.map((tile, idx) => (
          <GalleryPostTile
            key={tile.key}
            tile={tile}
            layout={layout}
            priority={idx < 6}
            holdBackMedia={holdBackMedia}
            revealed={Boolean(revealedKeys[tile.key])}
            onReveal={() => setRevealedKeys((prev) => ({ ...prev, [tile.key]: true }))}
            onOpen={() =>
              setLightboxState({
                items: tile.items,
                index: 0,
                threadEventId: tile.event.id,
              })
            }
          />
        ))}
      </div>

      <MediaLightbox
        media={lightboxState ? lightboxState.items[lightboxState.index] : null}
        items={lightboxState?.items}
        initialIndex={lightboxState?.index}
        threadEventId={lightboxState?.threadEventId}
        onClose={() => setLightboxState(null)}
      />
    </>
  )
}
