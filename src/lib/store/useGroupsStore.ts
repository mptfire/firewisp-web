import type { Event } from 'nostr-tools/pure'
import { create } from 'zustand'
import { FIREWISP_RELAY } from '../constants'
import { appendNip30EmojiTags } from '../nostr/customEmotes'
import { computeNextReplaceableCreatedAt } from '../nostr/lists'
import {
  buildGroupListTags,
  KIND_GROUP_CHAT_MESSAGE,
  KIND_GROUP_LIST,
  KIND_GROUP_METADATA,
  KIND_GROUP_THREAD,
  makeGroupKey,
  parseGroupListEvent,
  parseGroupMessageEvent,
  parseGroupMetadataEvent,
  type Nip29GroupMessage,
  type Nip29GroupMetadata,
  type Nip29GroupRef,
} from '../nostr/nip29'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../nostr/nsecGuard'
import { nostrPool } from '../nostr/pool'
import { useAuthStore } from './useAuthStore'
import { useNostrStore } from './useNostrStore'
import { useSettingsStore } from './useSettingsStore'

const MAX_MESSAGES_PER_GROUP = 250
const GROUP_CONNECT_TIMEOUT_MS = 10_000

export interface GroupConnectionState {
  status: 'connecting' | 'connected' | 'error'
  reason?: string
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
  messagesByKey: Record<string, Nip29GroupMessage[]>
  connectionByKey: Record<string, GroupConnectionState>
  rawGroupListEvent: Event | null
  loading: boolean
  sending: boolean

  fetchSubscribedGroups: (pubkey: string) => Promise<void>
  subscribeGroupChat: (group: Nip29GroupRef) => () => void
  sendGroupMessage: (group: Nip29GroupRef, text: string) => Promise<Nip29GroupMessage>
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
  messagesByKey: {},
  connectionByKey: {},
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

    const sub = nostrPool.subscribeVerified(
      [group.relay],
      [{ kinds: [KIND_GROUP_CHAT_MESSAGE, KIND_GROUP_THREAD], '#h': [group.id], limit: 80 }],
      {
        onevent: (ev) => {
          if (!active) return
          clearTimeout(timeoutId)
          const msg = parseGroupMessageEvent(ev as Event, group.relay)
          if (!msg) return
          void useNostrStore.getState().fetchProfiles([msg.pubkey])
          set((s) => {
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

  sendGroupMessage: async (group, text) => {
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
      appendNip30EmojiTags(clean, tags, emojiLookup)
      const signed = await signer.signEvent({
        kind: KIND_GROUP_CHAT_MESSAGE,
        created_at: Math.floor(Date.now() / 1000),
        tags,
        content: clean,
      })

      const results = await nostrPool.publish([group.relay], signed, {
        fast: true,
        timeoutMs: 4500,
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
      messagesByKey: {},
      connectionByKey: {},
      rawGroupListEvent: null,
      loading: false,
      sending: false,
    })
  },
}))
