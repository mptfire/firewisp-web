# Graphics brief — Fire Wisp Web UI polish (feed selector · compose CTA · top-bar menus)

**Status:** NEW — awaiting delivery. Owner-approved next-push visual polish (plan-status T29 + roadmap backlog "Top-bar menu & selector visual polish"). No other brief covers this scope.

---

## 1. Context

**Fire Wisp** is a sovereign, privacy-hardened Nostr client — Web/PWA live at `https://firewisp.de` (React 19 + Vite + Tailwind, lucide-react icons) and an Android APK. No analytics, no trackers, no external fonts. The app is fully functional; this brief is **pure visual polish** of components the owner flagged in review rounds 1–9. It is NOT a rebrand: the logo (`firewisp-logo.png`) and overall purple-primary dark-first identity stay as they are.

Working repo: `~/.zcode/workspace/default/firewisp-web` (Gitea: `http://192.168.8.179:8085/billy/firewisp-web.git`, branch `main`, live commit `21c0790`). You have **no repo access** — everything you need is in this brief.

Design system facts you must design within:

- Tokens are CSS variables consumed as Tailwind classes: `--color-fw-primary`, `-primary-hover`, `-primary-container`, `-on-primary`, `-surface-0…4`, `-surface-variant`, `-outline`, `-outline-variant`, `-text`, `-text-secondary`, `-muted`, `-accent-text`, plus semantic accents used today: `sky` (`bg-sky-500/15`, `text-fw-sky-blue`) and `rose` (`bg-rose-500/20`). Dark-first, with light-theme parity required.
- Recent direction (already live): **flat single-layer surfaces** — nested bordered shells and buttons-in-buttons were removed from the emoji pickers and the `Inline / Links only` + `Feed Replies` switchers (`Layout.tsx`), which are now clean single-layer flat toggles separated by a `/` hairline. Match that flatness.
- Aesthetic: calm/technical, dense but breathable. Not playful, not corporate.

## 2. What to design (4 numbered parts)

### Part 1 — Feed selector tabs: replace the colored pills (PRIORITY)

Current state (`src/pages/FeedPage.tsx`): the feed column header row of tabs — `For You`, `Follows`, `Favorites` (heart), plus a rotating third tab `Trending` / `Wisp Relay` / `Extended` / `Explore` / `Zapped` and pinned list tabs — renders as full-width **colored pill buttons** (`rounded-full`, tinted fills like `bg-sky-500/15 border-sky-400/50` and `bg-rose-500/20 border-rose-400/60`, `px-2.5 py-3.5`, underline `border-b-2` row on the outer frame). Owner verdict: "totally out of style" — wants the pills **replaced with a non-pill idiom**.

Deliver **2–3 alternative tab idioms** (e.g. Material-3 primary tabs with active indicator bar; ghost segmented control; quiet text tabs with weight/color hierarchy), each shown light + dark, then **recommend one** with rationale. Tabs are dynamic in count (2–8) and label width (`max-w-[140px] truncate`), so the idiom must degrade gracefully when the row wraps — show one mockup with 8 tabs.

### Part 2 — Iconless feed tab variant

Companion variant of Part 1 with **all tab icons stripped** (today every tab carries a lucide icon at `w-3.5 h-3.5`). Hierarchy must survive on typography/weight/color alone. Show it applied to your recommended Part-1 idiom; owner chooses whether to adopt.

### Part 3 — New Post CTA

Current state (`src/components/Layout.tsx`, Feed page only): an **80 px circular FAB** pinned bottom-right of the feed column (`w-20 h-20 rounded-full bg-fw-primary hover:bg-fw-primary-hover`, `SquarePen` icon at `w-9 h-9`, `shadow-2xl`, desktop parks it high at `md:bottom-[38vh]`, mobile at `bottom-[5.5rem]`), opening an inline composer docked in the feed column. Owner: "seems totally out of style — anything we can do to improve how it should look, where it should go?"

Propose **2–3 options** (keep-and-refine FAB with modern proportion/shadow; header-anchored CTA; quiet inline composer entry replacing the FAB), light + dark, desktop + mobile, and **recommend one**. It must not collide with the floating mini-player (bottom-right, above the audio bar) or the inline composer itself.

### Part 4 — Top-bar menu & selector polish

Backlog item, owner-added: "enhance the dropdown feel/transitions and header typography beyond M1." Deliver an annotated spec for the top-bar dropdown menus and header: elevation/surface recipe (consistent with the flat single-layer direction), open/close motion (durations + easing, respects `prefers-reduced-motion`), header type scale (size/weight/tracking for brand title, page titles, section labels), and selector states (default/hover/open/active/focus-visible/disabled). Include a "do/don't" strip contrasting the old nested look vs the flat target.

## 3. Constraints

- Stay inside the existing `--fw-*` token palette; new colors only if a contrast gap forces it (justify each).
- WCAG AA contrast for all text/state pairs; list the ratios in the spec.
- Real fonts only — **no AI-garbled glyphs**. Exact strings, spelled exactly: `For You`, `Follows`, `Favorites`, `Trending`, `Wisp Relay`, `Extended`, `Explore`, `Zapped`, `New post`.
- Icons, if any, must be lucide-react names (`Sparkles`, `Users`, `Heart`, `Flame`, `Network`, `Globe`, `Zap`, `List`, `Hash`, `Server`, `SquarePen`, `TrendingUp`) — no invented icon art.
- Mockups as PNG (see sizes) + spec as Markdown; sample styles as CSS that maps 1:1 to Tailwind class recipes. SVG only for any small illustrative elements; no embedded rasters in SVGs.
- Touch targets ≥ 44 px; mobile (390 px) and desktop (1440 px) parity for every option.
- No trackers, no external font/CDN references anywhere.

## 4. Numbered deliverables

One bundle: **`firewisp-web-ui-polish-kit.zip`**, containing:

1. `mockups/01-feed-tabs-<idiom>-desktop-dark.png` (+ `-light.png`) — 1440 px wide, annotated; one per Part-1 idiom, plus the recommended one repeated with 8 tabs.
2. `mockups/02-feed-tabs-iconless-desktop-dark.png` (+ `-light.png`) — Part 2 applied to the recommendation; same for `mobile-` at 390 px.
3. `mockups/03-new-post-cta-<option>-desktop-dark.png` (+ `-light.png`, + `mobile-`) — one per Part-3 option.
4. `mockups/04-topbar-menu-spec-desktop-dark.png` (+ `-light.png`) — annotated Part-4 spec sheet with the do/don't strip.
5. `gui-spec.md` — tokens used (names + hex), type scale, full state matrix for tabs/CTA/menus (default/hover/active/focus-visible/disabled), motion spec, contrast-ratio table, and the **Tailwind class recipes** ready to hand to the code agent.
6. `feed-tabs.css` — copy-pasteable CSS implementing the recommended tab idiom in the token system.
7. `contact-sheet.png` — every mockup thumbnailed and labeled.
8. `alt-text.md` — alt text for each mockup.

## 5. Acceptance checks

- Every UI string matches Section 3 spelling exactly (grep the spec; no paraphrases like "Following" for `Follows`).
- `magick identify` every PNG: widths exactly 1440 (desktop) / 390 (mobile); verify count matches deliverables list.
- Contrast table present, every pairing ≥ 4.5:1 (≥ 3:1 for large text/disabled).
- `gui-spec.md` class recipes reference only real `--fw-*` tokens defined above.
- `feed-tabs.css` contains zero external `@import`/`url()` references.
- Zip contents list included in the handover note; no file outside the deliverables list.
