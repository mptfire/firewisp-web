import {
  finalizeEvent,
  generateSecretKey,
  getPublicKey,
  type Event,
  type EventTemplate,
} from 'nostr-tools/pure'
import * as nip04 from 'nostr-tools/nip04'
import * as nip44 from 'nostr-tools/nip44'
import { BunkerSigner, createNostrConnectURI, parseBunkerInput } from 'nostr-tools/nip46'
import { SimplePool, useWebSocketImplementation } from 'nostr-tools/pool'
import { bytesToHex, hexToBytes } from 'nostr-tools/utils'
import { FIREWISP_RELAY } from '../constants'
import { isValidHex64, sanitizeRelayUrl } from '../sanitize'
import { createGuardedWebSocket } from './wsGuard'

export const NIP07_CONNECT_TIMEOUT_MS = 15_000
export const NIP07_SIGN_TIMEOUT_MS = 60_000
export const BUNKER_SIGN_TIMEOUT_MS = 25_000
export const DEFAULT_BUNKER_RELAYS: readonly string[] = [
  FIREWISP_RELAY,
  'wss://relay.primal.net',
  'wss://offchain.pub',
  'wss://relay.ditto.pub',
]

export type BunkerConnectionStatus = 'connected' | 'checking' | 'disconnected'

export interface BunkerStatusSnapshot {
  status: BunkerConnectionStatus
  lastPingAt: number | null
  lastError: string | null
  relays: string[]
}

async function withTimeout<T>(promise: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), ms)
      }),
    ])
  } finally {
    if (timer !== null) clearTimeout(timer)
  }
}

async function waitForWindowNostr(waitMs: number): Promise<Window['nostr'] | undefined> {
  if (typeof window === 'undefined') return undefined
  if (window.nostr) return window.nostr
  if (waitMs <= 0) return undefined
  const deadline = Date.now() + waitMs
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 100))
    if (window.nostr) return window.nostr
  }
  return window.nostr
}

export type AuthMethod = 'nip07' | 'bunker' | 'local' | 'readonly'

export interface FireWispSigner {
  readonly method: AuthMethod
  readonly pubkey: string
  readonly canSign: boolean
  readonly canEncrypt: boolean
  signEvent(template: EventTemplate): Promise<Event>
  nip44Encrypt(peerPubkey: string, plaintext: string): Promise<string>
  nip44Decrypt(peerPubkey: string, ciphertext: string): Promise<string>
  nip04Encrypt?(peerPubkey: string, plaintext: string): Promise<string>
  nip04Decrypt?(peerPubkey: string, ciphertext: string): Promise<string>
  /** Only implemented by local signer for explicit user-initiated backup export */
  exportSecretKey?: () => Uint8Array
  destroy(): void
}

declare global {
  interface Window {
    nostr?: {
      getPublicKey(): Promise<string>
      signEvent(event: EventTemplate): Promise<Event>
      nip44?: {
        encrypt(pubkey: string, plaintext: string): Promise<string>
        decrypt(pubkey: string, ciphertext: string): Promise<string>
      }
      nip04?: {
        encrypt(pubkey: string, plaintext: string): Promise<string>
        decrypt(pubkey: string, ciphertext: string): Promise<string>
      }
      getRelays?(): Promise<Record<string, { read: boolean; write: boolean }>>
    }
    webln?: {
      enable(): Promise<void>
      sendPayment(paymentRequest: string): Promise<{ preimage: string }>
    }
  }
}

export class LocalKeySigner implements FireWispSigner {
  readonly method: AuthMethod = 'local'
  readonly pubkey: string
  readonly canSign = true
  readonly canEncrypt = true
  private privkey: Uint8Array
  private destroyed = false

  constructor(privkey: Uint8Array) {
    // Copy defensively so caller wiping its buffer doesn't corrupt signer state.
    this.privkey = new Uint8Array(privkey)
    this.pubkey = getPublicKey(this.privkey)
  }

  private assertAlive() {
    if (this.destroyed) throw new Error('Signer has been logged out and wiped')
  }

  async signEvent(template: EventTemplate): Promise<Event> {
    this.assertAlive()
    return finalizeEvent(template, this.privkey)
  }

  async nip44Encrypt(peerPubkey: string, plaintext: string): Promise<string> {
    this.assertAlive()
    const key = nip44.v2.utils.getConversationKey(this.privkey, peerPubkey)
    return nip44.v2.encrypt(plaintext, key)
  }

  async nip44Decrypt(peerPubkey: string, ciphertext: string): Promise<string> {
    this.assertAlive()
    const key = nip44.v2.utils.getConversationKey(this.privkey, peerPubkey)
    return nip44.v2.decrypt(ciphertext, key)
  }

  async nip04Encrypt(peerPubkey: string, plaintext: string): Promise<string> {
    this.assertAlive()
    return nip04.encrypt(this.privkey, peerPubkey, plaintext)
  }

  async nip04Decrypt(peerPubkey: string, ciphertext: string): Promise<string> {
    this.assertAlive()
    return nip04.decrypt(this.privkey, peerPubkey, ciphertext)
  }

  exportSecretKey(): Uint8Array {
    this.assertAlive()
    return new Uint8Array(this.privkey)
  }

  destroy(): void {
    this.privkey.fill(0)
    this.destroyed = true
  }
}

export class Nip07Signer implements FireWispSigner {
  readonly method: AuthMethod = 'nip07'
  readonly pubkey: string
  readonly canSign = true
  readonly canEncrypt: boolean

  constructor(pubkey: string) {
    this.pubkey = pubkey
    this.canEncrypt = Boolean(window.nostr?.nip44)
  }

  static async connect(opts?: {
    waitMs?: number
    expectedPubkey?: string
    timeoutMs?: number
  }): Promise<Nip07Signer> {
    const nostr = await waitForWindowNostr(opts?.waitMs ?? 300)
    if (!nostr) {
      throw new Error(
        'No Nostr browser extension (NIP-07) detected. Install Sidecar, Alby, nos2x, or Flamingo.',
      )
    }
    const pubkey = await withTimeout(
      nostr.getPublicKey(),
      opts?.timeoutMs ?? NIP07_CONNECT_TIMEOUT_MS,
      'Extension getPublicKey timed out. Check your extension popup and try again.',
    )
    if (!/^[0-9a-f]{64}$/i.test(pubkey)) {
      throw new Error('Extension returned an invalid public key')
    }
    const clean = pubkey.toLowerCase()
    if (opts?.expectedPubkey && opts.expectedPubkey.toLowerCase() !== clean) {
      throw new Error(
        'Extension is on a different account. Switch accounts in Sidecar/your extension or sign in as the active extension account.',
      )
    }
    return new Nip07Signer(clean)
  }

  static async getExtensionRelays(): Promise<Array<{ url: string; read: boolean; write: boolean }>> {
    if (typeof window === 'undefined' || typeof window.nostr?.getRelays !== 'function') {
      return []
    }
    const raw = await withTimeout(
      window.nostr.getRelays(),
      NIP07_CONNECT_TIMEOUT_MS,
      'Extension getRelays timed out.',
    )
    if (!raw || typeof raw !== 'object') return []
    const out: Array<{ url: string; read: boolean; write: boolean }> = []
    for (const [rawUrl, perms] of Object.entries(raw)) {
      const url = sanitizeRelayUrl(rawUrl)
      if (!url) continue
      out.push({
        url,
        read: Boolean(perms?.read ?? true),
        write: Boolean(perms?.write ?? true),
      })
    }
    return out
  }

  async signEvent(template: EventTemplate): Promise<Event> {
    if (!window.nostr) throw new Error('NIP-07 extension unavailable')
    const signed = await withTimeout(
      window.nostr.signEvent(template),
      NIP07_SIGN_TIMEOUT_MS,
      'Extension signing timed out. Check Sidecar/your extension popup and retry.',
    )
    if (signed?.pubkey && signed.pubkey.toLowerCase() !== this.pubkey.toLowerCase()) {
      throw new Error(
        'Extension account changed underneath Fire Wisp. Switch back in your extension or switch accounts.',
      )
    }
    return signed
  }

  async nip44Encrypt(peerPubkey: string, plaintext: string): Promise<string> {
    if (!window.nostr?.nip44) {
      throw new Error('Your browser extension does not support NIP-44 encryption')
    }
    return withTimeout(
      window.nostr.nip44.encrypt(peerPubkey, plaintext),
      NIP07_SIGN_TIMEOUT_MS,
      'Extension NIP-44 encryption timed out.',
    )
  }

  async nip44Decrypt(peerPubkey: string, ciphertext: string): Promise<string> {
    if (!window.nostr?.nip44) {
      throw new Error('Your browser extension does not support NIP-44 decryption')
    }
    return withTimeout(
      window.nostr.nip44.decrypt(peerPubkey, ciphertext),
      NIP07_SIGN_TIMEOUT_MS,
      'Extension NIP-44 decryption timed out.',
    )
  }

  async nip04Encrypt(peerPubkey: string, plaintext: string): Promise<string> {
    if (!window.nostr?.nip04) {
      throw new Error('Your browser extension does not support NIP-04 encryption')
    }
    return withTimeout(
      window.nostr.nip04.encrypt(peerPubkey, plaintext),
      NIP07_SIGN_TIMEOUT_MS,
      'Extension NIP-04 encryption timed out.',
    )
  }

  async nip04Decrypt(peerPubkey: string, ciphertext: string): Promise<string> {
    if (!window.nostr?.nip04) {
      throw new Error('Your browser extension does not support NIP-04 decryption')
    }
    return withTimeout(
      window.nostr.nip04.decrypt(peerPubkey, ciphertext),
      NIP07_SIGN_TIMEOUT_MS,
      'Extension NIP-04 decryption timed out.',
    )
  }

  destroy(): void {
    // Nothing local to wipe.
  }
}

export class ReadOnlySigner implements FireWispSigner {
  readonly method: AuthMethod = 'readonly'
  readonly pubkey: string
  readonly canSign = false
  readonly canEncrypt = false

  constructor(pubkey: string) {
    this.pubkey = pubkey.toLowerCase()
  }

  async signEvent(): Promise<Event> {
    throw new Error('Watch-only mode cannot sign events. Sign in with NIP-07, Bunker, or your key.')
  }

  async nip44Encrypt(): Promise<string> {
    throw new Error('Watch-only mode cannot encrypt DMs.')
  }

  async nip44Decrypt(): Promise<string> {
    throw new Error('Watch-only mode cannot decrypt DMs.')
  }

  destroy(): void {}
}

export interface SerializedBunkerSession {
  pubkey: string
  remotePubkey: string
  relays: string[]
  clientSkHex: string
}

function createBunkerPool(): SimplePool {
  const guardedWs = createGuardedWebSocket()
  if (guardedWs) useWebSocketImplementation(guardedWs)
  return new SimplePool()
}

function isZeroKey(bytes: Uint8Array): boolean {
  return bytes.every((b) => b === 0)
}

export class Nip46BunkerSigner implements FireWispSigner {
  readonly method: AuthMethod = 'bunker'
  readonly pubkey: string
  readonly canSign = true
  readonly canEncrypt = true
  private bunker: BunkerSigner
  private clientSk: Uint8Array
  private pool: SimplePool
  private status: BunkerConnectionStatus = 'connected'
  private lastPingAt: number | null = Date.now()
  private lastError: string | null = null
  private statusListeners = new Set<(snap: BunkerStatusSnapshot) => void>()
  private pingInFlight: Promise<boolean> | null = null
  private reconnectInFlight: Promise<boolean> | null = null
  private destroyed = false

  private constructor(
    pubkey: string,
    bunker: BunkerSigner,
    clientSk: Uint8Array,
    pool: SimplePool,
  ) {
    this.pubkey = pubkey.toLowerCase()
    this.bunker = bunker
    this.clientSk = clientSk
    this.pool = pool
  }

  getRelays(): string[] {
    return (this.bunker.bp?.relays || [])
      .map((u) => sanitizeRelayUrl(u))
      .filter((u): u is string => Boolean(u))
  }

  getStatusSnapshot(): BunkerStatusSnapshot {
    return {
      status: this.status,
      lastPingAt: this.lastPingAt,
      lastError: this.lastError,
      relays: this.getRelays(),
    }
  }

  subscribeStatus(listener: (snap: BunkerStatusSnapshot) => void): () => void {
    this.statusListeners.add(listener)
    listener(this.getStatusSnapshot())
    return () => {
      this.statusListeners.delete(listener)
    }
  }

  private emitStatus(
    status: BunkerConnectionStatus,
    lastPingAt: number | null,
    lastError: string | null,
  ): void {
    this.status = status
    this.lastPingAt = lastPingAt
    this.lastError = lastError
    const snap = this.getStatusSnapshot()
    for (const listener of this.statusListeners) {
      try {
        listener(snap)
      } catch {
        // ignore subscriber errors
      }
    }
  }

  async ping(timeoutMs = 5000): Promise<boolean> {
    if (this.destroyed) return false
    if (this.reconnectInFlight) return this.reconnectInFlight
    if (this.pingInFlight) return this.pingInFlight

    const run = async (): Promise<boolean> => {
      this.emitStatus('checking', this.lastPingAt, null)
      try {
        await withTimeout(this.bunker.ping(), timeoutMs, 'Bunker ping timed out.')
        if (this.destroyed) return false
        this.emitStatus('connected', Date.now(), null)
        return true
      } catch (err) {
        if (this.destroyed) return false
        const msg = err instanceof Error ? err.message : 'Bunker ping failed'
        this.emitStatus('disconnected', this.lastPingAt, msg)
        return false
      }
    }

    this.pingInFlight = run().finally(() => {
      this.pingInFlight = null
    })
    return this.pingInFlight
  }

  async reconnect(timeoutMs = 10_000): Promise<boolean> {
    if (this.destroyed) return false
    if (this.reconnectInFlight) return this.reconnectInFlight

    const run = async (): Promise<boolean> => {
      this.emitStatus('checking', this.lastPingAt, null)
      const relays = this.getRelays()
      if (relays.length === 0) {
        this.emitStatus('disconnected', this.lastPingAt, 'No valid bunker relays configured')
        return false
      }
      if (isZeroKey(this.clientSk)) {
        this.emitStatus(
          'disconnected',
          this.lastPingAt,
          'Bunker session key was cleared — please reconnect in Sign In.',
        )
        return false
      }
      const remotePubkey = (this.bunker.bp?.pubkey || this.pubkey).toLowerCase()
      let nextPool: SimplePool | null = null
      let nextBunker: BunkerSigner | null = null
      try {
        nextPool = createBunkerPool()
        nextBunker = BunkerSigner.fromBunker(
          new Uint8Array(this.clientSk),
          { pubkey: remotePubkey, relays, secret: null },
          { pool: nextPool },
        )
        try {
          await withTimeout(nextBunker.ping(), timeoutMs, 'Bunker reconnect timed out.')
        } catch (pingErr) {
          const msg = pingErr instanceof Error ? pingErr.message : ''
          if (/timed out/i.test(msg)) throw pingErr
          await withTimeout(nextBunker.getPublicKey(), timeoutMs, 'Bunker reconnect timed out.')
        }
        if (this.destroyed) {
          nextBunker.close().catch(() => {})
          nextPool.destroy()
          return false
        }
        const prevBunker = this.bunker
        const prevPool = this.pool
        this.bunker = nextBunker
        this.pool = nextPool
        prevBunker.close().catch(() => {})
        try {
          prevPool.destroy()
        } catch {
          // ignore
        }
        this.emitStatus('connected', Date.now(), null)
        return true
      } catch (err) {
        nextBunker?.close().catch(() => {})
        try {
          nextPool?.destroy()
        } catch {
          // ignore
        }
        if (!this.destroyed) {
          const msg = err instanceof Error ? err.message : 'Bunker reconnect failed'
          this.emitStatus('disconnected', this.lastPingAt, msg)
        }
        return false
      }
    }

    this.reconnectInFlight = run().finally(() => {
      this.reconnectInFlight = null
    })
    return this.reconnectInFlight
  }

  exportSession(): SerializedBunkerSession {
    return {
      pubkey: this.pubkey,
      remotePubkey: (this.bunker.bp?.pubkey || this.pubkey).toLowerCase(),
      relays: this.getRelays(),
      clientSkHex: bytesToHex(this.clientSk),
    }
  }

  static async reconnectSession(saved: SerializedBunkerSession): Promise<Nip46BunkerSigner> {
    if (!isValidHex64(saved.pubkey) || !isValidHex64(saved.remotePubkey) || !isValidHex64(saved.clientSkHex)) {
      throw new Error('Invalid saved Bunker session')
    }
    const relays = saved.relays
      .map((u) => sanitizeRelayUrl(u))
      .filter((u): u is string => Boolean(u))
    if (relays.length === 0) {
      throw new Error('Saved Bunker session has no valid relays')
    }
    const clientSk = hexToBytes(saved.clientSkHex)
    if (isZeroKey(clientSk)) {
      throw new Error('Invalid saved Bunker session')
    }
    const pool = createBunkerPool()
    const bunker = BunkerSigner.fromBunker(
      clientSk,
      { pubkey: saved.remotePubkey.toLowerCase(), relays, secret: null },
      { pool },
    )
    try {
      const pubkey = await withTimeout(
        bunker.getPublicKey(),
        NIP07_CONNECT_TIMEOUT_MS,
        'Bunker reconnect timed out.',
      )
      if (pubkey.toLowerCase() !== saved.pubkey.toLowerCase()) {
        throw new Error('Bunker returned a different pubkey on reconnect')
      }
      return new Nip46BunkerSigner(pubkey, bunker, clientSk, pool)
    } catch (err) {
      clientSk.fill(0)
      await bunker.close().catch(() => {})
      pool.destroy()
      throw err
    }
  }

  static async connectWithUri(bunkerUri: string): Promise<{
    signer: Nip46BunkerSigner
    bunkerUri: string
  }> {
    const bp = await parseBunkerInput(bunkerUri.trim())
    if (!bp) {
      throw new Error('Invalid bunker:// URI or NIP-05 bunker address')
    }
    const safeRelays = bp.relays
      .map((r) => sanitizeRelayUrl(r))
      .filter((r): r is string => Boolean(r))
    if (safeRelays.length === 0) {
      throw new Error('No valid WebSocket relays in bunker URI')
    }
    const safeBp = { ...bp, relays: safeRelays }
    const clientSk = generateSecretKey()
    const pool = createBunkerPool()
    const bunker = BunkerSigner.fromBunker(clientSk, safeBp, { pool })
    try {
      await withTimeout(bunker.connect(), BUNKER_SIGN_TIMEOUT_MS, 'Bunker connection timed out.')
      const pubkey = await withTimeout(
        bunker.getPublicKey(),
        BUNKER_SIGN_TIMEOUT_MS,
        'Bunker getPublicKey timed out.',
      )
      if (!isValidHex64(pubkey)) {
        throw new Error('Bunker returned invalid public key')
      }
      return {
        signer: new Nip46BunkerSigner(pubkey.toLowerCase(), bunker, clientSk, pool),
        bunkerUri: bunkerUri.trim(),
      }
    } catch (err) {
      clientSk.fill(0)
      await bunker.close().catch(() => {})
      pool.destroy()
      throw err
    }
  }

  static createQrSession(): {
    uri: string
    waitForConnection: (signal?: AbortSignal) => Promise<Nip46BunkerSigner>
    cancel: () => void
  } {
    const clientSk = generateSecretKey()
    const clientPubkey = getPublicKey(clientSk)
    const secret = bytesToHex(crypto.getRandomValues(new Uint8Array(8)))
    const relays = DEFAULT_BUNKER_RELAYS.slice(0, 2)
    const uri = createNostrConnectURI({
      clientPubkey,
      relays,
      secret,
      name: 'Fire Wisp',
      url: 'https://firewisp.de',
    })
    const pool = createBunkerPool()
    let cancelled = false
    let completed = false

    const cancel = () => {
      // Never wipe clientSk or close pool after a signer has already been handed off
      if (cancelled || completed) return
      cancelled = true
      clientSk.fill(0)
      pool.destroy()
    }

    const waitForConnection = async (signal?: AbortSignal): Promise<Nip46BunkerSigner> => {
      if (signal?.aborted) {
        cancel()
        throw new DOMException('Cancelled', 'AbortError')
      }
      const onAbort = () => cancel()
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true })
      }
      try {
        const bunker = await BunkerSigner.fromURI(clientSk, uri, { pool })
        if (cancelled) {
          await bunker.close().catch(() => {})
          throw new DOMException('Cancelled', 'AbortError')
        }
        const pubkey = await bunker.getPublicKey()
        if (cancelled) {
          await bunker.close().catch(() => {})
          throw new DOMException('Cancelled', 'AbortError')
        }
        if (!isValidHex64(pubkey)) {
          await bunker.close().catch(() => {})
          throw new Error('Bunker returned invalid public key')
        }
        completed = true
        signal?.removeEventListener('abort', onAbort)
        return new Nip46BunkerSigner(pubkey.toLowerCase(), bunker, clientSk, pool)
      } catch (err) {
        signal?.removeEventListener('abort', onAbort)
        cancel()
        throw err
      }
    }

    return { uri, waitForConnection, cancel }
  }

  private async withAutoReconnect<T>(
    label: string,
    fn: (bunker: BunkerSigner) => Promise<T>,
    timeoutMs = BUNKER_SIGN_TIMEOUT_MS,
  ): Promise<T> {
    try {
      const res = await withTimeout(fn(this.bunker), timeoutMs, `${label} timed out.`)
      this.emitStatus('connected', Date.now(), null)
      return res
    } catch (firstErr) {
      if (this.destroyed) throw firstErr
      const recovered = await this.reconnect(10_000)
      if (!recovered) {
        const msg = firstErr instanceof Error ? firstErr.message : `${label} failed`
        this.emitStatus('disconnected', this.lastPingAt, msg)
        throw firstErr
      }
      const retried = await withTimeout(
        fn(this.bunker),
        timeoutMs,
        `${label} timed out after reconnect.`,
      )
      this.emitStatus('connected', Date.now(), null)
      return retried
    }
  }

  async signEvent(template: EventTemplate): Promise<Event> {
    const signed = await this.withAutoReconnect('Bunker signing', (bunker) =>
      bunker.signEvent(template),
    )
    if (!signed?.pubkey || signed.pubkey.toLowerCase() !== this.pubkey.toLowerCase()) {
      throw new Error(
        'Remote bunker returned an event signed by a different public key than the active session.',
      )
    }
    return signed
  }

  async nip44Encrypt(peerPubkey: string, plaintext: string): Promise<string> {
    return this.withAutoReconnect('Bunker NIP-44 encrypt', (bunker) =>
      bunker.nip44Encrypt(peerPubkey, plaintext),
    )
  }

  async nip44Decrypt(peerPubkey: string, ciphertext: string): Promise<string> {
    return this.withAutoReconnect('Bunker NIP-44 decrypt', (bunker) =>
      bunker.nip44Decrypt(peerPubkey, ciphertext),
    )
  }

  async nip04Encrypt(peerPubkey: string, plaintext: string): Promise<string> {
    return this.withAutoReconnect('Bunker NIP-04 encrypt', (bunker) =>
      bunker.nip04Encrypt(peerPubkey, plaintext),
    )
  }

  async nip04Decrypt(peerPubkey: string, ciphertext: string): Promise<string> {
    return this.withAutoReconnect('Bunker NIP-04 decrypt', (bunker) =>
      bunker.nip04Decrypt(peerPubkey, ciphertext),
    )
  }

  destroy(): void {
    this.destroyed = true
    this.statusListeners.clear()
    this.bunker.close().catch(() => {})
    this.clientSk.fill(0)
    try {
      this.pool.destroy()
    } catch {
      // ignore
    }
  }
}
