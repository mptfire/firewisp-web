// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { bech32m } from '@scure/base'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NoteCard } from '../../components/NoteCard'
import { nostrPool } from '../nostr/pool'
import { useAuthStore } from '../store/useAuthStore'
import { useLiveStore } from '../store/useLiveStore'
import { useNostrStore } from '../store/useNostrStore'
import { useScrupleStore } from '../store/useScrupleStore'
import { parseScrapReceipt, useScrapStore, type ScrapReceipt } from '../store/useScrapStore'

vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn(async () => 'data:image/png;base64,MOCKSCRUPLEQR') } }))
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ADDRESS = bech32m.encode('xsl', bech32m.toWords(new Uint8Array(32).fill(0x22)), 120)

function receiptEvent(txid: string, vout: number, amount: string, sk: Uint8Array, noteId: string) {
  return finalizeEvent(
    {
      kind: 9323,
      created_at: 1_800_000_000,
      tags: [
        ['p', 'aa'.repeat(32)],
        ['e', noteId],
        ['txid', txid],
        ['vout', String(vout)],
        ['amount', amount],
        ['payto', 'scruple', ADDRESS],
      ],
      content: 'Scrap!',
    },
    sk,
  )
}

describe('useScrapStore — kind:9323 receipt parsing, dedupe and optimistic add', () => {
  afterEach(() => useScrapStore.getState().resetForTests())

  it('parses valid receipts and rejects invalid/malformed ones', () => {
    const sk = generateSecretKey()
    const noteId = 'cc'.repeat(32)
    const ev = receiptEvent('ab'.repeat(32), 0, '5000', sk, noteId)
    const r = parseScrapReceipt(ev)
    expect(r).toMatchObject({ txid: 'ab'.repeat(32), vout: 0, amountGrains: '5000', pubkey: getPublicKey(sk) })
    // tampered signature rejected (JSON round-trip drops nostr-tools' cached verification symbol)
    const tampered = JSON.parse(JSON.stringify({ ...ev, sig: '00'.repeat(64) })) as typeof ev
    expect(parseScrapReceipt(tampered)).toBeNull()
    // wrong kind rejected
    expect(parseScrapReceipt({ ...ev, kind: 1 } as typeof ev)).toBeNull()
  })

  it('dedupes by (txid, vout), sums grains (BigInt) and flags "mine"', () => {
    const sk = generateSecretKey()
    const me = getPublicKey(sk)
    const noteId = 'dd'.repeat(32)
    const a = receiptEvent('11'.repeat(32), 0, '5000', sk, noteId)
    const b = receiptEvent('22'.repeat(32), 1, '25000', generateSecretKey(), noteId)
    const ra = parseScrapReceipt(a)!
    const rb = parseScrapReceipt(b)!
    useScrapStore.getState().addReceipts(noteId, [ra, ra, rb], me)
    const sum = useScrapStore.getState().byNote[noteId]!
    expect(sum.count).toBe(2)
    expect(sum.totalGrains).toBe('30000')
    expect(sum.mine).toBe(true)
    // duplicate txid:vout with a different event id still deduped
    useScrapStore.getState().addReceipts(noteId, [{ ...ra, id: 'x' } as ScrapReceipt], me)
    expect(useScrapStore.getState().byNote[noteId]!.count).toBe(2)
  })

  it('optimisticAdd increments count once per (txid, vout) and sets mine', () => {
    const noteId = 'ee'.repeat(32)
    useScrapStore.getState().optimisticAdd(noteId, { txid: 'ab'.repeat(32), vout: 0, amountGrains: '5000', pubkey: 'ab'.repeat(32) })
    useScrapStore.getState().optimisticAdd(noteId, { txid: 'ab'.repeat(32), vout: 0, amountGrains: '5000', pubkey: 'ab'.repeat(32) })
    const sum = useScrapStore.getState().byNote[noteId]!
    expect(sum.count).toBe(1)
    expect(sum.totalGrains).toBe('5000')
    expect(sum.mine).toBe(true)
  })
})

describe('NoteCard ℈ button — kind:9323 Scrap counter & highlight', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(async () => {
    useScrupleStore.getState().resetForTests()
    useScrapStore.getState().resetForTests()
    useAuthStore.getState().softLogout()
    useNostrStore.getState().resetUserSessionSoft()
    useLiveStore.setState({ activeChatRelays: [] })
    vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    await import('../../components/ScrupleQrModal')
    container = document.createElement('div')
    container.className = 'fw-feed-item'
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => root?.unmount())
    root = null
    container?.remove()
    container = null
    useScrapeReset()
    vi.restoreAllMocks()
  })

  function useScrapeReset() {
    useScrapStore.getState().resetForTests()
    useScrupleStore.getState().resetForTests()
  }

  it('renders the receipt count next to ℈ and highlights when the signed-in user scrapped the note', async () => {
    const skPlain = generateSecretKey()
    const pkPlain = getPublicKey(skPlain)
    const note = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000) - 30, tags: [], content: 'Scrap me' }, skPlain)
    useScrupleStore.getState().setScrupleAddress(pkPlain, ADDRESS)
    useScrapStore.setState({
      byNote: { [note.id.toLowerCase()]: { count: 2, totalGrains: '30000', mine: false, keys: ['a:0', 'b:0'] } },
    })
    await act(async () => {
      root?.render(
        <MemoryRouter>
          <NoteCard event={note} />
        </MemoryRouter>,
      )
    })
    const btn = container!.querySelector<HTMLButtonElement>(`[data-testid="scrap-button-${note.id.slice(0, 8)}"]`)
    expect(btn).not.toBeNull()
    expect(btn!.querySelector('[data-testid="scrap-count"]')?.textContent).toBe('30k')
    expect(btn!.title).toContain('2 receipts')
    expect(btn!.title).toContain('0.0003 XSL (30000 grains)')
    expect(btn!.className.split(' ')).not.toContain('text-fw-accent-text')

    // optimistic highlight: user's own receipt adds a count + accent color
    await act(async () => {
      useScrapStore.getState().optimisticAdd(note.id, {
        txid: 'ff'.repeat(32),
        vout: 0,
        amountGrains: '5000',
        pubkey: getPublicKey(generateSecretKey()),
      })
      // simulate "mine" summary via addReceipts with own pubkey
      const meStore = useAuthStore.getState()
      void meStore
      useScrapStore.setState((s) => ({
        byNote: { ...s.byNote, [note.id.toLowerCase()]: { ...s.byNote[note.id.toLowerCase()]!, mine: true } },
      }))
    })
    expect(btn!.querySelector('[data-testid="scrap-count"]')?.textContent).toBe('35k')
    expect(btn!.className.split(' ')).toContain('text-fw-accent-text')
  })

  it('shows no counter when there are no receipts', async () => {
    const skPlain = generateSecretKey()
    const pkPlain = getPublicKey(skPlain)
    const note = finalizeEvent({ kind: 1, created_at: Math.floor(Date.now() / 1000) - 30, tags: [], content: 'No scraps yet' }, skPlain)
    useScrupleStore.getState().setScrupleAddress(pkPlain, ADDRESS)
    await act(async () => {
      root?.render(
        <MemoryRouter>
          <NoteCard event={note} />
        </MemoryRouter>,
      )
    })
    const btn = container!.querySelector(`[data-testid="scrap-button-${note.id.slice(0, 8)}"]`)
    expect(btn).not.toBeNull()
    expect(btn!.querySelector('[data-testid="scrap-count"]')).toBeNull()
    expect(btn!.getAttribute('title')).toMatch(/^Scrap .* with Scruple \(XSL\)$/)
  })
})
