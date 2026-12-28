import { afterEach, describe, expect, it, vi } from 'vitest'
import { SimplePool } from 'nostr-tools/pool'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import * as nip44 from 'nostr-tools/nip44'
import { bytesToHex, hexToBytes } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'
import {
  NWC_INFO_WAIT_MS,
  NWC_REQUEST_TIMEOUT_MS,
  extractNwcPublishReasons,
  payInvoiceWithNwc,
} from '../nostr/nip57'

function buildNwcFixture() {
  const walletSk = generateSecretKey()
  const walletPk = getPublicKey(walletSk)
  const clientSk = generateSecretKey()
  const clientSecretHex = bytesToHex(clientSk)
  const clientPk = getPublicKey(clientSk)
  const nwcUri = `nostr+walletconnect://${walletPk}?relay=wss://nwc.example.invalid&secret=${clientSecretHex}`
  const preimage = '7f'.repeat(32)
  const paymentHash = bytesToHex(sha256(hexToBytes(preimage)))
  const invoice = encodeBolt11ForTests({ paymentHash, amountMsats: 121_000 })

  const makeInfoEvent = () =>
    finalizeEvent(
      {
        kind: 13194,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['encryption', 'nip44_v2 nip04']],
        content: 'pay_invoice',
      },
      walletSk,
    )

  const makeResponseEvent = (reqId: string, payload: Record<string, unknown>) => {
    const convKey = nip44.v2.utils.getConversationKey(walletSk, clientPk)
    return finalizeEvent(
      {
        kind: 23195,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['p', clientPk],
          ['e', reqId],
        ],
        content: nip44.v2.encrypt(JSON.stringify(payload), convKey),
      },
      walletSk,
    )
  }

  return { nwcUri, invoice, preimage, makeInfoEvent, makeResponseEvent }
}

describe('payInvoiceWithNwc publish resilience & AggregateError unwrapping', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('succeeds when relay OK times out (publish timed out) but wallet still replies with valid kind:23195', async () => {
    const { nwcUri, invoice, preimage, makeInfoEvent, makeResponseEvent } = buildNwcFixture()
    let onResponseEvent: ((ev: ReturnType<typeof makeResponseEvent>) => void) | null = null

    vi.spyOn(SimplePool.prototype, 'subscribeMany').mockImplementation((_relays, filter, handlers) => {
      const kinds = (filter as { kinds?: number[] }).kinds || []
      if (kinds.includes(13194)) {
        queueMicrotask(() => handlers.onevent?.(makeInfoEvent()))
      } else if (kinds.includes(23195)) {
        onResponseEvent = handlers.onevent as typeof onResponseEvent
      }
      return { close: vi.fn() } as unknown as ReturnType<SimplePool['subscribeMany']>
    })

    vi.spyOn(SimplePool.prototype, 'publish').mockImplementation((_relays, ev) => {
      // Relay forwarded the request to wallet, but OK timed out before wallet finished paying
      setTimeout(() => {
        onResponseEvent?.(
          makeResponseEvent(ev.id, {
            result_type: 'pay_invoice',
            result: { preimage },
          }),
        )
      }, 20)
      return [Promise.reject(new Error('publish timed out'))]
    })
    vi.spyOn(SimplePool.prototype, 'close').mockImplementation(() => {})

    await expect(payInvoiceWithNwc(nwcUri, invoice)).resolves.toBe(preimage)
  })

  it('succeeds immediately when kind:23195 arrives before publish OK settles', async () => {
    const { nwcUri, invoice, preimage, makeInfoEvent, makeResponseEvent } = buildNwcFixture()
    let onResponseEvent: ((ev: ReturnType<typeof makeResponseEvent>) => void) | null = null

    vi.spyOn(SimplePool.prototype, 'subscribeMany').mockImplementation((_relays, filter, handlers) => {
      const kinds = (filter as { kinds?: number[] }).kinds || []
      if (kinds.includes(13194)) {
        queueMicrotask(() => handlers.onevent?.(makeInfoEvent()))
      } else if (kinds.includes(23195)) {
        onResponseEvent = handlers.onevent as typeof onResponseEvent
      }
      return { close: vi.fn() } as unknown as ReturnType<SimplePool['subscribeMany']>
    })

    vi.spyOn(SimplePool.prototype, 'publish').mockImplementation((_relays, ev) => {
      queueMicrotask(() => {
        onResponseEvent?.(
          makeResponseEvent(ev.id, {
            result_type: 'pay_invoice',
            result: { preimage },
          }),
        )
      })
      // Never-resolving OK promise
      return [new Promise<string>(() => {})]
    })
    vi.spyOn(SimplePool.prototype, 'close').mockImplementation(() => {})

    await expect(payInvoiceWithNwc(nwcUri, invoice)).resolves.toBe(preimage)
  })

  it('surfaces wallet NIP-47 error even if relay OK timed out', async () => {
    const { nwcUri, invoice, makeInfoEvent, makeResponseEvent } = buildNwcFixture()
    let onResponseEvent: ((ev: ReturnType<typeof makeResponseEvent>) => void) | null = null

    vi.spyOn(SimplePool.prototype, 'subscribeMany').mockImplementation((_relays, filter, handlers) => {
      const kinds = (filter as { kinds?: number[] }).kinds || []
      if (kinds.includes(13194)) {
        queueMicrotask(() => handlers.onevent?.(makeInfoEvent()))
      } else if (kinds.includes(23195)) {
        onResponseEvent = handlers.onevent as typeof onResponseEvent
      }
      return { close: vi.fn() } as unknown as ReturnType<SimplePool['subscribeMany']>
    })

    vi.spyOn(SimplePool.prototype, 'publish').mockImplementation((_relays, ev) => {
      setTimeout(() => {
        onResponseEvent?.(
          makeResponseEvent(ev.id, {
            result_type: 'pay_invoice',
            error: { code: 'INSUFFICIENT_BALANCE', message: 'not enough sats' },
          }),
        )
      }, 10)
      return [Promise.reject(new Error('publish timed out'))]
    })
    vi.spyOn(SimplePool.prototype, 'close').mockImplementation(() => {})

    await expect(payInvoiceWithNwc(nwcUri, invoice)).rejects.toThrow(
      'NWC wallet has insufficient balance.',
    )
  })

  it('unwraps AggregateError with check-wallet warning when OK times out and no 23195 arrives', async () => {
    vi.useFakeTimers()
    const { nwcUri, invoice } = buildNwcFixture()

    vi.spyOn(SimplePool.prototype, 'subscribeMany').mockImplementation(() => {
      return { close: vi.fn() } as unknown as ReturnType<SimplePool['subscribeMany']>
    })
    vi.spyOn(SimplePool.prototype, 'publish').mockImplementation(() => [
      Promise.reject(new Error('publish timed out')),
    ])
    vi.spyOn(SimplePool.prototype, 'close').mockImplementation(() => {})

    const p = payInvoiceWithNwc(nwcUri, invoice)
    const assertion = expect(p).rejects.toThrow(
      /NWC relay did not confirm request \(publish timed out\) — the payment may still complete; check your wallet before retrying\./,
    )
    await vi.advanceTimersByTimeAsync(NWC_INFO_WAIT_MS + NWC_REQUEST_TIMEOUT_MS + 50)
    await assertion
  })

  it('fails fast without waiting 25s when all relays fail before sending (connection failure)', async () => {
    const { nwcUri, invoice, makeInfoEvent } = buildNwcFixture()

    vi.spyOn(SimplePool.prototype, 'subscribeMany').mockImplementation((_relays, filter, handlers) => {
      const kinds = (filter as { kinds?: number[] }).kinds || []
      if (kinds.includes(13194)) {
        queueMicrotask(() => handlers.onevent?.(makeInfoEvent()))
      }
      return { close: vi.fn() } as unknown as ReturnType<SimplePool['subscribeMany']>
    })
    vi.spyOn(SimplePool.prototype, 'publish').mockImplementation(() => [
      Promise.reject('connection failure: socket closed'),
    ])
    vi.spyOn(SimplePool.prototype, 'close').mockImplementation(() => {})

    await expect(payInvoiceWithNwc(nwcUri, invoice)).rejects.toThrow(
      /Could not reach NWC relay \(connection failure: socket closed\)/,
    )
  })

  it('extractNwcPublishReasons strips generic AggregateError wording and deduplicates inner errors', () => {
    const agg = new AggregateError(
      [new Error('publish timed out'), new Error('publish timed out'), 'restricted: auth needed'],
      'All promises were rejected',
    )
    expect(extractNwcPublishReasons(agg)).toEqual([
      'publish timed out',
      'restricted: auth needed',
    ])
  })
})
