// Vendored client-side subset of @scruple/swc-core (Steve/scrapper-wallet main @ a97d466, MIT).
// Keep in sync with packages/swc-core/src — see scrapper-wallet Phase 3 handover.
/**
 * URI layer: SWC connection URIs (nostr+walletconnect://), relay SSRF guard and
 * Scruple payment links (`scruple:` / `payto://scruple/`).
 *
 * SSRF policy (swc-spec §2.1): relay parameters MUST use wss:// and MUST pass
 * client-side SSRF filtering (no loopback, link-local, private-range, CGNAT,
 * multicast or cloud-metadata targets; rejects non-canonical IPv4 literals —
 * the same parser-differential rules used in the Verdana audit).
 */
import { parseScrupleAddress, type ScrupleNetwork } from "./address";
import { formatXsl, parseXsl } from "./denomination";

// ---------------------------------------------------------------------------
// Relay URL guard
// ---------------------------------------------------------------------------

const IPV4_LIKE_RE = /^([0-9]+|0x[0-9a-f]*)(\.([0-9]+|0x[0-9a-f]*))*$/i;
const HEX_64_RE = /^[0-9a-f]{64}$/;

const METADATA_HOSTS = new Set([
  "metadata.google.internal",
  "metadata.goog",
  "metadata",
]);

function forbiddenIPv4(a: number, b: number, c: number, d: number): boolean {
  void d;
  if (a === 0) return true; // 0.0.0.0/8 ("this" network)
  if (a === 10) return true; // 10/8 private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64/10 CGNAT
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local + cloud metadata 169.254.169.254
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16/12 private
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0/24 IETF protocol assignments
  if (a === 192 && b === 168) return true; // 192.168/16 private
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18/15 benchmarking
  if (a >= 224) return true; // multicast 224/4 + reserved 240/4 + broadcast
  return false;
}

function parseIPv4Canonical(s: string): [number, number, number, number] | null {
  const parts = s.split(".");
  if (parts.length !== 4) return null;
  const nums: number[] = [];
  for (const p of parts) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(p)) return null; // no leading zeros, no hex/octal
    const n = Number(p);
    if (n > 255) return null;
    nums.push(n);
  }
  return nums as [number, number, number, number];
}

function parseIPv6(groupsInput: string): number[] | null {
  let s = groupsInput.toLowerCase();
  if (s.includes("%")) return null; // zone ids are not relay hosts
  if (s.includes(".")) {
    // embedded IPv4 tail (e.g. ::ffff:127.0.0.1) — convert to two hex groups
    const idx = s.lastIndexOf(":");
    if (idx < 0) return null;
    const v4 = parseIPv4Canonical(s.slice(idx + 1));
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    s = `${s.slice(0, idx + 1)}${hi}:${lo}`;
  }
  const dbl = s.indexOf("::");
  if (dbl !== s.lastIndexOf("::")) return null;
  let groups: string[];
  if (dbl >= 0) {
    const left = s.slice(0, dbl);
    const right = s.slice(dbl + 2);
    const l = left === "" ? [] : left.split(":");
    const r = right === "" ? [] : right.split(":");
    if (l.some((g) => g === "") || r.some((g) => g === "")) return null;
    const missing = 8 - (l.length + r.length);
    if (missing < 1) return null;
    groups = [...l, ...Array<string>(missing).fill("0"), ...r];
  } else {
    groups = s.split(":");
    if (groups.length !== 8) return null;
  }
  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    out.push(parseInt(g, 16));
  }
  return out;
}

function forbiddenIPv6(g: readonly number[]): boolean {
  // ::
  if (g.every((x) => x === 0)) return true;
  // ::1 loopback
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true;
  // fe80::/10 link-local
  if ((g[0]! & 0xffc0) === 0xfe80) return true;
  // fc00::/7 unique local
  if ((g[0]! & 0xfe00) === 0xfc00) return true;
  // ff00::/8 multicast
  if ((g[0]! & 0xff00) === 0xff00) return true;
  // ::ffff:0:0/96 IPv4-mapped — apply the IPv4 rules to the embedded address
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return forbiddenIPv4(g[6]! >> 8, g[6]! & 0xff, g[7]! >> 8, g[7]! & 0xff);
  }
  // ::/96 IPv4-compatible (deprecated) — treat embedded IPv4 the same way
  if (g.slice(0, 6).every((x) => x === 0)) {
    return forbiddenIPv4(g[6]! >> 8, g[6]! & 0xff, g[7]! >> 8, g[7]! & 0xff);
  }
  // 64:ff9b::/96 NAT64 well-known prefix — apply IPv4 rules to the embedded address
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0) {
    return forbiddenIPv4(g[6]! >> 8, g[6]! & 0xff, g[7]! >> 8, g[7]! & 0xff);
  }
  // 64:ff9b:1::/48 NAT64 local-use prefix — always blocked
  if (g[0] === 0x0064 && g[1] === 0xff9b && g[2] === 0x0001) return true;
  return false;
}

/** SSRF guard for a relay URL: wss:// only, public hostnames/IPs only. */
export function isAllowedRelayUrl(raw: string): boolean {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (trimmed === "") return false;
  let u: URL;
  try {
    u = new URL(trimmed);
  } catch {
    return false;
  }
  if (u.protocol !== "wss:") return false;
  if (u.username !== "" || u.password !== "") return false;
  const rawHost = u.hostname.toLowerCase().replace(/\.+$/, "");
  if (!rawHost) return false;
  const host = rawHost.replace(/^\[/, "").replace(/\]$/, "");
  if (host === "") return false;

  if (host.includes(":")) {
    const groups = parseIPv6(host);
    if (!groups) return false;
    return !forbiddenIPv6(groups);
  }

  if (IPV4_LIKE_RE.test(host)) {
    const v4 = parseIPv4Canonical(host);
    if (!v4) return false; // octal/hex/short non-canonical literal
    return !forbiddenIPv4(v4[0], v4[1], v4[2], v4[3]);
  }

  // Reject leading dots and empty labels ("localhost..", ".relay.example.com", "a..b").
  if (host.startsWith(".") || host.includes("..")) return false;
  if (host === "localhost" || host.endsWith(".localhost")) return false;
  if (host.endsWith(".local") || host.endsWith(".internal")) return false;
  if (METADATA_HOSTS.has(host)) return false;
  if (!host.includes(".")) return false; // single-label hosts resolve via local search domains
  return true;
}

// ---------------------------------------------------------------------------
// SWC connection URI (NIP-47)
// ---------------------------------------------------------------------------

export interface ParsedSWCUri {
  walletPubkey: string;
  relays: string[];
  secretHex: string;
}

const SWC_SCHEME = "nostr+walletconnect://";

/** Parse a `nostr+walletconnect://` URI. Throws on malformed input or a disallowed relay. */
export function parseSWCUri(uri: string): ParsedSWCUri {
  if (typeof uri !== "string") throw new Error("SWC URI must be a string");
  const trimmed = uri.trim();
  if (!trimmed.startsWith(SWC_SCHEME)) {
    throw new Error(`SWC URI must start with ${SWC_SCHEME}`);
  }
  let u: URL;
  try {
    u = new URL(`https://${trimmed.slice(SWC_SCHEME.length)}`);
  } catch {
    throw new Error("Malformed SWC URI");
  }
  const walletPubkey = u.hostname.toLowerCase();
  if (!HEX_64_RE.test(walletPubkey)) {
    throw new Error("Invalid wallet pubkey in SWC URI");
  }
  const secretHex = (u.searchParams.get("secret") ?? "").toLowerCase();
  if (!HEX_64_RE.test(secretHex)) {
    throw new Error("Invalid 32-byte hex secret in SWC URI");
  }
  const rawRelays = u.searchParams.getAll("relay").map((r) => r.trim());
  const relays: string[] = [];
  for (const r of rawRelays) {
    if (!isAllowedRelayUrl(r)) throw new Error(`Disallowed or invalid relay in SWC URI: ${r}`);
    if (!relays.includes(r)) relays.push(r);
  }
  if (relays.length === 0) throw new Error("SWC URI has no relay parameters");
  return { walletPubkey, relays, secretHex };
}

/** Build a canonical `nostr+walletconnect://` URI. Validates key lengths and relays. */
export function buildSWCUri(params: ParsedSWCUri): string {
  const walletPubkey = params.walletPubkey.toLowerCase();
  const secretHex = params.secretHex.toLowerCase();
  if (!HEX_64_RE.test(walletPubkey)) throw new Error("Invalid wallet pubkey");
  if (!HEX_64_RE.test(secretHex)) throw new Error("Invalid 32-byte hex secret");
  if (!Array.isArray(params.relays) || params.relays.length === 0) {
    throw new Error("At least one relay is required");
  }
  const q = new URLSearchParams();
  for (const relay of params.relays) {
    if (!isAllowedRelayUrl(relay)) throw new Error(`Refusing disallowed relay: ${relay}`);
    q.append("relay", relay);
  }
  q.set("secret", secretHex);
  return `${SWC_SCHEME}${walletPubkey}?${q.toString()}`;
}

// ---------------------------------------------------------------------------
// Scruple payment links: scruple:<address> and payto://scruple/<address>
// ---------------------------------------------------------------------------

export class PaymentLinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PaymentLinkError";
  }
}

export interface PaymentLink {
  scheme: "scruple" | "payto";
  address: string;
  grains?: bigint;
  label?: string;
  message?: string;
  /** True when the address is in the legacy hex form (only permitted in payto links). */
  legacy: boolean;
}

const LINK_KEY_RE = /^[A-Za-z0-9-]+$/;
const AMOUNT_RE = /^(?:\d+(?:\.\d{1,8})?|\.\d{1,8})$/;
const MOST_GRAINS_U64 = 18_446_744_073_709_551_615n;
const KNOWN_LINK_FIELDS = new Set(["amount", "label", "message", "receiver-name"]);

/** True when the text is a Scruple payment link (good or bad) rather than a bare address. */
export function isPaymentLink(text: string): boolean {
  if (typeof text !== "string") return false;
  const link = text.trim();
  return link.startsWith("payto:") || link.startsWith("scruple:");
}

function safeDecode(text: string): string {
  try {
    // application/x-www-form-urlencoded semantics (matches Garner's URLDecoder):
    // '+' means space; percent escapes are UTF-8.
    return decodeURIComponent(text.replace(/\+/g, " "));
  } catch {
    throw new PaymentLinkError("This link is damaged.");
  }
}

/** Strip line breaks, controls and invisible/format characters; collapse spaces; trim to limit. */
function cleanLinkText(text: string, limit: number): string | undefined {
  let out = "";
  let lastWasSpace = true;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    // C0/C1 controls, DEL, and Unicode format (Cf) characters (zero-width, bidi overrides)
    if (code < 0x20 || (code >= 0x7f && code <= 0x9f)) {
      if (!lastWasSpace) {
        out += " ";
        lastWasSpace = true;
      }
      continue;
    }
    if (/\p{Cf}/u.test(ch)) continue;
    if (/\s/.test(ch)) {
      if (!lastWasSpace) {
        out += " ";
        lastWasSpace = true;
      }
      continue;
    }
    out += ch;
    lastWasSpace = false;
  }
  out = out.trim().slice(0, limit);
  return out === "" ? undefined : out;
}

function parseLinkFields(query: string): Map<string, string> {
  const fields = new Map<string, string>();
  if (query === "") return fields;
  for (const part of query.split("&")) {
    if (part === "") continue;
    const eq = part.indexOf("=");
    if (eq < 0) throw new PaymentLinkError("This link is damaged.");
    const key = part.slice(0, eq).toLowerCase();
    if (!LINK_KEY_RE.test(key)) throw new PaymentLinkError("This link is damaged.");
    if (fields.has(key)) {
      throw new PaymentLinkError(`This link gives its ${key} twice, so it can't be trusted.`);
    }
    if (key.startsWith("req-") && !KNOWN_LINK_FIELDS.has(key)) {
      throw new PaymentLinkError(
        "This link needs something the wallet doesn't understand, so it can't be paid here.",
      );
    }
    fields.set(key, safeDecode(part.slice(eq + 1)));
  }
  return fields;
}

function parseLinkAmount(text: string, payto: boolean): bigint {
  let number = text;
  if (payto && text.includes(":")) {
    if (text.slice(0, text.indexOf(":")).toLowerCase() !== "xsl") {
      throw new PaymentLinkError("This link asks for a currency other than XSL.");
    }
    number = text.slice(text.indexOf(":") + 1);
  }
  if (!AMOUNT_RE.test(number)) {
    throw new PaymentLinkError("The amount in this link isn't a number of XSL.");
  }
  const grains = parseXsl(number);
  if (grains <= 0n || grains > MOST_GRAINS_U64) {
    throw new PaymentLinkError("The amount in this link can't be paid.");
  }
  return grains;
}

/**
 * Parse a Scruple payment link. Returns null when the text is not a link at
 * all (e.g. a bare address); throws PaymentLinkError when it is a link but
 * malformed/unusable. The result only ever populates a review form — callers
 * MUST NOT auto-submit on open.
 */
export function parsePaymentLink(
  text: string,
  opts: { network?: ScrupleNetwork } = {},
): PaymentLink | null {
  if (typeof text !== "string") return null;
  const link = text.trim();
  if (!isPaymentLink(link)) return null;
  if (link.length > 2048) throw new PaymentLinkError("This link is too long to be a payment.");

  const payto = link.toLowerCase().startsWith("payto:");
  const hashless = link.split("#")[0]!;
  const colon = hashless.indexOf(":");
  let rest = hashless.slice(colon + 1);
  let target: string;
  if (payto) {
    if (rest.startsWith("//")) rest = rest.slice(2);
    if (!rest.toLowerCase().startsWith("scruple/")) {
      throw new PaymentLinkError("This link isn't for a Scruple payment.");
    }
    target = rest.slice("scruple/".length);
  } else {
    if (rest.startsWith("//")) rest = rest.slice(2);
    target = rest;
  }
  const qIdx = target.indexOf("?");
  const rawAddress = qIdx < 0 ? target : target.slice(0, qIdx);
  const query = qIdx < 0 ? "" : target.slice(qIdx + 1);
  const address = safeDecode(rawAddress);
  if (address === "") throw new PaymentLinkError("This link has no address in it.");

  const legacy = payto && /^xsl[12]:[0-9a-fA-F]{64}$/.test(address);
  if (address.includes(":") && !legacy) {
    throw new PaymentLinkError("This link uses an old kind of address. Ask for a new one.");
  }
  if (!parseScrupleAddress(address, opts.network)) {
    throw new PaymentLinkError("This link has an invalid Scruple address.");
  }

  const fields = parseLinkFields(query);
  const labelKey = payto ? "receiver-name" : "label";
  const amountText = fields.get("amount");
  const grains = amountText === undefined ? undefined : parseLinkAmount(amountText, payto);
  const label = fields.get(labelKey);
  const message = fields.get("message");
  const out: PaymentLink = {
    scheme: payto ? "payto" : "scruple",
    address,
    legacy,
  };
  if (grains !== undefined) out.grains = grains;
  if (label !== undefined) {
    const cleaned = cleanLinkText(label, 80);
    if (cleaned !== undefined) out.label = cleaned;
  }
  if (message !== undefined) {
    const cleaned = cleanLinkText(message, 120);
    if (cleaned !== undefined) out.message = cleaned;
  }
  return out;
}

/** Render a Scruple payment link for display/sharing (Bech32m addresses). */
export function buildPaymentLink(params: {
  address: string;
  scheme?: "scruple" | "payto";
  grains?: bigint;
  label?: string;
  message?: string;
  network?: ScrupleNetwork;
}): string {
  if (!parseScrupleAddress(params.address, params.network)) {
    throw new PaymentLinkError("invalid Scruple address");
  }
  const scheme = params.scheme ?? "scruple";
  const q = new URLSearchParams();
  if (params.grains !== undefined) {
    if (scheme === "payto") {
      q.append("amount", `XSL:${formatXsl(params.grains)}`);
    } else {
      q.append("amount", formatXsl(params.grains));
    }
  }
  if (params.label !== undefined) q.append(scheme === "payto" ? "receiver-name" : "label", params.label);
  if (params.message !== undefined) q.append("message", params.message);
  const qs = q.toString();
  const base = scheme === "payto" ? `payto://scruple/${params.address}` : `scruple:${params.address}`;
  return qs === "" ? base : `${base}?${qs}`;
}
