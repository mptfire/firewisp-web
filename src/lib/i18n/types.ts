export const UI_LOCALES = [
  'en',
  'de',
  'es',
  'fr',
  'it',
  'ja',
  'ko',
  'nl',
  'pt',
  'ru',
  'zh',
] as const

export type UiLocale = (typeof UI_LOCALES)[number]
export type LanguagePreference = 'system' | UiLocale

export interface SupportedLanguageOption {
  readonly code: LanguagePreference
  readonly nativeName: string
}

export const SUPPORTED_UI_LANGUAGES: readonly SupportedLanguageOption[] = [
  { code: 'system', nativeName: 'System Default' },
  { code: 'en', nativeName: 'English' },
  { code: 'de', nativeName: 'Deutsch' },
  { code: 'es', nativeName: 'Español' },
  { code: 'fr', nativeName: 'Français' },
  { code: 'it', nativeName: 'Italiano' },
  { code: 'ja', nativeName: '日本語' },
  { code: 'ko', nativeName: '한국어' },
  { code: 'nl', nativeName: 'Nederlands' },
  { code: 'pt', nativeName: 'Português' },
  { code: 'ru', nativeName: 'Русский' },
  { code: 'zh', nativeName: '中文' },
]

export type TranslationCatalog = Record<string, string>
export type TranslationVars =
  | Record<string, string | number>
  | ReadonlyArray<string | number>

export function isUiLocale(code: string): code is UiLocale {
  return (UI_LOCALES as readonly string[]).includes(code)
}

export function isLanguagePreference(code: string): code is LanguagePreference {
  return code === 'system' || isUiLocale(code)
}
