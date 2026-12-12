import loadEmscriptenGlue from '/wasm/bergamot/bergamot-translator.js';

let bergamot = null;
let service = null;

async function ensureEngine() {
  if (bergamot && service) return;
  const wasmRes = await fetch('/wasm/bergamot/bergamot-translator.wasm');
  if (!wasmRes.ok) throw new Error(`Failed to fetch WASM: ${wasmRes.status}`);
  const wasmBinary = await wasmRes.arrayBuffer();

  bergamot = await new Promise((resolve, reject) => {
    const mod = {
      wasmBinary,
      print: () => {},
      printErr: (msg) => console.warn('[bergamot]', msg),
      onAbort: (reason) => reject(new Error(`WASM abort: ${reason}`)),
      onRuntimeInitialized: () => resolve(mod),
    };
    const result = loadEmscriptenGlue(mod);
    if (result && typeof result.then === 'function') {
      result.then(resolve, reject);
    }
  });

  service = new bergamot.BlockingService({ cacheSize: 0 });
}

function toAlignedMemory(buffer, alignment) {
  const bytes = new Uint8Array(buffer);
  const mem = new bergamot.AlignedMemory(bytes.byteLength, alignment);
  mem.getByteArrayView().set(bytes);
  return mem;
}

function buildConfigYaml(hasAlphas) {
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
    `gemm-precision: ${hasAlphas ? 'int8shiftAlphaAll' : 'int8shiftAll'}`,
    'alignment: soft',
  ].join('\n');
}

self.onmessage = async (ev) => {
  const { id, type, payload } = ev.data;
  try {
    if (type === 'test-pair') {
      const t0 = performance.now();
      await ensureEngine();
      const tEngine = performance.now();

      const { modelBuf, shortlistBuf, srcVocabBuf, trgVocabBuf, modelName, srcLang, tgtLang, input } = payload;
      const modelMem = toAlignedMemory(modelBuf, 256);
      const shortlistMem = toAlignedMemory(shortlistBuf, 64);
      const vocabList = new bergamot.AlignedMemoryList();
      const srcMem = toAlignedMemory(srcVocabBuf, 64);
      vocabList.push_back(srcMem);
      let trgMem = null;
      if (trgVocabBuf) {
        trgMem = toAlignedMemory(trgVocabBuf, 64);
        vocabList.push_back(trgMem);
      } else {
        // Shared vocab: push identical copy as target vocab
        trgMem = toAlignedMemory(srcVocabBuf, 64);
        vocabList.push_back(trgMem);
      }

      const config = buildConfigYaml(modelName.includes('alphas'));
      // Bounded ABI fix (translations-wasm v3.0 / Bergamot v0.6.0): ctor is now
      // (sourceLanguage, targetLanguage, config, model, lex, vocabList, qualityModel)
      // per Mozilla's reference caller at build commit eea6e5a8. The v2.x 5-param
      // form (config, model, lex, vocabList, qualityModel) no longer binds.
      const model = new bergamot.TranslationModel(
        srcLang,
        tgtLang,
        config,
        modelMem,
        shortlistMem,
        vocabList,
        null
      );
      const tModel = performance.now();

      const messages = new bergamot.VectorString();
      const options = new bergamot.VectorResponseOptions();
      messages.push_back(input);
      options.push_back({ qualityScores: false, alignment: false, html: false });

      const responses = service.translate(model, messages, options);
      const output = responses.get(0).getTranslatedText();
      const tTrans = performance.now();

      // Explicit C++ heap cleanup
      responses.delete();
      messages.delete();
      options.delete();
      model.delete();
      vocabList.delete();
      modelMem.delete();
      shortlistMem.delete();
      srcMem.delete();
      if (trgMem) trgMem.delete();

      self.postMessage({
        id,
        ok: true,
        result: {
          output,
          timingsMs: {
            engineInit: Math.round(tEngine - t0),
            modelLoad: Math.round(tModel - tEngine),
            translate: Math.round(tTrans - tModel),
          },
          wasmHeapBytes: bergamot.HEAPU8?.byteLength ?? null,
        },
      });
    }
  } catch (err) {
    self.postMessage({ id, ok: false, error: err?.message ?? String(err) });
  }
};
