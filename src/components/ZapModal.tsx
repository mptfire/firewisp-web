import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useInRouterContext } from 'react-router-dom'
import QRCode from 'qrcode'
import { Zap, X, Copy, Check, Wallet, ExternalLink } from 'lucide-react'
import {
  buildExternalWalletUri,
  EXTERNAL_ZAP_WALLETS,
  getExternalWalletDef,
  openExternalWalletUri,
  type ExternalZapWalletId,
} from '../lib/nostr/externalWallets'
import {
  fetchLnurlPayMetadata,
  payInvoiceWithNwc,
  payInvoiceWithWebln,
  requestZapInvoice,
  type LnurlPayMetadata,
} from '../lib/nostr/nip57'
import { stripTrackingParamsInText } from '../lib/nostr/urlClean'
import { useAuthStore } from '../lib/store/useAuthStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { useWeblnAvailable } from '../hooks/useWeblnAvailable'
import { beginZapRequest, endZapRequest, hasPendingZap } from '../lib/zapPending'

interface ZapModalProps {
  recipientPubkey: string
  recipientName: string
  lud16: string
  eventId?: string
  eventATag?: string
  /** Additional relays required by NIP-75 Zap Goals (included in outgoing kind:9734 relays tag). */
  extraRelays?: string[]
  pollOption?: { id: string; label: string }
  minSats?: number | null
  maxSats?: number | null
  /** Prefilled amount (e.g. GrinderZap → BTC price ÷ 1000). Still editable before confirming. */
  initialAmountSats?: number
  /** Small info banner shown above the amount (e.g. "GrinderZap · Bitcoin $45,100 ÷ 1000 = 45 sats"). */
  amountNote?: string
  /** Prefilled zap note/comment (e.g. "GrinderZap" for GrinderZap zaps). */
  defaultComment?: string
  /** When true the zap note is fixed (read-only) and cannot be edited by the user. */
  lockComment?: boolean
  onPaid?: (paidAmountSats?: number) => void
  onClose: () => void
}

const PRESETS = [21, 100, 500, 1000]

function computeBoundsPresets(minSats: number | null | undefined, maxSats: number | null | undefined): number[] {
  const min = minSats != null && minSats > 0 ? minSats : 1
  const max = maxSats != null && maxSats > 0 ? maxSats : Infinity
  const inRange = PRESETS.filter((s) => s >= min && s <= max)
  if (inRange.length >= 2 || (min === 1 && max === Infinity)) {
    return inRange
  }
  const candidates = new Set<number>([min])
  if (Number.isFinite(max)) {
    candidates.add(max)
    const span = max - min
    if (span >= 4) {
      candidates.add(Math.round(min + span / 3))
      candidates.add(Math.round(min + (span * 2) / 3))
    }
  } else {
    candidates.add(min * 2)
    candidates.add(min * 5)
    candidates.add(min * 10)
  }
  return [...candidates]
    .filter((n) => n >= min && n <= max)
    .sort((a, b) => a - b)
    .slice(0, 4)
}

export function ZapModal({
  recipientPubkey,
  recipientName,
  lud16,
  eventId,
  eventATag,
  extraRelays,
  pollOption,
  minSats,
  maxSats,
  initialAmountSats,
  amountNote,
  defaultComment,
  lockComment,
  onPaid,
  onClose,
}: ZapModalProps) {
  const signer = useAuthStore((s) => s.signer)
  const nwcUri = useSettingsStore((s) => s.nwcUri)
  const externalZapWallet = useSettingsStore((s) => s.externalZapWallet)
  const setExternalZapWallet = useSettingsStore((s) => s.setExternalZapWallet)
  const preferredZapMethod = useSettingsStore((s) => s.preferredZapMethod)
  const relays = useSettingsStore((s) => s.relays)
  const readRelays = useMemo(() => {
    const out: string[] = []
    const seen = new Set<string>()
    for (const r of [...(extraRelays ?? []), ...relays.filter((x) => x.read).map((x) => x.url)]) {
      const clean = r.trim()
      if (clean && !seen.has(clean)) {
        seen.add(clean)
        out.push(clean)
      }
    }
    return out
  }, [extraRelays, relays])

  const [lnurlMeta, setLnurlMeta] = useState<LnurlPayMetadata | null>(null)
  const lnurlMinSats = lnurlMeta ? Math.max(1, Math.ceil(lnurlMeta.minSendable / 1000)) : 1
  const lnurlMaxSats = lnurlMeta ? Math.floor(lnurlMeta.maxSendable / 1000) : null

  const effectiveMin = Math.max(minSats != null && minSats > 0 ? minSats : 1, lnurlMinSats)
  const effectiveMax =
    maxSats != null && maxSats > 0 && lnurlMaxSats != null
      ? Math.min(maxSats, lnurlMaxSats)
      : maxSats != null && maxSats > 0
        ? maxSats
        : lnurlMaxSats
  const initialAmount = Math.min(Math.max(21, effectiveMin), effectiveMax ?? Infinity)
  const presets = useMemo(
    () => computeBoundsPresets(effectiveMin, effectiveMax),
    [effectiveMin, effectiveMax],
  )

  const [amountInput, setAmountInput] = useState(
    String(initialAmountSats && initialAmountSats >= 1 ? initialAmountSats : initialAmount),
  )
  const parsedAmt = parseInt(amountInput, 10)
  const amount = Number.isFinite(parsedAmt) && parsedAmt >= 1 ? parsedAmt : 0
  const outOfSendableRange =
    amount >= 1 && (amount < effectiveMin || (effectiveMax !== null && amount > effectiveMax))
  const [comment, setComment] = useState(defaultComment ?? '')
  const [busy, setBusy] = useState(false)
  const [busyMode, setBusyMode] = useState<'qr' | 'webln' | 'nwc' | 'external' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [invoice, setInvoice] = useState<string | null>(null)
  const [qrDataUrl, setQrDataUrl] = useState<string | null>(null)
  const [paid, setPaid] = useState(false)
  const [copied, setCopied] = useState(false)

  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Synchronous in-flight lock: state-based `busy` alone lags a re-render, so a fast
  // double/triple click could otherwise pay the same zap several times.
  const inflightRef = useRef(false)
  const hasWebln = useWeblnAvailable()
  const inRouter = useInRouterContext()
  const canCastPollVote = !pollOption || Boolean(signer?.canSign)

  useEffect(() => {
    let active = true
    setLnurlMeta(null)
    void fetchLnurlPayMetadata(lud16, fetch, { allowRedirects: true })
      .then((meta) => {
        if (active) setLnurlMeta(meta)
      })
      .catch(() => {
        // Ignore pre-check failures; requestZapInvoice surfaces full error on submit
      })
    return () => {
      active = false
    }
  }, [lud16])

  // Target identity (audit run-2 lb7.zapmodal-stale-invoice-wrongstream-pay): switching recipient/lud16/
  // event/poll option — including between two streams by the same host (eventATag differs) — resets
  // every payment outcome so a stale invoice/QR/paid/error can never leak onto the new target.
  const targetKey = `${lud16}|${recipientPubkey ?? ''}|${eventId ?? ''}|${eventATag ?? ''}|${pollOption?.id ?? ''}`
  const targetGenRef = useRef(0)
  useEffect(() => {
    targetGenRef.current += 1
    setInvoice(null)
    setQrDataUrl(null)
    setPaid(false)
    setError(null)
    setCopied(false)
    setComment(defaultComment ?? '')
    setAmountInput(
      String(
        initialAmountSats && initialAmountSats >= 1
          ? initialAmountSats
          : Math.min(Math.max(21, effectiveMin), effectiveMax ?? Infinity),
      ),
    )
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [targetKey])

  // A payment submitted for this target is never cancelled by closing the modal (module-level guard);
  // while busy, accidental backdrop/Escape/X dismissal is disabled and an explicit close link is shown.
  const closeModalNow = () => {
    if (pollOption && invoice && !paid) {
      onPaid?.()
    }
    onClose()
  }
  const handleModalClose = () => {
    if (busy || inflightRef.current) return
    closeModalNow()
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (busy || inflightRef.current) return // payment in flight — use the explicit close link
        if (pollOption && invoice && !paid) onPaid?.()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current)
    }
  }, [busy, onClose, onPaid, pollOption, invoice, paid])

  useEffect(() => {
    if (!invoice) {
      setQrDataUrl(null)
      return
    }
    let active = true
    void QRCode.toDataURL(`LIGHTNING:${invoice.toUpperCase()}`, {
      width: 280,
      margin: 4,
      errorCorrectionLevel: 'L',
      color: { dark: '#000000', light: '#ffffff' },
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
  }, [invoice])

  const handleGenerateOrPay = async (mode: 'qr' | 'webln' | 'nwc' | 'external') => {
    if (inflightRef.current) return
    if (hasPendingZap(targetKey)) {
      setError('Payment already in flight for this target — check your wallet.')
      return
    }
    if (amount < 1) return
    if (!canCastPollVote) {
      setError('Sign in with a signing method to cast a verifiable Zap Poll vote.')
      return
    }
    if (effectiveMin > 1 && amount < effectiveMin) {
      setError(`Poll minimum vote is ${effectiveMin.toLocaleString()} sats`)
      return
    }
    if (effectiveMax !== null && amount > effectiveMax) {
      setError(`Poll maximum vote is ${effectiveMax.toLocaleString()} sats`)
      return
    }
    setError(null)
    inflightRef.current = true
    const gen = targetGenRef.current
    const paidAmount = amount
    const pendingToken = beginZapRequest(targetKey)
    setBusy(true)
    setBusyMode(mode)
    try {
      const pr =
        mode !== 'qr' && invoice
          ? invoice
          : await requestZapInvoice({
              lud16,
              amountSats: amount,
              recipientPubkey,
              eventId,
              eventATag,
              comment: stripTrackingParamsInText(comment.trim()).text,
              extraTags: pollOption ? [['poll_option', pollOption.id]] : undefined,
              requireNostrZap: Boolean(pollOption),
              relays: readRelays,
              signer,
            })
      setInvoice(pr)

      if (mode === 'webln') {
        await payInvoiceWithWebln(pr)
        if (gen === targetGenRef.current) setPaid(true)
        onPaid?.(paidAmount)
      } else if (mode === 'nwc') {
        await payInvoiceWithNwc(nwcUri, pr)
        if (gen === targetGenRef.current) setPaid(true)
        onPaid?.(paidAmount)
      } else if (mode === 'external') {
        const uri = buildExternalWalletUri(externalZapWallet, pr)
        if (!uri) {
          throw new Error('Could not build deep link for the generated invoice.')
        }
        openExternalWalletUri(uri)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      endZapRequest(targetKey, pendingToken)
      inflightRef.current = false
      setBusy(false)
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
      setError('Clipboard access unavailable — copy the invoice manually.')
    }
  }

  // A guard left behind by a previous (closed/remounted) modal instance for this same target.
  const pendingInFlight = !busy && !paid && hasPendingZap(targetKey)

  const modal = (
    <div
      className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={(e) => {
        e.stopPropagation()
        handleModalClose()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={pollOption ? `Vote on poll: ${pollOption.label}` : `Zap ${recipientName}`}
        className="w-full max-w-md max-h-[90dvh] overflow-y-auto overflow-x-hidden rounded-2xl bg-fw-surface-1 border border-fw-outline-variant p-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            <Zap className="w-5 h-5 text-fw-zap-text" />
            <h2 className="font-semibold text-base">
              {pollOption ? 'Vote on Poll' : `Zap ${recipientName}`}
            </h2>
          </div>
          <button
            type="button"
            onClick={handleModalClose}
            aria-label="Close"
            className="p-1.5 rounded-lg text-fw-muted hover:text-fw-text hover:bg-fw-surface-3 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex items-center justify-between gap-2 mb-3">
          <p className="text-xs text-fw-muted truncate">{lud16}</p>
          {lnurlMeta && (
            <span className="text-[11px] text-fw-muted tabular-nums shrink-0">
              Accepts {effectiveMin.toLocaleString()}
              {effectiveMax !== null ? ` – ${effectiveMax.toLocaleString()}` : '+'} sats
            </span>
          )}
        </div>

        {pollOption && (
          <div className="mb-3 p-2.5 rounded-xl bg-fw-primary/10 border border-fw-primary/30 text-xs">
            <div className="font-semibold text-fw-accent-text truncate">
              Option: {pollOption.label}
            </div>
            {(effectiveMin > 1 || effectiveMax !== null) && (
              <div className="text-[11px] text-fw-text-secondary mt-0.5">
                {effectiveMin > 1 ? `Min ${effectiveMin.toLocaleString()} sats` : ''}
                {effectiveMin > 1 && effectiveMax !== null ? ' · ' : ''}
                {effectiveMax !== null ? `Max ${effectiveMax.toLocaleString()} sats` : ''}
              </div>
            )}
          </div>
        )}

        {!canCastPollVote && (
          <div className="mb-3 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-fw-warning-text">
            Sign in with a signing method (NIP-07, Bunker, or key) to cast a verifiable Zap Poll vote.
          </div>
        )}

        {paid ? (
          <div className="py-8 text-center">
            <div className="w-12 h-12 mx-auto mb-3 rounded-full bg-emerald-500/15 text-fw-success-text flex items-center justify-center">
              <Check className="w-6 h-6" />
            </div>
            <p className="font-semibold text-fw-text">
              {pollOption
                ? `Vote zap sent (${amount.toLocaleString()} sats)`
                : `Zap sent (${amount.toLocaleString()} sats)`}
            </p>
            <p className="text-xs text-fw-muted mt-1">
              {pollOption
                ? `Voted "${pollOption.label}" on ${recipientName}'s poll.`
                : `Thank you for supporting ${recipientName} on Nostr.`}
            </p>
            <button
              onClick={handleModalClose}
              className="mt-5 px-4 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-sm font-medium cursor-pointer"
            >
              Done
            </button>
          </div>
        ) : (
          <>
            {presets.length > 0 && (
              <div
                className={`grid gap-1.5 mb-3 ${
                  presets.length === 1
                    ? 'grid-cols-1'
                    : presets.length === 2
                      ? 'grid-cols-2'
                      : presets.length === 3
                        ? 'grid-cols-3'
                        : 'grid-cols-4'
                }`}
              >
                {presets.map((sats) => (
                  <button
                    key={sats}
                    onClick={() => {
                      setAmountInput(String(sats))
                      setInvoice(null)
                    }}
                    className={`py-2 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                      amount === sats
                        ? 'bg-fw-primary/20 border-fw-primary text-fw-accent-text'
                        : 'bg-fw-surface-2 border-fw-outline-variant text-fw-text-secondary hover:border-fw-outline'
                    }`}
                  >
                    {sats >= 1000 && sats % 1000 === 0 ? `${sats / 1000}k` : sats.toLocaleString()}
                  </button>
                ))}
              </div>
            )}

            {amountNote && (
              <div
                className="mb-3 px-2.5 py-1.5 rounded-lg bg-fw-accent-text/10 border border-fw-accent-text/30 text-[11px] text-fw-accent-text font-medium"
                data-testid="zap-amount-note"
              >
                {amountNote}
              </div>
            )}

            <div className="flex gap-2 mb-3">
              <div className="relative flex items-center shrink-0">
                <input
                  type="text"
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={amountInput}
                  onChange={(e) => {
                    setAmountInput(e.target.value.replace(/\D/g, '').slice(0, 9))
                    setInvoice(null)
                  }}
                  className="w-32 pl-3 pr-10 py-2.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant text-base font-bold text-fw-text focus:outline-none focus:border-fw-primary"
                  placeholder="Sats"
                  aria-label="Zap amount in sats"
                />
                <span className="absolute right-3 text-xs text-fw-muted pointer-events-none">
                  sats
                </span>
              </div>
              <input
                type="text"
                data-testid="zap-comment-input"
                value={comment}
                readOnly={Boolean(lockComment)}
                aria-readonly={lockComment || undefined}
                onChange={(e) => {
                  if (lockComment) return
                  setComment(e.target.value)
                  setInvoice(null)
                }}
                maxLength={280}
                className={`flex-1 min-w-0 px-3 py-2.5 rounded-xl bg-fw-surface-0 border border-fw-outline-variant text-sm focus:outline-none focus:border-fw-primary ${
                  lockComment ? 'opacity-75 cursor-not-allowed' : ''
                }`}
                placeholder="Optional note…"
              />
            </div>

            {outOfSendableRange && (
              <div className="mb-3 p-2.5 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-fw-warning-text">
                Amount must be between {effectiveMin.toLocaleString()} and{' '}
                {effectiveMax !== null ? effectiveMax.toLocaleString() : '∞'} sats for this recipient.
              </div>
            )}

            {!nwcUri && (
              <div
                data-testid="zap-nwc-setup-hint"
                className="mb-3 px-2.5 py-1.5 rounded-lg bg-fw-surface-2 border border-fw-outline-variant text-[11px] text-fw-text-secondary"
              >
                Want 1-click NWC zaps?{' '}
                {inRouter ? (
                  <Link
                    to="/settings"
                    onClick={handleModalClose}
                    className="font-semibold text-fw-accent-text hover:underline"
                  >
                    Connect NWC in Settings → Wallets
                  </Link>
                ) : (
                  <a href="/settings" className="font-semibold text-fw-accent-text hover:underline">
                    Connect NWC in Settings → Wallets
                  </a>
                )}
              </div>
            )}

            {error && (
              <div
                data-testid="zap-error"
                className="mb-3 p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-fw-error-text"
              >
                <div>{error}</div>
                {!nwcUri &&
                  (inRouter ? (
                    <Link
                      to="/settings"
                      onClick={handleModalClose}
                      data-testid="zap-nwc-error-settings-link"
                      className="mt-1 inline-block font-semibold text-fw-accent-text hover:underline"
                    >
                      Connect NWC in Settings → Wallets
                    </Link>
                  ) : (
                    <a
                      href="/settings"
                      data-testid="zap-nwc-error-settings-link"
                      className="mt-1 inline-block font-semibold text-fw-accent-text hover:underline"
                    >
                      Connect NWC in Settings → Wallets
                    </a>
                  ))}
              </div>
            )}

            {busy && (
              <div
                data-testid="zap-busy-status"
                className="mb-3 px-3 py-2.5 rounded-xl bg-fw-primary/10 border border-fw-primary/30 text-xs text-fw-accent-text flex items-center gap-2"
              >
                <span
                  aria-hidden="true"
                  className="inline-block w-3 h-3 rounded-full border-2 border-fw-accent-text/40 border-t-fw-accent-text animate-spin shrink-0"
                />
                <span>
                  {busyMode === 'nwc'
                    ? 'Waiting for your NWC wallet to pay the invoice…'
                    : busyMode === 'webln'
                      ? 'Waiting for your WebLN wallet to pay the invoice…'
                      : busyMode === 'external'
                        ? 'Opening your external wallet…'
                        : 'Generating Lightning invoice…'}
                </span>
              </div>
            )}

            {busy && (
              <div
                data-testid="zap-busy-close-warning"
                className="mb-3 px-2.5 py-2 rounded-lg bg-fw-surface-2 border border-fw-outline-variant text-[11px] text-fw-text-secondary flex items-center justify-between gap-2"
              >
                <span>Payment in flight — closing this dialog does not cancel it.</span>
                <button
                  type="button"
                  data-testid="zap-busy-close-anyway"
                  onClick={closeModalNow}
                  className="shrink-0 font-semibold text-fw-accent-text hover:underline cursor-pointer"
                >
                  Close anyway (payment continues in background)
                </button>
              </div>
            )}

            {pendingInFlight && (
              <div
                data-testid="zap-pending-banner"
                className="mb-3 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-fw-warning-text"
              >
                Payment already in flight for this target — check your wallet.
              </div>
            )}

            {!busy && qrDataUrl && invoice && (
              <div className="mb-4 w-full min-w-0 overflow-hidden p-3 rounded-xl bg-fw-surface-0 border border-fw-outline-variant flex flex-col items-center gap-2.5">
                <img
                  src={qrDataUrl}
                  alt="Lightning invoice QR"
                  className="w-56 h-56 max-w-full rounded-xl bg-white p-1.5 [image-rendering:pixelated]"
                />
                <div className="flex items-center gap-2 w-full min-w-0 overflow-hidden">
                  <code className="min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-[11px] font-mono text-fw-muted">
                    {invoice}
                  </code>
                  <button
                    onClick={copyInvoice}
                    className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-xs flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    {copied ? <Check className="w-3.5 h-3.5 text-fw-success-text" /> : <Copy className="w-3.5 h-3.5" />}
                    {copied ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            )}

            <div className="mb-3 flex items-center justify-between gap-2 text-xs">
              <span className="text-fw-muted shrink-0">External wallet</span>
              <select
                value={externalZapWallet}
                onChange={(e) => setExternalZapWallet(e.target.value as ExternalZapWalletId)}
                aria-label="External Lightning wallet"
                className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg bg-fw-surface-0 border border-fw-outline-variant text-xs text-fw-text focus:outline-none focus:border-fw-primary cursor-pointer"
              >
                {EXTERNAL_ZAP_WALLETS.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            </div>

            {(() => {
              const selectedWalletDef = getExternalWalletDef(externalZapWallet)
              const buttonNodes: Array<{ key: 'nwc' | 'webln' | 'external' | 'qr'; node: React.ReactNode }> = []

              if (nwcUri) {
                buttonNodes.push({
                  key: 'nwc',
                  node: (
                    <button
                      key="nwc"
                      disabled={busy || pendingInFlight || amount < 1 || outOfSendableRange || !canCastPollVote}
                      onClick={() => handleGenerateOrPay('nwc')}
                      className="w-full py-2.5 rounded-xl bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-fw-on-primary font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
                    >
                      <Wallet className="w-4 h-4" />
                      {busy ? 'Paying via NWC…' : `Pay ${amount.toLocaleString()} sats with NWC`}
                    </button>
                  ),
                })
              }

              if (hasWebln) {
                // When NWC is configured (and not explicitly preferred as WebLN), NWC is the
                // primary action and WebLN is a secondary option — an injected but locked/unconfigured
                // WebLN extension (e.g. an extension with no active account) must never outrank NWC.
                const weblnPrimary = !nwcUri || preferredZapMethod === 'webln'
                buttonNodes.push({
                  key: 'webln',
                  node: (
                    <button
                      key="webln"
                      disabled={busy || pendingInFlight || amount < 1 || outOfSendableRange || !canCastPollVote}
                      onClick={() => handleGenerateOrPay('webln')}
                      className={`w-full py-2.5 rounded-xl disabled:opacity-50 font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer ${
                        weblnPrimary
                          ? 'bg-fw-zap hover:bg-fw-zap text-black'
                          : 'bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-fw-text'
                      }`}
                    >
                      <Zap className="w-4 h-4" />
                      {busy ? 'Opening WebLN…' : `Pay ${amount.toLocaleString()} sats with WebLN`}
                    </button>
                  ),
                })
              }

              const externalPrimary =
                preferredZapMethod === 'external' || (!nwcUri && !hasWebln && preferredZapMethod !== 'qr')
              buttonNodes.push({
                key: 'external',
                node: (
                  <button
                    key="external"
                    disabled={busy || pendingInFlight || amount < 1 || outOfSendableRange || !canCastPollVote}
                    onClick={() => handleGenerateOrPay('external')}
                    className={`w-full py-2.5 rounded-xl disabled:opacity-50 font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer ${
                      externalPrimary
                        ? 'bg-fw-zap hover:bg-fw-zap text-black'
                        : 'bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-fw-text'
                    }`}
                  >
                    <ExternalLink className="w-4 h-4" />
                    {busy ? 'Opening wallet…' : `Open in ${selectedWalletDef.name}`}
                  </button>
                ),
              })

              buttonNodes.push({
                key: 'qr',
                node: (
                  <button
                    key="qr"
                    disabled={busy || pendingInFlight || amount < 1 || outOfSendableRange || !canCastPollVote}
                    onClick={() => handleGenerateOrPay('qr')}
                    className={`w-full py-2.5 rounded-xl disabled:opacity-50 font-medium text-sm cursor-pointer ${
                      preferredZapMethod === 'qr'
                        ? 'bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary font-semibold'
                        : 'bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant'
                    }`}
                  >
                    {busy ? 'Generating invoice…' : invoice ? 'Refresh Invoice QR' : 'Show Lightning Invoice QR'}
                  </button>
                ),
              })

              if (preferredZapMethod !== 'auto') {
                buttonNodes.sort((a, b) =>
                  a.key === preferredZapMethod ? -1 : b.key === preferredZapMethod ? 1 : 0,
                )
              }

              return <div className="flex flex-col gap-2">{buttonNodes.map((b) => b.node)}</div>
            })()}
          </>
        )}
      </div>
    </div>
  )

  return typeof document !== 'undefined' ? createPortal(modal, document.body) : null
}
