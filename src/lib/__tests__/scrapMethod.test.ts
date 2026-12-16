// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { FirewispScrupleProvider, type SwcClientLike } from '../nostr/scrupleProvider'
import { useSettingsStore } from '../store/useSettingsStore'

/**
 * preferredScrapMethod routing ('auto' | 'local' | 'swc'):
 *  - auto = SWC URI → window.scruple → QR (spec waterfall)
 *  - local = window.scruple even when an SWC URI is saved
 *  - swc = saved SWC URI only, never a silent fallback to window.scruple
 */
function fakeSwcClient(): SwcClientLike {
  return {
    getInfo: async () => null as never,
    getBalance: async () => null as never,
    getBudget: async () => null as never,
    payScruple: async () => null as never,
    lookupPayment: async () => null as never,
    close: () => {},
  } as unknown as SwcClientLike
}

function makeProvider(opts: { uri: string | null; withWindowApi: boolean }): FirewispScrupleProvider {
  const win = (opts.withWindowApi
    ? { scruple: { getInfo: async () => null, getBalance: async () => null, getBudget: async () => null, payScruple: async () => null, lookupPayment: async () => null, makeScrupleAddress: async () => ({ address: 'x' }) } }
    : {}) as unknown as Window
  return new FirewispScrupleProvider({
    getSwcUri: () => opts.uri,
    win,
    storage: null,
    ...(opts.uri ? { createClient: () => fakeSwcClient() } : {}),
  })
}

const URI = `nostr+walletconnect://${'22'.repeat(32)}?relay=wss%3A%2F%2Frelay.example&secret=${'bb'.repeat(32)}`

beforeEach(() => {
  useSettingsStore.setState({ preferredScrapMethod: 'auto' })
})

afterEach(() => {
  useSettingsStore.setState({ preferredScrapMethod: 'auto' })
})

describe('provider — preferred Scrap rail routing', () => {
  it('auto prefers the SWC URI over window.scruple', () => {
    const p = makeProvider({ uri: URI, withWindowApi: true })
    expect(p.getActiveBackend('auto')?.kind).toBe('swc')
  })

  it('auto falls back to window.scruple when no SWC URI is configured', () => {
    const p = makeProvider({ uri: null, withWindowApi: true })
    expect(p.getActiveBackend('auto')?.kind).toBe('window')
  })

  it('local forces window.scruple even when an SWC URI is saved', () => {
    const p = makeProvider({ uri: URI, withWindowApi: true })
    expect(p.getActiveBackend('local')?.kind).toBe('window')
  })

  it('local with no extension falls back to static-QR (null backend)', () => {
    const p = makeProvider({ uri: URI, withWindowApi: false })
    expect(p.getActiveBackend('local')).toBeNull()
  })

  it('swc uses the saved URI and never touches window.scruple', () => {
    const p = makeProvider({ uri: URI, withWindowApi: true })
    expect(p.getActiveBackend('swc')?.kind).toBe('swc')
  })

  it('swc mode returns null (no silent fallback) and sendScrap fails with an explicit error', async () => {
    const p = makeProvider({ uri: null, withWindowApi: true })
    expect(p.getActiveBackend('swc')).toBeNull()
    await expect(
      p.sendScrap({ address: 'xsl1qq', amountGrains: '5000', preferred: 'swc' }),
    ).rejects.toThrow(/never falls back/)
  })

  it('sendScrap honours the local rail even when a URI is configured', async () => {
    const payCalls: number[] = []
    const win = {
      scruple: {
        getInfo: async () => null,
        getBalance: async () => null,
        getBudget: async () => null,
        payScruple: async () => {
          payCalls.push(1)
          return { status: 'mempool', txid: 'ab'.repeat(32), vout: 0, amount_grains: '5000', idempotency_key: 'k1' } as never
        },
        lookupPayment: async () => null as never,
        makeScrupleAddress: async () => ({ address: 'x' }),
      },
    } as unknown as Window
    const p = new FirewispScrupleProvider({ getSwcUri: () => URI, win, storage: null, createClient: () => fakeSwcClient() })
    const rec = await p.sendScrap({ address: 'xsl1qq', amountGrains: '5000', preferred: 'local' })
    expect(payCalls).toHaveLength(1)
    expect(rec.status).toBe('mempool')
  })
})

describe('settings store — preferredScrapMethod', () => {
  it('defaults to auto and persists valid changes', () => {
    expect(useSettingsStore.getState().preferredScrapMethod).toBe('auto')
    useSettingsStore.getState().setPreferredScrapMethod('local')
    expect(useSettingsStore.getState().preferredScrapMethod).toBe('local')
    useSettingsStore.getState().setPreferredScrapMethod('swc')
    expect(useSettingsStore.getState().preferredScrapMethod).toBe('swc')
  })

  it('rejects invalid methods (stays on the previous value)', () => {
    useSettingsStore.getState().setPreferredScrapMethod('local')
    useSettingsStore.getState().setPreferredScrapMethod('bogus' as 'auto')
    expect(useSettingsStore.getState().preferredScrapMethod).toBe('local')
  })
})
