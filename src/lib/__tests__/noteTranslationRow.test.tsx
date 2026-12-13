// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  NoteTranslationRow,
  useDisplayedNoteContent,
} from '../../components/translate/NoteTranslationRow';
import { useTranslationSettingsStore } from '../store/useTranslationSettingsStore';
import {
  __setTranslationDependenciesForTest,
  useTranslationStore,
} from '../store/useTranslationStore';
import type { TranslationModelManager } from '../translate/modelManager';
import type { TranslationEngineClient } from '../translate/engineClient';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const Harness: React.FC<{ eventId: string; content: string }> = ({ eventId, content }) => {
  const displayed = useDisplayedNoteContent(eventId, content);
  return (
    <div>
      <p data-testid="note-body">{displayed}</p>
      <NoteTranslationRow eventId={eventId} content={content} />
    </div>
  );
};

async function flush(): Promise<void> {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

function findButton(container: HTMLElement, pattern: RegExp): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll('button')).find((b) =>
    pattern.test(b.textContent ?? '')
  );
}

describe('NoteTranslationRow UI', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    useTranslationSettingsStore.getState().reset();
    useTranslationStore.getState().clearAllEventStates();
    useTranslationStore.setState({ manifest: null, installedModels: [], activeDownloads: {} });

    const installed = new Set<string>();
    const manager = {
      getManifest: vi.fn(async () => ({
        schemaVersion: 2,
        commitSha: 't1',
        baseUrl: 'https://firewisp.de/models',
        pairs: [
          {
            pair: 'deen',
            source: 'de',
            target: 'en',
            tier: 'v2.0',
            totalCompressedBytes: 24_693_229,
            files: [
              { name: 'lex.gz', role: 'shortlist', compressedSha256: 'a'.repeat(64), compressedBytes: 2_519_623, location: 'deen/lex.gz' },
              { name: 'model.gz', role: 'model', compressedSha256: 'b'.repeat(64), compressedBytes: 21_741_949, location: 'deen/model.gz' },
              { name: 'vocab.gz', role: 'vocab', compressedSha256: 'c'.repeat(64), compressedBytes: 431_657, location: 'deen/vocab.gz' },
            ],
          },
        ],
      })),
      missingPairs: vi.fn(async (plan) => {
        const entries = plan.kind === 'direct' ? [plan.entry] : [plan.first, plan.second];
        return entries.filter((e: { pair: string }) => !installed.has(e.pair));
      }),
      downloadPair: vi.fn(async (pair: string, onProgress?: (f: number) => void) => {
        onProgress?.(1);
        installed.add(pair);
        return {
          pair,
          source: 'de',
          target: 'en',
          tier: 'v2.0',
          commitSha: 't1',
          totalCompressedBytes: 24_693_229,
          installedAt: Date.now(),
        };
      }),
      loadPairBuffers: vi.fn(async (pair: string) => ({
        pair,
        modelName: 'model.deen.intgemm.alphas.bin.gz',
        modelBuf: new ArrayBuffer(8),
        shortlistBuf: new ArrayBuffer(8),
        srcVocabBuf: new ArrayBuffer(8),
        trgVocabBuf: null,
      })),
      listInstalledModels: vi.fn(async () => []),
      getStorageSummary: vi.fn(async () => ({ installedBytes: 0, quotaBytes: null, usageBytes: null })),
      deletePair: vi.fn(async () => {}),
    } as unknown as TranslationModelManager;

    const engine: TranslationEngineClient = {
      translateChunks: vi.fn(async (_pair, chunks) => chunks.map(() => 'Good morning everyone')),
      evictPair: vi.fn(async () => {}),
      terminate: vi.fn(),
    };

    __setTranslationDependenciesForTest({
      modelManager: manager,
      engine,
      getBrowserLanguage: () => 'en',
      checkSupport: () => ({ supported: true, reason: null }),
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('shows download confirmation modal with size, translates on confirm, and toggles original', async () => {
    await act(async () => {
      root.render(<Harness eventId="n1" content="Guten Morgen, ich habe heute viel Zeit" />);
    });

    await act(async () => {
      findButton(container, /^Translate$/)!.click();
    });
    await flush();

    expect(document.body.textContent).toContain('Download offline translation model?');
    const dlBtn = findButton(document.body, /Download \(23\.5 MB\)/);
    expect(dlBtn).toBeDefined();

    await act(async () => {
      dlBtn!.click();
    });
    await flush();

    expect(container.querySelector('[data-testid="note-body"]')?.textContent).toBe(
      'Good morning everyone'
    );

    await act(async () => {
      findButton(container, /^Show original$/i)!.click();
    });
    expect(container.querySelector('[data-testid="note-body"]')?.textContent).toBe(
      'Guten Morgen, ich habe heute viel Zeit'
    );

    await act(async () => {
      findButton(container, /^Show translation$/i)!.click();
    });
    expect(container.querySelector('[data-testid="note-body"]')?.textContent).toBe(
      'Good morning everyone'
    );
  });

  it('opens source language picker when language is undetected', async () => {
    await act(async () => {
      root.render(<Harness eventId="n2" content="ok" />);
    });

    await act(async () => {
      findButton(container, /^Translate$/)!.click();
    });
    await flush();

    expect(document.body.textContent).toContain('Choose note language');
  });

  it('allows cancelling an active translation and returns to IDLE', async () => {
    useTranslationStore.setState((s) => ({
      states: {
        ...s.states,
        nCancel: {
          status: 'TRANSLATING',
          translatedText: '',
          sourceLanguage: 'German',
          targetLanguage: 'English',
          sourceCode: 'de',
          targetCode: 'en',
          requiredPairs: [],
          downloadSizeBytes: 0,
          downloadProgress: 0,
          errorMessage: '',
          showingOriginal: false,
        },
      },
    }));

    await act(async () => {
      root.render(<Harness eventId="nCancel" content="Guten Morgen" />);
    });

    expect(container.textContent).toContain('Translating…');
    await act(async () => {
      findButton(container, /^Cancel$/)!.click();
    });

    expect(useTranslationStore.getState().states.nCancel.status).toBe('IDLE');
    expect(findButton(container, /^Translate$/)).toBeDefined();
  });

  it('hides Translate row completely when translation is disabled in settings', async () => {
    useTranslationSettingsStore.getState().setEnabled(false);
    await act(async () => {
      root.render(<Harness eventId="n3" content="Hola mundo" />);
    });

    expect(container.querySelector('[data-testid="note-translation-row-n3"]')).toBeNull();
  });
});
