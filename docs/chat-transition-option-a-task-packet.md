# Task Packet: Smooth Feed ↔ Chat transition — Option A (locked left rail + cross-fade)

Target repo: `/home/mynameissteve/dev/firewisp-web`
Executor: implementation developer (agy or pi)
Plan basis: `/home/mynameissteve/Blitzwolf/dev/notes/firewisp-chat-transition-review-2026-12-30.md`

## Objective
Eliminate the visual jump when navigating between Feed (`/`) and Chat (`/chat`, `/chat/:peerPubkey`, `/messages`, `/messages/:peerPubkey`), and Settings (`/settings`):
1. Left sidebar left edge never moves horizontally on non-theater routes.
2. No scrollbar-gutter horizontal shift.
3. Workspace + Pane 3 cross-fade over ~180ms on the compositor (no giant `<main>` texture snapshot; left rail stays pixel-frozen).
4. Never snapshot the `Loading…` Suspense fallback into a View Transition.
5. Fallback cleanly (instant navigation or simple CSS fade, NO broken half-transition) when View Transitions API is unsupported, `prefers-reduced-motion: reduce` is set, or navigation targets `/mini*` / theater live routes.

## Owner decision baked into this packet (confirm before running)
- **Frame choice:** consistent **`max-w-[1560px]`** for all non-theater routes (keeps current Feed 100% unchanged; bounds Chat/Settings on ultrawide to centered 1560px). Do NOT switch Feed to `max-w-none` edge-to-edge. (1680px only if owner explicitly overrides.)
- **Optional T6 (Feed scroll restore):** included below; drop only if owner declines.

## READ FIRST (before editing)
- `/home/mynameissteve/dev/firewisp-web/src/components/Layout.tsx` (lines 95–120, 200–245, 330–345, 700–765, 795–1015, 1385–1560, 1645–1700, 1805–1890)
- `/home/mynameissteve/dev/firewisp-web/src/App.tsx` (lines 1–70 and 435–480)
- `/home/mynameissteve/dev/firewisp-web/src/pages/MessagesPage.tsx` (line 2966 root container)
- `/home/mynameissteve/dev/firewisp-web/src/styles/motion.css` and `src/index.css` (`@layer base` near line 104)
- `/home/mynameissteve/dev/firewisp-web/scripts/deploy.sh`

## Known traps (verified against installed `react-router` 7.18.6 + React 19)
- `<NavLink viewTransition>` / `navigate(to, { viewTransition: true })` is a **NO-OP under `<BrowserRouter>`** (declarative mode; type docs say `[modes: framework, data] n/a`). Do NOT rely on it.
- `<BrowserRouter>` default wraps state updates in `React.startTransition`, which defers DOM commit out of a manual `startViewTransition(() => flushSync(...))` callback. `BrowserRouter` supports `useTransitions={false}` for synchronous commits, **but** using it globally makes uncached lazy routes flash `Loading…` immediately. Mitigate by preloading the target route's chunk before starting `startViewTransition`.
- Do NOT put `view-transition-name` on `<main>` — Feed `<main>` can be 20,000px+ tall and snapshots as one huge layer. Put `view-transition-name: fw-left-rail` ONLY on the desktop left `<aside>`; elements with a `view-transition-name` are automatically excluded from their parent's `root` snapshot.
- Keep `view-transition-name` values unique in the document (duplicate names make `startViewTransition` throw `InvalidStateError`).

## Implementation steps

### T1 — Shared lazy-page preload registry + `preloadMessagesPage`
- In `src/App.tsx`, hoist the MessagesPage import to a named cached loader:
  `const loadMessagesPage = () => import('./pages/MessagesPage').then((m) => ({ default: m.MessagesPage }))`
  `const MessagesPage = lazy(loadMessagesPage)`
  Export a `preloadMessagesPage(): Promise<unknown>` from a small module (e.g. `src/lib/routePreload.ts` exporting the cached promise so both `App.tsx` and `Layout.tsx` can call it without circular imports — importing `App.tsx` from `Layout.tsx` is circular and forbidden).
- Also expose `preloadSettingsPage()` (and/or generic `preloadRouteForPath(to: string)`) in that same `src/lib/routePreload.ts` so transitions into Settings (also lazy) never snapshot `Loading…`. Note: `SettingsPage` `lazy()` in `App.tsx` must reuse the exact same loader promise factory.
- Prefetch on Chat and Settings nav entry points in `Layout.tsx` via `onPointerEnter`, `onFocus`, and `onTouchStart` (desktop `NavLink` list ~line 927, slim-rail links, mobile bottom nav ~line 1663, drawer links ~lines 1817–1884). Passive `void preload()` — never throw into event handlers (`.catch(() => {})`).
- Also warm `MessagesPage` on browser idle after initial mount (`requestIdleCallback` with `{ timeout: 3000 }` fallback `setTimeout(..., 2000)` in `App.tsx`, cleanup on unmount), so normal first clicks after a couple seconds never hit a network wait.

### T2 — Consistent non-theater shell max-width + scrollbar gutter
- In `Layout.tsx` `liveShellMaxWidth` (~line 332):
  - Keep the `isTheaterMode` branches 100% unchanged (`max-w-[1680px]` / `max-w-none` / `liveShellStyle`).
  - For `!isTheaterMode`, return `'max-w-[1560px]'` for all non-theater routes (replaces the `isStudioRoute ? 'max-w-none' : ... max-w-[1440px]` branching).
  - Remove the now-dead `isStudioRoute` reference here only (keep `isStudioRoute` for `isSlimRail` / `hideRightSidebar` if still used — check all usages before removing any variable; `isStudioRoute` is still used in `hideRightSidebar`).
- Keep `transition-[max-width]` on the shell div harmless (it will now never change between non-theater routes).
- In `src/index.css` inside `@layer base` (or `:root`):
  - Add `html { scrollbar-gutter: stable; }` so window scrollbar space is constant whether document scrolls (Feed) or not (Chat).

### T3 — View Transition CSS in `src/styles/motion.css`
Inside `@media (prefers-reduced-motion: no-preference)`:
- `::view-transition-old(root)` → `animation: fw-vt-out 180ms ease-out both; mix-blend-mode: normal;`
- `::view-transition-new(root)` → `animation: fw-vt-in 180ms ease-out both; mix-blend-mode: normal;`
- Define `@keyframes fw-vt-out` (`opacity: 1` → `opacity: 0`) and `@keyframes fw-vt-in` (`opacity: 0` → `opacity: 1`).
- Freeze left rail group and disable group interpolation:
  `::view-transition-group(fw-left-rail) { animation: none; }`
  `::view-transition-old(fw-left-rail), ::view-transition-new(fw-left-rail) { animation: none; mix-blend-mode: normal; }`
- Keep `prefers-reduced-motion: reduce` path untouched (no VT CSS active).

### T4 — Central transition navigation helper (BrowserRouter-compatible)
Create `src/lib/routeTransition.ts` exporting `runRouteTransition(opts)` / `navigateWithTransition`:
1. Eligibility check — skip transition (plain `navigate(to, opts)`) when ANY holds:
   - `typeof document === 'undefined'` or `typeof document.startViewTransition !== 'function'`
   - `window.matchMedia('(prefers-reduced-motion: reduce)').matches`
   - target path starts with `/mini` or is theater/live route (`/live` with theater active — simplest safe exclusion: skip any target starting with `/live` and skip when current path starts with `/live` or `/mini`)
   - a transition is already in flight (track module-level `activeTransition` promise; skip overlapping VT and do plain `navigate`, or chain — never overlap).
2. Await chunk preload for lazy destination (at minimum `preloadMessagesPage()` for `/chat` & `/messages` prefixes, `preloadSettingsPage()` for `/settings`). If preload rejects, still navigate normally (normal Suspense handles it) — never block navigation on preload failure.
3. Run transition:
   - Add `data-fw-vt="running"` on `document.documentElement` (optional hook for CSS/debugging); remove in `.finally()`.
   - Call `const vt = document.startViewTransition(() => { flushSync(() => { navigate(to, options) }) })` (import `flushSync` from `react-dom`, typed natively in TS `lib.dom.d.ts` — no `any` casts for `startViewTransition` needed beyond the standard DOM type).
   - Clean up `activeTransition` and `data-fw-vt` on `vt.finished.catch(() => {})` (always `.catch` — `finished` rejects if skipped).
4. `<BrowserRouter useTransitions={false}>` in `src/App.tsx` is the required companion so `history.listen` commits synchronously inside `flushSync`. Verify in POC that non-transitioned lazy navigations never regress (T1 idle/hover preloading plus helper preload for all transitioned paths prevents `Loading…` inside VT; for any other uncached lazy route, normal Suspense fallback behavior is acceptable as before — verify visually in POC and record result).
5. Wire navigation entry points between Feed / Chat / Settings / workspace shell routes to use `navigateWithTransition`:
   - Desktop `NavLink` items and slim-rail links and mobile bottom nav in `Layout.tsx`: replace `to` + default link click ONLY where needed — cleanest pattern without breaking middle-click/Cmd-click/open-in-new-tab: keep `<NavLink>`/`<Link>` as real anchors with `href`, and use `onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return; e.preventDefault(); void navigateWithTransition(to) }}` (after `scrollTopIfCurrent(e, to)` if same path, which should skip VT and do existing smooth scroll-to-top).
   - Make sure `/` Feed link (logo click + Feed nav item) and `/chat` Chat links are covered on both desktop and mobile. Cover internal deep-links into `/chat/...` / `/messages/...` where straightforward (e.g. shared `useChatTransitionNavigate` hook), without rewriting unrelated components.

### T5 — Left rail `view-transition-name` + sticky/slim checks
- On the desktop `<aside>` in `Layout.tsx` (line ~802, `data-testid={isSlimRail ? 'chat-slim-app-rail' : 'desktop-app-sidebar'}`), add `style={{ viewTransitionName: 'fw-left-rail', ... }}` (merge any existing style prop — currently none on this aside; React 19 supports `viewTransitionName` CSS property). Apply it on both normal and slim rail so name is stable, or only when `!collapseLeftForLive` (the aside is `hidden` when `collapseLeftForLive` — `display: none` elements cannot be captured; skipping VT when `collapseLeftForLive` is true is cleaner, add that to the eligibility guard).
- Do NOT add `view-transition-name` to `<main>` or to Pane 3 `<aside>` (Pane 3 mounts/unmounts; letting it be captured inside `root` gives a clean cross-fade out/in without duplicate-name or empty-new-group issues).
- Mandatory POC check at Feed `window.scrollY = 1500` and viewport `1920x1080` and `2560x1440`: confirm sticky left rail does not visually double, shift, or ghost during the 180ms cross-fade. If Chromium sticky capture causes offset artifacts, STOP and report evidence rather than guessing a workaround.

### T6 — (Included by default unless owner says drop) Restore Feed scroll position on Chat → Feed
- Before navigating away from `/` via `navigateWithTransition`, store `window.scrollY` in a module ref keyed `'/'` (or `useRef` map keyed by pathname for top-level non-Chat routes if trivial — keep simple: Feed only).
- When returning to `/` from a non-`/` route, inside a `useLayoutEffect` on pathname change (after commit, before paint), call `window.scrollTo(0, savedFeedScrollY)` so the NEW view-transition snapshot already has the restored scroll position. Clear saved value after restore. Ensure `MessagesPage`'s own internal scroll containers are unaffected.

## Tests & verification (all must pass, paste exact exit codes)
Add tests in `/home/mynameissteve/dev/firewisp-web/src/lib/__tests__/` (vitest config includes `src/**/*.test.{ts,tsx}`; use `// @vitest-environment jsdom` docblock for component tests):
- Unit tests for eligibility guard: reduced-motion, missing `startViewTransition`, `/mini` and `/live` exclusion, overlap guard, preload failure still navigates.
- Component test that non-theater `liveShellMaxWidth` is identical (`max-w-[1560px]`) across `/`, `/chat`, `/settings`, `/notifications` and that theater widths are unchanged (extract pure helper `getShellMaxWidthClass(...)` if cleaner for unit testing — keep signature minimal, no behavior change).
- Full suite:
  - `cd /home/mynameissteve/dev/firewisp-web && npm run typecheck`
  - `npm test` (baseline before change: 111 files / 820 tests passing)
  - `npm run build`
  - `node ~/.agents/skills/nostr-protocol-hygiene/scripts/probe-nostr-health.mjs --web /home/mynameissteve/dev/firewisp-web --skip-live --strict`
  - Brand hygiene + anti-spam opsec check on diff (no Nostr client name-drops in public copy/comments, no campaign domains or relay heuristics). Note: do not put Discord/Linear or other brand comparisons into code comments or UI strings.

## Browser smoke verification (real Chromium, before deploy)
Use `terminal-browser` or Playwright/CDP against `npm run dev` or `npm run preview` build to verify at `1920x1080` and `2560x1440` (with scrollbar gutter visible) and mobile `390x844`:
- Measure `getBoundingClientRect().left` of `[data-testid="desktop-app-sidebar"]` before click on Chat, mid-transition, and after click on Feed: X delta must be **0px** on 1920px & 2560px desktop for default rail (`firewisp_chat_rail_collapsed_v1` unset). Also check Settings ↔ Feed (X delta **0px**).
- Confirm no `Loading…` text is captured/painted during transition on first Chat click (hover prefetch + idle warmup + click await).
- Confirm reduced-motion emulation (`prefers-reduced-motion: reduce`) navigates instantly with no cross-fade.

## Git, Gitea & deploy discipline (hard rules)
- Before committing code: deal with pre-existing untracked `/home/mynameissteve/dev/firewisp-web/docs/graphics-brief-web-ui-polish.md` (commit docs files in a separate `docs(...)` commit so `./scripts/deploy.sh` clean-porcelain gate passes without `--allow-dirty`; never delete it).
- Commit code on `main`; run `git push gitea main` and verify `git ls-remote gitea main` matches `HEAD`.
- **DO NOT push to GitHub or `origin` (ngit) during the session.**
- Deploy ONLY with canonical `./scripts/deploy.sh` from `/home/mynameissteve/dev/firewisp-web` (do not use ad-hoc rsync/curl flags).
- After deploy, verify `curl -fsSL https://firewisp.de/build-commit.txt` AND `curl -fsSL https://live.firewisp.de/build-commit.txt` both equal `HEAD` (`scripts/deploy.sh` checks `firewisp.de` itself; verify `live.firewisp.de` explicitly).

## OUT OF SCOPE (do not touch)
- `isTheaterMode` / live stream shell width rules, `liveShellStyle` clamp, `collapseLeftForLive` behavior.
- `MessagesPage` internal layout, columns, heights (`md:h-dvh`), or DM/Marmot/Cordn logic.
- `chatRailCollapsed` default or `isSlimRail` rules (58px slim rail stays opt-in via `firewisp_chat_rail_collapsed_v1`; Settings stays slim).
- Pane 3 thread expansion animation (`useThreadPaneStore`, commit `84e4ebc`) and `hideRightSidebar` logic (Pane 3 still unmounts on Chat, visually cross-faded by `root`).
- Migrating `<BrowserRouter>` to `createBrowserRouter` / `RouterProvider` (larger blast radius; only propose as a separate follow-up if `useTransitions={false}` proves problematic).
- Android (`~/dev/wisp`), other repos, public GitHub/ngit pushes.

## Hard-stop blockers (return `STATUS: BLOCKED` with raw output)
- Browser smoke shows left rail still shifts horizontally on non-theater routes >1560px wide, or sticky `view-transition-name` capture produces persistent misalignment that cannot be fixed inside `Layout.tsx` + `motion.css`.
- Any requirement to alter `OUT OF SCOPE` files/behavior, weaken Nostr hygiene or security gates, or push to GitHub/ngit.

## Required return packet
1. Files changed (absolute paths) + summary of changes.
2. Exact verification commands + exit codes + test counts (`typecheck`, `npm test`, `build`, hygiene probe, brand/opsec check, browser smoke measurements for left-rail X delta at 1920/2560 and mobile).
3. Deviations from packet (with reasons/raw diffs for any bounded typo/symbol fixes; none allowed on invariants).
4. Commit hash(es), `git ls-remote gitea main` output, live `build-commit.txt` values for both domains (or state explicitly if deploy was deferred pending owner go-ahead).
5. Open issues / decisions.
