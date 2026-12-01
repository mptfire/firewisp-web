import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { searchEmotes, UNICODE_EMOTES } from '../emotes/catalog'
import {
  buildEmojiMapFromRecord,
  extractNip30EmojiMap,
  extractProfileNip30Emojis,
  MAX_NIP30_TAGS_PER_EVENT,
  MAX_PROFILE_NIP30_EMOJIS,
  parseNip30Reaction,
  tokenizeTextWithEmotes,
} from '../emotes/nip30'
import {
  convertAsciiBeforeCursor,
  convertSafeAsciiText,
} from '../emotes/asciiConvert'
import {
  applyEmoteInsertion,
  detectShortcodeTrigger,
} from '../emotes/autocomplete'
import {
  clearRecentEmotes,
  loadRecentEmotes,
  MAX_RECENT_EMOTES,
  RECENT_EMOTES_STORAGE_KEY,
  recordRecentEmote,
} from '../../hooks/useEmoteInput'

describe('Fire Wisp Wave 3 — Unicode-Only Universal Emoticons & Inbound NIP-30', () => {
  const origLocalStorage = globalThis.localStorage
  let storageMap: Map<string, string>

  beforeEach(() => {
    storageMap = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', {
      value: {
        getItem: vi.fn((k: string) => storageMap.get(k) ?? null),
        setItem: vi.fn((k: string, v: string) => {
          storageMap.set(k, v)
        }),
        removeItem: vi.fn((k: string) => {
          storageMap.delete(k)
        }),
        clear: vi.fn(() => storageMap.clear()),
      },
      configurable: true,
      writable: true,
    })
  })

  afterEach(() => {
    vi.restoreAllMocks()
    Object.defineProperty(globalThis, 'localStorage', {
      value: origLocalStorage,
      configurable: true,
      writable: true,
    })
  })

  // 1. NIP-30 URL security via sanitizePublicHttpsUrl + tag extraction caps
  it('extractNip30EmojiMap blocks XSS/SSRF/trailing-dot localhost URLs and enforces caps', () => {
    const valid = 'https://cdn.example.com/a/b.png?v=2'
    const dangerous = [
      'javascript:alert(1)',
      'data:image/svg+xml,<svg onload=alert(1)>',
      'blob:https://firewisp.de/1234',
      'http://firewisp.de/emotes/gg.png',
      'https://localhost/a.png',
      'https://localhost./a.png',
      'https://sub.localhost/a.png',
      'https://nas.local/a.png',
      'https://intranet/a.png',
      'https://127.0.0.1/a.png',
      'https://10.0.0.5/a.png',
      'https://172.16.0.1/a.png',
      'https://192.168.1.5/a.png',
      'https://169.254.169.254/latest/meta-data',
      'https://[::1]/a.png',
      'https://[fc00::1]/a.png',
      'https://[fe80::1]/a.png',
      'https://user:pass@cdn.example.com/a.png',
    ]

    const tags: string[][] = [
      ['emoji', 'bad code', valid],
      ['emoji', '../evil', valid],
      ...dangerous.map((url, idx) => ['emoji', `bad_${idx}`, url]),
      ['emoji', 'firewisp', valid],
      ['emoji', 'firewisp', 'https://evil.example.com/hijack.png'],
    ]
    for (let i = 0; i < 80; i++) {
      tags.push(['emoji', `em_${i}`, `https://cdn.example.com/${i}.webp`])
    }

    const map = extractNip30EmojiMap(tags)
    expect(map.size).toBe(MAX_NIP30_TAGS_PER_EVENT)
    expect(map.get('firewisp')).toBe(valid)
    expect(map.has('bad code')).toBe(false)
    expect(map.has('../evil')).toBe(false)
    for (let i = 0; i < dangerous.length; i++) {
      expect(map.has(`bad_${i}`), `expected reject: ${dangerous[i]}`).toBe(false)
    }

    const profileEmojis = extractProfileNip30Emojis(tags)
    expect(profileEmojis).toBeDefined()
    expect(Object.keys(profileEmojis!).length).toBe(MAX_PROFILE_NIP30_EMOJIS)

    const rebuilt = buildEmojiMapFromRecord({
      good: valid,
      evil: 'https://localhost./x.png',
      badCode: 'javascript:alert(1)',
    })
    expect(rebuilt.get('good')).toBe(valid)
    expect(rebuilt.has('evil')).toBe(false)
    expect(rebuilt.has('badCode')).toBe(false)
  })

  // 2. Linear-time inbound tokenizer
  it('tokenizeTextWithEmotes handles adjacent emotes, partial-colon backtrack, and strict inbound-only resolution', () => {
    const map = new Map<string, string>([
      ['alpha', 'https://cdn.example.com/alpha.png'],
      ['beta', 'https://cdn.example.com/beta.png'],
    ])

    expect(tokenizeTextWithEmotes(':alpha::beta:', map)).toEqual([
      { type: 'emoji', shortcode: 'alpha', url: 'https://cdn.example.com/alpha.png' },
      { type: 'emoji', shortcode: 'beta', url: 'https://cdn.example.com/beta.png' },
    ])

    expect(tokenizeTextWithEmotes('gm :unknown:alpha:!', map)).toEqual([
      { type: 'text', value: 'gm :unknown' },
      { type: 'emoji', shortcode: 'alpha', url: 'https://cdn.example.com/alpha.png' },
      { type: 'text', value: '!' },
    ])

    // Untagged shortcodes stay plain text (no built-in fallback hijacking)
    expect(tokenizeTextWithEmotes('hello :firewisp: :fire:', new Map())).toEqual([
      { type: 'text', value: 'hello :firewisp: :fire:' },
    ])
  })

  // 3. Safe raw ASCII auto-convert + fixed inline backtick & fenced code guards
  it('converts standalone ASCII emoticons safely while protecting inline backticks, fenced code, URLs, and lists', () => {
    const live = convertAsciiBeforeCursor('gm :)', 5)
    expect(live.changed).toBe(true)
    expect(live.text).toBe('gm 🙂')
    expect(live.replacedAscii).toBe(':)')
    expect(live.replacement).toBe('🙂')
    expect(live.tokenStart).toBe(3)

    // Regression checks for inline-backtick guard when NO triple-backtick exists in text
    expect(convertAsciiBeforeCursor('`foo :)`', 7).changed).toBe(false)
    expect(convertAsciiBeforeCursor('`foo :)', 7).changed).toBe(false)

    // After a closed fenced code block, normal text on following lines converts cleanly
    const afterFence = '```\ncode\n```\ngm :)'
    expect(convertAsciiBeforeCursor(afterFence, afterFence.length).changed).toBe(true)

    // Unclosed fenced block & URLs/lists never convert
    expect(convertAsciiBeforeCursor('https://firewisp.de', 8).changed).toBe(false)
    expect(convertAsciiBeforeCursor('```\n:)', 6).changed).toBe(false)
    expect(convertAsciiBeforeCursor('B)', 2).changed).toBe(false)
    expect(convertAsciiBeforeCursor('8)', 2).changed).toBe(false)

    const input = [
      'gm :) this rocks :D <3 \\o/',
      'Link: https://firewisp.de/path:/ok and wss://relay.damus.io',
      'Nostr: nostr:npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
      'Meeting at 12:30 — options A) yes B) no 8) maybe',
      'Inline `:)` and `:/` stay literal',
      '```',
      'const mood = ":D";',
      '```',
      'Shades B-) and sad :(',
    ].join('\n')

    const output = convertSafeAsciiText(input)
    expect(output).toContain('gm 🙂 this rocks 😄 ❤️ 🙌')
    expect(output).toContain('Link: https://firewisp.de/path:/ok and wss://relay.damus.io')
    expect(output).toContain(
      'Nostr: nostr:npub1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq',
    )
    expect(output).toContain('Meeting at 12:30 — options A) yes B) no 8) maybe')
    expect(output).toContain('Inline `:)` and `:/` stay literal')
    expect(output).toContain('const mood = ":D";')
    expect(output).toContain('Shades 😎 and sad 🙁')
  })

  // 4. Autocomplete boundaries, Unicode insertion, and search ranking
  it('detectShortcodeTrigger respects code/URL boundaries and applyEmoteInsertion emits Unicode glyphs cleanly', () => {
    expect(detectShortcodeTrigger(':fi', 3)).toEqual({
      query: 'fi',
      startIndex: 0,
      endIndex: 3,
    })
    expect(detectShortcodeTrigger('gm :roc', 7)).toEqual({
      query: 'roc',
      startIndex: 3,
      endIndex: 7,
    })
    expect(detectShortcodeTrigger('(:za', 4)).toEqual({
      query: 'za',
      startIndex: 1,
      endIndex: 4,
    })

    // Non-triggers: too short, URLs, timestamps, nostr: URIs, inline/fenced code
    expect(detectShortcodeTrigger(':f', 2)).toBeNull()
    expect(detectShortcodeTrigger('https://firewisp.de', 19)).toBeNull()
    expect(detectShortcodeTrigger('12:30', 5)).toBeNull()
    expect(detectShortcodeTrigger('nostr:npub1abc', 14)).toBeNull()
    expect(detectShortcodeTrigger('`foo :roc', 9)).toBeNull()
    expect(detectShortcodeTrigger('```\n:fire', 9)).toBeNull()

    const rocket = UNICODE_EMOTES.find((e) => e.shortcode === 'rocket')!
    const ins = applyEmoteInsertion('to the :roc', 7, 11, rocket)
    expect(ins.text).toBe('to the 🚀 ')
    expect(ins.cursorPos).toBe(7 + '🚀 '.length)

    // Avoid double space when followed by existing whitespace
    const insMid = applyEmoteInsertion('to the :roc moon', 7, 11, rocket)
    expect(insMid.text).toBe('to the 🚀 moon')
    expect(insMid.cursorPos).toBe(7 + '🚀'.length)

    expect(searchEmotes('fire', 5)[0]?.shortcode).toBe('fire')
    expect(searchEmotes('zap', 5)[0]?.shortcode).toBe('zap')
  })

  // 5. NIP-30 kind: 7 custom reactions & recent-emotes account isolation
  it('parseNip30Reaction resolves valid custom reactions, rejects unsafe tags, and clearRecentEmotes wipes storage', () => {
    expect(
      parseNip30Reaction({
        content: ':pepe:',
        tags: [['emoji', 'pepe', 'https://cdn.example.com/pepe.webp']],
      }),
    ).toEqual({
      kind: 'custom',
      shortcode: 'pepe',
      url: 'https://cdn.example.com/pepe.webp',
    })

    expect(
      parseNip30Reaction({
        content: ':evil:',
        tags: [['emoji', 'evil', 'javascript:alert(1)']],
      }),
    ).toEqual({ kind: 'text', value: ':evil:' })

    expect(parseNip30Reaction({ content: '', tags: [] })).toEqual({
      kind: 'text',
      value: '+',
    })

    for (const emote of UNICODE_EMOTES.slice(0, 24)) {
      recordRecentEmote(emote)
    }
    expect(loadRecentEmotes()).toHaveLength(MAX_RECENT_EMOTES)

    const fire = UNICODE_EMOTES.find((e) => e.shortcode === 'fire')!
    const bumped = recordRecentEmote(fire)
    expect(bumped[0]?.shortcode).toBe('fire')
    expect(storageMap.has(RECENT_EMOTES_STORAGE_KEY)).toBe(true)

    clearRecentEmotes()
    expect(storageMap.has(RECENT_EMOTES_STORAGE_KEY)).toBe(false)
    expect(loadRecentEmotes()).toEqual([])
  })
})
