export const THEME_STORAGE_KEY = 'firewisp.web.theme.v1'

export type ThemeId = 'ember'
export type ThemeMode = 'dark' | 'light' | 'system'
export type ResolvedThemeMode = 'dark' | 'light'
export type AccentId =
  | 'ember'
  | 'red'
  | 'bitcoin'
  | 'amber'
  | 'yellow'
  | 'lime'
  | 'green'
  | 'emerald'
  | 'teal'
  | 'cyan'
  | 'sky'
  | 'royal'
  | 'indigo'
  | 'violet'
  | 'purple'
  | 'fuchsia'
  | 'magenta'
  | 'rose'
export type FontScale = 'compact' | 'default' | 'large' | 'largest'
export type AvatarStyle = 'circle' | 'square'
export type LayoutMode = 'two-column' | 'single-column'
export type FeedDensity = 'full' | 'detailed' | 'compact'
/** Legacy storage keys: 'white' = Warm Stone default (#f1eee8), 'warm' = Reading Paper (#e5dfd2), 'crisp' = Crisp White (#f4f4f5). */
export type LightSurface = 'white' | 'warm' | 'crisp'

export interface ThemePreference {
  theme: ThemeId
  mode: ThemeMode
  accent: AccentId
  oledBlack?: boolean
  lightSurface?: LightSurface
  fontScale?: FontScale
  avatarStyle?: AvatarStyle
  layoutMode?: LayoutMode
  feedDensity?: FeedDensity
}

export interface ThemeDefinition {
  id: ThemeId
  label: string
  description: string
  modes: readonly ThemeMode[]
  defaultMode: ThemeMode
  themeColor: { dark: string; light: string }
  swatches: {
    dark?: readonly [string, string, string, string]
    light?: readonly [string, string, string, string]
  }
}

export interface AccentDefinition {
  id: AccentId
  label: string
  swatchDark: string
  swatchLight: string
}

export const DEFAULT_THEME_PREF: ThemePreference = {
  theme: 'ember',
  mode: 'dark',
  accent: 'ember',
}

export const THEME_DEFINITIONS: readonly ThemeDefinition[] = [
  {
    id: 'ember',
    label: 'Ember',
    description: 'Deep Obsidian & Warm Stone with optional OLED Black, Reading Paper, and Crisp White surfaces.',
    modes: ['dark', 'light', 'system'],
    defaultMode: 'dark',
    themeColor: { dark: '#141311', light: '#f1eee8' },
    swatches: {
      dark: ['#141311', '#1b1a17', '#e8590c', '#f4f2ed'],
      light: ['#f1eee8', '#fbfaf7', '#d0440c', '#22201d'],
    },
  },
] as const

export const ACCENT_DEFINITIONS: readonly AccentDefinition[] = [
  { id: 'ember', label: 'Ember', swatchDark: '#e8590c', swatchLight: '#e65100' },
  { id: 'red', label: 'Red', swatchDark: '#eb6264', swatchLight: '#b7393f' },
  { id: 'bitcoin', label: 'Bitcoin', swatchDark: '#d47d0f', swatchLight: '#9b5a09' },
  { id: 'amber', label: 'Amber', swatchDark: '#ba8d19', swatchLight: '#886610' },
  { id: 'yellow', label: 'Yellow', swatchDark: '#b2921c', swatchLight: '#816912' },
  { id: 'lime', label: 'Lime', swatchDark: '#75a81c', swatchLight: '#547a12' },
  { id: 'green', label: 'Green', swatchDark: '#0eb25b', swatchLight: '#098141' },
  { id: 'emerald', label: 'Emerald', swatchDark: '#1caf7d', swatchLight: '#137f5a' },
  { id: 'teal', label: 'Teal', swatchDark: '#4ea69f', swatchLight: '#247b75' },
  { id: 'cyan', label: 'Cyan', swatchDark: '#14a7bd', swatchLight: '#0d798a' },
  { id: 'sky', label: 'Sky', swatchDark: '#17a2d9', swatchLight: '#0f759e' },
  { id: 'royal', label: 'Blue', swatchDark: '#6695e2', swatchLight: '#416bb1' },
  { id: 'indigo', label: 'Indigo', swatchDark: '#7e88f6', swatchLight: '#585fc2' },
  { id: 'violet', label: 'Violet', swatchDark: '#9b7eee', swatchLight: '#7255bb' },
  { id: 'purple', label: 'Purple', swatchDark: '#9b83de', swatchLight: '#725aad' },
  { id: 'fuchsia', label: 'Fuchsia', swatchDark: '#c966d9', swatchLight: '#9a3da8' },
  { id: 'magenta', label: 'Pink', swatchDark: '#d47093', swatchLight: '#a3496a' },
  { id: 'rose', label: 'Rose', swatchDark: '#eb6076', swatchLight: '#b6364f' },
] as const

const THEME_MAP = new Map<ThemeId, ThemeDefinition>(THEME_DEFINITIONS.map((t) => [t.id, t]))
const VALID_ACCENTS = new Set<AccentId>(ACCENT_DEFINITIONS.map((a) => a.id))

let memoryFallbackPref: ThemePreference = { ...DEFAULT_THEME_PREF }

export function getSystemPolarity(): ResolvedThemeMode {
  try {
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
    }
  } catch {
    // Ignore matchMedia errors in constrained environments.
  }
  return 'dark'
}

export function resolveEffectiveMode(
  pref: Pick<ThemePreference, 'theme' | 'mode'>,
): ResolvedThemeMode {
  const def = THEME_MAP.get(pref.theme) ?? THEME_MAP.get('ember')!
  const fallback: ResolvedThemeMode = def.defaultMode === 'light' ? 'light' : 'dark'
  if (pref.mode === 'system') {
    return (def.modes as readonly string[]).includes('system') ? getSystemPolarity() : fallback
  }
  if (pref.mode === 'light' || pref.mode === 'dark') {
    return (def.modes as readonly string[]).includes(pref.mode) ? pref.mode : fallback
  }
  return fallback
}

/**
 * Normalizes a persisted string, plain legacy theme ID (`'ink'`), or partial object into a
 * valid `ThemePreference`, clamping mode to modes supported by the selected theme.
 */
export function normalizeThemePreference(raw: unknown): ThemePreference {
  let obj: Record<string, unknown> | null = null

  if (typeof raw === 'string') {
    const trimmed = raw.trim()
    if (!trimmed) return { ...DEFAULT_THEME_PREF }
    if (trimmed === 'ink') {
      return { theme: 'ember', mode: 'light', accent: 'ember', lightSurface: 'warm' }
    }
    if (trimmed === 'ember' || trimmed === 'cyberpunk' || trimmed === 'retro' || trimmed === 'telemetry') {
      return { theme: 'ember', mode: 'dark', accent: 'ember' }
    }
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>
      } else if (parsed === 'ink') {
        return { theme: 'ember', mode: 'light', accent: 'ember', lightSurface: 'warm' }
      } else if (
        parsed === 'ember' ||
        parsed === 'cyberpunk' ||
        parsed === 'retro' ||
        parsed === 'telemetry'
      ) {
        return { theme: 'ember', mode: 'dark', accent: 'ember' }
      }
    } catch {
      return { ...DEFAULT_THEME_PREF }
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>
  }

  if (!obj) return { ...DEFAULT_THEME_PREF }

  const rawTheme = typeof obj.theme === 'string' ? obj.theme.trim() : ''
  const isLegacyInk = rawTheme === 'ink'
  const def = THEME_MAP.get('ember')!
  const rawMode =
    obj.mode === 'light'
      ? 'light'
      : obj.mode === 'dark'
        ? 'dark'
        : obj.mode === 'system'
          ? 'system'
          : isLegacyInk
            ? 'light'
            : def.defaultMode
  const mode: ThemeMode = isLegacyInk ? 'light' : rawMode
  const rawAccent = typeof obj.accent === 'string' ? obj.accent.trim() : ''
  const accent: AccentId = VALID_ACCENTS.has(rawAccent as AccentId)
    ? (rawAccent as AccentId)
    : 'ember'
  const oledBlack = obj.oledBlack === true && !isLegacyInk
  const lightSurface: LightSurface | undefined =
    obj.lightSurface === 'warm' || isLegacyInk
      ? 'warm'
      : obj.lightSurface === 'crisp'
        ? 'crisp'
        : undefined
  const rawScale = typeof obj.fontScale === 'string' ? obj.fontScale.trim() : ''
  const fontScale: FontScale | undefined =
    rawScale === 'compact' || rawScale === 'large' || rawScale === 'largest'
      ? rawScale
      : undefined
  const avatarStyle: AvatarStyle | undefined =
    obj.avatarStyle === 'square' ? 'square' : undefined
  const layoutMode: LayoutMode | undefined =
    obj.layoutMode === 'single-column' ? 'single-column' : undefined
  const feedDensity: FeedDensity | undefined =
    obj.feedDensity === 'detailed' || obj.feedDensity === 'compact'
      ? obj.feedDensity
      : undefined

  return {
    theme: def.id,
    mode,
    accent,
    ...(oledBlack ? { oledBlack: true } : {}),
    ...(lightSurface ? { lightSurface } : {}),
    ...(fontScale ? { fontScale } : {}),
    ...(avatarStyle ? { avatarStyle } : {}),
    ...(layoutMode ? { layoutMode } : {}),
    ...(feedDensity ? { feedDensity } : {}),
  }
}

export function resolveThemeColor(pref: ThemePreference): string {
  const normalized = normalizeThemePreference(pref)
  const def = THEME_MAP.get(normalized.theme) ?? THEME_MAP.get('ember')!
  const effectiveMode = resolveEffectiveMode(normalized)
  if (effectiveMode === 'dark' && normalized.oledBlack) {
    return '#000000'
  }
  if (effectiveMode === 'light' && normalized.lightSurface === 'warm') {
    return '#e5dfd2'
  }
  if (effectiveMode === 'light' && normalized.lightSurface === 'crisp') {
    return '#ffffff'
  }
  return effectiveMode === 'light' ? def.themeColor.light : def.themeColor.dark
}

export function getThemeDefinition(id: ThemeId): ThemeDefinition {
  return THEME_MAP.get(id) ?? THEME_MAP.get('ember')!
}

export function readStoredThemePreference(): ThemePreference {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(THEME_STORAGE_KEY)
      if (raw !== null) {
        const normalized = normalizeThemePreference(raw)
        memoryFallbackPref = normalized
        return normalized
      }
    }
  } catch {
    // Fall back to memory copy when localStorage is unavailable or throws.
  }
  return { ...memoryFallbackPref }
}

export function writeStoredThemePreference(pref: ThemePreference): ThemePreference {
  const normalized = normalizeThemePreference(pref)
  memoryFallbackPref = normalized
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(THEME_STORAGE_KEY, JSON.stringify(normalized))
    }
  } catch {
    // Keep memoryFallbackPref if storage quota/privacy blocks writes.
  }
  return normalized
}

export function applyThemeToDocument(
  pref: ThemePreference,
  doc: Pick<Document, 'documentElement' | 'querySelector'> | undefined = typeof document !==
  'undefined'
    ? document
    : undefined,
): ThemePreference {
  const normalized = normalizeThemePreference(pref)
  if (!doc) return normalized

  const effectiveMode = resolveEffectiveMode(normalized)
  const root = doc.documentElement
  if (root) {
    root.dataset.fwTheme = normalized.theme
    if (normalized.accent !== 'ember') {
      root.dataset.accent = normalized.accent
    } else {
      root.removeAttribute('data-accent')
    }
    if (effectiveMode === 'dark' && normalized.oledBlack) {
      root.dataset.fwOled = 'true'
    } else {
      root.removeAttribute('data-fw-oled')
    }
    if (
      effectiveMode === 'light' &&
      (normalized.lightSurface === 'warm' || normalized.lightSurface === 'crisp')
    ) {
      root.dataset.fwLightSurface = normalized.lightSurface
    } else {
      root.removeAttribute('data-fw-light-surface')
    }
    if (
      normalized.fontScale === 'compact' ||
      normalized.fontScale === 'large' ||
      normalized.fontScale === 'largest'
    ) {
      root.dataset.fwFontScale = normalized.fontScale
    } else {
      root.removeAttribute('data-fw-font-scale')
    }
    if (normalized.avatarStyle === 'square') {
      root.dataset.fwAvatar = 'square'
    } else {
      root.removeAttribute('data-fw-avatar')
    }
    if (normalized.feedDensity === 'detailed' || normalized.feedDensity === 'compact') {
      root.dataset.fwFeedDensity = normalized.feedDensity
    } else {
      root.removeAttribute('data-fw-feed-density')
    }
    root.classList.remove('dark', 'light')
    root.classList.add(effectiveMode)
    if (root.style) {
      root.style.colorScheme = effectiveMode
    }
  }

  const meta = doc.querySelector('meta[name="theme-color"]')
  if (meta) {
    meta.setAttribute('content', resolveThemeColor(normalized))
  }

  return normalized
}

export function subscribeThemeStorageSync(onChange: (pref: ThemePreference) => void): () => void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {}
  }
  const handler = (e: StorageEvent) => {
    if (e.key !== THEME_STORAGE_KEY && e.key !== null) return
    const next = applyThemeToDocument(normalizeThemePreference(e.newValue))
    memoryFallbackPref = next
    onChange(next)
  }
  window.addEventListener('storage', handler)
  return () => window.removeEventListener('storage', handler)
}

export function subscribeSystemThemeChange(getPref: () => ThemePreference): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return () => {}
  }
  const mq = window.matchMedia('(prefers-color-scheme: dark)')
  const onChange = () => {
    const pref = getPref()
    if (pref.mode === 'system') {
      applyThemeToDocument(pref)
    }
  }
  if (typeof mq.addEventListener === 'function') {
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }
  return () => {}
}
