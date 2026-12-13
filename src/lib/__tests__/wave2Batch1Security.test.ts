// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as nip19 from 'nostr-tools/nip19'
import { BunkerSigner } from 'nostr-tools/nip46'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { clearQuotedEventFetchCacheForTests, fetchQuotedEventOnce } from '../../components/ChatQuotedNoteCard'
import { nostrPool } from '../nostr/pool'
import { buildProfileUpdateEvent } from '../nostr/profileEdit'
import { requestZapInvoice } from '../nostr/nip57'
import { Nip46BunkerSigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'
import {
  LANGUAGE_STORAGE_KEY,
  resolveEffectiveLocale,
  useLocaleStore,
} from '../i18n/store'
import {
  MAX_PREPROCESS_LINE_CHARS,
  prepareLineForTranslation,
  translatePreservingNostrTokens,
} from '../translate/preprocessor'

describe('Wave 2 Batch 1 security & hardening', () => {
  const origLocalStorage = globalThis.localStorage

  afterEach(() => {
    vi.restoreAllMocks()
    clearQuotedEventFetchCacheForTests()
    Object.defineProperty(globalThis, 'localStorage', {
      value: origLocalStorage,
      configurable: true,
      writable: true,
    })
  })

  it('W2.1: accepts npub1, nsec1, and explicit hexsec: while rejecting bare 64-hex secret/pubkey', async () => {
    const sk = generateSecretKey()
    const skHex = Buffer.from(sk).toString('hex')
    const pkHex = getPublicKey(sk)
    const nsec = nip19.nsecEncode(sk)
    const npub = nip19.npubEncode(pkHex)

    await expect(useAuthStore.getState().loginWithKeyInput(skHex)).rejects.toThrow(
      /Bare 64-character hex/i,
    )
    await expect(useAuthStore.getState().loginWithKeyInput(pkHex)).rejects.toThrow(
      /Bare 64-character hex/i,
    )
    expect(useAuthStore.getState().pubkey).toBeNull()

    await useAuthStore.getState().loginWithKeyInput(npub)
    expect(useAuthStore.getState().pubkey).toBe(pkHex)
    expect(useAuthStore.getState().method).toBe('readonly')

    await useAuthStore.getState().loginWithKeyInput(nsec)
    expect(useAuthStore.getState().pubkey).toBe(pkHex)
    expect(useAuthStore.getState().method).toBe('local')

    await useAuthStore.getState().loginWithKeyInput(`hexsec:${skHex}`)
    expect(useAuthStore.getState().pubkey).toBe(pkHex)
    expect(useAuthStore.getState().method).toBe('local')

    useAuthStore.getState().hardLogout()
  })

  it('W2.2: strips loopback/LAN/unencrypted nevent relay hints before querying relays', async () => {
    const eventId = 'a'.repeat(64)
    const author = 'b'.repeat(64)
    const nevent = nip19.neventEncode({
      id: eventId,
      author,
      relays: [
        'ws://127.0.0.1:7777',
        'wss://192.168.1.50:8080',
        'ws://relay.insecure.example',
        'wss://relay.damus.io',
      ],
    })

    const spy = vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    await fetchQuotedEventOnce(eventId, nevent)

    expect(spy).toHaveBeenCalledTimes(1)
    const queriedRelays = spy.mock.calls[0][0]
    expect(queriedRelays).toContain('wss://relay.damus.io')
    expect(queriedRelays).not.toContain('ws://127.0.0.1:7777')
    expect(queriedRelays).not.toContain('wss://192.168.1.50:8080')
    expect(queriedRelays).not.toContain('ws://relay.insecure.example')
  })

  it('W2.4: blocks nsec1 secrets centrally in publishNote, buildProfileUpdateEvent, and requestZapInvoice', async () => {
    const sk = generateSecretKey()
    const pk = getPublicKey(sk)
    const nsec = nip19.nsecEncode(sk)

    useAuthStore.setState({
      signer: {
        method: 'local',
        pubkey: pk,
        canSign: true,
        canEncrypt: false,
        destroy: () => {},
        nip44Encrypt: async () => '',
        nip44Decrypt: async () => '',
        signEvent: async (ev) =>
          finalizeEvent(
            {
              kind: ev.kind,
              created_at: ev.created_at,
              tags: ev.tags,
              content: ev.content,
            },
            sk,
          ),
      },
      pubkey: pk,
      method: 'local',
    })

    await expect(
      useNostrStore.getState().publishNote({ content: `do not share ${nsec}` }),
    ).rejects.toThrow(/private key/i)

    await expect(
      useNostrStore.getState().publishNote({
        content: 'hello world',
        extraTags: [['r', nsec]],
      }),
    ).rejects.toThrow(/private key/i)

    expect(() =>
      buildProfileUpdateEvent(
        null,
        {
          display_name: 'Alice',
          name: 'alice',
          about: `my key is ${nsec}`,
          picture: '',
          banner: '',
          nip05: '',
          lud16: '',
          website: '',
        },
        pk,
        1700000000,
      ),
    ).toThrow(/private key/i)

    const fetchSpy = vi.fn()
    await expect(
      requestZapInvoice({
        lud16: 'alice@getalby.com',
        amountSats: 21,
        recipientPubkey: pk,
        comment: `here ${nsec}`,
        relays: useSettingsStore.getState().getWriteRelays(),
        fetchImpl: fetchSpy as unknown as typeof fetch,
      }),
    ).rejects.toThrow(/private key/i)
    expect(fetchSpy).not.toHaveBeenCalled()

    useAuthStore.getState().hardLogout()
  })

  it('W2.7a: validates rehydrated language preference and rejects invalid persisted locale strings', async () => {
    const badStorage = new Map<string, string>([
      [LANGUAGE_STORAGE_KEY, JSON.stringify({ state: { language: 'zz-invalid-locale' }, version: 0 })],
    ])
    const memStorage: Storage = {
      get length() {
        return badStorage.size
      },
      clear: () => badStorage.clear(),
      getItem: (k) => badStorage.get(k) ?? null,
      key: (i) => Array.from(badStorage.keys())[i] ?? null,
      removeItem: (k) => {
        badStorage.delete(k)
      },
      setItem: (k, v) => {
        badStorage.set(k, v)
      },
    }
    Object.defineProperty(globalThis, 'localStorage', {
      value: memStorage,
      configurable: true,
      writable: true,
    })

    // Simulate corrupt persisted state passed to persist middleware rehydration
    await useLocaleStore.persist.rehydrate()
    // Explicitly test invalid language shape via persist API option
    const onRehydrate = useLocaleStore.persist.getOptions().onRehydrateStorage?.(useLocaleStore.getState())
    const dirtyState = {
      ...useLocaleStore.getState(),
      language: 'evil_xss' as unknown as 'system',
      resolvedLocale: 'evil_xss' as unknown as 'en',
    }
    onRehydrate?.(dirtyState)
    expect(dirtyState.language).toBe('system')
    expect(dirtyState.resolvedLocale).toBe(resolveEffectiveLocale('system'))
  })

  it('W2.7b: preprocessor handles 500+ consecutive tokens linearly, caps >8000 chars, and avoids WTOK collisions', async () => {
    const leadTokens = Array.from({ length: 260 }, (_, i) => `#a${i}`).join(' ')
    const trailTokens = Array.from({ length: 260 }, (_, i) => `#b${i}`).join(' ')
    const startMs = performance.now()
    const preparedDense = prepareLineForTranslation(`${leadTokens} hello world ${trailTokens}`)
    const elapsedMs = performance.now() - startMs
    expect(elapsedMs).toBeLessThan(200)
    expect(preparedDense.kind).toBe('translate')
    expect(preparedDense.maskedCore).toBe('hello world')

    const tooLong = `Hello ${'x'.repeat(MAX_PREPROCESS_LINE_CHARS)} world`
    expect(prepareLineForTranslation(tooLong).kind).toBe('passthrough')

    const collisionInput = 'Literal WTOK0X text with :fw_fire: and https://firewisp.de inside'
    const preparedCollision = prepareLineForTranslation(collisionInput)
    expect(preparedCollision.sentinelPrefix).not.toBe('WTOK')

    const translated = await translatePreservingNostrTokens(collisionInput, async (chunk) => {
      expect(chunk).toContain('Literal WTOK0X text')
      return chunk.replace('Literal', 'Buchstäblich').replace('inside', 'drin')
    })
    expect(translated).toBe(
      'Buchstäblich WTOK0X text with :fw_fire: and https://firewisp.de drin',
    )
  })

  it('W2.7c: Nip46BunkerSigner.signEvent rejects signed events from a mismatched pubkey', async () => {
    const expectedSk = generateSecretKey()
    const expectedPk = getPublicKey(expectedSk)
    const rogueSk = generateSecretKey()

    const fakeBunker = {
      bp: { pubkey: expectedPk, relays: ['wss://relay.nsecbunker.com'], secret: null },
      connect: vi.fn().mockResolvedValue(undefined),
      getPublicKey: vi.fn().mockResolvedValue(expectedPk),
      ping: vi.fn().mockResolvedValue(undefined),
      close: vi.fn().mockResolvedValue(undefined),
      signEvent: vi.fn().mockImplementation(async (tmpl) =>
        finalizeEvent(
          {
            kind: tmpl.kind,
            created_at: tmpl.created_at,
            tags: tmpl.tags,
            content: tmpl.content,
          },
          rogueSk,
        ),
      ),
    }

    vi.spyOn(BunkerSigner, 'fromBunker').mockReturnValue(fakeBunker as unknown as BunkerSigner)

    const { signer } = await Nip46BunkerSigner.connectWithUri(
      `bunker://${expectedPk}?relay=wss://relay.nsecbunker.com`,
    )

    await expect(
      signer.signEvent({
        kind: 1,
        created_at: 1700000000,
        tags: [],
        content: 'test',
      }),
    ).rejects.toThrow(/different public key/i)

    signer.destroy()
  })
})
