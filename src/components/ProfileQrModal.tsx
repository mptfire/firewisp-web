import { useEffect, useMemo, useRef, useState } from 'react'
import * as nip19 from 'nostr-tools/nip19'
import QRCode from 'qrcode'
import { Check, Copy, Link2, QrCode, Share2, X } from 'lucide-react'
import { Avatar } from './Avatar'
import { Nip05Badge } from './Nip05Badge'

interface ProfileQrModalProps {
  pubkey: string
  npub: string
  displayName: string
  nip05?: string
  picture?: string
  writeRelays: string[]
  onClose: () => void
}

export function ProfileQrModal({
  pubkey,
  npub,
  displayName,
  nip05,
  picture,
  writeRelays,
  onClose,
}: ProfileQrModalProps) {
  const [qrMode, setQrMode] = useState<'nostr' | 'web'>('nostr')
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [copiedKey, setCopiedKey] = useState<'npub' | 'nprofile' | 'link' | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const nprofile = useMemo(() => {
    try {
      return nip19.nprofileEncode({
        pubkey,
        relays: writeRelays.slice(0, 3),
      })
    } catch {
      return npub
    }
  }, [pubkey, npub, writeRelays])

  const profileUrl = `https://firewisp.de/p/${npub}`
  const qrPayload = qrMode === 'nostr' ? `nostr:${npub}` : profileUrl

  useEffect(() => {
    let active = true
    void QRCode.toDataURL(qrPayload, {
      width: 240,
      margin: 2,
      color: { dark: '#0e0e11', light: '#ffffff' },
    })
      .then((url) => {
        if (active) setQrDataUrl(url)
      })
      .catch(() => {
        if (active) setQrDataUrl(null)
      })
    return () => {
      active = false
    }
  }, [qrPayload])

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  const copyValue = async (key: 'npub' | 'nprofile' | 'link', val: string) => {
    try {
      await navigator.clipboard.writeText(val)
      setCopiedKey(key)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null
        setCopiedKey(null)
      }, 1600)
    } catch {
      // clipboard permission blocked
    }
  }

  const canNativeShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  const handleNativeShare = async () => {
    if (!canNativeShare) return
    try {
      await navigator.share({
        title: `${displayName} on Fire Wisp`,
        text: `Follow ${displayName} on Nostr`,
        url: profileUrl,
      })
    } catch {
      // user cancelled
    }
  }

  return (
    <div
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Share ${displayName} profile`}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-sm rounded-2xl bg-fw-surface-1 border border-fw-outline-variant shadow-2xl overflow-hidden"
      >
        <div className="px-4 py-3 border-b border-fw-outline-variant flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <QrCode className="w-4 h-4 text-fw-accent-text shrink-0" />
            <h2 className="font-bold text-sm text-fw-text truncate">Share Profile</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close QR share sheet"
            className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-4">
          {/* Identity summary */}
          <div className="flex items-center gap-2.5 min-w-0">
            <Avatar src={picture} pubkey={pubkey} name={displayName} size="md" disableHoverPreview />
            <div className="min-w-0">
              <p className="text-sm font-bold text-fw-text truncate">{displayName}</p>
              {nip05 ? (
                <Nip05Badge nip05={nip05} pubkey={pubkey} compact />
              ) : (
                <p className="text-[11px] font-mono text-fw-muted truncate">{npub.slice(0, 20)}…</p>
              )}
            </div>
          </div>

          {/* Mode Toggle */}
          <div className="grid grid-cols-2 p-0.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant text-xs font-semibold">
            <button
              type="button"
              onClick={() => setQrMode('nostr')}
              className={`py-1.5 rounded-lg transition cursor-pointer ${
                qrMode === 'nostr'
                  ? 'bg-fw-primary/20 text-fw-accent-text'
                  : 'text-fw-muted hover:text-fw-text'
              }`}
            >
              nostr:npub
            </button>
            <button
              type="button"
              onClick={() => setQrMode('web')}
              className={`py-1.5 rounded-lg transition cursor-pointer ${
                qrMode === 'web'
                  ? 'bg-fw-primary/20 text-fw-accent-text'
                  : 'text-fw-muted hover:text-fw-text'
              }`}
            >
              Web Link
            </button>
          </div>

          {/* QR Frame */}
          <div className="flex flex-col items-center justify-center py-2">
            {qrDataUrl ? (
              <div className="p-3 rounded-2xl bg-white shadow-lg">
                <img
                  src={qrDataUrl}
                  alt={`${displayName} QR code`}
                  className="w-48 h-48 block"
                />
              </div>
            ) : (
              <div className="w-54 h-54 rounded-2xl bg-fw-surface-2 flex items-center justify-center text-xs text-fw-muted">
                Generating QR…
              </div>
            )}
            <p className="mt-2 text-[10px] font-mono text-fw-muted truncate max-w-full px-2">
              {qrPayload}
            </p>
          </div>

          {/* Copy / Share buttons */}
          <div className="space-y-2 text-xs font-medium">
            <button
              type="button"
              onClick={() => void copyValue('npub', npub)}
              className="w-full px-3 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-fw-text flex items-center justify-between gap-2 transition cursor-pointer"
            >
              <span>Copy npub</span>
              {copiedKey === 'npub' ? (
                <Check className="w-3.5 h-3.5 text-fw-success-text shrink-0" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-fw-muted shrink-0" />
              )}
            </button>

            <button
              type="button"
              onClick={() => void copyValue('nprofile', nprofile)}
              className="w-full px-3 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-fw-text flex items-center justify-between gap-2 transition cursor-pointer"
            >
              <span>Copy nprofile (with relays)</span>
              {copiedKey === 'nprofile' ? (
                <Check className="w-3.5 h-3.5 text-fw-success-text shrink-0" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-fw-muted shrink-0" />
              )}
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void copyValue('link', profileUrl)}
                className="flex-1 px-3 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-fw-text flex items-center justify-between gap-2 transition cursor-pointer"
              >
                <span className="truncate">Copy firewisp.de link</span>
                {copiedKey === 'link' ? (
                  <Check className="w-3.5 h-3.5 text-fw-success-text shrink-0" />
                ) : (
                  <Link2 className="w-3.5 h-3.5 text-fw-muted shrink-0" />
                )}
              </button>

              {canNativeShare && (
                <button
                  type="button"
                  onClick={() => void handleNativeShare()}
                  className="px-3 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary inline-flex items-center gap-1.5 font-semibold cursor-pointer shrink-0"
                  title="Share via system sheet"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span>Share</span>
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
