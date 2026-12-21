import type { Event } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { DEFAULT_RELAYS, MAX_PUBLISH_RELAYS } from '../constants'
import { nostrPool, normalizeRelayUrls, type FireWispPool } from './pool'
import {
  relayHealth,
  sanitizeOutboxRelayUrl,
  type CachedRelayList,
  type RelayHealthTracker,
} from './relayHealth'

const HEX_64_RE = /^[0-9a-f]{64}$/i
const MAX_OWN_WRITE_RELAYS_IN_FANOUT = 4
const MAX_INBOX_RELAYS_PER_RECIPIENT = 2

const DEFAULT_WRITE_RELAY_URLS = DEFAULT_RELAYS.filter((r) => r.write).map((r) => r.url)
const DEFAULT_READ_RELAY_URLS = DEFAULT_RELAYS.filter((r) => r.read).map((r) => r.url)

export type RelayPublishFn = (relayUrl: string, ev: Event) => Promise<void>

export interface PublishRelaySelection {
  writeRelays: string[]
  recipientInboxRelays: string[]
  allRelays: string[]
}

/**
 * Selects NIP-65 publishing targets:
 * - Root notes / lists / profiles: user's write relays (fallback DEFAULT_RELAYS write URLs).
 * - Replies, mentions, reactions (kind 7), reposts (kind 6): user's write relays (up to 4)
 *   + up to 2 healthy read relays per tagged `p` recipient (direct reply target first),
 *   hard-capped at MAX_PUBLISH_RELAYS (10).
 */
export function selectPublishRelays(params: {
  event: Event
  ownPubkey: string
  userWriteRelays: readonly string[]
  relayLists: Readonly<Record<string, CachedRelayList>>
  replyTargetPubkey?: string | null
  getHealthWeight?: (url: string) => number
  maxPublishRelays?: number
}): PublishRelaySelection {
  const {
    event,
    ownPubkey,
    userWriteRelays,
    relayLists,
    replyTargetPubkey,
    getHealthWeight = (u) => relayHealth.getHealthWeight(u),
    maxPublishRelays = MAX_PUBLISH_RELAYS,
  } = params

  const isHealthy = (raw: string): string | null => {
    const clean = sanitizeOutboxRelayUrl(raw)
    if (!clean || getHealthWeight(clean) <= 0) return null
    return clean
  }

  const baseWrites = userWriteRelays.length > 0 ? userWriteRelays : DEFAULT_WRITE_RELAY_URLS
  const writeRelays: string[] = []
  const seen = new Set<string>()

  for (const r of baseWrites) {
    const clean = isHealthy(r)
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    writeRelays.push(clean)
    if (writeRelays.length >= MAX_OWN_WRITE_RELAYS_IN_FANOUT) break
  }

  if (writeRelays.length === 0) {
    for (const r of normalizeRelayUrls(baseWrites)) {
      const clean = sanitizeOutboxRelayUrl(r)
      if (!clean || seen.has(clean)) continue
      seen.add(clean)
      writeRelays.push(clean)
      if (writeRelays.length >= 2) break
    }
  }

  const supportsInboxFanout =
    event.kind === 1 || event.kind === 6 || event.kind === 7 || event.kind === 1111

  const recipientInboxRelays: string[] = []
  const ownLower = ownPubkey.toLowerCase()

  if (supportsInboxFanout) {
    const recipientPubkeys: string[] = []
    const seenRecipients = new Set<string>([ownLower])

    const addRecipient = (pk: string | null | undefined) => {
      if (!pk) return
      const cleanPk = pk.trim().toLowerCase()
      if (!HEX_64_RE.test(cleanPk) || seenRecipients.has(cleanPk)) return
      seenRecipients.add(cleanPk)
      recipientPubkeys.push(cleanPk)
    }

    addRecipient(replyTargetPubkey)
    for (const tag of event.tags) {
      if (tag[0] === 'p' && tag[1]) {
        addRecipient(tag[1])
      }
    }

    for (const recipientPk of recipientPubkeys) {
      if (writeRelays.length + recipientInboxRelays.length >= maxPublishRelays) break
      const list = relayLists[recipientPk]
      if (!list || list.read.length === 0) continue

      let addedForRecipient = 0
      for (const r of list.read) {
        if (writeRelays.length + recipientInboxRelays.length >= maxPublishRelays) break
        if (addedForRecipient >= MAX_INBOX_RELAYS_PER_RECIPIENT) break
        const clean = isHealthy(r)
        if (!clean || seen.has(clean)) continue
        seen.add(clean)
        recipientInboxRelays.push(clean)
        addedForRecipient++
      }
    }
  }

  return {
    writeRelays,
    recipientInboxRelays,
    allRelays: [...writeRelays, ...recipientInboxRelays],
  }
}

export interface OutboxPublishResult {
  confirmed: boolean
  confirmedRelay: string | null
  targetRelays: string[]
  allSettled: Promise<{ succeeded: string[]; failed: string[] }>
}

/**
 * Publishes to own write relays + recipient NIP-65 read relays.
 * Resolves UI confirmation as soon as at least 1 write relay accepts (`OK`),
 * letting remaining inbox relays settle cleanly in the background.
 */
export async function publishWithOutboxFanout(params: {
  event: Event
  ownPubkey: string
  userWriteRelays: readonly string[]
  relayLists: Readonly<Record<string, CachedRelayList>>
  replyTargetPubkey?: string | null
  pool?: FireWispPool
  health?: RelayHealthTracker
  publishRelayImpl?: RelayPublishFn
  confirmTimeoutMs?: number
}): Promise<OutboxPublishResult> {
  const {
    event,
    ownPubkey,
    userWriteRelays,
    relayLists,
    replyTargetPubkey,
    pool = nostrPool,
    health = relayHealth,
    confirmTimeoutMs = 4_000,
  } = params

  const publishOne: RelayPublishFn =
    params.publishRelayImpl ??
    (async (relayUrl: string, ev: Event) => {
      const results = await pool.publish([relayUrl], ev)
      if (!results[0]?.ok) {
        throw new Error(results[0]?.reason || `Failed publish to ${relayUrl}`)
      }
    })

  const selection = selectPublishRelays({
    event,
    ownPubkey,
    userWriteRelays,
    relayLists,
    replyTargetPubkey,
    getHealthWeight: (u) => health.getHealthWeight(u),
  })

  if (selection.allRelays.length === 0) {
    return {
      confirmed: false,
      confirmedRelay: null,
      targetRelays: [],
      allSettled: Promise.resolve({ succeeded: [], failed: [] }),
    }
  }

  const writeRelaySet = new Set(selection.writeRelays)
  const succeeded: string[] = []
  const failed: string[] = []

  let resolveConfirm!: (res: { confirmed: boolean; confirmedRelay: string | null }) => void
  let confirmSettled = false

  const confirmPromise = new Promise<{ confirmed: boolean; confirmedRelay: string | null }>(
    (resolve) => {
      resolveConfirm = resolve
    },
  )

  const settleConfirm = (confirmed: boolean, confirmedRelay: string | null) => {
    if (confirmSettled) return
    confirmSettled = true
    clearTimeout(confirmTimer)
    resolveConfirm({ confirmed, confirmedRelay })
  }

  const confirmTimer = setTimeout(() => {
    settleConfirm(succeeded.length > 0, succeeded[0] ?? null)
  }, confirmTimeoutMs)

  let remainingWrites = selection.writeRelays.length

  const tasks = selection.allRelays.map(async (relayUrl) => {
    const t0 = Date.now()
    try {
      await publishOne(relayUrl, event)
      health.recordSuccess(relayUrl, Date.now() - t0)
      succeeded.push(relayUrl)
      if (writeRelaySet.has(relayUrl)) {
        settleConfirm(true, relayUrl)
      }
    } catch {
      health.recordFailure(relayUrl)
      failed.push(relayUrl)
      if (writeRelaySet.has(relayUrl)) {
        remainingWrites--
        if (remainingWrites <= 0 && !confirmSettled && succeeded.length > 0) {
          settleConfirm(true, succeeded[0])
        }
      }
    }
  })

  const allSettled = Promise.all(tasks).then(() => {
    if (!confirmSettled) {
      settleConfirm(succeeded.length > 0, succeeded[0] ?? null)
    }
    return { succeeded: [...succeeded], failed: [...failed] }
  })

  const firstConfirm = await confirmPromise

  return {
    confirmed: firstConfirm.confirmed,
    confirmedRelay: firstConfirm.confirmedRelay,
    targetRelays: selection.allRelays,
    allSettled,
  }
}

const METADATA_ONLY_NOTIFICATION_HOSTS = new Set(['purplepag.es'])

function isContentNotificationRelay(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase()
    return !METADATA_ONLY_NOTIFICATION_HOSTS.has(host)
  } catch {
    return false
  }
}

/**
 * NIP-65 inbox subscription helper for Notifications / Mentions.
 * Strictly queries the user's own read relays (never third-party outbox relays),
 * excluding profile/metadata-only relays (e.g. purplepag.es) so content slots aren't wasted.
 */
export function buildNotificationsInboxQuery(params: {
  ownPubkey: string
  userReadRelays: readonly string[]
  limit?: number
}): { relays: string[]; filter: Filter } {
  const { ownPubkey, userReadRelays, limit = 150 } = params
  const filteredUser = userReadRelays.filter(isContentNotificationRelay)
  const fallback = DEFAULT_READ_RELAY_URLS.filter(isContentNotificationRelay)
  const relays = normalizeRelayUrls(filteredUser.length > 0 ? filteredUser : fallback, 12)
  return {
    relays,
    filter: {
      kinds: [1, 6, 7, 16, 1111, 1311, 9323, 9735],
      '#p': [ownPubkey],
      limit,
    },
  }
}
