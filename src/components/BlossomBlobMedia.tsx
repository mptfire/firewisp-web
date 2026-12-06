import { useEffect, useState } from 'react'
import { withVideoPreviewFragment, type MediaAttachment } from '../lib/nostr/content'

export type BlossomProbeKind = 'image' | 'video' | 'audio' | 'unknown'

type RenderMode =
  | 'probing'
  | 'img'
  | 'video'
  | 'audio'
  | 'fallback-img'
  | 'fallback-video'
  | 'link'

const MAX_PROBE_CACHE = 200
const probeCache = new Map<string, BlossomProbeKind>()

function setProbeCache(url: string, kind: BlossomProbeKind): void {
  if (probeCache.has(url)) probeCache.delete(url)
  probeCache.set(url, kind)
  if (probeCache.size > MAX_PROBE_CACHE) {
    const oldest = probeCache.keys().next().value
    if (oldest !== undefined) probeCache.delete(oldest)
  }
}

export function clearBlossomProbeCacheForTests(): void {
  probeCache.clear()
}

/**
 * Probes an extensionless Blossom blob URL via BUD-01 HTTP HEAD `Content-Type` so
 * videos, images, and audio render directly without triggering a blind image download first.
 */
export async function probeBlossomMediaKind(
  url: string,
  options?: { signal?: AbortSignal; fetchFn?: typeof fetch },
): Promise<BlossomProbeKind> {
  const cleanUrl = url.trim()
  if (!cleanUrl) return 'unknown'

  const cached = probeCache.get(cleanUrl)
  if (cached !== undefined) {
    probeCache.delete(cleanUrl)
    probeCache.set(cleanUrl, cached)
    return cached
  }

  const fetchImpl = options?.fetchFn ?? (typeof fetch === 'function' ? fetch : undefined)
  if (!fetchImpl) return 'unknown'

  let kind: BlossomProbeKind = 'unknown'
  try {
    const res = await fetchImpl(cleanUrl, {
      method: 'HEAD',
      mode: 'cors',
      referrerPolicy: 'no-referrer',
      signal: options?.signal,
    })
    if (options?.signal?.aborted) return 'unknown'
    if (res.ok) {
      const contentType = res.headers.get('content-type')?.toLowerCase().split(';')[0].trim() || ''
      if (contentType.startsWith('image/')) kind = 'image'
      else if (contentType.startsWith('video/')) kind = 'video'
      else if (contentType.startsWith('audio/')) kind = 'audio'
    }
  } catch {
    if (options?.signal?.aborted) return 'unknown'
    kind = 'unknown'
  }

  if (!options?.signal?.aborted) {
    setProbeCache(cleanUrl, kind)
  }
  return kind
}

function initialModeForUrl(url: string): RenderMode {
  const cached = probeCache.get(url.trim())
  if (cached === 'image') return 'img'
  if (cached === 'video') return 'video'
  if (cached === 'audio') return 'audio'
  if (cached === 'unknown') return 'fallback-img'
  return 'probing'
}

function modeFromProbe(kind: BlossomProbeKind): RenderMode {
  if (kind === 'image') return 'img'
  if (kind === 'video') return 'video'
  if (kind === 'audio') return 'audio'
  return 'fallback-img'
}

export interface BlossomBlobMediaProps {
  url: string
  display: string
  onOpenLightbox: (media: MediaAttachment) => void
  variant?: 'chat' | 'mini' | 'note'
}

/**
 * Renders an extensionless Blossom SHA-256 blob URL using BUD-01 HEAD `Content-Type`
 * probing, with graceful fallback (`<img>` -> `<video>` -> `<a>` link) if CORS blocks HEAD.
 */
export function BlossomBlobMedia({
  url,
  display,
  onOpenLightbox,
  variant = 'chat',
}: BlossomBlobMediaProps) {
  const [mode, setMode] = useState<RenderMode>(() => initialModeForUrl(url))

  useEffect(() => {
    const cached = probeCache.get(url.trim())
    if (cached !== undefined) {
      setMode(modeFromProbe(cached))
      return
    }
    setMode('probing')
    const ctrl = new AbortController()
    void probeBlossomMediaKind(url, { signal: ctrl.signal }).then((kind) => {
      if (!ctrl.signal.aborted) {
        setMode(modeFromProbe(kind))
      }
    })
    return () => ctrl.abort()
  }, [url])

  const maxHClass =
    variant === 'mini' ? 'max-h-24' : variant === 'note' ? 'max-h-[480px]' : 'max-h-44'
  const spacingClass = variant === 'mini' ? 'mt-1' : variant === 'note' ? 'my-2' : 'mt-1.5'
  const radiusClass =
    variant === 'mini'
      ? 'rounded-md border-fw-outline-variant'
      : variant === 'note'
        ? 'rounded-xl border-fw-outline-variant'
        : 'rounded-lg border-fw-outline-variant'
  const imgBgClass = variant === 'chat' ? 'bg-fw-surface-0' : 'bg-fw-surface-0'

  if (mode === 'probing' || mode === 'link') {
    return (
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        onClick={(e) => e.stopPropagation()}
        className="text-fw-accent-text hover:underline break-all"
      >
        {display}
      </a>
    )
  }

  if (mode === 'audio') {
    return (
      <audio
        src={url}
        controls
        preload="metadata"
        onClick={(e) => e.stopPropagation()}
        onError={() => setMode('link')}
        className={`relative z-[6] block ${spacingClass} w-full max-w-md`}
      />
    )
  }

  if (mode === 'video' || mode === 'fallback-video') {
    return (
      <video
        src={withVideoPreviewFragment(url)}
        controls
        playsInline
        preload="metadata"
        onClick={(e) => e.stopPropagation()}
        onError={() => setMode('link')}
        className={`relative z-[6] block ${spacingClass} ${maxHClass} ${
          variant === 'note' ? 'w-full' : 'max-w-full'
        } ${radiusClass} border bg-black`}
      />
    )
  }

  const nextOnImgError: RenderMode = mode === 'fallback-img' ? 'fallback-video' : 'link'

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onOpenLightbox({ url, kind: 'image', alt: variant === 'note' ? 'Note media' : 'Chat media' })
      }}
      className={`relative z-[6] block ${spacingClass} ${radiusClass} overflow-hidden border ${imgBgClass} hover:border-fw-primary/60 transition cursor-zoom-in`}
    >
      <img
        src={url}
        alt={variant === 'note' ? 'Note media' : 'Chat media'}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => setMode(nextOnImgError)}
        className={`${maxHClass} max-w-full object-contain`}
      />
    </button>
  )
}
