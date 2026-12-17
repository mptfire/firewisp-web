// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ScrupleQrModal } from '../../components/ScrupleQrModal'
import { FirewispScrupleProvider } from '../nostr/scrupleProvider'

function makeWindowScruple() {
  return {
    getInfo: vi.fn(async () => ({ alias: 'Scrapper Window', network: 'devnet', unit: 'grains', grains_per_xsl: '100000000', block_height: 1, methods: [], extensions: [], sync_backend: 'electuary' })),
    getBalance: vi.fn(async () => ({ spendable_grains: '1000', unconfirmed_grains: '0', immature_grains: '0' })),
    getBudget: vi.fn(async () => ({})),
    payScruple: vi.fn(async (p: { idempotency_key: string }) => ({
      idempotency_key: p.idempotency_key,
      status: 'mempool' as const,
      txid: 'ab'.repeat(32),
      vout: 0,
      amount_grains: '10000000',
      fee_grains: '12000',
    })),
    lookupPayment: vi.fn(async () => ({ status: 'confirmed' as const, confirmations: 1 })),
    makeScrupleAddress: vi.fn(async () => ({ address: 'xsl1pzzz' })),
  }
}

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

  it('scrap dialog: grains presets (5000 min .. 25000), XSL hint, dust-floor validation, no QR', async () => {
    const payScruple = vi.fn(async (p: { idempotency_key: string }) => ({
      idempotency_key: p.idempotency_key,
      status: 'mempool' as const,
      txid: TXID,
      vout: 0,
      amount_grains: '15000',
      fee_grains: '12000',
    }))
    ;(window as { scruple?: unknown }).scruple = { ...makeWindowScruple(), payScruple }
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => null,
      win: window,
      storage: window.sessionStorage,
    })
    await act(async () => {
      root = createRoot(container!)
      root.render(
        <ScrupleQrModal
          mode="scrap"
          recipientName="Alice"
          scrupleAddress={ADDRESS}
          provider={provider}
          onClose={() => {}}
        />,
      )
    })
    await act(async () => { await new Promise((r) => setTimeout(r, 25)) })
    // Scrap-only dialog: no address QR, no Copy Address button.
    expect(document.body.querySelector('img[alt="Scruple address QR"]')).toBeNull()
    expect(document.body.textContent).not.toContain('Copy Address')
    expect(document.body.querySelector('[aria-label="Scrap with Scruple (XSL)"]')).not.toBeNull()

    const presetBtns = [...document.querySelectorAll<HTMLButtonElement>('[data-testid="scrap-grain-presets"] button')]
    expect(presetBtns.map((b) => (b.textContent ?? '').trim())).toEqual([
      '5000 (min)',
      '10000',
      '15000',
      '20000',
      '25000',
    ])
    // Clicking a preset fills the grains input and shows the XSL equivalent.
    await act(async () => { presetBtns[2]!.click() })
    let amount = document.querySelector<HTMLInputElement>('input[aria-label="Scrap amount in grains"]')!
    expect(amount.value).toBe('15000')
    expect(document.body.textContent).toContain('0.00015 XSL')

    // Below the 5000-grain dust floor: rejected before any wallet call.
    await act(async () => { setInputValue(amount, '4000') })
    let sendBtn = [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('Send Scrap'))!
    await act(async () => { sendBtn.click(); await new Promise((r) => setTimeout(r, 10)) })
    expect(document.body.textContent).toContain('Minimum is 5,000 grains')
    expect(payScruple).not.toHaveBeenCalled()

    // Valid grains amount sends the exact base-10 string to the provider.
    amount = document.querySelector<HTMLInputElement>('input[aria-label="Scrap amount in grains"]')!
    await act(async () => { setInputValue(amount, '15000') })
    sendBtn = [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('Send Scrap'))!
    await act(async () => { sendBtn.click(); await new Promise((r) => setTimeout(r, 15)) })
    expect(payScruple).toHaveBeenCalledTimes(1)
    expect(payScruple).toHaveBeenCalledWith(
      expect.objectContaining({ address: ADDRESS, amount_grains: '15000' }),
    )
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
      'input[aria-label="Scrap amount in grains"]',
    )!
    const memoInput = document.querySelector<HTMLInputElement>('input[aria-label="Scrap memo"]')!
    await act(async () => {
      setInputValue(amountInput, '50000000')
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
      memo: 'Great post!',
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
      'input[aria-label="Scrap amount in grains"]',
    )!
    await act(async () => {
      setInputValue(amountInput, '150000000')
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

  it('explains a silent SWC timeout (locked wallet / revoked pairing) instead of a bare error', async () => {
    ;(window as { scruple?: unknown }).scruple = makeWindowScruple()
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => null,
      win: window,
      storage: window.sessionStorage,
    })
    // Simulate the real timeout the SWC client raises when the wallet drops the request.
    const sendSpy = vi
      .spyOn(provider, 'sendScrap')
      .mockRejectedValue(new Error('SWC pay_scruple timed out'))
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
    await act(async () => { await new Promise((r) => setTimeout(r, 25)) })
    const amountInput = document.querySelector<HTMLInputElement>('input[aria-label="Scrap amount in grains"]')!
    await act(async () => { setInputValue(amountInput, '5000') })
    const sendBtn = [...document.querySelectorAll('button')].find((b) =>
      (b.textContent ?? '').includes('Send Scrap'),
    )!
    await act(async () => { sendBtn.click(); await new Promise((r) => setTimeout(r, 15)) })
    expect(sendSpy).toHaveBeenCalledTimes(1)
    expect(document.body.textContent).toContain('No reply from your wallet (timed out)')
    expect(document.body.textContent).toContain('ACTIVE pairing')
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


import { useSettingsStore } from '../store/useSettingsStore'
import { seedNwcInspectionCacheForTests, clearNwcInspectionCacheForTests } from '../nostr/scrupleSwc'
import { PendingScrapRecord } from '../nostr/scrupleProvider'

const LIGHTNING_URI = `nostr+walletconnect://${'ee'.repeat(32)}?relay=${encodeURIComponent('wss://relay.example.com')}&secret=${'cc'.repeat(32)}`
const SCRUPLE_URI = `nostr+walletconnect://${'dd'.repeat(32)}?relay=${encodeURIComponent('wss://relay.example.com')}&secret=${'cc'.repeat(32)}`

describe('ScrupleQrModal — rail-cross-firing fix (Lightning-only NWC must not hijack Scrap)', () => {
  let root: Root | null = null
  let container: HTMLDivElement | null = null

  beforeEach(() => {
    document.body.innerHTML = ''
    container = document.createElement('div')
    document.body.appendChild(container)
    clearNwcInspectionCacheForTests()
    window.sessionStorage.clear()
  })
  afterEach(() => {
    act(() => root?.unmount())
    root = null
    container?.remove()
    container = null
    clearNwcInspectionCacheForTests()
    useSettingsStore.setState({ nwcUri: '', nwcRememberDevice: false })
    delete (window as { scruple?: unknown }).scruple
  })

  it('falls back to window.scruple (never an SWC client) when the saved NWC URI is Lightning-only', async () => {
    seedNwcInspectionCacheForTests(LIGHTNING_URI, { supportsScrupleL1: false, supportsLightning: true })
    const winScruple = makeWindowScruple()
    ;(window as { scruple?: unknown }).scruple = winScruple
    useSettingsStore.setState({ nwcUri: LIGHTNING_URI, nwcRememberDevice: true })
    await act(async () => {
      root = createRoot(container!)
      root.render(
        <ScrupleQrModal recipientName="Alice" scrupleAddress={ADDRESS} onClose={() => {}} />,
      )
    })
    await act(async () => { await new Promise((r) => setTimeout(r, 25)) })
    expect(document.body.textContent).toContain('window.scruple')
    expect(document.body.textContent).not.toContain('SWC URI')
    // Sending routes to window.scruple, never to a Lightning NWC wallet.
    const amountInput = document.querySelector<HTMLInputElement>('input[aria-label="Scrap amount in grains"]')!
    await act(async () => { setInputValue(amountInput, '10000000') })
    const sendBtn = [...document.querySelectorAll('button')].find((b) => (b.textContent ?? '').includes('Send Scrap'))!
    await act(async () => { sendBtn.click(); await new Promise((r) => setTimeout(r, 10)) })
    expect(winScruple.payScruple).toHaveBeenCalledTimes(1)
  })

  it('routes a scruple_l1 NWC URI to the SWC provider (badge SWC URI)', async () => {
    seedNwcInspectionCacheForTests(SCRUPLE_URI, { supportsScrupleL1: true, supportsLightning: false })
    const winScruple = makeWindowScruple()
    ;(window as { scruple?: unknown }).scruple = winScruple
    useSettingsStore.setState({ nwcUri: SCRUPLE_URI, nwcRememberDevice: true })
    const closeSpy = vi.fn()
    await act(async () => {
      root = createRoot(container!)
      root.render(
        <ScrupleQrModal
          recipientName="Alice"
          scrupleAddress={ADDRESS}
          onClose={() => {}}
          createSwcClient={() => ({ getInfo: vi.fn(), getBalance: vi.fn(), getBudget: vi.fn(), payScruple: vi.fn(), lookupPayment: vi.fn(), close: closeSpy })}
        />,
      )
    })
    await act(async () => { await new Promise((r) => setTimeout(r, 25)) })
    expect(document.body.textContent).toContain('SWC URI')
    expect(winScruple.payScruple).not.toHaveBeenCalled()
    // Unmount cleanup closes the SWC client (sockets + zeroed secret).
    await act(async () => { root?.unmount(); root = null; })
    expect(closeSpy).toHaveBeenCalledTimes(1)
  })

  it('uses the dedicated swcUri for Scraps while a Lightning-only nwcUri stays saved for zaps', async () => {
    seedNwcInspectionCacheForTests(LIGHTNING_URI, { supportsScrupleL1: false, supportsLightning: true })
    seedNwcInspectionCacheForTests(SCRUPLE_URI, { supportsScrupleL1: true, supportsLightning: false })
    const winScruple = makeWindowScruple()
    ;(window as { scruple?: unknown }).scruple = winScruple
    useSettingsStore.setState({
      nwcUri: LIGHTNING_URI,
      nwcRememberDevice: true,
      swcUri: SCRUPLE_URI,
      swcRememberDevice: true,
    })
    const closeSpy = vi.fn()
    await act(async () => {
      root = createRoot(container!)
      root.render(
        <ScrupleQrModal
          recipientName="Alice"
          scrupleAddress={ADDRESS}
          onClose={() => {}}
          createSwcClient={() => ({ getInfo: vi.fn(), getBalance: vi.fn(), getBudget: vi.fn(), payScruple: vi.fn(), lookupPayment: vi.fn(), close: closeSpy })}
        />,
      )
    })
    await act(async () => { await new Promise((r) => setTimeout(r, 25)) })
    expect(document.body.textContent).toContain('SWC URI')
    expect(winScruple.payScruple).not.toHaveBeenCalled()
    // The Lightning NWC URI is still saved for zaps — the two rails coexist.
    expect(useSettingsStore.getState().nwcUri).toBe(LIGHTNING_URI)
    expect(useSettingsStore.getState().swcUri).toBe(SCRUPLE_URI)
    await act(async () => { root?.unmount(); root = null; })
    expect(closeSpy).toHaveBeenCalledTimes(1)
  })

  it('falls back to window.scruple when the dedicated swcUri is not a scruple_l1 wallet', async () => {
    seedNwcInspectionCacheForTests(LIGHTNING_URI, { supportsScrupleL1: false, supportsLightning: true })
    const winScruple = makeWindowScruple()
    ;(window as { scruple?: unknown }).scruple = winScruple
    useSettingsStore.setState({
      nwcUri: '',
      nwcRememberDevice: false,
      swcUri: LIGHTNING_URI,
      swcRememberDevice: true,
    })
    await act(async () => {
      root = createRoot(container!)
      root.render(
        <ScrupleQrModal recipientName="Alice" scrupleAddress={ADDRESS} onClose={() => {}} />,
      )
    })
    await act(async () => { await new Promise((r) => setTimeout(r, 25)) })
    expect(document.body.textContent).toContain('window.scruple')
    expect(document.body.textContent).not.toContain('SWC URI')
  })

  it('resumes an unsure Scrap for the recipient on mount and settles after reconciliation', { timeout: 20_000 }, async () => {
    const pending: PendingScrapRecord = {
      idempotencyKey: 'resume-1',
      address: ADDRESS,
      amountGrains: '25000000',
      txid: TXID,
      vout: 0,
      status: 'unsure',
      createdAt: Date.now(),
    }
    window.sessionStorage.setItem('fw_scruple_pending_v1', JSON.stringify([pending]))
    let lookups = 0
    ;(window as { scruple?: unknown }).scruple = {
      getInfo: vi.fn(),
      getBalance: vi.fn(),
      getBudget: vi.fn(),
      payScruple: vi.fn(),
      lookupPayment: vi.fn(async () => {
        lookups++
        return lookups < 2 ? { status: 'unsure' as const } : { status: 'confirmed' as const, confirmations: 1, txid: TXID }
      }),
      makeScrupleAddress: vi.fn(),
    }
    const onScrapSettled = vi.fn(async () => {})
    await act(async () => {
      root = createRoot(container!)
      root.render(
        <ScrupleQrModal
          recipientName="Alice"
          scrupleAddress={ADDRESS}
          onScrapSettled={onScrapSettled}
          onClose={() => {}}
        />,
      )
    })
    expect(document.body.textContent).toContain('On its way (reconciling…)')
    expect(onScrapSettled).not.toHaveBeenCalled()
    await act(async () => { await new Promise((r) => setTimeout(r, 7_000)) })
    expect(lookups).toBeGreaterThanOrEqual(2)
    expect(onScrapSettled).toHaveBeenCalledTimes(1)
    expect(onScrapSettled).toHaveBeenCalledWith({ txid: TXID, vout: 0, amountGrains: '25000000' })
    expect(document.body.textContent).toContain('Scrap receipt published')
    expect(provider_getUnreconciledAfterResume()).toBe(0)
  })

  function provider_getUnreconciledAfterResume(): number {
    const raw = window.sessionStorage.getItem('fw_scruple_pending_v1')
    const list: PendingScrapRecord[] = raw ? JSON.parse(raw) : []
    return list.filter((r) => r.status === 'unsure').length
  }
})
