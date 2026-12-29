import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MarmotClient,
  createApplicationMessageIntent,
  createChatRumor,
  deserializeApplicationData,
  type NostrNetworkInterface,
} from '@internet-privacy/marmot-ts'
import { memoryDatabase } from '@internet-privacy/marmot-ts/client'
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, type Event } from 'nostr-tools/pure'
import * as nip44 from 'nostr-tools/nip44'
import { bytesToHex } from 'nostr-tools/utils'
import {
  KIND_GIFT_WRAP,
  KIND_MARMOT_WELCOME,
  KIND_SEAL,
  unwrapGiftWrapPayload,
  type MarmotWelcomeRumor,
} from '../nostr/nip17'
import { LocalKeySigner } from '../nostr/signer'
import { mapPublishResultsToRequestedRelays } from '../../messaging/marmot/marmotRuntime'
import { useAuthStore } from '../store/useAuthStore'
import { useMarmotStore } from '../store/useMarmotStore'

function wrapRumorAsGiftWrap(
  senderSk: Uint8Array,
  recipientPk: string,
  rumorDraft: { kind: number; tags: string[][]; content: string; created_at?: number },
): Event {
  const senderPk = getPublicKey(senderSk)
  const created_at = rumorDraft.created_at ?? Math.floor(Date.now() / 1000)
  const rumorBase = {
    kind: rumorDraft.kind,
    pubkey: senderPk,
    created_at,
    tags: rumorDraft.tags,
    content: rumorDraft.content,
  }
  const rumor = { ...rumorBase, id: getEventHash(rumorBase) }
  const sealContent = nip44.v2.encrypt(
    JSON.stringify(rumor),
    nip44.v2.utils.getConversationKey(senderSk, recipientPk),
  )
  const seal = finalizeEvent(
    { kind: KIND_SEAL, created_at, tags: [], content: sealContent },
    senderSk,
  )
  const ephemeralSk = generateSecretKey()
  const wrapContent = nip44.v2.encrypt(
    JSON.stringify(seal),
    nip44.v2.utils.getConversationKey(ephemeralSk, recipientPk),
  )
  return finalizeEvent(
    { kind: KIND_GIFT_WRAP, created_at, tags: [['p', recipientPk]], content: wrapContent },
    ephemeralSk,
  )
}

function makeTestMarmotSigner(sk: Uint8Array) {
  const pk = getPublicKey(sk)
  return {
    getPublicKey: async () => pk,
    signEvent: async (draft: { kind: number; created_at?: number; tags?: string[][]; content?: string }) =>
      finalizeEvent(
        {
          kind: draft.kind,
          created_at: draft.created_at ?? Math.floor(Date.now() / 1000),
          tags: draft.tags ?? [],
          content: draft.content ?? '',
        },
        sk,
      ),
    nip44: {
      encrypt: async (peer: string, pt: string) =>
        nip44.v2.encrypt(pt, nip44.v2.utils.getConversationKey(sk, peer)),
      decrypt: async (peer: string, ct: string) =>
        nip44.v2.decrypt(ct, nip44.v2.utils.getConversationKey(sk, peer)),
    },
  }
}

describe('Marmot MLS adapter, Welcome unwrap, and handshake resilience', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    useMarmotStore.getState().resetMarmot()
    useAuthStore.getState().softLogout()
  })

  it('preserves trailing-slash relay URL keys so marmot-ts recognizes pool ACKs', () => {
    const mapped = mapPublishResultsToRequestedRelays(
      ['wss://relay.firewisp.de/', 'wss://relay.example.invalid/'],
      [
        { relay: 'wss://relay.firewisp.de', ok: true },
        { relay: 'wss://relay.example.invalid', ok: false, reason: 'auth-required' },
      ],
    )

    expect(mapped['wss://relay.firewisp.de/']).toEqual({
      from: 'wss://relay.firewisp.de/',
      ok: true,
    })
    expect(mapped['wss://relay.example.invalid/']).toEqual({
      from: 'wss://relay.example.invalid/',
      ok: false,
      message: 'auth-required',
    })
  })

  it('unwraps kind:444 Marmot Welcome rumors without p-tags via unified NIP-59 pipeline and rejects malformed ones', async () => {
    const aliceSk = generateSecretKey()
    const bobSk = generateSecretKey()
    const bobSigner = new LocalKeySigner(bobSk)
    const kpEventId = 'a'.repeat(64)

    const validWrap = wrapRumorAsGiftWrap(aliceSk, bobSigner.pubkey, {
      kind: KIND_MARMOT_WELCOME,
      tags: [
        ['relays', 'wss://relay.firewisp.de'],
        ['e', kpEventId],
      ],
      content: 'AAEAAg==',
    })

    const unwrapped = await unwrapGiftWrapPayload(validWrap, bobSigner)
    expect(unwrapped?.type).toBe('marmotWelcome')
    if (unwrapped?.type === 'marmotWelcome') {
      expect(unwrapped.wrapId).toBe(validWrap.id)
      expect(unwrapped.rumor.kind).toBe(444)
      expect(unwrapped.rumor.pubkey).toBe(getPublicKey(aliceSk))
      expect(unwrapped.rumor.tags).toEqual([
        ['relays', 'wss://relay.firewisp.de'],
        ['e', kpEventId],
      ])
    }

    // Missing `e` tag must be rejected
    const missingEWrap = wrapRumorAsGiftWrap(aliceSk, bobSigner.pubkey, {
      kind: KIND_MARMOT_WELCOME,
      tags: [['relays', 'wss://relay.firewisp.de']],
      content: 'AAEAAg==',
    })
    expect(await unwrapGiftWrapPayload(missingEWrap, bobSigner)).toBeNull()

    // Missing `relays` tag must be rejected
    const missingRelaysWrap = wrapRumorAsGiftWrap(aliceSk, bobSigner.pubkey, {
      kind: KIND_MARMOT_WELCOME,
      tags: [['e', kpEventId]],
      content: 'AAEAAg==',
    })
    expect(await unwrapGiftWrapPayload(missingRelaysWrap, bobSigner)).toBeNull()
  })

  it('completes full atomic founding create -> NIP-59 kind:444 handoff -> offline backfill -> selfUpdate -> bidirectional chat', async () => {
    const bus = new Map<string, Event[]>()
    const subs: Array<{
      relays: string[]
      filters: Array<{ kinds?: number[]; '#h'?: string[] }>
      next: (ev: Event) => void
    }> = []
    const capturedWraps: Event[] = []
    const stripSlash = (u: string) => u.replace(/\/+$/, '')

    const makeNetwork = (failWelcomes = false): NostrNetworkInterface => ({
      publish: async (relays, event) => {
        const results = relays.map((raw) => {
          const clean = stripSlash(raw)
          if (failWelcomes && event.kind === 1059) {
            return { relay: clean, ok: false, reason: 'auth-required: simulated' }
          }
          const list = bus.get(clean) ?? []
          list.push(event as unknown as Event)
          bus.set(clean, list)
          if (event.kind === 1059) capturedWraps.push(event as unknown as Event)
          for (const sub of subs) {
            if (!sub.relays.some((sr) => stripSlash(sr) === clean)) continue
            for (const f of sub.filters) {
              if (f.kinds && !f.kinds.includes(event.kind)) continue
              if (f['#h'] && !event.tags.some((t) => t[0] === 'h' && f['#h']!.includes(t[1]))) continue
              sub.next(event as unknown as Event)
            }
          }
          return { relay: clean, ok: true }
        })
        return mapPublishResultsToRequestedRelays(relays, results)
      },
      request: async (relays, filters) => {
        const list = (Array.isArray(filters) ? filters : [filters]) as Array<{
          kinds?: number[]
          '#h'?: string[]
        }>
        const out: Event[] = []
        for (const r of relays) {
          for (const ev of bus.get(stripSlash(r)) ?? []) {
            if (
              list.some(
                (f) =>
                  (!f.kinds || f.kinds.includes(ev.kind)) &&
                  (!f['#h'] || ev.tags.some((t) => t[0] === 'h' && f['#h']!.includes(t[1]))),
              )
            ) {
              out.push(ev)
            }
          }
        }
        return out as unknown as Awaited<ReturnType<NostrNetworkInterface['request']>>
      },
      subscription: (relays, filters) => ({
        subscribe: (obs) => {
          const entry = {
            relays,
            filters: (Array.isArray(filters) ? filters : [filters]) as Array<{
              kinds?: number[]
              '#h'?: string[]
            }>,
            next: (ev: Event) =>
              obs.next?.(ev as unknown as Parameters<NonNullable<typeof obs.next>>[0]),
          }
          subs.push(entry)
          return {
            unsubscribe: () => {
              const idx = subs.indexOf(entry)
              if (idx >= 0) subs.splice(idx, 1)
            },
          }
        },
      }),
      getUserInboxRelays: async () => ['wss://relay.firewisp.de/'],
    })

    const aliceSk = generateSecretKey()
    const bobSk = generateSecretKey()
    const alicePk = getPublicKey(aliceSk)
    const bobPk = getPublicKey(bobSk)
    const bobLocalSigner = new LocalKeySigner(bobSk)

    const alice = new MarmotClient({
      signer: makeTestMarmotSigner(aliceSk),
      network: makeNetwork(false),
      database: memoryDatabase(),
      clientId: bytesToHex(generateSecretKey()),
    })
    const bob = new MarmotClient({
      signer: makeTestMarmotSigner(bobSk),
      network: makeNetwork(false),
      database: memoryDatabase(),
      clientId: bytesToHex(generateSecretKey()),
    })

    try {
      await alice.keyPackages.ensurePublished({
        relays: ['wss://relay.firewisp.de'],
        client: 'Fire Wisp',
      })
      await bob.keyPackages.ensurePublished({
        relays: ['wss://relay.firewisp.de'],
        client: 'Fire Wisp',
      })

      const bobKp = (bus.get('wss://relay.firewisp.de') ?? []).find(
        (e) => e.kind === 30443 && e.pubkey === bobPk,
      )!
      expect(bobKp).toBeDefined()
      expect(bobKp.tags.find((t) => t[0] === 'client')).toEqual(['client', 'Fire Wisp'])

      // 1. Atomic founding create with Welcome delivery failure must surface pendingWelcomes
      const aliceFail = new MarmotClient({
        signer: makeTestMarmotSigner(aliceSk),
        network: makeNetwork(true),
        database: memoryDatabase(),
        clientId: bytesToHex(generateSecretKey()),
      })
      const failedGroup = await aliceFail.groups.create('DM', {
        relays: ['wss://relay.firewisp.de'],
        adminPubkeys: [alicePk],
        invitees: [bobKp as unknown as Parameters<MarmotClient['groups']['invite']>[1]],
      })
      expect(failedGroup.snapshot.pendingWelcomes).toHaveLength(1)
      const firstFailed = failedGroup.snapshot.pendingWelcomes[0]
      expect(firstFailed.kind).toBe('failed')
      if (firstFailed.kind === 'failed') {
        expect(firstFailed.error).toContain('auth-required: simulated')
      }
      await aliceFail.groups.destroy(failedGroup.id)
      expect(aliceFail.groups.loaded).toHaveLength(0)
      aliceFail.dispose()

      // 2. Successful atomic founding create + offline message before Bob joins
      const aliceGroup = await alice.groups.create('DM', {
        relays: ['wss://relay.firewisp.de'],
        adminPubkeys: [alicePk],
        invitees: [bobKp as unknown as Parameters<MarmotClient['groups']['invite']>[1]],
      })
      expect(aliceGroup.snapshot.pendingWelcomes).toHaveLength(0)

      const aliceReceived: string[] = []
      aliceGroup.on('applicationMessage', (bytes) => {
        aliceReceived.push(deserializeApplicationData(bytes).content)
      })
      await alice.groups.connect(aliceGroup.id, { fallbackRelays: ['wss://relay.firewisp.de'] })
      await alice.groups.send(
        aliceGroup.id,
        createApplicationMessageIntent(createChatRumor({ pubkey: alicePk, content: 'offline hello' })),
      )

      // 3. Unwrap Welcome via Fire Wisp's unified NIP-59 unwrapGiftWrapPayload (no invites.listen!)
      expect(capturedWraps.length).toBeGreaterThanOrEqual(1)
      const unwrapped = await unwrapGiftWrapPayload(
        capturedWraps[capturedWraps.length - 1],
        bobLocalSigner,
      )
      expect(unwrapped?.type).toBe('marmotWelcome')
      const welcomeRumor = (unwrapped as { type: 'marmotWelcome'; rumor: MarmotWelcomeRumor }).rumor

      expect(
        await bob.canJoinInvite(
          welcomeRumor as unknown as Parameters<MarmotClient['canJoinInvite']>[0],
        ),
      ).toBe(true)

      const { group: bobGroup } = await bob.joinGroupFromWelcome({
        welcomeRumor: welcomeRumor as unknown as Parameters<MarmotClient['joinGroupFromWelcome']>[0]['welcomeRumor'],
      })
      const bobReceived: string[] = []
      bobGroup.on('applicationMessage', (bytes) => {
        bobReceived.push(deserializeApplicationData(bytes).content)
      })
      await bob.groups.connect(bobGroup.id, { fallbackRelays: ['wss://relay.firewisp.de'] })
      await bobGroup.selfUpdate()

      // Wait briefly for commit/message delivery
      await new Promise((r) => setTimeout(r, 80))
      expect(bobReceived).toContain('offline hello')
      expect(bobGroup.snapshot.epoch).toBe(2n)
      expect(aliceGroup.snapshot.epoch).toBe(2n)

      // 4. Bidirectional post-selfUpdate chat
      await bob.groups.send(
        bobGroup.id,
        createApplicationMessageIntent(createChatRumor({ pubkey: bobPk, content: 'reply from bob' })),
      )
      await new Promise((r) => setTimeout(r, 80))
      expect(aliceReceived).toContain('reply from bob')
    } finally {
      alice.dispose()
      bob.dispose()
    }
  })

  it('buffers incoming kind:444 Welcome rumors lazily without initializing MLS for non-Marmot users', () => {
    const sk = generateSecretKey()
    const pk = getPublicKey(sk)
    useAuthStore.setState({ pubkey: pk, method: 'local', signer: new LocalKeySigner(sk) })

    const initSpy = vi.spyOn(useMarmotStore.getState(), 'initMarmot')
    const rumor: MarmotWelcomeRumor = {
      id: 'b'.repeat(64),
      kind: 444,
      pubkey: 'c'.repeat(64),
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ['relays', 'wss://relay.firewisp.de'],
        ['e', 'd'.repeat(64)],
      ],
      content: 'AAEAAg==',
    }

    useMarmotStore.getState().receiveWelcomeRumor(rumor)
    // Duplicate is ignored
    useMarmotStore.getState().receiveWelcomeRumor(rumor)

    expect(useMarmotStore.getState().pendingWelcomeRumors).toHaveLength(1)
    expect(useMarmotStore.getState().status).toBe('idle')
    expect(initSpy).not.toHaveBeenCalled()
  })
})
