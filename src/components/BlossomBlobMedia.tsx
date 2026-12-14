import { useEffect, useState } from 'react'
import { ExternalLink, Eye, ImageOff, Loader2, RotateCcw } from 'lucide-react'
import { formatBlossomHost } from '../lib/nostr/blossom'
import { resolveBlossomFailover } from '../lib/nostr/blossomFailover'
import { type MediaAttachment } from '../lib/nostr/content'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { FireWispVideoPlayer } from './FireWispVideoPlayer'

export type BlossomProbeKind = 'image' | 'video' | 'audio' | 'unknown'

type RenderMode =
  | 'probing'
  | 'img'
  | 'video'
  | 'audio'
  | 'fallback-img'
  | 'fallback-video'
  | 'link'

export const BLOSSOM_PROBE_TIMEOUT_MS = 2_500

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
  options?: { signal?: AbortSignal; fetchFn?: typeof fetch; timeoutMs?: number },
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

  const ctrl = new AbortController()
  const onParentAbort = () => ctrl.abort()
  if (options?.signal) {
    if (options.signal.aborted) return 'unknown'
    options.signal.addEventListener('abort', onParentAbort, { once: true })
  }
  const timer = setTimeout(() => ctrl.abort(), options?.timeoutMs ?? BLOSSOM_PROBE_TIMEOUT_MS)

  let kind: BlossomProbeKind = 'unknown'
  try {
    const res = await fetchImpl(cleanUrl, {
      method: 'HEAD',
      mode: 'cors',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: ctrl.signal,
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
  } finally {
    clearTimeout(timer)
    if (options?.signal) {
      options.signal.removeEventListener('abort', onParentAbort)
    }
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
  authorPubkey?: string
  notePath?: string
  allowAutoLoad?: boolean
}

/**
 * Renders an extensionless Blossom SHA-256 blob URL using BUD-01 HEAD `Content-Type`
 * probing, with SHA-256-verified BUD-03 server failover and graceful fallback (`<img>` -> `<video>` -> error card).
 */
export function BlossomBlobMedia({
  url,
  display,
  onOpenLightbox,
  variant = 'chat',
  authorPubkey,
  notePath,
  allowAutoLoad,
}: BlossomBlobMediaProps) {
  const inlineMediaPlayback = useSettingsStore((s) => s.inlineMediaPlayback)
  const mobileDataSaving = useSettingsStore((s) => s.mobileDataSaving)
  const canAutoLoad = allowAutoLoad ?? (inlineMediaPlayback && !mobileDataSaving)
  const [revealed, setRevealed] = useState(false)
  const [mode, setMode] = useState<RenderMode>(() => initialModeForUrl(url))
  const [resolvedUrl, setResolvedUrl] = useState(url)
  const [recoveredSourceUrl, setRecoveredSourceUrl] = useState<string | null>(null)
  const [recovering, setRecovering] = useState(false)
  const [failed, setFailed] = useState(false)
  const [objectUrl, setObjectUrl] = useState<string | null>(null)

  useEffect(() => {
    setRevealed(false)
    setResolvedUrl(url)
    setRecoveredSourceUrl(null)
    setRecovering(false)
    setFailed(false)
    setObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev)
      return null
    })
  }, [url])

  useEffect(() => {
    if (!canAutoLoad && !revealed) {
      return
    }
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
  }, [url, canAutoLoad, revealed])

  useEffect(() => {
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [objectUrl])

  const attemptFailover = async (nextModeOnGiveUp: RenderMode) => {
    if (recovering || objectUrl) {
      if (nextModeOnGiveUp === 'link') setFailed(true)
      else setMode(nextModeOnGiveUp)
      return
    }
    setRecovering(true)
    const settings = useSettingsStore.getState()
    const readRelays = [
      ...new Set([...settings.getReadRelays(), ...useNostrStore.getState().userReadRelays]),
    ]
    const recovered = await resolveBlossomFailover({
      failedUrl: url,
      authorPubkey,
      userServers: settings.blossomServers,
      readRelays,
      strictRelayOnly: settings.strictRelayOnly,
    })
    setRecovering(false)
    if (recovered) {
      const nextObjUrl = URL.createObjectURL(recovered.blob)
      setObjectUrl(nextObjUrl)
      setResolvedUrl(nextObjUrl)
      setRecoveredSourceUrl(recovered.url)
      if (recovered.blob.type.startsWith('video/')) setMode('video')
      else if (recovered.blob.type.startsWith('audio/')) setMode('audio')
      else setMode('img')
      return
    }
    if (nextModeOnGiveUp === 'link') {
      setFailed(true)
    } else {
      setMode(nextModeOnGiveUp)
    }
  }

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

  if (!canAutoLoad && !revealed) {
    const host = formatBlossomHost(url) || 'media host'
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative z-[6] ${spacingClass} px-2.5 py-2 ${radiusClass} border border-fw-outline-variant bg-fw-surface-1 flex items-center justify-between gap-2 text-xs`}
      >
        <button
          type="button"
          onClick={() => setRevealed(true)}
          title={`Load media from ${host} (reveals IP)`}
          aria-label={`Load media from ${host}`}
          className="inline-flex items-center gap-1.5 text-fw-text-secondary hover:text-fw-text transition cursor-pointer min-w-0"
        >
          <Eye className="w-3.5 h-3.5 text-fw-success-text shrink-0" />
          <span className="truncate">Load media ({host} — reveals IP)</span>
        </button>
        <a
          href={url}
          target="_blank"
          rel="noopener noreferrer"
          className="text-fw-accent-text hover:underline shrink-0 text-[11px] inline-flex items-center gap-1"
        >
          <ExternalLink className="w-3 h-3" />
          Open
        </a>
      </div>
    )
  }

  if (recovering) {
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative z-[6] ${spacingClass} px-3 py-4 ${radiusClass} border border-fw-outline-variant bg-fw-surface-1 flex items-center gap-2 text-xs text-fw-muted`}
      >
        <Loader2 className="w-4 h-4 animate-spin text-fw-accent-text" />
        <span>Trying mirror Blossom servers…</span>
      </div>
    )
  }

  if (failed) {
    const host = formatBlossomHost(url) || 'media host'
    return (
      <div
        onClick={(e) => e.stopPropagation()}
        className={`relative z-[6] ${spacingClass} p-3 ${radiusClass} border border-fw-outline-variant bg-fw-surface-1 flex items-center justify-between gap-2 text-xs text-fw-muted flex-wrap`}
      >
        <span className="inline-flex items-center gap-1.5 text-fw-text-secondary">
          <ImageOff className="w-4 h-4 text-fw-muted shrink-0" />
          <span>
            <span className="font-mono">{host}</span> doesn&apos;t have this file anymore
          </span>
        </span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setFailed(false)
              setResolvedUrl(url)
              setMode('img')
            }}
            className="px-2 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-fw-text flex items-center gap-1 cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            Retry
          </button>
          <a
            href={url}
            target="_blank"
            rel="noopener noreferrer"
            className="px-2 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-fw-accent-text flex items-center gap-1"
          >
            <ExternalLink className="w-3 h-3" />
            Open
          </a>
        </div>
      </div>
    )
  }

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
        src={resolvedUrl}
        controls
        preload="metadata"
        onClick={(e) => e.stopPropagation()}
        onError={() => void attemptFailover('link')}
        className={`relative z-[6] block ${spacingClass} w-full max-w-md`}
      />
    )
  }

  if (mode === 'video' || mode === 'fallback-video') {
    return (
      <div
        className={`relative z-[6] ${spacingClass} ${
          variant === 'note' ? 'w-full' : 'max-w-full'
        } ${radiusClass} overflow-hidden border bg-black`}
      >
        <FireWispVideoPlayer
          src={resolvedUrl}
          sourceLabel={variant === 'note' ? 'Blossom video' : 'Chat video'}
          notePath={notePath}
          compact={variant !== 'note'}
          disablePopOut={variant === 'mini' || Boolean(objectUrl)}
          onMediaError={() => void attemptFailover('link')}
          videoClassName={`${maxHClass} w-full object-contain bg-black`}
        />
      </div>
    )
  }

  const nextOnImgError: RenderMode = mode === 'fallback-img' ? 'fallback-video' : 'link'

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onOpenLightbox({
          url: resolvedUrl,
          sourceUrl: recoveredSourceUrl ?? url,
          kind: 'image',
          alt: variant === 'note' ? 'Note media' : 'Chat media',
        })
      }}
      className={`relative z-[6] block ${spacingClass} ${radiusClass} overflow-hidden border ${imgBgClass} hover:border-fw-primary/60 transition cursor-zoom-in`}
    >
      <img
        src={resolvedUrl}
        alt={variant === 'note' ? 'Note media' : 'Chat media'}
        loading="lazy"
        decoding="async"
        referrerPolicy="no-referrer"
        onError={() => void attemptFailover(nextOnImgError)}
        className={`${maxHClass} max-w-full object-contain`}
      />
    </button>
  )
}
