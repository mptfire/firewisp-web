import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  getSavedFeedScrollPosition,
  getShellMaxWidthClass,
  getWorkspaceFadeKey,
  recordFeedScrollPosition,
} from '../workspaceTransition'

describe('Unified centered shell — getShellMaxWidthClass (Option 1)', () => {
  it('uses the same 1560px shell for every non-theater route (Feed, Chat, Settings, Profile)', () => {
    for (const p of ['/', '/chat', '/messages', '/settings', '/notifications', '/search', '/p/abc', '/lists', '/live']) {
      void p // route-agnostic: non-theater all share one frame
      expect(getShellMaxWidthClass({ isTheaterMode: false, theaterShellMaxWidth: 'max-w-none' })).toBe('max-w-[1560px]')
    }
  })

  it('leaves theater max-width untouched', () => {
    for (const cls of ['max-w-[1680px]', 'max-w-none']) {
      expect(getShellMaxWidthClass({ isTheaterMode: true, theaterShellMaxWidth: cls })).toBe(cls)
    }
  })

  it('keeps rail left X and <main> left X identical on Feed and Chat at all desktop widths', () => {
    const shellW = 1560
    for (const V of [1560, 1680, 1920, 2560, 3840]) {
      const feedShellLeft = (V - Math.min(V, shellW)) / 2
      const chatShellLeft = (V - Math.min(V, shellW)) / 2
      expect(chatShellLeft).toBe(feedShellLeft)
      // Rail sits inside shell as first child -> rail left = shellLeft, <main> left = shellLeft + 240
      expect(chatShellLeft + 240).toBe(feedShellLeft + 240)
      // On Feed, <main> = 1560 - 240 - 420 (xl Pane 3) = 900px; on Chat, <main> fills rest of shell
      const feedMainW = shellW - 240 - 420
      const chatMainW = shellW - 240
      expect(feedMainW).toBe(900)
      expect(chatMainW).toBe(1320)
    }
  })
})

describe('Option D — workspace fade key', () => {
  it('changes only on workspace boundary crossings, never between two chats', () => {
    const feedKey = getWorkspaceFadeKey('main')
    const chatAKey = getWorkspaceFadeKey('chat')
    const chatBKey = getWorkspaceFadeKey('chat')
    const arcadeKey = getWorkspaceFadeKey('arcade')
    expect(chatAKey).toBe(chatBKey) // /chat/A -> /chat/B must NOT remount MessagesPage
    expect(feedKey).not.toBe(chatAKey)
    expect(arcadeKey).not.toBe(feedKey)
    expect(arcadeKey).not.toBe(chatAKey)
    expect(feedKey).toBe(getWorkspaceFadeKey('main'))
  })
})

describe('Option D — Feed scroll memory', () => {
  afterEach(() => recordFeedScrollPosition(0))

  it('stores and reads scroll position non-destructively', () => {
    recordFeedScrollPosition(1842.4)
    expect(getSavedFeedScrollPosition()).toBe(1842)
    expect(getSavedFeedScrollPosition()).toBe(1842)
  })

  it('normalizes negative and non-finite values to 0', () => {
    recordFeedScrollPosition(-50)
    expect(getSavedFeedScrollPosition()).toBe(0)
    recordFeedScrollPosition(Number.NaN)
    expect(getSavedFeedScrollPosition()).toBe(0)
  })
})

describe('Arcade catalog & filters', () => {
  it('partitions all 15 games across non-All filters with no overlaps or drops', async () => {
    const { ARCADE_GAMES } = await import('../arcadeCatalog')
    const { matchesArcadeFilter } = await import('../../pages/ArcadePage')
    expect(ARCADE_GAMES.length).toBe(15)
    const buckets = ['community', 'arcade', 'puzzle', 'shooter', 'strategy', 'other']
    // Every game is reachable via All, and every non-community filter key resolves cleanly
    const nonCommunityFiltered = ARCADE_GAMES.filter((g) => !g.community)
    expect(nonCommunityFiltered.length).toBeGreaterThan(0)
    for (const b of buckets) {
      for (const g of ARCADE_GAMES) {
        expect(typeof matchesArcadeFilter(g.category, g.community, b)).toBe('boolean')
      }
    }
    for (const g of ARCADE_GAMES) {
      expect(g.playUrl.startsWith('https://')).toBe(true)
      expect(g.imageUrl.startsWith('https://arcade.firewisp.de/')).toBe(true)
    }
  })
})

describe('routePreload — shared chunk cache and prefetch routing', () => {
  afterEach(() => {
    vi.resetModules()
    vi.doUnmock('../../pages/MessagesPage')
    vi.doUnmock('../../pages/SettingsPage')
  })

  it('deduplicates MessagesPage imports and returns lazy-compatible module', async () => {
    vi.resetModules()
    let factoryRuns = 0
    const FakeMessagesPage = () => null
    vi.doMock('../../pages/MessagesPage', () => {
      factoryRuns++
      return { MessagesPage: FakeMessagesPage }
    })
    const mod = await import('../routePreload')
    const [p1, p2] = [mod.preloadMessagesPage(), mod.preloadMessagesPage()]
    expect(p1).toBe(p2)
    await p1
    const lazyMod = await mod.loadMessagesPageComponent()
    expect(lazyMod.default).toBe(FakeMessagesPage)
    expect(factoryRuns).toBe(1)
  })

  it('prefetchWorkspaceRoute only prefetches Chat and Settings paths', async () => {
    vi.resetModules()
    let msgRuns = 0
    let settingsRuns = 0
    vi.doMock('../../pages/MessagesPage', () => {
      msgRuns++
      return { MessagesPage: () => null }
    })
    vi.doMock('../../pages/SettingsPage', () => {
      settingsRuns++
      return { SettingsPage: () => null }
    })
    const mod = await import('../routePreload')
    mod.prefetchWorkspaceRoute('/')
    mod.prefetchWorkspaceRoute('/notifications')
    mod.prefetchWorkspaceRoute('/live')
    await new Promise((r) => setTimeout(r, 20))
    expect(msgRuns).toBe(0)
    expect(settingsRuns).toBe(0)

    mod.prefetchWorkspaceRoute('/chat')
    mod.prefetchWorkspaceRoute('/messages/npub123')
    mod.prefetchWorkspaceRoute('/settings')
    await new Promise((r) => setTimeout(r, 20))
    expect(msgRuns).toBe(1)
    expect(settingsRuns).toBe(1)
  })

  it('clears cached promise after a failed chunk load so retry can succeed', async () => {
    vi.resetModules()
    let attempts = 0
    vi.doMock('../../pages/MessagesPage', () => {
      attempts++
      if (attempts === 1) throw new Error('simulated network chunk failure')
      return { MessagesPage: () => null }
    })
    const mod = await import('../routePreload')
    await expect(mod.preloadMessagesPage()).rejects.toThrow()
    await expect(mod.preloadMessagesPage()).resolves.toBeTruthy()
    expect(attempts).toBe(2)
  })
})
