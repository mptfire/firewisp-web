// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey } from 'nostr-tools/pure'
import * as nip44 from 'nostr-tools/nip44'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { MediaLightbox } from '../../components/MediaLightbox'
import { NoteCard } from '../../components/NoteCard'
import { DEFAULT_RELAYS } from '../constants'
import { buildBlossomAuthHeader, buildCandidateServers, mirrorMediaToBlossom, sha256Hex } from '../nostr/blossom'
import {
  buildFailoverCandidateUrls,
  clearBlossomFailoverCacheForTests,
  extractBud03ServersFromEvent,
  MAX_BUD03_AUTHOR_SERVERS,
  MAX_FAILOVER_CANDIDATE_URLS,
  resolveBlossomFailover,
} from '../nostr/blossomFailover'
import { decodeVarint, MAX_NEG_MSG_HEX_CHARS, reconcileNegentropyMessage } from '../nostr/negentropy'
import { KIND_DM_RUMOR, KIND_GIFT_WRAP, KIND_SEAL, unwrapGiftWrap } from '../nostr/nip17'
import { nostrPool } from '../nostr/pool'
import { buildScruplePaymentTargetsEvent, fetchPaymentTargetsEvent, publishScruplePaymentTarget } from '../nostr/scruple'
import { LocalKeySigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useScrupleStore } from '../store/useScrupleStore'
import { useSettingsStore } from '../store/useSettingsStore'
import { useWotStore } from '../store/useWotStore'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Audit Remediation Regression Suite', () => {
  let container: HTMLDivElement | null = null
  let root: Root | null = null

  beforeEach(() => {
    useAuthStore.getState().softLogout()
    useSettingsStore.getState().clearAllAccountSettings()
    useScrupleStore.getState().resetScrupleCache()
    clearBlossomFailoverCacheForTests()
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    vi.restoreAllMocks()
    useScrupleStore.getState().resetScrupleCache()
    useSettingsStore.getState().clearAllAccountSettings()
    if (container) {
      container.remove()
      container = null
    }
  })

  it('SEC-01 & SEC-02: rejects SVG/HTML failover blobs, caps BUD-03 servers/URLs, honors strictRelayOnly, and blocks blob: Open original links', async () => {
    const svgBytes = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')
    const svgHash = await sha256Hex(svgBytes.buffer)

    const manyServers = Array.from({ length: 12 }, (_, i) => [
      'server',
      `https://mirror-${i}.example`,
    ])
    const extracted = extractBud03ServersFromEvent({ tags: manyServers })
    expect(extracted).toHaveLength(MAX_BUD03_AUTHOR_SERVERS)

    const candidates = buildFailoverCandidateUrls({
      failedUrl: `https://broken.example/${svgHash}.png`,
      sha256: svgHash,
      authorServers: extracted,
      userServers: ['https://user.example', 'https://user2.example'],
    })
    expect(candidates.length).toBeLessThanOrEqual(MAX_FAILOVER_CANDIDATE_URLS)

    const strictCandidates = buildFailoverCandidateUrls({
      failedUrl: `https://broken.example/${svgHash}.png`,
      sha256: svgHash,
      authorServers: ['https://untrusted-author.example'],
      userServers: ['https://trusted-user.example'],
      strictRelayOnly: true,
    })
    expect(strictCandidates.every((u) => u.startsWith('https://trusted-user.example/'))).toBe(true)

    const recoveredSvg = await resolveBlossomFailover({
      failedUrl: `https://broken.example/${svgHash}.png`,
      sha256: svgHash,
      userServers: ['https://trusted-user.example'],
      strictRelayOnly: true,
      fetchImpl: vi.fn(async () => {
        return new Response(svgBytes, {
          status: 200,
          headers: { 'content-type': 'image/svg+xml' },
        })
      }) as unknown as typeof fetch,
    })
    expect(recoveredSvg).toBeNull()

    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => {
      root?.render(
        <MediaLightbox
          media={{ url: 'blob:https://firewisp.de/mock-uuid', kind: 'image' }}
          onClose={() => {}}
        />,
      )
    })
    expect(document.body.querySelector('a[title="Open original"]')).toBeNull()
  })

  it('SEC-03: respects custom Blossom servers, binds server tag on auth header, and rejects mismatched /mirror SHA-256', async () => {
    expect(buildCandidateServers(['https://my-blossom.example'])).toEqual([
      'https://my-blossom.example',
    ])

    const signer = new LocalKeySigner(generateSecretKey())
    const expectedSha = 'a'.repeat(64)
    const wrongSha = 'b'.repeat(64)
    const authHeader = await buildBlossomAuthHeader(
      signer,
      'upload',
      expectedSha,
      'Mirror media to Blossom',
      'my-blossom.example',
    )
    const authEv = JSON.parse(atob(authHeader.replace('Nostr ', '')))
    expect(authEv.tags).toContainEqual(['server', 'my-blossom.example'])

    const bytes = new Uint8Array([1, 2, 3, 4])
    const actualUploadSha = await sha256Hex(bytes.buffer)
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.endsWith('/mirror')) {
        return new Response(
          JSON.stringify({
            url: `https://my-blossom.example/${wrongSha}.webp`,
            sha256: wrongSha,
            size: 4,
          }),
          { status: 200 },
        )
      }
      if (url === 'https://cdn.example/pic.webp') {
        return new Response(bytes, { status: 200, headers: { 'content-type': 'image/webp' } })
      }
      if (url.endsWith('/upload') && init?.method === 'PUT') {
        return new Response(
          JSON.stringify({
            url: `https://my-blossom.example/${actualUploadSha}`,
            sha256: actualUploadSha,
            size: bytes.byteLength,
          }),
          { status: 200 },
        )
      }
      return new Response('Not found', { status: 404 })
    }) as unknown as typeof fetch

    const res = await mirrorMediaToBlossom(
      'https://cdn.example/pic.webp',
      signer,
      ['https://my-blossom.example'],
      { sha256: expectedSha, mimeType: 'application/octet-stream', fetchImpl: fetchMock },
    )
    // /mirror mismatch must have been rejected and fallen back to /upload
    expect(res.sha256).toBe(actualUploadSha)
  })

  it('SEC-04 & BUG-02: isolates relays across account switch/clear and keeps active WoT RAM intact when deleting an inactive account', async () => {
    const pkA = 'a'.repeat(64)
    const pkB = 'b'.repeat(64)
    const customRelays = [{ url: 'wss://private-a.example', read: true, write: true }]

    const settings = useSettingsStore.getState()
    settings.switchSettingsAccount(pkA)
    useSettingsStore.setState({ relays: customRelays })
    settings.switchSettingsAccount(pkB)
    expect(useSettingsStore.getState().relays).toEqual(DEFAULT_RELAYS)

    useSettingsStore.setState({
      blossomServers: ['https://custom.example'],
      subscribedWordLists: [
        {
          coordinate: `30001:${pkB}:spam`,
          kind: 30001,
          pubkey: pkB,
          dTag: 'spam',
          title: 'Spam',
          words: ['bad'],
          updatedAt: 1,
        },
      ],
      pinnedListTabs: ['friends'],
      nip85Enabled: true,
      nip85ProviderPubkey: pkA,
      nip85RelayUrl: 'wss://nip85.example',
    })
    settings.clearAllAccountSettings()
    expect(useSettingsStore.getState().relays).toEqual(DEFAULT_RELAYS)
    expect(useSettingsStore.getState().nip85ProviderPubkey).toBe('')
    expect(useSettingsStore.getState().pinnedListTabs).toEqual([])

    useWotStore.setState({
      ownerPubkey: pkA,
      entries: { [pkB]: { vouches: 3, by: [pkA] } },
      updatedAt: 1_700_000_000,
    })
    await useWotStore.getState().clearLocalCache(pkB)
    expect(useWotStore.getState().entries[pkB]?.vouches).toBe(3)
  })

  it('SEC-06: negentropy bounds varint safe integers and rejects oversized frames', async () => {
    // 9-byte varint > MAX_SAFE_INTEGER (2^56 - 1)
    const bigVarint = new Uint8Array([0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x7f])
    expect(() => decodeVarint(bigVarint, 0)).toThrow(/safe integer/i)

    const hugeHex = '61' + '00'.repeat((MAX_NEG_MSG_HEX_CHARS + 2) / 2)
    await expect(reconcileNegentropyMessage([], hugeHex)).rejects.toThrow(/maximum frame size/i)
  })

  it('SEC-07: fetchPaymentTargetsEvent throws on relay error when throwOnError=true so publish does not wipe existing payto tags', async () => {
    vi.spyOn(nostrPool, 'query').mockRejectedValueOnce(new Error('Relay unreachable'))
    const sk = generateSecretKey()
    const signer = new LocalKeySigner(sk)

    await expect(
      fetchPaymentTargetsEvent(signer.pubkey, ['wss://relay.example'], {
        force: true,
        throwOnError: true,
      }),
    ).rejects.toThrow(/Relay unreachable/)

    vi.spyOn(nostrPool, 'query').mockRejectedValueOnce(new Error('Relay unreachable'))
    await expect(
      publishScruplePaymentTarget({
        pubkey: signer.pubkey,
        scrupleAddress: '',
        signer,
        readRelays: ['wss://relay.example'],
        writeRelays: ['wss://relay.example'],
      }),
    ).rejects.toThrow(/Relay unreachable/)

    const mono = buildScruplePaymentTargetsEvent(
      { tags: [], content: '', created_at: Math.floor(Date.now() / 1000) + 500 },
      '',
      signer.pubkey,
    )
    expect(mono.created_at).toBeGreaterThan(Math.floor(Date.now() / 1000) + 500)
  })

  it('SEC-10: unwrapGiftWrap rejects invalid #p tags and rumors not addressed to active signer', async () => {
    const senderSk = generateSecretKey()
    const recipientSk = generateSecretKey()
    const recipientSigner = new LocalKeySigner(recipientSk)
    const senderPk = getPublicKey(senderSk)
    const thirdPartyPk = 'c'.repeat(64)

    const unsignedRumor = {
      kind: KIND_DM_RUMOR,
      pubkey: senderPk,
      created_at: Math.floor(Date.now() / 1000),
      tags: [['p', thirdPartyPk]],
      content: 'wrong recipient',
    }
    const rumor = { ...unsignedRumor, id: getEventHash(unsignedRumor) }
    const seal = finalizeEvent(
      {
        kind: KIND_SEAL,
        created_at: Math.floor(Date.now() / 1000),
        tags: [],
        content: nip44.v2.encrypt(
          JSON.stringify(rumor),
          nip44.v2.utils.getConversationKey(senderSk, getPublicKey(recipientSk)),
        ),
      },
      senderSk,
    )
    const ephSk = generateSecretKey()
    const wrap = finalizeEvent(
      {
        kind: KIND_GIFT_WRAP,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['p', getPublicKey(recipientSk)]],
        content: nip44.v2.encrypt(
          JSON.stringify(seal),
          nip44.v2.utils.getConversationKey(ephSk, getPublicKey(recipientSk)),
        ),
      },
      ephSk,
    )

    await expect(unwrapGiftWrap(wrap, recipientSigner)).resolves.toBeNull()
  })

  it('BUG-03 & BUG-04: ReplyContextLine gates media in privacy mode and ••• menu portals via AnchoredPopover', async () => {
    useSettingsStore.getState().setInlineMediaPlayback(false)
    vi.spyOn(nostrPool, 'query').mockResolvedValue([])

    const parentSk = generateSecretKey()
    const parentEvent = finalizeEvent(
      {
        kind: 1,
        created_at: 1_700_000_000,
        tags: [],
        content: 'Parent with image https://cdn.example.com/parent.jpg',
      },
      parentSk,
    )
    const replySk = generateSecretKey()
    const replyEvent = finalizeEvent(
      {
        kind: 1,
        created_at: 1_700_000_100,
        tags: [['e', parentEvent.id, '', 'reply']],
        content: 'Reply text',
      },
      replySk,
    )

    // Pre-populate parent event directly via setState? Let's test through useNostrStore ingestEvent
    const { useNostrStore } = await import('../store/useNostrStore')
    useNostrStore.getState().ingestEvent(parentEvent)
    useNostrStore.getState().ingestEvent(replyEvent)

    container = document.createElement('div')
    container.className = 'fw-feed-item'
    document.body.appendChild(container)
    root = createRoot(container)

    await act(async () => {
      root?.render(
        <MemoryRouter>
          <NoteCard event={replyEvent} />
        </MemoryRouter>,
      )
    })

    // Privacy Mode is off for inline media -> parent image must NOT render <img>
    expect(container.querySelector('img[src="https://cdn.example.com/parent.jpg"]')).toBeNull()
    expect(container.textContent).toContain('Load image (cdn.example.com')

    // Clicking More Options button must portal the role="menu" outside .fw-feed-item
    const moreBtn = Array.from(container.querySelectorAll('button')).find(
      (b) => b.getAttribute('aria-expanded') !== null,
    )
    expect(moreBtn).toBeDefined()
    await act(async () => {
      moreBtn?.click()
    })
    expect(container.querySelector('[role="menu"]')).toBeNull()
    const portaledMenu = document.body.querySelector('[role="menu"]')
    expect(portaledMenu).not.toBeNull()
    expect(container.contains(portaledMenu as Node)).toBe(false)
  })
})
