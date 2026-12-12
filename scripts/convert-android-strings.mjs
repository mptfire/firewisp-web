#!/usr/bin/env node
/**
 * Converts Android wisp strings.xml resources (values + 10 exact locale dirs)
 * into deterministic JSON catalogs under src/lib/i18n/locales/.
 *
 * Locked rules:
 *  - Base English read from values/strings.xml
 *  - Locale dirs matched strictly by /^values-(de|es|fr|it|ja|ko|nl|pt|ru|zh)$/
 *  - Qualifier dirs (values-v31, values-night-v31, etc.) skipped
 *  - Exact 11-locale output asserted (en + 10)
 *
 * Usage:
 *   node scripts/convert-android-strings.mjs [--wisp-res /path/to/wisp/app/src/main/res]
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { fileURLToPath } from 'node:url'
import { ANDROID_TO_WEB_KEY_MAP, WEB_ONLY_EN_STRINGS } from './i18n-key-map.mjs'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const ROOT = path.resolve(__dirname, '..')
const OUT_DIR = path.join(ROOT, 'src/lib/i18n/locales')
const DEFAULT_WISP_RES = path.join(
  os.homedir(),
  '.zcode/workspace/default/wisp/app/src/main/res',
)

const TARGET_NON_EN_LOCALES = ['de', 'es', 'fr', 'it', 'ja', 'ko', 'nl', 'pt', 'ru', 'zh']
const EXPECTED_ALL_LOCALES = ['en', ...TARGET_NON_EN_LOCALES]
const LOCALE_DIR_REGEX = /^values-(de|es|fr|it|ja|ko|nl|pt|ru|zh)$/

function getCliArg(flag) {
  const idx = process.argv.indexOf(flag)
  if (idx === -1 || idx + 1 >= process.argv.length) return null
  return process.argv[idx + 1]
}

function decodeXmlEntities(str) {
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
}

function unescapeAndroidValue(raw) {
  let s = decodeXmlEntities(raw.trim())
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    s = s.slice(1, -1)
  }
  return s.replace(/\\(u[0-9a-fA-F]{4}|n|t|'|\"|\\)/g, (_, esc) => {
    if (esc.startsWith('u')) return String.fromCharCode(parseInt(esc.slice(1), 16))
    if (esc === 'n') return '\n'
    if (esc === 't') return '\t'
    if (esc === "'") return "'"
    if (esc === '"') return '"'
    if (esc === '\\') return '\\'
    return esc
  })
}

export function convertPrintfPlaceholders(str) {
  const PCT_SENTINEL = '\u0000FW_PCT\u0000'
  let seqIdx = 0
  return str
    .replace(/%%/g, PCT_SENTINEL)
    .replace(/%(?:(\d+)\$)?[#0\- +,(']*(?:\d+)?(?:\.\d+)?[sdif]/g, (_, pos) => {
      if (pos) return `{${Number(pos) - 1}}`
      return `{${seqIdx++}}`
    })
    .replaceAll(PCT_SENTINEL, '%')
}

export function parseAndroidStringsXml(xmlText) {
  const withoutComments = xmlText.replace(/<!--[\s\S]*?-->/g, '')
  const map = new Map()
  const regex = /<string\s+[^>]*name="([^"]+)"[^>]*>([\s\S]*?)<\/string>/g
  let match
  while ((match = regex.exec(withoutComments)) !== null) {
    const [, name, rawVal] = match
    const cleaned = convertPrintfPlaceholders(unescapeAndroidValue(rawVal))
    map.set(name, cleaned)
  }
  return map
}

function extractPlaceholderSignature(str) {
  const set = new Set()
  const re = /\{([a-zA-Z0-9_]+)\}/g
  let m
  while ((m = re.exec(str)) !== null) {
    set.add(m[1])
  }
  return Array.from(set).sort().join(',')
}

function sortObjectKeys(obj) {
  const out = {}
  for (const key of Object.keys(obj).sort()) {
    out[key] = obj[key]
  }
  return out
}

async function main() {
  const wispResDir = path.resolve(getCliArg('--wisp-res') ?? DEFAULT_WISP_RES)
  const dirEntries = await fs.readdir(wispResDir, { withFileTypes: true })

  // Base English from values/strings.xml
  const enXmlPath = path.join(wispResDir, 'values/strings.xml')
  const enAndroidMap = parseAndroidStringsXml(await fs.readFile(enXmlPath, 'utf8'))

  // Strict assertion: every curated Android source key must exist in values/strings.xml
  const missingSourceKeys = []
  for (const [webKey, androidKey] of Object.entries(ANDROID_TO_WEB_KEY_MAP)) {
    if (!enAndroidMap.has(androidKey)) {
      missingSourceKeys.push(`${webKey} -> ${androidKey}`)
    }
  }
  if (missingSourceKeys.length > 0) {
    throw new Error(
      `Curated mapping references missing keys in values/strings.xml:\n  ${missingSourceKeys.join('\n  ')}`,
    )
  }

  // Discover translated locale dirs strictly via LOCALE_DIR_REGEX (skip values-v31, values-night-v31, etc.)
  const foundLocales = new Map()
  const skippedQualifierDirs = []
  for (const entry of dirEntries) {
    if (!entry.isDirectory() || !entry.name.startsWith('values')) continue
    if (entry.name === 'values') continue
    const m = LOCALE_DIR_REGEX.exec(entry.name)
    if (m) {
      foundLocales.set(m[1], path.join(wispResDir, entry.name, 'strings.xml'))
    } else {
      skippedQualifierDirs.push(entry.name)
    }
  }

  const missingLocales = TARGET_NON_EN_LOCALES.filter((loc) => !foundLocales.has(loc))
  if (missingLocales.length > 0) {
    throw new Error(`Missing expected Android locale dirs: ${missingLocales.join(', ')}`)
  }

  // Build en.json (all curated Android keys + web-only English strings)
  const enOut = {}
  for (const [webKey, androidKey] of Object.entries(ANDROID_TO_WEB_KEY_MAP)) {
    enOut[webKey] = enAndroidMap.get(androidKey)
  }
  for (const [webKey, text] of Object.entries(WEB_ONLY_EN_STRINGS)) {
    if (Object.prototype.hasOwnProperty.call(enOut, webKey)) {
      throw new Error(`Duplicate key between ANDROID_TO_WEB_KEY_MAP and WEB_ONLY_EN_STRINGS: ${webKey}`)
    }
    enOut[webKey] = text
  }

  await fs.mkdir(OUT_DIR, { recursive: true })
  // Clean stale JSON files so exact 11-locale invariant always holds
  for (const existing of await fs.readdir(OUT_DIR)) {
    if (existing.endsWith('.json')) {
      await fs.unlink(path.join(OUT_DIR, existing))
    }
  }

  const sortedEn = sortObjectKeys(enOut)
  await fs.writeFile(
    path.join(OUT_DIR, 'en.json'),
    JSON.stringify(sortedEn, null, 2) + '\n',
    'utf8',
  )

  const stats = {
    en: { keys: Object.keys(sortedEn).length, androidMapped: Object.keys(ANDROID_TO_WEB_KEY_MAP).length, webOnly: Object.keys(WEB_ONLY_EN_STRINGS).length },
  }
  const placeholderWarnings = []

  for (const locale of TARGET_NON_EN_LOCALES) {
    const xmlPath = foundLocales.get(locale)
    const locAndroidMap = parseAndroidStringsXml(await fs.readFile(xmlPath, 'utf8'))
    const locOut = {}

    for (const [webKey, androidKey] of Object.entries(ANDROID_TO_WEB_KEY_MAP)) {
      const val = locAndroidMap.get(androidKey)
      if (!val || val.trim().length === 0) continue

      const enSig = extractPlaceholderSignature(sortedEn[webKey])
      const locSig = extractPlaceholderSignature(val)
      if (enSig !== locSig) {
        placeholderWarnings.push(
          `[${locale}] skipped ${webKey} (${androidKey}): placeholder mismatch en={${enSig}} vs ${locale}={${locSig}}`,
        )
        continue
      }
      locOut[webKey] = val
    }

    const sortedLoc = sortObjectKeys(locOut)
    await fs.writeFile(
      path.join(OUT_DIR, `${locale}.json`),
      JSON.stringify(sortedLoc, null, 2) + '\n',
      'utf8',
    )
    stats[locale] = { keys: Object.keys(sortedLoc).length }
  }

  // Assert exact 11-locale output set on disk
  const writtenFiles = (await fs.readdir(OUT_DIR))
    .filter((f) => f.endsWith('.json'))
    .map((f) => f.replace(/\.json$/, ''))
    .sort()
  const expectedSorted = [...EXPECTED_ALL_LOCALES].sort()
  if (JSON.stringify(writtenFiles) !== JSON.stringify(expectedSorted)) {
    throw new Error(
      `Locale output assertion failed: expected [${expectedSorted.join(', ')}], got [${writtenFiles.join(', ')}]`,
    )
  }

  console.log(
    JSON.stringify(
      {
        ok: true,
        localesWritten: writtenFiles,
        skippedQualifierDirs: skippedQualifierDirs.sort(),
        placeholderWarnings,
        stats,
      },
      null,
      2,
    ),
  )
}

main().catch((err) => {
  console.error(err)
  process.exit(1)
})
