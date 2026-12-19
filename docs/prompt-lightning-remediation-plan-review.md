<!-- Senior-dev review prompt for the Lightning audit run-2 remediation plan (2026-12-19). Drop: ~/Downloads/code/firewisp-remediation-plan-2026-12-19/ -->

# Senior Dev Review Prompt — Fire Wisp Lightning Remediation Plan (copy-paste)

You are the Senior Dev reviewing the proposed remediation plan for the Fire Wisp Lightning audit run-2 (firewisp.de web client, React 18 + zustand + nostr-tools 2.26.1). This is a PLAN REVIEW — the coding agent must not write remediation code until you approve.

## Context
- Audit run-2 is complete: 45 confirmed (15 medium / 22 low / 8 informational), 1 rejected, 1 needs_validation; validators PASS; FC sign-off pass; your REQUEST-CHANGES notes were actioned (rev 2: BOLT-11 recoverable-ECDSA wording, LB-5→B / LB-3→F, headline softened, order C→B→A→D→E→F, lb7.zapmodal marked must-fix).
- Repo `/home/mynameissteve/.zcode/workspace/default/firewisp-web`, HEAD = Gitea = live `f301075`; Lightning files byte-identical to the audit pin `68fdbd54`.
- No remediation code written yet.

## Files to read (this drop, flat)
- `firewisp-remed-00-HANDOVER.md` — brief, decisions needed, return packet
- `firewisp-remed-01-PROPOSED-PLAN.md` — plan (phases, per-batch scope)
- `firewisp-remed-02-BATCH-C-DETAIL.md` — Batch C change plan (first batch; file:line + tests)
- `firewisp-remed-03-FINDINGS-TO-BATCH.md` — all 45 confirmed findings mapped to batches
- `firewisp-remed-04-TESTS-GATES-REVIEW.md` — tests, gates, deploy/review flow, out-of-scope, risks
- `firewisp-remed-06-NEW-BUG-chat-image-upload.md` — new owner-reported bug (E2E DM image paste upload fails; diagnosis + fix options)

## Your tasks
1. Review sequencing/scope: batches C → B → A → D → E → F as one review-gated series with deploy + GitHub/ngit held until the remediation diff passes code-review/Linus-review — approve or adjust.
2. Review Batch C in detail (`02`): approve the 8 changes as specified or adjust design choices — C1 reset vs key remount, C3 WeBLN 60s timeout + outcome-unknown messaging, C4 close-block/pending-state guard, C5 onPaid(sats), C6 QR busy gate, C7 hasWebln re-check, C8 SPA Link.
3. Decide BOLT-11 signature (LB-4): verify 65-byte recoverable ECDSA (recover pubkey vs tag-19), or document wallet-side reliance + reject all-zero signatures only.
4. Confirm SWC backup stays deferred (separate privacy review) and Caddy `/assets/*` + `/wasm/*` 404 stays a separate edge change with owner approval/rollback.
5. Decide the new chat-image-upload bug: include in remediation (which batch) or own commit; which fix option (octet-stream-capable server for encrypted blobs / fallback prompt / E2E default off / error wording).
6. Confirm the deploy gate: implement → gates (typecheck, vitest memory-capped, gitleaks) → code-review + Linus-review on the remediation diff → then deploy (Gitea first, GitHub/ngit only on explicit owner approval).

Return the packet:
1. STATUS: APPROVE | REQUEST-CHANGES | BLOCKED
2. sequencing/scope decision
3. Batch C approval/adjustments
4. BOLT-11 signature decision
5. confirmations: SWC backup deferred, Caddy 404 separate
6. new-bug: batch/commit + preferred option
7. deploy gate confirmation
8. anything required before the remediation session starts

Constraints: plan review only; no code yet; static evidence only; remediation scope = Lightning surfaces only; no new dependencies.
