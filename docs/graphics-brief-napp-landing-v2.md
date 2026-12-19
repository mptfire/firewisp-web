# Graphics brief v2 — Firewisp NAPP landing page (`napp.firewisp.de`)

You are the Firewisp graphics agent. Produce an **enhancement pack** for the live
**Firewisp NAPP** landing/store page at `https://napp.firewisp.de/` — the page where
players install the Verdana NAPP versions of Firewisp Arcade games. Assets only — do not
edit HTML/CSS/JS.

## Context (live + approved base)

- Live `napp.firewisp.de` is currently minimal: header, hero (“NAPPs for Verdana.”),
  two cards (Minefield NAPP, Relay Rush NAPP) with copy-address buttons (`nostr:naddr…`),
  and an install-steps block (copy address → open Verdana → paste in Open box → Install).
- “Download a NAPP” = copy the `nostr:naddr…` address and install in Verdana; there is no
  binary/ZIP download. Copy should say **Install / Copy NAPP address / Get Verdana**, never
  promise an APK/exe download.
- Existing approved assets: Arcade v1 kit (`arcade-mark`, `arcade-og`, `arcade-banner`,
  edition/beta badges) and v2 enhancement pack (`arcade-hero`, game covers for planned
  games, status pills). From the v1 source archive reuse:
  - animated orbit idea: `.fw-orbit { animation: fw-spin 24s linear infinite }` inside
    `arcade-mark.svg` / `icon-512.svg` / `icon-maskable.svg` with `prefers-reduced-motion`
    disable — make animated variants for this page;
  - optional dark photo backdrops `panel.jpg` (arcade joystick, dark left half) and
    `wall.jpg` (purple textured wall) — only as subtle backgrounds with a text-safe side.
- 9-game roster: Minefield (Puzzle, NAPP live), Relay Rush (Arcade Survival, NAPP live),
  Relay Defenders (Space Shooter, coming next), Zap Runner, Satoshi Miner, Nostr Defense,
  Lightning Racer, Proof of Puzzle, Relay Architect (planned).

## Brand system

- Palette: Midnight `#090711` / Deep Space `#070510`, Nostr Purple `#A855F7`, Electric
  Violet `#7C3AED`, Firewisp Glow `#C084FC`, Firewisp Orange `#FF7029`, Lightning Gold
  `#FFDB58`/`#FFD43B`, Plasma Cyan `#45F7FF`, Wallet/Bitcoin Orange `#F7931A`, Success
  Mint `#34D399`/`#42F5A1`, Alert Rose `#FF3864`, Starlight `#F5F3FF`, Muted `#A79ABC`.
- Typography: system-ui/Inter-like sans (800–900 titles, tight tracking), uppercase
  letterspaced labels, monospace for addresses/scores. No external fonts, no Verdana font.
- Look: premium midnight arcade launchpad — soft violet/orange glow, dot/grid texture,
  rounded cards 14–24px, crisp vector shapes with restrained neon glow, dark quiet areas
  for UI copy. Original artwork only; no third-party/Verdana official logos or characters,
  no emoji as final art, no real-payment claims.

## Deliverables

### A. Landing art

| File | Size | Purpose |
| --- | --- | --- |
| `napp-hero-desktop.svg` | 2400×1200 (WebP ≤500 KB) | Hero illustration: Firewisp mascot/arcade portal with floating NAPP app tiles (Minefield board, Relay Rush wisp/zap) orbiting a launcher-style tray; **left ~45 % dark and quiet for headline/lede/CTA**. Subtle orbit animation variant allowed (`napp-hero-desktop-animated.svg`). |
| `napp-hero-mobile.svg` | 1080×1600 (WebP ≤350 KB) | Mobile crop: art top, quiet middle/bottom behind copy. |
| `napp-banner.svg` | 1500×500 | “FIREWISP NAPP · INSTALL IN VERDANA”, “Installable Nostr apps”, `napp.firewisp.de`; small Minefield + Relay Rush app tiles. |
| `napp-og.svg` | 1200×630 | Share card: “FIREWISP NAPP”, “Installable Nostr apps for Verdana”, “Copy address · Paste · Install”, 9-dot game constellation, `napp.firewisp.de`. |
| `napp-roadmap-og.svg` | 1200×630 | Optional roadmap share card (“9 games for Verdana — coming soon”). |
| `napp-bg-tile.svg` | tileable 512×512 | Very subtle dark network/dot tile (opacity-safe on `#090711`). |

PNG/WebP exports alongside each SVG as listed; OG/banner WebP ≤250 KB, hero ≤500 KB.

### B. Marks, badges, nav icons

- `napp-mark.svg` 512×512 — original **Firewisp NAPP** emblem (e.g. downward app tile / launcher tray holding a flame, with relay dots) — distinct from Arcade and Napplets marks.
- `icon-512.svg`, `icon-maskable.svg` (512, inner ~80 % safe), `favicon.svg` 64×64 + PNG
  exports `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` 180.
- `napp-mark-animated.svg` — same mark with the approved `.fw-orbit` 24s linear spin; must
  include `@media (prefers-reduced-motion: reduce) { animation: none }`.
- Pills (240×48 + 120×48): `badge-napp-edition` (“FIREWISP NAPP EDITION”), `badge-live`
  (“LIVE”), `badge-coming-next` (“COMING NEXT”), `badge-planned` (“PLANNED”).
- Navigation/UI icons 24×24 (2px round strokes) + 64 padded: `icon-copy-address`,
  `icon-verdana`, `icon-android`, `icon-desktop`, `icon-install` (download-to-tray),
  `icon-check`, `icon-shield`, `icon-key`, `icon-lock`, `icon-storage`, `icon-external`,
  `icon-back`, `icon-chevron`.
- Permission/storage icons 64×64: `perm-identity` (read public key), `perm-write` (sign /
  publish), `perm-own-origin` (own localStorage), `perm-offline` (optional).

### C. NAPP game cards + store art

For the two live NAPPs (Minefield, Relay Rush): reuse their approved covers (no redraw);
deliver `napp-card-frame.svg` 1200×750 (purple/gold frame overlay, transparent centre) and
`napp-card-placeholder.svg`.
For the 7 upcoming games: reuse the Arcade v2 planned covers where available; deliver
`napp-<slug>-card.svg` 1200×750 only if a NAPP-store treatment (gold NAPP edge / status
pill) is needed, otherwise provide the overlay/frame rules.

- `napp-launcher-desktop.svg` 1440×900 — **original** launcher-window mockup (no copy of
  Verdana UI/brand): dark window titled “Verdana” or neutral “NAPP launcher”, app grid with
  Minefield + Relay Rush tiles + planned tiles, install button, permission note.
- `napp-launcher-phone.svg` 1080×1920 — phone mockup of the same launcher grid.
- `napp-address-card.svg` 800×500 — “NAPP address” card template with `nostr:naddr…` text
  area, copy icon, and step hint “Paste into Verdana → Open → Install”.
- `napp-empty.svg` 600×300 — subtle empty/coming-soon illustration.

### D. Install-flow illustrations + motion

- Four 512×512 step icons/illustrations: `step-copy-address`, `step-open-verdana`,
  `step-paste-install`, `step-play` (and optional horizontal strip `napp-install-strip.svg`
  1600×400 showing the 4 steps).
- Motion spec (keep light): animated orbit on mark/hero (24s linear, pause on hover is not
  required), subtle glow pulse optional; **all animations disabled under
  `prefers-reduced-motion: reduce`**. No heavy JS/canvas.
- Optional CSS-ready button states: primary purple “Open Firewisp Player/Install”, gold
  “Copy NAPP address” (dark text), ghost “Get Verdana”, 4 states each.

## Output requirements

- Individual SVG masters (no embedded raster), clean `viewBox`, no external links/fonts/
  images; PNG/WebP exports at exact sizes; genuine alpha.
- Exact text when baked: `FIREWISP NAPP`, `FIREWISP NAPP EDITION`, `NAPPs for Verdana`,
  `Copy NAPP address`, `Paste into Verdana → Open → Install`, `LIVE`, `COMING NEXT`,
  `PLANNED`, `napp.firewisp.de`. No claim of APK/EXE download; no official Verdana logo
  reproduction.
- Web-friendly sizes (icons <20 KB, covers <200 KB WebP, hero <500 KB WebP, OG <250 KB).
- `README.md` manifest (file → purpose → dimensions → palette → placement notes) and a
  self-contained `preview.html` optional (no CDN).
- Reply with file list, deviations, originality confirmation. Priority: P0 = hero
  desktop/mobile, OG/banner, mark+icons, live cards/frames, launcher mockups, 4 install
  steps; P1 = animated variants, address card, empty state, extra exports.
