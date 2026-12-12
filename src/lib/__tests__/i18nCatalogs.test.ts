import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { UI_LOCALES, loadCatalog, translateForLocale } from '../i18n'

const LOCALES_DIR = path.resolve(__dirname, '../i18n/locales')

function extractPlaceholders(s: string): string[] {
  const out = new Set<string>()
  const re = /\{([a-zA-Z0-9_]+)\}/g
  let m: RegExpExecArray | null
  while ((m = re.exec(s)) !== null) out.add(m[1])
  return Array.from(out).sort()
}

describe('Generated 11-locale i18n catalogs', () => {
  it('contains exact 11 locale JSON files and zero Android qualifier artifacts', () => {
    const files = fs
      .readdirSync(LOCALES_DIR)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.replace(/\.json$/, ''))
      .sort()

    expect(files).toEqual([...UI_LOCALES].sort())
    expect(files).not.toContain('v31')
    expect(files).not.toContain('night-v31')
  })

  it('validates all 11 catalogs have clean keys, no raw Android escapes/printf tokens, and placeholder parity', async () => {
    const en = await loadCatalog('en')
    const enKeys = new Set(Object.keys(en))
    expect(enKeys.size).toBeGreaterThanOrEqual(200)

    for (const locale of UI_LOCALES) {
      const cat = await loadCatalog(locale)
      expect(Object.keys(cat).length).toBeGreaterThan(50)

      for (const [key, value] of Object.entries(cat)) {
        expect(enKeys.has(key), `[${locale}] unknown key: ${key}`).toBe(true)
        expect(typeof value).toBe('string')
        expect(value.trim().length, `[${locale}] empty value for ${key}`).toBeGreaterThan(0)
        // Must not contain unescaped Android backslash-quote or raw printf format specifiers
        expect(value, `[${locale}] raw \\' escape in ${key}`).not.toContain("\\'")
        expect(value, `[${locale}] raw printf placeholder in ${key}`).not.toMatch(/%(?:\d+\$)?[sd]/)

        if (locale !== 'en') {
          expect(
            extractPlaceholders(value),
            `[${locale}] placeholder parity mismatch for ${key}`,
          ).toEqual(extractPlaceholders(en[key]))
        }
      }
    }
  })

  it('spot-checks German translations and English fallback for web-only keys', async () => {
    await loadCatalog('de')
    expect(translateForLocale('de', 'nav.home')).toBe('Startseite')
    expect(translateForLocale('de', 'settings.language')).toBe('Sprache')
    expect(translateForLocale('de', 'translate.translate')).toBe('Übersetzen')
    expect(translateForLocale('de', 'translate.show_original')).toBe('Original anzeigen')
    // Web-only key falls back cleanly to English
    expect(translateForLocale('de', 'settings.appearance')).toBe('Appearance')
  })

  it('verifies every static t("...") key referenced in src/ exists in en.json', async () => {
    const en = await loadCatalog('en')
    const enKeys = new Set(Object.keys(en))
    const srcRoot = path.resolve(__dirname, '../..')

    const walk = (dir: string, acc: string[] = []): string[] => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name)
        if (entry.isDirectory()) {
          if (entry.name === '__tests__' || entry.name === 'locales') continue
          walk(full, acc)
        } else if (/\.(ts|tsx)$/.test(entry.name) && !/\.test\.(ts|tsx)$/.test(entry.name)) {
          acc.push(full)
        }
      }
      return acc
    }

    const missing: string[] = []
    const callRegex = /(?:^|[^.\w$])t\(\s*['"]([a-z][a-z0-9_]*\.[a-z0-9_.]+)['"]/g

    for (const file of walk(srcRoot)) {
      const content = fs.readFileSync(file, 'utf8')
      let m: RegExpExecArray | null
      while ((m = callRegex.exec(content)) !== null) {
        const key = m[1]
        if (!enKeys.has(key)) {
          missing.push(`${path.relative(srcRoot, file)}: ${key}`)
        }
      }
    }

    expect(missing).toEqual([])
  })
})
