#!/usr/bin/env node
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium, firefox } from 'playwright';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const MODELS_DIR = process.env.FIREWISP_MODELS_DIR || path.join(os.homedir(), '.zcode/workspace/default/firewisp-models');
const USE_LIVE_MODELS = process.argv.includes('--live');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json; charset=utf-8',
  '.gz': 'application/gzip',
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer(async (req, res) => {
      const urlPath = new URL(req.url, 'http://127.0.0.1').pathname;
      res.setHeader(
        'Content-Security-Policy',
        "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self' wss: https:"
      );
      res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
      res.setHeader('X-Content-Type-Options', 'nosniff');

      try {
        if (urlPath.startsWith('/models/') && USE_LIVE_MODELS) {
          const upstream = await fetch(`https://firewisp.de${urlPath}`);
          res.statusCode = upstream.status;
          res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/octet-stream');
          const buf = Buffer.from(await upstream.arrayBuffer());
          res.end(buf);
          return;
        }

        let filePath;
        if (urlPath.startsWith('/models/')) {
          filePath = path.join(MODELS_DIR, urlPath.slice('/models/'.length));
        } else if (urlPath.startsWith('/wasm/')) {
          filePath = path.join(ROOT, 'public', urlPath);
        } else {
          const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
          filePath = path.join(ROOT, 'scripts/b0-spike', rel);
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

async function runBrowser(name, launcher, baseUrl) {
  const browser = await launcher.launch({ headless: true });
  const page = await browser.newPage();
  const cspViolations = [];
  const consoleErrors = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  await page.addInitScript(() => {
    window.__CSP_VIOLATIONS__ = [];
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__CSP_VIOLATIONS__.push({
        blockedURI: e.blockedURI,
        violatedDirective: e.violatedDirective,
      });
    });
  });

  await page.goto(`${baseUrl}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__B0_SPIKE_REPORT__), { timeout: 60_000 });

  const report = await page.evaluate(() => window.__B0_SPIKE_REPORT__);
  const violations = await page.evaluate(() => window.__CSP_VIOLATIONS__);
  cspViolations.push(...violations);
  await browser.close();

  return { browser: name, report, cspViolations, consoleErrors };
}

async function main() {
  const { server, baseUrl } = await startServer();
  try {
    const results = [];
    results.push(await runBrowser('chromium', chromium, baseUrl));
    results.push(await runBrowser('firefox', firefox, baseUrl));

    console.log(JSON.stringify(results, null, 2));

    const allPassed = results.every(
      (r) => r.report?.ok === true && r.cspViolations.length === 0 && r.consoleErrors.length === 0
    );
    if (!allPassed) {
      console.error('B0 SPIKE: NO-GO');
      process.exit(1);
    }
    console.log('B0 SPIKE: GO');
  } finally {
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
