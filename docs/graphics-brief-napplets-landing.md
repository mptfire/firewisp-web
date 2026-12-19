# Graphics brief — Firewisp Napplets landing page

You are the Firewisp graphics agent. Produce a complete, original launch kit for the
**Firewisp Napplets** landing page at `napplets.firewisp.de` — the Firewisp NIP-5D
napplet catalog, per-game landing pages and hosted player (`/play/?naddr=…`). Assets
only — do not edit game code or HTML.

## Brand system (use everywhere)

- **Project:** Firewisp — sovereign, privacy-first Nostr tools. Original artwork only.
- **Palette:** Midnight Void `#090711`, Deep Space `#070510`, Nostr Purple `#A855F7`,
  Electric Violet `#7C3AED`, Firewisp Glow `#C084FC`, Firewisp Orange `#FF7029`,
  Lightning Gold `#FFDB58`, Plasma Cyan `#45F7FF`, Alert Rose `#FF3864`,
  Success Mint `#34D399`, Starlight `#F5F3FF`, Muted `#A79ABC`.
- **Type:** system-ui/Inter-like sans for titles (800–900, tight tracking), uppercase
  letterspaced labels, monospace for hashes/addresses. No external fonts.
- **Look:** midnight background, purple/cyan glow, subtle dot/grid or orbit texture,
  rounded frames/cards, crisp vector with restrained neon glow. Premium, technical,
  calm.
- **Forbidden:** stock photos, third-party logos or characters, emoji as final art,
  external fonts/CDNs, real-payment/key-storage claims. **No official napplet.run,
  Amethyst, Kehto, Verdana, Nostr or NIP logos** — design an original Firewisp sandbox
  motif and keep `NIP-5D`, `napplet`, `NAPP`, `Nostr` as plain text. Don’t imply Firewisp
  Napplets is napplet.run or is affiliated with them.

## Context

`napplets.firewisp.de` will have:
- a landing/catalog page explaining Firewisp NIP-5D napplets,
- per-game landing pages (`/minefield/`, `/relay-rush/`, …) with edition info, naddr copy
  button, “Open in Firewisp Player” and “Open in napplet.soy / Amethyst” links,
- the hosted sandboxed player (`/play/?naddr=…`) with a slim Firewisp top bar.
Games live on `arcade.firewisp.de`; the napplets site is the NIP-5D side.

## Deliverables

| File | Size / viewBox | Purpose |
| --- | --- | --- |
| `napplets-mark.svg` | 512×512 | Original **Firewisp Napplets** emblem: a flame inside a sandbox/iframe frame with a verification ring/hash motif — distinct from Firewisp Arcade’s mark |
| `icon-512.svg` | 512×512 | App/PWA icon from the emblem |
| `icon-maskable.svg` | 512×512 | Full-bleed maskable, safe zone inner ~80 % |
| `favicon.svg` | 64×64 | Simplified mark readable at 16–32 px |
| `napplets-og.svg` | 1200×630 | OpenGraph/Twitter share card: “FIREWISP NAPPLETS”, “Sandboxed Nostr applets”, napplets.firewisp.de |
| `napplets-banner.svg` | 1500×500 | Page hero strip: “FIREWISP NAPPLETS”, “Verify. Run. Stay sovereign.”, sandbox/verify motif |
| `napplet-og-template.svg` | 1200×630 | Editable-text template for per-game napplet landings: top-left “FIREWISP NAPPLETS · NIP-5D”, large game title placeholder, tagline placeholder, “Signed manifest · Hash verified · Sandboxed” strip |
| `icon-verify.svg` | 64×64 | Section icon: signed manifest / verified hash (shield + check + hash marks) |
| `icon-sandbox.svg` | 64×64 | Section icon: sandboxed iframe (frame + lock/play) |
| `icon-blossom.svg` | 64×64 | Section icon: content-addressed blob (petal/cube + hash) |
| `icon-player.svg` | 64×64 | Section icon: Firewisp player (window with flame) |
| `icon-copy.svg` | 64×64 | Section icon: copy naddr |
| `icon-open-shell.svg` | 64×64 | Section icon: open in a shell (arrow out of frame) |
| `badge-nip5d.svg` | 180×48 | Small “NIP-5D” pill (plain text, original styling) |
| `badge-edition-napplet.svg` | 240×48 | “FIREWISP NAPPLET EDITION” pill |
| `badge-edition-firewisp.svg` | 240×48 | “FIREWISP EDITION” pill (links out to the arcade game) |

PNG exports (exact sizes): `napplets-favicon-64.png`, `icon-192.png`, `icon-512.png`,
`icon-maskable-512.png`, `apple-touch-icon.png` (180×180), `napplets-og.png` (1200×630),
`napplets-banner.png` (1500×500).

## Art direction

- **Emblem:** a purple flame inside a rounded square/sandbox frame with a thin verifying
  ring and two or three hash ticks; at 24 px it should still read as “flame in a frame”.
  No text in the mark. Distinct silhouette from the Arcade mark.
- **Hero/OG:** dark technical layout, one strong wordmark, a small diagram of
  manifest → Blossom blob → sandboxed iframe → play, drawn as minimal line art with
  gold/cyan nodes. Keep it clean; no busy mockups.
- **Per-game napplet OG template:** must leave clear text areas for title and tagline;
  footer strip: “Signed manifest · Hash verified · Sandboxed · NIP-5D”. No game-specific
  art baked in (the game’s own icon can be placed via the layout).
- **Icons:** 2 px rounded strokes on 64 px grid, purple/cyan accents, consistent corner
  radius; no emoji.

## Output requirements

- Original SVG masters (no embedded raster), viewBox on every file, no external
  links/fonts.
- `README.md` manifest: file → purpose → dimensions → palette tokens → placement notes
  (catalog hero, section icons, per-game landing, player).
- One self-contained `kit.html` preview optional (no CDN/external assets).
- Text is exact: “FIREWISP NAPPLETS”, “Sandboxed Nostr applets”, “Verify. Run. Stay
  sovereign.” State whether text is live text (system-ui stack) or outlined.
- Reply with the file list, any deviations, and confirm all artwork is original.
