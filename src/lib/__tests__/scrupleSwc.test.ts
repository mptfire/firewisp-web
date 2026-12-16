import { describe, expect, it, vi } from 'vitest'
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
