import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import QRCode from 'qrcode'
import { Check, Copy, QrCode, X } from 'lucide-react'

interface ScrupleQrModalProps {
  recipientName: string
  scrupleAddress: string
  onClose: () => void
}

/** Portaled modal displaying a recipient's Scruple L1 address QR barcode and copy button. */
export function ScrupleQrModal({ recipientName, scrupleAddress, onClose }: ScrupleQrModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [qrError, setQrError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [onClose])

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setQrDataUrl(null)
    setQrError(null)
    QRCode.toDataURL(scrupleAddress, {
      width: 280,
      margin: 4,
      errorCorrectionLevel: 'M',
      color: { dark: '#000000', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url)
      })
      .catch(() => {
        if (!cancelled) setQrError('Could not render QR barcode for this address.')
      })
    return () => {
      cancelled = true
    }
  }, [scrupleAddress])

  const copyAddress = async () => {
    setCopyError(null)
    try {
      await navigator.clipboard.writeText(scrupleAddress)
      setCopied(true)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null
        setCopied(false)
      }, 1800)
    } catch {
      setCopyError('Clipboard access unavailable — copy the address manually.')
    }
  }

  const modal = (
    <div
      className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Scruple address QR"
        className="w-full max-w-sm rounded-2xl bg-fw-surface-1 border border-fw-outline-variant p-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <QrCode className="w-5 h-5 text-fw-accent-text shrink-0" />
            <h2 className="font-semibold text-sm text-fw-text truncate">
              Scruple Address · {recipientName}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex flex-col items-center justify-center min-h-[14rem] rounded-xl bg-fw-surface-0 border border-fw-outline-variant p-3">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="Scruple address QR"
              className="w-56 h-56 max-w-full rounded-xl bg-white p-1.5 [image-rendering:pixelated]"
            />
          ) : qrError ? (
            <p className="text-xs text-fw-error-text text-center">{qrError}</p>
          ) : (
            <p className="text-xs text-fw-muted">Generating QR…</p>
          )}
        </div>

        <code
          className="block w-full text-[11px] font-mono text-fw-text bg-fw-surface-0 px-2.5 py-2 rounded-lg border border-fw-outline-variant overflow-hidden text-ellipsis whitespace-nowrap select-all"
          title={scrupleAddress}
        >
          {scrupleAddress}
        </code>

        <p className="text-[11px] text-fw-muted leading-relaxed">
          Scan with your Scruple wallet or copy the address to sign &amp; pay (unverified on-chain
          send).
        </p>

        {copyError && <p className="text-[11px] text-fw-error-text">{copyError}</p>}

        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={() => void copyAddress()}
            className="w-full px-3 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-xs font-semibold text-fw-text flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-fw-success-text" />
                <span className="text-fw-success-text">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Address</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : null
}
