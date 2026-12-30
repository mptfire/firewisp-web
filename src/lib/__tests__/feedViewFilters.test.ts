import { describe, expect, it } from 'vitest'
import type { Event } from 'nostr-tools/pure'
import {
  DEFAULT_FEED_KIND_GROUPS,
  filterFeedItemsByAuthor,
  filterFeedItemsByKinds,
  getExtraKindsToFetch,
  getFeedItemActorPubkey,
  getFeedItemPreview,
  groupFeedItemsByAuthor,
} from '../feedViewFilters'

function ev(id: string, kind: number, pubkey = 'a'.repeat(64), tags: string[][] = [], content = ''): Event {
  return { id, kind, pubkey, content, created_at: 1, sig: '', tags } as Event
}

describe('feedViewFilters — full Kinds groups, author grouping, previews', () => {
  it('routes all 9 kind groups correctly and defaults extra kinds off', () => {
    const items = [
      { event: ev('1', 1) },
      { event: ev('2', 6) },
      { event: ev('3', 1111) },
      { event: ev('4', 9802) },
      { event: ev('5', 30818) },
      { event: ev('6', 39701) },
      { event: ev('7', 30023) },
      { event: ev('8', 20) },
      { event: ev('9', 6969) },
    ]
    // Default: notes(1), media(20), reposts(6), polls(6969) = 4 enabled
    expect(filterFeedItemsByKinds(items, DEFAULT_FEED_KIND_GROUPS).map((i) => i.event.id)).toEqual(['1', '2', '8', '9'])
    // Enable all 9
    const allOn = {
      notes: true, comments: true, highlights: true, wikis: true, bookmarks: true,
      articles: true, media: true, reposts: true, polls: true,
    }
    expect(filterFeedItemsByKinds(items, allOn)).toHaveLength(9)
    // Only articles enabled
    const onlyArticles = { ...DEFAULT_FEED_KIND_GROUPS, notes: false, reposts: false, media: false, polls: false, articles: true }
    expect(filterFeedItemsByKinds(items, onlyArticles)).toHaveLength(1)
    // Repost wrapper with inner kind 1 goes to reposts group
    const repostWrap = [{ event: ev('r', 1), repostedBy: 'b'.repeat(64) }]
    expect(filterFeedItemsByKinds(repostWrap, { ...allOn, reposts: false })).toHaveLength(0)
  })

  it('getExtraKindsToFetch returns only enabled extra relay kinds', () => {
    expect(getExtraKindsToFetch(DEFAULT_FEED_KIND_GROUPS)).toEqual([])
    expect(getExtraKindsToFetch({ ...DEFAULT_FEED_KIND_GROUPS, comments: true, articles: true })).toEqual([1111, 30023])
  })

  it('filters by author name/nip05/pubkey and groups by author preserving order', () => {
    const pk1 = 'ab'.repeat(32)
    const pk2 = 'cd'.repeat(32)
    const items = [
      { event: ev('a1', 1, pk1) },
      { event: ev('b1', 1, pk2) },
      { event: ev('a2', 1, pk1) },
      { event: ev('a3', 1, pk1) },
    ]
    const groups = groupFeedItemsByAuthor(items)
    expect(groups.map((g) => [g.pubkey, g.items.length])).toEqual([[pk1, 3], [pk2, 1]])
    expect(filterFeedItemsByAuthor(items, 'satoshi', { [pk1]: { name: 'Satoshi' } })).toHaveLength(3)
    expect(filterFeedItemsByAuthor(items, 'cdcd', {})).toHaveLength(1)
  })

  it('groups reposts under the reposter actor and filters by either reposter or original author', () => {
    const followerPk = '11'.repeat(32)
    const strangerPk = '22'.repeat(32)
    const items = [
      { event: ev('orig-1', 1, followerPk) },
      { event: ev('repost-1', 1, strangerPk), repostedBy: followerPk },
      { event: ev('repost-2', 1, strangerPk), repostedBy: followerPk },
    ]
    expect(getFeedItemActorPubkey(items[0])).toBe(followerPk)
    expect(getFeedItemActorPubkey(items[1])).toBe(followerPk)

    const groups = groupFeedItemsByAuthor(items)
    expect(groups.map((g) => [g.pubkey, g.items.length])).toEqual([[followerPk, 3]])

    const profiles = {
      [followerPk]: { name: 'Alice' },
      [strangerPk]: { name: 'Bob' },
    }
    expect(filterFeedItemsByAuthor(items, 'alice', profiles)).toHaveLength(3)
    expect(filterFeedItemsByAuthor(items, 'bob', profiles)).toHaveLength(2)
  })

  it('previews use title for articles, r URL for empty bookmarks, and never raw URLs only', () => {
    expect(getFeedItemPreview(ev('1', 30023, 'a'.repeat(64), [['title', 'My Article']], 'Body text'))).toBe('My Article · Body text')
    expect(getFeedItemPreview(ev('2', 39701, 'a'.repeat(64), [['r', 'https://example.com/story']], ''))).toBe('example.com/story')
    expect(getFeedItemPreview(ev('3', 1, 'a'.repeat(64), [], 'https://only-url.com/pic.jpg'))).toBeTruthy()
    expect(getFeedItemPreview(ev('4', 20, 'a'.repeat(64), [], ''))).toBe('«media»')
  })
})
