import { describe, expect, it } from 'vitest';
import {
  SUPPORTED_TRANSLATION_LANGS,
  displayLanguageName,
  resolvePlan,
  translatableSourceLanguages,
} from '../translate/manifest';
import type { TranslationModelManifest } from '../translate/types';

function entry(pair: string, tier = 'v2.0'): TranslationModelManifest['pairs'][number] {
  const source = pair.slice(0, 2);
  const target = pair.slice(2);
  const file = (role: string) => ({
    name: `${role}.${pair}.gz`,
    role,
    compressedSha256: 'a'.repeat(64),
    compressedBytes: 1000,
    location: `${pair}/${role}.${pair}.gz`,
  });
  return {
    pair,
    source,
    target,
    tier,
    totalCompressedBytes: 3000,
    files: [file('model'), file('vocab'), file('shortlist')],
  } as TranslationModelManifest['pairs'][number];
}

function manifest(pairs: string[]): TranslationModelManifest {
  return {
    schemaVersion: 2,
    commitSha: 'test',
    baseUrl: 'https://example.test/models',
    pairs: pairs.map((p) => entry(p)),
  };
}

describe('translatableSourceLanguages', () => {
  it('excludes target-only languages that cannot reach the target', () => {
    // sr has en→sr but no sr→en upstream, exactly like the real catalog.
    const m = manifest(['ensr', 'esen', 'deen']);
    const sources = translatableSourceLanguages(m, 'en');

    expect(sources).toContain('es');
    expect(sources).toContain('de');
    // Serbian cannot be translated FROM, so it must not be offered as a source.
    expect(sources).not.toContain('sr');
  });

  it('includes a language reachable via the English pivot', () => {
    // de→en and en→fr exist, so German notes can reach French by pivoting.
    const m = manifest(['deen', 'enfr']);
    expect(translatableSourceLanguages(m, 'fr')).toContain('de');
    expect(resolvePlan(m, 'de', 'fr')?.kind).toBe('pivot');
  });

  it('still offers a target-only language when it is the target', () => {
    const m = manifest(['ensr', 'esen']);
    // A Serbian user translating English notes INTO Serbian is fully supported.
    expect(translatableSourceLanguages(m, 'sr')).toContain('en');
    expect(translatableSourceLanguages(m, 'sr')).not.toContain('sr');
  });

  it('falls back to the static list minus the target before the manifest loads', () => {
    const sources = translatableSourceLanguages(null, 'en');
    expect(sources).not.toContain('en');
    expect(sources.length).toBe(SUPPORTED_TRANSLATION_LANGS.length - 1);
  });
});

describe('European language catalog coverage', () => {
  const EUROPEAN = [
    'en', 'es', 'de', 'fr', 'pt', 'it', 'nl', 'pl', 'ru', 'uk', 'hr', 'cs', 'sv',
    'az', 'be', 'bg', 'bs', 'ca', 'da', 'el', 'et', 'fi', 'hu', 'is', 'lt', 'lv',
    'nb', 'ro', 'sk', 'sl', 'sq', 'sr',
  ];

  it('lists every approved European language', () => {
    for (const code of EUROPEAN) {
      expect(SUPPORTED_TRANSLATION_LANGS, `missing ${code}`).toContain(code);
    }
  });

  it('omits Maltese and Nynorsk, which have no upstream model', () => {
    expect(SUPPORTED_TRANSLATION_LANGS).not.toContain('mt');
    expect(SUPPORTED_TRANSLATION_LANGS).not.toContain('nn');
  });

  it('has no duplicate language codes', () => {
    const seen = new Set<string>();
    for (const code of SUPPORTED_TRANSLATION_LANGS) {
      expect(seen.has(code), `duplicate ${code}`).toBe(false);
      seen.add(code);
    }
  });

  it('resolves a display name for every supported language', () => {
    for (const code of SUPPORTED_TRANSLATION_LANGS) {
      const name = displayLanguageName(code);
      expect(name.length, `empty name for ${code}`).toBeGreaterThan(0);
      // Must never leak the raw code as the label.
      expect(name.toLowerCase(), `unresolved name for ${code}`).not.toBe(code);
    }
  });

  it('names the newly added languages explicitly', () => {
    expect(displayLanguageName('ro')).toMatch(/romanian|română/i);
    expect(displayLanguageName('el')).toMatch(/greek|ελληνικά/i);
    expect(displayLanguageName('hu')).toMatch(/hungarian|magyar/i);
    expect(displayLanguageName('be')).toMatch(/belarusian|беларуская/i);
  });
});
