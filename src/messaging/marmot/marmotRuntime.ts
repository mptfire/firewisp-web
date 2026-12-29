/**
 * Lazy-loaded Marmot MLS (RFC 9420) runtime backed by `@internet-privacy/marmot-ts`.
 *
 * Dynamically imported ONLY when the user activates Marmot in /chat (or already
 * has a persisted Marmot identity on this browser) so read-only visitors and
 * standard NIP-17 users pay zero bundle cost.
 */
import {
  MarmotClient,
  createApplicationMessageIntent,
  createChatRumor,
  createInviteIntent,
  deserializeApplicationData,
  getKeyPackageIdentifier,
  selectCurrentKeyPackages,
  type MarmotGroup,
  type NostrNetworkInterface,
  type PublishResponse,
} from '@internet-privacy/marmot-ts'
import { indexedDBDatabase } from '@internet-privacy/marmot-ts/databases/indexeddb'
import type { EventSigner } from 'applesauce-core'
import type { Event, EventTemplate } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { FIREWISP_RELAY } from '../../lib/constants'
import { createScopedRelayAuthHandler } from '../../lib/nostr/nip42'
import type { MarmotWelcomeRumor } from '../../lib/nostr/nip17'
import { nostrPool, type PublishResult } from '../../lib/nostr/pool'
import type { FireWispSigner } from '../../lib/nostr/signer'
import { isValidHex64, sanitizeRelayUrl } from '../../lib/sanitize'

export const KIND_MARMOT_KEY_PACKAGE = 30443
export const KIND_MARMOT_KEY_PACKAGE_LEGACY = 443
export const KIND_MARMOT_WELCOME = 444
export const KIND_MARMOT_GROUP_MSG = 445
export const KIND_MARMOT_KEY_PACKAGE_RELAYS = 10051
export const MARMOT_CLIENT_NAME = 'Fire Wisp'

const METADATA_DISCOVERY_RELAYS = [
  'wss://purplepag.es',
  FIREWISP_RELAY,
  'wss://relay.damus.io',
  'wss://relay.primal.net',
  'wss://relay.ditto.pub',
]

const FALLBACK_MARMOT_RELAYS = [
  FIREWISP_RELAY,
  'wss://relay.damus.io',
  'wss://relay.primal.net',
  'wss://relay.ditto.pub',
]

const DISPLAYABLE_CHAT_RUMOR_KINDS = new Set([1, 9, 14])

export type LatestKeyPackageOwner = 'unknown' | 'this_device' | 'other_device' | 'none'

export interface MarmotMessageRecord {
  id: string
  groupId: string
  /** For 2-member direct Marmot chats, the remote peer's lowercase hex pubkey */
  peerPubkey?: string
  senderPubkey: string
  content: string
  createdAt: number
}

export interface MarmotGroupSummary {
  id: string
  name: string
  description: string
  members: string[]
  relays: string[]
  epoch: number
  isDirect: boolean
  peerPubkey?: string
}

export function getMarmotClientIdStorageKey(pubkey: string): string {
  return `fw_marmot_client_id_v1_${pubkey.toLowerCase()}`
}

function getOrCreateClientId(pubkey: string): string {
  const key = getMarmotClientIdStorageKey(pubkey)
  if (typeof localStorage !== 'undefined') {
    const existing = localStorage.getItem(key)
    if (existing && isValidHex64(existing)) return existing
  }
  const bytes = new Uint8Array(32)
  crypto.getRandomValues(bytes)
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(key, hex)
    } catch {
      // ignore storage errors
    }
  }
  return hex
}

function isMetadataOnlyRelay(url: string): boolean {
  try {
    return new URL(url).hostname.toLowerCase() === 'purplepag.es'
  } catch {
    return false
  }
}

/**
 * Isolated per-pubkey IndexedDB message cache so decrypted Marmot MLS messages
 * survive browser reloads without ever mixing into the public relay cache.
 */
class MarmotMessageCache {
  private readonly dbName: string
  private dbPromise: Promise<IDBDatabase> | null = null

  constructor(pubkey: string) {
    this.dbName = `fw-marmot-msgs:${pubkey.toLowerCase()}`
  }

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise
    this.dbPromise = new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') {
        reject(new Error('IndexedDB unavailable'))
        return
      }
      const req = indexedDB.open(this.dbName, 1)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains('messages')) {
          db.createObjectStore('messages', { keyPath: 'id' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error ?? new Error('Failed to open Marmot message cache'))
    })
    return this.dbPromise
  }

  async loadAll(): Promise<MarmotMessageRecord[]> {
    try {
      const db = await this.open()
      return await new Promise<MarmotMessageRecord[]>((resolve, reject) => {
        const tx = db.transaction('messages', 'readonly')
        const req = tx.objectStore('messages').getAll()
        req.onsuccess = () => resolve((req.result ?? []) as MarmotMessageRecord[])
        req.onerror = () => reject(req.error)
      })
    } catch {
      return []
    }
  }

  async save(record: MarmotMessageRecord): Promise<void> {
    try {
      const db = await this.open()
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction('messages', 'readwrite')
        tx.objectStore('messages').put(record)
        tx.oncomplete = () => resolve()
        tx.onerror = () => reject(tx.error)
      })
    } catch {
      // ignore storage errors in private/restricted modes
    }
  }

  close(): void {
    if (!this.dbPromise) return
    void this.dbPromise.then((db) => db.close()).catch(() => {})
    this.dbPromise = null
  }
}

function createEventSignerAdapter(signer: FireWispSigner): EventSigner {
  return {
    getPublicKey: async () => signer.pubkey.toLowerCase(),
    signEvent: async (draft) => {
      const tpl: EventTemplate = {
        kind: draft.kind,
        created_at: draft.created_at ?? Math.floor(Date.now() / 1000),
        tags: Array.isArray(draft.tags) ? draft.tags.map((t) => [...t]) : [],
        content: draft.content ?? '',
      }
      const signed = await signer.signEvent(tpl)
      return signed as unknown as ReturnType<EventSigner['signEvent']>
    },
    ...(signer.canEncrypt
      ? {
          nip44: {
            encrypt: (pk: string, pt: string) => signer.nip44Encrypt(pk, pt),
            decrypt: (pk: string, ct: string) => signer.nip44Decrypt(pk, ct),
          },
        }
      : {}),
  }
}

function normalizeRelays(relays: readonly string[], allowMetadataOnly = false): string[] {
  const out = new Set<string>()
  for (const r of relays) {
    const clean = sanitizeRelayUrl(r)
    if (!clean) continue
    if (!allowMetadataOnly && isMetadataOnlyRelay(clean)) continue
    out.add(clean)
  }
  if (out.size === 0) out.add(FIREWISP_RELAY)
  return [...out]
}

function parseRelayTagUrls(event: Event): string[] {
  const out = new Set<string>()
  for (const tag of event.tags) {
    if ((tag[0] === 'relay' || tag[0] === 'r') && typeof tag[1] === 'string') {
      const clean = sanitizeRelayUrl(tag[1])
      if (clean && !isMetadataOnlyRelay(clean)) out.add(clean)
    }
  }
  return [...out]
}

function parseNip65Relays(event: Event): { read: string[]; write: string[] } {
  const read = new Set<string>()
  const write = new Set<string>()
  for (const tag of event.tags) {
    if (tag[0] !== 'r' || typeof tag[1] !== 'string') continue
    const clean = sanitizeRelayUrl(tag[1])
    if (!clean || isMetadataOnlyRelay(clean)) continue
    const marker = typeof tag[2] === 'string' ? tag[2].trim().toLowerCase() : ''
    if (!marker || marker === 'read') read.add(clean)
    if (!marker || marker === 'write') write.add(clean)
  }
  return { read: [...read], write: [...write] }
}

/**
 * Maps `nostrPool.publish()` results (whose keys strip trailing slashes) back onto the EXACT
 * relay URL strings requested by `marmot-ts` (which normalizes with a trailing slash).
 * Without exact key preservation, `KeyPackagePublisher.#publishAcknowledged` and `GroupRuntime`
 * discard valid relay ACKs as unacknowledged.
 */
export function mapPublishResultsToRequestedRelays(
  requestedRelays: readonly string[],
  results: readonly PublishResult[],
): Record<string, PublishResponse> {
  const byClean = new Map<string, PublishResult>()
  for (const r of results) {
    const clean = sanitizeRelayUrl(r.relay)
    if (clean) byClean.set(clean, r)
  }

  const mapped: Record<string, PublishResponse> = {}
  for (const rawUrl of requestedRelays) {
    const clean = sanitizeRelayUrl(rawUrl)
    const match = clean ? byClean.get(clean) : undefined
    if (match) {
      mapped[rawUrl] = {
        from: rawUrl,
        ok: match.ok,
        ...(match.reason ? { message: match.reason } : {}),
      }
    } else {
      mapped[rawUrl] = {
        from: rawUrl,
        ok: false,
        message: 'Invalid or skipped relay URL',
      }
    }
  }
  return mapped
}

function queryRelaysStrict(
  targets: readonly string[],
  filters: Filter[],
  options: {
    maxWaitMs?: number
    onauth?: ReturnType<typeof createScopedRelayAuthHandler>
  } = {},
): Promise<Event[]> {
  const cleanTargets = normalizeRelays(targets)
  const maxWaitMs = options.maxWaitMs ?? 6000
  return new Promise<Event[]>((resolve, reject) => {
    const byId = new Map<string, Event>()
    let settled = false
    let receivedEose = false
    let sawErrorClose = false
    const closeReasons: string[] = []
    let sub: { close: () => void } | null = null

    const finish = (err?: Error) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        sub?.close()
      } catch {
        // ignore close errors
      }
      if (err) {
        reject(err)
      } else {
        resolve([...byId.values()].sort((a, b) => b.created_at - a.created_at))
      }
    }

    const timer = setTimeout(() => {
      if (receivedEose || byId.size > 0) {
        finish()
      } else {
        finish(new Error(`Marmot relay query timed out (${cleanTargets.join(', ')})`))
      }
    }, maxWaitMs)

    sub = nostrPool.subscribeVerified(cleanTargets, filters, {
      onevent: (ev) => {
        if (!byId.has(ev.id)) byId.set(ev.id, ev as Event)
      },
      oneose: () => {
        receivedEose = true
        if (sawErrorClose && byId.size === 0 && cleanTargets.length === 1) {
          finish(
            new Error(
              `Marmot relay query failed (${closeReasons.join('; ') || cleanTargets[0]})`,
            ),
          )
          return
        }
        finish()
      },
      onclose: (_relayUrl, reasons) => {
        sawErrorClose = true
        if (reasons.length > 0) closeReasons.push(...reasons)
      },
      ...(options.onauth ? { onauth: options.onauth } : {}),
    })
  })
}

function createPoolNetworkAdapter(params: {
  signer: FireWispSigner
  getFallbackRelays: () => string[]
  getOwnDmRelays: () => string[]
}): NostrNetworkInterface {
  const buildScopedOwnAuth = () => {
    const allowed = normalizeRelays(params.getOwnDmRelays())
    if (allowed.length === 0 || !params.signer.canSign) return undefined
    const activePk = params.signer.pubkey.toLowerCase()
    return createScopedRelayAuthHandler({
      allowedRelays: allowed,
      signer: params.signer,
      getActivePubkey: () => activePk,
    })
  }

  return {
    publish: async (relays, event) => {
      const requested = relays.length > 0 ? [...relays] : params.getFallbackRelays()
      const targets = normalizeRelays(requested)
      const onauth = buildScopedOwnAuth()
      const results = await nostrPool.publish(
        targets,
        event as unknown as Event,
        onauth ? { onauth } : undefined,
      )
      return mapPublishResultsToRequestedRelays(requested, results)
    },
    request: async (relays, filters) => {
      const targets = normalizeRelays(relays.length > 0 ? relays : params.getFallbackRelays())
      const list = (Array.isArray(filters) ? filters : [filters]) as unknown as Filter[]
      const onauth = buildScopedOwnAuth()
      const evs = await queryRelaysStrict(targets, list, { maxWaitMs: 6000, onauth })
      return evs as unknown as Awaited<ReturnType<NostrNetworkInterface['request']>>
    },
    subscription: (relays, filters) => {
      const targets = normalizeRelays(relays.length > 0 ? relays : params.getFallbackRelays())
      const list = (Array.isArray(filters) ? filters : [filters]) as unknown as Filter[]
      return {
        subscribe: (observer) => {
          const onauth = buildScopedOwnAuth()
          const sub = nostrPool.subscribeVerified(targets, list, {
            onevent: (ev) => {
              observer.next?.(ev as unknown as Parameters<NonNullable<typeof observer.next>>[0])
            },
            ...(onauth ? { onauth } : {}),
          })
          return {
            unsubscribe: () => sub.close(),
          }
        },
      }
    },
    getUserInboxRelays: async (pubkey) => {
      const cleanPk = pubkey.trim().toLowerCase()
      const ownOutbox = normalizeRelays([FIREWISP_RELAY, ...params.getFallbackRelays()])
      if (!isValidHex64(cleanPk)) return ownOutbox
      const discovered = new Set<string>()
      try {
        const lookupRelays = normalizeRelays(
          [...METADATA_DISCOVERY_RELAYS, ...ownOutbox],
          true,
        )
        const evs = await nostrPool.queryFast(
          lookupRelays,
          [{ kinds: [10050, 10002], authors: [cleanPk], limit: 4 }],
          { maxWaitMs: 3500 },
        )
        const latest10050 = [...evs]
          .filter((e) => e.kind === 10050)
          .sort((a, b) => b.created_at - a.created_at)[0] as Event | undefined
        if (latest10050) {
          for (const url of parseRelayTagUrls(latest10050)) discovered.add(url)
        }
        const latest10002 = [...evs]
          .filter((e) => e.kind === 10002)
          .sort((a, b) => b.created_at - a.created_at)[0] as Event | undefined
        if (latest10002) {
          for (const url of parseNip65Relays(latest10002).read) discovered.add(url)
        }
      } catch (err) {
        console.warn('[marmot] peer inbox relay lookup failed:', err)
      }
      // Deliver Welcomes to peer kind:10050 + peer NIP-65 read + own outbox so AUTH-only
      // third-party relays cannot silently blackhole every Welcome.
      return normalizeRelays([...discovered, ...ownOutbox]).slice(0, 8)
    },
  }
}

export class FireWispMarmotRuntime {
  private static readonly OWNER_CHECK_TTL_MS = 15 * 60_000
  readonly pubkey: string
  readonly client: MarmotClient
  readonly clientId: string
  private readonly signer: FireWispSigner
  private readonly relays: string[]
  private ownDmRelays: string[]
  private readonly msgCache: MarmotMessageCache
  private readonly onMessage: (msg: MarmotMessageRecord) => void
  private readonly onGroupsChanged: (groups: MarmotGroupSummary[]) => void
  private attachedGroups = new Set<string>()
  private handledWelcomeIds = new Set<string>()
  private lastOwnerCheck: { owner: LatestKeyPackageOwner; checkedAt: number } | null = null
  private disposed = false

  constructor(params: {
    signer: FireWispSigner
    relays: string[]
    ownDmRelays?: string[]
    onMessage: (msg: MarmotMessageRecord) => void
    onGroupsChanged: (groups: MarmotGroupSummary[]) => void
  }) {
    this.signer = params.signer
    this.pubkey = params.signer.pubkey.toLowerCase()
    this.relays = normalizeRelays([FIREWISP_RELAY, ...params.relays]).slice(0, 6)
    this.ownDmRelays = normalizeRelays(params.ownDmRelays ?? [])
    this.msgCache = new MarmotMessageCache(this.pubkey)
    this.onMessage = params.onMessage
    this.onGroupsChanged = params.onGroupsChanged

    const network = createPoolNetworkAdapter({
      signer: params.signer,
      getFallbackRelays: () => this.relays,
      getOwnDmRelays: () => this.ownDmRelays,
    })
    const database = indexedDBDatabase({ prefix: `fw-marmot:${this.pubkey}` })
    this.clientId = getOrCreateClientId(this.pubkey)

    this.client = new MarmotClient({
      signer: createEventSignerAdapter(params.signer),
      network,
      database,
      clientId: this.clientId,
    })
  }

  private summarizeGroup(g: MarmotGroup): MarmotGroupSummary {
    const snap = g.snapshot
    const members = [...snap.members].map((m) => m.toLowerCase())
    const others = members.filter((m) => m !== this.pubkey)
    const isDirect = others.length === 1
    return {
      id: g.idStr,
      name: snap.groupData?.name || (isDirect ? 'Marmot Direct' : 'Marmot Group'),
      description: snap.groupData?.description || '',
      members,
      relays: [...(g.relays ?? this.relays)],
      epoch: Number(snap.epoch ?? 0n),
      isDirect,
      ...(isDirect ? { peerPubkey: others[0] } : {}),
    }
  }

  private emitGroups(): void {
    if (this.disposed) return
    const summaries = this.client.groups.loaded.map((g) => this.summarizeGroup(g))
    this.onGroupsChanged(summaries)
  }

  private recordAndEmitMessage(record: MarmotMessageRecord): void {
    void this.msgCache.save(record)
    this.onMessage(record)
  }

  private attachGroup(group: MarmotGroup): void {
    if (this.attachedGroups.has(group.idStr)) return
    this.attachedGroups.add(group.idStr)

    group.on('applicationMessage', (data: Uint8Array) => {
      try {
        const rumor = deserializeApplicationData(data)
        if (!DISPLAYABLE_CHAT_RUMOR_KINDS.has(rumor.kind) || !rumor.content.trim()) {
          return
        }
        const summary = this.summarizeGroup(group)
        this.recordAndEmitMessage({
          id: rumor.id,
          groupId: group.idStr,
          ...(summary.peerPubkey ? { peerPubkey: summary.peerPubkey } : {}),
          senderPubkey: rumor.pubkey.toLowerCase(),
          content: rumor.content,
          createdAt: rumor.created_at,
        })
      } catch (err) {
        console.warn('[marmot] dropped malformed applicationMessage:', err)
      }
    })

    group.on('changed', () => {
      this.emitGroups()
    })
  }

  /**
   * Resolves the full relay set for publishing our kind:30443 KeyPackage:
   * union of existing kind:10051 relays + NIP-65 write relays + FIREWISP_RELAY
   * so inviters reading either 10051 or NIP-65 outbox always discover this browser.
   */
  private async resolveKeyPackagePublishRelays(): Promise<{
    existingList: Event | undefined
    existingRelays: string[]
    merged: string[]
  }> {
    const queryRelays = normalizeRelays([FIREWISP_RELAY, ...this.relays, ...FALLBACK_MARMOT_RELAYS])
    try {
      const existing = await nostrPool.queryFast(
        queryRelays,
        [{ kinds: [KIND_MARMOT_KEY_PACKAGE_RELAYS], authors: [this.pubkey], limit: 2 }],
        { maxWaitMs: 3000 },
      )
      const latest = [...existing].sort((a, b) => b.created_at - a.created_at)[0] as Event | undefined
      const existingRelays = latest ? parseRelayTagUrls(latest) : []
      const merged = normalizeRelays([FIREWISP_RELAY, ...existingRelays, ...this.relays]).slice(0, 8)
      return { existingList: latest, existingRelays, merged }
    } catch {
      return {
        existingList: undefined,
        existingRelays: [],
        merged: normalizeRelays([FIREWISP_RELAY, ...this.relays]).slice(0, 8),
      }
    }
  }

  /**
   * Ensure a kind:10051 KeyPackage Relay List is published so other
   * Marmot clients know which relays hold this browser's kind:30443 KeyPackage.
   */
  async publishKeyPackageRelayList(resolved?: {
    existingList: Event | undefined
    existingRelays: string[]
    merged: string[]
  }): Promise<boolean> {
    if (!this.signer.canSign) return false
    const { existingList, existingRelays, merged } =
      resolved ?? (await this.resolveKeyPackagePublishRelays())
    const publishRelays = normalizeRelays([FIREWISP_RELAY, ...merged, ...FALLBACK_MARMOT_RELAYS])
    try {
      if (existingList && this.relays.every((r) => existingRelays.includes(r))) {
        return true
      }
      const signed = await this.signer.signEvent({
        kind: KIND_MARMOT_KEY_PACKAGE_RELAYS,
        created_at: Math.floor(Date.now() / 1000),
        tags: merged.map((r) => ['relay', r]),
        content: '',
      })
      const results = await nostrPool.publish(publishRelays, signed as unknown as Event)
      return results.some((r) => r.ok)
    } catch (err) {
      console.warn('[marmot] failed to publish kind:10051 relay list:', err)
      return false
    }
  }

  /**
   * Checks whether this browser's slot (`clientId`) owns the newest published kind:30443
   * KeyPackage for this account. When another device published more recently, inviters pick
   * that device's KeyPackage and this browser will not be able to decrypt new Welcomes until
   * it republishes a fresh KeyPackage.
   */
  async checkLatestKeyPackageOwner(
    relays?: readonly string[],
    force = false,
  ): Promise<LatestKeyPackageOwner> {
    if (
      !force &&
      this.lastOwnerCheck &&
      Date.now() - this.lastOwnerCheck.checkedAt < FireWispMarmotRuntime.OWNER_CHECK_TTL_MS
    ) {
      return this.lastOwnerCheck.owner
    }
    const searchRelays = normalizeRelays([
      FIREWISP_RELAY,
      ...(relays ?? this.relays),
      ...FALLBACK_MARMOT_RELAYS,
    ])
    try {
      const evs = await nostrPool.queryFast(
        searchRelays,
        [{ kinds: [KIND_MARMOT_KEY_PACKAGE, 5], authors: [this.pubkey], limit: 40 }],
        { maxWaitMs: 3500 },
      )
      const current = selectCurrentKeyPackages(
        evs as unknown as Parameters<typeof selectCurrentKeyPackages>[0],
      )
      const owner: LatestKeyPackageOwner =
        current.length === 0
          ? 'none'
          : getKeyPackageIdentifier(current[0]) === this.clientId
            ? 'this_device'
            : 'other_device'
      this.lastOwnerCheck = { owner, checkedAt: Date.now() }
      return owner
    } catch {
      return this.lastOwnerCheck?.owner ?? 'unknown'
    }
  }

  /**
   * Processes a single already-unwrapped kind:444 Welcome rumor forwarded from the
   * unified kind:1059 DM decrypt queue (eliminating duplicate gift-wrap subscriptions).
   */
  async handleWelcomeRumor(rumor: MarmotWelcomeRumor): Promise<boolean> {
    if (this.disposed) return false
    if (this.handledWelcomeIds.has(rumor.id)) return false
    this.handledWelcomeIds.add(rumor.id)

    try {
      const canJoin = await this.client.canJoinInvite(
        rumor as unknown as Parameters<MarmotClient['canJoinInvite']>[0],
      )
      if (!canJoin) return false

      const { group } = await this.client.joinGroupFromWelcome({
        welcomeRumor: rumor as unknown as Parameters<MarmotClient['joinGroupFromWelcome']>[0]['welcomeRumor'],
      })
      this.attachGroup(group)
      await this.client.groups.connect(group.id, { fallbackRelays: this.relays })
      // Rotate leaf key material post-join for forward secrecy after backfill settles.
      try {
        await group.selfUpdate()
      } catch (err) {
        console.warn('[marmot] post-join selfUpdate skipped:', err)
      }
      this.emitGroups()
      return true
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (!/already exists/i.test(msg)) {
        console.warn('[marmot] Welcome join skipped:', msg)
      }
      return false
    }
  }

  async start(dmInboxRelays: string[]): Promise<{
    keyPackagePublished: boolean
    keyPackageRelayListPublished: boolean
    keyPackageOwner: LatestKeyPackageOwner
    cachedMessages: MarmotMessageRecord[]
  }> {
    this.ownDmRelays = normalizeRelays(dmInboxRelays)

    // 1. Hydrate persisted decrypted Marmot messages from isolated IndexedDB
    const cachedMessages = await this.msgCache.loadAll()

    // 2. Load persisted MLS groups and attach live listeners BEFORE connectAll()
    const loaded = await this.client.groups.loadAll()
    for (const g of loaded) {
      this.attachGroup(g)
    }
    this.client.groups.on('created', (g) => {
      this.attachGroup(g)
      this.emitGroups()
    })
    this.client.groups.on('joined', (g) => {
      this.attachGroup(g)
      this.emitGroups()
    })
    this.client.groups.on('changed', () => this.emitGroups())

    // Connect loaded groups to their relays for live kind:445 backfill + subscription
    this.client.groups.connectAll({ fallbackRelays: this.relays })
    this.emitGroups()

    // 3. Ensure an active, current, ACKed kind:30443 KeyPackage + kind:10051 relay list
    const kpRelayPlan = await this.resolveKeyPackagePublishRelays()
    let keyPackagePublished = false
    let keyPackageRelayListPublished = false
    try {
      await this.client.keyPackages.ensurePublished({
        relays: kpRelayPlan.merged,
        client: MARMOT_CLIENT_NAME,
      })
      keyPackagePublished = true
      keyPackageRelayListPublished = await this.publishKeyPackageRelayList(kpRelayPlan)
    } catch (err) {
      console.warn('[marmot] ensurePublished failed:', err)
      keyPackagePublished = false
    }

    // 4. Drain any legacy unread welcomes persisted from earlier sessions.
    // Live kind:1059 gift wraps arrive through the single bounded NIP-59 decrypt queue
    // in useNostrStore -> useMarmotStore.receiveWelcomeRumor() -> handleWelcomeRumor().
    try {
      const unread = await this.client.invites.getUnread()
      for (const rumor of unread) {
        const joined = await this.handleWelcomeRumor(rumor as unknown as MarmotWelcomeRumor)
        if (joined) {
          await this.client.invites.markAsRead(rumor.id).catch(() => {})
        }
      }
      this.emitGroups()
    } catch (err) {
      console.warn('[marmot] draining persisted unread welcomes failed:', err)
    }

    const keyPackageOwner = await this.checkLatestKeyPackageOwner(kpRelayPlan.merged)

    return {
      keyPackagePublished,
      keyPackageRelayListPublished,
      keyPackageOwner,
      cachedMessages,
    }
  }

  async publishKeyPackage(): Promise<{
    relayListPublished: boolean
    keyPackageOwner: LatestKeyPackageOwner
  }> {
    const kpRelayPlan = await this.resolveKeyPackagePublishRelays()
    await this.client.keyPackages.create({
      relays: kpRelayPlan.merged,
      client: MARMOT_CLIENT_NAME,
    })
    const relayListPublished = await this.publishKeyPackageRelayList(kpRelayPlan)
    this.lastOwnerCheck = { owner: 'this_device', checkedAt: Date.now() }
    return { relayListPublished, keyPackageOwner: 'this_device' }
  }

  async findPeerKeyPackage(
    peerPubkey: string,
    peerRelays: readonly string[] = [],
  ): Promise<Event | null> {
    const cleanPeer = peerPubkey.trim().toLowerCase()
    if (!isValidHex64(cleanPeer)) return null

    // Discover peer's kind:10051 KeyPackage Relay List AND NIP-65 write relays
    const peerDiscoveredRelays: string[] = []
    try {
      const metaRelays = normalizeRelays(
        [...METADATA_DISCOVERY_RELAYS, ...this.relays, ...peerRelays],
        true,
      )
      const listEvs = await nostrPool.queryFast(
        metaRelays,
        [{ kinds: [KIND_MARMOT_KEY_PACKAGE_RELAYS, 10002], authors: [cleanPeer], limit: 4 }],
        { maxWaitMs: 3000 },
      )
      const latest10051 = [...listEvs]
        .filter((e) => e.kind === KIND_MARMOT_KEY_PACKAGE_RELAYS)
        .sort((a, b) => b.created_at - a.created_at)[0] as Event | undefined
      if (latest10051) peerDiscoveredRelays.push(...parseRelayTagUrls(latest10051))

      const latest10002 = [...listEvs]
        .filter((e) => e.kind === 10002)
        .sort((a, b) => b.created_at - a.created_at)[0] as Event | undefined
      if (latest10002) peerDiscoveredRelays.push(...parseNip65Relays(latest10002).write)
    } catch (err) {
      console.warn('[marmot] peer relay list lookup failed:', err)
    }

    const searchRelays = normalizeRelays([
      ...peerDiscoveredRelays,
      ...peerRelays,
      ...this.relays,
      ...FALLBACK_MARMOT_RELAYS,
    ])
    const events = await nostrPool.queryFast(
      searchRelays,
      [{ kinds: [KIND_MARMOT_KEY_PACKAGE, 5], authors: [cleanPeer], limit: 40 }],
      { maxWaitMs: 4500 },
    )

    const currentCandidates = selectCurrentKeyPackages(
      events.filter((e) => e.pubkey.toLowerCase() === cleanPeer) as unknown as Parameters<
        typeof selectCurrentKeyPackages
      >[0],
    )

    // Validate each candidate against marmot-ts's exact invite trust boundary (signature,
    // cardinality, lifetime cap/current, credential binding, mls_proposals match) so the UI
    // never advertises "KeyPackage ready ✓" for an event that createInviteIntent will reject.
    for (const candidate of currentCandidates) {
      try {
        createInviteIntent({
          keyPackageEvent: candidate,
          actorPubkey: this.pubkey,
        })
        return candidate as unknown as Event
      } catch {
        // try next slot candidate
      }
    }
    return null
  }

  async sendDirectMessage(params: {
    peerPubkey: string
    content: string
    peerRelays?: readonly string[]
  }): Promise<MarmotMessageRecord> {
    const cleanPeer = params.peerPubkey.trim().toLowerCase()
    if (!isValidHex64(cleanPeer)) throw new Error('Invalid recipient pubkey')

    // 1. Reuse existing active 2-member MLS group with this peer if present
    let targetGroup = this.client.groups.loaded.find((g) => {
      const snap = g.snapshot
      if (snap.status !== 'active') return false
      const others = snap.members.map((m) => m.toLowerCase()).filter((m) => m !== this.pubkey)
      return others.length === 1 && others[0] === cleanPeer
    })

    // 2. Otherwise discover a validated kind:30443 KeyPackage and atomically found the group
    if (!targetGroup) {
      const kpEvent = await this.findPeerKeyPackage(cleanPeer, params.peerRelays)
      if (!kpEvent) {
        throw new Error(
          'This contact has no valid Marmot KeyPackage (kind: 30443) yet — switch to E2E to send via NIP-17.',
        )
      }
      const groupRelays = normalizeRelays([
        FIREWISP_RELAY,
        ...this.relays,
        ...(params.peerRelays ?? []),
      ]).slice(0, 4)

      targetGroup = await this.client.groups.create('DM', {
        description: 'Marmot MLS Direct Message',
        relays: groupRelays,
        adminPubkeys: [this.pubkey],
        invitees: [kpEvent as unknown as Parameters<typeof createInviteIntent>[0]['keyPackageEvent']],
      })

      // Founding create never throws on Welcome delivery failure and pendingWelcomes is
      // in-memory only. Destroy the un-welcomed group immediately so no zombie group persists.
      const failedWelcomes = targetGroup.snapshot.pendingWelcomes
      if (failedWelcomes.length > 0) {
        const first = failedWelcomes[0]
        const reason =
          (first && first.kind === 'failed' ? first.error : '') ||
          'no relay accepted the Welcome invite'
        await this.client.groups.destroy(targetGroup.id).catch(() => {})
        this.emitGroups()
        throw new Error(`Could not deliver Marmot Welcome invite: ${reason}`)
      }

      this.attachGroup(targetGroup)
      void this.client.groups.connect(targetGroup.id, { fallbackRelays: groupRelays })
    }

    const rumor = createChatRumor({
      pubkey: this.pubkey,
      content: params.content,
    })
    await this.client.groups.send(targetGroup.id, createApplicationMessageIntent(rumor))

    const record: MarmotMessageRecord = {
      id: rumor.id,
      groupId: targetGroup.idStr,
      peerPubkey: cleanPeer,
      senderPubkey: this.pubkey,
      content: rumor.content,
      createdAt: rumor.created_at,
    }
    this.recordAndEmitMessage(record)
    this.emitGroups()
    return record
  }

  async sendGroupMessage(params: {
    groupId: string
    content: string
  }): Promise<MarmotMessageRecord> {
    const targetGroup = this.client.groups.loaded.find((g) => g.idStr === params.groupId)
    if (!targetGroup) {
      throw new Error('Marmot MLS group not found')
    }
    const summary = this.summarizeGroup(targetGroup)
    const rumor = createChatRumor({
      pubkey: this.pubkey,
      content: params.content,
    })
    await this.client.groups.send(targetGroup.id, createApplicationMessageIntent(rumor))

    const record: MarmotMessageRecord = {
      id: rumor.id,
      groupId: targetGroup.idStr,
      ...(summary.peerPubkey ? { peerPubkey: summary.peerPubkey } : {}),
      senderPubkey: this.pubkey,
      content: rumor.content,
      createdAt: rumor.created_at,
    }
    this.recordAndEmitMessage(record)
    this.emitGroups()
    return record
  }

  dispose(): void {
    this.disposed = true
    this.attachedGroups.clear()
    this.handledWelcomeIds.clear()
    this.msgCache.close()
    try {
      this.client.dispose()
    } catch {
      // ignore
    }
  }
}
