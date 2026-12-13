// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as nip19 from 'nostr-tools/nip19'
import { BunkerSigner } from 'nostr-tools/nip46'
import { FIREWISP_RELAY } from '../constants'
import { DEFAULT_BUNKER_RELAYS, Nip46BunkerSigner } from '../nostr/signer'
import { rankQuickSearchProfiles, resolveQuickSearchEntity } from '../nostr/quickSearch'
import { useAuthStore } from '../store/useAuthStore'

const PK_A = '1'.repeat(64)
const PK_B = '2'.repeat(64)
const PK_C = '3'.repeat(64)
const PK_D = '4'.repeat(64)
const PK_E = '5'.repeat(64)
const CLIENT_SK = '6'.repeat(64)

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.getState().softLogout()
})

describe('Wave 1 Batch 1 — NIP-46 Bunker relays, status & auto-reconnect', () => {
  it('excludes dead bunker relays and includes Fire Wisp relay', () => {
    expect(DEFAULT_BUNKER_RELAYS).toContain(FIREWISP_RELAY)
    expect(DEFAULT_BUNKER_RELAYS).not.toContain('wss://relay.nsec.app')
    expect(DEFAULT_BUNKER_RELAYS).not.toContain('wss://relay.damus.io')
  })

  it('tracks ping status and auto-reconnects once on signEvent failure', async () => {
    const firstBunker = {
      bp: { pubkey: PK_A, relays: [FIREWISP_RELAY], secret: null },
      getPublicKey: vi.fn(async () => PK_A),
      ping: vi
        .fn()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error('socket closed')),
      signEvent: vi.fn().mockRejectedValueOnce(new Error('initial timeout')),
      close: vi.fn(async () => {}),
    }

    const recoveredEvent = {
      id: 'f'.repeat(64),
      pubkey: PK_A,
      created_at: 1_700_000_000,
      kind: 1,
      tags: [],
      content: 'signed after reconnect',
      sig: 'a'.repeat(128),
    }

    const secondBunker = {
      bp: { pubkey: PK_A, relays: [FIREWISP_RELAY], secret: null },
      getPublicKey: vi.fn(async () => PK_A),
      ping: vi.fn().mockResolvedValue(undefined),
      signEvent: vi.fn().mockResolvedValueOnce(recoveredEvent),
      close: vi.fn(async () => {}),
    }

    vi.spyOn(BunkerSigner, 'fromBunker')
      .mockReturnValueOnce(firstBunker as unknown as BunkerSigner)
      .mockReturnValueOnce(secondBunker as unknown as BunkerSigner)

    const signer = await Nip46BunkerSigner.reconnectSession({
      pubkey: PK_A,
      remotePubkey: PK_A,
      relays: [FIREWISP_RELAY],
      clientSkHex: CLIENT_SK,
    })

    const observedStatuses: string[] = []
    const unsub = signer.subscribeStatus((snap) => observedStatuses.push(snap.status))

    useAuthStore.getState().attachBunkerSigner(signer)
    expect(useAuthStore.getState().bunkerStatus).toBe('connected')

    expect(await signer.ping()).toBe(true)
    expect(useAuthStore.getState().bunkerStatus).toBe('connected')

    expect(await signer.ping()).toBe(false)
    expect(useAuthStore.getState().bunkerStatus).toBe('disconnected')
    expect(useAuthStore.getState().bunkerError).toContain('socket closed')

    const signed = await signer.signEvent({
      kind: 1,
      created_at: 1_700_000_000,
      tags: [],
      content: 'hello bunker',
    })

    expect(signed).toEqual(recoveredEvent)
    expect(secondBunker.signEvent).toHaveBeenCalledTimes(1)
    expect(useAuthStore.getState().bunkerStatus).toBe('connected')
    expect(observedStatuses).toContain('checking')
    expect(observedStatuses).toContain('disconnected')

    unsub()
    useAuthStore.getState().softLogout()
    expect(useAuthStore.getState().bunkerStatus).toBeNull()
  })

  it('does not zero clientSk when QR session abort/cancel runs after handoff, and auto-heals NIP-44 + ensureBunkerConnected', async () => {
    const recoveredEvent = {
      id: 'e'.repeat(64),
      pubkey: PK_A,
      created_at: 1_700_000_000,
      kind: 1,
      tags: [],
      content: 'ok',
      sig: 'b'.repeat(128),
    }
    const qrBunker = {
      bp: { pubkey: PK_A, relays: [FIREWISP_RELAY], secret: null },
      getPublicKey: vi.fn().mockResolvedValue(PK_A),
      ping: vi.fn().mockRejectedValueOnce(new Error('sleep timeout')),
      signEvent: vi.fn().mockResolvedValue(recoveredEvent),
      nip44Encrypt: vi
        .fn()
        .mockRejectedValueOnce(new Error('socket dropped'))
        .mockResolvedValue('cipher-ok'),
      nip44Decrypt: vi
        .fn()
        .mockRejectedValueOnce(new Error('socket dropped'))
        .mockResolvedValue('plain-ok'),
      close: vi.fn(async () => {}),
    }
    const reconnectedBunker = {
      bp: { pubkey: PK_A, relays: [FIREWISP_RELAY], secret: null },
      getPublicKey: vi.fn().mockResolvedValue(PK_A),
      ping: vi.fn().mockResolvedValue(undefined),
      signEvent: vi.fn().mockResolvedValue(recoveredEvent),
      nip44Encrypt: vi.fn().mockResolvedValue('cipher-ok'),
      nip44Decrypt: vi.fn().mockResolvedValue('plain-ok'),
      close: vi.fn(async () => {}),
    }

    vi.spyOn(BunkerSigner, 'fromURI').mockResolvedValueOnce(
      qrBunker as unknown as BunkerSigner,
    )
    vi.spyOn(BunkerSigner, 'fromBunker').mockReturnValue(
      reconnectedBunker as unknown as BunkerSigner,
    )

    const ctrl = new AbortController()
    const session = Nip46BunkerSigner.createQrSession()
    const signer = await session.waitForConnection(ctrl.signal)

    // Simulate AuthModal closing and aborting qrAbortRef right after connection succeeds
    ctrl.abort()
    session.cancel()

    const exported = signer.exportSession()
    expect(exported.clientSkHex).not.toBe('0'.repeat(64))

    useAuthStore.getState().attachBunkerSigner(signer)
    const healed = await useAuthStore.getState().ensureBunkerConnected()
    expect(healed).toBe(true)
    expect(useAuthStore.getState().bunkerStatus).toBe('connected')

    await expect(signer.nip44Encrypt(PK_B, 'hello')).resolves.toBe('cipher-ok')
    await expect(signer.nip44Decrypt(PK_B, 'cipher-ok')).resolves.toBe('plain-ok')
    await expect(
      signer.signEvent({ kind: 1311, created_at: 1_700_000_000, tags: [], content: 'chat' }),
    ).resolves.toEqual(recoveredEvent)
  })

  it('transitions from checking to disconnected instead of hanging if fromBunker throws synchronously', async () => {
    const initialBunker = {
      bp: { pubkey: PK_A, relays: [FIREWISP_RELAY], secret: null },
      getPublicKey: vi.fn().mockResolvedValue(PK_A),
      ping: vi.fn().mockRejectedValue(new Error('offline')),
      close: vi.fn(async () => {}),
    }
    vi.spyOn(BunkerSigner, 'fromBunker')
      .mockReturnValueOnce(initialBunker as unknown as BunkerSigner)
      .mockImplementationOnce(() => {
        throw new Error('scalar out of range')
      })

    const signer = await Nip46BunkerSigner.reconnectSession({
      pubkey: PK_A,
      remotePubkey: PK_A,
      relays: [FIREWISP_RELAY],
      clientSkHex: CLIENT_SK,
    })
    useAuthStore.getState().attachBunkerSigner(signer)

    const ok = await signer.reconnect()
    expect(ok).toBe(false)
    expect(useAuthStore.getState().bunkerStatus).toBe('disconnected')
    expect(useAuthStore.getState().bunkerError).toContain('scalar out of range')
  })
})

describe('Wave 1 Batch 1 — Ranked Quick Search & Entity Resolution', () => {
  it('ranks profiles strictly Favorites -> Follows -> 2-Hop WoT (by vouches) -> Cached and filters muted', () => {
    const hits = rankQuickSearchProfiles({
      query: 'alice',
      profiles: {
        [PK_A]: { name: 'alice_cached', display_name: 'Alice Cached' },
        [PK_B]: { name: 'alice_wot_low', display_name: 'Alice WoT 2' },
        [PK_C]: { name: 'alice_wot_high', display_name: 'Alice WoT 9' },
        [PK_D]: { name: 'alice_follow', display_name: 'Alice Follow' },
        [PK_E]: { name: 'alice_fav', display_name: 'Alice Fav' },
      },
      favorites: [PK_E],
      follows: [PK_D],
      wotEntries: {
        [PK_B]: { vouches: 2 },
        [PK_C]: { vouches: 9 },
        [PK_A]: { vouches: 0 },
      },
      mutedPubkeys: new Set([PK_A]),
    })

    expect(hits.map((h) => [h.pubkey, h.tier])).toEqual([
      [PK_E, 'favorite'],
      [PK_D, 'follow'],
      [PK_C, 'wot'],
      [PK_B, 'wot'],
    ])
  })

  it('matches partial npub1 strings locally', () => {
    const targetNpub = nip19.npubEncode(PK_D)
    const hits = rankQuickSearchProfiles({
      query: targetNpub.slice(0, 14),
      profiles: {
        [PK_D]: { name: 'bob', display_name: 'Bob' },
      },
      favorites: [],
      follows: [PK_D],
      wotEntries: {},
    })
    expect(hits).toHaveLength(1)
    expect(hits[0].pubkey).toBe(PK_D)
    expect(hits[0].tier).toBe('follow')
  })

  it('resolves npub, note, nevent, live naddr, other naddr, hashtag, and NIP-05', () => {
    const npub = nip19.npubEncode(PK_A)
    const note = nip19.noteEncode('a'.repeat(64))
    const nevent = nip19.neventEncode({ id: 'b'.repeat(64) })
    const liveNaddr = nip19.naddrEncode({
      kind: 30311,
      pubkey: PK_A,
      identifier: 'live-1',
    })
    const listNaddr = nip19.naddrEncode({
      kind: 30000,
      pubkey: PK_A,
      identifier: 'friends',
    })

    expect(resolveQuickSearchEntity(`nostr:${npub}`)?.to).toBe(`/p/${npub}`)
    expect(resolveQuickSearchEntity(note)?.to).toBe(`/e/${note}`)
    expect(resolveQuickSearchEntity(nevent)?.to).toBe(`/e/${nevent}`)
    expect(resolveQuickSearchEntity(liveNaddr)).toMatchObject({
      kind: 'live',
      to: `/live/${liveNaddr}`,
    })
    expect(resolveQuickSearchEntity(listNaddr)?.kind).toBe('search')
    expect(resolveQuickSearchEntity('#bitcoin')?.to).toBe('/search?q=%23bitcoin')
    expect(resolveQuickSearchEntity('alice@firewisp.de')).toMatchObject({
      kind: 'nip05',
      to: '/search?q=alice%40firewisp.de',
    })
    expect(resolveQuickSearchEntity('plain words')).toBeNull()
  })
})
