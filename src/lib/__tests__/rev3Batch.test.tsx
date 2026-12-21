// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { EmoteText } from '../../components/emotes/EmoteText'
import { parseNip30Reaction, tokenizeTextWithEmotes } from '../emotes/nip30'
import { useSettingsStore } from '../store/useSettingsStore'
import {
  addScheduledPost,
  clearAllScheduledPosts,
  listScheduledPosts,
  MAX_SCHEDULED_RETRIES,
  removeScheduledPost,
  requeueScheduledPost,
  takeDueScheduledPosts,
} from '../scheduledPosts'
import { buildBuiltinEmojiMapFromText, getBuiltinEmoteByKey } from '../nostr/customEmotes'

const root = process.cwd()
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8')
const PK_A = 'a'.repeat(64)
const PK_B = 'b'.repeat(64)

afterEach(() => {
  localStorage.clear()
})

describe('scheduled posts (local queue, account-scoped)', () => {
  it('adds, lists, cancels, isolates by authorPubkey, and bounds retries', () => {
    const now = Math.floor(Date.now() / 1000)
    const future = addScheduledPost('future note', now + 3600, PK_A)
    const past = addScheduledPost('due note', now - 10, PK_A)
    const otherAcct = addScheduledPost('account B note', now - 10, PK_B)
    expect(future).toBeTruthy()
    expect(past).toBeTruthy()
    expect(otherAcct).toBeTruthy()
    expect(listScheduledPosts(PK_A).map((p) => p.text)).toEqual(['due note', 'future note'])
    expect(listScheduledPosts(PK_B).map((p) => p.text)).toEqual(['account B note'])

    // Account B sweep must NEVER take Account A's due posts (AUD-01)
    const dueA = takeDueScheduledPosts(PK_A, now)
    expect(dueA.map((p) => p.text)).toEqual(['due note'])
    expect(listScheduledPosts(PK_A).map((p) => p.text)).toEqual(['future note'])
    expect(listScheduledPosts(PK_B).map((p) => p.text)).toEqual(['account B note'])

    // requeue on publish failure (capped at MAX_SCHEDULED_RETRIES)
    expect(requeueScheduledPost(dueA[0])).toBe(true)
    expect(listScheduledPosts(PK_A).some((p) => p.text === 'due note')).toBe(true)
    expect(requeueScheduledPost({ ...dueA[0], attempts: MAX_SCHEDULED_RETRIES - 1 })).toBe(false)

    // cancel (cannot delete another account's item)
    expect(removeScheduledPost(future!.id, PK_B).map((p) => p.text)).toEqual(['account B note'])
    expect(listScheduledPosts(PK_A).some((p) => p.id === future!.id)).toBe(true)
    const left = removeScheduledPost(future!.id, PK_A)
    expect(left.some((p) => p.id === future!.id)).toBe(false)

    // hardLogout clears all accounts' queues
    clearAllScheduledPosts()
    expect(listScheduledPosts(PK_A)).toEqual([])
    expect(listScheduledPosts(PK_B)).toEqual([])
  })

  it('rejects empty text, invalid pubkey, non-finite timestamps, and nsec secrets', () => {
    expect(addScheduledPost('   ', 123, PK_A)).toBeNull()
    expect(addScheduledPost('x', NaN, PK_A)).toBeNull()
    expect(addScheduledPost('x', 123, 'not-a-pubkey')).toBeNull()
    expect(addScheduledPost('x', 123, null)).toBeNull()
    expect(
      addScheduledPost(
        'my key nsec1vl029mgpspedva04g90vltkh6fvh240zqtv9k0t9af8935ke9laqsnlfe5',
        123,
        PK_A,
      ),
    ).toBeNull()
  })

  it('ignores legacy unscoped entries in localStorage instead of publishing under another account', () => {
    localStorage.setItem(
      'firewisp_scheduled_posts_v1',
      JSON.stringify([{ id: 'legacy1', text: 'old unscoped', scheduledFor: 1, createdAt: 1 }]),
    )
    expect(listScheduledPosts(PK_A)).toEqual([])
    expect(takeDueScheduledPosts(PK_A, 9999999999)).toEqual([])
  })
})

describe('rev3 source pins', () => {
  it('Composer + inline composer: Cancel and Schedule buttons next to Publish, schedule panel + pending list', () => {
    const composer = read('src/components/Composer.tsx')
    expect(composer).toContain('data-testid="composer-cancel"')
    expect(composer).toContain('data-testid="composer-schedule"')
    expect(composer).toContain('data-testid="composer-schedule-confirm"')
    expect(composer).toContain('addScheduledPost(cleanText, ts, pubkey)')
    const feed = read('src/pages/FeedPage.tsx')
    expect(feed).toContain('data-testid="scheduled-posts-list"')
    expect(feed).toContain('removeScheduledPost(p.id, pubkey)')
  })

  it('Layout runs account-scoped scheduled-post sweep with nsec guard; external links open in a new tab', () => {
    const layout = read('src/components/Layout.tsx')
    expect(layout).toContain('takeDueScheduledPosts(ownerPk)')
    expect(layout).toContain('containsNsecSecret(post.text)')
    expect(layout).toContain('requeueScheduledPost(post)')
    expect(layout).toContain('setInterval(sweep, 30_000)')
    expect(layout).not.toContain('InAppBrowserModal')
    expect(layout).not.toContain('setInAppBrowserUrl')
  })

  it('Notifications metric cells are icon-only + multi-select', () => {
    const page = read('src/pages/NotificationsPage.tsx')
    expect(page).toContain('NotifMetricIcon')
    expect(page).not.toContain('<span>{spec.label}</span>')
    expect(page).toContain("grayscale opacity-40") // colour only when selected
    expect(page).toContain('grid grid-cols-7 gap-1') // evenly spread
    expect(page).toContain('prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]')
    const icon = read('src/components/NotifMetricIcon.tsx')
    expect(icon).toContain('#38BDF8') // replies
    expect(icon).toContain('#FB7185') // reactions
    expect(icon).toContain('#FF9800') // zaps
    expect(icon).toContain('#34D399') // reposts
    expect(icon).toContain('#A78BFA') // mentions
    expect(icon).toContain('#2DD4BF') // quotes
    expect(icon).toContain('#E8590C') // scraps
    expect(icon).not.toMatch(/fill="#[0-9a-fA-F]{8}"/)
  })
})

describe('animated Pepe emotes (folded into the FireWisp inventory)', () => {
  const kept = ['PepeLaugh', 'PepeHands', 'PepeWhy', 'PepeBruh', 'PepeMoney', 'peepoHey', 'peepoClap']
  const dropped = ['PepePls', 'pepeJam', 'peepoLeave', 'peepoDJ', 'peepoArrive', 'Pepega']
  it('registers the 7 BetterTTV pepe built-ins with local assets inside the FireWisp inventory (no separate Standard pack)', () => {
    for (const name of kept) {
      const emote = getBuiltinEmoteByKey(`:${name.toLowerCase()}:`)
      expect(emote, `pepe emote :${name}:`).toBeTruthy()
      expect(emote!.localSrc).toBe(`/emotes/standard/${name}.webp`)
      expect(existsSync(resolve(root, `public/emotes/standard/${name}.webp`))).toBe(true)
      expect(existsSync(resolve(root, `public/emotes/standard/small/${name}.webp`))).toBe(true)
    }
    for (const name of dropped) {
      expect(getBuiltinEmoteByKey(`:${name.toLowerCase()}:`), `dropped :${name}: must be gone`).toBeFalsy()
    }
    const map = buildBuiltinEmojiMapFromText('hi :PepeLaugh: :peepoHey:')
    expect(map.get('PepeLaugh')).toBe('/emotes/standard/PepeLaugh.webp')
    expect(map.get('peepoHey')).toBe('/emotes/standard/peepoHey.webp')
    const catalog = read('src/lib/emotes/catalog.ts')
    expect(catalog).not.toContain('STANDARD_PEPE_EMOTE_DEFS')
    expect(catalog).toContain('PEPE_REACTION_EMOTES')
    expect(read('src/components/emotes/EmotePicker.tsx')).not.toContain('STANDARD_PEPE_EMOTE_DEFS')
  })

  it('T15: renders local first-party /emotes/ under Links-only while blocking remote https emotes, and matches NIP-30 shortcodes case-insensitively', () => {
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    // Mixed-case text matches lowercase tag (e.g. :PepeLaugh: vs ["emoji", "pepelaugh", ...])
    const tokens = tokenizeTextWithEmotes(
      'gm :PepeLaugh: :peepoHey:',
      new Map([['pepelaugh', '/emotes/standard/PepeLaugh.webp']]),
    )
    expect(tokens.some((t) => t.type === 'emoji' && t.url === '/emotes/standard/PepeLaugh.webp')).toBe(true)

    const reaction = parseNip30Reaction({
      content: ':PepeLaugh:',
      tags: [['emoji', 'pepelaugh', 'https://firewisp.de/emotes/standard/PepeLaugh.webp']],
    })
    expect(reaction).toEqual({
      kind: 'custom',
      shortcode: 'PepeLaugh',
      url: '/emotes/standard/PepeLaugh.webp',
    })

    // Under Links-only (inlineMediaPlayback: false), first-party /emotes/ renders as <img>
    // while remote third-party https:// emotes stay held back as literal :shortcode:
    useSettingsStore.setState({ inlineMediaPlayback: false, mobileDataSaving: false })
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => {
      root.render(
        <EmoteText
          text="hi :PepeLaugh: and :remote:"
          emojiMap={
            new Map([
              ['pepelaugh', '/emotes/standard/PepeLaugh.webp'],
              ['remote', 'https://tracker.example.com/remote.webp'],
            ])
          }
        />,
      )
    })
    const imgs = Array.from(container.querySelectorAll('img'))
    expect(imgs).toHaveLength(1)
    expect(imgs[0].getAttribute('src')).toBe('/emotes/standard/PepeLaugh.webp')
    expect(container.textContent).toContain(':remote:')
    act(() => root.unmount())
    container.remove()
    useSettingsStore.setState({ inlineMediaPlayback: true, mobileDataSaving: false })

    // Live chat & mini-player chat merge built-ins via mergeEmojiMaps (never object spread)
    const liveSrc = read('src/pages/LiveStreamPage.tsx')
    const miniSrc = read('src/components/FloatingStreamPlayer.tsx')
    expect(liveSrc).toContain('mergeEmojiMaps(\n        buildBuiltinEmojiMapFromText(msg.content),')
    expect(miniSrc).toContain('mergeEmojiMaps(\n        buildBuiltinEmojiMapFromText(msg.content),')

    // Standard reaction popup & picker expose the 7-Pepe row, drop OMG text row & coin/key clutter
    const noteCardSrc = read('src/components/NoteCard.tsx')
    const pickerSrc = read('src/components/emotes/EmotePicker.tsx')
    expect(noteCardSrc).toContain('data-testid="standard-pepe-row"')
    expect(noteCardSrc).not.toContain('NOTE_REACTION_QUICK_TEXTS')
    expect(pickerSrc).toContain('data-testid="picker-pepe-row"')
    // Media & Feed Replies switchers are flat single-layer toggles (no outer box-in-box border)
    const layoutSrc = read('src/components/Layout.tsx')
    expect(layoutSrc).toContain('aria-label="Media previews playback mode"\n                      className="inline-flex items-center gap-1 shrink-0"')
  })
})
