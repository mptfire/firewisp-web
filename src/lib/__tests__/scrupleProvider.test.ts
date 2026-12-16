import { describe, expect, it, vi } from 'vitest'
import { SWCRpcError } from '../nostr/swc-core/index'
import {
  FirewispScrupleProvider,
  type ScrupleProviderBackend,
  type SwcClientLike,
} from '../nostr/scrupleProvider'

function fakeStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() { return map.size },
    clear: () => map.clear(),
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => void map.delete(k),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
  } as Storage
}

function makeWindowScruple(overrides: Partial<Record<string, unknown>> = {}) {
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
    ...overrides,
  }
}

const ADDRESS = 'xsl1p' + 'q'.repeat(38)

describe('FirewispScrupleProvider routing priority', () => {
  it('uses window.scruple when no SWC URI is paired', async () => {
    const winScruple = makeWindowScruple()
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => null,
      win: { scruple: winScruple } as unknown as Window,
      storage: fakeStorage(),
    })
    const backend = provider.getActiveBackend()
    expect(backend?.kind).toBe('window')
    const rec = await provider.sendScrap({ address: ADDRESS, amountGrains: '10000000', memo: 'hi' })
    expect(rec.status).toBe('mempool')
    expect(rec.txid).toBe('ab'.repeat(32))
    expect(winScruple.payScruple).toHaveBeenCalledWith(
      expect.objectContaining({
        address: ADDRESS,
        amount_grains: '10000000',
        memo: 'hi',
      }),
    )
  })

  it('prefers a paired SWC URI over window.scruple', async () => {
    const calls: string[] = []
    const fakeSwc: SwcClientLike = {
      getInfo: async () => { calls.push('swc:info'); return { alias: 'SWC', network: 'devnet', unit: 'grains', grains_per_xsl: '100000000', block_height: 1, methods: [], extensions: [], sync_backend: 'electuary' } as never },
      getBalance: async () => ({ spendable_grains: '1', unconfirmed_grains: '0', immature_grains: '0' }),
      getBudget: async () => ({}),
      payScruple: async (p) => { calls.push('swc:pay'); return { idempotency_key: p.idempotency_key, status: 'mempool', txid: '11'.repeat(32), vout: 0, amount_grains: p.amount_grains } },
      lookupPayment: async () => ({ status: 'mempool' }),
      close: () => calls.push('swc:close'),
    }
    const winScruple = makeWindowScruple()
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => 'nostr+walletconnect://fake',
      createClient: () => fakeSwc,
      win: { scruple: winScruple } as unknown as Window,
      storage: fakeStorage(),
    })
    const backend = provider.getActiveBackend() as ScrupleProviderBackend
    expect(backend.kind).toBe('swc')
    const rec = await provider.sendScrap({ address: ADDRESS, amountGrains: '5000' })
    expect(rec.txid).toBe('11'.repeat(32))
    expect(calls).toContain('swc:pay')
    expect(winScruple.payScruple).not.toHaveBeenCalled()
  })

  it('falls back to window.scruple when the paired URI is malformed, and returns null with neither', () => {
    const winScruple = makeWindowScruple()
    const withBadUri = new FirewispScrupleProvider({
      getSwcUri: () => 'not a uri',
      createClient: () => { throw new Error('bad uri') },
      win: { scruple: winScruple } as unknown as Window,
      storage: fakeStorage(),
    })
    expect(withBadUri.getActiveBackend()?.kind).toBe('window')
    const bare = new FirewispScrupleProvider({ getSwcUri: () => null, win: {} as Window, storage: fakeStorage() })
    expect(bare.getActiveBackend()).toBeNull()
  })

  it('throws NOT_IMPLEMENTED when no provider is active', async () => {
    const bare = new FirewispScrupleProvider({ getSwcUri: () => null, win: {} as Window, storage: fakeStorage() })
    await expect(bare.sendScrap({ address: ADDRESS, amountGrains: '5000' })).rejects.toMatchObject({
      code: 'NOT_IMPLEMENTED',
    })
    await expect(bare.sendScrap({ address: ADDRESS, amountGrains: '5000' })).rejects.toBeInstanceOf(SWCRpcError)
  })
})

describe('FirewispScrupleProvider — unsure reconciliation via sessionStorage', () => {
  function unsureWindow() {
    return makeWindowScruple({
      payScruple: vi.fn(async (p: { idempotency_key: string }) => ({
        idempotency_key: p.idempotency_key,
        status: 'unsure' as const,
        txid: 'cd'.repeat(32),
        vout: 0,
        amount_grains: '20000000',
      })),
    })
  }

  it('persists unsure records and reconciles to confirmed, then clears them', async () => {
    const storage = fakeStorage()
    const winScruple = unsureWindow()
    let lookups = 0
    winScruple.lookupPayment = vi.fn(async () => {
      lookups++
      return lookups < 2 ? { status: 'unsure' as const } : { status: 'confirmed' as const, confirmations: 1 }
    }) as unknown as typeof winScruple.lookupPayment
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => null,
      win: { scruple: winScruple } as unknown as Window,
      storage,
    })
    const rec = await provider.sendScrap({ address: ADDRESS, amountGrains: '20000000' })
    expect(rec.status).toBe('unsure')
    expect(provider.getUnreconciledScraps()).toHaveLength(1)
    expect(storage.getItem('fw_scruple_pending_v1')).toContain(rec.idempotencyKey)

    const updates: string[] = []
    const final = await provider.reconcileUnsure(rec.idempotencyKey, (u) => updates.push(u.status), {
      intervalMs: 1,
      maxAttempts: 5,
    })
    expect(final?.status).toBe('confirmed')
    expect(updates).toEqual(['unsure', 'confirmed'])
    expect(provider.getUnreconciledScraps()).toHaveLength(0)
  })

  it('reconciles unsure -> failed and clears the pending record', async () => {
    const storage = fakeStorage()
    const winScruple = unsureWindow()
    winScruple.lookupPayment = vi.fn(async () => ({ status: 'failed' as const })) as unknown as typeof winScruple.lookupPayment
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => null,
      win: { scruple: winScruple } as unknown as Window,
      storage,
    })
    const rec = await provider.sendScrap({ address: ADDRESS, amountGrains: '20000000' })
    const final = await provider.reconcileUnsure(rec.idempotencyKey, () => {}, { intervalMs: 1, maxAttempts: 3 })
    expect(final?.status).toBe('failed')
    expect(provider.getUnreconciledScraps()).toHaveLength(0)
  })

  it('does not persist settled mempool records as pending', async () => {
    const storage = fakeStorage()
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => null,
      win: { scruple: makeWindowScruple() } as unknown as Window,
      storage,
    })
    await provider.sendScrap({ address: ADDRESS, amountGrains: '10000000' })
    expect(storage.getItem('fw_scruple_pending_v1')).toBeNull()
    expect(provider.getUnreconciledScraps()).toHaveLength(0)
  })
})

describe('FirewispScrupleProvider — fast-fail SWC preflight (04-FIX-PROPOSAL #1)', () => {
  const makeSwc = (over: Partial<SwcClientLike> = {}): SwcClientLike => ({
    getInfo: async () =>
      ({ alias: 'SWC', network: 'devnet', unit: 'grains', grains_per_xsl: '100000000', block_height: 1, methods: [], extensions: [], sync_backend: 'electuary' }) as never,
    getBalance: async () => ({ spendable_grains: '1', unconfirmed_grains: '0', immature_grains: '0' }),
    getBudget: async () => ({}),
    payScruple: async (p) => ({ idempotency_key: p.idempotency_key, status: 'mempool', txid: '11'.repeat(32), vout: 0, amount_grains: p.amount_grains }),
    lookupPayment: async () => ({ status: 'mempool' }),
    close: () => {},
    ...over,
  })

  it('fails fast with clear guidance when getInfo never answers (no pay_scruple sent)', async () => {
    const payScruple = vi.fn()
    const fakeSwc = makeSwc({ getInfo: () => new Promise(() => {}), payScruple })
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => 'nostr+walletconnect://fake',
      createClient: () => fakeSwc,
      win: undefined,
      storage: fakeStorage(),
      preflightTimeoutMs: 30,
    })
    const t0 = Date.now()
    await expect(provider.sendScrap({ address: ADDRESS, amountGrains: '5000' })).rejects.toThrow(
      /Wallet did not answer within .* s — check that Scrapper Wallet is unlocked.*ACTIVE pairing/s,
    )
    expect(Date.now() - t0).toBeLessThan(2000)
    expect(payScruple).not.toHaveBeenCalled()
  })

  it('runs getInfo preflight then pay_scruple over the SWC URI (locked wallet still answers get_info)', async () => {
    const calls: string[] = []
    const fakeSwc = makeSwc({
      getInfo: async () => {
        calls.push('info')
        return { alias: 'SWC', network: 'devnet', unit: 'grains', grains_per_xsl: '100000000', block_height: 1, methods: [], extensions: [], sync_backend: 'electuary' } as never
      },
      payScruple: async (p) => {
        calls.push('pay')
        return { idempotency_key: p.idempotency_key, status: 'mempool', txid: '11'.repeat(32), vout: 0, amount_grains: p.amount_grains }
      },
    })
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => 'nostr+walletconnect://fake',
      createClient: () => fakeSwc,
      win: undefined,
      storage: fakeStorage(),
      preflightTimeoutMs: 500,
    })
    const rec = await provider.sendScrap({ address: ADDRESS, amountGrains: '5000' })
    expect(rec.status).toBe('mempool')
    expect(calls).toEqual(['info', 'pay'])
  })

  it('propagates a getInfo error reply without calling pay_scruple', async () => {
    const payScruple = vi.fn()
    const fakeSwc = makeSwc({
      getInfo: async () => {
        throw new SWCRpcError('INTERNAL', 'relay refused')
      },
      payScruple,
    })
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => 'nostr+walletconnect://fake',
      createClient: () => fakeSwc,
      win: undefined,
      storage: fakeStorage(),
    })
    await expect(provider.sendScrap({ address: ADDRESS, amountGrains: '5000' })).rejects.toMatchObject({ code: 'INTERNAL' })
    expect(payScruple).not.toHaveBeenCalled()
  })

  it('does not preflight window.scruple (direct extension call)', async () => {
    const winScruple = makeWindowScruple()
    const provider = new FirewispScrupleProvider({
      getSwcUri: () => null,
      win: { scruple: winScruple } as unknown as Window,
      storage: fakeStorage(),
    })
    await provider.sendScrap({ address: ADDRESS, amountGrains: '5000' })
    expect(winScruple.getInfo).not.toHaveBeenCalled()
    expect(winScruple.payScruple).toHaveBeenCalledTimes(1)
  })
})
