import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import QRCode from 'qrcode'
import { Check, Copy, ExternalLink, Loader2, QrCode, Wallet, X, Zap } from 'lucide-react'
import { FIREWISP_RELAY } from '../lib/constants'
import { fmtGrainsK } from '../lib/store/useScrapStore'
import { formatUsd, getBtcUsdPrice, grinderZapSats } from '../lib/btcPrice'
import { ZapModal } from './ZapModal'
import {
  buildExternalWalletUri,
  getExternalWalletDef,
  openExternalWalletUri,
} from '../lib/nostr/externalWallets'
import {
  payInvoiceWithNwc,
  payInvoiceWithWebln,
  requestZapInvoice,
  ZapSignerError,
} from '../lib/nostr/nip57'
import { nostrPool } from '../lib/nostr/pool'
import { stripTrackingParamsInText } from '../lib/nostr/urlClean'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useLiveStore } from '../lib/store/useLiveStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useWeblnAvailable } from '../hooks/useWeblnAvailable'

interface StreamZapBarProps {
  recipientPubkey: string
  recipientName: string
  lud16?: string
  scrupleAddress?: string
  eventId?: string
  eventATag?: string
  /** Opens the Scrap dialog (℈, SWC/window.scruple) for the stream host. */
  onScrap?: () => void
  /** kind:9323 receipt count on the host's addressable coordinate (lights the ℈). */
  scrapCount?: number
  /** Total grains across those receipts — shown in k-notation next to ℈. */
  scrapTotalGrains?: string
  /** True when one of the receipts is authored by the signed-in user. */
  scrapMine?: boolean
}

const STREAM_ZAP_PRESETS = [21, 58, 69, 121]

export function StreamZapBar({
  recipientPubkey,
  recipientName,
  lud16,
  scrupleAddress,
  eventId,
  eventATag,
  onScrap,
  scrapCount = 0,
  scrapTotalGrains,
  scrapMine = false,
}: StreamZapBarProps) {
  const signer = useAuthStore((s) => s.signer)
  const nwcUri = useSettingsStore((s) => s.nwcUri)
  const externalZapWallet = useSettingsStore((s) => s.externalZapWallet)
  const preferredZapMethod = useSettingsStore((s) => s.preferredZapMethod)
  const relays = useSettingsStore((s) => s.relays)
  const strictRelayOnly = useSettingsStore((s) => s.strictRelayOnly)
  const activeChatRelays = useLiveStore((s) => s.activeChatRelays)

  const zapRelays = useMemo(
    () =>
      [
        ...new Set([
          ...(strictRelayOnly ? [] : [FIREWISP_RELAY]),
          ...activeChatRelays,
          ...relays.filter((r) => r.read).map((r) => r.url),
        ]),
      ].slice(0, 8),
    [activeChatRelays, relays, strictRelayOnly],
  )

  const [amountInput, setAmountInput] = useState('21')
  const [comment, setComment] = useState('')
  const [busyMode, setBusyMode] = useState<'nwc' | 'webln' | 'external' | 'qr' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [signerErrorFallback, setSignerErrorFallback] = useState(false)
  const [invoice, setInvoice] = useState<string | null>(null)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [lastPaidSats, setLastPaidSats] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)
  const [scrupleQrOpen, setScrupleQrOpen] = useState(false)
  const [scrupleQrDataUrl, setScrupleQrDataUrl] = useState<string | null>(null)
  const [scrupleCopied, setScrupleCopied] = useState(false)

  const paidTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const scrupleCopyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const backfillTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const targetGenRef = useRef(0)
  // Synchronous in-flight lock (busyMode state lags a re-render → double click = double zap).
  const inflightRef = useRef(false)
  const [grinderBusy, setGrinderBusy] = useState(false)
  const [grinder, setGrinder] = useState<{ sats: number; usd: number; manual?: boolean } | null>(
    null,
  )
  const [manualPriceOpen, setManualPriceOpen] = useState(false)
  const [manualPriceInput, setManualPriceInput] = useState('')
  const hasWebln = useWeblnAvailable()

  const parsedAmount = parseInt(amountInput, 10)
  const validAmount = Number.isFinite(parsedAmount) && parsedAmount >= 1 ? parsedAmount : 0

  // Reset invoice & transient state whenever the target stream / Watch With tab changes.
  // Audit run-2 lb7.target-effect-misses-grinder-state: also reset GrinderZap / manual-price
  // state, restore the default amount (never '' — that disables the quick-zap buttons), and
  // release the in-flight lock so a hung WebLN promise can never leave the bar bricked.
  useEffect(() => {
    targetGenRef.current += 1
    inflightRef.current = false
    setInvoice(null)
    setQrDataUrl(null)
    setError(null)
    setSignerErrorFallback(false)
    setLastPaidSats(null)
    setBusyMode(null)
    setScrupleQrOpen(false)
    setScrupleQrDataUrl(null)
    setScrupleCopied(false)
    setGrinder(null)
    setGrinderBusy(false)
    setManualPriceOpen(false)
    setManualPriceInput('')
    setAmountInput('21')
    setComment('')
  }, [recipientPubkey, eventATag, lud16, scrupleAddress])

  useEffect(() => {
    return () => {
      targetGenRef.current += 1
      if (paidTimerRef.current) clearTimeout(paidTimerRef.current)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      if (scrupleCopyTimerRef.current) clearTimeout(scrupleCopyTimerRef.current)
      if (backfillTimerRef.current) clearTimeout(backfillTimerRef.current)
    }
  }, [])

  useEffect(() => {
    if (!invoice) {
      setQrDataUrl(null)
      return
    }
    let cancelled = false
    void QRCode.toDataURL(`LIGHTNING:${invoice.toUpperCase()}`, {
      width: 260,
      margin: 4,
      errorCorrectionLevel: 'L',
      color: { dark: '#000000', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url)
      })
      .catch(() => {
        if (!cancelled) setQrDataUrl(null)
      })
    return () => {
      cancelled = true
    }
  }, [invoice])

  useEffect(() => {
    if (!scrupleQrOpen || !scrupleAddress) {
      setScrupleQrDataUrl(null)
      return
    }
    let cancelled = false
    void QRCode.toDataURL(scrupleAddress, {
      width: 260,
      margin: 4,
      errorCorrectionLevel: 'M',
      color: { dark: '#000000', light: '#ffffff' },
    })
      .then((url) => {
        if (!cancelled) setScrupleQrDataUrl(url)
      })
      .catch(() => {
        if (!cancelled) setScrupleQrDataUrl(null)
      })
    return () => {
      cancelled = true
    }
  }, [scrupleQrOpen, scrupleAddress])

  /** After a successful zap (inline or via the GrinderZap modal), poll for the kind:9735 receipt
   *  and fold freshly discovered zap receipts into the live stream's zap totals. */
  const scheduleZapReceiptBackfill = (paidAt: number, queryListSource: readonly string[]) => {
    if (!eventATag) return
    const targetCoord = eventATag
    const cleanEventId =
      eventId && /^[0-9a-f]{64}$/i.test(eventId) ? eventId.toLowerCase() : null
    const queryList = [...queryListSource]
    if (backfillTimerRef.current) clearTimeout(backfillTimerRef.current)
    backfillTimerRef.current = setTimeout(() => {
      backfillTimerRef.current = null
      const queries = [
        nostrPool
          .queryFast(
            queryList,
            { kinds: [9735], '#a': [targetCoord], since: paidAt - 15, limit: 15 },
            { maxWaitMs: 3000, eoseGraceMs: 300 },
          )
          .catch(() => []),
      ]
      if (cleanEventId) {
        queries.push(
          nostrPool
            .queryFast(
              queryList,
              { kinds: [9735], '#e': [cleanEventId], since: paidAt - 15, limit: 15 },
              { maxWaitMs: 3000, eoseGraceMs: 300 },
            )
            .catch(() => []),
        )
      }
      void Promise.all(queries)
        .then((batches) => {
          const merged = batches.flat()
          if (merged.length > 0) {
            useLiveStore.getState().ingestLiveZapEvents(targetCoord, merged)
          }
        })
        .catch(() => {})
    }, 2500)
  }

  const handleZap = async (
    mode: 'nwc' | 'webln' | 'external' | 'qr',
    opts?: { anonymous?: boolean },
  ) => {
    if (!lud16 || busyMode || inflightRef.current || validAmount < 1) return
    const gen = targetGenRef.current
    const targetName = recipientName
    const zapAmt = validAmount
    setScrupleQrOpen(false)
    setError(null)
    setSignerErrorFallback(false)
    inflightRef.current = true
    setBusyMode(mode)
    try {
      const pr =
        mode !== 'qr' && invoice && !opts?.anonymous
          ? invoice
          : await requestZapInvoice({
              lud16,
              amountSats: zapAmt,
              recipientPubkey,
              eventId,
              eventATag,
              comment: stripTrackingParamsInText(comment.trim()).text,
              relays: zapRelays,
              signer: opts?.anonymous ? null : signer,
            })

      if (gen !== targetGenRef.current) return

      if (mode === 'qr') {
        setInvoice(pr)
        return
      }

      if (mode === 'external') {
        setInvoice(pr)
        const uri = buildExternalWalletUri(externalZapWallet, pr)
        if (!uri) {
          throw new Error('Could not build deep link for the generated invoice.')
        }
        openExternalWalletUri(uri)
        return
      }

      if (mode === 'webln') {
        await payInvoiceWithWebln(pr)
      } else {
        await payInvoiceWithNwc(nwcUri, pr)
      }

      if (gen !== targetGenRef.current) return

      scheduleZapReceiptBackfill(Math.floor(Date.now() / 1000), zapRelays)

      setInvoice(null)
      setQrDataUrl(null)
      setComment('')
      setLastPaidSats(zapAmt)
      useNostrStore
        .getState()
        .setToast(`Zapped ${zapAmt.toLocaleString()} sats to ${targetName} ⚡`)
      if (paidTimerRef.current) clearTimeout(paidTimerRef.current)
      paidTimerRef.current = setTimeout(() => {
        paidTimerRef.current = null
        setLastPaidSats(null)
      }, 3500)
    } catch (err) {
      if (gen === targetGenRef.current) {
        setError(err instanceof Error ? err.message : String(err))
        setSignerErrorFallback(
          Boolean(
            nwcUri &&
              !opts?.anonymous &&
              (err instanceof ZapSignerError ||
                (err instanceof Error && (err as Error & { code?: string }).code === 'ZAP_SIGNER_ERROR')),
          ),
        )
      }
    } finally {
      // Audit run-2 lb6.webln-no-timeout-hang-bricks-bar: a stale promise (old target generation)
      // must never clear the lock/busy state belonging to a NEW payment on the new target.
      if (gen === targetGenRef.current) {
        inflightRef.current = false
        setBusyMode(null)
      }
    }
  }

  /** GrinderZap — computes the zap amount from the Bitcoin price (USD ÷ 1000) and opens the
   *  normal zap confirmation prefilled with it. Nothing is sent until the user confirms. */
  const handleGrinderZap = async () => {
    if (grinderBusy || busyMode || inflightRef.current) return
    const gen = targetGenRef.current
    setError(null)
    setManualPriceOpen(false)
    setGrinderBusy(true)
    try {
      const usd = await getBtcUsdPrice()
      // A slow price fetch must never open a GrinderZap modal on a newly selected stream.
      if (gen !== targetGenRef.current) return
      if (usd === null) {
        // Auto price unavailable after the built-in retry: let the user type the BTC price
        // manually instead of dead-ending GrinderZap.
        setError('Bitcoin price unavailable — enter BTC price (USD) manually.')
        setManualPriceOpen(true)
        return
      }
      const sats = grinderZapSats(usd)
      if (sats < 1) {
        setError('Bitcoin price unavailable — enter BTC price (USD) manually.')
        setManualPriceOpen(true)
        return
      }
      setManualPriceOpen(false)
      setGrinder({ sats, usd })
    } finally {
      if (gen === targetGenRef.current) setGrinderBusy(false)
    }
  }

  const submitManualGrinderPrice = () => {
    const usd = Number(manualPriceInput.replace(/[$,\s]/g, ''))
    if (!Number.isFinite(usd) || usd <= 0) {
      setError('Enter a valid BTC price in USD (e.g. 45100).')
      return
    }
    const sats = grinderZapSats(usd)
    if (sats < 1) {
      setError('Enter a valid BTC price in USD (e.g. 45100).')
      return
    }
    setError(null)
    setManualPriceOpen(false)
    setManualPriceInput('')
    setGrinder({ sats, usd, manual: true })
  }

  const copyInvoice = async () => {
    if (!invoice) return
    try {
      await navigator.clipboard.writeText(invoice)
      setCopied(true)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
      copyTimerRef.current = setTimeout(() => {
        copyTimerRef.current = null
        setCopied(false)
      }, 1800)
    } catch {
      useNostrStore.getState().setToast('Clipboard permission unavailable')
    }
  }

  const copyScrupleAddress = async () => {
    if (!scrupleAddress) return
    try {
      await navigator.clipboard.writeText(scrupleAddress)
      setScrupleCopied(true)
      if (scrupleCopyTimerRef.current) clearTimeout(scrupleCopyTimerRef.current)
      scrupleCopyTimerRef.current = setTimeout(() => {
        scrupleCopyTimerRef.current = null
        setScrupleCopied(false)
      }, 1800)
    } catch {
      useNostrStore.getState().setToast('Clipboard permission unavailable')
    }
  }

  const toggleScrupleQr = () => {
    setError(null)
    setInvoice(null)
    setQrDataUrl(null)
    setScrupleQrOpen((prev) => !prev)
  }

  // ℈ Scrap button — opens the Scrap dialog (SWC URI / window.scruple) for the stream host.
  const scrapButton =
    scrupleAddress && onScrap ? (
      <button
        type="button"
        onClick={() => {
          setScrupleQrOpen(false)
          onScrap()
        }}
        className={`px-2 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1 transition cursor-pointer whitespace-nowrap ${
          scrapMine
            ? 'bg-fw-surface-3 border-fw-accent-text/40 text-fw-accent-text ring-1 ring-fw-accent-text/40'
            : 'bg-fw-surface-2 hover:bg-fw-surface-3 border-fw-outline-variant text-fw-text hover:text-fw-accent-text'
        }`}
        title={
          scrapCount > 0
            ? `Scrap ${recipientName} with Scruple (XSL) · ${scrapCount} receipt${scrapCount === 1 ? '' : 's'}${scrapMine ? ' · yours' : ''}`
            : `Scrap ${recipientName} with Scruple (XSL)`
        }
        aria-label={`Scrap ${recipientName} with Scruple`}
        data-testid="stream-scrap-button"
        data-scrap-mine={scrapMine ? 'true' : undefined}
      >
        <span aria-hidden="true" className="text-base leading-none font-semibold">℈</span>
        {scrapCount > 0 && (
          <span className="tabular-nums text-[11px] font-semibold" data-testid="stream-scrap-count">
            {fmtGrainsK(scrapTotalGrains ?? '0') || String(scrapCount)}
          </span>
        )}
      </button>
    ) : null

  if (!lud16 && !scrupleAddress) return null

  const selectedWalletDef = getExternalWalletDef(externalZapWallet)
  const preferredMode: 'nwc' | 'webln' | 'external' | 'qr' =
    preferredZapMethod === 'nwc' && nwcUri
      ? 'nwc'
      : preferredZapMethod === 'webln' && hasWebln
        ? 'webln'
        : preferredZapMethod === 'external' || preferredZapMethod === 'qr'
          ? preferredZapMethod
          : nwcUri
            ? 'nwc'
            : hasWebln
              ? 'webln'
              : 'qr'

  return (
    <>
      {lud16 ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            void handleZap(preferredMode)
          }}
          className="flex items-center justify-end gap-1 flex-wrap"
        >
          {/* GrinderZap (BTC price ÷ 1000) + 4 default preset buttons */}
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              disabled={Boolean(busyMode) || grinderBusy}
              onClick={() => void handleGrinderZap()}
              title="GrinderZap · zap the Bitcoin price ÷ 1000 (e.g. $45,100 → 45 sats)"
              aria-label="GrinderZap — zap Bitcoin price divided by 1000"
              data-testid="grinder-zap-button"
              className="px-2 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer disabled:opacity-50 whitespace-nowrap bg-fw-primary/15 text-fw-accent-text hover:bg-fw-primary/25"
            >
              {grinderBusy ? 'GrinderZap…' : 'GrinderZap'}
            </button>
            {STREAM_ZAP_PRESETS.map((sats) => (
              <button
                key={sats}
                type="button"
                disabled={Boolean(busyMode)}
                onClick={() => {
                  setAmountInput(String(sats))
                  setInvoice(null)
                  setError(null)
                }}
                className={`px-2 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer disabled:opacity-50 ${
                  validAmount === sats
                    ? 'bg-fw-zap/20 text-fw-zap-text'
                    : 'bg-fw-surface-2/60 text-fw-text-secondary hover:bg-fw-surface-2 hover:text-fw-text'
                }`}
              >
                ⚡{sats}
              </button>
            ))}
          </div>

          {/* Compact typed sats input — text/numeric mode so browsers never render up/down spinner arrows */}
          <div className="relative flex items-center shrink-0">
            <input
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              value={amountInput}
              onChange={(e) => {
                const digits = e.target.value.replace(/\D/g, '').slice(0, 9)
                setAmountInput(digits)
                setInvoice(null)
                setError(null)
              }}
              placeholder="Sats"
              aria-label="Custom zap amount in sats"
              title={`Zap ${recipientName} (${lud16})`}
              className="w-24 pl-2.5 pr-8 py-1.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-zap text-sm font-bold text-fw-text placeholder-fw-muted focus:outline-none"
            />
            <span className="absolute right-2 text-[11px] font-medium text-fw-muted pointer-events-none">
              sats
            </span>
          </div>

          {/* Short optional zap note */}
          <input
            type="text"
            value={comment}
            onChange={(e) => {
              setComment(e.target.value)
              setInvoice(null)
            }}
            maxLength={280}
            placeholder="Note…"
            className="w-24 sm:w-28 px-2.5 py-2 rounded-xl bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-zap text-xs text-fw-text placeholder-fw-muted focus:outline-none"
          />

          {/* Direct Pay + LNQR/SQR buttons */}
          <div className="flex items-center gap-1 shrink-0">
            {nwcUri && (
              <button
                type="button"
                disabled={Boolean(busyMode) || validAmount < 1}
                onClick={() => void handleZap('nwc')}
                title={`Pay ${validAmount.toLocaleString()} sats via NWC to ${lud16}`}
                className="px-3 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-45 text-fw-on-primary text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              >
                {busyMode === 'nwc' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Wallet className="w-3.5 h-3.5" />
                )}
                {busyMode === 'nwc'
                  ? 'Paying…'
                  : `Zap ${validAmount > 0 ? validAmount.toLocaleString() : ''}`}
              </button>
            )}

            {hasWebln && (
              <button
                type="button"
                disabled={Boolean(busyMode) || validAmount < 1}
                onClick={() => void handleZap('webln')}
                title={`Pay ${validAmount.toLocaleString()} sats via WebLN`}
                className={`px-2.5 py-2 rounded-xl disabled:opacity-45 text-xs font-semibold flex items-center gap-1 transition cursor-pointer whitespace-nowrap ${
                  !nwcUri || preferredZapMethod === 'webln'
                    ? 'bg-fw-zap hover:bg-fw-zap text-black'
                    : 'bg-fw-surface-2/70 hover:bg-fw-surface-2 text-fw-text-secondary hover:text-fw-text'
                }`}
              >
                {busyMode === 'webln' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Zap
                    className={`w-3.5 h-3.5 ${
                      !nwcUri || preferredZapMethod === 'webln' ? 'fill-black/25' : 'text-fw-zap-text'
                    }`}
                  />
                )}
                {busyMode === 'webln'
                  ? 'Opening…'
                  : nwcUri
                    ? 'WebLN'
                    : `Zap ${validAmount > 0 ? validAmount.toLocaleString() : ''}`}
              </button>
            )}

            {(preferredZapMethod === 'external' || (!nwcUri && !hasWebln)) && (
              <button
                type="button"
                disabled={Boolean(busyMode) || validAmount < 1}
                onClick={() => void handleZap('external')}
                title={`Open ${validAmount.toLocaleString()} sats invoice in ${selectedWalletDef.name}`}
                className="px-2.5 py-2 rounded-xl bg-fw-zap hover:bg-fw-zap disabled:opacity-45 text-black text-xs font-semibold flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
              >
                {busyMode === 'external' ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ExternalLink className="w-3.5 h-3.5" />
                )}
                <span>{selectedWalletDef.id === 'default' ? 'Wallet' : selectedWalletDef.name}</span>
              </button>
            )}

            <div
              role="group"
              aria-label="QR zap options"
              className="inline-flex items-center gap-0.5 shrink-0"
            >
              <button
                type="button"
                disabled={Boolean(busyMode) || validAmount < 1}
                onClick={() => {
                  setScrupleQrOpen(false)
                  void handleZap('qr')
                }}
                className={`px-1.5 py-1 rounded-md disabled:opacity-45 text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer whitespace-nowrap ${
                  qrDataUrl && invoice
                    ? 'bg-fw-zap/20 text-fw-zap-text'
                    : 'text-fw-text-secondary hover:text-fw-text hover:bg-fw-surface-2'
                }`}
                title={
                  invoice
                    ? 'Refresh Lightning invoice QR (LNQR)'
                    : `Show Lightning invoice QR (${lud16})`
                }
                aria-pressed={Boolean(qrDataUrl && invoice)}
              >
                {busyMode === 'qr' ? (
                  <Loader2 className="w-3 h-3 animate-spin text-fw-zap-text" />
                ) : (
                  <QrCode className="w-3 h-3 text-fw-zap-text" />
                )}
                <span>LNQR</span>
              </button>
              {scrupleAddress && (
                <>
                  <span aria-hidden="true" className="text-fw-outline-variant text-[10px] select-none">/</span>
                  <button
                    type="button"
                    onClick={toggleScrupleQr}
                    className={`px-1.5 py-1 rounded-md text-[11px] font-semibold flex items-center gap-1 transition cursor-pointer whitespace-nowrap ${
                      scrupleQrOpen
                        ? 'bg-fw-primary/20 text-fw-accent-text'
                        : 'text-fw-text-secondary hover:text-fw-text hover:bg-fw-surface-2'
                    }`}
                    title={`Show Scruple address QR (${scrupleAddress})`}
                    aria-pressed={scrupleQrOpen}
                  >
                    <QrCode className="w-3 h-3 text-fw-accent-text" />
                    <span>SQR</span>
                  </button>
                </>
              )}
            </div>

            {scrapButton}

            {lastPaidSats !== null && (
              <span className="px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-fw-success-text text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap">
                <Check className="w-3 h-3" />
                {lastPaidSats.toLocaleString()}
              </span>
            )}
          </div>
        </form>
      ) : (
        <div className="flex items-center justify-end gap-1 shrink-0">
          <button
            type="button"
            onClick={toggleScrupleQr}
            className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap ${
              scrupleQrOpen
                ? 'bg-fw-primary/20 text-fw-accent-text'
                : 'bg-fw-surface-2/70 hover:bg-fw-surface-2 text-fw-text'
            }`}
            title={`Show Scruple address QR (${scrupleAddress})`}
            aria-pressed={scrupleQrOpen}
          >
            <QrCode className="w-3.5 h-3.5 text-fw-accent-text" />
            <span>SQR</span>
          </button>
          {scrapButton}
        </div>
      )}

      {error && (
        <div className="order-last basis-full p-2.5 rounded-xl bg-red-500/10 text-xs text-fw-error-text flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 flex-wrap min-w-0">
            <span>{error}</span>
            {signerErrorFallback && nwcUri && (
              <button
                type="button"
                disabled={Boolean(busyMode) || validAmount < 1}
                onClick={() => void handleZap('nwc', { anonymous: true })}
                data-testid="stream-zap-anon-nwc-fallback"
                className="px-2.5 py-1 rounded-lg bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-fw-on-primary text-[11px] font-semibold transition cursor-pointer whitespace-nowrap"
              >
                Zap {validAmount.toLocaleString()} sats anonymously via NWC
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setError(null)
              setSignerErrorFallback(false)
            }}
            className="text-fw-error-text hover:text-fw-text shrink-0 cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {manualPriceOpen && (
        <div
          data-testid="grinder-manual-price-prompt"
          className="order-last basis-full p-2.5 rounded-xl bg-fw-surface-1 border border-fw-outline-variant flex items-center gap-2 flex-wrap"
        >
          <span className="text-xs text-fw-text-secondary">BTC price unavailable — enter USD price:</span>
          <input
            type="text"
            inputMode="decimal"
            data-testid="grinder-manual-price-input"
            value={manualPriceInput}
            onChange={(e) => setManualPriceInput(e.target.value.replace(/[^0-9.]/g, ''))}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault()
                submitManualGrinderPrice()
              }
            }}
            placeholder="BTC price (USD)"
            aria-label="Bitcoin price in USD for GrinderZap"
            className="w-32 px-2 py-1 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary"
          />
          <button
            type="button"
            data-testid="grinder-manual-price-submit"
            onClick={submitManualGrinderPrice}
            className="px-2.5 py-1 rounded-lg bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold cursor-pointer"
          >
            Use price
          </button>
          <button
            type="button"
            onClick={() => {
              setManualPriceOpen(false)
              setManualPriceInput('')
              setError(null)
            }}
            className="px-2 py-1 rounded-lg text-xs text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
          >
            Cancel
          </button>
        </div>
      )}

      {/* Inline Lightning Invoice QR panel (only shown when QR is clicked; hidden while a wallet pay is busy) */}
      {qrDataUrl && invoice && !busyMode && (
        <div className="order-last basis-full w-full max-w-full min-w-0 overflow-hidden p-3 rounded-xl bg-fw-surface-0 border border-fw-outline-variant flex flex-col sm:flex-row items-center gap-3">
          <img
            src={qrDataUrl}
            alt="Lightning invoice QR"
            className="w-44 h-44 max-w-full rounded-xl bg-white p-1.5 shrink-0 [image-rendering:pixelated]"
          />
          <div className="flex-1 min-w-0 w-full space-y-2 overflow-hidden">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <span className="text-xs font-semibold text-fw-text truncate">
                Lightning Invoice · {validAmount.toLocaleString()} sats · {lud16}
              </span>
              <button
                type="button"
                onClick={() => {
                  setInvoice(null)
                  setQrDataUrl(null)
                }}
                className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer shrink-0"
                aria-label="Close invoice QR"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <code className="block w-full min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[11px] font-mono text-fw-muted bg-fw-surface-1 px-2.5 py-1.5 rounded-lg border border-fw-outline-variant">
              {invoice}
            </code>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => void copyInvoice()}
                className="px-3 py-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-xs font-medium text-fw-text flex items-center gap-1.5 cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-fw-success-text" />
                    <span className="text-fw-success-text">Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Invoice</span>
                  </>
                )}
              </button>
              {lud16 &&
                (() => {
                  // Audit run-2 lb10.external-invoice-regex-not-decoder: no `lightning:` fallback —
                  // link only through the decoded+allowlisted builder; hide the link if it fails.
                  const externalUri = buildExternalWalletUri(externalZapWallet, invoice)
                  if (!externalUri) return null
                  return (
                    <a
                      href={externalUri}
                      className="px-3 py-1.5 rounded-lg bg-fw-zap/15 hover:bg-fw-zap/25 border border-fw-zap/40 text-xs font-semibold text-fw-zap-text flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Open {selectedWalletDef.id === 'default' ? 'Wallet' : selectedWalletDef.name}
                    </a>
                  )
                })()}
            </div>
            {!nwcUri && !hasWebln && (
              <p className="text-[11px] text-fw-muted">
                Want 1-tap Zap in this browser? Connect or restore your NWC wallet in{' '}
                <Link
                  to="/settings?section=wallet"
                  className="text-fw-accent-text hover:underline font-medium"
                >
                  Settings → Wallets
                </Link>
                .
              </p>
            )}
          </div>
        </div>
      )}

      {/* Inline Scruple Address QR panel (only shown when SQR is clicked) */}
      {scrupleQrOpen && scrupleQrDataUrl && scrupleAddress && (
        <div className="order-last basis-full w-full max-w-full min-w-0 overflow-hidden p-3 rounded-xl bg-fw-surface-0 border border-fw-outline-variant flex flex-col sm:flex-row items-center gap-3">
          <img
            src={scrupleQrDataUrl}
            alt="Scruple address QR"
            className="w-44 h-44 max-w-full rounded-xl bg-white p-1.5 shrink-0 [image-rendering:pixelated]"
          />
          <div className="flex-1 min-w-0 w-full space-y-2 overflow-hidden">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <span className="text-xs font-semibold text-fw-text truncate">
                Scruple Address · {recipientName}
              </span>
              <button
                type="button"
                onClick={() => setScrupleQrOpen(false)}
                className="p-1 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer shrink-0"
                aria-label="Close Scruple QR"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <code className="block w-full min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-[11px] font-mono text-fw-muted bg-fw-surface-1 px-2.5 py-1.5 rounded-lg border border-fw-outline-variant">
              {scrupleAddress}
            </code>
            <p className="text-[11px] text-fw-muted">
              Scan with your Scruple wallet or copy the address to sign &amp; pay.
            </p>
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => void copyScrupleAddress()}
                className="px-3 py-1.5 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-xs font-medium text-fw-text flex items-center gap-1.5 cursor-pointer"
              >
                {scrupleCopied ? (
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
      )}

      {grinder && lud16 && (
        <ZapModal
          recipientPubkey={recipientPubkey}
          recipientName={recipientName}
          lud16={lud16}
          eventId={eventId}
          eventATag={eventATag}
          initialAmountSats={grinder.sats}
          defaultComment="GrinderZap"
          lockComment
          amountNote={`GrinderZap · ${grinder.manual ? 'manual ' : ''}Bitcoin ${formatUsd(grinder.usd)} ÷ 1000 = ${grinder.sats.toLocaleString()} sats`}
          onPaid={(paidAmountSats) => {
            scheduleZapReceiptBackfill(Math.floor(Date.now() / 1000), zapRelays)
            const paid = paidAmountSats && paidAmountSats >= 1 ? paidAmountSats : grinder.sats
            useNostrStore
              .getState()
              .setToast(`Zapped ${paid.toLocaleString()} sats to ${recipientName} ⚡`)
          }}
          onClose={() => setGrinder(null)}
        />
      )}
    </>
  )
}
