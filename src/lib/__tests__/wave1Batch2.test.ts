// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import {
  buildUserNip30EmojiLookup,
  KIND_EMOJI_SET,
  KIND_USER_EMOJI_LIST,
  parseEmojiSetEvent,
  parseUserEmojiListEvent,
} from '../emotes/userEmojiPacks'
import { userPacksToEmoteDefs } from '../emotes/catalog'
import { appendNip30EmojiTags, buildEmojiMapFromText } from '../nostr/customEmotes'
import { mirrorMediaToBlossom } from '../nostr/blossom'
import {
  buildExternalWalletUri,
  EXTERNAL_ZAP_WALLETS,
  getExternalWalletDef,
} from '../nostr/externalWallets'
import {
  filterActiveAudioSpaces,
  isAudioOnlyLiveActivity,
  isAudioSpaceFresh,
  KIND_AUDIO_SPACE,
  parseAudioSpace,
} from '../nostr/nip53'
import { nostrPool } from '../nostr/pool'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'
import type { FireWispSigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

function makeLocalSigner(sk: Uint8Array): FireWispSigner {
  const pubkey = getPublicKey(sk)
  return {
    method: 'local',
    pubkey,
    canSign: true,
    canEncrypt: false,
    nip44Encrypt: async () => '',
    nip44Decrypt: async () => '',
    destroy: () => {},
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
  }
}

afterEach(() => {
  vi.restoreAllMocks()
  useAuthStore.getState().softLogout()
  useNostrStore.getState().resetUserState()
  const settings = useSettingsStore.getState()
  settings.setDefaultEmotePack('standard')
  settings.setEmotePackStandardEnabled(true)
  settings.setEmotePackFireWispEnabled(true)
  settings.setEmotePackUserNip30Enabled(true)
  settings.setExternalZapWallet('default')
  settings.setPreferredZapMethod('auto')
})

describe('Wave 1 Batch 2 — Emote Packs & NIP-30 Option 2A', () => {
  it('parses kind:10030 and kind:30030 while sanitizing URLs and attaching NIP-30 tags with 50-tag cap', () => {
    const pk = 'a'.repeat(64)
    const setAuthor = 'b'.repeat(64)

    const listEv = {
      kind: KIND_USER_EMOJI_LIST,
      pubkey: pk,
      tags: [
        ['emoji', 'btc_coin', 'https://cdn.example.com/btc.webp'],
        ['emoji', 'bad_http', 'http://insecure.example.com/bad.png'],
        ['emoji', 'private_ip', 'https://192.168.1.10/x.png'],
        ['emoji', 'bad space!', 'https://cdn.example.com/no.png'],
        ['a', `30030:${setAuthor}:bitcoin-pack`, 'wss://relay.example.com'],
      ],
    }

    const parsedList = parseUserEmojiListEvent(listEv)
    expect(parsedList.inlineEmojis).toHaveLength(1)
    expect(parsedList.inlineEmojis[0]).toMatchObject({
      shortcode: 'btc_coin',
      url: 'https://cdn.example.com/btc.webp',
    })
    expect(parsedList.setRefs).toEqual([
      { pubkey: setAuthor, dTag: 'bitcoin-pack', relay: 'wss://relay.example.com' },
    ])

    const setEv = {
      kind: KIND_EMOJI_SET,
      pubkey: setAuthor,
      tags: [
        ['d', 'bitcoin-pack'],
        ['title', 'Bitcoin Stickers'],
        ['emoji', 'pleb_cheers', 'https://img.example.com/cheers.gif'],
        ['emoji', 'localhost_bad', 'https://127.0.0.1/x.png'],
      ],
    }

    const pack = parseEmojiSetEvent(setEv)
    expect(pack).not.toBeNull()
    expect(pack?.title).toBe('Bitcoin Stickers')
    expect(pack?.emojis).toHaveLength(1)

    const lookup = buildUserNip30EmojiLookup(pack ? [pack] : [])
    expect(lookup).toEqual({ pleb_cheers: 'https://img.example.com/cheers.gif' })
    expect(userPacksToEmoteDefs(pack ? [pack] : [])).toHaveLength(1)

    const previewMap = buildEmojiMapFromText('gm :fw_gm: :pleb_cheers:', lookup)
    expect(previewMap.get('fw_gm')).toBe('/emotes/webp/gm.webp')
    expect(previewMap.get('pleb_cheers')).toBe('https://img.example.com/cheers.gif')

    const tags: string[][] = []
    appendNip30EmojiTags('gm :fw_gm: :pleb_cheers: :pleb_cheers: :unknown:', tags, lookup)
    expect(tags).toEqual([
      ['emoji', 'fw_gm', 'https://firewisp.de/emotes/webp/gm.webp'],
      ['emoji', 'pleb_cheers', 'https://img.example.com/cheers.gif'],
    ])

    // Enforce maxTags=50 cap cleanly
    const manyLookup: Record<string, string> = {}
    const manyTokens: string[] = []
    for (let i = 0; i < 65; i++) {
      manyLookup[`custom_${i}`] = `https://img.example.com/${i}.webp`
      manyTokens.push(`:custom_${i}:`)
    }
    const cappedTags: string[][] = []
    appendNip30EmojiTags(manyTokens.join(' '), cappedTags, manyLookup, 50)
    expect(cappedTags).toHaveLength(50)
  })

  it('keeps at least one base emote pack enabled in settings store', () => {
    const settings = useSettingsStore.getState()
    settings.setEmotePackStandardEnabled(false)
    expect(useSettingsStore.getState().emotePackStandardEnabled).toBe(false)

    // Attempting to disable Fire Wisp when Standard is already false must be blocked
    settings.setEmotePackFireWispEnabled(false)
    expect(useSettingsStore.getState().emotePackFireWispEnabled).toBe(true)

    settings.setDefaultEmotePack('custom')
    expect(useSettingsStore.getState().defaultEmotePack).toBe('custom')
  })
})

describe('Wave 1 Batch 2 — Delete Own Note (NIP-09 kind: 5)', () => {
  it('enforces author ownership, kind: 5 immunity, purges caches/feeds, and publishes to write relays', async () => {
    const skAlice = generateSecretKey()
    const skBob = generateSecretKey()
    const aliceSigner = makeLocalSigner(skAlice)

    useAuthStore.setState({
      signer: aliceSigner,
      pubkey: aliceSigner.pubkey,
      method: 'local',
    })

    const aliceNote = finalizeEvent(
      { kind: 1, created_at: 1_795_900_000, tags: [], content: 'oops typo' },
      skAlice,
    )
    const bobNote = finalizeEvent(
      { kind: 1, created_at: 1_795_900_001, tags: [], content: 'bobs post' },
      skBob,
    )
    const kind5Note = finalizeEvent(
      { kind: 5, created_at: 1_795_900_002, tags: [['e', aliceNote.id]], content: 'del' },
      skAlice,
    )

    useNostrStore.getState().ingestEvent(aliceNote)
    useNostrStore.setState((s) => ({
      forYouFeedIds: [aliceNote.id, ...s.forYouFeedIds],
      followingFeedIds: [aliceNote.id, ...s.followingFeedIds],
    }))

    const publishSpy = vi
      .spyOn(nostrPool, 'publish')
      .mockResolvedValue([{ relay: 'wss://relay.firewisp.de', ok: true }])

    // Reject non-author and kind:5 deletion
    expect(await useNostrStore.getState().deleteOwnNote(bobNote)).toBe(false)
    expect(await useNostrStore.getState().deleteOwnNote(kind5Note)).toBe(false)
    expect(publishSpy).not.toHaveBeenCalled()

    // Delete Alice's own note
    const deleted = await useNostrStore.getState().deleteOwnNote(aliceNote)
    expect(deleted).toBe(true)
    expect(publishSpy).toHaveBeenCalledTimes(1)
    const publishedDel = publishSpy.mock.calls[0][1] as Event
    expect(publishedDel.kind).toBe(5)
    expect(publishedDel.tags).toEqual(
      expect.arrayContaining([
        ['e', aliceNote.id],
        ['k', '1'],
      ]),
    )
    expect(useNostrStore.getState().events[aliceNote.id]).toBeUndefined()
    expect(useNostrStore.getState().isEventDeleted(aliceNote.id)).toBe(true)
    expect(useNostrStore.getState().forYouFeedIds).not.toContain(aliceNote.id)
    expect(useNostrStore.getState().followingFeedIds).not.toContain(aliceNote.id)
  })
})

describe('Wave 1 Batch 2 — Blossom Cloud Media Mirror (BUD-04)', () => {
  it('rejects unsafe URLs, mirrors via PUT /mirror, and falls back to fetch + upload', async () => {
    const signer = makeLocalSigner(generateSecretKey())
    const server = 'https://blossom.firewisp.de'

    await expect(
      mirrorMediaToBlossom('http://example.com/pic.png', signer, [server]),
    ).rejects.toThrow(/unsafe/i)
    await expect(
      mirrorMediaToBlossom('https://127.0.0.1/pic.png', signer, [server]),
    ).rejects.toThrow(/unsafe/i)

    const validSha = 'c'.repeat(64)
    const mirrorFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${server}/mirror`)
      expect(init?.method).toBe('PUT')
      expect((init?.headers as Record<string, string>)?.Authorization).toMatch(/^Nostr /)
      return new Response(
        JSON.stringify({
          url: `${server}/${validSha}.webp`,
          sha256: validSha,
          size: 4096,
          type: 'image/webp',
        }),
        { status: 200 },
      )
    }) as unknown as typeof fetch

    const directRes = await mirrorMediaToBlossom(
      'https://cdn.example.com/photo.webp',
      signer,
      [server],
      { sha256: validSha, fetchImpl: mirrorFetch },
    )
    expect(directRes).toMatchObject({
      url: `${server}/${validSha}.webp`,
      sha256: validSha,
      server,
    })

    // Fallback path: /mirror returns 404 -> fetches public source -> PUT /upload with matching SHA-256
    const bytes = new Uint8Array([10, 20, 30, 40])
    const fallbackFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/mirror')) {
        return new Response('Unsupported', { status: 404 })
      }
      if (url === 'https://cdn.example.com/fallback.bin') {
        return new Response(bytes, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        })
      }
      if (url.endsWith('/upload') && init?.method === 'PUT') {
        return new Response(
          JSON.stringify({
            url: `${server}/uploaded.bin`,
            size: bytes.byteLength,
            type: 'application/octet-stream',
          }),
          { status: 200 },
        )
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const fallbackRes = await mirrorMediaToBlossom(
      'https://cdn.example.com/fallback.bin',
      signer,
      [server],
      { fetchImpl: fallbackFetch },
    )
    expect(fallbackRes.url).toBe(`${server}/uploaded.bin`)
    expect(fallbackRes.size).toBe(bytes.byteLength)
  })
})

describe('Wave 1 Batch 2 — Audio Spaces Pill (kind: 30312 + audio 30311)', () => {
  it('parses kind: 30312 Audio Spaces, enforces HTTPS service URLs, freshness, and mute filters', () => {
    const hostA = '1'.repeat(64)
    const hostB = '2'.repeat(64)
    const nowSec = 1_796_000_000

    const openSpace = parseAudioSpace({
      id: '3'.repeat(64),
      kind: KIND_AUDIO_SPACE,
      pubkey: hostA,
      created_at: nowSec - 300,
      tags: [
        ['d', 'btc-room-1'],
        ['room', 'Bitcoin Dev Space'],
        ['status', 'open'],
        ['service', 'https://cornychat.com/btc-room-1'],
        ['current_participants', '24'],
        ['p', hostA, '', 'host'],
      ],
    })
    expect(openSpace).not.toBeNull()
    expect(openSpace?.title).toBe('Bitcoin Dev Space')
    expect(isAudioSpaceFresh(openSpace!, nowSec)).toBe(true)

    const badServiceSpace = parseAudioSpace({
      id: '4'.repeat(64),
      kind: KIND_AUDIO_SPACE,
      pubkey: hostB,
      created_at: nowSec - 100,
      tags: [
        ['d', 'bad-room'],
        ['room', 'Private Host'],
        ['status', 'open'],
        ['service', 'http://192.168.1.5/room'],
      ],
    })
    expect(badServiceSpace?.serviceUrl).toBeUndefined()
    expect(isAudioSpaceFresh(badServiceSpace!, nowSec)).toBe(false)

    const mutedResult = filterActiveAudioSpaces(
      { [openSpace!.aTag]: openSpace! },
      [hostA],
      nowSec,
    )
    expect(mutedResult).toHaveLength(0)

    const activeResult = filterActiveAudioSpaces(
      { [openSpace!.aTag]: openSpace! },
      [],
      nowSec,
    )
    expect(activeResult).toHaveLength(1)

    expect(
      isAudioOnlyLiveActivity({
        streamingUrl: 'https://radio.example.com/live.opus',
        hashtags: [],
      }),
    ).toBe(true)
    expect(
      isAudioOnlyLiveActivity({
        streamingUrl: 'https://video.example.com/stream.m3u8',
        hashtags: ['video'],
      }),
    ).toBe(false)
  })
})

describe('Wave 1 Batch 2 — External Lightning Wallet Selection for Zaps', () => {
  it('builds allowlisted wallet deep-links fail-closed and persists zap preferences', () => {
    // Batch F (lb10.external-invoice-regex-not-decoder): builder now validates with the real
    // BOLT-11 decoder, so the fixture must be a checksum-valid invoice.
    const sampleInvoice = encodeBolt11ForTests({ amountMsats: 21_000 })
    expect(EXTERNAL_ZAP_WALLETS.length).toBeGreaterThanOrEqual(8)
    expect(getExternalWalletDef('zeus').name).toBe('Zeus')
    expect(buildExternalWalletUri('default', sampleInvoice)).toBe(`lightning:${sampleInvoice}`)
    expect(buildExternalWalletUri('zeus', `lightning:${sampleInvoice}`)).toBe(
      `zeusln:lightning:${sampleInvoice}`,
    )
    expect(buildExternalWalletUri('phoenix', sampleInvoice)).toBe(
      `phoenix:lightning:${sampleInvoice}`,
    )

    // Reject javascript: / invalid non-BOLT11 payloads
    expect(buildExternalWalletUri('zeus', 'javascript:alert(1)')).toBeNull()
    expect(buildExternalWalletUri('zeus', 'lnbc210n1bad invoice spaces')).toBeNull()

    const settings = useSettingsStore.getState()
    settings.setExternalZapWallet('phoenix')
    settings.setPreferredZapMethod('external')
    expect(useSettingsStore.getState().externalZapWallet).toBe('phoenix')
    expect(useSettingsStore.getState().preferredZapMethod).toBe('external')
  })
})
