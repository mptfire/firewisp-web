// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ZapModal } from '../../components/ZapModal'
import { StreamZapBar } from '../../components/StreamZapBar'
import { useSettingsStore } from '../store/useSettingsStore'
import {
  ZAP_PENDING_TTL_MS,
  beginZapRequest,
  clearZapPendingForTests,
  endZapRequest,
  hasPendingZap,
} from '../zapPending'

const mocks = vi.hoisted(() => ({
  requestZapInvoice: vi.fn(async () => 'lnbc1mockinvoice'),
  payInvoiceWithWebln: vi.fn(async () => 'preimage'),
  payInvoiceWithNwc: vi.fn(async () => 'preimage'),
  getBtcUsdPrice: vi.fn(async () => 45100 as number | null),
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

vi.mock('../btcPrice', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../btcPrice')>()
  return { ...actual, getBtcUsdPrice: mocks.getBtcUsdPrice }
})

vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn(async () => 'data:image/png;base64,MOCKQR') },
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let container: HTMLDivElement | null = null
let root: Root | null = null

function mount(node: React.ReactNode) {
  if (!container) {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  }
  act(() => {
    root?.render(node)
  })
}

function unmount() {
  if (root) {
    act(() => root?.unmount())
    root = null
  }
  if (container) {
    container.remove()
    container = null
  }
}

function findButton(re: RegExp): HTMLButtonElement | undefined {
  return [...document.querySelectorAll('button')].find((b) => re.test((b.textContent || '').trim())) as
    | HTMLButtonElement
    | undefined
}

const flush = async () => {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

const ALICE = {
  recipientPubkey: 'a'.repeat(64),
  recipientName: 'Alice',
  lud16: 'alice@example.com',
  eventATag: '30311:aaaa:stream-a',
}

afterEach(() => {
  unmount()
  document.body.innerHTML = ''
  clearZapPendingForTests()
  vi.useRealTimers()
  mocks.requestZapInvoice.mockReset().mockImplementation(async () => 'lnbc1mockinvoice')
  mocks.payInvoiceWithWebln.mockReset().mockImplementation(async () => 'preimage')
  mocks.payInvoiceWithNwc.mockReset().mockImplementation(async () => 'preimage')
  mocks.getBtcUsdPrice.mockReset().mockImplementation(async () => 45100)
  useSettingsStore.setState({ nwcUri: undefined, preferredZapMethod: 'auto' })
  delete (window as unknown as { webln?: unknown }).webln
})

describe('Batch C — ZapModal (C1, C4, C5, C7, C8)', () => {
  it('C1: switching target (eventATag) resets invoice/paid state', async () => {
    useSettingsStore.setState({ nwcUri: 'nostr+walletconnect://test' })
    const onPaid = vi.fn()
    mount(
      <MemoryRouter>
        <ZapModal {...ALICE} onPaid={onPaid} onClose={() => {}} />
      </MemoryRouter>,
    )
    const pay = findButton(/Pay 21 sats with NWC/)
    expect(pay).toBeTruthy()
    await act(async () => {
      pay!.click()
    })
    await flush()
    expect(document.body.textContent).toContain('Zap sent (21 sats)')

    // same host/lud16, different stream eventATag
    mount(
      <MemoryRouter>
        <ZapModal {...ALICE} eventATag="30311:aaaa:stream-b" onPaid={onPaid} onClose={() => {}} />
      </MemoryRouter>,
    )
    await flush()
    expect(document.body.textContent).not.toContain('Zap sent')
    expect(findButton(/Pay 21 sats with NWC/)).toBeTruthy()
  })

  it('C5: onPaid receives the amount actually paid (edited in the modal)', async () => {
    useSettingsStore.setState({ nwcUri: 'nostr+walletconnect://test' })
    const onPaid = vi.fn()
    mount(
      <MemoryRouter>
        <ZapModal {...ALICE} onPaid={onPaid} onClose={() => {}} />
      </MemoryRouter>,
    )
    const input = document.body.querySelector<HTMLInputElement>('input[aria-label="Zap amount in sats"]')
    expect(input).toBeTruthy()
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
      setter?.call(input, '55')
      input!.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const pay = findButton(/Pay 55 sats with NWC/)
    expect(pay).toBeTruthy()
    await act(async () => {
      pay!.click()
    })
    await flush()
    expect(onPaid).toHaveBeenCalledWith(55)
  })

  it('C4: closing is blocked while busy; close-anyway works; reopened modal shows the pending banner', async () => {
    useSettingsStore.setState({ nwcUri: 'nostr+walletconnect://test' })
    mocks.payInvoiceWithNwc.mockImplementationOnce(() => new Promise<string>(() => {}))
    const onClose = vi.fn()
    mount(
      <MemoryRouter>
        <ZapModal {...ALICE} onClose={onClose} />
      </MemoryRouter>,
    )
    const pay = findButton(/Pay 21 sats with NWC/)
    await act(async () => {
      pay!.click()
    })
    await flush()
    expect(document.body.querySelector('[data-testid="zap-busy-status"]')).not.toBeNull()
    // backdrop click + Escape do nothing while busy
    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement
    await act(async () => {
      ;(dialog.parentElement as HTMLElement).click()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(onClose).not.toHaveBeenCalled()
    // explicit "Close anyway" is offered and works
    const anyway = document.body.querySelector<HTMLButtonElement>('[data-testid="zap-busy-close-anyway"]')
    expect(anyway).not.toBeNull()
    await act(async () => {
      anyway!.click()
    })
    expect(onClose).toHaveBeenCalledTimes(1)
    // reopen a fresh modal for the same target → pending banner + pay disabled
    unmount()
    mount(
      <MemoryRouter>
        <ZapModal {...ALICE} onClose={() => {}} />
      </MemoryRouter>,
    )
    await flush()
    expect(document.body.querySelector('[data-testid="zap-pending-banner"]')?.textContent).toContain(
      'Payment already in flight for this target',
    )
    const payAgain = findButton(/Pay 21 sats with NWC/)
    expect(payAgain?.disabled).toBe(true)
  })

  it('C7: WebLN button appears when the provider is injected after mount (focus re-check)', async () => {
    mount(
      <MemoryRouter>
        <ZapModal {...ALICE} onClose={() => {}} />
      </MemoryRouter>,
    )
    expect(findButton(/with WebLN/)).toBeUndefined()
    await act(async () => {
      ;(window as unknown as { webln?: unknown }).webln = {
        enable: async () => {},
        sendPayment: async () => ({ preimage: '' }),
      }
      window.dispatchEvent(new Event('focus'))
    })
    expect(findButton(/with WebLN/)).toBeTruthy()
  })

  it('C8: settings link is a router Link inside a Router and a plain anchor without a Router', async () => {
    const onClose = vi.fn()
    mount(
      <MemoryRouter>
        <ZapModal {...ALICE} onClose={onClose} />
      </MemoryRouter>,
    )
    const hint = document.body.querySelector('[data-testid="zap-nwc-setup-hint"]')
    expect(hint?.querySelector('a[href="/settings"]')).not.toBeNull()
    unmount()
    // outside a router (like the standalone component tests) no crash + plain anchor
    mount(<ZapModal {...ALICE} onClose={onClose} />)
    const hint2 = document.body.querySelector('[data-testid="zap-nwc-setup-hint"]')
    expect(hint2?.querySelector('a[href="/settings"]')).not.toBeNull()
  })
})

describe('Batch C — StreamZapBar (C2, C3-bar side, C6)', () => {
  const BAR = {
    recipientPubkey: 'a'.repeat(64),
    recipientName: 'Studio',
    lud16: 'studio@example.com',
    eventATag: '30311:aaaa:bar-a',
  }

  it('C2: target change closes the GrinderZap modal + manual prompt and restores amount 21', async () => {
    mount(
      <MemoryRouter>
        <StreamZapBar {...BAR} />
      </MemoryRouter>,
    )
    const gz = container!.querySelector<HTMLButtonElement>('[data-testid="grinder-zap-button"]')
    await act(async () => {
      gz!.click()
    })
    await flush()
    expect(document.body.querySelector('[data-testid="zap-amount-note"]')?.textContent).toContain('GrinderZap')

    // manual prompt (price null)
    mocks.getBtcUsdPrice.mockImplementationOnce(async () => null)
    mount(
      <MemoryRouter>
        <StreamZapBar {...BAR} eventATag="30311:aaaa:bar-b" />
      </MemoryRouter>,
    )
    await flush()
    expect(document.body.querySelector('[data-testid="zap-amount-note"]')).toBeNull()
    const gz2 = container!.querySelector<HTMLButtonElement>('[data-testid="grinder-zap-button"]')
    await act(async () => {
      gz2!.click()
    })
    await flush()
    expect(document.body.querySelector('[data-testid="grinder-manual-price-prompt"]')).not.toBeNull()

    // change amount then switch target → manual prompt cleared and amount restored to 21
    const amt = container!.querySelector<HTMLInputElement>('input[inputmode="numeric"]')
    if (amt) {
      await act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set
        setter?.call(amt, '500')
        amt.dispatchEvent(new Event('input', { bubbles: true }))
      })
    }
    mount(
      <MemoryRouter>
        <StreamZapBar {...BAR} eventATag="30311:aaaa:bar-c" />
      </MemoryRouter>,
    )
    await flush()
    expect(document.body.querySelector('[data-testid="grinder-manual-price-prompt"]')).toBeNull()
    const amtAfter = container!.querySelector<HTMLInputElement>('input[inputmode="numeric"]')
    expect(amtAfter?.value).toBe('21')
  })

  it('C2: a slow price fetch does not open GrinderZap on the new target', async () => {
    let resolvePrice: (v: number | null) => void = () => {}
    mocks.getBtcUsdPrice.mockImplementationOnce(
      () => new Promise<number | null>((resolve) => { resolvePrice = resolve }),
    )
    mount(
      <MemoryRouter>
        <StreamZapBar {...BAR} />
      </MemoryRouter>,
    )
    const gz = container!.querySelector<HTMLButtonElement>('[data-testid="grinder-zap-button"]')
    await act(async () => {
      gz!.click()
    })
    // switch target before the price resolves
    mount(
      <MemoryRouter>
        <StreamZapBar {...BAR} eventATag="30311:aaaa:bar-d" />
      </MemoryRouter>,
    )
    await act(async () => {
      resolvePrice(45100)
    })
    await flush()
    expect(document.body.querySelector('[data-testid="zap-amount-note"]')).toBeNull()
  })

  it('C6: inline QR panel is hidden while a wallet payment is busy', async () => {
    ;(window as unknown as { webln?: unknown }).webln = {
      enable: async () => {},
      sendPayment: async () => ({ preimage: '' }),
    }
    mount(
      <MemoryRouter>
        <StreamZapBar {...BAR} />
      </MemoryRouter>,
    )
    // produce an invoice + QR first (LNQR mode)
    const qrBtn = [...container!.querySelectorAll('button')].find((b) =>
      /Show Lightning invoice QR/.test(b.getAttribute('title') || ''),
    )
    expect(qrBtn).toBeTruthy()
    await act(async () => {
      qrBtn!.click()
    })
    await flush()
    expect(document.body.querySelector('img[alt="Lightning invoice QR"]')).not.toBeNull()
    // start a wallet pay (hang the WebLN promise) → busy → QR panel must be hidden
    mocks.payInvoiceWithWebln.mockImplementationOnce(() => new Promise<string>(() => {}))
    const payWebln = document.body.querySelector<HTMLButtonElement>('button[title*="via WebLN"]')
    expect(payWebln).toBeTruthy()
    await act(async () => {
      payWebln!.click()
    })
    await flush()
    expect(document.body.querySelector('img[alt="Lightning invoice QR"]')).toBeNull()
  })

  it('C3 (bar side): target change releases the in-flight lock after a hung WebLN pay', async () => {
    ;(window as unknown as { webln?: unknown }).webln = {
      enable: async () => {},
      sendPayment: async () => ({ preimage: '' }),
    }
    mocks.payInvoiceWithWebln.mockImplementationOnce(() => new Promise<string>(() => {}))
    mount(
      <MemoryRouter>
        <StreamZapBar {...BAR} />
      </MemoryRouter>,
    )
    const payWebln = document.body.querySelector<HTMLButtonElement>('button[title*="via WebLN"]')
    expect(payWebln).toBeTruthy()
    await act(async () => {
      payWebln!.click()
    })
    await flush()
    // switch target while the WebLN promise is still pending
    mount(
      <MemoryRouter>
        <StreamZapBar {...BAR} eventATag="30311:aaaa:bar-e" />
      </MemoryRouter>,
    )
    await flush()
    const payAfter = document.body.querySelector<HTMLButtonElement>('button[title*="via WebLN"]')
    expect(payAfter?.disabled).toBe(false)
    // and a new zap can start (requestZapInvoice called again)
    const callsBefore = mocks.requestZapInvoice.mock.calls.length
    await act(async () => {
      payAfter!.click()
    })
    await flush()
    expect(mocks.requestZapInvoice.mock.calls.length).toBe(callsBefore + 1)
  })
})

describe('zapPending module guard (C4 helper)', () => {
  it('token-matched end, TTL expiry, per-target isolation', () => {
    const now = 1_000_000
    const t1 = beginZapRequest('target-a', now)
    expect(hasPendingZap('target-a', now + 1000)).toBe(true)
    expect(hasPendingZap('target-b', now + 1000)).toBe(false)
    // a newer guard supersedes; the stale token cannot clear it
    const t2 = beginZapRequest('target-a', now + 2000)
    endZapRequest('target-a', t1)
    expect(hasPendingZap('target-a', now + 3000)).toBe(true)
    endZapRequest('target-a', t2)
    expect(hasPendingZap('target-a', now + 3000)).toBe(false)
    // TTL expiry
    beginZapRequest('target-c', now)
    expect(hasPendingZap('target-c', now + ZAP_PENDING_TTL_MS + 1)).toBe(false)
  })
})
