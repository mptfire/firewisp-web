# Graphics brief — Firewisp Arcade hub landing page

You are the Firewisp graphics agent. Produce a complete, original **Firewisp Arcade**
launch kit for the hub landing page at `arcade.firewisp.de` (currently also served at
`firewisp.de/games/`). Assets only — do not edit game code or HTML.

## Brand system (use everywhere)

- **Project:** Firewisp — sovereign, privacy-first Nostr tools. Original artwork only.
- **Palette:** Midnight Void `#090711`, Deep Space `#070510`, Nostr Purple `#A855F7`,
  Electric Violet `#7C3AED`, Firewisp Glow `#C084FC`, Firewisp Orange `#FF7029`,
  Lightning Gold `#FFDB58`, Alert Rose `#FF3864`, Success Mint `#34D399`,
  Starlight `#F5F3FF`, Muted `#A79ABC`.
- **Type:** system-ui/Inter-like sans for titles (800–900, tight tracking), uppercase
  letterspaced labels, monospace for numbers. No external fonts.
- **Look:** midnight background with soft purple/orange radial glow, subtle dot/grid
  texture, rounded cards (14–24 px radius), crisp vector shapes with restrained neon
  glow. Premium, calm, uncluttered.
- **Forbidden:** stock photos, third-party logos or characters, emoji as final art,
  external fonts/CDNs, real-payment or key-storage claims, imitation of existing game
  brands. “Virtual sats” only. Keep protocol terms (`NIP-5D`, `napplet`, `NAPP`,
  `Nostr`) as plain text — no official third-party logos.

## Context

The hub currently has: top brand “Firewisp Arcade” + **Beta** badge, hero heading
“Small games. Sovereign fun.”, game cards for **Minefield** (Puzzle) and **Relay Rush**
(Arcade), a featured banner slot, filter chips All / Puzzle / Arcade, edition buttons
(Firewisp Edition = browser, Firewisp Napplet Edition = NIP-5D, Firewisp NAPP Edition =
Verdana launcher) and an About section. It must work at 390 px mobile and 1200 px+ desktop.

## Deliverables

| File | Size / viewBox | Purpose |
| --- | --- | --- |
| `arcade-mark.svg` | 512×512 | New **Firewisp Arcade** emblem (flame + arcade/game motif; must feel like a hub, distinct from Minefield's tile-flame and Relay Rush's wisp face) |
| `icon-512.svg` | 512×512 | App/PWA-style icon from the emblem |
| `icon-maskable.svg` | 512×512 | Full-bleed maskable variant, safe zone inner ~80 % |
| `favicon.svg` | 64×64 | Simplified mark readable at 16–32 px |
| `arcade-banner.svg` | 1500×500 | Hub hero/feature strip: “FIREWISP ARCADE · BETA”, “Small games. Sovereign fun.”, small Minefield + Relay Rush motifs, `arcade.firewisp.de` |
| `arcade-og.svg` | 1200×630 | OpenGraph/Twitter share card (title, one-liner, two-game motif, firewisp.de) |
| `icon-browser.svg` | 64×64 | Section icon: “Play in your browser” (window + flame/play) |
| `icon-napplet.svg` | 64×64 | Section icon: “Open as Napplet” (NIP-5D sandbox: rounded frame + shield/check) |
| `icon-napp.svg` | 64×64 | Section icon: “Install in Verdana / NAPP” (launcher window + app tile) |
| `badge-edition-firewisp.svg` | 240×48 | Pill/ribbon: “FIREWISP EDITION” |
| `badge-edition-napplet.svg` | 240×48 | Pill/ribbon: “FIREWISP NAPPLET EDITION” |
| `badge-edition-napp.svg` | 240×48 | Pill/ribbon: “FIREWISP NAPP EDITION” |
| `badge-beta.svg` | 120×48 | Small “BETA” tag matching the current purple pill |

PNG exports (render from your SVGs, exact sizes): `arcade-favicon-64.png`,
`icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `apple-touch-icon.png` (180×180),
`arcade-banner.png` (1500×500), `arcade-og.png` (1200×630).

## Art direction

- **Arcade emblem:** a flame core inside a play/arcade shape (rounded cabinet / joystick
  button / open frame) with two or three orbiting game-tile dots; no text in the mark;
  reads clearly at 24 px and at 512 px; purple/violet gradient with gold accent.
- **Banner/OG:** keep the horizontal Firewisp launch-kit rhythm (large wordmark left,
  motif right, small gold rule/eyebrow), using the new arcade emblem and two tiny game
  vignettes (Minefield grid tile with lightning flag; Relay Rush wisp + zap + red bot).
  Do not copy Minefield/Relay Rush artwork wholesale; keep them abstract and small.
- **Edition badges:** three pills with clear hierarchy — Firewisp Edition (purple),
  Napplet Edition (gold or cyan accent), NAPP Edition (gold), consistent radius/stroke,
  readable on `#090711` and on card surfaces `#1D152D`; must meet WCAG AA contrast.
- **Icons:** 2 px rounded strokes on 64 px grid, monochrome `#C084FC`/`#F5F3FF` friendly,
  no emoji.

## Output requirements

- Original SVG masters (no embedded raster in masters), clean IDs, viewBox on every file,
  no external links/fonts.
- A `README.md` manifest mapping file → purpose → dimensions → palette tokens, plus
  placement notes for the hub page.
- One self-contained `kit.html` preview optional (no CDN, no external assets).
- Keep text as real SVG text using system-ui/Inter-like sans, or convert to outlines —
  state which in the manifest. Spelling exactly as above.
- Reply with the file list, any changes to the brief, and confirm all artwork is original.
