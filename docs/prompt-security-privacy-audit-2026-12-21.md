# Senior Dev Security & Privacy Audit Request — `firewisp-web` (`c7db4e5..f5654da`)

## Context
Owner has gated the public **GitHub + ngit** push (`T14`, currently held at `c7db4e5`) on a security and privacy audit of the batch currently live on `firewisp.de` (`c7db4e5..f5654da`, 23 commits; 60 files touched, +3,285 / -595).

Private Umbrel Gitea holds the full history at `f5654da`. A flat 10-file review drop is staged at:
`/home/mynameissteve/Downloads/code/firewisp-web-2026-12-21/`

## Audit Scope (Focus Areas)
1. **Local Scheduled Posts Queue (`src/lib/scheduledPosts.ts`, `src/components/Layout.tsx`, `src/components/Composer.tsx`)**
   - **Pre-flagged finding #1 (cross-account leak):** `firewisp_scheduled_posts_v1` in `localStorage` is NOT scoped to an `authorPubkey`. Switching accounts causes Account B's 30 s sweep in `Layout.tsx` to sign and publish Account A's queued post. Confirm severity and specify remediation (account scoping + legacy migration + logout behavior).
   - **Pre-flagged finding #2 (retry storm / nsec guard):** Confirm whether `containsNsecSecret` is enforced before scheduling in `Composer.tsx` and whether `requeueScheduledPost` needs a backoff or max-retry cap.
   - Check multi-tab race conditions (two open tabs running `takeDueScheduledPosts()` simultaneously).
2. **First-Party Emotes & Data Saver / "Links Only" Invariant (`src/components/emotes/EmoteText.tsx`, `src/lib/emotes/nip30.ts`, `src/lib/nostr/customEmotes.ts`)**
   - Verify GHSA #5 IP privacy invariant: third-party `https://` emotes must remain blocked under `inlineMediaPlayback=false` or `mobileDataSaving=true`.
   - **Pre-flagged finding #3:** `isLocalFirstPartyEmoteUrl()` checks `url.startsWith('/emotes/') && !url.startsWith('//')`. Confirm whether hostile NIP-30 `emoji` tags can ever inject `/emotes/../...`, backslashes, or non-HTTPS URLs through `extractNip30EmojiMap` / `customEmotes.ts`.
   - Confirm case-insensitive lookup cannot cause unintended shadowing or prototype lookup bugs (`Map` vs plain object).
3. **In-Session Draft Persistence (`src/lib/store/useComposerUiStore.ts`, `src/components/Composer.tsx`, `src/pages/FeedPage.tsx`)**
   - Confirm `draftText` is strictly scoped by `draftPubkey` and cannot leak between accounts or persist into `localStorage` after logout.
4. **DM / Live-Chat Emoji Map Fix (`src/components/chat/ChatMessageContent.tsx`, `src/pages/LiveStreamPage.tsx`, `src/components/FloatingStreamPlayer.tsx`)**
   - Verify `mergeEmojiMaps` fix for the `.get` crash introduces no XSS, prototype pollution, or remote-image hold-back bypasses.
5. **Video / Mini-Player / YouTube / PiP (`src/components/FloatingStreamPlayer.tsx`, `src/components/FireWispVideoPlayer.tsx`, `src/components/YouTubeCard.tsx`, `src/components/LiveStreamPage.tsx`)**
   - Confirm click-to-load privacy gate, `youtube-nocookie.com` framing, `noopener noreferrer`, and `localStorage` handling (`liveVideoSize` in `useLiveStore.ts`) remain safe.
6. **Notifications Chart & Metric Icons (`src/components/NotificationActivityChart.tsx`, `src/components/NotifMetricIcon.tsx`, `src/lib/nostr/notificationChart.ts`)**
   - Verify zero `dangerouslySetInnerHTML`, no SVG script/style injection, and bounded compute/memory on large notification lists.
7. **UI De-Border / Styling Pass (`FeedPage`, `NotificationsPage`, `SearchPage`, `ListsPage`, `ProfilePage`, `ProfileSidebar`, `SettingsPage`)**
   - Spot-check that removing borders/card wrappers did not drop any security indicators, warning labels, or `aria-` affordances (e.g., private list badges, WoT filters, mute state).

## Out of Scope
- `ROADMAP.md`, `docs/graphics-brief-web-ui-polish.md`, `scripts/convert-android-strings.mjs` (unrelated local WIP / docs).
- Prior closed GHSA/audit batches already released in `c7db4e5`.

## Requested Output
1. Verdict: `APPROVE` (clear to push `T14` to GitHub + ngit) or `HOLD` (list blocking findings with exact `file:line`, severity, and minimal fix).
2. Non-blocking hardening notes (if any) for follow-up.
3. Exact commands/checks performed.
