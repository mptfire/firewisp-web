// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TranslationSection } from '../../components/settings/TranslationSection';
import { useTranslationSettingsStore } from '../store/useTranslationSettingsStore';
import {
  __setTranslationDependenciesForTest,
  useTranslationStore,
} from '../store/useTranslationStore';
import type { TranslationModelManager } from '../translate/modelManager';
import type { TranslationEngineClient } from '../translate/engineClient';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

describe('TranslationSection settings UI', () => {
  let container: HTMLDivElement;
  let root: Root;
  const deletePairMock = vi.fn(async (_pair?: string) => {});

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    deletePairMock.mockClear();
    useTranslationSettingsStore.getState().reset();
    useTranslationStore.getState().clearAllEventStates();

    let models = [
      {
        pair: 'esen',
        source: 'es',
        target: 'en',
        tier: 'v2.0',
        commitSha: 't1',
        totalCompressedBytes: 25_690_873,
        installedAt: 1700000000000,
      },
    ];

    const manager = {
      listInstalledModels: vi.fn(async () => models),
      getStorageSummary: vi.fn(async () => ({
        installedBytes: models.reduce((a, m) => a + m.totalCompressedBytes, 0),
        quotaBytes: 2_000_000_000,
        usageBytes: 25_690_873,
      })),
      deletePair: vi.fn(async (pair: string) => {
        deletePairMock(pair);
        models = models.filter((m) => m.pair !== pair);
      }),
    } as unknown as TranslationModelManager;

    const engine: TranslationEngineClient = {
      translateChunks: vi.fn(),
      evictPair: vi.fn(async () => {}),
      terminate: vi.fn(),
    };

    __setTranslationDependenciesForTest({
      modelManager: manager,
      engine,
      checkSupport: () => ({ supported: true, reason: null }),
    });
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it('renders installed models, storage total, and deletes model on click', async () => {
    await act(async () => {
      root.render(<TranslationSection />);
    });
    await flush();

    expect(container.textContent).toContain('Spanish → English');
    expect(container.textContent).toContain('24.5 MB used');

    await act(async () => {
      findButton(container, /^Delete$/)!.click();
    });
    await flush();

    expect(deletePairMock).toHaveBeenCalledWith('esen');
    expect(container.textContent).toContain('No offline models downloaded yet');
  });

  it('renders active downloads with live progress and cancels on click', async () => {
    useTranslationStore.setState({ activeDownloads: { deen: 0.42 } });

    await act(async () => {
      root.render(<TranslationSection />);
    });
    await flush();

    expect(container.textContent).toContain('German → English (42%)');

    await act(async () => {
      findButton(container, /^Cancel$/)!.click();
    });
    await flush();

    expect(useTranslationStore.getState().activeDownloads.deen).toBeUndefined();
    expect(container.textContent).not.toContain('Active downloads');
  });

  it('updates target language, disables translation + autoTranslate, and shows unsupported banner', async () => {
    useTranslationSettingsStore.getState().setAutoTranslate(true);
    useTranslationStore.setState({
      browserSupport: { supported: false, reason: 'WebAssembly SIMD missing' },
    });

    await act(async () => {
      root.render(<TranslationSection />);
    });
    await flush();

    const select = container.querySelector('#fw-translation-target-lang') as HTMLSelectElement;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!;
      setter.call(select, 'de');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(useTranslationSettingsStore.getState().targetLanguage).toBe('de');

    await act(async () => {
      findButton(container, /^Disabled$/)!.click();
    });
    expect(useTranslationSettingsStore.getState().enabled).toBe(false);
    expect(useTranslationSettingsStore.getState().autoTranslate).toBe(false);

    // Override checkSupport to verify alert banner renders after refresh
    __setTranslationDependenciesForTest({
      modelManager: {
        listInstalledModels: vi.fn(async () => []),
        getStorageSummary: vi.fn(async () => ({ installedBytes: 0, quotaBytes: null, usageBytes: null })),
      } as unknown as TranslationModelManager,
      engine: { translateChunks: vi.fn(), evictPair: vi.fn(async () => {}), terminate: vi.fn() },
      checkSupport: () => ({ supported: false, reason: 'WebAssembly SIMD missing' }),
    });
    await act(async () => {
      await useTranslationStore.getState().refreshInstalledModels();
    });

    expect(container.querySelector('[role="alert"]')?.textContent).toContain(
      'WebAssembly SIMD missing'
    );
  });
});
