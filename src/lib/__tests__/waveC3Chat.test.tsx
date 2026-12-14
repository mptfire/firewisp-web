// @vitest-environment jsdom
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  aggregateDiscoveredGroups,
  isDeletedGroupMetadata,
  KIND_GROUP_ADMINS,
  KIND_GROUP_CHAT_MESSAGE,
  KIND_GROUP_DELETE_EVENT,
  KIND_GROUP_LIST,
  KIND_GROUP_MEMBERS,
  KIND_GROUP_METADATA,
  makeGroupKey,
  normalizeDiscoveryRelayInput,
  parseGroupAdminsEvent,
  parseGroupDeleteEvent,
  parseGroupMembersEvent,
} from '../nostr/nip29'
import { nostrPool } from '../nostr/pool'
import { groupDmConversations, loadChatMeta, saveChatMeta } from '../nostr/dmView'
import { createGiftWrappedDm, type DecryptedDm } from '../nostr/nip17'
import { LocalKeySigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useGroupsStore } from '../store/useGroupsStore'
import { useNostrStore } from '../store/useNostrStore'
import { useSettingsStore } from '../store/useSettingsStore'

describe('Wave C3 — NIP-29 Scoped AUTH, Roster, Moderation Delete & Group Discovery', () => {
  beforeEach(() => {
    vi.spyOn(useNostrStore.getState(), 'fetchProfiles').mockResolvedValue()
  })

  afterEach(() => {
    vi.restoreAllMocks()
    localStorage.clear()
    useAuthStore.setState({ signer: null, pubkey: null, method: null })
    useGroupsStore.getState().resetGroups()
    useNostrStore.setState({
      dms: [],
      relayLists: {},
      userReadRelays: [],
      userWriteRelays: [],
      userDmRelays: [],
    })
  })

  it('parses kind:39001 admins, kind:39002 members, kind:9005 deletions, and aggregates discovery results', () => {
    const relayA = 'wss://pyramid.fiatjaf.com'
    const relayB = 'wss://spatia-arcana.com'
    const adminSk = generateSecretKey()
    const modSigner = new LocalKeySigner(adminSk)
    const memberPk = 'b'.repeat(64)
    const follower1Sk = generateSecretKey()
    const follower2Sk = generateSecretKey()
    const targetMsgId = 'd'.repeat(64)

    const adminsEv = finalizeEvent(
      {
        kind: KIND_GROUP_ADMINS,
        created_at: 1000,
        tags: [
          ['d', 'bitfest'],
          ['p', modSigner.pubkey, 'admin', 'mod'],
          ['p', 'not-hex', 'admin'],
        ],
        content: '',
      },
      adminSk,
    )
    expect(parseGroupAdminsEvent(adminsEv, relayA)).toEqual({
      groupId: 'bitfest',
      relay: relayA,
      admins: [{ pubkey: modSigner.pubkey, roles: ['admin', 'mod'] }],
      updatedAt: 1000,
    })

    const membersEv = finalizeEvent(
      {
        kind: KIND_GROUP_MEMBERS,
        created_at: 1100,
        tags: [
          ['d', 'bitfest'],
          ['p', modSigner.pubkey],
          ['p', memberPk],
          ['p', memberPk.toUpperCase()], // duplicate ignored
        ],
        content: '',
      },
      adminSk,
    )
    expect(parseGroupMembersEvent(membersEv, relayA)).toEqual({
      groupId: 'bitfest',
      relay: relayA,
      members: [modSigner.pubkey, memberPk],
      updatedAt: 1100,
    })

    const deleteEv = finalizeEvent(
      {
        kind: KIND_GROUP_DELETE_EVENT,
        created_at: 1200,
        tags: [
          ['h', 'bitfest'],
          ['e', targetMsgId],
        ],
        content: '',
      },
      adminSk,
    )
    expect(parseGroupDeleteEvent(deleteEv, relayA)).toEqual({
      id: deleteEv.id,
      groupId: 'bitfest',
      relay: relayA,
      moderatorPubkey: modSigner.pubkey,
      deletedEventIds: [targetMsgId],
      createdAt: 1200,
    })

    expect(normalizeDiscoveryRelayInput('pyramid.fiatjaf.com/')).toBe('wss://pyramid.fiatjaf.com')
    expect(normalizeDiscoveryRelayInput('ws://127.0.0.1:4869')).toBeNull()
    expect(isDeletedGroupMetadata({ name: '[deleted]' })).toBe(true)

    const activeMeta = finalizeEvent(
      {
        kind: KIND_GROUP_METADATA,
        created_at: 2000,
        tags: [
          ['d', 'bitfest'],
          ['name', 'Bitfest'],
          ['about', 'Bitcoin festival chat'],
          ['open'],
        ],
        content: '',
      },
      adminSk,
    )
    const deletedMeta = finalizeEvent(
      {
        kind: KIND_GROUP_METADATA,
        created_at: 2100,
        tags: [
          ['d', 'ghost'],
          ['name', '[deleted]'],
        ],
        content: '',
      },
      adminSk,
    )
    const follow1List = finalizeEvent(
      {
        kind: KIND_GROUP_LIST,
        created_at: 2200,
        tags: [
          ['group', 'bitfest', relayA, 'Bitfest'],
          ['group', 'study', relayB, 'Nostr Study'],
        ],
        content: '',
      },
      follower1Sk,
    )
    const follow2List = finalizeEvent(
      {
        kind: KIND_GROUP_LIST,
        created_at: 2300,
        tags: [['group', 'study', relayB, 'Nostr Study']],
        content: '',
      },
      follower2Sk,
    )

    const discovered = aggregateDiscoveredGroups({
      metadataByRelay: [{ relay: relayA, events: [activeMeta, deletedMeta] }],
      followGroupListEvents: [follow1List, follow2List],
    })
    expect(discovered.map((g) => g.id)).toEqual(['study', 'bitfest'])
    expect(discovered[0]).toMatchObject({
      id: 'study',
      relay: relayB,
      followerCount: 2,
      source: 'follows',
    })
    expect(discovered[1]).toMatchObject({
      id: 'bitfest',
      relay: relayA,
      followerCount: 1,
      source: 'both',
      about: 'Bitcoin festival chat',
    })
  })

  it('scopes NIP-29 NIP-42 AUTH to group.relay, syncs roster/deletions, and rejects unauthorized kind:9005', async () => {
    const relay = 'wss://private.groups.example'
    const otherRelay = 'wss://thirdparty.relay.example'
    const meSk = generateSecretKey()
    const adminSk = generateSecretKey()
    const strangerSk = generateSecretKey()
    const me = new LocalKeySigner(meSk)
    const admin = new LocalKeySigner(adminSk)
    const stranger = new LocalKeySigner(strangerSk)

    useAuthStore.setState({ signer: me, pubkey: me.pubkey, method: 'local' })

    const hooks: {
      onEvent: ((ev: any) => void) | null
      onAuth: ((url: string) => unknown) | undefined
    } = {
      onEvent: null,
      onAuth: undefined,
    }

    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((_relays, _filters, handlers) => {
      hooks.onEvent = handlers.onevent
      hooks.onAuth = handlers.onauth
      return { close: () => {} }
    })

    const group = { id: 'builders', relay }
    const key = makeGroupKey(relay, 'builders')
    const unsub = useGroupsStore.getState().subscribeGroupChat(group)

    expect(hooks.onAuth).toBeDefined()
    expect(hooks.onAuth?.(relay)).toBeTypeOf('function')
    expect(hooks.onAuth?.(otherRelay)).toBeUndefined()

    const adminsEv = finalizeEvent(
      {
        kind: KIND_GROUP_ADMINS,
        created_at: 1000,
        tags: [
          ['d', 'builders'],
          ['p', admin.pubkey, 'admin'],
        ],
        content: '',
      },
      adminSk,
    )
    const membersEv = finalizeEvent(
      {
        kind: KIND_GROUP_MEMBERS,
        created_at: 1005,
        tags: [
          ['d', 'builders'],
          ['p', admin.pubkey],
          ['p', me.pubkey],
        ],
        content: '',
      },
      adminSk,
    )
    const msgByMe = finalizeEvent(
      {
        kind: KIND_GROUP_CHAT_MESSAGE,
        created_at: 1010,
        tags: [['h', 'builders']],
        content: 'My message',
      },
      meSk,
    )
    const msgByAdmin = finalizeEvent(
      {
        kind: KIND_GROUP_CHAT_MESSAGE,
        created_at: 1011,
        tags: [['h', 'builders']],
        content: 'Admin message',
      },
      adminSk,
    )

    hooks.onEvent?.(adminsEv)
    hooks.onEvent?.(membersEv)
    hooks.onEvent?.(msgByMe)
    hooks.onEvent?.(msgByAdmin)

    expect(useGroupsStore.getState().rosterByKey[key]?.admins).toEqual([
      { pubkey: admin.pubkey, roles: ['admin'] },
    ])
    expect(useGroupsStore.getState().rosterByKey[key]?.members).toEqual([admin.pubkey, me.pubkey])
    expect(useGroupsStore.getState().messagesByKey[key]).toHaveLength(2)

    // Stranger (not author, not listed admin) cannot delete Admin's message
    const unauthorizedDelete = finalizeEvent(
      {
        kind: KIND_GROUP_DELETE_EVENT,
        created_at: 1020,
        tags: [
          ['h', 'builders'],
          ['e', msgByAdmin.id],
        ],
        content: '',
      },
      strangerSk,
    )
    hooks.onEvent?.(unauthorizedDelete)
    expect(useGroupsStore.getState().messagesByKey[key].map((m) => m.id)).toContain(msgByAdmin.id)

    // Admin can delete any message cleanly
    const adminDelete = finalizeEvent(
      {
        kind: KIND_GROUP_DELETE_EVENT,
        created_at: 1025,
        tags: [
          ['h', 'builders'],
          ['e', msgByAdmin.id],
        ],
        content: '',
      },
      adminSk,
    )
    hooks.onEvent?.(adminDelete)
    expect(useGroupsStore.getState().messagesByKey[key].map((m) => m.id)).toEqual([msgByMe.id])

    // Author deleteGroupMessage publishes kind:9005 with scoped onauth to group.relay
    let publishedDeleteEv: any = null
    let publishHasOnAuth = false
    let publishBlocksOtherRelay = false
    vi.spyOn(nostrPool, 'publish').mockImplementation(async (_relays, ev, opts) => {
      publishedDeleteEv = ev
      publishHasOnAuth = typeof opts?.onauth?.(relay) === 'function'
      publishBlocksOtherRelay = opts?.onauth?.(otherRelay) === undefined
      return [{ relay, ok: true }]
    })

    await useGroupsStore.getState().deleteGroupMessage(group, msgByMe.id)
    expect(publishedDeleteEv?.kind).toBe(KIND_GROUP_DELETE_EVENT)
    expect(publishedDeleteEv?.tags).toContainEqual(['h', 'builders'])
    expect(publishedDeleteEv?.tags).toContainEqual(['e', msgByMe.id])
    expect(publishHasOnAuth).toBe(true)
    expect(publishBlocksOtherRelay).toBe(true)
    expect(useGroupsStore.getState().messagesByKey[key]).toEqual([])
    unsub()
  })

  it('discovers public NIP-29 groups across curated and custom relays without auth leaks', async () => {
    const relayHost = 'wss://pyramid.fiatjaf.com'
    const customRelay = 'wss://custom.nip29.example'
    const creatorSk = generateSecretKey()
    const followSk = generateSecretKey()
    const followSigner = new LocalKeySigner(followSk)

    useSettingsStore.setState({ strictRelayOnly: false })

    const metaEv = finalizeEvent(
      {
        kind: KIND_GROUP_METADATA,
        created_at: 3000,
        tags: [
          ['d', 'firewisp-chat'],
          ['name', 'Fire Wisp Hangout'],
          ['about', 'Open community room'],
          ['open'],
        ],
        content: '',
      },
      creatorSk,
    )
    const deletedEv = finalizeEvent(
      {
        kind: KIND_GROUP_METADATA,
        created_at: 3005,
        tags: [
          ['d', 'tombstone'],
          ['name', '[deleted]'],
        ],
        content: '',
      },
      creatorSk,
    )
    const followListEv = finalizeEvent(
      {
        kind: KIND_GROUP_LIST,
        created_at: 3100,
        tags: [['group', 'firewisp-chat', customRelay, 'Fire Wisp Hangout']],
        content: '',
      },
      followSk,
    )

    vi.spyOn(nostrPool, 'getStatuses').mockReturnValue({
      [relayHost]: 'error',
      [customRelay]: 'connected',
    })
    vi.spyOn(nostrPool, 'query').mockImplementation(async (relays, filter) => {
      if (filter.kinds?.includes(KIND_GROUP_METADATA)) {
        if (relays.includes(customRelay)) return [metaEv, deletedEv]
        return []
      }
      if (filter.kinds?.includes(KIND_GROUP_LIST)) {
        return [followListEv]
      }
      return []
    })

    await useGroupsStore.getState().discoverGroups({
      customRelay: 'custom.nip29.example',
      follows: [followSigner.pubkey],
    })

    const state = useGroupsStore.getState()
    expect(state.discoveryLoading).toBe(false)
    expect(state.discoveryCustomRelays).toEqual([customRelay])
    expect(state.discoveryRelayStatus[customRelay]).toEqual({ status: 'ok', count: 1 })
    expect(state.discoveryRelayStatus[relayHost]?.status).toBe('error')
    expect(state.discoveredGroups).toHaveLength(1)
    expect(state.discoveredGroups[0]).toMatchObject({
      id: 'firewisp-chat',
      relay: customRelay,
      name: 'Fire Wisp Hangout',
      followerCount: 1,
      source: 'both',
    })
  })

  it('falls back to writeRelays without auth when recipient kind:10050 fails and reports reasons when all fail', async () => {
    const senderSk = generateSecretKey()
    const recipientSk = generateSecretKey()
    const sender = new LocalKeySigner(senderSk)
    const recipient = new LocalKeySigner(recipientSk)
    const deadDmRelay = 'wss://dead-dm.example.com'
    const fallbackWriteRelay = 'wss://fallback-write.example.com'

    useAuthStore.setState({ signer: sender, pubkey: sender.pubkey, method: 'local' })
    useSettingsStore.setState({ strictRelayOnly: false })
    useNostrStore.setState({
      userWriteRelays: [fallbackWriteRelay],
      userReadRelays: [fallbackWriteRelay],
      userDmRelays: ['wss://own-dm.example.com'],
    })

    const recipient10050 = finalizeEvent(
      {
        kind: 10050,
        created_at: 2000,
        tags: [['relay', deadDmRelay]],
        content: '',
      },
      recipientSk,
    )

    vi.spyOn(nostrPool, 'query').mockImplementation(async (_relays, filter) => {
      if (filter.kinds?.includes(10050)) return [recipient10050]
      return []
    })

    const publishCalls: Array<{ relays: string[]; hasOnAuth: boolean; tags: string[][] }> = []
    vi.spyOn(nostrPool, 'publish').mockImplementation(async (relays, ev, opts) => {
      publishCalls.push({ relays, hasOnAuth: Boolean(opts?.onauth), tags: ev.tags })
      if (relays.includes(deadDmRelay)) {
        return relays.map((r) => ({ relay: r, ok: false, reason: 'auth-required' }))
      }
      return relays.map((r) => ({ relay: r, ok: true }))
    })

    const dm = await useNostrStore.getState().sendDm(recipient.pubkey, 'hello fallback')
    expect(dm.content).toBe('hello fallback')

    const recipientCalls = publishCalls.filter((c) => !c.hasOnAuth)
    expect(recipientCalls.some((c) => c.relays.includes(deadDmRelay))).toBe(true)
    expect(recipientCalls.some((c) => c.relays.includes(fallbackWriteRelay))).toBe(true)
    // Ensure recipient relays never received NIP-42 onauth
    expect(publishCalls.every((c) => !(c.relays.includes(deadDmRelay) && c.hasOnAuth))).toBe(true)

    vi.spyOn(nostrPool, 'publish').mockImplementation(async (relays) =>
      relays.map((r) => ({ relay: r, ok: false, reason: 'connection closed' })),
    )

    await expect(useNostrStore.getState().sendDm(recipient.pubkey, 'still broken')).rejects.toThrow(
      /Could not deliver encrypted message to any relay \(dead-dm\.example\.com: connection closed/,
    )
  })

  it('persists hiddenBeforeByPeer in ChatMetaState and hides older messages while showing newer ones', () => {
    const me = 'a'.repeat(64)
    const peer = 'b'.repeat(64)

    saveChatMeta(me, {
      lastReadByPeer: { [peer]: 200 },
      acceptedPeers: [peer],
      hiddenBeforeByPeer: { [peer]: 200 },
    })

    const loaded = loadChatMeta(me)
    expect(loaded).toEqual({
      lastReadByPeer: { [peer]: 200 },
      acceptedPeers: [peer],
      hiddenBeforeByPeer: { [peer]: 200 },
    })

    const dms: DecryptedDm[] = [
      {
        id: 'old-1',
        wrapId: 'w-1',
        senderPubkey: peer,
        recipientPubkey: me,
        peerPubkey: peer,
        content: 'old message',
        createdAt: 150,
        sealVerified: true,
      },
      {
        id: 'cutoff-2',
        wrapId: 'w-2',
        senderPubkey: peer,
        recipientPubkey: me,
        peerPubkey: peer,
        content: 'cutoff message',
        createdAt: 200,
        sealVerified: true,
      },
    ]

    expect(groupDmConversations(dms, new Set(), loaded.hiddenBeforeByPeer)).toEqual([])

    const newerDm: DecryptedDm = {
      id: 'new-3',
      wrapId: 'w-3',
      senderPubkey: peer,
      recipientPubkey: me,
      peerPubkey: peer,
      content: 'fresh message',
      createdAt: 201,
      sealVerified: true,
    }
    const convs = groupDmConversations([...dms, newerDm], new Set(), loaded.hiddenBeforeByPeer)
    expect(convs).toHaveLength(1)
    expect(convs[0].messages.map((m) => m.id)).toEqual(['new-3'])
  })

  it('refreshDms clears cooldowns, queries DM relays with scoped onauth, and merges newly unwrapped DMs', async () => {
    const senderSk = generateSecretKey()
    const meSk = generateSecretKey()
    const sender = new LocalKeySigner(senderSk)
    const me = new LocalKeySigner(meSk)
    const ownDmRelay = 'wss://own-dm.example.com'
    const readRelay = 'wss://read-only.example.com'

    useAuthStore.setState({ signer: me, pubkey: me.pubkey, method: 'local' })
    useSettingsStore.setState({ strictRelayOnly: false })
    useNostrStore.setState({
      userReadRelays: [readRelay],
      userDmRelays: [ownDmRelay],
      dms: [],
    })

    const { recipientWrap } = await createGiftWrappedDm(sender, me.pubkey, 'missed while offline')

    const clearSpy = vi.spyOn(nostrPool, 'clearRelayCooldown')
    let onAuthOwn = false
    let onAuthOther = true
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((relays, _filters, handlers) => {
      onAuthOwn = typeof handlers.onauth?.(ownDmRelay) === 'function'
      onAuthOther = handlers.onauth?.(readRelay) !== undefined
      expect(relays).toContain(ownDmRelay)
      expect(relays).toContain(readRelay)
      setTimeout(() => {
        handlers.onevent(recipientWrap)
        handlers.oneose?.()
      }, 0)
      return { close: () => {} }
    })

    const res = await useNostrStore.getState().refreshDms()
    expect(clearSpy).toHaveBeenCalledWith(ownDmRelay)
    expect(onAuthOwn).toBe(true)
    expect(onAuthOther).toBe(false)
    expect(res.foundCount).toBe(1)
    expect(res.relayCount).toBeGreaterThanOrEqual(2)
    expect(useNostrStore.getState().dms.map((d) => d.content)).toEqual(['missed while offline'])
  })

  it('queues out-of-order kind:9005 until kind:39001 arrives and honors strictRelayOnly for pre-populated userDmRelays', async () => {
    const relay = 'wss://mod-order.groups.example'
    const adminSk = generateSecretKey()
    const memberSk = generateSecretKey()
    const strangerSk = generateSecretKey()
    const meSk = generateSecretKey()
    const admin = new LocalKeySigner(adminSk)
    const me = new LocalKeySigner(meSk)

    useAuthStore.setState({ signer: me, pubkey: me.pubkey, method: 'local' })

    const hooks: { onEvent: ((ev: any) => void) | null } = { onEvent: null }
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((_relays, _filters, handlers) => {
      hooks.onEvent = handlers.onevent
      return { close: () => {} }
    })

    const group = { id: 'modroom', relay }
    const key = makeGroupKey(relay, 'modroom')
    const unsub = useGroupsStore.getState().subscribeGroupChat(group)

    const memberMsg = finalizeEvent(
      {
        kind: KIND_GROUP_CHAT_MESSAGE,
        created_at: 1000,
        tags: [['h', 'modroom']],
        content: 'Legitimate message',
      },
      memberSk,
    )
    const strangerDelete = finalizeEvent(
      {
        kind: KIND_GROUP_DELETE_EVENT,
        created_at: 1001,
        tags: [
          ['h', 'modroom'],
          ['e', memberMsg.id],
        ],
        content: '',
      },
      strangerSk,
    )
    const adminMsg = finalizeEvent(
      {
        kind: KIND_GROUP_CHAT_MESSAGE,
        created_at: 1002,
        tags: [['h', 'modroom']],
        content: 'Second message',
      },
      memberSk,
    )
    const earlyAdminDelete = finalizeEvent(
      {
        kind: KIND_GROUP_DELETE_EVENT,
        created_at: 1003,
        tags: [
          ['h', 'modroom'],
          ['e', adminMsg.id],
        ],
        content: '',
      },
      adminSk,
    )
    const adminsEv = finalizeEvent(
      {
        kind: KIND_GROUP_ADMINS,
        created_at: 1005,
        tags: [
          ['d', 'modroom'],
          ['p', admin.pubkey, 'admin'],
        ],
        content: '',
      },
      adminSk,
    )

    // Out-of-order: stranger deletion + admin deletion arrive BEFORE kind:39001
    hooks.onEvent?.(memberMsg)
    hooks.onEvent?.(strangerDelete)
    hooks.onEvent?.(adminMsg)
    hooks.onEvent?.(earlyAdminDelete)
    expect(useGroupsStore.getState().messagesByKey[key].map((m) => m.id)).toEqual([
      memberMsg.id,
      adminMsg.id,
    ])

    // Once kind:39001 lands, only earlyAdminDelete applies; strangerDelete remains rejected
    hooks.onEvent?.(adminsEv)
    expect(useGroupsStore.getState().messagesByKey[key].map((m) => m.id)).toEqual([memberMsg.id])
    unsub()

    // strictRelayOnly=true must NOT query or auth to out-of-list userDmRelays in subscribeDms/refreshDms/fetchUserDmRelays
    const forbiddenDmRelay = 'wss://outside-dm.example.com'
    const configuredRead = 'wss://relay.firewisp.de'
    useSettingsStore.setState({ strictRelayOnly: true })
    useNostrStore.setState({
      userReadRelays: [configuredRead],
      userDmRelays: [forbiddenDmRelay],
    })

    const seenSubRelays: Array<readonly string[]> = []
    let dmOnAuthForbidden: unknown
    vi.spyOn(nostrPool, 'subscribeVerified').mockImplementation((relays, _filters, handlers) => {
      seenSubRelays.push(relays)
      dmOnAuthForbidden = handlers.onauth?.(forbiddenDmRelay)
      setTimeout(() => handlers.oneose?.(), 0)
      return { close: () => {} }
    })
    const querySpy = vi.spyOn(nostrPool, 'query').mockResolvedValue([])

    const unsubDms = useNostrStore.getState().subscribeDms()
    unsubDms()
    await useNostrStore.getState().refreshDms()
    await useNostrStore.getState().fetchUserDmRelays()

    expect(seenSubRelays.every((list) => !list.includes(forbiddenDmRelay))).toBe(true)
    expect(dmOnAuthForbidden).toBeUndefined()
    expect(
      querySpy.mock.calls.every(([relays]) => !relays.includes(forbiddenDmRelay)),
    ).toBe(true)
  })
})
