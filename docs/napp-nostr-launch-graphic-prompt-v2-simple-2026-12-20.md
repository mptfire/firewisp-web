# Prompt (simple) — Firewisp NAPP · Nostr launch graphic

Make **one image** for a Nostr post announcing **Firewisp NAPP** (`napp.firewisp.de`).
One file only: no SVG master, no contact sheet, no extra sizes.

## Deliverables

1. `firewisp-napp-nostr-launch.png` — **1200 × 675**, opaque RGB.
2. `nostr-post-text.md` — one short post to go with the image.

## The image

Dark background (`#070510`). Use the existing game covers in
`/home/mynameissteve/.zcode/workspace/default/firewisp-web/public/games/media/`
(the 11 `*-cover.jpg` files) or the 11 icons in
`/home/mynameissteve/.zcode/workspace/default/firewisp-web/public/napp/media/`
(the 11 `*.png` files). Reuse them as they are — do not redraw games.

Layout, top to bottom:

- Top-left: Firewisp mark + **FIREWISP NAPP**, with a small pill: `Verdana · kind 35130`
- Big line: **11 NAPPs for Verdana.**
- A tidy row/grid of the **11** games, each with its cover or icon and its exact name
  (spell every name exactly):
  Minefield · Relay Rush · Mempool Drifter · Zap Maze · Zap Runner · Satoshi Miner ·
  Nostr Defense · Lightning Racer · Proof of Puzzle · Relay Architect · Relay Defenders
- Small strip: `Copy the address · Paste into Verdana's Open box · Install`
- Bottom: `napp.firewisp.de` and `Virtual sats only`

Colours: keep to the Firewisp brand — `#070510`, `#120D20`, `#A855F7`, `#C084FC`,
`#FF7029`, `#FFD43B`, `#45F7FF`, `#FF3864`, `#F45BCE`, `#F7F1FF`, `#A99BBB`.
Use a system sans font (no Verdana font, no external fonts).

Keep it simple: solid shapes and gradients only (no heavy SVG effects), so it renders
reliably. Text must still be readable when the image is shown ~400 px wide.

## Rules

- **No Bitcoin ₿ symbol** and no other third-party logo or mark. Write the word "Verdana"
  as text only — no Verdana logo.
- **No emoji** in the image.
- The 11 game names must all be present, once each, spelled correctly.
- The words `Virtual sats only` must appear.
- Do not claim leaderboards, tournaments, verified scores, achievements, or real payments.

## `nostr-post-text.md`

```
Firewisp NAPP — 11 installable Nostr apps for Verdana (NAPP, kind 35130).

Minefield · Relay Rush · Mempool Drifter · Zap Maze · Zap Runner ·
Satoshi Miner · Nostr Defense · Lightning Racer · Proof of Puzzle ·
Relay Architect · Relay Defenders

A NAPP is a folder of static files published as kind 35130, installed by the
Verdana launcher and run at its own origin with its own storage.

Copy the address → paste into Verdana's Open box → Install.
https://napp.firewisp.de/

Guest play works without a signer. Virtual sats only — no real Bitcoin,
no mining revenue, no withdrawals.

#nostr #firewisp #napp #verdana #firewisparcade
```

## Done when

- `firewisp-napp-nostr-launch.png` is 1200 × 675, opaque, and opens.
- All 11 names are spelled right, once each; no ₿; `Virtual sats only` is on it.
- `nostr-post-text.md` is included.
