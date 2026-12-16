// Vendored client-side subset of @scruple/swc-core (Steve/scrapper-wallet main @ a97d466, MIT).
// Keep in sync with packages/swc-core/src — see scrapper-wallet Phase 3 handover.
/**
 * Scruple address codec — TypeScript mirror of electuary-xsl `address.rs`
 * (https://github.com/Letdown2491/electuary, crates/electuary-xsl/src/address.rs
 * @ 4a5ae4d).
 *
 * Address forms:
 *  - Bech32m: `xsl1...` (mainnet), `txsl1...` (testnet), `dxsl1...` (devnet)
 *    payload = version (1 = single-sig, 2 = multisig) + 32-byte address hash.
 *  - Legacy hex: `xsl<version>:<64 hex>` (names no network; accepted for any
 *    network, matching the Rust parser).
 */

export type ScrupleNetwork = "mainnet" | "testnet" | "devnet";

export interface ScrupleAddress {
  /** Network named by a Bech32m address; null for the legacy hex form. */
  network: ScrupleNetwork | null;
  /** 1 = single-sig, 2 = multisig. */
  version: 1 | 2;
  /** 32-byte address hash. */
  hash: Uint8Array;
}

const HRP: Record<ScrupleNetwork, string> = {
  mainnet: "xsl",
  testnet: "txsl",
  devnet: "dxsl",
};
const NETWORK_BY_HRP: Record<string, ScrupleNetwork> = {
  xsl: "mainnet",
  txsl: "testnet",
  dxsl: "devnet",
};

const BECH32M_CONST = 0x2bc830a3;
const CHARSET = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";
const GEN = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];

function polymod(values: readonly number[]): number {
  let chk = 1;
  for (const v of values) {
    const top = chk >>> 25;
    chk = ((((chk & 0x01ffffff) << 5) ^ v) >>> 0) >>> 0;
    for (let i = 0; i < GEN.length; i++) {
      if ((top >>> i) & 1) chk = ((chk ^ GEN[i]!) >>> 0) >>> 0;
    }
  }
  return chk >>> 0;
}

function hrpExpand(hrp: string): number[] {
  const out: number[] = [];
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) >> 5);
  out.push(0);
  for (let i = 0; i < hrp.length; i++) out.push(hrp.charCodeAt(i) & 31);
  return out;
}

function convertBits(
  data: readonly number[],
  from: number,
  to: number,
  pad: boolean,
): number[] | null {
  let acc = 0;
  let bits = 0;
  const maxv = (1 << to) - 1;
  const out: number[] = [];
  for (const value of data) {
    const v = value;
    if (v >> from !== 0) return null;
    acc = ((acc << from) | v) >>> 0;
    bits += from;
    while (bits >= to) {
      bits -= to;
      out.push((acc >>> bits) & maxv);
    }
  }
  if (pad) {
    if (bits > 0) out.push((acc << (to - bits)) & maxv);
  } else if (bits >= from || ((acc << (to - bits)) & maxv) !== 0) {
    return null;
  }
  return out;
}

/** Encode a 32-byte address hash in Bech32m for the given network. */
export function encodeScrupleAddress(
  network: ScrupleNetwork,
  version: 1 | 2,
  hash: Uint8Array,
): string {
  if (hash.length !== 32) throw new RangeError("address hash must be 32 bytes");
  const hrp = HRP[network];
  const hashBits = convertBits(Array.from(hash), 8, 5, true);
  if (!hashBits) throw new RangeError("failed to convert address hash bits");
  const data = [version & 31, ...hashBits];
  const values = [...hrpExpand(hrp), ...data, 0, 0, 0, 0, 0, 0];
  const pm = (polymod(values) ^ BECH32M_CONST) >>> 0;
  for (let i = 0; i < 6; i++) data.push((pm >>> (5 * (5 - i))) & 31);
  let out = `${hrp}1`;
  for (const d of data) out += CHARSET[d]!;
  return out;
}

function parseBech32m(s: string): ScrupleAddress | null {
  let hasLower = false;
  let hasUpper = false;
  for (let i = 0; i < s.length; i++) {
    const b = s.charCodeAt(i);
    if (b >= 0x61 && b <= 0x7a) hasLower = true;
    if (b >= 0x41 && b <= 0x5a) hasUpper = true;
    if (b < 33 || b > 126) return null;
  }
  if (hasLower && hasUpper) return null;

  const lower = s.toLowerCase();
  const sep = lower.lastIndexOf("1");
  if (sep < 0) return null;
  const hrp = lower.slice(0, sep);
  const dataStr = lower.slice(sep + 1);
  const network = NETWORK_BY_HRP[hrp];
  if (!network) return null;
  if (dataStr.length < 7) return null;

  const values: number[] = [];
  for (let i = 0; i < dataStr.length; i++) {
    const idx = CHARSET.indexOf(dataStr[i]!);
    if (idx < 0) return null;
    values.push(idx);
  }
  const check = [...hrpExpand(hrp), ...values];
  if (polymod(check) !== BECH32M_CONST) return null;

  const payload = values.slice(0, values.length - 6);
  const version = payload[0];
  if (version !== 1 && version !== 2) return null;
  const hashBytes = convertBits(payload.slice(1), 5, 8, false);
  if (!hashBytes || hashBytes.length !== 32) return null;
  return { network, version, hash: Uint8Array.from(hashBytes) };
}

function parseLegacy(s: string): ScrupleAddress | null {
  const idx = s.indexOf(":");
  if (idx < 0) return null;
  const prefix = s.slice(0, idx);
  const hexPart = s.slice(idx + 1);
  if (!prefix.startsWith("xsl")) return null;
  const verStr = prefix.slice(3);
  if (!/^[0-9]$/.test(verStr)) return null;
  const version = Number(verStr);
  if (version !== 1 && version !== 2) return null;
  if (!/^[0-9a-fA-F]{64}$/.test(hexPart)) return null;
  const hash = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    hash[i] = parseInt(hexPart.slice(i * 2, i * 2 + 2), 16);
  }
  return { network: null, version: version as 1 | 2, hash };
}

/**
 * Parse a Scruple address. Returns null when malformed. When `expected` is
 * provided, a Bech32m address naming a different network is rejected; the
 * legacy hex form names no network and is accepted for any `expected`.
 */
export function parseScrupleAddress(
  input: string,
  expected?: ScrupleNetwork,
): ScrupleAddress | null {
  if (typeof input !== "string") return null;
  const s = input.trim();
  if (s.length === 0 || s.length > 256) return null;
  const parsed = s.includes(":") ? parseLegacy(s) : parseBech32m(s);
  if (!parsed) return null;
  if (parsed.network !== null && expected !== undefined && parsed.network !== expected) {
    return null;
  }
  return parsed;
}

export function isValidScrupleAddress(input: string, expected?: ScrupleNetwork): boolean {
  return parseScrupleAddress(input, expected) !== null;
}

/** Hex-encode a 32-byte address hash (utility for vectors/tests). */
export function addressHashHex(addr: ScrupleAddress): string {
  let out = "";
  for (let i = 0; i < addr.hash.length; i++) out += addr.hash[i]!.toString(16).padStart(2, "0");
  return out;
}

/** Build a valid 32-byte hash from a repeating hex byte (utility for vectors/tests). */
export function makeAddressHash(byteHex: string): Uint8Array {
  if (!/^[0-9a-fA-F]{2}$/.test(byteHex)) throw new RangeError("byteHex must be two hex chars");
  const out = new Uint8Array(32);
  out.fill(parseInt(byteHex, 16));
  return out;
}
