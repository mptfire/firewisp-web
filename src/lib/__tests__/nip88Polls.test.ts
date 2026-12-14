import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure'
import { describe, expect, it } from 'vitest'
import {
  buildNip88PollTags,
  buildNip88VoteTags,
  KIND_POLL,
  KIND_POLL_RESPONSE,
  parseNip88PollEvent,
  tallyNip88PollVotes,
} from '../nostr/nip88Polls'

describe('NIP-88 Standard Free Polls (kind 1068 & kind 1018)', () => {
  it('parses kind:1068 poll events, sanitizes relay hints, and rejects <2 options', () => {
    const authorSk = generateSecretKey()
    const valid = finalizeEvent(
      {
        kind: KIND_POLL,
        created_at: 1_700_000_000,
        tags: [
          ['option', 'opt-0', 'Coffee'],
          ['option', 'opt-1', 'Tea'],
          ['option', 'opt-1', 'Duplicate ignored'],
          ['polltype', 'multiplechoice'],
          ['endsAt', '1700086400'],
          ['relay', 'ws://127.0.0.1:4869'],
          ['relay', 'wss://relay.firewisp.de/'],
        ],
        content: 'Morning drink?',
      },
      authorSk,
    )

    const parsed = parseNip88PollEvent(valid)
    expect(parsed).toMatchObject({
      eventId: valid.id,
      question: 'Morning drink?',
      pollType: 'multiplechoice',
      endsAt: 1_700_086_400,
      relays: ['wss://relay.firewisp.de'],
      options: [
        { id: 'opt-0', label: 'Coffee' },
        { id: 'opt-1', label: 'Tea' },
      ],
    })

    const tooFew = finalizeEvent(
      {
        kind: KIND_POLL,
        created_at: 1_700_000_000,
        tags: [['option', 'opt-0', 'Only one']],
        content: 'Invalid poll',
      },
      authorSk,
    )
    expect(parseNip88PollEvent(tooFew)).toBeNull()
  })

  it('builds valid NIP-88 kind:1068 poll tags and kind:1018 vote tags', () => {
    const pollTags = buildNip88PollTags({
      options: [' Bitcoin ', 'Lightning', ''],
      pollType: 'singlechoice',
      endsAt: 1_700_086_400,
      relays: ['ws://localhost:7777', 'wss://relay.firewisp.de/'],
    })
    expect(pollTags).toEqual([
      ['option', 'opt-0', 'Bitcoin'],
      ['option', 'opt-1', 'Lightning'],
      ['polltype', 'singlechoice'],
      ['endsAt', '1700086400'],
      ['relay', 'wss://relay.firewisp.de'],
    ])

    const pollId = 'a'.repeat(64)
    expect(buildNip88VoteTags(pollId, ['opt-0', 'opt-0', 'opt-1'])).toEqual([
      ['e', pollId],
      ['response', 'opt-0'],
      ['response', 'opt-1'],
    ])
  })

  it('tallies verified votes, enforces endsAt cutoff, keeps latest vote per pubkey, and tracks myVotedOptions', () => {
    const authorSk = generateSecretKey()
    const aliceSk = generateSecretKey()
    const bobSk = generateSecretKey()

    const pollEv = finalizeEvent(
      {
        kind: KIND_POLL,
        created_at: 1_000,
        tags: [
          ['option', 'opt-0', 'Rust'],
          ['option', 'opt-1', 'TypeScript'],
          ['polltype', 'singlechoice'],
          ['endsAt', '2000'],
        ],
        content: 'Preferred language?',
      },
      authorSk,
    )
    const poll = parseNip88PollEvent(pollEv)!

    // Alice votes opt-0 first, then changes vote to opt-1
    const aliceVote1 = finalizeEvent(
      {
        kind: KIND_POLL_RESPONSE,
        created_at: 1_100,
        tags: buildNip88VoteTags(poll.eventId, ['opt-0']),
        content: '',
      },
      aliceSk,
    )
    const aliceVote2 = finalizeEvent(
      {
        kind: KIND_POLL_RESPONSE,
        created_at: 1_200,
        tags: buildNip88VoteTags(poll.eventId, ['opt-1']),
        content: '',
      },
      aliceSk,
    )

    // Bob votes opt-0 before cutoff
    const bobVote = finalizeEvent(
      {
        kind: KIND_POLL_RESPONSE,
        created_at: 1_500,
        tags: buildNip88VoteTags(poll.eventId, ['opt-0']),
        content: '',
      },
      bobSk,
    )

    // After endsAt cutoff -> ignored
    const lateVote = finalizeEvent(
      {
        kind: KIND_POLL_RESPONSE,
        created_at: 2_001,
        tags: buildNip88VoteTags(poll.eventId, ['opt-0']),
        content: '',
      },
      generateSecretKey(),
    )

    // Tampered signature -> ignored
    const forgedVote = { ...bobVote, id: 'f'.repeat(64) }

    const tally = tallyNip88PollVotes(
      poll,
      [aliceVote1, aliceVote2, bobVote, lateVote, forgedVote],
      aliceVote2.pubkey,
    )

    expect(tally.totalVoters).toBe(2)
    expect(tally.myVotedOptions).toEqual(['opt-1'])
    expect(tally.options).toEqual([
      { id: 'opt-0', label: 'Rust', votes: 1, pct: 50 },
      { id: 'opt-1', label: 'TypeScript', votes: 1, pct: 50 },
    ])

    // Multi-choice accepts multiple options in the latest response
    const multiPollEv = finalizeEvent(
      {
        kind: KIND_POLL,
        created_at: 1_000,
        tags: [
          ['option', 'opt-0', 'A'],
          ['option', 'opt-1', 'B'],
          ['polltype', 'multiplechoice'],
        ],
        content: 'Pick all',
      },
      authorSk,
    )
    const multiPoll = parseNip88PollEvent(multiPollEv)!
    const aliceMultiVote = finalizeEvent(
      {
        kind: KIND_POLL_RESPONSE,
        created_at: 1_100,
        tags: buildNip88VoteTags(multiPoll.eventId, ['opt-0', 'opt-1']),
        content: '',
      },
      aliceSk,
    )
    const multiTally = tallyNip88PollVotes(multiPoll, [aliceMultiVote], aliceSk ? aliceMultiVote.pubkey : null)
    expect(multiTally.totalVoters).toBe(1)
    expect(multiTally.myVotedOptions).toEqual(['opt-0', 'opt-1'])
    expect(multiTally.options[0].votes).toBe(1)
    expect(multiTally.options[1].votes).toBe(1)
  })

  it('caps parsed options strictly at 10 when an event provides extra option tags', () => {
    const sk = generateSecretKey()
    const manyOptions = Array.from({ length: 15 }, (_, i) => ['option', `opt-${i}`, `Choice ${i}`])
    const ev = finalizeEvent(
      {
        kind: KIND_POLL,
        created_at: 1_700_000_000,
        tags: [...manyOptions, ['endsAt', '1700086400']],
        content: 'Capped poll?',
      },
      sk,
    )
    const parsed = parseNip88PollEvent(ev)
    expect(parsed).not.toBeNull()
    expect(parsed?.options).toHaveLength(10)
    expect(parsed?.endsAt).toBe(1_700_086_400)
  })
})
