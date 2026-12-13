// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure'
import { probeBlossomMediaKind, clearBlossomProbeCacheForTests } from '../../components/BlossomBlobMedia'
import { extractFeedGalleryPosts } from '../../components/FeedGalleryGrid'
import { sha256Hex } from '../nostr/blossom'
import { parseNoteContent } from '../nostr/content'
import {
  clearBlossomFailoverCacheForTests,
  resolveBlossomFailover,
} from '../nostr/blossomFailover'
import { nostrPool } from '../nostr/pool'
import { nextLiveBarMode, useSettingsStore } from '../store/useSettingsStore'

function makeSignedEvent(
  kind: number,
  content: string,
  tags: string[][] = [],
  createdAt = 1_700_000_000,
  sk: Uint8Array = generateSecretKey(),
): Event {
  return finalizeEvent(
    {
      kind,
      content,
      tags,
      created_at: createdAt,
    },
    sk,
  )
}

describe('UX & Speed Pass (3-state Live bar, image failover/probe timeouts, Feed Gallery Grid)', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
    clearBlossomFailoverCacheForTests()
    clearBlossomProbeCacheForTests()
  })

  it('cycles liveBarMode across expanded -> compact -> minimal -> expanded and syncs liveBarExpanded', () => {
    expect(nextLiveBarMode('expanded')).toBe('compact')
    expect(nextLiveBarMode('compact')).toBe('minimal')
    expect(nextLiveBarMode('minimal')).toBe('expanded')

    const store = useSettingsStore.getState()
    store.setLiveBarMode('expanded')
    expect(useSettingsStore.getState().liveBarMode).toBe('expanded')
    expect(useSettingsStore.getState().liveBarExpanded).toBe(true)

    store.cycleLiveBarMode()
    expect(useSettingsStore.getState().liveBarMode).toBe('compact')
    expect(useSettingsStore.getState().liveBarExpanded).toBe(false)

    store.cycleLiveBarMode()
    expect(useSettingsStore.getState().liveBarMode).toBe('minimal')
    expect(useSettingsStore.getState().liveBarExpanded).toBe(false)

    store.cycleLiveBarMode()
    expect(useSettingsStore.getState().liveBarMode).toBe('expanded')
    expect(useSettingsStore.getState().liveBarExpanded).toBe(true)
  })

  it('defaults feedViewMode to list, toggles grid and masonry, and ignores invalid values', () => {
    const store = useSettingsStore.getState()
    expect(store.feedViewMode).toBe('list')

    store.setFeedViewMode('grid')
    expect(useSettingsStore.getState().feedViewMode).toBe('grid')

    store.setFeedViewMode('masonry')
    expect(useSettingsStore.getState().feedViewMode).toBe('masonry')

    // @ts-expect-error runtime guard test
    store.setFeedViewMode('table')
    expect(useSettingsStore.getState().feedViewMode).toBe('masonry')

    store.setFeedViewMode('list')
    expect(useSettingsStore.getState().feedViewMode).toBe('list')
  })

  it('defaults liveBarPlacement to feed and toggles cleanly between feed and sidebar', () => {
    const store = useSettingsStore.getState()
    expect(store.liveBarPlacement).toBe('feed')

    store.toggleLiveBarPlacement()
    expect(useSettingsStore.getState().liveBarPlacement).toBe('sidebar')

    store.toggleLiveBarPlacement()
    expect(useSettingsStore.getState().liveBarPlacement).toBe('feed')
  })

  it('races parallel Blossom mirrors and bypasses a stalled mirror cleanly', async () => {
    const payload = new TextEncoder().encode('fast-image-bytes')
    const expectedHash = await sha256Hex(payload)
    const authorSk = generateSecretKey()
    const authorPk = getPublicKey(authorSk)

    vi.spyOn(nostrPool, 'query').mockResolvedValueOnce([
      makeSignedEvent(
        10063,
        '',
        [
          ['server', 'https://stalled.example'],
          ['server', 'https://fast-mirror.example'],
        ],
        1_700_000_000,
        authorSk,
      ),
    ])

    const fetchMock = vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input)
      if (url.startsWith('https://stalled.example/')) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
        })
      }
      if (url.startsWith('https://fast-mirror.example/')) {
        return Promise.resolve(
          new Response(payload, {
            status: 200,
            headers: { 'content-type': 'image/png' },
          }),
        )
      }
      return Promise.resolve(new Response(null, { status: 404 }))
    })

    const start = performance.now()
    const recovered = await resolveBlossomFailover({
      failedUrl: `https://broken.example/${expectedHash}.png`,
      sha256: expectedHash,
      authorPubkey: authorPk,
      readRelays: ['wss://relay.firewisp.de'],
      fetchImpl: fetchMock as unknown as typeof fetch,
      timeoutMs: 120,
    })
    const elapsed = performance.now() - start

    expect(recovered?.host).toBe('fast-mirror.example')
    expect(recovered?.sha256).toBe(expectedHash)
    expect(elapsed).toBeLessThan(500)
  })

  it('times out a stalled HEAD probe in probeBlossomMediaKind without hanging', async () => {
    vi.useFakeTimers()
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))
      })
    })

    const promise = probeBlossomMediaKind('https://stalled.example/' + 'b'.repeat(64), {
      fetchFn: fetchMock as unknown as typeof fetch,
      timeoutMs: 50,
    })

    await vi.advanceTimersByTimeAsync(60)
    await expect(promise).resolves.toBe('unknown')
  })

  it('extracts one gallery tile per media post, skips text-only posts, and preserves multi-media & CW metadata', () => {
    const hash = 'c'.repeat(64)
    const textOnly = makeSignedEvent(1, 'just text with no images')
    const audioOnly = makeSignedEvent(1, 'https://example.com/song.mp3')
    const kind20Multi = makeSignedEvent(20, 'Look at these shots', [
      ['imeta', `url https://cdn.example/${hash}.webp`, 'm image/webp', 'thumb https://cdn.example/thumb.webp'],
      ['imeta', 'url https://cdn.example/second.jpg', 'm image/jpeg'],
    ])
    const kind21CwVideo = makeSignedEvent(21, 'Clip', [
      ['imeta', 'url https://cdn.example/clip.mp4', 'm video/mp4', 'image https://cdn.example/poster.jpg'],
      ['content-warning', 'Loud audio'],
    ])
    const kind1Inline = makeSignedEvent(1, 'Check https://cdn.example/pic.png')

    const tiles = extractFeedGalleryPosts([
      { event: textOnly },
      { event: audioOnly },
      { event: kind20Multi },
      { event: kind21CwVideo },
      { event: kind1Inline },
    ])

    expect(tiles).toHaveLength(3)
    expect(tiles[0].event.id).toBe(kind20Multi.id)
    expect(tiles[0].mediaCount).toBe(2)
    expect(tiles[0].hasVideo).toBe(false)
    expect(tiles[0].primary.poster).toBe('https://cdn.example/thumb.webp')
    expect(tiles[0].contentWarning).toBeNull()

    expect(tiles[1].event.id).toBe(kind21CwVideo.id)
    expect(tiles[1].hasVideo).toBe(true)
    expect(tiles[1].contentWarning).toBe('Loud audio')

    expect(tiles[2].event.id).toBe(kind1Inline.id)
    expect(tiles[2].primary.url).toBe('https://cdn.example/pic.png')
  })

  it('parses direct .jxl URLs and imeta image/jxl tags as image media', () => {
    const inlineJxl = makeSignedEvent(
      1,
      'Check out https://poster.chan/media/example.jxl?v=1 on Nostr',
    )
    const parsedInline = parseNoteContent(inlineJxl)
    expect(parsedInline.media).toHaveLength(1)
    expect(parsedInline.media[0]).toMatchObject({
      url: 'https://poster.chan/media/example.jxl?v=1',
      kind: 'image',
    })

    const imetaJxl = makeSignedEvent(1, 'https://poster.chan/blob/abc123', [
      ['imeta', 'url https://poster.chan/blob/abc123', 'm image/jxl', 'alt Poster artwork'],
    ])
    const parsedImeta = parseNoteContent(imetaJxl)
    expect(parsedImeta.media).toHaveLength(1)
    expect(parsedImeta.media[0]).toMatchObject({
      url: 'https://poster.chan/blob/abc123',
      kind: 'image',
      mime: 'image/jxl',
      alt: 'Poster artwork',
    })
  })
})
