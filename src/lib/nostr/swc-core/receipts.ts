// Vendored client-side subset of @scruple/swc-core (Steve/scrapper-wallet main @ a97d466, MIT).
// Keep in sync with packages/swc-core/src — see scrapper-wallet Phase 3 handover.
/**
 * NIP-A3 (kind:10133) address discovery, L1 Scrap receipt (kind:9323) builder
 * and the hardened receipt verifier/deduplicator (swc-spec §1.2, §1.3).
 *
 * §1.3 rules enforced here:
 *  - receipts for the same (txid, vout) are deduplicated globally;
 *  - a receipt carrying an `e`/`a` target is rejected when it predates the
 *    target event (receipt.created_at < target_event.created_at);
 *  - once mined, receipts dated implausibly before the block (created_at <
 *    block_time - 3600) or far in the future (created_at > now + 600) are
 *    rejected;
 *  - among valid receipts the earliest wins (lowest created_at, tie-break
 *    lowest id), preferring follow-graph signers when configured;
 *  - multiple conflicting valid receipts for the same (txid, vout) are
 *    reported in contestedTxOutputs so UIs can flag them.
 */
import { verifyEvent, type Event, type EventTemplate } from "nostr-tools/pure";
import { KIND_NIP_A3_PAYTO, KIND_SCRAP_RECEIPT_L1, SWCRpcError } from "./types";
import { DUST_FLOOR_GRAINS, formatGrains, parseGrainsStrict } from "./denomination";
import { parseScrupleAddress } from "./address";

const HEX_64_LOWER_RE = /^[0-9a-f]{64}$/;
const VOUT_RE = /^(0|[1-9][0-9]*)$/;

/**
 * Extract the recipient's Scruple address from a NIP-A3 kind:10133 event.
 * Returns the address from the first valid ["payto", "scruple", "<address>"]
 * tag, or null when the event is not kind:10133 / has no valid scruple payto.
 */
export function extractScruplePayto(evt: Event): string | null {
  if (!evt || evt.kind !== KIND_NIP_A3_PAYTO) return null;
  for (const tag of evt.tags) {
    if (tag[0] === "payto" && tag[1] === "scruple" && typeof tag[2] === "string") {
      const address = tag[2].trim();
      if (address !== "" && parseScrupleAddress(address) !== null) return address;
    }
  }
  return null;
}

export interface ScrapReceiptParams {
  recipientPubkey: string;
  address: string;
  txid: string;
  vout: number;
  amountGrains: string;
  noteId?: string;
  relayHint?: string;
  /** Addressable event coordinate ("kind:pubkey:d") for `a`-tagged Scraps. */
  eventCoordinate?: string;
  comment?: string;
  createdAt?: number;
}

/**
 * Build a kind:9323 L1 Scrap Receipt template. Sign it with the sender's
 * Nostr key (normal Scrap) or an ephemeral wallet key (anonymous Scrap).
 */
export function buildScrapReceiptTemplate(params: ScrapReceiptParams): EventTemplate {
  if (typeof params.recipientPubkey !== "string" || !HEX_64_LOWER_RE.test(params.recipientPubkey)) {
    throw new SWCRpcError("INTERNAL", "recipientPubkey must be 64-char lowercase hex");
  }
  if (typeof params.address !== "string" || parseScrupleAddress(params.address) === null) {
    throw new SWCRpcError("INVALID_ADDRESS", "invalid Scruple address in receipt");
  }
  const txid = typeof params.txid === "string" ? params.txid.toLowerCase() : "";
  if (!HEX_64_LOWER_RE.test(txid)) {
    throw new SWCRpcError("INTERNAL", "txid must be 64-char hex");
  }
  if (!Number.isSafeInteger(params.vout) || params.vout < 0) {
    throw new SWCRpcError("INTERNAL", "vout must be a non-negative integer");
  }
  const amount = parseGrainsStrict(params.amountGrains);
  if (amount < DUST_FLOOR_GRAINS) {
    throw new SWCRpcError("DUST_AMOUNT", "receipt amount below the Scruple L1 dust threshold");
  }
  const tags: string[][] = [["p", params.recipientPubkey]];
  if (params.noteId !== undefined) {
    const noteId = params.noteId.toLowerCase();
    if (!HEX_64_LOWER_RE.test(noteId)) {
      throw new SWCRpcError("INTERNAL", "noteId must be 64-char hex");
    }
    tags.push(params.relayHint !== undefined ? ["e", noteId, params.relayHint] : ["e", noteId]);
  }
  if (params.eventCoordinate !== undefined) {
    if (typeof params.eventCoordinate !== "string" || params.eventCoordinate.trim() === "") {
      throw new SWCRpcError("INTERNAL", "eventCoordinate must be a non-empty string");
    }
    tags.push(["a", params.eventCoordinate.trim()]);
  }
  tags.push(["txid", txid]);
  tags.push(["vout", String(params.vout)]);
  tags.push(["amount", formatGrains(amount)]);
  tags.push(["payto", "scruple", params.address.trim()]);
  return {
    kind: KIND_SCRAP_RECEIPT_L1,
    created_at: params.createdAt ?? Math.floor(Date.now() / 1000),
    tags,
    content: params.comment ?? "",
  };
}

export interface ScrapReceiptDedupeOptions {
  /**
   * created_at of target events by event id (for `e` tags) and by addressable
   * coordinate (for `a` tags). Receipts older than their target are rejected.
   */
  targetCreatedAtById?: Record<string, number>;
  /** Block timestamp (unix seconds) by txid for already-mined transactions. */
  blockTimeByTxid?: Record<string, number>;
  /** Hex pubkeys of the reader's follow graph; signers here are preferred. */
  followPubkeys?: Iterable<string>;
  /** Current unix time in seconds (defaults to system clock). */
  nowSec?: number;
  /** How far before a block's timestamp a receipt may claim (default 3600 s). */
  plausibilityWindowSec?: number;
  /** How far into the future a receipt may claim (default 600 s). */
  futureWindowSec?: number;
}

export interface ScrapReceiptDedupeResult {
  /** Winning valid receipt per (txid, vout), sorted by output key. */
  accepted: Event[];
  /** Output keys ("txid:vout") with more than one conflicting valid receipt. */
  contestedTxOutputs: string[];
}

interface ParsedReceipt {
  evt: Event;
  txid: string;
  vout: number;
  key: string;
  targetKeys: string[];
}

function firstTag(evt: Event, name: string): string | undefined {
  for (const tag of evt.tags) {
    if (tag[0] === name && typeof tag[1] === "string") return tag[1];
  }
  return undefined;
}

function parseReceipt(evt: Event): ParsedReceipt | null {
  if (!evt || evt.kind !== KIND_SCRAP_RECEIPT_L1) return null;
  if (typeof evt.id !== "string" || typeof evt.pubkey !== "string") return null;
  if (typeof evt.created_at !== "number" || !Number.isFinite(evt.created_at)) return null;
  if (!verifyEvent(evt)) return null;

  const txid = firstTag(evt, "txid");
  if (txid === undefined || !HEX_64_LOWER_RE.test(txid)) return null;
  const voutStr = firstTag(evt, "vout");
  if (voutStr === undefined || !VOUT_RE.test(voutStr)) return null;
  const vout = Number(voutStr);
  if (!Number.isSafeInteger(vout)) return null;

  const amountStr = firstTag(evt, "amount");
  if (amountStr === undefined || !/^[0-9]+$/.test(amountStr)) return null;
  if (BigInt(amountStr) < DUST_FLOOR_GRAINS) return null;

  // payto tag must exist as ["payto","scruple","<valid address>"]
  const paytoOk = evt.tags.some(
    (t) =>
      t[0] === "payto" &&
      t[1] === "scruple" &&
      typeof t[2] === "string" &&
      parseScrupleAddress(t[2]) !== null,
  );
  if (!paytoOk) return null;

  // recipient p tag required
  const pTag = firstTag(evt, "p");
  if (pTag === undefined || !HEX_64_LOWER_RE.test(pTag)) return null;

  const targetKeys: string[] = [];
  for (const tag of evt.tags) {
    if ((tag[0] === "e" || tag[0] === "a") && typeof tag[1] === "string") {
      // Event ids are lowercase hex; normalize so an uppercase `e` tag cannot bypass
      // pre-target rejection.
      targetKeys.push(tag[0] === "e" ? tag[1].toLowerCase() : tag[1]);
    }
  }
  return { evt, txid, vout, key: `${txid}:${vout}`, targetKeys };
}

/**
 * Verify, filter and deduplicate kind:9323 Scrap receipts per swc-spec §1.3.
 * Invalid-signature, malformed, dust, backdated and future-dated receipts are
 * dropped. Returns the winning receipt per (txid, vout) plus any contested
 * output keys.
 */
export function deduplicateScrapReceipts(
  events: Event[],
  opts: ScrapReceiptDedupeOptions = {},
): ScrapReceiptDedupeResult {
  const nowSec = opts.nowSec ?? Math.floor(Date.now() / 1000);
  const plausibilityWindow = opts.plausibilityWindowSec ?? 3600;
  const futureWindow = opts.futureWindowSec ?? 600;
  const follow = new Set<string>();
  if (opts.followPubkeys) {
    for (const pk of opts.followPubkeys) follow.add(pk.toLowerCase());
  }
  const targets = opts.targetCreatedAtById ?? {};
  const blockTimes = opts.blockTimeByTxid ?? {};

  // Group valid candidates by (txid, vout), deduped by event id.
  const groups = new Map<string, Map<string, ParsedReceipt>>();

  for (const evt of events) {
    const parsed = parseReceipt(evt);
    if (!parsed) continue;
    const createdAt = parsed.evt.created_at;

    // Pre-target rejection: a Scrap cannot predate the event it claims to pay.
    let predatesTarget = false;
    for (const targetKey of parsed.targetKeys) {
      const targetTime = targets[targetKey];
      if (targetTime !== undefined && createdAt < targetTime) {
        predatesTarget = true;
        break;
      }
    }
    if (predatesTarget) continue;

    // Plausibility window once the transaction is mined.
    const blockTime = blockTimes[parsed.txid];
    if (blockTime !== undefined && createdAt < blockTime - plausibilityWindow) continue;

    // Far in the future.
    if (createdAt > nowSec + futureWindow) continue;

    let group = groups.get(parsed.key);
    if (!group) {
      group = new Map();
      groups.set(parsed.key, group);
    }
    if (!group.has(parsed.evt.id)) group.set(parsed.evt.id, parsed);
  }

  const accepted: Event[] = [];
  const contestedTxOutputs: string[] = [];

  const keys = [...groups.keys()].sort();
  for (const key of keys) {
    const candidates = [...groups.get(key)!.values()];
    if (candidates.length > 1) contestedTxOutputs.push(key);

    let pool = candidates;
    if (follow.size > 0) {
      const followed = candidates.filter((c) => follow.has(c.evt.pubkey.toLowerCase()));
      if (followed.length > 0) pool = followed;
    }
    pool.sort((a, b) => {
      if (a.evt.created_at !== b.evt.created_at) return a.evt.created_at - b.evt.created_at;
      return a.evt.id < b.evt.id ? -1 : a.evt.id > b.evt.id ? 1 : 0;
    });
    accepted.push(pool[0]!.evt);
  }

  return { accepted, contestedTxOutputs };
}
