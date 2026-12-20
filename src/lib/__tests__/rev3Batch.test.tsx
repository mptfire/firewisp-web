// @vitest-environment jsdom
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  addScheduledPost,
  listScheduledPosts,
  removeScheduledPost,
  requeueScheduledPost,
  takeDueScheduledPosts,
} from '../scheduledPosts'
import { buildBuiltinEmojiMapFromText, getBuiltinEmoteByKey } from '../nostr/customEmotes'

const root = process.cwd()
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8')

afterEach(() => {
  localStorage.clear()
})

describe('scheduled posts (local queue)', () => {
  it('adds, lists, cancels and takes due posts', () => {
    const now = Math.floor(Date.now() / 1000)
    const future = addScheduledPost('future note', now + 3600)
    const past = addScheduledPost('due note', now - 10)
    expect(future).toBeTruthy()
    expect(past).toBeTruthy()
    expect(listScheduledPosts().map((p) => p.text)).toEqual(['due note', 'future note'])

    const due = takeDueScheduledPosts(now)
    expect(due.map((p) => p.text)).toEqual(['due note'])
    expect(listScheduledPosts().map((p) => p.text)).toEqual(['future note'])

    // requeue on publish failure
    requeueScheduledPost(due[0])
    expect(listScheduledPosts().some((p) => p.text === 'due note')).toBe(true)

    // cancel
    const left = removeScheduledPost(future!.id)
    expect(left.some((p) => p.id === future!.id)).toBe(false)
  })

  it('rejects empty text and non-finite timestamps', () => {
    expect(addScheduledPost('   ', 123)).toBeNull()
    expect(addScheduledPost('x', NaN)).toBeNull()
  })
})

describe('rev3 source pins', () => {
  it('Composer + inline composer: Cancel and Schedule buttons next to Publish, schedule panel + pending list', () => {
    const composer = read('src/components/Composer.tsx')
    expect(composer).toContain('data-testid="composer-cancel"')
    expect(composer).toContain('data-testid="composer-schedule"')
    expect(composer).toContain('data-testid="composer-schedule-confirm"')
    expect(composer).toContain('addScheduledPost(cleanText, ts)')
    const feed = read('src/pages/FeedPage.tsx')
    expect(feed).toContain('data-testid="scheduled-posts-list"')
    expect(feed).toContain('removeScheduledPost(p.id)')
  })

  it('Layout runs the scheduled-post sweep; external links open in a new tab as before (no interceptor)', () => {
    const layout = read('src/components/Layout.tsx')
    expect(layout).toContain('takeDueScheduledPosts()')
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
    expect(icon).toContain('#22C55E') // reactions (green heart)
    expect(icon).toContain('#FF9800') // zaps
    expect(icon).toContain('#34D399') // reposts
    expect(icon).toContain('#A78BFA') // mentions/quotes
  })
})

describe('standard animated Pepe emotes (Standard pack)', () => {
  const names = ['PepeLaugh', 'PepeHands', 'PepePls', 'pepeJam', 'PepeWhy', 'PepeBruh', 'PepeMoney', 'peepoHey', 'peepoClap', 'peepoLeave', 'peepoDJ', 'peepoArrive', 'Pepega']
  it('registers the BetterTTV pepe set as built-in standard emotes with local assets', () => {
    for (const name of names) {
      const emote = getBuiltinEmoteByKey(`:${name.toLowerCase()}:`)
      expect(emote, `standard emote :${name}:`).toBeTruthy()
      expect(emote!.localSrc).toBe(`/emotes/standard/${name}.webp`)
      expect(existsSync(resolve(root, `public/emotes/standard/${name}.webp`))).toBe(true)
      expect(existsSync(resolve(root, `public/emotes/standard/small/${name}.webp`))).toBe(true)
    }
    const map = buildBuiltinEmojiMapFromText('hi :PepeLaugh: :peepoHey:')
    expect(map.get('PepeLaugh')).toBe('/emotes/standard/PepeLaugh.webp')
    expect(map.get('peepoHey')).toBe('/emotes/standard/peepoHey.webp')
    const catalog = read('src/lib/emotes/catalog.ts')
    expect(catalog).toContain('STANDARD_PEPE_EMOTE_DEFS')
    expect(read('src/components/emotes/EmotePicker.tsx')).toContain('STANDARD_PEPE_EMOTE_DEFS')
  })
})

describe('round 6 fixes', () => {
  it('live chat + mini chat merge the built-in emoji map (standard Pepe renders without NIP-30 tags)', () => {
    const live = read('src/pages/LiveStreamPage.tsx')
    expect(live).toContain('...buildEmojiMapFromText(msg.content)')
    expect(live).toContain('...extractNip30EmojiMap(msg.tags || [])')
    const mini = read('src/components/FloatingStreamPlayer.tsx')
    expect(mini).toContain('...buildEmojiMapFromText(msg.content)')
    expect(mini).toContain('...extractNip30EmojiMap(msg.tags)')
  })
  it('notification icons: reactions green, quotes white, mentions white @ on violet halo', () => {
    const icon = read('src/components/NotifMetricIcon.tsx')
    expect(icon).toContain("reactions: '#22C55E'")
    expect(icon).toContain("quotes: '#FFFFFF'")
    expect(icon).toContain('stroke="#FFFFFF"')
    expect(icon).not.toContain('greenHeart')
    const page = read('src/pages/NotificationsPage.tsx')
    expect(page).not.toContain('greenHeart')
    // timeframe lives in the header next to WoT
    const hdrIdx = page.indexOf('aria-pressed={wotFilterNotifications}')
    const tfIdx = page.indexOf('data-testid={`notif-timeframe-${tf.key}`}')
    expect(tfIdx).toBeGreaterThan(0)
    expect(tfIdx).toBeLessThan(hdrIdx)
  })
})
