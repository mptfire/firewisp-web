// Pre-paint theme boot (CSP script-src 'self' compliant, no inline script required).
(() => {
  const KEY = 'firewisp.web.theme.v1'
  const THEMES = {
    ember: { modes: ['dark', 'light', 'system'], def: 'dark', dark: '#0d0e12', light: '#edebe6' },
  }
  const ACCENTS = {
    ember: 1,
    red: 1,
    bitcoin: 1,
    amber: 1,
    yellow: 1,
    lime: 1,
    green: 1,
    emerald: 1,
    teal: 1,
    cyan: 1,
    sky: 1,
    royal: 1,
    indigo: 1,
    violet: 1,
    purple: 1,
    fuchsia: 1,
    magenta: 1,
    rose: 1,
  }

  function getSystemPolarity() {
    try {
      if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
        return window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'
      }
    } catch {
      // Ignore matchMedia failures.
    }
    return 'dark'
  }

  function resolve(raw) {
    const fallback = { theme: 'ember', mode: 'dark', accent: 'ember', oledBlack: false, fontScale: 'default' }
    if (!raw || typeof raw !== 'string') return fallback
    const trimmed = raw.trim()
    if (!trimmed) return fallback
    if (trimmed === 'ink') {
      return { theme: 'ember', mode: 'light', accent: 'ember', oledBlack: false, lightSurface: 'warm', fontScale: 'default' }
    }
    if (trimmed === 'ember' || trimmed === 'cyberpunk' || trimmed === 'retro' || trimmed === 'telemetry') {
      return { theme: 'ember', mode: 'dark', accent: 'ember', oledBlack: false, lightSurface: 'white', fontScale: 'default' }
    }
    try {
      const parsed = JSON.parse(trimmed)
      if (parsed === 'ink') {
        return { theme: 'ember', mode: 'light', accent: 'ember', oledBlack: false, lightSurface: 'warm', fontScale: 'default' }
      }
      if (typeof parsed === 'string') {
        return fallback
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
      const isLegacyInk = parsed.theme === 'ink'
      const themeId = 'ember'
      const rawMode =
        parsed.mode === 'light'
          ? 'light'
          : parsed.mode === 'dark'
            ? 'dark'
            : parsed.mode === 'system'
              ? 'system'
              : isLegacyInk
                ? 'light'
                : 'dark'
      const mode = isLegacyInk ? 'light' : rawMode
      const accent =
        typeof parsed.accent === 'string' && Object.prototype.hasOwnProperty.call(ACCENTS, parsed.accent)
          ? parsed.accent
          : 'ember'
      const oledBlack = parsed.oledBlack === true && !isLegacyInk
      const lightSurface =
        parsed.lightSurface === 'warm' || isLegacyInk
          ? 'warm'
          : parsed.lightSurface === 'crisp'
            ? 'crisp'
            : 'white'
      const fontScale =
        parsed.fontScale === 'compact' || parsed.fontScale === 'large' || parsed.fontScale === 'largest'
          ? parsed.fontScale
          : 'default'
      const avatarStyle = parsed.avatarStyle === 'square' ? 'square' : 'circle'
      const feedDensity =
        parsed.feedDensity === 'detailed' || parsed.feedDensity === 'compact'
          ? parsed.feedDensity
          : 'full'
      return { theme: themeId, mode, accent, oledBlack, lightSurface, fontScale, avatarStyle, feedDensity }
    } catch {
      return fallback
    }
  }

  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null
    const pref = resolve(raw)
    const effectiveMode = pref.mode === 'system' ? getSystemPolarity() : pref.mode
    const root = document.documentElement
    if (root) {
      root.dataset.fwTheme = pref.theme
      if (pref.accent !== 'ember') {
        root.dataset.accent = pref.accent
      } else {
        root.removeAttribute('data-accent')
      }
      if (effectiveMode === 'dark' && pref.oledBlack) {
        root.dataset.fwOled = 'true'
      } else {
        root.removeAttribute('data-fw-oled')
      }
      if (effectiveMode === 'light' && (pref.lightSurface === 'warm' || pref.lightSurface === 'crisp')) {
        root.dataset.fwLightSurface = pref.lightSurface
      } else {
        root.removeAttribute('data-fw-light-surface')
      }
      if (pref.fontScale === 'compact' || pref.fontScale === 'large' || pref.fontScale === 'largest') {
        root.dataset.fwFontScale = pref.fontScale
      } else {
        root.removeAttribute('data-fw-font-scale')
      }
      if (pref.avatarStyle === 'square') {
        root.dataset.fwAvatar = 'square'
      } else {
        root.removeAttribute('data-fw-avatar')
      }
      if (pref.feedDensity === 'detailed' || pref.feedDensity === 'compact') {
        root.dataset.fwFeedDensity = pref.feedDensity
      } else {
        root.removeAttribute('data-fw-feed-density')
      }
      root.classList.remove('dark', 'light')
      root.classList.add(effectiveMode)
      if (root.style) root.style.colorScheme = effectiveMode
    }
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      const cfg = THEMES[pref.theme] || THEMES.ember
      const color =
        effectiveMode === 'dark' && pref.oledBlack
          ? '#000000'
          : effectiveMode === 'light' && pref.lightSurface === 'warm'
            ? '#e5dfd2'
            : effectiveMode === 'light' && pref.lightSurface === 'crisp'
              ? '#f4f4f5'
              : effectiveMode === 'light'
              ? cfg.light
              : cfg.dark
      meta.setAttribute('content', color)
    }
  } catch {
    // Ignore storage/DOM access errors during pre-paint boot.
  }
})()
