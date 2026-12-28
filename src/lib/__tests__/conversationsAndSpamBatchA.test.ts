import { describe, expect, it } from 'vitest'
import type { Event } from 'nostr-tools/pure'
import { buildConversationEntries } from '../../components/ConversationsFeed'
import { evaluateNoteSpam } from '../nostr/spamFilter'

const ME = '1'.repeat(64)
const FRIEND = '2'.repeat(64)
const SPAMMER = '3'.repeat(64)

function makeNote(overrides: Partial<Event> = {}): Event {
  return {
    id: Math.random().toString(16).slice(2).padEnd(64, 'a'),
    pubkey: FRIEND,
    created_at: 1_700_000_100,
    kind: 1,
    tags: [['p', ME]],
    content: 'Hello from a real Nostr conversation',
    sig: '0'.repeat(128),
    ...overrides,
  }
}

describe('Batch A — Conversations feed & ETH-drop spam hardening', () => {
  it('blocks evmorbit / holiday ETH drop scam spam notes', () => {
    const scam1 = makeNote({
      pubkey: SPAMMER,
      content:
        '🎁❄️ HOLIDAY ETH DROP! ❄️🎁 🎮 On-chain game — win FREE ETH for activity! 🏆 👉 https://happy.evmorbit.cc/?ref=6h3lmv 🚀 Limited New Year pool! 💎',
    })
    const scam2 = makeNote({
      pubkey: SPAMMER,
      content:
        '🎅🚀 NEW YEAR GAME — WIN ETH! 🚀🎅 🎯 AI scan = ticket to FREE ETH airdrop! 💰 🎁 https://happy.evmorbit.cc/?ref=gm2i1a',
    })
    const legit = makeNote({
      pubkey: FRIEND,
      content: 'Nice stream tonight, playing some reggae on Dogtoshi FM!',
    })

    expect(evaluateNoteSpam(scam1, { myPubkey: ME, follows: new Set([FRIEND]) }).isSpam).toBe(true)
    expect(evaluateNoteSpam(scam2, { myPubkey: ME, follows: new Set([FRIEND]) }).isSpam).toBe(true)
    expect(evaluateNoteSpam(legit, { myPubkey: ME, follows: new Set([FRIEND]) }).isSpam).toBe(false)
  })

  it('catches emoji-rotated and domain-rotated cross-account duplicate bot waves', () => {
    const seen = new Map<string, Set<string>>()
    const botA = 'a'.repeat(64)
    const botB = 'b'.repeat(64)
    const wave1 = makeNote({
      pubkey: botA,
      content: '🎄✨ Check your eligibility for the seasonal bonus right now! https://rotated-one.cc/?ref=aaa111 💰',
    })
    const wave2 = makeNote({
      pubkey: botB,
      content: '🎁❄️ Check your eligibility for the seasonal bonus right now! https://rotated-two.cc/?ref=bbb222 🚀',
    })
    // First unfollowed post primes the tracker; second distinct bot with rotated emojis + domain gets caught
    evaluateNoteSpam(wave1, { myPubkey: ME, follows: new Set([FRIEND]), seenContentAuthors: seen })
    const res2 = evaluateNoteSpam(wave2, { myPubkey: ME, follows: new Set([FRIEND]), seenContentAuthors: seen })
    expect(res2.isSpam).toBe(true)
    expect(res2.reasons).toContain('duplicate copy-paste flood')
  })

  it('filters spam out of Conversations and supports author/content search', () => {
    const own = makeNote({ id: 'a'.repeat(64), pubkey: ME, created_at: 100, tags: [], content: 'Working on Fire Wisp' })
    const reply = makeNote({
      id: 'b'.repeat(64),
      pubkey: FRIEND,
      created_at: 200,
      tags: [['p', ME], ['e', own.id]],
      content: 'That client looks very nice',
    })
    const ethSpam = makeNote({
      id: 'c'.repeat(64),
      pubkey: SPAMMER,
      created_at: 300,
      tags: [['p', ME]],
      content: '🎁❄️ HOLIDAY ETH DROP! https://happy.evmorbit.cc/?ref=1x1z81',
    })

    const res = buildConversationEntries({
      pubkey: ME,
      events: { [own.id]: own, [reply.id]: reply, [ethSpam.id]: ethSpam },
      notificationIds: [reply.id, ethSpam.id],
      follows: [FRIEND],
      profiles: { [FRIEND]: { display_name: 'Alice' } },
      query: '',
      wotOnly: false,
      spamFilterEnabled: true,
      isEventDeleted: () => false,
      isEventMuted: () => false,
      wotEntries: {},
      muteCounts: {},
      wotMinVouches: 2,
      nip85Enabled: false,
      nip85Scores: {},
      nip85MinRank: 10,
      wotCollectiveMuteDownrank: false,
      wotCollectiveMuteThreshold: 5,
    })

    expect(res.spamBlocked).toBe(1)
    expect(res.entries.map((e) => e.event.id)).toEqual([reply.id, own.id])

    const filtered = buildConversationEntries({
      pubkey: ME,
      events: { [own.id]: own, [reply.id]: reply, [ethSpam.id]: ethSpam },
      notificationIds: [reply.id, ethSpam.id],
      follows: [FRIEND],
      profiles: { [FRIEND]: { display_name: 'Alice' } },
      query: 'alice',
      wotOnly: false,
      spamFilterEnabled: true,
      isEventDeleted: () => false,
      isEventMuted: () => false,
      wotEntries: {},
      muteCounts: {},
      wotMinVouches: 2,
      nip85Enabled: false,
      nip85Scores: {},
      nip85MinRank: 10,
      wotCollectiveMuteDownrank: false,
      wotCollectiveMuteThreshold: 5,
    })

    expect(filtered.entries.map((e) => e.event.id)).toEqual([reply.id])
  })

  it('supports Global conversation scope showing active reply threads while excluding standalone notes and spam', () => {
    const standalone = makeNote({
      id: 'd'.repeat(64),
      pubkey: FRIEND,
      created_at: 400,
      tags: [],
      content: 'Standalone broadcast post',
    })
    const globalReply = makeNote({
      id: 'e'.repeat(64),
      pubkey: '4'.repeat(64),
      created_at: 500,
      tags: [['e', standalone.id, '', 'reply'], ['p', FRIEND]],
      content: 'Active global reply thread on Nostr',
    })
    const globalSpamReply = makeNote({
      id: 'f'.repeat(64),
      pubkey: SPAMMER,
      created_at: 600,
      tags: [['e', standalone.id, '', 'reply']],
      content: '🎁❄️ HOLIDAY ETH DROP! https://happy.evmorbit.cc/?ref=abc',
    })

    const res = buildConversationEntries({
      pubkey: ME,
      scope: 'global',
      events: {
        [standalone.id]: standalone,
        [globalReply.id]: globalReply,
        [globalSpamReply.id]: globalSpamReply,
      },
      notificationIds: [],
      follows: [FRIEND],
      profiles: {},
      query: '',
      wotOnly: false,
      spamFilterEnabled: true,
      isEventDeleted: () => false,
      isEventMuted: () => false,
      wotEntries: {},
      muteCounts: {},
      wotMinVouches: 2,
      nip85Enabled: false,
      nip85Scores: {},
      nip85MinRank: 10,
      wotCollectiveMuteDownrank: false,
      wotCollectiveMuteThreshold: 5,
    })

    expect(res.spamBlocked).toBe(1)
    expect(res.entries.map((e) => e.event.id)).toEqual([globalReply.id])
    expect(res.entries[0].targetPath).toBe(`/e/${globalReply.id}`)
  })
})
