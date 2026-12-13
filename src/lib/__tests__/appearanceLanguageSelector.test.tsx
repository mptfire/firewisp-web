// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AppearanceSection } from '../../components/settings/AppearanceSection'
import { TranslationSection } from '../../components/settings/TranslationSection'
import { LANGUAGE_STORAGE_KEY, loadCatalog, useLocaleStore } from '../i18n'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

describe('Language & Translation section Language selector', () => {
  let container: HTMLDivElement
  let root: Root

  beforeEach(async () => {
    window.localStorage.clear()
    await loadCatalog('de')
    await useLocaleStore.getState().setLanguage('en')
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
  })

  afterEach(async () => {
    await act(async () => {
      root.unmount()
    })
    container.remove()
  })

  it('switches UI labels instantly to German, updates <html lang>, and persists', async () => {
    await act(async () => {
      root.render(
        <>
          <TranslationSection isOpen={true} onToggle={() => {}} />
          <AppearanceSection isOpen={true} onToggle={() => {}} />
        </>,
      )
    })

    const select = container.querySelector('#fw-ui-language-select') as HTMLSelectElement
    expect(select).toBeTruthy()
    expect(select.options).toHaveLength(12)
    expect(container.textContent).toContain('Language')

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!
      setter.call(select, 'de')
      select.dispatchEvent(new Event('change', { bubbles: true }))
    })
    await flush()

    expect(useLocaleStore.getState().language).toBe('de')
    expect(document.documentElement.lang).toBe('de')
    expect(container.textContent).toContain('Sprache')
    expect(container.textContent).toContain('Textgröße')

    const stored = JSON.parse(window.localStorage.getItem(LANGUAGE_STORAGE_KEY) || '{}')
    expect(stored.state?.language).toBe('de')
  })
})
