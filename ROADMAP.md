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
- **Fire Wisp Android** (`de.rtard.wisp`, `v1.3.10`, C1-verified on [Zapstore](https://zapstore.dev/apps/de.rtard.wisp) & `https://app.firewisp.de/`)
  - Built-in fail-closed Tor (`kmp-tor`), zero-Google offline `slimt` translation, Amber NIP-55 & NIP-46 bunker signers, Citrine local relay support, NIP-49/NIP-06 auth, Android Share Target, NIP-17 encrypted DMs, NWC/Spark Lightning zaps, profile Web of Trust badges, instant Bitcoin block-height timestamping (including sent zaps & receipts), Live Streams directory/preview bar/chat parity/`@` mentions, unified live player controls, non-blocking logout overlay, and two-press Home navigation.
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
| Android mobile app (`v1.3.11+`) | 🚧 In development |
| Web / PWA | 🚧 In development (Wave 1 shipped, Wave 2 next) |

### Web / PWA — 🚧 In development
- [x] ✅ **Sync `firewisp-web` `main` (Gitea → GitHub & `ngit`)**: pushed the accumulated private `main` release commits from Umbrel Gitea to GitHub (`github/main`) and `ngit` (`origin/main`) after verifying the live release.
- [x] ✅ **Block-Height Stamping for Sent Zaps**: stamped Bitcoin block height onto `kind: 9734` zap requests in `nip57.ts` (respecting the existing opt-in toggle) and rendered extracted `kind: 9735` block heights across Profile Zaps, Live Zaps, Notifications, and Live Chat zap announcements.
- [x] ✅ **Strict Relay-Only Mode (Primal Opt-Out Toggle)**: added Settings toggle (`strictRelayOnly`) blocking passive `wss://cache2.primal.net/v1` trending queries and `wss://relay.primal.net` NIP-45 follower counts in favor of user-configured relays.
- [x] ✅ **Live Chat `@` Mention Autocomplete (NIP-53)**: added `@` user autocomplete (`useMentionInput.ts` / `MentionAutocomplete.tsx`) ranked by active stream chatters + host first, then follows, cached profiles, and debounced NIP-50 search, inserting `nostr:nprofile…` + `p` tags on send.
- [x] ✅ **Composer `@` Mention Autocomplete**: wired the shared `@` user mention picker into `Composer.tsx` and automatic `p` tag extraction in `publishNote`.
- [x] ✅ **Live Chat Delivery Hardening (NIP-53)**: widened live chat relay capacity (`MAX_LIVE_CHAT_RELAYS = 14`, host NIP-65 capped at 4 via `mergeLiveChatRelays`), forwarded matching `subChatDiscovery` kind `1311` messages into active chat, added kind `9735` `#e` subscription alongside `#a`, and added `until` scroll-back pagination (`Load older chat`).
- [ ] 📋 **NIP-XX Block-Height & Optional Block-Hash Compliance**: align with draft NIP-XX (`nips/XX.md` @ `dd61006`) — ensure `blockheight` is omitted on anonymous/private zaps and NIP-17/59 events, emit optional 64-hex `<blockhash>` on public non-zap events (omitted on `kind: 9734` zap requests), and enforce strict 64-hex validation on inbound tags.
- [ ] 📋 **Search Overhaul (Remaining)**: add `Hashtags` and `Live Streams` tabs in `SearchPage.tsx`, direct `user@domain` NIP-05 lookup, author/date/media filters, recent vs. popular sort, clearable local search history, and extra NIP-50 search relays (`search.nos.today`, `relay.nostr.wine`, `antiprimal.net`).
- [ ] 📋 **Profile Overhaul (Remaining)**: add **Followers** list alongside Following/Mutuals (`FollowingListModal.tsx`), optional **Live & Streams** / **Likes** / **Bookmarks** profile tabs, and a **Live Now** banner in the profile header when streaming.
- [ ] 📋 **Day / Night (Light / Dark) Theme Toggle**: optional light theme switch saved for a later UI pass.
- [ ] 📋 **Edge & PWA Ops Polish**: Caddy `Cache-Control: no-cache` on SPA sub-routes (`/live/*`, `/p/*`, `/e/*`), `relay.firewisp.de` NIP-11 `contact`/`icon` metadata update, physical iPhone 15 PWA verification, and deferred streaming extras (WebRTC/WHEP, optional HLS liveness probe, HLS 30s buffer trimming).
- [x] ✅ **Encrypted Direct Messages UI (NIP-17)**: wired the fail-closed NIP-17 gift-wrap/seal engine in `src/lib/nostr/nip17.ts` into a full `/messages` inbox & thread view with `kind: 10050` relay discovery and click-to-reveal media privacy.
- [x] ✅ **Live NIP-05 Verification Checkmark**: verified `user@domain` via `/.well-known/nostr.json` with caching and verified badges on profiles & hover preview cards.
- [x] ✅ **NIP-69 Zap Polls (`kind: 6969`)**: added inline Zap Poll creation in `Composer.tsx`, signed `poll_option` NIP-57 vote zaps (`nip57.ts` + `ZapModal.tsx`), fail-closed `kind: 9735` sats/voter tallying (`zapPolls.ts` + `ZapPollCard.tsx`), and feed/profile kind `6969` indexing.
- [x] ~~**Domain Migration Helper**~~: skipped migration wizard; `firewisp.rtard.de` permanently redirects (`301`) to `https://firewisp.de`.

### Android — Shipped (`v1.3.11`) & Next (`v1.3.12+`)
- [x] ✅ **Video / Live Player Controls Layout (`v1.3.10`)**: moved the volume bar down just above the bottom `LIVE` / timeline bar, moved the mini equaliser onto the `LIVE` bar row, and removed the duplicate mute button (keeping one mute toggle on the volume bar).
- [x] ✅ **Live Streams Freshness & Ended-Show Filtering (NIP-53) (`v1.3.10`)**: ported Web's tombstone-aware `latestActivitySeen` guard (preventing lagging relays from resurrecting `ended` streams), parsed `ends` with the 2h heartbeat / 3h active-chat freshness window + playable HTTPS `streamingUrl` check, and added a 12h `since` bound to `live-activities` discovery.
- [x] ✅ **Live Stream Chat Delivery Parity (NIP-53) (`v1.3.10`)**: capped host/streamer NIP-65 relays so `LIVE_DISCOVERY_RELAYS` and `wss://relay.firewisp.de` are never truncated, forwarded matching `live-chat-discovery` kind `1311` events to the open stream, bypassed bad-relay/cooldown gates for active chat relays, eliminated the kind `10002` EOSE-vs-`EventRouter` race, normalized `a`-tag case & `30311:` prefix, fetched kind `9735` zap comments by `#e` as well as `#a`, re-subscribed after `forceReconnectAll()`, and switched live profile lookups to `rememberProfile`.
- [x] ✅ **Live Stream Chat `@` Mention Autocomplete (`v1.3.10`)**: wired `eventPersistence` and `KeyRepository` into `LiveStreamViewModel`, fixed blank `@` filtering past uncached follows, ranked active stream chatters/host first with `ProfileRepository.search()`, debounced NIP-50 search (200ms) with `"mention-"` priority prefix, overlaid the dropdown inside the chat pane above the composer, and rendered `@displayName` pills instead of raw `nostr:nprofile1...`.
- [x] ✅ **Block-Height Stamping for Sent Zaps (`v1.3.10`)**: appended `blockheight` on outgoing kind `9734` zap requests in `ZapSender.sendZap` (honouring the existing toggle), added `Nip57.getZapBlockHeight` (embedded 9734 first, outer 9735 fallback), and displayed zap block heights in Feed/Profile `ZapRow`, `ZapInspectorDialog`, Notifications, DM zaps, and Live Chat `ZapAnnouncementBubble`.
- [x] ✅ **Strip `client` & `blockheight` Tags from Anonymous/Private Zaps (`v1.3.11`)**: skip `client` and `blockheight` tags in `ZapSender.buildZapExtraTags` when `isAnonymous || isPrivate`, guard `EventRepository.addOptimisticZap` with `!isPrivate`, and cover with `ZapSenderExtraTagsTest`.
- [x] ✅ **NIP-XX Optional Block-Hash Support (`["blockheight", "<height>", "<blockhash>"]`) (`v1.3.11`)**: emit optional 64-hex `<blockhash>` not-before tag on public non-zap events (omitted on `kind: 9734` zaps per NIP-XX) and validate 64-hex hashes on inbound tags.
- [x] ✅ **Major Debloat & Privacy Cut (`v1.3.11`)**:
  - Removed **Fiat Mode & CoinGecko polling** (`ExchangeRateRepository`, `FiatPreferences`, `WispApp.onCreate()` `api.coingecko.com` fetch, `AuthViewModel` first-account USD default, `InterfaceScreen` UI & `fiatMode` branches) and **balance-visibility / sats-unit toggles** (`WalletBalanceDisplayMode`, `BalanceUnit` — always show sats cleanly).
  - Removed **Spark Wallet (`breez-sdk-spark`)** (~10 MB smaller APK, removes `SparkRepository`, `BREEZ_API_KEY` in `BuildConfig` / audit `M-5`, and 2s Spark logout hang; keeps **NWC / NIP-47** + external Lightning wallet zaps 100% Tor-routed).
  - Removed **Drafts & Scheduled Posts** (`DraftsScreen`, `DraftsViewModel`, `Nip37`, drawer entry, and compose draft/schedule controls).
  - Removed **`FeedContentFilter` switcher & backend** (`All / Notes / Gallery / Polls` button in `FeedScreen.kt` + `FeedSubscriptionManager`/`FeedViewModel`/`EventRepository` kind-filter plumbing).
  - Removed **`SocialGraphScreen` & `SocialGraphViewModel`** (1,149 LOC interactive Canvas graph UI + drawer entry) while retaining the SQLite WoT engine (`ExtendedNetworkRepository` + `SocialGraphDb`).
  - Removed **dead screens & unused boot code** (`AuthScreen`, `WatchOnlyOnboardingScreen`, `ExistingUserOnboardingScreen`, unused `liveMetricsClient` / `OnlineCard`), **Relay Health & Console** screens/drawer items (keeping 5-tap Diagnostics logger for crash logs), **Custom HSV Theme picker + preset themes** (locked to default Fire Wisp dark theme `0xFFFF9800`), and **Zap Icon toggle** (locked strictly to Lightning bolt ⚡).
  - Polished copy & drawer: fixed `"Fire Wisp v$versionName"` across Drawer & Interface settings, updated link-preview descriptions, renamed `"Set up wallet"` to **`NWC`**, added drawer **Home** (`For You`) + **Feeds** (`Follows`), and removed the duplicate Mobile Data Saving row from the side drawer.
- [x] ✅ **First-Launch & Login Screen Overhaul (`v1.3.11`)**: removed the 5-screen `ExistingUserOnboardingScreen` tutorial completely, killed the pre-login `wss://premium.primal.net` 300-avatar collage in `SplashViewModel`/`SplashScreen`, added a centered top e-ink Bitcoin Block Clock, and surfaced installed **Amber / Amethyst** buttons with real launcher icons directly on `SplashScreen`.
- [x] ✅ **Faster App Startup — Straight to Home Screen (Option B) (`v1.3.11`)**: bypassed `LoadingScreen` on warm starts (`startDestination = Routes.FEED`), fixed `(deepLinkUri, currentRoute)` & `(pendingShare, currentRoute)` routing, added reactive avatar & `computeFeedSinceTimestamp` / 3s post-EOSE empty-feed exit fixes, implemented two-stage ObjectBox seeding, cached `KeyRepository` `EncryptedSharedPreferences` process-wide (`@Volatile` singleton), lazy-scoped 5 non-home ViewModels out of root `WispNavHost`, and deferred `TorManager.init()` (when Tor is off) and `ZapSender.init()` off cold boot.
- [x] ✅ **Home Top Bar, Data Saver Toggle & Block Height Placement (`v1.3.11`)**: shipped 1-row Home top bar (`[Avatar] [🏠 Home] [Follows ▾] [DataSaver●] [👥] [⬡]`) splitting `Home` (`For You`) into its own 1-tap pill and grouping `Follows / Extended / Trending / Relay / Lists / Hashtags` in the second dropdown plus top-right Mobile Data Saving toggle; rendered matte dark e-ink **Block Height** counters right-aligned in `NotificationsScreen.kt` and above `"What's on your mind?"` in `ComposeScreen.kt`.
- [x] ✅ **Profile `Feed` Tab (`v1.3.11`)**: kept **`Notes`** for own top-level posts (deduplicated pinned notes) and added **`Feed`** right after `Notes` in `UserProfileScreen.kt` showing combined chronological activity (notes + replies + reposts + lazy-loaded `kind: 7` reactions).
- [x] ✅ **WoT Background Auto-Refresh & Split Notification Filter (`v1.3.11`)**: enabled quiet background WoT rebuilds/refreshes (Wi-Fi/unmetered + non-Data-Saver, 24–72h cadence), split **Notifications/Replies WoT filtering** from Feed WoT in `SafetyPreferences`/`SafetyFiltersTab`, replaced pre-query clears with transactional `SocialGraphDb.replaceAllAtomically`, and added manual **Refresh WoT** controls.
- [x] ✅ **Link Previews & Quick-Access Translate (`v1.3.11`)**: added `SafeHttp`-hardened `fetchSpotifyOembed` (`https://open.spotify.com` strict match), defaulted public `linkPreviewsEnabled = true` (`dmLinkPreviewsEnabled = false`), and added an inline **`Translate` / `Show Original`** action at the bottom of posts in `PostCard.kt` when local offline dictionaries are installed.
- [x] ✅ **Live Streams: Vertical Left Volume Bar + Chat `@` Mentions & Emotes Full Fix (`v1.3.11`)**: replaced the horizontal live volume bar in `FireWispVideoControls.kt` with a vertical left-edge bar + 50% larger mute icon, removed the duplicate bottom Play/Pause button, shifted `LIVE` / `Go Live` clear of the volume bar, cached NIP-50/ObjectBox mention search hits in `ProfileRepository`, added non-focusable `@` and `:shortcode:` autocompletes + NIP-30 custom emotes, and preserved `https://` reaction emoji URLs.
- [x] ✅ **Instant Logout (`v1.3.11`)**: moved relay/NWC/cache teardown behind immediate `Routes.SPLASH` / `Routes.LOADING` transitions and serialized subsequent logins via `awaitAccountSwitch()`.
- [ ] 📋 **Remaining Next Release (`v1.3.12+`)**: animated vector/Lottie splash screen, `.jsonl` archive backup/restore, and optional Zapped Posts feed.
