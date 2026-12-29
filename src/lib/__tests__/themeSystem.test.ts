import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  ACCENT_DEFINITIONS,
  applyThemeToDocument,
  DEFAULT_THEME_PREF,
  normalizeThemePreference,
  readStoredThemePreference,
  resolveThemeColor,
  THEME_DEFINITIONS,
  THEME_STORAGE_KEY,
  writeStoredThemePreference,
} from '../theme'
import { useSettingsStore } from '../store/useSettingsStore'

const ROOT_DIR = resolve(__dirname, '..', '..', '..')
const TOKENS_CSS = readFileSync(resolve(ROOT_DIR, 'src/styles/tokens.css'), 'utf8')
const THEMES_CHROME_CSS = readFileSync(resolve(ROOT_DIR, 'src/styles/themes-chrome.css'), 'utf8')
const COMPONENTS_CSS = readFileSync(resolve(ROOT_DIR, 'src/styles/components.css'), 'utf8')
const MOTION_CSS = readFileSync(resolve(ROOT_DIR, 'src/styles/motion.css'), 'utf8')
const INDEX_CSS = readFileSync(resolve(ROOT_DIR, 'src/index.css'), 'utf8')

function createMemoryStorage(): Storage {
  const map = new Map<string, string>()
  return {
    get length() {
      return map.size
    },
    clear: () => map.clear(),
    getItem: (k: string) => map.get(k) ?? null,
    key: (i: number) => [...map.keys()][i] ?? null,
    removeItem: (k: string) => {
      map.delete(k)
    },
    setItem: (k: string, v: string) => {
      map.set(k, v)
    },
  }
}

function relativeLuminance(hex: string): number {
  const clean = hex.trim().replace(/^#/, '')
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean.slice(0, 6)
  const r = parseInt(full.slice(0, 2), 16) / 255
  const g = parseInt(full.slice(2, 4), 16) / 255
  const b = parseInt(full.slice(4, 6), 16) / 255
  const lin = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  return 0.05 + 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
}

function contrastRatio(hexA: string, hexB: string): number {
  const la = relativeLuminance(hexA)
  const lb = relativeLuminance(hexB)
  return Math.max(la, lb) / Math.min(la, lb)
}

function parseCssBlocks(css: string): Array<{ selector: string; vars: Record<string, string> }> {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const blocks: Array<{ selector: string; vars: Record<string, string> }> = []
  const re = /([^{}]+)\{([^{}]*)\}/g
  let match: RegExpExecArray | null
  while ((match = re.exec(stripped)) !== null) {
    const selector = match[1].replace(/\s+/g, ' ').trim()
    const body = match[2]
    const vars: Record<string, string> = {}
    for (const line of body.split(';')) {
      const idx = line.indexOf(':')
      if (idx <= 0) continue
      const key = line.slice(0, idx).trim()
      const val = line.slice(idx + 1).trim()
      if (key.startsWith('--')) vars[key] = val
    }
    blocks.push({ selector, vars })
  }
  return blocks
}

function resolveColorVar(
  name: string,
  vars: Record<string, string>,
  depth = 0,
): string | null {
  if (depth > 8) return null
  const val = vars[name]
  if (!val) return null
  if (/^#[0-9a-fA-F]{3,6}$/.test(val)) return val
  const varMatch = /^var\((--[a-zA-Z0-9-]+)\)$/.exec(val)
  if (varMatch) return resolveColorVar(varMatch[1], vars, depth + 1)
  return null
}

describe('Step 7 Stage A: Canonical Theme System, Pre-Paint Boot & WCAG Contrast', () => {
  const origLs = (globalThis as { localStorage?: Storage }).localStorage

  beforeEach(() => {
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: createMemoryStorage(),
    })
  })

  afterEach(() => {
    useSettingsStore.getState().resetAppearance()
    if (origLs === undefined) {
      delete (globalThis as { localStorage?: Storage }).localStorage
    } else {
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: origLs,
      })
    }
  })

  it('normalizes JSON strings, legacy theme IDs, invalid values, and mode constraints', () => {
    expect(normalizeThemePreference(null)).toEqual(DEFAULT_THEME_PREF)
    expect(normalizeThemePreference('')).toEqual(DEFAULT_THEME_PREF)
    expect(normalizeThemePreference('{invalid json')).toEqual(DEFAULT_THEME_PREF)
    expect(normalizeThemePreference('unknown-theme')).toEqual(DEFAULT_THEME_PREF)

    expect(normalizeThemePreference('ink')).toEqual({
      theme: 'ink',
      mode: 'light',
      accent: 'ember',
    })
    expect(normalizeThemePreference('retro')).toEqual({
      theme: 'retro',
      mode: 'dark',
      accent: 'ember',
    })

    // Clamps unsupported modes per palette
    expect(
      normalizeThemePreference({ theme: 'ink', mode: 'dark', accent: 'royal' }),
    ).toEqual({
      theme: 'ink',
      mode: 'light',
      accent: 'royal',
    })
    expect(
      normalizeThemePreference({ theme: 'cyberpunk', mode: 'light', accent: 'teal' }),
    ).toEqual({
      theme: 'cyberpunk',
      mode: 'dark',
      accent: 'teal',
    })
    expect(
      normalizeThemePreference(
        JSON.stringify({ theme: 'ember', mode: 'light', accent: 'purple' }),
      ),
    ).toEqual({
      theme: 'ember',
      mode: 'light',
      accent: 'purple',
    })

    // Unknown accent resets to 'ember'
    expect(
      normalizeThemePreference({ theme: 'telemetry', mode: 'dark', accent: 'neon-pink' }),
    ).toEqual({
      theme: 'telemetry',
      mode: 'dark',
      accent: 'ember',
    })
  })

  it('reads/writes localStorage and falls back cleanly in memory when storage throws', () => {
    const saved = writeStoredThemePreference({
      theme: 'ember',
      mode: 'light',
      accent: 'magenta',
    })
    expect(saved).toEqual({ theme: 'ember', mode: 'light', accent: 'magenta' })
    expect(JSON.parse(localStorage.getItem(THEME_STORAGE_KEY)!)).toEqual(saved)
    expect(readStoredThemePreference()).toEqual(saved)

    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      value: {
        getItem: () => {
          throw new Error('SecurityError')
        },
        setItem: () => {
          throw new Error('QuotaExceededError')
        },
      },
    })

    expect(() =>
      writeStoredThemePreference({ theme: 'retro', mode: 'dark', accent: 'teal' }),
    ).not.toThrow()
    expect(readStoredThemePreference()).toEqual({
      theme: 'retro',
      mode: 'dark',
      accent: 'teal',
    })
  })

  it('applies dataset attributes, .dark/.light classes, colorScheme, and theme-color meta tag', () => {
    const classes = new Set<string>(['dark'])
    const attrs: Record<string, string> = {}
    let metaColor = '#0e0e11'
    const fakeDoc = {
      documentElement: {
        dataset: {} as Record<string, string>,
        style: { colorScheme: 'dark' } as CSSStyleDeclaration,
        classList: {
          remove: (...tokens: string[]) => tokens.forEach((t) => classes.delete(t)),
          add: (...tokens: string[]) => tokens.forEach((t) => classes.add(t)),
        },
        removeAttribute: (name: string) => {
          if (name === 'data-accent') {
            delete fakeDoc.documentElement.dataset.accent
          }
          delete attrs[name]
        },
      } as unknown as HTMLElement,
      querySelector: (sel: string) =>
        sel === 'meta[name="theme-color"]'
          ? ({
              setAttribute: (_k: string, val: string) => {
                metaColor = val
              },
            } as unknown as Element)
          : null,
    }

    applyThemeToDocument({ theme: 'ink', mode: 'light', accent: 'royal' }, fakeDoc)
    expect(fakeDoc.documentElement.dataset.fwTheme).toBe('ink')
    expect(fakeDoc.documentElement.dataset.accent).toBe('royal')
    expect(classes.has('light')).toBe(true)
    expect(classes.has('dark')).toBe(false)
    expect(fakeDoc.documentElement.style.colorScheme).toBe('light')
    expect(metaColor).toBe(resolveThemeColor({ theme: 'ink', mode: 'light', accent: 'royal' }))

    // Accent "ember" removes data-accent attribute so theme defaults apply cleanly
    applyThemeToDocument({ theme: 'cyberpunk', mode: 'dark', accent: 'ember' }, fakeDoc)
    expect(fakeDoc.documentElement.dataset.fwTheme).toBe('cyberpunk')
    expect(fakeDoc.documentElement.dataset.accent).toBeUndefined()
    expect(classes.has('dark')).toBe(true)
    expect(classes.has('light')).toBe(false)
    expect(metaColor).toBe('#080e15')
  })

  it('keeps local appearance preferences separate from Nostr account switches', () => {
    const store = useSettingsStore.getState()
    store.setThemeId('ember')
    store.setThemeMode('light')
    store.setThemeAccent('bitcoin')

    expect(useSettingsStore.getState().themeId).toBe('ember')
    expect(useSettingsStore.getState().themeMode).toBe('light')
    expect(useSettingsStore.getState().themeAccent).toBe('bitcoin')

    // Switching Nostr accounts must never wipe or reset browser appearance preference
    store.switchSettingsAccount('a'.repeat(64))
    expect(useSettingsStore.getState().themeId).toBe('ember')
    expect(useSettingsStore.getState().themeMode).toBe('light')
    expect(useSettingsStore.getState().themeAccent).toBe('bitcoin')
  })

  it('supports Ember system mode, OLED pitch-black, and reader font scale with clean reset & DOM attribute toggling', () => {
    expect(
      normalizeThemePreference({
        theme: 'ember',
        mode: 'system',
        accent: 'purple',
        oledBlack: true,
        fontScale: 'large',
      }),
    ).toEqual({
      theme: 'ember',
      mode: 'system',
      accent: 'purple',
      oledBlack: true,
      fontScale: 'large',
    })

    // Clamps system mode & oledBlack cleanly for incompatible themes
    expect(
      normalizeThemePreference({
        theme: 'ink',
        mode: 'system',
        accent: 'royal',
        oledBlack: true,
        fontScale: 'compact',
      }),
    ).toEqual({
      theme: 'ink',
      mode: 'light',
      accent: 'royal',
      fontScale: 'compact',
    })

    expect(
      resolveThemeColor({ theme: 'cyberpunk', mode: 'dark', accent: 'ember', oledBlack: true }),
    ).toBe('#000000')
    expect(
      resolveThemeColor({ theme: 'ember', mode: 'light', accent: 'ember', oledBlack: true }),
    ).toBe('#edebe6')
    expect(
      resolveThemeColor({
        theme: 'ember',
        mode: 'light',
        accent: 'ember',
        lightSurface: 'warm',
      }),
    ).toBe('#e5dfd2')

    const classes = new Set<string>()
    const attrs: Record<string, string> = {}
    let metaColor = ''
    const fakeDoc = {
      documentElement: {
        dataset: {} as Record<string, string>,
        style: { colorScheme: '' } as CSSStyleDeclaration,
        classList: {
          remove: (...tokens: string[]) => tokens.forEach((t) => classes.delete(t)),
          add: (...tokens: string[]) => tokens.forEach((t) => classes.add(t)),
        },
        removeAttribute: (name: string) => {
          if (name === 'data-accent') delete fakeDoc.documentElement.dataset.accent
          if (name === 'data-fw-oled') delete fakeDoc.documentElement.dataset.fwOled
          if (name === 'data-fw-light-surface') delete fakeDoc.documentElement.dataset.fwLightSurface
          if (name === 'data-fw-font-scale') delete fakeDoc.documentElement.dataset.fwFontScale
          delete attrs[name]
        },
      } as unknown as HTMLElement,
      querySelector: (sel: string) =>
        sel === 'meta[name="theme-color"]'
          ? ({ setAttribute: (_k: string, val: string) => { metaColor = val } } as unknown as Element)
          : null,
    }

    applyThemeToDocument(
      { theme: 'telemetry', mode: 'dark', accent: 'bitcoin', oledBlack: true, fontScale: 'large' },
      fakeDoc,
    )
    expect(fakeDoc.documentElement.dataset.fwOled).toBe('true')
    expect(fakeDoc.documentElement.dataset.fwFontScale).toBe('large')
    expect(metaColor).toBe('#000000')

    expect(
      normalizeThemePreference({ theme: 'ember', mode: 'dark', accent: 'ember', fontScale: 'largest' }),
    ).toEqual({
      theme: 'ember',
      mode: 'dark',
      accent: 'ember',
      fontScale: 'largest',
    })
    applyThemeToDocument(
      { theme: 'ember', mode: 'dark', accent: 'ember', fontScale: 'largest' },
      fakeDoc,
    )
    expect(fakeDoc.documentElement.dataset.fwFontScale).toBe('largest')

    applyThemeToDocument(DEFAULT_THEME_PREF, fakeDoc)
    expect(fakeDoc.documentElement.dataset.fwOled).toBeUndefined()
    expect(fakeDoc.documentElement.dataset.fwLightSurface).toBeUndefined()
    expect(fakeDoc.documentElement.dataset.fwFontScale).toBeUndefined()
    expect(metaColor).toBe('#0d0e12')

    applyThemeToDocument(
      { theme: 'ember', mode: 'light', accent: 'ember', lightSurface: 'warm' },
      fakeDoc,
    )
    expect(fakeDoc.documentElement.dataset.fwLightSurface).toBe('warm')
    expect(metaColor).toBe('#e5dfd2')

    const store = useSettingsStore.getState()
    store.setThemeMode('system')
    store.setThemeOledBlack(true)
    store.setThemeLightSurface('warm')
    store.setThemeFontScale('largest')
    expect(useSettingsStore.getState().themeMode).toBe('system')
    expect(useSettingsStore.getState().themeOledBlack).toBe(true)
    expect(useSettingsStore.getState().themeLightSurface).toBe('warm')
    expect(useSettingsStore.getState().themeFontScale).toBe('largest')

    store.setThemeFontScale('large')
    expect(useSettingsStore.getState().themeFontScale).toBe('large')

    store.switchSettingsAccount('b'.repeat(64))
    expect(useSettingsStore.getState().themeOledBlack).toBe(true)
    expect(useSettingsStore.getState().themeLightSurface).toBe('warm')
    expect(useSettingsStore.getState().themeFontScale).toBe('large')

    store.resetAppearance()
    expect(useSettingsStore.getState().themeMode).toBe('dark')
    expect(useSettingsStore.getState().themeOledBlack).toBe(false)
    expect(useSettingsStore.getState().themeLightSurface).toBe('white')
    expect(useSettingsStore.getState().themeFontScale).toBe('default')
  })

  it('enforces token hygiene: no hexes outside tokens.css, no --fw-line: 1px collision, and no deleted animations', () => {
    expect(TOKENS_CSS).toContain('--fw-hairline: 1px')
    expect(TOKENS_CSS).not.toMatch(/--fw-line:\s*1px/)
    expect(TOKENS_CSS).toContain('--fw-line: var(--color-outline-variant)')

    for (const css of [COMPONENTS_CSS, MOTION_CSS, INDEX_CSS, THEMES_CHROME_CSS]) {
      expect(css).not.toMatch(/#[0-9a-fA-F]{3,8}\b/)
      expect(css).not.toContain('.nav-kitt-sweep')
      expect(css).not.toContain('.fw-roam-')
      expect(css).not.toContain('fw-notif-wisp-flicker')
    }

    expect(THEME_DEFINITIONS.map((t) => t.id)).toEqual([
      'ember',
      'ink',
      'cyberpunk',
      'retro',
      'telemetry',
    ])
    expect(ACCENT_DEFINITIONS.map((a) => a.id)).toEqual([
      'ember',
      'red',
      'bitcoin',
      'amber',
      'yellow',
      'lime',
      'green',
      'emerald',
      'teal',
      'cyan',
      'sky',
      'royal',
      'indigo',
      'violet',
      'purple',
      'fuchsia',
      'magenta',
      'rose',
    ])
  })

  it('meets WCAG 2.1 AA contrast across all 6 theme/mode bases, all 6 surfaces, and all 6 paired accents', () => {
    const blocks = parseCssBlocks(TOKENS_CSS)

    const themeBlocks: Array<{ name: string; mode: 'dark' | 'light'; selectorMatch: string }> = [
      { name: 'ember-dark', mode: 'dark', selectorMatch: ':root[data-fw-theme="ember"].dark' },
      { name: 'ember-light', mode: 'light', selectorMatch: ':root[data-fw-theme="ember"].light' },
      { name: 'ink', mode: 'light', selectorMatch: ':root[data-fw-theme="ink"]' },
      { name: 'cyberpunk', mode: 'dark', selectorMatch: ':root[data-fw-theme="cyberpunk"]' },
      { name: 'retro', mode: 'dark', selectorMatch: ':root[data-fw-theme="retro"]' },
      { name: 'telemetry', mode: 'dark', selectorMatch: ':root[data-fw-theme="telemetry"]' },
    ]

    const textTokens = [
      '--color-text',
      '--color-text-secondary',
      '--color-muted',
      '--color-accent-text',
      '--color-liked-text',
      '--color-reposted-text',
      '--color-verified-text',
      '--color-zap-text',
      '--color-following-text',
      '--color-warning-text',
      '--color-error-text',
      '--color-success-text',
    ]
    const uiTokens = ['--color-outline', '--color-focus']
    const surfaces = [
      '--color-surface-0',
      '--color-surface-1',
      '--color-surface-2',
      '--color-surface-3',
      '--color-surface-4',
      '--color-surface-variant',
    ]

    const errors: string[] = []

    for (const tb of themeBlocks) {
      const block = blocks.find((b) => b.selector.includes(tb.selectorMatch))
      expect(block, `Missing token block for ${tb.name}`).toBeTruthy()
      const vars = block!.vars

      for (const sKey of surfaces) {
        const bg = resolveColorVar(sKey, vars)
        expect(bg, `Missing surface ${sKey} in ${tb.name}`).toBeTruthy()

        for (const fgKey of textTokens) {
          const fg = resolveColorVar(fgKey, vars)
          expect(fg, `Missing ${fgKey} in ${tb.name}`).toBeTruthy()
          const ratio = contrastRatio(fg!, bg!)
          if (ratio < 4.5) {
            errors.push(`${tb.name}: ${fgKey} (${fg}) on ${sKey} (${bg}) = ${ratio.toFixed(2)} < 4.5`)
          }
        }

        for (const uiKey of uiTokens) {
          const fg = resolveColorVar(uiKey, vars)
          expect(fg, `Missing ${uiKey} in ${tb.name}`).toBeTruthy()
          const ratio = contrastRatio(fg!, bg!)
          if (ratio < 3.0) {
            errors.push(`${tb.name}: ${uiKey} (${fg}) on ${sKey} (${bg}) = ${ratio.toFixed(2)} < 3.0`)
          }
        }
      }

      const primary = resolveColorVar('--color-primary', vars)!
      const onPrimary = resolveColorVar('--color-on-primary', vars)!
      const primaryHover = resolveColorVar('--color-primary-hover', vars)!
      const onPrimaryHover = resolveColorVar('--color-on-primary-hover', vars)!
      if (contrastRatio(onPrimary, primary) < 4.5) {
        errors.push(`${tb.name}: on-primary on primary < 4.5`)
      }
      if (contrastRatio(onPrimaryHover, primaryHover) < 4.5) {
        errors.push(`${tb.name}: on-primary-hover on primary-hover < 4.5`)
      }

      // Check every explicit accent override on top of this theme's surfaces
      for (const acc of ACCENT_DEFINITIONS) {
        if (acc.id === 'ember') continue
        const accSelector =
          tb.mode === 'light'
            ? `:root.light[data-accent="${acc.id}"]`
            : `:root[data-accent="${acc.id}"]`
        const accBlock = blocks.find((b) => b.selector.includes(accSelector))
        expect(accBlock, `Missing accent block ${accSelector}`).toBeTruthy()
        const merged = { ...vars, ...accBlock!.vars }
        const accPrimary = resolveColorVar('--color-primary', merged)!
        const accOnPrimary = resolveColorVar('--color-on-primary', merged)!
        const accHover = resolveColorVar('--color-primary-hover', merged)!
        const accOnHover = resolveColorVar('--color-on-primary-hover', merged)!
        const accText = resolveColorVar('--color-accent-text', merged)!
        if (contrastRatio(accOnPrimary, accPrimary) < 4.5) {
          errors.push(`${tb.name}+${acc.id}: on-primary on primary < 4.5`)
        }
        if (contrastRatio(accOnHover, accHover) < 4.5) {
          errors.push(`${tb.name}+${acc.id}: on-primary-hover on primary-hover < 4.5`)
        }
        for (const sKey of surfaces) {
          const bg = resolveColorVar(sKey, merged)!
          const ratio = contrastRatio(accText, bg)
          if (ratio < 4.5) {
            errors.push(`${tb.name}+${acc.id}: accent-text on ${sKey} = ${ratio.toFixed(2)} < 4.5`)
          }
        }
      }
      // Also audit Reading Paper (:root.light[data-fw-light-surface="warm"]) and Crisp White (:root.light[data-fw-light-surface="crisp"]) on top of ember-light
      if (tb.name === 'ember-light') {
        for (const variant of [
          { attr: 'warm', label: 'reading-paper' },
          { attr: 'crisp', label: 'crisp-white' },
        ] as const) {
          const variantBlock = blocks.find((b) =>
            b.selector.includes(`:root.light[data-fw-light-surface="${variant.attr}"]`),
          )
          expect(variantBlock, `Missing ${variant.label} light surface block`).toBeTruthy()
          const variantVars = { ...vars, ...variantBlock!.vars }
          for (const sKey of surfaces) {
            const bg = resolveColorVar(sKey, variantVars)!
            for (const fgKey of textTokens) {
              const fg = resolveColorVar(fgKey, variantVars)!
              const ratio = contrastRatio(fg, bg)
              if (ratio < 4.5) {
                errors.push(`${variant.label}: ${fgKey} (${fg}) on ${sKey} (${bg}) = ${ratio.toFixed(2)} < 4.5`)
              }
            }
            for (const uiKey of uiTokens) {
              const fg = resolveColorVar(uiKey, variantVars)!
              const ratio = contrastRatio(fg, bg)
              if (ratio < 3.0) {
                errors.push(`${variant.label}: ${uiKey} (${fg}) on ${sKey} (${bg}) = ${ratio.toFixed(2)} < 3.0`)
              }
            }
          }
        }
      }
    }

    expect(errors).toEqual([])
  })

  it('guards non-media TSX files against unpaired dark-only Tailwind pastel or light-gray text', () => {
    const DARK_MEDIA_OVERLAY_FILES = new Set([
      'src/components/VideoControlBar.tsx',
      'src/components/YouTubeCard.tsx',
      'src/components/HlsVideoPlayer.tsx',
      'src/components/FireWispVideoPlayer.tsx',
      'src/components/FloatingStreamPlayer.tsx',
      'src/components/SidebarAudioDeck.tsx',
      'src/components/MediaLightbox.tsx',
      'src/components/BlockClock.tsx',
    ])
    const pastelRe =
      /(?<![:\w-])text-(amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|orange|red)-(200|300|400)\b/g
    const lightGrayRe = /(?<![:\w-])text-(zinc|slate|gray|neutral)-(100|200|300|400)\b/g

    const walk = (dir: string, out: string[] = []): string[] => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) {
          if (!entry.name.startsWith('__') && entry.name !== 'dist') walk(full, out)
        } else if (
          /\.(tsx|ts)$/.test(entry.name) &&
          !entry.name.endsWith('.test.ts') &&
          !entry.name.endsWith('.test.tsx')
        ) {
          out.push(full)
        }
      }
      return out
    }

    const violations: string[] = []
    for (const fullPath of walk(resolve(ROOT_DIR, 'src'))) {
      const rel = relative(ROOT_DIR, fullPath).replace(/\\/g, '/')
      if (DARK_MEDIA_OVERLAY_FILES.has(rel)) continue
      const lines = readFileSync(fullPath, 'utf8').split('\n')
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]
        if (/^\s*(\/\/|\*)/.test(line)) continue
        if (/\bdark:text-/.test(line)) continue
        // Allow dark-framed overlays on explicit bg-black/* chips (e.g. image/video thumbnail badges)
        if (/\bbg-black\//.test(line)) continue
        const prevContext = lines.slice(Math.max(0, i - 6), i).join(' ')
        if (/\bbg-black\/(6\d|7\d|8\d|9\d)\b/.test(prevContext) && /Check className=/.test(line)) {
          continue
        }
        const hits = [
          ...[...line.matchAll(pastelRe)].map((m) => m[0]),
          ...[...line.matchAll(lightGrayRe)].map((m) => m[0]),
        ]
        if (hits.length > 0) {
          violations.push(`${rel}:${i + 1}: ${hits.join(', ')}`)
        }
      }
    }

    expect(violations).toEqual([])
  })

  it('normalizes and persists avatarStyle, layoutMode, and feedDensity cleanly', () => {
    const pref = normalizeThemePreference({
      theme: 'ember',
      mode: 'dark',
      accent: 'emerald',
      avatarStyle: 'square',
      layoutMode: 'single-column',
      feedDensity: 'compact',
    })
    expect(pref).toMatchObject({
      theme: 'ember',
      mode: 'dark',
      accent: 'emerald',
      avatarStyle: 'square',
      layoutMode: 'single-column',
      feedDensity: 'compact',
    })

    const fakeAttrs = new Map<string, string>()
    const fakeRoot = {
      dataset: {} as Record<string, string>,
      classList: { remove: () => {}, add: () => {} },
      style: { colorScheme: '' },
      removeAttribute: (name: string) => fakeAttrs.delete(name),
    }
    applyThemeToDocument(pref, {
      documentElement: fakeRoot as unknown as HTMLElement,
      querySelector: () => null,
    })
    expect(fakeRoot.dataset.accent).toBe('emerald')
    expect(fakeRoot.dataset.fwAvatar).toBe('square')
    expect(fakeRoot.dataset.fwFeedDensity).toBe('compact')
  })
})
