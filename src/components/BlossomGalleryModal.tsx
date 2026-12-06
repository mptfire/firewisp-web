import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  Cloud,
  Copy,
  FileText,
  Film,
  Loader2,
  Music,
  RefreshCw,
  X,
} from 'lucide-react'
import { formatByteSize } from '../lib/format'
import {
  buildCandidateServers,
  formatBlossomHost,
  listBlossomBlobs,
  type BlossomBlobItem,
} from '../lib/nostr/blossom'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'

interface BlossomGalleryModalProps {
  isOpen: boolean
  onClose: () => void
  onInsertBlob?: (blob: BlossomBlobItem) => void
}

function BlobTilePreview({ blob }: { blob: BlossomBlobItem }) {
  const [imgFailed, setImgFailed] = useState(false)
  const mime = blob.mimeType

  if (mime.startsWith('video/')) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-1 bg-fw-surface-1 text-fw-accent-text p-2">
        <Film className="w-6 h-6" />
        <span className="text-[10px] font-semibold uppercase tracking-wide">Video</span>
      </div>
    )
  }
  if (mime.startsWith('audio/')) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-1 bg-fw-surface-1 text-fw-accent-text p-2">
        <Music className="w-6 h-6" />
        <span className="text-[10px] font-semibold uppercase tracking-wide">Audio</span>
      </div>
    )
  }
  if (!imgFailed && (!mime || mime.startsWith('image/'))) {
    return (
      <img
        src={blob.url}
        alt={blob.sha256 ? blob.sha256.slice(0, 8) : 'Blossom blob'}
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="w-full h-full object-cover"
      />
    )
  }
  return (
    <div className="w-full h-full flex flex-col items-center justify-center gap-1 bg-fw-surface-1 text-fw-muted p-2 text-center">
      <FileText className="w-5 h-5" />
      <span className="text-[10px] font-mono truncate max-w-full">
        {mime || blob.sha256.slice(0, 8) || 'blob'}
      </span>
    </div>
  )
}

/** Modal browser for a signed-in user's uploaded BUD-02 Blossom Cloud blobs across configured servers. */
export function BlossomGalleryModal({
  isOpen,
  onClose,
  onInsertBlob,
}: BlossomGalleryModalProps) {
  const blossomServers = useSettingsStore((s) => s.blossomServers)
  const pubkey = useAuthStore((s) => s.pubkey)
  const signer = useAuthStore((s) => s.signer)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)

  const servers = useMemo(() => buildCandidateServers(blossomServers), [blossomServers])
  const [selectedServer, setSelectedServer] = useState('')
  const [refreshNonce, setRefreshNonce] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [blobs, setBlobs] = useState<BlossomBlobItem[]>([])
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null)

  useEffect(() => {
    if (servers.length === 0) {
      setSelectedServer('')
      return
    }
    setSelectedServer((prev) => (prev && servers.includes(prev) ? prev : servers[0]))
  }, [servers])

  useEffect(() => {
    if (!isOpen) return
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isOpen, onClose])

  useEffect(() => {
    if (!isOpen || !selectedServer) return
    if (!pubkey) {
      setBlobs([])
      setError('Sign in to load your Blossom Cloud uploads')
      return
    }

    const ctrl = new AbortController()
    setLoading(true)
    setError(null)

    void listBlossomBlobs(selectedServer, pubkey, signer, fetch, ctrl.signal)
      .then((items) => {
        if (!ctrl.signal.aborted) {
          setBlobs(items)
        }
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return
        setBlobs([])
        setError(err instanceof Error ? err.message : 'Failed to load Blossom Cloud blobs')
      })
      .finally(() => {
        if (!ctrl.signal.aborted) {
          setLoading(false)
        }
      })

    return () => ctrl.abort()
  }, [isOpen, selectedServer, pubkey, signer, refreshNonce])

  if (!isOpen) return null

  const copyBlobUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopiedUrl(url)
      useNostrStore.getState().setToast('Copied Blossom link')
      window.setTimeout(() => {
        setCopiedUrl((cur) => (cur === url ? null : cur))
      }, 1500)
    } catch {
      useNostrStore.getState().setToast('Failed to copy link')
    }
  }

  return createPortal(
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Blossom Cloud Gallery"
    >
      <div
        className="w-full max-w-2xl rounded-2xl bg-fw-surface-2 border border-fw-outline-variant shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-fw-outline-variant flex items-center justify-between gap-2 bg-fw-surface-1">
          <div className="flex items-center gap-2 min-w-0">
            <Cloud className="w-4 h-4 text-fw-accent-text shrink-0" />
            <h2 className="text-sm font-bold text-fw-text truncate">Blossom Cloud</h2>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={loading || !selectedServer || !pubkey}
              onClick={() => setRefreshNonce((n) => n + 1)}
              title="Refresh Blossom Cloud"
              aria-label="Refresh Blossom Cloud"
              className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 disabled:opacity-40 cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Blossom Cloud"
              className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Server selector pills */}
        {servers.length > 0 && (
          <div className="px-4 py-2 border-b border-fw-outline-variant bg-fw-surface-1/60 flex items-center gap-1.5 overflow-x-auto">
            {servers.map((server) => {
              const active = server === selectedServer
              return (
                <button
                  key={server}
                  type="button"
                  onClick={() => setSelectedServer(server)}
                  className={`px-2.5 py-1 rounded-full text-xs font-mono whitespace-nowrap transition cursor-pointer border ${
                    active
                      ? 'bg-fw-primary-container border-fw-primary text-fw-text font-semibold'
                      : 'bg-fw-surface-0 border-fw-outline-variant text-fw-muted hover:text-fw-text hover:bg-fw-surface-3'
                  }`}
                >
                  {formatBlossomHost(server)}
                </button>
              )
            })}
          </div>
        )}

        {/* Body */}
        <div className="p-4 overflow-y-auto flex-1">
          {!pubkey ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-xs text-fw-muted">
                Sign in to browse media uploaded to your Blossom servers.
              </p>
              <button
                type="button"
                onClick={() => {
                  onClose()
                  openAuthModal()
                }}
                className="px-4 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer"
              >
                Sign in
              </button>
            </div>
          ) : loading ? (
            <div className="py-12 flex flex-col items-center justify-center gap-2 text-fw-muted text-xs">
              <Loader2 className="w-6 h-6 animate-spin text-fw-accent-text" />
              <span>Loading blobs from {formatBlossomHost(selectedServer)}…</span>
            </div>
          ) : error ? (
            <div className="py-8 text-center space-y-2.5">
              <p className="text-xs text-fw-error-text">{error}</p>
              <button
                type="button"
                onClick={() => setRefreshNonce((n) => n + 1)}
                className="px-3 py-1.5 rounded-lg bg-fw-surface-3 hover:bg-fw-surface-1 border border-fw-outline-variant text-xs font-medium text-fw-text cursor-pointer"
              >
                Retry
              </button>
            </div>
          ) : blobs.length === 0 ? (
            <div className="py-10 text-center text-xs text-fw-muted">
              No uploaded blobs found on {formatBlossomHost(selectedServer)}.
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {blobs.map((blob, idx) => {
                const isCopied = copiedUrl === blob.url
                return (
                  <div
                    key={`${blob.url}#${idx}`}
                    className="rounded-xl overflow-hidden border border-fw-outline-variant bg-fw-surface-0 flex flex-col"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (onInsertBlob) {
                          onInsertBlob(blob)
                          onClose()
                        } else {
                          void copyBlobUrl(blob.url)
                        }
                      }}
                      title={
                        onInsertBlob
                          ? `Insert from ${formatBlossomHost(blob.server)}`
                          : `Copy link (${blob.url})`
                      }
                      className="relative aspect-square w-full overflow-hidden bg-fw-surface-1 hover:opacity-90 transition cursor-pointer"
                    >
                      <BlobTilePreview blob={blob} />
                      {blob.size > 0 && (
                        <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-white">
                          {formatByteSize(blob.size)}
                        </span>
                      )}
                    </button>
                    <div className="px-2 py-1.5 flex items-center justify-between gap-1 border-t border-fw-outline-variant bg-fw-surface-1">
                      <button
                        type="button"
                        onClick={() => {
                          if (onInsertBlob) {
                            onInsertBlob(blob)
                            onClose()
                          } else {
                            void copyBlobUrl(blob.url)
                          }
                        }}
                        className="text-[11px] font-semibold text-fw-accent-text hover:underline truncate cursor-pointer"
                      >
                        {onInsertBlob ? 'Insert' : isCopied ? 'Copied!' : 'Copy link'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void copyBlobUrl(blob.url)}
                        title="Copy Blossom URL"
                        aria-label={`Copy URL for ${blob.sha256.slice(0, 8) || 'blob'}`}
                        className="p-1 rounded-md text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer shrink-0"
                      >
                        {isCopied ? (
                          <Check className="w-3.5 h-3.5 text-fw-success-text" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
