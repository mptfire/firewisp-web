/**
 * Test-only BOLT-11 invoice encoder (moved out of the production module
 * `src/lib/nostr/bolt11.ts` — audit run-2 batch B `lightning.lb4.signature-never-verified`).
 *
 * Produces checksum-valid `lnbc…` invoices for unit tests. The 65-byte signature field is
 * synthetic (64 non-zero bytes + recovery id 0) — it is NOT a cryptographically valid signature;
 * Fire Wisp delegates full BOLT-11 signature verification to the paying wallet and only rejects
 * structurally impossible signatures (all-zero sig, recovery id > 3).
 */
import { hexToBytes } from 'nostr-tools/utils'

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const BECH32_GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
const TIMESTAMP_WORDS = 7
const CHECKSUM_WORDS = 6

function bech32Polymod(values: readonly number[]): number {
  let chk = 1
  for (const v of values) {
    const top = chk >>> 25
    chk = ((chk & 0x1ffffff) << 5) ^ v
    for (let i = 0; i < 5; i++) {
      if ((top >>> i) & 1) chk ^= BECH32_GENERATOR[i]
    }
  }
  return chk >>> 0
}

function bech32HrpExpand(hrp: string): number[] {
  const ret: number[] = []
  for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) >>> 5)
  ret.push(0)
  for (let i = 0; i < hrp.length; i++) ret.push(hrp.charCodeAt(i) & 31)
  return ret
}

function bech32CreateChecksum(hrp: string, data: readonly number[]): number[] {
  const values = [...bech32HrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]
  const mod = bech32Polymod(values) ^ 1
  const ret: number[] = []
  for (let p = 0; p < CHECKSUM_WORDS; p++) ret.push((mod >>> (5 * (5 - p))) & 31)
  return ret
}

export function testConvertBits(
  data: readonly number[] | Uint8Array,
  fromBits: number,
  toBits: number,
  pad: boolean,
): number[] | null {
  let acc = 0
  let bits = 0
  const ret: number[] = []
  const maxv = (1 << toBits) - 1
  for (let i = 0; i < data.length; i++) {
    const value = data[i]
    if (value < 0 || value >> fromBits !== 0) return null
    acc = (acc << fromBits) | value
    bits += fromBits
    while (bits >= toBits) {
      bits -= toBits
      ret.push((acc >>> bits) & maxv)
    }
  }
  if (pad) {
    if (bits > 0) ret.push((acc << (toBits - bits)) & maxv)
  } else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv) !== 0) {
    return null
  }
  return ret
}

function uintToWords(value: number, minWords = 1): number[] {
  const out: number[] = []
  let v = value
  while (v > 0 || out.length < minWords) {
    out.unshift(v & 31)
    v = Math.floor(v / 32)
  }
  return out
}

function pushTaggedField(out: number[], tagType: number, words: readonly number[]): void {
  const len = words.length
  out.push(tagType, (len >>> 5) & 31, len & 31, ...words)
}

function formatHrpAmountForTests(amountMsats: number): string {
  if (amountMsats % 100_000_000 === 0) return `${amountMsats / 100_000_000}m`
  if (amountMsats % 100_000 === 0) return `${amountMsats / 100_000}u`
  if (amountMsats % 100 === 0) return `${amountMsats / 100}n`
  return `${amountMsats * 10}p`
}

export interface TaggedFieldInput {
  type: number
  words: number[]
}

/** Synthetic 65-byte signature: 64 non-zero bytes + recovery id (default 0). */
function signatureWords(bytes?: number[]): number[] {
  let sig: number[]
  if (bytes) {
    sig = bytes.slice()
  } else {
    sig = new Array(64).fill(0x11)
    sig.push(0)
  }
  while (sig.length < 65) sig.push(0)
  sig = sig.slice(0, 65)
  const words = testConvertBits(sig, 8, 5, true)
  if (!words) throw new Error('Invalid signature bytes')
  return words
}

export function encodeBolt11WithFields(opts: {
  hrpPrefix?: string
  amountMsats?: number
  timestamp?: number
  taggedFields: TaggedFieldInput[]
  signatureBytes?: number[]
}): string {
  const prefix = opts.hrpPrefix ?? 'lnbc'
  const amountSuffix =
    typeof opts.amountMsats === 'number' && opts.amountMsats > 0
      ? formatHrpAmountForTests(opts.amountMsats)
      : ''
  const hrp = `${prefix}${amountSuffix}`
  const timestamp = opts.timestamp ?? Math.floor(Date.now() / 1000)
  const payloadWords: number[] = [...uintToWords(timestamp, TIMESTAMP_WORDS).slice(-TIMESTAMP_WORDS)]
  for (const field of opts.taggedFields) {
    pushTaggedField(payloadWords, field.type, field.words)
  }
  payloadWords.push(...signatureWords(opts.signatureBytes))
  const checksum = bech32CreateChecksum(hrp, payloadWords)
  const chars = [...payloadWords, ...checksum].map((w) => BECH32_CHARSET[w]).join('')
  return `${hrp}1${chars}`
}

export interface EncodeBolt11TestOptions {
  amountMsats?: number
  timestamp?: number
  expirySeconds?: number
  paymentHash?: string
  descriptionHash?: string
  description?: string
  payeePubkey?: string
  hrpPrefix?: string
  /** Raw 65-byte signature override (e.g. all-zero / bad recovery id) for negative tests. */
  signatureBytes?: number[]
  /** Extra low-level tagged fields appended verbatim (malformed / duplicate tag tests). */
  extraTaggedFields?: TaggedFieldInput[]
}

export function encodeBolt11ForTests(opts: EncodeBolt11TestOptions = {}): string {
  const fields: TaggedFieldInput[] = []
  if (opts.paymentHash) {
    const words = testConvertBits(hexToBytes(opts.paymentHash), 8, 5, true)
    if (!words) throw new Error('Invalid paymentHash')
    fields.push({ type: 1, words })
  }
  if (opts.descriptionHash) {
    const words = testConvertBits(hexToBytes(opts.descriptionHash), 8, 5, true)
    if (!words) throw new Error('Invalid descriptionHash')
    fields.push({ type: 23, words })
  }
  if (typeof opts.expirySeconds === 'number') {
    fields.push({ type: 6, words: uintToWords(opts.expirySeconds, 1) })
  }
  if (opts.description !== undefined) {
    const bytes = new TextEncoder().encode(opts.description)
    const words = testConvertBits(bytes, 8, 5, true)
    if (!words) throw new Error('Invalid description')
    fields.push({ type: 13, words })
  }
  if (opts.payeePubkey) {
    const words = testConvertBits(hexToBytes(opts.payeePubkey), 8, 5, true)
    if (!words) throw new Error('Invalid payeePubkey')
    fields.push({ type: 19, words })
  }
  if (opts.extraTaggedFields) fields.push(...opts.extraTaggedFields)
  return encodeBolt11WithFields({
    hrpPrefix: opts.hrpPrefix,
    amountMsats: opts.amountMsats,
    timestamp: opts.timestamp,
    taggedFields: fields,
    signatureBytes: opts.signatureBytes,
  })
}
