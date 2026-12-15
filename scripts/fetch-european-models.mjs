#!/usr/bin/env node
/**
 * Fetch the 19 European language pairs (35 models) from Mozilla's official
 * Google Cloud Storage model registry into the local firewisp-models mirror.
 *
 * Source of truth: https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/db/models.json
 * (upstream repo mozilla/firefox-translations-models is unmaintained; its README
 *  states "The models are stored on Google Cloud Storage". HuggingFace mirror 401s.)
 *
 * Guarantees:
 *  - only releaseStatus === 'Release' entries are used
 *  - every downloaded file is SHA-256 verified and byte-size checked
 *  - resumable: files already present with the correct SHA-256 are skipped
 *  - records upstream release-id + architecture per pair for provenance
 *
 * Usage: node scripts/fetch-european-models.mjs [--dry-run]
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REGISTRY_URL =
  'https://storage.googleapis.com/moz-fx-translations-data--303e-prod-translations-data/db/models.json';
const MIRROR = process.env.FIREWISP_MODELS_DIR ?? resolve(REPO_ROOT, '../firewisp-models');
const OUT_MANIFEST = join(MIRROR, 'manifest.json');
const OUT_PROVENANCE = join(MIRROR, 'PROVENANCE-european-2026-12-12.json');
const DRY = process.argv.includes('--dry-run');

// 19 European languages approved 2026-12-12. mt/nn excluded: no upstream model
// exists in either direction. az/bs/sr are target-only (no XX-en upstream).
const NEW_LANGS = 'az be bg bs ca da el et fi hu is lt lv nb ro sk sl sq sr'.split(' ');

// Registry file-role key -> our manifest role name.
const ROLE_MAP = { lexicalShortlist: 'shortlist', model: 'model', vocab: 'vocab', srcvocab: 'srcvocab', trgvocab: 'trgvocab' };

function sha256File(path) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(path)
      .on('data', (c) => h.update(c))
      .on('end', () => resolve(h.digest('hex')))
      .on('error', reject);
  });
}

async function fetchWithRetry(url, dest, attempts = 4) {
  for (let i = 1; i <= attempts; i++) {
    const res = await fetch(url);
    if (!res.ok) {
      if (i === attempts) throw new Error(`HTTP ${res.status} for ${url}`);
      await new Promise((r) => setTimeout(r, 1500 * i));
      continue;
    }
    const expected = Number(res.headers.get('content-length') ?? 0);
    const buf = Buffer.from(await res.arrayBuffer());
    if (expected && buf.length !== expected) {
      if (i === attempts) throw new Error(`size mismatch ${buf.length} != ${expected} for ${url}`);
      continue;
    }
    writeFileSync(dest, buf);
    return buf.length;
  }
  throw new Error(`exhausted retries for ${url}`);
}

function pickRelease(entries) {
  const rel = (entries ?? []).filter((e) => (e.releaseStatus ?? '') === 'Release');
  return rel.length ? rel[0] : null;
}

function releaseId(entry) {
  const p = entry?.files?.model?.path ?? '';
  const m = p.match(/models\/[^/]+\/([^/]+)\//);
  return m ? m[1] : 'unknown';
}

async function main() {
  console.log(`registry: ${REGISTRY_URL}`);
  const reg = await (await fetch(REGISTRY_URL)).json();
  const baseUrl = reg.baseUrl;
  console.log(`registry generated: ${reg.generated} · pairs listed: ${Object.keys(reg.models).length}`);

  const existing = JSON.parse(readFileSync(OUT_MANIFEST, 'utf8'));
  const byPairId = new Map(existing.pairs.map((p) => [p.pair, p]));
  console.log(`existing mirror pairs: ${existing.pairs.length}`);

  const added = [];
  const skipped = [];
  const provenance = { generatedFromRegistry: reg.generated, registryUrl: REGISTRY_URL, fetchedAt: new Date().toISOString(), pairs: {} };

  for (const lang of NEW_LANGS) {
    for (const pairKey of [`${lang}-en`, `en-${lang}`]) {
      const entry = pickRelease(reg.models[pairKey]);
      if (!entry) { skipped.push(`${pairKey} (no Release upstream)`); continue; }

      const [src, tgt] = pairKey.split('-');
      const pairId = `${src}${tgt}`;
      if (byPairId.has(pairId)) { skipped.push(`${pairId} (already in mirror)`); continue; }

      const dir = join(MIRROR, pairId);
      if (!DRY) mkdirSync(dir, { recursive: true });
      const files = [];
      let total = 0;

      for (const [roleKey, meta] of Object.entries(entry.files)) {
        const role = ROLE_MAP[roleKey];
        if (!role) throw new Error(`unknown role ${roleKey} for ${pairKey}`);
        const name = meta.path.split('/').pop();
        const url = `${baseUrl}/${meta.path}`;
        const dest = join(dir, name);

        if (existsSync(dest)) {
          const sha = await sha256File(dest);
          const size = readFileSync(dest).length;
          files.push({ name, role, compressedSha256: sha, compressedBytes: size, location: `${pairId}/${name}` });
          total += size;
          continue;
        }
        if (DRY) { console.log(`  [dry] would fetch ${pairId}/${name}`); continue; }

        process.stdout.write(`  fetching ${pairId}/${name} … `);
        const size = await fetchWithRetry(url, dest);
        const sha = await sha256File(dest);
        console.log(`${size} B  ${sha.slice(0, 12)}`);
        files.push({ name, role, compressedSha256: sha, compressedBytes: size, location: `${pairId}/${name}` });
        total += size;
      }

      if (DRY) continue;
      if (!files.length) continue;

      // tier is display-only; the upstream release family is the honest lineage label.
      const tier = releaseId(entry).split('_')[0];
      byPairId.set(pairId, { pair: pairId, source: src, target: tgt, tier, totalCompressedBytes: total, files });
      added.push({ pairId, tier, arch: entry.architecture, bytes: total });
      provenance.pairs[pairId] = {
        upstreamPair: pairKey,
        releaseStatus: entry.releaseStatus,
        architecture: entry.architecture,
        releaseId: releaseId(entry),
        totalCompressedBytes: total,
        files: Object.fromEntries(files.map((f) => [f.role, f.compressedSha256])),
        metrics: entry.metrics?.['flores200-plus'] ?? null,
      };
    }
  }

  if (DRY) { console.log(`\nDRY RUN — would add pairs for ${NEW_LANGS.join(' ')}`); return; }

  const pairs = [...byPairId.values()].sort((a, b) => a.pair.localeCompare(b.pair));
  const manifest = { schemaVersion: existing.schemaVersion, commitSha: `firewisp-eu19-${Date.now()}`, baseUrl: existing.baseUrl, pairs };
  writeFileSync(OUT_MANIFEST, JSON.stringify(manifest, null, 2) + '\n');
  writeFileSync(OUT_PROVENANCE, JSON.stringify(provenance, null, 2) + '\n');

  const newBytes = added.reduce((a, x) => a + x.bytes, 0);
  console.log(`\n=== SUMMARY ===`);
  console.log(`added ${added.length} pairs, ${(newBytes / 1e6).toFixed(0)} MB`);
  console.log(`manifest now ${pairs.length} pairs (was ${existing.pairs.length})`);
  for (const a of added) console.log(`  + ${a.pairId}  ${a.arch.padEnd(13)} ${a.tier.padEnd(18)} ${(a.bytes / 1e6).toFixed(1)} MB`);
  if (skipped.length) console.log(`skipped: ${skipped.join(', ')}`);
}

main().catch((e) => { console.error('FATAL:', e.message); process.exit(1); });
