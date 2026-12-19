import { decodeBolt11Invoice } from './bolt11'

export type ExternalZapWalletId =
  | 'default'
  | 'zeus'
  | 'phoenix'
  | 'breez'
  | 'bluewallet'
  | 'wos'
  | 'blink'
  | 'strike'

export type PreferredZapMethod = 'auto' | 'nwc' | 'webln' | 'external' | 'qr'

export interface ExternalZapWalletDef {
  id: ExternalZapWalletId
  name: string
  description: string
  uriPrefix: string
}

export const EXTERNAL_ZAP_WALLETS: readonly ExternalZapWalletDef[] = [
  {
    id: 'default',
    name: 'System Default (lightning:)',
    description: 'Opens your OS or browser default Lightning wallet handler.',
    uriPrefix: 'lightning:',
  },
  {
    id: 'zeus',
    name: 'Zeus',
    description: 'Launches Zeus mobile/desktop wallet directly via zeusln:lightning:.',
    uriPrefix: 'zeusln:lightning:',
  },
  {
    id: 'phoenix',
    name: 'Phoenix',
    description: 'Launches ACINQ Phoenix wallet directly via phoenix:lightning:.',
    uriPrefix: 'phoenix:lightning:',
  },
  {
    id: 'breez',
    name: 'Breez',
    description: 'Launches Breez mobile wallet directly via breez:lightning:.',
    uriPrefix: 'breez:lightning:',
  },
  {
    id: 'bluewallet',
    name: 'BlueWallet',
    description: 'Launches BlueWallet directly via bluewallet:lightning:.',
    uriPrefix: 'bluewallet:lightning:',
  },
  {
    id: 'wos',
    name: 'Wallet of Satoshi',
    description: 'Launches Wallet of Satoshi via walletofsatoshi:lightning:.',
    uriPrefix: 'walletofsatoshi:lightning:',
  },
  {
    id: 'blink',
    name: 'Blink',
    description: 'Launches Blink wallet via blink:lightning:.',
    uriPrefix: 'blink:lightning:',
  },
  {
    id: 'strike',
    name: 'Strike',
    description: 'Launches Strike wallet via strike:lightning:.',
    uriPrefix: 'strike:lightning:',
  },
] as const

const WALLET_BY_ID = new Map<ExternalZapWalletId, ExternalZapWalletDef>(
  EXTERNAL_ZAP_WALLETS.map((w) => [w.id, w]),
)

const VALID_PREFERRED_ZAP_METHODS: ReadonlySet<PreferredZapMethod> = new Set([
  'auto',
  'nwc',
  'webln',
  'external',
  'qr',
])


export function isValidExternalZapWalletId(raw: unknown): raw is ExternalZapWalletId {
  return typeof raw === 'string' && WALLET_BY_ID.has(raw as ExternalZapWalletId)
}

export function isValidPreferredZapMethod(raw: unknown): raw is PreferredZapMethod {
  return (
    typeof raw === 'string' && VALID_PREFERRED_ZAP_METHODS.has(raw as PreferredZapMethod)
  )
}

export function getExternalWalletDef(walletId: ExternalZapWalletId): ExternalZapWalletDef {
  return WALLET_BY_ID.get(walletId) ?? EXTERNAL_ZAP_WALLETS[0]
}

/**
 * Builds a deep-link URI for a validated mainnet BOLT-11 invoice using an allowlisted wallet scheme.
 * Returns null if the invoice or wallet ID fails strict format checks.
 */
export function buildExternalWalletUri(
  walletId: ExternalZapWalletId,
  invoice: string,
): string | null {
  const def = WALLET_BY_ID.get(walletId)
  if (!def) return null
  const clean = (invoice || '').trim().replace(/^lightning:/i, '')
  // Audit run-2 batch F (lb10.external-invoice-regex-not-decoder): validate with the real BOLT-11
  // decoder (bech32 checksum, mainnet prefix, amount, expiry) instead of a loose lnbc regex.
  if (!clean || !decodeBolt11Invoice(clean)) return null
  return `${def.uriPrefix}${clean}`
}

/**
 * Triggers a custom Lightning URI via a temporary anchor click so custom schemes do not open blank tabs.
 */
export function openExternalWalletUri(uri: string): boolean {
  if (typeof document === 'undefined' || !uri) return false
  const allowedPrefixes = EXTERNAL_ZAP_WALLETS.map((w) => w.uriPrefix)
  if (!allowedPrefixes.some((prefix) => uri.startsWith(prefix))) return false
  const a = document.createElement('a')
  a.href = uri
  a.rel = 'noopener noreferrer'
  a.style.display = 'none'
  document.body.appendChild(a)
  try {
    a.click()
    return true
  } finally {
    a.remove()
  }
}
