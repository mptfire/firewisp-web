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
    expect(feed).toContain('{favoritesMembers.size}') // number next to the heart
    const followsIdx = feed.indexOf("<span>{follows.length.toLocaleString()} Follows</span>")
    expect(heartIdx).toBeGreaterThan(0)
    expect(followsIdx).toBeGreaterThan(heartIdx)
    const layoutForFavorites = read('src/components/Layout.tsx')
    expect(layoutForFavorites).toContain('makeListFeedKey(FAVORITES_LIST_DTAG)')
    expect(layoutForFavorites).toContain("label: 'Favorites'")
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

  it('Post button toggles the inline composer in the feed (useComposerUiStore)', () => {
    const layout = read('src/components/Layout.tsx')
    expect(layout).toContain('new-post-button')
    expect(layout).toContain('SquarePen')
    expect(layout).toContain('useComposerUiStore')
    expect(layout).toContain('toggleNewPost')
    expect(layout).toContain('onClick={handleToggleNewPost}')
    expect(layout).toContain('aria-pressed={newPostOpen}')
    const feed = read('src/pages/FeedPage.tsx')
    expect(feed).toContain('data-testid="inline-composer"')
    expect(feed).toContain('<Composer')
  })

  it('player: bottom-right fullscreen / pop-out buttons removed; centre Full/Dock + Mini only with controls', () => {
    const bar = read('src/components/VideoControlBar.tsx')
    expect(bar).not.toContain('Pop out mini-player')
    expect(bar).not.toContain('title={isFullscreen ? \'Exit fullscreen (F)\' : \'Fullscreen (F)\'}')
    expect(bar).not.toContain('aria-label={isFullscreen ? \'Exit fullscreen\' : \'Fullscreen\'}')
    // fullscreen toolbar sizing + volume 5x + compact slider +50%
    expect(bar).toContain('const big = isFullscreen && !compact')
    // owner round 7 + 1080p DPI-scaling clamp so right-side controls never clip
    expect(bar).toContain("w-[168px] sm:w-48")
    expect(bar).toContain("w-[min(800px,46vw)] max-w-[92vw] sm:w-[min(1120px,50vw)]")
    expect(bar).toContain("w-40 sm:w-56")
    const hls = read('src/components/HlsVideoPlayer.tsx')
    expect(hls).toContain('data-testid="hls-center-actions"')
    expect(hls).toContain('controlsVisible && !error')
    expect(hls).toContain("isFullscreen ? 'Dock' : 'Full'")
    expect(hls).toContain('onPopOut && (')
  })

  it('floating mini player: round Fullscreen / Live-dock / green size trio, hover-revealed, PiP parks it', () => {
    const mini = read('src/components/FloatingStreamPlayer.tsx')
    expect(mini).toContain('group/mini')
    expect(mini).toContain('sm:opacity-0 sm:group-hover/mini:opacity-100')
    // round circles: yellow Fullscreen (Maximize icon), red back-to-Live dock, green size M/L/XL
    expect(mini).toContain('data-testid="mini-fullscreen-button"')
    expect(mini).toContain('data-testid="mini-dock-live-button"')
    expect(mini).toContain('data-testid="mini-size-button"')
    expect(mini).toContain('toggleMiniFullscreen()')
    expect(mini).toContain('>Live</span>')
    expect(mini).toContain('bg-emerald-500/95')
    expect(mini).toContain("{ label: 'M', width: 350, chatHeight: 176 }")
    expect(mini).toContain("{ label: 'XL', width: 680, chatHeight: 320 }")
    expect(mini).not.toContain("label: 'S'")
    // overlay must not swallow the video click (click-to-pause): top-left Full/Live, top-right green size
    expect(mini).toContain('pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between p-2')
    // hover scoped strictly to video frame + clicks blur so buttons never stick visible
    expect(mini).toContain('has-[:focus-visible]:opacity-100')
    expect(mini).toContain('e.currentTarget.blur()')
    // native browser PiP parks the in-page mini player
    expect(mini).toContain('nativePipActive')
    expect(mini).toContain('enterpictureinpicture')
    expect(mini).toContain('leavepictureinpicture')
    expect(mini).toContain("data-native-pip={nativePipActive ? 'active' : undefined}")
    expect(mini).toContain('centerOverlay={<></>}')
    expect(mini).toContain('Hide mini chat')
    // fullscreen mode: Live screen page + return-to-Mini buttons (no resize button in fullscreen)
    expect(mini).toContain('mini-fullscreen-live-button')
    expect(mini).toContain('mini-fullscreen-exit-button')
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

  it('Layout: flat square New Post CTA (T29) docked at bottom-right of the feed column', () => {
    const layout = read('src/components/Layout.tsx')
    expect(layout).toContain('data-testid="new-post-fab-wrap"')
    expect(layout).toContain('data-testid="new-post-button"')
    expect(layout).toContain('md:bottom-5')
    expect(layout).toContain('bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary')
    expect(layout).toContain('SquarePen className="w-4 h-4 shrink-0"')
    expect(layout).not.toContain('data-testid="new-post-button-mobile"')
    // inline composer docked in the feed column (same shape/position as the old docked composer)
    const feed = read('src/pages/FeedPage.tsx')
    expect(feed).toContain('data-testid="inline-composer"')
    expect(feed).toContain('<Composer')
    expect(feed).toContain('onCancel={closeNewPost}')
    expect(feed).toContain('persistDraft')
  })

  it('T32 + T33: composer draft persists across toggle close & Live Stream M/L/XL size keeps Top Zappers visible', async () => {
    const { useComposerUiStore } = await import('../store/useComposerUiStore')
    useComposerUiStore.getState().clearDraft()
    useComposerUiStore.getState().openNewPost()
    useComposerUiStore.getState().setDraftText('gm draft text', 'pk1')
    useComposerUiStore.getState().toggleNewPost()
    expect(useComposerUiStore.getState().newPostOpen).toBe(false)
    expect(useComposerUiStore.getState().draftText).toBe('gm draft text')
    useComposerUiStore.getState().clearDraft()
    expect(useComposerUiStore.getState().draftText).toBe('')

    const { useLiveStore } = await import('../store/useLiveStore')
    useLiveStore.getState().setLiveVideoSize('s')
    useLiveStore.getState().cycleLiveVideoSize()
    expect(useLiveStore.getState().liveVideoSize).toBe('m')
    useLiveStore.getState().cycleLiveVideoSize()
    expect(useLiveStore.getState().liveVideoSize).toBe('l')
    useLiveStore.getState().cycleLiveVideoSize()
    expect(useLiveStore.getState().liveVideoSize).toBe('xl')
    useLiveStore.getState().cycleLiveVideoSize()
    expect(useLiveStore.getState().liveVideoSize).toBe('s')

    const live = read('src/pages/LiveStreamPage.tsx')
    expect(live).toContain('data-testid="live-video-size-button"')
    expect(live).toContain('bg-emerald-500/95 hover:bg-emerald-400')
    expect(live).toContain("liveVideoSize === 'xl' ? 'py-2 border-b border-fw-outline-variant' : 'md:hidden'")
    expect(live).toContain("liveVideoSize === 'm'")
    expect(live).toContain('lg:w-64 xl:w-72')
    expect(live).toContain('lg:w-72 xl:w-80')
    const layout = read('src/components/Layout.tsx')
    expect(layout).toContain('collapseLeftForLive')
    expect(layout).toContain('liveShellMaxWidth')
    expect(layout).toContain('clamp(1680px, calc(756px + 55vw), 2180px)')
    expect(layout).toContain('new-post-draft-dot')
  })

  it('T34: borderless pills & flat hairline sidebars across Feed, Notifications, Search, Lists, Profile, and Settings', () => {
    const feed = read('src/pages/FeedPage.tsx')
    expect(feed).not.toContain('border-rose-400/60')
    expect(feed).not.toContain('border-sky-400/50')
    expect(feed).not.toContain('border-violet-400/50')
    expect(feed).not.toContain('border-fw-zap/50')
    expect(feed).not.toContain('border-emerald-500/40 text-[10px] font-semibold text-fw-success-text')

    const notif = read('src/pages/NotificationsPage.tsx')
    expect(notif).not.toContain('borderColor: accent')
    expect(notif).not.toContain('inline-flex rounded-lg border border-fw-outline-variant overflow-hidden')

    const search = read('src/pages/SearchPage.tsx')
    expect(search).not.toContain('bg-fw-primary/20 text-fw-accent-text border border-fw-primary/40')

    const lists = read('src/pages/ListsPage.tsx')
    expect(lists).not.toContain('p-3.5 rounded-2xl bg-fw-surface-1 border border-fw-outline-variant hover:border-purple-500/40')

    const profileSidebar = read('src/components/ProfileSidebar.tsx')
    expect(profileSidebar).not.toContain('rounded-2xl bg-fw-surface-1 border border-fw-outline-variant')

    const settings = read('src/pages/SettingsPage.tsx')
    expect(settings).not.toContain('bg-fw-primary-container border-fw-primary text-fw-text')
  })

  it('fullscreen 1080p + security audit (AUD-01/02/03) pins', () => {
    const css = read('src/index.css')
    expect(css).toContain('.fw-fs-host:fullscreen')
    const mini = read('src/components/FloatingStreamPlayer.tsx')
    expect(mini).toContain('fw-fs-host')
    expect(mini).toContain('? undefined')
    expect(mini).toContain('fillContainer={miniFullscreen}')
    expect(mini).toContain('!miniFullscreen && showChatPanel')
    const fwVid = read('src/components/FireWispVideoPlayer.tsx')
    expect(fwVid).toContain("isFullscreen ? 'w-full h-full object-contain bg-black' : videoClassName")
    const hls = read('src/components/HlsVideoPlayer.tsx')
    expect(hls).toContain('isFullscreen || fillContainer')
    const helpers = read('src/lib/videoPlayerHelpers.ts')
    expect(helpers).toContain('webkitfullscreenchange')
    expect(helpers).toContain('webkitExitFullscreen')

    // AUD-01: logout clears scheduled posts & in-RAM composer draft
    const auth = read('src/lib/store/useAuthStore.ts')
    expect(auth).toContain('clearAllScheduledPosts()')
    expect(auth).toContain('useComposerUiStore.getState().clearDraft()')

    // AUD-02: YouTubeCard blocks thumbnail fetch under Mobile Data Saving
    const yt = read('src/components/YouTubeCard.tsx')
    expect(yt).toContain('inlineMediaPlayback && !mobileDataSaving && !thumbFailed')

    // AUD-03: EmoteText enforces strict path containment on /emotes/
    const emoteText = read('src/components/emotes/EmoteText.tsx')
    expect(emoteText).toContain("LOCAL_FIRST_PARTY_EMOTE_RE")
    expect(emoteText).toContain("!url.includes('..')")
  })
})
