import { DEFAULT_MANIFEST_URL, fetchManifest, requiredEntriesForPlan } from './manifest';
import type {
  DecompressedPairBuffers,
  InstalledModelInfo,
  ManifestFileEntry,
  ManifestPairEntry,
  ModelFileRole,
  StorageSummary,
  TranslationModelManifest,
  TranslationPairPlan,
} from './types';

export const TRANSLATION_DB_NAME = 'firewisp-translation-models-v1';
const DB_VERSION = 1;
const STORE_PAIRS = 'pairs';
const STORE_FILES = 'files';

interface StoredFileRecord {
  id: string; // `${pair}/${name}`
  pair: string;
  name: string;
  role: ModelFileRole;
  compressedSha256: string;
  compressedBytes: number;
  gzBytes: ArrayBuffer;
}

export async function sha256Hex(buffer: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const view = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < view.length; i++) {
    hex += view[i].toString(16).padStart(2, '0');
  }
  return hex;
}

export async function gunzipBuffer(gzBuffer: ArrayBuffer): Promise<ArrayBuffer> {
  if (typeof DecompressionStream !== 'function') {
    throw new Error('Browser lacks DecompressionStream(gzip) support');
  }
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([gzBuffer]).stream().pipeThrough(ds);
  return await new Response(stream).arrayBuffer();
}

function openDb(dbName: string): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this browser'));
      return;
    }
    const req = indexedDB.open(dbName, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PAIRS)) {
        db.createObjectStore(STORE_PAIRS, { keyPath: 'pair' });
      }
      if (!db.objectStoreNames.contains(STORE_FILES)) {
        const filesStore = db.createObjectStore(STORE_FILES, { keyPath: 'id' });
        filesStore.createIndex('byPair', 'pair', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Failed to open translation IndexedDB'));
  });
}

function reqToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed'));
  });
}

function txDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('IndexedDB transaction failed'));
    tx.onabort = () => reject(tx.error ?? new Error('IndexedDB transaction aborted'));
  });
}

export interface ModelManagerOptions {
  manifestUrl?: string;
  modelsBaseUrl?: string;
  dbName?: string;
  fetchImpl?: typeof fetch;
  onPairEvicted?: (pairId: string) => void;
}

export class TranslationModelManager {
  private readonly manifestUrl: string;
  private readonly modelsBaseUrl: string;
  private readonly dbName: string;
  private readonly fetchImpl: typeof fetch;
  private readonly onPairEvicted?: (pairId: string) => void;

  private manifestCache: TranslationModelManifest | null = null;
  private manifestPromise: Promise<TranslationModelManifest> | null = null;
  private dbPromise: Promise<IDBDatabase> | null = null;

  constructor(options: ModelManagerOptions = {}) {
    this.manifestUrl = options.manifestUrl ?? DEFAULT_MANIFEST_URL;
    this.modelsBaseUrl = (options.modelsBaseUrl ?? '/models').replace(/\/+$/, '');
    this.dbName = options.dbName ?? TRANSLATION_DB_NAME;
    this.fetchImpl = options.fetchImpl ?? fetch.bind(globalThis);
    this.onPairEvicted = options.onPairEvicted;
  }

  private getDb(): Promise<IDBDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openDb(this.dbName).catch((err) => {
        this.dbPromise = null;
        throw err;
      });
    }
    return this.dbPromise;
  }

  async getManifest(): Promise<TranslationModelManifest> {
    if (this.manifestCache) return this.manifestCache;
    if (!this.manifestPromise) {
      this.manifestPromise = fetchManifest(this.manifestUrl, this.fetchImpl)
        .then((m) => {
          this.manifestCache = m;
          return m;
        })
        .catch((err) => {
          this.manifestPromise = null;
          throw err;
        });
    }
    return this.manifestPromise;
  }

  async listInstalledModels(): Promise<InstalledModelInfo[]> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_PAIRS, 'readonly');
    const all = await reqToPromise(tx.objectStore(STORE_PAIRS).getAll());
    return (all as InstalledModelInfo[]).sort((a, b) => a.pair.localeCompare(b.pair));
  }

  async isPairInstalled(pairId: string): Promise<boolean> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_PAIRS, 'readonly');
    const rec = await reqToPromise(tx.objectStore(STORE_PAIRS).get(pairId));
    return Boolean(rec);
  }

  async missingPairs(plan: TranslationPairPlan): Promise<ManifestPairEntry[]> {
    const entries = requiredEntriesForPlan(plan);
    const missing: ManifestPairEntry[] = [];
    for (const entry of entries) {
      if (!(await this.isPairInstalled(entry.pair))) {
        missing.push(entry);
      }
    }
    return missing;
  }

  private async downloadAndVerifyFile(
    file: ManifestFileEntry,
    signal: AbortSignal | undefined,
    onBytesReceived: (deltaBytes: number) => void
  ): Promise<ArrayBuffer> {
    if (signal?.aborted) {
      throw new DOMException('Model download cancelled', 'AbortError');
    }

    const url = `${this.modelsBaseUrl}/${file.location.replace(/^\/+/, '')}`;
    const res = await this.fetchImpl(url, { signal, cache: 'no-store' });
    if (!res.ok) {
      throw new Error(`Model download failed for ${file.name} (HTTP ${res.status})`);
    }

    const contentEncoding = res.headers?.get?.('content-encoding');
    if (contentEncoding) {
      throw new Error(
        `Unexpected Content-Encoding "${contentEncoding}" on ${file.name}; cannot verify compressed SHA-256`
      );
    }

    let gzBytes: ArrayBuffer;
    if (res.body && typeof res.body.getReader === 'function') {
      const reader = res.body.getReader();
      const chunks: Uint8Array[] = [];
      let received = 0;

      const onAbort = () => {
        void reader.cancel().catch(() => {});
      };
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        while (true) {
          if (signal?.aborted) {
            throw new DOMException('Model download cancelled', 'AbortError');
          }
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            received += value.byteLength;
            onBytesReceived(value.byteLength);
          }
        }
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }

      const merged = new Uint8Array(received);
      let offset = 0;
      for (const c of chunks) {
        merged.set(c, offset);
        offset += c.byteLength;
      }
      gzBytes = merged.buffer;
    } else {
      gzBytes = await res.arrayBuffer();
      if (signal?.aborted) {
        throw new DOMException('Model download cancelled', 'AbortError');
      }
      onBytesReceived(gzBytes.byteLength);
    }

    if (gzBytes.byteLength !== file.compressedBytes) {
      throw new Error(
        `Size mismatch for ${file.name}: expected ${file.compressedBytes} B, got ${gzBytes.byteLength} B`
      );
    }

    const actualSha = await sha256Hex(gzBytes);
    if (actualSha !== file.compressedSha256) {
      throw new Error(`SHA-256 mismatch for ${file.name}`);
    }

    return gzBytes;
  }

  async downloadPair(
    pairId: string,
    onProgress?: (fraction: number) => void,
    signal?: AbortSignal
  ): Promise<InstalledModelInfo> {
    const manifest = await this.getManifest();
    const entry = manifest.pairs.find((p) => p.pair === pairId);
    if (!entry) {
      throw new Error(`Unknown translation model pair: ${pairId}`);
    }

    const totalBytes = Math.max(entry.totalCompressedBytes, 1);
    let receivedBytes = 0;
    const records: StoredFileRecord[] = [];

    for (const file of entry.files) {
      if (signal?.aborted) {
        throw new DOMException('Model download cancelled', 'AbortError');
      }
      const gzBytes = await this.downloadAndVerifyFile(file, signal, (delta) => {
        receivedBytes += delta;
        onProgress?.(Math.min(1, receivedBytes / totalBytes));
      });

      records.push({
        id: `${entry.pair}/${file.name}`,
        pair: entry.pair,
        name: file.name,
        role: file.role,
        compressedSha256: file.compressedSha256,
        compressedBytes: file.compressedBytes,
        gzBytes,
      });
    }

    if (signal?.aborted) {
      throw new DOMException('Model download cancelled', 'AbortError');
    }

    const info: InstalledModelInfo = {
      pair: entry.pair,
      source: entry.source,
      target: entry.target,
      tier: entry.tier,
      commitSha: manifest.commitSha,
      totalCompressedBytes: entry.totalCompressedBytes,
      installedAt: Date.now(),
    };

    const db = await this.getDb();
    const tx = db.transaction([STORE_FILES, STORE_PAIRS], 'readwrite');
    const filesStore = tx.objectStore(STORE_FILES);
    const pairsStore = tx.objectStore(STORE_PAIRS);
    for (const rec of records) {
      filesStore.put(rec);
    }
    pairsStore.put(info);
    await txDone(tx);

    onProgress?.(1);
    return info;
  }

  async loadPairBuffers(pairId: string): Promise<DecompressedPairBuffers> {
    const db = await this.getDb();
    const tx = db.transaction(STORE_FILES, 'readonly');
    const index = tx.objectStore(STORE_FILES).index('byPair');
    const files = (await reqToPromise(index.getAll(pairId))) as StoredFileRecord[];

    if (!files || files.length < 3) {
      throw new Error(`Model ${pairId} is not installed or incomplete`);
    }

    const byRole = new Map<ModelFileRole, StoredFileRecord>();
    for (const f of files) {
      const actualSha = await sha256Hex(f.gzBytes);
      if (actualSha !== f.compressedSha256) {
        await this.deletePair(pairId);
        throw new Error(`Cached model ${pairId} failed integrity check and was removed`);
      }
      byRole.set(f.role, f);
    }

    const modelRec = byRole.get('model');
    const shortlistRec = byRole.get('shortlist');
    const sharedVocabRec = byRole.get('vocab');
    const srcVocabRec = byRole.get('srcvocab') ?? sharedVocabRec;
    const trgVocabRec = byRole.get('trgvocab') ?? null;

    if (!modelRec || !shortlistRec || !srcVocabRec) {
      throw new Error(`Model ${pairId} missing required model/shortlist/vocab files`);
    }

    const [modelBuf, shortlistBuf, srcVocabBuf, trgVocabBuf] = await Promise.all([
      gunzipBuffer(modelRec.gzBytes),
      gunzipBuffer(shortlistRec.gzBytes),
      gunzipBuffer(srcVocabRec.gzBytes),
      trgVocabRec ? gunzipBuffer(trgVocabRec.gzBytes) : Promise.resolve(null),
    ]);

    return {
      pair: pairId,
      modelName: modelRec.name,
      modelBuf,
      shortlistBuf,
      srcVocabBuf,
      trgVocabBuf,
    };
  }

  async deletePair(pairId: string): Promise<void> {
    this.onPairEvicted?.(pairId);
    const db = await this.getDb();
    const tx = db.transaction([STORE_FILES, STORE_PAIRS], 'readwrite');
    const filesStore = tx.objectStore(STORE_FILES);
    const pairsStore = tx.objectStore(STORE_PAIRS);

    const existingKeys = await reqToPromise(filesStore.index('byPair').getAllKeys(pairId));
    for (const key of existingKeys) {
      filesStore.delete(key);
    }
    pairsStore.delete(pairId);
    await txDone(tx);
  }

  async getStorageSummary(): Promise<StorageSummary> {
    const installed = await this.listInstalledModels();
    const installedBytes = installed.reduce((acc, m) => acc + m.totalCompressedBytes, 0);
    let quotaBytes: number | null = null;
    let usageBytes: number | null = null;

    if (typeof navigator !== 'undefined' && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        quotaBytes = typeof est.quota === 'number' ? est.quota : null;
        usageBytes = typeof est.usage === 'number' ? est.usage : null;
      } catch {
        // ignore quota errors in restricted browsing modes
      }
    }

    return { installedBytes, quotaBytes, usageBytes };
  }
}
