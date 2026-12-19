# Senior Dev Review Prompt — Fire Wisp Notifications Diagnosis + Fix Plan (2026-12-19)

Handover drop: `/home/mynameissteve/Downloads/code/firewisp-notifications-2026-12-19/` (9 files, flat).

## Context
- Owner reports: (1) "JL reposted your note" is wrong — JL reposted a reply the owner was mentioned in (NIP-18 mention inheritance; live-verified target author ≠ owner); (2) reaction notifications for thread notes the owner was mentioned in — owner wants them kept, correctly labeled; (3) Scrap notifications (kind:9323, `#p` = recipient per NIP-A3 draft) never appear — kind missing from `buildNotificationsInboxQuery` (`src/lib/nostr/publishOutbox.ts:273`).
- Labels are kind-only and duplicated across three surfaces: `NotificationsPage.tsx:295-310`, `Layout.tsx:488-514` (sidebar alerts), `MiniCompanionPage.tsx:505-520`.

## Review task (plan review only — no implementation yet)
1. Verify F-N1…F-N7 in `01-DIAGNOSIS.md` against source (files listed in the handover).
2. Check `02-INVENTORY.md` completeness (missed kinds/edge cases: kind 16, split zaps, 1111 uppercase tags, gift-wrap exclusion).
3. Decide core approach from `04-OPTIONS-ANALYSIS.md` (A client target-author resolution + label matrix; B marker heuristic; C relay fetch enhancement; D vague labels; E subscription split by #e; F relay-side — rejected).
4. Decide D1–D6 (core approach; relabel-vs-drop for repost-of-mention; reaction wording; Scrap wording + optional toggle; three-surface scope; profile-zap wording).
5. Sharpen helper API + label matrix + tests in `05-PROPOSED-PLAN.md`.
6. Return packet: `STATUS` (APPROVE | REQUEST-CHANGES | BLOCKED), D1–D6 decisions with rationale, plan corrections (file:line), final approved label matrix, additions for the implementation packet.

Constraints: static review only; thread-mention notifications kept per owner; three surfaces must not diverge; implementation = one commit + deploy.sh gates after approval.
