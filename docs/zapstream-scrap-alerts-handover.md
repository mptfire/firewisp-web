# Handover — Scruple "Scrap" alerts in zap.stream live chat

**Goal:** show Scruple (XSL) Layer-1 **Scrap** tips in zap.stream live-stream chat, like Lightning zap alerts.

A Scrap is a small on-chain XSL tip that a viewer sends with [Scrapper Wallet](https://github.com/mptfire/scrapper-wallet-beta)
(or any `scruple_l1` wallet). After the payment reaches mempool the sender's wallet publishes
a public **`kind:9323` "Scrap receipt"** event tagged to the stream's addressable coordinate (`a`).
Zapstream only needs to subscribe to it and render an alert bubble — no wallet code required.

---

## 1. Shared spec (CC0-1.0)

- Spec repo: **https://github.com/mptfire/swc-spec** — see `SPEC-SWC-SCRAPS.md` §1 (*kind:9323 Scrap Receipt*)
- NIP-A3 `payto: scruple` — merged: `nostr-protocol/nips#2584`
- `kind:9323` draft NIP: `nostr-protocol/nips#2585`
- Units: **grains** (base-10 integer string). `1 XSL = 100,000,000 grains`; dust floor `5,000 grains = 0.00005 XSL`.
- Live explorer: `https://explorer.scruple.money/tx/<txid>`

## 2. The event

```json
{
  "kind": 9323,
  "pubkey": "<scrapper pubkey hex>",
  "created_at": 1797400000,
  "tags": [
    ["a", "30311:<host-pubkey-hex>:<d-tag>"],
    ["p", "<recipient host pubkey hex>"],
    ["txid", "<64-char lowercase hex>"],
    ["vout", "0"],
    ["amount", "25000"],
    ["payto", "scruple", "xsl1..."]
  ],
  "content": "gm stream, love this!"
}
```

| Tag | Required | Notes |
|---|---|---|
| `a` | for streams | Live-stream coordinate (`30311:<host>:<d-tag>`), lowercased |
| `e` | for notes only | Target note id (not used for stream Scraps) |
| `p` | yes | Recipient pubkey (stream host) |
| `txid` | yes | 64-char lowercase hex |
| `vout` | yes | base-10 output index |
| `amount` | yes | paid amount in **grains** (base-10 string) |
| `payto` | yes | `["payto","scruple","<xsl1…>"]` recipient address |
| `content` | optional | the memo the viewer typed (plain text) |

The event is signed by the sender's Nostr key, so `pubkey` is the Scrapper (show their profile/name like a zap).
If the wallet sent anonymously, `pubkey` is an ephemeral key — just show the npub short form.

## 3. Minimal implementation (3 steps)

**Step 1 — Subscribe.** Add `9323` to the stream chat `#a` subscription (and the older-chat / history query
if you have one), same relays as chat, same overlap on resync:

```ts
// live chat #a filter
{ kinds: [1311, 9735, 9323], '#a': [streamCoord], limit: 250 }
// older chat (load more)
{ kinds: [1311, 9735, 9323], '#a': [streamCoord], until: oldestTs - 1, limit: 150 }
```

**Step 2 — Parse + validate.** Ignore malformed receipts; dedupe by event id (and don't double-count the same `txid:vout`):

```ts
function parseScrap(ev: Event) {
  if (ev.kind !== 9323) return null;
  const t = (n: string) => ev.tags.find((x) => x[0] === n)?.[1] ?? '';
  const txid = t('txid').toLowerCase();
  const vout = t('vout');
  const amount = t('amount');
  const payto = ev.tags.find((x) => x[0] === 'payto' && x[1] === 'scruple')?.[2] ?? '';
  if (!/^[0-9a-f]{64}$/.test(txid) || !/^\d+$/.test(vout) || !/^\d+$/.test(amount) || !payto) return null;
  return {
    id: `scrap-${ev.id}`,
    senderPubkey: ev.pubkey,
    createdAt: ev.created_at,
    amountGrains: amount,   // display with k-notation: 5k / 25k / 100k / 1.5M
    txid,
    vout: Number(vout),
    memo: ev.content || '', // optional message the viewer wrote
  };
}
```

**Step 3 — Render.** Reuse your zap-alert bubble style with the `℈` glyph:

- `℈` + sender name (profile / npub short) + **`scrapped 25k grains`** (k-notation, e.g. 5k / 25k / 100k / 1.5M)
- memo (`content`) as the message text, if present
- timestamp + optional block height, link to `https://explorer.scruple.money/tx/<txid>`
- reply/actions like zap alerts
- dedupe: if a `kind:1311` chat message carries tag `['scrap-alert', '1']`, hide it (that is the Fire Wisp
  cross-post line described below — the native `kind:9323` alert replaces it so only one alert shows)

### Cross-post for clients that only read `kind:1311`

When a Scrap has a memo, Fire Wisp (the reference client) also publishes a regular live-chat message:

```json
{ "kind": 1311, "tags": [["a", "<stream coord>"], ["p", "<host>"], ["scrap-alert", "1"]],
  "content": "℈ scrapped 25k grains — gm stream, love this!" }
```

If zapstream renders `kind:9323` natively, drop tagged `['scrap-alert','1']` chat lines to avoid a duplicate.
(If you prefer the smallest possible change: just let that `kind:1311` message show as normal chat — you get the
text, but no amount/styling and no alert if the viewer didn't write a memo.)

## 4. Reference implementation (firewisp.de, live)

Repo: `firewisp-web` (public GitHub `mptfire/firewisp-web`). Commits:
- **`febe2ea`** — `kind:9323` alerts in live chat (`liveStreamSub.ts`, `useLiveStore.ts`, `LiveStreamPage.tsx`, `FloatingStreamPlayer.tsx`)
- **`6d3de08`** — memo in the alert (and `kind:1311` cross-post with `scrap-alert` tag)
- **`7533cef`** — one alert in Fire Wisp chat (hide tagged `kind:1311` cross-post)

Key files (for copy/adapt):
- `src/lib/nostr/liveStreamSub.ts` — chat filter `kinds: [1311, 9735, 9323]`
- `src/lib/store/useLiveStore.ts` — `parseScrapAnnouncement`, `scrapAnnouncementMessage`, `isScrapCrossPostChat`; branches in the batch handler, older-chat loader, and mini-player ingest
- `src/pages/LiveStreamPage.tsx` — `ChatBubble` `isScrapAnnouncement` branch
- `src/components/FloatingStreamPlayer.tsx` — compact mini-chat branch
- `src/lib/store/useScrapStore.ts` — `fmtGrainsK()` k-notation helper (5k / 25k / 100k / 1.5M)

## 5. Acceptance checklist (for the PR)

- [ ] Live-stream chat subscribes to `kind:9323` on the stream's `#a` filter (and history query)
- [ ] Valid receipt → one alert: sender, `scrapped 5k grains` (k-notation, no XSL conversion needed), memo, explorer link
- [ ] Invalid/missing tags ignored; duplicate event ids deduped; same `(txid, vout)` not counted twice
- [ ] `kind:1311` with `['scrap-alert','1']` is not shown as a second chat message when the `9323` alert is shown
- [ ] Older chat loads include Scrap alerts in timestamp order
- [ ] Existing `kind:1311` chat and `kind:9735` zap handling unchanged (unit tests)

## 6. Sample receipt for tests

```json
{"kind":9323,"created_at":1797400000,"pubkey":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","tags":[["a","30311:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb:stream-1"],["p","bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"],["txid","1111111111111111111111111111111111111111111111111111111111111111"],["vout","0"],["amount","5000"],["payto","scruple","xsl1qexamplescrapaddress0000000000000000000000000000000000000000"]],"content":"gm stream!"}
```
