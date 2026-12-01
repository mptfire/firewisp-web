import type { Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import {
  nostrPool,
  normalizeRelayUrls,
  type FireWispPool,
  type SubHandle,
} from './pool'
import type { LivenessDomain } from './feedLiveness'

export interface StartLiveStreamSubConfig {
  streamCoord: string // `30311:<hostPubkey>:<dTag>`
  hostPubkey: string
  dTag: string
  streamRelays: readonly string[]
  domainId?: string
  isAllowedEvent?: (ev: Event) => boolean
  onActivityUpdate: (ev: Event) => void
  onChatOrZapBatch: (events: Event[]) => void
  registerLivenessDomain: (domain: LivenessDomain) => () => void
  notifyRelayDrop: (domainId: string, relayUrl: string) => void
  pool?: FireWispPool
}

export function startLiveStreamSubscription(config: StartLiveStreamSubConfig): SubHandle {
  const {
    streamCoord,
    hostPubkey,
    dTag,
    streamRelays,
    domainId = 'livestream',
    isAllowedEvent = () => true,
    onActivityUpdate,
    onChatOrZapBatch,
    registerLivenessDomain,
    notifyRelayDrop,
    pool = nostrPool,
  } = config

  const relays = normalizeRelayUrls(streamRelays, 8)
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

    // L2: Append-only kind:1311 chat + kind:9735 zaps — 30s overlap window on resync
    const chatFilter: Filter = {
      kinds: [1311, 9735],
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

    activeHandles = [
      activityHandle,
      {
        close: () => {
          if (flushTimer !== null) clearTimeout(flushTimer)
          chatBuffer.length = 0
          chatHandle.close()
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
