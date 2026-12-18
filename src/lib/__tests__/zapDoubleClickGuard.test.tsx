// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ZapModal } from '../../components/ZapModal'
import { StreamZapBar } from '../../components/StreamZapBar'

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

describe('Zap buttons — double-click guard (no triple billing)', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(() => {
    ;(window as unknown as { webln?: unknown }).webln = {
      enable: async () => {},
      sendPayment: async () => ({ preimage: 'x' }),
    }
    mocks.requestZapInvoice.mockClear()
    mocks.payInvoiceWithWebln.mockClear()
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
    vi.restoreAllMocks()
  })

  it('ZapModal: rapid double-click on the WebLN pay button only pays once', async () => {
    // Keep the first payment pending so both clicks land while busy is still false.
    let release: (v: string) => void = () => {}
    mocks.payInvoiceWithWebln.mockImplementationOnce(
      () => new Promise<string>((resolve) => (release = resolve)),
    )
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <ZapModal
          recipientPubkey={'a'.repeat(64)}
          recipientName="Studio"
          lud16="studio@example.com"
          onClose={() => {}}
        />,
      )
    })

    const payBtn = [...document.body.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('with WebLN'),
    )
    expect(payBtn).toBeTruthy()

    await act(async () => {
      // Two clicks in the same batch — React has not re-rendered `busy` yet.
      payBtn!.click()
      payBtn!.click()
      await Promise.resolve()
    })
    await act(async () => {
      release('preimage')
      await Promise.resolve()
    })

    expect(mocks.requestZapInvoice).toHaveBeenCalledTimes(1)
    expect(mocks.payInvoiceWithWebln).toHaveBeenCalledTimes(1)
  })

  it('StreamZapBar: rapid double-click on Zap only pays once', async () => {
    let release: (v: string) => void = () => {}
    mocks.payInvoiceWithWebln.mockImplementationOnce(
      () => new Promise<string>((resolve) => (release = resolve)),
    )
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

    const zapBtn = [...container.querySelectorAll('button')].find((b) =>
      (b.getAttribute('title') ?? '').includes('via WebLN'),
    )
    expect(zapBtn).toBeTruthy()

    await act(async () => {
      zapBtn!.click()
      zapBtn!.click()
      await Promise.resolve()
    })
    await act(async () => {
      release('preimage')
      await Promise.resolve()
    })

    expect(mocks.requestZapInvoice).toHaveBeenCalledTimes(1)
    expect(mocks.payInvoiceWithWebln).toHaveBeenCalledTimes(1)
  })
})
