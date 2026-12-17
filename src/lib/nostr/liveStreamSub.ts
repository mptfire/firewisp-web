import type { Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import {
  nostrPool,
  normalizeRelayUrls,
  type FireWispPool,
  type SubHandle,
} from './pool'
import type { LivenessDomain } from './feedLiveness'

export const MAX_LIVE_CHAT_RELAYS = 14

export interface StartLiveStreamSubConfig {
  streamCoord: string // `30311:<hostPubkey>:<dTag>`
  hostPubkey: string
  dTag: string
  streamRelays: readonly string[]
  activityEventId?: string
  maxRelays?: number
  domainId?: string
  isAllowedEvent?: (ev: Event) => boolean
  onActivityUpdate: (ev: Event) => void
  onChatOrZapBatch: (events: Event[]) => void
  registerLivenessDomain: (domain: LivenessDomain) => () => void
  notifyRelayDrop: (domainId: string, relayUrl: string) => void
  pool?: FireWispPool
}

/**
 * Merges live chat relays with fixed priority so host/streamer NIP-65 relays (capped at 4)
 * never crowd out FIREWISP_RELAY, naddr hints, stream relayHints, LIVE_DISCOVERY_RELAYS,
 * or the user's configured read relays.
 */
export function mergeLiveChatRelays(params: {
  firewispRelay: string
  naddrRelays?: readonly string[]
  relayHints?: readonly string[]
  hostRelays?: readonly string[]
  discoveryRelays: readonly string[]
  userReadRelays: readonly string[]
  maxRelays?: number
}): string[] {
  const {
    firewispRelay,
    naddrRelays = [],
    relayHints = [],
    hostRelays = [],
    discoveryRelays,
    userReadRelays,
    maxRelays = MAX_LIVE_CHAT_RELAYS,
  } = params
  return normalizeRelayUrls(
    [
      firewispRelay,
      ...naddrRelays,
      ...relayHints,
      ...discoveryRelays,
      ...hostRelays.slice(0, 4),
      ...userReadRelays,
    ],
    maxRelays,
  )
}

export function startLiveStreamSubscription(config: StartLiveStreamSubConfig): SubHandle {
  const {
    streamCoord,
    hostPubkey,
    dTag,
    streamRelays,
    activityEventId,
    maxRelays = 8,
    domainId = 'livestream',
    isAllowedEvent = () => true,
    onActivityUpdate,
    onChatOrZapBatch,
    registerLivenessDomain,
    notifyRelayDrop,
    pool = nostrPool,
  } = config

  const relays = normalizeRelayUrls(streamRelays, maxRelays)
  if (relays.length === 0) return { close: () => {} }

  const seenIds = new Set<string>()
  let newestChatTs = 0
  let activeHandles: SubHandle[] = []
  let currentAbort: AbortController | null = null
  let disposed = false

  const closeActive = () => {
    currentAbort?.abort()
    currentAbort = null
    for (const h of activeHandles) {
      try {
        h.close()
      } catch {
        // ignore handle close error
      }
    }
    activeHandles = []
  }

  const openSubscriptions = (isResync: boolean) => {
    if (disposed) return
    closeActive()

    const abort = new AbortController()
    currentAbort = abort

    // L2: Replaceable kind:30311 stream metadata — NEVER clamp with `since`
    const activityFilter: Filter = {
      kinds: [30311],
      authors: [hostPubkey],
      '#d': [dTag],
      limit: 2,
    }

    const activityHandle = pool.subscribeVerified(relays, activityFilter, {
      signal: abort.signal,
      onevent: (ev) => {
        if (disposed) return
        const mutable = ev as Event
        if (!isAllowedEvent(mutable)) return
        onActivityUpdate(mutable)
      },
      onclose: (relayUrl) => notifyRelayDrop(domainId, relayUrl),
    })

    // L2: Append-only kind:1311 chat + kind:9735 zaps + kind:9323 Scrap receipts — 30s overlap on resync
    const chatFilter: Filter = {
      kinds: [1311, 9735, 9323],
      '#a': [streamCoord],
      limit: isResync ? 100 : 250,
    }
    if (isResync && newestChatTs > 0) {
      chatFilter.since = Math.max(0, newestChatTs - 30)
    }

    const chatBuffer: Event[] = []
    let flushTimer: ReturnType<typeof setTimeout> | null = null

    const flushChat = () => {
      if (flushTimer !== null) {
        clearTimeout(flushTimer)
        flushTimer = null
      }
      if (disposed || chatBuffer.length === 0) {
        chatBuffer.length = 0
        return
      }
      onChatOrZapBatch(chatBuffer.splice(0, chatBuffer.length))
    }

    const chatHandle = pool.subscribeVerified(relays, chatFilter, {
      signal: abort.signal,
      onevent: (ev) => {
        if (disposed || seenIds.has(ev.id)) return
        const mutable = ev as Event
        if (!isAllowedEvent(mutable)) return
        seenIds.add(ev.id)
        if (ev.created_at > newestChatTs) newestChatTs = ev.created_at
        chatBuffer.push(mutable)
        if (flushTimer === null) {
          flushTimer = setTimeout(flushChat, 50)
        }
      },
      oneose: flushChat,
      onclose: (relayUrl) => notifyRelayDrop(domainId, relayUrl),
    })

    const cleanActivityEventId =
      activityEventId && /^[0-9a-f]{64}$/i.test(activityEventId)
        ? activityEventId.toLowerCase()
        : null
    const zapByEventFilter: Filter | null = cleanActivityEventId
      ? {
          kinds: [9735],
          '#e': [cleanActivityEventId],
          limit: isResync ? 50 : 120,
          ...(isResync && newestChatTs > 0 ? { since: Math.max(0, newestChatTs - 30) } : {}),
        }
      : null

    const zapByEventHandle = zapByEventFilter
      ? pool.subscribeVerified(relays, zapByEventFilter, {
          signal: abort.signal,
          onevent: (ev) => {
            if (disposed || seenIds.has(ev.id)) return
            const mutable = ev as Event
            if (!isAllowedEvent(mutable)) return
            seenIds.add(ev.id)
            if (ev.created_at > newestChatTs) newestChatTs = ev.created_at
            chatBuffer.push(mutable)
            if (flushTimer === null) {
              flushTimer = setTimeout(flushChat, 50)
            }
          },
          oneose: flushChat,
          onclose: (relayUrl) => notifyRelayDrop(domainId, relayUrl),
        })
      : null

    activeHandles = [
      activityHandle,
      {
        close: () => {
          if (flushTimer !== null) clearTimeout(flushTimer)
          chatBuffer.length = 0
          chatHandle.close()
          zapByEventHandle?.close()
        },
      },
    ]
  }

  openSubscriptions(false)

  const unregister = registerLivenessDomain({
    id: domainId,
    getRelays: () => relays,
    deadRatioThreshold: 0.5,
    onResync: () => openSubscriptions(true),
  })

  return {
    close: () => {
      if (disposed) return
      disposed = true
      unregister()
      closeActive()
    },
  }
}
