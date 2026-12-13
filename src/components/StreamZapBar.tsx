import { useEffect, useMemo, useRef, useState } from 'react'
import QRCode from 'qrcode'
import { Check, Copy, ExternalLink, Loader2, QrCode, Wallet, X, Zap } from 'lucide-react'
import { FIREWISP_RELAY } from '../lib/constants'
import {
  buildExternalWalletUri,
  getExternalWalletDef,
  openExternalWalletUri,
} from '../lib/nostr/externalWallets'
import {
  payInvoiceWithNwc,
  payInvoiceWithWebln,
  requestZapInvoice,
} from '../lib/nostr/nip57'
import { nostrPool } from '../lib/nostr/pool'
import { stripTrackingParamsInText } from '../lib/nostr/urlClean'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useLiveStore } from '../lib/store/useLiveStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'

interface StreamZapBarProps {
  recipientPubkey: string
  recipientName: string
  lud16: string
  eventId?: string
  eventATag?: string
}

const STREAM_ZAP_PRESETS = [21, 58, 69, 121]

export function StreamZapBar({
  recipientPubkey,
  recipientName,
  lud16,
  eventId,
  eventATag,
}: StreamZapBarProps) {
  const signer = useAuthStore((s) => s.signer)
  const nwcUri = useSettingsStore((s) => s.nwcUri)
  const externalZapWallet = useSettingsStore((s) => s.externalZapWallet)
  const preferredZapMethod = useSettingsStore((s) => s.preferredZapMethod)
  const relays = useSettingsStore((s) => s.relays)
  const activeChatRelays = useLiveStore((s) => s.activeChatRelays)

  const zapRelays = useMemo(
    () =>
      [
        ...new Set([
          FIREWISP_RELAY,
          ...activeChatRelays,
          ...relays.filter((r) => r.read).map((r) => r.url),
        ]),
      ].slice(0, 8),
    [activeChatRelays, relays],
  )

  const [amountInput, setAmountInput] = useState('21')
  const [comment, setComment] = useState('')
  const [busyMode, setBusyMode] = useState<'nwc' | 'webln' | 'external' | 'qr' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [invoice, setInvoice] = useState<string | null>(null)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [lastPaidSats, setLastPaidSats] = useState<number | null>(null)
  const [copied, setCopied] = useState(false)

  const paidTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const backfillTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hasWebln = typeof window !== 'undefined' && Boolean(window.webln)

  const parsedAmount = parseInt(amountInput, 10)
  const validAmount = Number.isFinite(parsedAmount) && parsedAmount >= 1 ? parsedAmount : 0

  // Reset invoice & transient state whenever the target stream / Watch With tab changes
  useEffect(() => {
    setInvoice(null)
    setQrDataUrl(null)
    setError(null)
    setLastPaidSats(null)
    setBusyMode(null)
  }, [recipientPubkey, eventATag, lud16])

  useEffect(() => {
    return () => {
      if (paidTimerRef.current) clearTimeout(paidTimerRef.current)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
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
    }).then((url) => {
      if (!cancelled) setQrDataUrl(url)
    })
    return () => {
      cancelled = true
    }
  }, [invoice])

  const handleZap = async (mode: 'nwc' | 'webln' | 'external' | 'qr') => {
    if (busyMode || validAmount < 1) return
    setError(null)
    setBusyMode(mode)
    try {
      const pr =
        mode !== 'qr' && invoice
          ? invoice
          : await requestZapInvoice({
              lud16,
              amountSats: validAmount,
              recipientPubkey,
              eventId,
              eventATag,
              comment: stripTrackingParamsInText(comment.trim()).text,
              relays: zapRelays,
              signer,
            })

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

      if (eventATag) {
        const paidAt = Math.floor(Date.now() / 1000)
        const targetCoord = eventATag
        const cleanEventId =
          eventId && /^[0-9a-f]{64}$/i.test(eventId) ? eventId.toLowerCase() : null
        const queryList = [...zapRelays]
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

      setInvoice(null)
      setQrDataUrl(null)
      setComment('')
      setLastPaidSats(validAmount)
      useNostrStore
        .getState()
        .setToast(`Zapped ${validAmount.toLocaleString()} sats to ${recipientName} ⚡`)
      if (paidTimerRef.current) clearTimeout(paidTimerRef.current)
      paidTimerRef.current = setTimeout(() => {
        paidTimerRef.current = null
        setLastPaidSats(null)
      }, 3500)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyMode(null)
    }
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
      {/* Compact right-grouped zap controls on the main bar under the video */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void handleZap(preferredMode)
        }}
        className="flex items-center justify-end gap-1 flex-wrap"
      >
        {/* 4 default preset buttons */}
        <div className="flex items-center gap-1 shrink-0">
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
              className={`px-2 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer disabled:opacity-50 ${
                validAmount === sats
                  ? 'bg-fw-zap/20 border-fw-zap text-fw-zap-text shadow-sm shadow-fw-zap/15'
                  : 'bg-fw-surface-2 border-fw-outline-variant text-fw-text-secondary hover:border-fw-zap/50 hover:text-fw-text'
              }`}
            >
              ⚡{sats}
            </button>
          ))}
        </div>

        {/* Larger typed sats input — text/numeric mode so browsers never render up/down spinner arrows */}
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
            className="w-28 pl-2.5 pr-9 py-1.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-zap text-base font-bold text-fw-text placeholder-fw-muted focus:outline-none"
          />
          <span className="absolute right-2.5 text-[11px] font-medium text-fw-muted pointer-events-none">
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
          className="w-28 sm:w-32 px-2.5 py-2 rounded-xl bg-fw-surface-0 border border-fw-outline-variant focus:border-fw-zap text-xs text-fw-text placeholder-fw-muted focus:outline-none"
        />

        {/* Direct Pay + QR buttons */}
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
              className="px-2.5 py-2 rounded-xl bg-fw-zap hover:bg-fw-zap disabled:opacity-45 text-black text-xs font-semibold flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
            >
              {busyMode === 'webln' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Zap className="w-3.5 h-3.5 fill-black/25" />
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

          <button
            type="button"
            disabled={Boolean(busyMode) || validAmount < 1}
            onClick={() => void handleZap('qr')}
            className="px-2.5 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant disabled:opacity-45 text-xs font-medium text-fw-text flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
            title={invoice ? 'Refresh Lightning invoice QR' : `Show Lightning invoice QR (${lud16})`}
          >
            {busyMode === 'qr' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-fw-zap-text" />
            ) : (
              <QrCode className="w-3.5 h-3.5 text-fw-zap-text" />
            )}
            <span>QR</span>
          </button>

          {lastPaidSats !== null && (
            <span className="px-2 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-fw-success-text text-[11px] font-semibold flex items-center gap-1 whitespace-nowrap">
              <Check className="w-3 h-3" />
              {lastPaidSats.toLocaleString()}
            </span>
          )}
        </div>
      </form>

      {error && (
        <div className="order-last basis-full p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-fw-error-text flex items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-fw-error-text hover:text-fw-text shrink-0 cursor-pointer"
            aria-label="Dismiss error"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Inline Lightning Invoice QR panel (only shown when QR is clicked) */}
      {qrDataUrl && invoice && (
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
              <a
                href={buildExternalWalletUri(externalZapWallet, invoice) || `lightning:${invoice}`}
                className="px-3 py-1.5 rounded-lg bg-fw-zap/15 hover:bg-fw-zap/25 border border-fw-zap/40 text-xs font-semibold text-fw-zap-text flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Open {selectedWalletDef.id === 'default' ? 'Wallet' : selectedWalletDef.name}
              </a>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
