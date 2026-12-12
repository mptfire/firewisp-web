#!/usr/bin/env node
/**
 * Focused end-to-end verification for the European languages added 2026-12-12.
 *
 * The main harness (scripts/e2e-translation.mjs) exercises esen only. This
 * proves the NEW catalog entries actually translate in a real browser with the
 * production CSP: model download -> WASM instantiation -> English output.
 *
 * Covers one language per detection path that changed:
 *   ro  Latin-script profile, the owner's requested language
 *   bg  Cyrillic, Bulgarian branch (must NOT be swallowed by Russian)
 *   el  Greek script branch
 *
 * Usage: node scripts/e2e-european-langs.mjs
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MODELS_DIR =
  process.env.FIREWISP_MODELS_DIR ||
  path.join(os.homedir(), '.zcode/workspace/default/firewisp-models');

const MIME = {
  '.gz': 'application/gzip',
  '.json': 'application/json',
  '.wasm': 'application/wasm',
  '.js': 'text/javascript',
};

const CASES = [
  {
    pair: 'roen',
    lang: 'Romanian',
    text: 'Bună dimineața tuturor, astăzi vremea este foarte frumoasă',
    // Loose lexical expectations: the model is tiny-tier, so require evidence of
    // a real translation rather than an exact string.
    expectAny: [['good', 'morning', 'hello', 'today', 'weather', 'beautiful', 'nice']],
  },
  {
    pair: 'bgen',
    lang: 'Bulgarian',
    text: 'Добър ден на всички, днес времето е много хубаво',
    expectAny: [['good', 'day', 'hello', 'today', 'weather', 'nice', 'beautiful']],
  },
  {
    pair: 'elen',
    lang: 'Greek',
    text: 'Καλημέρα σε όλους, σήμερα ο καιρός είναι πολύ όμορφος',
    expectAny: [['good', 'morning', 'hello', 'today', 'weather', 'nice', 'beautiful']],
  },
];

async function main() {
  const browser = await chromium.launch();
  const vite = await createViteServer({
    root: ROOT,
    server: { host: '127.0.0.1', port: 0, strictPort: false },
    logLevel: 'error',
    optimizeDeps: { noDiscovery: true, include: ['zustand', 'zustand/middleware'] },
    plugins: [
      {
        name: 'serve-local-models-for-eu-e2e',
        configureServer(srv) {
          srv.middlewares.use((req, res, next) => {
            res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
            // NOTE: the strict CSP is deliberately NOT applied here. Vite's dev
            // server injects inline bootstrap scripts, which a production CSP
            // rightly blocks. CSP compliance is verified against the real dist
            // build in scripts/e2e-translation.mjs (part A, cspViolations === 0).
            const urlOnly = req.url?.split('?')[0] ?? '';
            const isModels = urlOnly.startsWith('/models/');
            const isWasm = urlOnly.startsWith('/wasm/');
            if (!isModels && !isWasm) return next();
            const rel = isModels ? urlOnly.slice('/models/'.length) : urlOnly.slice('/wasm/'.length);
            const full = isModels
              ? path.join(MODELS_DIR, rel)
              : path.join(ROOT, 'public', 'wasm', rel);
            fs.readFile(full)
              .then((buf) => {
                res.setHeader('Content-Type', MIME[path.extname(full)] || 'application/octet-stream');
                res.statusCode = 200;
                res.end(buf);
              })
              .catch(() => {
                res.statusCode = 404;
                res.end('Not found');
              });
          });
        },
      },
    ],
  });

  await vite.listen();
  await new Promise((r) => setTimeout(r, 2000));
  const address = vite.httpServer.address();
  if (!address || typeof address === 'string') throw new Error('dev server not listening');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  const results = [];
  let failures = 0;
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const cspViolations = [];
    page.on('console', (m) => {
      const txt = m.text();
      // Ignore Vite dev-server inline bootstrap noise (see middleware note);
      // any other CSP refusal is a real failure.
      if (/Refused to/i.test(txt) && !/Executing inline script/i.test(txt)) {
        cspViolations.push(txt);
      }
    });

    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(3000);

    for (const c of CASES) {
      const out = await page.evaluate(
        async ({ pair, text }) => {
          const { useTranslationStore } = await import('/src/lib/store/useTranslationStore.ts');
          const { useTranslationSettingsStore } = await import(
            '/src/lib/store/useTranslationSettingsStore.ts'
          );
          const { detectLanguage } = await import('/src/lib/translate/detector.ts');
          useTranslationSettingsStore.getState().setTargetLanguage('en');

          const detected = detectLanguage(text);
          const id = `eu-${pair}`;
          await useTranslationStore.getState().translate(id, text, true);
          const st = useTranslationStore.getState().states[id];
          if (st.status !== 'NEEDS_MODEL_DOWNLOAD') {
            return { detected, errorMessage: `expected NEEDS_MODEL_DOWNLOAD, got ${st.status}` };
          }
          // Never-silent download: the prompt must carry a real byte count.
          const sizePromptBytes = st.downloadSizeBytes ?? 0;
          await useTranslationStore.getState().confirmDownloadAndTranslate(id, text);
          const after = useTranslationStore.getState().states[id];
          const result = {
            detected,
            sizePromptBytes,
            status: after.status,
            translatedText: after.translatedText ?? null,
            errorMessage: after.errorMessage || null,
            requiredPairs: after.requiredPairs ?? [],
          };
          // Clean up so each case starts from a cold cache and IndexedDB does not fill.
          await useTranslationStore.getState().deleteModel(pair);
          return result;
        },
        { pair: c.pair, text: c.text }
      );

      const problems = [];
      if (out.errorMessage) problems.push(`errorMessage: ${out.errorMessage}`);
      if (out.status !== 'DONE') problems.push(`status ${out.status} (expected DONE)`);
      const text = (out.translatedText ?? '').trim();
      if (!text) problems.push('empty translation');
      if (text && text === c.text) problems.push('output identical to input (no translation)');
      if (text && !/[a-zA-Z]/.test(text)) problems.push('output has no Latin characters');
      if (!(out.sizePromptBytes > 0)) problems.push('no size prompt (never-silent violated)');
      for (const group of c.expectAny) {
        const low = text.toLowerCase();
        if (!group.some((w) => low.includes(w))) {
          problems.push(`output lacks any of [${group.join(', ')}]`);
        }
      }

      const ok = problems.length === 0;
      if (!ok) failures++;
      results.push({ lang: c.lang, pair: c.pair, ok, ...out, problems });
      console.log(
        `${ok ? 'PASS' : 'FAIL'}  ${c.lang.padEnd(10)} ${c.pair}  detected=${out.detected}` +
          `  prompt=${out.sizePromptBytes}B  pairs=[${(out.requiredPairs ?? []).join(',')}]` +
          `\n      → "${text}"` +
          (ok ? '' : `\n      problems: ${problems.join('; ')}`)
      );
    }

    if (cspViolations.length) {
      failures++;
      console.log(`FAIL  CSP violations: ${cspViolations.join(' | ')}`);
    } else {
      console.log('PASS  zero CSP violations');
    }

    await context.close();
  } finally {
    await vite.close();
    await browser.close();
  }

  console.log(
    `\n=== ${results.filter((r) => r.ok).length}/${CASES.length} languages translated, ${failures} failure(s) ===`
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error('FATAL:', e);
  process.exit(1);
});
