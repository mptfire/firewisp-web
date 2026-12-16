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
const TXID = 'ab'.repeat(32)

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set
  setter?.call(input, value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

describe('ScrupleQrModal — SWC Scrap section', () => {
  let root: Root | null = null
  let container: HTMLDivElement | null = null

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
  })

  afterEach(() => {
    act(() => root?.unmount())
    root = null
    container?.remove()
    container = null
    delete (window as { scruple?: unknown }).scruple
  })

  it('pays via window.scruple, calls onScrapSettled (kind:9323 hook) and shows settlement', async () => {
    const payScruple = vi.fn(async (p: { idempotency_key: string }) => ({
      idempotency_key: p.idempotency_key,
      status: 'mempool' as const,
      txid: TXID,
      vout: 0,
      amount_grains: '50000000',
      fee_grains: '12000',
    }))
    ;(window as { scruple?: unknown }).scruple = {
      getInfo: vi.fn(),
      getBalance: vi.fn(),
      getBudget: vi.fn(),
      payScruple,
      lookupPayment: vi.fn(),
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
          recipientPubkey={'11'.repeat(32)}
          noteId={'22'.repeat(32)}
          provider={provider}
          onScrapSettled={onScrapSettled}
          onClose={() => {}}
        />,
      )
    })
    expect(document.body.textContent).toContain('Scrap with connected wallet')
    expect(document.body.textContent).toContain('window.scruple')

    const amountInput = document.querySelector<HTMLInputElement>(
      'input[aria-label="Scrap amount in XSL"]',
    )!
    const memoInput = document.querySelector<HTMLInputElement>('input[aria-label="Scrap memo"]')!
    await act(async () => {
      setInputValue(amountInput, '0.5')
      setInputValue(memoInput, 'Great post!')
    })
    const sendBtn = [...document.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Send Scrap'),
    )!
    await act(async () => {
      sendBtn.click()
      await new Promise((r) => setTimeout(r, 10))
    })
    expect(payScruple).toHaveBeenCalledTimes(1)
    expect(payScruple).toHaveBeenCalledWith(
      expect.objectContaining({
        address: ADDRESS,
        amount_grains: '50000000',
        memo: 'Great post!',
        note_id: '22'.repeat(32),
        recipient_pubkey: '11'.repeat(32),
      }),
    )
    expect(onScrapSettled).toHaveBeenCalledWith({
      txid: TXID,
      vout: 0,
      amountGrains: '50000000',
    })
    expect(document.body.textContent).toContain('Scrap receipt published')
    expect(document.body.textContent).toContain(TXID)
  })

  it('shows a coded SWC error (e.g. QUOTA_EXCEEDED) and never calls onScrapSettled', async () => {
    ;(window as { scruple?: unknown }).scruple = {
      getInfo: vi.fn(),
      getBalance: vi.fn(),
      getBudget: vi.fn(),
      payScruple: vi.fn(async () => {
        throw Object.assign(new Error('Connection spending budget exceeded'), { code: 'QUOTA_EXCEEDED' })
      }),
      lookupPayment: vi.fn(),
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
      'input[aria-label="Scrap amount in XSL"]',
    )!
    await act(async () => {
      setInputValue(amountInput, '1.5')
    })
    const sendBtn = [...document.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Send Scrap'),
    )!
    await act(async () => {
      sendBtn.click()
      await new Promise((r) => setTimeout(r, 10))
    })
    expect(document.body.textContent).toContain('QUOTA_EXCEEDED')
    expect(onScrapSettled).not.toHaveBeenCalled()
  })

  it('hides the SWC pay section when no wallet provider is active (static-QR fallback intact)', async () => {
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => null,
      win: {} as Window,
      storage: window.sessionStorage,
    })
    await act(async () => {
      root = createRoot(container!)
      root.render(
        <ScrupleQrModal
          recipientName="Alice"
          scrupleAddress={ADDRESS}
          provider={provider}
          onClose={() => {}}
        />,
      )
    })
    expect(document.body.textContent).not.toContain('Scrap with connected wallet')
    expect(document.body.textContent).toContain('Copy Address')
  })
})
