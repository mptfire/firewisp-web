import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Shield, VolumeX, X } from 'lucide-react'
import { extractMuteCandidates } from '../lib/nostr/lists'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'

interface MuteWordModalProps {
  noteContent: string
  onClose: () => void
}

/**
 * 1-tap modal launched from a note's actions menu to block a bare domain, link, or spam phrase
 * across all relays via NIP-51 (`kind: 10000`, encrypted when signed in).
 */
export function MuteWordModal({ noteContent, onClose }: MuteWordModalProps) {
  const signer = useAuthStore((s) => s.signer)
  const muteWordGlobal = useNostrStore((s) => s.muteWordGlobal)

  const candidates = useMemo(() => extractMuteCandidates(noteContent), [noteContent])
  const [word, setWord] = useState(() => candidates[0] || '')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const trimmed = word.trim().toLowerCase()

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (trimmed.length < 2 || busy) return
    setBusy(true)
    try {
      await muteWordGlobal(trimmed)
      onClose()
    } finally {
      setBusy(false)
    }
  }

  const modal = (
    <div
      onClick={(e) => {
        e.stopPropagation()
        onClose()
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Mute word or domain"
      className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-2xl bg-fw-surface-1 border border-fw-outline-variant p-4 space-y-3 shadow-2xl"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <VolumeX className="w-4 h-4 text-fw-accent-text" />
            <h2 className="font-bold text-sm text-fw-text">Mute word or domain</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close mute word dialog"
            className="p-1 rounded-lg text-fw-muted hover:text-fw-text cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs text-fw-muted leading-relaxed">
          Hides all posts &amp; replies containing this term from any account across every relay.
          {signer?.canSign ? ' Encrypted via NIP-51 kind 10000.' : ''}
        </p>

        {candidates.length > 0 && (
          <div className="space-y-1.5">
            <div className="text-[11px] font-medium text-fw-muted">
              Detected in this note (1-tap):
            </div>
            <div className="flex flex-wrap gap-1.5">
              {candidates.map((cand) => {
                const selected = trimmed === cand
                return (
                  <button
                    key={cand}
                    type="button"
                    onClick={() => setWord(cand)}
                    className={`px-2.5 py-1 rounded-[2px] border text-xs transition cursor-pointer ${
                      selected
                        ? 'bg-fw-primary border-fw-primary text-fw-on-primary font-semibold'
                        : 'bg-fw-surface-2 border-fw-outline-variant text-fw-text-secondary hover:border-fw-primary/60'
                    }`}
                  >
                    {cand}
                  </button>
                )
              })}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <input
            type="text"
            value={word}
            onChange={(e) => setWord(e.target.value)}
            placeholder="Word, phrase, or domain (e.g. spamdomain)…"
            autoFocus
            className="w-full px-3 py-2 rounded-xl bg-fw-surface-0 border border-fw-outline-variant text-sm text-fw-text placeholder-fw-muted focus:outline-none focus:border-fw-primary"
          />

          <div className="flex items-center gap-1.5 text-[11px] text-fw-success-text/90">
            <Shield className="w-3.5 h-3.5 shrink-0" />
            <span>
              {signer?.canSign
                ? 'Syncs privately (NIP-44) to Fire Wisp Web & Android'
                : 'Saved locally on this device (sign in to sync via NIP-51 kind 10000)'}
            </span>
          </div>

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-medium text-fw-text-secondary cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || trimmed.length < 2}
              className="px-4 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-xs font-semibold text-fw-on-primary cursor-pointer"
            >
              {busy ? 'Muting…' : trimmed.length >= 2 ? `Mute "${trimmed}"` : 'Mute word'}
            </button>
          </div>
        </form>
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : null
}
