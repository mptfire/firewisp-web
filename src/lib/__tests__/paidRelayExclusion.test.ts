import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CURATED_EXPLORE_RELAYS, DEFAULT_RELAYS } from '../constants';
import { THREAD_SWEEP_RELAYS } from '../nostr/threadFallback';
import { EXTRA_NIP50_SEARCH_RELAYS } from '../nostr/searchHelpers';
import { ARCHIVE_HISTORY_RELAYS } from '../nostr/archiveSearch';
import { LIVE_DISCOVERY_RELAYS } from '../nostr/nip53';
import { DEFAULT_BUNKER_RELAYS } from '../nostr/signer';

/**
 * nostr.wine is a paid relay. Its own NIP-11 document (fetched 2026-12-12) declares:
 *
 *   payment_required: true
 *   restricted_writes: true
 *   created_at_upper_limit: 300   <- unauthenticated clients see only the last 5 min
 *   max_limit: 1000
 *
 * Every list below exists to fetch *historical* content (missing thread notes, deep
 * archive search, quoted notes, hashtag backfill), which a five-minute window can
 * never satisfy. It was also listed at the FRONT of ARCHIVE_HISTORY_RELAYS.
 *
 * Separately, `wss://relay.nostr.wine` has NO DNS RECORD AT ALL - the canonical host
 * is `nostr.wine`. It was hardcoded in EXTRA_NIP50_SEARCH_RELAYS and in the Android
 * DEFAULT_SEARCH_RELAYS, so every search wasted a connection on an unresolvable host.
 *
 * `wss://nos.lol` and `wss://nostr.mom` were retired from curated/default lists after
 * prolonged WebSocket outage/close_1006 timeouts (Dec 2026).
 *
 * These guards keep these mistakes from being reintroduced.
 */
const PAID_RELAY = 'nostr.wine';
const DEAD_HOST = 'relay.nostr.wine';
const RETIRED_DEAD_RELAYS = ['nos.lol', 'nostr.mom'] as const;

const CURATED_LISTS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ['DEFAULT_RELAYS', DEFAULT_RELAYS.map((r) => r.url)],
  ['CURATED_EXPLORE_RELAYS', CURATED_EXPLORE_RELAYS],
  ['LIVE_DISCOVERY_RELAYS', LIVE_DISCOVERY_RELAYS],
  ['DEFAULT_BUNKER_RELAYS', DEFAULT_BUNKER_RELAYS],
  ['THREAD_SWEEP_RELAYS', THREAD_SWEEP_RELAYS],
  ['EXTRA_NIP50_SEARCH_RELAYS', EXTRA_NIP50_SEARCH_RELAYS],
  ['ARCHIVE_HISTORY_RELAYS', ARCHIVE_HISTORY_RELAYS],
];

describe('paid and unresolvable relays are excluded from curated lists', () => {
  for (const [name, list] of CURATED_LISTS) {
    it(`${name} contains no paid nostr.wine relay`, () => {
      for (const url of list) {
        expect(url.includes(PAID_RELAY), `${name} must not list ${url}`).toBe(false);
      }
    });

    it(`${name} contains no unresolvable relay.nostr.wine host`, () => {
      for (const url of list) {
        expect(url.includes(DEAD_HOST), `${name} must not list ${url}`).toBe(false);
      }
    });

    it(`${name} contains no retired dead default relays (nos.lol / nostr.mom)`, () => {
      for (const url of list) {
        for (const dead of RETIRED_DEAD_RELAYS) {
          expect(url.includes(dead), `${name} must not list ${url}`).toBe(false);
        }
      }
    });

    it(`${name} has no duplicate entries`, () => {
      expect(new Set(list).size).toBe(list.length);
    });
  }

  it('still offers real archive relays after the removal', () => {
    expect(ARCHIVE_HISTORY_RELAYS.length).toBeGreaterThanOrEqual(3);
    expect(ARCHIVE_HISTORY_RELAYS).toContain('wss://relay.nostr.band');
    expect(THREAD_SWEEP_RELAYS.length).toBeGreaterThanOrEqual(6);
    expect(EXTRA_NIP50_SEARCH_RELAYS).toContain('wss://search.nos.today');
  });

  it('source tree never references the unresolvable relay.nostr.wine host', () => {
    const srcDir = join(__dirname, '..');
    const offenders: string[] = [];

    const walk = (dir: string) => {
      for (const entry of readdirSync(dir)) {
        if (entry === '__tests__') continue; // fixtures may name third-party relays
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
          walk(full);
          continue;
        }
        if (!/\.(ts|tsx)$/.test(entry)) continue;
        const text = readFileSync(full, 'utf8');
        // Ignore explanatory comments that document WHY the host was removed.
        const code = text
          .split('\n')
          .filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l))
          .join('\n');
        if (code.includes(DEAD_HOST)) offenders.push(full);
      }
    };

    walk(srcDir);
    expect(offenders, `dead host referenced in: ${offenders.join(', ')}`).toEqual([]);
  });
});
