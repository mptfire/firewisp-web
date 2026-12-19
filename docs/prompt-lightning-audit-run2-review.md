<!-- Senior-dev review prompt for the completed Lightning audit run-2 (2026-12-19). Handover drop: ~/Downloads/code/firewisp-lightning-audit-2026-12-19/ -->

# Senior Dev Review Prompt — Fire Wisp Lightning Audit run-2 (copy-paste)

You are the Senior Dev reviewing the completed Lightning-scope security audit run-2 for Fire Wisp (firewisp.de web client, React 18 + zustand + nostr-tools 2.26.1), then signing off the remediation plan. This is an AUDIT REPORT REVIEW + REMEDIATION SIGN-OFF — the coding agent must not write remediation code until you approve.

## Context
- Repo `/home/mynameissteve/.zcode/workspace/default/firewisp-web`, source pin `68fdbd54` (Lightning files unchanged through live HEAD `416da14`).
- Audit profile `scoped` Lightning-only; budget 24/24 planned (26 hard cap), GLM-5.3 Flash. Static source analysis only (no target execution).
- Outcome: **45 confirmed** (15 medium · 22 low · 8 informational), **1 rejected**, **1 needs_validation**; no critical/high.
- All three gates passed: `validate-findings.cjs` PASS (47 findings valid), `validate-coverage-ledger.cjs` PASS (18 units), Phase-5 record verifiers RV1/RV2 pass, Final-Clean Critic pass.

## Files to read (in this drop, flat)
- `firewisp-audit-00-HANDOVER.md` — brief + decisions needed + required return packet
- `firewisp-audit-01-REPORT.md` — main report
- `firewisp-audit-02-FINDINGS-DETAIL.md` — per-record verifier output + evidence + smallest fix
- `firewisp-audit-03-NEEDS-VALIDATION.md` — the 1 needs_validation record + owner-observable live facts
- `firewisp-audit-04-findings.json` / `05-coverage-ledger.json` — machine records (schema-validated)
- `firewisp-audit-06-FINDINGS-SUMMARY.md` — one-line sign-off sheet (severity · unit · verifier · title · smallest fix)
- `firewisp-audit-07-VERIFICATION-EVIDENCE.md` — validators, RV1/RV2/FC sign-offs, budget, live appendix probes

## Your tasks
1. Sanity-check the outcome and severity calibration against `01`/`02`/`06`: any record you would re-grade (especially the 15 mediums), drop, or escalate?
2. Verify the audit's structural claims (coverage of LB-1..LB-12, deferred non-Lightning surfaces, rejected record, needs_validation record) against `05`/`07`.
3. Review the suggested remediation batches A–F in `00-HANDOVER.md`; approve, reorder, trim, or add. Flag anything that must be a hard requirement vs nice-to-have.
4. Decide: (a) needs_validation record — run fixture now or defer; (b) rejected record — accept rejection; (c) `/assets/*` true-404 Caddy fix — same pass or separate; (d) confirmation code-review/Linus-review runs on the remediation diff before deploy/public sync.
5. Return the required return packet:
   - `STATUS`: APPROVE | REQUEST-CHANGES | BLOCKED
   - severity agreement/adjustments
   - remediation batch approval
   - decisions (a)–(d)
   - anything required before the remediation session starts

Constraints: review only (no remediation code yet); static audit evidence only; Gitea-first, public sync only with explicit owner approval; remediation scope Lightning-only (non-Lightning surfaces stay in run-3).
