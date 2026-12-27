import { describe, expect, it } from 'vitest'
import type { Event } from 'nostr-tools/pure'
import {
  encodeLiveNaddr,
  getReplayTimestamp,
  isLiveActivityNsfw,
  KIND_LIVE_ACTIVITY,
  LIVELIER_CHAT_RELAY,
  LIVELIER_DISCOVERY_RELAY,
  parseLiveActivity,
  sortReplaysByRecency,
  type LiveReplayItem,
} from '../nostr/nip53'

const HOST = 'a'.repeat(64)

function makeLiveEvent(tags: string[][], created_at = 1_700_000_000): Event {
  return {
    id: Math.random().toString(16).slice(2).padEnd(64, 'b'),
    pubkey: HOST,
    created_at,
    kind: KIND_LIVE_ACTIVITY,
    tags,
    content: '',
    sig: '0'.repeat(128),
  }
}

describe('Batch B — live.firewisp.de NSFW, Livelier, and Replays', () => {
  it('flags NSFW streams via content-warning tag, hashtags, or 18+/emoji title', () => {
    const cw = parseLiveActivity(
      makeLiveEvent([
        ['d', 's1'],
        ['title', 'Late night chat'],
        ['content-warning', 'adult content'],
      ]),
    )!
    const tag = parseLiveActivity(
      makeLiveEvent([
        ['d', 's2'],
        ['title', 'Stream'],
        ['t', 'NSFW'],
      ]),
    )!
    const emoji = parseLiveActivity(
      makeLiveEvent([
        ['d', 's3'],
        ['title', 'Happy Holidays 🔞'],
      ]),
    )!
    const clean = parseLiveActivity(
      makeLiveEvent([
        ['d', 's4'],
        ['title', 'Dogtoshi FM Reggae Hour'],
        ['t', 'music'],
      ]),
    )!

    expect(isLiveActivityNsfw(cw)).toBe(true)
    expect(isLiveActivityNsfw(tag)).toBe(true)
    expect(isLiveActivityNsfw(emoji)).toBe(true)
    expect(isLiveActivityNsfw(clean)).toBe(false)
  })

  it('sorts NIP-53 replays most recent first with source relay naddr hints', () => {
    const older = parseLiveActivity(
      makeLiveEvent(
        [
          ['d', 'old-show'],
          ['title', 'Older Show'],
          ['status', 'ended'],
          ['ends', '1700001000'],
          ['recording', 'https://cdn.example.com/old.m3u8'],
        ],
        1_700_000_500,
      ),
    )!
    const newer = parseLiveActivity(
      makeLiveEvent(
        [
          ['d', 'new-show'],
          ['title', 'Newer Show'],
          ['status', 'ended'],
          ['ends', '1700009000'],
          ['recording', 'https://cdn.example.com/new.mp4'],
        ],
        1_700_008_000,
      ),
    )!

    const items: LiveReplayItem[] = [
      {
        aTag: `30311:${HOST}:old-show`,
        activity: older,
        sourceRelay: 'wss://relay.primal.net',
        naddr: encodeLiveNaddr(HOST, 'old-show', ['wss://relay.primal.net']),
        timestamp: getReplayTimestamp(older),
      },
      {
        aTag: `30311:${HOST}:new-show`,
        activity: newer,
        sourceRelay: 'wss://relay.snort.social',
        naddr: encodeLiveNaddr(HOST, 'new-show', ['wss://relay.snort.social']),
        timestamp: getReplayTimestamp(newer),
      },
    ]

    const sorted = sortReplaysByRecency(items)
    expect(sorted[0].activity.dTag).toBe('new-show')
    expect(sorted[0].sourceRelay).toBe('wss://relay.snort.social')
    expect(sorted[0].naddr.startsWith('naddr1')).toBe(true)
    expect(LIVELIER_DISCOVERY_RELAY).toBe('wss://livestream.livelier.live')
    expect(LIVELIER_CHAT_RELAY).toBe('wss://livechat.livelier.live')
  })
})
