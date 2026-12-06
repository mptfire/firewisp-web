// Pre-paint theme boot (CSP script-src 'self' compliant, no inline script required).
(() => {
  const KEY = 'firewisp.web.theme.v1'
  const THEMES = {
    ember: { modes: ['dark', 'light'], def: 'dark', dark: '#0e0e11', light: '#faf7f2' },
    ink: { modes: ['light'], def: 'light', dark: '#f6eddc', light: '#f6eddc' },
    cyberpunk: { modes: ['dark'], def: 'dark', dark: '#080e15', light: '#080e15' },
    retro: { modes: ['dark'], def: 'dark', dark: '#100e29', light: '#100e29' },
    telemetry: { modes: ['dark'], def: 'dark', dark: '#141414', light: '#141414' },
  }
  const ACCENTS = { ember: 1, bitcoin: 1, royal: 1, amethyst: 1, teal: 1, magenta: 1 }

  function resolve(raw) {
    const fallback = { theme: 'ember', mode: 'dark', accent: 'ember' }
    if (!raw || typeof raw !== 'string') return fallback
    const trimmed = raw.trim()
    if (!trimmed) return fallback
    if (Object.prototype.hasOwnProperty.call(THEMES, trimmed)) {
      const cfg = THEMES[trimmed]
      return { theme: trimmed, mode: cfg.def, accent: 'ember' }
    }
    try {
      const parsed = JSON.parse(trimmed)
      if (typeof parsed === 'string' && Object.prototype.hasOwnProperty.call(THEMES, parsed)) {
        return { theme: parsed, mode: THEMES[parsed].def, accent: 'ember' }
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
      const themeId =
        typeof parsed.theme === 'string' && Object.prototype.hasOwnProperty.call(THEMES, parsed.theme)
          ? parsed.theme
          : 'ember'
      const cfg = THEMES[themeId]
      const rawMode = parsed.mode === 'light' ? 'light' : parsed.mode === 'dark' ? 'dark' : cfg.def
      const mode = cfg.modes.indexOf(rawMode) !== -1 ? rawMode : cfg.def
      const accent =
        typeof parsed.accent === 'string' && Object.prototype.hasOwnProperty.call(ACCENTS, parsed.accent)
          ? parsed.accent
          : 'ember'
      return { theme: themeId, mode, accent }
    } catch {
      return fallback
    }
  }

  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(KEY) : null
    const pref = resolve(raw)
    const root = document.documentElement
    if (root) {
      root.dataset.fwTheme = pref.theme
      if (pref.accent !== 'ember') {
        root.dataset.accent = pref.accent
      } else {
        root.removeAttribute('data-accent')
      }
      root.classList.remove('dark', 'light')
      root.classList.add(pref.mode)
      if (root.style) root.style.colorScheme = pref.mode
    }
    const meta = document.querySelector('meta[name="theme-color"]')
    if (meta) {
      const cfg = THEMES[pref.theme] || THEMES.ember
      meta.setAttribute('content', pref.mode === 'light' ? cfg.light : cfg.dark)
    }
  } catch {
    // Ignore storage/DOM access errors during pre-paint boot.
  }
})()
