// @vitest-environment jsdom
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { selectEnabledForYouTopicTags, useSettingsStore } from '../store/useSettingsStore'

/**
 * 2026-12-21 stream/feed UI batch:
 * - For You topics: per-hashtag chips (muted hashtags excluded, per-tag overrides) + View Topics link
 * - Favorites: heart-icon-only feed tab placed before Follows
 * - Feed view buttons +50 %; feed Composer removed → round Post button (Feed page only) + modal
 * - Player: bottom-right fullscreen / mini buttons removed, centre Full/Dock + Mini (with controls),
 *   fullscreen toolbar 200 % taller + 5× volume, mini volume +50 %, mini centre
 *   "Full stream & chat" + "Mini player docked", top-right "Open full stream & chat" removed.
 */
const root = process.cwd()
const read = (rel: string) => readFileSync(resolve(root, rel), 'utf8')

afterEach(() => {
  useSettingsStore.setState({
    mutedHashtags: [],
    privateMutedHashtags: [],
    forYouTopicOverrides: {},
  })
})

describe('For You topics — per-hashtag selection', () => {
  it('excludes muted hashtags (public + private) and per-tag disabled overrides', () => {
    useSettingsStore.setState({
      mutedHashtags: ['bitcoin'],
      privateMutedHashtags: ['nostr'],
      forYouTopicOverrides: { art: false },
    })
    expect(selectEnabledForYouTopicTags(['bitcoin', 'nostr', 'art', 'music', 'Music'])).toEqual([
      'music',
    ])
    expect(selectEnabledForYouTopicTags([])).toEqual([])
  })
})

describe('stream/feed UI source pins', () => {
  it('FeedPage: heart toggle before the Follows pill, collapsible Topics menu, 18px view buttons, no Composer', () => {
    const feed = read('src/pages/FeedPage.tsx')
    // Favorites is a heart toggle before the "N Follows" pill; the Favorites feed tab is normal again.
    const heartIdx = feed.indexOf('aria-label="Include Fire Wisp Favorites in For You"')
    const followsIdx = feed.indexOf("<span>{follows.length.toLocaleString()} Follows</span>")
    expect(heartIdx).toBeGreaterThan(0)
    expect(followsIdx).toBeGreaterThan(heartIdx)
    expect(feed).toContain("makeListFeedKey(FAVORITES_LIST_DTAG), 'Favorites', Heart")
    expect(feed).not.toContain('isFavoritesIconTab')
    // Topics are a collapsible menu button (after the "+ Trending" pill) that expands the chips.
    const trendingIdx = feed.indexOf('+ Trending')
    const topicsBtnIdx = feed.indexOf('data-testid="topics-menu-button"')
    expect(trendingIdx).toBeGreaterThan(0)
    expect(topicsBtnIdx).toBeGreaterThan(trendingIdx)
    expect(feed).toContain('data-testid="topics-menu"')
    expect(feed).toContain('aria-expanded={topicsMenuOpen}')
    expect(feed).toContain('forYouTopicOverrides[tag] !== false')
    expect(feed).toContain('to="/lists?tab=interests"')
    expect(feed).toContain('View Topics')
    expect(feed).toContain('w-[18px] h-[18px]')
    expect(feed).not.toContain('<Composer />')
    expect(feed).not.toContain('aria-pressed={forYouIncludeTopics}')
  })

  it('Layout posts: round Post button (feed page only) opens NewPostModal with the Composer', () => {
    const layout = read('src/components/Layout.tsx')
    expect(layout).toContain('new-post-button')
    expect(layout).toContain('bg-fw-primary hover:bg-fw-primary-hover')
    expect(layout).toContain('SquarePen')
    expect(layout).toContain('<NewPostModal')
    const modal = read('src/components/NewPostModal.tsx')
    expect(modal).toContain('<Composer')
    expect(modal).toContain('aria-label="New post"')
  })

  it('player: bottom-right fullscreen / pop-out buttons removed; centre Full/Dock + Mini only with controls', () => {
    const bar = read('src/components/VideoControlBar.tsx')
    expect(bar).not.toContain('Pop out mini-player')
    expect(bar).not.toContain('title={isFullscreen ? \'Exit fullscreen (F)\' : \'Fullscreen (F)\'}')
    expect(bar).not.toContain('aria-label={isFullscreen ? \'Exit fullscreen\' : \'Fullscreen\'}')
    // fullscreen toolbar sizing + volume 5x + compact slider +50%
    expect(bar).toContain('const big = isFullscreen && !compact')
    expect(bar).toContain("w-[84px] sm:w-24")
    expect(bar).toContain("w-[400px] max-w-[46vw] sm:w-[560px]")
    const hls = read('src/components/HlsVideoPlayer.tsx')
    expect(hls).toContain('data-testid="hls-center-actions"')
    expect(hls).toContain('controlsVisible && !error')
    expect(hls).toContain("isFullscreen ? 'Dock' : 'Full'")
    expect(hls).toContain('onPopOut && (')
  })

  it('floating mini player: round Full / Mini / green size trio, hover-revealed, no external link, no fullscreen', () => {
    const mini = read('src/components/FloatingStreamPlayer.tsx')
    expect(mini).toContain('group/mini')
    expect(mini).toContain('sm:opacity-0 sm:group-hover/mini:opacity-100')
    expect(mini).toContain('>Full</span>')
    expect(mini).toContain('>Mini</span>')
    expect(mini).toContain('aria-label="Mini player docked"')
    expect(mini).toContain('bg-emerald-500/95') // green screen-size toggler
    expect(mini).toContain('handleCycleSizePreset()')
    expect(mini).toContain('setPos(null)')
    expect(mini).not.toContain('<ExternalLink className="w-3.5 h-3.5" />')
    expect(mini).toContain('centerOverlay={<></>}')
    // mini chat toggle + panel kept
    expect(mini).toContain('Hide mini chat')
  })

  it('split (Watch With) view: both panes carry the red Mini pop-out', () => {
    const live = read('src/pages/LiveStreamPage.tsx')
    expect(live).toContain("onPopOut={isSplitView ? () => handlePopOutMiniPlayer('primary') : handlePopOutMiniPlayer}")
    expect(live).toContain("onPopOut={() => handlePopOutMiniPlayer('companion')}")
  })

  it('note videos + YouTube: centre Full / Mini round pair restored (video) and Mini on YouTube cover', () => {
    const vp = read('src/components/FireWispVideoPlayer.tsx')
    expect(vp).toContain('data-testid="video-center-actions"')
    expect(vp).toContain('handlePopOut()')
    expect(vp).toContain('toggleFullscreen()')
    const yt = read('src/components/YouTubeCard.tsx')
    expect(yt).toContain('data-testid="youtube-mini-button"')
  })

  it('Layout: round Post button sits in the nav below Live Streams (desktop) and in the bottom nav (mobile)', () => {
    const layout = read('src/components/Layout.tsx')
    const liveIdx = layout.indexOf("to === '/live' && isFeedPage")
    expect(liveIdx).toBeGreaterThan(0)
    expect(layout).toContain('data-testid="new-post-button"')
    expect(layout).toContain('data-testid="new-post-button-mobile"')
    // Post nav button comes after the Live Streams nav item in the navItems array
    expect(layout.indexOf("label: t('nav.live')")).toBeLessThan(layout.indexOf('data-testid="new-post-button"'))
  })
})
