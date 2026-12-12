#!/usr/bin/env node
/**
 * Fetches Mozilla Firefox Translations' production Bergamot WASM binary from
 * Mozilla Remote Settings (`translations-wasm`) and matching Emscripten JS glue
 * from an immutable mozilla-firefox/firefox commit, verifies SHA-256 + CSP safety,
 * and writes public/wasm/bergamot/{bergamot-translator.wasm,bergamot-translator.js,PROVENANCE.json,LICENSE.MPL-2.0.txt}.
 *
 * Usage:
 *   node scripts/fetch-bergamot-wasm.mjs [--firefox-commit <40-hex-sha>]
 */
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const OUT_DIR = path.resolve(__dirname, '../public/wasm/bergamot');

const RS_BASE = 'https://firefox.settings.services.mozilla.com/v1';
const WASM_RECORDS_URL = `${RS_BASE}/buckets/main/collections/translations-wasm/records`;
const FIREFOX_REPO = 'mozilla-firefox/firefox';
const GLUE_REPO_PATH = 'toolkit/components/translations/bergamot-translator/bergamot-translator.js';
const MPL2_URL = 'https://www.mozilla.org/media/MPL/2.0/index.f75d2927d3c1.txt';

function getCliArg(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx === -1 || idx + 1 >= process.argv.length) return null;
  return process.argv[idx + 1];
}

function sha256Hex(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function parseVersion(ver) {
  return String(ver || '0')
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
}

function cmpVersion(a, b) {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  const len = Math.max(va.length, vb.length);
  for (let i = 0; i < len; i++) {
    const diff = (va[i] ?? 0) - (vb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

async function fetchBuffer(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'firewisp-web-bergamot-vendor/1.1' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching ${url}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

async function resolveFirefoxCommitSha(pinnedArg) {
  if (pinnedArg) {
    if (!/^[0-9a-f]{40}$/i.test(pinnedArg)) {
      throw new Error(`Invalid --firefox-commit SHA: ${pinnedArg}`);
    }
    return pinnedArg.toLowerCase();
  }

  // Reuse existing PROVENANCE.json pin if already vendored
  try {
    const existing = JSON.parse(await fs.readFile(path.join(OUT_DIR, 'PROVENANCE.json'), 'utf8'));
    if (existing?.jsGlue?.commitSha && /^[0-9a-f]{40}$/i.test(existing.jsGlue.commitSha)) {
      return existing.jsGlue.commitSha.toLowerCase();
    }
  } catch {
    // first fetch
  }

  const apiUrl = `https://api.github.com/repos/${FIREFOX_REPO}/commits?path=${encodeURIComponent(
    GLUE_REPO_PATH
  )}&per_page=1`;
  const res = await fetchBuffer(apiUrl);
  const commits = JSON.parse(res.toString('utf8'));
  const sha = commits?.[0]?.sha;
  if (!sha || !/^[0-9a-f]{40}$/i.test(sha)) {
    throw new Error(`Could not resolve pinned commit SHA for ${GLUE_REPO_PATH}`);
  }
  return sha.toLowerCase();
}

async function main() {
  await fs.mkdir(OUT_DIR, { recursive: true });

  const rootJson = JSON.parse((await fetchBuffer(`${RS_BASE}/`)).toString('utf8'));
  const attBase = rootJson.capabilities.attachments.base_url.replace(/\/+$/, '');

  const records = JSON.parse((await fetchBuffer(WASM_RECORDS_URL)).toString('utf8')).data ?? [];
  const candidates = records.filter(
    (r) =>
      r.name === 'bergamot-translator' &&
      r.attachment?.location &&
      r.attachment?.hash &&
      (!r.filter_expression || !String(r.filter_expression).includes('false'))
  );

  if (candidates.length === 0) {
    throw new Error('No bergamot-translator records found in Mozilla Remote Settings translations-wasm');
  }

  candidates.sort((a, b) => cmpVersion(b.version, a.version));
  const selected = candidates[0];
  const wasmUrl = `${attBase}/${selected.attachment.location.replace(/^\/+/, '')}`;
  const wasmBuf = await fetchBuffer(wasmUrl);

  const actualWasmSha = sha256Hex(wasmBuf);
  const expectedWasmSha = String(selected.attachment.hash).toLowerCase();
  if (actualWasmSha !== expectedWasmSha) {
    throw new Error(`WASM SHA-256 mismatch: expected ${expectedWasmSha}, got ${actualWasmSha}`);
  }

  const commitSha = await resolveFirefoxCommitSha(getCliArg('--firefox-commit'));
  const glueUrl = `https://raw.githubusercontent.com/${FIREFOX_REPO}/${commitSha}/${GLUE_REPO_PATH}`;
  let glueText = (await fetchBuffer(glueUrl)).toString('utf8');

  if (/\beval\s*\(/.test(glueText)) {
    throw new Error('SECURITY/CSP BLOCKER: bergamot-translator.js contains eval()');
  }
  // Bounded fix (upstream symbol drift): Mozilla renamed the Emscripten factory
  // loadEmscriptenGlue → loadBergamot when the glue moved to
  // toolkit/components/translations/bergamot-translator/. Detect whichever factory
  // symbol the vendored glue actually defines; intent (CSP-safe factory export) unchanged.
  const factorySymbol = glueText.includes('function loadBergamot')
    ? 'loadBergamot'
    : glueText.includes('function loadEmscriptenGlue')
      ? 'loadEmscriptenGlue'
      : null;
  if (!factorySymbol) {
    throw new Error(
      `Glue mismatch at ${commitSha}: no loadBergamot/loadEmscriptenGlue factory in ${GLUE_REPO_PATH}`
    );
  }

  if (!glueText.includes(`export { ${factorySymbol} }`)) {
    glueText += `\nexport { ${factorySymbol} };\nexport default ${factorySymbol};\n`;
  }

  // Bounded strict-mode patch: exportAsmFunctions() declares `var global_object = this;`
  // and assigns asm exports (e.g. ___wasm_call_ctors) onto it. In an ES module worker
  // (strict mode) `this` is undefined at call time → "Cannot set properties of undefined".
  // Bind it to globalThis explicitly; behaviour identical to Mozilla's sloppy-mode load.
  const EXPORT_ASM_SNIPPET = 'var global_object = this;';
  if (glueText.includes(EXPORT_ASM_SNIPPET)) {
    glueText = glueText.replace(
      EXPORT_ASM_SNIPPET,
      'var global_object = typeof globalThis !== "undefined" ? globalThis : this;'
    );
  }

  const glueBuf = Buffer.from(glueText, 'utf8');
  const licenseBuf = await fetchBuffer(MPL2_URL);

  await fs.writeFile(path.join(OUT_DIR, 'bergamot-translator.wasm'), wasmBuf);
  await fs.writeFile(path.join(OUT_DIR, 'bergamot-translator.js'), glueBuf);
  await fs.writeFile(path.join(OUT_DIR, 'LICENSE.MPL-2.0.txt'), licenseBuf);

  const provenance = {
    fetchedAt: new Date().toISOString(),
    license: 'MPL-2.0',
    wasm: {
      remoteSettingsId: selected.id,
      version: selected.version,
      fxVersion: selected.fx_release ?? null,
      url: wasmUrl,
      bytes: wasmBuf.byteLength,
      sha256: actualWasmSha,
    },
    jsGlue: {
      repo: FIREFOX_REPO,
      path: GLUE_REPO_PATH,
      commitSha,
      url: glueUrl,
      bytes: glueBuf.byteLength,
      sha256: sha256Hex(glueBuf),
      factorySymbol,
    },
  };

  await fs.writeFile(
    path.join(OUT_DIR, 'PROVENANCE.json'),
    JSON.stringify(provenance, null, 2) + '\n',
    'utf8'
  );

  console.log('Vendored Bergamot WASM successfully:');
  console.log(JSON.stringify(provenance, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
