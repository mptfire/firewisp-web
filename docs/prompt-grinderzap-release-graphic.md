# Prompt — Fire Wisp “GrinderZap” release announcement (graphics + post copy)

You are the graphics/art designer for Fire Wisp. Create the **release announcement artwork + short copy for a Nostr post** launching **GrinderZap** — a new button on Fire Wisp live streams that zaps an amount equal to the Bitcoin price divided by 1000.

## What is GrinderZap (facts to use)
- On a **Fire Wisp live stream** (`firewisp.de`), the zap bar now has a **GrinderZap** button next to the ⚡21 / ⚡58 / ⚡69 / ⚡121 presets.
- Press **GrinderZap** → it looks up the current **Bitcoin price in USD** and computes the zap amount: **`sats = Bitcoin price ÷ 1000`**.
  - Example: Bitcoin **$45,100** → **45 sats**; $45,630 → 46 sats (rounded, minimum 1 sat).
- It then opens the **normal zap confirmation** prefilled with that amount and a note like
  `GrinderZap · Bitcoin $45,100 ÷ 1000 = 45 sats` — you confirm with your usual method (WebLN / NWC / LNQR / external wallet). Nothing is sent until you confirm.
- Works on any live stream you can zap; the BTC price is fetched from firewisp.de’s own `/api/btc-price` feed (on-demand proxy to mempool.space, no third-party requests from your browser).
- Tagline idea: **“GrinderZap — zap the Bitcoin price ÷ 1000.”**

## Visual direction — Fire Wisp native palette (do NOT use Scrapper purple)
- Canvas `#0E0E11`, surface `#15161C`, border `#2A2D3A`, text `#F4F1EA`, muted `#A8A29E`
- Ember primary `#E8590C` / hover `#FF6D1F`, warm accent-text `#FFB16D`, zap orange `#F7931A`, plus the existing emerald success as a small accent only.
- Typography: bold display for “GrinderZap”, Inter/system sans for body, JetBrains Mono/ui-monospace for the formula and numbers.
- Motif: Fire Wisp flame + lightning zap + a subtle “grinder”/gear/coins-through-a-grinder cue. Keep it distinct from the Scrapper Wallet / Scruple purple branding — this is a **Fire Wisp** feature.
- Look: dark, warm ember glow, crisp, high contrast, clean layout, no photographic people, no clutter.

## Deliverables
1. **Hero graphic 16:9 — 1920×1080 (and a 1200×630 OG cut)** for the Nostr post:
   - Big wordmark: **GRINDERZAP**
   - Subline: **“Zap the Bitcoin price ÷ 1000 — on Fire Wisp live streams”**
   - The formula visual: **`Bitcoin $45,100 ÷ 1000 = ⚡ 45 sats`** (use $45,100 → 45 exactly; also show a small live-stream zap-bar chip reading `GrinderZap`).
   - Small footer: `firewisp.de · Public beta`
2. **Square variant 1080×1080** (same content, stacked layout) for threads / cross-posts.
3. **Optional 3-panel explainer strip (1920×1080 or 1600×900):**
   - Panel 1: live-stream zap bar with the **GrinderZap** button highlighted (next to ⚡21/⚡58/⚡69/⚡121).
   - Panel 2: the calculation `BTC $45,100 ÷ 1000 = 45 sats`.
   - Panel 3: the zap confirm modal showing `45 sats` + the note `GrinderZap · Bitcoin $45,100 ÷ 1000 = 45 sats` + WebLN/NWC/QR confirm.
   (Use mock UI that matches the real labels; synthetic placeholder data only.)
4. **Alt text** for every image (1–2 sentences each, describes the graphic + key text).
5. **Short Nostr post copy** (≤ ~500 chars) with the images in order and hashtags `#firewisp #nostr #grinderzap #zaps #bitcoin`.
   Draft to refine:
   > New on Fire Wisp live streams: **GrinderZap** ⚡
   > Press it and it zaps **the Bitcoin price ÷ 1000** — BTC at $45,100 → 45 sats. It calculates the amount and shows the normal zap confirm before anything is sent. Works with WebLN, NWC or QR. Try it on any live stream at firewisp.de 🔥

## Files
Save under `~/Blitzwolf/Downloads/grinderzap-announcement/` (plus a copy of copy/alt-text in `firewisp-web/docs/grinderzap-announcement/`):
- `01-grinderzap-hero-1920x1080.png`
- `02-grinderzap-og-1200x630.png`
- `03-grinderzap-square-1080x1080.png`
- `04-grinderzap-explainer-1920x1080.png` (optional)
- `post.md` (short post copy + image order)
- `alt-text.md`
- `README.md` (file → use index)

## Constraints
- Fire Wisp palette only (ember/orange on near-black) — **no Nostr-purple/Scrapper Wallet styling**.
- Never show real pubkeys, addresses, seeds, invoices or personal info — placeholder data only.
- Don’t invent features: GrinderZap computes BTC USD ÷ 1000, pre-fills the normal zap confirmation, user confirms before sending.
- Mark as **Public beta**.

## Acceptance checklist
- [ ] Hero 16:9 (both sizes) + square variant; same palette/typography; crisp readable text
- [ ] Formula shown correctly: Bitcoin $45,100 ÷ 1000 = 45 sats
- [ ] Fire Wisp native palette (ember `#E8590C` / `#FF6D1F`, not purple)
- [ ] Alt text for every image + short post copy with hashtags
- [ ] Only placeholder data; no fake features
