import { useEffect, useState } from 'react'
import { Wallet } from 'lucide-react'
import { parseNwcUri } from '../../lib/nostr/nip57'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import { SettingsSection } from './SettingsSection'

interface WalletSectionProps {
  isOpen: boolean
  onToggle: (id: string) => void
}

/** NIP-47 Nostr Wallet Connect (NWC) configuration for one-click Lightning zaps. */
export function WalletSection({ isOpen, onToggle }: WalletSectionProps) {
  const nwcUri = useSettingsStore((s) => s.nwcUri)
  const setNwcUri = useSettingsStore((s) => s.setNwcUri)
  const nwcRememberDevice = useSettingsStore((s) => s.nwcRememberDevice)
  const setNwcRememberDevice = useSettingsStore((s) => s.setNwcRememberDevice)

  const [nwcInput, setNwcInput] = useState(nwcUri)
  const [nwcStatus, setNwcStatus] = useState<string | null>(null)

  useEffect(() => {
    setNwcInput(nwcUri)
  }, [nwcUri])

  return (
    <SettingsSection
      id="wallet"
      title="Lightning Wallet (NWC — NIP-47)"
      icon={Wallet}
      badge={
        nwcUri ? (
          <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[10px] font-semibold text-fw-success-text">
            Connected
          </span>
        ) : (
          <span className="text-[11px] text-fw-muted">Not connected</span>
        )
      }
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <p className="text-xs text-fw-muted">
        Connect Alby, Primal, CoinOS, or Zeus for one-click zaps (or use WebLN / QR invoices
        without connecting a wallet). Best practice: use a spending-capped zap budget URI.
      </p>
      <div className="flex gap-2">
        <input
          type="password"
          value={nwcInput}
          onChange={(e) => {
            setNwcInput(e.target.value)
            setNwcStatus(null)
          }}
          autoComplete="off"
          spellCheck={false}
          placeholder="nostr+walletconnect://…"
          className="flex-1 px-3 py-2 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-xs font-mono focus:outline-none focus:border-fw-primary"
        />
        <button
          type="button"
          onClick={() => {
            if (!nwcInput.trim()) {
              setNwcUri('')
              setNwcStatus('Cleared NWC connection')
              return
            }
            if (!parseNwcUri(nwcInput)) {
              setNwcStatus('Invalid nostr+walletconnect:// URI')
              return
            }
            setNwcUri(nwcInput, nwcRememberDevice)
            setNwcStatus(
              nwcRememberDevice
                ? 'NWC wallet saved on this device until you remove it'
                : 'NWC wallet saved for this browser tab session',
            )
          }}
          className="px-3.5 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer"
        >
          Save
        </button>
        {nwcUri && (
          <button
            type="button"
            onClick={() => {
              setNwcUri('')
              setNwcInput('')
              setNwcStatus('Removed NWC wallet')
            }}
            className="px-3 py-2 rounded-xl bg-fw-surface-2 hover:bg-red-500/20 border border-fw-outline-variant hover:border-red-500/40 text-xs text-fw-error-text cursor-pointer"
          >
            Remove
          </button>
        )}
      </div>
      <label className="flex items-center justify-between text-xs p-2.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant cursor-pointer">
        <div>
          <div className="font-medium text-fw-text">Remember NWC wallet on this device</div>
          <div className="text-fw-muted">
            {nwcRememberDevice
              ? 'Stays saved across refreshes, restarts, and sign-outs until you click Remove.'
              : 'Tab session only — survives page refreshes and sign-outs, clears when you close the tab or click Remove.'}
          </div>
        </div>
        <input
          type="checkbox"
          checked={nwcRememberDevice}
          onChange={(e) => setNwcRememberDevice(e.target.checked)}
          className="accent-fw-primary"
        />
      </label>
      {nwcStatus && <p className="text-xs text-fw-accent-text">{nwcStatus}</p>}
    </SettingsSection>
  )
}
