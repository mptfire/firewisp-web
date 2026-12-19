# Graphics brief v2 — Firewisp Arcade landing page + game menu enhancement

You are the Firewisp graphics agent. Produce an **enhancement pack** for the live
**Firewisp Arcade** hub at `https://arcade.firewisp.de/` — landing page art, the game
menu/grid system, category/navigation icons, status pills and cover art for the full
9-game roster. Assets only — do not edit HTML/CSS/JS.

## Base (approved — keep continuity, don't regress)

- Live hub: `arcade.firewisp.de` (Beta): header with Firewisp Arcade mark, hero
  “Small games. Sovereign fun.”, featured banner, filter chips, game cards (currently
  Minefield + Relay Rush), About section, footer.
- Approved kit v1: `firewisp arcade.webp` (arcade mark/icon-512/maskable/favicon,
  `arcade-banner.svg` 1500×500, `arcade-og.svg` 1200×630, icons `icon-browser`,
  `icon-napplet`, `icon-napp`, edition pills, `badge-beta`) and the master overview
  `firewisp graphics.png`. Keep the mark, palette, typography, edition pills and Beta
  badge; refine/complete rather than redesign from scratch.
- Existing game covers/icons for Minefield, Relay Rush and Relay Defenders come from their
  approved kits — reuse them; don't redraw those unless explicitly listed below.

## Brand system

- Palette: Midnight `#090711` / Deep Space `#070510`, Nostr Purple `#A855F7`, Electric
  Violet `#7C3AED`, Firewisp Glow `#C084FC`, Firewisp Orange `#FF7029`, Lightning Gold
  `#FFDB58`/`#FFD43B`, Plasma Cyan `#45F7FF`, Bitcoin Orange `#F7931A`, Signal Green
  `#42F5A1`/`#34D399`, Spam Red `#FF3864`, Starlight `#F5F3FF`, Muted `#A79ABC`.
- Typography: **system-ui/Inter-like sans** for titles (800–900, tight tracking),
  uppercase letterspaced labels, monospace for numbers/counters. No external fonts, no
  Verdana. No emoji as final art.
- Look: premium midnight arcade platform — soft purple/orange glow, subtle network/
  dot-grid texture, rounded cards (14–24 px), crisp vector shapes with restrained neon
  glow, generous dark negative space for UI text. Original artwork only: no third-party
  logos/characters, no Space Invaders/Atari/Galaga/Minesweeper trademarks, no official
  napplet.run/Amethyst/Verdana/Nostr logos. “Virtual sats” only; no real-payment claims.

## 9-game roster (names, slugs, category, accent, status)

| # | Game | Slug | Category | Accent | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Minefield | `minefield` | Puzzle | `#A855F7` / gold | **Live** |
| 2 | Relay Rush | `relay-rush` | Arcade Survival | `#FF7029` / gold | **Live** |
| 3 | Relay Defenders | `relay-defenders` | Space Shooter | `#FF7029` / violet | **Coming next** |
| 4 | Zap Runner | `zap-runner` | Endless Runner | `#FFD43B` | Planned |
| 5 | Satoshi Miner | `satoshi-miner` | Incremental | `#F7931A` | Planned |
| 6 | Nostr Defense | `nostr-defense` | Tower Defense | `#A855F7` | Planned |
| 7 | Lightning Racer | `lightning-racer` | Racing | `#45F7FF` | Planned |
| 8 | Proof of Puzzle | `proof-of-puzzle` | Logic Puzzle | `#42F5A1` | Planned |
| 9 | Relay Architect | `relay-architect` | Network Strategy | `#C084FC` | Planned |

## Deliverables

### A. Landing page art

| File | Size | Purpose |
| --- | --- | --- |
| `arcade-hero-desktop.svg` | 2400×1200 (export WebP ≤500 KB) | Hero background/illustration: Firewisp mascot/arcade mark inside a glowing portal, 9 tiny game-world vignettes (Minefield tiles, wisp/zap, guardian ship, lightning runner, mining crystal, relay towers, racer, puzzle grid, connected network) orbiting a relay constellation. **Keep the left ~45 % dark and quiet for the headline/lede/CTA**; focal detail on the right. |
| `arcade-hero-mobile.svg` | 1080×1600 (WebP ≤350 KB) | Mobile crop/stack: mark + constellation top, quiet centre behind text, subtle vignettes at bottom. |
| `arcade-banner.svg` | 1500×500 | Refresh of the hub feature banner: “FIREWISP ARCADE · BETA”, “Small games. Sovereign fun.”, small Minefield + Relay Rush motifs, `arcade.firewisp.de` (may reuse approved v1 banner art + tighten). |
| `arcade-og.svg` | 1200×630 | Hub share card: “FIREWISP ARCADE”, “Small games. Sovereign fun.”, “9 games · 1 arcade”, `arcade.firewisp.de`, 9-dot game constellation + arcade mark. |
| `arcade-roadmap-og.svg` | 1200×630 | Optional share card for the “9 games” roadmap announcement (“9 GAMES · 1 ARCADE · PLAY SOVEREIGN”). |
| `arcade-bg-tile.svg` | tileable 512×512 | Very subtle dark network/dot-grid background tile (opacity-safe on `#090711`) for hub/section backgrounds. |
| `arcade-divider.svg` | 1200×24 | Thin glowing relay-line section divider. |
| `arcade-empty.svg` | 600×300 | Friendly empty/“no games in this category yet” state illustration (marked-planned arcade cabinet/flame; no text baked in if possible). |

PNG/WebP exports beside each SVG as listed (hero/banner/OG in WebP ≤ target sizes).

### B. Menu & navigation icons (SVG, 2 px rounded strokes, 24×24 grid + 64×64 padded versions)

- Core UI: `icon-all-games`, `icon-menu`, `icon-search`, `icon-play`, `icon-copy`,
  `icon-check`, `icon-clock`, `icon-external`, `icon-back`, `icon-chevron`.
- Category / filter glyphs (one per category, distinct silhouettes):
  `cat-puzzle`, `cat-arcade`, `cat-shooter`, `cat-runner`, `cat-miner`, `cat-defense`,
  `cat-racing`, `cat-logic`, `cat-strategy`.
- External links (original marks, plain-text labels allowed in UI):
  `icon-nostr`, `icon-napplet`, `icon-napp`, `icon-verdana`, `icon-zapstore`,
  `icon-github` — original generic line icons, not official logos.
- Status/edition pills (240×48 and 120×48): `badge-live` (“LIVE”, green),
  `badge-coming-next` (“COMING NEXT”, gold), `badge-planned` (“PLANNED”, muted violet),
  `badge-beta` (“BETA”), plus refreshed `badge-edition-firewisp`,
  `badge-edition-napplet`, `badge-edition-napp` matching live pills.

### C. Game menu tiles / covers for the 6 planned games + templates

For each planned game (`zap-runner`, `satoshi-miner`, `nostr-defense`,
`lightning-racer`, `proof-of-puzzle`, `relay-architect`):
- `games/<slug>-cover.svg` 1200×750 — key art in the approved Firewisp launch-kit style
  (no fake screenshots, no in-game HUD text baked in beyond optional title).
- `games/<slug>-thumb.svg` 800×450 — simplified hub-grid variant (safe crop).
- `games/<slug>-icon.svg` 512×512 + `icon-192.png` — distinct original icon using the
  game's accent.
- `games/<slug>-placeholder.svg` 1200×750 — dimmed “Coming soon” variant if the UI wants
  an overlay baked (keep base cover unlabelled as well).

For the 3 existing games (`minefield`, `relay-rush`, `relay-defenders`): no new art
required, but provide `games/<slug>-grid.svg` framing advice/safe-crop notes for 16:10
cards so the existing covers line up in the same grid.

Brief visual cues for the planned covers (original, matching Firewisp palette):
- **Zap Runner** — Firewisp sprinting/jumping across neon platforms toward a golden
  lightning bolt; speed trails; purple skyline.
- **Satoshi Miner** — Firewisp in a mining helmet before a faceted Bitcoin-orange
  crystal; purple cavern, conveyor/robotic helpers; clearly virtual/fantasy, no financial
  promises.
- **Nostr Defense** — isometric purple relay tower with cyan shields/laser turrets
  against red drones along a curved network path.
- **Lightning Racer** — cyan/orange futuristic racer on an elevated neon highway over a
  purple decentralized city; relay pylons; no real car brands.
- **Proof of Puzzle** — glowing 5×5 green/violet node grid/hologram with Firewisp
  studying it; clean calm geometry.
- **Relay Architect** — floating isometric network blueprint: orange source hub + violet
  relay hubs joined by cyan circuit pathways, Firewisp assembling a tile.

### D. UI / menu enhancement assets (optional P1)

- Button styles for the hub (SVG or CSS-ready specs, 4 states each: default/hover/pressed/
  disabled): primary purple, gold/napp, ghost/outline, small icon button.
- `card-frame.svg` (1200×750, subtle purple border glow + corner accent, transparent
  centre overlay) and `card-frame-coming-soon.svg` (dimmed) — usable as overlay art on
  covers without hiding the art.
- `section-icon-row.svg`? Not required; keep deliverables as separate files.
- `preview.html` self-contained contact sheet (no CDN/external assets) + `README.md`
  manifest: file → purpose → size → palette → suggested placement (hero, menu, cards,
  filters, footer) + priority batch (P0/P1).

## Output requirements

- Individual **SVG masters** (no embedded raster in SVG masters), clean `viewBox`,
  no external links/fonts/images; PNG/WebP exports exact sizes; real transparency.
- No text baked into icons/covers unless listed; any text exact: `Firewisp Arcade`,
  `Small games. Sovereign fun.`, `Play Sovereign.`, `Firewisp Edition`,
  `Firewisp Napplet Edition`, `Firewisp NAPP Edition`, `LIVE`, `COMING NEXT`, `PLANNED`,
  `BETA`, `arcade.firewisp.de`.
- Keep file sizes web-friendly: icons <20 KB each; covers <200 KB WebP/SVG; hero <500 KB
  WebP; OG <250 KB.
- Reply with the file list (filename + dimensions), deviations, and confirm original
  artwork. Do not change existing approved Minefield/Relay Rush/Relay Defenders assets.
- Deliver in priority order if size-limited: P0 = hero desktop/mobile, OG/banner, 9
  category icons, live/coming/planned pills, 6 planned-game covers+icons; P1 = UI button
  states, frames, background tile, empty state, extra exports.
