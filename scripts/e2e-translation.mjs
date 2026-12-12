#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { chromium } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const MODELS_DIR =
  process.env.FIREWISP_MODELS_DIR ||
  path.join(os.homedir(), '.zcode/workspace/default/firewisp-models');

// Mirrors the production firewisp.de CSP (verified live 2026-12-12) plus exactly
// the one staged Phase C addition: 'wasm-unsafe-eval' in script-src.
const CSP_HEADER =
  "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data: blob:; media-src 'self' https: blob:; connect-src 'self' wss: https:; font-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-src https://www.youtube-nocookie.com; frame-ancestors 'none'; upgrade-insecure-requests";

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.gz': 'application/gzip',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
};

function startDistServer() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;
      res.setHeader('Content-Security-Policy', CSP_HEADER);
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      try {
        let filePath;
        if (urlPath.startsWith('/models/')) {
          filePath = path.join(MODELS_DIR, urlPath.slice('/models/'.length));
        } else {
          filePath = path.join(DIST_DIR, urlPath === '/' ? 'index.html' : urlPath);
          try {
            const stat = await fs.stat(filePath);
            if (stat.isDirectory()) filePath = path.join(DIST_DIR, 'index.html');
          } catch {
            if (
              urlPath.startsWith('/wasm/') ||
              urlPath.startsWith('/emotes/') ||
              urlPath.startsWith('/models/')
            ) {
              res.statusCode = 404;
              res.end('Not found');
              return;
            }
            filePath = path.join(DIST_DIR, 'index.html');
          }
        }

        const data = await fs.readFile(filePath);
        const ext = path.extname(filePath);
        res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
        res.statusCode = 200;
        res.end(data);
      } catch {
        res.statusCode = 404;
        res.end('Not found');
      }
    });

    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

async function findFirstEmotePath() {
  const emotesDir = path.join(DIST_DIR, 'emotes');
  try {
    const entries = await fs.readdir(emotesDir);
    const img = entries.find((f) => /\.(png|webp|gif|svg)$/i.test(f));
    return img ? `/emotes/${img}` : null;
  } catch {
    return null;
  }
}

async function runPartADistChecks(browser) {
  const { server, baseUrl } = await startDistServer();
  try {
    const context = await browser.newContext();
    const page = await context.newPage();

    const modelRequests = [];
    const wasmRequests = [];
    page.on('request', (req) => {
      const p = new URL(req.url()).pathname;
      if (p.startsWith('/models/')) modelRequests.push(p);
      if (p.startsWith('/wasm/')) wasmRequests.push(p);
    });

    await page.addInitScript(() => {
      window.__CSP_VIOLATIONS__ = [];
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__CSP_VIOLATIONS__.push(e.violatedDirective);
      });
    });

    // Bounded harness fix: the built app opens relay WebSockets and loads external
    // media, so networkidle never settles. Boot-request capture is already attached;
    // use domcontentloaded + settle window instead.
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
    await page.waitForTimeout(5000);
    if (modelRequests.length !== 0 || wasmRequests.length !== 0) {
      throw new Error(
        `Cold-boot lazy-load violated: models=${modelRequests.length}, wasm=${wasmRequests.length}`
      );
    }

    const manifestCheck = await page.evaluate(async () => {
      const r = await fetch('/models/manifest.json');
      const j = await r.json();
      const pairs = j.pairs ?? [];
      // Structural integrity is a stronger guarantee than a hard-coded count:
      // every pair must carry >=3 files, each with a valid SHA-256 and size.
      const malformed = pairs.filter(
        (p) =>
          !Array.isArray(p.files) ||
          p.files.length < 3 ||
          p.files.some(
            (f) => !/^[0-9a-f]{64}$/.test(f.compressedSha256 ?? '') || !(f.compressedBytes > 0)
          )
      ).map((p) => p.pair);
      return {
        status: r.status,
        ct: r.headers.get('content-type'),
        schemaVersion: j.schemaVersion,
        pairs: pairs.length,
        malformed,
        ids: pairs.map((p) => p.pair),
      };
    });
    if (
      manifestCheck.status !== 200 ||
      !String(manifestCheck.ct ?? '').includes('application/json') ||
      manifestCheck.schemaVersion !== 2 ||
      manifestCheck.pairs < 75 ||
      manifestCheck.malformed.length !== 0 ||
      // esen is exercised below; roen proves the 2026-12 European batch is wired.
      !manifestCheck.ids.includes('esen') ||
      !manifestCheck.ids.includes('roen')
    ) {
      throw new Error(`Manifest check failed: ${JSON.stringify(manifestCheck)}`);
    }

    const gzCheck = await page.evaluate(async () => {
      const r = await fetch('/models/esen/vocab.esen.spm.gz', { method: 'HEAD' });
      return {
        status: r.status,
        ct: r.headers.get('content-type'),
        ce: r.headers.get('content-encoding'),
      };
    });
    if (gzCheck.status !== 200 || gzCheck.ce !== null) {
      throw new Error(`Model .gz header check failed: ${JSON.stringify(gzCheck)}`);
    }

    const emotePath = await findFirstEmotePath();
    let emoteCheck = null;
    if (emotePath) {
      emoteCheck = await page.evaluate(async (ep) => {
        const r = await fetch(ep);
        return { path: ep, status: r.status, ct: r.headers.get('content-type') };
      }, emotePath);
      if (emoteCheck.status !== 200 || !String(emoteCheck.ct).startsWith('image/')) {
        throw new Error(`Emote endpoint regression: ${JSON.stringify(emoteCheck)}`);
      }
    }

    const cspViolations = await page.evaluate(() => window.__CSP_VIOLATIONS__);
    if (cspViolations.length > 0) {
      throw new Error(`CSP violations on dist boot: ${cspViolations.join(', ')}`);
    }

    await context.close();
    return {
      coldBootModelFetches: modelRequests.length,
      coldBootWasmFetches: wasmRequests.length,
      manifestCheck,
      gzCheck,
      emoteCheck,
      cspViolations: 0,
    };
  } finally {
    server.close();
  }
}

async function runPartBLifecycleE2E(browser) {
  const vite = await createViteServer({
    root: ROOT,
    // Bind IPv4 loopback explicitly: default Vite binds ::1 (IPv6), which the
    // 127.0.0.1 base URL cannot reach (ECONNREFUSED).
    server: { host: '127.0.0.1', port: 0, strictPort: false },
    logLevel: 'error',
    // Bounded fix: the dep scanner races server startup in this environment and
    // crashes the dev server before listen completes. Disable discovery and
    // pre-bundle only the bare specifier the translation module graph needs
    // (zustand). The e2e evaluates /src/lib/... modules directly; the app's own
    // boot graph is irrelevant to the lifecycle assertions.
    optimizeDeps: {
      noDiscovery: true,
      include: ['zustand', 'zustand/middleware'],
    },
    plugins: [
      {
        name: 'serve-local-models-for-e2e',
        configureServer(srv) {
          srv.middlewares.use((req, res, next) => {
            res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
            // Serve /models/* from the local mirror AND /wasm/* from public/wasm.
            // Vite dev refuses dynamic import() of /public files, while production
            // serves them as static modules — mirror production here.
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
                const ext = path.extname(full);
                res.setHeader('Content-Type', MIME[ext] || 'application/octet-stream');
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
  // Vite may restart once after listen (inline optimizeDeps change closes the first
  // instance); settle and re-read the live server address before driving it.
  await new Promise((r) => setTimeout(r, 2000));
  const address = vite.httpServer.address();
  if (!address || typeof address === 'string' || !vite.httpServer.listening) {
    throw new Error(`Vite dev server not listening after settle: ${JSON.stringify(address)}`);
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const context = await browser.newContext();
    const page = await context.newPage();

    // Step 1: Load app, verify prompt (never silent), confirm download + translate real esen
    await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });

    const step1 = await page.evaluate(async () => {
      const { useTranslationStore } = await import('/src/lib/store/useTranslationStore.ts');
      const { useTranslationSettingsStore } = await import(
        '/src/lib/store/useTranslationSettingsStore.ts'
      );
      useTranslationSettingsStore.getState().reset();
      useTranslationSettingsStore.getState().setTargetLanguage('en');

      const note = 'Buenos días a todos, hoy hace muy buen tiempo :fw_fire:';
      await useTranslationStore.getState().translate('e2e-1', note, true);
      const beforeConfirm = useTranslationStore.getState().states['e2e-1'];

      if (beforeConfirm.status !== 'NEEDS_MODEL_DOWNLOAD') {
        throw new Error(`Expected NEEDS_MODEL_DOWNLOAD, got ${beforeConfirm.status}`);
      }

      await useTranslationStore.getState().confirmDownloadAndTranslate('e2e-1', note);
      const afterConfirm = useTranslationStore.getState().states['e2e-1'];
      const installed = useTranslationStore.getState().installedModels;
      const storage = useTranslationStore.getState().storageSummary;
      return { beforeConfirm, afterConfirm, installed, storage };
    });

    if (step1.afterConfirm.status !== 'DONE') {
      throw new Error(`Online translate failed: ${JSON.stringify(step1.afterConfirm)}`);
    }
    if (!step1.afterConfirm.translatedText.includes(':fw_fire:')) {
      throw new Error(`:fw_fire: emote token lost: "${step1.afterConfirm.translatedText}"`);
    }
    if (!/good morning|weather|everyone/i.test(step1.afterConfirm.translatedText)) {
      throw new Error(`Unexpected esen translation: "${step1.afterConfirm.translatedText}"`);
    }
    if (!step1.installed.some((m) => m.pair === 'esen')) {
      throw new Error('esen not recorded in installedModels');
    }

    // Step 2: Reload page, block /models/* network calls (simulating offline model cache hit), translate again
    await page.reload({ waitUntil: 'domcontentloaded' });

    let offlineModelNetworkCalls = 0;
    await page.route('**/models/**', (route) => {
      offlineModelNetworkCalls++;
      return route.abort('internetdisconnected');
    });

    const step2 = await page.evaluate(async () => {
      const { useTranslationStore } = await import('/src/lib/store/useTranslationStore.ts');
      const { useTranslationSettingsStore } = await import(
        '/src/lib/store/useTranslationSettingsStore.ts'
      );
      useTranslationSettingsStore.getState().setTargetLanguage('en');
      await useTranslationStore.getState().refreshInstalledModels();

      const note2 = 'Hola amigos, gracias por todo #nostr';
      const { TranslationModelManager } = await import('/src/lib/translate/modelManager.ts');
      const { BergamotWorkerClient } = await import('/src/lib/translate/engineClient.ts');
      const { translateBatchPreservingNostrTokens } = await import(
        '/src/lib/translate/preprocessor.ts'
      );

      const mgr = new TranslationModelManager();
      const installedAfterReload = await mgr.listInstalledModels();
      const client = new BergamotWorkerClient();
      const translatedOffline = await translateBatchPreservingNostrTokens(note2, (chunks) =>
        client.translateChunks('esen', chunks, () => mgr.loadPairBuffers('esen'))
      );
      client.terminate();

      // Step 3: Delete esen and confirm storage drops to 0
      await useTranslationStore.getState().deleteModel('esen');
      const installedAfterDelete = await mgr.listInstalledModels();
      const storageAfterDelete = await mgr.getStorageSummary();

      return {
        installedAfterReload,
        translatedOffline,
        installedAfterDelete,
        storageAfterDelete,
      };
    });

    if (offlineModelNetworkCalls !== 0) {
      throw new Error(`Offline cache hit made ${offlineModelNetworkCalls} network calls to /models/`);
    }
    if (!step2.translatedOffline.includes('#nostr') || !/hello|thank/i.test(step2.translatedOffline)) {
      throw new Error(`Offline translation failed: "${step2.translatedOffline}"`);
    }
    if (step2.installedAfterDelete.length !== 0 || step2.storageAfterDelete.installedBytes !== 0) {
      throw new Error(`Delete failed: ${JSON.stringify(step2)}`);
    }

    await context.close();
    return {
      onlineTranslation: step1.afterConfirm.translatedText,
      installedBytesAfterDownload: step1.storage.installedBytes,
      offlineTranslation: step2.translatedOffline,
      offlineModelNetworkCalls,
      installedBytesAfterDelete: step2.storageAfterDelete.installedBytes,
    };
  } finally {
    await vite.close();
  }
}

async function main() {
  const browser = await chromium.launch({ headless: true });
  try {
    const partA = await runPartADistChecks(browser);
    const partB = await runPartBLifecycleE2E(browser);
    console.log(JSON.stringify({ ok: true, partA, partB }, null, 2));
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
