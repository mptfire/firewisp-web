import { bytesToHex, hexToBytes } from 'nostr-tools/utils'

const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const BECH32_GENERATOR = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
const MAX_BOLT11_LENGTH = 4096
const DEFAULT_BOLT11_EXPIRY_SECONDS = 3600
const TIMESTAMP_WORDS = 7
const SIGNATURE_WORDS = 104
const CHECKSUM_WORDS = 6

export interface DecodedBolt11Invoice {
  network: 'bc'
  amountMsats: number | null
  amountSats: number | null
  timestamp: number
  expirySeconds: number
  expiresAt: number
  paymentHash: string | null
  descriptionHash: string | null
  description: string | null
  payeePubkey: string | null
}

function bech32Polymod(values: readonly number[]): number {
  let chk = 1
  for (const v of values) {
    const top = chk >>> 25
    chk = ((chk & 0x1ffffff) << 5) ^ v
    for (let i = 0; i < 5; i++) {
      if ((top >>> i) & 1) {
        chk ^= BECH32_GENERATOR[i]
      }
    }
  }
  return chk >>> 0
}

function bech32HrpExpand(hrp: string): number[] {
  const ret: number[] = []
  for (let i = 0; i < hrp.length; i++) {
    ret.push(hrp.charCodeAt(i) >>> 5)
  }
  ret.push(0)
  for (let i = 0; i < hrp.length; i++) {
    ret.push(hrp.charCodeAt(i) & 31)
  }
  return ret
}

function bech32VerifyChecksum(hrp: string, data: readonly number[]): boolean {
  return bech32Polymod([...bech32HrpExpand(hrp), ...data]) === 1
}

function bech32CreateChecksum(hrp: string, data: readonly number[]): number[] {
  const values = [...bech32HrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0]
  const mod = bech32Polymod(values) ^ 1
  const ret: number[] = []
  for (let p = 0; p < CHECKSUM_WORDS; p++) {
    ret.push((mod >>> (5 * (5 - p))) & 31)
  }
  return ret
}

function convertBits(data: readonly number[] | Uint8Array, fromBits: number, toBits: number, pad: boolean): number[] | null {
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
    if (bits > 0) {
      ret.push((acc << (toBits - bits)) & maxv)
    }
  } else if (bits >= fromBits || ((acc << (toBits - bits)) & maxv) !== 0) {
    return null
  }
  return ret
}

function parseMainnetHrpAmountMsats(hrp: string): { ok: true; amountMsats: number | null } | { ok: false } {
  if (!hrp.startsWith('lnbc')) return { ok: false }
  const amountPart = hrp.slice(4)
  if (!amountPart) return { ok: true, amountMsats: null }
  const m = amountPart.match(/^(\d+)([munp]?)$/)
  if (!m) return { ok: false }
  const rawNum = Number(m[1])
  if (!Number.isSafeInteger(rawNum) || rawNum <= 0) return { ok: false }
  const unit = m[2]
  let msats: number
  switch (unit) {
    case '':
      msats = rawNum * 100_000_000_000
      break
    case 'm':
      msats = rawNum * 100_000_000
      break
    case 'u':
      msats = rawNum * 100_000
      break
    case 'n':
      msats = rawNum * 100
      break
    case 'p':
      if (rawNum % 10 !== 0) return { ok: false }
      msats = rawNum / 10
      break
    default:
      return { ok: false }
  }
  if (!Number.isSafeInteger(msats) || msats <= 0) return { ok: false }
  return { ok: true, amountMsats: msats }
}

function wordsToUint(words: readonly number[]): number | null {
  let val = 0
  for (const w of words) {
    val = val * 32 + w
    if (!Number.isSafeInteger(val)) return null
  }
  return val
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

/**
 * Decodes and Bech32-verifies a mainnet BOLT-11 Lightning invoice (`lnbc...`).
 * Returns `null` for non-mainnet prefixes, bad checksums, truncated fields, or non-integer msats.
 */
export function decodeBolt11Invoice(raw: string): DecodedBolt11Invoice | null {
  const trimmed = raw.trim()
  if (!trimmed || trimmed.length > MAX_BOLT11_LENGTH) return null
  const lower = trimmed.toLowerCase()
  const upper = trimmed.toUpperCase()
  if (trimmed !== lower && trimmed !== upper) return null

  const sepIdx = lower.lastIndexOf('1')
  if (sepIdx < 4) return null
  const hrp = lower.slice(0, sepIdx)
  const dataStr = lower.slice(sepIdx + 1)

  const hrpParsed = parseMainnetHrpAmountMsats(hrp)
  if (!hrpParsed.ok) return null

  const rawWords: number[] = []
  for (let i = 0; i < dataStr.length; i++) {
    const idx = BECH32_CHARSET.indexOf(dataStr[i])
    if (idx === -1) return null
    rawWords.push(idx)
  }

  if (rawWords.length < CHECKSUM_WORDS + TIMESTAMP_WORDS + SIGNATURE_WORDS) return null
  if (!bech32VerifyChecksum(hrp, rawWords)) return null

  const payloadWords = rawWords.slice(0, rawWords.length - CHECKSUM_WORDS)
  if (payloadWords.length < TIMESTAMP_WORDS + SIGNATURE_WORDS) return null

  const timestamp = wordsToUint(payloadWords.slice(0, TIMESTAMP_WORDS))
  if (timestamp === null) return null

  const taggedEnd = payloadWords.length - SIGNATURE_WORDS
  let pos = TIMESTAMP_WORDS
  let expirySeconds = DEFAULT_BOLT11_EXPIRY_SECONDS
  let hasExpiry = false
  let paymentHash: string | null = null
  let descriptionHash: string | null = null
  let description: string | null = null
  let payeePubkey: string | null = null

  while (pos < taggedEnd) {
    if (pos + 3 > taggedEnd) return null
    const tagType = payloadWords[pos]
    const dataLen = (payloadWords[pos + 1] << 5) | payloadWords[pos + 2]
    pos += 3
    if (pos + dataLen > taggedEnd) return null
    const fieldWords = payloadWords.slice(pos, pos + dataLen)
    pos += dataLen

    if (tagType === 1 && dataLen === 52 && paymentHash === null) {
      const bytes = convertBits(fieldWords, 5, 8, false)
      if (!bytes || bytes.length !== 32) return null
      paymentHash = bytesToHex(new Uint8Array(bytes))
    } else if (tagType === 23 && dataLen === 52 && descriptionHash === null) {
      const bytes = convertBits(fieldWords, 5, 8, false)
      if (!bytes || bytes.length !== 32) return null
      descriptionHash = bytesToHex(new Uint8Array(bytes))
    } else if (tagType === 6 && !hasExpiry && dataLen > 0) {
      const exp = wordsToUint(fieldWords)
      if (exp === null) return null
      expirySeconds = exp
      hasExpiry = true
    } else if (tagType === 13 && description === null) {
      const bytes = convertBits(fieldWords, 5, 8, false)
      if (!bytes) return null
      description = new TextDecoder().decode(new Uint8Array(bytes))
    } else if (tagType === 19 && dataLen === 53 && payeePubkey === null) {
      const bytes = convertBits(fieldWords, 5, 8, false)
      if (!bytes || bytes.length !== 33) return null
      payeePubkey = bytesToHex(new Uint8Array(bytes))
    }
  }

  const amountMsats = hrpParsed.amountMsats
  const amountSats = amountMsats !== null ? Math.floor(amountMsats / 1000) : null

  return {
    network: 'bc',
    amountMsats,
    amountSats,
    timestamp,
    expirySeconds,
    expiresAt: timestamp + expirySeconds,
    paymentHash,
    descriptionHash,
    description,
    payeePubkey,
  }
}

export interface EncodeBolt11TestOptions {
  amountMsats?: number
  timestamp?: number
  expirySeconds?: number
  paymentHash?: string
  descriptionHash?: string
  description?: string
  hrpPrefix?: string
}

function formatHrpAmountForTests(amountMsats: number): string {
  if (amountMsats % 100_000_000 === 0) return `${amountMsats / 100_000_000}m`
  if (amountMsats % 100_000 === 0) return `${amountMsats / 100_000}u`
  if (amountMsats % 100 === 0) return `${amountMsats / 100}n`
  return `${amountMsats * 10}p`
}

function pushTaggedField(out: number[], tagType: number, words: readonly number[]): void {
  const len = words.length
  out.push(tagType, (len >>> 5) & 31, len & 31, ...words)
}

/**
 * Encodes a synthetic checksum-valid BOLT-11 invoice for unit tests.
 */
export function encodeBolt11ForTests(opts: EncodeBolt11TestOptions = {}): string {
  const prefix = opts.hrpPrefix ?? 'lnbc'
  const amountSuffix =
    typeof opts.amountMsats === 'number' && opts.amountMsats > 0
      ? formatHrpAmountForTests(opts.amountMsats)
      : ''
  const hrp = `${prefix}${amountSuffix}`
  const timestamp = opts.timestamp ?? Math.floor(Date.now() / 1000)
  const payloadWords: number[] = [...uintToWords(timestamp, TIMESTAMP_WORDS).slice(-TIMESTAMP_WORDS)]

  if (opts.paymentHash) {
    const words = convertBits(hexToBytes(opts.paymentHash), 8, 5, true)
    if (!words) throw new Error('Invalid paymentHash')
    pushTaggedField(payloadWords, 1, words)
  }
  if (opts.descriptionHash) {
    const words = convertBits(hexToBytes(opts.descriptionHash), 8, 5, true)
    if (!words) throw new Error('Invalid descriptionHash')
    pushTaggedField(payloadWords, 23, words)
  }
  if (typeof opts.expirySeconds === 'number') {
    pushTaggedField(payloadWords, 6, uintToWords(opts.expirySeconds, 1))
  }
  if (opts.description !== undefined) {
    const bytes = new TextEncoder().encode(opts.description)
    const words = convertBits(bytes, 8, 5, true)
    if (!words) throw new Error('Invalid description')
    pushTaggedField(payloadWords, 13, words)
  }

  for (let i = 0; i < SIGNATURE_WORDS; i++) {
    payloadWords.push(0)
  }

  const checksum = bech32CreateChecksum(hrp, payloadWords)
  const chars = [...payloadWords, ...checksum].map((w) => BECH32_CHARSET[w]).join('')
  return `${hrp}1${chars}`
}
