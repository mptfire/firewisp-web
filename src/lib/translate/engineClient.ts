import type {
  BrowserSupportResult,
  DecompressedPairBuffers,
  WorkerRequest,
  WorkerResponse,
} from './types';

// Minimal valid WASM module containing a 128-bit v128.const SIMD instruction
const WASM_SIMD_PROBE = new Uint8Array([
  0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00,
  0x01, 0x05, 0x01, 0x60, 0x00, 0x01, 0x7b,
  0x03, 0x02, 0x01, 0x00,
  0x0a, 0x0a, 0x01, 0x08, 0x00, 0x41, 0x00, 0xfd, 0x0f, 0x00, 0x00, 0x0b,
]);

const DEFAULT_IDLE_EVICT_MS = 60_000;

export function checkTranslationBrowserSupport(): BrowserSupportResult {
  if (typeof WebAssembly !== 'object' || typeof WebAssembly.validate !== 'function') {
    return { supported: false, reason: 'WebAssembly is not supported in this browser.' };
  }
  if (!WebAssembly.validate(WASM_SIMD_PROBE)) {
    return { supported: false, reason: 'WebAssembly SIMD is required for offline translation.' };
  }
  if (typeof Worker !== 'function') {
    return { supported: false, reason: 'Web Workers are not available in this browser.' };
  }
  if (typeof DecompressionStream !== 'function') {
    return { supported: false, reason: 'Gzip DecompressionStream is not supported in this browser.' };
  }
  if (typeof indexedDB === 'undefined') {
    return { supported: false, reason: 'IndexedDB storage is unavailable (private browsing?).' };
  }
  if (typeof crypto === 'undefined' || !crypto.subtle) {
    return { supported: false, reason: 'Web Crypto API is required to verify model checksums.' };
  }
  return { supported: true, reason: null };
}

export interface TranslationEngineClient {
  translateChunks(
    pair: string,
    chunks: string[],
    loadBuffers: () => Promise<DecompressedPairBuffers>,
    signal?: AbortSignal
  ): Promise<string[]>;
  evictPair(pair?: string): Promise<void>;
  terminate(): void;
}

export class BergamotWorkerClient implements TranslationEngineClient {
  private readonly idleEvictMs: number;
  private worker: Worker | null = null;
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private inFlightCount = 0;
  private pending = new Map<
    string,
    { resolve: (res: WorkerResponse) => void; reject: (err: Error) => void }
  >();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(idleEvictMs: number = DEFAULT_IDLE_EVICT_MS) {
    this.idleEvictMs = idleEvictMs;
  }

  private clearIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  private scheduleIdleEviction(): void {
    this.clearIdleTimer();
    if (this.idleEvictMs <= 0 || !this.worker || this.inFlightCount > 0) return;
    this.idleTimer = setTimeout(() => {
      if (this.inFlightCount === 0 && this.worker) {
        // Release full WASM linear memory back to browser (critical for mobile Safari)
        this.terminate();
      }
    }, this.idleEvictMs);
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      // Non-inlined same-origin module worker (complies with worker-src 'self')
      this.worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
        const msg = ev.data;
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        this.pending.delete(msg.id);
        if (msg.ok) {
          entry.resolve(msg);
        } else if (msg.cancelled) {
          entry.reject(new DOMException(msg.error || 'Translation cancelled', 'AbortError'));
        } else {
          entry.reject(new Error(msg.error));
        }
      };
      this.worker.onerror = (ev) => {
        const err = new Error(ev.message || 'Translation worker crashed');
        for (const [, entry] of this.pending) {
          entry.reject(err);
        }
        this.pending.clear();
        this.clearIdleTimer();
        this.worker?.terminate();
        this.worker = null;
      };
    }
    return this.worker;
  }

  private post(req: WorkerRequest, transfers: Transferable[] = []): Promise<WorkerResponse> {
    const worker = this.ensureWorker();
    return new Promise((resolve, reject) => {
      this.pending.set(req.id, { resolve, reject });
      worker.postMessage(req, transfers);
    });
  }

  translateChunks(
    pair: string,
    chunks: string[],
    loadBuffers: () => Promise<DecompressedPairBuffers>,
    signal?: AbortSignal
  ): Promise<string[]> {
    if (signal?.aborted) {
      return Promise.reject(new DOMException('Translation cancelled', 'AbortError'));
    }

    const transId = crypto.randomUUID();
    const onAbort = () => {
      if (this.worker) {
        this.worker.postMessage({
          id: crypto.randomUUID(),
          type: 'cancel',
          targetId: transId,
        } satisfies WorkerRequest);
      }
    };
    signal?.addEventListener('abort', onAbort, { once: true });

    const task = this.queue.then(async () => {
      this.clearIdleTimer();
      this.inFlightCount++;
      try {
        if (signal?.aborted) {
          throw new DOMException('Translation cancelled', 'AbortError');
        }

        const checkRes = await this.post({
          id: crypto.randomUUID(),
          type: 'hasPair',
          pair,
        });

        let buffers: DecompressedPairBuffers | undefined;
        const transfers: Transferable[] = [];
        if (!checkRes.ok || !checkRes.loaded) {
          buffers = await loadBuffers();
          if (signal?.aborted) {
            throw new DOMException('Translation cancelled', 'AbortError');
          }
          transfers.push(buffers.modelBuf, buffers.shortlistBuf, buffers.srcVocabBuf);
          if (buffers.trgVocabBuf) transfers.push(buffers.trgVocabBuf);
        }

        const res = await this.post(
          { id: transId, type: 'translate', pair, chunks, buffers },
          transfers
        );
        if (!res.ok || !res.translations) {
          throw new Error(res.ok ? 'Empty translation response' : res.error);
        }
        return res.translations;
      } finally {
        signal?.removeEventListener('abort', onAbort);
        this.inFlightCount--;
        this.scheduleIdleEviction();
      }
    });

    this.queue = task.catch(() => {});
    return task;
  }

  async evictPair(pair?: string): Promise<void> {
    if (!this.worker) return;
    await this.post({ id: crypto.randomUUID(), type: 'evict', pair });
  }

  terminate(): void {
    this.clearIdleTimer();
    if (!this.worker) return;
    this.worker.terminate();
    this.worker = null;
    for (const [, entry] of this.pending) {
      entry.reject(new Error('Translation worker terminated'));
    }
    this.pending.clear();
  }
}
