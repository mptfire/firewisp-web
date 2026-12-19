# Graphics brief v2 — Firewisp Napplets landing + player (`napplets.firewisp.de`)

You are the Firewisp graphics agent. Produce an **enhancement pack** for the live
**Firewisp Napplets** site at `https://napplets.firewisp.de/` — the catalog, per-game
landing pages and Firewisp player where players run NIP-5D napplet versions directly.
Assets only — do not edit HTML/CSS/JS.

## Context (live + approved base)

- Live pages: catalog at `/` (Minefield + Relay Rush cards, copy-naddr, Open in Firewisp
  Player, napplet.soy links), per-game landings `/minefield/` and `/relay-rush/` (naddr,
  buttons, shell notes), player at `/play/?naddr=…` (Firewisp bar + Paja runtime, loads
  the napplet in a sandboxed iframe).
- Approved assets/base: Minefield/Relay Rush covers & icons; Arcade v1/v2 packs; the
  Firewisp Napplets preview sheet (sandboxed flame frame with verify ring, manifest →
  Blossom → sandbox → play diagram, section icons, per-game OG template). Reuse the
  approved v1 napplets mark direction.
- Motion reference: `.fw-orbit` in the Arcade v1 SVG masters
  (`animation: fw-spin 24s linear infinite`, disabled under `prefers-reduced-motion`) —
  use for animated orbit/verify rings. Optional dark backdrops `panel.jpg` / `wall.jpg`
  with a quiet side for text.
- Live napplets: Minefield, Relay Rush. Coming: Relay Defenders, Zap Runner, Satoshi
  Miner, Nostr Defense, Lightning Racer, Proof of Puzzle, Relay Architect.
- NIP-5D wording: “Signed manifest · Hash verified · Sandboxed · NIP-5D”. Do not imply
  affiliation with napplet.soy / Amethyst / Kehto / Paja / napplet.run; use plain names.

## Brand system

- Palette: Midnight `#090711` / Deep Space `#070510`, Nostr Purple `#A855F7`, Electric
  Violet `#7C3AED`, Firewisp Glow `#C084FC`, Firewisp Orange `#FF7029`, Lightning Gold
  `#FFDB58`/`#FFD43B`, Plasma Cyan `#45F7FF`, Success Mint `#34D399`/`#42F5A1`, Alert
  Rose `#FF3864`, Starlight `#F5F3FF`, Muted `#A79ABC`.
- Typography: system-ui/Inter-like sans (800–900 titles, tight tracking), uppercase
  letterspaced labels, monospace for naddr/scores. No external fonts, no Verdana font.
- Look: midnight technical sandbox aesthetic — purple/cyan glow, rounded frame cards,
  verification rings, hash ticks, crisp vector with restrained neon glow, quiet dark areas
  for UI text. Original artwork only; no official napplet.run/Amethyst/Verdana/Nostr logos,
  no third-party characters, no emoji as final art.

## Deliverables

### A. Landing/hero art

| File | Size | Purpose |
| --- | --- | --- |
| `napplets-hero-desktop.svg` | 2400×1200 (WebP ≤500 KB) | Hero: Firewisp flame inside a rounded **sandbox frame** with a verification ring, hash ticks and orbit nodes; a small diagram manifest → Blossom blob → sandboxed iframe → play on the right; **left ~45 % dark/quiet for “Sandboxed Nostr applets” copy/CTA**. Animated orbit variant allowed. |
| `napplets-hero-mobile.svg` | 1080×1600 (WebP ≤350 KB) | Mobile crop: mark/ring top, quiet centre, play/diagram motifs bottom. |
| `napplets-banner.svg` | 1500×500 | “FIREWISP NAPPLETS · NIP-5D”, “Verify. Run. Stay sovereign.”, `napplets.firewisp.de`. |
| `napplets-og.svg` | 1200×630 | Share card: “FIREWISP NAPPLETS”, “Sandboxed Nostr applets”, “Verify · Run · Stay sovereign”, `napplets.firewisp.de`. |
| `napplets-roadmap-og.svg` | 1200×630 | Optional roadmap share card. |
| `napplets-bg-tile.svg` | tileable 512×512 | Very subtle dark sandbox/grid/network tile. |

PNG/WebP exports alongside; hero ≤500 KB, OG/banner ≤250 KB WebP.

### B. Mark, badges, icons

- `napplets-mark.svg` 512×512 — approved direction refined: purple flame inside a rounded
  sandbox frame + verification ring + 2–3 hash ticks; no text; readable at 24 px.
- `icon-512.svg`, `icon-maskable.svg` (512, safe zone ~80 %), `favicon.svg` 64×64 + PNGs
  `icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` 180.
- `napplets-mark-animated.svg` — orbit ring animation (24s linear) with
  `prefers-reduced-motion: reduce` disable.
- Pills (240×48 / 120×48): `badge-nip5d` (“NIP-5D”), `badge-napplet-edition`
  (“FIREWISP NAPPLET EDITION”), `badge-live` (“LIVE”), `badge-soon` (“COMING SOON”),
  `badge-planned` (“PLANNED”).
- Section/UI icons 24×24 + 64 padded: `icon-verify-manifest` (shield + check + hash),
  `icon-hash-verified`, `icon-sandbox-frame`, `icon-blossom-blob`, `icon-player` (window +
  flame), `icon-open-shell` (arrow out of frame), `icon-copy-naddr`, `icon-qr`,
  `icon-storage-optional`, `icon-identity-optional`, `icon-theme-optional`,
  `icon-keys-optional`, `icon-back`, `icon-external`, `icon-chevron`.
- Original generic shell marks (plain text labels allowed in UI): `shell-napplet-soy`,
  `shell-amethyst`, `shell-paja-kehto`, `shell-other` — simple line glyphs, not official
  logos.

### C. Catalog / per-game Napplet art

- Reuse approved covers/icons for Minefield and Relay Rush; deliver
  `napplet-card-frame.svg` 1200×750 (verification-edge overlay + “NIP-5D” corner badge,
  transparent centre) and `napplet-card-placeholder.svg`.
- `napplet-og-template.svg` 1200×630 with editable text areas (game title + tagline) and
  strip “Signed manifest · Hash verified · Sandboxed · NIP-5D”.
- For upcoming games: optional Napplet-styled cover/OG treatment using existing Arcade
  v2 covers (no redraw needed) + `badge-soon` overlay.
- `napplet-address-card.svg` 800×500 — “naddr” card with `naddr1…` text area, copy icon,
  “Open in Firewisp Player” hint.

### D. Player shell + states + motion

- `player-frame.svg` / `player-bg.svg` — subtle stage backing/frame for the Firewisp
  Player page (must not fight the embedded napplet UI; dark, low-contrast edges).
- State illustrations 600×300: `player-loading.svg` (“Verifying manifest…”),
  `player-verified.svg` (verified badge + check), `player-error.svg` (“Could not verify
  manifest / hash”), `player-empty.svg` (no naddr/catalog empty).
- `player-icons.svg` (or individual 24s): back, copy, open-external, shield/verified,
  reload, fullscreen.
- 4-step strip `napplets-play-steps.svg` 1600×400: Choose a napplet → Open in Firewisp
  Player → Verify manifest + hash → Play sandboxed. Individual 512×512 step icons too
  (`step-choose`, `step-open`, `step-verify`, `step-play`).
- Motion spec: orbit ring 24s linear; optional subtle verification sweep (stroke-dash
  scan 2.4s ease-in-out) — all disabled under `prefers-reduced-motion: reduce`. No heavy
  JS/canvas; CSS/SVG animations only.
- Optional button state specs: primary purple “Open in Firewisp Player”, ghost “Copy
  naddr”, ghost “Open in napplet.soy”, disabled state.

## Output requirements

- Individual SVG masters (no embedded raster), clean `viewBox`, no external links/fonts/
  images; PNG/WebP at exact sizes; real transparency.
- Exact baked text: `FIREWISP NAPPLETS`, `NIP-5D`, `Verify. Run. Stay sovereign.`,
  `Sandboxed Nostr applets`, `Open in Firewisp Player`, `Copy naddr`, `LIVE`,
  `COMING SOON`, `PLANNED`, `napplets.firewisp.de`. No claims of official affiliation.
- Web-friendly sizes (icons <20 KB; covers/OG <250 KB WebP; hero <500 KB WebP).
- `README.md` manifest (file → purpose → dimensions → palette → placement notes) and
  optional self-contained `preview.html` (no CDN).
- Reply with file list, deviations, originality confirmation. Priority: P0 = hero
  desktop/mobile, OG/banner, mark + icons, card frames, player state art, 4 play steps;
  P1 = animated variants, address card, shell marks, extra exports.
