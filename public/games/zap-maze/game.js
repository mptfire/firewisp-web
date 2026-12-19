import {
  WORLD_W,
  BEST_KEY,
  SOUND_KEY,
  STAGE_BONUS_BASE,
  STAGE_BONUS_STEP,
  createState,
  startRound,
  updateState,
  steerPlayer,
  drawState,
  hearts,
  formatScore,
} from './core.js';

const $ = (id) => document.getElementById(id);
const canvas = $('game');
const raw = canvas.getContext('2d');
if (!raw) throw new Error('Canvas unavailable');
const ctx = raw;

const els = {
  score: $('score'), stage: $('stage'), lives: $('lives'), best: $('best'),
  overlay: $('overlay'), overlayTitle: $('overlayTitle'), overlayText: $('overlayText'),
  start: $('start'), share: $('share'), pause: $('pause'), restart: $('restart'),
  sound: $('sound'), status: $('status'), shareText: $('shareText'), connect: $('connect'),
  btnUp: $('btnUp'), btnLeft: $('btnLeft'), btnDown: $('btnDown'), btnRight: $('btnRight'),
};

const DEFAULT_TITLE = 'ZAP <span>MAZE</span>';
const DEFAULT_TEXT = 'Clear the grid. Evade the spam. Keep Nostr online.<br>Trigger a Relay Surge node to turn the hunt around.';
const reduceMotion = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const SWIPE_MIN = 24;

function randomSeed() {
  try { if (crypto?.getRandomValues) return crypto.getRandomValues(new Uint32Array(1))[0]; } catch {}
  return (Date.now() ^ 0x9e3779b9) >>> 0;
}

/* Local preferences: guarded storage, never required. */
let best = 0;
try {
  const n = Number(localStorage.getItem(BEST_KEY));
  if (Number.isSafeInteger(n) && n > 0) best = n;
} catch {}
function writeBest(v) { try { localStorage.setItem(BEST_KEY, String(v)); } catch {} }

let soundOn = true;
try {
  if (localStorage.getItem(SOUND_KEY) === 'off') soundOn = false;
} catch {}
function writeSoundPref() { try { localStorage.setItem(SOUND_KEY, soundOn ? 'on' : 'off'); } catch {} }

const state = createState(randomSeed());
let paused = false;
let audio = null;

function unlockAudio() {
  if (!soundOn) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC && !audio) audio = new AC();
    if (audio?.state === 'suspended') audio.resume().catch(() => {});
  } catch {}
}
function beep(freq, dur = 0.08, type = 'triangle', endFreq = 0, gain = 0.035) {
  if (!soundOn || !audio) return;
  try {
    const o = audio.createOscillator();
    const g = audio.createGain();
    const now = audio.currentTime;
    o.type = type;
    o.frequency.setValueAtTime(freq, now);
    if (endFreq > 0) o.frequency.exponentialRampToValueAtTime(endFreq, now + dur);
    g.gain.setValueAtTime(gain, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(g);
    g.connect(audio.destination);
    o.start(now);
    o.stop(now + dur);
  } catch {}
}

const cache = { score: '', stage: '', lives: '', best: '' };
function hud() {
  const s = formatScore(state.score);
  if (s !== cache.score) { cache.score = s; els.score.textContent = s; }
  const st = String(state.stage).padStart(2, '0');
  if (st !== cache.stage) { cache.stage = st; els.stage.textContent = st; }
  const l = hearts(state.lives);
  if (l !== cache.lives) { cache.lives = l; els.lives.textContent = l; }
  const b = formatScore(Math.max(best, state.score));
  if (b !== cache.best) { cache.best = b; els.best.textContent = b; }
}
function setStatus(text) { els.status.textContent = text; }

function resize() {
  const rect = canvas.getBoundingClientRect();
  const css = Math.max(1, Math.min(rect.width, rect.height || rect.width));
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const px = Math.max(1, Math.round(css * dpr));
  if (canvas.width !== px || canvas.height !== px) { canvas.width = px; canvas.height = px; }
}
if (typeof ResizeObserver === 'function') new ResizeObserver(resize).observe(canvas);
window.addEventListener('resize', resize);

/* ------------------------------------------------------------------ input */

const KEY_DIRS = {
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
};

window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLElement && /INPUT|TEXTAREA/.test(e.target.tagName)) return;
  if (e.code === 'KeyP' && !e.repeat) { togglePause(); return; }
  if (e.code === 'KeyR' && !e.repeat) { startGame(); return; }
  if (state.status !== 'playing' || paused || state.stageTimer > 0) return;
  const dir = KEY_DIRS[e.code];
  if (dir) { e.preventDefault(); steerPlayer(state, dir); }
});

const touches = new Map();
function clearInput() { touches.clear(); }

for (const [el, dir] of [[els.btnUp, 'up'], [els.btnLeft, 'left'], [els.btnDown, 'down'], [els.btnRight, 'right']]) {
  el.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    try { el.setPointerCapture(e.pointerId); } catch {}
    touches.set(e.pointerId, dir);
    unlockAudio();
    if (state.status === 'playing' && !paused && state.stageTimer <= 0) steerPlayer(state, dir);
  });
  for (const evName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    el.addEventListener(evName, (e) => touches.delete(e.pointerId));
  }
}

/* Swipe on the grid, with pointer capture and cancellation. */
const swipe = new Map();
canvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  try { canvas.setPointerCapture(e.pointerId); } catch {}
  swipe.set(e.pointerId, { x: e.clientX, y: e.clientY });
  unlockAudio();
});
function endSwipe(e) {
  const start = swipe.get(e.pointerId);
  swipe.delete(e.pointerId);
  if (!start) return;
  if (e.type === 'pointercancel') return;
  const dx = e.clientX - start.x;
  const dy = e.clientY - start.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) < SWIPE_MIN) return;
  if (state.status !== 'playing' || paused || state.stageTimer > 0) return;
  const dir = Math.abs(dx) >= Math.abs(dy)
    ? (dx > 0 ? 'right' : 'left')
    : (dy > 0 ? 'down' : 'up');
  steerPlayer(state, dir);
}
for (const evName of ['pointerup', 'pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(evName, endSwipe);
}
window.addEventListener('blur', clearInput);

/* --------------------------------------------------------------- game flow */

function startGame() {
  unlockAudio();
  clearInput();
  paused = false;
  startRound(state);
  els.overlay.classList.add('hidden');
  els.share.classList.add('hidden');
  els.shareText.classList.add('hidden');
  els.overlayTitle.innerHTML = DEFAULT_TITLE;
  els.overlayText.innerHTML = DEFAULT_TEXT;
  els.start.textContent = '⚡ Enter the Grid';
  els.pause.textContent = 'Ⅱ Pause';
  setStatus('STAGE 01 · Collect every Zap Shard.');
  hud();
  last = performance.now();
}

function togglePause() {
  if (state.status !== 'playing' || state.stageTimer > 0) return;
  paused = !paused;
  if (paused) {
    clearInput();
    els.overlayTitle.innerHTML = 'GRID <span>PAUSED</span>';
    els.overlayText.textContent = 'Relays standing by.';
    els.start.textContent = '▶ Resume';
    els.pause.textContent = '▶ Resume';
    els.share.classList.add('hidden');
    els.overlay.classList.remove('hidden');
  } else {
    els.overlay.classList.add('hidden');
    els.pause.textContent = 'Ⅱ Pause';
  }
}

function showStageClear() {
  const bonus = STAGE_BONUS_BASE + Math.max(0, state.stage - 1) * STAGE_BONUS_STEP;
  els.overlayTitle.innerHTML = 'STAGE <span>CLEAR</span>';
  els.overlayText.innerHTML = `Network lit · +${formatScore(bonus)} bonus<br>Next stage loading…`;
  els.share.classList.add('hidden');
  els.overlay.classList.remove('hidden');
}

function finishGame() {
  const record = state.score > best;
  if (record) { best = state.score; writeBest(best); }
  els.overlayTitle.innerHTML = 'GRID <span>LOCKED</span>';
  els.overlayText.innerHTML = `✦ ${formatScore(state.score)} virtual sats<br>Stages cleared: ${Math.max(0, state.stage - 1)}<br>Personal best: ${formatScore(best)}`;
  els.start.textContent = '↻ Re-run';
  els.share.classList.remove('hidden');
  els.overlay.classList.remove('hidden');
  setStatus('The spam programs won this grid. Try again.');
  beep(220, 0.6, 'sawtooth', 40, 0.05);
  hud();
}

els.start.addEventListener('click', () => {
  if (state.status === 'playing' && paused) togglePause();
  else startGame();
});
els.pause.addEventListener('click', togglePause);
els.restart.addEventListener('click', startGame);
els.sound.addEventListener('click', () => {
  soundOn = !soundOn;
  els.sound.textContent = soundOn ? '♪ Sound' : '♪ Muted';
  writeSoundPref();
  if (soundOn) { unlockAudio(); beep(600, 0.1, 'sine'); }
});
if (!soundOn) els.sound.textContent = '♪ Muted';

els.connect.addEventListener('click', async () => {
  try {
    if (!window.nostr?.getPublicKey) { setStatus('No NIP-07 signer available. Guest mode is active.'); return; }
    const key = await window.nostr.getPublicKey();
    if (!/^[a-f0-9]{64}$/i.test(key)) throw new Error('bad key');
    els.connect.textContent = `⚡ ${key.slice(0, 8)}…`;
    els.connect.title = `Connected: ${key.slice(0, 16)}… (NIP-07)`;
    setStatus('Connected to your Nostr signer. Scores stay local.');
  } catch { setStatus('Nostr connection cancelled or unavailable.'); }
});

function scoreNote() {
  return [
    '🔥 FIREWISP — ZAP MAZE',
    '',
    `✦ ${formatScore(state.score)} virtual points in the relay grid`,
    `🌀 Reached Stage ${state.stage}`,
    `🏆 Personal best: ${formatScore(best)}`,
    '',
    'Clear the grid. Evade the spam. Keep Nostr online.',
    'Can you beat my score?',
    '',
    'https://arcade.firewisp.de/zap-maze/',
    '',
    '#nostr #firewisp #zapmaze #firewisparcade',
  ].join('\n');
}

els.share.addEventListener('click', async () => {
  const note = scoreNote();
  els.shareText.value = note;
  els.shareText.classList.remove('hidden');
  try {
    await navigator.clipboard.writeText(note);
    setStatus('Score copied! Paste it into your Nostr client to publish it.');
  } catch {
    els.shareText.focus();
    els.shareText.select();
    setStatus('Copy your score post below — nothing is published from this page.');
  }
});

/* ------------------------------------------------------------------ audio */

function playEvents(events) {
  for (const e of events) {
    switch (e) {
      case 'shard': beep(880, 0.05, 'sine', 0, 0.02); break;
      case 'note-spawn': beep(520, 0.12, 'sine', 780, 0.03); break;
      case 'note': beep(700, 0.18, 'sine', 1400, 0.04); break;
      case 'surge': beep(300, 0.28, 'sine', 900, 0.045); break;
      case 'surge-end': beep(400, 0.18, 'sine', 200, 0.03); break;
      case 'purge': beep(170, 0.14, 'triangle', 40, 0.045); break;
      case 'hunter-home': beep(600, 0.07, 'square', 0, 0.02); break;
      case 'release': beep(140, 0.09, 'square', 0, 0.02); break;
      case 'hit': case 'death': beep(120, 0.4, 'sawtooth', 30, 0.05); break;
      case 'stage-clear': beep(520, 0.3, 'sine', 1040, 0.045); break;
      case 'stage': beep(400, 0.2, 'sine', 800, 0.035); break;
      case 'gameover': beep(220, 0.5, 'sawtooth', 40, 0.05); break;
      default: break;
    }
  }
}

/* ------------------------------------------------------------------- loop */

let last = performance.now();
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.05);
  last = now;
  if (state.status === 'playing' && !paused && !document.hidden) {
    const events = updateState(state, dt, {});
    if (events.length > 0) playEvents(events);
    if (events.includes('stage-clear')) {
      showStageClear();
      setStatus('STAGE CLEAR · grid relit for the next stage.');
    }
    if (events.includes('stage')) {
      els.overlay.classList.add('hidden');
      setStatus(`STAGE ${String(state.stage).padStart(2, '0')} · Collect every Zap Shard.`);
      beep(440, 0.16, 'sine', 880, 0.03);
    }
    if (events.includes('surge')) setStatus('⚡ RELAY SURGE — purge the hunters!');
    else if (events.includes('surge-end')) setStatus('Relay Surge faded. Keep moving.');
    else if (events.includes('purge')) setStatus(`✦ Hunter purged · +${formatScore(state.score)} total`);
    else if (events.includes('note')) setStatus('✍ Signed note collected · +210');
    else if (events.includes('death')) setStatus('Signal hit — shards kept, back to the start tile.');
    if (events.includes('gameover')) finishGame();
    hud();
  }
  const scale = (canvas.width || WORLD_W) / WORLD_W;
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  drawState(ctx, state, now / 1000, { reducedMotion: reduceMotion });
  requestAnimationFrame(frame);
}

resize();
hud();
requestAnimationFrame(frame);
