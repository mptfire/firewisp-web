import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  NOTE_REACTION_QUICK_EMOJIS,
  NOTE_REACTION_QUICK_TEXTS,
  searchEmotes,
  UNICODE_EMOTES,
} from '../emotes/catalog'
import { filterActiveLiveStreams, type LiveActivity } from '../nostr/nip53'

const ROOT_DIR = resolve(__dirname, '..', '..', '..')
const PK_HOST = 'a'.repeat(64)
const PK_STREAMER = 'b'.repeat(64)
const PK_OTHER = 'c'.repeat(64)

function makeActivity(overrides: Partial<LiveActivity> = {}): LiveActivity {
  return {
    eventId: 'e'.repeat(64),
    dTag: 'live-1',
    hostPubkey: PK_HOST,
    title: 'Test stream',
    status: 'live',
    streamingUrl: 'https://stream.example.com/live.m3u8',
    currentParticipants: 5,
    participants: [],
    relayHints: [],
    createdAt: 1_700_000_000,
    ...overrides,
  }
}

describe('Step 7 Stage B: Unified Live Count, Expanded Emotes & Semantic Token Migration', () => {
  it('filters active fresh live streams identically across muted pubkeys, ended/stale streams, and excludeATag', () => {
    const nowSec = 1_700_000_100
    const streams = {
      liveFresh: {
        aTagValue: `30311:${PK_HOST}:live-1`,
        activity: makeActivity({ dTag: 'live-1', createdAt: nowSec - 60 }),
        lastChatAt: nowSec - 30,
      },
      mutedByStreamer: {
        aTagValue: `30311:${PK_HOST}:live-muted`,
        activity: makeActivity({
          dTag: 'live-muted',
          hostPubkey: PK_OTHER,
          streamerPubkey: PK_STREAMER,
          createdAt: nowSec - 60,
        }),
        lastChatAt: nowSec - 20,
      },
      endedStream: {
        aTagValue: `30311:${PK_HOST}:live-ended`,
        activity: makeActivity({
          dTag: 'live-ended',
          status: 'ended',
          createdAt: nowSec - 30,
        }),
      },
      staleStream: {
        aTagValue: `30311:${PK_OTHER}:live-stale`,
        activity: makeActivity({
          dTag: 'live-stale',
          hostPubkey: PK_OTHER,
          createdAt: nowSec - 10_000,
        }),
      },
      secondFresh: {
        aTagValue: `30311:${PK_OTHER}:live-2`,
        activity: makeActivity({
          dTag: 'live-2',
          hostPubkey: PK_OTHER,
          createdAt: nowSec - 120,
        }),
        lastChatAt: nowSec - 60,
      },
    }

    const visible = filterActiveLiveStreams(streams, [PK_STREAMER], nowSec)
    expect(visible.map((s) => s.activity.dTag).sort()).toEqual(['live-1', 'live-2'])

    const excludingFirst = filterActiveLiveStreams(
      streams,
      [PK_STREAMER],
      nowSec,
      `30311:${PK_HOST}:live-1`,
    )
    expect(excludingFirst.map((s) => s.activity.dTag)).toEqual(['live-2'])
  })

  it('expands the standard Unicode emoticon catalog and NOTE_REACTION_QUICK_EMOJIS without duplicate shortcodes', () => {
    expect(UNICODE_EMOTES.length).toBeGreaterThanOrEqual(220)

    const shortcodes = UNICODE_EMOTES.map((e) => e.shortcode)
    expect(new Set(shortcodes).size).toBe(shortcodes.length)

    const quickEmojis = NOTE_REACTION_QUICK_EMOJIS.map((q) => q.emoji)
    expect(quickEmojis.length).toBe(18)
    expect(new Set(quickEmojis).size).toBe(18)
    expect(quickEmojis).toContain('😢')
    expect(quickEmojis[17]).toBe('℈')

    expect(NOTE_REACTION_QUICK_TEXTS.map((q) => q.token)).toEqual([
      'OMG',
      'OMFG',
      'LFG',
      'WAGMI',
      'NGMI',
    ])

    const noteCardSource = readFileSync(resolve(ROOT_DIR, 'src/components/NoteCard.tsx'), 'utf8')
    expect(noteCardSource).not.toContain('<Heart')
    expect(noteCardSource).toContain('<SmilePlus')

    const findUnicode = (q: string) => {
      const hit = searchEmotes(q).find((e) => e.kind === 'unicode')
      return hit?.kind === 'unicode' ? hit.unicode : undefined
    }
    expect(findUnicode('popcorn')).toBe('🍿')
    expect(findUnicode('vulcan')).toBe('🖖')
    expect(findUnicode('party_face')).toBe('🥳')
    expect(findUnicode('heart_hands')).toBe('🫶')
  })

  it('replaces legacy hardcoded canvas, card, muted, and border hex utilities across migrated screens', () => {
    const checkedFiles = [
      'src/components/Layout.tsx',
      'src/components/NoteCard.tsx',
      'src/pages/SettingsPage.tsx',
      'src/components/settings/SettingsSection.tsx',
      'src/components/settings/AppearanceSection.tsx',
      'src/pages/FeedPage.tsx',
      'src/pages/SearchPage.tsx',
      'src/pages/ProfilePage.tsx',
      'src/pages/MessagesPage.tsx',
      'src/pages/NotificationsPage.tsx',
    ]
    const bannedUtilities = [
      'bg-[#0e0e11]',
      'bg-[#15161c]',
      'text-[#8c8a82]',
      'text-[#6f6d66]',
      'border-[#20222c]',
    ]

    for (const rel of checkedFiles) {
      const content = readFileSync(resolve(ROOT_DIR, rel), 'utf8')
      for (const token of bannedUtilities) {
        expect(content, `${rel} still contains ${token}`).not.toContain(token)
      }
    }
  })
})
