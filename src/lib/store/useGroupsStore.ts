import type { Event } from 'nostr-tools/pure'
import { create } from 'zustand'
import { FIREWISP_RELAY } from '../constants'
import { appendNip30EmojiTags } from '../nostr/customEmotes'
import { computeNextReplaceableCreatedAt } from '../nostr/lists'
import { createScopedRelayAuthHandler, type RelayAuthResolver } from '../nostr/nip42'
import {
  aggregateDiscoveredGroups,
  buildGroupListTags,
  CURATED_NIP29_DISCOVERY_RELAYS,
  isDeletedGroupMetadata,
  KIND_GROUP_ADMINS,
  KIND_GROUP_CHAT_MESSAGE,
  KIND_GROUP_DELETE_EVENT,
  KIND_GROUP_LIST,
  KIND_GROUP_MEMBERS,
  KIND_GROUP_METADATA,
  KIND_GROUP_REACTION,
  KIND_GROUP_THREAD,
  makeGroupKey,
  normalizeDiscoveryRelayInput,
  parseGroupAdminsEvent,
  parseGroupDeleteEvent,
  parseGroupListEvent,
  parseGroupMembersEvent,
  parseGroupMessageEvent,
  parseGroupMetadataEvent,
  parseGroupReactionEvent,
  type Nip29DiscoveredGroup,
  type Nip29GroupMessage,
  type Nip29GroupMetadata,
  type Nip29GroupReaction,
  type Nip29GroupRef,
  type Nip29GroupRoster,
} from '../nostr/nip29'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../nostr/nsecGuard'
import { nostrPool } from '../nostr/pool'
import { isValidHex64, sanitizePublicHttpsUrl } from '../sanitize'
import { useAuthStore } from './useAuthStore'
import { useNostrStore } from './useNostrStore'
import { useSettingsStore } from './useSettingsStore'

const MAX_MESSAGES_PER_GROUP = 250
const GROUP_CONNECT_TIMEOUT_MS = 10_000

export interface GroupConnectionState {
  status: 'connecting' | 'connected' | 'error'
  reason?: string
}

export interface DiscoveryRelayState {
  status: 'loading' | 'ok' | 'error'
  count: number
  error?: string
}

function createGroupRelayAuth(relay: string): RelayAuthResolver | undefined {
  const signer = useAuthStore.getState().signer
  if (!signer?.canSign) return undefined
  return createScopedRelayAuthHandler({
    allowedRelays: [relay],
    signer,
    getActivePubkey: () => useAuthStore.getState().pubkey,
  })
}

function extractRelayHost(relay: string): string {
  try {
    return new URL(relay).hostname
  } catch {
    return relay
  }
}

function formatGroupCloseReason(relay: string, reasons: string[]): string {
  const host = extractRelayHost(relay)
  const raw = reasons
    .map((r) => r.trim())
    .filter(Boolean)
    .join('; ')
  if (/auth-required/i.test(raw)) {
    return `Relay ${host} requires NIP-42 authentication for this group (${raw}).`
  }
  if (/restricted/i.test(raw)) {
    return `Relay ${host} restricted access to this group (${raw}).`
  }
  if (raw) {
    return `Could not load messages from ${host}: ${raw}`
  }
  return `Could not connect to ${host} — the group relay may be offline or unreachable.`
}

export interface GroupsState {
  ownerPubkey: string | null
  groups: Nip29GroupRef[]
  metadataByKey: Record<string, Nip29GroupMetadata>
  rosterByKey: Record<string, Nip29GroupRoster>
  messagesByKey: Record<string, Nip29GroupMessage[]>
  reactionsByKey: Record<string, Record<string, Nip29GroupReaction[]>>
  deletedIdsByKey: Record<string, Record<string, true>>
  connectionByKey: Record<string, GroupConnectionState>
  discoveredGroups: Nip29DiscoveredGroup[]
  discoveryLoading: boolean
  discoveryCustomRelays: string[]
  discoveryRelayStatus: Record<string, DiscoveryRelayState>
  rawGroupListEvent: Event | null
  loading: boolean
  sending: boolean

  fetchSubscribedGroups: (pubkey: string) => Promise<void>
  subscribeGroupChat: (group: Nip29GroupRef) => () => void
  sendGroupMessage: (
    group: Nip29GroupRef,
    text: string,
    opts?: { replyTo?: { id: string; pubkey: string } },
  ) => Promise<Nip29GroupMessage>
  sendGroupReaction: (
    group: Nip29GroupRef,
    targetMessageId: string,
    targetPubkey: string,
    emoji: string,
    emojiUrl?: string,
  ) => Promise<Nip29GroupReaction>
  deleteGroupMessage: (group: Nip29GroupRef, targetMessageId: string) => Promise<void>
  discoverGroups: (opts?: { customRelay?: string; follows?: readonly string[] }) => Promise<void>
  seedGroupMetadata: (meta: Nip29GroupMetadata) => void
  addGroup: (group: Nip29GroupRef) => Promise<boolean>
  removeGroup: (groupKey: string) => Promise<boolean>
  resetGroups: () => void
}

function getRelays() {
  const settings = useSettingsStore.getState()
  const nostr = useNostrStore.getState()
  const readRelays = [
    ...new Set([
      ...settings.getReadRelays(),
      ...nostr.userReadRelays,
      ...(settings.strictRelayOnly ? [] : [FIREWISP_RELAY]),
    ]),
  ].slice(0, 10)
  const writeRelays = [
    ...new Set([...settings.getWriteRelays(), ...nostr.userWriteRelays]),
  ].slice(0, 10)
  return { readRelays, writeRelays }
}

function mergeGroupMessages(
  existing: readonly Nip29GroupMessage[],
  incoming: Nip29GroupMessage,
): Nip29GroupMessage[] {
  if (existing.some((m) => m.id === incoming.id)) return existing as Nip29GroupMessage[]
  const next = [...existing, incoming].sort(
    (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
  )
  return next.length > MAX_MESSAGES_PER_GROUP
    ? next.slice(next.length - MAX_MESSAGES_PER_GROUP)
    : next
}

export const useGroupsStore = create<GroupsState>((set, get) => ({
  ownerPubkey: null,
  groups: [],
  metadataByKey: {},
  rosterByKey: {},
  messagesByKey: {},
  reactionsByKey: {},
  deletedIdsByKey: {},
  connectionByKey: {},
  discoveredGroups: [],
  discoveryLoading: false,
  discoveryCustomRelays: [],
  discoveryRelayStatus: {},
  rawGroupListEvent: null,
  loading: false,
  sending: false,

  fetchSubscribedGroups: async (rawPubkey) => {
    const pubkey = rawPubkey.trim().toLowerCase()
    if (!pubkey) return
    set({ loading: true, ownerPubkey: pubkey })
    try {
      const { readRelays } = getRelays()
      if (readRelays.length === 0) {
        set({ loading: false })
        return
      }
      const events = await nostrPool
        .query(readRelays, { kinds: [KIND_GROUP_LIST], authors: [pubkey], limit: 3 }, 3500)
        .catch(() => [] as Event[])

      if (useAuthStore.getState().pubkey?.toLowerCase() !== pubkey) return

      let latest: Event | null = get().rawGroupListEvent
      for (const ev of events) {
        if (ev.kind !== KIND_GROUP_LIST) continue
        if (
          !latest ||
          ev.created_at > latest.created_at ||
          (ev.created_at === latest.created_at && ev.id < latest.id)
        ) {
          latest = ev
        }
      }

      const parsedGroups = latest ? parseGroupListEvent(latest) : get().groups
      set({
        groups: parsedGroups,
        rawGroupListEvent: latest,
        loading: false,
      })

      // Best-effort metadata fetch for first 15 subscribed groups
      const metaSlice = parsedGroups.slice(0, 15)
      if (metaSlice.length > 0) {
        const metaResults = await Promise.all(
          metaSlice.map(async (g) => {
            const evs = await nostrPool
              .query([g.relay], { kinds: [KIND_GROUP_METADATA], '#d': [g.id], limit: 2 }, 3000)
              .catch(() => [] as Event[])
            let bestMeta = null as ReturnType<typeof parseGroupMetadataEvent>
            for (const ev of evs) {
              const parsed = parseGroupMetadataEvent(ev, g.relay)
              if (!parsed) continue
              if (!bestMeta || parsed.updatedAt > bestMeta.updatedAt) {
                bestMeta = parsed
              }
            }
            return bestMeta ? { key: makeGroupKey(g.relay, g.id), meta: bestMeta } : null
          }),
        )
        if (useAuthStore.getState().pubkey?.toLowerCase() !== pubkey) return
        const updates: Record<string, Nip29GroupMetadata> = {}
        for (const item of metaResults) {
          if (item) updates[item.key] = item.meta
        }
        if (Object.keys(updates).length > 0) {
          set((s) => ({ metadataByKey: { ...s.metadataByKey, ...updates } }))
        }
      }
    } catch {
      set({ loading: false })
    }
  },

  subscribeGroupChat: (group) => {
    const key = makeGroupKey(group.relay, group.id)
    const host = extractRelayHost(group.relay)
    let active = true
    let hadCloseError = false
    let latestAdminsAt = -1
    let latestMembersAt = -1
    const pendingDeletes: NonNullable<ReturnType<typeof parseGroupDeleteEvent>>[] = []
    const MAX_PENDING_DELETES = 200

    set((s) => ({
      connectionByKey: {
        ...s.connectionByKey,
        [key]: { status: 'connecting' },
      },
    }))

    const timeoutId = setTimeout(() => {
      if (!active) return
      if (get().connectionByKey[key]?.status === 'connecting') {
        set((s) => ({
          connectionByKey: {
            ...s.connectionByKey,
            [key]: {
              status: 'error',
              reason: `Timed out connecting to ${host} — relay may be offline or unreachable.`,
            },
          },
        }))
      }
    }, GROUP_CONNECT_TIMEOUT_MS)

    const onauth = createGroupRelayAuth(group.relay)
    const sub = nostrPool.subscribeVerified(
      [group.relay],
      [
        {
          kinds: [
            KIND_GROUP_CHAT_MESSAGE,
            KIND_GROUP_THREAD,
            KIND_GROUP_REACTION,
            KIND_GROUP_DELETE_EVENT,
          ],
          '#h': [group.id],
          limit: 150,
        },
        {
          kinds: [KIND_GROUP_METADATA, KIND_GROUP_ADMINS, KIND_GROUP_MEMBERS],
          '#d': [group.id],
          limit: 6,
        },
      ],
      {
        ...(onauth ? { onauth } : {}),
        onevent: (ev) => {
          if (!active) return
          clearTimeout(timeoutId)
          if (ev.kind === KIND_GROUP_METADATA) {
            const parsed = parseGroupMetadataEvent(ev as Event, group.relay)
            if (!parsed || parsed.id !== group.id) return
            set((s) => {
              const prev = s.metadataByKey[key]
              if (prev && parsed.updatedAt < prev.updatedAt) return s
              return { metadataByKey: { ...s.metadataByKey, [key]: parsed } }
            })
            return
          }
          if (ev.kind === KIND_GROUP_ADMINS) {
            const parsed = parseGroupAdminsEvent(ev as Event, group.relay)
            if (!parsed || parsed.groupId !== group.id) return
            if (parsed.updatedAt < latestAdminsAt) return
            latestAdminsAt = parsed.updatedAt
            if (parsed.admins.length > 0) {
              void useNostrStore
                .getState()
                .fetchProfiles(parsed.admins.slice(0, 30).map((a) => a.pubkey))
            }
            set((s) => {
              const prev: Nip29GroupRoster = s.rosterByKey[key] ?? {
                groupId: group.id,
                relay: group.relay,
                admins: [],
                members: [],
                updatedAt: 0,
              }
              const nextAdmins = parsed.admins
              const adminSet = new Set(nextAdmins.map((a) => a.pubkey))
              const currentMsgs = s.messagesByKey[key] ?? []
              const newlyDeletedIds: string[] = []
              for (const del of pendingDeletes) {
                if (adminSet.has(del.moderatorPubkey)) {
                  newlyDeletedIds.push(...del.deletedEventIds)
                }
              }
              const nextDeleted =
                newlyDeletedIds.length > 0 ? { ...(s.deletedIdsByKey[key] ?? {}) } : s.deletedIdsByKey[key]
              if (newlyDeletedIds.length > 0 && nextDeleted) {
                for (const id of newlyDeletedIds) nextDeleted[id] = true
              }
              const delSet = newlyDeletedIds.length > 0 ? new Set(newlyDeletedIds) : null
              const nextMsgs = delSet ? currentMsgs.filter((m) => !delSet.has(m.id)) : currentMsgs

              return {
                rosterByKey: {
                  ...s.rosterByKey,
                  [key]: {
                    ...prev,
                    admins: nextAdmins,
                    updatedAt: Math.max(prev.updatedAt, parsed.updatedAt),
                  },
                },
                ...(newlyDeletedIds.length > 0
                  ? {
                      deletedIdsByKey: { ...s.deletedIdsByKey, [key]: nextDeleted! },
                      messagesByKey:
                        nextMsgs.length === currentMsgs.length
                          ? s.messagesByKey
                          : { ...s.messagesByKey, [key]: nextMsgs },
                    }
                  : {}),
              }
            })
            return
          }
          if (ev.kind === KIND_GROUP_MEMBERS) {
            const parsed = parseGroupMembersEvent(ev as Event, group.relay)
            if (!parsed || parsed.groupId !== group.id) return
            if (parsed.updatedAt < latestMembersAt) return
            latestMembersAt = parsed.updatedAt
            if (parsed.members.length > 0) {
              void useNostrStore.getState().fetchProfiles(parsed.members.slice(0, 40))
            }
            set((s) => {
              const prev: Nip29GroupRoster = s.rosterByKey[key] ?? {
                groupId: group.id,
                relay: group.relay,
                admins: [],
                members: [],
                updatedAt: 0,
              }
              return {
                rosterByKey: {
                  ...s.rosterByKey,
                  [key]: {
                    ...prev,
                    members: parsed.members,
                    updatedAt: Math.max(prev.updatedAt, parsed.updatedAt),
                  },
                },
              }
            })
            return
          }
          if (ev.kind === KIND_GROUP_DELETE_EVENT) {
            const del = parseGroupDeleteEvent(ev as Event, group.relay)
            if (!del || del.groupId !== group.id) return
            set((s) => {
              const currentMsgs = s.messagesByKey[key] ?? []
              const rosterAdmins = s.rosterByKey[key]?.admins ?? []
              const hasAdminsLoaded = latestAdminsAt >= 0 || rosterAdmins.length > 0
              const isAdmin = hasAdminsLoaded && rosterAdmins.some((a) => a.pubkey === del.moderatorPubkey)
              const acceptedIds: string[] = []
              const unresolvedIds: string[] = []
              for (const targetId of del.deletedEventIds) {
                const targetMsg = currentMsgs.find((m) => m.id === targetId)
                if (isAdmin || targetMsg?.pubkey === del.moderatorPubkey) {
                  acceptedIds.push(targetId)
                } else if (!hasAdminsLoaded || !targetMsg) {
                  unresolvedIds.push(targetId)
                }
              }
              if (unresolvedIds.length > 0 && !pendingDeletes.some((d) => d.id === del.id)) {
                pendingDeletes.push({ ...del, deletedEventIds: unresolvedIds })
                if (pendingDeletes.length > MAX_PENDING_DELETES) {
                  pendingDeletes.shift()
                }
              }
              if (acceptedIds.length === 0) return s
              const acceptedSet = new Set(acceptedIds)
              const nextDeleted = { ...(s.deletedIdsByKey[key] ?? {}) }
              for (const id of acceptedIds) nextDeleted[id] = true
              const nextMsgs = currentMsgs.filter((m) => !acceptedSet.has(m.id))
              return {
                deletedIdsByKey: { ...s.deletedIdsByKey, [key]: nextDeleted },
                messagesByKey:
                  nextMsgs.length === currentMsgs.length
                    ? s.messagesByKey
                    : { ...s.messagesByKey, [key]: nextMsgs },
              }
            })
            return
          }
          if (ev.kind === KIND_GROUP_REACTION) {
            const reaction = parseGroupReactionEvent(ev as Event, group.relay)
            if (!reaction) return
            set((s) => {
              const groupMap = s.reactionsByKey[key] ?? {}
              const existing = groupMap[reaction.targetMessageId] ?? []
              if (
                existing.some(
                  (r) =>
                    r.id === reaction.id ||
                    (r.pubkey === reaction.pubkey && r.emoji === reaction.emoji),
                )
              ) {
                return s
              }
              return {
                reactionsByKey: {
                  ...s.reactionsByKey,
                  [key]: {
                    ...groupMap,
                    [reaction.targetMessageId]: [...existing, reaction],
                  },
                },
              }
            })
            return
          }
          const msg = parseGroupMessageEvent(ev as Event, group.relay)
          if (!msg) return
          if (get().deletedIdsByKey[key]?.[msg.id]) return
          void useNostrStore.getState().fetchProfiles([msg.pubkey])
          set((s) => {
            if (s.deletedIdsByKey[key]?.[msg.id]) return s
            const rosterAdmins = s.rosterByKey[key]?.admins ?? []
            const hasAdminsLoaded = latestAdminsAt >= 0 || rosterAdmins.length > 0
            const matchedPending = pendingDeletes.some(
              (d) =>
                d.deletedEventIds.includes(msg.id) &&
                (d.moderatorPubkey === msg.pubkey ||
                  (hasAdminsLoaded && rosterAdmins.some((a) => a.pubkey === d.moderatorPubkey))),
            )
            if (matchedPending) {
              return {
                deletedIdsByKey: {
                  ...s.deletedIdsByKey,
                  [key]: { ...(s.deletedIdsByKey[key] ?? {}), [msg.id]: true },
                },
              }
            }
            const prev = s.messagesByKey[key] ?? []
            const next = mergeGroupMessages(prev, msg)
            const prevConn = s.connectionByKey[key]
            const nextConn: GroupConnectionState = { status: 'connected' }
            if (next === prev && prevConn?.status === 'connected') return s
            return {
              messagesByKey: next === prev ? s.messagesByKey : { ...s.messagesByKey, [key]: next },
              connectionByKey:
                prevConn?.status === 'connected'
                  ? s.connectionByKey
                  : { ...s.connectionByKey, [key]: nextConn },
            }
          })
        },
        oneose: () => {
          if (!active) return
          clearTimeout(timeoutId)
          if (hadCloseError) return
          set((s) => ({
            connectionByKey: {
              ...s.connectionByKey,
              [key]: { status: 'connected' },
            },
          }))
        },
        onclose: (_relayUrl, reasons) => {
          if (!active) return
          clearTimeout(timeoutId)
          hadCloseError = true
          set((s) => ({
            connectionByKey: {
              ...s.connectionByKey,
              [key]: {
                status: 'error',
                reason: formatGroupCloseReason(group.relay, reasons),
              },
            },
          }))
        },
      },
    )

    return () => {
      active = false
      clearTimeout(timeoutId)
      sub.close()
    }
  },

  sendGroupMessage: async (group, text, opts) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      throw new Error('Sign in with a signing method to post in NIP-29 groups')
    }
    const clean = text.trim()
    if (!clean) throw new Error('Message cannot be empty')
    if (containsNsecSecret(clean)) throw new Error(NSEC_BLOCK_MESSAGE)

    set({ sending: true })
    try {
      const emojiLookup = useNostrStore.getState().userEmojiLookup
      const tags: string[][] = [['h', group.id]]
      if (
        opts?.replyTo &&
        isValidHex64(opts.replyTo.id) &&
        isValidHex64(opts.replyTo.pubkey)
      ) {
        tags.push([
          'q',
          opts.replyTo.id.trim().toLowerCase(),
          group.relay,
          opts.replyTo.pubkey.trim().toLowerCase(),
        ])
      }
      appendNip30EmojiTags(clean, tags, emojiLookup)
      const signed = await signer.signEvent({
        kind: KIND_GROUP_CHAT_MESSAGE,
        created_at: Math.floor(Date.now() / 1000),
        tags,
        content: clean,
      })

      const onauth = createGroupRelayAuth(group.relay)
      const results = await nostrPool.publish([group.relay], signed, {
        fast: true,
        timeoutMs: 4500,
        ...(onauth ? { onauth } : {}),
      })
      if (!results.some((r) => r.ok)) {
        throw new Error(`Relay ${group.relay} did not accept the group message`)
      }

      const msg = parseGroupMessageEvent(signed, group.relay)
      if (!msg) {
        throw new Error('Signed group message failed local validation')
      }
      const key = makeGroupKey(group.relay, group.id)
      const activePk = useAuthStore.getState().pubkey?.toLowerCase()
      if (!activePk || activePk !== signer.pubkey.toLowerCase()) return msg
      set((s) => ({
        messagesByKey: {
          ...s.messagesByKey,
          [key]: mergeGroupMessages(s.messagesByKey[key] ?? [], msg),
        },
      }))
      return msg
    } finally {
      set({ sending: false })
    }
  },

  sendGroupReaction: async (group, targetMessageId, targetPubkey, emoji, emojiUrl) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      throw new Error('Sign in with a signing method to react in NIP-29 groups')
    }
    const cleanTargetId = targetMessageId.trim().toLowerCase()
    if (!isValidHex64(cleanTargetId)) {
      throw new Error('Invalid target message ID for group reaction')
    }
    const cleanEmoji = emoji.trim().slice(0, 64) || '👍'
    const tags: string[][] = [
      ['h', group.id],
      ['e', cleanTargetId],
    ]
    if (isValidHex64(targetPubkey)) {
      tags.push(['p', targetPubkey.trim().toLowerCase()])
    }
    const cleanEmojiUrl = emojiUrl ? sanitizePublicHttpsUrl(emojiUrl) : null
    if (
      cleanEmojiUrl &&
      cleanEmoji.startsWith(':') &&
      cleanEmoji.endsWith(':') &&
      cleanEmoji.length > 2
    ) {
      tags.push(['emoji', cleanEmoji.slice(1, -1), cleanEmojiUrl])
    }

    const signed = await signer.signEvent({
      kind: KIND_GROUP_REACTION,
      created_at: Math.floor(Date.now() / 1000),
      tags,
      content: cleanEmoji,
    })

    const onauth = createGroupRelayAuth(group.relay)
    const results = await nostrPool.publish([group.relay], signed, {
      fast: true,
      timeoutMs: 4500,
      ...(onauth ? { onauth } : {}),
    })
    if (!results.some((r) => r.ok)) {
      throw new Error(`Relay ${group.relay} did not accept the group reaction`)
    }

    const parsed = parseGroupReactionEvent(signed, group.relay)
    if (!parsed) {
      throw new Error('Signed group reaction failed local validation')
    }
    const key = makeGroupKey(group.relay, group.id)
    const activePk = useAuthStore.getState().pubkey?.toLowerCase()
    if (!activePk || activePk !== signer.pubkey.toLowerCase()) return parsed
    set((s) => {
      const groupMap = s.reactionsByKey[key] ?? {}
      const existing = groupMap[parsed.targetMessageId] ?? []
      if (
        existing.some(
          (r) =>
            r.id === parsed.id || (r.pubkey === parsed.pubkey && r.emoji === parsed.emoji),
        )
      ) {
        return s
      }
      return {
        reactionsByKey: {
          ...s.reactionsByKey,
          [key]: {
            ...groupMap,
            [parsed.targetMessageId]: [...existing, parsed],
          },
        },
      }
    })
    return parsed
  },

  deleteGroupMessage: async (group, targetMessageId) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      throw new Error('Sign in with a signing method to delete NIP-29 messages')
    }
    const cleanTargetId = targetMessageId.trim().toLowerCase()
    if (!isValidHex64(cleanTargetId)) {
      throw new Error('Invalid message ID to delete')
    }
    const signed = await signer.signEvent({
      kind: KIND_GROUP_DELETE_EVENT,
      created_at: Math.floor(Date.now() / 1000),
      tags: [
        ['h', group.id],
        ['e', cleanTargetId],
      ],
      content: '',
    })
    const onauth = createGroupRelayAuth(group.relay)
    const results = await nostrPool.publish([group.relay], signed, {
      fast: true,
      timeoutMs: 4500,
      ...(onauth ? { onauth } : {}),
    })
    if (!results.some((r) => r.ok)) {
      throw new Error(`Relay ${group.relay} did not accept the deletion request`)
    }
    const key = makeGroupKey(group.relay, group.id)
    const activePk = useAuthStore.getState().pubkey?.toLowerCase()
    if (!activePk || activePk !== signer.pubkey.toLowerCase()) return
    set((s) => ({
      deletedIdsByKey: {
        ...s.deletedIdsByKey,
        [key]: { ...(s.deletedIdsByKey[key] ?? {}), [cleanTargetId]: true },
      },
      messagesByKey: {
        ...s.messagesByKey,
        [key]: (s.messagesByKey[key] ?? []).filter((m) => m.id !== cleanTargetId),
      },
    }))
  },

  discoverGroups: async (opts) => {
    let nextCustom = get().discoveryCustomRelays
    if (opts?.customRelay) {
      const normalized = normalizeDiscoveryRelayInput(opts.customRelay)
      if (!normalized) {
        throw new Error('Enter a valid public wss:// NIP-29 relay URL')
      }
      if (!CURATED_NIP29_DISCOVERY_RELAYS.includes(normalized) && !nextCustom.includes(normalized)) {
        nextCustom = [...nextCustom, normalized]
      }
    }

    const targetRelays = [...new Set([...CURATED_NIP29_DISCOVERY_RELAYS, ...nextCustom])]
    const initialStatus: Record<string, DiscoveryRelayState> = {}
    for (const r of targetRelays) {
      initialStatus[r] = { status: 'loading', count: 0 }
    }
    set({
      discoveryLoading: true,
      discoveryCustomRelays: nextCustom,
      discoveryRelayStatus: initialStatus,
    })

    const { readRelays } = getRelays()
    const cleanFollows = [...new Set((opts?.follows ?? []).map((p) => p.trim().toLowerCase()))]
      .filter((p) => isValidHex64(p))
      .slice(0, 200)

    const relayPromises = targetRelays.map(async (relay) => {
      try {
        // Passive discovery across third-party relays must never trigger NIP-42 AUTH
        const events = await nostrPool.query([relay], { kinds: [KIND_GROUP_METADATA], limit: 40 }, 3500)
        const activeMetas = events
          .map((ev) => parseGroupMetadataEvent(ev, relay))
          .filter((m): m is Nip29GroupMetadata => Boolean(m && !isDeletedGroupMetadata(m)))
        const uniqueIds = new Set(activeMetas.map((m) => m.id))
        const poolStatus = nostrPool.getStatuses()[relay]
        const status: DiscoveryRelayState =
          events.length === 0 && poolStatus === 'error'
            ? { status: 'error', count: 0, error: 'Relay unreachable or auth-gated' }
            : { status: 'ok', count: uniqueIds.size }
        return { relay, events, status }
      } catch (err) {
        return {
          relay,
          events: [] as Event[],
          status: {
            status: 'error' as const,
            count: 0,
            error: err instanceof Error ? err.message : 'Query failed',
          },
        }
      }
    })

    const followsPromise =
      cleanFollows.length > 0 && readRelays.length > 0
        ? nostrPool
            .query(readRelays, { kinds: [KIND_GROUP_LIST], authors: cleanFollows, limit: 200 }, 3000)
            .catch(() => [] as Event[])
        : Promise.resolve([] as Event[])

    const [relayResults, followEvents] = await Promise.all([
      Promise.all(relayPromises),
      followsPromise,
    ])

    const nextStatus: Record<string, DiscoveryRelayState> = {}
    for (const item of relayResults) {
      nextStatus[item.relay] = item.status
    }
    const discovered = aggregateDiscoveredGroups({
      metadataByRelay: relayResults.map((r) => ({ relay: r.relay, events: r.events })),
      followGroupListEvents: followEvents,
    })

    set({
      discoveredGroups: discovered,
      discoveryRelayStatus: nextStatus,
      discoveryLoading: false,
    })
  },

  seedGroupMetadata: (meta) => {
    const key = makeGroupKey(meta.relay, meta.id)
    set((s) => {
      const prev = s.metadataByKey[key]
      if (prev && prev.updatedAt > meta.updatedAt) return s
      return { metadataByKey: { ...s.metadataByKey, [key]: meta } }
    })
  },

  addGroup: async (group) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) {
      useAuthStore.getState().openAuthModal()
      return false
    }
    const myPk = signer.pubkey.toLowerCase()
    const key = makeGroupKey(group.relay, group.id)
    const { readRelays, writeRelays } = getRelays()
    let baseEvent = get().rawGroupListEvent
    if (!baseEvent && readRelays.length > 0) {
      const latestEvents = await nostrPool.query(
        readRelays,
        { kinds: [KIND_GROUP_LIST], authors: [myPk], limit: 3 },
        3500,
      )
      for (const ev of latestEvents) {
        if (ev.kind !== KIND_GROUP_LIST || ev.pubkey.toLowerCase() !== myPk) continue
        if (
          !baseEvent ||
          ev.created_at > baseEvent.created_at ||
          (ev.created_at === baseEvent.created_at && ev.id < baseEvent.id)
        ) {
          baseEvent = ev
        }
      }
    }

    const prevGroups = baseEvent ? parseGroupListEvent(baseEvent) : get().groups
    if (prevGroups.some((g) => makeGroupKey(g.relay, g.id) === key)) {
      if (baseEvent && useAuthStore.getState().pubkey?.toLowerCase() === myPk) {
        set({ groups: prevGroups, rawGroupListEvent: baseEvent, ownerPubkey: myPk })
      }
      return true
    }

    const nextGroups = [...prevGroups, group]
    const tags = buildGroupListTags(nextGroups, baseEvent?.tags)
    const signed = await signer.signEvent({
      kind: KIND_GROUP_LIST,
      created_at: computeNextReplaceableCreatedAt(baseEvent),
      tags,
      content: baseEvent?.content || '',
    })

    if (writeRelays.length === 0) {
      throw new Error('No write relays configured')
    }
    const results = await nostrPool.publish(writeRelays, signed, {
      fast: true,
      timeoutMs: 4500,
    })
    if (!results.some((r) => r.ok)) {
      throw new Error('Relays did not accept your updated group list')
    }

    if (useAuthStore.getState().pubkey?.toLowerCase() !== myPk) {
      return false
    }
    set({
      groups: parseGroupListEvent(signed),
      rawGroupListEvent: signed,
      ownerPubkey: myPk,
    })
    return true
  },

  removeGroup: async (groupKey) => {
    const signer = useAuthStore.getState().signer
    if (!signer?.canSign) return false
    const prevGroups = get().groups
    const nextGroups = prevGroups.filter((g) => makeGroupKey(g.relay, g.id) !== groupKey)
    if (nextGroups.length === prevGroups.length) return true

    const baseEvent = get().rawGroupListEvent
    const tags = buildGroupListTags(nextGroups, baseEvent?.tags)
    const signed = await signer.signEvent({
      kind: KIND_GROUP_LIST,
      created_at: computeNextReplaceableCreatedAt(baseEvent),
      tags,
      content: baseEvent?.content || '',
    })

    const { writeRelays } = getRelays()
    if (writeRelays.length === 0) return false
    const results = await nostrPool.publish(writeRelays, signed, {
      fast: true,
      timeoutMs: 4500,
    })
    if (!results.some((r) => r.ok)) return false

    const activePk = useAuthStore.getState().pubkey?.toLowerCase()
    if (!activePk || activePk !== signer.pubkey.toLowerCase()) return false
    set({
      groups: parseGroupListEvent(signed),
      rawGroupListEvent: signed,
    })
    return true
  },

  resetGroups: () => {
    set({
      ownerPubkey: null,
      groups: [],
      metadataByKey: {},
      rosterByKey: {},
      messagesByKey: {},
      reactionsByKey: {},
      deletedIdsByKey: {},
      connectionByKey: {},
      discoveredGroups: [],
      discoveryLoading: false,
      discoveryCustomRelays: [],
      discoveryRelayStatus: {},
      rawGroupListEvent: null,
      loading: false,
      sending: false,
    })
  },
}))
