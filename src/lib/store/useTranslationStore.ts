import { create } from 'zustand';
import { detectLanguage as defaultDetectLanguage } from '../translate/detector';
import {
  BergamotWorkerClient,
  checkTranslationBrowserSupport,
  type TranslationEngineClient,
} from '../translate/engineClient';
import {
  displayLanguageName,
  normalizeLanguageCode,
  resolvePlan,
} from '../translate/manifest';
import { TranslationModelManager } from '../translate/modelManager';
import { translateBatchPreservingNostrTokens } from '../translate/preprocessor';
import {
  INITIAL_TRANSLATION_STATE,
  type BrowserSupportResult,
  type InstalledModelInfo,
  type StorageSummary,
  type TranslationModelManifest,
  type TranslationPairPlan,
  type TranslationState,
} from '../translate/types';
import { useTranslationSettingsStore } from './useTranslationSettingsStore';

export interface TranslationDependencies {
  modelManager: TranslationModelManager;
  engine: TranslationEngineClient;
  detectLanguage: (text: string) => string | null;
  getBrowserLanguage: () => string;
  checkSupport: () => BrowserSupportResult;
}

function createDefaultDependencies(): TranslationDependencies {
  const engine = new BergamotWorkerClient();
  const modelManager = new TranslationModelManager({
    onPairEvicted: (pairId) => {
      void engine.evictPair(pairId);
    },
  });
  return {
    modelManager,
    engine,
    detectLanguage: defaultDetectLanguage,
    getBrowserLanguage: () =>
      (typeof navigator !== 'undefined' ? navigator.language : 'en') || 'en',
    checkSupport: checkTranslationBrowserSupport,
  };
}

let deps: TranslationDependencies = createDefaultDependencies();

export function __setTranslationDependenciesForTest(
  override: Partial<TranslationDependencies>
): void {
  deps = { ...createDefaultDependencies(), ...override };
}

const activeAbortControllers = new Map<string, AbortController>();

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError')
  );
}

export interface TranslationStore {
  states: Record<string, TranslationState>;
  installedModels: InstalledModelInfo[];
  activeDownloads: Record<string, number>; // pairId -> 0..1
  manifest: TranslationModelManifest | null;
  storageSummary: StorageSummary;
  browserSupport: BrowserSupportResult;

  refreshInstalledModels: () => Promise<void>;
  ensureManifest: () => Promise<TranslationModelManifest>;
  resolvedTargetLanguage: () => string;

  translate: (eventId: string, content: string, allowDownloadPrompt?: boolean) => Promise<void>;
  translateWithSource: (
    eventId: string,
    content: string,
    sourceCode: string,
    allowDownloadPrompt?: boolean
  ) => Promise<void>;
  requestSourceLanguageSelection: (eventId: string) => void;
  confirmDownloadAndTranslate: (eventId: string, content: string) => Promise<void>;
  cancelDownloadPrompt: (eventId: string) => void;
  cancelTranslation: (eventId: string) => void;
  toggleShowOriginal: (eventId: string) => void;

  downloadModel: (pairId: string) => Promise<void>;
  cancelModelDownload: (pairId: string) => void;
  deleteModel: (pairId: string) => Promise<void>;
  resetEvent: (eventId: string) => void;
  clearAllEventStates: () => void;
  disposeEngine: () => void;
}

export const useTranslationStore = create<TranslationStore>((set, get) => {
  const publish = (eventId: string, next: TranslationState) => {
    set((s) => ({
      states: { ...s.states, [eventId]: next },
    }));
  };

  const getEventState = (eventId: string): TranslationState =>
    get().states[eventId] ?? INITIAL_TRANSLATION_STATE;

  const runTranslation = async (
    eventId: string,
    content: string,
    plan: TranslationPairPlan,
    sourceCode: string,
    targetCode: string,
    existingController?: AbortController
  ) => {
    const controller = existingController ?? new AbortController();
    activeAbortControllers.set(eventId, controller);

    publish(eventId, {
      ...INITIAL_TRANSLATION_STATE,
      status: 'TRANSLATING',
      sourceCode,
      targetCode,
      sourceLanguage: displayLanguageName(sourceCode),
      targetLanguage: displayLanguageName(targetCode),
    });

    try {
      const translatedText = await translateBatchPreservingNostrTokens(content, async (chunks) => {
        if (controller.signal.aborted) {
          throw new DOMException('Translation cancelled', 'AbortError');
        }

        if (plan.kind === 'direct') {
          const pair = plan.entry.pair;
          return deps.engine.translateChunks(
            pair,
            chunks,
            () => deps.modelManager.loadPairBuffers(pair),
            controller.signal
          );
        }

        // Sequential English pivot: leg 1 -> check abort -> evict & load leg 2
        const firstPair = plan.first.pair;
        const secondPair = plan.second.pair;
        const englishChunks = await deps.engine.translateChunks(
          firstPair,
          chunks,
          () => deps.modelManager.loadPairBuffers(firstPair),
          controller.signal
        );

        if (controller.signal.aborted) {
          throw new DOMException('Translation cancelled', 'AbortError');
        }

        return deps.engine.translateChunks(
          secondPair,
          englishChunks,
          () => deps.modelManager.loadPairBuffers(secondPair),
          controller.signal
        );
      });

      if (controller.signal.aborted) {
        publish(eventId, INITIAL_TRANSLATION_STATE);
        return;
      }

      publish(eventId, {
        ...INITIAL_TRANSLATION_STATE,
        status: 'DONE',
        translatedText,
        sourceCode,
        targetCode,
        sourceLanguage: displayLanguageName(sourceCode),
        targetLanguage: displayLanguageName(targetCode),
        showingOriginal: false,
      });
    } finally {
      if (activeAbortControllers.get(eventId) === controller) {
        activeAbortControllers.delete(eventId);
      }
    }
  };

  const proceedWithSource = async (
    eventId: string,
    content: string,
    sourceCode: string,
    targetCode: string,
    allowDownloadPrompt: boolean
  ) => {
    if (sourceCode === targetCode) {
      publish(eventId, {
        ...INITIAL_TRANSLATION_STATE,
        status: 'SAME_LANGUAGE',
        sourceCode,
        targetCode,
        sourceLanguage: displayLanguageName(sourceCode),
        targetLanguage: displayLanguageName(targetCode),
      });
      return;
    }

    const manifest = await get().ensureManifest();
    const plan = resolvePlan(manifest, sourceCode, targetCode);
    if (!plan) {
      if (allowDownloadPrompt) {
        publish(eventId, {
          ...INITIAL_TRANSLATION_STATE,
          status: 'ERROR',
          sourceCode,
          targetCode,
          errorMessage: `Unsupported pair: ${displayLanguageName(sourceCode)} → ${displayLanguageName(targetCode)}`,
        });
      } else {
        publish(eventId, INITIAL_TRANSLATION_STATE);
      }
      return;
    }

    const missing = await deps.modelManager.missingPairs(plan);
    if (missing.length > 0) {
      if (!allowDownloadPrompt) {
        // Auto-translate invariant: NEVER prompt or silently download missing models
        publish(eventId, INITIAL_TRANSLATION_STATE);
        return;
      }
      publish(eventId, {
        ...INITIAL_TRANSLATION_STATE,
        status: 'NEEDS_MODEL_DOWNLOAD',
        sourceCode,
        targetCode,
        sourceLanguage: displayLanguageName(sourceCode),
        targetLanguage: displayLanguageName(targetCode),
        requiredPairs: missing.map((m) => m.pair),
        downloadSizeBytes: missing.reduce((acc, m) => acc + m.totalCompressedBytes, 0),
      });
      return;
    }

    await runTranslation(eventId, content, plan, sourceCode, targetCode);
  };

  const cancelForEvent = (eventId: string) => {
    const controller = activeAbortControllers.get(eventId);
    if (controller) {
      controller.abort();
      activeAbortControllers.delete(eventId);
    }
    const current = getEventState(eventId);
    if (
      current.status === 'NEEDS_MODEL_DOWNLOAD' ||
      current.status === 'DOWNLOADING_MODEL' ||
      current.status === 'NEEDS_SOURCE_LANGUAGE' ||
      current.status === 'TRANSLATING' ||
      current.status === 'IDENTIFYING_LANGUAGE' ||
      current.status === 'ERROR'
    ) {
      publish(eventId, INITIAL_TRANSLATION_STATE);
    }
  };

  return {
    states: {},
    installedModels: [],
    activeDownloads: {},
    manifest: null,
    storageSummary: { installedBytes: 0, quotaBytes: null, usageBytes: null },
    browserSupport: deps.checkSupport(),

    refreshInstalledModels: async () => {
      const [installedModels, storageSummary] = await Promise.all([
        deps.modelManager.listInstalledModels(),
        deps.modelManager.getStorageSummary(),
      ]);
      set({ installedModels, storageSummary, browserSupport: deps.checkSupport() });
    },

    ensureManifest: async () => {
      const cached = get().manifest;
      if (cached) return cached;
      const manifest = await deps.modelManager.getManifest();
      set({ manifest });
      return manifest;
    },

    resolvedTargetLanguage: () => {
      const pref = normalizeLanguageCode(useTranslationSettingsStore.getState().targetLanguage);
      if (!pref || pref === 'system') {
        return normalizeLanguageCode(deps.getBrowserLanguage()) || 'en';
      }
      return pref;
    },

    translate: async (eventId, content, allowDownloadPrompt = true) => {
      const settings = useTranslationSettingsStore.getState();
      if (!settings.enabled) return;

      const support = deps.checkSupport();
      if (!support.supported) {
        if (allowDownloadPrompt) {
          publish(eventId, {
            ...INITIAL_TRANSLATION_STATE,
            status: 'ERROR',
            errorMessage: support.reason ?? 'Translation is unavailable in this browser.',
          });
        }
        return;
      }

      const current = getEventState(eventId);
      if (
        current.status === 'IDENTIFYING_LANGUAGE' ||
        current.status === 'DOWNLOADING_MODEL' ||
        current.status === 'TRANSLATING' ||
        current.status === 'DONE'
      ) {
        return;
      }

      publish(eventId, {
        ...INITIAL_TRANSLATION_STATE,
        status: 'IDENTIFYING_LANGUAGE',
      });

      try {
        const targetCode = get().resolvedTargetLanguage();
        const sourceCode = deps.detectLanguage(content);
        if (!sourceCode) {
          if (allowDownloadPrompt) {
            publish(eventId, {
              ...INITIAL_TRANSLATION_STATE,
              status: 'NEEDS_SOURCE_LANGUAGE',
              targetCode,
              targetLanguage: displayLanguageName(targetCode),
            });
          } else {
            publish(eventId, INITIAL_TRANSLATION_STATE);
          }
          return;
        }

        await proceedWithSource(eventId, content, sourceCode, targetCode, allowDownloadPrompt);
      } catch (err) {
        if (isAbortError(err)) {
          publish(eventId, INITIAL_TRANSLATION_STATE);
          return;
        }
        publish(eventId, {
          ...INITIAL_TRANSLATION_STATE,
          status: 'ERROR',
          errorMessage: err instanceof Error ? err.message : 'Translation failed',
        });
      }
    },

    translateWithSource: async (eventId, content, sourceCode, allowDownloadPrompt = true) => {
      if (!useTranslationSettingsStore.getState().enabled) return;
      const src = normalizeLanguageCode(sourceCode);
      if (!src) return;

      const support = deps.checkSupport();
      if (!support.supported) {
        if (allowDownloadPrompt) {
          publish(eventId, {
            ...INITIAL_TRANSLATION_STATE,
            status: 'ERROR',
            errorMessage: support.reason ?? 'Translation is unavailable in this browser.',
          });
        }
        return;
      }

      try {
        const targetCode = get().resolvedTargetLanguage();
        await proceedWithSource(eventId, content, src, targetCode, allowDownloadPrompt);
      } catch (err) {
        if (isAbortError(err)) {
          publish(eventId, INITIAL_TRANSLATION_STATE);
          return;
        }
        publish(eventId, {
          ...INITIAL_TRANSLATION_STATE,
          status: 'ERROR',
          errorMessage: err instanceof Error ? err.message : 'Translation failed',
        });
      }
    },

    requestSourceLanguageSelection: (eventId) => {
      const targetCode = get().resolvedTargetLanguage();
      publish(eventId, {
        ...INITIAL_TRANSLATION_STATE,
        status: 'NEEDS_SOURCE_LANGUAGE',
        targetCode,
        targetLanguage: displayLanguageName(targetCode),
      });
    },

    confirmDownloadAndTranslate: async (eventId, content) => {
      const current = getEventState(eventId);
      const sourceCode = current.sourceCode || deps.detectLanguage(content) || '';
      const targetCode = current.targetCode || get().resolvedTargetLanguage();
      const trackedPairs: string[] = [];

      const controller = new AbortController();
      activeAbortControllers.set(eventId, controller);

      try {
        const manifest = await get().ensureManifest();
        const plan = resolvePlan(manifest, sourceCode, targetCode);
        if (!plan) {
          publish(eventId, {
            ...INITIAL_TRANSLATION_STATE,
            status: 'ERROR',
            errorMessage: 'Unsupported language pair',
          });
          return;
        }

        const missing = await deps.modelManager.missingPairs(plan);
        const totalBytes = Math.max(
          missing.reduce((acc, m) => acc + m.totalCompressedBytes, 0),
          1
        );

        let completedBytes = 0;
        for (const entry of missing) {
          trackedPairs.push(entry.pair);
          activeAbortControllers.set(`pair:${entry.pair}`, controller);

          const baseOffset = completedBytes;
          publish(eventId, {
            ...INITIAL_TRANSLATION_STATE,
            status: 'DOWNLOADING_MODEL',
            sourceCode,
            targetCode,
            sourceLanguage: displayLanguageName(sourceCode),
            targetLanguage: displayLanguageName(targetCode),
            requiredPairs: missing.map((m) => m.pair),
            downloadSizeBytes: totalBytes,
            downloadProgress: Math.min(1, Math.max(0, baseOffset / totalBytes)),
          });

          await deps.modelManager.downloadPair(
            entry.pair,
            (fraction) => {
              const agg = Math.min(
                1,
                Math.max(0, (baseOffset + fraction * entry.totalCompressedBytes) / totalBytes)
              );
              set((s) => ({
                activeDownloads: { ...s.activeDownloads, [entry.pair]: fraction },
              }));
              publish(eventId, {
                ...INITIAL_TRANSLATION_STATE,
                status: 'DOWNLOADING_MODEL',
                sourceCode,
                targetCode,
                sourceLanguage: displayLanguageName(sourceCode),
                targetLanguage: displayLanguageName(targetCode),
                requiredPairs: missing.map((m) => m.pair),
                downloadSizeBytes: totalBytes,
                downloadProgress: agg,
              });
            },
            controller.signal
          );

          activeAbortControllers.delete(`pair:${entry.pair}`);
          set((s) => {
            const next = { ...s.activeDownloads };
            delete next[entry.pair];
            return { activeDownloads: next };
          });
          completedBytes += entry.totalCompressedBytes;
        }

        await get().refreshInstalledModels();
        await runTranslation(eventId, content, plan, sourceCode, targetCode, controller);
      } catch (err) {
        for (const pair of trackedPairs) {
          activeAbortControllers.delete(`pair:${pair}`);
        }
        set((s) => {
          const next = { ...s.activeDownloads };
          for (const pair of trackedPairs) delete next[pair];
          return { activeDownloads: next };
        });
        if (isAbortError(err)) {
          publish(eventId, INITIAL_TRANSLATION_STATE);
          return;
        }
        publish(eventId, {
          ...INITIAL_TRANSLATION_STATE,
          status: 'ERROR',
          errorMessage: err instanceof Error ? err.message : 'Model download failed',
        });
      } finally {
        if (activeAbortControllers.get(eventId) === controller) {
          activeAbortControllers.delete(eventId);
        }
      }
    },

    cancelDownloadPrompt: (eventId) => cancelForEvent(eventId),
    cancelTranslation: (eventId) => cancelForEvent(eventId),

    toggleShowOriginal: (eventId) => {
      const current = getEventState(eventId);
      if (current.status !== 'DONE') return;
      publish(eventId, {
        ...current,
        showingOriginal: !current.showingOriginal,
      });
    },

    downloadModel: async (pairId) => {
      const controller = new AbortController();
      const key = `pair:${pairId}`;
      activeAbortControllers.set(key, controller);
      set((s) => ({
        activeDownloads: { ...s.activeDownloads, [pairId]: 0 },
      }));
      try {
        await deps.modelManager.downloadPair(
          pairId,
          (fraction) => {
            set((s) => ({
              activeDownloads: { ...s.activeDownloads, [pairId]: fraction },
            }));
          },
          controller.signal
        );
      } catch (err) {
        if (!isAbortError(err)) throw err;
      } finally {
        activeAbortControllers.delete(key);
        set((s) => {
          const next = { ...s.activeDownloads };
          delete next[pairId];
          return { activeDownloads: next };
        });
        await get().refreshInstalledModels();
      }
    },

    cancelModelDownload: (pairId) => {
      const key = `pair:${pairId}`;
      const controller = activeAbortControllers.get(key);
      if (controller) {
        controller.abort();
        activeAbortControllers.delete(key);
      }
      set((s) => {
        const next = { ...s.activeDownloads };
        delete next[pairId];
        return { activeDownloads: next };
      });
    },

    deleteModel: async (pairId) => {
      await deps.modelManager.deletePair(pairId);
      await get().refreshInstalledModels();
    },

    resetEvent: (eventId) => {
      publish(eventId, INITIAL_TRANSLATION_STATE);
    },

    clearAllEventStates: () => {
      for (const controller of activeAbortControllers.values()) {
        controller.abort();
      }
      activeAbortControllers.clear();
      set({ states: {}, activeDownloads: {} });
    },

    disposeEngine: () => {
      deps.engine.terminate();
    },
  };
});
