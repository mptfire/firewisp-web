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
  deserializeApplicationData,
  type MarmotGroup,
  type NostrNetworkInterface,
  type PublishResponse,
} from '@internet-privacy/marmot-ts'
import { indexedDBDatabase } from '@internet-privacy/marmot-ts/databases/indexeddb'
import type { EventSigner } from 'applesauce-core'
import type { Event, EventTemplate } from 'nostr-tools/pure'
import type { Filter } from 'nostr-tools/filter'
import { FIREWISP_RELAY } from '../../lib/constants'
import { nostrPool } from '../../lib/nostr/pool'
import type { FireWispSigner } from '../../lib/nostr/signer'
import { isValidHex64, sanitizeRelayUrl } from '../../lib/sanitize'

export const KIND_MARMOT_KEY_PACKAGE = 30443
export const KIND_MARMOT_KEY_PACKAGE_LEGACY = 443
export const KIND_MARMOT_WELCOME = 444
export const KIND_MARMOT_GROUP_MSG = 445
export const KIND_MARMOT_KEY_PACKAGE_RELAYS = 10051

const FALLBACK_MARMOT_RELAYS = [
  FIREWISP_RELAY,
  'wss://relay.damus.io',
  'wss://relay.primal.net',
  'wss://relay.ditto.pub',
]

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

function normalizeRelays(relays: readonly string[]): string[] {
  const out = new Set<string>()
  for (const r of relays) {
    const clean = sanitizeRelayUrl(r)
    if (clean) out.add(clean)
  }
  if (out.size === 0) out.add(FIREWISP_RELAY)
  return [...out]
}

function parseRelayTagUrls(event: Event): string[] {
  const out = new Set<string>()
  for (const tag of event.tags) {
    if ((tag[0] === 'relay' || tag[0] === 'r') && typeof tag[1] === 'string') {
      const clean = sanitizeRelayUrl(tag[1])
      if (clean) out.add(clean)
    }
  }
  return [...out]
}

function createPoolNetworkAdapter(
  getFallbackRelays: () => string[],
): NostrNetworkInterface {
  return {
    publish: async (relays, event) => {
      const targets = normalizeRelays(relays.length > 0 ? relays : getFallbackRelays())
      const results = await nostrPool.publish(targets, event as unknown as Event)
      const mapped: Record<string, PublishResponse> = {}
      for (const r of results) {
        mapped[r.relay] = {
          from: r.relay,
          ok: r.ok,
          ...(r.reason ? { message: r.reason } : {}),
        }
      }
      return mapped
    },
    request: async (relays, filters) => {
      const targets = normalizeRelays(relays.length > 0 ? relays : getFallbackRelays())
      const list = (Array.isArray(filters) ? filters : [filters]) as unknown as Filter[]
      const evs = await nostrPool.queryFast(targets, list, { maxWaitMs: 4500 })
      return evs as unknown as Awaited<ReturnType<NostrNetworkInterface['request']>>
    },
    subscription: (relays, filters) => {
      const targets = normalizeRelays(relays.length > 0 ? relays : getFallbackRelays())
      const list = (Array.isArray(filters) ? filters : [filters]) as unknown as Filter[]
      return {
        subscribe: (observer) => {
          const sub = nostrPool.subscribeVerified(targets, list, {
            onevent: (ev) => {
              observer.next?.(ev as unknown as Parameters<NonNullable<typeof observer.next>>[0])
            },
          })
          return {
            unsubscribe: () => sub.close(),
          }
        },
      }
    },
    getUserInboxRelays: async (pubkey) => {
      const cleanPk = pubkey.trim().toLowerCase()
      if (!isValidHex64(cleanPk)) return [FIREWISP_RELAY]
      try {
        const evs = await nostrPool.queryFast(
          FALLBACK_MARMOT_RELAYS,
          [{ kinds: [10050], authors: [cleanPk], limit: 2 }],
          { maxWaitMs: 3000 },
        )
        const latest = [...evs].sort((a, b) => b.created_at - a.created_at)[0]
        if (latest) {
          const parsed = parseRelayTagUrls(latest as Event)
          if (parsed.length > 0) return parsed
        }
      } catch {
        // fallback below
      }
      return normalizeRelays([FIREWISP_RELAY, ...getFallbackRelays()])
    },
  }
}

export class FireWispMarmotRuntime {
  readonly pubkey: string
  readonly client: MarmotClient
  private readonly signer: FireWispSigner
  private readonly relays: string[]
  private readonly msgCache: MarmotMessageCache
  private readonly onMessage: (msg: MarmotMessageRecord) => void
  private readonly onGroupsChanged: (groups: MarmotGroupSummary[]) => void
  private inviteSub: { unsubscribe: () => void } | null = null
  private attachedGroups = new Set<string>()
  private disposed = false

  constructor(params: {
    signer: FireWispSigner
    relays: string[]
    onMessage: (msg: MarmotMessageRecord) => void
    onGroupsChanged: (groups: MarmotGroupSummary[]) => void
  }) {
    this.signer = params.signer
    this.pubkey = params.signer.pubkey.toLowerCase()
    this.relays = normalizeRelays([FIREWISP_RELAY, ...params.relays]).slice(0, 6)
    this.msgCache = new MarmotMessageCache(this.pubkey)
    this.onMessage = params.onMessage
    this.onGroupsChanged = params.onGroupsChanged

    const network = createPoolNetworkAdapter(() => this.relays)
    const database = indexedDBDatabase({ prefix: `fw-marmot:${this.pubkey}` })
    const clientId = getOrCreateClientId(this.pubkey)

    this.client = new MarmotClient({
      signer: createEventSignerAdapter(params.signer),
      network,
      database,
      clientId,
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
        const summary = this.summarizeGroup(group)
        this.recordAndEmitMessage({
          id: rumor.id,
          groupId: group.idStr,
          ...(summary.peerPubkey ? { peerPubkey: summary.peerPubkey } : {}),
          senderPubkey: rumor.pubkey.toLowerCase(),
          content: rumor.content,
          createdAt: rumor.created_at,
        })
      } catch {
        // drop malformed application message
      }
    })

    group.on('changed', () => {
      this.emitGroups()
    })
  }

  /**
   * Ensure a NIP-Marmot kind:10051 KeyPackage Relay List is published so other
   * Marmot clients know which relays hold this browser's kind:30443 KeyPackage.
   */
  async publishKeyPackageRelayList(): Promise<boolean> {
    if (!this.signer.canSign) return false
    const publishRelays = normalizeRelays([FIREWISP_RELAY, ...this.relays, ...FALLBACK_MARMOT_RELAYS])
    try {
      // Preserve any existing kind:10051 relays from other devices and merge our relays
      const existing = await nostrPool.queryFast(
        publishRelays,
        [{ kinds: [KIND_MARMOT_KEY_PACKAGE_RELAYS], authors: [this.pubkey], limit: 2 }],
        { maxWaitMs: 3000 },
      )
      const latest = [...existing].sort((a, b) => b.created_at - a.created_at)[0] as Event | undefined
      const existingRelays = latest ? parseRelayTagUrls(latest) : []
      const merged = normalizeRelays([FIREWISP_RELAY, ...existingRelays, ...this.relays]).slice(0, 8)

      // Skip republish if existing kind:10051 already covers FIREWISP_RELAY + all current relays
      if (latest && this.relays.every((r) => existingRelays.includes(r))) {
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
    } catch {
      return false
    }
  }

  async start(dmInboxRelays: string[]): Promise<{
    keyPackagePublished: boolean
    keyPackageRelayListPublished: boolean
    cachedMessages: MarmotMessageRecord[]
  }> {
    // 1. Hydrate persisted decrypted Marmot messages from isolated IndexedDB
    const cachedMessages = await this.msgCache.loadAll()

    // 2. Load persisted MLS groups and attach live listeners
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

    // Connect loaded groups to their relays for live kind:445 traffic
    this.client.groups.connectAll({ fallbackRelays: this.relays })
    this.emitGroups()

    // 3. Ensure at least one published kind:30443 KeyPackage + kind:10051 relay list
    let keyPackagePublished = false
    let keyPackageRelayListPublished = false
    try {
      const existing = await this.client.keyPackages.list()
      if (existing.length === 0) {
        await this.client.keyPackages.create({ relays: this.relays })
      }
      keyPackagePublished = true
      keyPackageRelayListPublished = await this.publishKeyPackageRelayList()
    } catch {
      keyPackagePublished = false
    }

    // 4. Listen for incoming kind:1059 Welcome invites and auto-join
    try {
      const inviteRelays = normalizeRelays([...dmInboxRelays, FIREWISP_RELAY, ...this.relays])
      this.client.invites.on('decrypted', (rumor) => {
        void (async () => {
          try {
            const { group } = await this.client.joinGroupFromWelcome({ welcomeRumor: rumor })
            await this.client.invites.markAsRead(rumor.id)
            this.attachGroup(group)
            void this.client.groups.connect(group.id, { fallbackRelays: this.relays })
            this.emitGroups()
          } catch {
            // ignore non-joinable or stale welcomes (e.g. welcomes for another device)
          }
        })()
      })
      this.inviteSub = await this.client.invites.listen(inviteRelays)
      const unread = await this.client.invites.getUnread()
      for (const rumor of unread) {
        try {
          const canJoin = await this.client.canJoinInvite(rumor)
          if (canJoin) {
            const { group } = await this.client.joinGroupFromWelcome({ welcomeRumor: rumor })
            await this.client.invites.markAsRead(rumor.id)
            this.attachGroup(group)
            void this.client.groups.connect(group.id, { fallbackRelays: this.relays })
          }
        } catch {
          // ignore
        }
      }
      this.emitGroups()
    } catch {
      // non-fatal if invite listener fails
    }

    return { keyPackagePublished, keyPackageRelayListPublished, cachedMessages }
  }

  async publishKeyPackage(): Promise<{ relayListPublished: boolean }> {
    await this.client.keyPackages.create({ relays: this.relays })
    const relayListPublished = await this.publishKeyPackageRelayList()
    return { relayListPublished }
  }

  async findPeerKeyPackage(peerPubkey: string, peerRelays: readonly string[] = []): Promise<Event | null> {
    const cleanPeer = peerPubkey.trim().toLowerCase()
    if (!isValidHex64(cleanPeer)) return null

    // Query peer's kind:10051 KeyPackage Relay List first for cross-client discovery
    let peerKpRelays: string[] = []
    try {
      const kpListEvs = await nostrPool.queryFast(
        normalizeRelays([...this.relays, ...peerRelays, ...FALLBACK_MARMOT_RELAYS]),
        [{ kinds: [KIND_MARMOT_KEY_PACKAGE_RELAYS], authors: [cleanPeer], limit: 2 }],
        { maxWaitMs: 2500 },
      )
      const latest = [...kpListEvs].sort((a, b) => b.created_at - a.created_at)[0] as Event | undefined
      if (latest) {
        peerKpRelays = parseRelayTagUrls(latest)
      }
    } catch {
      // fall through to default relays
    }

    const searchRelays = normalizeRelays([
      ...peerKpRelays,
      ...this.relays,
      ...peerRelays,
      ...FALLBACK_MARMOT_RELAYS,
    ])
    const events = await nostrPool.queryFast(
      searchRelays,
      [
        { kinds: [KIND_MARMOT_KEY_PACKAGE], authors: [cleanPeer], limit: 5 },
        { kinds: [KIND_MARMOT_KEY_PACKAGE_LEGACY], authors: [cleanPeer], limit: 5 },
      ],
      { maxWaitMs: 4500 },
    )
    const valid = events
      .filter((e) => e.pubkey.toLowerCase() === cleanPeer)
      .sort((a, b) => {
        // Prefer Marmot v2 kind:30443 over legacy kind:443
        if (a.kind !== b.kind) return a.kind === KIND_MARMOT_KEY_PACKAGE ? -1 : 1
        return b.created_at - a.created_at
      })
    return (valid[0] as Event | undefined) ?? null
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

    // 2. Otherwise discover peer's Marmot KeyPackage and establish an MLS group
    if (!targetGroup) {
      const kpEvent = await this.findPeerKeyPackage(cleanPeer, params.peerRelays)
      if (!kpEvent) {
        throw new Error(
          'This contact has not published a Marmot KeyPackage (kind: 30443) yet — switch to E2E to send via NIP-17.',
        )
      }
      const groupRelays = normalizeRelays([FIREWISP_RELAY, ...this.relays, ...(params.peerRelays ?? [])]).slice(0, 4)
      targetGroup = await this.client.groups.create('DM', {
        description: 'Marmot MLS Direct Message',
        relays: groupRelays,
        adminPubkeys: [this.pubkey],
      })
      this.attachGroup(targetGroup)
      await this.client.groups.invite(
        targetGroup.id,
        kpEvent as unknown as Parameters<typeof this.client.groups.invite>[1],
      )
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
    try {
      this.inviteSub?.unsubscribe()
    } catch {
      // ignore
    }
    this.inviteSub = null
    this.attachedGroups.clear()
    this.msgCache.close()
    try {
      this.client.dispose()
    } catch {
      // ignore
    }
  }
}
