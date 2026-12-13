// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getEventHash, getPublicKey, type Event } from 'nostr-tools/pure'
import * as nip44 from 'nostr-tools/nip44'
import {
  classifyDmConversation,
  clearChatMeta,
  countUnreadMessages,
  formatChatDayLabel,
  loadChatMeta,
  saveChatMeta,
  type DmConversation,
} from '../nostr/dmView'
import {
  createGiftWrappedDm,
  KIND_DM_RELAYS,
  KIND_DM_RUMOR,
  KIND_GIFT_WRAP,
  KIND_SEAL,
  unwrapGiftWrap,
} from '../nostr/nip17'
import {
  buildGroupListTags,
  KIND_GROUP_CHAT_MESSAGE,
  KIND_GROUP_LIST,
  KIND_GROUP_METADATA,
  KIND_GROUP_THREAD,
  makeGroupKey,
  parseGroupInput,
  parseGroupListEvent,
  parseGroupMessageEvent,
  parseGroupMetadataEvent,
} from '../nostr/nip29'
import { selectActiveMusicListeners } from '../nostr/nip38'
import { nostrPool } from '../nostr/pool'
import type { FireWispSigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useGroupsStore } from '../store/useGroupsStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

function makeNip44LocalSigner(sk: Uint8Array): FireWispSigner {
  const pubkey = getPublicKey(sk)
  return {
    method: 'local',
    pubkey,
    canSign: true,
    canEncrypt: true,
    nip44Encrypt: async (peerPubkey, plaintext) => {
      const ck = nip44.v2.utils.getConversationKey(sk, peerPubkey)
      return nip44.v2.encrypt(plaintext, ck)
    },
    nip44Decrypt: async (peerPubkey, ciphertext) => {
      const ck = nip44.v2.utils.getConversationKey(sk, peerPubkey)
      return nip44.v2.decrypt(ciphertext, ck)
    },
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

async function wrapCustomLayers(params: {
  senderSk: Uint8Array
  recipientPk: string
  sealTags?: string[][]
  rumorOverride?: Record<string, unknown>
}): Promise<Event> {
  const senderPk = getPublicKey(params.senderSk)
  const now = Math.floor(Date.now() / 1000)
  const baseRumor = {
    kind: KIND_DM_RUMOR,
    pubkey: senderPk,
    created_at: now,
    tags: [['p', params.recipientPk]],
    content: 'hi',
  }
  const rumorWithId = {
    ...baseRumor,
    id: getEventHash(baseRumor),
    ...params.rumorOverride,
  }
  const ckSeal = nip44.v2.utils.getConversationKey(params.senderSk, params.recipientPk)
  const seal = finalizeEvent(
    {
      kind: KIND_SEAL,
      created_at: now - 30,
      tags: params.sealTags ?? [],
      content: nip44.v2.encrypt(JSON.stringify(rumorWithId), ckSeal),
    },
    params.senderSk,
  )
  const ephSk = generateSecretKey()
  const ckWrap = nip44.v2.utils.getConversationKey(ephSk, params.recipientPk)
  return finalizeEvent(
    {
      kind: KIND_GIFT_WRAP,
      created_at: now - 60,
      tags: [['p', params.recipientPk]],
      content: nip44.v2.encrypt(JSON.stringify(seal), ckWrap),
    },
    ephSk,
  )
}

afterEach(() => {
  vi.restoreAllMocks()
  useGroupsStore.getState().resetGroups()
  useAuthStore.getState().softLogout()
  useNostrStore.getState().resetUserState()
})

describe('Wave 1 Batch 4 — NIP-17 Hardening, Chat Trust Inbox & NIP-29 Groups', () => {
  it('hardens unwrapGiftWrap against non-empty seal tags, non-empty rumor sig, mismatched rumor id, and bounds jitter to 1 day', async () => {
    const aliceSk = generateSecretKey()
    const bobSk = generateSecretKey()
    const aliceSigner = makeNip44LocalSigner(aliceSk)
    const bobSigner = makeNip44LocalSigner(bobSk)
    const bobPk = getPublicKey(bobSk)

    const nowBefore = Math.floor(Date.now() / 1000)
    const { recipientWrap } = await createGiftWrappedDm(aliceSigner, bobPk, 'Secret note')
    const nowAfter = Math.floor(Date.now() / 1000)

    expect(recipientWrap.created_at).toBeLessThanOrEqual(nowAfter)
    expect(recipientWrap.created_at).toBeGreaterThanOrEqual(nowBefore - 86400)

    const unwrapped = await unwrapGiftWrap(recipientWrap, bobSigner)
    expect(unwrapped?.content).toBe('Secret note')
    expect(unwrapped?.sealVerified).toBe(true)

    // Reject non-empty seal tags
    const badSealWrap = await wrapCustomLayers({
      senderSk: aliceSk,
      recipientPk: bobPk,
      sealTags: [['p', bobPk]],
    })
    expect(await unwrapGiftWrap(badSealWrap, bobSigner)).toBeNull()

    // Reject non-empty rumor signature
    const badRumorSig = await wrapCustomLayers({
      senderSk: aliceSk,
      recipientPk: bobPk,
      rumorOverride: { sig: '0'.repeat(128) },
    })
    expect(await unwrapGiftWrap(badRumorSig, bobSigner)).toBeNull()

    // Reject mismatched rumor id
    const badRumorId = await wrapCustomLayers({
      senderSk: aliceSk,
      recipientPk: bobPk,
      rumorOverride: { id: 'f'.repeat(64) },
    })
    expect(await unwrapGiftWrap(badRumorId, bobSigner)).toBeNull()
  })

  it('routes sendDm through recipient NIP-65 read relays when kind:10050 is missing and publishes kind:10050 via publishDmRelayList', async () => {
    const aliceSk = generateSecretKey()
    const bobSk = generateSecretKey()
    const aliceSigner = makeNip44LocalSigner(aliceSk)
    const alicePk = aliceSigner.pubkey.toLowerCase()
    const bobPk = getPublicKey(bobSk).toLowerCase()

    useAuthStore.setState({ signer: aliceSigner, pubkey: alicePk, method: 'local' })
    useNostrStore.setState({
      relayLists: {
        [bobPk]: {
          pubkey: bobPk,
          read: ['wss://bob-inbox.example.com'],
          write: ['wss://bob-outbox.example.com'],
          created_at: 100,
          fetchedAt: 100,
        },
      },
    })

    vi.spyOn(nostrPool, 'query').mockResolvedValue([])
    const publishSpy = vi
      .spyOn(nostrPool, 'publish')
      .mockResolvedValue([{ relay: 'wss://bob-inbox.example.com', ok: true }])

    await useNostrStore.getState().sendDm(bobPk, 'Hello Bob')
    expect(publishSpy).toHaveBeenCalled()
    expect(publishSpy.mock.calls[0]?.[0]).toEqual([
      'wss://bob-inbox.example.com',
      'wss://bob-outbox.example.com',
    ])

    publishSpy.mockClear()
    const res = await useNostrStore
      .getState()
      .publishDmRelayList(['wss://dm1.example.com', 'ws://127.0.0.1:9000'])
    expect(res.okCount).toBe(1)
    expect(useNostrStore.getState().userDmRelays).toEqual(['wss://dm1.example.com'])
    const dmListEv = publishSpy.mock.calls[0]?.[1]
    expect(dmListEv?.kind).toBe(KIND_DM_RELAYS)
    expect(dmListEv?.tags).toEqual([['relay', 'wss://dm1.example.com']])
  })

  it('classifies Chat conversations into Inbox/WoT/Requests, counts unread messages, formats day labels, and persists chat meta', () => {
    const me = '0'.repeat(64)
    const fav = '1'.repeat(64)
    const follow = '2'.repeat(64)
    const accepted = '3'.repeat(64)
    const wotPeer = '4'.repeat(64)
    const spamPeer = '5'.repeat(64)
    const stranger = '6'.repeat(64)

    const makeConv = (peer: string, sender: string, createdAt = 1000): DmConversation => ({
      peerPubkey: peer,
      latestAt: createdAt,
      lastMessage: {
        id: `id-${peer}`,
        wrapId: `wrap-${peer}`,
        senderPubkey: sender,
        recipientPubkey: sender === me ? peer : me,
        peerPubkey: peer,
        content: 'hey',
        createdAt,
        sealVerified: true,
      },
      messages: [
        {
          id: `id-${peer}`,
          wrapId: `wrap-${peer}`,
          senderPubkey: sender,
          recipientPubkey: sender === me ? peer : me,
          peerPubkey: peer,
          content: 'hey',
          createdAt,
          sealVerified: true,
        },
      ],
    })

    const common = {
      myPubkey: me,
      favoritesSet: new Set([fav]),
      followsSet: new Set([follow]),
      acceptedPeers: new Set([accepted]),
      wotEntries: {
        [wotPeer]: { vouches: 4, by: [follow] },
        [spamPeer]: { vouches: 3, by: [follow] },
      },
      wotMinVouches: 2,
      muteCounts: { [spamPeer]: 5 },
      collectiveMuteDownrank: true,
      collectiveMuteThreshold: 3,
    }

    expect(classifyDmConversation({ ...common, conv: makeConv(fav, fav) })).toBe('inbox')
    expect(classifyDmConversation({ ...common, conv: makeConv(follow, follow) })).toBe('inbox')
    expect(classifyDmConversation({ ...common, conv: makeConv(accepted, accepted) })).toBe('inbox')
    expect(classifyDmConversation({ ...common, conv: makeConv(stranger, me) })).toBe('inbox')
    expect(classifyDmConversation({ ...common, conv: makeConv(wotPeer, wotPeer) })).toBe('wot')
    expect(classifyDmConversation({ ...common, conv: makeConv(spamPeer, spamPeer) })).toBe('requests')
    expect(classifyDmConversation({ ...common, conv: makeConv(stranger, stranger) })).toBe('requests')

    const multiConv: DmConversation = {
      peerPubkey: wotPeer,
      latestAt: 300,
      lastMessage: makeConv(wotPeer, wotPeer, 300).lastMessage,
      messages: [
        makeConv(wotPeer, wotPeer, 100).lastMessage,
        makeConv(wotPeer, me, 200).lastMessage,
        makeConv(wotPeer, wotPeer, 300).lastMessage,
      ],
    }
    expect(countUnreadMessages(multiConv, me, 150)).toBe(1)
    expect(countUnreadMessages(multiConv, me, 300)).toBe(0)

    const nowMs = new Date(2026, 11, 13, 15, 0, 0).getTime()
    expect(formatChatDayLabel(Math.floor(nowMs / 1000), nowMs)).toBe('Today')
    expect(formatChatDayLabel(Math.floor(nowMs / 1000) - 86400, nowMs)).toBe('Yesterday')
    expect(formatChatDayLabel(Math.floor(new Date(2025, 4, 2, 12, 0, 0).getTime() / 1000), nowMs)).toContain('2025')

    saveChatMeta(me, { lastReadByPeer: { [wotPeer]: 300 }, acceptedPeers: [accepted] })
    expect(loadChatMeta(me)).toEqual({
      lastReadByPeer: { [wotPeer]: 300 },
      acceptedPeers: [accepted],
    })
    clearChatMeta(me)
    expect(loadChatMeta(me)).toEqual({ lastReadByPeer: {}, acceptedPeers: [] })
  })

  it('parses and validates NIP-29 group addresses, kind:10009 lists, kind:39000 metadata, and kind:9 messages', () => {
    expect(parseGroupInput("wss://groups.0xchat.com'bitcoin-dev")).toEqual({
      id: 'bitcoin-dev',
      relay: 'wss://groups.0xchat.com',
    })
    expect(parseGroupInput("groups.0xchat.com'nostr_hub")).toEqual({
      id: 'nostr_hub',
      relay: 'wss://groups.0xchat.com',
    })
    expect(parseGroupInput("ws://127.0.0.1:7777'local")).toBeNull()
    expect(parseGroupInput("wss://groups.0xchat.com'bad group id!")).toBeNull()

    const listEv: Event = {
      id: '1'.repeat(64),
      kind: KIND_GROUP_LIST,
      pubkey: 'a'.repeat(64),
      created_at: 100,
      tags: [
        ['alt', 'NIP-29 groups'],
        ['group', 'devs', 'wss://groups.0xchat.com', 'Devs'],
        ['group', 'devs', 'wss://groups.0xchat.com'], // duplicate
        ['group', 'evil', 'ws://192.168.1.10:8080'], // rejected private LAN relay
      ],
      content: '',
      sig: '0'.repeat(128),
    }
    const parsedGroups = parseGroupListEvent(listEv)
    expect(parsedGroups).toEqual([
      { id: 'devs', relay: 'wss://groups.0xchat.com', name: 'Devs' },
    ])

    const updatedTags = buildGroupListTags(
      [...parsedGroups, { id: 'cafeteria', relay: 'wss://relay.groups.example.com' }],
      listEv.tags,
    )
    expect(updatedTags).toEqual([
      ['alt', 'NIP-29 groups'],
      ['group', 'devs', 'wss://groups.0xchat.com', 'Devs'],
      ['group', 'cafeteria', 'wss://relay.groups.example.com'],
    ])

    const meta = parseGroupMetadataEvent(
      {
        id: '2'.repeat(64),
        kind: KIND_GROUP_METADATA,
        pubkey: 'b'.repeat(64),
        created_at: 200,
        tags: [
          ['d', 'devs'],
          ['name', 'Devs Room'],
          ['picture', 'javascript:alert(1)'],
          ['about', 'Builders only'],
          ['private'],
        ],
        content: '',
        sig: '0'.repeat(128),
      },
      'wss://groups.0xchat.com',
    )
    expect(meta).toEqual({
      id: 'devs',
      relay: 'wss://groups.0xchat.com',
      name: 'Devs Room',
      about: 'Builders only',
      isPrivate: true,
      isClosed: false,
      updatedAt: 200,
    })

    const msg = parseGroupMessageEvent(
      {
        id: '3'.repeat(64),
        kind: KIND_GROUP_CHAT_MESSAGE,
        pubkey: 'c'.repeat(64),
        created_at: 300,
        tags: [['h', 'devs']],
        content: 'gm builders',
        sig: '0'.repeat(128),
      },
      'wss://groups.0xchat.com',
    )
    expect(msg?.groupId).toBe('devs')
    expect(msg?.content).toBe('gm builders')
    expect(
      parseGroupMessageEvent(
        {
          id: '4'.repeat(64),
          kind: KIND_GROUP_CHAT_MESSAGE,
          pubkey: 'c'.repeat(64),
          created_at: 300,
          tags: [],
          content: 'no group tag',
          sig: '0'.repeat(128),
        },
        'wss://groups.0xchat.com',
      ),
    ).toBeNull()
  })

  it('orders active NIP-38 music listeners by Favorites > Self > Follows and filters expired or non-follows', () => {
    const me = 'a'.repeat(64)
    const fav = 'b'.repeat(64)
    const follow = 'c'.repeat(64)
    const stranger = 'd'.repeat(64)
    const expiredFav = 'e'.repeat(64)

    const result = selectActiveMusicListeners({
      statuses: {
        [follow]: {
          music: {
            pubkey: follow,
            type: 'music',
            content: 'Follow Track',
            createdAt: 500,
            eventId: '1'.repeat(64),
          },
        },
        [me]: {
          music: {
            pubkey: me,
            type: 'music',
            content: 'Self Track',
            createdAt: 200,
            eventId: '2'.repeat(64),
          },
        },
        [fav]: {
          music: {
            pubkey: fav,
            type: 'music',
            content: 'Fav Track',
            createdAt: 100,
            eventId: '3'.repeat(64),
          },
        },
        [stranger]: {
          music: {
            pubkey: stranger,
            type: 'music',
            content: 'Stranger Track',
            createdAt: 900,
            eventId: '4'.repeat(64),
          },
        },
        [expiredFav]: {
          music: {
            pubkey: expiredFav,
            type: 'music',
            content: 'Expired Track',
            expiration: 999,
            createdAt: 800,
            eventId: '5'.repeat(64),
          },
        },
      },
      myPubkey: me,
      favoritePubkeys: [fav, expiredFav],
      followPubkeys: [follow],
      nowSec: 1000,
      limit: 2,
    })

    expect(result.map((r) => [r.pubkey, r.tier])).toEqual([
      [fav, 0],
      [me, 1],
    ])
  })

  it('defaults composerSize to default, updates to md and lg, and ignores invalid values', () => {
    const store = useSettingsStore.getState()
    expect(store.composerSize).toBe('default')

    store.setComposerSize('md')
    expect(useSettingsStore.getState().composerSize).toBe('md')

    store.setComposerSize('lg')
    expect(useSettingsStore.getState().composerSize).toBe('lg')

    // @ts-expect-error runtime guard test for invalid input
    store.setComposerSize('xl')
    expect(useSettingsStore.getState().composerSize).toBe('lg')

    store.setComposerSize('default')
    expect(useSettingsStore.getState().composerSize).toBe('default')
  })

  it('tracks real NIP-29 group relay status (error/auth/connected) and parses kind 11 + dot group IDs', () => {
    const dotted = parseGroupInput("wss://groups.example.com'btc.devs")
    expect(dotted).toEqual({ id: 'btc.devs', relay: 'wss://groups.example.com' })

    const threadMsg = parseGroupMessageEvent(
      {
        id: '9'.repeat(64),
        kind: KIND_GROUP_THREAD,
        pubkey: 'c'.repeat(64),
        created_at: 400,
        tags: [['h', 'btc.devs']],
        content: 'thread hello',
        sig: '0'.repeat(128),
      },
      'wss://groups.example.com',
    )
    expect(threadMsg?.groupId).toBe('btc.devs')

    let capturedHandlers:
      | {
          onevent: (ev: Event) => void
          oneose?: () => void
          onclose?: (relayUrl: string, reasons: string[]) => void
        }
      | undefined
    const closeSpy = vi.fn()
    const subSpy = vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((_relays, _filters, handlers) => {
      capturedHandlers = handlers
      return { close: closeSpy }
    })

    const group = { id: 'btc.devs', relay: 'wss://groups.example.com' }
    const gKey = makeGroupKey(group.relay, group.id)

    const unsub1 = useGroupsStore.getState().subscribeGroupChat(group)
    expect(useGroupsStore.getState().connectionByKey[gKey]).toEqual({ status: 'connecting' })

    capturedHandlers?.onclose?.(group.relay, ['auth-required: sign in'])
    expect(useGroupsStore.getState().connectionByKey[gKey]?.status).toBe('error')
    expect(useGroupsStore.getState().connectionByKey[gKey]?.reason).toMatch(/NIP-42 authentication/i)
    unsub1()

    const unsub2 = useGroupsStore.getState().subscribeGroupChat(group)
    capturedHandlers?.onclose?.(group.relay, ['connection failed'])
    expect(useGroupsStore.getState().connectionByKey[gKey]?.status).toBe('error')
    expect(useGroupsStore.getState().connectionByKey[gKey]?.reason).toMatch(/connection failed/i)
    unsub2()

    const unsub3 = useGroupsStore.getState().subscribeGroupChat(group)
    capturedHandlers?.oneose?.()
    expect(useGroupsStore.getState().connectionByKey[gKey]).toEqual({ status: 'connected' })
    unsub3()

    expect(subSpy).toHaveBeenCalledTimes(3)
    expect(closeSpy).toHaveBeenCalledTimes(3)
    useGroupsStore.getState().resetGroups()
  })
})
