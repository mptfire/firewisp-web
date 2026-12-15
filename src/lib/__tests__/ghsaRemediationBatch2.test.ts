import * as nip44 from 'nostr-tools/nip44'
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey } from 'nostr-tools/pure'
import { bytesToHex } from 'nostr-tools/utils'
import { sha256 } from '@noble/hashes/sha256'
import Hls from 'hls.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearBlossomProbeCacheForTests, probeBlossomMediaKind } from '../../components/BlossomBlobMedia'
import {
  formatBlossomUploadToast,
  isCompatibleBlossomDescriptorOrigin,
  mirrorMediaToBlossom,
  uploadToBlossom,
} from '../nostr/blossom'
import { MAX_LINKS_PER_NOTE, MAX_MEDIA_PER_NOTE, parseNoteContent } from '../nostr/content'
import { createSafeHlsConfig } from '../nostr/hlsSafe'
import { KIND_DM_RUMOR, KIND_GIFT_WRAP, KIND_SEAL, unwrapGiftWrapPayload, type DecryptedDm } from '../nostr/nip17'
import { LocalKeySigner } from '../nostr/signer'
import { clearStreamProbeCacheForTests, probeHlsManifestLiveness } from '../nostr/streamProbe'
import { isPrivateOrLocalRelayUrl } from '../sanitize'
import { appendDmReactionBounded, insertDmSorted } from '../store/useNostrStore'

function decodeAuthTag(authHeader: string, tagName: string): string | undefined {
  const json = atob(authHeader.replace(/^Nostr\s+/i, ''))
  const ev = JSON.parse(json) as { tags?: string[][] }
  return ev.tags?.find((t) => t[0] === tagName)?.[1]
}

describe('GHSA-7628-949c-vp9q Batch 2 defense-in-depth hardening', () => {
  afterEach(() => {
    clearBlossomProbeCacheForTests()
    clearStreamProbeCacheForTests()
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('#7 & #8: binds Blossom auth headers per server, rejects unrelated descriptor origins, and exposes EXIF fallback status (#9)', async () => {
    expect(
      isCompatibleBlossomDescriptorOrigin(
        'https://cdn.blossom.example/abc.png',
        'https://blossom.example',
      ),
    ).toBe(true)
    expect(
      isCompatibleBlossomDescriptorOrigin(
        'https://img.example.co.uk/abc.png',
        'https://blossom.example.co.uk',
      ),
    ).toBe(true)
    expect(
      isCompatibleBlossomDescriptorOrigin(
        'https://attacker.co.uk/abc.png',
        'https://blossom.example.co.uk',
      ),
    ).toBe(false)
    expect(
      isCompatibleBlossomDescriptorOrigin(
        'https://npub1test.blossom.band/abc.png',
        'https://blossom.nostr.build',
      ),
    ).toBe(true)
    expect(
      isCompatibleBlossomDescriptorOrigin(
        'https://evil.org/abc.png',
        'https://blossom.nostr.build',
      ),
    ).toBe(false)
    expect(
      isCompatibleBlossomDescriptorOrigin('https://evil.org/abc.png', 'https://blossom.firewisp.de'),
    ).toBe(false)

    const signer = new LocalKeySigner(generateSecretKey())
    const seenAuths: Array<{ url: string; auth: string; serverTag?: string }> = []
    const payload = new Blob([new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])], {
      type: 'image/gif',
    })
    const expectedHash = bytesToHex(sha256(new Uint8Array(await payload.arrayBuffer())))

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input)
      const auth = String((init?.headers as Record<string, string>)?.Authorization || '')
      seenAuths.push({ url, auth, serverTag: decodeAuthTag(auth, 'server') })

      if (url.startsWith('https://one.example/')) {
        // Server 1 returns an unrelated evil descriptor origin -> must be rejected
        return new Response(
          JSON.stringify({ url: 'https://evil.org/hijacked.gif', sha256: expectedHash }),
          { status: 200 },
        )
      }
      return new Response(
        JSON.stringify({
          url: `https://cdn.two.example/${expectedHash}.gif`,
          sha256: expectedHash,
          size: payload.size,
          type: 'image/gif',
        }),
        { status: 200 },
      )
    }

    const res = await uploadToBlossom(
      payload,
      'image/gif',
      signer,
      ['https://one.example', 'https://two.example'],
      mockFetch,
    )

    expect(res.server).toBe('https://two.example')
    expect(res.exifStripped).toBe(false)
    expect(res.exifWarning).toMatch(/EXIF stripping/i)
    expect(formatBlossomUploadToast(res)).toMatch(/without EXIF|unavailable/i)

    // Primary and fallback servers never share the same auth event and bind server tags properly
    const primaryMedia = seenAuths.find((s) => s.url === 'https://one.example/media')
    const fallbackMedia = seenAuths.find((s) => s.url === 'https://two.example/media')
    expect(primaryMedia?.serverTag).toBe('one.example')
    expect(fallbackMedia?.serverTag).toBe('two.example')
    expect(primaryMedia?.auth).not.toBe(fallbackMedia?.auth)

    signer.destroy()
  })

  it('L3: skips hashless PUT /mirror when SHA-256 digest is absent and fetches/uploads directly', async () => {
    const signer = new LocalKeySigner(generateSecretKey())
    const sourceBytes = new Uint8Array([1, 2, 3, 4, 5])
    const calls: string[] = []

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input)
      calls.push(url)
      if (url === 'https://cdn.source.example/audio.bin') {
        return new Response(sourceBytes, {
          status: 200,
          headers: { 'content-type': 'application/octet-stream' },
        })
      }
      return new Response(
        JSON.stringify({
          url: 'https://blossom.firewisp.de/uploaded.bin',
          size: sourceBytes.byteLength,
        }),
        { status: 200 },
      )
    }

    const res = await mirrorMediaToBlossom(
      'https://cdn.source.example/audio.bin',
      signer,
      ['https://blossom.firewisp.de'],
      { fetchImpl: mockFetch },
    )
    expect(calls).toEqual([
      'https://cdn.source.example/audio.bin',
      'https://blossom.firewisp.de/upload',
    ])
    expect(res.url).toBe('https://blossom.firewisp.de/uploaded.bin')
    signer.destroy()
  })

  it('#12 & #13: identifies local/private relays without blocking LAN use and sets redirect: error on probes & HLS fetchSetup', async () => {
    expect(isPrivateOrLocalRelayUrl('wss://127.0.0.1:8443')).toBe(true)
    expect(isPrivateOrLocalRelayUrl('wss://192.168.1.50:4848')).toBe(true)
    expect(isPrivateOrLocalRelayUrl('ws://localhost:7777')).toBe(true)
    expect(isPrivateOrLocalRelayUrl('wss://relay.firewisp.de')).toBe(false)

    const seenRedirectModes: Array<RequestRedirect | undefined> = []
    const probeFetch: typeof fetch = async (_input, init) => {
      seenRedirectModes.push(init?.redirect)
      return new Response('#EXTM3U\n', {
        status: 200,
        headers: { 'content-type': 'image/png' },
      })
    }
    vi.stubGlobal('fetch', probeFetch)

    await probeBlossomMediaKind(`https://blossom.primal.net/${'a'.repeat(64)}`, { fetchFn: probeFetch })
    await probeHlsManifestLiveness('https://cdn.stream.example/live.m3u8', { bypassCache: true })

    expect(seenRedirectModes).toEqual(['error', 'error'])

    const hlsCfg = createSafeHlsConfig(Hls)
    const req = (await hlsCfg.fetchSetup?.(
      { url: 'https://cdn.stream.example/seg.ts' } as unknown as Parameters<
        NonNullable<typeof hlsCfg.fetchSetup>
      >[0],
      { method: 'GET' },
    )) as Request | undefined
    expect(req?.redirect).toBe('error')
    expect(req?.credentials).toBe('omit')
  })

  it('#17 & #19: bounds DM wraps/rumors/history with insertDmSorted and caps per-note media & links', async () => {
    // Reject oversized tag array in rumor
    const aliceSk = generateSecretKey()
    const bobSk = generateSecretKey()
    const bobPk = getPublicKey(bobSk)
    const bobSigner = new LocalKeySigner(bobSk)

    const bloatedTags: string[][] = [['p', bobPk], ...Array.from({ length: 520 }, (_, i) => ['t', String(i)])]
    const badRumor = {
      kind: KIND_DM_RUMOR,
      pubkey: getPublicKey(aliceSk),
      created_at: 1_750_000_000,
      tags: bloatedTags,
      content: 'too many tags',
    }
    const sealPayload = JSON.stringify({ ...badRumor, id: getEventHash(badRumor) })
    const sealKey = nip44.v2.utils.getConversationKey(aliceSk, bobPk)
    const seal = finalizeEvent(
      {
        kind: KIND_SEAL,
        created_at: 1_750_000_000,
        tags: [],
        content: nip44.v2.encrypt(sealPayload, sealKey),
      },
      aliceSk,
    )
    const ephSk = generateSecretKey()
    const wrap = finalizeEvent(
      {
        kind: KIND_GIFT_WRAP,
        created_at: 1_750_000_000,
        tags: [['p', bobPk]],
        content: nip44.v2.encrypt(JSON.stringify(seal), nip44.v2.utils.getConversationKey(ephSk, bobPk)),
      },
      ephSk,
    )
    expect(await unwrapGiftWrapPayload(wrap, bobSigner)).toBeNull()
    bobSigner.destroy()

    // insertDmSorted preserves ascending chronological order and bounds size
    let dms: DecryptedDm[] = []
    for (const ts of [30, 10, 20, 40]) {
      dms = insertDmSorted(
        dms,
        {
          id: `dm-${ts}`,
          wrapId: `wrap-${ts}`,
          senderPubkey: 'a'.repeat(64),
          recipientPubkey: 'b'.repeat(64),
          peerPubkey: 'a'.repeat(64),
          kind: KIND_DM_RUMOR,
          content: `m-${ts}`,
          createdAt: ts,
          sealVerified: true,
        },
        3,
      )
    }
    expect(dms.map((d) => d.createdAt)).toEqual([20, 30, 40])

    let reactMap: Record<string, Array<{
      id: string
      wrapId: string
      targetMessageId: string
      senderPubkey: string
      peerPubkey: string
      emoji: string
      createdAt: number
      sealVerified: true
    }>> = {}
    for (let i = 0; i < 4; i++) {
      const next = appendDmReactionBounded(
        reactMap,
        {
          id: `r-${i}`,
          wrapId: `w-${i}`,
          targetMessageId: `msg-${i}`,
          senderPubkey: 'a'.repeat(64),
          peerPubkey: 'a'.repeat(64),
          emoji: '🔥',
          createdAt: 100 + i,
          sealVerified: true,
        },
        2,
      )
      if (next) reactMap = next
    }
    expect(Object.values(reactMap).flat().length).toBe(2)

    // #19: Per-note media and link bounds
    const manyMedia = Array.from({ length: 30 }, (_, i) => `https://cdn.example.com/pic${i}.png`).join(' ')
    const manyLinks = Array.from({ length: 55 }, (_, i) => `https://site${i}.example.com/page`).join(' ')
    const parsedMedia = parseNoteContent({ content: manyMedia, tags: [] })
    const parsedLinks = parseNoteContent({ content: manyLinks, tags: [] })
    expect(parsedMedia.media.length).toBe(MAX_MEDIA_PER_NOTE)
    expect(parsedLinks.segments.filter((s) => s.type === 'link').length).toBe(MAX_LINKS_PER_NOTE)
  })
})
