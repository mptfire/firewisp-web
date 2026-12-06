import * as nip49 from 'nostr-tools/nip49'
import { bech32 } from '@scure/base'
import { NIP49_MAX_LOG_N, NIP49_MIN_LOG_N } from '../constants'

export function isNcryptsec(input: string): boolean {
  return input.trim().toLowerCase().startsWith('ncryptsec1')
}

/**
 * Inspects the NIP-49 header before calling scrypt so a malicious ncryptsec with a huge
 * log_n parameter cannot freeze or OOM the browser tab.
 */
export function inspectNcryptsecLogN(ncryptsec: string): number {
  const decoded = bech32.decodeToBytes(ncryptsec.trim().toLowerCase())
  if (decoded.prefix !== 'ncryptsec') {
    throw new Error('Invalid ncryptsec prefix')
  }
  const data = decoded.bytes
  if (data.length !== 91) {
    throw new Error('Invalid ncryptsec payload length')
  }
  const version = data[0]
  if (version !== 0x02) {
    throw new Error(`Unsupported NIP-49 version: ${version}`)
  }
  return data[1]
}

export function decryptNcryptsec(ncryptsec: string, password: string): Uint8Array {
  const trimmed = ncryptsec.trim()
  if (!isNcryptsec(trimmed)) {
    throw new Error('Not a valid ncryptsec1 string')
  }
  if (!password) {
    throw new Error('Passphrase is required')
  }
  const logN = inspectNcryptsecLogN(trimmed)
  if (logN < NIP49_MIN_LOG_N || logN > NIP49_MAX_LOG_N) {
    throw new Error(
      `Refusing scrypt log_n=${logN} (safe bounds: ${NIP49_MIN_LOG_N}..${NIP49_MAX_LOG_N})`,
    )
  }
  return nip49.decrypt(trimmed, password)
}

export function encryptNcryptsec(
  privkey: Uint8Array,
  password: string,
  logN = 16,
  keySecurityByte: 0x00 | 0x01 | 0x02 = 0x02,
): string {
  if (!password || password.length < 8) {
    throw new Error('Passphrase must be at least 8 characters')
  }
  if (logN < NIP49_MIN_LOG_N || logN > NIP49_MAX_LOG_N) {
    throw new Error(`log_n must be between ${NIP49_MIN_LOG_N} and ${NIP49_MAX_LOG_N}`)
  }
  return nip49.encrypt(privkey, password, logN, keySecurityByte)
}

let nextNip49ReqId = 1

function runNip49Worker<T>(
  buildReq: (id: number) => { payload: Record<string, unknown>; transfer?: Transferable[] },
): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = nextNip49ReqId++
    const worker = new Worker(new URL('./nip49.worker.ts', import.meta.url), { type: 'module' })
    const cleanup = () => {
      try {
        worker.terminate()
      } catch {
        // Ignore termination errors
      }
    }
    worker.onmessage = (e: MessageEvent<{ id: number; ok: boolean; result?: T; error?: string }>) => {
      if (!e.data || e.data.id !== id) return
      cleanup()
      if (e.data.ok) {
        resolve(e.data.result as T)
      } else {
        reject(new Error(e.data.error || 'NIP-49 worker error'))
      }
    }
    worker.onerror = (err) => {
      cleanup()
      reject(new Error(err.message || 'NIP-49 worker failed'))
    }
    const { payload, transfer } = buildReq(id)
    if (transfer && transfer.length > 0) {
      worker.postMessage(payload, transfer)
    } else {
      worker.postMessage(payload)
    }
  })
}

/**
 * Off-main-thread NIP-49 decryption via Web Worker (falls back to sync in Node/Vitest).
 */
export async function decryptNcryptsecAsync(
  ncryptsec: string,
  password: string,
): Promise<Uint8Array> {
  if (typeof Worker === 'undefined') {
    return decryptNcryptsec(ncryptsec, password)
  }
  return runNip49Worker<Uint8Array>((id) => ({
    payload: { id, op: 'decrypt', ncryptsec, password },
  }))
}

/**
 * Off-main-thread NIP-49 encryption via Web Worker (falls back to sync in Node/Vitest).
 */
export async function encryptNcryptsecAsync(
  privkey: Uint8Array,
  password: string,
  logN = 16,
  keySecurityByte: 0x00 | 0x01 | 0x02 = 0x02,
): Promise<string> {
  if (typeof Worker === 'undefined') {
    return encryptNcryptsec(privkey, password, logN, keySecurityByte)
  }
  const copy = new Uint8Array(privkey)
  return runNip49Worker<string>((id) => ({
    payload: { id, op: 'encrypt', privkey: copy, password, logN, keySecurityByte },
    transfer: [copy.buffer],
  }))
}
