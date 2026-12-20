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
  it('Composer + NewPostModal: Cancel and Schedule buttons next to Publish, schedule panel + pending list', () => {
    const composer = read('src/components/Composer.tsx')
    expect(composer).toContain('data-testid="composer-cancel"')
    expect(composer).toContain('data-testid="composer-schedule"')
    expect(composer).toContain('data-testid="composer-schedule-confirm"')
    expect(composer).toContain('addScheduledPost(cleanText, ts)')
    const modal = read('src/components/NewPostModal.tsx')
    expect(modal).toContain('onCancel={onClose}')
    expect(modal).toContain('data-testid="scheduled-posts-list"')
    expect(modal).toContain('removeScheduledPost(p.id)')
  })

  it('Layout runs the scheduled-post sweep and wires the in-app browser', () => {
    const layout = read('src/components/Layout.tsx')
    expect(layout).toContain('takeDueScheduledPosts()')
    expect(layout).toContain('requeueScheduledPost(post)')
    expect(layout).toContain('setInterval(sweep, 30_000)')
    expect(layout).toContain('<InAppBrowserModal url={inAppBrowserUrl}')
    expect(layout).toContain("document.addEventListener('click', onClick, true)")
    expect(layout).toContain('setInAppBrowserUrl(u.toString())')
    const modal = read('src/components/InAppBrowserModal.tsx')
    expect(modal).toContain('data-testid="in-app-browser"')
    expect(modal).toContain('data-in-app="false"')
  })

  it('Notifications metric cells are icon-only + multi-select', () => {
    const page = read('src/pages/NotificationsPage.tsx')
    expect(page).toContain('<NotifMetricIcon type={spec.key}')
    expect(page).not.toContain('<span>{spec.label}</span>')
    expect(page).toContain('prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]')
    const icon = read('src/components/NotifMetricIcon.tsx')
    expect(icon).toContain('#38BDF8') // replies
    expect(icon).toContain('#FB7185') // reactions
    expect(icon).toContain('#FF9800') // zaps
    expect(icon).toContain('#34D399') // reposts
    expect(icon).toContain('#A78BFA') // mentions/quotes
  })
})

describe('animated Pepe emotes', () => {
  const names = ['pepejam', 'pepeclap', 'pepefire', 'pepelaugh', 'pepesip', 'pepeheart']
  it('registers plain NIP-30 shortcodes :pepejam: … with local webp assets', () => {
    for (const name of names) {
      const emote = getBuiltinEmoteByKey(`:${name}:`)
      expect(emote, `builtin emote :${name}:`).toBeTruthy()
      expect(emote!.shortcode).toBe(name)
      expect(emote!.localSrc).toBe(`/emotes/webp/${name}.webp`)
      expect(existsSync(resolve(root, `public/emotes/webp/${name}.webp`))).toBe(true)
      expect(existsSync(resolve(root, `public/emotes/small/${name}.webp`))).toBe(true)
    }
    const map = buildBuiltinEmojiMapFromText('hello :pepejam: :pepefire:')
    expect(map.get('pepejam')).toBe('/emotes/webp/pepejam.webp')
    expect(map.get('pepefire')).toBe('/emotes/webp/pepefire.webp')
  })
})
