import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TranslationModelManager,
  sha256Hex,
} from '../translate/modelManager';
import type { TranslationModelManifest } from '../translate/types';

async function gzipBytes(text: string): Promise<ArrayBuffer> {
  const cs = new CompressionStream('gzip');
  const stream = new Blob([new TextEncoder().encode(text)]).stream().pipeThrough(cs);
  return await new Response(stream).arrayBuffer();
}

/**
 * Minimal zero-dependency in-memory IndexedDB shim so modelManager tests run
 * deterministically in Vitest without requiring fake-indexeddb.
 */
function createMemoryIndexedDB(): IDBFactory {
  const databases = new Map<
    string,
    Map<string, { keyPath: string; rows: Map<string, Record<string, unknown>>; indexes: Map<string, string> }>
  >();

  function makeReq<T>(executor: () => T): IDBRequest<T> {
    const req = {
      result: undefined as unknown as T,
      error: null as DOMException | null,
      onsuccess: null as ((this: IDBRequest<T>, ev: Event) => unknown) | null,
      onerror: null as ((this: IDBRequest<T>, ev: Event) => unknown) | null,
    };
    queueMicrotask(() => {
      try {
        req.result = executor();
        req.onsuccess?.call(req as unknown as IDBRequest<T>, new Event('success'));
      } catch (err) {
        req.error = err instanceof DOMException ? err : new DOMException(String(err));
        req.onerror?.call(req as unknown as IDBRequest<T>, new Event('error'));
      }
    });
    return req as unknown as IDBRequest<T>;
  }

  return {
    open(name: string) {
      let stores = databases.get(name);
      const isNew = !stores;
      if (!stores) {
        stores = new Map();
        databases.set(name, stores);
      }

      const db = {
        objectStoreNames: {
          contains: (s: string) => stores!.has(s),
        },
        createObjectStore: (storeName: string, opts: { keyPath: string }) => {
          const storeObj = {
            keyPath: opts.keyPath,
            rows: new Map<string, Record<string, unknown>>(),
            indexes: new Map<string, string>(),
          };
          stores!.set(storeName, storeObj);
          return {
            createIndex: (idxName: string, keyPath: string) => {
              storeObj.indexes.set(idxName, keyPath);
            },
          };
        },
        transaction: (storeNames: string | string[]) => {
          const tx = {
            error: null as DOMException | null,
            oncomplete: null as (() => void) | null,
            onerror: null as (() => void) | null,
            onabort: null as (() => void) | null,
            objectStore: (sName: string) => {
              const store = stores!.get(sName)!;
              return {
                put: (val: Record<string, unknown>) =>
                  makeReq(() => {
                    const key = String(val[store.keyPath]);
                    store.rows.set(key, val);
                    return key;
                  }),
                get: (key: string) => makeReq(() => store.rows.get(String(key))),
                getAll: () => makeReq(() => Array.from(store.rows.values())),
                delete: (key: string) =>
                  makeReq(() => {
                    store.rows.delete(String(key));
                    return undefined;
                  }),
                index: (idxName: string) => {
                  const idxKey = store.indexes.get(idxName)!;
                  return {
                    getAll: (match: string) =>
                      makeReq(() =>
                        Array.from(store.rows.values()).filter((r) => String(r[idxKey]) === match)
                      ),
                    getAllKeys: (match: string) =>
                      makeReq(() =>
                        Array.from(store.rows.entries())
                          .filter(([, r]) => String(r[idxKey]) === match)
                          .map(([k]) => k)
                      ),
                  };
                },
              };
            },
          };
          void storeNames;
          // Shim timing fix (bounded): completion must fire in a macrotask so that
          // requests issued after an awaited intermediate request (e.g. deletePair's
          // delete() calls following getAllKeys) are issued before completion.
          // A double-microtask schedule fires before those continuations run.
          setTimeout(() => {
            tx.oncomplete?.();
          }, 0);
          return tx as unknown as IDBTransaction;
        },
      };

      const openReq = {
        result: db,
        error: null,
        onupgradeneeded: null as (() => void) | null,
        onsuccess: null as (() => void) | null,
        onerror: null as (() => void) | null,
      };
      queueMicrotask(() => {
        if (isNew) openReq.onupgradeneeded?.();
        openReq.onsuccess?.();
      });
      return openReq as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

describe('TranslationModelManager', () => {
  const originalIndexedDB = globalThis.indexedDB;
  let dbCounter = 0;

  beforeEach(() => {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: createMemoryIndexedDB(),
      configurable: true,
      writable: true,
    });
  });

  afterEach(() => {
    Object.defineProperty(globalThis, 'indexedDB', {
      value: originalIndexedDB,
      configurable: true,
      writable: true,
    });
  });

  async function buildFixturePair(pair: string, splitVocab: boolean) {
    const modelGz = await gzipBytes(`MODEL-${pair}`);
    const lexGz = await gzipBytes(`LEX-${pair}`);
    const srcVocabGz = await gzipBytes(`SRCVOCAB-${pair}`);
    const trgVocabGz = splitVocab ? await gzipBytes(`TRGVOCAB-${pair}`) : null;

    const files = [
      {
        name: `lex.50.50.${pair}.s2t.bin.gz`,
        role: 'shortlist' as const,
        compressedSha256: await sha256Hex(lexGz),
        compressedBytes: lexGz.byteLength,
        location: `${pair}/lex.50.50.${pair}.s2t.bin.gz`,
        bytes: lexGz,
      },
      {
        name: `model.${pair}.intgemm.alphas.bin.gz`,
        role: 'model' as const,
        compressedSha256: await sha256Hex(modelGz),
        compressedBytes: modelGz.byteLength,
        location: `${pair}/model.${pair}.intgemm.alphas.bin.gz`,
        bytes: modelGz,
      },
      ...(splitVocab && trgVocabGz
        ? [
            {
              name: `srcvocab.${pair}.spm.gz`,
              role: 'srcvocab' as const,
              compressedSha256: await sha256Hex(srcVocabGz),
              compressedBytes: srcVocabGz.byteLength,
              location: `${pair}/srcvocab.${pair}.spm.gz`,
              bytes: srcVocabGz,
            },
            {
              name: `trgvocab.${pair}.spm.gz`,
              role: 'trgvocab' as const,
              compressedSha256: await sha256Hex(trgVocabGz),
              compressedBytes: trgVocabGz.byteLength,
              location: `${pair}/trgvocab.${pair}.spm.gz`,
              bytes: trgVocabGz,
            },
          ]
        : [
            {
              name: `vocab.${pair}.spm.gz`,
              role: 'vocab' as const,
              compressedSha256: await sha256Hex(srcVocabGz),
              compressedBytes: srcVocabGz.byteLength,
              location: `${pair}/vocab.${pair}.spm.gz`,
              bytes: srcVocabGz,
            },
          ]),
    ];

    const manifest: TranslationModelManifest = {
      schemaVersion: 2,
      commitSha: 'fixture-sha',
      baseUrl: 'https://firewisp.de/models',
      pairs: [
        {
          pair,
          source: pair.slice(0, 2),
          target: pair.slice(2, 4),
          tier: 'v2.0',
          totalCompressedBytes: files.reduce((a, f) => a + f.compressedBytes, 0),
          files: files.map(({ bytes: _b, ...meta }) => meta),
        },
      ],
    };

    const byUrl = new Map<string, ArrayBuffer>();
    for (const f of files) {
      byUrl.set(`/models/${f.location}`, f.bytes);
    }
    return { manifest, byUrl };
  }

  it('downloads, verifies SHA-256, commits atomically, reports progress, and loads decompressed buffers', async () => {
    const { manifest, byUrl } = await buildFixturePair('esen', false);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/models/manifest.json') {
        return new Response(JSON.stringify(manifest), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }
      const buf = byUrl.get(url);
      if (!buf) return new Response('Not found', { status: 404 });
      return new Response(buf.slice(0), {
        status: 200,
        headers: { 'content-type': 'application/gzip' },
      });
    });

    const manager = new TranslationModelManager({
      dbName: `test-db-${++dbCounter}`,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    const progressValues: number[] = [];
    const info = await manager.downloadPair('esen', (f) => progressValues.push(f));
    expect(info.pair).toBe('esen');
    expect(progressValues.at(-1)).toBe(1);
    expect(await manager.isPairInstalled('esen')).toBe(true);

    const installed = await manager.listInstalledModels();
    expect(installed).toHaveLength(1);
    expect(installed[0].totalCompressedBytes).toBe(manifest.pairs[0].totalCompressedBytes);

    const bufs = await manager.loadPairBuffers('esen');
    expect(new TextDecoder().decode(bufs.modelBuf)).toBe('MODEL-esen');
    expect(new TextDecoder().decode(bufs.shortlistBuf)).toBe('LEX-esen');
    expect(new TextDecoder().decode(bufs.srcVocabBuf)).toBe('SRCVOCAB-esen');
    expect(bufs.trgVocabBuf).toBeNull();
  });

  it('supports split srcvocab + trgvocab pairs (e.g. enja)', async () => {
    const { manifest, byUrl } = await buildFixturePair('enja', true);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/models/manifest.json') {
        return new Response(JSON.stringify(manifest), { status: 200 });
      }
      return new Response(byUrl.get(url)!.slice(0), { status: 200 });
    });

    const manager = new TranslationModelManager({
      dbName: `test-db-${++dbCounter}`,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await manager.downloadPair('enja');
    const bufs = await manager.loadPairBuffers('enja');
    expect(new TextDecoder().decode(bufs.srcVocabBuf)).toBe('SRCVOCAB-enja');
    expect(bufs.trgVocabBuf).not.toBeNull();
    expect(new TextDecoder().decode(bufs.trgVocabBuf!)).toBe('TRGVOCAB-enja');
  });

  it('rejects SHA-256 mismatch and leaves zero records in IndexedDB', async () => {
    const { manifest, byUrl } = await buildFixturePair('esen', false);
    const tampered = new Uint8Array(byUrl.get('/models/esen/model.esen.intgemm.alphas.bin.gz')!.slice(0));
    tampered[0] ^= 0xff;
    byUrl.set('/models/esen/model.esen.intgemm.alphas.bin.gz', tampered.buffer);

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/models/manifest.json') return new Response(JSON.stringify(manifest), { status: 200 });
      return new Response(byUrl.get(url)!.slice(0), { status: 200 });
    });

    const manager = new TranslationModelManager({
      dbName: `test-db-${++dbCounter}`,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(manager.downloadPair('esen')).rejects.toThrow(/SHA-256 mismatch/);
    expect(await manager.isPairInstalled('esen')).toBe(false);
    expect(await manager.listInstalledModels()).toHaveLength(0);
  });

  it('rejects responses carrying Content-Encoding header', async () => {
    const { manifest, byUrl } = await buildFixturePair('esen', false);
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/models/manifest.json') return new Response(JSON.stringify(manifest), { status: 200 });
      return new Response(byUrl.get(url)!.slice(0), {
        status: 200,
        headers: { 'content-encoding': 'gzip' },
      });
    });

    const manager = new TranslationModelManager({
      dbName: `test-db-${++dbCounter}`,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(manager.downloadPair('esen')).rejects.toThrow(/Content-Encoding/);
    expect(await manager.isPairInstalled('esen')).toBe(false);
  });

  it('aborts cleanly on AbortController signal and commits nothing', async () => {
    const { manifest, byUrl } = await buildFixturePair('esen', false);
    const controller = new AbortController();
    let fileCalls = 0;

    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/models/manifest.json') return new Response(JSON.stringify(manifest), { status: 200 });
      fileCalls++;
      if (fileCalls === 2) controller.abort();
      return new Response(byUrl.get(url)!.slice(0), { status: 200 });
    });

    const manager = new TranslationModelManager({
      dbName: `test-db-${++dbCounter}`,
      fetchImpl: fetchMock as unknown as typeof fetch,
    });

    await expect(manager.downloadPair('esen', undefined, controller.signal)).rejects.toMatchObject({
      name: 'AbortError',
    });
    expect(await manager.isPairInstalled('esen')).toBe(false);
  });

  it('deletes installed pair, frees storage accounting, and notifies onPairEvicted', async () => {
    const { manifest, byUrl } = await buildFixturePair('esen', false);
    const evicted: string[] = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === '/models/manifest.json') return new Response(JSON.stringify(manifest), { status: 200 });
      return new Response(byUrl.get(url)!.slice(0), { status: 200 });
    });

    const manager = new TranslationModelManager({
      dbName: `test-db-${++dbCounter}`,
      fetchImpl: fetchMock as unknown as typeof fetch,
      onPairEvicted: (p) => evicted.push(p),
    });

    await manager.downloadPair('esen');
    expect((await manager.getStorageSummary()).installedBytes).toBe(
      manifest.pairs[0].totalCompressedBytes
    );

    await manager.deletePair('esen');
    expect(evicted).toEqual(['esen']);
    expect(await manager.isPairInstalled('esen')).toBe(false);
    expect((await manager.getStorageSummary()).installedBytes).toBe(0);
  });
});
