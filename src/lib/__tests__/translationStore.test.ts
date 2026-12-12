import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  __setTranslationDependenciesForTest,
  useTranslationStore,
} from '../store/useTranslationStore';
import { useTranslationSettingsStore } from '../store/useTranslationSettingsStore';
import { normalizeLanguageCode, resolvePlan } from '../translate/manifest';
import type {
  InstalledModelInfo,
  TranslationModelManifest,
  TranslationPairPlan,
} from '../translate/types';
import type { TranslationModelManager } from '../translate/modelManager';
import type { TranslationEngineClient } from '../translate/engineClient';

const SAMPLE_MANIFEST: TranslationModelManifest = {
  schemaVersion: 2,
  commitSha: 'test-sha',
  baseUrl: 'https://firewisp.de/models',
  pairs: [
    {
      pair: 'deen',
      source: 'de',
      target: 'en',
      tier: 'v2.0',
      totalCompressedBytes: 24_000_000,
      files: [
        { name: 'lex.gz', role: 'shortlist', compressedSha256: 'a'.repeat(64), compressedBytes: 2_000_000, location: 'deen/lex.gz' },
        { name: 'model.gz', role: 'model', compressedSha256: 'b'.repeat(64), compressedBytes: 21_500_000, location: 'deen/model.gz' },
        { name: 'vocab.gz', role: 'vocab', compressedSha256: 'c'.repeat(64), compressedBytes: 500_000, location: 'deen/vocab.gz' },
      ],
    },
    {
      pair: 'enes',
      source: 'en',
      target: 'es',
      tier: 'v2.1',
      totalCompressedBytes: 25_000_000,
      files: [
        { name: 'lex.gz', role: 'shortlist', compressedSha256: 'd'.repeat(64), compressedBytes: 2_000_000, location: 'enes/lex.gz' },
        { name: 'model.gz', role: 'model', compressedSha256: 'e'.repeat(64), compressedBytes: 22_500_000, location: 'enes/model.gz' },
        { name: 'vocab.gz', role: 'vocab', compressedSha256: 'f'.repeat(64), compressedBytes: 500_000, location: 'enes/vocab.gz' },
      ],
    },
  ],
};

function createFakeManager(initialInstalled: string[] = []): TranslationModelManager {
  const installed = new Set(initialInstalled);
  const manager = {
    getManifest: vi.fn(async () => SAMPLE_MANIFEST),
    listInstalledModels: vi.fn(async (): Promise<InstalledModelInfo[]> =>
      Array.from(installed).map((pair) => {
        const p = SAMPLE_MANIFEST.pairs.find((x) => x.pair === pair)!;
        return {
          pair: p.pair,
          source: p.source,
          target: p.target,
          tier: p.tier,
          commitSha: SAMPLE_MANIFEST.commitSha,
          totalCompressedBytes: p.totalCompressedBytes,
          installedAt: 1700000000000,
        };
      })
    ),
    isPairInstalled: vi.fn(async (pair: string) => installed.has(pair)),
    missingPairs: vi.fn(async (plan: TranslationPairPlan) => {
      const entries = plan.kind === 'direct' ? [plan.entry] : [plan.first, plan.second];
      return entries.filter((e) => !installed.has(e.pair));
    }),
    downloadPair: vi.fn(
      async (pair: string, onProgress?: (f: number) => void, signal?: AbortSignal) => {
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        onProgress?.(0.5);
        if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
        onProgress?.(1);
        installed.add(pair);
        const p = SAMPLE_MANIFEST.pairs.find((x) => x.pair === pair)!;
        return {
          pair: p.pair,
          source: p.source,
          target: p.target,
          tier: p.tier,
          commitSha: SAMPLE_MANIFEST.commitSha,
          totalCompressedBytes: p.totalCompressedBytes,
          installedAt: Date.now(),
        };
      }
    ),
    loadPairBuffers: vi.fn(async (pair: string) => ({
      pair,
      modelName: `model.${pair}.intgemm.alphas.bin.gz`,
      modelBuf: new ArrayBuffer(8),
      shortlistBuf: new ArrayBuffer(8),
      srcVocabBuf: new ArrayBuffer(8),
      trgVocabBuf: null,
    })),
    deletePair: vi.fn(async (pair: string) => {
      installed.delete(pair);
    }),
    getStorageSummary: vi.fn(async () => ({
      installedBytes: Array.from(installed).reduce(
        (acc, pair) =>
          acc + (SAMPLE_MANIFEST.pairs.find((x) => x.pair === pair)?.totalCompressedBytes ?? 0),
        0
      ),
      quotaBytes: 1_000_000_000,
      usageBytes: 50_000_000,
    })),
  };
  return manager as unknown as TranslationModelManager;
}

describe('useTranslationStore + manifest', () => {
  let fakeManager: TranslationModelManager;
  let fakeEngine: TranslationEngineClient;

  beforeEach(() => {
    useTranslationSettingsStore.getState().reset();
    useTranslationStore.getState().clearAllEventStates();
    useTranslationStore.setState({ manifest: null, installedModels: [], activeDownloads: {} });

    fakeManager = createFakeManager([]);
    fakeEngine = {
      translateChunks: vi.fn(async (pair, chunks) => chunks.map((c: string) => `[${pair}] ${c}`)),
      evictPair: vi.fn(async () => {}),
      terminate: vi.fn(),
    };

    __setTranslationDependenciesForTest({
      modelManager: fakeManager,
      engine: fakeEngine,
      getBrowserLanguage: () => 'en-US',
      checkSupport: () => ({ supported: true, reason: null }),
    });
  });

  it('normalizes legacy ISO codes and BCP-47 tags', () => {
    expect(normalizeLanguageCode('de-DE')).toBe('de');
    expect(normalizeLanguageCode('in')).toBe('id');
    expect(normalizeLanguageCode('iw')).toBe('he');
    expect(normalizeLanguageCode('no')).toBe('nb');
    expect(normalizeLanguageCode('zh-Hans-CN')).toBe('zh');
  });

  it('resolves direct and English-pivot plans', () => {
    const direct = resolvePlan(SAMPLE_MANIFEST, 'de', 'en');
    expect(direct?.kind).toBe('direct');

    const pivot = resolvePlan(SAMPLE_MANIFEST, 'de', 'es');
    expect(pivot?.kind).toBe('pivot');
    if (pivot?.kind === 'pivot') {
      expect(pivot.first.pair).toBe('deen');
      expect(pivot.second.pair).toBe('enes');
    }
  });

  it('prompts NEEDS_MODEL_DOWNLOAD with exact compressed size when model is missing (never silent)', async () => {
    await useTranslationStore
      .getState()
      .translate('evt1', 'Guten Morgen, ich habe heute viel Zeit', true);

    const st = useTranslationStore.getState().states['evt1'];
    expect(st.status).toBe('NEEDS_MODEL_DOWNLOAD');
    expect(st.sourceCode).toBe('de');
    expect(st.targetCode).toBe('en');
    expect(st.requiredPairs).toEqual(['deen']);
    expect(st.downloadSizeBytes).toBe(24_000_000);
    expect(fakeManager.downloadPair).not.toHaveBeenCalled();
  });

  it('auto-translate (allowDownloadPrompt=false) resets to IDLE when model is not installed', async () => {
    await useTranslationStore
      .getState()
      .translate('evt2', 'Guten Morgen, ich habe heute viel Zeit', false);

    expect(useTranslationStore.getState().states['evt2'].status).toBe('IDLE');
    expect(fakeManager.downloadPair).not.toHaveBeenCalled();
  });

  it('downloads both pivot models on confirmation and executes leg 1 then leg 2 sequentially', async () => {
    useTranslationSettingsStore.getState().setTargetLanguage('es');

    await useTranslationStore
      .getState()
      .translate('evt3', 'Guten Morgen, ich habe heute viel Zeit :fw_fire:', true);

    let st = useTranslationStore.getState().states['evt3'];
    expect(st.status).toBe('NEEDS_MODEL_DOWNLOAD');
    expect(st.requiredPairs).toEqual(['deen', 'enes']);
    expect(st.downloadSizeBytes).toBe(49_000_000);

    await useTranslationStore
      .getState()
      .confirmDownloadAndTranslate('evt3', 'Guten Morgen, ich habe heute viel Zeit :fw_fire:');

    st = useTranslationStore.getState().states['evt3'];
    expect(st.status).toBe('DONE');
    expect(st.translatedText).toBe('[enes] [deen] Guten Morgen, ich habe heute viel Zeit :fw_fire:');
    expect(fakeEngine.translateChunks).toHaveBeenCalledTimes(2);
  });

  it('reports SAME_LANGUAGE when source matches resolved target', async () => {
    await useTranslationStore
      .getState()
      .translate('evt4', 'The quick test is working really well today', true);

    expect(useTranslationStore.getState().states['evt4'].status).toBe('SAME_LANGUAGE');
  });

  it('prompts NEEDS_SOURCE_LANGUAGE when detector returns null', async () => {
    await useTranslationStore.getState().translate('evt5', 'ok', true);
    expect(useTranslationStore.getState().states['evt5'].status).toBe('NEEDS_SOURCE_LANGUAGE');
  });

  it('fails cleanly to ERROR if leg 2 of a pivot fails (never shows partial English)', async () => {
    useTranslationSettingsStore.getState().setTargetLanguage('es');
    fakeManager = createFakeManager(['deen', 'enes']);
    const failingEngine: TranslationEngineClient = {
      translateChunks: vi
        .fn()
        .mockResolvedValueOnce(['Good morning'])
        .mockRejectedValueOnce(new Error('WASM OOM on enes')),
      evictPair: vi.fn(async () => {}),
      terminate: vi.fn(),
    };
    __setTranslationDependenciesForTest({
      modelManager: fakeManager,
      engine: failingEngine,
      getBrowserLanguage: () => 'en',
      checkSupport: () => ({ supported: true, reason: null }),
    });

    await useTranslationStore
      .getState()
      .translate('evt6', 'Guten Morgen, ich habe heute viel Zeit', true);

    const st = useTranslationStore.getState().states['evt6'];
    expect(st.status).toBe('ERROR');
    expect(st.translatedText).toBe('');
    expect(st.errorMessage).toContain('WASM OOM on enes');
  });

  it('cancels between pivot leg 1 and leg 2 cleanly and resets to IDLE', async () => {
    useTranslationSettingsStore.getState().setTargetLanguage('es');
    fakeManager = createFakeManager(['deen', 'enes']);
    const cancellableEngine: TranslationEngineClient = {
      translateChunks: vi.fn(async (pair, chunks, _load, signal) => {
        if (pair === 'deen') {
          useTranslationStore.getState().cancelTranslation('evtCancel');
          expect(signal?.aborted).toBe(true);
          return ['Good morning'];
        }
        return chunks;
      }),
      evictPair: vi.fn(async () => {}),
      terminate: vi.fn(),
    };
    __setTranslationDependenciesForTest({
      modelManager: fakeManager,
      engine: cancellableEngine,
      getBrowserLanguage: () => 'en',
      checkSupport: () => ({ supported: true, reason: null }),
    });

    await useTranslationStore
      .getState()
      .translate('evtCancel', 'Guten Morgen, ich habe heute viel Zeit', true);

    expect(cancellableEngine.translateChunks).toHaveBeenCalledTimes(1);
    expect(useTranslationStore.getState().states['evtCancel'].status).toBe('IDLE');
  });

  it('toggles showingOriginal cleanly and supports cancelling Settings downloads', async () => {
    fakeManager = createFakeManager(['deen']);
    __setTranslationDependenciesForTest({
      modelManager: fakeManager,
      engine: fakeEngine,
      getBrowserLanguage: () => 'en',
      checkSupport: () => ({ supported: true, reason: null }),
    });

    await useTranslationStore
      .getState()
      .translate('evt7', 'Guten Morgen, ich habe heute viel Zeit', true);
    expect(useTranslationStore.getState().states['evt7'].showingOriginal).toBe(false);

    useTranslationStore.getState().toggleShowOriginal('evt7');
    expect(useTranslationStore.getState().states['evt7'].showingOriginal).toBe(true);
    expect(fakeEngine.translateChunks).toHaveBeenCalledTimes(1);

    useTranslationStore.setState({ activeDownloads: { enes: 0.4 } });
    useTranslationStore.getState().cancelModelDownload('enes');
    expect(useTranslationStore.getState().activeDownloads.enes).toBeUndefined();
  });
});
