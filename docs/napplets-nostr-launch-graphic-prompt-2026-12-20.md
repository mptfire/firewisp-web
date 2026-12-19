# Prompt — Firewisp Napplets · Nostr launch graphic (1200 × 675)

You are the Firewisp graphics dev. Produce **one launch announcement image for a Nostr post**
(16:9, 1200 × 675) for **Firewisp Napplets** (`napplets.firewisp.de`) and the matching
plain-text post copy. Assets only — do not edit game code, HTML, CSS, or the site. Work from
the existing Firewisp art; do not redesign the brand.

## What the graphic announces

**Firewisp Napplets — 11 sandboxed NIP-5D applets, one per Firewisp Arcade game.**
Kind 35129, single-file HTML. The signed manifest and Blossom artifact hash are verified
before the applet runs in a locked-down frame.

| # | Game | Napplet icon | Cover (optional) |
| --- | --- | --- | --- |
| 1 | Minefield | `public/napplets/media/minefield.png` | `public/games/media/minefield-cover.jpg` |
| 2 | Relay Rush | `public/napplets/media/relay-rush.png` | `…/media/relay-rush-cover.jpg` |
| 3 | Mempool Drifter | `public/napplets/media/mempool-drifter.png` | `…/media/mempool-drifter-cover.jpg` |
| 4 | Zap Maze | `public/napplets/media/zap-maze.png` | `…/media/zap-maze-cover.jpg` |
| 5 | Zap Runner | `public/napplets/media/zap-runner.png` | `…/media/zap-runner-cover.jpg` |
| 6 | Satoshi Miner | `public/napplets/media/satoshi-miner.png` | `…/media/satoshi-miner-cover.jpg` |
| 7 | Nostr Defense | `public/napplets/media/nostr-defense.png` | `…/media/nostr-defense-cover.jpg` |
| 8 | Lightning Racer | `public/napplets/media/lightning-racer.png` | `…/media/lightning-racer-cover.jpg` |
| 9 | Proof of Puzzle | `public/napplets/media/proof-of-puzzle.png` | `…/media/proof-of-puzzle-cover.jpg` |
| 10 | Relay Architect | `public/napplets/media/relay-architect.png` | `…/media/relay-architect-cover.jpg` |
| 11 | Relay Defenders | `public/napplets/media/relay-defenders.png` | `…/media/relay-defenders-cover.jpg` |

(All under `/home/mynameissteve/.zcode/workspace/default/firewisp-web/public/`. Icons are
192 × 192 PNG; covers are 1200 × 750 JPEG.)

**What a napplet is (say this accurately, in short form):** a **single-file HTML applet**
published as a signed **NIP-5D manifest (kind 35129)**; the shell verifies the manifest
signature and the artifact hash (Blossom), then runs it inside a **sandboxed frame**
(`sandbox="allow-scripts"`). Optional NAP domains — theme, storage, keys, identity, outbox —
are supplied by the shell when present; the games are fully playable as a guest without any of
them.

**Where to run them:** the **Firewisp Player** at `napplets.firewisp.de/play/?naddr=…`, or any
NIP-5D shell — `napplet.soy`, Paja, Amethyst.

**URLs:** `napplets.firewisp.de` (catalog + Firewisp Player) · `arcade.firewisp.de` (Firewisp
Edition browser games) · `napp.firewisp.de` (NAPP store for Verdana) · `firewisp.de`.

**Facts the copy must state accurately:**
- 11 napplets, one per Firewisp Arcade game.
- NIP-5D · kind 35129 · single-file HTML · signed manifest + hash verified · sandboxed frame.
- Guest playable, no account; optional theme / storage / keys / identity / outbox.
- **Virtual sats only — no real Bitcoin, no mining revenue, no withdrawals.**
- **Do NOT claim:** "every Nostr client", "no verification needed", a leaderboard,
  tournaments, verified scores, achievements, or real payments. Nothing is published unless
  the player presses Share.

## Deliverables

| File | Spec |
| --- | --- |
| `firewisp-napplets-nostr-launch-1200x675.png` | **Exact 1200 × 675 px, opaque RGB**, sRGB |
| `firewisp-napplets-nostr-launch-1200x675.svg` | Vector master, `viewBox="0 0 1200 675"`, self-contained (no external URLs / embedded raster) |
| `nostr-post-text.md` | Matching post draft, plain text, ready to paste |

## Layout brief (1200 × 675)

- Background Deep Space `#070510` with the existing glow / bg-tile treatment (the Napplets
  catalog is cyan-accented: `#45F7FF` pairs naturally with purple here).
- **Safe area:** all text and key art inside a 48 px margin; the note preview is often ~400 px
  wide — the wordmark and the hero line must still read at that size.
- Suggested composition:
  - **Top-left:** Firewisp mark + `FIREWISP NAPPLETS` wordmark, with a small pill
    `NIP-5D · kind 35129`.
  - **Hero line:** `11 NIP-5D napplets.` with the catalog's existing line
    `Verify. Run. Stay sovereign.`
  - **Main body:** a tidy grid of **11** napplet tiles — each tile shows that game's napplet
    icon and its exact game name (one per game, none missing, none duplicated).
  - **Trust strip:** `Signed manifest · Hash verified · Sandboxed frame` (or two of those three
    if space is tight).
  - **Bottom line:** `Open in the Firewisp Player at napplets.firewisp.de` + `Virtual sats only`.
- The image carries **no emoji**, no QR codes, no third-party logos, no invented game titles,
  no claims beyond the facts above.

## Brand system (use only these values)

`#070510` Deep Space · `#120D20` Surface · `#A855F7` Nostr Purple · `#C084FC` Firewisp Glow ·
`#FF7029` Firewisp Orange · `#FFD43B` Lightning Gold · `#45F7FF` Plasma Cyan · `#42F5A1`
Success Mint · `#FF3864` Alert Rose · `#F45BCE` Signed Note Magenta · `#FF9138` Amber ·
`#708CFF` Periwinkle · `#F7F1FF` Starlight · `#A99BBB` Muted.

Typography: system-ui / Inter-like sans for titles (800–900, tight tracking), uppercase
letterspaced labels, monospace for numerals / kind numbers. No external fonts. **No Verdana as
a font** — Verdana is the NAPP launcher's name, not a typeface.

## `nostr-post-text.md` — matching post draft

Plain text, one post, no invented facts. Suggested shape:

```
Firewisp Napplets — 11 sandboxed NIP-5D applets (kind 35129).

Minefield · Relay Rush · Mempool Drifter · Zap Maze · Zap Runner ·
Satoshi Miner · Nostr Defense · Lightning Racer · Proof of Puzzle ·
Relay Architect · Relay Defenders

Each napplet is one single-file HTML applet. Its signed manifest and
Blossom artifact hash are verified before it runs in a sandboxed frame.

Verify. Run. Stay sovereign.
Open them in the Firewisp Player: https://napplets.firewisp.de/
(or any NIP-5D shell — napplet.soy, Paja, Amethyst)

Guest play, no account. Optional theme / storage / keys / identity / outbox
are provided by the shell when present.

Virtual sats only — no real Bitcoin, no mining revenue, no withdrawals.

#nostr #firewisp #napplet #nip5d #firewisparcade
```

(Wording is yours to polish; the 11 game names, `kind 35129` / NIP-5D, the verify line, the URL
and the "virtual sats only" line must stay.)

## Acceptance checks before handing over

- PNG is exactly **1200 × 675**, opaque RGB, opens cleanly.
- All **11** game names spelled exactly as in the table, no duplicates, none missing, each
  with its real napplet icon.
- Reads at 1200 px wide **and** at a 400 px wide thumbnail: wordmark + hero line + trust
  strip still legible.
- SVG master (if delivered): valid XML, `viewBox="0 0 1200 675"`, no external URLs/fonts/
  images, only the 14 hex tokens, no `Verdana` in `font-family`.
- No emoji in the image; no third-party logos; original Firewisp art only.
- Reply with the file list, exact pixel dimensions, and a note of any deviation.
