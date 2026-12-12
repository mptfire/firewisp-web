async function sha256Hex(arrayBuffer) {
  const hashBuf = await crypto.subtle.digest('SHA-256', arrayBuffer);
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function gunzip(arrayBuffer) {
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([arrayBuffer]).stream().pipeThrough(ds);
  return await new Response(stream).arrayBuffer();
}

async function fetchAndVerifyPair(manifest, pairId) {
  const entry = manifest.pairs.find((p) => p.pair === pairId);
  if (!entry) throw new Error(`Pair ${pairId} missing in manifest`);

  const files = {};
  for (const f of entry.files) {
    const res = await fetch(`/models/${f.location}`);
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${f.location}`);
    const contentEncoding = res.headers.get('content-encoding');
    if (contentEncoding) {
      throw new Error(
        `Unexpected Content-Encoding "${contentEncoding}" on ${f.location} — breaks compressedSha256 verification`
      );
    }
    const gzBuf = await res.arrayBuffer();
    if (gzBuf.byteLength !== f.compressedBytes) {
      throw new Error(`Size mismatch for ${f.name}: expected ${f.compressedBytes}, got ${gzBuf.byteLength}`);
    }
    const sha = await sha256Hex(gzBuf);
    if (sha !== f.compressedSha256) {
      throw new Error(`SHA-256 mismatch for ${f.name}: expected ${f.compressedSha256}, got ${sha}`);
    }
    files[f.role] = { name: f.name, buf: await gunzip(gzBuf) };
  }
  return files;
}

function runWorkerTest(worker, payload) {
  return new Promise((resolve, reject) => {
    const id = crypto.randomUUID();
    const onMsg = (ev) => {
      if (ev.data.id !== id) return;
      worker.removeEventListener('message', onMsg);
      if (ev.data.ok) resolve(ev.data.result);
      else reject(new Error(ev.data.error));
    };
    worker.addEventListener('message', onMsg);
    const transfers = [payload.modelBuf, payload.shortlistBuf, payload.srcVocabBuf];
    if (payload.trgVocabBuf) transfers.push(payload.trgVocabBuf);
    worker.postMessage({ id, type: 'test-pair', payload }, transfers);
  });
}

async function main() {
  const statusEl = document.getElementById('status');
  const report = { ok: false, pairs: {}, capabilities: {}, error: null };
  try {
    report.capabilities = {
      wasm: typeof WebAssembly === 'object',
      decompressionStream: typeof DecompressionStream === 'function',
      worker: typeof Worker === 'function',
      indexedDB: typeof indexedDB !== 'undefined',
      crossOriginIsolated: self.crossOriginIsolated,
    };

    const manifestRes = await fetch('/models/manifest.json');
    if (!manifestRes.ok) throw new Error(`Manifest HTTP ${manifestRes.status}`);
    const manifest = await manifestRes.json();

    const worker = new Worker(new URL('./spike-worker.js', import.meta.url), { type: 'module' });

    const cases = [
      {
        pair: 'esen',
        input: 'Buenos días a todos, hoy hace muy buen tiempo en Berlín.',
        expectRegex: /good morning|berlin|weather/i,
      },
      {
        pair: 'enja',
        input: 'Good morning everyone, today is a beautiful day.',
        expectRegex: /[\u3040-\u30FF\u4E00-\u9FFF]{3,}/,
      },
    ];

    for (const c of cases) {
      const files = await fetchAndVerifyPair(manifest, c.pair);
      const srcVocabBuf = files.srcvocab ? files.srcvocab.buf : files.vocab.buf;
      const trgVocabBuf = files.trgvocab ? files.trgvocab.buf : null;
      const res = await runWorkerTest(worker, {
        modelBuf: files.model.buf,
        shortlistBuf: files.shortlist.buf,
        srcVocabBuf,
        trgVocabBuf,
        modelName: files.model.name,
        srcLang: manifest.pairs.find((p) => p.pair === c.pair)?.source ?? c.pair.slice(0, 2),
        tgtLang: manifest.pairs.find((p) => p.pair === c.pair)?.target ?? c.pair.slice(2, 4),
        input: c.input,
      });
      if (!c.expectRegex.test(res.output)) {
        throw new Error(`Translation quality gate failed for ${c.pair}: got "${res.output}"`);
      }
      report.pairs[c.pair] = {
        input: c.input,
        output: res.output,
        timingsMs: res.timingsMs,
        wasmHeapBytes: res.wasmHeapBytes,
        jsHeapUsedBytes: performance.memory?.usedJSHeapSize ?? null,
      };
    }

    worker.terminate();
    report.ok = true;
  } catch (err) {
    report.error = err?.stack ?? String(err);
  }

  window.__B0_SPIKE_REPORT__ = report;
  statusEl.textContent = JSON.stringify(report, null, 2);
}

main();
