// Vendored client-side subset of @scruple/swc-core (Steve/scrapper-wallet main @ a97d466, MIT).
// Keep in sync with packages/swc-core/src — see scrapper-wallet Phase 3 handover.
/**
 * SWC protocol types — swc-spec v0.1.0 (SPEC-SWC-SCRAPS.md @ eca06e9).
 *
 * All monetary amounts are base-10 unsigned integer strings in grains
 * (1 XSL = 100,000,000 grains). Never use IEEE-754 numbers for amounts.
 */

export const KIND_NIP_A3_PAYTO = 10133;
export const KIND_SWC_INFO = 13194;
export const KIND_SWC_REQUEST = 23194;
export const KIND_SWC_RESPONSE = 23195;
/** Provisional L1 Scrap Receipt kind (cleared in Phase 1 scan; distinct from L2 eCash kind:9322). */
export const KIND_SCRAP_RECEIPT_L1 = 9323;

export const GRAINS_PER_XSL = 100_000_000n;

export const SWC_ENCRYPTION = "nip44_v2" as const;

/** Unordered set of methods this core implements (spec §2.4). */
export const SWC_METHODS = [
  "get_info",
  "get_balance",
  "get_budget",
  "pay_scruple",
  "lookup_payment",
  "make_scruple_address",
] as const;

export type SWCMethod = (typeof SWC_METHODS)[number];

/**
 * Unordered set of extension identifiers advertised in the kind:13194 info event
 * and get_info result. `08`, `09`, `13` reference the numbered optional extension
 * specifications in the nostr-wallet-connect/nwc repository (NWC-08, NWC-09,
 * NWC-13) — they are NOT NIP numbers.
 */
export const SWC_EXTENSIONS = ["scruple_l1", "08", "09", "13"] as const;

/** NIP-47 core error codes (§2.5 Origin = NIP-47). */
export const NIP47_CORE_ERROR_CODES = [
  "RATE_LIMITED",
  "NOT_IMPLEMENTED",
  "INSUFFICIENT_BALANCE",
  "QUOTA_EXCEEDED",
  "RESTRICTED",
  "UNAUTHORIZED",
  "UNSUPPORTED_ENCRYPTION",
  "INTERNAL",
  "OTHER",
] as const;

/** SWC-defined error codes (§2.5 Origin = SWC). */
export const SWC_DEFINED_ERROR_CODES = [
  "USER_REJECTED",
  "INVALID_ADDRESS",
  "DUST_AMOUNT",
  "FEE_EXCEEDED",
  "UTXO_LOCKED",
  "WALLET_LOCKED",
] as const;

export type Nip47CoreErrorCode = (typeof NIP47_CORE_ERROR_CODES)[number];
export type SwcDefinedErrorCode = (typeof SWC_DEFINED_ERROR_CODES)[number];
export type SWCErrorCode = Nip47CoreErrorCode | SwcDefinedErrorCode;

export const ALL_SWC_ERROR_CODES: readonly SWCErrorCode[] = [
  ...NIP47_CORE_ERROR_CODES,
  ...SWC_DEFINED_ERROR_CODES,
];

export interface SWCError {
  code: SWCErrorCode;
  message: string;
}

export interface SWCRequestEnvelope<P = Record<string, unknown>> {
  method: SWCMethod;
  params: P;
}

export interface SWCResponseEnvelope<R = unknown> {
  result_type: SWCMethod | string;
  error: SWCError | null;
  result: R | null;
}

export interface GetInfoResult {
  alias: string;
  network: "mainnet" | "testnet" | "devnet";
  unit: "grains";
  grains_per_xsl: string;
  block_height: number;
  methods: SWCMethod[];
  extensions: string[];
  sync_backend: "electuary" | "electrum" | "node";
}

export interface GetBalanceResult {
  spendable_grains: string;
  unconfirmed_grains: string;
  immature_grains: string;
}

export type RenewalPeriod = "daily" | "weekly" | "monthly" | "yearly" | "never";

export interface GetBudgetResult {
  unit?: "grains";
  used_budget?: string;
  total_budget?: string;
  max_single_payment?: string;
  renews_at?: number;
  renewal_period?: RenewalPeriod;
}

export interface PayScrupleParams {
  idempotency_key: string;
  address: string;
  amount_grains: string;
  max_fee_grains?: string;
  note_id?: string;
  recipient_pubkey?: string;
  memo?: string;
}

export interface PayScrupleResult {
  idempotency_key: string;
  /** Spec §2.4: "mempool" when accepted into the backend mempool, "unsure" when submission outcome unknown. */
  status: "mempool" | "unsure";
  txid?: string;
  vout?: number;
  amount_grains: string;
  fee_grains?: string;
}

export interface LookupPaymentParams {
  idempotency_key?: string;
  txid?: string;
}

export type PaymentLookupStatus =
  | "pending_approval"
  | "unsure"
  | "mempool"
  | "confirmed"
  | "failed";

export interface LookupPaymentResult {
  idempotency_key?: string;
  status: PaymentLookupStatus;
  txid?: string;
  vout?: number;
  amount_grains?: string;
  fee_grains?: string;
  block_height?: number;
  confirmations?: number;
}

export interface MakeAddressParams {
  label?: string;
}

export interface MakeAddressResult {
  address: string;
}

export class SWCRpcError extends Error {
  constructor(
    public readonly code: SWCErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "SWCRpcError";
  }
}

/** Parse a base-10 unsigned integer grains string. Throws SWCRpcError(INTERNAL) on bad input. */
export function parseGrains(value: string): bigint {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) {
    throw new SWCRpcError("INTERNAL", "grains must be an unsigned base-10 integer string");
  }
  return BigInt(value);
}

export function isSWCErrorCode(code: unknown): code is SWCErrorCode {
  return typeof code === "string" && (ALL_SWC_ERROR_CODES as readonly string[]).includes(code);
}
