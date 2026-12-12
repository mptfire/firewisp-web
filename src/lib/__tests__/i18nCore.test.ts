// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  LANGUAGE_STORAGE_KEY,
  SUPPORTED_UI_LANGUAGES,
  UI_LOCALES,
  getIntlLocale,
  initI18n,
  resolveSystemLocale,
  t,
  useLocaleStore,
} from '../i18n'
import {
  __clearNonEnglishCatalogsForTest,
  __setCatalogForTest,
} from '../i18n/catalogs'
import { formatCompactCount, formatDate, formatNumber, formatRelativeTime } from '../format'

describe('i18n core & format.ts integration', () => {
  beforeEach(async () => {
    window.localStorage.clear()
    __clearNonEnglishCatalogsForTest()
    __setCatalogForTest('en', {
      'nav.home': 'Home',
      'greet.named': 'Hello {name}, {count} notes',
      'greet.pos': 'Downloaded {0} of {1}',
      'only.en': 'English fallback value',
    })
    __setCatalogForTest('de', {
      'nav.home': 'Startseite',
      'greet.named': 'Hallo {name}, {count} Notizen',
      'greet.pos': '{0} von {1} geladen',
    })
    await useLocaleStore.getState().setLanguage('system')
  })

  afterEach(() => {
    document.documentElement.lang = 'en'
  })

  it('exposes exact 11 UI locales plus System Default', () => {
    expect(UI_LOCALES).toEqual(['en', 'de', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pt', 'ru', 'zh'])
    expect(SUPPORTED_UI_LANGUAGES).toHaveLength(12)
    expect(SUPPORTED_UI_LANGUAGES[0].code).toBe('system')
  })

  it('resolves BCP-47 browser languages and falls back to en when unsupported', () => {
    expect(resolveSystemLocale(['de-DE', 'en-US'])).toBe('de')
    expect(resolveSystemLocale(['zh-Hans-CN'])).toBe('zh')
    expect(resolveSystemLocale(['sv-SE', 'fr-CA'])).toBe('fr')
    expect(resolveSystemLocale(['tlh', 'ar-EG'])).toBe('en')
    expect(resolveSystemLocale([])).toBe('en')
  })

  it('switches locale, persists under firewisp.web.language.v1, and updates <html lang>', async () => {
    await useLocaleStore.getState().setLanguage('de')
    expect(useLocaleStore.getState().language).toBe('de')
    expect(useLocaleStore.getState().resolvedLocale).toBe('de')
    expect(document.documentElement.lang).toBe('de')

    const persisted = JSON.parse(window.localStorage.getItem(LANGUAGE_STORAGE_KEY) || '{}')
    expect(persisted.state?.language).toBe('de')

    initI18n()
    expect(document.documentElement.lang).toBe('de')
  })

  it('translates active locale, supports named & positional vars, and falls back to English then key', async () => {
    await useLocaleStore.getState().setLanguage('de')
    expect(t('nav.home')).toBe('Startseite')
    expect(t('greet.named', { name: 'Steve', count: 3 })).toBe('Hallo Steve, 3 Notizen')
    expect(t('greet.pos', [2, 5])).toBe('2 von 5 geladen')
    expect(t('only.en')).toBe('English fallback value')
    expect(t('missing.unknown.key')).toBe('missing.unknown.key')
  })

  it('wires explicit UI locale into format.ts Intl helpers while keeping system default undefined', async () => {
    await useLocaleStore.getState().setLanguage('system')
    expect(getIntlLocale()).toBeUndefined()

    await useLocaleStore.getState().setLanguage('de')
    expect(getIntlLocale()).toBe('de')

    const ts = Date.UTC(2026, 0, 15, 12, 0, 0) / 1000
    const deDate = formatRelativeTime(ts, {
      nowSec: ts + 60 * 60 * 24 * 30,
      dateFormatOptions: { month: 'long', day: 'numeric', timeZone: 'UTC' },
    })
    expect(deDate).toContain('Januar')

    expect(formatDate(ts, { month: 'long', timeZone: 'UTC' })).toBe('Januar')
    expect(formatNumber(1234.5)).toBe('1.234,5')
    expect(formatCompactCount(999, { formatPlain: true })).toBe('999')
  })
})
