import { hexToBytes, parseSWCUri, pubkeyHex } from './swc-core'

export const MAX_SWC_PAIRING_URI_LENGTH = 2048

export interface ParsedSwcPairingPush {
  uri: string
  clientPubkey: string
  walletPubkey: string
  relays: string[]
}

/**
 * Validates a Scrapper Wallet "Pair with FireWisp" push before the UI confirms it.
 * Strict NIP-47/SWC URI parse (64-hex wallet pubkey + secret, allowed wss relay), length cap,
 * and no control characters. Returns the derived client pubkey for the anti-phishing fingerprint.
 */
export function parseSwcPairingPush(raw: unknown): ParsedSwcPairingPush | null {
  if (typeof raw !== 'string') return null
  const uri = raw.trim()
  if (uri.length === 0 || uri.length > MAX_SWC_PAIRING_URI_LENGTH) return null
  if (/[\u0000-\u001f\u007f]/.test(uri)) return null
  let parsed: ReturnType<typeof parseSWCUri>
  try {
    parsed = parseSWCUri(uri)
  } catch {
    return null
  }
  return {
    uri,
    clientPubkey: pubkeyHex(hexToBytes(parsed.secretHex)),
    walletPubkey: parsed.walletPubkey,
    relays: parsed.relays,
  }
}
