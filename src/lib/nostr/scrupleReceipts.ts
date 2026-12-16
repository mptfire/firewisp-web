/**
 * L1 Scrap receipts (kind:9323) for firewisp.de:
 *  - resolve a recipient's `xsl1…` address from NIP-A3 kind:10133 events;
 *  - publish a kind:9323 receipt via the user's FireWispSigner ONLY after payment settles;
 *  - verify/deduplicate visible receipts with §1.3 anti-backdating + contested guard and a
 *    caller-supplied on-chain verifier so passive scrolling never fires unbatched Electrum lookups.
 */
import type { Event } from 'nostr-tools/pure'
import {
  buildScrapReceiptTemplate,
  deduplicateScrapReceipts,
  extractScruplePayto,
  type ScrapReceiptDedupeOptions,
} from './swc-core/index'
import type { FireWispSigner } from './signer'

export type ScrapBadgeState = 'unverified' | 'pending' | 'confirmed' | 'contested' | 'invalid'

export interface VerifiedScrapBadge {
  event: Event
  txid: string
  vout: number
  amountGrains: string
  address: string
  state: ScrapBadgeState
}

/** Extracts recipient xsl1... from NIP-A3 (kind:10133): newest event wins. */
export function resolveRecipientScrupleAddress(kind10133Events: Event[]): string | null {
  const newest = [...kind10133Events].sort((a, b) => b.created_at - a.created_at)[0]
  return newest ? extractScruplePayto(newest) : null
}

export interface PublishScrapReceiptParams {
  recipientPubkey: string
  address: string
  txid: string
  vout: number
  amountGrains: string
  noteId?: string
  /** Addressable event coordinate ("kind:pubkey:d") for live-stream / addressable Scraps. */
  eventCoordinate?: string
  relayHint?: string
  comment?: string
}

/** Signs and publishes kind:9323. Call ONLY once pay_scruple/lookup_payment reached mempool/confirmed. */
export async function publishScrapReceipt(
  signer: Pick<FireWispSigner, 'signEvent'>,
  publishEvent: (evt: Event) => Promise<unknown>,
  params: PublishScrapReceiptParams,
): Promise<Event> {
  const template = buildScrapReceiptTemplate(params)
  const signed = await signer.signEvent(template)
  await publishEvent(signed)
  return signed
}

export type OnChainScrapState = 'mempool' | 'confirmed' | 'invalid'

export interface OnChainScrapQuery {
  txid: string
  vout: number
  address: string
  minGrains: bigint
}

/**
 * Deduplicates kind:9323 events with §1.3 anti-backdating + contested guards, then verifies
 * (only) the accepted, visible receipts against `verifyOnChain`. UIs should pass only receipts
 * for currently visible notes/badges.
 */
export async function verifyVisibleScrapReceipts(
  rawReceipts: Event[],
  dedupeOpts: ScrapReceiptDedupeOptions,
  verifyOnChain: (q: OnChainScrapQuery) => Promise<OnChainScrapState>,
): Promise<VerifiedScrapBadge[]> {
  const { accepted, contestedTxOutputs } = deduplicateScrapReceipts(rawReceipts, dedupeOpts)
  const contested = new Set(contestedTxOutputs)
  const out: VerifiedScrapBadge[] = []
  for (const evt of accepted) {
    const txid = evt.tags.find((t) => t[0] === 'txid')?.[1]?.toLowerCase()
    const voutRaw = evt.tags.find((t) => t[0] === 'vout')?.[1]
    const amountGrains = evt.tags.find((t) => t[0] === 'amount')?.[1]
    const addressTag = evt.tags.find((t) => t[0] === 'payto' && t[1] === 'scruple' && typeof t[2] === 'string')
    const address = addressTag?.[2]
    if (!txid || voutRaw === undefined || !amountGrains || !address) continue
    const vout = Number(voutRaw)
    if (!Number.isInteger(vout) || vout < 0) continue
    let chainState: OnChainScrapState
    try {
      chainState = await verifyOnChain({ txid, vout, address, minGrains: BigInt(amountGrains) })
    } catch {
      chainState = 'invalid'
    }
    if (chainState === 'invalid') continue
    const key = `${txid}:${vout}`
    const state: ScrapBadgeState = contested.has(key)
      ? 'contested'
      : chainState === 'confirmed'
        ? 'confirmed'
        : 'pending'
    out.push({ event: evt, txid, vout, amountGrains, address, state })
  }
  return out
}
