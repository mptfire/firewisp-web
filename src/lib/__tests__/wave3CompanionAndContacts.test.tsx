// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MiniCompanionPage } from '../../pages/MiniCompanionPage'
import { sortChatContacts } from '../nostr/dmView'
import { useAuthStore } from '../store/useAuthStore'
import { useNostrStore } from '../store/useNostrStore'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

describe('Wave 3: Chat Contact Sorting & /mini Companion Mode', () => {
  let container: HTMLDivElement
  let root: Root | null = null

  beforeEach(() => {
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    useAuthStore.getState().softLogout()
    useNostrStore.getState().resetUserSessionSoft()
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    container.remove()
  })

  it('sortChatContacts places Favorites first, then orders Following by lastContactAt -> lastActiveAt -> name', () => {
    const me = '0'.repeat(64)
    const favInactive = '1'.repeat(64)
    const favRecentActive = '2'.repeat(64)
    const followContactedOld = '3'.repeat(64)
    const followContactedRecent = '4'.repeat(64)
    const followActiveRecent = '5'.repeat(64)
    const followActiveOld = '6'.repeat(64)
    const followAlpha = '7'.repeat(64)
    const followZeta = '8'.repeat(64)
    const mutedPk = '9'.repeat(64)

    const result = sortChatContacts({
      myPubkey: me,
      favoritePubkeys: [favInactive, favRecentActive, mutedPk],
      followPubkeys: [
        favInactive, // duplicate of favorite -> must stay in Favorites only
        me, // self -> excluded
        mutedPk, // muted -> excluded
        followZeta,
        followActiveOld,
        followContactedOld,
        followAlpha,
        followActiveRecent,
        followContactedRecent,
      ],
      mutedSet: new Set([mutedPk]),
      lastContactByPeer: {
        [followContactedOld]: 1_700_001_000,
        [followContactedRecent]: 1_700_005_000,
      },
      lastActiveByPubkey: {
        [favRecentActive]: 1_700_002_000,
        [followActiveOld]: 1_700_000_500,
        [followActiveRecent]: 1_700_004_000,
        [followContactedOld]: 1_700_009_000, // lower precedence than lastContactAt difference
      },
      profiles: {
        [favInactive]: { display_name: 'Alice Fav' },
        [favRecentActive]: { display_name: 'Bob Fav' },
        [followAlpha]: { display_name: 'Aaron Idle' },
        [followZeta]: { display_name: 'Zelda Idle' },
      },
    })

    expect(result.map((c) => c.pubkey)).toEqual([
      favRecentActive,
      favInactive,
      followContactedRecent,
      followContactedOld,
      followActiveRecent,
      followActiveOld,
      followAlpha,
      followZeta,
    ])
    expect(result[0].isFavorite).toBe(true)
    expect(result[1].isFavorite).toBe(true)
    expect(result[2].isFavorite).toBe(false)
    expect(result[2].lastContactAt).toBe(1_700_005_000)
  })

  it('MiniCompanionPage renders all 4 companion tabs (Feed, Alerts, Chat, Live) and switches cleanly', async () => {
    await act(async () => {
      root?.render(
        <MemoryRouter initialEntries={['/mini']}>
          <MiniCompanionPage />
        </MemoryRouter>,
      )
    })

    const tabButtons = Array.from(container.querySelectorAll('[role="tab"]'))
    expect(tabButtons.map((b) => b.textContent?.trim())).toEqual(['Feed', 'Alerts', 'Chat', 'Live'])
    expect(tabButtons[0]?.getAttribute('aria-selected')).toBe('true')

    await act(async () => {
      ;(tabButtons[1] as HTMLButtonElement).click()
    })
    expect(tabButtons[1]?.getAttribute('aria-selected')).toBe('true')
    expect(container.textContent).toContain('Sign in to view replies')

    await act(async () => {
      ;(tabButtons[2] as HTMLButtonElement).click()
    })
    expect(tabButtons[2]?.getAttribute('aria-selected')).toBe('true')
    expect(container.textContent).toContain('NIP-17 DMs')

    await act(async () => {
      ;(tabButtons[3] as HTMLButtonElement).click()
    })
    expect(tabButtons[3]?.getAttribute('aria-selected')).toBe('true')
    expect(container.textContent).toContain('Browse Live Directory')
  })
})
