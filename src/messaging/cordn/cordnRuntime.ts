/**
 * Lazy-loaded Cordn MLS (RFC 9420 over ContextVM MCP-over-Nostr) runtime.
 *
 * Dynamically imported ONLY when the user interacts with Cordn rooms in /chat
 * so read-only visitors and standard NIP-17 users pay zero bundle cost.
 */
import { Client } from '@contextvm/mcp-sdk/client'
import {
  EncryptionMode,
  NostrClientTransport,
  type NostrSigner,
} from '@contextvm/sdk'
import {
  COORDINATOR_METHODS,
  createCordnMetadataCapabilities,
  decodeBase64,
  decodeGroupRef,
  decodeKeyPackage,
  decodePrivateKeyPackage,
  decodeWelcome,
  encodeBase64,
  encodeGroupRef,
  encodeKeyPackage,
  encodeWelcome,
  ensureLastResortKeyPackageExtension,
  getCordnGroupMetadataExtension,
  getGroupAdminPubkeys,
  isGroupAdmin,
  isGroupRef,
  makeCordnGroupMetadataExtension,
  safeNormalizePubkey,
  type CordnGroupMetadata,
  type GroupRef,
  type JoinRequestWithGroup,
  type PendingWelcome,
} from '@cordn/core'
import { verifyEvent, type EventTemplate, type NostrEvent } from 'nostr-tools/pure'
import {
  acceptAll,
  clientStateDecoder,
  clientStateEncoder,
  createApplicationMessage,
  createCommit,
  createGroup,
  defaultCredentialTypes,
  defaultCryptoProvider,
  defaultProposalTypes,
  encode as tlsEncode,
  generateKeyPackage,
  getCiphersuiteImpl,
  getGroupMembers,
  isDefaultCredential,
  joinGroup,
  makeKeyPackageRef,
  mlsMessageDecoder,
  mlsMessageEncoder,
  nodeTypes,
  privateKeyPackageEncoder,
  processMessage,
  protocolVersions,
  unsafeTestingAuthenticationService,
  wireformats,
  type CiphersuiteImpl,
  type ClientState,
  type KeyPackage,
  type MlsContext,
  type MlsFramedMessage,
  type PrivateKeyPackage,
} from 'ts-mls'
import type { FireWispSigner } from '../../lib/nostr/signer'
import { isValidHex64, sanitizeRelayUrl } from '../../lib/sanitize'

export const FIREWISP_CORDN_COORDINATOR_PUBKEY =
  'a70ed40c335ea8fb52c3eb8fb2fcf4848b51a3f3ec699fb401a78fa00b9c71e5'

export const FIREWISP_CORDN_RELAYS = [
  'wss://relay.firewisp.de',
  'wss://relay.contextvm.org',
  'wss://relay2.contextvm.org',
] as const

export const WELCOME_FIREWISP_ROOM_NAME = 'Welcome Fire Wisp'
export const WELCOME_FIREWISP_ROOM_DESC =
  'Official Fire Wisp Cordn MLS welcome room. Request to join — admin approval required.'

const CIPHERSUITE_NAME = 'MLS_128_DHKEMX25519_AES128GCM_SHA256_Ed25519' as const
const DB_VERSION = 1
const STORE_ROOMS = 'rooms'
const STORE_KEYPACKAGES = 'keypackages'
const STORE_PENDING_JOINS = 'pending_joins'

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder('utf-8')

export interface CordnRoomMessage {
  id: string
  cursor: number
  gid: string
  senderPubkey: string
  content: string
  createdAt: number
}

export interface CordnPendingJoinRequest {
  gid: string
  pubkey: string
  kpRef: string
  at: number
}

export interface CordnRoomSummary {
  gid: string
  name: string
  description: string
  coordinatorPubkey: string
  relays: string[]
  inviteCode: string
  epoch: number
  members: string[]
  admins: string[]
  isAdmin: boolean
  cursor: number
  lastMessageAt: number
  lastMessagePreview: string
  pendingRequests: CordnPendingJoinRequest[]
}

export interface CordnOutboundJoin {
  gid: string
  coordinatorPubkey: string
  relays: string[]
  kpRef: string
  requestedAt: number
}

interface PersistedRoomRecord {
  gid: string
  name: string
  description: string
  coordinatorPubkey: string
  relays: string[]
  stateBytes: Uint8Array
  cursor: number
  messages: CordnRoomMessage[]
  pendingRequests: CordnPendingJoinRequest[]
  updatedAt: number
}

interface PersistedKeyPackageRecord {
  kpRef: string
  coordinatorPubkey: string
  publicBytes: Uint8Array
  privateBytes: Uint8Array
  createdAt: number
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

function randomHex(byteLen: number): string {
  const bytes = new Uint8Array(byteLen)
  crypto.getRandomValues(bytes)
  return bytesToHex(bytes)
}

function normalizeRelays(relays?: readonly string[]): string[] {
  const out = new Set<string>()
  for (const r of relays ?? []) {
    const clean = sanitizeRelayUrl(r)
    if (clean) out.add(clean)
  }
  if (out.size === 0) {
    for (const r of FIREWISP_CORDN_RELAYS) out.add(r)
  }
  return [...out]
}

function readPubkeyFromLeaf(leaf: { credential: unknown }): string {
  const cred = leaf.credential as { credentialType?: number; identity?: Uint8Array } | undefined
  if (!cred || !isDefaultCredential(cred as never)) return ''
  if (cred.credentialType !== defaultCredentialTypes.basic || !('identity' in cred) || !cred.identity) {
    return ''
  }
  try {
    return safeNormalizePubkey(textDecoder.decode(cred.identity))
  } catch {
    return ''
  }
}

function extractMembersFromState(state: ClientState): string[] {
  const leaves = getGroupMembers(state)
  const seen = new Set<string>()
  for (const leaf of leaves) {
    const pk = readPubkeyFromLeaf(leaf)
    if (pk) seen.add(pk)
  }
  return [...seen]
}

function findLeafIndexForPubkey(state: ClientState, targetPubkey: string): number | null {
  const needle = targetPubkey.trim().toLowerCase()
  const tree = state.ratchetTree
  for (let nodeIdx = 0; nodeIdx < tree.length; nodeIdx += 2) {
    const node = tree[nodeIdx]
    if (!node || node.nodeType !== nodeTypes.leaf) continue
    const pk = readPubkeyFromLeaf(node.leaf)
    if (pk === needle) {
      return nodeIdx / 2
    }
  }
  return null
}

function decodeStateExact(bytes: Uint8Array): ClientState {
  const decoded = clientStateDecoder(bytes, 0)
  if (!decoded || decoded[1] !== bytes.length) {
    throw new Error('Corrupt Cordn MLS group state')
  }
  return decoded[0]
}

function decodeFramedMessage(bytes: Uint8Array): MlsFramedMessage {
  const decoded = mlsMessageDecoder(bytes, 0)
  if (!decoded || decoded[1] !== bytes.length) {
    throw new Error('Invalid Cordn MLS wire message')
  }
  const msg = decoded[0]
  if (
    msg.wireformat !== wireformats.mls_private_message &&
    msg.wireformat !== wireformats.mls_public_message
  ) {
    throw new Error('Unexpected MLS wireformat for group message')
  }
  return msg
}

function encodeApplicationPayload(senderPubkey: string, text: string, createdAt: number): Uint8Array {
  return textEncoder.encode(
    JSON.stringify({
      v: 1,
      sender: senderPubkey,
      text,
      at: createdAt,
    }),
  )
}

function decodeApplicationPayload(
  bytes: Uint8Array,
  fallbackSender: string,
  fallbackAt: number,
): { senderPubkey: string; content: string; createdAt: number } {
  const raw = textDecoder.decode(bytes)
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>
    if (parsed && typeof parsed === 'object') {
      const text =
        typeof parsed.text === 'string'
          ? parsed.text
          : typeof parsed.content === 'string'
            ? parsed.content
            : typeof parsed.body === 'string'
              ? parsed.body
              : null
      if (text !== null) {
        const sender =
          typeof parsed.sender === 'string' && isValidHex64(parsed.sender)
            ? parsed.sender.toLowerCase()
            : typeof parsed.pubkey === 'string' && isValidHex64(parsed.pubkey)
              ? parsed.pubkey.toLowerCase()
              : fallbackSender
        const at =
          typeof parsed.at === 'number' && Number.isFinite(parsed.at)
            ? parsed.at
            : typeof parsed.created_at === 'number' && Number.isFinite(parsed.created_at)
              ? parsed.created_at
              : fallbackAt
        return { senderPubkey: sender, content: text, createdAt: at }
      }
    }
  } catch {
    // plain UTF-8 text payload
  }
  return { senderPubkey: fallbackSender, content: raw, createdAt: fallbackAt }
}

function createContextVmSigner(signer: FireWispSigner): NostrSigner {
  return {
    getPublicKey: async () => signer.pubkey.toLowerCase(),
    signEvent: async (draft: EventTemplate): Promise<NostrEvent> => {
      const signed = await signer.signEvent({
        kind: draft.kind,
        created_at: draft.created_at ?? Math.floor(Date.now() / 1000),
        tags: Array.isArray(draft.tags) ? draft.tags.map((t) => [...t]) : [],
        content: draft.content ?? '',
      })
      return signed as unknown as NostrEvent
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

function parseMcpToolResult<T>(res: unknown): T {
  const r = res as {
    isError?: boolean
    structuredContent?: T
    content?: Array<{ type?: string; text?: string }>
  }
  if (r?.isError) {
    const errText =
      r.content?.find((c) => c.type === 'text' && c.text)?.text || 'Cordn coordinator rejected request'
    throw new Error(errText)
  }
  if (r?.structuredContent !== undefined) {
    return r.structuredContent
  }
  const textEntry = r?.content?.find((c) => c.type === 'text' && typeof c.text === 'string')?.text
  if (textEntry) {
    return JSON.parse(textEntry) as T
  }
  throw new Error('Empty response from Cordn coordinator')
}

function extractKeyPackageFromSignedEvent(event: NostrEvent, expectedPubkey: string): KeyPackage {
  if (!verifyEvent(event)) {
    throw new Error('Invalid Nostr signature on requester KeyPackage event')
  }
  const signerPk = safeNormalizePubkey(event.pubkey)
  if (!signerPk || signerPk !== expectedPubkey.toLowerCase()) {
    throw new Error('KeyPackage publication event signer mismatch')
  }
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(event.content) as Record<string, unknown>
  } catch {
    throw new Error('Unparseable KeyPackage publication event payload')
  }
  const params = parsed.params as Record<string, unknown> | undefined
  const args = params?.arguments as Record<string, unknown> | undefined
  const kp64 = typeof args?.kp_64 === 'string' ? args.kp_64 : ''
  if (!kp64) {
    throw new Error('KeyPackage publication event missing kp_64')
  }
  const keyPackage = decodeKeyPackage(decodeBase64(kp64))
  const credPk = readPubkeyFromLeaf(keyPackage.leafNode)
  if (credPk !== signerPk) {
    throw new Error('MLS KeyPackage credential does not match Nostr signer')
  }
  return keyPackage
}

class CordnIdbStore {
  private readonly dbName: string
  private dbPromise: Promise<IDBDatabase> | null = null

  constructor(pubkey: string) {
    this.dbName = `fw-cordn:${pubkey.toLowerCase()}`
  }

  private open(): Promise<IDBDatabase> {
    if (this.dbPromise) return this.dbPromise
    this.dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(this.dbName, DB_VERSION)
      req.onupgradeneeded = () => {
        const db = req.result
        if (!db.objectStoreNames.contains(STORE_ROOMS)) {
          db.createObjectStore(STORE_ROOMS, { keyPath: 'gid' })
        }
        if (!db.objectStoreNames.contains(STORE_KEYPACKAGES)) {
          db.createObjectStore(STORE_KEYPACKAGES, { keyPath: 'kpRef' })
        }
        if (!db.objectStoreNames.contains(STORE_PENDING_JOINS)) {
          db.createObjectStore(STORE_PENDING_JOINS, { keyPath: 'gid' })
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error ?? new Error('Failed to open Cordn IndexedDB'))
    })
    return this.dbPromise
  }

  async getAll<T>(storeName: string): Promise<T[]> {
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly')
      const req = tx.objectStore(storeName).getAll()
      req.onsuccess = () => resolve((req.result ?? []) as T[])
      req.onerror = () => reject(req.error ?? new Error(`Failed reading ${storeName}`))
    })
  }

  async get<T>(storeName: string, key: string): Promise<T | undefined> {
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly')
      const req = tx.objectStore(storeName).get(key)
      req.onsuccess = () => resolve(req.result as T | undefined)
      req.onerror = () => reject(req.error ?? new Error(`Failed getting ${storeName}/${key}`))
    })
  }

  async put<T>(storeName: string, value: T): Promise<void> {
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite')
      tx.objectStore(storeName).put(value)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error(`Failed writing ${storeName}`))
    })
  }

  async remove(storeName: string, key: string): Promise<void> {
    const db = await this.open()
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite')
      tx.objectStore(storeName).delete(key)
      tx.oncomplete = () => resolve()
      tx.onerror = () => reject(tx.error ?? new Error(`Failed deleting ${storeName}/${key}`))
    })
  }

  close(): void {
    if (!this.dbPromise) return
    void this.dbPromise.then((db) => db.close()).catch(() => {})
    this.dbPromise = null
  }
}

export function parseCordnInviteOrGid(input: string): {
  gid: string
  coordinatorPubkey: string
  relays: string[]
} {
  const trimmed = input.trim()
  if (!trimmed) {
    throw new Error('Enter a cordn1… invite link or room ID')
  }
  const match = trimmed.match(/cordn1[0-9a-z]+/i)
  if (match && isGroupRef(match[0].toLowerCase())) {
    const ref: GroupRef = decodeGroupRef(match[0].toLowerCase())
    const coordinatorPubkey = ref.coordinatorPubkey?.toLowerCase() || FIREWISP_CORDN_COORDINATOR_PUBKEY
    const relays = normalizeRelays(ref.relays)
    return { gid: ref.gid, coordinatorPubkey, relays }
  }
  if (trimmed.length > 128 || /\s/.test(trimmed)) {
    throw new Error('Invalid Cordn invite link — expected cordn1… or a room ID')
  }
  return {
    gid: trimmed,
    coordinatorPubkey: FIREWISP_CORDN_COORDINATOR_PUBKEY,
    relays: [...FIREWISP_CORDN_RELAYS],
  }
}

export class FireWispCordnRuntime {
  readonly pubkey: string
  private readonly signer: FireWispSigner
  private readonly db: CordnIdbStore
  private csPromise: Promise<CiphersuiteImpl> | null = null
  private clients = new Map<string, Promise<{ client: Client; transport: NostrClientTransport }>>()
  private disposed = false

  constructor(signer: FireWispSigner) {
    this.signer = signer
    this.pubkey = signer.pubkey.toLowerCase()
    this.db = new CordnIdbStore(this.pubkey)
  }

  private async getMlsContext(): Promise<MlsContext> {
    if (!this.csPromise) {
      this.csPromise = getCiphersuiteImpl(CIPHERSUITE_NAME, defaultCryptoProvider)
    }
    const cipherSuite = await this.csPromise
    return {
      cipherSuite,
      authService: unsafeTestingAuthenticationService,
    }
  }

  private async getCoordinatorClient(
    coordinatorPubkey: string,
    relays: readonly string[],
  ): Promise<Client> {
    const cleanPk = coordinatorPubkey.toLowerCase()
    const cleanRelays = normalizeRelays(relays)
    const key = `${cleanPk}|${[...cleanRelays].sort().join(',')}`
    const existing = this.clients.get(key)
    if (existing) {
      return (await existing).client
    }
    const connectPromise = (async () => {
      const transport = new NostrClientTransport({
        signer: createContextVmSigner(this.signer),
        serverPubkey: cleanPk,
        relayHandler: cleanRelays,
        encryptionMode: EncryptionMode.OPTIONAL,
      })
      const client = new Client(
        { name: 'firewisp-web', version: '1.0.0' },
        { capabilities: {} },
      )
      await client.connect(transport)
      return { client, transport }
    })()
    this.clients.set(key, connectPromise)
    try {
      return (await connectPromise).client
    } catch (err) {
      this.clients.delete(key)
      throw err
    }
  }

  private async callCoordinator<T>(
    coordinatorPubkey: string,
    relays: readonly string[],
    method: string,
    args: Record<string, unknown>,
  ): Promise<T> {
    const client = await this.getCoordinatorClient(coordinatorPubkey, relays)
    const raw = await client.callTool({ name: method, arguments: args })
    return parseMcpToolResult<T>(raw)
  }

  private summarizeRoom(rec: PersistedRoomRecord): CordnRoomSummary {
    const state = decodeStateExact(rec.stateBytes)
    const meta = getCordnGroupMetadataExtension(state)
    const name = meta?.name || rec.name || rec.gid
    const description = meta?.description ?? rec.description ?? ''
    const members = extractMembersFromState(state)
    const admins = getGroupAdminPubkeys(meta)
    const isAdmin = isGroupAdmin({ metadata: meta, stablePubkey: this.pubkey })
    const last = rec.messages[rec.messages.length - 1]
    const inviteCode = encodeGroupRef({
      gid: rec.gid,
      coordinatorPubkey: rec.coordinatorPubkey,
      relays: rec.relays,
    })
    return {
      gid: rec.gid,
      name,
      description,
      coordinatorPubkey: rec.coordinatorPubkey,
      relays: rec.relays,
      inviteCode,
      epoch: Number(state.groupContext.epoch),
      members,
      admins,
      isAdmin,
      cursor: rec.cursor,
      lastMessageAt: last?.createdAt ?? rec.updatedAt,
      lastMessagePreview: last?.content ?? (description || 'Cordn MLS room'),
      pendingRequests: rec.pendingRequests ?? [],
    }
  }

  async loadAll(): Promise<{
    rooms: CordnRoomSummary[]
    messagesByGid: Record<string, CordnRoomMessage[]>
    outboundJoins: CordnOutboundJoin[]
  }> {
    const records = await this.db.getAll<PersistedRoomRecord>(STORE_ROOMS)
    const outboundJoins = await this.db.getAll<CordnOutboundJoin>(STORE_PENDING_JOINS)
    const rooms: CordnRoomSummary[] = []
    const messagesByGid: Record<string, CordnRoomMessage[]> = {}
    for (const rec of records) {
      try {
        rooms.push(this.summarizeRoom(rec))
        messagesByGid[rec.gid] = rec.messages ?? []
      } catch {
        // skip corrupt persisted state
      }
    }
    rooms.sort((a, b) => b.lastMessageAt - a.lastMessageAt)
    return { rooms, messagesByGid, outboundJoins }
  }

  private async makeAndPersistKeyPackage(
    coordinatorPubkey: string,
    lastResort: boolean,
  ): Promise<{
    kpRef: string
    publicPackage: KeyPackage
    privatePackage: PrivateKeyPackage
  }> {
    const ctx = await this.getMlsContext()
    const extensions = lastResort ? ensureLastResortKeyPackageExtension([]) : []
    const { publicPackage, privatePackage } = await generateKeyPackage({
      credential: {
        credentialType: defaultCredentialTypes.basic,
        identity: textEncoder.encode(this.pubkey),
      },
      capabilities: createCordnMetadataCapabilities(),
      extensions,
      cipherSuite: ctx.cipherSuite,
    })
    const refBytes = await makeKeyPackageRef(publicPackage, ctx.cipherSuite.hash)
    const kpRef = bytesToHex(refBytes)
    const record: PersistedKeyPackageRecord = {
      kpRef,
      coordinatorPubkey: coordinatorPubkey.toLowerCase(),
      publicBytes: encodeKeyPackage(publicPackage),
      privateBytes: tlsEncode(privateKeyPackageEncoder, privatePackage),
      createdAt: Math.floor(Date.now() / 1000),
    }
    await this.db.put(STORE_KEYPACKAGES, record)
    return { kpRef, publicPackage, privatePackage }
  }

  async createRoom(params: {
    name: string
    description?: string
    coordinatorPubkey?: string
    relays?: string[]
  }): Promise<CordnRoomSummary> {
    const cleanName = params.name.trim().slice(0, 80)
    if (!cleanName) throw new Error('Room name is required')
    const cleanDesc = (params.description ?? '').trim().slice(0, 240)
    const coordinatorPubkey = (
      params.coordinatorPubkey?.trim() || FIREWISP_CORDN_COORDINATOR_PUBKEY
    ).toLowerCase()
    const relays = normalizeRelays(params.relays)

    const ctx = await this.getMlsContext()
    const { publicPackage, privatePackage } = await this.makeAndPersistKeyPackage(
      coordinatorPubkey,
      false,
    )

    const gid = randomHex(16)
    const metadata: CordnGroupMetadata = {
      name: cleanName,
      description: cleanDesc,
      adminPubkeys: [this.pubkey],
    }
    const state = await createGroup({
      context: ctx,
      groupId: textEncoder.encode(gid),
      keyPackage: publicPackage,
      privateKeyPackage: privatePackage,
      extensions: [makeCordnGroupMetadataExtension(metadata)],
    })

    const nowSec = Math.floor(Date.now() / 1000)
    const rec: PersistedRoomRecord = {
      gid,
      name: cleanName,
      description: cleanDesc,
      coordinatorPubkey,
      relays,
      stateBytes: tlsEncode(clientStateEncoder, state),
      cursor: 0,
      messages: [],
      pendingRequests: [],
      updatedAt: nowSec,
    }
    await this.db.put(STORE_ROOMS, rec)
    return this.summarizeRoom(rec)
  }

  async requestJoinRoom(inviteOrGid: string): Promise<CordnOutboundJoin> {
    const { gid, coordinatorPubkey, relays } = parseCordnInviteOrGid(inviteOrGid)
    const existing = await this.db.get<PersistedRoomRecord>(STORE_ROOMS, gid)
    if (existing) {
      throw new Error(`Already a member of "${existing.name}"`)
    }

    const { kpRef, publicPackage } = await this.makeAndPersistKeyPackage(coordinatorPubkey, true)
    const kp64 = encodeBase64(encodeKeyPackage(publicPackage))

    await this.callCoordinator(
      coordinatorPubkey,
      relays,
      COORDINATOR_METHODS.publishKeyPackage,
      { kp_ref: kpRef, kp_64: kp64 },
    )

    await this.callCoordinator(
      coordinatorPubkey,
      relays,
      COORDINATOR_METHODS.storeJoinRequest,
      { gid, kp_ref: kpRef },
    )

    const outbound: CordnOutboundJoin = {
      gid,
      coordinatorPubkey,
      relays,
      kpRef,
      requestedAt: Math.floor(Date.now() / 1000),
    }
    await this.db.put(STORE_PENDING_JOINS, outbound)
    return outbound
  }

  async pollWelcomes(): Promise<CordnRoomSummary[]> {
    const pendingJoins = await this.db.getAll<CordnOutboundJoin>(STORE_PENDING_JOINS)
    const coordinators = new Map<string, string[]>()
    coordinators.set(FIREWISP_CORDN_COORDINATOR_PUBKEY, [...FIREWISP_CORDN_RELAYS])
    for (const pj of pendingJoins) {
      coordinators.set(pj.coordinatorPubkey, pj.relays)
    }

    const ctx = await this.getMlsContext()
    const joinedRooms: CordnRoomSummary[] = []

    for (const [coordinatorPubkey, relays] of coordinators.entries()) {
      let res: { welcomes: PendingWelcome[] }
      try {
        res = await this.callCoordinator<{ welcomes: PendingWelcome[] }>(
          coordinatorPubkey,
          relays,
          COORDINATOR_METHODS.fetchPendingWelcomes,
          { limit: 50 },
        )
      } catch {
        continue
      }

      const consumed: Array<{ kp_ref: string; at: number }> = []
      for (const w of res.welcomes ?? []) {
        const kpRec = await this.db.get<PersistedKeyPackageRecord>(STORE_KEYPACKAGES, w.kp_ref)
        if (!kpRec) continue
        try {
          const welcome = decodeWelcome(decodeBase64(w.welcome_64))
          const publicPackage = decodeKeyPackage(kpRec.publicBytes)
          const privateKeys = decodePrivateKeyPackage(kpRec.privateBytes)
          const state = await joinGroup({
            context: ctx,
            welcome,
            keyPackage: publicPackage,
            privateKeys,
          })
          const gid = textDecoder.decode(state.groupContext.groupId)
          const meta = getCordnGroupMetadataExtension(state)
          const rec: PersistedRoomRecord = {
            gid,
            name: meta?.name || gid,
            description: meta?.description || '',
            coordinatorPubkey,
            relays,
            stateBytes: tlsEncode(clientStateEncoder, state),
            cursor: w.after ?? 0,
            messages: [],
            pendingRequests: [],
            updatedAt: Math.floor(Date.now() / 1000),
          }
          await this.db.put(STORE_ROOMS, rec)
          await this.db.remove(STORE_PENDING_JOINS, gid)
          consumed.push({ kp_ref: w.kp_ref, at: w.at })
          joinedRooms.push(this.summarizeRoom(rec))
        } catch {
          // leave unconsumed if welcome cannot be applied yet
        }
      }

      if (consumed.length > 0) {
        try {
          await this.callCoordinator(
            coordinatorPubkey,
            relays,
            COORDINATOR_METHODS.fetchPendingWelcomes,
            { consumed, limit: 1 },
          )
        } catch {
          // best-effort ack
        }
      }
    }

    return joinedRooms
  }

  async syncRoom(gid: string): Promise<{
    room: CordnRoomSummary
    messages: CordnRoomMessage[]
  }> {
    const rec = await this.db.get<PersistedRoomRecord>(STORE_ROOMS, gid)
    if (!rec) throw new Error('Cordn room not found')

    const ctx = await this.getMlsContext()
    let state = decodeStateExact(rec.stateBytes)
    let cursor = rec.cursor
    const messages = [...(rec.messages ?? [])]
    const seenCursors = new Set(messages.map((m) => m.cursor))

    const fetched = await this.callCoordinator<{
      messages: Array<{ cursor: number; gid: string; msg_64: string; at: number }>
    }>(rec.coordinatorPubkey, rec.relays, COORDINATOR_METHODS.fetchManyGroupMessages, {
      groups: [{ gid: rec.gid, ...(cursor > 0 ? { after: cursor } : {}) }],
      limit: 200,
    })

    const sorted = [...(fetched.messages ?? [])].sort((a, b) => a.cursor - b.cursor)
    for (const wire of sorted) {
      if (wire.cursor <= cursor) continue
      try {
        const framed = decodeFramedMessage(decodeBase64(wire.msg_64))
        const result = await processMessage({
          context: ctx,
          state,
          message: framed,
          callback: acceptAll,
        })
        state = result.newState
        if (result.kind === 'applicationMessage' && !seenCursors.has(wire.cursor)) {
          const decoded = decodeApplicationPayload(
            result.message,
            '',
            Math.floor(wire.at > 1e12 ? wire.at / 1000 : wire.at),
          )
          messages.push({
            id: `${rec.gid}:${wire.cursor}`,
            cursor: wire.cursor,
            gid: rec.gid,
            senderPubkey: decoded.senderPubkey,
            content: decoded.content,
            createdAt: decoded.createdAt,
          })
          seenCursors.add(wire.cursor)
        }
        cursor = Math.max(cursor, wire.cursor)
      } catch {
        // Skip messages from prior epoch or already applied locally (e.g. own commit)
        cursor = Math.max(cursor, wire.cursor)
      }
    }

    // If we are admin, also fetch pending join requests for this room
    const meta = getCordnGroupMetadataExtension(state)
    let pendingRequests = rec.pendingRequests ?? []
    if (isGroupAdmin({ metadata: meta, stablePubkey: this.pubkey })) {
      try {
        const jrRes = await this.callCoordinator<{ requests: JoinRequestWithGroup[] }>(
          rec.coordinatorPubkey,
          rec.relays,
          COORDINATOR_METHODS.fetchManyPendingJoinRequests,
          { groups: [{ gid: rec.gid }], limit: 100 },
        )
        const membersSet = new Set(extractMembersFromState(state))
        const dedup = new Map<string, CordnPendingJoinRequest>()
        for (const req of jrRes.requests ?? []) {
          const pk = safeNormalizePubkey(req.pk)
          if (!pk || membersSet.has(pk)) continue
          dedup.set(pk, {
            gid: req.gid,
            pubkey: pk,
            kpRef: req.kp_ref,
            at: req.at,
          })
        }
        pendingRequests = [...dedup.values()].sort((a, b) => b.at - a.at)
      } catch {
        // keep prior pending list if fetch fails
      }
    }

    const updated: PersistedRoomRecord = {
      ...rec,
      name: meta?.name || rec.name,
      description: meta?.description ?? rec.description,
      stateBytes: tlsEncode(clientStateEncoder, state),
      cursor,
      messages,
      pendingRequests,
      updatedAt: Math.floor(Date.now() / 1000),
    }
    await this.db.put(STORE_ROOMS, updated)
    return { room: this.summarizeRoom(updated), messages }
  }

  async sendMessage(gid: string, text: string): Promise<{
    room: CordnRoomSummary
    message: CordnRoomMessage
  }> {
    const clean = text.trim()
    if (!clean) throw new Error('Message cannot be empty')
    const rec = await this.db.get<PersistedRoomRecord>(STORE_ROOMS, gid)
    if (!rec) throw new Error('Cordn room not found')

    const ctx = await this.getMlsContext()
    const state = decodeStateExact(rec.stateBytes)
    const nowSec = Math.floor(Date.now() / 1000)
    const payload = encodeApplicationPayload(this.pubkey, clean, nowSec)

    const { newState, message: framed } = await createApplicationMessage({
      context: ctx,
      state,
      message: payload,
    })

    const msgBytes = tlsEncode(mlsMessageEncoder, framed)
    const posted = await this.callCoordinator<{ cursor: number; gid: string; at: number }>(
      rec.coordinatorPubkey,
      rec.relays,
      COORDINATOR_METHODS.postGroupMessage,
      { gid: rec.gid, msg_64: encodeBase64(msgBytes) },
    )

    const msg: CordnRoomMessage = {
      id: `${rec.gid}:${posted.cursor}`,
      cursor: posted.cursor,
      gid: rec.gid,
      senderPubkey: this.pubkey,
      content: clean,
      createdAt: nowSec,
    }
    const updated: PersistedRoomRecord = {
      ...rec,
      stateBytes: tlsEncode(clientStateEncoder, newState),
      cursor: Math.max(rec.cursor, posted.cursor),
      messages: [...rec.messages, msg],
      updatedAt: nowSec,
    }
    await this.db.put(STORE_ROOMS, updated)
    return { room: this.summarizeRoom(updated), message: msg }
  }

  async approveJoinRequest(
    gid: string,
    req: CordnPendingJoinRequest,
  ): Promise<CordnRoomSummary> {
    const rec = await this.db.get<PersistedRoomRecord>(STORE_ROOMS, gid)
    if (!rec) throw new Error('Cordn room not found')

    const ctx = await this.getMlsContext()
    const state = decodeStateExact(rec.stateBytes)
    const meta = getCordnGroupMetadataExtension(state)
    if (!isGroupAdmin({ metadata: meta, stablePubkey: this.pubkey })) {
      throw new Error('Only a room admin can approve join requests')
    }

    const taken = await this.callCoordinator<{
      keyPackage: {
        pk: string
        kp_ref: string
        last_resort: boolean
        at: number
        event: NostrEvent
      } | null
    }>(rec.coordinatorPubkey, rec.relays, COORDINATOR_METHODS.consumeKeyPackage, {
      id: req.kpRef,
    })

    if (!taken.keyPackage) {
      throw new Error('Requester KeyPackage is no longer available on coordinator')
    }

    const keyPackage = extractKeyPackageFromSignedEvent(taken.keyPackage.event, req.pubkey)
    const { newState, commit, welcome } = await createCommit({
      context: ctx,
      state,
      ratchetTreeExtension: true,
      extraProposals: [
        {
          proposalType: defaultProposalTypes.add,
          add: { keyPackage },
        },
      ],
    })

    if (!welcome) {
      throw new Error('MLS Add commit did not produce a Welcome message')
    }

    const commitBytes = tlsEncode(mlsMessageEncoder, commit)
    const posted = await this.callCoordinator<{ cursor: number; gid: string; at: number }>(
      rec.coordinatorPubkey,
      rec.relays,
      COORDINATOR_METHODS.postGroupMessage,
      { gid: rec.gid, msg_64: encodeBase64(commitBytes) },
    )

    const welcomeBytes = encodeWelcome(welcome.welcome)
    await this.callCoordinator(
      rec.coordinatorPubkey,
      rec.relays,
      COORDINATOR_METHODS.storeWelcome,
      {
        target_pk: req.pubkey,
        kp_ref: req.kpRef,
        welcome_64: encodeBase64(welcomeBytes),
        after: posted.cursor,
      },
    )

    // Acknowledge consumed join request
    try {
      await this.callCoordinator(
        rec.coordinatorPubkey,
        rec.relays,
        COORDINATOR_METHODS.fetchManyPendingJoinRequests,
        {
          groups: [{ gid: rec.gid }],
          consumed: [{ gid: rec.gid, pk: req.pubkey, at: req.at }],
          limit: 1,
        },
      )
    } catch {
      // non-fatal
    }

    const updated: PersistedRoomRecord = {
      ...rec,
      stateBytes: tlsEncode(clientStateEncoder, newState),
      cursor: Math.max(rec.cursor, posted.cursor),
      pendingRequests: rec.pendingRequests.filter((r) => r.pubkey !== req.pubkey),
      updatedAt: Math.floor(Date.now() / 1000),
    }
    await this.db.put(STORE_ROOMS, updated)
    return this.summarizeRoom(updated)
  }

  async kickMember(gid: string, targetPubkey: string): Promise<CordnRoomSummary> {
    const cleanTarget = targetPubkey.trim().toLowerCase()
    if (cleanTarget === this.pubkey) {
      throw new Error('You cannot kick yourself — use Leave instead')
    }
    const rec = await this.db.get<PersistedRoomRecord>(STORE_ROOMS, gid)
    if (!rec) throw new Error('Cordn room not found')

    const ctx = await this.getMlsContext()
    const state = decodeStateExact(rec.stateBytes)
    const meta = getCordnGroupMetadataExtension(state)
    if (!isGroupAdmin({ metadata: meta, stablePubkey: this.pubkey })) {
      throw new Error('Only a room admin can kick members')
    }

    const leafIdx = findLeafIndexForPubkey(state, cleanTarget)
    if (leafIdx === null) {
      throw new Error('Member not found in current MLS ratchet tree')
    }

    const { newState, commit } = await createCommit({
      context: ctx,
      state,
      extraProposals: [
        {
          proposalType: defaultProposalTypes.remove,
          remove: { removed: leafIdx },
        },
      ],
    })

    const commitBytes = tlsEncode(mlsMessageEncoder, commit)
    const posted = await this.callCoordinator<{ cursor: number; gid: string; at: number }>(
      rec.coordinatorPubkey,
      rec.relays,
      COORDINATOR_METHODS.postGroupMessage,
      { gid: rec.gid, msg_64: encodeBase64(commitBytes) },
    )

    const updated: PersistedRoomRecord = {
      ...rec,
      stateBytes: tlsEncode(clientStateEncoder, newState),
      cursor: Math.max(rec.cursor, posted.cursor),
      updatedAt: Math.floor(Date.now() / 1000),
    }
    await this.db.put(STORE_ROOMS, updated)
    return this.summarizeRoom(updated)
  }

  async leaveLocalRoom(gid: string): Promise<void> {
    await this.db.remove(STORE_ROOMS, gid)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    for (const p of this.clients.values()) {
      void p
        .then(({ client, transport }) => {
          void client.close().catch(() => {})
          void transport.close().catch(() => {})
        })
        .catch(() => {})
    }
    this.clients.clear()
    this.db.close()
  }
}
