import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FIREWISP_EMOTES, searchEmotes, UNICODE_EMOTES } from '../emotes/catalog'
import { buildProfileReactionEntries } from '../nostr/profileView'
import {
  buildUpdatedUserEmojiListTags,
  normalizeEmojiPublicUrl,
} from '../emotes/userEmojiPacks'
import {
  appendBuiltinNip30EmojiTags,
  buildBuiltinEmojiMapFromText,
  CUSTOM_REACTION_EMOTES,
} from '../nostr/customEmotes'
import {
  buildEmojiMapFromRecord,
  extractNip30EmojiMap,
  extractProfileNip30Emojis,
  MAX_NIP30_TAGS_PER_EVENT,
  MAX_PROFILE_NIP30_EMOJIS,
  mergeEmojiMaps,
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

  it('tokenizeTextWithEmotes degrades to text-only when the emoji map is not a Map (regression: ChatMessageContent spread crash, live firewisp.de 2026-12-21)', () => {
    // What the object-spread bug produced in ChatMessageContent: a plain object
    const notAMap = { pepebruh: 'https://firewisp.de/emotes/standard/PepeBruh.webp' } as unknown as ReadonlyMap<string, string>

    expect(tokenizeTextWithEmotes(':pepebruh:  added Pepe icons :)', notAMap)).toEqual([
      { type: 'text', value: ':pepebruh:  added Pepe icons :)' },
    ])
    expect(tokenizeTextWithEmotes('gm', notAMap)).toEqual([{ type: 'text', value: 'gm' }])
    expect(tokenizeTextWithEmotes('', notAMap)).toEqual([])
  })

  it('mergeEmojiMaps merges into a real Map with override winning and without mutating inputs', () => {
    const base = new Map([['fw_gm', '/emotes/fw_gm.webp']])
    const override = new Map([
      ['fw_gm', '/emotes/other.webp'],
      ['pepebruh', 'https://firewisp.de/emotes/standard/PepeBruh.webp'],
    ])

    const merged = mergeEmojiMaps(base, override)
    expect(merged instanceof Map).toBe(true)
    expect(merged.get('fw_gm')).toBe('/emotes/other.webp')
    expect(merged.get('pepebruh')).toBe('https://firewisp.de/emotes/standard/PepeBruh.webp')

    // inputs untouched
    expect(base.get('fw_gm')).toBe('/emotes/fw_gm.webp')
    expect(override.get('fw_gm')).toBe('/emotes/other.webp')

    expect(mergeEmojiMaps(new Map(), override).size).toBe(2)
    expect(mergeEmojiMaps(base, new Map()).size).toBe(1)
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

  // 6. Fire Wisp v1.1 custom emote pack, NIP-30 tag attachment, and portaled pickers
  it('loads all 32 Fire Wisp v1.1 emotes matching manifest assets and attaches public NIP-30 emoji tags', () => {
    const rootDir = resolve(__dirname, '..', '..', '..')
    const manifestPath = resolve(rootDir, 'public/emotes/manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Array<{
      id: string
      shortcode: string
      group: string
      src: string
      small: string
    }>

    expect(manifest).toHaveLength(34)
    expect(CUSTOM_REACTION_EMOTES).toHaveLength(34)
    // 34 fw_ + 7 animated Pepe + 1 lol_scroop built-in folded into the FireWisp inventory
    expect(FIREWISP_EMOTES).toHaveLength(42)
    for (const name of ['PepeLaugh', 'PepeHands', 'PepeWhy', 'PepeBruh', 'PepeMoney', 'peepoHey', 'peepoClap', 'lol_scroop']) {
      const emote = FIREWISP_EMOTES.find((e) => e.shortcode === name.toLowerCase())
      expect(emote, `standard built-in :${name.toLowerCase()}: in FireWisp inventory`).toBeTruthy()
      expect(emote?.localSrc).toBe(`/emotes/standard/${name}.webp`)
      expect(emote?.category).toBe('firewisp')
    }
    expect(CUSTOM_REACTION_EMOTES.filter((e) => e.group === 'Reactions')).toHaveLength(20)
    expect(CUSTOM_REACTION_EMOTES.filter((e) => e.group === 'Words')).toHaveLength(9)
    expect(CUSTOM_REACTION_EMOTES.filter((e) => e.group === 'Originals')).toHaveLength(5)

    for (const item of manifest) {
      expect(existsSync(resolve(rootDir, 'public/emotes', item.src))).toBe(true)
      expect(existsSync(resolve(rootDir, 'public/emotes', item.small))).toBe(true)
      const registered = CUSTOM_REACTION_EMOTES.find((e) => e.shortcode === item.shortcode)
      expect(registered).toBeDefined()
      expect(registered?.localSrc).toBe(`/emotes/${item.src}`)
      expect(registered?.publicUrl).toBe(`https://firewisp.de/emotes/${item.src}`)
    }

    const maxi = FIREWISP_EMOTES.find((e) => e.shortcode === 'fw_maxi')!
    const inserted = applyEmoteInsertion('gm ', 3, 3, maxi)
    expect(inserted.text).toBe('gm :fw_maxi: ')

    const tags: string[][] = []
    appendBuiltinNip30EmojiTags('gm :fw_maxi: :fw_100: :fw_maxi: :unknown:', tags)
    expect(tags).toEqual([
      ['emoji', 'fw_maxi', 'https://firewisp.de/emotes/webp/maxi.webp'],
      ['emoji', 'fw_100', 'https://firewisp.de/emotes/webp/100.webp'],
    ])

    const previewMap = buildBuiltinEmojiMapFromText('gm :fw_ohboy:')
    expect(previewMap.get('fw_ohboy')).toBe('/emotes/webp/ohboy.webp')

    const anchoredSrc = readFileSync(resolve(rootDir, 'src/components/AnchoredPopover.tsx'), 'utf8')
    const pickerSrc = readFileSync(resolve(rootDir, 'src/components/emotes/EmotePicker.tsx'), 'utf8')
    const noteCardSrc = readFileSync(resolve(rootDir, 'src/components/NoteCard.tsx'), 'utf8')
    expect(anchoredSrc).toContain('createPortal(')
    expect(anchoredSrc).toContain('z-[70]')
    expect(pickerSrc).toContain('<AnchoredPopover')
    expect(noteCardSrc).toContain('<AnchoredPopover')
  })

  it('resolves first-party :fw_*: shortcodes locally even without NIP-30 emoji tags while leaving non-fw shortcodes plain', () => {
    expect(tokenizeTextWithEmotes('nice note :fw_like: :FW_ROCKET:', new Map())).toEqual([
      { type: 'text', value: 'nice note ' },
      { type: 'emoji', shortcode: 'fw_like', url: '/emotes/webp/like.webp' },
      { type: 'text', value: ' ' },
      { type: 'emoji', shortcode: 'FW_ROCKET', url: '/emotes/webp/rocket.webp' },
    ])

    // Non-fw shortcodes without explicit NIP-30 tags stay plain text (no hijacking)
    expect(tokenizeTextWithEmotes('clap :peepoclap: :fw_unknown:', new Map())).toEqual([
      { type: 'text', value: 'clap :peepoclap: :fw_unknown:' },
    ])
  })

  it('buildProfileReactionEntries preserves long NIP-30 shortcodes and resolves emojiUrl for built-in and remote reactions', () => {
    const sk = generateSecretKey()
    const pk = getPublicKey(sk)
    const targetId = 'a'.repeat(64)
    const now = Math.floor(Date.now() / 1000)

    const builtinReaction = finalizeEvent(
      {
        kind: 7,
        created_at: now,
        tags: [['e', targetId]],
        content: ':fw_bigredheart:',
      },
      sk,
    )
    const remoteReaction = finalizeEvent(
      {
        kind: 7,
        created_at: now - 10,
        tags: [
          ['e', targetId],
          ['emoji', 'very_long_custom_emote_code', 'https://cdn.example.com/custom.webp'],
        ],
        content: ':very_long_custom_emote_code:',
      },
      sk,
    )
    const unsafeReaction = finalizeEvent(
      {
        kind: 7,
        created_at: now - 20,
        tags: [
          ['e', targetId],
          ['emoji', 'evil_emote', 'javascript:alert(1)'],
        ],
        content: ':evil_emote:',
      },
      sk,
    )

    const rows = buildProfileReactionEntries([builtinReaction, remoteReaction, unsafeReaction], pk, 10)
    expect(rows).toHaveLength(3)
    expect(rows[0].emoji).toBe(':fw_bigredheart:')
    expect(rows[0].emojiUrl).toBe('/emotes/webp/bigredheart.webp')
    expect(rows[0].emojiLabel).toBe('Big red heart')

    expect(rows[1].emoji).toBe(':very_long_custom_emote_code:')
    expect(rows[1].emojiUrl).toBe('https://cdn.example.com/custom.webp')

    expect(rows[2].emoji).toBe(':evil_emote:')
    expect(rows[2].emojiUrl).toBeUndefined()
  })

  it('buildUpdatedUserEmojiListTags safely adds/removes kind:10030 emotes while preserving 30030 packs', () => {
    expect(normalizeEmojiPublicUrl('/emotes/webp/rocket.webp')).toBe(
      'https://firewisp.de/emotes/webp/rocket.webp',
    )
    expect(normalizeEmojiPublicUrl('javascript:alert(1)')).toBeNull()

    const setAuthor = 'b'.repeat(64)
    const existing: string[][] = [
      ['a', `30030:${setAuthor}:bitcoin-pack`, 'wss://relay.example.com'],
      ['emoji', 'pepe', 'https://cdn.example.com/pepe.webp'],
    ]

    const added = buildUpdatedUserEmojiListTags(existing, {
      action: 'add',
      shortcode: ':fw_rocket:',
      url: '/emotes/webp/rocket.webp',
    })
    expect(added.changed).toBe(true)
    expect(added.tags).toEqual([
      ['a', `30030:${setAuthor}:bitcoin-pack`, 'wss://relay.example.com'],
      ['emoji', 'pepe', 'https://cdn.example.com/pepe.webp'],
      ['emoji', 'fw_rocket', 'https://firewisp.de/emotes/webp/rocket.webp'],
    ])

    // Duplicate (case-insensitive) is a no-op
    const dup = buildUpdatedUserEmojiListTags(added.tags, {
      action: 'add',
      shortcode: 'FW_ROCKET',
      url: 'https://firewisp.de/emotes/webp/rocket.webp',
    })
    expect(dup.changed).toBe(false)

    // Remove deletes only matching emoji tag and preserves pack refs & other emotes
    const removed = buildUpdatedUserEmojiListTags(added.tags, {
      action: 'remove',
      shortcode: 'fw_rocket',
    })
    expect(removed.changed).toBe(true)
    expect(removed.tags).toEqual(existing)

    // Unsafe URL rejected
    const bad = buildUpdatedUserEmojiListTags(existing, {
      action: 'add',
      shortcode: 'evil',
      url: 'javascript:alert(1)',
    })
    expect(bad.changed).toBe(false)
    expect(bad.error).toBeTruthy()
  })
})
