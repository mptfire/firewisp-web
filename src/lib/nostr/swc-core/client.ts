// Vendored client-side subset of @scruple/swc-core (Steve/scrapper-wallet main @ a97d466, MIT).
// Keep in sync with packages/swc-core/src — see scrapper-wallet Phase 3 handover.
/**
 * SWCClient — client-side SWC RPC over nip44_v2 relay events (swc-spec §2.3,
 * §2.4). Used by web clients (firewisp.de, Wisp) and by tests.
 */
import type { Event } from "nostr-tools/pure";
import {
  KIND_SWC_REQUEST,
  KIND_SWC_RESPONSE,
  SWC_ENCRYPTION,
  SWCRpcError,
  type GetBalanceResult,
  type GetBudgetResult,
  type GetInfoResult,
  type LookupPaymentParams,
  type LookupPaymentResult,
  type MakeAddressParams,
  type MakeAddressResult,
  type PayScrupleParams,
  type PayScrupleResult,
  type SWCMethod,
  type SWCResponseEnvelope,
} from "./types";
import {
  decryptVerifiedSWCEvent,
  encryptSWCPayload,
  hexToBytes,
  pubkeyHex,
  randomUUID,
  signEvent,
} from "./crypto";
import { createIndependentRelayPool, type RelayPoolHandle } from "./relay";
import { parseSWCUri, type ParsedSWCUri } from "./uri";

export interface SWCClientOptions {
  /** Injected transport (tests); defaults to a real per-relay WebSocket pool. */
  pool?: RelayPoolHandle;
  /** Clock in unix milliseconds (tests). */
  now?: () => number;
  defaultTimeoutMs?: number;
  payTimeoutMs?: number;
}

export class SWCClient {
  private readonly cfg: ParsedSWCUri;
  private readonly secret: Uint8Array;
  private readonly clientPubkeyHex: string;
  private readonly pool: RelayPoolHandle;
  private readonly now: () => number;
  private readonly defaultTimeoutMs: number;
  private readonly payTimeoutMs: number;
  private readonly pending = new Map<
    string,
    { resolve: (v: unknown) => void; reject: (e: unknown) => void }
  >();
  private readonly unsub: () => void;
  private closed = false;

  constructor(uri: string, opts: SWCClientOptions = {}) {
    this.cfg = parseSWCUri(uri);
    this.secret = hexToBytes(this.cfg.secretHex);
    this.clientPubkeyHex = pubkeyHex(this.secret);
    this.now = opts.now ?? (() => Date.now());
    this.defaultTimeoutMs = opts.defaultTimeoutMs ?? 45_000;
    this.payTimeoutMs = opts.payTimeoutMs ?? 90_000;
    this.pool = opts.pool ?? createIndependentRelayPool(this.cfg.relays);
    const since = Math.floor(this.now() / 1000) - 60;
    this.unsub = this.pool.subscribe(
      {
        kinds: [KIND_SWC_RESPONSE],
        "#p": [this.clientPubkeyHex],
        authors: [this.cfg.walletPubkey],
        since,
      },
      (evt: Event) => this.onResponse(evt),
    );
  }

  get pubkey(): string {
    return this.clientPubkeyHex;
  }

  get walletPubkey(): string {
    return this.cfg.walletPubkey;
  }

  get relays(): string[] {
    return [...this.cfg.relays];
  }

  private onResponse(evt: Event): void {
    const reqId = evt.tags.find((t) => t[0] === "e")?.[1];
    if (!reqId) return;
    const waiter = this.pending.get(reqId);
    if (!waiter) return;
    try {
      const resp = decryptVerifiedSWCEvent<SWCResponseEnvelope>(
        evt,
        KIND_SWC_RESPONSE,
        this.secret,
        this.cfg.walletPubkey,
      );
      this.pending.delete(reqId);
      if (resp.error) {
        waiter.reject(new SWCRpcError(resp.error.code, resp.error.message));
      } else {
        waiter.resolve(resp.result);
      }
    } catch {
      // Ignore malformed/tampered responses; timeout or a healthy relay resolves.
    }
  }

  private call<R>(method: SWCMethod, params: unknown = {}, timeoutMs = this.defaultTimeoutMs): Promise<R> {
    if (this.closed) return Promise.reject(new SWCRpcError("INTERNAL", "SWC client is closed"));
    const content = encryptSWCPayload(this.secret, this.cfg.walletPubkey, { method, params });
    const tags: string[][] = [
      ["p", this.cfg.walletPubkey],
      ["encryption", SWC_ENCRYPTION],
    ];
    if (method === "pay_scruple") {
      // §2.3: outgoing payment requests expire with the call timeout so relays and
      // wallets drop stale pay_scruple requests automatically.
      tags.push(["expiration", String(Math.floor((this.now() + timeoutMs) / 1000))]);
    }
    const req = signEvent(
      {
        kind: KIND_SWC_REQUEST,
        created_at: Math.floor(this.now() / 1000),
        tags,
        content,
      },
      this.secret,
    );
    const promise = new Promise<R>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(req.id);
        reject(new SWCRpcError("INTERNAL", `SWC ${method} timed out`));
      }, timeoutMs);
      this.pending.set(req.id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as R);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
    });
    this.pool.publish(req).catch((err: unknown) => {
      const waiter = this.pending.get(req.id);
      if (!waiter) return;
      this.pending.delete(req.id);
      waiter.reject(
        err instanceof SWCRpcError
          ? err
          : new SWCRpcError("INTERNAL", err instanceof Error ? err.message : String(err)),
      );
    });
    return promise;
  }

  getInfo = (): Promise<GetInfoResult> => this.call<GetInfoResult>("get_info");
  getBalance = (): Promise<GetBalanceResult> => this.call<GetBalanceResult>("get_balance");
  getBudget = (): Promise<GetBudgetResult> => this.call<GetBudgetResult>("get_budget");
  makeScrupleAddress = (params?: MakeAddressParams): Promise<MakeAddressResult> =>
    this.call<MakeAddressResult>("make_scruple_address", params ?? {});
  lookupPayment = (params: LookupPaymentParams): Promise<LookupPaymentResult> =>
    this.call<LookupPaymentResult>("lookup_payment", params);

  payScruple(
    params: Omit<PayScrupleParams, "idempotency_key"> & { idempotency_key?: string },
  ): Promise<PayScrupleResult> {
    const full: PayScrupleParams = {
      ...params,
      idempotency_key: params.idempotency_key ?? randomUUID(),
    };
    return this.call<PayScrupleResult>("pay_scruple", full, this.payTimeoutMs);
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.unsub();
    this.pool.close();
    for (const waiter of this.pending.values()) {
      waiter.reject(new SWCRpcError("INTERNAL", "SWC client closed"));
    }
    this.pending.clear();
    this.secret.fill(0);
  }
}
