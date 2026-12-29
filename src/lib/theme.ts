export const THEME_STORAGE_KEY = 'firewisp.web.theme.v1'

export type ThemeId = 'ember' | 'ink' | 'cyberpunk' | 'retro' | 'telemetry'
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
    description: 'Deep Obsidian & Warm Stone with optional OLED Black and Reading Paper surfaces.',
    modes: ['dark', 'light', 'system'],
    defaultMode: 'dark',
    themeColor: { dark: '#0d0e12', light: '#edebe6' },
    swatches: {
      dark: ['#0d0e12', '#13151c', '#e8590c', '#f3f4f6'],
      light: ['#edebe6', '#faf9f6', '#c84b0f', '#22201d'],
    },
  },
  {
    id: 'ink',
    label: 'Japanese Ink',
    description: 'Warm washi paper, sumi ink typography, and vermilion stamp accents.',
    modes: ['light'],
    defaultMode: 'light',
    themeColor: { dark: '#f6eddc', light: '#f6eddc' },
    swatches: {
      light: ['#f6eddc', '#fff9ed', '#a12b17', '#231f1b'],
    },
  },
  {
    id: 'cyberpunk',
    label: 'Cyberpunk',
    description: 'Deep marine night surfaces lit with amber telemetry and neon cyan focus.',
    modes: ['dark'],
    defaultMode: 'dark',
    themeColor: { dark: '#080e15', light: '#080e15' },
    swatches: {
      dark: ['#080e15', '#101d28', '#ffb13c', '#effaff'],
    },
  },
  {
    id: 'retro',
    label: 'Retro Gaming',
    description: 'Synth indigo arcade cabinets paired with crisp phosphor mint.',
    modes: ['dark'],
    defaultMode: 'dark',
    themeColor: { dark: '#100e29', light: '#100e29' },
    swatches: {
      dark: ['#100e29', '#1d183b', '#4feacf', '#fff7df'],
    },
  },
  {
    id: 'telemetry',
    label: 'Bitcoin Telemetry',
    description: 'Neutral matte graphite instrumentation with Bitcoin orange highlights.',
    modes: ['dark'],
    defaultMode: 'dark',
    themeColor: { dark: '#141414', light: '#141414' },
    swatches: {
      dark: ['#141414', '#1d1d1d', '#f7931a', '#e4e4e4'],
    },
  },
] as const

export const ACCENT_DEFINITIONS: readonly AccentDefinition[] = [
  { id: 'ember', label: 'Ember', swatchDark: '#e8590c', swatchLight: '#e65100' },
  { id: 'red', label: 'Red', swatchDark: '#f87171', swatchLight: '#dc2626' },
  { id: 'bitcoin', label: 'Orange', swatchDark: '#f7931a', swatchLight: '#b66605' },
  { id: 'amber', label: 'Amber', swatchDark: '#fbbf24', swatchLight: '#b45309' },
  { id: 'yellow', label: 'Yellow', swatchDark: '#facc15', swatchLight: '#a16207' },
  { id: 'lime', label: 'Lime', swatchDark: '#a3e635', swatchLight: '#4d7c0f' },
  { id: 'green', label: 'Green', swatchDark: '#4ade80', swatchLight: '#15803d' },
  { id: 'emerald', label: 'Emerald', swatchDark: '#34d399', swatchLight: '#047857' },
  { id: 'teal', label: 'Teal', swatchDark: '#80cbc4', swatchLight: '#00796b' },
  { id: 'cyan', label: 'Cyan', swatchDark: '#22d3ee', swatchLight: '#0e7490' },
  { id: 'sky', label: 'Sky', swatchDark: '#38bdf8', swatchLight: '#0369a1' },
  { id: 'royal', label: 'Blue', swatchDark: '#82b1ff', swatchLight: '#4169e1' },
  { id: 'indigo', label: 'Indigo', swatchDark: '#818cf8', swatchLight: '#4338ca' },
  { id: 'violet', label: 'Violet', swatchDark: '#a78bfa', swatchLight: '#6d28d9' },
  { id: 'purple', label: 'Purple', swatchDark: '#9a82db', swatchLight: '#6200ee' },
  { id: 'fuchsia', label: 'Fuchsia', swatchDark: '#e879f9', swatchLight: '#a21caf' },
  { id: 'magenta', label: 'Pink', swatchDark: '#f48fb1', swatchLight: '#ad1457' },
  { id: 'rose', label: 'Rose', swatchDark: '#fb7185', swatchLight: '#be123c' },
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
    if (THEME_MAP.has(trimmed as ThemeId)) {
      const def = THEME_MAP.get(trimmed as ThemeId)!
      return {
        theme: def.id,
        mode: def.defaultMode,
        accent: 'ember',
      }
    }
    try {
      const parsed: unknown = JSON.parse(trimmed)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        obj = parsed as Record<string, unknown>
      } else if (typeof parsed === 'string' && THEME_MAP.has(parsed as ThemeId)) {
        const def = THEME_MAP.get(parsed as ThemeId)!
        return {
          theme: def.id,
          mode: def.defaultMode,
          accent: 'ember',
        }
      }
    } catch {
      return { ...DEFAULT_THEME_PREF }
    }
  } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    obj = raw as Record<string, unknown>
  }

  if (!obj) return { ...DEFAULT_THEME_PREF }

  const rawTheme = typeof obj.theme === 'string' ? obj.theme.trim() : ''
  const def = THEME_MAP.get(rawTheme as ThemeId) ?? THEME_MAP.get('ember')!
  const rawMode =
    obj.mode === 'light'
      ? 'light'
      : obj.mode === 'dark'
        ? 'dark'
        : obj.mode === 'system'
          ? 'system'
          : def.defaultMode
  const mode: ThemeMode = (def.modes as readonly string[]).includes(rawMode)
    ? rawMode
    : def.defaultMode
  const rawAccent = typeof obj.accent === 'string' ? obj.accent.trim() : ''
  const accent: AccentId = VALID_ACCENTS.has(rawAccent as AccentId)
    ? (rawAccent as AccentId)
    : 'ember'
  const oledBlack = obj.oledBlack === true && def.id !== 'ink'
  const lightSurface: LightSurface | undefined =
    obj.lightSurface === 'warm'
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
    return '#f4f4f5'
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
