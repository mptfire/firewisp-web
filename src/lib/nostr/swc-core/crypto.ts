// Vendored client-side subset of @scruple/swc-core (Steve/scrapper-wallet main @ a97d466, MIT).
// Keep in sync with packages/swc-core/src — see scrapper-wallet Phase 3 handover.
/**
 * nip44_v2-only SWC envelope crypto (swc-spec §2.1, §2.3).
 *
 * Every kind:23194 request and kind:23195 response MUST include
 * ["encryption", "nip44_v2"]. nip04 or an omitted encryption tag is rejected
 * with UNSUPPORTED_ENCRYPTION. Event signatures are verified before decryption.
 */
import { finalizeEvent, getPublicKey, verifyEvent, type Event, type EventTemplate } from "nostr-tools/pure";
import { v2 as nip44v2 } from "nostr-tools/nip44";
import { SWC_ENCRYPTION, SWCRpcError } from "./types";

export function hexToBytes(hex: string): Uint8Array {
  if (typeof hex !== "string" || hex.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(hex)) {
    throw new Error("Invalid hex string");
  }
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i]!.toString(16).padStart(2, "0");
  return out;
}

/** UUIDv4 via WebCrypto; falls back to getRandomValues if randomUUID is unavailable. */
export function randomUUID(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  if (typeof crypto !== "undefined" && typeof crypto.getRandomValues === "function") {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const hex = bytesToHex(bytes);
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  throw new Error("No secure random source available");
}

/** Encrypt a JSON-serializable payload with nip44_v2 for recipientPubkey. */
export function encryptSWCPayload(
  senderSecret: Uint8Array,
  recipientPubkey: string,
  payload: unknown,
): string {
  const key = nip44v2.utils.getConversationKey(senderSecret, recipientPubkey);
  return nip44v2.encrypt(JSON.stringify(payload), key);
}

/** Decrypt a nip44_v2 payload from senderPubkey. Throws SWCRpcError on failure. */
export function decryptSWCPayload<T>(
  receiverSecret: Uint8Array,
  senderPubkey: string,
  content: string,
): T {
  try {
    const key = nip44v2.utils.getConversationKey(receiverSecret, senderPubkey);
    const plaintext = nip44v2.decrypt(content, key);
    return JSON.parse(plaintext) as T;
  } catch {
    throw new SWCRpcError("INTERNAL", "Failed to decrypt or parse SWC payload");
  }
}

/**
 * Verify and decrypt an SWC event:
 *  1. kind matches expectedKind (INTERNAL on mismatch);
 *  2. sender pubkey matches expectedSenderPubkey when given (UNAUTHORIZED);
 *  3. Nostr signature valid (UNAUTHORIZED);
 *  4. ["encryption", "nip44_v2"] tag present and exact (UNSUPPORTED_ENCRYPTION);
 *  5. nip44_v2 decrypt + JSON.parse (INTERNAL).
 */
export function decryptVerifiedSWCEvent<T>(
  evt: Event,
  expectedKind: number,
  receiverSecret: Uint8Array,
  expectedSenderPubkey?: string,
): T {
  if (!evt || evt.kind !== expectedKind) {
    throw new SWCRpcError("INTERNAL", "Unexpected event kind");
  }
  if (expectedSenderPubkey !== undefined && evt.pubkey !== expectedSenderPubkey) {
    throw new SWCRpcError("UNAUTHORIZED", "Sender pubkey mismatch");
  }
  if (!verifyEvent(evt)) {
    throw new SWCRpcError("UNAUTHORIZED", "Invalid Nostr event signature");
  }
  const encTag = evt.tags.find((t) => t[0] === "encryption")?.[1];
  if (encTag !== SWC_ENCRYPTION) {
    throw new SWCRpcError("UNSUPPORTED_ENCRYPTION", "SWC requires encryption tag nip44_v2");
  }
  const key = nip44v2.utils.getConversationKey(receiverSecret, evt.pubkey);
  let plaintext: string;
  let parsed: unknown;
  try {
    plaintext = nip44v2.decrypt(evt.content, key);
    parsed = JSON.parse(plaintext);
  } catch {
    throw new SWCRpcError("INTERNAL", "Failed to decrypt or parse SWC payload");
  }
  return parsed as T;
}

/** Sign a Nostr event template. */
export function signEvent(template: EventTemplate, secret: Uint8Array): Event {
  return finalizeEvent(template, secret);
}

/** Hex public key for a secret key. */
export function pubkeyHex(secret: Uint8Array): string {
  return getPublicKey(secret);
}
