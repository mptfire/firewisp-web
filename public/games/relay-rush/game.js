import {
  WORLD,
  BEST_KEY,
  createState,
  startRound,
  updateState,
  drawState,
  hearts,
  formatScore,
  clamp,
} from './core.js';
import { publishNip762Score } from '../nip762.js';

const $ = (id) => document.getElementById(id);

const canvas = $('game');
const ctx = canvas.getContext('2d');

const els = {
  score: $('score'),
  health: $('health'),
  best: $('best'),
  overlay: $('overlay'),
  overlayTitle: $('overlayTitle'),
  overlayText: $('overlayText'),
  start: $('start'),
  publishScore: $('publishScore'),
  share: $('share'),
  status: $('status'),
  shareText: $('shareText'),
  connect: $('connect'),
};

const DEFAULT_TITLE = 'RELAY <span>RUSH</span>';
const DEFAULT_TEXT =
  'Collect ⚡ zaps. Avoid the red spam bots.<br>Touch purple relays to activate your shield.<br>Keep the signal alive.';

const reduceMotion =
  typeof window.matchMedia === 'function' &&
  window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ── Seed + best ───────────────────────────────────────────────────── */

function randomSeed() {
  try {
    if (window.crypto?.getRandomValues) {
      return window.crypto.getRandomValues(new Uint32Array(1))[0];
    }
  } catch {
    // fall through
  }
  return (Date.now() ^ 0x9e3779b9) >>> 0;
}

function readBest() {
  try {
    const raw = localStorage.getItem(BEST_KEY);
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : 0;
  } catch {
    return 0;
  }
}

function writeBest(value) {
  try {
    localStorage.setItem(BEST_KEY, String(value));
  } catch {
    // Storage unavailable — keep the session best only.
  }
}

let best = readBest();
const state = createState(randomSeed());

/* ── HUD ───────────────────────────────────────────────────────────── */

const hudCache = { score: '', health: '', best: '' };

function refreshHud() {
  const scoreStr = formatScore(state.score);
  if (scoreStr !== hudCache.score) {
    hudCache.score = scoreStr;
    els.score.textContent = scoreStr;
  }

  const healthStr = hearts(state.health);
  if (healthStr !== hudCache.health) {
    hudCache.health = healthStr;
    els.health.textContent = healthStr;
  }

  const bestStr = formatScore(Math.max(best, state.score));
  if (bestStr !== hudCache.best) {
    hudCache.best = bestStr;
    els.best.textContent = bestStr;
  }
}

/* ── Canvas sizing (DPR aware) ─────────────────────────────────────── */

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  const cssSize = Math.max(1, rect.width || 600);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const px = Math.max(1, Math.round(cssSize * dpr));

  if (canvas.width !== px || canvas.height !== px) {
    canvas.width = px;
    canvas.height = px;
  }
}

if (typeof ResizeObserver === 'function') {
  new ResizeObserver(resizeCanvas).observe(canvas);
}
window.addEventListener('resize', resizeCanvas);

/* ── Input ─────────────────────────────────────────────────────────── */

const keys = new Set();
let target = null;
let pointerHeld = false;

function moveToPointer(event) {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  target = {
    x: clamp(((event.clientX - rect.left) * WORLD) / rect.width, 0, WORLD),
    y: clamp(((event.clientY - rect.top) * WORLD) / rect.height, 0, WORLD),
  };
}

function clearInput() {
  keys.clear();
  target = null;
  pointerHeld = false;
}

const MOVE_KEYS = new Set([
  'arrowup',
  'arrowdown',
  'arrowleft',
  'arrowright',
  'w',
  'a',
  's',
  'd',
]);

window.addEventListener('keydown', (event) => {
  if (state.status !== 'playing') return;
  if (event.target instanceof HTMLElement && /INPUT|TEXTAREA/.test(event.target.tagName)) {
    return;
  }
  const key = event.key.toLowerCase();
  if (MOVE_KEYS.has(key)) {
    event.preventDefault();
    keys.add(key);
  }
});

window.addEventListener('keyup', (event) => {
  keys.delete(event.key.toLowerCase());
});

canvas.addEventListener('pointerdown', (event) => {
  if (state.status !== 'playing') return;
  pointerHeld = true;
  try {
    canvas.setPointerCapture(event.pointerId);
  } catch {
    // optional
  }
  moveToPointer(event);
});

canvas.addEventListener('pointermove', (event) => {
  if (state.status !== 'playing') return;
  if (pointerHeld || event.pointerType === 'mouse') {
    moveToPointer(event);
  }
});

function endPointer(event) {
  pointerHeld = false;
  if (event.pointerType !== 'mouse') target = null;
}

canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', (event) => {
  endPointer(event);
  target = null;
});
canvas.addEventListener('pointerleave', () => {
  if (!pointerHeld) target = null;
});

window.addEventListener('blur', clearInput);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearInput();
});

/* ── Game flow ─────────────────────────────────────────────────────── */

function startGame() {
  clearInput();
  startRound(state);
  els.overlay.classList.add('hidden');
  els.publishScore?.classList.add('hidden');
  els.share.classList.add('hidden');
  els.shareText.classList.add('hidden');
  els.overlayTitle.innerHTML = DEFAULT_TITLE;
  els.overlayText.innerHTML = DEFAULT_TEXT;
  els.start.textContent = '⚡ Start Game';
  els.status.textContent = '⚡ Collect zaps · Avoid spam · Find purple relays';
  refreshHud();
  last = performance.now();
}

function finishGame() {
  const isRecord = state.score > best;
  if (isRecord) {
    best = state.score;
    writeBest(best);
  }

  els.overlayTitle.innerHTML = 'SIGNAL <span>LOST</span>';
  els.overlayText.innerHTML =
    `⚡ ${formatScore(state.score)} virtual sats collected<br>` +
    `Survived ${Math.floor(state.elapsed)} seconds<br>` +
    `Personal best: ${formatScore(best)}`;
  els.start.textContent = '↻ Reconnect';
  if (els.publishScore) {
    els.publishScore.disabled = false;
    els.publishScore.textContent = 'Publish Score (NIP-762)';
    els.publishScore.classList.remove('hidden');
  }
  els.share.classList.remove('hidden');
  els.overlay.classList.remove('hidden');
  els.status.textContent = isRecord
    ? 'New personal best! The network is waiting for you.'
    : 'The network is waiting for you.';
  refreshHud();
}

function sharePostText() {
  return [
    '🔥 Firewisp — Relay Rush',
    '',
    `⚡ ${formatScore(state.score)} virtual sats collected`,
    `🌐 ${Math.floor(state.elapsed)} seconds online`,
    `🏆 Personal best: ${formatScore(best)}`,
    '',
    'Can you beat my score?',
    '',
    'https://firewisp.de/games/relay-rush/',
    '',
    '#nostr #firewisp #relayrush #firewisparcade #arcade',
  ].join('\n');
}

async function shareScore() {
  const message = sharePostText();
  els.shareText.value = message;
  els.shareText.classList.remove('hidden');

  try {
    await navigator.clipboard.writeText(message);
    els.status.textContent = 'Score copied! Paste it into your Nostr client.';
  } catch {
    els.shareText.focus();
    els.shareText.select();
    els.status.textContent = 'Copy your score post below and share it on Nostr.';
  }
}

els.start.addEventListener('click', startGame);
els.publishScore?.addEventListener('click', async () => {
  els.publishScore.disabled = true;
  els.publishScore.textContent = 'Signing…';
  const res = await publishNip762Score({
    gameId: 'firewisp-relay-rush',
    gameUrl: 'https://arcade.firewisp.de/relay-rush/',
    score: state.score,
    summary: `${formatScore(state.score)} virtual sats (${Math.floor(state.elapsed)}s)`,
    mode: 'standard',
    genre: 'arcade',
    unit: 'sats',
  });
  if (res.ok) {
    els.publishScore.textContent = '✓ Published';
    els.status.textContent = `Score published to ${res.relaysOk.length} Nostr relay${res.relaysOk.length === 1 ? '' : 's'} (NIP-762).`;
  } else {
    els.publishScore.disabled = false;
    els.publishScore.textContent = 'Publish Score (NIP-762)';
    els.status.textContent = res.error || 'Could not publish NIP-762 score.';
  }
});
els.share.addEventListener('click', () => {
  shareScore().catch(() => {
    els.status.textContent = 'Could not open the share text.';
  });
});

/* ── Optional NIP-07 (web only; never asks for a private key) ──────── */

els.connect.addEventListener('click', async () => {
  try {
    if (!window.nostr?.getPublicKey) {
      els.status.textContent = 'No NIP-07 signer available. Guest mode is active.';
      return;
    }

    const key = await window.nostr.getPublicKey();
    if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error('Invalid public key');

    els.connect.textContent = `⚡ ${key.slice(0, 8)}…`;
    els.connect.title = `Connected: ${key.slice(0, 16)}… (NIP-07)`;
    els.status.textContent = 'Connected to your Nostr signer.';
  } catch {
    els.status.textContent = 'Nostr connection cancelled or unavailable.';
  }
});

/* ── Loop ──────────────────────────────────────────────────────────── */

let last = performance.now();

function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;

  if (state.status === 'playing' && !document.hidden) {
    const moveX =
      (keys.has('arrowright') || keys.has('d') ? 1 : 0) -
      (keys.has('arrowleft') || keys.has('a') ? 1 : 0);
    const moveY =
      (keys.has('arrowdown') || keys.has('s') ? 1 : 0) -
      (keys.has('arrowup') || keys.has('w') ? 1 : 0);

    const events = updateState(state, dt, {
      moveX,
      moveY,
      target: moveX || moveY ? null : target,
    });

    if (events.length) {
      refreshHud();
      if (events.includes('gameover')) finishGame();
    } else {
      refreshHud();
    }
  }

  const size = canvas.width || 600;
  const scale = size / WORLD;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  drawState(ctx, state, now / 1000, { reducedMotion: reduceMotion });

  requestAnimationFrame(frame);
}

resizeCanvas();
refreshHud();
requestAnimationFrame(frame);
