import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearNip05CacheForTests, parseNip05Handle, verifyNip05 } from '../nostr/nip05'

const PK_ALICE = 'a'.repeat(64)
const PK_BOB = 'b'.repeat(64)

describe('nip05 verifier', () => {
  beforeEach(() => {
    clearNip05CacheForTests()
  })

  it('parseNip05Handle normalizes valid handles and blocks private/local hosts', () => {
    expect(parseNip05Handle('Steve@FireWisp.DE')).toEqual({
      localPart: 'steve',
      domain: 'firewisp.de',
      handle: 'steve@firewisp.de',
      displayHandle: 'steve@firewisp.de',
      url: 'https://firewisp.de/.well-known/nostr.json?name=steve',
    })

    expect(parseNip05Handle('_@example.com')).toEqual({
      localPart: '_',
      domain: 'example.com',
      handle: '_@example.com',
      displayHandle: 'example.com',
      url: 'https://example.com/.well-known/nostr.json?name=_',
    })

    expect(parseNip05Handle('admin@localhost')).toBeNull()
    expect(parseNip05Handle('admin@127.0.0.1')).toBeNull()
    expect(parseNip05Handle('admin@192.168.1.1')).toBeNull()
    expect(parseNip05Handle('admin@[fe80::1]')).toBeNull()
    expect(parseNip05Handle('bad space@example.com')).toBeNull()
    expect(parseNip05Handle('missing-at-sign')).toBeNull()
  })

  it('verifyNip05 uses strict fetch options, verifies matching pubkey, and caches results', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ names: { Steve: PK_ALICE.toUpperCase() } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as unknown as typeof fetch

    const res1 = await verifyNip05('steve@example.com', PK_ALICE, fetchMock)
    expect(res1.status).toBe('verified')
    expect(res1.displayHandle).toBe('steve@example.com')

    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = (fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0]
    expect(url).toBe('https://example.com/.well-known/nostr.json?name=steve')
    expect(init).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
    })

    const res2 = await verifyNip05('steve@example.com', PK_ALICE, fetchMock)
    expect(res2.status).toBe('verified')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('returns invalid when pubkey mismatches or local part is absent', async () => {
    const fetchMock = vi.fn(async () => {
      return new Response(JSON.stringify({ names: { alice: PK_BOB } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      })
    }) as unknown as typeof fetch

    const mismatch = await verifyNip05('alice@example.com', PK_ALICE, fetchMock)
    expect(mismatch.status).toBe('invalid')

    const missingName = await verifyNip05('nobody@example.com', PK_ALICE, fetchMock)
    expect(missingName.status).toBe('invalid')
  })

  it('returns error on HTTP 500, oversized payloads, or network errors', async () => {
    const serverErrFetch = vi.fn(async () => new Response('fail', { status: 500 })) as unknown as typeof fetch
    const r500 = await verifyNip05('alice@err500.example.com', PK_ALICE, serverErrFetch)
    expect(r500.status).toBe('error')

    const hugeFetch = vi.fn(async () => {
      return new Response('x'.repeat(600 * 1024), {
        status: 200,
      })
    }) as unknown as typeof fetch
    const rHuge = await verifyNip05('alice@huge.example.com', PK_ALICE, hugeFetch)
    expect(rHuge.status).toBe('error')

    const throwFetch = vi.fn(async () => {
      throw new TypeError('CORS blocked')
    }) as unknown as typeof fetch
    const rThrow = await verifyNip05('alice@cors.example.com', PK_ALICE, throwFetch)
    expect(rThrow.status).toBe('error')
  })

  it('deduplicates concurrent in-flight requests for the same pubkey and handle', async () => {
    let resolveFetch!: (resp: Response) => void
    const fetchMock = vi.fn(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve
        }),
    ) as unknown as typeof fetch

    const p1 = verifyNip05('alice@dedup.example.com', PK_ALICE, fetchMock)
    const p2 = verifyNip05('alice@dedup.example.com', PK_ALICE, fetchMock)
    expect(fetchMock).toHaveBeenCalledTimes(1)

    resolveFetch(new Response(JSON.stringify({ names: { alice: PK_ALICE } }), { status: 200 }))
    const [r1, r2] = await Promise.all([p1, p2])
    expect(r1.status).toBe('verified')
    expect(r2.status).toBe('verified')
  })
})
