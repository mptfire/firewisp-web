import { create } from 'zustand'
import { createJSONStorage, persist, type StateStorage } from 'zustand/middleware'
import { getCatalogSync, loadCatalog } from './catalogs'
import {
  isLanguagePreference,
  isUiLocale,
  type LanguagePreference,
  type UiLocale,
} from './types'

export const LANGUAGE_STORAGE_KEY = 'firewisp.web.language.v1'

const noopStorage: StateStorage = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
}

function getSafeStorage(): StateStorage {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage
    }
  } catch {
    // Restricted storage mode
  }
  return noopStorage
}

export function resolveSystemLocale(navigatorLanguages?: readonly string[]): UiLocale {
  const candidates =
    navigatorLanguages ??
    (typeof navigator !== 'undefined'
      ? navigator.languages?.length
        ? navigator.languages
        : navigator.language
          ? [navigator.language]
          : []
      : [])

  for (const raw of candidates) {
    if (!raw) continue
    const primary = raw.trim().toLowerCase().split(/[-_]/)[0]
    if (isUiLocale(primary)) return primary
  }
  return 'en'
}

export function resolveEffectiveLocale(
  preference: LanguagePreference,
  navigatorLanguages?: readonly string[],
): UiLocale {
  return preference === 'system' ? resolveSystemLocale(navigatorLanguages) : preference
}

export function syncDocumentLang(locale: UiLocale): void {
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = locale
  }
}

export interface LocaleStoreState {
  language: LanguagePreference
  resolvedLocale: UiLocale
  catalogRevision: number
  setLanguage: (pref: LanguagePreference) => Promise<void>
  refreshSystemLocale: () => Promise<void>
  resetLanguage: () => Promise<void>
}

export const useLocaleStore = create<LocaleStoreState>()(
  persist(
    (set, get) => ({
      language: 'system',
      resolvedLocale: resolveSystemLocale(),
      catalogRevision: 0,

      setLanguage: async (pref) => {
        const nextPref: LanguagePreference = isLanguagePreference(pref) ? pref : 'system'
        const resolved = resolveEffectiveLocale(nextPref)
        if (resolved !== 'en' && !getCatalogSync(resolved)) {
          try {
            await loadCatalog(resolved)
          } catch {
            // Fall back cleanly to English if a locale chunk fails to fetch
          }
        }
        syncDocumentLang(resolved)
        set((s) => ({
          language: nextPref,
          resolvedLocale: resolved,
          catalogRevision: s.catalogRevision + 1,
        }))
      },

      refreshSystemLocale: async () => {
        if (get().language !== 'system') return
        const resolved = resolveSystemLocale()
        if (resolved !== 'en' && !getCatalogSync(resolved)) {
          try {
            await loadCatalog(resolved)
          } catch {
            // Fallback to English
          }
        }
        syncDocumentLang(resolved)
        set((s) => ({
          resolvedLocale: resolved,
          catalogRevision: s.catalogRevision + 1,
        }))
      },

      resetLanguage: async () => {
        await get().setLanguage('system')
      },
    }),
    {
      name: LANGUAGE_STORAGE_KEY,
      storage: createJSONStorage(getSafeStorage),
      partialize: (state) => ({ language: state.language }),
      onRehydrateStorage: () => (state) => {
        if (!state) return
        const validPref: LanguagePreference = isLanguagePreference(state.language)
          ? state.language
          : 'system'
        state.language = validPref
        const resolved = resolveEffectiveLocale(validPref)
        state.resolvedLocale = resolved
        syncDocumentLang(resolved)
        if (resolved !== 'en' && !getCatalogSync(resolved)) {
          void loadCatalog(resolved).then(() => {
            useLocaleStore.setState((s) => ({ catalogRevision: s.catalogRevision + 1 }))
          })
        }
      },
    },
  ),
)

let initialized = false

/** Call once in src/main.tsx to sync <html lang>, warm active locale chunk, and track OS language changes. */
export function initI18n(): void {
  const { language } = useLocaleStore.getState()
  const resolved = resolveEffectiveLocale(language)
  syncDocumentLang(resolved)
  if (resolved !== useLocaleStore.getState().resolvedLocale) {
    useLocaleStore.setState({ resolvedLocale: resolved })
  }
  if (resolved !== 'en' && !getCatalogSync(resolved)) {
    void loadCatalog(resolved).then(() => {
      useLocaleStore.setState((s) => ({ catalogRevision: s.catalogRevision + 1 }))
    })
  }

  if (!initialized && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    initialized = true
    window.addEventListener('languagechange', () => {
      void useLocaleStore.getState().refreshSystemLocale()
    })
  }
}

export function getActiveLocale(): UiLocale {
  return useLocaleStore.getState().resolvedLocale
}

/**
 * Returns undefined when user selected "System Default" so Intl formatters preserve
 * exact browser/OS regional formatting (e.g. de-DE, en-GB); returns the chosen UI
 * locale tag when an explicit language is selected.
 */
export function getIntlLocale(): string | undefined {
  const { language, resolvedLocale } = useLocaleStore.getState()
  return language === 'system' ? undefined : resolvedLocale
}
