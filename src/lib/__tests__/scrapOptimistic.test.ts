// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * kind:9323 optimistic receipts:
 *  - fire instantly on onScrapSettled (before/regardless of relay publish),
 *  - persist in sessionStorage so a page refresh keeps the ℈ lit,
 *  - merge (dedupe by txid:vout) with relay-fetched receipts instead of being wiped by them,
 *  - cover addressable `a`-tag coordinates (live-stream Scraps).
 */
const OPT_KEY = 'fw_scrap_optimistic_v1'

const NOTE = 'cc'.repeat(32)
const COORD = '30342:' + 'dd'.repeat(32)

function optimisticReceipt(txid: string, vout = 0, amount = '5000') {
  return {
    id: `optimistic:${txid}:${vout}`,
    pubkey: 'ee'.repeat(32),
    txid,
    vout,
    amountGrains: amount,
    createdAt: 1_800_000_000,
  }
}

beforeEach(() => {
  sessionStorage.clear()
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  sessionStorage.clear()
})

async function freshStore() {
  vi.resetModules()
  const mod = await import('../store/useScrapStore')
  return mod
}

describe('useScrapStore — session-persisted optimistic receipts', () => {
  it('optimisticAdd lights the note immediately and writes sessionStorage', async () => {
    const { useScrapStore } = await freshStore()
    useScrapStore.getState().optimisticAdd(NOTE, { txid: 'ab'.repeat(32), vout: 0, amountGrains: '5000', pubkey: 'ab'.repeat(32) })
    const sum = useScrapStore.getState().byNote[NOTE]!
    expect(sum.count).toBe(1)
    expect(sum.totalGrains).toBe('5000')
    const stored = JSON.parse(sessionStorage.getItem(OPT_KEY)!) as { notes: [string, unknown[]][] }
    expect(stored.notes[0]![0]).toBe(NOTE)
    expect(stored.notes[0]![1]).toHaveLength(1)
    useScrapStore.getState().resetForTests()
    expect(sessionStorage.getItem(OPT_KEY)).toBeNull()
  })

  it('a page refresh re-lights the ℈ from sessionStorage before any relay fetch', async () => {
    const { useScrapStore } = await freshStore()
    useScrapStore.getState().optimisticAdd(NOTE, { txid: 'ab'.repeat(32), vout: 0, amountGrains: '5000', pubkey: 'ab'.repeat(32) })
    expect(useScrapStore.getState().byNote[NOTE]!.count).toBe(1)
    // Simulate reload: fresh module instance reads sessionStorage at import time.
    const mod = await freshStore()
    expect(mod.useScrapStore.getState().byNote[NOTE]!.count).toBe(1)
    expect(mod.useScrapStore.getState().byNote[NOTE]!.mine).toBe(false) // pubkey 'ab…' is not signed-in 'ee…'
  })

  it('relay fetches merge with (never wipe) optimistic receipts; identical txid:vout dedupes', async () => {
    const { useScrapStore, KIND_SCRAP_RECEIPT } = await freshStore()
    const nostrPoolMod = await import('../nostr/pool')
    const relayEvent = {
      id: 'ff'.repeat(32),
      pubkey: '11'.repeat(32),
      kind: KIND_SCRAP_RECEIPT,
      created_at: 1_800_000_000,
      tags: [['e', NOTE], ['txid', '22'.repeat(32)], ['vout', '0'], ['amount', '25000'], ['payto', 'scruple', 'x1q']],
      content: '',
      sig: '00'.repeat(64),
    }
    // Not cryptographically valid → parseScrapReceipt rejects it; use finalizeEvent for a real one.
    const { finalizeEvent, generateSecretKey } = await import('nostr-tools/pure')
    const valid = finalizeEvent(
      {
        kind: KIND_SCRAP_RECEIPT,
        created_at: 1_800_000_000,
        tags: [['e', NOTE], ['txid', '22'.repeat(32)], ['vout', '0'], ['amount', '25000']],
        content: '',
      },
      generateSecretKey(),
    )
    vi.spyOn(nostrPoolMod.nostrPool, 'query').mockResolvedValue([valid, relayEvent])

    useScrapStore.getState().optimisticAdd(NOTE, { txid: 'ab'.repeat(32), vout: 0, amountGrains: '5000', pubkey: 'ab'.repeat(32) })
    useScrapStore.getState().queueScrapLookup(NOTE)
    await vi.advanceTimersByTimeAsync(300)
    const sum = useScrapStore.getState().byNote[NOTE]!
    // relay receipt (25000) + optimistic receipt (5000) — merged, not replaced
    expect(sum.count).toBe(2)
    expect(sum.totalGrains).toBe('30000')
    // A duplicate optimistic add of the SAME txid the relay already confirmed dedupes out.
    useScrapStore.getState().optimisticAdd(NOTE, { txid: '22'.repeat(32), vout: 0, amountGrains: '25000', pubkey: '11'.repeat(32) })
    expect(useScrapStore.getState().byNote[NOTE]!.count).toBe(2)
  })

  it('optimistic coordinate receipts light the live-stream ℈ and survive refresh', async () => {
    const { useScrapStore } = await freshStore()
    useScrapStore.getState().optimisticAddCoordinate(COORD, { txid: '33'.repeat(32), vout: 0, amountGrains: '10000', pubkey: 'ab'.repeat(32) })
    expect(useScrapStore.getState().byCoordinate[COORD]!.count).toBe(1)
    const mod = await freshStore()
    expect(mod.useScrapStore.getState().byCoordinate[COORD]!.count).toBe(1)
  })

  it('queueScrapLookupForCoordinate rejects malformed coordinates', async () => {
    const { useScrapStore } = await freshStore()
    const poolMod = await import('../nostr/pool')
    const spy = vi.spyOn(poolMod.nostrPool, 'query').mockResolvedValue([])
    useScrapStore.getState().queueScrapLookupForCoordinate('not-a-coordinate')
    await vi.advanceTimersByTimeAsync(300)
    expect(spy).not.toHaveBeenCalled()
    // lowercase + trailing :d accepted
    useScrapStore.getState().queueScrapLookupForCoordinate(COORD.toUpperCase())
    await vi.advanceTimersByTimeAsync(300)
    expect(spy).toHaveBeenCalled()
  })
})
