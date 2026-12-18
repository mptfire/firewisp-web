# Senior Dev Review — Fire Wisp Lightning-First Security & Privacy Audit Plan (v2)

**Role:** Senior Dev reviewer. **This is a plan-review task — do not run the audit yet.**

## Goal
Review the attached v2 audit plan (`firewisp-security-audit-plan-2026-12-18.md`) and make it **more focused**, with the **Lightning parts first** — we are facing repeated Lightning/zap errors lately (Primal invoice `description_hash` failures, Sidecar WebLN `no active sidecar account`, NWC/WebLN fallback gaps, double-click billing, GrinderZap, zap receipt verification). Return a tightened, execution-ready Lightning-first audit plan.

## Context you are given (all in this drop)
- `00-HANDOVER.md` — this brief + context + return format.
- `01-AUDIT-PLAN-v2.md` — current draft plan (security-audit skill, full audit mode, Lightning-first focus).
- `02-RESEARCH-NOTES.md` — web/spec research already gathered: NIP-57 text, Primal issue #19 + our live probes, NIP-47 spec/error codes/encryption, WebLN error classes, Sidecar WebLN behaviour, Alby/Minibits provider behaviours.
- `03-LIGHTNING-SURFACE-MAP.md` — code map, flows, recent fixes and proposed Lightning ledger seed units/hypotheses (unverified).
- `04-LIGHTNING-CORE-DIFF.patch` — diff (`db4aaed..71946c8`) of core Lightning libs/components.
- `05-RUN1-CONTEXT.md` — prior audit run-1 summary (28 findings, 16 deferred; wallet/zap runtime flow was deferred) so you know what is already covered/deferred.
- `06-EDGE-API-NOTES.md` — Caddy/deploy edge facts relevant to Lightning price endpoint and CSP/build-commit parity.

## Locked owner decisions (do not override)
- All audit subagents use **GLM-5.3 Flash** (`delegate_to_worker`) and **max 3 subagent instances at a time** (waves of ≤3).
- Audit is **Lightning-first**; rest of app only after Lightning pass (or explicitly deferred).
- Host has **no OS-enforced execution sandbox**: `security-audit` execution policy = static/source-first only; dynamic claims become `needs_validation` with safe validation plans. No live probing inside skill workflow.
- Prior run-1 is evidence input, never coverage.
- Senior Dev reviews/sharpens this plan **before** any audit run starts.

## What to deliver (Required return packet)
1. `STATUS`: `DONE` | `BLOCKED`
2. **Revised focused audit plan** (Lightning-first): final in/out scope (files/symbols), prioritised Lightning findings/risk questions, wave structure (≤3 concurrent GLM-5.3 Flash workers), invocation budget cap recommendation + reserves, profile (`scoped` vs `standard`) recommendation.
3. **Coverage-ledger seed** for Lightning units (`id | surface | boundary | attack class | priority | rationale`), refined from the proposed seed in `03-LIGHTNING-SURFACE-MAP.md` — keep/cut/add units with reasons.
4. **Hunter/verifier briefs** (concise, static-only, no live probes; structured JSON return schema expectations) for Wave 1..N.
5. **Open decisions/additional owner inputs** needed before execution (e.g. NWC wallet type, Sidecar version, provider list, budget approval, live read-only appendix approval).
6. Note any factual corrections to the research or code map.

## Constraints
- Do not use `tech-debt-audit` output in this pass; no broad all-app audit yet; no code changes; no live exploitation, no paid mainnet payments, no production identities/secrets.
- Use full absolute paths when referencing files.
