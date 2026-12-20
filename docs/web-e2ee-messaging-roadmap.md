# Fire Wisp Web (`firewisp.de`) — E2EE Messaging Roadmap (Gates 1–4)

*Owner confirmed: 2026-12-21. Mirrors the Android E2EE Messaging Roadmap (`ROADMAP.md`), trailing Android by ~1 quarter due to browser cryptography and storage trust-boundary trade-offs.*

For **`firewisp.de`**, the web roadmap mirrors the Android architecture—same adapter boundary, same prefixed `ConversationId` scheme, same strict separation from **NIP-53 (`kind:1311`)** live-stream chat—while accounting for two web-specific realities:

1. **`@internet-privacy/marmot-ts` (`0.10.0`) is still explicitly Alpha** ("do not use in production yet"), and `cordn` still has no published independent cryptographic audit as of late 2026.
2. **A browser tab has a weaker trust boundary than Android:** without hardware-backed keystore isolation, any XSS vulnerability or malicious browser extension can read IndexedDB secret material—making strict CSP, zero-`innerHTML` rendering, and bundle isolation critical before MLS ever touches the web client.

> **Repo baseline reconciliations (2026-12-21):**
> - **UI stack:** `firewisp-web` uses **React 19** (`react ^19.1.0`) + TypeScript + Vite 6.
> - **`nostr-tools` upgrade:** `package.json` currently pins `nostr-tools ^2.13.0`; Gate 1 includes upgrading to `2.26.1+` for the latest `nip17` / `nip44` / `nip59` helpers.
> - **CSP `'wasm-unsafe-eval'` note:** `firewisp.de`'s production CSP currently permits `'wasm-unsafe-eval'` in `script-src` for **Bergamot WASM offline translation**. Keeping Gate 2 on pure-TS `@internet-privacy/marmot-ts` ensures E2EE messaging introduces **zero new `'wasm-unsafe-eval'` or `'unsafe-eval'` requirements** and stays decoupled from WASM if Bergamot CSP is narrowed later.

---

## 1. Confirmed `firewisp.de` Web Roadmap

- **Now – Q1 2027 — Gate 1: Adapter Boundary, NIP-17 Hardening & Read-Only Quarantine**
  Ship **NIP-17** (`nostr-tools` `2.26.1+` `nip17` / `nip44` / `nip59` helpers) as the default browser DM inbox behind a shared `MessageTransport` interface. Add multi-relay `kind:10050` warnings (recommending 2–3 NIP-42 `AUTH` relays rather than leaning solely on `wss://auth.nostr1.com`), isolate decrypted DMs in a dedicated IndexedDB database separate from the public relay cache, and keep the entire messaging bundle lazy-loaded so read-only `firewisp.de` visitors pay zero download cost.

- **Q2 2027 — Gate 2: Marmot Experimental Flag (`marmot-ts` Post-Alpha Watch)**
  Wire **`@internet-privacy/marmot-ts`** behind an **explicit opt-in experimental flag** in a separate dynamically imported chunk. Track two exit criteria before moving it from experimental to beta: `marmot-ts` dropping its Alpha warning (with stable `v0.10+` IndexedDB migrations) and evaluating **`marmot-kmp` `3.5.0` JS/`wasmJs`** as an alternate single-engine path shared with Android. Keep **MIP-04** encrypted media off by default until draft stability settles, and explicitly reject `mip04-v1`.

- **Q3 2027 — Gate 3: Cordn Adapter (Opt-In Browser Beta)**
  Integrate Cordn as a **separate** inbox bucket behind `MessageTransport` once an independent cryptographic audit is published and browser client packaging settles (following patterns used by `cordn-web` and `earthly`'s `ts-mls` + ContextVM coordinator setup). Require the coordinator `MetadataDisclosure` prompt before group creation and expose `cordn1…` invite/QR handoffs for pairing with Android or Staircase.

- **Ongoing / Late 2027 Review — Gate 4: Concord Out-of-Scope (External Handoff)**
  Keep **Concord** out of `firewisp.de`. Render a static handoff card pointing users to **Armada** or **Vector**; revisit only once Concord ships forward secrecy, completes an independent audit, and offers a lean web SDK without expanding Fire Wisp's privacy footprint.

---

## 2. Web Engine Decision Gate (Gate 2)

Wait to lock the production web MLS dependency until Q2 2027, comparing these two options once Gate 1 is complete:

| Criterion | **`@internet-privacy/marmot-ts` (`0.10.0`)** | **`marmot-kmp` (`3.5.0` JS / `wasmJs`)** |
|---|---|---|
| **Maturity (Dec 2026)** | Alpha ("do not use in production yet"), breaking schema migrations (e.g., `migrateV09Database` for v0.9 → v0.10) | Newly added JS and `wasmJs` build targets using `mls-kmp 1.6.0` (announced Dec 2026) |
| **Crypto & MLS engine** | Bundled forked `ts-mls` via `@internet-privacy/marmot-ts/mls` (never install a separate `ts-mls`) | Exact same Kotlin `mls-kmp` engine as Fire Wisp Android |
| **CSP impact** | Pure TS/ESM + WebCrypto (`crypto.subtle`) — adds **no** `'wasm-unsafe-eval'` requirement for messaging | `wasmJs` requires `'wasm-unsafe-eval'` in `script-src` and carries a larger binary payload |
| **Browser persistence** | Built-in `@internet-privacy/marmot-ts/databases/indexeddb` (one typed DB per group + account DB) | Requires writing or wrapping a browser storage adapter |
| **Bundle & fit** | Natural fit for Fire Wisp's TS/React 19 web bundle and strict CSP | Worth revisiting for byte-for-byte state/policy parity with Android |

**Default choice for `firewisp.de`:** Start Gate 2 prototyping with **`@internet-privacy/marmot-ts`** behind a feature flag and dynamic `import()`, keeping messaging itself free of any `'wasm-unsafe-eval'` requirement and aligned with existing web builds like Marmota. Keep `marmot-kmp` JS/`wasmJs` as the fallback benchmark if `marmot-ts` stalls in Alpha.

---

## 3. Module Layout & Matching TypeScript Contract

Mirror the Android module boundaries inside `firewisp-web` so Web and Android share the exact same domain model:

```text
src/messaging/
  api/              # MessageTransport interface, sealed states, prefixed ConversationId (zero crypto deps)
  store/            # Isolated IndexedDB databases (never merged into public relay/event cache)
  transports/
    nip17/          # Gate 1: nostr-tools nip17/nip44/nip59 + NIP-42 AUTH inbox handling
    marmot/         # Gate 2: lazy-loaded chunk wrapping @internet-privacy/marmot-ts
    cordn/          # Gate 3: lazy-loaded chunk wrapping ts-mls + ContextVM coordinator transport
  ui/               # Text-first chat components (shared across protocols, zero innerHTML)
```

**Core contract (`src/messaging/api/transport.ts` — proposed Fire Wisp interface matching Android):**

```ts
export type TransportProtocol = "nip17" | "marmot" | "cordn";

// Namespaced IDs prevent cross-protocol merging: "nip17:...", "marmot:...", "cordn:..."
export type ConversationId = `${TransportProtocol}:${string}`;
export type MessageId = string;

export type DeliveryState =
  | "queued"
  | "sending"
  | "sent"
  | "partial"
  | "failed"
  | "rejected_by_signer";

export interface MetadataDisclosure {
  relayOrCoordinator: string;
  exposesSenderPubkey: boolean;
  exposesTimingAndVolume: boolean;
  notes: string;
}

export interface AttachmentRef {
  url: string;
  mimeType: string;
  sizeBytes: number;
  sha256Hex?: string;
  encryptionNonceHex?: string; // required for MIP-04 v2 encrypted Blossom blobs
  mip04Version?: "mip04-v2";   // explicitly exclude mip04-v1
}

export interface ConversationSummary {
  id: ConversationId;
  protocol: TransportProtocol;
  title: string;
  memberPubkeys: string[];
  isAdmin: boolean;
  unreadCount: number;
  lastMessagePreview?: string;
  lastTimestampSec: number;
  securityWarning?: string;
  disclosure?: MetadataDisclosure;
}

export interface DecryptedMessage {
  id: MessageId;
  conversationId: ConversationId;
  senderPubkey: string;
  text: string; // rendered as plain text + safe parsed links only
  safeAttachmentRefs: AttachmentRef[];
  replyToId?: MessageId;
  createdAtSec: number;
  deliveryState: DeliveryState;
}

export type SendResult =
  | { status: "accepted"; messageId: MessageId; relayCount: number }
  | { status: "signer_rejected" }
  | { status: "retryable_error"; reason: string }
  | { status: "permanent_error"; reason: string };

export interface TransportHealth {
  connectedEndpoints: number;
  degradedEndpoints: number;
  pendingOutboundCount: number;
  lastSyncEpochSec: number | null;
  warning?: string;
}

export interface MessageTransport {
  readonly protocol: TransportProtocol;
  getHealth(): TransportHealth;
  subscribeConversations(cb: (items: ConversationSummary[]) => void): () => void;
  subscribeMessages(
    conversationId: ConversationId,
    cb: (items: DecryptedMessage[]) => void,
    limit?: number,
  ): () => void;
  start(accountPubkeyHex: string): Promise<void>;
  stop(): Promise<void>;
  catchUp(): Promise<void>;
  sendText(
    conversationId: ConversationId,
    text: string,
    replyToId?: MessageId,
  ): Promise<SendResult>;
  markRead(conversationId: ConversationId): Promise<void>;
}

export interface GroupCapableTransport extends MessageTransport {
  createGroup(
    title: string,
    memberPubkeys: string[],
    coordinatorHint?: string, // ignored by Marmot; required by Cordn
  ): Promise<ConversationId>;
  addMembersAtomic(conversationId: ConversationId, memberPubkeys: string[]): Promise<void>;
  removeMember(conversationId: ConversationId, memberPubkey: string): Promise<void>;
  leaveGroup(conversationId: ConversationId): Promise<void>;
  exportEncryptedBackup(passphrase: string): Promise<Uint8Array>;
}
```

---

## 4. Protocol-Specific Web Specs

### Gate 1 — NIP-17 (`src/messaging/transports/nip17/`)
- **Library:** Use `nostr-tools` (`2.26.1+` upgrade from `2.13.0`) `nip17` (`wrapEvent`), `nip44`, and `nip59` helpers rather than custom crypto. Keep `wrapEvent` output strictly compliant with `kind:1059` gift wraps (note that some non-standard relays reject spec-compliant ephemeral-key gift wraps—handle per-relay `OK` failures gracefully and report `partial` delivery).
- **Multi-relay `kind:10050` policy:** Prompt users with fewer than 2 NIP-42 `AUTH` relays (e.g., relying solely on `wss://auth.nostr1.com`) to add 1–2 backup relays.
- **Signer handling:** Catch `NIP-07` extension denials and `NIP-46` bunker timeouts explicitly and return `{ status: "signer_rejected" }` instead of bubbling unhandled rejections.
- **Media parity:** Keep Fire Wisp's **Inline Links only** mode enforced by default so viewing a DM never leaks IP addresses or fetch timestamps to remote servers.
- **Thread labeling:** Mark every NIP-17 conversation **"Standard Nostr DM (no forward secrecy)"** and warn when adding more than ~10 participants.

### Gate 2 — Marmot (`src/messaging/transports/marmot/`)
- **Dynamic loading:** Load `@internet-privacy/marmot-ts` strictly via `import()` only when a signed-in user enables the experimental Marmot tab—never include it in the initial landing bundle.
- **Client & `clientId` lifecycle:** Instantiate `MarmotClient` with Fire Wisp's `EventSigner`, a `NostrNetworkInterface` wrapper over Fire Wisp's relay pool, the `@internet-privacy/marmot-ts/databases/indexeddb` adapter, and a persisted 32-byte random hex `clientId` (64 lowercase hex chars for `kind:30443` key package `d`-tags; arbitrary device labels are rejected).
- **Cross-tab safety (browser-specific critical guard):** Use the browser **Web Locks API** (`navigator.locks.request("firewisp-mls-<pubkey>", ...)`) around commit publishing, `group.ingest`, and key-package rotation. Without a tab lock, two open `firewisp.de` tabs can process the same `kind:445` event concurrently, advance conflicting MLS epochs, and fork the local group state.
- **Imports hygiene:** Import all MLS primitives exclusively from `@internet-privacy/marmot-ts/mls`, never from a standalone `ts-mls` package.
- **Media (MIP-04):** Keep encrypted media behind a secondary capability flag while `MIP-04` remains draft/optional. When enabled, accept only `mip04-v2` (ChaCha20-Poly1305 with a fresh random 12-byte nonce passed in the NIP-92 `imeta` `n` tag) and reject `mip04-v1`. Decrypt in memory into short-lived `blob:` URLs revoked immediately on thread unmount.
- **Signer expectation:** Warn `NIP-07` / `NIP-46` users before onboarding that MLS leaf-node keys and `kind:30443` key-package private keys live locally in this browser's IndexedDB—switching browsers or clearing site data drops access to that device's MLS slot until paired or re-invited.

### Gate 3 — Cordn (`src/messaging/transports/cordn/`)
- **Coordinator transport:** Talk to Cordn coordinators (such as `newlay`'s embedded delivery service or a standalone coordinator) over WebSocket Nostr relays using ContextVM/MCP envelopes, matching the architecture used in `earthly` and `cordn-web`.
- **Browser UX parity with Android:** Show the `MetadataDisclosure` modal before group creation, invite the initial roster in one atomic commit, emit a `cordn1…` link/QR for members missing a key package, and never auto-fetch unencrypted remote attachments.
- **Audit gate:** Hold Cordn behind an experimental badge on `firewisp.de` until an independent cryptographic audit is published.

### Gate 4 — Concord Handoff
- Zero Concord code in `firewisp.de`. Detect Concord invite links in notes/profiles and display an outbound link card for **Armada** or **Vector**.

---

## 5. Web Security, CSP & Storage Spec

`firewisp.de` already emphasizes zero telemetry and strict browser hardening. Extending that posture to E2EE messaging requires these rules:

| Surface | Concrete Requirement |
|---|---|
| **CSP `script-src`** | Keep `'self'` + strict SHA-384 SRI hashes; **no** `'unsafe-eval'`. Keep messaging free of any `'wasm-unsafe-eval'` requirement while on pure-TS `marmot-ts` / `ts-mls` (existing `'wasm-unsafe-eval'` on `firewisp.de` is strictly for Bergamot offline translation). |
| **CSP `connect-src`** | Restrict to configured `wss://` relays and user-approved Blossom servers when encrypted media is turned on. |
| **CSP `img-src` / `media-src`** | Allow `blob:` only if MIP-04 encrypted media preview is enabled; keep external remote image URLs blocked behind click-to-load / **Inline Links only**. |
| **DOM / Trusted Types** | Zero `innerHTML`, zero raw HTML rendering for `DecryptedMessage.text`, zero `data:text/html` frames. Sanitize external link schemes strictly to `https://` (or recognized `nostr:` / `cordn1` app links). |
| **IndexedDB isolation** | Dedicated database prefix per protocol + pubkey (e.g., `fw-msg-nip17-<pk>`, `fw-msg-marmot-<pk>` using `indexedDBDatabase`), never mixed into Fire Wisp's public event cache. Request `navigator.storage.persist()` with clear fallback warning if denied (browsers may evict idle IndexedDB). |
| **Sign-out & shared machines** | Provide an explicit **"Lock / Wipe local messaging state"** action that calls `indexedDB.deleteDatabase(...)` for all `fw-msg-*` stores, rotates/clears active Web Locks, and revokes any active `blob:` object URLs. |
| **Browser security caveat** | Display a concise trust note on MLS onboarding: *browser-stored MLS keys are best-effort; use Fire Wisp Android (`app.firewisp.de`) for stronger OS keystore isolation.* |

---

## 6. Verification & Acceptance Gates

| Gate | Automated Tests (CI / Playwright) | Manual / Cross-Platform Interop |
|---|---|---|
| **Gate 1 (NIP-17)** | Malformed `kind:1059`/`kind:13` payloads discarded cleanly; `NIP-07` reject returns `signer_rejected`; public cache contains zero unwrapped DM rows; CSP violations = 0 in headless Chromium & Firefox | 1:1 round-trip between `firewisp.de`, **Fire Wisp Android**, **Amethyst**, and **Coracle** with `auth.nostr1.com` absent |
| **Gate 2 (Marmot)** | Multi-tab Playwright test verifying Web Lock serialization (two tabs open receiving simultaneous `kind:445` commits); `migrateV09Database`-style upgrade test; `mip04-v1` rejection; dynamic chunk absent from landing page network trace; `blob:` URL revocation check | 3-client group chat mixing `firewisp.de` (Chromium + Firefox), **Fire Wisp Android**, and **White Noise**—test invite, remove, offline catch-up, and tab reload |
| **Gate 3 (Cordn)** | Atomic single-commit invite with 1 missing key package emits `cordn1…` fallback; coordinator disconnect/reconnect; `MetadataDisclosure` modal required before creation; clean wipe on sign-out | Interop group chat + encrypted Blossom file against **Cordn app** / **Staircase** / **cordn-web** on a self-hosted `newlay` coordinator |

---

## 7. Immediate First Sprint (2–3 Days)

1. Upgrade `nostr-tools` (`^2.13.0` → `2.26.1+`), add `src/messaging/api/transport.ts` mirroring the Android Kotlin contract, and move existing NIP-17 DM logic into `src/messaging/transports/nip17/` behind a dedicated `fw-msg-nip17-<pk>` IndexedDB database.
2. Add the single-relay `kind:10050` warning banner (e.g., if only `wss://auth.nostr1.com` is listed) and confirm headless CSP + Trusted Types pass with zero violations and no messaging bytes pulled onto the unauthenticated landing page.
3. Set up a standalone `/experimental/marmot` Vite build check with `@internet-privacy/marmot-ts` pinned strictly to an exact version (`0.10.0`) to measure gzipped chunk size, confirm zero `'unsafe-eval'` / `'wasm-unsafe-eval'` requirement in the messaging chunk, and validate Web Lock cross-tab ingest before opening Gate 2 UI work.
