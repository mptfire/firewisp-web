import { afterEach, describe, expect, it, vi } from 'vitest'
import { bytesToHex } from 'nostr-tools/utils'
import { hexToBytes } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'

const sha256Hex = (bytes: Uint8Array): string => bytesToHex(sha256(bytes))
import {
  WEBLN_ENABLE_TIMEOUT_MESSAGE,
  WEBLN_PAYMENT_TIMEOUT_MESSAGE,
  payInvoiceWithWebln,
} from '../nostr/nip57'

/**
 * Audit run-2 batch C — `lightning.lb6.webln-no-timeout-hang-bricks-bar`:
 * enable() 15 s (pre-payment, safe to retry) / sendPayment() 60 s (outcome UNKNOWN — no auto-retry),
 * error taxonomy, preimage validation (tolerating empty/omitted preimages).
 */
function stubWebln(webln: { enable: () => Promise<void>; sendPayment: (inv: string) => Promise<{ preimage?: string }> } | undefined) {
  vi.stubGlobal('window', webln ? { webln } : {})
}

describe('payInvoiceWithWebln timeouts, error mapping and preimage validation (batch C)', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('rejects after 15 s when enable() never settles (safe pre-payment retry message)', async () => {
    vi.useFakeTimers()
    stubWebln({ enable: () => new Promise<void>(() => {}), sendPayment: async () => ({ preimage: '' }) })
    const p = payInvoiceWithWebln('lnbc1whatever')
    const assertion = expect(p).rejects.toThrow(WEBLN_ENABLE_TIMEOUT_MESSAGE)
    await vi.advanceTimersByTimeAsync(15_000)
    await assertion
  })

  it('rejects after 60 s when sendPayment() never settles (outcome-unknown message)', async () => {
    vi.useFakeTimers()
    stubWebln({ enable: async () => {}, sendPayment: () => new Promise(() => {}) })
    const p = payInvoiceWithWebln('lnbc1whatever')
    const assertion = expect(p).rejects.toThrow(WEBLN_PAYMENT_TIMEOUT_MESSAGE)
    await vi.advanceTimersByTimeAsync(60_000)
    await assertion
    expect(WEBLN_PAYMENT_TIMEOUT_MESSAGE).toMatch(/may still complete/i)
  })

  it('maps UserRejected / Unsupported WebLN errors to short messages', async () => {
    stubWebln({
      enable: async () => {},
      sendPayment: async () => {
        throw new Error('User rejected the payment request')
      },
    })
    await expect(payInvoiceWithWebln('lnbc1x')).rejects.toThrow('You rejected the WebLN request.')
    stubWebln({
      enable: async () => {
        throw new Error('Unsupported method: sendPayment')
      },
      sendPayment: async () => ({ preimage: '' }),
    })
    await expect(payInvoiceWithWebln('lnbc1x')).rejects.toThrow('Your WebLN wallet does not support this request.')
  })

  it('validates a present preimage (64-hex + sha256(preimage) === paymentHash) and tolerates an empty/omitted one', async () => {
    // The preimage HASHES to the payment hash — use a real pair.
    const preimage = 'ab'.repeat(32)
    const paymentHash = sha256Hex(hexToBytes(preimage))
    const invoice = encodeBolt11ForTests({ paymentHash })
    // matching preimage accepted
    stubWebln({ enable: async () => {}, sendPayment: async () => ({ preimage }) })
    await expect(payInvoiceWithWebln(invoice)).resolves.toBe(preimage)
    // mismatched preimage (different preimage → different hash) rejected
    stubWebln({ enable: async () => {}, sendPayment: async () => ({ preimage: 'cd'.repeat(32) }) })
    await expect(payInvoiceWithWebln(invoice)).rejects.toThrow(/does not match the invoice payment hash/)
    // non-hex preimage rejected
    stubWebln({ enable: async () => {}, sendPayment: async () => ({ preimage: 'not-hex' }) })
    await expect(payInvoiceWithWebln(invoice)).rejects.toThrow(/invalid payment preimage/)
    // empty / omitted preimage tolerated (provider-dependent)
    stubWebln({ enable: async () => {}, sendPayment: async () => ({ preimage: '' }) })
    await expect(payInvoiceWithWebln(invoice)).resolves.toBe('')
    stubWebln({ enable: async () => {}, sendPayment: async () => ({}) })
    await expect(payInvoiceWithWebln(invoice)).resolves.toBe('')
  })
})
