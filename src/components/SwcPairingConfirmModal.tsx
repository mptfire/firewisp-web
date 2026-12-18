import { useEffect } from 'react'
import { createPortal } from 'react-dom'
import { ShieldCheck, X } from 'lucide-react'

interface SwcPairingConfirmModalProps {
  clientPubkey: string
  walletPubkey: string
  relays: string[]
  /** Client pubkey of the pairing currently saved (if any) so the user sees what gets replaced. */
  existingClientPubkey?: string | null
  onCancel: () => void
  onConfirm: () => void
}

/**
 * Confirmation gate for "Pair with FireWisp": Scrapper Wallet pushes a fresh Scruple Wallet
 * Connect URI via same-origin postMessage. Fire Wisp must never silently replace a saved SWC
 * pairing — this modal shows the anti-phishing client fingerprint (same 8-char prefix as
 * Scrapper Wallet → Connections) and only persists after the user confirms.
 */
export function SwcPairingConfirmModal({
  clientPubkey,
  walletPubkey,
  relays,
  existingClientPubkey,
  onCancel,
  onConfirm,
}: SwcPairingConfirmModalProps) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onCancel])

  const fingerprint = `${clientPubkey.slice(0, 8)}…`

  const modal = (
    <div
      data-testid="swc-pairing-confirm-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="swc-pairing-confirm-title"
      className="fixed inset-0 z-[80] flex items-center justify-center bg-black/75 p-4"
      onClick={(e) => {
        e.stopPropagation()
        onCancel()
      }}
    >
      <div
        className="w-full max-w-md rounded-2xl border border-fw-outline-variant bg-fw-surface-1 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-fw-outline-variant px-4 py-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-fw-accent-text" />
            <h2 id="swc-pairing-confirm-title" className="text-sm font-semibold text-fw-text">
              {existingClientPubkey
                ? 'Replace Scruple Wallet Connect pairing?'
                : 'Pair Scruple Wallet Connect with FireWisp?'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Close"
            className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-4 py-4 space-y-3 text-sm text-fw-text-secondary">
          <p>
            Scrapper Wallet is asking to connect to FireWisp. This saves the connection on this
            device so Scraps can be sent through it.
          </p>

          <div className="rounded-xl border border-fw-outline-variant bg-fw-surface-0 px-3 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] uppercase tracking-wide text-fw-muted">Client</span>
              <code
                data-testid="swc-pairing-client-fingerprint"
                className="font-mono text-xs font-semibold text-fw-text"
              >
                {fingerprint}
              </code>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] uppercase tracking-wide text-fw-muted">Wallet</span>
              <code className="font-mono text-xs text-fw-muted" title={walletPubkey}>
                {walletPubkey.slice(0, 8)}…
              </code>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] uppercase tracking-wide text-fw-muted">Relay</span>
              <code className="font-mono text-[11px] text-fw-muted truncate max-w-[240px]" title={relays.join(', ')}>
                {relays[0] ?? ''}
              </code>
            </div>
          </div>

          <p className="text-xs text-fw-muted">
            Check that <code className="font-mono text-fw-text">{fingerprint}</code> matches the
            connection shown in Scrapper Wallet → Connections before confirming.
          </p>

          {existingClientPubkey && (
            <p
              data-testid="swc-pairing-replace-note"
              className="text-xs text-fw-warning-text rounded-lg border border-fw-warning/30 bg-fw-warning/10 px-2.5 py-2"
            >
              This replaces your current pairing (Client {existingClientPubkey.slice(0, 8)}…).
            </p>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-fw-outline-variant px-4 py-3">
          <button
            type="button"
            data-testid="swc-pairing-cancel"
            onClick={onCancel}
            className="px-3 py-2 rounded-xl text-xs font-semibold border border-fw-outline-variant text-fw-text-secondary hover:bg-fw-surface-3 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            data-testid="swc-pairing-confirm"
            onClick={onConfirm}
            className="px-3 py-2 rounded-xl text-xs font-semibold bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary cursor-pointer"
          >
            {existingClientPubkey ? 'Replace pairing' : 'Pair & save'}
          </button>
        </div>
      </div>
    </div>
  )

  if (typeof document === 'undefined') return modal
  return createPortal(modal, document.body)
}
