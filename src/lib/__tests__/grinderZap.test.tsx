// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ZapModal } from '../../components/ZapModal'
import { StreamZapBar } from '../../components/StreamZapBar'
import { useSettingsStore } from '../store/useSettingsStore'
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

  it('getBtcUsdPrice retries once on a transient network/HTTP failure', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({ ok: true, json: async () => ({ USD: 45100 }) })
    vi.stubGlobal('fetch', fetchMock)
    expect(await getBtcUsdPrice()).toBe(45100)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('getBtcUsdPrice still works when AbortSignal.timeout is unavailable (older browsers)', async () => {
    const originalTimeout = AbortSignal.timeout
    // Simulate older Safari/Firefox where AbortSignal.timeout is undefined
    ;(AbortSignal as unknown as { timeout?: unknown }).timeout = undefined
    const fetchMock = vi.fn(async (_input: unknown, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal)
      return { ok: true, json: async () => ({ USD: 45200 }) }
    })
    vi.stubGlobal('fetch', fetchMock)
    try {
      expect(await getBtcUsdPrice()).toBe(45200)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    } finally {
      ;(AbortSignal as unknown as { timeout?: unknown }).timeout = originalTimeout
    }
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
    useSettingsStore.setState({ nwcUri: '' })
    resetBtcPriceCacheForTests()
    mocks.requestZapInvoice.mockReset()
    mocks.requestZapInvoice.mockImplementation(async () => 'lnbc1mockinvoice')
    mocks.payInvoiceWithWebln.mockReset()
    mocks.payInvoiceWithWebln.mockImplementation(async () => 'preimage')
    mocks.payInvoiceWithNwc.mockReset()
    mocks.payInvoiceWithNwc.mockImplementation(async () => 'preimage')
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
    useSettingsStore.setState({ nwcUri: '' })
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
    // GrinderZap prefills the zap note with "GrinderZap" and locks it (read-only).
    const commentInput = document.body.querySelector<HTMLInputElement>('[data-testid="zap-comment-input"]')
    expect(commentInput?.value).toBe('GrinderZap')
    expect(commentInput?.readOnly).toBe(true)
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
      expect.objectContaining({ amountSats: 45, comment: 'GrinderZap' }),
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
      // getBtcUsdPrice retries a transient HTTP failure once after ~350ms
      await new Promise((r) => setTimeout(r, 450))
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

  it('GrinderZap falls back to manual BTC price entry after both price fetches fail', async () => {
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
      // wait past the 350ms single retry so both attempts fail
      await new Promise((r) => setTimeout(r, 450))
    })
    expect(container.textContent).toContain('Bitcoin price unavailable')
    const prompt = container.querySelector('[data-testid="grinder-manual-price-prompt"]')
    expect(prompt).not.toBeNull()
    const priceInput = container.querySelector<HTMLInputElement>('[data-testid="grinder-manual-price-input"]')
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
      setter?.call(priceInput, '30000')
      priceInput!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const submitBtn = container.querySelector<HTMLButtonElement>(
      '[data-testid="grinder-manual-price-submit"]',
    )
    await act(async () => {
      submitBtn!.click()
      await new Promise((r) => setTimeout(r, 0))
    })
    const note = document.body.querySelector('[data-testid="zap-amount-note"]')
    expect(note?.textContent).toContain('manual Bitcoin $30,000 ÷ 1000 = 30 sats')
    expect(document.body.textContent).toContain('Pay 30 sats with WebLN')
    expect(
      document.body.querySelector<HTMLInputElement>('[data-testid="zap-comment-input"]')?.value,
    ).toBe('GrinderZap')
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

  // --- GZ-NWC-1: NWC must never be shadowed by an injected (possibly locked) WebLN provider ---

  const NWC_URI =
    'nostr+walletconnect://' +
    'bb'.repeat(32) +
    '?relay=' +
    encodeURIComponent('wss://relay.damus.io') +
    '&secret=' +
    'cc'.repeat(32)

  it('NWC + WebLN both present: NWC is primary and clicking it pays 45 sats via NWC only', async () => {
    useSettingsStore.setState({ nwcUri: NWC_URI })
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

    expect(document.body.textContent).toContain('Pay 45 sats with WebLN')
    const nwcBtn = [...document.body.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Pay 45 sats with NWC'),
    ) as HTMLButtonElement | undefined
    expect(nwcBtn).toBeTruthy()
    expect(nwcBtn!.disabled).toBe(false)

    await act(async () => {
      nwcBtn!.click()
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(mocks.requestZapInvoice).toHaveBeenCalledTimes(1)
    expect(mocks.requestZapInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ amountSats: 45 }),
    )
    expect(mocks.payInvoiceWithNwc).toHaveBeenCalledTimes(1)
    expect(mocks.payInvoiceWithNwc).toHaveBeenCalledWith(NWC_URI, 'lnbc1mockinvoice')
    expect(mocks.payInvoiceWithWebln).toHaveBeenCalledTimes(0)
  })

  it('NWC only (no WebLN): GrinderZap pays 45 sats via NWC', async () => {
    delete (window as unknown as { webln?: unknown }).webln
    useSettingsStore.setState({ nwcUri: NWC_URI })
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
    expect(document.body.textContent).not.toContain('Pay 45 sats with WebLN')
    const nwcBtn = [...document.body.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Pay 45 sats with NWC'),
    ) as HTMLButtonElement | undefined
    expect(nwcBtn).toBeTruthy()
    await act(async () => {
      nwcBtn!.click()
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(mocks.requestZapInvoice).toHaveBeenCalledWith(
      expect.objectContaining({ amountSats: 45 }),
    )
    expect(mocks.payInvoiceWithNwc).toHaveBeenCalledWith(NWC_URI, 'lnbc1mockinvoice')
    expect(mocks.payInvoiceWithWebln).toHaveBeenCalledTimes(0)
  })

  it('WebLN throws "no active sidecar account": error shows, modal stays open, NWC setup link + QR stay enabled', async () => {
    mocks.payInvoiceWithWebln.mockRejectedValueOnce(new Error('no active sidecar account'))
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
    const weblnBtn = [...document.body.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Pay 45 sats with WebLN'),
    ) as HTMLButtonElement | undefined
    expect(weblnBtn).toBeTruthy()
    await act(async () => {
      weblnBtn!.click()
      await new Promise((r) => setTimeout(r, 0))
    })

    const errBox = document.body.querySelector('[data-testid="zap-error"]')
    expect(errBox?.textContent).toContain('no active sidecar account')
    // Modal stays open with its prefilled note.
    expect(document.body.querySelector('[data-testid="zap-amount-note"]')?.textContent).toContain('45 sats')
    // NWC setup hint + error-banner link remain available (nwcUri is not configured).
    const hintLink = document.body.querySelector<HTMLAnchorElement>(
      '[data-testid="zap-nwc-setup-hint"] a',
    )
    expect(hintLink).toBeTruthy()
    expect(hintLink!.getAttribute('href')).toBe('/settings')
    const errLink = document.body.querySelector<HTMLAnchorElement>(
      '[data-testid="zap-nwc-error-settings-link"]',
    )
    expect(errLink?.getAttribute('href')).toBe('/settings')
    // QR fallback stays enabled and clickable; clicking it clears the stale WebLN error.
    const qrBtn = [...document.body.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Invoice QR'),
    ) as HTMLButtonElement | undefined
    expect(qrBtn).toBeTruthy()
    expect(qrBtn!.disabled).toBe(false)
    await act(async () => {
      qrBtn!.click()
      await new Promise((r) => setTimeout(r, 0))
    })
    expect(document.body.querySelector('[data-testid="zap-error"]')).toBeNull()
  })
})
