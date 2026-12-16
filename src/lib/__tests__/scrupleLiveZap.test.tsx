// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { bech32m } from '@scure/base'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NoteCard } from '../../components/NoteCard'
import { ScrupleQrModal } from '../../components/ScrupleQrModal'
import { StreamZapBar } from '../../components/StreamZapBar'
import { nostrPool } from '../nostr/pool'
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
import { useScrupleStore } from '../store/useScrupleStore'

vi.mock('qrcode', () => ({
  default: {
    toDataURL: vi.fn(async () => 'data:image/png;base64,MOCKSCRUPLEQR'),
  },
}))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const makeScrupleBech32 = (hrp: 'xsl' | 'txsl' | 'dxsl', fillByte: number) =>
  bech32m.encode(hrp, bech32m.toWords(new Uint8Array(32).fill(fillByte)), 120)

const VALID_MAINNET_P = makeScrupleBech32('xsl', 0x11)
const VALID_MAINNET_Z = makeScrupleBech32('xsl', 0x22)
const VALID_TESTNET = makeScrupleBech32('txsl', 0x33)
const VALID_DEVNET = makeScrupleBech32('dxsl', 0x44)

describe('Scruple NIP-A3 payment targets & Live Stream LNQR/SQR bar', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(async () => {
    clearScruplePaymentCacheForTests()
    useScrupleStore.getState().resetForTests()
    useAuthStore.getState().softLogout()
    useNostrStore.getState().resetUserSessionSoft()
    useLiveStore.setState({ activeChatRelays: [] })
    vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    await import('../../components/ScrupleQrModal')
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    useScrupleStore.getState().resetForTests()
    vi.restoreAllMocks()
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
    // 1-character Bech32m checksum typo must fail validation
    const lastChar = VALID_MAINNET_P.slice(-1)
    const mutatedTypo = VALID_MAINNET_P.slice(0, -1) + (lastChar === 'q' ? 'p' : 'q')
    expect(sanitizeScrupleAddress(mutatedTypo)).toBeNull()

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

  it('StreamZapBar renders the ℈ Scrap button when scrupleAddress + onScrap are provided and calls onScrap', async () => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const onScrap = vi.fn()
    await act(async () => {
      root?.render(
        <StreamZapBar
          recipientPubkey={'b'.repeat(64)}
          recipientName="HostAlice"
          lud16="alice@getalby.com"
          scrupleAddress={VALID_MAINNET_P}
          onScrap={onScrap}
        />,
      )
    })
    const scrapBtn = container.querySelector<HTMLButtonElement>('[data-testid="stream-scrap-button"]')
    expect(scrapBtn).not.toBeNull()
    expect(scrapBtn!.textContent).toContain('℈')
    expect(scrapBtn!.getAttribute('aria-label')).toBe('Scrap HostAlice with Scruple')
    await act(async () => {
      scrapBtn!.click()
    })
    expect(onScrap).toHaveBeenCalledTimes(1)

    // without onScrap there is no ℈ button
    await act(async () => {
      root?.render(
        <StreamZapBar
          recipientPubkey={'b'.repeat(64)}
          recipientName="HostBob"
          lud16="bob@getalby.com"
          scrupleAddress={VALID_MAINNET_P}
        />,
      )
    })
    expect(container.querySelector('[data-testid="stream-scrap-button"]')).toBeNull()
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

  it('useScrupleStore batches multi-author NIP-A3 lookups into one query, verifies signatures, and updates on setScrupleAddress', async () => {
    const sk1 = generateSecretKey()
    const pk1 = getPublicKey(sk1)
    const pk2 = 'd'.repeat(64)
    const pk3 = 'e'.repeat(64)

    const signedPaymentEv = finalizeEvent(
      buildScruplePaymentTargetsEvent(null, VALID_MAINNET_P, pk1, 1700000100),
      sk1,
    )
    const forgedEv = {
      ...buildScruplePaymentTargetsEvent(null, VALID_MAINNET_Z, pk2, 1700000101),
      id: 'f'.repeat(64),
      sig: '0'.repeat(128),
    }

    const querySpy = vi
      .spyOn(nostrPool, 'query')
      .mockResolvedValue([signedPaymentEv, forgedEv])

    vi.useFakeTimers()
    try {
      useScrupleStore.getState().queueScrupleLookup(pk1.toUpperCase())
      useScrupleStore.getState().queueScrupleLookup(pk2)
      useScrupleStore.getState().queueScrupleLookup(pk3)

      expect(querySpy).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(260)

      expect(querySpy).toHaveBeenCalledTimes(1)
      const [, filterArg] = querySpy.mock.calls[0]
      expect(filterArg).toMatchObject({
        kinds: [KIND_PAYMENT_TARGETS],
        authors: [pk1, pk2, pk3],
      })

      const map = useScrupleStore.getState().addressesByPubkey
      expect(map[pk1]).toBe(VALID_MAINNET_P)
      expect(map[pk2]).toBeNull()
      expect(map[pk3]).toBeNull()

      useScrupleStore.getState().setScrupleAddress(pk2, VALID_TESTNET)
      expect(useScrupleStore.getState().addressesByPubkey[pk2]).toBe(VALID_TESTNET)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ScrupleQrModal portals out of .fw-feed-item at z-[90], shows QR, and copies address', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    })

    container = document.createElement('div')
    container.className = 'fw-feed-item'
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <ScrupleQrModal
          recipientName="Alice"
          scrupleAddress={VALID_MAINNET_P}
          onClose={() => {}}
        />,
      )
      await new Promise((r) => setTimeout(r, 20))
    })

    expect(container.querySelector('[role="dialog"]')).toBeNull()
    const dialog = document.body.querySelector('[role="dialog"]') as HTMLElement | null
    expect(dialog).not.toBeNull()
    const overlay = dialog?.closest('.fixed.inset-0') as HTMLElement | null
    expect(overlay).not.toBeNull()
    expect(overlay?.className).toContain('z-[90]')
    expect(container.contains(overlay as Node)).toBe(false)

    const qrImg = dialog?.querySelector('img[alt="Scruple address QR"]') as HTMLImageElement | null
    expect(qrImg?.getAttribute('src')).toBe('data:image/png;base64,MOCKSCRUPLEQR')
    expect(dialog?.textContent).toContain(VALID_MAINNET_P)

    const copyBtn = Array.from(dialog?.querySelectorAll('button') || []).find((b) =>
      b.textContent?.includes('Copy Address'),
    )
    expect(copyBtn).toBeDefined()

    await act(async () => {
      copyBtn?.click()
    })

    expect(writeText).toHaveBeenCalledWith(VALID_MAINNET_P)
    expect(dialog?.textContent).toContain('Copied')
  })

  it('NoteCard shows SQR button next to Zap when author has a Scruple address and opens portaled ScrupleQrModal', async () => {
    const skPlain = generateSecretKey()
    const pkPlain = getPublicKey(skPlain)
    const noteWithoutScruple = finalizeEvent(
      {
        kind: 1,
        created_at: Math.floor(Date.now() / 1000) - 60,
        tags: [],
        content: 'Plain note without Scruple address',
      },
      skPlain,
    )

    const skScruple = generateSecretKey()
    const pkScruple = getPublicKey(skScruple)
    const noteWithScruple = finalizeEvent(
      {
        kind: 1,
        created_at: Math.floor(Date.now() / 1000) - 30,
        tags: [],
        content: 'Note from author with Scruple address',
      },
      skScruple,
    )

    useScrupleStore.getState().setScrupleAddress(pkPlain, null)
    useScrupleStore.getState().setScrupleAddress(pkScruple, VALID_MAINNET_Z)

    container = document.createElement('div')
    container.className = 'fw-feed-item'
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <MemoryRouter>
          <NoteCard event={noteWithoutScruple} />
        </MemoryRouter>,
      )
    })

    const missingSqr = Array.from(container.querySelectorAll('button')).find((b) =>
      b.getAttribute('aria-label')?.startsWith('Show Scruple QR'),
    )
    expect(missingSqr).toBeUndefined()

    await act(async () => {
      root?.render(
        <MemoryRouter>
          <NoteCard event={noteWithScruple} />
        </MemoryRouter>,
      )
    })

    const qrBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.getAttribute('aria-label')?.startsWith('Show Scruple QR'),
    )
    expect(qrBtn).toBeDefined()
    const scrapBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.getAttribute('aria-label')?.startsWith('Scrap ') && b.getAttribute('aria-label')?.includes('with Scruple'),
    )
    expect(scrapBtn).toBeDefined()
    expect(scrapBtn?.textContent).toContain('℈')
    // The two entry points are separate buttons (QR for the address, ℈ to send a Scrap).
    expect(qrBtn).not.toBe(scrapBtn)

    await act(async () => {
      qrBtn?.click()
      await Promise.resolve()
      await new Promise((r) => setTimeout(r, 30))
    })

    // QR ("give") dialog: address QR + copy address, and no Scrap form.
    const dialog = document.body.querySelector('[role="dialog"][aria-label="Scruple address QR"]')
    expect(dialog).not.toBeNull()
    expect(container.contains(dialog as Node)).toBe(false)
    expect(dialog?.querySelector('img[alt="Scruple address QR"]')).not.toBeNull()
    expect(dialog?.textContent).toContain(VALID_MAINNET_Z)
    expect(dialog?.textContent).toContain('Copy Address')
    expect(dialog?.textContent).not.toContain('Send Scrap')

    // Close QR dialog, then open the ℈ Scrap ("send") dialog: grains presets, no QR image.
    await act(async () => {
      ;(document.body.querySelector('[aria-label="Close"]') as HTMLButtonElement | null)?.click()
      await new Promise((r) => setTimeout(r, 20))
    })
    await act(async () => {
      scrapBtn?.click()
      await Promise.resolve()
      await new Promise((r) => setTimeout(r, 30))
    })
    const scrapDialog = document.body.querySelector('[role="dialog"][aria-label="Scrap with Scruple (XSL)"]')
    expect(scrapDialog).not.toBeNull()
    expect(scrapDialog?.querySelector('img[alt="Scruple address QR"]')).toBeNull()
    expect(scrapDialog?.textContent).not.toContain('Copy Address')
    // No wallet connected in this test: the Scrap dialog explains how to connect one.
    expect(scrapDialog?.textContent).toContain('No Scruple wallet connected')
  })
})
