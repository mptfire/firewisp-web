// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ZapModal } from '../../components/ZapModal'
import { StreamZapBar } from '../../components/StreamZapBar'
import {
  formatUsd,
  getBtcUsdPrice,
  grinderZapSats,
  resetBtcPriceCacheForTests,
} from '../btcPrice'

const mocks = vi.hoisted(() => ({
  requestZapInvoice: vi.fn(async () => 'lnbc1mockinvoice'),
  payInvoiceWithWebln: vi.fn(async () => 'preimage'),
  payInvoiceWithNwc: vi.fn(async () => 'preimage'),
}))

vi.mock('../nostr/nip57', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../nostr/nip57')>()
  return {
    ...actual,
    fetchLnurlPayMetadata: vi.fn(async () => null),
    requestZapInvoice: mocks.requestZapInvoice,
    payInvoiceWithWebln: mocks.payInvoiceWithWebln,
    payInvoiceWithNwc: mocks.payInvoiceWithNwc,
  }
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('GrinderZap — BTC price ÷ 1000 math + price helper', () => {
  afterEach(() => {
    resetBtcPriceCacheForTests()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('grinderZapSats: price ÷ 1000, rounded, min 1, capped', () => {
    expect(grinderZapSats(45100)).toBe(45)
    expect(grinderZapSats(45630)).toBe(46)
    expect(grinderZapSats(45500)).toBe(46)
    expect(grinderZapSats(100)).toBe(1)
    expect(grinderZapSats(0)).toBe(0)
    expect(grinderZapSats(Number.NaN)).toBe(0)
    expect(grinderZapSats(50_000_000)).toBe(50_000)
    expect(grinderZapSats(20_000_000_000)).toBe(9_999_999)
  })

  it('formatUsd renders a grouped dollar amount', () => {
    expect(formatUsd(45100)).toBe('$45,100')
    expect(formatUsd(45630.4)).toBe('$45,630')
  })

  it('getBtcUsdPrice fetches /api/btc-price once and caches for 60s', async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, json: async () => ({ usd: 45100, updatedAt: 1 }) }))
    vi.stubGlobal('fetch', fetchMock)
    expect(await getBtcUsdPrice()).toBe(45100)
    expect(await getBtcUsdPrice()).toBe(45100)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect((fetchMock.mock.calls[0] as unknown[])[0]).toBe('/api/btc-price')
  })

  it('getBtcUsdPrice returns null on failure or invalid payload', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })))
    expect(await getBtcUsdPrice()).toBeNull()
    resetBtcPriceCacheForTests()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ usd: 'nope' }) })))
    expect(await getBtcUsdPrice()).toBeNull()
  })

  it('getBtcUsdPrice passes an AbortSignal timeout and returns null on AbortError', async () => {
    const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal)
      const err = new Error('The operation was aborted')
      err.name = 'AbortError'
      throw err
    })
    vi.stubGlobal('fetch', fetchMock)
    expect(await getBtcUsdPrice()).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('GrinderZap — StreamZapBar button + confirm flow', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(() => {
    ;(window as unknown as { webln?: unknown }).webln = {
      enable: async () => {},
      sendPayment: async () => ({ preimage: 'x' }),
    }
    resetBtcPriceCacheForTests()
    mocks.requestZapInvoice.mockClear()
    mocks.payInvoiceWithWebln.mockClear()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({ usd: 45100, updatedAt: 1 }) })),
    )
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    if (container) {
      container.remove()
      container = null
    }
    delete (window as unknown as { webln?: unknown }).webln
    resetBtcPriceCacheForTests()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('GrinderZap computes 45 sats from $45,100, opens the prefilled confirm, and sends only after confirm', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <StreamZapBar
          recipientPubkey={'a'.repeat(64)}
          recipientName="Studio"
          lud16="studio@example.com"
        />,
      )
    })

    const gz = container.querySelector<HTMLButtonElement>('[data-testid="grinder-zap-button"]')
    expect(gz).not.toBeNull()

    await act(async () => {
      gz!.click()
      await new Promise((r) => setTimeout(r, 0))
    })

    // Confirmation modal opens prefilled with the computed amount + the formula note.
    const note = document.body.querySelector('[data-testid="zap-amount-note"]')
    expect(note?.textContent).toContain('GrinderZap')
    expect(note?.textContent).toContain('$45,100')
    expect(note?.textContent).toContain('45 sats')
    // Nothing sent yet.
    expect(mocks.requestZapInvoice).not.toHaveBeenCalled()
    expect(mocks.payInvoiceWithWebln).not.toHaveBeenCalled()

    const payBtn = [...document.body.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Pay 45 sats with WebLN'),
    )
    expect(payBtn).toBeTruthy()

    await act(async () => {
      payBtn!.click()
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(mocks.requestZapInvoice).toHaveBeenCalledTimes(1)
    expect(mocks.requestZapInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ amountSats: 45 }),
    )
    expect(mocks.payInvoiceWithWebln).toHaveBeenCalledTimes(1)
  })

  it('GrinderZap shows an error and opens nothing when the price is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) })))
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <StreamZapBar
          recipientPubkey={'a'.repeat(64)}
          recipientName="Studio"
          lud16="studio@example.com"
        />,
      )
    })
    const gz = container.querySelector<HTMLButtonElement>('[data-testid="grinder-zap-button"]')
    await act(async () => {
      gz!.click()
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(container.textContent).toContain('Bitcoin price unavailable')
    expect(document.body.querySelector('[data-testid="zap-amount-note"]')).toBeNull()
  })

  it('GrinderZap stays enabled when the sats input is empty and still prefills the computed amount', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <StreamZapBar
          recipientPubkey={'a'.repeat(64)}
          recipientName="Studio"
          lud16="studio@example.com"
        />,
      )
    })
    const input = container.querySelector<HTMLInputElement>('input[inputmode="numeric"]')
    expect(input).not.toBeNull()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
      setter?.call(input, '')
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    expect(input!.value).toBe('')
    const gz = container.querySelector<HTMLButtonElement>('[data-testid="grinder-zap-button"]')
    expect(gz?.disabled).toBe(false)

    await act(async () => {
      gz!.click()
      await new Promise((r) => setTimeout(r, 0))
    })
    const note = document.body.querySelector('[data-testid="zap-amount-note"]')
    expect(note?.textContent).toContain('45 sats')
  })

  it('ZapModal accepts initialAmountSats + amountNote', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root?.render(
        <ZapModal
          recipientPubkey={'a'.repeat(64)}
          recipientName="Studio"
          lud16="studio@example.com"
          initialAmountSats={45}
          amountNote="GrinderZap · Bitcoin $45,100 ÷ 1000 = 45 sats"
          onClose={() => {}}
        />,
      )
    })
    expect(document.body.querySelector('[data-testid="zap-amount-note"]')?.textContent).toContain('45 sats')
    expect(document.body.textContent).toContain('Pay 45 sats with WebLN')
  })
})
