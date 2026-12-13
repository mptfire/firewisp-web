import { finalizeEvent, generateSecretKey, getPublicKey, verifyEvent, type Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clearRelayNip11Cache,
  createScopedRelayAuthHandler,
  isAuthRequiredReason,
  isRelayPaymentRequired,
  KIND_RELAY_AUTH,
  type RelayAuthSignFn,
} from '../nostr/nip42'
import { FireWispPool, type RelayWithAuth } from '../nostr/pool'
import { LocalKeySigner } from '../nostr/signer'

async function flushMicrotasks(ticks = 6): Promise<void> {
  for (let i = 0; i < ticks; i++) {
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

describe('NIP-42 Scoped DM Inbox Auth', () => {
  afterEach(() => {
    clearRelayNip11Cache()
    vi.restoreAllMocks()
  })

  it('recognizes auth-required close reasons', () => {
    expect(isAuthRequiredReason(['auth-required: members only'])).toBe(true)
    expect(isAuthRequiredReason('AUTH-REQUIRED: please authenticate')).toBe(true)
    expect(isAuthRequiredReason(['rate-limited'])).toBe(false)
    expect(isAuthRequiredReason(undefined)).toBe(false)
  })

  it('signs kind:22242 only for allowlisted DM relays and validates template tags', async () => {
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)
    let activePubkey: string | null = signer.pubkey

    const resolver = createScopedRelayAuthHandler({
      allowedRelays: ['wss://poster.place/relay'],
      signer,
      getActivePubkey: () => activePubkey,
      isRelayPaymentRequiredImpl: async () => false,
    })

    expect(resolver('wss://relay.damus.io')).toBeUndefined()

    const signAuth = resolver('wss://poster.place/relay/')
    expect(signAuth).toBeTypeOf('function')

    const validSigned = await signAuth!({
      kind: KIND_RELAY_AUTH,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ['relay', 'wss://poster.place/relay/'],
        ['challenge', 'chal-123'],
      ],
      content: '',
    })
    expect(validSigned.kind).toBe(KIND_RELAY_AUTH)
    expect(validSigned.pubkey).toBe(signer.pubkey)
    expect(verifyEvent(validSigned)).toBe(true)

    await expect(
      signAuth!({
        kind: 1,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['relay', 'wss://poster.place/relay'],
          ['challenge', 'chal-123'],
        ],
        content: '',
      }),
    ).rejects.toThrow(/invalid event kind/i)

    await expect(
      signAuth!({
        kind: KIND_RELAY_AUTH,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['relay', 'wss://poster.place/relay']],
        content: '',
      }),
    ).rejects.toThrow(/missing challenge/i)

    await expect(
      signAuth!({
        kind: KIND_RELAY_AUTH,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['relay', 'wss://evil.example/relay'],
          ['challenge', 'chal-123'],
        ],
        content: '',
      }),
    ).rejects.toThrow(/relay tag mismatch/i)

    activePubkey = null
    await expect(
      signAuth!({
        kind: KIND_RELAY_AUTH,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['relay', 'wss://poster.place/relay'],
          ['challenge', 'chal-123'],
        ],
        content: '',
      }),
    ).rejects.toThrow(/active signer changed/i)
  })

  it('suppresses auth when payment_required is advertised via NIP-11', async () => {
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)
    const resolver = createScopedRelayAuthHandler({
      allowedRelays: ['wss://paid.example/relay'],
      signer,
      getActivePubkey: () => signer.pubkey,
      isRelayPaymentRequiredImpl: async () => true,
    })

    const signAuth = resolver('wss://paid.example/relay')
    expect(signAuth).toBeTypeOf('function')
    await expect(
      signAuth!({
        kind: KIND_RELAY_AUTH,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['relay', 'wss://paid.example/relay'],
          ['challenge', 'chal-paid'],
        ],
        content: '',
      }),
    ).rejects.toThrow(/requires payment/i)
  })

  it('caches NIP-11 payment_required checks and fails open on CORS/network errors', async () => {
    const fetchPaid = vi.fn(async () => ({
      ok: true,
      json: async () => ({ limitation: { payment_required: true } }),
    })) as unknown as typeof fetch

    expect(await isRelayPaymentRequired('wss://nostr.wine', fetchPaid)).toBe(true)
    expect(await isRelayPaymentRequired('wss://nostr.wine/', fetchPaid)).toBe(true)
    expect(fetchPaid).toHaveBeenCalledTimes(1)

    clearRelayNip11Cache()
    const fetchCorsErr = vi.fn(async () => {
      throw new TypeError('CORS blocked')
    }) as unknown as typeof fetch
    expect(await isRelayPaymentRequired('wss://poster.place/relay', fetchCorsErr)).toBe(false)

    clearRelayNip11Cache()
    const fetchFree = vi.fn(async () => ({
      ok: true,
      json: async () => ({ limitation: { auth_required: true, payment_required: false } }),
    })) as unknown as typeof fetch
    expect(await isRelayPaymentRequired('wss://poster.place/relay', fetchFree)).toBe(false)
  })

  it('authenticates once on auth-required CLOSED and receives kind:1059 on re-subscribe', async () => {
    const userSk = generateSecretKey()
    const signer = new LocalKeySigner(userSk)
    const ephemSk = generateSecretKey()
    const giftWrap = finalizeEvent(
      {
        kind: 1059,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['p', signer.pubkey]],
        content: 'encrypted-nip17-payload',
      },
      ephemSk,
    )

    let subCount = 0
    const authCalls: string[] = []
    const closeCalls: number[] = []
    const relay: RelayWithAuth = {
      url: 'wss://poster.place/relay',
      connected: true,
      challenge: undefined,
      onclose: null,
      auth: async (signFn: RelayAuthSignFn) => {
        const signed = await signFn({
          kind: KIND_RELAY_AUTH,
          created_at: Math.floor(Date.now() / 1000),
          tags: [
            ['relay', 'wss://poster.place/relay'],
            ['challenge', relay.challenge ?? ''],
          ],
          content: '',
        })
        authCalls.push(signed.id)
        return 'ok'
      },
      publish: async () => 'ok',
      subscribe: (_filters: Filter[], params) => {
        subCount += 1
        const attempt = subCount
        setTimeout(() => {
          if (attempt === 1) {
            relay.challenge = 'challenge-abc123'
            params.onclose?.('auth-required: members only')
          } else {
            params.onevent?.(giftWrap)
            params.oneose?.()
          }
        }, 5)
        return {
          close: () => {
            closeCalls.push(attempt)
          },
        }
      },
    }

    const pool = new FireWispPool({
      ensureRelayImpl: async () => relay,
    })

    const received: Event[] = []
    const resolver = createScopedRelayAuthHandler({
      allowedRelays: ['wss://poster.place/relay'],
      signer,
      getActivePubkey: () => signer.pubkey,
      isRelayPaymentRequiredImpl: async () => false,
    })

    const sub = pool.subscribeVerified(
      ['wss://poster.place/relay'],
      [{ kinds: [1059], '#p': [signer.pubkey] }],
      {
        onevent: (ev) => received.push(ev as Event),
        onauth: resolver,
      },
    )

    await flushMicrotasks(10)

    expect(authCalls).toHaveLength(1)
    expect(subCount).toBe(2)
    expect(received).toHaveLength(1)
    expect(received[0].id).toBe(giftWrap.id)

    sub.close()
    expect(closeCalls).toContain(2)

    pool.closeAuthenticatedRelays()
    expect(pool.getStatuses()['wss://poster.place/relay']).toBe('disconnected')
  })

  it('does not loop when auth fails or retry still closes with auth-required', async () => {
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)
    let authAttempts = 0
    let subAttempts = 0
    const closedReasons: string[][] = []

    const relay: RelayWithAuth = {
      url: 'wss://poster.place/relay',
      connected: true,
      challenge: undefined,
      onclose: null,
      auth: async () => {
        authAttempts += 1
        return 'ok'
      },
      publish: async () => 'ok',
      subscribe: (_filters, params) => {
        subAttempts += 1
        setTimeout(() => {
          relay.challenge = 'chal-retry'
          params.onclose?.('auth-required: still denied')
        }, 5)
        return { close: () => {} }
      },
    }

    const pool = new FireWispPool({
      ensureRelayImpl: async () => relay,
    })

    const resolver = createScopedRelayAuthHandler({
      allowedRelays: ['wss://poster.place/relay'],
      signer,
      getActivePubkey: () => signer.pubkey,
      isRelayPaymentRequiredImpl: async () => false,
    })

    const sub = pool.subscribeVerified(
      ['wss://poster.place/relay'],
      [{ kinds: [1059], '#p': [signer.pubkey] }],
      {
        onevent: () => {},
        onclose: (_url, reasons) => closedReasons.push(reasons),
        onauth: resolver,
      },
    )

    await flushMicrotasks(10)
    sub.close()

    expect(authAttempts).toBe(1)
    expect(subAttempts).toBe(2)
    expect(closedReasons).toEqual([['auth-required: still denied']])
  })

  it('authenticates proactively when relay.challenge is already present before subscribe', async () => {
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)
    const ephemSk = generateSecretKey()
    const giftWrap = finalizeEvent(
      {
        kind: 1059,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['p', signer.pubkey]],
        content: 'preauth-nip17-payload',
      },
      ephemSk,
    )

    let authenticated = false
    let authAttempts = 0
    let subAttempts = 0
    const relay: RelayWithAuth = {
      url: 'wss://poster.place/relay',
      connected: true,
      challenge: 'preexisting-chal',
      onclose: null,
      auth: async (signFn: RelayAuthSignFn) => {
        authAttempts += 1
        await signFn({
          kind: KIND_RELAY_AUTH,
          created_at: Math.floor(Date.now() / 1000),
          tags: [
            ['relay', 'wss://poster.place/relay'],
            ['challenge', relay.challenge ?? ''],
          ],
          content: '',
        })
        authenticated = true
        return 'ok'
      },
      publish: async () => 'ok',
      subscribe: (_filters, params) => {
        subAttempts += 1
        setTimeout(() => {
          if (authenticated) {
            params.onevent?.(giftWrap)
            params.oneose?.()
          } else {
            params.onclose?.('auth-required: missing preauth')
          }
        }, 5)
        return { close: () => {} }
      },
    }

    const pool = new FireWispPool({
      ensureRelayImpl: async () => relay,
    })
    const resolver = createScopedRelayAuthHandler({
      allowedRelays: ['wss://poster.place/relay'],
      signer,
      getActivePubkey: () => signer.pubkey,
      isRelayPaymentRequiredImpl: async () => false,
    })

    const received: Event[] = []
    const sub = pool.subscribeVerified(
      ['wss://poster.place/relay'],
      [{ kinds: [1059], '#p': [signer.pubkey] }],
      {
        onevent: (ev) => received.push(ev as Event),
        onauth: resolver,
      },
    )

    await flushMicrotasks(10)
    sub.close()

    expect(authAttempts).toBe(1)
    expect(subAttempts).toBe(1)
    expect(received).toHaveLength(1)
    expect(received[0].id).toBe(giftWrap.id)
  })

  it('never authenticates non-DM subscriptions without onauth', async () => {
    const authMock = vi.fn(async () => 'ok')
    const closedReasons: string[][] = []
    const pubkey = getPublicKey(generateSecretKey())

    const relay: RelayWithAuth = {
      url: 'wss://public.example/relay',
      connected: true,
      challenge: 'chal-pub',
      onclose: null,
      auth: authMock,
      publish: async () => 'ok',
      subscribe: (_filters, params) => {
        setTimeout(() => {
          params.onclose?.('auth-required: read auth required')
        }, 5)
        return { close: () => {} }
      },
    }

    const pool = new FireWispPool({
      ensureRelayImpl: async () => relay,
    })

    const sub = pool.subscribeVerified(
      ['wss://public.example/relay'],
      [{ kinds: [1], authors: [pubkey] }],
      {
        onevent: () => {},
        onclose: (_url, reasons) => closedReasons.push(reasons),
      },
    )

    await flushMicrotasks(8)
    sub.close()

    expect(authMock).not.toHaveBeenCalled()
    expect(closedReasons).toEqual([['auth-required: read auth required']])
  })
})
