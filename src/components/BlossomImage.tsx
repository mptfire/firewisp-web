import { useEffect, useRef, useState, type CSSProperties, type MouseEvent } from 'react'
import { ExternalLink, ImageOff, Loader2, RotateCcw } from 'lucide-react'
import { formatBlossomHost } from '../lib/nostr/blossom'
import { resolveBlossomFailover } from '../lib/nostr/blossomFailover'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'

export interface BlossomImageProps {
  src: string
  alt: string
  sha256?: string
  authorPubkey?: string
  priority?: boolean
  width?: number
  height?: number
  style?: CSSProperties
  className?: string
  onClick?: (e: MouseEvent<HTMLImageElement>) => void
}

/**
 * Renders an image with shimmer placeholder, automatic SHA-256-verified BUD-03
 * Blossom server failover when the primary host fails, and an honest host-attributed failure card.
 */
export function BlossomImage({
  src,
  alt,
  sha256,
  authorPubkey,
  priority = false,
  width,
  height,
  style,
  className,
  onClick,
}: BlossomImageProps) {
  const [attempt, setAttempt] = useState(0)
  const [resolvedSrc, setResolvedSrc] = useState(src)
  const [fallbackHost, setFallbackHost] = useState<string | null>(null)
  const [status, setStatus] = useState<'loading' | 'loaded' | 'recovering' | 'failed'>('loading')
  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)

  useEffect(() => {
    setResolvedSrc(src)
    setFallbackHost(null)
    setStatus('loading')
    setObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return null
    })
  }, [src])

  useEffect(() => {
    const el = imgRef.current
    if (el && el.complete && el.naturalWidth > 0) {
      setStatus('loaded')
    }
  }, [resolvedSrc])

  useEffect(() => {
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [objectUrl])

  const handlePrimaryError = async () => {
    if (status === 'recovering' || status === 'failed') return
    if (fallbackHost) {
      setStatus('failed')
      return
    }
    setStatus('recovering')
    const settings = useSettingsStore.getState()
    const readRelays = [
      ...new Set([...settings.getReadRelays(), ...useNostrStore.getState().userReadRelays]),
    ]
    const recovered = await resolveBlossomFailover({
      failedUrl: src,
      sha256,
      authorPubkey,
      userServers: settings.blossomServers,
      readRelays,
      strictRelayOnly: settings.strictRelayOnly,
    })
    if (recovered) {
      const nextUrl = URL.createObjectURL(recovered.blob)
      setObjectUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev)
        return nextUrl
      })
      setResolvedSrc(nextUrl)
      setFallbackHost(recovered.host)
      setStatus('loading')
    } else {
      setStatus('failed')
    }
  }

  const retry = () => {
    setFallbackHost(null)
    setObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return null
    })
    const sep = src.includes('?') ? '&' : '?'
    setResolvedSrc(`${src}${sep}_fw_retry=${attempt + 1}`)
    setAttempt((a) => a + 1)
    setStatus('loading')
  }

  const host = formatBlossomHost(src) || 'media host'
  const isJxl = /\.jxl(?:[?#].*)?$/i.test(src)

  if (status === 'recovering') {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full py-6 px-4 flex items-center justify-center gap-2 text-xs text-fw-muted bg-fw-surface-1"
      >
        <Loader2 className="w-4 h-4 animate-spin text-fw-accent-text" />
        <span>Trying mirror Blossom servers…</span>
      </div>
    )
  }

  if (status === 'failed') {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full p-4 flex flex-col items-center justify-center gap-2 text-center bg-fw-surface-1 text-xs text-fw-muted"
      >
        <ImageOff className="w-5 h-5 text-fw-muted" />
        <p className="text-fw-text-secondary">
          {isJxl ? (
            <>
              JPEG XL (<span className="font-mono">.jxl</span>) unavailable on{' '}
              <span className="font-mono">{host}</span> or unsupported by this browser
            </>
          ) : (
            <>
              <span className="font-mono">{host}</span> doesn&apos;t have this image anymore
            </>
          )}
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={retry}
            className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-fw-text flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Retry
          </button>
          <a
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-fw-accent-text flex items-center gap-1"
          >
            <ExternalLink className="w-3 h-3" />
            Open link
          </a>
        </div>
      </div>
    )
  }

  return (
    <div
      className="relative inline-flex items-center justify-center w-full h-full max-w-full"
      style={style}
    >
      {status === 'loading' && (
        <div
          aria-hidden="true"
          className="absolute inset-0 animate-pulse bg-fw-surface-2/60 pointer-events-none"
        />
      )}
      <img
        ref={imgRef}
        src={resolvedSrc}
        alt={alt}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : undefined}
        decoding="async"
        width={width}
        height={height}
        style={style}
        title={fallbackHost ? `Verified SHA-256 mirror from ${fallbackHost}` : undefined}
        referrerPolicy="no-referrer"
        onLoad={() => setStatus('loaded')}
        onClick={onClick}
        onError={() => void handlePrimaryError()}
        className={`${className || ''} transition-opacity duration-150 ${
          status === 'loaded' ? 'opacity-100' : 'opacity-0'
        }`}
      />
    </div>
  )
}
