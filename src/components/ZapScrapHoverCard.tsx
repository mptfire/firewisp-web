import { useEffect, useMemo, type RefObject } from 'react'
import { Link } from 'react-router-dom'
import * as nip19 from 'nostr-tools/nip19'
import { Zap } from 'lucide-react'
import { AnchoredPopover } from './AnchoredPopover'
import { Avatar } from './Avatar'
import { useNostrStore, type NoteZapReceiptEntry } from '../lib/store/useNostrStore'
import { fmtGrainsK, type ScrapReceipt } from '../lib/store/useScrapStore'

const MAX_VISIBLE_ROWS = 8

function shortPubkey(pk: string): string {
  try {
    const npub = nip19.npubEncode(pk)
    return `${npub.slice(0, 12)}…${npub.slice(-4)}`
  } catch {
    return `${pk.slice(0, 8)}…${pk.slice(-4)}`
  }
}

export interface ZapScrapHoverCardProps {
  mode: 'zap' | 'scrap'
  isOpen: boolean
  anchorRef: RefObject<HTMLElement | null>
  onClose: () => void
  onMouseEnter: () => void
  onMouseLeave: () => void
  zapReceipts?: NoteZapReceiptEntry[]
  zapTotalSats?: number
  scrapReceipts?: ScrapReceipt[]
  scrapTotalGrains?: string
  scrapCount?: number
}

export function ZapScrapHoverCard({
  mode,
  isOpen,
  anchorRef,
  onClose,
  onMouseEnter,
  onMouseLeave,
  zapReceipts,
  zapTotalSats = 0,
  scrapReceipts,
  scrapTotalGrains = '0',
  scrapCount = 0,
}: ZapScrapHoverCardProps) {
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)

  const rows = useMemo(() => {
    if (mode === 'zap') {
      return (zapReceipts ?? []).slice(0, MAX_VISIBLE_ROWS).map((r) => ({
        key: r.id,
        pubkey: r.senderPubkey,
        amountLabel: `${r.sats.toLocaleString()}`,
        comment: r.comment,
      }))
    }
    return (scrapReceipts ?? []).slice(0, MAX_VISIBLE_ROWS).map((r) => ({
      key: `${r.txid}:${r.vout}`,
      pubkey: r.pubkey,
      amountLabel: fmtGrainsK(r.amountGrains) || r.amountGrains,
      comment: undefined as string | undefined,
    }))
  }, [mode, zapReceipts, scrapReceipts])

  const totalItems = mode === 'zap' ? (zapReceipts?.length ?? 0) : Math.max(scrapCount, scrapReceipts?.length ?? 0)
  const overflowCount = Math.max(0, totalItems - rows.length)

  useEffect(() => {
    if (!isOpen || rows.length === 0) return
    const missing = [...new Set(rows.map((r) => r.pubkey).filter((pk) => pk && !profiles[pk]))].slice(0, 12)
    if (missing.length > 0) {
      void fetchProfiles(missing)
    }
  }, [isOpen, rows, profiles, fetchProfiles])

  if (!isOpen || rows.length === 0) return null

  return (
    <AnchoredPopover
      isOpen={isOpen}
      anchorRef={anchorRef}
      onClose={onClose}
      preferredPlacement="top"
      align="center"
      role="dialog"
      ariaLabel={mode === 'zap' ? 'Zapped by' : 'Scrapped by'}
      gap={6}
      restoreFocusOnEscape={false}
      className="w-64 max-w-[85vw] bg-fw-surface-1 border border-fw-outline-variant shadow-xl"
    >
      <div onMouseEnter={onMouseEnter} onMouseLeave={onMouseLeave} className="text-xs">
        <div className="px-2.5 py-1.5 border-b border-fw-outline-variant flex items-center justify-between gap-2 bg-fw-surface-2/70">
          <span className="font-semibold text-fw-text inline-flex items-center gap-1">
            {mode === 'zap' ? (
              <>
                <Zap className="w-3.5 h-3.5 text-fw-zap-text" />
                <span>Zapped by</span>
              </>
            ) : (
              <>
                <span aria-hidden="true" className="text-sm leading-none font-semibold text-fw-accent-text">
                  ℈
                </span>
                <span>Scrapped by</span>
              </>
            )}
          </span>
          <span
            className={`font-mono tabular-nums text-[11px] font-semibold ${
              mode === 'zap' ? 'text-fw-zap-text' : 'text-fw-accent-text'
            }`}
          >
            {mode === 'zap'
              ? `${zapTotalSats.toLocaleString()} sats`
              : `${fmtGrainsK(scrapTotalGrains) || scrapTotalGrains} grains`}
          </span>
        </div>

        <div className="divide-y divide-fw-outline-variant/50 max-h-64 overflow-y-auto">
          {rows.map((row) => {
            const p = row.pubkey ? profiles[row.pubkey] : undefined
            const name =
              p?.display_name?.trim() ||
              p?.name?.trim() ||
              (row.pubkey ? shortPubkey(row.pubkey) : 'Anonymous')
            return (
              <div key={row.key} className="px-2.5 py-1.5 hover:bg-fw-surface-2/60 transition">
                <div className="flex items-center justify-between gap-2">
                  {row.pubkey ? (
                    <Link
                      to={`/p/${row.pubkey}`}
                      onClick={onClose}
                      className="flex items-center gap-1.5 min-w-0 flex-1 text-fw-text hover:underline"
                    >
                      <Avatar src={p?.picture} pubkey={row.pubkey} name={name} size="xs" disableHoverPreview />
                      <span className="truncate font-medium">{name}</span>
                    </Link>
                  ) : (
                    <span className="text-fw-muted truncate flex-1">{name}</span>
                  )}
                  <span
                    className={`font-mono tabular-nums text-[11px] font-semibold shrink-0 inline-flex items-center gap-0.5 ${
                      mode === 'zap' ? 'text-fw-zap-text' : 'text-fw-accent-text'
                    }`}
                  >
                    {mode === 'zap' ? <Zap className="w-3 h-3" /> : <span aria-hidden="true">℈</span>}
                    {row.amountLabel}
                  </span>
                </div>
                {row.comment && (
                  <p className="mt-0.5 pl-6 text-[11px] text-fw-muted truncate" title={row.comment}>
                    {row.comment}
                  </p>
                )}
              </div>
            )
          })}
        </div>

        {(overflowCount > 0 || mode === 'scrap') && (
          <div className="px-2.5 py-1 border-t border-fw-outline-variant/60 flex items-center justify-between gap-2 text-[10px] text-fw-muted bg-fw-surface-2/40">
            <span>
              {overflowCount > 0
                ? `+${overflowCount} more ${mode === 'zap' ? (overflowCount === 1 ? 'zap' : 'zaps') : overflowCount === 1 ? 'receipt' : 'receipts'}`
                : `${totalItems} ${totalItems === 1 ? 'receipt' : 'receipts'}`}
            </span>
            {mode === 'scrap' && <span>unverified</span>}
          </div>
        )}
      </div>
    </AnchoredPopover>
  )
}
