// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScrupleQrModal } from '../../components/ScrupleQrModal'
import { FirewispScrupleProvider } from '../nostr/scrupleProvider'

vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn(async () => 'data:image/png;base64,MOCK') },
}))

const ADDRESS = 'xsl1p' + 'q'.repeat(38)
const TXID = 'cd'.repeat(32)

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('ScrupleQrModal — unsure UI state (audit carried item #3, UI half)', () => {
  let root: Root | null = null
  let container: HTMLDivElement | null = null

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    act(() => root?.unmount())
    root = null
    container?.remove()
    container = null
    delete (window as { scruple?: unknown }).scruple
    window.sessionStorage.clear()
  })

  it('shows "On its way (reconciling…)" on unsure, never settles, then reconciles to confirmed', { timeout: 25_000 }, async () => {
    let lookups = 0
    ;(window as { scruple?: unknown }).scruple = {
      getInfo: vi.fn(),
      getBalance: vi.fn(),
      getBudget: vi.fn(),
      payScruple: vi.fn(async (p: { idempotency_key: string }) => ({
        idempotency_key: p.idempotency_key,
        status: 'unsure' as const,
        txid: TXID,
        vout: 0,
        amount_grains: '25000000',
      })),
      lookupPayment: vi.fn(async () => {
        lookups++
        return lookups < 3
          ? { status: 'unsure' as const }
          : { status: 'confirmed' as const, confirmations: 1, block_height: 42, txid: TXID }
      }),
      makeScrupleAddress: vi.fn(),
    }
    const onScrapSettled = vi.fn(async () => {})
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => null,
      win: window,
      storage: window.sessionStorage,
    })
    await act(async () => {
      root = createRoot(container!)
      root.render(
        <ScrupleQrModal
          recipientName="Alice"
          scrupleAddress={ADDRESS}
          provider={provider}
          onScrapSettled={onScrapSettled}
          onClose={() => {}}
        />,
      )
    })
    const amountInput = document.querySelector<HTMLInputElement>(
      'input[aria-label="Scrap amount in grains"]',
    )!
    await act(async () => {
      setInputValue(amountInput, '25000000')
    })
    const sendBtn = [...document.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Send Scrap'),
    )!
    await act(async () => {
      sendBtn.click()
      await new Promise((r) => setTimeout(r, 5))
    })
    // Immediately after the unsure result the reconciling state must be visible.
    expect(document.body.textContent).toContain('On its way (reconciling…)')
    // No kind:9323 receipt hook must run while unsure.
    expect(onScrapSettled).not.toHaveBeenCalled()
    // The Send button is disabled while reconciling.
    expect((sendBtn as HTMLButtonElement).disabled).toBe(true)

    // Wait for reconciliation to confirm (provider polls lookupPayment at a 3 s interval).
    await act(async () => {
      await new Promise((r) => setTimeout(r, 7_000))
    })
    expect(lookups).toBeGreaterThanOrEqual(1)
    expect(onScrapSettled).toHaveBeenCalledTimes(1)
    expect(onScrapSettled).toHaveBeenCalledWith({
      txid: TXID,
      vout: 0,
      amountGrains: '25000000',
    })
    expect(document.body.textContent).toContain('Scrap receipt published')
    expect(document.body.textContent).not.toContain('On its way (reconciling…)')
  })

  it('keeps the reconciling state visible when attempts run out (reload-and-resume hint)', { timeout: 20_000 }, async () => {
    ;(window as { scruple?: unknown }).scruple = {
      getInfo: vi.fn(),
      getBalance: vi.fn(),
      getBudget: vi.fn(),
      payScruple: vi.fn(async (p: { idempotency_key: string }) => ({
        idempotency_key: p.idempotency_key,
        status: 'unsure' as const,
        txid: TXID,
        vout: 0,
        amount_grains: '25000000',
      })),
      lookupPayment: vi.fn(async () => ({ status: 'unsure' as const })),
      makeScrupleAddress: vi.fn(),
    }
    const onScrapSettled = vi.fn(async () => {})
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => null,
      win: window,
      storage: window.sessionStorage,
    })
    await act(async () => {
      root = createRoot(container!)
      root.render(
        <ScrupleQrModal
          recipientName="Alice"
          scrupleAddress={ADDRESS}
          provider={provider}
          onScrapSettled={onScrapSettled}
          onClose={() => {}}
        />,
      )
    })
    const amountInput = document.querySelector<HTMLInputElement>(
      'input[aria-label="Scrap amount in grains"]',
    )!
    await act(async () => {
      setInputValue(amountInput, '25000000')
    })
    const sendBtn = [...document.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Send Scrap'),
    )!
    await act(async () => {
      sendBtn.click()
      await new Promise((r) => setTimeout(r, 5))
    })
    expect(document.body.textContent).toContain('On its way (reconciling…)')
    await act(async () => {
      await new Promise((r) => setTimeout(r, 100))
    })
    // Attempts are still running: the record stays pending in sessionStorage (reload resumes)
    // and no receipt has been published.
    expect(document.body.textContent).toContain('reconciling')
    expect(onScrapSettled).not.toHaveBeenCalled()
    expect(window.sessionStorage.getItem('fw_scruple_pending_v1')).toContain(TXID)
    expect(provider.getUnreconciledScraps()).toHaveLength(1)
  })
})
