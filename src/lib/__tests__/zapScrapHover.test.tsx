// @vitest-environment jsdom
import { act, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex } from 'nostr-tools/utils'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'
import { useNostrStore } from '../store/useNostrStore'
import { useScrapStore, type ScrapReceipt } from '../store/useScrapStore'
import { ZapScrapHoverCard } from '../../components/ZapScrapHoverCard'

function makeVerifiedZapReceipt(targetId: string, sats: number, comment?: string) {
  const senderSk = generateSecretKey()
  const senderPk = getPublicKey(senderSk)
  const providerSk = generateSecretKey()
  const recipientPk = getPublicKey(generateSecretKey())
  const amountMsats = sats * 1000
  const zapReq = finalizeEvent(
    {
      kind: 9734,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ['p', recipientPk],
        ['e', targetId],
        ['amount', String(amountMsats)],
        ['relays', 'wss://relay.firewisp.de'],
      ],
      content: comment ?? '',
    },
    senderSk,
  )
  const desc = JSON.stringify(zapReq)
  const descHash = bytesToHex(sha256(new TextEncoder().encode(desc)))
  const bolt11 = encodeBolt11ForTests({
    amountMsats,
    descriptionHash: descHash,
  })
  const receipt = finalizeEvent(
    {
      kind: 9735,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ['p', recipientPk],
        ['e', targetId],
        ['bolt11', bolt11],
        ['description', desc],
      ],
      content: '',
    },
    providerSk,
  )
  return { receipt, senderPk }
}

let container: HTMLDivElement | null = null
let root: Root | null = null

afterEach(() => {
  if (root) {
    act(() => root!.unmount())
    root = null
  }
  if (container) {
    container.remove()
    container = null
  }
  useScrapStore.getState().resetForTests()
  useNostrStore.setState({ zapTotalsSats: {}, zapReceiptsByNote: {} })
})

describe('Zap & Scruple hover cards + per-note receipt tracking', () => {
  it('stores verified kind:9735 receipts sorted highest-sats first per note', () => {
    const targetId = 'c'.repeat(64)
    const small = makeVerifiedZapReceipt(targetId, 21, 'nice')
    const big = makeVerifiedZapReceipt(targetId, 500, 'huge zap')

    useNostrStore.getState().ingestEventsBatch([small.receipt, big.receipt])

    expect(useNostrStore.getState().zapTotalsSats[targetId]).toBe(521)
    const list = useNostrStore.getState().zapReceiptsByNote[targetId]
    expect(list).toHaveLength(2)
    expect(list?.[0]?.senderPubkey).toBe(big.senderPk)
    expect(list?.[0]?.sats).toBe(500)
    expect(list?.[0]?.comment).toBe('huge zap')
    expect(list?.[1]?.senderPubkey).toBe(small.senderPk)
    expect(list?.[1]?.sats).toBe(21)
  })

  it('stores deduplicated kind:9323 receipts sorted highest-grains first in useScrapStore', () => {
    const noteId = 'd'.repeat(64)
    const pkA = '1'.repeat(64)
    const pkB = '2'.repeat(64)
    const rSmall: ScrapReceipt = {
      id: 'ev1',
      pubkey: pkA,
      txid: 'a'.repeat(64),
      vout: 0,
      amountGrains: '5000',
      createdAt: 100,
    }
    const rBig: ScrapReceipt = {
      id: 'ev2',
      pubkey: pkB,
      txid: 'b'.repeat(64),
      vout: 0,
      amountGrains: '25000',
      createdAt: 90,
    }

    useScrapStore.getState().addReceipts(noteId, [rSmall, rBig, rSmall])
    const summary = useScrapStore.getState().byNote[noteId]
    expect(summary?.count).toBe(2)
    expect(summary?.receipts?.map((r) => r.pubkey)).toEqual([pkB, pkA])
  })

  it('renders zapper and scrapper names, amounts, comments, and profile links', () => {
    const alicePk = 'a'.repeat(64)
    const bobPk = 'b'.repeat(64)
    useNostrStore.setState((s) => ({
      profiles: {
        ...s.profiles,
        [alicePk]: { pubkey: alicePk, display_name: 'Alice Zap', name: 'alice', updatedAt: 1000 },
        [bobPk]: { pubkey: bobPk, display_name: 'Bob Scrap', name: 'bob', updatedAt: 1000 },
      },
    }))

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    const anchorRef = createRef<HTMLButtonElement>()

    act(() => {
      root!.render(
        <MemoryRouter>
          <button ref={anchorRef}>Zap</button>
          <ZapScrapHoverCard
            mode="zap"
            isOpen
            anchorRef={anchorRef}
            onClose={() => {}}
            onMouseEnter={() => {}}
            onMouseLeave={() => {}}
            zapTotalSats={121}
            zapReceipts={[
              { id: 'z1', senderPubkey: alicePk, sats: 121, comment: 'GM!', createdAt: 1000 },
            ]}
          />
        </MemoryRouter>,
      )
    })

    expect(document.body.textContent).toContain('Zapped by')
    expect(document.body.textContent).toContain('121 sats')
    expect(document.body.textContent).toContain('Alice Zap')
    expect(document.body.textContent).toContain('GM!')
    const aliceLink = document.body.querySelector<HTMLAnchorElement>(`a[href="/p/${alicePk}"]`)
    expect(aliceLink).not.toBeNull()

    act(() => {
      root!.render(
        <MemoryRouter>
          <button ref={anchorRef}>Scrap</button>
          <ZapScrapHoverCard
            mode="scrap"
            isOpen
            anchorRef={anchorRef}
            onClose={() => {}}
            onMouseEnter={() => {}}
            onMouseLeave={() => {}}
            scrapTotalGrains="5000"
            scrapCount={1}
            scrapReceipts={[
              {
                id: 's1',
                pubkey: bobPk,
                txid: 'f'.repeat(64),
                vout: 0,
                amountGrains: '5000',
                createdAt: 1000,
              },
            ]}
          />
        </MemoryRouter>,
      )
    })

    expect(document.body.textContent).toContain('Scrapped by')
    expect(document.body.textContent).toContain('5k grains')
    expect(document.body.textContent).toContain('Bob Scrap')
    const bobLink = document.body.querySelector<HTMLAnchorElement>(`a[href="/p/${bobPk}"]`)
    expect(bobLink).not.toBeNull()
  })
})
