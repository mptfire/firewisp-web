import type {
  ManifestPairEntry,
  TranslationModelManifest,
  TranslationPairPlan,
} from './types';

export const DEFAULT_MANIFEST_URL = '/models/manifest.json';

export const SUPPORTED_TRANSLATION_LANGS: readonly string[] = [
  'en', 'es', 'de', 'fr', 'pt', 'it', 'nl', 'pl', 'ru', 'uk',
  'hr', 'cs', 'sv', 'tr', 'ja', 'zh', 'ko', 'ar', 'hi', 'id', 'vi',
  // European languages added 2026-12-12 (19 langs, 35 pairs). mt/nn omitted:
  // Mozilla publishes no model for them in either direction. az/bs/sr are
  // TARGET-ONLY (no XX-en upstream) — SourceLanguagePicker derives its options
  // from the live manifest so they are never offered as a note's source language.
  'az', 'be', 'bg', 'bs', 'ca', 'da', 'el', 'et', 'fi', 'hu',
  'is', 'lt', 'lv', 'nb', 'ro', 'sk', 'sl', 'sq', 'sr',
];

let englishDisplayNames: Intl.DisplayNames | null = null;
try {
  if (typeof Intl !== 'undefined' && typeof Intl.DisplayNames === 'function') {
    englishDisplayNames = new Intl.DisplayNames(['en'], { type: 'language' });
  }
} catch {
  englishDisplayNames = null;
}

const FALLBACK_LANG_NAMES: Record<string, string> = {
  ar: 'Arabic',
  az: 'Azerbaijani',
  be: 'Belarusian',
  bg: 'Bulgarian',
  bs: 'Bosnian',
  ca: 'Catalan',
  cs: 'Czech',
  da: 'Danish',
  de: 'German',
  el: 'Greek',
  en: 'English',
  es: 'Spanish',
  et: 'Estonian',
  fi: 'Finnish',
  fr: 'French',
  hi: 'Hindi',
  hr: 'Croatian',
  hu: 'Hungarian',
  id: 'Indonesian',
  is: 'Icelandic',
  it: 'Italian',
  ja: 'Japanese',
  ko: 'Korean',
  lt: 'Lithuanian',
  lv: 'Latvian',
  nb: 'Norwegian Bokmål',
  nl: 'Dutch',
  pl: 'Polish',
  pt: 'Portuguese',
  ro: 'Romanian',
  ru: 'Russian',
  sk: 'Slovak',
  sl: 'Slovenian',
  sq: 'Albanian',
  sr: 'Serbian',
  sv: 'Swedish',
  tr: 'Turkish',
  uk: 'Ukrainian',
  vi: 'Vietnamese',
  zh: 'Chinese',
};

export function normalizeLanguageCode(raw: string): string {
  const cleaned = raw.trim().toLowerCase();
  if (!cleaned) return '';
  if (cleaned === 'system') return 'system';
  const primary = cleaned.split(/[-_]/)[0];
  switch (primary) {
    case 'in':
      return 'id';
    case 'iw':
      return 'he';
    case 'no':
      return 'nb';
    default:
      return primary;
  }
}

export function displayLanguageName(code: string): string {
  const norm = normalizeLanguageCode(code);
  if (!norm) return '';
  if (norm === 'system') return 'System Default';
  try {
    const resolved = englishDisplayNames?.of(norm);
    if (resolved && resolved.toLowerCase() !== norm) return resolved;
  } catch {
    // fall through
  }
  return FALLBACK_LANG_NAMES[norm] ?? norm.toUpperCase();
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(0)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

export function findPair(
  manifest: TranslationModelManifest,
  source: string,
  target: string
): ManifestPairEntry | null {
  const src = normalizeLanguageCode(source);
  const tgt = normalizeLanguageCode(target);
  return manifest.pairs.find((p) => p.source === src && p.target === tgt) ?? null;
}

export function resolvePlan(
  manifest: TranslationModelManifest,
  source: string,
  target: string
): TranslationPairPlan | null {
  const src = normalizeLanguageCode(source);
  const tgt = normalizeLanguageCode(target);
  if (!src || !tgt || src === tgt) return null;

  const direct = findPair(manifest, src, tgt);
  if (direct) return { kind: 'direct', entry: direct };

  if (src !== 'en' && tgt !== 'en') {
    const toEn = findPair(manifest, src, 'en');
    const fromEn = findPair(manifest, 'en', tgt);
    if (toEn && fromEn) return { kind: 'pivot', first: toEn, second: fromEn };
  }

  return null;
}

export function requiredEntriesForPlan(plan: TranslationPairPlan): ManifestPairEntry[] {
  return plan.kind === 'direct' ? [plan.entry] : [plan.first, plan.second];
}

/**
 * Languages that can actually be translated INTO `targetCode`, derived from the
 * live manifest by reusing `resolvePlan` so this list can never drift from what
 * translation will actually do.
 *
 * Needed because some languages are target-only upstream (az, bs, sr have
 * en→XX but no XX→en). Offering those in a source picker promises a translation
 * that `resolvePlan` cannot fulfil. Falls back to the static list minus the
 * target while the manifest has not loaded yet.
 */
export function translatableSourceLanguages(
  manifest: TranslationModelManifest | null,
  targetCode: string
): readonly string[] {
  const candidates = SUPPORTED_TRANSLATION_LANGS.filter((code) => code !== targetCode);
  if (!manifest) return candidates;
  return candidates.filter((code) => resolvePlan(manifest, code, targetCode) !== null);
}

export function validateManifest(data: unknown): TranslationModelManifest {
  if (!data || typeof data !== 'object') {
    throw new Error('Invalid translation manifest: expected object');
  }
  const m = data as Partial<TranslationModelManifest>;
  if (m.schemaVersion !== 2 || typeof m.baseUrl !== 'string' || !Array.isArray(m.pairs)) {
    throw new Error('Unsupported translation manifest schema');
  }
  for (const pair of m.pairs) {
    if (
      typeof pair.pair !== 'string' ||
      typeof pair.source !== 'string' ||
      typeof pair.target !== 'string' ||
      !Array.isArray(pair.files) ||
      pair.files.length < 3
    ) {
      throw new Error(`Malformed pair entry in manifest: ${String(pair?.pair)}`);
    }
    for (const f of pair.files) {
      if (!/^[0-9a-f]{64}$/.test(f.compressedSha256) || f.compressedBytes <= 0) {
        throw new Error(`Invalid file hash/size in manifest for ${pair.pair}/${f.name}`);
      }
    }
  }
  return m as TranslationModelManifest;
}

export async function fetchManifest(
  url: string = DEFAULT_MANIFEST_URL,
  fetchImpl: typeof fetch = fetch
): Promise<TranslationModelManifest> {
  const res = await fetchImpl(url, { cache: 'no-cache' });
  if (!res.ok) {
    throw new Error(`Failed to fetch translation manifest (HTTP ${res.status})`);
  }
  const json: unknown = await res.json();
  return validateManifest(json);
}
