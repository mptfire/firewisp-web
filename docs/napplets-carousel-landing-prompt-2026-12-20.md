# Prompt — Firewisp Napplets landing page (`napplets.firewisp.de`) · mini-carousel redesign

You are the Firewisp web dev. Rework the **Firewisp Napplets landing page** so the 11
napplet cards become a **mini carousel** instead of a long grid. Keep the hero and the
supporting sections. Vanilla HTML/CSS/JS only — no frameworks, no external deps, no CDN.

## Where it lives

Repo: `/home/mynameissteve/.zcode/workspace/default/firewisp-web` · live: `https://napplets.firewisp.de/`

| File | Role |
| --- | --- |
| `public/napplets/index.html` | the landing page (hero + catalog + play-steps + notes + footer) |
| `public/napplets/styles.css` | page styles (includes the v2 hero block at the bottom) |
| `public/napplets/app.js` | `[data-copy]` button copy + `.copy-status` (keep working) |
| `public/napplets/v2/` | v2 hero art, mark, og images, play-steps — reuse, do not replace |
| `public/napplets/media/<id>.png` | the 11 napplet icons (192 × 192) |
| `public/napplets/<id>/index.html` | the 11 detail pages the "Details" buttons link to |

The 11 napplets, in the current order: `minefield`, `relay-rush`, `mempool-drifter`,
`zap-maze`, `zap-runner`, `nostr-defense`, `proof-of-puzzle`, `relay-architect`,
`satoshi-miner`, `lightning-racer`, `relay-defenders` (titles: Minefield, Relay Rush,
Mempool Drifter, Zap Maze, Zap Runner, Nostr Defense, Proof of Puzzle, Relay Architect,
Satoshi Miner, Lightning Racer, Relay Defenders).

## First: the bug that is already live (do not re-introduce it)

The current grid has a broken nesting: the **Mempool Drifter** card is missing its closing
`</article>` (and there is an extra stray `</article>` before `</section>`), so the
remaining 8 cards are nested inside it and the first card stretches to thousands of pixels.
Rule: **every `<article>` closes before the next one opens** — one flat list of slides, all
direct children of the carousel track. Check with `document.querySelectorAll('.track > article').length === 11`.

## What to keep (unchanged)

- Header (`site-header`, brand mark `v2/napplets-mark.svg`, nav) and footer exactly as now.
- The v2 hero: `.arcade-hero` + `.hero-art` (desktop/mobile webp) + `.hero-copy`
  (`Firewisp Napplets · NIP-5D`, `Sandboxed Nostr applets.`, the lede, `Browse napplets` →
  `#catalog`, `Open Firewisp Player` → `play/`).
- Below the carousel: the `<figure class="play-steps">` image, the `How it works` note
  paragraph, and the footer.
- Each card's content and links:
  - icon (`media/<id>.png`, 52 px), title, `Firewisp Napplet Edition · NIP-5D`, one-line
    description;
  - actions: **Open in Firewisp Player** (`play/?naddr=<naddr>`, primary),
    `napplet.soy ↗` (`https://napplet.soy/n/<naddr>`), `Details` (`<id>/`), and
    **Copy naddr** (`data-copy="<naddr>"` + `.copy-status`, handled by `app.js`).
- The per-napplet URLs and naddrs — do not change any naddr, href or icon path.

## What to build: the mini carousel

Replace `<section class="cards" id="catalog">` (the grid) with a compact carousel under the
hero, same `id="catalog"` anchor.

### Structure / behaviour

- A **track** of the 11 cards, flat: `<article class="card slide">` × 11 as direct children
  of one `.track` element; each slide `role="group"`, `aria-roledescription="slide"`,
  `aria-label="3 of 11 — Zap Maze"`.
- **Desktop (≥ 900 px):** show ~3 cards per view (e.g. `flex: 0 0 calc((100% - 2*gap)/3)`),
  scroll-snap on each slide, a peek of the next card is welcome if it reads cleanly.
- **Tablet / mobile:** 2 cards ≥ 640 px, **1 card** below 640 px; native horizontal
  scroll-snap (`scroll-snap-type: x mandatory`, `scroll-snap-align: start`) so touch swipe
  works without custom gesture code.
- **Controls:** round `‹` / `›` prev/next buttons (min 44 × 44 px hit area, `aria-label="Previous napplet"` / `"Next napplet"`), disabled at the ends; beneath the track a
  row of **11 dot buttons** (`aria-label="Go to napplet 3: Zap Maze"`, `aria-current="true"`
  on the active dot) and a small monospace counter `3 / 11`. Active slide is derived from
  the scroll position (`scrollLeft` + `scrollWidth` math, rAF-throttled).
- **Keyboard:** when focus is inside the carousel, `ArrowLeft` / `ArrowRight` move one slide
  and focus stays usable; Home/End jump to first/last (optional). No focus trap.
- **Announcement:** one visually-hidden `aria-live="polite"` region updates to
  `Napplet 3 of 11: Zap Maze` on slide change (throttled — do not spam during swipe).
- **No autoplay.** Nothing moves on its own. Respect `prefers-reduced-motion: reduce`:
  no smooth scrolling, no slide transition animation.
- **No-JS fallback:** with JS disabled the `.track` is still a horizontally scrollable strip
  (`overflow-x: auto` + snap) with all 11 cards fully usable (links work; copy buttons
  already need JS). The carousel controls/dots may be hidden when JS is off (progressive
  enhancement — e.g. add `.is-enhanced` from JS).
- Keep the page's own scroll working: the carousel must never cause **horizontal page
  overflow** (`document.documentElement.scrollWidth <= window.innerWidth` at 390 px and
  1366 px), and the arrow buttons must not sit over card text.

### Sizing & look

- Card content must still fit a slide at ~320–420 px wide on a phone: title/sub on one
  wrapping line as now, description clamped to 3 lines (`-webkit-line-clamp`), actions wrap
  in a consistent order: `Open in Firewisp Player` primary on its own row with
  `Copy naddr`; `napplet.soy ↗` + `Details` on the next row. No button may overflow the card.
- Match the existing look: `--surface2` → `#120d1e` gradient cards, `--border` 1 px,
  `--radius` 18 px, the same `.btn` styles; arrows/dots use the existing violet palette
  (`#a855f7` / `#c084fc`), muted when inactive.
- No emoji, no external fonts, no images beyond the existing icons/hero assets.

## Constraints (the site is served with a strict CSP)

- **No inline `<script>` and no inline `style="…"`** in the HTML; no `on*=` attributes.
  All JS in `public/napplets/app.js` (or a second external `<script src="...">` file in the
  same folder), all CSS in `public/napplets/styles.css`.
- No `eval` / `new Function`, no external requests, no iframe.
- Existing `[data-copy]` copy behaviour in `app.js` must keep working inside the slides
  (`status = button.closest('.card, .copybox')?.querySelector('.copy-status')`).
- Keep the diff to the napplets folder only: `public/napplets/*` — do not touch
  `public/napp/*` (the NAPP page) or the arcade hub.
- Keep total new JS small (≈ 3 kB or less) and dependency-free.

## Verification before you call it done

Run from `firewisp-web`:

```
npm run typecheck
systemd-run --user --scope --quiet -p MemoryHigh=3G -p MemoryMax=4G -p MemorySwapMax=1G -- npm test
systemd-run --user --scope --quiet -p MemoryHigh=3G -p MemoryMax=4G -p MemorySwapMax=1G -- npm run build
```

Then Playwright at **1366 × 900** and **390 × 844** on the local build (serve `public/`):

- 11 slides, all direct children of the track (`track > article` === 11); no nested cards;
  every card the same width; no card taller than ~480 px.
- Next/prev moves one slide and the counter/dots/`aria-live` follow; dots jump correctly;
  dots = 11; prev disabled on slide 1, next disabled on the last.
- `ArrowRight` / `ArrowLeft` work when the carousel has focus.
- Touch swipe works (scroll-snap) at 390 px; **no horizontal page overflow** at either size.
- With JS disabled (block `app.js`): all 11 cards and their links still present and the
  track scrolls.
- 0 console errors, 0 failed requests; `Copy naddr` still copies and shows the status text.
- `prefers-reduced-motion: reduce` → no smooth-scroll animation.

## Definition of done

The napplets page shows the hero, the **mini carousel of all 11 napplets** (arrows, dots,
counter, keyboard, swipe, screen-reader announcement, no autoplay, no-JS fallback), then the
play-steps figure, the how-it-works note and the footer — under the existing CSP, with the
checks above passing. Commit + push `gitea` + `./scripts/deploy.sh --skip-build`, then
confirm the live page at 1366 px and 390 px with the same checks. Reply with the files
changed, the verification output and any deviations.
