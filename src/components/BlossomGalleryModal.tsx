import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Check,
  Cloud,
  Copy,
  FileText,
  Film,
  Loader2,
  Lock,
  Music,
  RefreshCw,
  Search,
  X,
} from 'lucide-react'
import { formatByteSize } from '../lib/format'
import {
  buildCandidateServers,
  classifyBlossomBlobKind,
  filterAndSortBlossomBlobs,
  formatBlossomBlobLabel,
  formatBlossomHost,
  listBlossomBlobsPage,
  type BlossomBlobFilter,
  type BlossomBlobItem,
  type BlossomBlobSort,
} from '../lib/nostr/blossom'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'

const BLOSSOM_PAGE_SIZE = 24

const FILTER_OPTIONS: readonly { id: BlossomBlobFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'image', label: 'Images' },
  { id: 'video', label: 'Videos' },
  { id: 'audio', label: 'Audio' },
  { id: 'other', label: 'Other' },
]

const SORT_OPTIONS: readonly { id: BlossomBlobSort; label: string }[] = [
  { id: 'newest', label: 'Newest first ↓' },
  { id: 'oldest', label: 'Oldest first ↑' },
  { id: 'largest', label: 'Largest first ↓' },
  { id: 'smallest', label: 'Smallest first ↑' },
]

interface BlossomGalleryModalProps {
  isOpen: boolean
  onClose: () => void
  onInsertBlob?: (blob: BlossomBlobItem) => void
}

function isEncryptedCiphertextBlob(blob: BlossomBlobItem): boolean {
  const mime = (blob.mimeType || '').split(';')[0].trim().toLowerCase()
  if (mime === 'application/octet-stream') return true
  const path = blob.url.split(/[?#]/)[0].toLowerCase()
  if (classifyBlossomBlobKind(blob) === 'other' && (path.endsWith('.bin') || path.endsWith('.'))) {
    return true
  }
  return false
}

function BlobTilePreview({ blob }: { blob: BlossomBlobItem }) {
  const [imgFailed, setImgFailed] = useState(false)
  const kind = classifyBlossomBlobKind(blob)
  const isEncryptedBin = isEncryptedCiphertextBlob(blob)

  if (isEncryptedBin) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-1 bg-fw-surface-1 text-fw-muted p-2 text-center">
        <Lock className="w-5 h-5 text-amber-700 dark:text-amber-400" />
        <span className="text-[10px] font-semibold uppercase tracking-wide text-fw-text-secondary">
          Encrypted Blob
        </span>
        <span className="text-[9px] text-fw-muted leading-tight">
          Needs original DM key
        </span>
      </div>
    )
  }

  if (kind === 'video') {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-1 bg-fw-surface-1 text-fw-accent-text p-2">
        <Film className="w-6 h-6" />
        <span className="text-[10px] font-semibold uppercase tracking-wide">Video</span>
      </div>
    )
  }
  if (kind === 'audio') {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-1 bg-fw-surface-1 text-fw-accent-text p-2">
        <Music className="w-6 h-6" />
        <span className="text-[10px] font-semibold uppercase tracking-wide">Audio</span>
      </div>
    )
  }
  if (!imgFailed && (kind === 'image' || !blob.mimeType)) {
    return (
      <img
        src={blob.url}
        alt={formatBlossomBlobLabel(blob)}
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
        {blob.mimeType || formatBlossomBlobLabel(blob)}
      </span>
    </div>
  )
}

function formatUploadedStamp(unixSec: number): string {
  if (!unixSec || unixSec <= 0) return ''
  try {
    return new Date(unixSec * 1000).toLocaleString()
  } catch {
    return ''
  }
}

function mergeUniqueBlobs(
  existing: readonly BlossomBlobItem[],
  incoming: readonly BlossomBlobItem[],
): { merged: BlossomBlobItem[]; addedCount: number } {
  const seen = new Set(existing.map((b) => b.url))
  const appended: BlossomBlobItem[] = []
  for (const item of incoming) {
    if (!seen.has(item.url)) {
      seen.add(item.url)
      appended.push(item)
    }
  }
  return {
    merged: appended.length > 0 ? [...existing, ...appended] : [...existing],
    addedCount: appended.length,
  }
}

/** Modal browser for a signed-in user's uploaded BUD-02/12 Blossom Cloud blobs across configured servers. */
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
  const [loadingMore, setLoadingMore] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [blobs, setBlobs] = useState<BlossomBlobItem[]>([])
  const [visibleLimit, setVisibleLimit] = useState(BLOSSOM_PAGE_SIZE)
  const [serverHasMore, setServerHasMore] = useState(false)
  const [nextCursor, setNextCursor] = useState<string | null>(null)
  const [nextUntil, setNextUntil] = useState<number | null>(null)
  const [searchQuery, setSearchQuery] = useState('')
  const [mediaFilter, setMediaFilter] = useState<BlossomBlobFilter>('all')
  const [sortOrder, setSortOrder] = useState<BlossomBlobSort>('newest')
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null)

  const authCacheRef = useRef<{ header: string; expiresAtMs: number } | null>(null)
  const loadMoreCtrlRef = useRef<AbortController | null>(null)

  useEffect(() => {
    authCacheRef.current = null
  }, [pubkey])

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
    loadMoreCtrlRef.current?.abort()
    setVisibleLimit(BLOSSOM_PAGE_SIZE)
    setServerHasMore(false)
    setNextCursor(null)
    setNextUntil(null)

    if (!pubkey) {
      setBlobs([])
      setError('Sign in to load your Blossom Cloud uploads')
      return
    }

    const ctrl = new AbortController()
    setLoading(true)
    setError(null)

    const cachedAuth =
      authCacheRef.current && authCacheRef.current.expiresAtMs > Date.now()
        ? authCacheRef.current.header
        : undefined

    void listBlossomBlobsPage(selectedServer, pubkey, {
      signer,
      authHeader: cachedAuth,
      limit: BLOSSOM_PAGE_SIZE,
      signal: ctrl.signal,
    })
      .then((page) => {
        if (ctrl.signal.aborted) return
        if (page.authHeaderUsed && page.authHeaderUsed !== cachedAuth) {
          authCacheRef.current = {
            header: page.authHeaderUsed,
            expiresAtMs: Date.now() + 240_000,
          }
        }
        setBlobs(page.items)
        setNextCursor(page.nextCursor)
        setNextUntil(page.nextUntil)
        // If a server ignored ?limit and returned more than one page at once, paginate client-side
        setServerHasMore(page.rawCount === BLOSSOM_PAGE_SIZE)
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

    return () => {
      ctrl.abort()
      loadMoreCtrlRef.current?.abort()
    }
  }, [isOpen, selectedServer, pubkey, signer, refreshNonce])

  const filteredBlobs = useMemo(
    () =>
      filterAndSortBlossomBlobs(blobs, {
        query: searchQuery,
        filter: mediaFilter,
        sort: sortOrder,
      }),
    [blobs, searchQuery, mediaFilter, sortOrder],
  )

  const displayedBlobs = useMemo(
    () => filteredBlobs.slice(0, visibleLimit),
    [filteredBlobs, visibleLimit],
  )

  const hasClientOverflow = visibleLimit < filteredBlobs.length
  const canLoadMore = !loading && Boolean(pubkey) && (hasClientOverflow || serverHasMore)

  const handleLoadMore = async () => {
    if (loading || loadingMore || !pubkey || !selectedServer) return

    if (hasClientOverflow) {
      setVisibleLimit((prev) => prev + BLOSSOM_PAGE_SIZE)
      return
    }
    if (!serverHasMore) return

    loadMoreCtrlRef.current?.abort()
    const ctrl = new AbortController()
    loadMoreCtrlRef.current = ctrl
    setLoadingMore(true)

    try {
      const cachedAuth =
        authCacheRef.current && authCacheRef.current.expiresAtMs > Date.now()
          ? authCacheRef.current.header
          : undefined

      const firstTry = await listBlossomBlobsPage(selectedServer, pubkey, {
        signer,
        authHeader: cachedAuth,
        limit: BLOSSOM_PAGE_SIZE,
        ...(nextCursor ? { cursor: nextCursor } : nextUntil ? { until: Math.max(1, nextUntil - 1) } : {}),
        signal: ctrl.signal,
      })

      if (firstTry.authHeaderUsed && firstTry.authHeaderUsed !== cachedAuth) {
        authCacheRef.current = {
          header: firstTry.authHeaderUsed,
          expiresAtMs: Date.now() + 240_000,
        }
      }

      let resolvedPage = firstTry
      let { merged, addedCount } = mergeUniqueBlobs(blobs, resolvedPage.items)

      // Fallback for older BUD-02 servers that ignore `cursor` and only paginate via `until`
      if (addedCount === 0 && nextCursor && nextUntil && nextUntil > 1) {
        const untilTry = await listBlossomBlobsPage(selectedServer, pubkey, {
          signer,
          authHeader: resolvedPage.authHeaderUsed ?? cachedAuth,
          limit: BLOSSOM_PAGE_SIZE,
          until: nextUntil - 1,
          signal: ctrl.signal,
        })
        resolvedPage = untilTry
        ;({ merged, addedCount } = mergeUniqueBlobs(blobs, resolvedPage.items))
      }

      if (ctrl.signal.aborted) return

      if (addedCount > 0) {
        setBlobs(merged)
        setVisibleLimit((prev) => prev + Math.max(BLOSSOM_PAGE_SIZE, addedCount))
        setNextCursor(resolvedPage.nextCursor)
        setNextUntil(resolvedPage.nextUntil)
        setServerHasMore(resolvedPage.rawCount >= BLOSSOM_PAGE_SIZE)
      } else {
        setServerHasMore(false)
        useNostrStore.getState().setToast('No older files found on server')
      }
    } catch (err) {
      if (!ctrl.signal.aborted) {
        useNostrStore
          .getState()
          .setToast(err instanceof Error ? err.message : 'Failed to load more files')
      }
    } finally {
      if (!ctrl.signal.aborted) {
        setLoadingMore(false)
      }
    }
  }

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
        className="w-full max-w-2xl rounded-2xl bg-fw-surface-2 border border-fw-outline-variant shadow-2xl overflow-hidden flex flex-col max-h-[88vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-fw-outline-variant flex items-center justify-between gap-2 bg-fw-surface-1">
          <div className="flex items-center gap-2 min-w-0">
            <Cloud className="w-4 h-4 text-fw-accent-text shrink-0" />
            <h2 className="text-sm font-bold text-fw-text truncate">My Files — Blossom Cloud</h2>
            {blobs.length > 0 && (
              <span className="text-[11px] font-mono text-fw-muted shrink-0">
                ({blobs.length}{serverHasMore ? '+' : ''})
              </span>
            )}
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

        {/* Server selector underline tabs */}
        {servers.length > 0 && (
          <div className="px-4 pt-2 border-b border-fw-outline-variant bg-fw-surface-1/60 flex items-center gap-4 overflow-x-auto">
            {servers.map((server) => {
              const active = server === selectedServer
              return (
                <button
                  key={server}
                  type="button"
                  onClick={() => setSelectedServer(server)}
                  className={`pb-2 text-xs font-mono whitespace-nowrap transition cursor-pointer border-b-2 -mb-px ${
                    active
                      ? 'border-fw-primary text-fw-accent-text font-semibold'
                      : 'border-transparent text-fw-muted hover:text-fw-text'
                  }`}
                >
                  {formatBlossomHost(server)}
                </button>
              )
            })}
          </div>
        )}

        {/* Search, Media Type Filters & Sort */}
        {pubkey && (
          <div className="px-4 py-2.5 border-b border-fw-outline-variant bg-fw-surface-1/40 space-y-2">
            <div className="flex items-center gap-2 flex-wrap sm:flex-nowrap">
              <div className="relative flex-1 min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-fw-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => {
                    setSearchQuery(e.target.value)
                    setVisibleLimit(BLOSSOM_PAGE_SIZE)
                  }}
                  placeholder="Search by name or hash…"
                  aria-label="Search Blossom files by name or hash"
                  className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text placeholder:text-fw-muted focus:outline-none focus:border-fw-primary"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    aria-label="Clear search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-fw-muted hover:text-fw-text cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <select
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as BlossomBlobSort)}
                aria-label="Sort Blossom files"
                className="px-2.5 py-1.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer shrink-0"
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-center gap-4 overflow-x-auto pt-0.5">
              {FILTER_OPTIONS.map((opt) => {
                const active = mediaFilter === opt.id
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setMediaFilter(opt.id)
                      setVisibleLimit(BLOSSOM_PAGE_SIZE)
                    }}
                    className={`pb-1.5 text-[11px] font-semibold whitespace-nowrap transition cursor-pointer border-b-2 ${
                      active
                        ? 'border-fw-primary text-fw-accent-text'
                        : 'border-transparent text-fw-muted hover:text-fw-text'
                    }`}
                  >
                    {opt.label}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        {/* Body */}
        <div className="p-4 overflow-y-auto flex-1 space-y-4">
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
          ) : displayedBlobs.length === 0 ? (
            <div className="py-10 text-center space-y-3">
              <p className="text-xs text-fw-muted">
                No loaded files match your current search or filter.
              </p>
              {serverHasMore && (
                <button
                  type="button"
                  disabled={loadingMore}
                  onClick={() => void handleLoadMore()}
                  className="px-4 py-2 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-3 border border-fw-outline-variant text-xs font-semibold text-fw-text inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Search older files on server
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                {displayedBlobs.map((blob, idx) => {
                  const isCopied = copiedUrl === blob.url
                  const isEncryptedBin = isEncryptedCiphertextBlob(blob)
                  const canInsert = Boolean(onInsertBlob) && !isEncryptedBin
                  const label = formatBlossomBlobLabel(blob)
                  const stamp = formatUploadedStamp(blob.uploaded)
                  const metaParts = [
                    blob.mimeType || undefined,
                    blob.size > 0 ? formatByteSize(blob.size) : undefined,
                    stamp || undefined,
                  ].filter(Boolean)

                  return (
                    <div
                      key={`${blob.url}#${idx}`}
                      className="rounded-xl overflow-hidden border border-fw-outline-variant bg-fw-surface-0 flex flex-col"
                    >
                      <button
                        type="button"
                        disabled={Boolean(onInsertBlob) && isEncryptedBin}
                        onClick={() => {
                          if (canInsert && onInsertBlob) {
                            onInsertBlob(blob)
                            onClose()
                          } else if (!onInsertBlob) {
                            void copyBlobUrl(blob.url)
                          }
                        }}
                        title={
                          onInsertBlob && isEncryptedBin
                            ? 'Encrypted DM ciphertext blob — cannot be inserted into another note or message without its original AES-GCM decryption key'
                            : onInsertBlob
                              ? `Insert ${label} from ${formatBlossomHost(blob.server)}`
                              : `Copy link (${blob.url})`
                        }
                        className={`relative aspect-square w-full overflow-hidden bg-fw-surface-1 transition ${
                          onInsertBlob && isEncryptedBin
                            ? 'opacity-75 cursor-not-allowed'
                            : 'hover:opacity-90 cursor-pointer'
                        }`}
                      >
                        <BlobTilePreview blob={blob} />
                        {blob.size > 0 && (
                          <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/75 text-[10px] font-mono text-white">
                            {formatByteSize(blob.size)}
                          </span>
                        )}
                      </button>
                      <div className="px-2 pt-1.5 pb-1 bg-fw-surface-1/70 border-t border-fw-outline-variant space-y-0.5">
                        <p className="text-[11px] font-mono text-fw-text truncate" title={blob.url}>
                          {label}
                        </p>
                        {metaParts.length > 0 && (
                          <p
                            className="text-[10px] text-fw-muted truncate"
                            title={metaParts.join(' · ')}
                          >
                            {metaParts.join(' · ')}
                          </p>
                        )}
                      </div>
                      <div className="px-2 py-1.5 flex items-center justify-between gap-1 border-t border-fw-outline-variant bg-fw-surface-1">
                        {onInsertBlob && isEncryptedBin ? (
                          <span
                            className="text-[10px] font-medium text-fw-muted truncate"
                            title="Encrypted DM ciphertext blobs cannot be reused as plain media links"
                          >
                            Encrypted DM blob
                          </span>
                        ) : (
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
                        )}
                        <button
                          type="button"
                          onClick={() => void copyBlobUrl(blob.url)}
                          title="Copy Blossom URL"
                          aria-label={`Copy URL for ${label}`}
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

              {/* Footer: count + Load more */}
              <div className="pt-2 flex flex-col items-center gap-2 border-t border-fw-outline-variant/60">
                <span className="text-[11px] text-fw-muted">
                  Showing {displayedBlobs.length} of {filteredBlobs.length} loaded
                  {serverHasMore ? '+' : ''} files
                </span>
                {canLoadMore && (
                  <button
                    type="button"
                    disabled={loadingMore}
                    onClick={() => void handleLoadMore()}
                    className="px-4 py-2 rounded-xl bg-fw-surface-1 hover:bg-fw-surface-3 border border-fw-outline-variant text-xs font-semibold text-fw-text inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                  >
                    {loadingMore && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    {loadingMore
                      ? 'Loading more…'
                      : searchQuery.trim() || mediaFilter !== 'all'
                        ? 'Load more to search'
                        : 'Load more'}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}
