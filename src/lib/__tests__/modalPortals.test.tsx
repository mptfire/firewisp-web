// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventInspectorModal } from '../../components/EventInspectorModal'
import { MediaLightbox } from '../../components/MediaLightbox'
import { MuteWordModal } from '../../components/MuteWordModal'
import { ZapModal } from '../../components/ZapModal'
import { ModelDownloadModal } from '../../components/translate/ModelDownloadModal'
import { SourceLanguagePicker } from '../../components/translate/SourceLanguagePicker'
import { useTranslationStore } from '../store/useTranslationStore'

vi.mock('../nostr/nip57', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../nostr/nip57')>()
  return {
    ...actual,
    fetchLnurlPayMetadata: vi.fn().mockResolvedValue(null),
  }
})

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

function assertPortaledAboveFeedContainment(feedItem: HTMLElement) {
  expect(feedItem.querySelector('[role="dialog"]')).toBeNull()
  const dialog = document.body.querySelector('[role="dialog"]')
  expect(dialog).not.toBeNull()
  const overlay = dialog?.closest('.fixed.inset-0')
  expect(overlay).not.toBeNull()
  expect(overlay?.className).toContain('z-[90]')
  expect(feedItem.contains(overlay as Node)).toBe(false)
}

describe('Feed item modal portals escape .fw-feed-item containment', () => {
  let host: HTMLDivElement
  let feedItem: HTMLDivElement
  let root: Root | null = null

  beforeEach(() => {
    host = document.createElement('div')
    feedItem = document.createElement('div')
    feedItem.className = 'fw-feed-item'
    host.appendChild(feedItem)
    document.body.appendChild(host)
    root = createRoot(feedItem)
  })

  afterEach(async () => {
    if (root) {
      await act(async () => {
        root?.unmount()
      })
      root = null
    }
    useTranslationStore.setState({ manifest: null })
    host.remove()
  })

  it('portals ZapModal to document.body with z-[90]', async () => {
    await act(async () => {
      root?.render(
        <ZapModal
          recipientPubkey={'a'.repeat(64)}
          recipientName="Alice"
          lud16="alice@example.com"
          onClose={() => {}}
        />,
      )
    })
    assertPortaledAboveFeedContainment(feedItem)
  })

  it('portals MediaLightbox to document.body with z-[90]', async () => {
    await act(async () => {
      root?.render(
        <MemoryRouter>
          <MediaLightbox
            media={{ url: 'https://example.com/photo.jpg', kind: 'image' }}
            onClose={() => {}}
          />
        </MemoryRouter>,
      )
    })
    assertPortaledAboveFeedContainment(feedItem)
  })

  it('portals MuteWordModal to document.body with z-[90]', async () => {
    await act(async () => {
      root?.render(
        <MuteWordModal noteContent="check https://spam.example" onClose={() => {}} />,
      )
    })
    assertPortaledAboveFeedContainment(feedItem)
  })

  it('portals EventInspectorModal to document.body with z-[90]', async () => {
    await act(async () => {
      root?.render(
        <EventInspectorModal
          event={{
            id: 'b'.repeat(64),
            pubkey: 'a'.repeat(64),
            created_at: 1700000000,
            kind: 1,
            tags: [],
            content: 'hello',
            sig: 'c'.repeat(128),
          }}
          onClose={() => {}}
        />,
      )
    })
    assertPortaledAboveFeedContainment(feedItem)
  })

  it('portals ModelDownloadModal to document.body with z-[90]', async () => {
    await act(async () => {
      root?.render(
        <ModelDownloadModal
          open
          sourceLanguage="ro"
          targetLanguage="en"
          requiredPairs={['roen']}
          downloadSizeBytes={1024}
          onConfirm={() => {}}
          onCancel={() => {}}
        />,
      )
    })
    assertPortaledAboveFeedContainment(feedItem)
  })

  it('portals SourceLanguagePicker to document.body with z-[90]', async () => {
    useTranslationStore.setState({
      manifest: {
        schemaVersion: 1,
        commitSha: 'test',
        baseUrl: '/models',
        pairs: [],
      },
    })
    await act(async () => {
      root?.render(
        <SourceLanguagePicker open targetCode="en" onSelect={() => {}} onCancel={() => {}} />,
      )
    })
    assertPortaledAboveFeedContainment(feedItem)
  })
})
