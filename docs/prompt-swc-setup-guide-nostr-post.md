# Prompt — “How to set up Scruple Wallet Connect (SWC)” guide for a Nostr post (with graphics)

You are a technical-content + graphics designer. Produce a **step-by-step guide (for a Nostr post, with images)** that shows a new user how to:

1. set up **Scruple Wallet Connect (SWC)** in **Scrapper Wallet**, using the **one-click “Pair with FireWisp” button**, and
2. how that pairing then **appears inside Fire Wisp (`firewisp.de`)** when they use the **1-click ℈ Scrap button** on a note / live stream, and
3. how they **verify it works** (both sides show the same pairing + a Scrap settles and the receipt is published).

---

## Audience & tone
- Nostr users who already use **firewisp.de** and want 1-click **L1 Scruples (℈ XSL) “Scrap” zaps** without pasting secrets around.
- Clear, friendly, plain-English, step numbered, no hype, no over-claiming. **Public beta — dust/tipping amounts only.**

## Facts the guide MUST use (current product, 2026-12-17)

**Products**
- Scrapper Wallet (Beta) browser extension — v**0.2.0-beta.2** (internal build 0.2.0.10), Chromium/Brave/Edge unpacked `.zip`, Firefox Dev/Nightly `.xpi`.
  Release: `https://github.com/mptfire/scrapper-wallet-beta/releases/tag/v0.2.0-beta.2`
- Fire Wisp web app: `https://firewisp.de` (Sign in with Nostr + nip07 signer).
- Protocol spec: `https://github.com/mptfire/swc-spec` (CC0). Explorer: `https://explorer.scruple.money/tx/<txid>`.

**Units** — amounts are in **grains**: `1 XSL = 100,000,000 grains`; minimum **5,000 grains** (= 0.00005 XSL, dust floor).
Wallet UI shows **k-notation** next to ℈: `5k`, `25k`, `100k`, `1.5M`.

### Part A — Set up the pairing (in Scrapper Wallet)

1. Load the extension (Brave/Chromium: `brave://extensions` → Developer mode → **Load unpacked** from the unzipped `scrapper-wallet-0.2.0-beta.2-chromium.zip`; Firefox Dev/Nightly: install the `.xpi`). Pin it.
2. Create/unlock a vault (24-word phrase → 3-word check → Unlock). For tipping keep it unlocked or set Settings → **Unlock duration** (Once per browser session / 10 min / 1 h / 8 h).
3. Open `https://firewisp.de` in another tab and **stay on that tab** (this is optional but it is what makes the 1-click work — the URI is pushed into an open firewisp.de tab).
4. In the wallet: **Home → “SWC & sync” card → “Pair with FireWisp”** button.
   - It creates a pairing labelled `FireWisp` and delivers the `nostr+walletconnect://…` URI straight into your open firewisp.de tab.
   - You’ll see the toast: **“Paired with FireWisp — URI sent to your open firewisp.de tab.”**
   - **No firewisp.de tab open?** The wallet falls back to copying the URI to the clipboard — paste it into Fire Wisp Settings → Wallets & Payment Addresses → **Scruple Wallet Connect URI (Scruple L1 — `scruple_l1`)** and tick **Remember**.
5. (Manual alternative — same result) **SWC Setup → Pair app (1-click auto-approve)** → label (presets: **FireWisp, Scoop, Satori, Amethyst**) → **Create pairing** or **Create & copy URI** → the new pairing card shows the QR + URI + **Copy URI**.
   - A **Client xxxx…** chip is shown on the connection card (and in the pairing card) — this is the anti-phishing fingerprint.

### Part B — What appears in Fire Wisp

6. Fire Wisp **Settings → Wallets & Payment Addresses → Scruple Wallet Connect URI** now holds the URI (filled automatically by the pair push, or pasted). The capability check shows **“Scruple L1 ✓ (scruple_l1)”**.
7. Check the **Client xxxx…** chip on the Fire Wisp SWC field matches the **Client xxxx…** chip on the wallet’s connection card (tap the wallet chip to copy its prefix; the Fire Wisp field shows its own prefix chip). Same 4 hex chars = correct pairing.
8. **Settings → Scruple Scrap Method**:
   - `Auto` (default) — SWC URI first, then local extension, then QR
   - `Local Extension (window.scruple)` — force local
   - `Scruple Wallet Connect (SWC)` — force the SWC URI, never falls back
   For this guide use **Auto** or **SWC**.
9. Wallet **Home → “SWC & sync”** card should show **SWC relay listener: on** (and the `SWC on` pill). If off: unlock the wallet; check Settings → **Scrap Modes → SWC relay mode** is not Disabled and relays are listed.
10. On any Fire Wisp note (or a live stream): click the **℈** button → the **“Scrap with connected wallet”** dialog opens, with the **SWC URI** badge, amount presets **5000 (min) / 10000 / 15000 / 20000 / 25000** (or type any whole grains), optional **Memo**, and the conversion line  
    `5,000 grains = 0.00005 XSL · 1 XSL = 100,000,000 grains · minimum 5,000 grains`.
11. Click **Send Scrap** → you should see **“Scrap sent — Scrap receipt published.”** with the `txid` and a link to the explorer.
    - The **℈ icon on the note lights up** with a grain count in k-notation (e.g. `5k`).
    - Wallet → **Transactions** shows the send as **−5,000 grains** (signed amounts, negative for sent) with a **copy** button for the txid and an **explorer ↗** link.
    - On a live stream: a purple **℈ Scrap alert** appears in the chat (`℈ Name scrapped 5k grains`, memo shown if you wrote one, `tx ↗` link) and the **Top Zappers** card gets a **“℈ Top Scrappers”** list under the Lightning zaps list.
12. **How to verify it really worked**
    - Wallet **Transactions**: new outgoing entry `−5,000 grains`, confirmed/mempool badge, block height, fee.
    - Explorer: `https://explorer.scruple.money/tx/<txid>` returns the transaction.
    - Fire Wisp note: ℈ shows the count (`5k` etc.), hover tooltip shows receipts + total grains.
    - If on a live stream: the chat Scrap alert + Top Scrappers entry.
13. **If it doesn’t work** (troubleshooting bullets)
    - `No reply from your wallet / timed out` after ~4 s preflight → wallet is locked, listener is off, or the **Client xxxx…** chip doesn’t match (a revoked/stale pairing is silently dropped on purpose — anti-oracle). Re-pair in SWC Setup.
    - Wrong/stale URI → paste a fresh one or press **Pair with FireWisp** again.
    - Fire Wisp Settings check shows **“Scruple L1 —”** → the saved URI is a Lightning-only NWC wallet, not a Scruple wallet.
    - If SWC is configured and you want the local extension instead, set Scruple Scrap Method = Local.
    - All Scraps are **public** (`kind:9323` receipt) — memo included.

---

## Deliverables (produce all of these)

1. **Cover / hero graphic — 16:9 (1920×1080 or 1200×630)**
   - Nostr-purple palette: canvas `#0C0E11`, card `#13161B`, border `#262B36`, purple `#8B5CF6` / `#A855F7`, lilac `#D8B4FE`, emerald `#10B981`, text `#E5E7EB`.
   - Big title: **“Set up Scruple Wallet Connect — 1-click ℈ Scraps”**; subtitle “Scrapper Wallet → Fire Wisp”; the ℈ glyph; small “Public Beta” pill.
2. **Step graphics — 5 to 7 images** (16:9 or 4:5, consistent style). Each must show the EXACT UI text/labels listed above:
   - S1 — wallet Home: “SWC & sync” card, **Pair with FireWisp** button (annotated arrow: “1 click — pushes the pairing into your open firewisp.de tab”).
   - S2 — wallet **SWC Setup**: pair row with **Create pairing**, **Create & copy URI**, **Pair with FireWisp**, label presets (FireWisp/Scoop/Satori/Amethyst), new pairing card with **QR**, URI box, **Copy URI**, and the **Client xxxx…** chip.
   - S3 — firewisp.de Settings: **Scruple Wallet Connect URI** field filled + **“Scruple L1 ✓ (scruple_l1)”** + the **Client xxxx…** chip matching.
   - S4 — firewisp.de Settings → **Scruple Scrap Method** selector (Auto / Local / SWC) with the SWC option highlighted.
   - S5 — note with ℈ → **“Scrap with connected wallet”** dialog: SWC URI badge, presets 5000/10000/15000/20000/25000, memo, grains↔XSL line, **Send Scrap**.
   - S6 — after send: **“Scrap sent — Scrap receipt published.”**, txid + explorer link; note’s ℈ lit with **5k**; wallet **Transactions** row **−5,000 grains** with copy + explorer ↗.
   - S7 (optional) — live stream: purple chat alert **“℈ Name scrapped 5k grains”** + Top Scrappers list.
   - Real screenshots from the extension + firewisp.de are preferred; mockups are acceptable if they match the real labels. Use only **synthetic placeholder data** (example address `xsl1qexamplescrapaddress…`, txid `1111…1111`, label “FireWisp”, user “example”), never real keys/addresses/txids.
3. **Post copy — short Nostr version** (≤ ~600 chars, emojis sparing, hashtags `#scruple #nostr #swc #firewisp`), with image attachment order and **alt text for every image**.
4. **Post copy — long/thread version** (Reply 1..N or long-form note): the numbered steps from above, tightened for readers.
5. **Alt text** for each image (plain description of what the step shows + the key labels).
6. **A `README` index** mapping each file → which post step it goes with.

Save the outputs in a folder, e.g. `~/Blitzwolf/Downloads/swc-setup-guide/` (or `firewisp-web/docs/swc-setup-guide/` for copy + alt text) with descriptive file names:
`01-cover.png`, `02-wallet-pair.png`, `03-swc-setup.png`, `04-firewisp-settings.png`, `05-scrap-method.png`, `06-scrap-dialog.png`, `07-sent-receipt.png`, `08-live-alert.png`, `post-short.md`, `post-long.md`, `alt-text.md`, `README.md`.

## Constraints
- Do not invent UI labels or feature names that aren’t in the list above.
- Do not show real pubkeys, addresses, seeds, pairing URIs (anything that looks like `nostr+walletconnect://…?secret=…` must be obviously fake, e.g. `nostr+walletconnect://<example>?relay=wss://relay.example&secret=<example>`).
- Mention “Public beta — tipping/dust amounts only; minimum 5,000 grains”.
- Keep the palette and the ℈ glyph consistent across all images.
- Link the GitHub release, the spec repo, and firewisp.de in the long version.

## Acceptance checklist for this deliverable
- [ ] Cover (16:9) + 5–7 step graphics, same palette, crisp text, no clipped labels
- [ ] Every step uses the real labels: Home → SWC & sync → **Pair with FireWisp**; SWC Setup → Create pairing / Create & copy URI; firewisp Settings → **Scruple Wallet Connect URI** + **Scruple L1 ✓**; Scruple Scrap Method; “Scrap with connected wallet”; “Send Scrap”; “Scrap sent — Scrap receipt published.”; Transactions **−5,000 grains**; ℈ **5k**
- [ ] Verification section (how to check: Client chip match, Transactions row, explorer link, ℈ count, live chat alert)
- [ ] Alt text for every image + short & long post copy
- [ ] Only synthetic placeholder data; no secrets/real addresses
