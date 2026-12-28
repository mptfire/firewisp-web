import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { clearContentCachesForTests, parseNoteContent } from '../nostr/content'
import { parseProfileEvent } from '../store/nostrStoreHelpers'

const ROOT = path.resolve(__dirname, '../../..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const PK = 'c'.repeat(64)

describe('Forums reactions & inline emotes + DM inline emotes + sidebar & translation cache', () => {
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
