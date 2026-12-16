import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import type { Event } from 'nostr-tools/pure'
import { buildSWCUri, KIND_SWC_INFO, type RelayPoolHandle } from '../nostr/swc-core/index'
import { inspectNwcConnection } from '../nostr/scrupleSwc'

function makeUri(walletPubkey: string): string {
  return buildSWCUri({
    walletPubkey,
    relays: ['wss://relay.example.com'],
    secretHex: 'bb'.repeat(32),
  })
}

function makeInfoEvent(
  walletSecret: Uint8Array,
  content: string,
  tags: string[][],
  created_at = 1_800_000_000,
): Event {
  return finalizeEvent({ kind: KIND_SWC_INFO, created_at, content, tags }, walletSecret) as Event
}

function fakePoolFactory(events: Event[] | ((cb: (evt: Event, url: string) => void) => void)) {
  const closed = { count: 0 }
  let subscriptionFilter: unknown = null
  const factory = (_relays: string[]): RelayPoolHandle => ({
    publish: async () => 0,
    subscribe: (filter, onEvent) => {
      subscriptionFilter = filter
      if (typeof events === 'function') {
        setTimeout(() => events(onEvent), 0)
      } else {
        setTimeout(() => {
          for (const e of events) onEvent(e, 'wss://relay.example.com')
        }, 0)
      }
      return () => {}
    },
    close: () => {
      closed.count++
    },
  })
  return { factory, closed, getFilter: () => subscriptionFilter }
}

describe('inspectNwcConnection (NIP-47 kind:13194 capability detection)', () => {
  it('detects a Scruple L1 (scruple_l1) SWC wallet', async () => {
    const walletSecret = generateSecretKey()
    const walletPubkey = getPublicKey(walletSecret)
    const info = makeInfoEvent(
      walletSecret,
      'get_info get_balance get_budget pay_scruple lookup_payment make_scruple_address',
      [
        ['encryption', 'nip44_v2'],
        ['extensions', 'scruple_l1 08 09 13'],
      ],
    )
    const { factory, closed, getFilter } = fakePoolFactory([info])
    const res = await inspectNwcConnection(makeUri(walletPubkey), {
      poolFactory: factory,
      timeoutMs: 500,
      graceMs: 20,
    })
    expect(res.supportsScrupleL1).toBe(true)
    expect(res.supportsLightning).toBe(false)
    expect(res.supportsNip44V2).toBe(true)
    expect(res.methods.has('pay_scruple')).toBe(true)
    expect(res.extensions.has('scruple_l1')).toBe(true)
    expect(getFilter()).toMatchObject({ kinds: [KIND_SWC_INFO], authors: [walletPubkey] })
    expect(closed.count).toBe(1)
  })

  it('detects a Lightning-only NWC wallet (pay_invoice)', async () => {
    const walletSecret = generateSecretKey()
    const walletPubkey = getPublicKey(walletSecret)
    const info = makeInfoEvent(walletSecret, 'pay_invoice get_balance make_invoice', [
      ['encryption', 'nip44_v2 nip04'],
    ])
    const res = await inspectNwcConnection(makeUri(walletPubkey), {
      poolFactory: fakePoolFactory([info]).factory,
      timeoutMs: 500,
      graceMs: 20,
    })
    expect(res.supportsScrupleL1).toBe(false)
    expect(res.supportsLightning).toBe(true)
  })

  it('detects a dual-rail wallet (scruple_l1 + pay_invoice) without cross-firing', async () => {
    const walletSecret = generateSecretKey()
    const walletPubkey = getPublicKey(walletSecret)
    const info = makeInfoEvent(walletSecret, 'pay_invoice pay_scruple get_info', [
      ['encryption', 'nip44_v2'],
      ['extensions', 'scruple_l1'],
    ])
    const res = await inspectNwcConnection(makeUri(walletPubkey), {
      poolFactory: fakePoolFactory([info]).factory,
      timeoutMs: 500,
      graceMs: 20,
    })
    expect(res.supportsScrupleL1).toBe(true)
    expect(res.supportsLightning).toBe(true)
  })

  it('refuses scruple_l1 when the wallet does not advertise nip44_v2 (Lightning still routes)', async () => {
    const walletSecret = generateSecretKey()
    const walletPubkey = getPublicKey(walletSecret)
    const info = makeInfoEvent(walletSecret, 'pay_scruple get_info pay_invoice', [
      ['encryption', 'nip04'],
      ['extensions', 'scruple_l1'],
    ])
    const res = await inspectNwcConnection(makeUri(walletPubkey), {
      poolFactory: fakePoolFactory([info]).factory,
      timeoutMs: 500,
      graceMs: 20,
    })
    expect(res.supportsNip44V2).toBe(false)
    expect(res.supportsScrupleL1).toBe(false)
    expect(res.supportsLightning).toBe(true)
  })

  it('rejects wallets advertising neither rail and wallets with no info event', async () => {
    const walletSecret = generateSecretKey()
    const walletPubkey = getPublicKey(walletSecret)
    const neither = makeInfoEvent(walletSecret, 'get_info get_balance', [['encryption', 'nip44_v2']])
    await expect(
      inspectNwcConnection(makeUri(walletPubkey), {
        poolFactory: fakePoolFactory([neither]).factory,
        timeoutMs: 500,
        graceMs: 20,
      }),
    ).rejects.toThrow(/neither scruple_l1 nor Lightning/)
    await expect(
      inspectNwcConnection(makeUri(walletPubkey), {
        poolFactory: fakePoolFactory([]).factory,
        timeoutMs: 30,
        graceMs: 5,
      }),
    ).rejects.toThrow(/not found/)
  })

  it('ignores events signed by a different pubkey and consumes only valid info events', async () => {
    const walletSecret = generateSecretKey()
    const walletPubkey = getPublicKey(walletSecret)
    const impostorSecret = generateSecretKey()
    const spoof = makeInfoEvent(impostorSecret, 'pay_scruple', [
      ['encryption', 'nip44_v2'],
      ['extensions', 'scruple_l1'],
    ])
    await expect(
      inspectNwcConnection(makeUri(walletPubkey), {
        poolFactory: fakePoolFactory([spoof]).factory,
        timeoutMs: 40,
        graceMs: 5,
      }),
    ).rejects.toThrow(/not found/)
  })

  it('rejects insecure / SSRF relays before opening a socket', async () => {
    const walletPubkey = 'aa'.repeat(32)
    const spy = vi.fn()
    await expect(
      inspectNwcConnection(
        `nostr+walletconnect://${walletPubkey}?relay=${encodeURIComponent('ws://relay.example.com')}&secret=${'bb'.repeat(32)}`,
        { poolFactory: spy as never, timeoutMs: 50 },
      ),
    ).rejects.toThrow()
    expect(spy).not.toHaveBeenCalled()
    await expect(
      inspectNwcConnection(
        `nostr+walletconnect://${walletPubkey}?relay=${encodeURIComponent('wss://169.254.169.254')}&secret=${'bb'.repeat(32)}`,
        { poolFactory: spy as never, timeoutMs: 50 },
      ),
    ).rejects.toThrow()
    expect(spy).not.toHaveBeenCalled()
  })
})


import { clearNwcInspectionCacheForTests, getCachedNwcInspection, inspectNwcConnectionCached, invalidateNwcInspectionCache, seedNwcInspectionCacheForTests } from '../nostr/scrupleSwc'

describe('inspectNwcConnectionCached (shared rail cache)', () => {
  beforeEach(() => clearNwcInspectionCacheForTests())
  afterEach(() => clearNwcInspectionCacheForTests())

  it('inspects once per URI and shares the result (factory called once)', async () => {
    const walletSecret = generateSecretKey()
    const walletPubkey = getPublicKey(walletSecret)
    const info = makeInfoEvent(walletSecret, 'pay_scruple get_info', [
      ['encryption', 'nip44_v2'],
      ['extensions', 'scruple_l1'],
    ])
    let factoryCalls = 0
    const factory = (relays: string[]): RelayPoolHandle => {
      factoryCalls++
      return fakePoolFactory([info]).factory(relays)
    }
    const uri = makeUri(walletPubkey)
    const a = await inspectNwcConnectionCached(uri, { poolFactory: factory, timeoutMs: 500, graceMs: 20 })
    const b = await inspectNwcConnectionCached(uri, { poolFactory: factory, timeoutMs: 500, graceMs: 20 })
    expect(factoryCalls).toBe(1)
    expect(a.supportsScrupleL1).toBe(true)
    expect(b).toEqual(a)
  })

  it('retries a failed inspection once, then caches the failure as ok:false (fail-safe, no re-inspect in TTL)', async () => {
    const walletSecret = generateSecretKey()
    const walletPubkey = getPublicKey(walletSecret)
    const neither = makeInfoEvent(walletSecret, 'get_info get_balance', [['encryption', 'nip44_v2']])
    let factoryCalls = 0
    const factory = (relays: string[]): RelayPoolHandle => {
      factoryCalls++
      return fakePoolFactory([neither]).factory(relays)
    }
    const uri = makeUri(walletPubkey)
    const a = await inspectNwcConnectionCached(uri, { poolFactory: factory, timeoutMs: 200, graceMs: 20 })
    expect(a.ok).toBe(false)
    expect(a.supportsScrupleL1).toBe(false)
    // 1 initial attempt + 1 retry after the 500 ms delay.
    expect(factoryCalls).toBe(2)
    const b = await inspectNwcConnectionCached(uri, { poolFactory: factory, timeoutMs: 200, graceMs: 20 })
    expect(factoryCalls).toBe(2)
    expect(b.ok).toBe(false)
  })

  it('uses a 15 s TTL for failed inspections (5 min for ok) and invalidate clears the entry', async () => {
    const uri = makeUri('bb'.repeat(32))
    const realNow = Date.now
    try {
      let now = 1_800_000_000_000
      vi.spyOn(Date, 'now').mockImplementation(() => now)
      seedNwcInspectionCacheForTests(uri, { ok: false, supportsScrupleL1: false, supportsLightning: false })
      now += 14_000
      expect(getCachedNwcInspection(uri)).not.toBeNull()
      now += 2_000 // 16 s total > 15 s failure TTL
      expect(getCachedNwcInspection(uri)).toBeNull()

      seedNwcInspectionCacheForTests(uri, { ok: true, supportsScrupleL1: true, supportsLightning: false })
      now += 60_000 // still inside the 5 min success TTL
      expect(getCachedNwcInspection(uri)).not.toBeNull()
      invalidateNwcInspectionCache(uri)
      expect(getCachedNwcInspection(uri)).toBeNull()
    } finally {
      vi.restoreAllMocks()
      void realNow
    }
  })

  it('seedNwcInspectionCacheForTests sets results without sockets', async () => {
    const uri = makeUri('aa'.repeat(32))
    seedNwcInspectionCacheForTests(uri, { supportsScrupleL1: false, supportsLightning: true })
    const hit = await inspectNwcConnectionCached(uri, { poolFactory: () => { throw new Error('must not open sockets') } })
    expect(hit.supportsScrupleL1).toBe(false)
    expect(hit.supportsLightning).toBe(true)
    expect(hit.ok).toBe(true)
  })
})
