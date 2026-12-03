# Fire Wisp Roadmap

Public roadmap for the **Fire Wisp** Nostr ecosystem (Web/PWA, Android APK, PoW relay, Blossom media, and GRASP Git).

---

## Live Today (`v1.x`)

- **Fire Wisp Web & PWA** (`https://firewisp.de/`)
  - Sovereign auth (NIP-07 browser extension, NIP-46 Bunker, NIP-49 encrypted vault, NIP-06 mnemonic, watch-only).
  - Persistent 2-hop Web of Trust engine (`wot.ts`) with app-wide WoT filters, mutual vouch badges, JSON snapshot export/import, and opt-in NIP-85 Trusted Assertions (`kind: 30382`).
  - Modular **For You** feed (Follows + 2-hop WoT with toggles for WoT Zaps, Trending, and Topics), plus optional **Zapped** posts feed.
  - Full **NIP-51 Lists** (`kind: 30000` people, `30002` relays, `30003` bookmarks, `30015` interests, `10000` encrypted mute lists) with mute-list auto-hide and feed dropdown toggles.
  - **Backup, Export (`.jsonl`) & Relay Sync** — verifiable `.jsonl` archive export/import, media URL index export (`.txt`), 1-click relay mirroring (including local Citrine/Haven/Nostr Vault `ws://127.0.0.1`), and replaceable list recovery.
  - Field-preserving **Edit Profile (`kind: 0`)** modal with Blossom uploads, **Avatar Hover Profile Preview** pane, **Live NIP-05 Verification** badges, and **Zap the Developer** in Settings.
  - **Encrypted Direct Messages (NIP-17)** (`/messages`) with NIP-44 gift-wrap sealing, `kind: 10050` inbox relay routing, and click-to-reveal DM media privacy protection.
  - **NIP-69 Zap Polls (`kind: 6969`)** with inline poll composer, fail-closed `kind: 9735` zap-weighted and unique-voter tallies, min/max sat bounds, and expiration timers.
  - NIP-53 Live Streaming (cinema mode, Blossom live chat, muted hover-to-preview, PiP mini-player, Global Audio equalizer, `song.link` & privacy YouTube embeds) + NIP-13 Web Worker PoW mining + route code-splitting.
- **Fire Wisp Android** (`de.rtard.wisp`, `v1.3.9`, C1-verified on [Zapstore](https://zapstore.dev/apps/de.rtard.wisp) & `https://app.firewisp.de/`)
  - Built-in fail-closed Tor (`kmp-tor`), zero-Google offline `slimt` translation, Amber NIP-55 & NIP-46 bunker signers, Citrine local relay support, NIP-49/NIP-06 auth, Android Share Target, NIP-17 encrypted DMs, NWC/Spark Lightning zaps, profile Web of Trust badges, instant Bitcoin block-height timestamping, Live Streams directory & preview bar, and two-press Home navigation.
- **Self-Hosted Sovereign Infrastructure (`firewisp.de`)**
  - **NIP-05 Identity**: `https://firewisp.de/.well-known/nostr.json` (`steve@firewisp.de`) with CORS enabled.
  - **Anti-Spam PoW Relay**: `wss://relay.firewisp.de` (`strfry` with NIP-13 PoW >= 12 bits + Negentropy, legacy alias `wss://firewisp.relay.rtard.de`).
  - **Blossom Media Server**: `https://blossom.firewisp.de`.
  - **Self-Hosted GRASP Git Server**: `https://git.firewisp.de` (`ngit-grasp`, whitelisted to maintainer `npub`) mirroring `firewisp-web` & `firewisp` Android.

---

## Roadmap — Next Phase

**Status legend:** 🚧 In development (active) · 📋 Planned (queued) · ⏸ Paused · ✅ Done

| Platform | Status |
|---|---|
| Android mobile app (`v1.3.10+`) | 🚧 In development |
| Web / PWA | 🚧 In development (Wave 1 shipped, Wave 2 next) |

### Web / PWA — 🚧 In development
- [x] ✅ **Sync `firewisp-web` `main` (Gitea → GitHub & `ngit`)**: pushed the accumulated private `main` release commits from Umbrel Gitea to GitHub (`github/main`) and `ngit` (`origin/main`) after verifying the live release.
- [x] ✅ **Block-Height Stamping for Sent Zaps**: stamped Bitcoin block height onto `kind: 9734` zap requests in `nip57.ts` (respecting the existing opt-in toggle) and rendered extracted `kind: 9735` block heights across Profile Zaps, Live Zaps, Notifications, and Live Chat zap announcements.
- [x] ✅ **Strict Relay-Only Mode (Primal Opt-Out Toggle)**: added Settings toggle (`strictRelayOnly`) blocking passive `wss://cache2.primal.net/v1` trending queries and `wss://relay.primal.net` NIP-45 follower counts in favor of user-configured relays.
- [x] ✅ **Live Chat `@` Mention Autocomplete (NIP-53)**: added `@` user autocomplete (`useMentionInput.ts` / `MentionAutocomplete.tsx`) ranked by active stream chatters + host first, then follows, cached profiles, and debounced NIP-50 search, inserting `nostr:nprofile…` + `p` tags on send.
- [x] ✅ **Composer `@` Mention Autocomplete**: wired the shared `@` user mention picker into `Composer.tsx` and automatic `p` tag extraction in `publishNote`.
- [x] ✅ **Live Chat Delivery Hardening (NIP-53)**: widened live chat relay capacity (`MAX_LIVE_CHAT_RELAYS = 14`, host NIP-65 capped at 4 via `mergeLiveChatRelays`), forwarded matching `subChatDiscovery` kind `1311` messages into active chat, added kind `9735` `#e` subscription alongside `#a`, and added `until` scroll-back pagination (`Load older chat`).
- [ ] 📋 **Search Overhaul (Remaining)**: add `Hashtags` and `Live Streams` tabs in `SearchPage.tsx`, direct `user@domain` NIP-05 lookup, author/date/media filters, recent vs. popular sort, clearable local search history, and extra NIP-50 search relays (`search.nos.today`, `relay.nostr.wine`, `antiprimal.net`).
- [ ] 📋 **Profile Overhaul (Remaining)**: add **Followers** list alongside Following/Mutuals (`FollowingListModal.tsx`), optional **Live & Streams** / **Likes** / **Bookmarks** profile tabs, and a **Live Now** banner in the profile header when streaming.
- [ ] 📋 **Day / Night (Light / Dark) Theme Toggle**: optional light theme switch saved for a later UI pass.
- [ ] 📋 **Edge & PWA Ops Polish**: Caddy `Cache-Control: no-cache` on SPA sub-routes (`/live/*`, `/p/*`, `/e/*`), `relay.firewisp.de` NIP-11 `contact`/`icon` metadata update, physical iPhone 15 PWA verification, and deferred streaming extras (WebRTC/WHEP, optional HLS liveness probe, HLS 30s buffer trimming).
- [x] ✅ **Encrypted Direct Messages UI (NIP-17)**: wired the fail-closed NIP-17 gift-wrap/seal engine in `src/lib/nostr/nip17.ts` into a full `/messages` inbox & thread view with `kind: 10050` relay discovery and click-to-reveal media privacy.
- [x] ✅ **Live NIP-05 Verification Checkmark**: verified `user@domain` via `/.well-known/nostr.json` with caching and verified badges on profiles & hover preview cards.
- [x] ✅ **NIP-69 Zap Polls (`kind: 6969`)**: added inline Zap Poll creation in `Composer.tsx`, signed `poll_option` NIP-57 vote zaps (`nip57.ts` + `ZapModal.tsx`), fail-closed `kind: 9735` sats/voter tallying (`zapPolls.ts` + `ZapPollCard.tsx`), and feed/profile kind `6969` indexing.
- [x] ~~**Domain Migration Helper**~~: skipped migration wizard; `firewisp.rtard.de` permanently redirects (`301`) to `https://firewisp.de`.

### Android — Next Release (`v1.3.10+`) — 🚧 In development
- [ ] 🚧 **Video / Live Player Controls Layout**: move the volume bar down just above the bottom `LIVE` / timeline bar, move the mini equaliser onto the `LIVE` bar row, and remove the duplicate mute button (keep one mute toggle on the volume bar).
- [ ] 🚧 **Live Streams Freshness & Ended-Show Filtering (NIP-53)**: port Web's tombstone-aware `latestActivitySeen` guard (so older `live` events from lagging relays cannot resurrect `ended` streams), parse `ends` and enforce the 2h heartbeat / 3h active-chat freshness window + playable HTTPS `streamingUrl` check, and add a recency `since` bound to `live-activities` discovery.
- [ ] 🚧 **Live Stream Chat Delivery Parity (NIP-53)**: cap host/streamer NIP-65 relays so `LIVE_DISCOVERY_RELAYS` and `wss://relay.firewisp.de` are never truncated by `.take(10)`, forward matching `live-chat-discovery` kind `1311` events to the open stream, bypass bad-relay/cooldown gates for active chat relays, eliminate the kind `10002` EOSE-vs-`EventRouter` race, normalize `a`-tag case & `30311:` prefix, fetch kind `9735` zap comments by `#e` as well as `#a`, re-subscribe after `forceReconnectAll()`, and observe `profileVersion` on chat bubbles.
- [ ] 🚧 **Live Stream Chat `@` Mention Autocomplete**: wire `eventPersistence` and shared `KeyRepository` into `LiveStreamViewModel`, fix blank `@` `.take(5)` before `.mapNotNull`, rank active stream chatters/host first and include `ProfileRepository.search()`, debounce NIP-50 search and add `"mention-"` to `SubscriptionTracker.PRIORITY_PREFIXES`, fix keyboard-open dropdown clipping, and render `@displayName` instead of raw `nostr:nprofile1...`.
- [ ] 📋 **Block-Height Stamping for Sent Zaps**: call `BlockClockRepository.appendBlockHeightTagIfEnabled()` on the kind `9734` zap request in `SocialActionManager.sendZap` / `sendZapToPubkey` (note, profile and live-stream zaps; `appendBlockHeightTagIfEnabled` is currently only used for notes, reactions, chat and group messages), honour the existing toggle, and display the block height on zap receipts/announcements in the feed and live chat.
- [ ] 📋 **Wave-3 Tor Spark Wallet Hardening**: dedicated Tor/wallet release from `fix/v1.3.8-wave3-spark-tor` with pcap verification.
- [ ] 📋 **Remaining Web Parity**: `.jsonl` archive backup/restore and optional Zapped Posts feed.
