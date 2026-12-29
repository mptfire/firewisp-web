import { useEffect, useMemo, useState } from 'react'
import { CloudDownload, CloudUpload, Coins, ExternalLink, Loader2, QrCode, Shield, Wallet, Zap } from 'lucide-react'
import { FIREWISP_RELAY } from '../../lib/constants'
import { formatRelativeTime } from '../../lib/format'
import type { Event } from 'nostr-tools/pure'
import {
  EXTERNAL_ZAP_WALLETS,
  type ExternalZapWalletId,
  type PreferredZapMethod,
} from '../../lib/nostr/externalWallets'
import type { PreferredScrapMethod } from '../../lib/nostr/scrupleProvider'
import { parseNwcUri } from '../../lib/nostr/nip57'
import { hexToBytes, parseSWCUri, pubkeyHex } from '../../lib/nostr/swc-core'
import {
  fetchNwcBackup,
  publishNwcBackup,
  type RestoredNwcBackup,
} from '../../lib/nostr/nwcBackup'
import {
  extractScrupleFromPaymentTargetsEvent,
  fetchPaymentTargetsEvent,
  publishScruplePaymentTarget,
  sanitizeScrupleAddress,
} from '../../lib/nostr/scruple'
import { inspectNwcConnectionCached, invalidateNwcInspectionCache } from '../../lib/nostr/scrupleSwc'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { isPrivateOrLocalRelayUrl } from '../../lib/sanitize'
import { useScrupleStore } from '../../lib/store/useScrupleStore'
import {
  clearUnscopedLegacyWalletUri,
  peekUnscopedLegacyWalletUri,
  useSettingsStore,
} from '../../lib/store/useSettingsStore'
import { SettingsSection } from './SettingsSection'

interface WalletSectionProps {
  isOpen: boolean
  onToggle: (id: string) => void
}

/** Shows only the wallet pubkey prefix (never the secret) for a legacy unscoped URI prompt. */
function formatNwcHostLabel(uri: string): string {
  try {
    const u = new URL(uri.trim().replace('nostr+walletconnect://', 'https://'))
    return `${u.hostname.slice(0, 8)}…`
  } catch {
    return 'saved connection'
  }
}

/** NIP-47 Nostr Wallet Connect (NWC) configuration for one-click Lightning zaps. */
export function WalletSection({ isOpen, onToggle }: WalletSectionProps) {
  const nwcUri = useSettingsStore((s) => s.nwcUri)
  const setNwcUri = useSettingsStore((s) => s.setNwcUri)
  const nwcRememberDevice = useSettingsStore((s) => s.nwcRememberDevice)
  const setNwcRememberDevice = useSettingsStore((s) => s.setNwcRememberDevice)
  const swcUri = useSettingsStore((s) => s.swcUri)
  const setSwcUri = useSettingsStore((s) => s.setSwcUri)
  const swcRememberDevice = useSettingsStore((s) => s.swcRememberDevice)
  const setSwcRememberDevice = useSettingsStore((s) => s.setSwcRememberDevice)
  const externalZapWallet = useSettingsStore((s) => s.externalZapWallet)
  const setExternalZapWallet = useSettingsStore((s) => s.setExternalZapWallet)
  const preferredZapMethod = useSettingsStore((s) => s.preferredZapMethod)
  const setPreferredZapMethod = useSettingsStore((s) => s.setPreferredZapMethod)
  const preferredScrapMethod = useSettingsStore((s) => s.preferredScrapMethod)
  const setPreferredScrapMethod = useSettingsStore((s) => s.setPreferredScrapMethod)
  const relays = useSettingsStore((s) => s.relays)
  const userReadRelays = useNostrStore((s) => s.userReadRelays)
  const userWriteRelays = useNostrStore((s) => s.userWriteRelays)
  const pubkey = useAuthStore((s) => s.pubkey)
  const signer = useAuthStore((s) => s.signer)

  const [nwcInput, setNwcInput] = useState(nwcUri)
  const [nwcStatus, setNwcStatus] = useState<string | null>(null)
  const [swcInput, setSwcInput] = useState(swcUri)
  const [swcStatus, setSwcStatus] = useState<string | null>(null)
  // Audit run-2 batch E (lb12.unscoped-secret-first-login-claim): a wallet URI saved while signed
  // out is NOT silently claimed by the first account that logs in — the user is asked here.
  const [legacyUnscoped, setLegacyUnscoped] = useState<{
    nwc: { uri: string; remember: boolean } | null
    swc: { uri: string; remember: boolean } | null
  }>({ nwc: null, swc: null })
  const [backupBusy, setBackupBusy] = useState<'publish' | 'restore' | null>(null)
  const [foundBackup, setFoundBackup] = useState<RestoredNwcBackup | null>(null)
  const [scrupleInput, setScrupleInput] = useState('')
  const [savedScruple, setSavedScruple] = useState('')
  const [latestPaymentEvent, setLatestPaymentEvent] = useState<Event | null>(null)
  const [scrupleLoading, setScrupleLoading] = useState(false)
  const [scrupleSaving, setScrupleSaving] = useState(false)
  const [scrupleStatus, setScrupleStatus] = useState<string | null>(null)
  const [swcCapabilities, setSwcCapabilities] = useState<{
    state: 'checking' | 'ok' | 'error'
    scrupleL1?: boolean
    lightning?: boolean
    message?: string
  } | null>(null)
  const [nwcCapabilities, setNwcCapabilities] = useState<{
    state: 'checking' | 'ok' | 'error'
    scrupleL1?: boolean
    lightning?: boolean
    message?: string
  } | null>(null)
  const [windowScrupleDetected, setWindowScrupleDetected] = useState(false)

  useEffect(() => {
    setNwcInput(nwcUri)
  }, [nwcUri])

  useEffect(() => {
    setSwcInput(swcUri)
  }, [swcUri])

  // Client pubkey derived from the saved SWC URI's secret — lets the user match this URI to a
  // connection row in Scrapper Wallet (Connections tab shows the same 8-char prefix).
  const swcClientPubkey = useMemo(() => {
    if (!swcUri) return null
    try {
      const parsed = parseSWCUri(swcUri)
      return pubkeyHex(hexToBytes(parsed.secretHex))
    } catch {
      return null
    }
  }, [swcUri])

  // Detect an installed SWC browser extension exposing window.scruple.
  useEffect(() => {
    if (typeof window === 'undefined') return
    setWindowScrupleDetected(Boolean(window.scruple))
  }, [isOpen, nwcUri])

  // Inspect each saved URI's kind:13194 info event to learn which rail(s) it speaks.
  // Audit run-2 batch E (lb12.13194-inspection-egress-ungated-on-mount): the inspection opens relay
  // sockets, so it is gated on the section being open (a collapsed Settings section must not egress).
  useEffect(() => {
    if (!isOpen) return
    if (!nwcUri) {
      setNwcCapabilities(null)
      return
    }
    let active = true
    setNwcCapabilities({ state: 'checking' })
    void inspectNwcConnectionCached(nwcUri, { timeoutMs: 6000, graceMs: 400 })
      .then((res) => {
        if (!active) return
        setNwcCapabilities({
          state: 'ok',
          scrupleL1: res.supportsScrupleL1,
          lightning: res.supportsLightning,
        })
      })
      .catch((err: unknown) => {
        if (!active) return
        setNwcCapabilities({
          state: 'error',
          message: err instanceof Error ? err.message : String(err),
        })
      })
    return () => {
      active = false
    }
  }, [isOpen, nwcUri])

  useEffect(() => {
    if (!isOpen) return
    if (!swcUri) {
      setSwcCapabilities(null)
      return
    }
    let active = true
    setSwcCapabilities({ state: 'checking' })
    void inspectNwcConnectionCached(swcUri, { timeoutMs: 6000, graceMs: 400 })
      .then((res) => {
        if (!active) return
        setSwcCapabilities({
          state: 'ok',
          scrupleL1: res.supportsScrupleL1,
          lightning: res.supportsLightning,
        })
      })
      .catch((err: unknown) => {
        if (!active) return
        setSwcCapabilities({
          state: 'error',
          message: err instanceof Error ? err.message : String(err),
        })
      })
    return () => {
      active = false
    }
  }, [isOpen, swcUri])

  useEffect(() => {
    if (!isOpen || !pubkey) return
    setLegacyUnscoped({
      nwc: nwcUri ? null : peekUnscopedLegacyWalletUri('nwc'),
      swc: swcUri ? null : peekUnscopedLegacyWalletUri('swc'),
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, pubkey, nwcUri, swcUri])

  const claimLegacyUnscoped = (kind: 'nwc' | 'swc') => {
    const legacy = legacyUnscoped[kind]
    if (!legacy) return
    const ok = kind === 'nwc' ? setNwcUri(legacy.uri, legacy.remember) : setSwcUri(legacy.uri, legacy.remember)
    if (ok) clearUnscopedLegacyWalletUri(kind)
    if (kind === 'nwc') setNwcStatus(ok ? 'Wallet connection moved to this account' : 'Could not save the wallet connection')
    else setSwcStatus(ok ? 'SWC connection moved to this account' : 'Could not save the SWC connection')
    setLegacyUnscoped((prev) => ({ ...prev, [kind]: null }))
  }
  const discardLegacyUnscoped = (kind: 'nwc' | 'swc') => {
    clearUnscopedLegacyWalletUri(kind)
    setLegacyUnscoped((prev) => ({ ...prev, [kind]: null }))
  }

  // SWC local/LAN relay warning for the SWC draft (strict parseSWCUri rejects these on save; the
  // warning surfaces the reason before the user hits Save). Audit run-2 lb12.swc-field-...
  const swcLocalRelays = useMemo(() => {
    const raw = (swcInput || swcUri || '').trim()
    if (!raw.startsWith('nostr+walletconnect://')) return []
    try {
      const url = new URL(raw.replace('nostr+walletconnect://', 'https://'))
      return url.searchParams
        .getAll('relay')
        .map((r) => r.trim())
        .filter((r) => r && isPrivateOrLocalRelayUrl(r))
    } catch {
      return []
    }
  }, [swcInput, swcUri])

  useEffect(() => {
    if (!isOpen || !pubkey) return
    let active = true
    setScrupleLoading(true)
    const lookupRelays = [...new Set([FIREWISP_RELAY, ...relays.filter((r) => r.read).map((r) => r.url), ...userReadRelays])].slice(0, 8)
    void fetchPaymentTargetsEvent(pubkey, lookupRelays, { force: true })
      .then((ev) => {
        if (!active) return
        setLatestPaymentEvent(ev)
        const addr = extractScrupleFromPaymentTargetsEvent(ev) || ''
        useScrupleStore.getState().setScrupleAddress(pubkey, addr || null)
        setSavedScruple(addr)
        setScrupleInput(addr)
      })
      .finally(() => {
        if (active) setScrupleLoading(false)
      })
    return () => {
      active = false
    }
  }, [isOpen, pubkey, relays, userReadRelays])

  useEffect(() => {
    if (pubkey) return
    setScrupleInput('')
    setSavedScruple('')
    setLatestPaymentEvent(null)
    setScrupleStatus(null)
  }, [pubkey])

  const writeRelays = [
    ...new Set([...relays.filter((r) => r.write).map((r) => r.url), ...userWriteRelays]),
  ]
  const readRelays = [
    ...new Set([...relays.filter((r) => r.read).map((r) => r.url), ...userReadRelays]),
  ]
  const canEncryptBackup = Boolean(signer?.canSign && signer?.canEncrypt)
  const hasValidNwc = Boolean(parseNwcUri(nwcUri))
  const activeOrDraftNwc = parseNwcUri(nwcInput || nwcUri)
  const nwcUsesLocalRelay = Boolean(activeOrDraftNwc && isPrivateOrLocalRelayUrl(activeOrDraftNwc.relay))

  return (
    <SettingsSection
      id="wallet"
      title="Wallets"
      icon={Wallet}
      accent="network"
      badge={
        nwcUri || swcUri || savedScruple ? (
          <div className="flex items-center gap-1.5">
            {nwcUri && (
              <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-[10px] font-semibold text-fw-success-text">
                NWC
              </span>
            )}
            {swcUri && (
              <span className="px-2 py-0.5 rounded-md bg-emerald-500/15 text-[10px] font-semibold text-fw-success-text">
                SWC
              </span>
            )}
            {savedScruple && (
              <span className="px-2 py-0.5 rounded-md bg-fw-surface-2 text-[10px] font-semibold text-fw-accent-text">
                Scruple
              </span>
            )}
          </div>
        ) : (
          <span className="text-[11px] text-fw-muted">Not configured</span>
        )
      }
      isOpen={isOpen}
      onToggle={onToggle}
    >
      {(legacyUnscoped.nwc || legacyUnscoped.swc) && (
        <div
          data-testid="legacy-unscoped-wallet-prompt"
          className="p-2.5 rounded-xl bg-amber-500/10 text-[11px] text-fw-warning-text space-y-1.5"
        >
          <div>
            A wallet connection was saved while signed out. Attach it to this account or discard:
          </div>
          {legacyUnscoped.nwc && (
            <div className="flex items-center gap-2 flex-wrap">
              <span>NWC URI ({formatNwcHostLabel(legacyUnscoped.nwc.uri)})</span>
              <button
                type="button"
                data-testid="legacy-unscoped-nwc-claim"
                onClick={() => claimLegacyUnscoped('nwc')}
                className="px-2 py-0.5 rounded-md font-semibold cursor-pointer"
              >
                Use for this account
              </button>
              <button
                type="button"
                data-testid="legacy-unscoped-nwc-discard"
                onClick={() => discardLegacyUnscoped('nwc')}
                className="px-2 py-0.5 rounded-md cursor-pointer"
              >
                Discard
              </button>
            </div>
          )}
          {legacyUnscoped.swc && (
            <div className="flex items-center gap-2 flex-wrap">
              <span>SWC URI ({formatNwcHostLabel(legacyUnscoped.swc.uri)})</span>
              <button
                type="button"
                data-testid="legacy-unscoped-swc-claim"
                onClick={() => claimLegacyUnscoped('swc')}
                className="px-2 py-0.5 rounded-md font-semibold cursor-pointer"
              >
                Use for this account
              </button>
              <button
                type="button"
                data-testid="legacy-unscoped-swc-discard"
                onClick={() => discardLegacyUnscoped('swc')}
                className="px-2 py-0.5 rounded-md cursor-pointer"
              >
                Discard
              </button>
            </div>
          )}
        </div>
      )}

      {/* ============================================================
          GROUP 1: LIGHTNING (NWC · NIP-47 · External Wallet · Backup)
         ============================================================ */}
      <div className="rounded-[10px] border border-fw-outline-variant bg-fw-surface-1 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-fw-outline-variant bg-fw-surface-2/40 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap className="w-4 h-4 text-fw-zap-text shrink-0" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-fw-text">
              Lightning (NIP-47 NWC)
            </h3>
          </div>
          <span
            className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
              nwcUri ? 'bg-emerald-500/15 text-fw-success-text' : 'bg-fw-surface-2 text-fw-muted'
            }`}
          >
            {nwcUri ? 'Connected' : 'Not linked'}
          </span>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-xs text-fw-muted">
            Connect any spending-capped NWC wallet URI for 1-tap Lightning zaps across Feeds, Threads, and Live Streams.
          </p>

          <div className="flex gap-2">
            <input
              data-testid="nwc-uri-input"
              type="password"
              value={nwcInput}
              onChange={(e) => {
                setNwcInput(e.target.value)
                setNwcStatus(null)
              }}
              autoComplete="off"
              spellCheck={false}
              placeholder="nostr+walletconnect://…"
              className="flex-1 px-3 py-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs font-mono focus:outline-none focus:border-fw-primary"
            />
            <button
              data-testid="nwc-uri-save"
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
                invalidateNwcInspectionCache(nwcInput.trim())
                invalidateNwcInspectionCache(nwcUri)
                const savedOk = setNwcUri(nwcInput, nwcRememberDevice)
                setNwcStatus(
                  !savedOk
                    ? 'Could not persist the NWC wallet in browser storage (quota or private mode) — the session copy may be incomplete'
                    : nwcRememberDevice
                      ? 'NWC wallet saved on this device until you remove it'
                      : 'NWC wallet saved for this browser tab session',
                )
              }}
              className="px-3.5 py-2 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer"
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
                className="px-3 py-2 rounded-lg bg-fw-surface-2 hover:bg-red-500/20 text-xs text-fw-error-text cursor-pointer"
              >
                Remove
              </button>
            )}
          </div>

          <label className="flex items-center justify-between gap-3 text-xs px-3 py-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant/60 cursor-pointer">
            <div>
              <div className="font-medium text-fw-text">Remember NWC wallet on this device</div>
              <div className="text-[11px] text-fw-muted">
                {nwcRememberDevice
                  ? 'Persists across refreshes and restarts until removed.'
                  : 'Tab session only — clears when this tab closes.'}
              </div>
            </div>
            <input
              type="checkbox"
              checked={nwcRememberDevice}
              onChange={(e) => setNwcRememberDevice(e.target.checked)}
              className="accent-fw-primary"
            />
          </label>

          {nwcUsesLocalRelay && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 text-[11px] text-fw-warning-text">
              Local/LAN relay detected ({activeOrDraftNwc?.relay}). Use only on trusted local networks.
            </div>
          )}
          {nwcUri && nwcRememberDevice && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 text-[11px] text-fw-warning-text">
              Stored locally in this browser — use a spending-capped budget URI.
            </div>
          )}

          {/* Preferred Zap Method & External Lightning Wallet */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-fw-text-secondary">
                Preferred Zap Method
              </span>
              <select
                id="fw-setting-preferred-zap-method"
                value={preferredZapMethod}
                onChange={(e) => setPreferredZapMethod(e.target.value as PreferredZapMethod)}
                className="w-full px-2.5 py-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
              >
                <option value="auto">Auto (NWC → WebLN → External / QR)</option>
                <option value="nwc">NWC Wallet (NIP-47)</option>
                <option value="webln">Browser WebLN Extension</option>
                <option value="external">External Lightning Wallet App</option>
                <option value="qr">Show Invoice QR</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-fw-text-secondary inline-flex items-center gap-1">
                <ExternalLink className="w-3 h-3 text-fw-zap-text" />
                <span>External Lightning Wallet</span>
              </span>
              <select
                id="fw-setting-external-zap-wallet"
                value={externalZapWallet}
                onChange={(e) => setExternalZapWallet(e.target.value as ExternalZapWalletId)}
                className="w-full px-2.5 py-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
              >
                {EXTERNAL_ZAP_WALLETS.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {canEncryptBackup && (
            <div className="p-3 rounded-lg bg-fw-surface-0 border border-fw-outline-variant/60 space-y-2 text-xs">
              <div className="flex items-start gap-2">
                <Shield className="w-3.5 h-3.5 text-fw-accent-text shrink-0 mt-0.5" />
                <div>
                  <div className="font-medium text-fw-text">Encrypted NWC Relay Backup (NIP-44 / NIP-78)</div>
                  <p className="text-[11px] text-fw-muted mt-0.5">
                    Sync your NWC URI across browsers &amp; devices (encrypted to your own key).
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!hasValidNwc || backupBusy !== null}
                  onClick={async () => {
                    if (!signer || !hasValidNwc) return
                    setBackupBusy('publish')
                    setNwcStatus(null)
                    try {
                      const res = await publishNwcBackup(signer, nwcUri, writeRelays)
                      setNwcStatus(
                        `Encrypted NWC backup saved to ${res.okCount}/${res.totalRelays} relays`,
                      )
                    } catch (err) {
                      setNwcStatus(err instanceof Error ? err.message : 'Failed to back up NWC wallet')
                    } finally {
                      setBackupBusy(null)
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 disabled:opacity-45 text-fw-text font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {backupBusy === 'publish' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-accent-text" />
                  ) : (
                    <CloudUpload className="w-3.5 h-3.5 text-fw-accent-text" />
                  )}
                  Back up encrypted to relays
                </button>

                <button
                  type="button"
                  disabled={backupBusy !== null}
                  onClick={async () => {
                    if (!signer) return
                    setBackupBusy('restore')
                    setNwcStatus(null)
                    setFoundBackup(null)
                    try {
                      const backup = await fetchNwcBackup(signer, readRelays)
                      if (!backup) {
                        setNwcStatus('No encrypted NWC backup found on your read relays')
                      } else {
                        setFoundBackup(backup)
                      }
                    } catch (err) {
                      setNwcStatus(err instanceof Error ? err.message : 'Failed to check NWC backup')
                    } finally {
                      setBackupBusy(null)
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 disabled:opacity-45 text-fw-text font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {backupBusy === 'restore' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-accent-text" />
                  ) : (
                    <CloudDownload className="w-3.5 h-3.5 text-fw-accent-text" />
                  )}
                  Restore from relays
                </button>
              </div>

              {foundBackup && (
                <div className="p-2.5 rounded-lg bg-fw-surface-1 border border-fw-outline-variant flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <div className="font-semibold text-fw-text">
                      Encrypted backup found ({foundBackup.clientTag || 'Nostr'})
                    </div>
                    <div className="text-[11px] text-fw-muted">
                      Saved {formatRelativeTime(foundBackup.createdAt)} ago
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        setNwcUri(foundBackup.uri, nwcRememberDevice)
                        setFoundBackup(null)
                        setNwcStatus(
                          nwcRememberDevice
                            ? 'Restored NWC wallet from encrypted relay backup (saved on device)'
                            : 'Restored NWC wallet from encrypted relay backup (session only)',
                        )
                      }}
                      className="px-2.5 py-1 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary font-semibold cursor-pointer"
                    >
                      Restore wallet
                    </button>
                    <button
                      type="button"
                      onClick={() => setFoundBackup(null)}
                      className="px-2 py-1 rounded-lg bg-fw-surface-2 text-fw-muted hover:text-fw-text cursor-pointer"
                    >
                      Dismiss
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {nwcStatus && <p className="text-xs text-fw-accent-text">{nwcStatus}</p>}
        </div>
      </div>

      {/* ============================================================
          GROUP 2: SCRUPLE (SWC L1 · Receive Address · L2 eCash)
         ============================================================ */}
      <div className="rounded-[10px] border border-fw-outline-variant bg-fw-surface-1 overflow-hidden">
        <div className="px-4 py-2.5 border-b border-fw-outline-variant bg-fw-surface-2/40 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span aria-hidden="true" className="text-sm font-bold text-fw-accent-text leading-none">℈</span>
            <h3 className="text-xs font-bold uppercase tracking-wider text-fw-text">
              Scruple (SWC &amp; On-Chain)
            </h3>
          </div>
          <span
            className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${
              swcUri || savedScruple ? 'bg-emerald-500/15 text-fw-success-text' : 'bg-fw-surface-2 text-fw-muted'
            }`}
          >
            {swcUri ? 'SWC Connected' : savedScruple ? 'Receive Set' : 'Not linked'}
          </span>
        </div>

        <div className="p-4 space-y-3">
          <p className="text-xs text-fw-muted">
            Separate from Lightning NWC. Click <strong className="text-fw-accent-text">Pair with FireWisp</strong> in Scrapper Wallet while this tab is open to auto-fill your SWC URI.
          </p>

          <div className="flex gap-2">
            <input
              data-testid="swc-uri-input"
              type="password"
              value={swcInput}
              onChange={(e) => {
                setSwcInput(e.target.value)
                setSwcStatus(null)
              }}
              autoComplete="off"
              spellCheck={false}
              placeholder="nostr+walletconnect://… (Scruple L1 SWC)"
              className="flex-1 px-3 py-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs font-mono focus:outline-none focus:border-fw-primary"
            />
            <button
              data-testid="swc-uri-save"
              type="button"
              onClick={() => {
                if (!swcInput.trim()) {
                  setSwcUri('')
                  setSwcStatus('Cleared SWC connection')
                  return
                }
                try {
                  parseSWCUri(swcInput)
                } catch (err) {
                  setSwcStatus(
                    err instanceof Error && err.message
                      ? `Invalid SWC URI: ${err.message}`
                      : 'Invalid nostr+walletconnect:// SWC URI',
                  )
                  return
                }
                invalidateNwcInspectionCache(swcInput.trim())
                invalidateNwcInspectionCache(swcUri)
                const swcSavedOk = setSwcUri(swcInput, swcRememberDevice)
                setSwcStatus(
                  !swcSavedOk
                    ? 'Could not persist the SWC wallet in browser storage (quota or private mode)'
                    : swcRememberDevice
                      ? 'SWC wallet saved on this device until you remove it'
                      : 'SWC wallet saved for this browser tab session',
                )
              }}
              className="px-3.5 py-2 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer"
            >
              Save
            </button>
            {swcUri && (
              <button
                data-testid="swc-uri-remove"
                type="button"
                onClick={() => {
                  setSwcUri('')
                  setSwcInput('')
                  setSwcStatus('Removed SWC wallet')
                }}
                className="px-3 py-2 rounded-lg bg-fw-surface-2 hover:bg-red-500/20 text-xs text-fw-error-text cursor-pointer"
              >
                Remove
              </button>
            )}
          </div>

          <label className="flex items-center justify-between gap-3 text-xs px-3 py-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant/60 cursor-pointer">
            <div>
              <div className="font-medium text-fw-text">Remember SWC wallet on this device</div>
              <div className="text-[11px] text-fw-muted">
                {swcRememberDevice
                  ? 'Persists across refreshes and restarts until removed.'
                  : 'Tab session only — clears when this tab closes.'}
              </div>
            </div>
            <input
              type="checkbox"
              checked={swcRememberDevice}
              onChange={(e) => setSwcRememberDevice(e.target.checked)}
              className="accent-fw-primary"
            />
          </label>

          {swcUri && !swcRememberDevice && (
            <div
              className="p-2.5 rounded-lg bg-amber-500/10 text-[11px] text-fw-warning-text"
              data-testid="swc-session-only-note"
            >
              Session-only — clears when this tab closes; tick &quot;Remember SWC wallet on this device&quot; to keep it across sessions.
            </div>
          )}
          {swcUri && swcClientPubkey && (
            <div
              className="p-2.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant/60 text-[11px] text-fw-muted"
              data-testid="swc-client-pubkey"
            >
              Client <code className="font-mono text-fw-text">{swcClientPubkey.slice(0, 8)}…</code> — matches an <span className="font-semibold">active</span> row in Scrapper Wallet → Connections.
            </div>
          )}
          {swcUri && swcRememberDevice && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 text-[11px] text-fw-warning-text">
              Stored locally in this browser — use a spending-capped budget URI.
            </div>
          )}
          {swcLocalRelays.length > 0 && (
            <div
              data-testid="swc-local-relay-warning"
              className="p-2.5 rounded-lg bg-amber-500/10 text-[11px] text-fw-warning-text"
            >
              This SWC URI uses a local or LAN relay ({swcLocalRelays.join(', ')}). SWC requires public wss:// relays — saving will be rejected.
            </div>
          )}
          {swcStatus && <p className="text-xs text-fw-accent-text">{swcStatus}</p>}

          <label className="block space-y-1">
            <span className="block text-[11px] font-medium text-fw-text-secondary">
              Preferred Scrap Method (Scruple ℈)
            </span>
            <select
              id="fw-setting-preferred-scrap-method"
              value={preferredScrapMethod}
              onChange={(e) => setPreferredScrapMethod(e.target.value as PreferredScrapMethod)}
              className="w-full px-2.5 py-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
            >
              <option value="auto">Auto (SWC URI → Local Extension → QR)</option>
              <option value="local">Local Extension (window.scruple)</option>
              <option value="swc">Scruple Wallet Connect (SWC URI)</option>
            </select>
          </label>

          {/* Scruple Receive Address (NIP-A3) */}
          <div className="p-3 rounded-lg bg-fw-surface-0 border border-fw-outline-variant/60 space-y-2 text-xs">
            <div className="flex items-start gap-2">
              <QrCode className="w-3.5 h-3.5 text-fw-accent-text shrink-0 mt-0.5" />
              <div>
                <div className="font-medium text-fw-text">Scruple Receive Address (NIP-A3 · kind 10133)</div>
                <p className="text-[11px] text-fw-muted mt-0.5">
                  Publish your <span className="font-mono">xsl1…</span> address so viewers can send Scruple via SQR or SWC.
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="fw-setting-scruple-address"
                type="text"
                value={scrupleInput}
                onChange={(e) => {
                  setScrupleInput(e.target.value)
                  setScrupleStatus(null)
                }}
                disabled={!signer?.canSign || !pubkey || scrupleSaving}
                placeholder={scrupleLoading ? 'Loading saved NIP-A3 address…' : 'xsl1p… or xsl1z…'}
                spellCheck={false}
                aria-label="Scruple Receive Address"
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-fw-text font-mono text-[11px] focus:outline-none focus:border-fw-primary disabled:opacity-60"
              />
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  disabled={!signer?.canSign || !pubkey || scrupleSaving}
                  onClick={async () => {
                    if (!signer?.canSign || !pubkey) return
                    const trimmed = scrupleInput.trim()
                    if (trimmed && !sanitizeScrupleAddress(trimmed)) {
                      setScrupleStatus('Error: Address must be a valid xsl1… / txsl1… / dxsl1… address.')
                      return
                    }
                    setScrupleSaving(true)
                    setScrupleStatus(null)
                    try {
                      const res = await publishScruplePaymentTarget({
                        pubkey,
                        scrupleAddress: trimmed,
                        signer,
                        readRelays: [...new Set([FIREWISP_RELAY, ...readRelays])],
                        writeRelays: [...new Set([FIREWISP_RELAY, ...writeRelays])],
                        existingEvent: latestPaymentEvent,
                      })
                      setLatestPaymentEvent(res.event)
                      useScrupleStore.getState().setScrupleAddress(pubkey, res.address)
                      const nextAddr = res.address || ''
                      setSavedScruple(nextAddr)
                      setScrupleInput(nextAddr)
                      setScrupleStatus(
                        nextAddr
                          ? `Saved Scruple address to ${res.okCount}/${res.totalRelays} relays.`
                          : `Cleared Scruple address on ${res.okCount}/${res.totalRelays} relays.`,
                      )
                    } catch (err) {
                      setScrupleStatus(
                        `Error: ${err instanceof Error ? err.message : 'Failed to publish Scruple address.'}`,
                      )
                    } finally {
                      setScrupleSaving(false)
                    }
                  }}
                  className="px-3 py-2 rounded-lg bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  {scrupleSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  {scrupleSaving ? 'Saving…' : 'Save'}
                </button>
                {savedScruple && (
                  <button
                    type="button"
                    disabled={!signer?.canSign || !pubkey || scrupleSaving}
                    onClick={async () => {
                      if (!signer?.canSign || !pubkey) return
                      setScrupleSaving(true)
                      setScrupleStatus(null)
                      try {
                        const res = await publishScruplePaymentTarget({
                          pubkey,
                          scrupleAddress: '',
                          signer,
                          readRelays: [...new Set([FIREWISP_RELAY, ...readRelays])],
                          writeRelays: [...new Set([FIREWISP_RELAY, ...writeRelays])],
                          existingEvent: latestPaymentEvent,
                        })
                        setLatestPaymentEvent(res.event)
                        useScrupleStore.getState().setScrupleAddress(pubkey, res.address)
                        setSavedScruple('')
                        setScrupleInput('')
                        setScrupleStatus(`Cleared Scruple address on ${res.okCount}/${res.totalRelays} relays.`)
                      } catch (err) {
                        setScrupleStatus(
                          `Error: ${err instanceof Error ? err.message : 'Failed to clear Scruple address.'}`,
                        )
                      } finally {
                        setScrupleSaving(false)
                      }
                    }}
                    className="px-2.5 py-2 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 disabled:opacity-50 text-fw-text-secondary text-xs font-medium cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            {!signer?.canSign && (
              <p className="text-[11px] text-fw-muted">
                Sign in with a signing method (NIP-07, Bunker, or key) to publish a Scruple address.
              </p>
            )}
            {scrupleStatus && (
              <p
                className={`text-[11px] ${
                  scrupleStatus.startsWith('Error:') ? 'text-fw-error-text' : 'text-fw-success-text'
                }`}
              >
                {scrupleStatus}
              </p>
            )}
          </div>

          {/* Scruple L2 eCash (SIP-0002) slot */}
          <div
            aria-disabled="true"
            className="p-3 rounded-lg bg-fw-surface-0/70 border border-fw-outline-variant/50 opacity-65 space-y-1.5 text-xs select-none"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-fw-text-secondary">Scruple L2 (eCash — SIP-0002)</span>
              <span className="px-2 py-0.5 rounded-md bg-fw-surface-2 text-[10px] font-semibold text-fw-muted shrink-0">
                Coming soon
              </span>
            </div>
            <p className="text-[11px] text-fw-muted">
              Federated Scruple eCash (<span className="font-mono">scashA…</span>) routed via Scrapper Wallet once SWC eCash lands.
            </p>
          </div>
        </div>
      </div>

      {/* Live NIP-47 Capability Status Strip (NWC & SWC) */}
      {(windowScrupleDetected || nwcUri || swcUri) && (() => {
        const scrupleCap = swcUri ? swcCapabilities : nwcUri ? nwcCapabilities : null
        const lightningCap = nwcUri ? nwcCapabilities : swcUri ? swcCapabilities : null
        const checking =
          (Boolean(swcUri) && swcCapabilities?.state === 'checking') ||
          (Boolean(nwcUri) && nwcCapabilities?.state === 'checking')
        const errorText =
          (scrupleCap?.state === 'error' ? scrupleCap.message : null) ||
          (lightningCap?.state === 'error' ? lightningCap.message : null)
        return (
          <div
            className="flex flex-wrap items-center gap-2 text-[11px]"
            data-testid="scruple-swc-capabilities"
          >
            {windowScrupleDetected && (
              <span className="px-2 py-0.5 rounded-md bg-fw-surface-2 text-fw-accent-text">
                window.scruple detected
              </span>
            )}
            {checking && (
              <span className="text-fw-muted">Checking wallet capabilities (kind:13194)…</span>
            )}
            {scrupleCap?.state === 'ok' && (
              <span
                className={
                  scrupleCap.scrupleL1
                    ? 'px-2 py-0.5 rounded-md bg-emerald-500/15 text-fw-success-text'
                    : 'px-2 py-0.5 rounded-md bg-fw-surface-2 text-fw-muted'
                }
              >
                {scrupleCap.scrupleL1 ? 'Scruple L1 ✓' : 'Scruple L1 —'}
              </span>
            )}
            {lightningCap?.state === 'ok' && (
              <span
                className={
                  lightningCap.lightning
                    ? 'px-2 py-0.5 rounded-md bg-emerald-500/15 text-fw-success-text'
                    : 'px-2 py-0.5 rounded-md bg-fw-surface-2 text-fw-muted'
                }
              >
                {lightningCap.lightning ? 'Lightning ✓' : 'Lightning —'}
              </span>
            )}
            {errorText && <span className="text-fw-muted">Capability check: {errorText}</span>}
          </div>
        )
      })()}

      {/* ============================================================
          GROUP 3: CASHU ECASH (NIP-60 / NIP-61 Nutzaps)
         ============================================================ */}
      <div
        aria-disabled="true"
        data-testid="cashu-wallet-placeholder"
        className="rounded-[10px] border border-fw-outline-variant bg-fw-surface-1/70 opacity-75 overflow-hidden select-none"
      >
        <div className="px-4 py-2.5 border-b border-fw-outline-variant bg-fw-surface-2/30 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Coins className="w-4 h-4 text-fw-muted shrink-0" />
            <h3 className="text-xs font-bold uppercase tracking-wider text-fw-text-secondary">
              Cashu eCash (NIP-60 / NIP-61)
            </h3>
          </div>
          <span className="px-2 py-0.5 rounded-md bg-fw-surface-2 text-[10px] font-semibold text-fw-muted">
            Coming soon
          </span>
        </div>
        <div className="p-4 space-y-2.5 text-xs">
          <p className="text-fw-muted">
            Configure Cashu mints for encrypted NIP-60 wallet state and private NIP-61 Nutzaps.
          </p>
          <input
            type="text"
            disabled
            readOnly
            value=""
            placeholder="https://mint.example.com (Cashu mint URL — coming soon)"
            aria-label="Cashu eCash mint URL (coming soon)"
            className="w-full px-3 py-2 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-fw-muted font-mono text-[11px] cursor-not-allowed"
          />
        </div>
      </div>

      <div className="pt-1 text-[11px] text-fw-muted">
        Wallet &amp; protocol links:{' '}
        <a
          href="https://scrapper.firewisp.de"
          target="_blank"
          rel="noopener noreferrer"
          className="text-fw-accent-text hover:underline"
        >
          Scrapper Wallet
        </a>{' '}
        ·{' '}
        <a
          href="https://scruplewalletconnect.firewisp.de"
          target="_blank"
          rel="noopener noreferrer"
          className="text-fw-accent-text hover:underline"
        >
          SWC Protocol
        </a>
      </div>
    </SettingsSection>
  )
}
