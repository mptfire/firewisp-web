import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { ExternalLink, Eye, FileWarning } from 'lucide-react'
import { extractNip30EmojiMap, mergeEmojiMaps } from '../../lib/emotes/nip30'
import { buildEmojiMapFromText } from '../../lib/nostr/customEmotes'
import {
  parseNoteContent,
  withVideoPreviewFragment,
  type MediaAttachment,
} from '../../lib/nostr/content'
import { sanitizePublicHttpsUrl } from '../../lib/sanitize'
import type { NostrProfile } from '../../lib/store/useNostrStore'
import { ChatQuotedNoteCard } from '../ChatQuotedNoteCard'
import { EmoteText } from '../emotes/EmoteText'

function getHostname(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return 'external host'
  }
}

interface ChatMessageContentProps {
  content: string
  tags?: string[][]
  profiles: Record<string, NostrProfile>
  autoLoadMedia: boolean
  allowRelayHints?: boolean
  revealedMediaUrls: ReadonlySet<string>
  onRevealMedia: (url: string) => void
  onOpenLightbox: (media: MediaAttachment) => void
  mediaGateLabel?: string
}

export function ChatMessageContent({
  content,
  tags = [],
  profiles,
  autoLoadMedia,
  allowRelayHints = true,
  revealedMediaUrls,
  onRevealMedia,
  onOpenLightbox,
  mediaGateLabel = 'external',
}: ChatMessageContentProps) {
  const [failedImageUrls, setFailedImageUrls] = useState<Record<string, true>>({})
  // NIP-30 event tags win over text-derived lookups (same precedence the
  // object spread intended) — but merged as real Maps, never via {...spread}.
  const emojiMap = useMemo(
    () => mergeEmojiMaps(buildEmojiMapFromText(content), extractNip30EmojiMap(tags)),
    [content, tags],
  )
  const parsed = useMemo(() => parseNoteContent({ content, tags }), [content, tags])
  const mediaUrlSet = useMemo(() => new Set(parsed.media.map((m) => m.url)), [parsed.media])

  const quoteSegments = useMemo(() => {
    const out: Array<{ bech32: string; eventId: string }> = []
    const seen = new Set<string>()
    for (const seg of parsed.segments) {
      if (seg.type !== 'quote' || !seg.eventId || seen.has(seg.eventId)) continue
      seen.add(seg.eventId)
      out.push({ bech32: seg.bech32, eventId: seg.eventId })
      if (out.length >= 3) break
    }
    return out
  }, [parsed.segments])

  const hasVisibleTextSegments = useMemo(
    () =>
      parsed.segments.some((seg) => {
        if (seg.type === 'quote') return false
        if (seg.type === 'text') return seg.text.trim().length > 0
        if (seg.type === 'link') {
          const pub = sanitizePublicHttpsUrl(seg.url)
          if (pub && mediaUrlSet.has(pub)) return false
        }
        return true
      }),
    [parsed.segments, mediaUrlSet],
  )

  return (
    <>
      {hasVisibleTextSegments && (
        <div className="whitespace-pre-wrap break-words leading-relaxed">
          {parsed.segments.map((seg, idx) => {
            if (seg.type === 'text') {
              return <EmoteText key={idx} text={seg.text} emojiMap={emojiMap} />
            }
            if (seg.type === 'link') {
              const pub = sanitizePublicHttpsUrl(seg.url)
              if (pub && mediaUrlSet.has(pub)) return null
              return (
                <a
                  key={idx}
                  href={seg.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-fw-accent-text hover:underline break-all"
                >
                  {seg.display}
                </a>
              )
            }
            if (seg.type === 'hashtag') {
              return (
                <Link
                  key={idx}
                  to={`/search?q=${encodeURIComponent('#' + seg.tag)}`}
                  className="text-fw-accent-text hover:underline"
                >
                  #{seg.tag}
                </Link>
              )
            }
            if (seg.type === 'mention') {
              const p = profiles[seg.pubkey]
              const label = p?.display_name || p?.name || `${seg.bech32.slice(0, 12)}…`
              return (
                <Link
                  key={idx}
                  to={`/p/${seg.pubkey}`}
                  className="text-fw-accent-text hover:underline font-medium"
                >
                  @{label}
                </Link>
              )
            }
            if (seg.type === 'quote' && seg.eventId) {
              return null
            }
            if (seg.type === 'live') {
              return (
                <Link
                  key={idx}
                  to={`/live/${seg.bech32}`}
                  className="text-fw-accent-text hover:underline"
                >
                  Watch stream
                </Link>
              )
            }
            return null
          })}
        </div>
      )}

      {parsed.media.length > 0 && (
        <div className="space-y-1.5">
          {parsed.media.map((m) => {
            const safeUrl = sanitizePublicHttpsUrl(m.url)
            if (!safeUrl) return null
            const isRevealed = autoLoadMedia || revealedMediaUrls.has(safeUrl)
            if (!isRevealed) {
              return (
                <button
                  key={safeUrl}
                  type="button"
                  onClick={() => onRevealMedia(safeUrl)}
                  className="w-full px-2.5 py-2 rounded-xl bg-fw-surface-0 hover:bg-fw-surface-2 border border-fw-outline-variant text-left flex items-center gap-2 text-xs text-fw-text-secondary hover:text-fw-text transition cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5 text-fw-success-text shrink-0" />
                  <span className="truncate">
                    Show {mediaGateLabel} {m.kind} ({getHostname(safeUrl)} — reveals IP)
                  </span>
                </button>
              )
            }
            if (m.kind === 'image') {
              if (failedImageUrls[safeUrl]) {
                return (
                  <a
                    key={safeUrl}
                    href={safeUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full px-2.5 py-2 rounded-xl bg-fw-surface-0 hover:bg-fw-surface-2 border border-fw-outline-variant flex items-center gap-2 text-xs text-fw-text-secondary hover:text-fw-text transition"
                  >
                    <FileWarning className="w-3.5 h-3.5 text-fw-warning-text shrink-0" />
                    <span className="truncate flex-1">
                      Media could not be previewed ({getHostname(safeUrl)} — encrypted or binary blob)
                    </span>
                    <ExternalLink className="w-3 h-3 text-fw-accent-text shrink-0" />
                  </a>
                )
              }
              return (
                <button
                  key={safeUrl}
                  type="button"
                  onClick={() => onOpenLightbox({ ...m, url: safeUrl })}
                  className="block rounded-xl overflow-hidden border border-fw-outline-variant bg-fw-surface-0 hover:border-fw-primary/60 transition cursor-pointer"
                >
                  <img
                    src={safeUrl}
                    alt={m.alt || 'Chat media'}
                    loading="lazy"
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedImageUrls((prev) => (prev[safeUrl] ? prev : { ...prev, [safeUrl]: true }))
                    }
                    className="max-h-56 max-w-full object-contain"
                  />
                </button>
              )
            }
            if (m.kind === 'video') {
              return (
                <video
                  key={safeUrl}
                  src={withVideoPreviewFragment(safeUrl)}
                  controls
                  playsInline
                  preload="metadata"
                  className="max-h-56 max-w-full rounded-xl border border-fw-outline-variant bg-black"
                />
              )
            }
            return (
              <audio key={safeUrl} src={safeUrl} controls preload="none" className="w-full h-8" />
            )
          })}
        </div>
      )}

      {parsed.youtube.length > 0 && (
        <div className="space-y-1">
          {parsed.youtube.map((yt) => (
            <a
              key={yt.videoId}
              href={yt.url}
              target="_blank"
              rel="noopener noreferrer"
              className="block text-xs text-fw-accent-text hover:underline break-all"
            >
              {yt.url}
            </a>
          ))}
        </div>
      )}

      {quoteSegments.length > 0 && (
        <div className="space-y-1.5">
          {quoteSegments.map((q) => (
            <ChatQuotedNoteCard
              key={q.eventId}
              eventId={q.eventId}
              bech32={q.bech32}
              allowAutoMedia={autoLoadMedia}
              allowRelayHints={allowRelayHints}
              revealedMediaUrls={revealedMediaUrls}
              onRevealMedia={onRevealMedia}
              onOpenLightbox={onOpenLightbox}
            />
          ))}
        </div>
      )}
    </>
  )
}
