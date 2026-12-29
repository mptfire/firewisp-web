import { useEffect, useState } from 'react'
import { openEmoteContextMenu } from './emotes/EmoteContextMenu'

interface ReactionEmoteProps {
  src: string
  alt: string
  fallback: string
  shortcode?: string
  className?: string
}

function deriveShortcode(explicit: string | undefined, fallback: string, alt: string, src: string): string | null {
  for (const candidate of [explicit, fallback, alt]) {
    if (!candidate) continue
    const trimmed = candidate.trim()
    const match = /^:([a-zA-Z0-9_-]{1,64}):$/.exec(trimmed)
    if (match) return match[1]
    if (explicit && /^[a-zA-Z0-9_-]{1,64}$/.test(trimmed)) return trimmed
  }
  const fileMatch = /\/([a-zA-Z0-9_-]{1,64})\.(?:webp|png|gif|svg)(?:[?#].*)?$/i.exec(src)
  if (fileMatch) return fileMatch[1].toLowerCase()
  return null
}

/**
 * Renders a NIP-30 custom emoji image with zero-referrer privacy, right-click save to My Emotes,
 * and graceful text fallback on error.
 */
export function ReactionEmote({
  src,
  alt,
  fallback,
  shortcode,
  className = 'w-4 h-4 object-contain shrink-0',
}: ReactionEmoteProps) {
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    setFailed(false)
  }, [src])

  if (failed) {
    return <span>{fallback}</span>
  }

  const resolvedCode = deriveShortcode(shortcode, fallback, alt, src)

  return (
    <img
      src={src}
      alt={alt}
      title={resolvedCode ? `:${resolvedCode}: (right-click to save)` : alt}
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      onContextMenu={
        resolvedCode
          ? (e) => {
              e.preventDefault()
              e.stopPropagation()
              openEmoteContextMenu({ x: e.clientX, y: e.clientY, shortcode: resolvedCode, url: src })
            }
          : undefined
      }
      className={className}
    />
  )
}
