import fs from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  addScheduledPost,
  clearAllScheduledPosts,
  listSavedDrafts,
  listScheduledPosts,
  removeSavedDraft,
  saveLocalDraft,
  updateScheduledPost,
} from '../scheduledPosts'
import { translateForLocale } from '../i18n'

const ROOT = path.resolve(__dirname, '../../..')
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

const PK_A = 'a'.repeat(64)
const PK_B = 'b'.repeat(64)

describe('T29 + T47b + T47c — UI Polish, Drafts/Scheduled Management, & i18n Sweep', () => {
  beforeEach(() => {
    const store = new Map<string, string>()
    ;(globalThis as unknown as { localStorage: Storage }).localStorage = {
      get length() {
        return store.size
      },
      clear: () => store.clear(),
      getItem: (k: string) => store.get(k) ?? null,
      key: (i: number) => [...store.keys()][i] ?? null,
      removeItem: (k: string) => {
        store.delete(k)
      },
      setItem: (k: string, v: string) => {
        store.set(k, v)
      },
    }
    clearAllScheduledPosts()
  })

  it('T29: strips feed tab icons, replaces rounded-full pills on Feed/Settings/Live, and uses flat square New Post CTA', () => {
    const feed = read('src/pages/FeedPage.tsx')
    expect(feed).toContain('data-testid="feed-grouped-view-tab"')
    expect(feed).not.toContain('visibleTabs.map(([id, label, Icon]) =>')

    const settings = read('src/pages/SettingsPage.tsx')
    expect(settings).toContain('border-b-2 text-xs font-semibold inline-flex items-center gap-1.5')

    const layout = read('src/components/Layout.tsx')
    expect(layout).toContain('data-testid="new-post-button"')
    expect(layout).not.toContain('w-20 h-20 rounded-full bg-fw-primary')
  })

  it('T47b: supports per-account local drafts, scheduled post edits/rescheduling, nsec blocking, and hard-logout wipe', () => {
    const futureTs = Math.floor(Date.now() / 1000) + 3600
    const sp = addScheduledPost('Initial scheduled note', futureTs, PK_A)
    expect(sp).not.toBeNull()

    // Account B cannot modify Account A's scheduled post
    expect(updateScheduledPost(sp!.id, PK_B, { text: 'Hijacked' })).toBeNull()
    // nsec secret blocked in update
    expect(
      updateScheduledPost(sp!.id, PK_A, {
        text: 'nsec1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq2s6d62',
      }),
    ).toBeNull()

    const updated = updateScheduledPost(sp!.id, PK_A, {
      text: 'Updated scheduled note',
      scheduledFor: futureTs + 1800,
    })
    expect(updated?.text).toBe('Updated scheduled note')
    expect(updated?.scheduledFor).toBe(futureTs + 1800)

    const d1 = saveLocalDraft('Draft alpha', PK_A)
    expect(d1).not.toBeNull()
    expect(listSavedDrafts(PK_A)).toHaveLength(1)
    expect(listSavedDrafts(PK_B)).toHaveLength(0)

    const d1Updated = saveLocalDraft('Draft alpha revised', PK_A, d1!.id)
    expect(d1Updated?.id).toBe(d1!.id)
    expect(listSavedDrafts(PK_A)[0]?.text).toBe('Draft alpha revised')

    expect(
      saveLocalDraft('nsec1qqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq2s6d62', PK_A),
    ).toBeNull()

    expect(removeSavedDraft(d1!.id, PK_B)).toHaveLength(0)
    expect(listSavedDrafts(PK_A)).toHaveLength(1)

    clearAllScheduledPosts()
    expect(listScheduledPosts(PK_A)).toHaveLength(0)
    expect(listSavedDrafts(PK_A)).toHaveLength(0)
  })

  it('T47c: resolves newly added web i18n keys cleanly', () => {
    expect(translateForLocale('en', 'nav.drafts')).toBe('Drafts')
    expect(translateForLocale('en', 'auth.sign_in_title')).toBe('Sign in to Fire Wisp')
    expect(translateForLocale('en', 'auth.tab_extension')).toBe('Extension')
    expect(translateForLocale('en', 'auth.tab_bunker')).toBe('Bunker')
  })
})
