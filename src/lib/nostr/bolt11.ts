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
  let paymentHash: string | null = null
  let descriptionHash: string | null = null
  let description: string | null = null
  let payeePubkey: string | null = null
  // BOLT-11 known tags decoded here: 1=p, 6=x(expiry), 13=d, 19=n, 23=h. All are singleton fields:
  // a duplicate occurrence is a protocol violation and must fail closed (audit run-2 lb4.duplicate-tags-first-wins).
  // A known tag with a malformed length must also fail closed instead of being silently dropped
  // (audit run-2 lb4.tag23-wronglen-silent-skip: tag 23 with dataLen !== 52 used to leave descriptionHash null).
  const seenSingletonTags = new Set<number>()
  while (pos < taggedEnd) {
    if (pos + 3 > taggedEnd) return null
    const tagType = payloadWords[pos]
    const dataLen = (payloadWords[pos + 1] << 5) | payloadWords[pos + 2]
    pos += 3
    if (pos + dataLen > taggedEnd) return null
    const fieldWords = payloadWords.slice(pos, pos + dataLen)
    pos += dataLen

    if (tagType === 1 || tagType === 6 || tagType === 13 || tagType === 19 || tagType === 23) {
      if (seenSingletonTags.has(tagType)) return null
      seenSingletonTags.add(tagType)
    }

    if (tagType === 1) {
      if (dataLen !== 52) return null
      const bytes = convertBits(fieldWords, 5, 8, false)
      if (!bytes || bytes.length !== 32) return null
      paymentHash = bytesToHex(new Uint8Array(bytes))
    } else if (tagType === 23) {
      if (dataLen !== 52) return null
      const bytes = convertBits(fieldWords, 5, 8, false)
      if (!bytes || bytes.length !== 32) return null
      descriptionHash = bytesToHex(new Uint8Array(bytes))
    } else if (tagType === 6) {
      if (dataLen === 0) return null
      const exp = wordsToUint(fieldWords)
      if (exp === null) return null
      expirySeconds = exp
    } else if (tagType === 13) {
      const bytes = convertBits(fieldWords, 5, 8, false)
      if (!bytes) return null
      description = new TextDecoder().decode(new Uint8Array(bytes))
    } else if (tagType === 19) {
      if (dataLen !== 53) return null
      const bytes = convertBits(fieldWords, 5, 8, false)
      if (!bytes || bytes.length !== 33) return null
      payeePubkey = bytesToHex(new Uint8Array(bytes))
    }
  }

  // Trailing 65-byte BOLT-11 signature: 64-byte compact recoverable ECDSA (secp256k1) + 1-byte
  // recovery id. This client performs NO cryptographic signature verification (the paying wallet
  // verifies before paying, and there is no direct secp256k1 dependency here): invoice authenticity
  // rests on the HTTPS provider pre-pay and on the wallet at pay time. Structurally impossible
  // signatures are rejected fail-closed: all-zero 64-byte signature, or recovery id outside 0..3.
  const sigWords = payloadWords.slice(taggedEnd)
  const sigBytes = convertBits(sigWords, 5, 8, false)
  if (!sigBytes || sigBytes.length !== 65) return null
  let sigNonZero = false
  for (let i = 0; i < 64; i++) {
    if (sigBytes[i] !== 0) {
      sigNonZero = true
      break
    }
  }
  if (!sigNonZero) return null
  if (sigBytes[64] > 3) return null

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
