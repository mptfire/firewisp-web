import { useEffect, useState } from 'react'
import { Download, Eye, FileText, Loader2, Lock, RotateCw } from 'lucide-react'
import type { MediaAttachment } from '../../lib/nostr/content'
import type { Nip17EncryptedFileMeta } from '../../lib/nostr/nip17'
import {
  classifySafeEncryptedPreview,
  fetchAndDecryptNip17File,
  formatFileSize,
} from '../../lib/nostr/nip17File'
import { sanitizePublicHttpsUrl } from '../../lib/sanitize'

function getHostname(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return 'external host'
  }
}

interface EncryptedChatFileCardProps {
  file: Nip17EncryptedFileMeta
  autoLoadMedia: boolean
  revealedMediaUrls: ReadonlySet<string>
  onRevealMedia: (url: string) => void
  onOpenLightbox: (media: MediaAttachment) => void
}

export function EncryptedChatFileCard({
  file,
  autoLoadMedia,
  revealedMediaUrls,
  onRevealMedia,
  onOpenLightbox,
}: EncryptedChatFileCardProps) {
  const safeUrl = sanitizePublicHttpsUrl(file.url)
  const previewKind = classifySafeEncryptedPreview(file.mimeType)
  const isRevealed = Boolean(
    safeUrl && (revealedMediaUrls.has(safeUrl) || (autoLoadMedia && previewKind !== 'file')),
  )

  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [retryNonce, setRetryNonce] = useState(0)

  useEffect(() => {
    if (!safeUrl || !isRevealed) {
      setObjectUrl(null)
      setLoading(false)
      setError(null)
      return
    }

    let cancelled = false
    let createdUrl: string | null = null
    setLoading(true)
    setError(null)

    void fetchAndDecryptNip17File(file)
      .then(({ blob }) => {
        if (cancelled) return
        createdUrl = URL.createObjectURL(blob)
        setObjectUrl(createdUrl)
        setLoading(false)
      })
      .catch((err) => {
        if (cancelled) return
        setError(err instanceof Error ? err.message : 'Failed to decrypt attachment')
        setLoading(false)
      })

    return () => {
      cancelled = true
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl)
      }
    }
  }, [file, safeUrl, isRevealed, retryNonce])

  if (!safeUrl) return null

  const sizeLabel = formatFileSize(file.size)
  const host = getHostname(safeUrl)
  const displayName = file.fileName || `Encrypted ${previewKind}`

  if (!isRevealed) {
    return (
      <button
        type="button"
        onClick={() => onRevealMedia(safeUrl)}
        className="w-full px-3 py-2 rounded-xl bg-fw-surface-0 hover:bg-fw-surface-2 border border-fw-outline-variant text-left flex items-center gap-2 text-xs text-fw-text-secondary hover:text-fw-text transition cursor-pointer"
      >
        <Lock className="w-3.5 h-3.5 text-fw-success-text shrink-0" />
        <Eye className="w-3.5 h-3.5 text-fw-muted shrink-0" />
        <span className="truncate">
          Encrypted {previewKind}
          {sizeLabel ? ` · ${sizeLabel}` : ''} · {host} — click to decrypt (reveals IP)
        </span>
      </button>
    )
  }

  if (loading) {
    return (
      <div className="px-3 py-2.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant flex items-center gap-2 text-xs text-fw-muted">
        <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-success-text shrink-0" />
        <span>Decrypting E2E {previewKind}…</span>
      </div>
    )
  }

  if (error || !objectUrl) {
    return (
      <div className="px-3 py-2 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-fw-error-text flex items-center justify-between gap-2">
        <span className="truncate">{error || 'Unable to decrypt attachment'}</span>
        <button
          type="button"
          onClick={() => setRetryNonce((n) => n + 1)}
          className="px-2 py-1 rounded-lg bg-fw-surface-1 hover:bg-fw-surface-2 border border-fw-outline-variant text-fw-text inline-flex items-center gap-1 shrink-0 cursor-pointer"
        >
          <RotateCw className="w-3 h-3" />
          <span>Retry</span>
        </button>
      </div>
    )
  }

  const downloadName = file.fileName || 'encrypted-file'

  if (previewKind === 'image') {
    return (
      <div className="space-y-1">
        <div className="relative inline-block">
          <button
            type="button"
            onClick={() =>
              onOpenLightbox({
                kind: 'image',
                url: objectUrl,
                alt: file.fileName || 'Encrypted image',
                size: file.size,
              })
            }
            className="block rounded-xl overflow-hidden border border-fw-outline-variant bg-fw-surface-0 hover:border-fw-primary/60 transition cursor-pointer"
          >
            <img
              src={objectUrl}
              alt={file.fileName || 'Encrypted image'}
              className="max-h-56 max-w-full object-contain"
            />
          </button>
          <span
            title="AES-GCM end-to-end encrypted file (SHA-256 verified)"
            className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/70 border border-emerald-500/40 text-[10px] font-semibold text-emerald-300 inline-flex items-center gap-1 pointer-events-none"
          >
            <Lock className="w-2.5 h-2.5" />
            E2E
          </span>
        </div>
        <div className="flex items-center gap-2 text-[10px] text-fw-muted">
          <span className="truncate">{displayName}</span>
          {sizeLabel && <span>· {sizeLabel}</span>}
          <a
            href={objectUrl}
            download={downloadName}
            className="inline-flex items-center gap-0.5 text-fw-accent-text hover:underline shrink-0"
          >
            <Download className="w-3 h-3" />
            <span>Save</span>
          </a>
        </div>
      </div>
    )
  }

  if (previewKind === 'video') {
    return (
      <div className="space-y-1">
        <div className="relative">
          <video
            src={objectUrl}
            controls
            playsInline
            preload="metadata"
            className="max-h-56 max-w-full rounded-xl border border-fw-outline-variant bg-black"
          />
          <span
            title="AES-GCM end-to-end encrypted video"
            className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md bg-black/70 border border-emerald-500/40 text-[10px] font-semibold text-emerald-300 inline-flex items-center gap-1 pointer-events-none"
          >
            <Lock className="w-2.5 h-2.5" />
            E2E
          </span>
        </div>
        <div className="flex items-center gap-2 text-[10px] text-fw-muted">
          <span className="truncate">{displayName}</span>
          {sizeLabel && <span>· {sizeLabel}</span>}
          <a
            href={objectUrl}
            download={downloadName}
            className="inline-flex items-center gap-0.5 text-fw-accent-text hover:underline shrink-0"
          >
            <Download className="w-3 h-3" />
            <span>Save</span>
          </a>
        </div>
      </div>
    )
  }

  if (previewKind === 'audio') {
    return (
      <div className="space-y-1">
        <audio src={objectUrl} controls preload="metadata" className="w-full h-8" />
        <div className="flex items-center gap-2 text-[10px] text-fw-muted">
          <span className="inline-flex items-center gap-0.5 text-fw-success-text font-medium">
            <Lock className="w-2.5 h-2.5" />
            E2E
          </span>
          <span className="truncate">{displayName}</span>
          {sizeLabel && <span>· {sizeLabel}</span>}
          <a
            href={objectUrl}
            download={downloadName}
            className="inline-flex items-center gap-0.5 text-fw-accent-text hover:underline shrink-0"
          >
            <Download className="w-3 h-3" />
            <span>Save</span>
          </a>
        </div>
      </div>
    )
  }

  return (
    <a
      href={objectUrl}
      download={downloadName}
      className="px-3 py-2 rounded-xl bg-fw-surface-0 hover:bg-fw-surface-2 border border-fw-outline-variant flex items-center gap-2.5 text-xs transition"
    >
      <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0 text-fw-success-text">
        <FileText className="w-4 h-4" />
      </div>
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-fw-text truncate">{downloadName}</div>
        <div className="text-[10px] text-fw-muted flex items-center gap-1.5 truncate">
          <Lock className="w-2.5 h-2.5 text-fw-success-text shrink-0" />
          <span>SHA-256 &amp; AES-GCM verified</span>
          <span>· {file.mimeType}</span>
          {sizeLabel && <span>· {sizeLabel}</span>}
        </div>
      </div>
      <Download className="w-4 h-4 text-fw-accent-text shrink-0" />
    </a>
  )
}
