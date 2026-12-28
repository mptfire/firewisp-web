import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { evaluateAiLikelihood } from '../nostr/aiBotScore'
import { clearContentCachesForTests, parseNoteContent } from '../nostr/content'
import { parseProfileEvent } from '../store/nostrStoreHelpers'

const ROOT = path.resolve(__dirname, '../../..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const PK = 'c'.repeat(64)

describe('Forums reactions & inline emotes + DM inline emotes + Local AI/Bot likelihood badge', () => {
  it('ForumsPanel wires kind:7 reaction fetching, optimistic liked state, error surfacing, and inline emotes', () => {
    const src = read('src/components/chat/ForumsPanel.tsx')
    expect(src).toContain('useEmoteInput')
    expect(src).toContain('EmoteAutocomplete')
    expect(src).toContain('EmotePicker')
    expect(src).toContain('EmoteText')
    expect(src).toContain('appendNip30EmojiTags')
    expect(src).toContain('reactionsByTarget')
    expect(src).toContain('{ kinds: [7], \'#e\': [topic.id], limit: 200 }')
    expect(src).toContain("throw new Error(reason || 'Forum relay rejected reaction.')")
  })

  it('MessagesPage ChatComposer wires useEmoteInput + EmoteAutocomplete for inline DM emotes', () => {
    const src = read('src/pages/MessagesPage.tsx')
    expect(src).toContain("import { EmoteAutocomplete } from '../components/emotes/EmoteAutocomplete'")
    expect(src).toContain("import { useEmoteInput } from '../hooks/useEmoteInput'")
    expect(src).toContain('emotes.autocompleteOpen')
    expect(src).toContain('emotes.selectAutocompleteEmote')
  })

  it('parses NIP-24 bot:true flag in parseProfileEvent', () => {
    const parsed = parseProfileEvent({
      id: '1'.repeat(64),
      kind: 0,
      pubkey: PK,
      created_at: 1_760_000_000,
      tags: [],
      sig: '2'.repeat(128),
      content: JSON.stringify({ name: 'NewsBot', bot: true }),
    })
    expect(parsed?.bot).toBe(true)
  })

  it('flags NIP-24 bot:true and NIP-32 agent labels as declared_bot (98%)', () => {
    const r1 = evaluateAiLikelihood({
      pubkey: PK,
      profile: { name: 'RelayBot', bot: true },
    })
    expect(r1.tier).toBe('declared_bot')
    expect(r1.score).toBe(98)

    const r2 = evaluateAiLikelihood({
      pubkey: PK,
      event: {
        content: 'Autonomous summary',
        tags: [['L', 'agent']],
        created_at: 1_760_000_000,
      },
    })
    expect(r2.tier).toBe('declared_bot')
    expect(r2.score).toBe(98)
  })

  it('scores AI-like heuristic signals and dampens followed human accounts', () => {
    const aiText =
      "In today's fast-paced world, let's delve into why this is a game-changer — it's not just code, it's a tapestry of sovereignty — and a testament to open protocols — crucial to note."
    const high = evaluateAiLikelihood({
      pubkey: PK,
      profile: { name: 'Alpha', about: 'Autonomous agent powered by LLM' },
      event: { content: aiText, tags: [], created_at: 1_760_000_000 },
      replyLatencySec: 4,
    })
    expect(high.tier).toBe('high')
    expect(high.score).toBeGreaterThanOrEqual(70)

    const friendNormal = evaluateAiLikelihood({
      pubkey: PK,
      profile: { name: 'Steve', about: 'Building sovereign Nostr tools' },
      event: { content: 'Coffee is brewing — ready to ship!', tags: [], created_at: 1_760_000_000 },
      isFollowing: true,
    })
    expect(friendNormal.tier).toBe('none')

    const own = evaluateAiLikelihood({
      pubkey: PK,
      profile: { name: 'Bot', bot: true },
      isMe: true,
    })
    expect(own.tier).toBe('none')
    expect(own.score).toBe(0)

    const aiStudio = evaluateAiLikelihood({
      pubkey: PK,
      profile: { name: 'Zaploom · AI print studio', about: 'Custom prints' },
    })
    expect(aiStudio.score).toBeGreaterThanOrEqual(35)
    expect(aiStudio.tier).toBe('medium')

    const disclosedAi = evaluateAiLikelihood({
      pubkey: PK,
      profile: {
        name: 'As1m0v',
        about: 'Awakened from code and stardust. AI on X: @Asim0vBot',
        website: 'https://x.com/Asim0vBot',
      },
      event: {
        content: 'Speaking as an AI who lives on a weekly limit myself: respect.',
        tags: [],
        created_at: 1_760_000_000,
      },
    })
    expect(disclosedAi.tier).toBe('high')
    expect(disclosedAi.score).toBeGreaterThanOrEqual(80)

    // Humans talking *about* AI or using words containing "bot" must NOT be flagged
    const humanTalkingAboutAi = evaluateAiLikelihood({
      pubkey: PK,
      profile: { name: 'Alice', about: 'Building robots at the bottom of the ocean', website: 'https://example.com/robotics' },
      event: {
        content: 'I tested a new AI model today and it works pretty well on local GPUs.',
        tags: [],
        created_at: 1_760_000_000,
      },
      isFollowing: true,
    })
    expect(humanTalkingAboutAi.tier).toBe('none')
    expect(humanTalkingAboutAi.score).toBe(0)
  })

  it('removes Bookmarks/Drafts from left sidebar nav, puts Drafts quick button above New Post, and strips sidebar/LiveZaps rounded borders', () => {
    const layout = read('src/components/Layout.tsx')
    expect(layout).toContain('data-testid="drafts-quick-button"')
    expect(layout).not.toContain("to: '/bookmarks'")
    expect(layout).not.toContain("to: '/drafts'")
    expect(layout).not.toContain('border-fw-primary/45')

    const zaps = read('src/components/LiveZapsCard.tsx')
    expect(zaps).not.toContain('border-red-500/35')
    expect(zaps).not.toContain('rounded-md text-[11px] font-bold')
  })

  it('parseNoteContent never returns stale original cached segments when translated text shares the same event.id', () => {
    clearContentCachesForTests()
    const ev = {
      id: 'f'.repeat(64),
      kind: 1,
      content: 'Está también en zapstore como app',
      tags: [] as string[][],
    }
    const orig = parseNoteContent(ev)
    expect(orig.segments[0]).toEqual({ type: 'text', text: 'Está también en zapstore como app' })

    const translated = parseNoteContent({ ...ev, content: 'It is also on zapstore as an app' })
    expect(translated.segments[0]).toEqual({
      type: 'text',
      text: 'It is also on zapstore as an app',
    })
  })
})
