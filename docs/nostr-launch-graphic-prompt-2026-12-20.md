# Prompt — Firewisp Arcade · Nostr launch graphic (1200 × 675)

You are the Firewisp graphics dev. Produce **one launch announcement image for a Nostr post**
(16:9, 1200 × 675) and the matching plain-text post copy. Assets only — do not edit game
code, HTML, CSS, or the site. Work from the existing Firewisp art; do not redesign the brand.

## What the graphic announces

**Firewisp Arcade is complete: 11 games, all live — each in three editions.**

| # | Game | Genre | Cover to use |
| --- | --- | --- | --- |
| 1 | Minefield | Puzzle | `/home/mynameissteve/.zcode/workspace/default/firewisp-web/public/games/media/minefield-cover.jpg` |
| 2 | Relay Rush | Arcade Survival | `…/games/media/relay-rush-cover.jpg` |
| 3 | Mempool Drifter | Space Shooter | `…/games/media/mempool-drifter-cover.jpg` |
| 4 | Zap Maze | Maze Chase | `…/games/media/zap-maze-cover.jpg` |
| 5 | Zap Runner | Endless Runner | `…/games/media/zap-runner-cover.jpg` |
| 6 | Satoshi Miner | Incremental | `…/games/media/satoshi-miner-cover.jpg` |
| 7 | Nostr Defense | Tower Defense | `…/games/media/nostr-defense-cover.jpg` |
| 8 | Lightning Racer | Retro Racing | `…/games/media/lightning-racer-cover.jpg` |
| 9 | Proof of Puzzle | Logic Puzzle | `…/games/media/proof-of-puzzle-cover.jpg` |
| 10 | Relay Architect | Network Strategy | `…/games/media/relay-architect-cover.jpg` |
| 11 | Relay Defenders | Space Shooter | `…/games/media/relay-defenders-cover.jpg` |

(All 11 covers are 1200 × 750 JPEGs in that same folder. Also available: `…/games/v2/arcade-hero-desktop.webp`
(2400 × 1200), `…/games/v2/arcade-og.jpg` (1200 × 630), `…/games/v2/arcade-bg-tile.svg`, and per-game
`<id>-og.jpg` (1200 × 630). The brand icon master is
`/home/mynameissteve/pi-build/firewisp-zap-maze/launch-kit/icon.svg`.)

**The three editions** every game ships in:
- **Firewisp Edition** — plays directly in the browser at `https://arcade.firewisp.de/<game>/`
- **Firewisp Napplet Edition** — NIP-5D kind 35129 single-file applet; catalog + Firewisp Player at `https://napplets.firewisp.de/`
- **Firewisp NAPP Edition** — NAPP kind 35130 folder for the Verdana launcher; store at `https://napp.firewisp.de/`

**URLs:** `arcade.firewisp.de` (hub) · `napplets.firewisp.de` (Napplet catalog + player) ·
`napp.firewisp.de` (NAPP store) · `firewisp.de` (main site).

**Facts the copy must state accurately:**
- 11 games, 1 arcade. Play free in the browser, no install.
- Guest playable — no signer, wallet, account or registration required.
- Each game also exists as a NIP-5D napplet (kind 35129) and a Verdana NAPP (kind 35130).
- **Virtual sats only — no real Bitcoin, no mining revenue, no withdrawals.**
- Nothing is published to Nostr unless the player presses Share (copyable score note).
- **Do NOT claim:** leaderboards, tournaments, verified scores, achievements, real payments.

## Deliverables

| File | Spec |
| --- | --- |
| `firewisp-arcade-nostr-launch-1200x675.png` | **Exact 1200 × 675 px, opaque RGB**, sRGB. The image that goes on the note. |
| `firewisp-arcade-nostr-launch-1200x675.svg` | Vector master, clean `viewBox="0 0 1200 675"`, self-contained (no external URLs, no embedded raster — use the supplied cover JPEGs only if you raster-compose, and then PNG is the deliverable). |
| `nostr-post-text.md` | Matching post draft, plain text, ready to paste (see below). |

## Layout brief (1200 × 675)

- Background: Deep Space `#070510` with the existing arcade glow / bg-tile treatment.
- **Safe area:** keep all text and key art inside a 48 px margin; nothing critical in the
  outer 24 px. The note preview is often shown small (≈ 400 px wide) — the hero line and
  the wordmark must still read.
- Suggested composition:
  - **Top-left:** Firewisp flame mark + `FIREWISP ARCADE` wordmark.
  - **Hero line:** `11 games. 1 arcade.` (large) with the existing subline
    `Small games. Sovereign fun.`
  - **Main body:** a tight tile wall of all **11** game covers (same crop ratio 1200 × 750,
    equal tiles, one cover per game — all 11 must appear with the game's name, no invented
    titles, no duplicates, no tile obscured by text).
  - **Editions strip:** `Firewisp Edition · Napplet (NIP-5D) · NAPP (Verdana)`.
  - **Bottom line:** `Play free at arcade.firewisp.de` + `Virtual sats only`.
- The image itself carries **no emoji**, no QR codes, no third-party logos, no trademarked
  characters, and no claims beyond the facts above.

## Brand system (use only these values)

| Token | Hex |
| --- | --- |
| Deep Space | `#070510` |
| Surface | `#120D20` |
| Nostr Purple | `#A855F7` |
| Firewisp Glow | `#C084FC` |
| Firewisp Orange | `#FF7029` |
| Lightning Gold | `#FFD43B` |
| Plasma Cyan | `#45F7FF` |
| Success Mint | `#42F5A1` |
| Alert Rose | `#FF3864` |
| Signed Note Magenta | `#F45BCE` |
| Amber | `#FF9138` |
| Periwinkle | `#708CFF` |
| Starlight | `#F7F1FF` |
| Muted | `#A99BBB` |

- **Typography:** system-ui / Inter-like sans for titles (800–900, tight tracking),
  uppercase letterspaced labels, monospace for numerals (`11`). No external fonts. **No
  Verdana as a font** — Verdana is the NAPP launcher's name, not a typeface.
- Keep the existing per-game covers unchanged (do not recolour or redraw them) — the tile
  wall is the point: eleven distinct, real games.

## `nostr-post-text.md` — matching post draft

Plain text, one post, no invented facts. Suggested shape:

```
🔥 Firewisp Arcade — 11 games. 1 arcade.

Minefield · Relay Rush · Mempool Drifter · Zap Maze · Zap Runner ·
Satoshi Miner · Nostr Defense · Lightning Racer · Proof of Puzzle ·
Relay Architect · Relay Defenders

Every game ships three ways:
• Firewisp Edition — plays in your browser
• Firewisp Napplet Edition — NIP-5D (kind 35129)
• Firewisp NAPP Edition — Verdana launcher (kind 35130)

Play free, guest mode, no signer needed: https://arcade.firewisp.de/

Virtual sats only — no real Bitcoin, no mining revenue, no withdrawals.

#nostr #firewisp #firewisparcade #gaming
```

(Wording is yours to polish; the 11 game names, the three editions, the URL and the
"virtual sats only" line must stay.)

## Acceptance checks before handing over

- PNG is exactly **1200 × 675**, opaque RGB, opens cleanly.
- All **11** game names spelled exactly as in the table, no duplicates, none missing.
- Reads at 1200 px wide **and** at a 400 px wide thumbnail: wordmark + `11 games. 1 arcade.`
  still legible; no text over busy art before it is readable.
- SVG master (if delivered): valid XML, `viewBox="0 0 1200 675"`, no external URLs/fonts/
  images, only the 14 hex tokens, no `Verdana` in any `font-family`.
- No emoji in the image; no third-party logos; original Firewisp art only.
- Reply with the file list, exact pixel dimensions, and a note of any deviation.
