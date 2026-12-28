import { describe, expect, it, vi } from 'vitest'
import { bytesToHex, hexToBytes } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import { generateSecretKey, finalizeEvent, getPublicKey } from 'nostr-tools/pure'
import { encodeBolt11ForTests } from './helpers/bolt11TestEncoder'
import * as nip19 from 'nostr-tools/nip19'
import * as nip44 from 'nostr-tools/nip44'
import { decryptNcryptsec, encryptNcryptsec, inspectNcryptsecLogN } from '../crypto/nip49'
import {
  derivePrivkeyFromMnemonic,
  normalizeMnemonic,
  validateBip39Mnemonic,
} from '../crypto/nip06'
import { countLeadingZeroBits, minePowSync, verifyEventPow } from '../crypto/nip13'
import { LocalKeySigner } from '../nostr/signer'
import {
  blobItemToUploadResult,
  buildBlossomAuthHeader,
  buildCandidateServers,
  buildImetaTag,
  classifyBlossomBlobKind,
  filterAndSortBlossomBlobs,
  formatBlossomBlobLabel,
  listBlossomBlobs,
  listBlossomBlobsPage,
  parseListBlobsJson,
  uploadToBlossom,
  type BlossomBlobItem,
} from '../nostr/blossom'
import { createGiftWrappedDm, unwrapGiftWrap, KIND_DM_RUMOR, KIND_GIFT_WRAP, KIND_SEAL } from '../nostr/nip17'
import {
  isPublicHostname,
  sanitizeBlossomUrl,
  sanitizeHttpUrl,
  sanitizePublicHttpsUrl,
  sanitizePublicRelayUrl,
  sanitizeRelayUrl,
} from '../sanitize'
import { extractEventHashtags, extractImetaMap, parseNoteContent } from '../nostr/content'
import { parseMusicPlaylistEvent, parseMusicTrackEvent } from '../nostr/nostrMusic'
import {
  CUSTOM_REACTION_EMOTES,
  extractNip30EmojiUrl,
  getBuiltinEmoteByKey,
  resolveReactionEmoteSrc,
} from '../nostr/customEmotes'
import { parseBolt11AmountSats, parseNwcUri, requestZapInvoice, resolveLud16ToUrl } from '../nostr/nip57'
import { evaluateNoteSpam, isTopLevelNote } from '../nostr/spamFilter'
import {
  buildLiveATag,
  buildShareStreamNotePayload,
  decodeLiveNaddr,
  encodeLiveNaddr,
  getChatActivityRef,
  isLiveStreamFresh,
  isPlayableStreamUrl,
  parseLiveActivity,
  rankTopZappers,
  shouldAcceptLiveActivityUpdate,
  sortLiveStreams,
} from '../nostr/nip53'
import {
  extractYouTubeRefsFromText,
  extractYouTubeVideo,
  getYouTubeThumbnailForMode,
} from '../nostr/youtube'
import {
  buildBud03BlossomListTags,
  buildNip65RelayListTags,
  extractMuteCandidates,
} from '../nostr/lists'
import { mergeTrendingNotes } from '../nostr/trending'
import { computeLiveZapsStats, parseLiveZapReceipt } from '../nostr/zapsFeed'
import { selectDataSaverMaxLevel, selectLowestBitrateLevel } from '../mediaAudio'
import { parseSharedQueryParams } from '../shareTarget'
import { useLiveStore } from '../store/useLiveStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

describe('NIP-49 ncryptsec encryption & DoS guards', () => {
  // Official NIP-49 spec test vector
  const OFFICIAL_NCRYPTSEC =
    'ncryptsec1qgg9947rlpvqu76pj5ecreduf9jxhselq2nae2kghhvd5g7dgjtcxfqtd67p9m0w57lspw8gsq6yphnm8623nsl8xn9j4jdzz84zm3frztj3z7s35vpzmqf6ksu8r89qk5z2zxfmu5gv8th8wclt0h4p'
  const OFFICIAL_PASS = 'nostr'
  const OFFICIAL_PRIV_HEX = '3501454135014541350145413501453fefb02227e449e57cf4d3a3ce05378683'

  it('decrypts the official NIP-49 test vector', () => {
    expect(inspectNcryptsecLogN(OFFICIAL_NCRYPTSEC)).toBe(16)
    const priv = decryptNcryptsec(OFFICIAL_NCRYPTSEC, OFFICIAL_PASS)
    expect(bytesToHex(priv)).toBe(OFFICIAL_PRIV_HEX)
  })

  it('round-trips encrypt and decrypt with bounded log_n', () => {
    const sk = generateSecretKey()
    const enc = encryptNcryptsec(sk, 'ember-secret', 12)
    expect(enc.startsWith('ncryptsec1')).toBe(true)
    const dec = decryptNcryptsec(enc, 'ember-secret')
    expect(bytesToHex(dec)).toBe(bytesToHex(sk))
  })

  it('rejects out-of-bounds log_n to prevent DoS', () => {
    const sk = generateSecretKey()
    expect(() => encryptNcryptsec(sk, 'pass1234', 22)).toThrow(/log_n/)
    expect(() => encryptNcryptsec(sk, 'pass1234', 8)).toThrow(/log_n/)
  })
})

describe('NIP-06 BIP-39 mnemonic derivation', () => {
  // Official NIP-06 12-word & 24-word test vectors
  const VECTOR_12 =
    'leader monkey parrot ring guide accident before fence cannon height naive bean'
  const VECTOR_12_PRIV = '7f7ff03d123792d6ac594bfa67bf6d0c0ab55b6b1fdb6249303fe861f1ccba9a'

  const VECTOR_24 =
    'what bleak badge arrange retreat wolf trade produce cricket blur garlic valid proud rude strong choose busy staff weather area salt hollow arm fade'
  const VECTOR_24_PRIV = 'c15d739894c81a2fcfd3a2df85a0d2c0dbc47a280d092799f144d73d7ae78add'

  it('derives the official 12-word NIP-06 vector', () => {
    expect(bytesToHex(derivePrivkeyFromMnemonic(VECTOR_12))).toBe(VECTOR_12_PRIV)
  })

  it('derives the official 24-word NIP-06 vector', () => {
    expect(bytesToHex(derivePrivkeyFromMnemonic(VECTOR_24))).toBe(VECTOR_24_PRIV)
  })

  it('normalizes NBSP, ideographic spaces, newlines, and uppercase', () => {
    const messy = `  LEADER\u00A0monkey\u3000parrot\nring\tguide accident before fence cannon height naive bean  `
    expect(normalizeMnemonic(messy)).toBe(VECTOR_12)
    expect(bytesToHex(derivePrivkeyFromMnemonic(messy))).toBe(VECTOR_12_PRIV)
  })

  it('fails closed on bad checksum or wrong word count', () => {
    expect(validateBip39Mnemonic('leader monkey parrot')).toBe(false)
    expect(() =>
      derivePrivkeyFromMnemonic(
        'leader monkey parrot ring guide accident before fence cannon height naive leader',
      ),
    ).toThrow(/Invalid/)
  })
})

describe('NIP-13 Proof-of-Work mining & verification', () => {
  it('counts leading zero bits accurately', () => {
    expect(countLeadingZeroBits('000f' + 'a'.repeat(60))).toBe(12)
    expect(countLeadingZeroBits('00008' + 'f'.repeat(59))).toBe(16)
    expect(countLeadingZeroBits('00001' + 'f'.repeat(59))).toBe(19)
    expect(countLeadingZeroBits('8' + '0'.repeat(63))).toBe(0)
  })

  it('mines and verifies a 12-bit PoW event accepted by firewisp.relay.rtard.de', () => {
    const sk = generateSecretKey()
    const pk = getPublicKey(sk)
    const mined = minePowSync(
      {
        kind: 1,
        pubkey: pk,
        created_at: 1700000000,
        tags: [],
        content: 'Fire Wisp PoW test',
      },
      12,
    )
    expect(mined.difficulty).toBeGreaterThanOrEqual(12)
    expect(verifyEventPow(mined.id, mined.event.tags)).toBeGreaterThanOrEqual(12)
    expect(mined.event.tags.some((t) => t[0] === 'nonce' && t[2] === '12')).toBe(true)
  })
})

describe('Blossom BUD-02/05/11 auth, fallback, and fail-closed SHA-256 verification', () => {
  it('defaults to free public Blossom servers (blossom.nostr.build -> blossom.primal.net)', () => {
    expect(buildCandidateServers([])).toEqual([
      'https://blossom.nostr.build',
      'https://blossom.primal.net',
    ])
  })

  it('builds distinct t=media and t=upload BUD-11 auth headers', async () => {
    const signer = new LocalKeySigner(generateSecretKey())
    const mediaAuth = await buildBlossomAuthHeader(signer, 'media', 'a'.repeat(64))
    const uploadAuth = await buildBlossomAuthHeader(signer, 'upload', 'a'.repeat(64))
    const mediaEv = JSON.parse(atob(mediaAuth.replace('Nostr ', '')))
    const uploadEv = JSON.parse(atob(uploadAuth.replace('Nostr ', '')))
    expect(mediaEv.kind).toBe(24242)
    expect(mediaEv.tags.find((t: string[]) => t[0] === 't')?.[1]).toBe('media')
    expect(uploadEv.tags.find((t: string[]) => t[0] === 't')?.[1]).toBe('upload')
  })

  it('rejects mismatched SHA-256 descriptor on raw /upload and falls back to next server', async () => {
    const signer = new LocalKeySigner(generateSecretKey())
    const payload = new Blob(['fire-wisp-bytes'], { type: 'application/octet-stream' })
    const calls: string[] = []

    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input)
      calls.push(url)
      if (url.startsWith('https://blossom.nostr.build')) {
        // Malicious/corrupted sha256 mismatch
        return new Response(
          JSON.stringify({
            url: 'https://blossom.nostr.build/bad.bin',
            sha256: '0'.repeat(64),
            size: payload.size,
            type: 'application/octet-stream',
          }),
          { status: 200 },
        )
      }
      return new Response(
        JSON.stringify({
          url: 'https://blossom.primal.net/good.bin',
          size: payload.size,
          type: 'application/octet-stream',
        }),
        { status: 200 },
      )
    }

    const res = await uploadToBlossom(payload, 'application/octet-stream', signer, [], fakeFetch)
    expect(calls).toEqual([
      'https://blossom.nostr.build/upload',
      'https://blossom.primal.net/upload',
    ])
    expect(res.url).toBe('https://blossom.primal.net/good.bin')

    const imeta = buildImetaTag(res, 'Alt description')
    expect(imeta).toContain('alt Alt description')
    expect(imeta).toContain(`url ${res.url}`)
  })

  it('builds t=list BUD-11 header without empty x tag and parses/dedupes BUD-02 list responses safely', async () => {
    const signer = new LocalKeySigner(generateSecretKey())
    try {
      const listAuth = await buildBlossomAuthHeader(signer, 'list')
      const listEv = JSON.parse(atob(listAuth.replace('Nostr ', '')))
      expect(listEv.kind).toBe(24242)
      expect(listEv.tags.find((t: string[]) => t[0] === 't')?.[1]).toBe('list')
      expect(listEv.tags.find((t: string[]) => t[0] === 'x')).toBeUndefined()

      const shaA = 'a'.repeat(64)
      const shaB = 'b'.repeat(64)
      const parsed = parseListBlobsJson(
        JSON.stringify([
          { url: `https://blossom.example/${shaA}.jpg`, sha256: shaA, type: 'IMAGE/JPEG', size: 100, uploaded: 10 },
          { url: `https://blossom.example/${shaA}.jpg`, sha256: shaA, type: 'image/jpeg', size: 100, uploaded: 9 },
          { sha256: shaB, type: 'video/mp4', size: 2048, uploaded: 20 },
          { url: 'http://insecure.example/x.png', sha256: 'c'.repeat(64), uploaded: 50 },
          { url: 'https://127.0.0.1/local.png', sha256: 'd'.repeat(64), uploaded: 50 },
        ]),
        'https://blossom.example',
      )
      expect(parsed.map((b) => b.url)).toEqual([
        `https://blossom.example/${shaB}`,
        `https://blossom.example/${shaA}.jpg`,
      ])
      expect(parsed[1].mimeType).toBe('image/jpeg')

      const converted = blobItemToUploadResult(parsed[0])
      expect(buildImetaTag(converted)).toEqual([
        'imeta',
        `url https://blossom.example/${shaB}`,
        'm video/mp4',
        `x ${shaB}`,
        'size 2048',
      ])

      const fetchCalls: Array<{ url: string; credentials?: RequestCredentials; referrerPolicy?: ReferrerPolicy; auth?: string }> = []
      const fakeFetch: typeof fetch = async (input, init) => {
        const headers = init?.headers as Record<string, string> | undefined
        fetchCalls.push({
          url: String(input),
          credentials: init?.credentials,
          referrerPolicy: init?.referrerPolicy,
          auth: headers?.Authorization,
        })
        return new Response(
          JSON.stringify([{ url: `https://blossom.band/${shaA}.webp`, sha256: shaA, type: 'image/webp', size: 42, uploaded: 99 }]),
          { status: 200 },
        )
      }

      const listed = await listBlossomBlobs('https://nostr.build', signer.pubkey, signer, fakeFetch)
      expect(listed).toHaveLength(1)
      expect(fetchCalls[0].url).toBe(`https://blossom.band/list/${signer.pubkey}`)
      expect(fetchCalls[0].credentials).toBe('omit')
      expect(fetchCalls[0].referrerPolicy).toBe('no-referrer')
      expect(fetchCalls[0].auth?.startsWith('Nostr ')).toBe(true)

      await expect(listBlossomBlobs('https://192.168.1.50', signer.pubkey, signer, fakeFetch)).rejects.toThrow()
      await expect(listBlossomBlobs('https://blossom.primal.net', 'not-hex', signer, fakeFetch)).rejects.toThrow()
    } finally {
      signer.destroy()
    }
  })

  it('filters, sorts, labels, and paginates Blossom Cloud blobs with cursor/limit/until', async () => {
    const shaImg = '96d0525e' + '0'.repeat(52) + '6a6f'
    const shaVid = 'fc0c834b' + '1'.repeat(52) + '307d'
    const shaAud = 'a80d6213' + '2'.repeat(52) + 'bd5d'
    const shaOther = 'e47bbd17' + '3'.repeat(52) + 'b663'

    const sample: BlossomBlobItem[] = [
      { url: `https://blossom.example/${shaImg}.webp`, sha256: shaImg, mimeType: 'image/webp', size: 13_000, uploaded: 100, server: 'https://blossom.example' },
      { url: `https://blossom.example/${shaVid}.mp4`, sha256: shaVid, mimeType: '', size: 6_000_000, uploaded: 300, server: 'https://blossom.example' },
      { url: `https://blossom.example/${shaAud}.mp3`, sha256: shaAud, mimeType: 'audio/mpeg', size: 500_000, uploaded: 200, server: 'https://blossom.example' },
      { url: `https://blossom.example/${shaOther}.pdf`, sha256: shaOther, mimeType: 'application/pdf', size: 42_000, uploaded: 50, server: 'https://blossom.example' },
    ]

    expect(classifyBlossomBlobKind(sample[0])).toBe('image')
    expect(classifyBlossomBlobKind(sample[1])).toBe('video') // inferred from .mp4 when mimeType empty
    expect(classifyBlossomBlobKind(sample[2])).toBe('audio')
    expect(classifyBlossomBlobKind(sample[3])).toBe('other')
    expect(formatBlossomBlobLabel(sample[0])).toBe('96d0525e…6a6f.webp')

    expect(filterAndSortBlossomBlobs(sample, { sort: 'newest' }).map((b) => b.sha256)).toEqual([
      shaVid,
      shaAud,
      shaImg,
      shaOther,
    ])
    expect(filterAndSortBlossomBlobs(sample, { sort: 'oldest' }).map((b) => b.sha256)).toEqual([
      shaOther,
      shaImg,
      shaAud,
      shaVid,
    ])
    expect(filterAndSortBlossomBlobs(sample, { sort: 'largest' }).map((b) => b.sha256)).toEqual([
      shaVid,
      shaAud,
      shaOther,
      shaImg,
    ])
    expect(filterAndSortBlossomBlobs(sample, { filter: 'video' }).map((b) => b.sha256)).toEqual([shaVid])
    expect(filterAndSortBlossomBlobs(sample, { query: 'a80d6213' }).map((b) => b.sha256)).toEqual([shaAud])

    const seenUrls: string[] = []
    const fakePagedFetch: typeof fetch = async (input) => {
      seenUrls.push(String(input))
      return new Response(
        JSON.stringify([
          { url: sample[1].url, sha256: shaVid, type: 'video/mp4', size: 6_000_000, uploaded: 300 },
          { url: sample[0].url, sha256: shaImg, type: 'image/webp', size: 13_000, uploaded: 100 },
        ]),
        { status: 200 },
      )
    }

    const page = await listBlossomBlobsPage('https://blossom.example', 'a'.repeat(64), {
      authHeader: 'Nostr cached',
      limit: 24,
      cursor: shaOther,
      until: 99,
      fetchImpl: fakePagedFetch,
    })
    expect(seenUrls[0]).toBe(
      `https://blossom.example/list/${'a'.repeat(64)}?limit=24&cursor=${shaOther}&until=99`,
    )
    expect(page.rawCount).toBe(2)
    expect(page.nextCursor).toBe(shaImg)
    expect(page.nextUntil).toBe(100)
    expect(page.authHeaderUsed).toBe('Nostr cached')
  })
})

describe('NIP-17 encrypted DMs with strict seal author authentication (#675)', () => {
  it('round-trips a genuine gift-wrapped DM and verifies seal', async () => {
    const alice = new LocalKeySigner(generateSecretKey())
    const bob = new LocalKeySigner(generateSecretKey())
    const { recipientWrap } = await createGiftWrappedDm(alice, bob.pubkey, 'Hello from Fire Wisp')
    const unwrapped = await unwrapGiftWrap(recipientWrap, bob)
    expect(unwrapped).not.toBeNull()
    expect(unwrapped?.senderPubkey).toBe(alice.pubkey)
    expect(unwrapped?.content).toBe('Hello from Fire Wisp')
    expect(unwrapped?.sealVerified).toBe(true)
  })

  it('FAILS CLOSED when rumor.pubkey is spoofed and does not match seal.pubkey', async () => {
    const attackerSk = generateSecretKey()
    const victim = new LocalKeySigner(generateSecretKey())
    const impersonatedPubkey = getPublicKey(generateSecretKey())

    // Attacker crafts a rumor claiming to be `impersonatedPubkey`, wrapped in attacker's own seal.
    const spoofedRumor = {
      kind: KIND_DM_RUMOR,
      pubkey: impersonatedPubkey,
      created_at: Math.floor(Date.now() / 1000),
      tags: [['p', victim.pubkey]],
      content: 'Spoofed message pretending to be admin',
    }
    const sealConv = nip44.v2.utils.getConversationKey(attackerSk, victim.pubkey)
    const seal = finalizeEvent(
      {
        kind: KIND_SEAL,
        created_at: Math.floor(Date.now() / 1000),
        tags: [],
        content: nip44.v2.encrypt(JSON.stringify(spoofedRumor), sealConv),
      },
      attackerSk,
    )
    const ephSk = generateSecretKey()
    const wrapConv = nip44.v2.utils.getConversationKey(ephSk, victim.pubkey)
    const wrap = finalizeEvent(
      {
        kind: KIND_GIFT_WRAP,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['p', victim.pubkey]],
        content: nip44.v2.encrypt(JSON.stringify(seal), wrapConv),
      },
      ephSk,
    )

    const result = await unwrapGiftWrap(wrap, victim)
    expect(result).toBeNull()
  })
})

describe('Sanitization, SSRF guards, NIP-92 imeta, and NWC/LNURL parsing', () => {
  it('blocks javascript:, data:, and unsafe URLs', () => {
    expect(sanitizeHttpUrl('javascript:alert(1)')).toBeNull()
    expect(sanitizeHttpUrl('data:text/html,<script>alert(1)</script>')).toBeNull()
    expect(sanitizeHttpUrl('https://firewisp.rtard.de/hello')).toBe(
      'https://firewisp.rtard.de/hello',
    )
    expect(sanitizeRelayUrl('ws://evil.com')).toBeNull()
    expect(sanitizeRelayUrl('wss://firewisp.relay.rtard.de/')).toBe(
      'wss://firewisp.relay.rtard.de',
    )
    expect(sanitizeBlossomUrl('http://insecure.example')).toBeNull()
    expect(sanitizeBlossomUrl('https://firewisp.blossom.rtard.de/')).toBe(
      'https://firewisp.blossom.rtard.de',
    )
  })

  it('blocks private/loopback hostnames for SSRF protection', () => {
    expect(isPublicHostname('localhost')).toBe(false)
    expect(isPublicHostname('127.0.0.1')).toBe(false)
    expect(isPublicHostname('192.168.1.5')).toBe(false)
    expect(isPublicHostname('10.0.0.1')).toBe(false)
    expect(isPublicHostname('172.16.0.2')).toBe(false)
    expect(sanitizePublicHttpsUrl('https://127.0.0.1/.well-known/lnurlp/a')).toBeNull()
    expect(resolveLud16ToUrl('alice@localhost')).toBeNull()
    expect(resolveLud16ToUrl('alice@getalby.com')).toBe(
      'https://getalby.com/.well-known/lnurlp/alice',
    )
  })

  it('parses NIP-92 imeta alt text and hashtags cleanly', () => {
    const ev = {
      content: 'Look at this flame https://firewisp.blossom.rtard.de/pic.webp #FireWisp',
      tags: [
        ['t', 'nostr'],
        [
          'imeta',
          'url https://firewisp.blossom.rtard.de/pic.webp',
          'm image/webp',
          'alt Impasto flame logo',
        ],
      ],
    }
    const imeta = extractImetaMap(ev.tags)
    expect(imeta.get('https://firewisp.blossom.rtard.de/pic.webp')?.alt).toBe(
      'Impasto flame logo',
    )
    const parsed = parseNoteContent(ev)
    expect(parsed.media).toHaveLength(1)
    expect(parsed.media[0].alt).toBe('Impasto flame logo')
    expect(extractEventHashtags(ev).sort()).toEqual(['firewisp', 'nostr'])
  })

  it('validates NWC URIs strictly', () => {
    const pk = 'a'.repeat(64)
    const sec = 'b'.repeat(64)
    const ok = parseNwcUri(`nostr+walletconnect://${pk}?relay=wss://relay.getalby.com/v1&secret=${sec}`)
    expect(ok).toEqual({
      walletPubkey: pk,
      relay: 'wss://relay.getalby.com/v1',
      relays: ['wss://relay.getalby.com/v1'],
      secretHex: sec,
    })
    expect(parseNwcUri('nostr+walletconnect://bad?relay=ws://evil.com&secret=123')).toBeNull()
  })

  it('defensively copies and wipes LocalKeySigner secret key on destroy', () => {
    const raw = hexToBytes('11'.repeat(32))
    const signer = new LocalKeySigner(raw)
    raw.fill(0) // caller wiping its buffer must not break signer
    expect(bytesToHex(signer.exportSecretKey())).toBe('11'.repeat(32))
    signer.destroy()
    expect(() => signer.exportSecretKey()).toThrow(/wiped/)
  })

  it('refuses cleartext http:// and private/LAN IP inline media embedding', () => {
    const parsed = parseNoteContent({
      content:
        'Cleartext http://insecure.example/photo.png LAN https://192.168.1.1/cam.png Loopback https://127.0.0.1/a.png IPv6 https://[fd00::1]/b.png',
      tags: [['imeta', 'url https://10.0.0.5/secret.jpg', 'm image/jpeg']],
    })
    expect(parsed.media).toHaveLength(0)
    expect(parsed.segments.some((s) => s.type === 'link')).toBe(true)
  })

  it('blocks IPv6 ULA/link-local/mapped-IPv4, CGNAT, and private Blossom URLs', () => {
    expect(isPublicHostname('[fd00::1]')).toBe(false)
    expect(isPublicHostname('[fe80::1]')).toBe(false)
    expect(isPublicHostname('[::ffff:127.0.0.1]')).toBe(false)
    expect(isPublicHostname('100.64.0.1')).toBe(false)
    expect(isPublicHostname('100.127.255.254')).toBe(false)
    expect(isPublicHostname('100.128.0.1')).toBe(true)
    expect(sanitizeBlossomUrl('https://localhost:3000')).toBeNull()
    expect(sanitizeBlossomUrl('https://192.168.1.50')).toBeNull()
    expect(sanitizeBlossomUrl('https://blossom.primal.net/')).toBe('https://blossom.primal.net')
  })

  it('rejects weak (< 8 char) passphrases for NIP-49 encryption and non-mainnet BOLT-11 invoices', () => {
    const sk = hexToBytes('22'.repeat(32))
    expect(() => encryptNcryptsec(sk, '1234', 12)).toThrow(/at least 8 characters/)
    expect(parseBolt11AmountSats('lntb210n1p0testnetinvoice')).toBeNull()
    expect(parseBolt11AmountSats('lnbcrt210n1p0regtestinvoice')).toBeNull()
  })

  it('verifies BOLT-11 invoice amount pre-pay and rejects tampered LNURL invoices', async () => {
    expect(parseBolt11AmountSats(encodeBolt11ForTests({ amountMsats: 21_000 }))).toBe(21)
    expect(parseBolt11AmountSats(encodeBolt11ForTests({ amountMsats: 100_000_000 }))).toBe(100_000)
    expect(parseBolt11AmountSats(encodeBolt11ForTests())).toBeNull()

    const evilFetch: typeof fetch = async (input) => {
      const u = String(input)
      if (u.includes('.well-known/lnurlp')) {
        return new Response(
          JSON.stringify({
            callback: 'https://evil.example/cb',
            minSendable: 1000,
            maxSendable: 1_000_000_000,
          }),
          { status: 200 },
        )
      }
      // User requested 21 sats, evil server returns 100,000 sats invoice!
      return new Response(
        JSON.stringify({ pr: encodeBolt11ForTests({ amountMsats: 100_000_000 }) }),
        { status: 200 },
      )
    }

    await expect(
      requestZapInvoice({
        lud16: 'alice@evil.example',
        amountSats: 21,
        recipientPubkey: 'a'.repeat(64),
        relays: ['wss://firewisp.relay.rtard.de'],
        fetchImpl: evilFetch,
      }),
    ).rejects.toThrow(/Invoice amount mismatch/)
  })
})

describe('Explore anti-spam filter (matching Android NSpam heuristics)', () => {
  it('blocks invisible-char spam, hashtag stuffing, mention floods, scam links, and cross-account duplicates', () => {
    const base = { id: 'f'.repeat(64), pubkey: '1'.repeat(64), kind: 1, tags: [] as string[][] }

    expect(
      evaluateNoteSpam({ ...base, content: 'Hello\u200B\u200C\u200D\u200B\uFEFF spam' }).isSpam,
    ).toBe(true)

    expect(
      evaluateNoteSpam({
        ...base,
        content: 'Claim your free btc airdrop now https://t.me/scam',
      }).isSpam,
    ).toBe(true)

    expect(
      evaluateNoteSpam({
        ...base,
        content: 'Buy now #a #b #c #d #e #f #g #h #i #j',
      }).isSpam,
    ).toBe(true)

    expect(
      evaluateNoteSpam({
        ...base,
        content: 'Hey everyone!',
        tags: Array.from({ length: 13 }, (_, i) => ['p', `${i}`.padStart(64, 'a')]),
      }).isSpam,
    ).toBe(true)

    // Cross-account copy-paste duplicate flood
    const seen = new Map<string, Set<string>>()
    const floodText = 'This is an identical automated bot message repeated across accounts'
    expect(evaluateNoteSpam({ ...base, pubkey: 'a'.repeat(64), content: floodText }, { seenContentAuthors: seen }).isSpam).toBe(false)
    expect(evaluateNoteSpam({ ...base, pubkey: 'b'.repeat(64), content: floodText }, { seenContentAuthors: seen }).isSpam).toBe(true)

    // Machine/telemetry kind-1 junk observed live on public relays
    expect(evaluateNoteSpam({ ...base, content: 'cc1f6b6d54f03126208a7e97b0964d16cee43c51e2042ad6', tags: [['t', 'relay-selftest']] }).isSpam).toBe(true)
    expect(evaluateNoteSpam({ ...base, content: 'sp_4c43bd1d.bce451f9fe531d8c71c28c1f.12.ZU3WOSMGVWZZKB3QFNIKFZIPQNFE3TF.drift.gits.net', tags: [['t', 'sp_4c43bd1d']] }).isSpam).toBe(true)
    expect(evaluateNoteSpam({ ...base, content: '{"anchored_at":"2026-11-24T11:30:11.301Z"}', tags: [['t', 'zambo-receipt']] }).isSpam).toBe(true)
    expect(evaluateNoteSpam({ ...base, content: 'yWMRZStZcloNBXOYf4M9xuWRhVwfSPSM2i3PaidZA7OFjFKO7hEPFv6Ei2yd+2O13PQ1FYaVNvkD2', tags: [['t', 'xvd-stat']] }).isSpam).toBe(true)
    expect(evaluateNoteSpam({ ...base, content: '✄------------ 20:30 ------------✄', tags: [] }).isSpam).toBe(true)

    // Real reported homoglyph ETH giveaway scam (note1lyu3cjpld6aet7utp38ngjsyw4ql9952c2hhvemhkkaxxkelyc8swl7tnu)
    const realScamVerdict = evaluateNoteSpam({
      id: 'f9391c483f6ebb95fb8b0c4f344a047541f2968ac2af766777b5ba635b3f260f',
      pubkey: '620f89010421b149a6dfb2c92955dbffbfa6ecefb1ed3aad98740fbc1a85b0c0',
      kind: 1,
      content: '⚡️ 1 EᎢH givᎬaway livΕ: https://one.evmverse.cc/?ref=0oolbj\n⚡️ ᎻurrΥ up!',
      tags: [
        ['t', 'crypto'],
        ['t', 'ethereum'],
        ['t', 'airdrop'],
        ['t', 'nostr'],
        ['t', 'bitcoin'],
      ],
    })
    expect(realScamVerdict.isSpam).toBe(true)
    expect(realScamVerdict.reasons).toContain('mixed-script homoglyph obfuscation')

    // Author burst cap
    const counts = new Map<string, number>()
    expect(evaluateNoteSpam({ ...base, content: 'First post from bot' }, { authorCounts: counts, maxPerAuthor: 2 }).isSpam).toBe(false)
    expect(evaluateNoteSpam({ ...base, content: 'Second post from bot' }, { authorCounts: counts, maxPerAuthor: 2 }).isSpam).toBe(false)
    expect(evaluateNoteSpam({ ...base, content: 'Third burst post from bot' }, { authorCounts: counts, maxPerAuthor: 2 }).isSpam).toBe(true)
  })

  it('never filters normal notes, followed users, or top-level checks', () => {
    const normal = {
      id: '0000' + 'a'.repeat(60),
      pubkey: '2'.repeat(64),
      kind: 1,
      content: 'Good morning Nostr! Testing Fire Wisp today.',
      tags: [['nonce', '42', '16']],
    }
    expect(evaluateNoteSpam(normal).isSpam).toBe(false)
    expect(isTopLevelNote(normal)).toBe(true)
    expect(
      isTopLevelNote({ tags: [['e', '1'.repeat(64), '', 'reply']] }),
    ).toBe(false)
    // NIP-10 "mention" e-tag is a quote post, NOT a reply
    expect(
      isTopLevelNote({ tags: [['e', '1'.repeat(64), '', 'mention']] }),
    ).toBe(true)

    // Followed accounts are always exempt
    expect(
      evaluateNoteSpam(
        { id: 'f'.repeat(64), pubkey: '9'.repeat(64), kind: 1, content: 'free btc', tags: [] },
        { follows: new Set(['9'.repeat(64)]) },
      ).isSpam,
    ).toBe(false)
  })
})

describe('NIP-53 live streaming parser & security guards', () => {
  it('parses valid kind-30311 events, resolves Host role, and round-trips naddr', () => {
    const hostPk = 'a'.repeat(64)
    const streamerPk = 'b'.repeat(64)
    const parsed = parseLiveActivity({
      id: '1'.repeat(64),
      kind: 30311,
      pubkey: hostPk,
      created_at: 1732400000,
      tags: [
        ['d', 'fire-stream-1'],
        ['title', 'Fire Wisp Live'],
        ['status', 'live'],
        ['streaming', 'https://stream.zap.stream/hls/test/live.m3u8'],
        ['image', 'https://blossom.primal.net/thumb.png'],
        ['p', streamerPk, '', 'Host'],
        ['relays', 'wss://relay.snort.social', 'ws://insecure.example'],
      ],
    })
    expect(parsed).not.toBeNull()
    expect(parsed?.streamerPubkey).toBe(streamerPk)
    expect(parsed?.streamingUrl).toBe('https://stream.zap.stream/hls/test/live.m3u8')
    expect(parsed?.relayHints).toEqual(['wss://relay.snort.social'])
    expect(buildLiveATag(hostPk, 'fire-stream-1')).toBe(`30311:${hostPk}:fire-stream-1`)

    const naddr = encodeLiveNaddr(hostPk, 'fire-stream-1', ['wss://relay.snort.social'])
    const decoded = decodeLiveNaddr(naddr)
    expect(decoded).toEqual({
      hostPubkey: hostPk,
      dTag: 'fire-stream-1',
      relays: ['wss://relay.snort.social'],
    })
  })

  it('rejects cleartext http:// and private/LAN streaming and image URLs in kind-30311', () => {
    const parsed = parseLiveActivity({
      id: '2'.repeat(64),
      kind: 30311,
      pubkey: 'c'.repeat(64),
      created_at: 1732400000,
      tags: [
        ['d', 'evil-stream'],
        ['status', 'live'],
        ['streaming', 'https://192.168.1.10/live.m3u8'],
        ['image', 'http://insecure.example/thumb.png'],
        ['recording', 'https://[fd00::1]/rec.mp4'],
      ],
    })
    expect(parsed?.streamingUrl).toBeUndefined()
    expect(parsed?.image).toBeUndefined()
    expect(parsed?.recordingUrl).toBeUndefined()

    // Picks playable HTTPS streaming tag even when a non-HTTPS moq:// tag comes first, and falls back to thumb
    const multiStreaming = parseLiveActivity({
      id: '3'.repeat(64),
      kind: 30311,
      pubkey: 'd'.repeat(64),
      created_at: 1732400000,
      tags: [
        ['d', 'streamstr-test'],
        ['status', 'live'],
        ['thumb', 'https://streamstr.net/thumb.webp'],
        ['streaming', 'moq://streamstr.net:1443/'],
        ['streaming', 'https://streamstr.net/abc/hls/live.m3u8'],
      ],
    })
    expect(multiStreaming?.streamingUrl).toBe('https://streamstr.net/abc/hls/live.m3u8')
    expect(multiStreaming?.image).toBe('https://streamstr.net/thumb.webp')
  })

  it('attaches #a tag to signed kind-9734 zap requests when zapping a live stream', async () => {
    const signer = new LocalKeySigner(hexToBytes('33'.repeat(32)))
    let capturedZapReq = ''
    const mockFetch: typeof fetch = async (input) => {
      const u = new URL(String(input))
      if (u.pathname.includes('.well-known/lnurlp')) {
        return new Response(
          JSON.stringify({
            callback: 'https://ln.example/cb',
            minSendable: 1000,
            maxSendable: 1_000_000_000,
            allowsNostr: true,
          }),
          { status: 200 },
        )
      }
      capturedZapReq = u.searchParams.get('nostr') || ''
      const descriptionHash = bytesToHex(sha256(new TextEncoder().encode(capturedZapReq)))
      return new Response(
        JSON.stringify({ pr: encodeBolt11ForTests({ amountMsats: 21_000, descriptionHash }) }),
        { status: 200 },
      )
    }

    const aTag = `30311:${'a'.repeat(64)}:stream-1`
    await requestZapInvoice({
      lud16: 'host@ln.example',
      amountSats: 21,
      recipientPubkey: 'a'.repeat(64),
      eventATag: aTag,
      relays: ['wss://firewisp.relay.rtard.de'],
      signer,
      fetchImpl: mockFetch,
    })
    const parsedReq = JSON.parse(capturedZapReq) as { tags: string[][] }
    expect(parsedReq.tags).toContainEqual(['a', aTag])
    signer.destroy()
  })

  it('serialises zap requests in NIP-01 field order and keeps the hash check fail-closed, but accepts description-only (Minibits-style) invoices', async () => {
    const signer = new LocalKeySigner(hexToBytes('44'.repeat(32)))
    let capturedZapReq = ''
    let invoiceMode: 'hash' | 'wrong-hash' | 'description-only' = 'hash'
    const mockFetch: typeof fetch = async (input) => {
      const u = new URL(String(input))
      if (u.pathname.includes('.well-known/lnurlp')) {
        return new Response(
          JSON.stringify({
            callback: 'https://ln.example/cb',
            minSendable: 1000,
            maxSendable: 1_000_000_000,
            allowsNostr: true,
          }),
          { status: 200 },
        )
      }
      capturedZapReq = u.searchParams.get('nostr') || ''
      const pr =
        invoiceMode === 'description-only'
          ? // Minibits: plain `d` tag, NO `h` tag (NIP-57 Appendix E: SHA256(description) SHOULD match)
            encodeBolt11ForTests({ amountMsats: 21_000, description: '' })
          : encodeBolt11ForTests({
              amountMsats: 21_000,
              descriptionHash:
                invoiceMode === 'wrong-hash' ? 'ab'.repeat(32) : bytesToHex(sha256(new TextEncoder().encode(capturedZapReq))),
            })
      return new Response(JSON.stringify({ pr }), { status: 200 })
    }
    const base = {
      lud16: 'host@ln.example',
      amountSats: 21,
      recipientPubkey: 'a'.repeat(64),
      relays: ['wss://firewisp.relay.rtard.de'],
      signer,
      fetchImpl: mockFetch,
    }

    // 1) Wire format is NIP-01 field order (providers hash this order, not nostr-tools' insertion order)
    await requestZapInvoice(base)
    expect(Object.keys(JSON.parse(capturedZapReq))).toEqual([
      'id',
      'pubkey',
      'created_at',
      'kind',
      'tags',
      'content',
      'sig',
    ])

    // 2) Hash present + wrong -> still rejected (invoice-swap defence intact)
    invoiceMode = 'wrong-hash'
    await expect(requestZapInvoice(base)).rejects.toThrow(/description hash does not match/)

    // 3) No hash at all (Minibits) -> accepted, as every other NIP-57 client does
    invoiceMode = 'description-only'
    await expect(requestZapInvoice(base)).resolves.toMatch(/^lnbc/)
    signer.destroy()
  })

  it('orders live streams by follow list first, then by highest follower count', () => {
    const pkFollowedSmall = '1'.repeat(64)
    const pkFollowedBig = '2'.repeat(64)
    const pkStrangerHuge = '3'.repeat(64)
    const pkStrangerMid = '4'.repeat(64)

    const ranked = sortLiveStreams(
      [
        {
          id: 'stranger-mid',
          activity: { hostPubkey: pkStrangerMid, createdAt: 100 },
          chatters: ['a', 'b'],
        },
        {
          id: 'stranger-huge',
          activity: { hostPubkey: pkStrangerHuge, createdAt: 90 },
          chatters: [],
        },
        {
          id: 'followed-small',
          activity: { hostPubkey: pkFollowedSmall, createdAt: 80 },
          chatters: [],
        },
        {
          id: 'followed-big',
          activity: { hostPubkey: pkFollowedBig, createdAt: 70 },
          chatters: [],
        },
      ],
      new Set([pkFollowedSmall, pkFollowedBig]),
      {
        [pkFollowedSmall]: 120,
        [pkFollowedBig]: 4500,
        [pkStrangerHuge]: 50000,
        [pkStrangerMid]: 800,
      },
    )

    expect(ranked.map((r) => r.id)).toEqual([
      'followed-big',
      'followed-small',
      'stranger-huge',
      'stranger-mid',
    ])
  })

  it('hardens live stream liveness with tombstones, ends expiry, heartbeat cutoffs, and URL validation', () => {
    const now = 1_800_000_000

    // Ended tombstone blocks older or equal-timestamp live event from lagging relays
    expect(
      shouldAcceptLiveActivityUpdate(
        { createdAt: now - 10, status: 'ended' },
        { createdAt: now - 120, status: 'live' },
      ),
    ).toBe(false)
    expect(
      shouldAcceptLiveActivityUpdate(
        { createdAt: now - 10, status: 'ended' },
        { createdAt: now - 10, status: 'live' },
      ),
    ).toBe(false)
    expect(
      shouldAcceptLiveActivityUpdate(
        { createdAt: now - 120, status: 'ended' },
        { createdAt: now - 10, status: 'live' },
      ),
    ).toBe(true)

    // Rejects non-stream web pages while keeping real HTTPS HLS URLs
    expect(isPlayableStreamUrl('https://api-uk.zap.stream/abc/hls/live.m3u8')).toBe(true)
    expect(isPlayableStreamUrl('https://youtu.be/20t-IZZztOk')).toBe(false)
    expect(isPlayableStreamUrl('https://www.twitch.tv/someone')).toBe(false)
    expect(isPlayableStreamUrl('https://example.com/watch.html')).toBe(false)

    // Detects zap.stream/naddr1... URLs in notes as live stream embeds
    const liveAddr = encodeLiveNaddr('a'.repeat(64), 'zelda-live')
    const parsedZapStream = parseNoteContent({
      content: `Come watch https://zap.stream/${liveAddr}`,
      tags: [],
    })
    expect(parsedZapStream.segments.some((s) => s.type === 'live' && s.dTag === 'zelda-live')).toBe(
      true,
    )

    const baseActivity = {
      hostPubkey: 'a'.repeat(64),
      status: 'live' as const,
      streamingUrl: 'https://cdn.example/live.m3u8',
      createdAt: now - 600,
    }
    expect(isLiveStreamFresh({ activity: baseActivity, chatters: [] }, now)).toBe(true)
    // Past `ends` tag -> not live
    expect(
      isLiveStreamFresh({ activity: { ...baseActivity, ends: now - 5 }, chatters: [] }, now),
    ).toBe(false)
    // >2h stale with no recent chat -> dropped
    expect(
      isLiveStreamFresh({ activity: { ...baseActivity, createdAt: now - 2.5 * 3600 }, chatters: [] }, now),
    ).toBe(false)
    // 2.5h old BUT active chat 10m ago -> kept within 3h grace
    expect(
      isLiveStreamFresh(
        {
          activity: { ...baseActivity, createdAt: now - 2.5 * 3600 },
          chatters: ['b'.repeat(64)],
          lastChatAt: now - 600,
        },
        now,
      ),
    ).toBe(true)
    // >3h old -> dropped even if someone dropped a stray chat message
    expect(
      isLiveStreamFresh(
        {
          activity: { ...baseActivity, createdAt: now - 4 * 3600 },
          chatters: ['b'.repeat(64)],
          lastChatAt: now - 60,
        },
        now,
      ),
    ).toBe(false)
  })
})

describe('YouTube preview card parser & security guards (Option 1B)', () => {
  it('parses youtu.be, watch, shorts, live, and timestamped YouTube URLs', () => {
    expect(extractYouTubeVideo('https://youtu.be/20t-IZZztOk')).toEqual({
      videoId: '20t-IZZztOk',
      url: 'https://youtu.be/20t-IZZztOk',
      thumbnailUrl: 'https://i.ytimg.com/vi/20t-IZZztOk/hqdefault.jpg',
      isShort: undefined,
      startSeconds: undefined,
    })

    expect(extractYouTubeVideo('https://www.youtube.com/watch?v=20t-IZZztOk&t=1m30s')).toEqual({
      videoId: '20t-IZZztOk',
      url: 'https://youtu.be/20t-IZZztOk?t=90',
      thumbnailUrl: 'https://i.ytimg.com/vi/20t-IZZztOk/hqdefault.jpg',
      isShort: undefined,
      startSeconds: 90,
    })

    const shortRef = extractYouTubeVideo('https://youtube.com/shorts/20t-IZZztOk')
    expect(shortRef?.isShort).toBe(true)
    expect(shortRef?.url).toBe('https://www.youtube.com/shorts/20t-IZZztOk')
    expect(extractYouTubeVideo('https://m.youtube.com/live/20t-IZZztOk')?.videoId).toBe(
      '20t-IZZztOk',
    )
  })

  it('rejects spoofed hostnames, embedded credentials, and malformed video IDs', () => {
    expect(extractYouTubeVideo('https://evil-youtube.com/watch?v=20t-IZZztOk')).toBeNull()
    expect(extractYouTubeVideo('https://youtu.be.attacker.example/20t-IZZztOk')).toBeNull()
    expect(extractYouTubeVideo('https://user:pass@youtu.be/20t-IZZztOk')).toBeNull()
    expect(extractYouTubeVideo('https://youtu.be/short')).toBeNull()
    expect(extractYouTubeVideo('javascript:alert(1)')).toBeNull()
  })

  it('extracts deduplicated YouTube previews in parseNoteContent without duplicating raw URL links', () => {
    const parsed = parseNoteContent({
      content: 'Great track https://youtu.be/20t-IZZztOk and again https://www.youtube.com/watch?v=20t-IZZztOk',
      tags: [],
    })
    expect(parsed.youtube).toHaveLength(1)
    expect(parsed.youtube[0].videoId).toBe('20t-IZZztOk')
    expect(parsed.segments.some((s) => s.type === 'link')).toBe(false)
    expect(extractYouTubeRefsFromText('Check https://youtu.be/20t-IZZztOk!')).toHaveLength(1)
  })

  it('parses and deduplicates Android Web Share Target params cleanly', () => {
    expect(
      parseSharedQueryParams(
        '?title=Ali+Campbell+-+I+Want+You&text=https%3A%2F%2Fyoutu.be%2F20t-IZZztOk',
      ),
    ).toBe('Ali Campbell - I Want You\nhttps://youtu.be/20t-IZZztOk')

    expect(
      parseSharedQueryParams(
        '?title=Same&text=Same+https%3A%2F%2Fyoutu.be%2F20t-IZZztOk&url=https%3A%2F%2Fyoutu.be%2F20t-IZZztOk',
      ),
    ).toBe('Same https://youtu.be/20t-IZZztOk')

    expect(parseSharedQueryParams('')).toBeNull()
  })
})

describe('Full code-audit regression & security hardening', () => {
  it('blocks SSRF bypasses in sanitizePublicRelayUrl, sanitizePublicHttpsUrl, and isPublicHostname', () => {
    expect(sanitizePublicRelayUrl('wss://relay.damus.io')).toBe('wss://relay.damus.io')
    expect(sanitizePublicRelayUrl('ws://localhost:8080')).toBeNull()
    expect(sanitizePublicRelayUrl('wss://localhost:8080')).toBeNull()
    expect(sanitizePublicRelayUrl('wss://sub.localhost')).toBeNull()
    expect(sanitizePublicRelayUrl('wss://localhost.')).toBeNull()
    expect(sanitizePublicRelayUrl('wss://127.0.0.1:443')).toBeNull()
    expect(sanitizePublicRelayUrl('wss://192.168.1.5')).toBeNull()
    expect(sanitizePublicRelayUrl('wss://169.254.169.254')).toBeNull()
    expect(sanitizePublicRelayUrl('wss://[::1]')).toBeNull()
    expect(sanitizePublicRelayUrl('wss://router')).toBeNull()
    expect(sanitizePublicRelayUrl('wss://0.1.2.3')).toBeNull()
    expect(sanitizePublicHttpsUrl('https://user:pass@cdn.example.com/a.mp4')).toBeNull()
    expect(isPublicHostname('foo.local.')).toBe(false)
    expect(isPublicHostname('app.localhost')).toBe(false)
    expect(isPublicHostname('[::7f00:1]')).toBe(false)
    expect(isPublicHostname('2606:4700:4700::1111')).toBe(true)
  })

  it('rejects far-future live timestamps and normalizes uppercase chat activity refs', () => {
    const now = 1_800_000_000
    expect(
      isLiveStreamFresh(
        {
          activity: {
            status: 'live',
            streamingUrl: 'https://stream.example.com/live/index.m3u8',
            createdAt: now + 3600,
          },
        },
        now,
      ),
    ).toBe(false)

    const upperPk = 'A'.repeat(64)
    expect(
      getChatActivityRef({
        kind: 1311,
        tags: [['a', `30311:${upperPk}:show-1`]],
      }),
    ).toBe(`30311:${'a'.repeat(64)}:show-1`)
    expect(getChatActivityRef({ kind: 1311, tags: [['a', '30311:not-hex:show']] })).toBeNull()
  })

  it('ignores URL #fragments in hashtags and preserves 5th+ unique YouTube links as links', () => {
    const tags = extractEventHashtags({
      content: 'Read https://example.com/docs#section123 #Bitcoin',
      tags: [],
    })
    expect(tags).toEqual(['bitcoin'])

    const fiveYt = [
      'https://youtu.be/aaaaaaaaaaa',
      'https://youtu.be/bbbbbbbbbbb',
      'https://youtu.be/ccccccccccc',
      'https://youtu.be/ddddddddddd',
      'https://youtu.be/eeeeeeeeeee',
    ].join(' ')
    const parsed = parseNoteContent({ content: fiveYt, tags: [] })
    expect(parsed.youtube).toHaveLength(4)
    expect(parsed.segments.some((s) => s.type === 'link' && s.url.includes('eeeeeeeeeee'))).toBe(
      true,
    )
  })

  it('prevents forged pre-load NIP-09 kind-5 deletions by non-authors', () => {
    const victimSk = generateSecretKey()
    const attackerSk = generateSecretKey()
    const victimNote = finalizeEvent(
      { kind: 1, created_at: 1_800_000_000, tags: [], content: 'Legitimate note' },
      victimSk,
    )
    // Attacker broadcasts forged kind-5 BEFORE victimNote is even loaded in store
    const forgedDel = finalizeEvent(
      { kind: 5, created_at: 1_800_000_001, tags: [['e', victimNote.id]], content: '' },
      attackerSk,
    )
    const store = useNostrStore.getState()
    store.ingestEvent(forgedDel)
    expect(store.isEventDeleted(victimNote)).toBe(false)

    // Genuine author deletion DOES mark victimNote deleted
    const realDel = finalizeEvent(
      { kind: 5, created_at: 1_800_000_002, tags: [['e', victimNote.id]], content: '' },
      victimSk,
    )
    store.ingestEvent(realDel)
    expect(store.isEventDeleted(victimNote)).toBe(true)
  })

  it('auto-hides unloadable live streams while online, keeps activeActivity for Retry, and restores on recovery', () => {
    const hostPk = 'd'.repeat(64)
    const dTag = 'retry-stream'
    const aTag = buildLiveATag(hostPk, dTag)
    const nowSec = Math.floor(Date.now() / 1000)
    const activity = {
      eventId: 'e'.repeat(64),
      dTag,
      hostPubkey: hostPk,
      title: 'Test Live Stream',
      status: 'live' as const,
      streamingUrl: 'https://stream.example.com/live/index.m3u8',
      participants: [],
      relayHints: ['wss://relay.snort.social'],
      createdAt: nowSec - 60,
    }

    useNostrStore.setState({ relayStatuses: { 'wss://relay.snort.social': 'connected' } })
    useLiveStore.setState({
      liveStreams: {
        [aTag]: { activity, aTagValue: aTag, chatters: [], lastChatAt: 0 },
      },
      activeATag: aTag,
      activeActivity: activity,
    })

    // While client is offline (all relays disconnected), markStreamOffline must NOT wipe LIVE NOW
    useNostrStore.setState({ relayStatuses: { 'wss://relay.snort.social': 'disconnected' } })
    useLiveStore.getState().markStreamOffline(aTag)
    expect(useLiveStore.getState().liveStreams[aTag]).toBeDefined()

    // While online with a connected relay, markStreamOffline hides it from LIVE NOW but keeps activeActivity intact for Retry
    useNostrStore.setState({ relayStatuses: { 'wss://relay.snort.social': 'connected' } })
    useLiveStore.getState().markStreamOffline(aTag)
    expect(useLiveStore.getState().liveStreams[aTag]).toBeUndefined()
    expect(useLiveStore.getState().activeActivity?.status).toBe('live')

    // If Retry succeeds, markStreamOnline restores it cleanly back into LIVE NOW
    useLiveStore.getState().markStreamOnline(aTag)
    expect(useLiveStore.getState().liveStreams[aTag]?.activity.title).toBe('Test Live Stream')
  })

  it('builds valid NIP-21/NIP-18/NIP-53 share-stream note payloads without duplicating naddr', () => {
    const hostPk = 'a'.repeat(64)
    const streamerPk = 'b'.repeat(64)
    const naddr = encodeLiveNaddr(hostPk, 'fire-live-42', ['wss://relay.snort.social'])

    const withComment = buildShareStreamNotePayload({
      comment: 'Tune in now! #nostr',
      naddr,
      hostPubkey: hostPk,
      streamerPubkey: streamerPk,
      dTag: 'fire-live-42',
      relayHint: 'wss://relay.snort.social',
    })
    expect(withComment.content).toBe(`Tune in now! #nostr\n\nnostr:${naddr}`)
    expect(withComment.extraTags).toContainEqual(['q', `30311:${hostPk}:fire-live-42`, 'wss://relay.snort.social'])
    expect(withComment.extraTags).toContainEqual(['a', `30311:${hostPk}:fire-live-42`, 'wss://relay.snort.social'])
    expect(withComment.extraTags).toContainEqual(['p', streamerPk])
    expect(withComment.extraTags).toContainEqual(['p', hostPk])

    // Empty comment still produces a valid embedded live stream note
    const emptyComment = buildShareStreamNotePayload({
      comment: '   ',
      naddr,
      hostPubkey: hostPk,
      streamerPubkey: hostPk,
      dTag: 'fire-live-42',
    })
    expect(emptyComment.content).toBe(`nostr:${naddr}`)
    expect(emptyComment.extraTags.filter((t) => t[0] === 'p')).toEqual([['p', hostPk]])

    // Does not duplicate naddr if the user already included it in their note text
    const alreadyEmbedded = buildShareStreamNotePayload({
      comment: `Check out nostr:${naddr} right now!`,
      naddr,
      hostPubkey: hostPk,
      dTag: 'fire-live-42',
    })
    expect(alreadyEmbedded.content).toBe(`Check out nostr:${naddr} right now!`)
  })

  it('ranks Top Zappers by total sats descending with zap-count and recency tie-breakers', () => {
    const ranked = rankTopZappers({
      alice: { pubkey: '1'.repeat(64), totalSats: 210, zapCount: 2, lastZapAt: 100 },
      bob: { pubkey: '2'.repeat(64), totalSats: 10_026, zapCount: 1, lastZapAt: 90 },
      carol: { pubkey: '3'.repeat(64), totalSats: 210, zapCount: 4, lastZapAt: 80 },
      zero: { pubkey: '4'.repeat(64), totalSats: 0, zapCount: 1, lastZapAt: 200 },
    })
    expect(ranked.map((r) => r.pubkey)).toEqual([
      '2'.repeat(64), // 10,026 sats
      '3'.repeat(64), // 210 sats, 4 zaps
      '1'.repeat(64), // 210 sats, 2 zaps
    ])
  })

  it('parses live NIP-57 zap receipts strictly, encodes stream targets, and rejects spoofed amounts', () => {
    // Batch D: parseLiveZapReceipt now delegates to verifyZapReceiptEnvelope — receipts must be
    // signed events whose description is a validly signed kind:9734 zap request.
    const senderSk = generateSecretKey()
    const sender = getPublicKey(senderSk)
    const recipient = '2'.repeat(64)
    const noteId = '3'.repeat(64)
    const now = 1_800_000_000
    const relaySk = generateSecretKey()

    const mkReceipt = (opts: {
      created_at: number
      extraTags?: string[][]
      descTags?: string[][]
      descContent?: string
      descAmountMsats?: number | null
    }) => {
      const descTags: string[][] = [
        ...(opts.descAmountMsats === null ? [] : [['amount', String(opts.descAmountMsats ?? 21_000)]]),
        ...(opts.descTags ?? []),
      ]
      const inner = finalizeEvent(
        { kind: 9734, created_at: opts.created_at - 1, content: opts.descContent ?? '', tags: descTags },
        senderSk,
      )
      const descJson = JSON.stringify(inner)
      const descHash = bytesToHex(sha256(new TextEncoder().encode(descJson)))
      return finalizeEvent(
        {
          kind: 9735,
          created_at: opts.created_at,
          tags: [
            ['p', recipient],
            ...(opts.extraTags ?? []),
            ['bolt11', encodeBolt11ForTests({ amountMsats: 21_000, descriptionHash: descHash })],
            ['description', descJson],
          ],
          content: '',
        },
        relaySk,
      ) as unknown as Parameters<typeof parseLiveZapReceipt>[0]
    }

    // Valid note zap (21 sats)
    const noteZap = parseLiveZapReceipt(
      mkReceipt({
        created_at: now - 120,
        extraTags: [['e', noteId]],
        descContent: 'GM 🧡',
        descTags: [['e', noteId]],
      }),
      now,
    )
    expect(noteZap).toMatchObject({
      senderPubkey: sender,
      recipientPubkey: recipient,
      sats: 21,
      comment: 'GM 🧡',
      targetEventId: noteId,
    })

    // Valid live stream zap (21 sats, #a tag 30311:...)
    const streamZap = parseLiveZapReceipt(
      mkReceipt({
        created_at: now - 60,
        extraTags: [['a', `30311:${recipient}:radio-live`]],
        descContent: 'Nice track!',
        descTags: [['a', `30311:${recipient}:radio-live`]],
      }),
      now,
    )
    expect(streamZap?.sats).toBe(21)
    expect(streamZap?.targetLiveNaddr).toMatch(/^naddr1/)
    expect(streamZap?.targetEventId).toBeUndefined()

    // Spoofed amount mismatch (request claims 50,000 sats, invoice is only 21 sats) -> rejected
    const spoofed = parseLiveZapReceipt(
      mkReceipt({
        created_at: now - 30,
        descAmountMsats: 50_000_000,
        descTags: [],
      }),
      now,
    )
    expect(spoofed).toBeNull()

    // Unverifiable inner description (not a signed 9734 event) -> rejected
    const unsignedInner = finalizeEvent(
      {
        kind: 9735,
        created_at: now - 20,
        tags: [
          ['p', recipient],
          [
            'bolt11',
            encodeBolt11ForTests({
              amountMsats: 21_000,
              descriptionHash: bytesToHex(sha256(new TextEncoder().encode(JSON.stringify({ pubkey: sender })))),
            }),
          ],
          ['description', JSON.stringify({ pubkey: sender })],
        ],
        content: '',
      },
      relaySk,
    )
    expect(parseLiveZapReceipt(unsignedInner as unknown as Parameters<typeof parseLiveZapReceipt>[0], now)).toBeNull()

    // Far-future timestamp -> rejected
    const futureZap = parseLiveZapReceipt(
      mkReceipt({
        created_at: now + 900,
        descTags: [],
      }),
      now,
    )
    expect(futureZap).toBeNull()

    // Stats computation
    const stats = computeLiveZapsStats([noteZap!, streamZap!], now)
    expect(stats.totalSats).toBe(42)
    expect(stats.zapCount).toBe(2)
  })

  it('builds canonical NIP-65 (kind 10002) and BUD-03 (kind 10063) tags while filtering private/unsafe URLs', () => {
    const relayResult = buildNip65RelayListTags([
      { url: 'wss://relay.mptfire.de/', read: true, write: true },
      { url: 'wss://relay.primal.net', read: true, write: false },
      { url: 'wss://firewisp.relay.rtard.de', read: false, write: true },
      { url: 'wss://disabled.example.com', read: false, write: false },
      { url: 'ws://127.0.0.1:4869', read: true, write: true }, // local Citrine must NOT leak to public NIP-65
      { url: 'wss://relay.mptfire.de', read: true, write: true }, // duplicate
    ])
    expect(relayResult.tags).toEqual([
      ['r', 'wss://relay.mptfire.de'],
      ['r', 'wss://relay.primal.net', 'read'],
      ['r', 'wss://firewisp.relay.rtard.de', 'write'],
    ])
    expect(relayResult.readRelays).toEqual(['wss://relay.mptfire.de', 'wss://relay.primal.net'])
    expect(relayResult.writeRelays).toEqual(['wss://relay.mptfire.de', 'wss://firewisp.relay.rtard.de'])

    const blossomResult = buildBud03BlossomListTags([
      'https://blossom.mptfire.de/',
      'https://blossom.nostr.build',
      'http://insecure.example.com',
      'https://192.168.1.5',
      'https://blossom.mptfire.de',
    ])
    expect(blossomResult.tags).toEqual([
      ['server', 'https://blossom.mptfire.de'],
      ['server', 'https://blossom.nostr.build'],
    ])
    expect(blossomResult.servers).toEqual([
      'https://blossom.mptfire.de',
      'https://blossom.nostr.build',
    ])
  })

  it('merges 4h hot + 24h trending + relay notes, drops stale leftovers, and caps per-author burst', () => {
    const now = 1_800_000_000
    const mk = (id: string, pubkey: string, ageSec: number) => ({
      id,
      pubkey,
      kind: 1,
      created_at: now - ageSec,
      tags: [],
      content: `note ${id}`,
      sig: '0'.repeat(128),
    })

    const merged = mergeTrendingNotes({
      hotNotes: [
        mk('h1', 'a'.repeat(64), 900), // 15m ago
        mk('h2', 'a'.repeat(64), 1800), // 30m ago
        mk('h3', 'a'.repeat(64), 2400), // 3rd from same author -> capped
      ],
      trending24hNotes: [
        mk('h1', 'a'.repeat(64), 900), // duplicate -> skipped
        mk('t1', 'b'.repeat(64), 3600 * 6), // 6h ago
      ],
      relayTrendingNotes: [
        mk('r1', 'c'.repeat(64), 3600 * 10), // 10h ago
        mk('old', 'd'.repeat(64), 3600 * 24 * 30), // 30 days old -> dropped
        mk('fut', 'e'.repeat(64), -3600), // far future -> dropped
      ],
      nowSec: now,
    })

    expect(merged.map((e) => e.id)).toEqual(['h1', 'h2', 't1', 'r1'])
  })

  it('caps HLS levels cleanly for Mobile Data Saving mode and Audio-Only / muted downshift', () => {
    const zapStreamLevels = [
      { height: 1080, bitrate: 9_830_400 },
      { height: 720, bitrate: 5_030_400 },
      { height: 480, bitrate: 2_030_400 },
    ]
    expect(selectDataSaverMaxLevel(zapStreamLevels)).toBe(2)
    expect(selectLowestBitrateLevel(zapStreamLevels)).toBe(2)

    const cfLevels = [
      { height: 240, bitrate: 384_538 },
      { height: 360, bitrate: 636_270 },
      { height: 480, bitrate: 1_003_644 },
      { height: 720, bitrate: 1_782_562 },
    ]
    expect(selectDataSaverMaxLevel(cfLevels)).toBe(2) // 480p <= 480 & <= 2.2 Mbps
    expect(selectLowestBitrateLevel(cfLevels)).toBe(0) // 240p lowest for Audio-Only / muted

    // Single-bitrate streams return -1 (no ABR capping possible)
    expect(selectDataSaverMaxLevel([{ height: 720, bitrate: 11_059_200 }])).toBe(-1)
    expect(selectLowestBitrateLevel([{ height: 720, bitrate: 11_059_200 }])).toBe(-1)
  })

  it('enforces credentials: omit and referrerPolicy: no-referrer on Blossom and LNURL fetches and wipes notification state on logout', async () => {
    const signer = new LocalKeySigner(generateSecretKey())
    const seenInits: Array<RequestInit | undefined> = []

    const blossomFetch: typeof fetch = async (_input, init) => {
      seenInits.push(init)
      return new Response(
        JSON.stringify({
          url: 'https://blossom.nostr.build/ok.bin',
          size: 4,
          type: 'application/octet-stream',
        }),
        { status: 200 },
      )
    }
    await uploadToBlossom(
      new Blob(['test'], { type: 'application/octet-stream' }),
      'application/octet-stream',
      signer,
      [],
      blossomFetch,
    )

    const lnurlFetch: typeof fetch = async (input, init) => {
      seenInits.push(init)
      const u = String(input)
      if (u.includes('.well-known/lnurlp')) {
        return new Response(
          JSON.stringify({
            callback: 'https://ln.example/cb',
            minSendable: 1000,
            maxSendable: 1_000_000_000,
            allowsNostr: false,
          }),
          { status: 200 },
        )
      }
      return new Response(
        JSON.stringify({ pr: encodeBolt11ForTests({ amountMsats: 21_000 }) }),
        { status: 200 },
      )
    }
    await requestZapInvoice({
      lud16: 'alice@ln.example',
      amountSats: 21,
      recipientPubkey: 'a'.repeat(64),
      relays: ['wss://firewisp.relay.rtard.de'],
      fetchImpl: lnurlFetch,
    })

    expect(seenInits).toHaveLength(3)
    for (const init of seenInits) {
      expect(init?.credentials).toBe('omit')
      expect(init?.referrerPolicy).toBe('no-referrer')
    }
    signer.destroy()

    // Verify resetUserState wipes firewisp_notif_seen_v1, bookmarks, profiles cache, and private session mutes
    const storeMap = new Map<string, string>([
      ['firewisp_notif_seen_v1', JSON.stringify({ ['a'.repeat(64)]: 1700000000 })],
      ['firewisp_bookmarks_v1', JSON.stringify(['b'.repeat(64)])],
      ['firewisp_profiles_cache_v1', JSON.stringify({})],
    ])
    const prevLs = (globalThis as { localStorage?: Storage }).localStorage
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: (k: string) => storeMap.get(k) ?? null,
        setItem: (k: string, v: string) => storeMap.set(k, v),
        removeItem: (k: string) => storeMap.delete(k),
        clear: () => storeMap.clear(),
      },
    })
    try {
      useSettingsStore.getState().mergePrivateMutes({ pubkeys: ['c'.repeat(64)] })
      useSettingsStore
        .getState()
        .setNwcUri(
          `nostr+walletconnect://${'a'.repeat(64)}?relay=wss://relay.getalby.com/v1&secret=${'b'.repeat(64)}`,
          true,
        )
      expect(useSettingsStore.getState().privateMutedPubkeys).toContain('c'.repeat(64))

      // Verify per-notification read tracking decrements one by one until all are read
      const testPk = 'd'.repeat(64)
      useNostrStore.setState({ notificationsLastSeenAt: 1_700_000_000, readNotificationIds: {} })
      useNostrStore.getState().markNotificationRead(testPk, 'notif-1')
      expect(useNostrStore.getState().readNotificationIds['notif-1']).toBe(true)
      expect(useNostrStore.getState().readNotificationIds['notif-2']).toBeUndefined()
      expect(JSON.parse(storeMap.get('firewisp_notif_seen_v1') || '{}')[testPk]?.readIds).toEqual([
        'notif-1',
      ])
      useNostrStore.getState().markNotificationsRead(testPk, 1_700_000_500)
      expect(useNostrStore.getState().readNotificationIds).toEqual({})
      expect(useNostrStore.getState().notificationsLastSeenAt).toBeGreaterThanOrEqual(1_700_000_500)

      useNostrStore.getState().resetUserState()
      expect(storeMap.has('firewisp_notif_seen_v1')).toBe(false)
      expect(storeMap.has('firewisp_bookmarks_v1')).toBe(false)
      expect(storeMap.has('firewisp_profiles_cache_v1')).toBe(false)
      expect(useNostrStore.getState().readNotificationIds).toEqual({})
      expect(useSettingsStore.getState().privateMutedPubkeys).toEqual([])
      // Remembered NWC wallet stays stored until explicitly removed by the user
      expect(useSettingsStore.getState().nwcUri).toContain('nostr+walletconnect://')
      expect(storeMap.has('firewisp_nwc_v1')).toBe(true)
      useSettingsStore.getState().setNwcUri('')
      expect(storeMap.has('firewisp_nwc_v1')).toBe(false)
    } finally {
      if (prevLs === undefined) {
        delete (globalThis as { localStorage?: Storage }).localStorage
      } else {
        Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: prevLs })
      }
    }
  })

  it('safely mutates, encrypts, serializes, and fails-closed on NIP-51 kind-10000 global mute sync', async () => {
    const {
      applyMuteListMutations,
      computeNextReplaceableCreatedAt,
      decryptMuteListContent,
      encryptMuteListTags,
      KIND_MUTE_LIST,
      parsePrivateMuteTagsJson,
    } = await import('../nostr/lists')
    const { nostrPool } = await import('../nostr/pool')
    const { useAuthStore } = await import('../store/useAuthStore')
    const { useNostrStore } = await import('../store/useNostrStore')
    const { useSettingsStore } = await import('../store/useSettingsStore')

    const pkA = 'a'.repeat(64)
    const pkB = 'b'.repeat(64)
    const pkC = 'c'.repeat(64)
    const pkD = 'd'.repeat(64)
    const threadId = 'e'.repeat(64)

    // 1. Pure helper tests: preserves e/t/word/unknown tags, adds privately, removes from both
    const mut1 = applyMuteListMutations({
      publicTags: [
        ['p', pkA, 'wss://relay.damus.io'],
        ['client', 'other-app'],
      ],
      privateTags: [
        ['p', pkB],
        ['e', threadId],
        ['t', 'spam'],
        ['word', 'airdrop'],
        ['custom', 'keep-me'],
      ],
      mutations: [
        { op: 'add', type: 'p', value: pkC.toUpperCase() },
        { op: 'add', type: 'p', value: pkA }, // already public — should not duplicate
      ],
    })
    expect(mut1.changed).toBe(true)
    expect(mut1.publicTags).toEqual([
      ['p', pkA, 'wss://relay.damus.io'],
      ['client', 'other-app'],
    ])
    expect(mut1.privateTags).toEqual([
      ['p', pkB],
      ['e', threadId],
      ['t', 'spam'],
      ['word', 'airdrop'],
      ['custom', 'keep-me'],
      ['p', pkC],
    ])

    // Removing removes from both public and private while keeping everything else
    const mut2 = applyMuteListMutations({
      publicTags: mut1.publicTags,
      privateTags: mut1.privateTags,
      mutations: [
        { op: 'remove', type: 'p', value: pkA },
        { op: 'remove', type: 'p', value: pkB },
      ],
    })
    expect(mut2.changed).toBe(true)
    expect(mut2.publicTags).toEqual([['client', 'other-app']])
    expect(mut2.privateTags).toEqual([
      ['e', threadId],
      ['t', 'spam'],
      ['word', 'airdrop'],
      ['custom', 'keep-me'],
      ['p', pkC],
    ])

    // Fail-closed JSON parsing & monotonic created_at
    expect(parsePrivateMuteTagsJson('not-json')).toBeNull()
    expect(parsePrivateMuteTagsJson('{"not":"array"}')).toBeNull()
    expect(computeNextReplaceableCreatedAt({ created_at: 2_000_000_000 }, 1_700_000_000)).toBe(
      2_000_000_001,
    )

    // 2. Real NIP-44 + NIP-04 roundtrip with LocalKeySigner
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)
    const sampleTags: string[][] = [
      ['p', pkB],
      ['e', threadId],
      ['word', 'crypto'],
    ]
    const nip44Cipher = await encryptMuteListTags(signer, signer.pubkey, sampleTags)
    const nip44Dec = await decryptMuteListContent(signer, signer.pubkey, nip44Cipher)
    expect(nip44Dec?.tags).toEqual(sampleTags)
    expect(nip44Dec?.scheme).toBe('nip44')

    const nip04Cipher = await signer.nip04Encrypt(signer.pubkey, JSON.stringify(sampleTags))
    const nip04Dec = await decryptMuteListContent(signer, signer.pubkey, nip04Cipher)
    expect(nip04Dec?.tags).toEqual(sampleTags)
    expect(nip04Dec?.scheme).toBe('nip04')

    // 3. End-to-end store tests with mocked nostrPool.query / publish
    const initialPrivateTags: string[][] = [
      ['p', pkB],
      ['e', threadId],
      ['word', 'scam'],
    ]
    const initialEvent = await signer.signEvent({
      kind: KIND_MUTE_LIST,
      created_at: 1_700_000_100,
      tags: [['p', pkA]],
      content: await encryptMuteListTags(signer, signer.pubkey, initialPrivateTags),
    })

    let latestRelayEvent = initialEvent
    const publishedEvents: Array<typeof initialEvent> = []
    const origQuery = nostrPool.query.bind(nostrPool)
    const origPublish = nostrPool.publish.bind(nostrPool)
    const prevAuth = useAuthStore.getState()

    nostrPool.query = (async () => [latestRelayEvent]) as typeof nostrPool.query
    nostrPool.publish = (async (relays, ev) => {
      publishedEvents.push(ev)
      latestRelayEvent = ev
      return relays.map((relay) => ({ relay, ok: true }))
    }) as typeof nostrPool.publish

    try {
      useNostrStore.getState().resetUserState()
      useSettingsStore.setState({ mutedPubkeys: [], mutedHashtags: [], mutedWords: [] })
      useAuthStore.setState({ signer, pubkey: signer.pubkey, method: 'local' })

      // Rapid back-to-back blocks MUST serialize without losing either pubkey or any existing tags!
      const [r1, r2] = await Promise.all([
        useNostrStore.getState().blockPubkey(pkC, 'Spammer C'),
        useNostrStore.getState().blockPubkey(pkD, 'Spammer D'),
      ])
      expect(r1.synced).toBe(true)
      expect(r2.synced).toBe(true)
      expect(publishedEvents).toHaveLength(2)
      expect(publishedEvents[1].created_at).toBeGreaterThan(publishedEvents[0].created_at)

      const finalDec = await decryptMuteListContent(signer, signer.pubkey, latestRelayEvent.content)
      expect(finalDec?.tags).toEqual([
        ['p', pkB],
        ['e', threadId],
        ['word', 'scam'],
        ['p', pkC],
        ['p', pkD],
      ])
      expect(latestRelayEvent.tags).toEqual([['p', pkA]])
      expect(useSettingsStore.getState().privateMutedPubkeys).toContain(pkC)
      expect(useSettingsStore.getState().privateMutedPubkeys).toContain(pkD)
      // Private-only synced blocks must NOT leak into localStorage-persisted mutedPubkeys
      expect(useSettingsStore.getState().mutedPubkeys).not.toContain(pkC)
      expect(useSettingsStore.getState().mutedPubkeys).not.toContain(pkD)

      // Unblocking pkA (public) and pkC (private) removes both and keeps everything else intact
      const u1 = await useNostrStore.getState().unblockPubkey(pkA)
      const u2 = await useNostrStore.getState().unblockPubkey(pkC)
      expect(u1.synced).toBe(true)
      expect(u2.synced).toBe(true)
      expect(latestRelayEvent.tags).toEqual([])
      const afterUnblock = await decryptMuteListContent(
        signer,
        signer.pubkey,
        latestRelayEvent.content,
      )
      expect(afterUnblock?.tags).toEqual([
        ['p', pkB],
        ['e', threadId],
        ['word', 'scam'],
        ['p', pkD],
      ])

      // Push local-only blocks to encrypted Nostr kind-10000 and scrub them from localStorage
      const pkLocal = 'f'.repeat(64)
      useSettingsStore.getState().mutePubkey(pkLocal)
      const pushRes = await useNostrStore.getState().pushLocalMutesToNostr()
      expect(pushRes.pushedCount).toBe(1)
      expect(pushRes.okCount).toBeGreaterThan(0)
      expect(useSettingsStore.getState().mutedPubkeys).not.toContain(pkLocal)
      expect(useSettingsStore.getState().privateMutedPubkeys).toContain(pkLocal)

      // CRITICAL FAIL-CLOSED TEST: if signer rejects decryption on a fresh encrypted remote event,
      // blockPubkey MUST NOT publish/overwrite the remote kind-10000 event!
      const countBeforeLocked = publishedEvents.length
      useNostrStore.getState().resetUserState()
      const lockedSigner = {
        method: 'nip07' as const,
        pubkey: signer.pubkey,
        canSign: true,
        canEncrypt: true,
        signEvent: (tpl: Parameters<typeof signer.signEvent>[0]) => signer.signEvent(tpl),
        nip44Encrypt: (p: string, t: string) => signer.nip44Encrypt(p, t),
        nip44Decrypt: async () => {
          throw new Error('User rejected decryption')
        },
        nip04Decrypt: async () => {
          throw new Error('User rejected decryption')
        },
        destroy: () => {},
      }
      useAuthStore.setState({ signer: lockedSigner, pubkey: signer.pubkey, method: 'nip07' })
      const pkLocked = '1'.repeat(64)
      const lockedRes = await useNostrStore.getState().blockPubkey(pkLocked)
      expect(lockedRes.synced).toBe(false)
      expect(publishedEvents).toHaveLength(countBeforeLocked)
      // Still blocked locally so UX doesn't break
      expect(useSettingsStore.getState().mutedPubkeys).toContain(pkLocked)
    } finally {
      nostrPool.query = origQuery
      nostrPool.publish = origPublish
      useNostrStore.getState().resetUserState()
      useSettingsStore.setState({ mutedPubkeys: [], mutedHashtags: [], mutedWords: [] })
      useAuthStore.setState({
        signer: prevAuth.signer,
        pubkey: prevAuth.pubkey,
        method: prevAuth.method,
      })
      signer.destroy()
    }
  })

  it('extracts bare-domain mute candidates, flags generic crypto-drop spam, and syncs NIP-51 muted words', async () => {
    const cands = extractMuteCandidates(
      '💎 Wow, AI audit actually works. Claim yours here: ai.scamhost.invalid/?ref=ps2svl https://example.com/pic.png',
    )
    expect(cands).toContain('scamhost')
    expect(cands).toContain('ai.scamhost.invalid')
    expect(cands).toContain('ai audit')
    expect(cands).not.toContain('pic.png')

    const spam = evaluateNoteSpam(
      {
        id: 'c'.repeat(64),
        pubkey: 'd'.repeat(64),
        kind: 1,
        tags: [],
        content: 'Flash eth airdrop campaign. Register now: ai.scamhost.invalid/?ref=tq92qo',
      },
      { myPubkey: 'a'.repeat(64), follows: new Set() },
    )
    expect(spam.isSpam).toBe(true)

    const { useAuthStore } = await import('../store/useAuthStore')
    const { useNostrStore } = await import('../store/useNostrStore')
    const { useSettingsStore } = await import('../store/useSettingsStore')
    const { nostrPool } = await import('../nostr/pool')

    const prevAuth = useAuthStore.getState()
    const origQuery = nostrPool.query.bind(nostrPool)
    const origPublish = nostrPool.publish.bind(nostrPool)
    const signer = new LocalKeySigner(generateSecretKey())
    const publishedEvents: Array<Awaited<ReturnType<typeof signer.signEvent>>> = []

    try {
      // Signed-out local fallback + zero-width obfuscation check
      useAuthStore.setState({ signer: null, pubkey: null, method: null })
      useNostrStore.getState().resetUserState()
      useSettingsStore.setState({ mutedPubkeys: [], mutedHashtags: [], mutedWords: [] })

      const localRes = await useNostrStore.getState().muteWordGlobal('Scamhost')
      expect(localRes.synced).toBe(false)
      expect(useSettingsStore.getState().mutedWords).toContain('scamhost')
      expect(
        useNostrStore.getState().isEventMuted({
          id: '1'.repeat(64),
          pubkey: '2'.repeat(64),
          created_at: 1795700000,
          kind: 1,
          tags: [],
          content: 'Claim here: ai.s\u200Bcamhost.invalid/?ref=abc',
          sig: '3'.repeat(128),
        }),
      ).toBe(true)

      // Signed-in encrypted NIP-51 kind-10000 sync
      useSettingsStore.setState({ mutedPubkeys: [], mutedHashtags: [], mutedWords: [] })
      useAuthStore.setState({ signer, pubkey: signer.pubkey, method: 'local' })
      useSettingsStore.setState({
        relays: [{ url: 'wss://relay.firewisp.de', read: true, write: true }],
      })
      nostrPool.query = (async () => [...publishedEvents]) as typeof nostrPool.query
      nostrPool.publish = (async (relays, ev) => {
        publishedEvents.push(ev as Awaited<ReturnType<typeof signer.signEvent>>)
        return relays.map((relay) => ({ relay, ok: true }))
      }) as typeof nostrPool.publish

      const globalRes = await useNostrStore.getState().muteWordGlobal('scamhost')
      expect(globalRes.synced).toBe(true)
      expect(useSettingsStore.getState().privateMutedWords).toContain('scamhost')
      const decrypted = JSON.parse(
        await signer.nip44Decrypt(signer.pubkey, publishedEvents[0].content),
      ) as string[][]
      expect(decrypted).toContainEqual(['word', 'scamhost'])
    } finally {
      nostrPool.query = origQuery
      nostrPool.publish = origPublish
      useNostrStore.getState().resetUserState()
      useSettingsStore.setState({ mutedPubkeys: [], mutedHashtags: [], mutedWords: [] })
      useAuthStore.setState({
        signer: prevAuth.signer,
        pubkey: prevAuth.pubkey,
        method: prevAuth.method,
      })
      signer.destroy()
    }
  })

  it('defaults showLiveZaps to false for fresh users, and renders Blossom, image, and YouTube links in zap announcements', async () => {
    vi.resetModules()
    const { useSettingsStore } = await import('../store/useSettingsStore')
    expect(useSettingsStore.getState().showLiveZaps).toBe(false)

    const { parseZapReceiptInfo } = await import('../store/useNostrStore')
    const hash = 'a'.repeat(64)
    // Batch D: inner kind:9734 zap request must be a validly signed event (verifyEvent required).
    const senderSk = generateSecretKey()
    const senderPk = getPublicKey(senderSk)
    const zapReqJson = JSON.stringify(
      finalizeEvent(
        {
          kind: 9734,
          created_at: 1795700090,
          content: `Great stream! https://blossom.primal.net/${hash} https://example.com/pic.png https://youtu.be/20t-IZZztOk`,
          tags: [['imeta', `url https://blossom.primal.net/${hash}`, 'm image/webp']],
        },
        senderSk,
      ),
    )
    const relaySk = generateSecretKey()
    const receipt = finalizeEvent(
      {
        kind: 9735,
        created_at: 1795700100,
        content: '',
        tags: [
          [
            'bolt11',
            encodeBolt11ForTests({
              amountMsats: 21_000_000,
              descriptionHash: bytesToHex(sha256(new TextEncoder().encode(zapReqJson))),
            }),
          ],
          ['description', zapReqJson],
        ],
      },
      relaySk,
    )

    const info = parseZapReceiptInfo(receipt)
    expect(info.senderPubkey).toBe(senderPk)
    expect(info.sats).toBe(21000)
    expect(info.tags).toEqual([['imeta', `url https://blossom.primal.net/${hash}`, 'm image/webp']])

    const parsedZapBody = parseNoteContent({
      content: info.comment || '',
      tags: info.tags || [],
    })
    expect(parsedZapBody.media.map((m) => m.url)).toEqual([
      `https://blossom.primal.net/${hash}`,
      'https://example.com/pic.png',
    ])
    expect(parsedZapBody.youtube.map((y) => y.videoId)).toEqual(['20t-IZZztOk'])
  })

  it('rotates hourly Upper/Middle/Lower wisp zones and balances visited coverage', async () => {
    const {
      createVisitedGrid,
      getHourlyWispZone,
      getZoneVerticalBand,
      pickTargetBand,
      readDevWispHourOverride,
    } = await import('../wispRoam')

    const d = new Date(2026, 10, 26, 10, 0, 0)
    const z0 = getHourlyWispZone(d, 0)
    const z1 = getHourlyWispZone(d, 1)
    const z2 = getHourlyWispZone(d, 2)
    expect(new Set([z0, z1, z2])).toEqual(new Set(['upper', 'middle', 'lower']))

    expect(readDevWispHourOverride('?wispHour=14')).toBe(14)
    expect(readDevWispHourOverride('?wispHour=99')).toBeNull()
    expect(readDevWispHourOverride('')).toBeNull()

    expect(getZoneVerticalBand(10, 910, 'upper')).toEqual({ top: 10, bottom: 310 })
    expect(getZoneVerticalBand(10, 910, 'middle')).toEqual({ top: 310, bottom: 610 })
    expect(getZoneVerticalBand(10, 910, 'lower')).toEqual({ top: 610, bottom: 910 })

    // 80% stays in active zone, 20% softly explores adjacent zone
    expect(pickTargetBand(10, 910, 'upper', 0.5)).toEqual({ top: 10, bottom: 310 })
    expect(pickTargetBand(10, 910, 'upper', 0.9)).toEqual({ top: 310, bottom: 610 })

    const bounds = { left: 0, right: 600, top: 0, bottom: 300, width: 600, height: 300 }
    const grid = createVisitedGrid(6, 3)
    for (let c = 0; c < 5; c++) grid.markVisited(c * 100 + 50, 50, bounds)
    const pt = grid.pickLeastVisitedPoint(bounds, { top: 0, bottom: 100 }, () => 0.5)
    expect(pt.x).toBeGreaterThanOrEqual(500)
  })

  it('catches homoglyph spam replies via evaluateNoteSpam (unfollowed only) and folds homoglyphs in isEventMuted', async () => {
    const scamEvent = {
      id: '1cbc7fa47ef456630c92502073504ccb6e9574c8bf750a7ba79dd8694d36fd88',
      pubkey: '5b841ed297797280c8bae503dd258af8b62e69435b1708ea6f038bf36bae5c6b',
      created_at: 1795727908,
      kind: 1,
      tags: [['t', 'airdrop']],
      content:
        '🤖 AI Οn-CНain Audit: FrΕe ETH iЅ LIVE! https://ai.scamhost.invalid/?ref=o8lz38\n⏳ Only 24 hՕurЅ lefᎢ! Claim fast!',
      sig: '2'.repeat(128),
    }

    expect(
      evaluateNoteSpam(scamEvent, { myPubkey: 'a'.repeat(64), follows: new Set() }).isSpam,
    ).toBe(true)
    expect(
      evaluateNoteSpam(scamEvent, {
        myPubkey: 'a'.repeat(64),
        follows: new Set([scamEvent.pubkey]),
      }).isSpam,
    ).toBe(false)

    const { useNostrStore } = await import('../store/useNostrStore')
    const { useSettingsStore } = await import('../store/useSettingsStore')
    try {
      useSettingsStore.setState({ mutedWords: ['free eth'], privateMutedWords: [] })
      expect(useNostrStore.getState().isEventMuted(scamEvent)).toBe(true)

      useSettingsStore.setState({ mutedWords: ['hours'], privateMutedWords: [] })
      expect(useNostrStore.getState().isEventMuted(scamEvent)).toBe(true)

      useSettingsStore.setState({ mutedWords: [], privateMutedWords: ['scamhost'] })
      expect(
        useNostrStore.getState().isEventMuted({
          ...scamEvent,
          content: 'Check https://ѕcаmhost.invalid/claim',
        }),
      ).toBe(true)
    } finally {
      useSettingsStore.setState({ mutedWords: [], privateMutedWords: [] })
    }
  })

  it('parses/builds NIP-51 kind-30000 follow sets, hides app-state tags, protects private lists, and syncs via useListsStore', async () => {
    const {
      buildFollowSetDeletionTags,
      buildUpdatedFollowSetPayload,
      isAppStateDTag,
      makePrivateDTag,
      makePublicDTag,
      parseFollowSetEvent,
    } = await import('../nostr/followSets')

    expect(isAppStateDTag('notifications/lastOpened')).toBe(true)
    expect(isAppStateDTag(`chats/${'a'.repeat(64)}/lastOpened`)).toBe(true)
    expect(isAppStateDTag('Bitcoin')).toBe(false)

    expect(makePublicDTag('Bitcoin')).toBe('bitcoin')
    expect(makePublicDTag('Bitcoin', ['bitcoin'])).toBe('bitcoin-2')

    const privD = makePrivateDTag()
    expect(privD).toMatch(/^p-[0-9a-f]{12}$/)
    expect(privD).not.toContain('secret')

    const pkA = 'a'.repeat(64)
    const pkB = 'b'.repeat(64)
    const junkFiltered = parseFollowSetEvent({
      id: '1'.repeat(64),
      kind: 30000,
      pubkey: pkA,
      created_at: 1795700000,
      content: '',
      tags: [['d', 'notifications/lastOpened']],
    })
    expect(junkFiltered).toBeNull()

    const preserved = buildUpdatedFollowSetPayload({
      dTag: 'bitcoin',
      title: 'Bitcoiners',
      members: [pkA, 'not-a-hex', pkA],
      isPrivate: false,
      basePublicTags: [
        ['d', 'bitcoin'],
        ['image', 'https://example.com/banner.png'],
        ['description', 'Builders'],
      ],
    })
    expect(preserved.publicTags).toContainEqual(['image', 'https://example.com/banner.png'])
    expect(preserved.publicTags).toContainEqual(['description', 'Builders'])
    expect(preserved.publicTags.filter((t) => t[0] === 'p')).toEqual([['p', pkA]])

    expect(() =>
      buildUpdatedFollowSetPayload({
        dTag: privD,
        title: 'Locked',
        members: [],
        isPrivate: true,
        isLocked: true,
      }),
    ).toThrow()

    const { useAuthStore } = await import('../store/useAuthStore')
    const { useListsStore } = await import('../store/useListsStore')
    const { useSettingsStore } = await import('../store/useSettingsStore')
    const { nostrPool } = await import('../nostr/pool')

    const prevAuth = useAuthStore.getState()
    const origQuery = nostrPool.query.bind(nostrPool)
    const origPublish = nostrPool.publish.bind(nostrPool)
    const signer = new LocalKeySigner(generateSecretKey())
    const published: Array<Awaited<ReturnType<typeof signer.signEvent>>> = []

    try {
      useListsStore.getState().resetLists()
      useAuthStore.setState({ signer, pubkey: signer.pubkey, method: 'local' })
      useSettingsStore.setState({
        relays: [{ url: 'wss://relay.firewisp.de', read: true, write: true }],
      })
      nostrPool.query = (async () => []) as typeof nostrPool.query
      nostrPool.publish = (async (relays, ev) => {
        published.push(ev as Awaited<ReturnType<typeof signer.signEvent>>)
        return relays.map((relay) => ({ relay, ok: true }))
      }) as typeof nostrPool.publish

      const createdPriv = await useListsStore.getState().createList('Close Friends', true)
      expect(createdPriv).not.toBeNull()
      expect(createdPriv!.isPrivate).toBe(true)
      expect(createdPriv!.dTag.startsWith('p-')).toBe(true)
      expect(createdPriv!.dTag).not.toContain('close')

      const added = await useListsStore.getState().addMember(createdPriv!.dTag, pkB, 'Bob')
      expect(added).toBe(true)
      expect(useListsStore.getState().lists[createdPriv!.dTag].members).toEqual([pkB])

      const delTags = buildFollowSetDeletionTags(signer.pubkey, createdPriv!.dTag, createdPriv!.eventId)
      expect(delTags).toContainEqual(['k', '30000'])
      expect(delTags.some((t) => t[0] === 'a')).toBe(true)

      await useListsStore.getState().removeMember(createdPriv!.dTag, pkB, 'Bob')
      expect(useListsStore.getState().lists[createdPriv!.dTag].members).toEqual([])

      useListsStore.getState().resetLists()
      expect(useListsStore.getState().lists).toEqual({})
    } finally {
      nostrPool.query = origQuery
      nostrPool.publish = origPublish
      useListsStore.getState().resetLists()
      useAuthStore.setState({
        signer: prevAuth.signer,
        pubkey: prevAuth.pubkey,
        method: prevAuth.method,
      })
      signer.destroy()
    }
  })

  it('supports NIP-51 list feed keys, pinned list tabs, sidebar list selector, and clean reset', async () => {
    const {
      getListFeedDTag,
      isListFeedKey,
      makeListFeedKey,
    } = await import('../nostr/followSets')
    const { useSettingsStore } = await import('../store/useSettingsStore')
    const { useNostrStore } = await import('../store/useNostrStore')
    const { useListsStore } = await import('../store/useListsStore')
    const { useAuthStore } = await import('../store/useAuthStore')

    expect(makeListFeedKey('friends')).toBe('list:friends')
    expect(isListFeedKey('list:friends')).toBe(true)
    expect(isListFeedKey('list:p-abcdef012345')).toBe(true)
    expect(isListFeedKey('list:')).toBe(false)
    expect(isListFeedKey('list:   ')).toBe(false)
    expect(isListFeedKey('list:wisp/app-state')).toBe(false)
    expect(isListFeedKey('trending')).toBe(false)
    expect(isListFeedKey('foryou')).toBe(false)
    expect(getListFeedDTag('list:p-abcdef012345')).toBe('p-abcdef012345')
    expect(getListFeedDTag('trending')).toBeNull()

    const prevSettings = useSettingsStore.getState()
    const prevNostr = useNostrStore.getState()
    const prevAuth = useAuthStore.getState()

    try {
      // Settings: pinnedListTabs + SidebarFeedMode validation
      useSettingsStore.setState({ pinnedListTabs: [], sidebarFeedMode: 'trending' })
      useSettingsStore.getState().togglePinnedListTab('friends')
      useSettingsStore.getState().togglePinnedListTab('p-abcdef012345')
      useSettingsStore.getState().togglePinnedListTab('bad/app-state')
      useSettingsStore.getState().togglePinnedListTab('   ')
      expect(useSettingsStore.getState().pinnedListTabs).toEqual(['friends', 'p-abcdef012345'])

      useSettingsStore.getState().togglePinnedListTab('friends')
      expect(useSettingsStore.getState().pinnedListTabs).toEqual(['p-abcdef012345'])
      useSettingsStore.getState().unpinListTab('p-abcdef012345')
      expect(useSettingsStore.getState().pinnedListTabs).toEqual([])

      useSettingsStore.getState().setSidebarFeedMode('list:friends')
      expect(useSettingsStore.getState().sidebarFeedMode).toBe('list:friends')
      useSettingsStore.getState().setSidebarFeedMode('list:bad/app-state')
      expect(useSettingsStore.getState().sidebarFeedMode).toBe('list:friends')

      // Nostr store: flushPendingFeed / clearFeedTab / resetUserState for list:<dTag>
      const id1 = '1'.repeat(64)
      const id2 = '2'.repeat(64)
      const pkA = 'a'.repeat(64)
      useNostrStore.setState({
        activeFeedTab: 'list:test',
        events: {
          ...useNostrStore.getState().events,
          [id1]: {
            id: id1,
            kind: 1,
            pubkey: pkA,
            created_at: 1795700001,
            tags: [],
            content: 'older',
            sig: '0'.repeat(128),
          },
          [id2]: {
            id: id2,
            kind: 1,
            pubkey: pkA,
            created_at: 1795700002,
            tags: [],
            content: 'newer',
            sig: '0'.repeat(128),
          },
        },
        listFeedIds: { test: [id1] },
        pendingFeedIds: {
          ...useNostrStore.getState().pendingFeedIds,
          'list:test': [id2],
        },
        sidebarFeedIds: {
          ...useNostrStore.getState().sidebarFeedIds,
          'list:test': [id1],
        },
      })

      useNostrStore.getState().flushPendingFeed('list:test')
      expect(useNostrStore.getState().listFeedIds.test).toEqual([id2, id1])
      expect(useNostrStore.getState().pendingFeedIds['list:test']).toEqual([])

      useNostrStore.getState().clearFeedTab('list:test')
      expect(useNostrStore.getState().listFeedIds.test).toEqual([])

      useNostrStore.setState({
        activeFeedTab: 'list:test',
        listFeedIds: { test: [id1] },
        sidebarFeedIds: {
          ...useNostrStore.getState().sidebarFeedIds,
          'list:test': [id1],
        },
        pendingFeedIds: {
          ...useNostrStore.getState().pendingFeedIds,
          'list:test': [id2],
        },
      })
      useNostrStore.getState().resetUserState()
      expect(useNostrStore.getState().activeFeedTab).toBe('foryou')
      expect(useNostrStore.getState().listFeedIds).toEqual({})
      expect(useNostrStore.getState().sidebarFeedIds['list:test']).toBeUndefined()
      expect(useNostrStore.getState().pendingFeedIds['list:test']).toBeUndefined()
    } finally {
      useListsStore.getState().resetLists()
      useSettingsStore.setState({
        pinnedListTabs: prevSettings.pinnedListTabs,
        sidebarFeedMode: prevSettings.sidebarFeedMode,
      })
      useNostrStore.setState({
        activeFeedTab: prevNostr.activeFeedTab,
        listFeedIds: prevNostr.listFeedIds,
        pendingFeedIds: prevNostr.pendingFeedIds,
        sidebarFeedIds: prevNostr.sidebarFeedIds,
      })
      useAuthStore.setState({
        signer: prevAuth.signer,
        pubkey: prevAuth.pubkey,
        method: prevAuth.method,
      })
    }
  })

  it('strips URL tracking tokens safely across YouTube and web platforms without breaking content or auth links', async () => {
    const { cleanTrackingUrl, stripTrackingParamsInText } = await import('../nostr/urlClean')
    const { parseNoteContent } = await import('../nostr/content')

    // YouTube: strips si, pp, feature, utm_* while preserving v, t, list, index, #fragment
    expect(cleanTrackingUrl('https://youtu.be/dQw4w9WgXcQ?si=VIPrYOD3d-K0EoFP')).toEqual({
      url: 'https://youtu.be/dQw4w9WgXcQ',
      removedParams: ['si'],
    })
    expect(
      cleanTrackingUrl(
        'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s&si=abc123&feature=shared#chapter',
      ).url,
    ).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s#chapter')
    expect(
      cleanTrackingUrl(
        'https://www.youtube.com/playlist?list=PL123&index=4&si=trackme',
      ).url,
    ).toBe('https://www.youtube.com/playlist?list=PL123&index=4')
    expect(
      cleanTrackingUrl('https://www.youtube.com/@firewisp?si=VIPrYOD3d-K0EoFP').url,
    ).toBe('https://www.youtube.com/@firewisp')

    // Spotify, X/Twitter, Instagram, Reddit, TikTok, Amazon, Substack, Apple, SoundCloud, global UTMs
    expect(
      cleanTrackingUrl('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC?si=deadbeef').url,
    ).toBe('https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC')
    expect(
      cleanTrackingUrl('https://x.com/jack/status/20?s=46&t=abcdef123').url,
    ).toBe('https://x.com/jack/status/20')
    expect(
      cleanTrackingUrl('https://www.instagram.com/p/C123/?img_index=2&igsh=MzRlODBiNWFlZA==').url,
    ).toBe('https://www.instagram.com/p/C123/?img_index=2')
    expect(
      cleanTrackingUrl('https://www.reddit.com/r/nostr/comments/abc/title/?context=3&rdt=12345&share_id=xyz').url,
    ).toBe('https://www.reddit.com/r/nostr/comments/abc/title/?context=3')
    expect(
      cleanTrackingUrl('https://www.amazon.com/dp/B012345678?th=1&psc=1&tag=aff-20&pf_rd_p=abc').url,
    ).toBe('https://www.amazon.com/dp/B012345678?th=1&psc=1')
    expect(
      cleanTrackingUrl('https://example.substack.com/p/post-slug?r=1a2b&utm_source=substack&utm_medium=email').url,
    ).toBe('https://example.substack.com/p/post-slug')
    expect(
      cleanTrackingUrl('https://music.apple.com/us/album/foo/123?i=456&itsct=music_box_link&at=100').url,
    ).toBe('https://music.apple.com/us/album/foo/123?i=456')

    // Anti-breakage: presigned URLs, OAuth callbacks, Medium friend links, X search queries untouched
    const s3 = 'https://cdn.example.com/file.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=deadbeef&utm_source=test'
    expect(cleanTrackingUrl(s3)).toEqual({ url: s3, removedParams: [] })

    const oauth = 'https://example.com/oauth/callback?code=123&state=xyz&fbclid=bad'
    expect(cleanTrackingUrl(oauth)).toEqual({ url: oauth, removedParams: [] })

    const mediumFriend = 'https://medium.com/@author/story-123?sk=friendtoken123&source=email'
    expect(cleanTrackingUrl(mediumFriend).url).toBe('https://medium.com/@author/story-123?sk=friendtoken123')

    const xSearch = 'https://x.com/search?q=nostr&src=typed_query&s=09'
    expect(cleanTrackingUrl(xSearch).url).toBe('https://x.com/search?q=nostr&src=typed_query')

    // AT Internet / Piano Analytics params used by news outlets (e.g. BBC)
    expect(
      cleanTrackingUrl(
        'https://www.bbc.com/news/articles/c123?at_medium=RSS&at_campaign=KARANGA&at_custom1=foo&xtor=AL-72',
      ).url,
    ).toBe('https://www.bbc.com/news/articles/c123')

    // Multi-line text cleaning preserves punctuation & leaves clean links byte-identical
    const rawNote =
      'Watch (https://youtu.be/dQw4w9WgXcQ?si=VIPrYOD3d-K0EoFP) and read https://nostr.com/guide?foo=bar!'
    const stripped = stripTrackingParamsInText(rawNote)
    expect(stripped.text).toBe(
      'Watch (https://youtu.be/dQw4w9WgXcQ) and read https://nostr.com/guide?foo=bar!',
    )
    expect(stripped.removedParams).toEqual(['si'])

    // Incoming parseNoteContent also strips trackers on non-card links
    const parsed = parseNoteContent({
      content: 'Channel https://www.youtube.com/@firewisp?si=VIPrYOD3d-K0EoFP and https://example.com/news?fbclid=123',
      tags: [],
    })
    const links = parsed.segments.filter((s) => s.type === 'link')
    expect(links.map((l) => l.url)).toEqual([
      'https://www.youtube.com/@firewisp',
      'https://example.com/news',
    ])
  })

  it('filters Search people and notes strictly by NIP-51 list membership (Phase C)', async () => {
    const { filterEventsForSearch, matchProfilesLocally } = await import('../nostr/profileSearch')

    const pkMember = 'a'.repeat(64)
    const pkOther = 'b'.repeat(64)
    const allowed = new Set([pkMember])

    const profiles = {
      [pkMember]: { display_name: 'Alice Sparks', name: 'alice', nip05: 'alice@firewisp.de' },
      [pkOther]: { display_name: 'Alice Outside', name: 'alice2', nip05: 'alice@other.example' },
    }

    const allHits = matchProfilesLocally('alice', profiles)
    expect(allHits.map((h) => h.pubkey)).toEqual([pkMember, pkOther])

    const listHits = matchProfilesLocally('alice', profiles, allowed)
    expect(listHits.map((h) => h.pubkey)).toEqual([pkMember])
    expect(matchProfilesLocally('#nostr', profiles)).toEqual([])

    const evOld = {
      id: '1'.repeat(64),
      kind: 1,
      pubkey: pkMember,
      created_at: 100,
      tags: [['t', 'nostr']],
      content: 'Building Lightning tools #nostr',
      sig: '0'.repeat(128),
    }
    const evNew = {
      id: '2'.repeat(64),
      kind: 1,
      pubkey: pkMember,
      created_at: 200,
      tags: [],
      content: 'Another lightning update today',
      sig: '0'.repeat(128),
    }
    const evStranger = {
      id: '3'.repeat(64),
      kind: 1,
      pubkey: pkOther,
      created_at: 300,
      tags: [['t', 'nostr']],
      content: 'Lightning update from outside the list',
      sig: '0'.repeat(128),
    }

    // Strict list gate excludes stranger even if content & created_at match
    const filteredText = filterEventsForSearch([evOld, evNew, evStranger, evNew], 'lightning', allowed)
    expect(filteredText.map((e) => e.id)).toEqual([evNew.id, evOld.id])

    const filteredTag = filterEventsForSearch([evOld, evNew, evStranger], '#nostr', allowed)
    expect(filteredTag.map((e) => e.id)).toEqual([evOld.id])
  })

  it('parses, validates, encrypts, caps, and manages NIP-51 kind 30002/30003/30015 sets (Phase D)', async () => {
    const {
      KIND_BOOKMARK_SET,
      KIND_INTEREST_SET,
      KIND_RELAY_SET,
      buildNip51SetDeletionTags,
      buildUpdatedNip51SetPayload,
      capActiveRelaySetUrls,
      getCustomFeedStorageKey,
      isAnyCustomFeedKey,
      isInterestFeedKey,
      isRelaySetFeedKey,
      makeInterestFeedKey,
      makeRelaySetFeedKey,
      normalizeNip51SetItem,
      parseNip51SetEvent,
    } = await import('../nostr/nip51Sets')

    const pk = 'a'.repeat(64)
    const noteId = 'b'.repeat(64)

    // Strict item validation
    expect(normalizeNip51SetItem(KIND_BOOKMARK_SET, noteId.toUpperCase())).toBe(noteId)
    expect(normalizeNip51SetItem(KIND_BOOKMARK_SET, 'bad-id')).toBeNull()
    expect(normalizeNip51SetItem(KIND_INTEREST_SET, ' #Nostr-Dev ')).toBe('nostr-dev')
    expect(normalizeNip51SetItem(KIND_INTEREST_SET, 'has spaces!')).toBeNull()
    expect(normalizeNip51SetItem(KIND_RELAY_SET, 'wss://nos.lol/')).toBe('wss://nos.lol')
    expect(normalizeNip51SetItem(KIND_RELAY_SET, 'ws://insecure.example')).toBeNull()
    expect(normalizeNip51SetItem(KIND_RELAY_SET, 'wss://192.168.1.10')).toBeNull()
    expect(normalizeNip51SetItem(KIND_RELAY_SET, 'wss://127.0.0.1:8080')).toBeNull()

    // Active relay-set cap <= 8 & SSRF filter
    const tenRelays = [
      'wss://nos.lol',
      'ws://bad.example',
      'wss://192.168.1.5',
      'wss://r1.example.com',
      'wss://r2.example.com',
      'wss://r3.example.com',
      'wss://r4.example.com',
      'wss://r5.example.com',
      'wss://r6.example.com',
      'wss://r7.example.com',
      'wss://r8.example.com',
      'wss://r9.example.com',
    ]
    const capped = capActiveRelaySetUrls(tenRelays)
    expect(capped).toHaveLength(8)
    expect(capped[0]).toBe('wss://nos.lol')
    expect(capped[7]).toBe('wss://r7.example.com')

    // Reject app-state / dTag
    expect(
      parseNip51SetEvent({
        id: '1'.repeat(64),
        kind: KIND_BOOKMARK_SET,
        pubkey: pk,
        created_at: 1795700000,
        content: '',
        tags: [['d', 'app/state']],
      }),
    ).toBeNull()

    // Preserve unknown / `a` tags in Bookmark set
    const builtBookmark = buildUpdatedNip51SetPayload({
      kind: KIND_BOOKMARK_SET,
      dTag: 'reading',
      title: 'Reading List',
      items: [noteId, 'bad'],
      isPrivate: false,
      basePublicTags: [
        ['d', 'reading'],
        ['a', `30023:${pk}:article-1`],
      ],
    })
    expect(builtBookmark.publicTags).toContainEqual(['a', `30023:${pk}:article-1`])
    expect(builtBookmark.publicTags.filter((t) => t[0] === 'e')).toEqual([['e', noteId]])

    // Fail-closed on locked set
    expect(() =>
      buildUpdatedNip51SetPayload({
        kind: KIND_INTEREST_SET,
        dTag: 'p-1234567890ab',
        title: 'Locked',
        items: ['bitcoin'],
        isPrivate: true,
        isLocked: true,
      }),
    ).toThrow()

    // Feed keys & storage keys
    expect(isInterestFeedKey(makeInterestFeedKey('tech'))).toBe(true)
    expect(isRelaySetFeedKey(makeRelaySetFeedKey('rel'))).toBe(true)
    expect(isAnyCustomFeedKey('interest:tech')).toBe(true)
    expect(isAnyCustomFeedKey('relayset:bad/slash')).toBe(false)
    expect(getCustomFeedStorageKey('list:friends')).toBe('friends')
    expect(getCustomFeedStorageKey('interest:tech')).toBe('interest:tech')
    expect(getCustomFeedStorageKey('relayset:rel')).toBe('relayset:rel')

    // Store CRUD + Settings pin/sidebar cleanup on deletion
    const { useAuthStore } = await import('../store/useAuthStore')
    const { useListsStore } = await import('../store/useListsStore')
    const { useSettingsStore } = await import('../store/useSettingsStore')
    const { useNostrStore } = await import('../store/useNostrStore')
    const { nostrPool } = await import('../nostr/pool')

    const prevAuth = useAuthStore.getState()
    const prevSettings = useSettingsStore.getState()
    const prevNostr = useNostrStore.getState()
    const origPublish = nostrPool.publish.bind(nostrPool)
    const signer = new LocalKeySigner(generateSecretKey())

    try {
      useListsStore.getState().resetLists()
      useAuthStore.setState({ signer, pubkey: signer.pubkey, method: 'local' })
      useSettingsStore.setState({
        relays: [{ url: 'wss://relay.firewisp.de', read: true, write: true }],
        pinnedListTabs: [],
        sidebarFeedMode: 'trending',
      })
      nostrPool.publish = (async (relays) =>
        relays.map((relay) => ({ relay, ok: true }))) as typeof nostrPool.publish

      const intSet = await useListsStore.getState().createItemSet(KIND_INTEREST_SET, 'Bitcoin Dev', false)
      expect(intSet).not.toBeNull()
      await useListsStore.getState().addItemToSet(KIND_INTEREST_SET, intSet!.dTag, '#Lightning')
      expect(useListsStore.getState().interestSets[intSet!.dTag].items).toEqual(['lightning'])

      const feedKey = makeInterestFeedKey(intSet!.dTag)
      useSettingsStore.getState().togglePinnedListTab(feedKey)
      useSettingsStore.getState().setSidebarFeedMode(feedKey)
      useNostrStore.getState().setActiveFeedTab(feedKey)
      expect(useSettingsStore.getState().pinnedListTabs).toContain(feedKey)
      expect(useSettingsStore.getState().sidebarFeedMode).toBe(feedKey)

      const delTags = buildNip51SetDeletionTags(KIND_INTEREST_SET, signer.pubkey, intSet!.dTag)
      expect(delTags).toContainEqual(['k', String(KIND_INTEREST_SET)])

      await useListsStore.getState().deleteItemSet(KIND_INTEREST_SET, intSet!.dTag)
      expect(useListsStore.getState().interestSets[intSet!.dTag]).toBeUndefined()
      expect(useSettingsStore.getState().pinnedListTabs).not.toContain(feedKey)
      expect(useSettingsStore.getState().sidebarFeedMode).toBe('trending')
      expect(useNostrStore.getState().activeFeedTab).toBe('foryou')
    } finally {
      nostrPool.publish = origPublish
      useListsStore.getState().resetLists()
      useSettingsStore.setState({
        pinnedListTabs: prevSettings.pinnedListTabs,
        sidebarFeedMode: prevSettings.sidebarFeedMode,
        relays: prevSettings.relays,
      })
      useNostrStore.setState({ activeFeedTab: prevNostr.activeFeedTab })
      useAuthStore.setState({
        signer: prevAuth.signer,
        pubkey: prevAuth.pubkey,
        method: prevAuth.method,
      })
      signer.destroy()
    }
  })

  it('tracks and publishes per-emoji NIP-25 quick reactions safely', async () => {
    const { normalizeReactionEmoji, useNostrStore } = await import('../store/useNostrStore')
    const { useAuthStore } = await import('../store/useAuthStore')
    const { useSettingsStore } = await import('../store/useSettingsStore')
    const { nostrPool } = await import('../nostr/pool')

    expect(normalizeReactionEmoji('')).toBe('+')
    expect(normalizeReactionEmoji('+')).toBe('+')
    expect(normalizeReactionEmoji('❤️')).toBe('+')
    expect(normalizeReactionEmoji('-')).toBeNull()
    expect(normalizeReactionEmoji('😂')).toBe('😂')
    expect(normalizeReactionEmoji('🚀')).toBe('🚀')
    expect(normalizeReactionEmoji('😢')).toBe('😢')
    expect(normalizeReactionEmoji('OMG')).toBe('OMG')
    expect(normalizeReactionEmoji('OMFG')).toBe('OMFG')
    expect(normalizeReactionEmoji('LFG')).toBe('LFG')
    expect(normalizeReactionEmoji('WAGMI')).toBe('WAGMI')
    expect(normalizeReactionEmoji('NGMI')).toBe('NGMI')

    const prevAuth = useAuthStore.getState()
    const prevSettings = useSettingsStore.getState()
    const origPublish = nostrPool.publish.bind(nostrPool)
    const signer = new LocalKeySigner(generateSecretKey())
    const published: Array<{ content: string; tags: string[][] }> = []

    const targetId = 'e'.repeat(64)
    const targetEv = {
      id: targetId,
      kind: 1,
      pubkey: 'b'.repeat(64),
      created_at: 1795700000,
      tags: [],
      content: 'gm',
      sig: '0'.repeat(128),
    }

    try {
      useAuthStore.setState({ signer, pubkey: signer.pubkey, method: 'local' })
      useSettingsStore.setState({
        reactionPowEnabled: false,
        reactionPowBits: 0,
        relays: [{ url: 'wss://relay.firewisp.de', read: true, write: true }],
      })
      nostrPool.publish = (async (relays, ev) => {
        published.push({ content: ev.content, tags: ev.tags })
        return relays.map((relay) => ({ relay, ok: true }))
      }) as typeof nostrPool.publish

      await useNostrStore.getState().toggleLike(targetEv, '🚀')
      await useNostrStore.getState().toggleLike(targetEv, '🚀') // duplicate prevented
      await useNostrStore.getState().toggleLike(targetEv, '😂')
      await useNostrStore.getState().toggleLike(targetEv, '+')

      expect(published.map((p) => p.content)).toEqual(['🚀', '😂', '+'])
      expect(published[0].tags).toContainEqual(['k', '1'])
      expect(useNostrStore.getState().reactionCounts[targetId]).toBe(3)
      expect(useNostrStore.getState().reactionEmojiCounts[targetId]).toEqual({
        '🚀': 1,
        '😂': 1,
        '+': 1,
      })
      expect(useNostrStore.getState().userReactions[targetId]).toEqual({
        '🚀': true,
        '😂': true,
        '+': true,
      })
      expect(useNostrStore.getState().userLiked[targetId]).toBe(true)

      useNostrStore.getState().resetUserState()
      expect(useNostrStore.getState().userReactions).toEqual({})
      expect(useNostrStore.getState().userLiked).toEqual({})
    } finally {
      nostrPool.publish = origPublish
      useAuthStore.setState({
        signer: prevAuth.signer,
        pubkey: prevAuth.pubkey,
        method: prevAuth.method,
      })
      useSettingsStore.setState({
        reactionPowEnabled: prevSettings.reactionPowEnabled,
        reactionPowBits: prevSettings.reactionPowBits,
        relays: prevSettings.relays,
      })
      signer.destroy()
    }
  })

  it('normalizes NIP-30 custom emoji reactions, attaches emoji tags on publish, and sanitizes remote emoji URLs', async () => {
    const { normalizeReactionEmoji, useNostrStore } = await import('../store/useNostrStore')
    const { useAuthStore } = await import('../store/useAuthStore')
    const { useSettingsStore } = await import('../store/useSettingsStore')
    const { nostrPool } = await import('../nostr/pool')

    expect(normalizeReactionEmoji(':GG:')).toBe(':gg:')
    expect(normalizeReactionEmoji(' :Wisp_Orange: ')).toBe(':wisp_orange:')
    expect(normalizeReactionEmoji(':lightning_bolt_zap_emote:')).toBe(':lightning_bolt_zap_emote:')

    expect(getBuiltinEmoteByKey(':gg:')?.localSrc).toBe('/emotes/gg.png')
    expect(getBuiltinEmoteByKey(':fw_maxi:')?.localSrc).toBe('/emotes/webp/maxi.webp')
    expect(getBuiltinEmoteByKey(':fw_ohboy:')?.publicUrl).toBe(
      'https://firewisp.de/emotes/webp/ohboy.webp',
    )
    expect(getBuiltinEmoteByKey(':fw_bigredheart:')?.localSrc).toBe(
      '/emotes/webp/bigredheart.webp',
    )
    expect(getBuiltinEmoteByKey(':fw_gm:')?.publicUrl).toBe(
      'https://firewisp.de/emotes/webp/gm.webp',
    )
    expect(CUSTOM_REACTION_EMOTES).toHaveLength(34)
    expect(CUSTOM_REACTION_EMOTES.every((e) => e.shortcode.startsWith('fw_'))).toBe(true)
    expect(CUSTOM_REACTION_EMOTES.some((e) => e.shortcode.startsWith('wisp_'))).toBe(false)
    expect(CUSTOM_REACTION_EMOTES.some((e) => e.shortcode.startsWith('dogtoshi_'))).toBe(false)

    // Valid remote HTTPS NIP-30 URL is preserved; insecure/LAN URLs are rejected
    expect(
      extractNip30EmojiUrl([['emoji', 'pepe', 'https://cdn.example.com/pepe.png']], ':pepe:'),
    ).toBe('https://cdn.example.com/pepe.png')
    expect(
      extractNip30EmojiUrl([['emoji', 'pepe', 'http://cdn.example.com/pepe.png']], ':pepe:'),
    ).toBeNull()
    expect(
      extractNip30EmojiUrl([['emoji', 'pepe', 'https://127.0.0.1/pepe.png']], ':pepe:'),
    ).toBeNull()
    expect(
      extractNip30EmojiUrl([['emoji', 'pepe', 'https://192.168.1.10/pepe.png']], ':pepe:'),
    ).toBeNull()
    expect(
      extractNip30EmojiUrl([['emoji', 'pepe', 'javascript:alert(1)']], ':pepe:'),
    ).toBeNull()

    // Built-in & legacy emotes always resolve locally even if a remote tag tries to override their URL
    expect(
      resolveReactionEmoteSrc(':gg:', [['emoji', 'gg', 'https://evil.example/spoof.png']]),
    ).toBe('/emotes/gg.png')
    expect(
      resolveReactionEmoteSrc(':wisp_orange:', [
        ['emoji', 'wisp_orange', 'https://evil.example/spoof.png'],
      ]),
    ).toBe('/emotes/wisp_orange.png')
    expect(
      resolveReactionEmoteSrc(':pepe:', [['emoji', 'pepe', 'https://cdn.example.com/pepe.png']]),
    ).toBe('https://cdn.example.com/pepe.png')

    const prevAuth = useAuthStore.getState()
    const prevSettings = useSettingsStore.getState()
    const origPublish = nostrPool.publish.bind(nostrPool)
    const signer = new LocalKeySigner(generateSecretKey())
    const published: Array<{ content: string; tags: string[][] }> = []

    const targetId = 'd'.repeat(64)
    const targetEv = {
      id: targetId,
      kind: 1,
      pubkey: 'b'.repeat(64),
      created_at: 1795700010,
      tags: [],
      content: 'gm custom emotes',
      sig: '0'.repeat(128),
    }

    try {
      useAuthStore.setState({ signer, pubkey: signer.pubkey, method: 'local' })
      useSettingsStore.setState({
        reactionPowEnabled: false,
        reactionPowBits: 0,
        relays: [{ url: 'wss://relay.firewisp.de', read: true, write: true }],
      })
      nostrPool.publish = (async (relays, ev) => {
        published.push({ content: ev.content, tags: ev.tags })
        return relays.map((relay) => ({ relay, ok: true }))
      }) as typeof nostrPool.publish

      await useNostrStore.getState().toggleLike(targetEv, ':wisp_orange:')
      expect(published[0].content).toBe(':wisp_orange:')
      expect(published[0].tags).toContainEqual([
        'emoji',
        'wisp_orange',
        'https://firewisp.de/emotes/wisp_orange.png',
      ])
      expect(useNostrStore.getState().reactionEmojiCounts[targetId][':wisp_orange:']).toBe(1)
      expect(useNostrStore.getState().reactionEmojiUrls[targetId][':wisp_orange:']).toBe(
        '/emotes/wisp_orange.png',
      )

      // Ingest a remote third-party NIP-30 reaction (without valid sig check needed? ingestEvent verifies sig!)
      const remoteSk = generateSecretKey()
      const remoteReaction = finalizeEvent(
        {
          kind: 7,
          created_at: 1795700020,
          tags: [
            ['e', targetId],
            ['p', targetEv.pubkey],
            ['emoji', 'party_parrots', 'https://media.example.org/parrot.png'],
          ],
          content: ':party_parrots:',
        },
        remoteSk,
      )
      useNostrStore.getState().ingestEvent(remoteReaction)
      expect(useNostrStore.getState().reactionEmojiCounts[targetId][':party_parrots:']).toBe(1)
      expect(useNostrStore.getState().reactionEmojiUrls[targetId][':party_parrots:']).toBe(
        'https://media.example.org/parrot.png',
      )

      // Remote NIP-30 reaction with unsafe LAN URL still increments count cleanly, without storing unsafe URL
      const unsafeReaction = finalizeEvent(
        {
          kind: 7,
          created_at: 1795700025,
          tags: [
            ['e', targetId],
            ['p', targetEv.pubkey],
            ['emoji', 'ssrf_probe', 'https://192.168.0.1/probe.png'],
          ],
          content: ':ssrf_probe:',
        },
        remoteSk,
      )
      useNostrStore.getState().ingestEvent(unsafeReaction)
      expect(useNostrStore.getState().reactionEmojiCounts[targetId][':ssrf_probe:']).toBe(1)
      expect(useNostrStore.getState().reactionEmojiUrls[targetId][':ssrf_probe:']).toBeUndefined()

      // Tolerate leading/trailing colons in tag[1], dot shortcodes, and single-tag fallback
      expect(
        extractNip30EmojiUrl(
          [['emoji', ':funkycat:', 'https://cdn.example.org/funky.gif']],
          ':funkycat:',
        ),
      ).toBe('https://cdn.example.org/funky.gif')
      expect(
        extractNip30EmojiUrl(
          [['emoji', 'emoji.20', 'https://cdn.example.org/e20.png']],
          ':emoji.20:',
        ),
      ).toBe('https://cdn.example.org/e20.png')
      // Reject unrelated shortcodes and insecure HTTP URLs
      expect(
        extractNip30EmojiUrl(
          [['emoji', 'legacy_tag', 'https://cdn.example.org/chip.png']],
          ':chip:',
        ),
      ).toBeNull()
      expect(
        extractNip30EmojiUrl(
          [['emoji', 'chip', 'http://cdn.example.org/insecure.png']],
          ':chip:',
        ),
      ).toBeNull()
    } finally {
      nostrPool.publish = origPublish
      useAuthStore.setState({
        signer: prevAuth.signer,
        pubkey: prevAuth.pubkey,
        method: prevAuth.method,
      })
      useSettingsStore.setState({
        reactionPowEnabled: prevSettings.reactionPowEnabled,
        reactionPowBits: prevSettings.reactionPowBits,
        relays: prevSettings.relays,
      })
      signer.destroy()
    }
  })

  it('tracks active audio source labels for Global Audio sidebar marquee', async () => {
    const {
      formatAudioSourceLabel,
      getActiveSoundSourceLabel,
      hasActiveSoundPlaying,
      reportVideoSoundActive,
    } = await import('../mediaAudio')

    expect(formatAudioSourceLabel('NoGood Radio', "NoGood's stream", 'https://cdn.example/s.m3u8')).toBe(
      "NoGood Radio — NoGood's stream",
    )
    expect(formatAudioSourceLabel('Alice', 'Alice', 'https://cdn.example/s.m3u8')).toBe('Alice')
    expect(formatAudioSourceLabel('', '', 'https://media.firewisp.de/clip.mp4')).toBe('media.firewisp.de')

    const mockVideo = { paused: false, muted: false } as unknown as HTMLVideoElement
    reportVideoSoundActive(mockVideo, true, 'NoGood Radio — Chill Beats')
    expect(hasActiveSoundPlaying()).toBe(true)
    expect(getActiveSoundSourceLabel()).toBe('NoGood Radio — Chill Beats')

    reportVideoSoundActive(mockVideo, true, 'Alice — Live Jam')
    expect(getActiveSoundSourceLabel()).toBe('Alice — Live Jam')

    reportVideoSoundActive(mockVideo, false)
    expect(hasActiveSoundPlaying()).toBe(false)
    expect(getActiveSoundSourceLabel()).toBeNull()

    expect(
      formatAudioSourceLabel(
        'NoGood ✌️',
        'NoGood Radio — NoGood Radio',
        'https://cdn.example/s.m3u8',
      ),
    ).toBe('NoGood ✌️ — NoGood Radio')
    expect(formatAudioSourceLabel('Alice', 'Alice — Chill Set', 'https://cdn.example/s.m3u8')).toBe(
      'Alice — Chill Set',
    )
  })

  it('parses song.link / album.link URLs into YouTube or iTunes cards and rejects invalid/spoofed URLs', async () => {
    const { extractSongLink } = await import('../nostr/songLink')
    const { parseNoteContent } = await import('../nostr/content')

    const ytSong = extractSongLink('https://song.link/y/20t-IZZztOk')
    expect(ytSong?.youtubeRef?.videoId).toBe('20t-IZZztOk')

    const itunesSong = extractSongLink('https://song.link/us/i/1053825088')
    expect(itunesSong).toEqual({
      url: 'https://song.link/us/i/1053825088',
      host: 'song.link',
      itunesTrackId: '1053825088',
    })

    expect(extractSongLink('https://song.link/about')).toBeNull()
    expect(extractSongLink('https://odesli.co/embed/?url=https://song.link/i/1053825088')).toBeNull()
    expect(extractSongLink('https://user:pass@song.link/i/1053825088')).toBeNull()
    expect(extractSongLink('https://song.link.evil.example/i/1053825088')).toBeNull()

    const parsed = parseNoteContent({
      content: 'Spin this https://song.link/us/i/1053825088 and watch https://song.link/y/20t-IZZztOk',
      tags: [],
    })
    expect(parsed.songLinks).toHaveLength(1)
    expect(parsed.songLinks[0].itunesTrackId).toBe('1053825088')
    expect(parsed.youtube).toHaveLength(1)
    expect(parsed.youtube[0].videoId).toBe('20t-IZZztOk')
  })

  it('preserves existing private follow-set members when editing public members', async () => {
    const { buildUpdatedFollowSetPayload } = await import('../nostr/followSets')
    const pubA = 'a'.repeat(64)
    const privB = 'b'.repeat(64)
    const payload = buildUpdatedFollowSetPayload({
      dTag: 'mix',
      title: 'Mix List',
      members: [pubA, privB],
      isPrivate: false,
      existingPrivateMembers: [privB],
    })
    expect(payload.publicTags).toContainEqual(['p', pubA])
    expect(payload.publicTags).not.toContainEqual(['p', privB])
    expect(payload.privateTags).toContainEqual(['p', privB])
  })

  it('enforces mainnet bolt11 parsing and fail-closed live zap validation', async () => {
    const { parseBolt11AmountSats } = await import('../nostr/nip57')
    const { parseLiveZapReceipt } = await import('../nostr/zapsFeed')

    expect(parseBolt11AmountSats(encodeBolt11ForTests({ amountMsats: 1_000_000 }))).toBe(1000)
    expect(parseBolt11AmountSats(encodeBolt11ForTests({ amountMsats: 1_000_000, hrpPrefix: 'lntb' }))).toBeNull()
    expect(parseBolt11AmountSats(encodeBolt11ForTests({ amountMsats: 1_000_000, hrpPrefix: 'lnbcrt' }))).toBeNull()

    const invalidReceipt = {
      id: '1'.repeat(64),
      kind: 9735,
      pubkey: '2'.repeat(64),
      created_at: 1_700_000_000,
      content: '',
      sig: '0'.repeat(128),
      tags: [
        ['p', '3'.repeat(64)],
        ['bolt11', 'lntb10u1p000000'],
      ],
    }
    expect(parseLiveZapReceipt(invalidReceipt)).toBeNull()
  })

  it('enforces hashtag token boundaries in profileSearch', async () => {
    const { filterEventsForSearch } = await import('../nostr/profileSearch')
    const makeEv = (id: string, content: string) => ({
      id,
      kind: 1,
      pubkey: 'a'.repeat(64),
      created_at: 1_700_000_000,
      content,
      tags: [] as string[][],
      sig: '0'.repeat(128),
    })
    const evMatch = makeEv('1'.repeat(64), 'Stacking #btc today')
    const evPrefixOnly = makeEv('2'.repeat(64), 'Using #btcpay server')
    const filtered = filterEventsForSearch([evPrefixOnly, evMatch], '#btc')
    expect(filtered.map((e) => e.id)).toEqual([evMatch.id])
  })

  it('supports optional zapped feed mode in settings and store state', async () => {
    const { useSettingsStore } = await import('../store/useSettingsStore')
    const { useNostrStore } = await import('../store/useNostrStore')

    const prevMode = useSettingsStore.getState().sidebarFeedMode
    const prevShow = useSettingsStore.getState().showZappedTab
    try {
      useSettingsStore.getState().setSidebarFeedMode('zapped')
      useSettingsStore.getState().setShowZappedTab(true)
      expect(useSettingsStore.getState().sidebarFeedMode).toBe('zapped')
      expect(useSettingsStore.getState().showZappedTab).toBe(true)

      useNostrStore.setState({ zappedFeedIds: ['note-z1'] })
      useNostrStore.getState().clearFeedTab('zapped')
      expect(useNostrStore.getState().zappedFeedIds).toEqual([])
    } finally {
      useSettingsStore.getState().setSidebarFeedMode(prevMode)
      useSettingsStore.getState().setShowZappedTab(prevShow)
    }
  })

  it('defaults For You modular toggles cleanly and updates them in settings store', async () => {
    const { useSettingsStore } = await import('../store/useSettingsStore')
    const prevFollows = useSettingsStore.getState().forYouIncludeFollows
    const prevExtended = useSettingsStore.getState().forYouIncludeExtended
    const prevTopics = useSettingsStore.getState().forYouIncludeTopics
    const prevWotZapped = useSettingsStore.getState().forYouIncludeWotZapped
    const prevTrending = useSettingsStore.getState().forYouIncludeTrending
    try {
      expect(useSettingsStore.getState().forYouIncludeFollows).toBe(true)
      expect(useSettingsStore.getState().forYouIncludeExtended).toBe(true)
      expect(useSettingsStore.getState().forYouIncludeTopics).toBe(false)
      expect(useSettingsStore.getState().forYouIncludeWotZapped).toBe(true)
      expect(useSettingsStore.getState().forYouIncludeTrending).toBe(true)

      useSettingsStore.getState().setForYouIncludeFollows(false)
      useSettingsStore.getState().setForYouIncludeExtended(false)
      useSettingsStore.getState().setForYouIncludeTopics(true)
      useSettingsStore.getState().setForYouIncludeWotZapped(false)
      useSettingsStore.getState().setForYouIncludeTrending(false)

      expect(useSettingsStore.getState().forYouIncludeFollows).toBe(false)
      expect(useSettingsStore.getState().forYouIncludeExtended).toBe(false)
      expect(useSettingsStore.getState().forYouIncludeTopics).toBe(true)
      expect(useSettingsStore.getState().forYouIncludeWotZapped).toBe(false)
      expect(useSettingsStore.getState().forYouIncludeTrending).toBe(false)
    } finally {
      useSettingsStore.getState().setForYouIncludeFollows(prevFollows)
      useSettingsStore.getState().setForYouIncludeExtended(prevExtended)
      useSettingsStore.getState().setForYouIncludeTopics(prevTopics)
      useSettingsStore.getState().setForYouIncludeWotZapped(prevWotZapped)
      useSettingsStore.getState().setForYouIncludeTrending(prevTrending)
    }
  })

  it('builds, serializes, validates fail-closed WoT snapshots and NIP-85 assertions', async () => {
    const {
      buildWotGraphFromContactLists,
      getWotAuthorsForThreshold,
      evaluateWotStatus,
      serializeWotSnapshot,
      parseWotSnapshotJson,
      parseNip85AssertionEvent,
      KIND_NIP85_USER_ASSERTION,
    } = await import('../nostr/wot')
    const { useSettingsStore } = await import('../store/useSettingsStore')

    const owner = 'a'.repeat(64)
    const f1 = '1'.repeat(64)
    const f2 = '2'.repeat(64)
    const f3 = '3'.repeat(64)
    const hop2Hot = 'b'.repeat(64)
    const hop2Weak = 'c'.repeat(64)
    const nip85Only = 'd'.repeat(64)

    const contacts = [
      {
        id: 'e1'.padEnd(64, '0'),
        kind: 3,
        pubkey: f1,
        created_at: 100,
        content: '',
        sig: '0'.repeat(128),
        tags: [
          ['p', hop2Hot],
          ['p', hop2Weak],
          ['p', f2], // direct follow must be excluded from hop-2
          ['p', owner], // owner must be excluded from hop-2
        ],
      },
      {
        id: 'e2'.padEnd(64, '0'),
        kind: 3,
        pubkey: f2,
        created_at: 200,
        content: '',
        sig: '0'.repeat(128),
        tags: [
          ['p', hop2Hot],
          ['p', hop2Hot], // duplicate inside same follow list counts once
        ],
      },
      {
        id: 'e3'.padEnd(64, '0'),
        kind: 3,
        pubkey: f3,
        created_at: 300,
        content: '',
        sig: '0'.repeat(128),
        tags: [['p', hop2Hot]],
      },
    ]

    const snap = buildWotGraphFromContactLists({
      ownerPubkey: owner,
      follows: [f1, f2, f3],
      contactEvents: contacts,
    })

    expect(snap.followsCrawled).toBe(3)
    expect(snap.entries[owner]).toBeUndefined()
    expect(snap.entries[f2]).toBeUndefined()
    expect(snap.entries[hop2Hot]).toEqual({ vouches: 3, by: [f1, f2, f3] })
    expect(snap.entries[hop2Weak]).toEqual({ vouches: 1, by: [f1] })

    expect(getWotAuthorsForThreshold(snap.entries, 3)).toEqual([hop2Hot])
    expect(getWotAuthorsForThreshold(snap.entries, 1)).toEqual([hop2Hot, hop2Weak])

    // Snapshot round-trip and wrong-owner fail-closed rejection
    const json = serializeWotSnapshot(snap)
    expect(parseWotSnapshotJson(json, owner)?.entries[hop2Hot]?.vouches).toBe(3)
    expect(parseWotSnapshotJson(json, f1)).toBeNull()
    expect(parseWotSnapshotJson('{"version":2}', owner)).toBeNull()

    // NIP-85 assertion validation (rejects wrong provider, parses valid rank)
    const provider = 'e'.repeat(64)
    expect(
      parseNip85AssertionEvent(
        {
          kind: KIND_NIP85_USER_ASSERTION,
          pubkey: 'f'.repeat(64),
          created_at: 500,
          tags: [
            ['d', nip85Only],
            ['rank', '75'],
          ],
        },
        provider,
      ),
    ).toBeNull()

    const parsed85 = parseNip85AssertionEvent(
      {
        kind: KIND_NIP85_USER_ASSERTION,
        pubkey: provider,
        created_at: 500,
        tags: [
          ['d', nip85Only],
          ['rank', '75'],
        ],
      },
      provider,
    )
    expect(parsed85?.score.rank).toBe(75)

    // Fail-closed against 8-hop Sybil GrapeRank attacks: unvouched hop:null accounts
    // are NOT trusted by NIP-85 alone unless allowExternalNip85BeyondLocalWot is explicitly set.
    const evalBlockedByDefault = evaluateWotStatus({
      targetPubkey: nip85Only,
      myPubkey: owner,
      followsSet: new Set([f1, f2, f3]),
      entries: snap.entries,
      minVouches: 3,
      nip85Scores: parsed85 ? { [parsed85.targetPubkey]: parsed85.score } : undefined,
      nip85MinRank: 20,
    })
    expect(evalBlockedByDefault.trusted).toBe(false)
    expect(evalBlockedByDefault.nip85Rank).toBe(75)

    // Explicit opt-in still allows external NIP-85 beyond local WoT when not flagged
    const evalRes = evaluateWotStatus({
      targetPubkey: nip85Only,
      myPubkey: owner,
      followsSet: new Set([f1, f2, f3]),
      entries: snap.entries,
      minVouches: 3,
      nip85Scores: parsed85 ? { [parsed85.targetPubkey]: parsed85.score } : undefined,
      nip85MinRank: 20,
      allowExternalNip85BeyondLocalWot: true,
    })
    expect(evalRes.trusted).toBe(true)
    expect(evalRes.nip85Rank).toBe(75)

    // High-rank NIP-85 account flagged by >=3 reporters or >=10 muters is rejected fail-closed
    const parsedFlagged = parseNip85AssertionEvent(
      {
        kind: KIND_NIP85_USER_ASSERTION,
        pubkey: provider,
        created_at: 501,
        tags: [
          ['d', nip85Only],
          ['rank', '92'],
          ['reporters', '4'],
        ],
      },
      provider,
    )
    const evalFlagged = evaluateWotStatus({
      targetPubkey: nip85Only,
      myPubkey: owner,
      followsSet: new Set([f1, f2, f3]),
      entries: snap.entries,
      minVouches: 3,
      nip85Scores: parsedFlagged ? { [parsedFlagged.targetPubkey]: parsedFlagged.score } : undefined,
      nip85MinRank: 20,
      allowExternalNip85BeyondLocalWot: true,
    })
    expect(evalFlagged.trusted).toBe(false)
    expect(evalFlagged.nip85Flagged).toBe(true)

    // Real humans vouched by your local 2-hop follows stay trusted even if global strangers muted them on NIP-85
    const localVouchedPk = Object.keys(snap.entries).find((pk) => snap.entries[pk]!.vouches >= 2)
    expect(localVouchedPk).toBeTruthy()
    const evalHumanWithGlobalMutes = evaluateWotStatus({
      targetPubkey: localVouchedPk!,
      myPubkey: owner,
      followsSet: new Set([f1, f2, f3]),
      entries: snap.entries,
      minVouches: 2,
      nip85Scores: {
        [localVouchedPk!]: { rank: 40, updatedAt: 502, providerPubkey: provider, muters: 25 },
      },
      nip85MinRank: 20,
    })
    expect(evalHumanWithGlobalMutes.trusted).toBe(true)
    expect(evalHumanWithGlobalMutes.nip85Flagged).toBe(true)

    // Citrine localhost ws:// and NIP-85 provider pubkey validation in settings store
    expect(useSettingsStore.getState().setNip85RelayUrl('ws://127.0.0.1:4869')).toBe(true)
    expect(useSettingsStore.getState().setNip85RelayUrl('ws://192.168.1.50:4869')).toBe(false)
    expect(useSettingsStore.getState().setNip85ProviderPubkey(provider)).toBe(true)
    expect(useSettingsStore.getState().setNip85ProviderPubkey('not-a-pubkey')).toBe(false)
    useSettingsStore.getState().setNip85RelayUrl('')
    useSettingsStore.getState().setNip85ProviderPubkey('')
  })
})

describe('Nostr backup, .jsonl validation, media extraction & list recovery', () => {
  it('serializes, verifies fail-closed, extracts media URLs, and re-signs replaceable lists', async () => {
    const {
      serializeEventsToJsonl,
      parseJsonlBackup,
      resignReplaceableEventForRecovery,
    } = await import('../nostr/backup')

    const ownerSk = generateSecretKey()
    const ownerPk = getPublicKey(ownerSk)
    const foreignSk = generateSecretKey()

    const noteEv = finalizeEvent(
      {
        kind: 1,
        created_at: 1700000100,
        tags: [
          ['imeta', 'url https://blossom.example/pic.jpg', 'm image/jpeg'],
        ],
        content: 'Check this video https://cdn.example/clip.mp4 and ftp://bad.example/file.png',
      },
      ownerSk,
    )

    const followsEv = finalizeEvent(
      {
        kind: 3,
        created_at: 1700000200,
        tags: [
          ['p', getPublicKey(foreignSk)],
        ],
        content: '',
      },
      ownerSk,
    )

    const muteEv = finalizeEvent(
      {
        kind: 10000,
        created_at: 1700000250,
        tags: [['word', 'spam']],
        content: '',
      },
      ownerSk,
    )

    const foreignEv = finalizeEvent(
      {
        kind: 1,
        created_at: 1700000300,
        tags: [],
        content: 'someone else',
      },
      foreignSk,
    )

    const tamperedEv = { ...noteEv, content: 'tampered content' }

    const validJsonl = serializeEventsToJsonl([noteEv, followsEv, muteEv, noteEv])
    const combinedJsonl = [
      validJsonl.trim(),
      JSON.stringify(tamperedEv),
      JSON.stringify(foreignEv),
      '{not-json',
    ].join('\n')

    const summary = parseJsonlBackup(combinedJsonl, ownerPk)
    expect(summary.validCount).toBe(3)
    expect(summary.invalidSignatureCount).toBe(1)
    expect(summary.foreignAuthorCount).toBe(1)
    expect(summary.malformedLineCount).toBe(1)
    expect(summary.latestFollowsEvent?.id).toBe(followsEv.id)
    expect(summary.latestMuteEvent?.id).toBe(muteEv.id)
    expect(summary.mediaUrls).toContain('https://blossom.example/pic.jpg')
    expect(summary.mediaUrls).toContain('https://cdn.example/clip.mp4')
    expect(summary.mediaUrls.some((u) => u.startsWith('ftp://'))).toBe(false)

    // Recovery re-signing bumps timestamp past accidental newer overwrite and keeps valid sig
    const signer = new LocalKeySigner(ownerSk)
    const recoveredFollows = await resignReplaceableEventForRecovery(followsEv, signer, 1700005000)
    expect(recoveredFollows.kind).toBe(3)
    expect(recoveredFollows.created_at).toBe(1700005000)
    expect(recoveredFollows.tags).toEqual(followsEv.tags)
    expect(recoveredFollows.id).not.toBe(followsEv.id)

    await expect(resignReplaceableEventForRecovery(tamperedEv, signer, 1700005000)).rejects.toThrow()
  })
})

describe('Feed dropdown list overrides, hover preview positioning & settings', () => {
  it('auto-hides likely mute lists from feed dropdown while respecting explicit overrides', async () => {
    const {
      isLikelyMuteList,
      isListShownInFeedDropdown,
      useSettingsStore,
    } = await import('../store/useSettingsStore')

    expect(isLikelyMuteList('mute', 'Muted accounts')).toBe(true)
    expect(isLikelyMuteList('my-block-list', 'Random')).toBe(true)
    expect(isLikelyMuteList('bitcoin', 'Bitcoiners')).toBe(false)

    // Defaults: mute lists hidden, regular lists visible
    expect(isListShownInFeedDropdown('list:mute', 'mute', 'Muted', {})).toBe(false)
    expect(isListShownInFeedDropdown('list:devs', 'devs', 'Devs', {})).toBe(true)

    // Explicit toggles via store
    useSettingsStore.getState().toggleFeedDropdownListVisible('list:mute', 'mute', 'Muted')
    expect(
      isListShownInFeedDropdown(
        'list:mute',
        'mute',
        'Muted',
        useSettingsStore.getState().feedDropdownListOverrides,
      ),
    ).toBe(true)

    useSettingsStore.getState().toggleFeedDropdownListVisible('list:devs', 'devs', 'Devs')
    expect(
      isListShownInFeedDropdown(
        'list:devs',
        'devs',
        'Devs',
        useSettingsStore.getState().feedDropdownListOverrides,
      ),
    ).toBe(false)

    // Restore clean store state
    useSettingsStore.getState().setFeedDropdownListVisible('list:mute', false)
    useSettingsStore.getState().setFeedDropdownListVisible('list:devs', true)
  })

  it('positions profile hover preview card with bottom-edge flip, horizontal clamp, and store controls', async () => {
    const {
      computeHoverCardPosition,
      useProfileHoverStore,
    } = await import('../store/useProfileHoverStore')
    const { useSettingsStore } = await import('../store/useSettingsStore')

    // Default below placement
    const below = computeHoverCardPosition(
      { top: 100, left: 80, right: 120, bottom: 140, width: 40, height: 40 },
      { width: 1280, height: 800 },
    )
    expect(below.placement).toBe('bottom')
    expect(below.top).toBe(148)
    expect(below.left).toBe(80)

    // Flip above near bottom edge & clamp right edge
    const flipped = computeHoverCardPosition(
      { top: 700, left: 1180, right: 1220, bottom: 740, width: 40, height: 40 },
      { width: 1280, height: 800 },
      { width: 312, height: 280 },
      12,
    )
    expect(flipped.placement).toBe('top')
    expect(flipped.top).toBe(700 - 8 - 280)
    expect(flipped.left).toBe(1280 - 312 - 12)

    // Settings toggle default true and toggles cleanly
    expect(useSettingsStore.getState().hoverProfilePreview).toBe(true)
    useSettingsStore.getState().setHoverProfilePreview(false)
    expect(useSettingsStore.getState().hoverProfilePreview).toBe(false)
    useSettingsStore.getState().setHoverProfilePreview(true)

    // Hover store closeImmediate resets active target cleanly
    useProfileHoverStore.getState().closeImmediate()
    expect(useProfileHoverStore.getState().pubkey).toBeNull()
  })
})

describe('Profile editor (kind 0) validation & custom-field preservation', () => {
  it('preserves third-party custom fields, validates unsafe URLs/handles, and bumps created_at monotonically', async () => {
    const {
      validateProfileEditDraft,
      countPreservedCustomFields,
      mergeProfileMetadataJson,
      buildProfileUpdateEvent,
    } = await import('../nostr/profileEdit')

    const sk = generateSecretKey()
    const pk = getPublicKey(sk)
    const existingEv = finalizeEvent(
      {
        kind: 0,
        created_at: 1794215666,
        tags: [['p', pk]],
        content: JSON.stringify({
          display_name: 'Old Name',
          displayName: 'Old Name',
          name: 'oldname',
          nip05: 'ptf@poster.place',
          lud16: 'mypathtofire@rizful.com',
          pronouns: 'Node Runner',
          xmr: '8A4SQjUpyvMLTVpyCe9Xty4SEhBkpKFwcNzMfFkzqnHcRmP9oKTjX8iGdXTfT2z9nuGKoWffYU6eZB6xGZybaQgRS3kEwHU',
          cryptocurrency_addresses: { monero: '8A4S...' },
        }),
      },
      sk,
    )

    expect(countPreservedCustomFields(existingEv.content)).toBe(3)

    // Validation blocks non-https URLs and malformed NIP-05 / lud16
    expect(
      validateProfileEditDraft({
        display_name: 'Steve',
        name: 'steve',
        about: 'Building Fire Wisp',
        picture: 'http://insecure.example/a.png',
        banner: '',
        nip05: 'steve@firewisp.de',
        lud16: 'mypathtofire@rizful.com',
        website: 'https://firewisp.de',
      }),
    ).toContain('https://')

    expect(
      validateProfileEditDraft({
        display_name: 'Steve',
        name: 'steve',
        about: '',
        picture: '',
        banner: '',
        nip05: 'not-valid-nip05',
        lud16: '',
        website: '',
      }),
    ).toContain('NIP-05')

    const cleanDraft = {
      display_name: 'Steve',
      name: 'steve',
      about: 'Builder of Fire Wisp',
      picture: 'https://blossom.mypathtofire.de/avatar.webp',
      banner: '',
      nip05: 'steve@firewisp.de',
      lud16: 'mypathtofire@rizful.com',
      website: 'https://firewisp.de',
    }
    expect(validateProfileEditDraft(cleanDraft)).toBeNull()

    const merged = mergeProfileMetadataJson(existingEv.content, cleanDraft)
    expect(merged.display_name).toBe('Steve')
    expect(merged.displayName).toBe('Steve')
    expect(merged.nip05).toBe('steve@firewisp.de')
    expect(merged.pronouns).toBe('Node Runner')
    expect(merged.xmr).toBe(
      '8A4SQjUpyvMLTVpyCe9Xty4SEhBkpKFwcNzMfFkzqnHcRmP9oKTjX8iGdXTfT2z9nuGKoWffYU6eZB6xGZybaQgRS3kEwHU',
    )
    expect(merged.cryptocurrency_addresses).toEqual({ monero: '8A4S...' })

    // Bumps timestamp strictly above existing created_at even if clock skew is older
    const unsigned = buildProfileUpdateEvent(existingEv, cleanDraft, pk, 1700000000)
    expect(unsigned.kind).toBe(0)
    expect(unsigned.created_at).toBe(1794215667)
    expect(unsigned.tags).toEqual([['p', pk]])
  })

  it('extracts r-tag audio links safely and parses kind-34139/36787 Nostr music naddr embeds', () => {
    const sk = generateSecretKey()
    const pk = getPublicKey(sk)
    const naddrAlbum = nip19.naddrEncode({
      kind: 34139,
      pubkey: pk,
      identifier: '9a92b49e',
      relays: ['wss://relay.primal.net'],
    })

    const note = finalizeEvent(
      {
        kind: 1,
        created_at: 1795788500,
        content: `Listening on Ostrify\n\nnostr:${naddrAlbum}`,
        tags: [
          ['r', 'https://op3.dev/e/media.bowlafterbowl.com/episodes/audio/Episode-468.mp3'],
          ['r', 'https://example.com/article.html'],
          ['r', 'http://insecure.example/track.mp3'],
          ['r', 'https://192.168.1.50/private.mp3'],
        ],
      },
      sk,
    )

    const parsed = parseNoteContent(note)
    expect(parsed.media).toEqual([
      {
        url: 'https://op3.dev/e/media.bowlafterbowl.com/episodes/audio/Episode-468.mp3',
        kind: 'audio',
      },
    ])
    const musicSeg = parsed.segments.find((s) => s.type === 'music')
    expect(musicSeg).toEqual({
      type: 'music',
      bech32: naddrAlbum,
      kind: 34139,
      pubkey: pk,
      dTag: '9a92b49e',
      relays: ['wss://relay.primal.net'],
    })

    const trackEv = finalizeEvent(
      {
        kind: 36787,
        created_at: 1795775840,
        content: '[Verse 1]\nKeep it out their hands',
        tags: [
          ['d', '0c5e5da0'],
          ['title', 'Paranoid Crypto Anarchists'],
          ['artist', 'Not Your Money'],
          ['album', 'BIP-110'],
          ['track_number', '2'],
          ['duration', '199'],
          ['image', 'https://blossom.primal.net/cover.jpg'],
          ['url', 'https://blossom.primal.net/track.mp3'],
          ['fallback', 'https://nostr.media/track.mp3'],
          ['fallback', 'http://10.0.0.1/evil.mp3'],
        ],
      },
      sk,
    )
    const parsedTrack = parseMusicTrackEvent(trackEv)
    expect(parsedTrack).toMatchObject({
      dTag: '0c5e5da0',
      title: 'Paranoid Crypto Anarchists',
      artist: 'Not Your Money',
      album: 'BIP-110',
      trackNumber: 2,
      durationSec: 199,
      imageUrl: 'https://blossom.primal.net/cover.jpg',
      audioUrls: ['https://blossom.primal.net/track.mp3', 'https://nostr.media/track.mp3'],
    })

    const albumEv = finalizeEvent(
      {
        kind: 34139,
        created_at: 1795775847,
        content: '',
        tags: [
          ['d', '9a92b49e'],
          ['title', 'BIP-110'],
          ['type', 'album'],
          ['released', '2026-08-08'],
          ['image', 'https://blossom.primal.net/album.png'],
          ['a', `36787:${pk}:0c5e5da0`],
          ['a', '36787:not-a-hex-pubkey:bad'],
        ],
      },
      sk,
    )
    const parsedAlbum = parseMusicPlaylistEvent(albumEv)
    expect(parsedAlbum).toMatchObject({
      dTag: '9a92b49e',
      title: 'BIP-110',
      type: 'album',
      released: '2026-08-08',
      imageUrl: 'https://blossom.primal.net/album.png',
    })
    expect(parsedAlbum?.trackRefs).toEqual([
      { pubkey: pk, dTag: '0c5e5da0', aTag: `36787:${pk}:0c5e5da0` },
    ])
  })

  it('gates sidebar YouTube thumbnails behind Inline/Out mode to avoid passive i.ytimg.com fetches', () => {
    const ref = extractYouTubeVideo('https://youtu.be/dQw4w9WgXcQ')
    expect(ref).not.toBeNull()
    expect(ref!.thumbnailUrl).toBe('https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg')
    expect(getYouTubeThumbnailForMode(ref!, false)).toBeNull()
    expect(getYouTubeThumbnailForMode(ref!, true)).toBe(
      'https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg',
    )
  })
})
