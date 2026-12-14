// @vitest-environment jsdom
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure'
import { afterEach, describe, expect, it, vi } from 'vitest'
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
import { LocalKeySigner } from '../nostr/signer'
import { useAuthStore } from '../store/useAuthStore'
import { useGroupsStore } from '../store/useGroupsStore'
import { useSettingsStore } from '../store/useSettingsStore'

describe('Wave C3 — NIP-29 Scoped AUTH, Roster, Moderation Delete & Group Discovery', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    useAuthStore.setState({ signer: null, pubkey: null, method: null })
    useGroupsStore.getState().resetGroups()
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
})
