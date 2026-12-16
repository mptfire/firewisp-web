// Vendored client-side subset of @scruple/swc-core (Steve/scrapper-wallet main @ a97d466, MIT).
// Keep in sync with packages/swc-core/src — see scrapper-wallet Phase 3 handover.
/**
 * Denomination — the single source of truth for XSL <-> grains conversion and the
 * Scruple node dust floor.
 *
 * Sources (verified 2026-12-15):
 *  - 1 XSL = 100,000,000 grains (swc-spec §0; electuary-xsl).
 *  - DUST_FLOOR = 5,000 grains — electuary-xsl crates/electuary-xsl/src/params.rs:13
 *    ("an output below {DUST_FLOOR} grains is dust", check.rs:117-118); mirrors
 *    Garner Wallet Denomination.kt SMALLEST_PAYMENT = 5_000.
 *  - u64 maximum — electuary-xsl amounts are u64.
 */
import { GRAINS_PER_XSL, SWCRpcError } from "./types";

export { GRAINS_PER_XSL };

/** Smallest amount a Scruple node will relay (electuary-xsl DUST_FLOOR). */
export const DUST_FLOOR_GRAINS = 5_000n;

/** Largest representable amount (u64). */
export const MAX_GRAINS = 18_446_744_073_709_551_615n;

/** Canonical base-10 string for a grains amount. Throws on negative input. */
export function formatGrains(grains: bigint): string {
  if (grains < 0n) throw new RangeError("grains must be non-negative");
  return grains.toString(10);
}

/**
 * Strict parse of a base-10 unsigned integer grains string.
 * Rejects signs, whitespace, fractions, separators, hex and empty strings.
 */
export function parseGrainsStrict(value: string): bigint {
  if (typeof value !== "string" || !/^[0-9]+$/.test(value)) {
    throw new RangeError("grains must be an unsigned base-10 integer string");
  }
  return BigInt(value);
}

/**
 * Format grains as an exact XSL decimal string (no grouping, max 8 decimals,
 * trailing zeros trimmed): 100000000n -> "1", 150000000n -> "1.5",
 * 1n -> "0.00000001", 0n -> "0".
 */
export function formatXsl(grains: bigint): string {
  if (grains < 0n) throw new RangeError("grains must be non-negative");
  const whole = grains / GRAINS_PER_XSL;
  const frac = grains % GRAINS_PER_XSL;
  if (frac === 0n) return whole.toString(10);
  const fracDigits = frac.toString(10).padStart(8, "0").replace(/0+$/, "");
  return `${whole.toString(10)}.${fracDigits}`;
}

/**
 * Parse an exact XSL decimal string to grains. Accepts "1", "1.5", ".5", "5."
 * with at most 8 decimal places; rejects thousands separators, spaces, signs,
 * scientific notation and more than 8 decimals.
 */
export function parseXsl(text: string): bigint {
  if (typeof text !== "string" || !/^(?:\d+(?:\.\d{0,8})?|\.\d{1,8})$/.test(text)) {
    throw new RangeError("invalid XSL amount");
  }
  const [whole = "0", frac = ""] = text.split(".");
  const fracPadded = frac.padEnd(8, "0");
  return BigInt(whole || "0") * GRAINS_PER_XSL + BigInt(fracPadded || "0");
}

/** True when an output of this size is dust (below the node relay floor). */
export function isDustAmount(grains: bigint): boolean {
  return grains < DUST_FLOOR_GRAINS;
}

/**
 * Assert an amount is payable: positive, at or above the dust floor and within u64.
 * Throws SWCRpcError with code DUST_AMOUNT for zero/negative/dust amounts.
 */
export function assertPayableAmount(grains: bigint): void {
  if (grains <= 0n || grains < DUST_FLOOR_GRAINS) {
    throw new SWCRpcError(
      "DUST_AMOUNT",
      `amount below Scruple L1 dust threshold (${DUST_FLOOR_GRAINS} grains)`,
    );
  }
  if (grains > MAX_GRAINS) {
    throw new SWCRpcError("INTERNAL", "amount exceeds the maximum representable grains (u64)");
  }
}
