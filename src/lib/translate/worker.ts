/// <reference lib="webworker" />
import type { DecompressedPairBuffers, WorkerRequest, WorkerResponse } from './types';

interface AlignedMemoryHandle {
  getByteArrayView(): Uint8Array;
  delete(): void;
}

interface AlignedMemoryListHandle {
  push_back(mem: AlignedMemoryHandle): void;
  delete(): void;
}

interface VectorStringHandle {
  push_back(s: string): void;
  delete(): void;
}

interface VectorResponseOptionsHandle {
  push_back(opt: { qualityScores: boolean; alignment: boolean; html: boolean }): void;
  delete(): void;
}

interface ResponseVectorHandle {
  size(): number;
  get(idx: number): { getTranslatedText(): string };
  delete(): void;
}

interface BergamotModule {
  AlignedMemory: new (size: number, alignment: number) => AlignedMemoryHandle;
  AlignedMemoryList: new () => AlignedMemoryListHandle;
  VectorString: new () => VectorStringHandle;
  VectorResponseOptions: new () => VectorResponseOptionsHandle;
  // Ratified P1 ABI fix (translations-wasm v3.0 / Bergamot v0.6.0):
  // TranslationModel ctor is (srcLang, tgtLang, config, model, lex, vocabList, qualityModel).
  TranslationModel: new (
    srcLang: string,
    tgtLang: string,
    config: string,
    modelMem: AlignedMemoryHandle,
    shortlistMem: AlignedMemoryHandle,
    vocabList: AlignedMemoryListHandle,
    qualityModel: null
  ) => { delete(): void };
  BlockingService: new (cfg: { cacheSize: number }) => {
    translate(
      model: { delete(): void },
      input: VectorStringHandle,
      options: VectorResponseOptionsHandle
    ): ResponseVectorHandle;
    delete(): void;
  };
}

interface LoadedPair {
  pair: string;
  model: { delete(): void };
  ownedMemories: Array<{ delete(): void }>;
}

const WASM_JS_URL = '/wasm/bergamot/bergamot-translator.js';
const WASM_BIN_URL = '/wasm/bergamot/bergamot-translator.wasm';

let modulePromise: Promise<BergamotModule> | null = null;
let service: InstanceType<BergamotModule['BlockingService']> | null = null;
// Strict single-model residency ceiling (protects mobile Safari RAM)
let activePair: LoadedPair | null = null;
const cancelledIds = new Set<string>();

function buildConfigYaml(modelName: string): string {
  const gemmPrecision = modelName.includes('alphas') ? 'int8shiftAlphaAll' : 'int8shiftAll';
  return [
    'beam-size: 1',
    'normalize: 1.0',
    'word-penalty: 0',
    'max-length-break: 128',
    'mini-batch-words: 1024',
    'workspace: 128',
    'max-length-factor: 2.0',
    'skip-cost: true',
    'cpu-threads: 0',
    'quiet: true',
    'quiet-translation: true',
    `gemm-precision: ${gemmPrecision}`,
    'alignment: soft',
  ].join('\n');
}

async function ensureModule(): Promise<BergamotModule> {
  if (!modulePromise) {
    modulePromise = (async () => {
      const [glueMod, wasmRes] = await Promise.all([
        import(/* @vite-ignore */ WASM_JS_URL),
        fetch(WASM_BIN_URL),
      ]);
      if (!wasmRes.ok) {
        throw new Error(`Failed to fetch Bergamot WASM (HTTP ${wasmRes.status})`);
      }
      const wasmBinary = await wasmRes.arrayBuffer();
      // Ratified P1 fix: prefer the v3.0-era factory symbol, keep legacy fallbacks.
      const loadFactory = glueMod.loadBergamot ?? glueMod.loadEmscriptenGlue ?? glueMod.default;
      if (typeof loadFactory !== 'function') {
        throw new Error('Invalid bergamot-translator.js module export');
      }

      const mod = await new Promise<BergamotModule>((resolve, reject) => {
        const cfg: Record<string, unknown> = {
          wasmBinary,
          print: () => {},
          printErr: () => {},
          onAbort: (reason: unknown) =>
            reject(new Error(`Bergamot WASM abort: ${String(reason)}`)),
          onRuntimeInitialized: () => resolve(cfg as unknown as BergamotModule),
        };
        const maybePromise = loadFactory(cfg);
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(resolve, reject);
        }
      });

      service = new mod.BlockingService({ cacheSize: 0 });
      return mod;
    })().catch((err) => {
      modulePromise = null;
      service = null;
      throw err;
    });
  }
  return modulePromise;
}

function evictActivePair(): void {
  if (!activePair) return;
  try {
    activePair.model.delete();
  } catch {
    // ignore double-free
  }
  for (const mem of activePair.ownedMemories) {
    try {
      mem.delete();
    } catch {
      // ignore
    }
  }
  activePair = null;
}

function toAligned(mod: BergamotModule, buffer: ArrayBuffer, alignment: number): AlignedMemoryHandle {
  const view = new Uint8Array(buffer);
  const mem = new mod.AlignedMemory(view.byteLength, alignment);
  mem.getByteArrayView().set(view);
  return mem;
}

function loadPair(mod: BergamotModule, buffers: DecompressedPairBuffers): LoadedPair {
  evictActivePair();
  const ownedMemories: Array<{ delete(): void }> = [];
  try {
    const modelMem = toAligned(mod, buffers.modelBuf, 256);
    ownedMemories.push(modelMem);

    const shortlistMem = toAligned(mod, buffers.shortlistBuf, 64);
    ownedMemories.push(shortlistMem);

    const vocabList = new mod.AlignedMemoryList();
    ownedMemories.push(vocabList);

    const srcMem = toAligned(mod, buffers.srcVocabBuf, 64);
    ownedMemories.push(srcMem);
    vocabList.push_back(srcMem);

    const trgMem = toAligned(mod, buffers.trgVocabBuf ?? buffers.srcVocabBuf, 64);
    ownedMemories.push(trgMem);
    vocabList.push_back(trgMem);

    // Ratified P1 ABI fix: 7-param v3.0 ctor; all 40 manifest pairs are 2+2-char
    // pair IDs, so slicing the pair ID matches the manifest deterministically.
    const srcLang = buffers.pair.slice(0, 2);
    const tgtLang = buffers.pair.slice(2, 4);
    const config = buildConfigYaml(buffers.modelName);
    const model = new mod.TranslationModel(
      srcLang,
      tgtLang,
      config,
      modelMem,
      shortlistMem,
      vocabList,
      null
    );
    activePair = { pair: buffers.pair, model, ownedMemories };
    return activePair;
  } catch (err) {
    for (const mem of ownedMemories) {
      try {
        mem.delete();
      } catch {
        // ignore
      }
    }
    throw err;
  }
}

async function handleMessage(req: WorkerRequest): Promise<WorkerResponse> {
  if (req.type === 'cancel') {
    cancelledIds.add(req.targetId);
    return { id: req.id, ok: true };
  }

  if (req.type === 'hasPair') {
    return { id: req.id, ok: true, loaded: activePair?.pair === req.pair };
  }

  if (req.type === 'evict') {
    if (!req.pair || activePair?.pair === req.pair) {
      evictActivePair();
    }
    return { id: req.id, ok: true };
  }

  if (req.type === 'translate') {
    if (cancelledIds.delete(req.id)) {
      return { id: req.id, ok: false, error: 'Translation cancelled', cancelled: true };
    }

    const mod = await ensureModule();
    if (!service) throw new Error('Bergamot service failed to initialize');

    if (cancelledIds.delete(req.id)) {
      return { id: req.id, ok: false, error: 'Translation cancelled', cancelled: true };
    }

    if (activePair?.pair !== req.pair) {
      if (!req.buffers) {
        throw new Error(`Model ${req.pair} not loaded in worker and no buffers supplied`);
      }
      loadPair(mod, req.buffers);
    }

    const loaded = activePair!;
    const out: string[] = [];

    // Translate line-by-line within the loaded pair so cancellation can short-circuit multi-line notes
    for (const chunk of req.chunks) {
      if (cancelledIds.delete(req.id)) {
        return { id: req.id, ok: false, error: 'Translation cancelled', cancelled: true };
      }

      const messages = new mod.VectorString();
      const options = new mod.VectorResponseOptions();
      try {
        messages.push_back(chunk);
        options.push_back({ qualityScores: false, alignment: false, html: false });
        const responses = service.translate(loaded.model, messages, options);
        try {
          out.push(responses.size() > 0 ? responses.get(0).getTranslatedText() : '');
        } finally {
          responses.delete();
        }
      } finally {
        messages.delete();
        options.delete();
      }
    }

    if (cancelledIds.delete(req.id)) {
      return { id: req.id, ok: false, error: 'Translation cancelled', cancelled: true };
    }

    return { id: req.id, ok: true, translations: out };
  }

  return { id: (req as { id: string }).id, ok: false, error: 'Unknown worker message' };
}

self.onmessage = async (event: MessageEvent<WorkerRequest>) => {
  const req = event.data;
  try {
    const response = await handleMessage(req);
    self.postMessage(response);
  } catch (err) {
    self.postMessage({
      id: req.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    } satisfies WorkerResponse);
  }
};
