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
  it('FeedPage: heart Favorites tab before Follows, topic chips + View Topics, 18px view buttons, no Composer', () => {
    const feed = read('src/pages/FeedPage.tsx')
    const favIdx = feed.indexOf("makeListFeedKey(FAVORITES_LIST_DTAG), '', Heart")
    const followIdx = feed.indexOf("['following', 'Follows', Users]")
    expect(favIdx).toBeGreaterThan(0)
    expect(followIdx).toBeGreaterThan(favIdx)
    expect(feed).toContain('aria-label={isFavoritesIconTab')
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

  it('floating mini player: centre Full stream & chat + Mini player docked, no top-right external link, no fullscreen', () => {
    const mini = read('src/components/FloatingStreamPlayer.tsx')
    expect(mini).toContain('Full stream &amp; chat')
    expect(mini).toContain('Mini player docked')
    expect(mini).toContain('setPos(null)')
    expect(mini).not.toContain('<ExternalLink className="w-3.5 h-3.5" />')
    expect(mini).toContain('centerOverlay={<></>}')
    // mini chat toggle + panel kept
    expect(mini).toContain('Hide mini chat')
  })
})
