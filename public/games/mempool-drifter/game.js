import {
  WORLD,
  BEST_KEY,
  createState,
  startRound,
  updateState,
  drawState,
  warpPlayer,
  hearts,
  formatScore,
} from './core.js';
import { publishNip762Score } from '../nip762.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const raw = canvas.getContext('2d');
if (!raw) throw new Error('Canvas unavailable');
const ctx = raw;

const els = {
  score: $('score'), wave: $('wave'), lives: $('lives'), best: $('best'),
  overlay: $('overlay'), overlayTitle: $('overlayTitle'), overlayText: $('overlayText'),
  start: $('start'), publishScore: $('publishScore'), share: $('share'), pause: $('pause'), restart: $('restart'),
  sound: $('sound'), status: $('status'), shareText: $('shareText'), connect: $('connect'),
};

const DEFAULT_TITLE = 'MEMPOOL <span>DRIFTER</span>';
const DEFAULT_TEXT = 'Blast transaction spam. Dodge rogue data blobs.<br>Collect Lightning zaps and keep Nostr running.';
const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

function randomSeed() {
  try { if (crypto?.getRandomValues) return crypto.getRandomValues(new Uint32Array(1))[0]; } catch {}
  return (Date.now() ^ 0x9e3779b9) >>> 0;
}

let best = 0;
try {
  const n = Number(localStorage.getItem(BEST_KEY));
  if (Number.isSafeInteger(n) && n > 0) best = n;
} catch {}
function writeBest(v) { try { localStorage.setItem(BEST_KEY, String(v)); } catch {} }

const state = createState(randomSeed());
let paused = false;
let soundOn = true;
let audio = null;

function unlockAudio() {
  if (!soundOn) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC && !audio) audio = new AC();
    if (audio?.state === 'suspended') audio.resume().catch(() => {});
  } catch {}
}
function beep(freq, dur = 0.08, type = 'triangle', endFreq = 0) {
  if (!soundOn || !audio) return;
  try {
    const o = audio.createOscillator(); const g = audio.createGain(); const now = audio.currentTime;
    o.type = type; o.frequency.setValueAtTime(freq, now);
    if (endFreq > 0) o.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
    g.gain.setValueAtTime(0.035, now); g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(g); g.connect(audio.destination); o.start(now); o.stop(now + dur);
  } catch {}
}

const cache = { score: '', wave: '', lives: '', best: '' };
function hud() {
  const s = formatScore(state.score);
  if (s !== cache.score) { cache.score = s; els.score.textContent = s; }
  const w = String(state.wave).padStart(2, '0');
  if (w !== cache.wave) { cache.wave = w; els.wave.textContent = w; }
  const l = hearts(state.lives);
  if (l !== cache.lives) { cache.lives = l; els.lives.textContent = l; }
  const b = formatScore(Math.max(best, state.score));
  if (b !== cache.best) { cache.best = b; els.best.textContent = b; }
}
function setStatus(text) { els.status.textContent = text; }

function resize() {
  const rect = canvas.getBoundingClientRect();
  const css = Math.max(1, rect.width || 540);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const px = Math.max(1, Math.round(css * dpr));
  if (canvas.width !== px || canvas.height !== px) { canvas.width = px; canvas.height = px; }
}
if (typeof ResizeObserver === 'function') new ResizeObserver(resize).observe(canvas);
window.addEventListener('resize', resize);

/* Input */
const keys = new Set();
const touches = new Map();
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLElement && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.code === 'KeyP' && !e.repeat) { togglePause(); return; }
  if (state.status !== 'playing' || paused) return;
  if ((e.code === 'ShiftLeft' || e.code === 'ShiftRight' || e.code === 'KeyX') && !e.repeat) {
    e.preventDefault(); doWarp(); return;
  }
  const map = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'thrust', KeyW: 'thrust', Space: 'fire' };
  if (map[e.code]) { e.preventDefault(); keys.add(map[e.code]); }
});
window.addEventListener('keyup', (e) => {
  const map = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'thrust', KeyW: 'thrust', Space: 'fire' };
  if (map[e.code]) keys.delete(map[e.code]);
});

function down(a) { return keys.has(a) || Array.from(touches.values()).includes(a); }
function clearInput() { keys.clear(); touches.clear(); }

for (const [id, action] of [['btnLeft', 'left'], ['btnRight', 'right'], ['btnThrust', 'thrust'], ['btnFire', 'fire']]) {
  const el = $(id);
  el.addEventListener('pointerdown', (e) => {
    if (state.status !== 'playing' || paused) return;
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch {}
    touches.set(e.pointerId, action);
    unlockAudio();
  });
  for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    el.addEventListener(ev, (e) => touches.delete(e.pointerId));
  }
}
$('btnWarp').addEventListener('click', () => { unlockAudio(); doWarp(); });

function doWarp() {
  if (state.status !== 'playing' || paused) return;
  warpPlayer(state);
  beep(200, 0.35, 'sine', 1200);
  setStatus('◎ RELAY WARP ENGAGED');
}

function startGame() {
  unlockAudio();
  clearInput();
  paused = false;
  startRound(state);
  els.overlay.classList.add('hidden');
  els.publishScore?.classList.add('hidden');
  els.share.classList.add('hidden');
  els.shareText.classList.add('hidden');
  els.overlayTitle.innerHTML = DEFAULT_TITLE;
  els.overlayText.innerHTML = DEFAULT_TEXT;
  els.start.textContent = '⚡ Drift Now';
  els.pause.textContent = 'Ⅱ Pause';
  setStatus('WAVE 01 · Blast the mempool spam!');
  hud();
  last = performance.now();
}
function togglePause() {
  if (state.status !== 'playing') return;
  paused = !paused;
  if (paused) {
    clearInput();
    els.overlayTitle.innerHTML = 'GAME <span>PAUSED</span>';
    els.overlayText.textContent = 'Relay standing by.';
    els.start.textContent = '▶ Resume';
    els.pause.textContent = '▶ Resume';
    els.publishScore?.classList.add('hidden');
    els.share.classList.add('hidden');
    els.overlay.classList.remove('hidden');
  } else {
    els.overlay.classList.add('hidden');
    els.pause.textContent = 'Ⅱ Pause';
  }
}
function finishGame() {
  const record = state.score > best;
  if (record) { best = state.score; writeBest(best); }
  els.overlayTitle.innerHTML = 'SIGNAL <span>LOST</span>';
  els.overlayText.innerHTML = `⚡ ${formatScore(state.score)} virtual sats<br>Waves cleared: ${Math.max(0, state.wave - 1)}<br>Personal best: ${formatScore(best)}`;
  els.start.textContent = '↻ Reconnect';
  if (els.publishScore) {
    els.publishScore.disabled = false;
    els.publishScore.textContent = 'Publish Score (NIP-762)';
    els.publishScore.classList.remove('hidden');
  }
  els.share.classList.remove('hidden');
  els.overlay.classList.remove('hidden');
  setStatus('The mempool needs another defender.');
  beep(220, 0.6, 'sawtooth', 40);
  hud();
}

els.start.addEventListener('click', () => { if (state.status === 'playing' && paused) togglePause(); else startGame(); });
els.publishScore?.addEventListener('click', async () => {
  els.publishScore.disabled = true;
  els.publishScore.textContent = 'Signing…';
  const res = await publishNip762Score({
    gameId: 'firewisp-mempool-drifter',
    gameUrl: 'https://arcade.firewisp.de/mempool-drifter/',
    score: state.score,
    summary: `${formatScore(state.score)} virtual sats (Wave ${state.wave})`,
    mode: 'standard',
    genre: 'shooter',
    unit: 'sats',
  });
  if (res.ok) {
    els.publishScore.textContent = '✓ Published';
    setStatus(`Score published to ${res.relaysOk.length} Nostr relay${res.relaysOk.length === 1 ? '' : 's'} (NIP-762).`);
  } else {
    els.publishScore.disabled = false;
    els.publishScore.textContent = 'Publish Score (NIP-762)';
    setStatus(res.error || 'Could not publish NIP-762 score.');
  }
});
els.pause.addEventListener('click', togglePause);
els.restart.addEventListener('click', startGame);
els.sound.addEventListener('click', () => {
  soundOn = !soundOn;
  els.sound.textContent = soundOn ? '♪ Sound' : '♪ Muted';
  if (soundOn) { unlockAudio(); beep(600, 0.1, 'sine'); }
});
window.addEventListener('blur', () => { clearInput(); if (state.status === 'playing' && !paused) togglePause(); });

els.connect.addEventListener('click', async () => {
  try {
    if (!window.nostr?.getPublicKey) { setStatus('No NIP-07 signer available. Guest mode is active.'); return; }
    const key = await window.nostr.getPublicKey();
    if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error('bad key');
    els.connect.textContent = `⚡ ${key.slice(0, 8)}…`;
    els.connect.title = `Connected: ${key.slice(0, 16)}… (NIP-07)`;
    setStatus('Connected to your Nostr signer.');
  } catch { setStatus('Nostr connection cancelled or unavailable.'); }
});

els.share.addEventListener('click', async () => {
  const note = [
    '🔥 FIREWISP — MEMPOOL DRIFTER',
    '',
    `⚡ ${formatScore(state.score)} virtual sats collected`,
    `👾 Reached Wave ${state.wave}`,
    `🏆 Personal best: ${formatScore(best)}`,
    '',
    'I just cleaned up the Nostr mempool!',
    'Can you beat my score?',
    '',
    'https://arcade.firewisp.de/mempool-drifter/',
    '',
    '#nostr #firewisp #mempooldrifter #firewisparcade',
  ].join('\n');
  els.shareText.value = note;
  els.shareText.classList.remove('hidden');
  try { await navigator.clipboard.writeText(note); setStatus('Score copied! Paste it into your Nostr client.'); }
  catch { els.shareText.focus(); els.shareText.select(); setStatus('Copy your score post below.'); }
});

let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  if (state.status === 'playing' && !paused && !document.hidden) {
    const rotate = (down('right') ? 1 : 0) - (down('left') ? 1 : 0);
    const events = updateState(state, dt, {
      rotate,
      thrust: down('thrust'),
      fire: down('fire'),
    });
    if (events.includes('fire')) beep(880, 0.06, 'square', 300);
    for (const e of events) {
      if (e === 'kill') beep(170, 0.13, 'triangle', 40);
      if (e === 'hit') beep(120, 0.45, 'sawtooth', 30);
      if (e === 'shield') beep(300, 0.2, 'sawtooth', 100);
      if (e === 'zap') beep(700, 0.15, 'sine', 1400);
      if (e === 'wave') { setStatus(`WAVE ${String(state.wave).padStart(2, '0')} · Blast the mempool spam!`); beep(400, 0.2, 'sine', 800); }
      if (e === 'wave-clear') setStatus('WAVE CLEARED · +500 sats');
      if (e === 'gameover') finishGame();
    }
    hud();
  }
  const size = canvas.width || 540;
  const scale = size / WORLD;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  drawState(ctx, state, now / 1000, { reducedMotion: reduceMotion });
  requestAnimationFrame(frame);
}

resize();
hud();
requestAnimationFrame(frame);
