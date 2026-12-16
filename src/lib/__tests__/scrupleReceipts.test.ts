import { describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure'
import type { Event } from 'nostr-tools/pure'
import {
  buildScrapReceiptTemplate,
  encodeScrupleAddress,
  makeAddressHash,
} from '../nostr/swc-core/index'
import {
  publishScrapReceipt,
  resolveRecipientScrupleAddress,
  verifyVisibleScrapReceipts,
} from '../nostr/scrupleReceipts'

const ADDRESS = encodeScrupleAddress('mainnet', 1, makeAddressHash('ab'))
const RECIPIENT = '11'.repeat(32)
const TXID = 'ab'.repeat(32)
const NOTE_ID = '22'.repeat(32)

function signReceipt(
  secret: Uint8Array,
  overrides: Record<string, unknown> = {},
): Event {
  const tpl = buildScrapReceiptTemplate({
    recipientPubkey: RECIPIENT,
    address: ADDRESS,
    txid: TXID,
    vout: 0,
    amountGrains: '100000000',
    createdAt: 1_800_000_000,
    ...overrides,
  })
  return finalizeEvent(tpl, secret) as Event
}

describe('resolveRecipientScrupleAddress', () => {
  it('picks the newest kind:10133 event with a valid scruple payto target', () => {
    const oldEvt = finalizeEvent(
      { kind: 10133, created_at: 100, tags: [['payto', 'scruple', ADDRESS]], content: '' },
      generateSecretKey(),
    ) as Event
    const newAddress = encodeScrupleAddress('mainnet', 1, makeAddressHash('cd'))
    const newEvt = finalizeEvent(
      { kind: 10133, created_at: 200, tags: [['payto', 'scruple', newAddress]], content: '' },
      generateSecretKey(),
    ) as Event
    expect(resolveRecipientScrupleAddress([oldEvt, newEvt])).toBe(newAddress)
    expect(resolveRecipientScrupleAddress([])).toBeNull()
  })
})

describe('publishScrapReceipt', () => {
  it('signs a kind:9323 template with the signer and publishes the signed event', async () => {
    const secret = generateSecretKey()
    const published: Event[] = []
    const signer = { signEvent: vi.fn(async (tpl: Parameters<typeof finalizeEvent>[0]) => finalizeEvent(tpl, secret)) }
    const signed = await publishScrapReceipt(
      signer as never,
      async (evt) => {
        published.push(evt)
      },
      {
        recipientPubkey: RECIPIENT,
        address: ADDRESS,
        txid: TXID,
        vout: 2,
        amountGrains: '100000000',
        noteId: NOTE_ID,
        comment: 'Nice post!',
      },
    )
    expect(signed.kind).toBe(9323)
    expect(signed.tags).toContainEqual(['txid', TXID])
    expect(signed.tags).toContainEqual(['vout', '2'])
    expect(signed.tags).toContainEqual(['amount', '100000000'])
    expect(signed.tags).toContainEqual(['payto', 'scruple', ADDRESS])
    expect(signed.tags).toContainEqual(['e', NOTE_ID])
    expect(signed.content).toBe('Nice post!')
    expect(published).toEqual([signed])
  })
})

describe('verifyVisibleScrapReceipts (lazy SPV verification + §1.3 dedupe)', () => {
  it('verifies only accepted visible receipts and maps mempool/confirmed badges', async () => {
    const secret = generateSecretKey()
    const evt = signReceipt(secret)
    const verify = vi.fn(async () => 'confirmed' as const)
    const badges = await verifyVisibleScrapReceipts([evt], { nowSec: 1_800_000_100 }, verify)
    expect(badges).toHaveLength(1)
    expect(badges[0]).toMatchObject({ txid: TXID, vout: 0, amountGrains: '100000000', address: ADDRESS, state: 'confirmed' })
    expect(verify).toHaveBeenCalledTimes(1)
    expect(verify).toHaveBeenCalledWith({ txid: TXID, vout: 0, address: ADDRESS, minGrains: 100_000_000n })
  })

  it('does NOT call the on-chain verifier for backdated receipts rejected by §1.3', async () => {
    const secret = generateSecretKey()
    const backdated = signReceipt(secret, { noteId: NOTE_ID, createdAt: 1_999 })
    const verify = vi.fn(async () => 'confirmed' as const)
    const badges = await verifyVisibleScrapReceipts(
      [backdated],
      { nowSec: 1_800_000_100, targetCreatedAtById: { [NOTE_ID]: 2_000 } },
      verify,
    )
    expect(badges).toEqual([])
    expect(verify).not.toHaveBeenCalled()
  })

  it('flags conflicting receipts as contested and verifies only the winning receipt', async () => {
    const early = signReceipt(generateSecretKey(), { createdAt: 1_800_000_010 })
    const late = signReceipt(generateSecretKey(), { createdAt: 1_800_000_050 })
    const verify = vi.fn(async () => 'mempool' as const)
    const badges = await verifyVisibleScrapReceipts([late, early], { nowSec: 1_800_000_100 }, verify)
    expect(badges).toHaveLength(1)
    expect(badges[0]!.event.id).toBe(early.id)
    expect(badges[0]!.state).toBe('contested')
    expect(verify).toHaveBeenCalledTimes(1)
  })

  it('drops receipts the chain verifier marks invalid and handles verifier exceptions', async () => {
    const secret = generateSecretKey()
    const evt = signReceipt(secret)
    const invalid = await verifyVisibleScrapReceipts([evt], { nowSec: 1_800_000_100 }, async () => 'invalid')
    expect(invalid).toEqual([])
    const threw = await verifyVisibleScrapReceipts([evt], { nowSec: 1_800_000_100 }, async () => {
      throw new Error('electrum down')
    })
    expect(threw).toEqual([])
  })
})
