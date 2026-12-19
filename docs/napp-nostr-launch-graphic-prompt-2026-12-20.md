# Prompt — Firewisp NAPP · Nostr launch graphic (1200 × 675)

You are the Firewisp graphics dev. Produce **one launch announcement image for a Nostr post**
(16:9, 1200 × 675) for **Firewisp NAPP** (`napp.firewisp.de`) and the matching plain-text post
copy. Assets only — do not edit game code, HTML, CSS, or the site. Work from the existing
Firewisp art; do not redesign the brand.

## What the graphic announces

**Firewisp NAPP — 11 installable Nostr apps for the Verdana launcher (NAPP, kind 35130).**

| # | Game | NAPP icon | Cover (optional) |
| --- | --- | --- | --- |
| 1 | Minefield | `public/napp/media/minefield.png` | `public/games/media/minefield-cover.jpg` |
| 2 | Relay Rush | `public/napp/media/relay-rush.png` | `…/media/relay-rush-cover.jpg` |
| 3 | Mempool Drifter | `public/napp/media/mempool-drifter.png` | `…/media/mempool-drifter-cover.jpg` |
| 4 | Zap Maze | `public/napp/media/zap-maze.png` | `…/media/zap-maze-cover.jpg` |
| 5 | Zap Runner | `public/napp/media/zap-runner.png` | `…/media/zap-runner-cover.jpg` |
| 6 | Satoshi Miner | `public/napp/media/satoshi-miner.png` | `…/media/satoshi-miner-cover.jpg` |
| 7 | Nostr Defense | `public/napp/media/nostr-defense.png` | `…/media/nostr-defense-cover.jpg` |
| 8 | Lightning Racer | `public/napp/media/lightning-racer.png` | `…/media/lightning-racer-cover.jpg` |
| 9 | Proof of Puzzle | `public/napp/media/proof-of-puzzle.png` | `…/media/proof-of-puzzle-cover.jpg` |
| 10 | Relay Architect | `public/napp/media/relay-architect.png` | `…/media/relay-architect-cover.jpg` |
| 11 | Relay Defenders | `public/napp/media/relay-defenders.png` | `…/media/relay-defenders-cover.jpg` |

(All under `/home/mynameissteve/.zcode/workspace/default/firewisp-web/public/`. Icons are
192 × 192 PNG; covers are 1200 × 750 JPEG.)

**What a NAPP is (say this accurately, in short form):** a folder of static files published as
**Nostr kind 35130**, installed by the **Verdana** launcher from its address
(`nostr:naddr1…`). It runs at its own origin with its own local storage, on Android or desktop.
Each Firewisp NAPP declares `requires: ["identity", "write"]`; guest play works without a
signer, and nothing is published unless the player presses Share.

**How to install:** copy the NAPP address → paste into Verdana's **Open** box → press
**Install**. Verdana downloads and hash-checks every file from Blossom and runs it locally.

**URLs:** `napp.firewisp.de` (this NAPP store) · `arcade.firewisp.de` (Firewisp Edition
browser games) · `napplets.firewisp.de` (NIP-5D Napplets) · `firewisp.de`.

**Facts the copy must state accurately:**
- 11 NAPPs, one per Firewisp Arcade game.
- NAPP = Nostr kind 35130 · Verdana launcher · `identity` + `write` · own-origin storage.
- **Virtual sats only — no real Bitcoin, no mining revenue, no withdrawals.**
- **Do NOT claim:** a Firewisp-made launcher (Verdana is the third-party launcher), a
  leaderboard, tournaments, verified scores, achievements, or real payments.
- Do **not** draw the Verdana logo or any third-party mark — write the name `Verdana` in
  text only.

## Deliverables

| File | Spec |
| --- | --- |
| `firewisp-napp-nostr-launch-1200x675.png` | **Exact 1200 × 675 px, opaque RGB**, sRGB |
| `firewisp-napp-nostr-launch-1200x675.svg` | Vector master, `viewBox="0 0 1200 675"`, self-contained (no external URLs / embedded raster) |
| `nostr-post-text.md` | Matching post draft, plain text, ready to paste |

## Layout brief (1200 × 675)

- Background Deep Space `#070510` with the existing glow / bg-tile treatment (the NAPP store
  is pink/rose-accented: `#FF3864` / `#F45BCE` are natural accents here, alongside purple).
- **Safe area:** all text and key art inside a 48 px margin; the note preview is often ~400 px
  wide — the wordmark and the hero line must still read at that size.
- Suggested composition:
  - **Top-left:** Firewisp mark + `FIREWISP NAPP` wordmark, with a small pill
    `Verdana · kind 35130`.
  - **Hero line:** `11 NAPPs for Verdana.` or `Install 11 apps into Verdana.` — pick one and
    keep it short; subline e.g. `Small games. Sovereign fun.`
  - **Main body:** a tidy grid of **11** NAPP tiles — each tile shows that game's NAPP icon
    and its exact game name (one per game, none missing, none duplicated).
  - **Install strip:** `Copy the address · Paste into Verdana's Open box · Install`.
  - **Bottom line:** `napp.firewisp.de` + `Virtual sats only`.
- The image carries **no emoji**, no QR codes, no third-party logos, no invented game titles,
  no claims beyond the facts above.

## Brand system (use only these values)

`#070510` Deep Space · `#120D20` Surface · `#A855F7` Nostr Purple · `#C084FC` Firewisp Glow ·
`#FF7029` Firewisp Orange · `#FFD43B` Lightning Gold · `#45F7FF` Plasma Cyan · `#42F5A1`
Success Mint · `#FF3864` Alert Rose · `#F45BCE` Signed Note Magenta · `#FF9138` Amber ·
`#708CFF` Periwinkle · `#F7F1FF` Starlight · `#A99BBB` Muted.

Typography: system-ui / Inter-like sans for titles (800–900, tight tracking), uppercase
letterspaced labels, monospace for numerals/kind numbers. No external fonts. **No Verdana as a
font** — Verdana is the launcher's name, not a typeface.

## `nostr-post-text.md` — matching post draft

Plain text, one post, no invented facts. Suggested shape:

```
Firewisp NAPP — 11 installable Nostr apps for Verdana (NAPP, kind 35130).

Minefield · Relay Rush · Mempool Drifter · Zap Maze · Zap Runner ·
Satoshi Miner · Nostr Defense · Lightning Racer · Proof of Puzzle ·
Relay Architect · Relay Defenders

A NAPP is a folder of static files published as kind 35130, installed by the
Verdana launcher and run at its own origin with its own storage.

Copy the address → paste into Verdana's Open box → Install.
https://napp.firewisp.de/

Guest play works without a signer; identity + write are optional for the
copyable score note.

Virtual sats only — no real Bitcoin, no mining revenue, no withdrawals.

#nostr #firewisp #napp #verdana #firewisparcade
```

(Wording is yours to polish; the 11 game names, `kind 35130`, the install steps, the URL and
the "virtual sats only" line must stay.)

## Acceptance checks before handing over

- PNG is exactly **1200 × 675**, opaque RGB, opens cleanly.
- All **11** game names spelled exactly as in the table, no duplicates, none missing, each
  with its real NAPP icon.
- Reads at 1200 px wide **and** at a 400 px wide thumbnail: wordmark + hero line + install
  line still legible.
- SVG master (if delivered): valid XML, `viewBox="0 0 1200 675"`, no external URLs/fonts/
  images, only the 14 hex tokens, no `Verdana` in `font-family`.
- No emoji in the image; no third-party logos; original Firewisp art only.
- Reply with the file list, exact pixel dimensions, and a note of any deviation.
