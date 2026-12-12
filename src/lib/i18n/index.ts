import { useCallback } from 'react'
import { getCatalogSync, getEnglishCatalog } from './catalogs'
import { useLocaleStore } from './store'
import type { TranslationVars, UiLocale } from './types'

export {
  SUPPORTED_UI_LANGUAGES,
  UI_LOCALES,
  isLanguagePreference,
  isUiLocale,
  type LanguagePreference,
  type SupportedLanguageOption,
  type TranslationCatalog,
  type TranslationVars,
  type UiLocale,
} from './types'
export {
  LANGUAGE_STORAGE_KEY,
  getActiveLocale,
  getIntlLocale,
  initI18n,
  resolveEffectiveLocale,
  resolveSystemLocale,
  syncDocumentLang,
  useLocaleStore,
} from './store'
export { loadCatalog, getCatalogSync, getEnglishCatalog } from './catalogs'

function interpolate(template: string, vars?: TranslationVars): string {
  if (!vars) return template
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, token: string) => {
    if (Array.isArray(vars)) {
      const idx = Number(token)
      if (Number.isInteger(idx) && idx >= 0 && idx < vars.length) {
        return String(vars[idx])
      }
      return match
    }
    const record = vars as Record<string, string | number>
    if (Object.prototype.hasOwnProperty.call(record, token)) {
      return String(record[token])
    }
    return match
  })
}

export function translateForLocale(
  locale: UiLocale,
  key: string,
  vars?: TranslationVars,
): string {
  const active = getCatalogSync(locale)
  const en = getEnglishCatalog()
  const raw = active?.[key] ?? en[key] ?? key
  return interpolate(raw, vars)
}

export function t(key: string, vars?: TranslationVars): string {
  return translateForLocale(useLocaleStore.getState().resolvedLocale, key, vars)
}

export function useT(): (key: string, vars?: TranslationVars) => string {
  const resolvedLocale = useLocaleStore((s) => s.resolvedLocale)
  // Subscribe to catalogRevision so components re-render immediately when a lazy locale finishes loading
  const catalogRevision = useLocaleStore((s) => s.catalogRevision)

  return useCallback(
    (key: string, vars?: TranslationVars) => {
      void catalogRevision
      return translateForLocale(resolvedLocale, key, vars)
    },
    [resolvedLocale, catalogRevision],
  )
}
