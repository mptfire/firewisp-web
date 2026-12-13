// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StreamZapBar } from '../../components/StreamZapBar'
import {
  buildScruplePaymentTargetsEvent,
  clearScruplePaymentCacheForTests,
  extractScrupleAddressFromText,
  extractScrupleFromPaymentTargetsEvent,
  KIND_PAYMENT_TARGETS,
  sanitizeScrupleAddress,
} from '../nostr/scruple'
import { useAuthStore } from '../store/useAuthStore'
import { useLiveStore } from '../store/useLiveStore'
import { useNostrStore } from '../store/useNostrStore'

vi.mock('qrcode', () => ({
  default: {
    toDataURL: vi.fn(async () => 'data:image/png;base64,MOCKSCRUPLEQR'),
  },
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const VALID_MAINNET_P = `xsl1p${'q'.repeat(42)}`
const VALID_MAINNET_Z = `xsl1z${'r'.repeat(48)}`
const VALID_TESTNET = `txsl1p${'s'.repeat(42)}`
const VALID_DEVNET = `dxsl1p${'t'.repeat(42)}`

describe('Scruple NIP-A3 payment targets & Live Stream LNQR/SQR bar', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(() => {
    clearScruplePaymentCacheForTests()
    useAuthStore.getState().softLogout()
    useNostrStore.getState().resetUserSessionSoft()
    useLiveStore.setState({ activeChatRelays: [] })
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
  })

  it('sanitizeScrupleAddress & extractScrupleAddressFromText validate Bech32m/legacy addresses and reject unsafe inputs', () => {
    expect(sanitizeScrupleAddress(`  SCRUPLE:${VALID_MAINNET_P.toUpperCase()}  `)).toBe(
      VALID_MAINNET_P,
    )
    expect(sanitizeScrupleAddress(VALID_MAINNET_Z)).toBe(VALID_MAINNET_Z)
    expect(sanitizeScrupleAddress(VALID_TESTNET)).toBe(VALID_TESTNET)
    expect(sanitizeScrupleAddress(VALID_DEVNET)).toBe(VALID_DEVNET)
    expect(sanitizeScrupleAddress(`xsl2:${'A'.repeat(64)}`)).toBe(`xsl2:${'a'.repeat(64)}`)

    expect(sanitizeScrupleAddress('https://evil.example/xsl1p')).toBeNull()
    expect(sanitizeScrupleAddress('javascript:alert(1)')).toBeNull()
    expect(sanitizeScrupleAddress('xsl1tooShort')).toBeNull()
    expect(sanitizeScrupleAddress('')).toBeNull()

    expect(
      extractScrupleAddressFromText(`Tips welcome! Scruple: ${VALID_MAINNET_P} #nostr`),
    ).toBe(VALID_MAINNET_P)
    expect(extractScrupleAddressFromText('No scruple address here')).toBeNull()
  })

  it('buildScruplePaymentTargetsEvent preserves unrelated NIP-A3 payto tags across add, update, and clear', () => {
    const pubkey = 'a'.repeat(64)
    const existing = {
      kind: KIND_PAYMENT_TARGETS,
      tags: [
        ['payto', 'bitcoin', 'bc1qexampleaddressxxxxxxxxxxxxxxxxxxxxxxxxx'],
        ['payto', 'monero', '4AdUndXHHZ6cfufTMvppY6JwXNouMBzSkbLYfpAV5Usx3skxNgYeYTRj5UzqtReoS44qo9mtmXCqY45DJ852K5Jv2684Rge'],
        ['payto', 'scruple', VALID_MAINNET_P],
      ],
      content: 'preserved-note',
    }

    const updated = buildScruplePaymentTargetsEvent(existing, VALID_MAINNET_Z, pubkey, 1700000001)
    expect(updated.kind).toBe(KIND_PAYMENT_TARGETS)
    expect(updated.content).toBe('preserved-note')
    expect(updated.tags.filter((t) => t[0] === 'payto' && t[1] === 'bitcoin')).toHaveLength(1)
    expect(updated.tags.filter((t) => t[0] === 'payto' && t[1] === 'monero')).toHaveLength(1)
    expect(extractScrupleFromPaymentTargetsEvent(updated)).toBe(VALID_MAINNET_Z)

    const cleared = buildScruplePaymentTargetsEvent(updated, '', pubkey, 1700000002)
    expect(cleared.tags.filter((t) => t[0] === 'payto' && t[1] === 'bitcoin')).toHaveLength(1)
    expect(cleared.tags.filter((t) => t[0] === 'payto' && t[1] === 'monero')).toHaveLength(1)
    expect(extractScrupleFromPaymentTargetsEvent(cleared)).toBeNull()
  })

  it('StreamZapBar shows compact LNQR | SQR pill when both exist and opens inline Scruple QR panel', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <StreamZapBar
          recipientPubkey={'b'.repeat(64)}
          recipientName="HostAlice"
          lud16="alice@getalby.com"
          scrupleAddress={VALID_MAINNET_P}
        />,
      )
    })

    const lnqrBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'LNQR',
    )
    const sqrBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'SQR',
    )
    expect(lnqrBtn).toBeDefined()
    expect(sqrBtn).toBeDefined()

    await act(async () => {
      sqrBtn?.click()
      await new Promise((r) => setTimeout(r, 20))
    })

    const qrImg = container.querySelector('img[alt="Scruple address QR"]') as HTMLImageElement | null
    expect(qrImg).not.toBeNull()
    expect(qrImg?.getAttribute('src')).toBe('data:image/png;base64,MOCKSCRUPLEQR')
    expect(container.textContent).toContain(VALID_MAINNET_P)
    expect(container.textContent).toContain('Copy Address')
  })

  it('StreamZapBar renders SQR without Lightning controls for Scruple-only stream hosts', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <StreamZapBar
          recipientPubkey={'c'.repeat(64)}
          recipientName="ScrupleStreamer"
          scrupleAddress={VALID_MAINNET_Z}
        />,
      )
    })

    expect(container.querySelector('input[aria-label="Custom zap amount in sats"]')).toBeNull()
    const lnqrBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'LNQR',
    )
    expect(lnqrBtn).toBeUndefined()

    const sqrBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'SQR',
    )
    expect(sqrBtn).toBeDefined()

    await act(async () => {
      sqrBtn?.click()
      await new Promise((r) => setTimeout(r, 20))
    })

    const qrImg = container.querySelector('img[alt="Scruple address QR"]')
    expect(qrImg).not.toBeNull()
    expect(container.textContent).toContain(VALID_MAINNET_Z)
  })
})
