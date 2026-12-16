/**
 * FirewispScrupleProvider — one Scrap UI backed by a single provider interface.
 *
 * Routing (swc-spec Part III):
 *   - 'auto' (default): 1. Paired SWC URI (`nostr+walletconnect://` -> SWCClient over nip44_v2
 *     relays) -> 2. `window.scruple` (SWC browser extension installed) -> 3. null (caller falls
 *     back to the existing ScrupleQrModal static-QR flow)
 *   - 'local': force `window.scruple` even when an SWC URI is saved (zero-relay local extension)
 *   - 'swc': force the saved SWC URI and NEVER silently fall back to `window.scruple`
 *
 * `"unsure"` payments are persisted in sessionStorage under their `idempotency_key` so a page
 * reload reconciles via `lookup_payment` instead of double-spending. A `kind:9323` receipt MUST
 * NOT be published until a payment resolves to `"mempool"` or `"confirmed"`.
 */
import {
  SWCClient,
  SWCRpcError,
  type GetBalanceResult,
  type GetBudgetResult,
  type GetInfoResult,
  type LookupPaymentParams,
  type LookupPaymentResult,
  type PayScrupleParams,
  type PayScrupleResult,
} from './swc-core/index'

/** User-selected Scrap rail ('auto' = SWC URI → window.scruple → QR, per swc-spec waterfall). */
export type PreferredScrapMethod = 'auto' | 'local' | 'swc'

export function isValidPreferredScrapMethod(raw: unknown): raw is PreferredScrapMethod {
  return raw === 'auto' || raw === 'local' || raw === 'swc'
}

export interface ScrupleProviderBackend {
  readonly kind: 'swc' | 'window'
  getInfo(): Promise<GetInfoResult>
  getBalance(): Promise<GetBalanceResult>
  getBudget(): Promise<GetBudgetResult>
  payScruple(params: PayScrupleParams): Promise<PayScrupleResult>
  lookupPayment(params: LookupPaymentParams): Promise<LookupPaymentResult>
}

export interface WindowScrupleApi {
  getInfo(): Promise<GetInfoResult>
  getBalance(): Promise<GetBalanceResult>
  getBudget(): Promise<GetBudgetResult>
  payScruple(params: PayScrupleParams): Promise<PayScrupleResult>
  lookupPayment(params: LookupPaymentParams): Promise<LookupPaymentResult>
  makeScrupleAddress(params?: { label?: string }): Promise<{ address: string }>
}

declare global {
  interface Window {
    scruple?: WindowScrupleApi
  }
}

export interface PendingScrapRecord {
  idempotencyKey: string
  recipientPubkey?: string
  address: string
  amountGrains: string
  noteId?: string
  memo?: string
  txid?: string
  vout?: number
  status: 'unsure' | 'mempool' | 'confirmed' | 'failed'
  createdAt: number
}

export interface SwcClientLike {
  getInfo(): Promise<GetInfoResult>
  getBalance(): Promise<GetBalanceResult>
  getBudget(): Promise<GetBudgetResult>
  payScruple(params: PayScrupleParams): Promise<PayScrupleResult>
  lookupPayment(params: LookupPaymentParams): Promise<LookupPaymentResult>
  close(): void
}

export interface FirewispProviderOptions {
  /** Current paired SWC URI (e.g. from settings store); read lazily on each call. */
  getSwcUri: () => string | null
  win?: Window | undefined
  storage?: Storage | null
  createClient?: (uri: string) => SwcClientLike
  randomUUID?: () => string
  /** Fast-fail getInfo preflight timeout before pay_scruple over an SWC URI (default 4 s). */
  preflightTimeoutMs?: number
}

class SwcPreflightTimeoutError extends Error {}

const PENDING_SESSION_RECORD = 'fw_scruple_pending_v1'

function defaultUuid(): string {
  const c = typeof crypto !== 'undefined' ? crypto : undefined
  if (c && typeof c.randomUUID === 'function') return c.randomUUID()
  const b = new Uint8Array(16)
  if (c) c.getRandomValues(b)
  b[6] = (b[6]! & 0x0f) | 0x40
  b[8] = (b[8]! & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

export class FirewispScrupleProvider {
  private swcClient: SwcClientLike | null = null
  private swcUri: string | null = null

  constructor(private readonly opts: FirewispProviderOptions) {}

  private win(): Window | undefined {
    return this.opts.win ?? (typeof window !== 'undefined' ? window : undefined)
  }

  private storage(): Storage | null {
    if (this.opts.storage !== undefined) return this.opts.storage
    try {
      return typeof sessionStorage !== 'undefined' ? sessionStorage : null
    } catch {
      return null
    }
  }

  private loadPending(): PendingScrapRecord[] {
    const st = this.storage()
    if (!st) return []
    try {
      const raw = st.getItem(PENDING_SESSION_RECORD)
      const parsed: unknown = raw ? JSON.parse(raw) : []
      return Array.isArray(parsed) ? (parsed as PendingScrapRecord[]) : []
    } catch {
      return []
    }
  }

  private savePending(items: PendingScrapRecord[]): void {
    const st = this.storage()
    if (!st) return
    try {
      st.setItem(PENDING_SESSION_RECORD, JSON.stringify(items.slice(-25)))
    } catch {
      /* Ignore storage quota errors in private browsing */
    }
  }

  /** Pair using an already-inspected SWC URI (never log the URI or secret). */
  connectSWC(swcUri: string): void {
    this.disconnectSWC()
    // Shorter waits than the SWC defaults (45s/90s): a locked wallet or a revoked pairing gets
    // dropped silently (anti-oracle), so the user should see the timeout hint sooner.
    const create =
      this.opts.createClient ??
      ((uri: string) => new SWCClient(uri, { defaultTimeoutMs: 20_000, payTimeoutMs: 35_000 }))
    this.swcClient = create(swcUri)
    this.swcUri = swcUri
  }

  private async preflightSwc(backend: ScrupleProviderBackend): Promise<void> {
    const timeoutMs = this.opts.preflightTimeoutMs ?? 4_000
    let timer: ReturnType<typeof setTimeout> | null = null
    const infoPromise = backend.getInfo()
    // Swallow a late rejection if the timeout wins the race (no unhandled rejection).
    infoPromise.catch(() => {})
    try {
      await Promise.race([
        infoPromise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new SwcPreflightTimeoutError()), timeoutMs)
        }),
      ])
    } catch (e) {
      if (e instanceof SwcPreflightTimeoutError) {
        const secs = Math.round(timeoutMs / 100) / 10
        throw new Error(
          `Wallet did not answer within ${secs} s — check that Scrapper Wallet is unlocked, that the SWC URI in Settings → Wallets & Payment Addresses matches an ACTIVE pairing (Client xxxx… prefix), and that your relays are reachable.`,
        )
      }
      throw e
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  disconnectSWC(): void {
    try {
      this.swcClient?.close()
    } catch {
      /* ignore */
    }
    this.swcClient = null
    this.swcUri = null
  }

  private ensureSwc(): SwcClientLike | null {
    const uri = this.opts.getSwcUri()
    if (!uri) {
      if (this.swcClient) this.disconnectSWC()
      return null
    }
    if (this.swcClient && this.swcUri === uri) return this.swcClient
    try {
      this.connectSWC(uri)
      return this.swcClient
    } catch {
      // Malformed/unsafe URI: fall back to window.scruple (never open a socket to a bad relay).
      this.disconnectSWC()
      return null
    }
  }

  /**
   * Active backend honouring the user's preferred Scrap rail:
   *   - 'auto': 1. paired SWC URI -> 2. window.scruple -> 3. null (static-QR fallback)
   *   - 'local': window.scruple only (never SWC, even when a URI is saved)
   *   - 'swc': paired SWC URI only (null when none — callers must NOT silently fall back)
   */
  getActiveBackend(preferred: PreferredScrapMethod = 'auto'): ScrupleProviderBackend | null {
    const swcBackend = (swc: SwcClientLike): ScrupleProviderBackend => ({
      kind: 'swc',
      getInfo: () => swc.getInfo(),
      getBalance: () => swc.getBalance(),
      getBudget: () => swc.getBudget(),
      payScruple: (p) => swc.payScruple(p),
      lookupPayment: (p) => swc.lookupPayment(p),
    })
    const windowBackend = (ws: WindowScrupleApi): ScrupleProviderBackend => ({
      kind: 'window',
      getInfo: () => ws.getInfo(),
      getBalance: () => ws.getBalance(),
      getBudget: () => ws.getBudget(),
      payScruple: (p) => ws.payScruple(p),
      lookupPayment: (p) => ws.lookupPayment(p),
    })
    if (preferred === 'local') {
      const w = this.win()
      return w && w.scruple ? windowBackend(w.scruple) : null
    }
    const swc = this.ensureSwc()
    if (swc) return swcBackend(swc)
    if (preferred === 'swc') return null
    const w = this.win()
    if (w && w.scruple) return windowBackend(w.scruple)
    return null
  }

  /**
   * Sends a Scrap with safe idempotency tracking.
   * Caller MUST show "On its way (reconciling…)" on status === "unsure" and MUST NOT publish a
   * kind:9323 receipt until status resolves to "mempool" or "confirmed".
   */
  async sendScrap(params: {
    recipientPubkey?: string
    address: string
    amountGrains: string
    maxFeeGrains?: string
    noteId?: string
    memo?: string
    idempotencyKey?: string
    preferred?: PreferredScrapMethod
  }): Promise<PendingScrapRecord> {
    const backend = this.getActiveBackend(params.preferred ?? 'auto')
    if (!backend) {
      throw new SWCRpcError(
        'NOT_IMPLEMENTED',
        params.preferred === 'swc'
          ? 'No SWC URI configured — Scrap method is set to Scruple Wallet Connect (SWC), which never falls back to window.scruple. Check Settings → Wallets & Payment Addresses.'
          : params.preferred === 'local'
            ? 'No local Scrapper Wallet extension detected (window.scruple unavailable).'
            : 'No SWC or window.scruple provider active',
      )
    }
    // Fast-fail preflight: one short getInfo over the SWC client. get_info works while a
    // 0.1.4+ wallet is locked, so this catches stale/revoked pairings (Client xxxx… mismatch),
    // listener-off and unreachable relays in ~4 s instead of waiting the 35 s pay timeout.
    if (backend.kind === 'swc') {
      await this.preflightSwc(backend)
    }
    const idempotencyKey = params.idempotencyKey ?? (this.opts.randomUUID ?? defaultUuid)()
    const res = await backend.payScruple({
      idempotency_key: idempotencyKey,
      address: params.address,
      amount_grains: params.amountGrains,
      max_fee_grains: params.maxFeeGrains,
      note_id: params.noteId,
      recipient_pubkey: params.recipientPubkey,
      memo: params.memo,
    })
    const record: PendingScrapRecord = {
      idempotencyKey,
      recipientPubkey: params.recipientPubkey,
      address: params.address,
      amountGrains: res.amount_grains,
      noteId: params.noteId,
      memo: params.memo,
      txid: res.txid,
      vout: res.vout ?? 0,
      status: res.status, // strictly "mempool" | "unsure" per swc-spec v0.1.0
      createdAt: Date.now(),
    }
    if (record.status === 'unsure') {
      const list = this.loadPending().filter((x) => x.idempotencyKey !== idempotencyKey)
      list.push(record)
      this.savePending(list)
    }
    return record
  }

  /** Look up / reconcile a payment via the active provider. */
  async lookupPayment(params: LookupPaymentParams, preferred?: PreferredScrapMethod): Promise<LookupPaymentResult> {
    const backend = this.getActiveBackend(preferred ?? 'auto')
    if (!backend) {
      throw new SWCRpcError('NOT_IMPLEMENTED', 'No SWC or window.scruple provider active')
    }
    return backend.lookupPayment(params)
  }

  /** Poll lookup_payment for an "unsure" Scrap until it resolves or attempts run out. */
  async reconcileUnsure(
    idempotencyKey: string,
    onUpdate: (rec: LookupPaymentResult) => void,
    {
      intervalMs = 4_000,
      maxAttempts = 15,
      preferred,
    }: { intervalMs?: number; maxAttempts?: number; preferred?: PreferredScrapMethod } = {},
  ): Promise<LookupPaymentResult | null> {
    const backend = this.getActiveBackend(preferred ?? 'auto')
    if (!backend) return null
    for (let i = 0; i < maxAttempts; i++) {
      let res: LookupPaymentResult
      try {
        res = await backend.lookupPayment({ idempotency_key: idempotencyKey })
      } catch {
        // Transient lookup failure: keep polling until attempts run out.
        await new Promise((r) => setTimeout(r, intervalMs))
        continue
      }
      onUpdate(res)
      if (res.status === 'mempool' || res.status === 'confirmed' || res.status === 'failed') {
        this.savePending(this.loadPending().filter((x) => x.idempotencyKey !== idempotencyKey))
        return res
      }
      await new Promise((r) => setTimeout(r, intervalMs))
    }
    return null
  }

  getUnreconciledScraps(): PendingScrapRecord[] {
    return this.loadPending().filter((x) => x.status === 'unsure')
  }
}
