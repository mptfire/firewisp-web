import enCatalog from './locales/en.json'
import type { TranslationCatalog, UiLocale } from './types'

const baseEnglish: TranslationCatalog = enCatalog as TranslationCatalog

const loadedCatalogs = new Map<UiLocale, TranslationCatalog>([['en', baseEnglish]])
const pendingLoads = new Map<UiLocale, Promise<TranslationCatalog>>()

const LOCALE_LOADERS: Record<
  Exclude<UiLocale, 'en'>,
  () => Promise<{ default: TranslationCatalog }>
> = {
  de: () => import('./locales/de.json') as Promise<{ default: TranslationCatalog }>,
  es: () => import('./locales/es.json') as Promise<{ default: TranslationCatalog }>,
  fr: () => import('./locales/fr.json') as Promise<{ default: TranslationCatalog }>,
  it: () => import('./locales/it.json') as Promise<{ default: TranslationCatalog }>,
  ja: () => import('./locales/ja.json') as Promise<{ default: TranslationCatalog }>,
  ko: () => import('./locales/ko.json') as Promise<{ default: TranslationCatalog }>,
  nl: () => import('./locales/nl.json') as Promise<{ default: TranslationCatalog }>,
  pt: () => import('./locales/pt.json') as Promise<{ default: TranslationCatalog }>,
  ru: () => import('./locales/ru.json') as Promise<{ default: TranslationCatalog }>,
  zh: () => import('./locales/zh.json') as Promise<{ default: TranslationCatalog }>,
}

export function getEnglishCatalog(): TranslationCatalog {
  return loadedCatalogs.get('en') ?? baseEnglish
}

export function getCatalogSync(locale: UiLocale): TranslationCatalog | undefined {
  return loadedCatalogs.get(locale)
}

export async function loadCatalog(locale: UiLocale): Promise<TranslationCatalog> {
  const existing = loadedCatalogs.get(locale)
  if (existing) return existing
  if (locale === 'en') return getEnglishCatalog()

  const inflight = pendingLoads.get(locale)
  if (inflight) return inflight

  const loader = LOCALE_LOADERS[locale]
  const promise = loader()
    .then((mod) => {
      const cat = mod.default ?? {}
      loadedCatalogs.set(locale, cat)
      pendingLoads.delete(locale)
      return cat
    })
    .catch((err) => {
      pendingLoads.delete(locale)
      throw err
    })

  pendingLoads.set(locale, promise)
  return promise
}

export function __setCatalogForTest(locale: UiLocale, catalog: TranslationCatalog): void {
  loadedCatalogs.set(locale, catalog)
}

export function __clearNonEnglishCatalogsForTest(): void {
  for (const key of Array.from(loadedCatalogs.keys())) {
    if (key !== 'en') loadedCatalogs.delete(key)
  }
  pendingLoads.clear()
}
