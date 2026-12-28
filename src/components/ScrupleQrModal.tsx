import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import QRCode from 'qrcode'
import { Check, Copy, QrCode, Send, X } from 'lucide-react'
import { FirewispScrupleProvider, type SwcClientLike } from '../lib/nostr/scrupleProvider'
import { inspectNwcConnectionCached } from '../lib/nostr/scrupleSwc'
import { formatXsl } from '../lib/nostr/swc-core/index'
import { useSettingsStore } from '../lib/store/useSettingsStore'

interface ScrupleQrModalProps {
  recipientName: string
  scrupleAddress: string
  recipientPubkey?: string
  noteId?: string
  /** Called once a Scrap reaches mempool/confirmed (publish the kind:9323 receipt, if signed in). */
  onScrapSettled?: (info: { txid: string; vout: number; amountGrains: string; memo?: string }) => Promise<void> | void
  onClose: () => void
  /** Injected for tests; defaults to a provider reading the SWC URI from settings. */
  provider?: FirewispScrupleProvider
  /** Injected for tests; the factory used when the modal builds its own provider. */
  createSwcClient?: (uri: string) => SwcClientLike
  /**
   * 'qr'    — address QR / copy-address only (the "give" dialog)
   * 'scrap' — send XSL to this recipient only (the "send" dialog)
   * 'both'  — legacy combined dialog (kept as the default for existing callers/tests)
   */
  mode?: 'both' | 'qr' | 'scrap'
}

/** Preset grain amounts for the Scrap form (5000 grains is the dust relay floor = 0.00005 XSL). */
const GRAIN_PRESETS = [5000, 10000, 15000, 20000, 25000] as const
const MIN_SCRAP_GRAINS = 5000n
const MAX_SAFE_GRAINS = BigInt(Number.MAX_SAFE_INTEGER)

type PayState = 'idle' | 'paying' | 'unsure' | 'settled' | 'error'

/** Portaled modal displaying a recipient's Scruple L1 address QR barcode, copy button, and
 *  (when a wallet is connected via SWC URI or window.scruple) a 1-click Scrap form. */
export function ScrupleQrModal({
  recipientName,
  scrupleAddress,
  recipientPubkey,
  noteId,
  onScrapSettled,
  onClose,
  provider,
  createSwcClient,
  mode = 'both',
}: ScrupleQrModalProps) {
  const showQr = mode !== 'scrap'
  const showScrap = mode !== 'qr'
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [qrError, setQrError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState<string | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const nwcUri = useSettingsStore((s) => s.nwcUri)
  const swcUriSetting = useSettingsStore((s) => s.swcUri)
  const preferredScrapMethod = useSettingsStore((s) => s.preferredScrapMethod)
  // Dedicated SWC URI first; legacy single-field users keep working because the NWC field is
  // still inspected (only routed to Scraps when its kind:13194 advertises scruple_l1).
  const candidateUri = swcUriSetting || nwcUri
  // Rail-cross-firing fix: the saved URI is routed to the SWC provider ONLY when a cached
  // kind:13194 inspection confirms it speaks `scruple_l1`. A Lightning-only NWC wallet
  // (Lightning-only NIP-47 wallets) never receives `pay_scruple` and never shadows `window.scruple`:
  // getSwcUri returns null so the provider falls back to `window.scruple` or the static QR.
  const swcAllowedRef = useRef(false)
  const [swcAllowed, setSwcAllowed] = useState(false)
  const [backendKind, setBackendKind] = useState<'swc' | 'window' | null>(null)
  const [amountGrains, setAmountGrains] = useState('')
  const [memo, setMemo] = useState('')
  const [payState, setPayState] = useState<PayState>('idle')
  const [payMessage, setPayMessage] = useState<string | null>(null)
  const [paidTxid, setPaidTxid] = useState<string | null>(null)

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

  const providerInstance = useMemo(
    () =>
      provider ??
      new FirewispScrupleProvider({
        getSwcUri: () =>
          swcAllowedRef.current
            ? useSettingsStore.getState().swcUri || useSettingsStore.getState().nwcUri
            : null,
        ...(createSwcClient ? { createClient: createSwcClient } : {}),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [provider, createSwcClient],
  )

  // Inspect (cached/shared with WalletSection) whether the saved NWC URI speaks scruple_l1.
  useEffect(() => {
    swcAllowedRef.current = false
    setSwcAllowed(false)
    if (!candidateUri) return
    let active = true
    void inspectNwcConnectionCached(candidateUri)
      .then((res) => {
        if (!active) return
        swcAllowedRef.current = res.ok && res.supportsScrupleL1
        setSwcAllowed(swcAllowedRef.current)
      })
      .catch(() => {
        if (!active) return
        swcAllowedRef.current = false
        setSwcAllowed(false)
      })
    return () => {
      active = false
    }
  }, [candidateUri])

  // Provider routing priority: paired SWC URI (scruple_l1 only) -> window.scruple -> static-QR only.
  useEffect(() => {
    try {
      const backend = providerInstance.getActiveBackend(preferredScrapMethod)
      setBackendKind(backend ? backend.kind : null)
    } catch {
      setBackendKind(null)
    }
  }, [providerInstance, candidateUri, swcAllowed, preferredScrapMethod])

  // Unmount cleanup: closing the modal always closes SWC relay sockets and zeroes the
  // SWC client secret (only for provider instances the modal owns).
  useEffect(() => {
    return () => {
      if (!provider) providerInstance.disconnectSWC()
    }
  }, [provider, providerInstance])

  // Resume an "unsure" Scrap for this recipient address after a page reload
  // (the pending record persists in sessionStorage; reconciliation is safe to resume).
  const resumedForRef = useRef<string | null>(null)
  useEffect(() => {
    if (resumedForRef.current === scrupleAddress) return
    resumedForRef.current = scrupleAddress
    const pending = providerInstance.getUnreconciledScraps().find((r) => r.address === scrupleAddress)
    if (!pending) return
    setPayState('unsure')
    setPaidTxid(pending.txid ?? null)
    setPayMessage('On its way (reconciling…)')
    let active = true
    void providerInstance
      .reconcileUnsure(pending.idempotencyKey, () => {}, { intervalMs: 3_000, maxAttempts: 20, preferred: preferredScrapMethod })
      .then((final) => {
        if (!active) return
        if (final && (final.status === 'mempool' || final.status === 'confirmed')) {
          void settle(
          final.txid ?? pending.txid ?? '',
          final.vout ?? pending.vout ?? 0,
          final.amount_grains ?? pending.amountGrains,
          pending.memo,
        )
        } else if (final && final.status === 'failed') {
          setPayState('error')
          setPayMessage('Payment failed on chain. You can try a new Scrap.')
        } else {
          setPayMessage('Still reconciling… check your wallet before sending another Scrap.')
        }
      })
    return () => {
      active = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [providerInstance, scrupleAddress])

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

  const settle = async (txid: string, vout: number, amountGrains: string, memoText?: string) => {
    setPayState('settled')
    setPaidTxid(txid || null)
    setPayMessage('Scrap sent.')
    if (!onScrapSettled) return
    try {
      const cleanMemo = (memoText ?? '').trim()
      await onScrapSettled({ txid, vout, amountGrains, ...(cleanMemo ? { memo: cleanMemo } : {}) })
      setPayMessage('Scrap sent — Scrap receipt published.')
    } catch (e) {
      setPayMessage(
        `Scrap sent, but the receipt could not be published: ${e instanceof Error ? e.message : String(e)}`,
      )
    }
  }

  const payWithWallet = async () => {
    setPayMessage(null)
    setPaidTxid(null)
    const cleaned = amountGrains.trim()
    if (!cleaned) {
      setPayState('error')
      setPayMessage('Enter an amount in grains.')
      return
    }
    if (!/^\d+$/.test(cleaned)) {
      setPayState('error')
      setPayMessage('Enter a whole number of grains.')
      return
    }
    const grains = BigInt(cleaned)
    if (grains < MIN_SCRAP_GRAINS) {
      setPayState('error')
      setPayMessage('Minimum is 5,000 grains (dust relay floor).')
      return
    }
    if (grains > MAX_SAFE_GRAINS) {
      setPayState('error')
      setPayMessage('Amount is too large.')
      return
    }
    setPayState('paying')
    setPayMessage('Waiting for your wallet… (Scrapper Wallet must be unlocked and the SWC URI must match an active pairing)')
    try {
      const rec = await providerInstance.sendScrap({
        recipientPubkey,
        address: scrupleAddress,
        amountGrains: grains.toString(10),
        memo: memo.trim() || undefined,
        noteId,
        preferred: preferredScrapMethod,
      })
      if (rec.status === 'mempool') {
        await settle(rec.txid ?? '', rec.vout ?? 0, rec.amountGrains, memo.trim() || undefined)
        return
      }
      // "unsure": the signed payment may be on its way — reconcile via lookup_payment, never retry blind.
      setPayState('unsure')
      setPayMessage('On its way (reconciling…)')
      const final = await providerInstance.reconcileUnsure(rec.idempotencyKey, () => {}, {
        intervalMs: 3000,
        maxAttempts: 20,
      })
      if (final && (final.status === 'mempool' || final.status === 'confirmed')) {
        await settle(
          final.txid ?? rec.txid ?? '',
          final.vout ?? rec.vout ?? 0,
          final.amount_grains ?? rec.amountGrains,
          memo.trim() || undefined,
        )
      } else if (final && final.status === 'failed') {
        setPayState('error')
        setPayMessage('Payment failed on chain. You can try a new Scrap.')
      } else {
        setPayState('unsure')
        setPayMessage(
          'Still reconciling… your payment may still confirm. Reloading this page will resume reconciliation.',
        )
      }
    } catch (e) {
      const code = (e as { code?: string } | null)?.code
      const raw = e instanceof Error ? e.message : String(e)
      const timedOut = /timed out/i.test(raw)
      setPayState('error')
      setPayMessage(
        timedOut
          ? 'No reply from your wallet (timed out). Check that Scrapper Wallet is unlocked, and that the SWC URI in Settings → Wallets & Payment Addresses matches an ACTIVE pairing in the wallet (revoked/deleted pairings are silently ignored) — then try again.'
          : code
            ? `${code}: ${raw}`
            : raw,
      )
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
        aria-label={mode === 'scrap' ? 'Scrap with Scruple (XSL)' : 'Scruple address QR'}
        className="w-full max-w-sm rounded-2xl bg-fw-surface-1 border border-fw-outline-variant p-5 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            {showQr ? (
              <QrCode className="w-5 h-5 text-fw-accent-text shrink-0" />
            ) : (
              <span aria-hidden="true" className="text-fw-accent-text text-lg leading-none shrink-0 font-semibold">
                ℈
              </span>
            )}
            <h2 className="font-semibold text-sm text-fw-text truncate">
              {mode === 'scrap' ? `Scrap · ${recipientName}` : `Scruple Address · ${recipientName}`}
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

        {showQr && (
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
        )}

        <code
          className="block w-full text-[11px] font-mono text-fw-text bg-fw-surface-0 px-2.5 py-2 rounded-lg border border-fw-outline-variant overflow-hidden text-ellipsis whitespace-nowrap select-all"
          title={scrupleAddress}
        >
          {scrupleAddress}
        </code>

        {showScrap && backendKind && (
          <div
            className="rounded-xl bg-fw-surface-0 border border-fw-outline-variant p-3 space-y-2"
            data-testid="scruple-scrap-pay"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-fw-text">Scrap with connected wallet</h3>
              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-fw-surface-2 border border-fw-outline-variant text-fw-accent-text">
                {backendKind === 'swc' ? 'SWC URI' : 'window.scruple'}
              </span>
            </div>
            <div>
              <div className="text-[10px] uppercase tracking-wide text-fw-muted mb-1">Amount (grains)</div>
              <div className="flex flex-wrap gap-1.5" data-testid="scrap-grain-presets">
                {GRAIN_PRESETS.map((g) => (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={amountGrains === String(g)}
                    onClick={() => setAmountGrains(String(g))}
                    className={`px-2 py-1 rounded-lg text-[11px] font-semibold border cursor-pointer tabular-nums ${
                      amountGrains === String(g)
                        ? 'bg-fw-primary/20 border-fw-primary text-fw-accent-text'
                        : 'bg-fw-surface-2 border-fw-outline-variant text-fw-text hover:bg-fw-surface-3'
                    }`}
                  >
                    {g === 5000 ? '5000 (min)' : String(g)}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                aria-label="Scrap amount in grains"
                placeholder="Grains"
                value={amountGrains}
                onChange={(e) => setAmountGrains(e.target.value.replace(/[^0-9]/g, ''))}
                className="w-28 px-2.5 py-2 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary"
              />
              <input
                type="text"
                aria-label="Scrap memo"
                placeholder="Memo (optional)"
                value={memo}
                onChange={(e) => setMemo(e.target.value)}
                className="flex-1 min-w-0 px-2.5 py-2 rounded-lg bg-fw-surface-1 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary"
              />
            </div>
            {/^\d+$/.test(amountGrains) && amountGrains !== '' && (
              <p className="text-[11px] text-fw-muted tabular-nums" data-testid="scrap-grains-xsl">
                <span className="text-fw-text font-semibold">
                  {amountGrains.replace(/\B(?=(\d{3})+(?!\d))/g, ',')} grains = {formatXsl(BigInt(amountGrains))} XSL
                </span>
                <br />
                <span className="text-[10px]">1 XSL = 100,000,000 grains · minimum 5,000 grains</span>
              </p>
            )}
            {amountGrains !== '' && !/^\d+$/.test(amountGrains) && (
              <p className="text-[11px] text-fw-error-text">Grains must be a whole number.</p>
            )}
            <button
              type="button"
              onClick={() => void payWithWallet()}
              disabled={payState === 'paying' || payState === 'unsure'}
              className="w-full px-3 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-60 text-fw-on-primary text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>
                {payState === 'paying'
                  ? 'Sending…'
                  : payState === 'unsure'
                    ? 'On its way (reconciling…)'
                    : 'Send Scrap'}
              </span>
            </button>
            {payMessage && (
              <p
                role="status"
                className={
                  payState === 'error'
                    ? 'text-[11px] text-fw-error-text break-words'
                    : 'text-[11px] text-fw-muted break-words'
                }
              >
                {payMessage}
              </p>
            )}
            {paidTxid && (
              <p className="text-[11px] font-mono text-fw-text break-all">txid: {paidTxid}</p>
            )}
          </div>
        )}

        {showScrap && !backendKind && (
          <div
            className="rounded-xl bg-fw-surface-0 border border-fw-outline-variant p-3 text-[11px] text-fw-muted leading-relaxed"
            data-testid="scruple-no-wallet"
          >
            {preferredScrapMethod === 'swc' ? (
              <>
                Scrap method is set to <strong className="text-fw-text">Scruple Wallet Connect (SWC)</strong>, but no
                SWC URI is configured. Paste one in Settings → Wallets &amp; Payment Addresses — this mode never falls
                back to the local extension.
              </>
            ) : (
              <>
                No Scruple wallet connected yet. Open the Scrapper Wallet extension (unlocked) for
                <code className="mx-1">window.scruple</code>, or paste a Scruple Wallet Connect (SWC) URI in Settings
                → Wallets &amp; Payment Addresses.
              </>
            )}
          </div>
        )}

        {showQr && (
          <p className="text-[11px] text-fw-muted leading-relaxed">
            Scan with your Scruple wallet or copy the address to sign &amp; pay (unverified
            on-chain send).
          </p>
        )}

        {copyError && <p className="text-[11px] text-fw-error-text">{copyError}</p>}

        {showQr && (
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
        )}
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : null
}
