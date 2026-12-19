import {
  GAME, advanceStage, createGame, drainEvents, fitCanvas, formatTime, makeScoreNote,
  pauseGame, renderGame, resumeGame, retryStage, startGame, steer, togglePause, updateGame,
} from './core.js';

const $ = (id) => document.getElementById(id);
const canvas = $('gameCanvas');
const input = { boost: false, brake: false };
const RECORD_KEY = 'firewisp.lightning-racer.records.v1';
const SOUND_KEY = 'firewisp.lightning-racer.sound.v1';
let state = createGame({ seed: 'FIREWISP-01' });
let publicKey = '';
let messageUntil = 0;
let swipe = null;

function loadRecords() {
  try { return { bestLap: null, bestStage: 0, highScore: 0, ...JSON.parse(localStorage.getItem(RECORD_KEY) || '{}') }; }
  catch { return { bestLap: null, bestStage: 0, highScore: 0 }; }
}
let records = loadRecords();
function saveRecords() { try { localStorage.setItem(RECORD_KEY, JSON.stringify(records)); } catch { /* storage is optional */ } }
function loadSound() { try { return localStorage.getItem(SOUND_KEY) !== 'off'; } catch { return true; } }

class Synth {
  constructor() { this.enabled = loadSound(); this.context = null; this.master = null; this.boostOsc = null; this.boostGain = null; }
  unlock() {
    if (!this.enabled) return;
    if (!this.context) {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (!Context) return;
      this.context = new Context(); this.master = this.context.createGain(); this.master.gain.value = .2; this.master.connect(this.context.destination);
    }
    if (this.context.state === 'suspended') this.context.resume().catch(() => {});
  }
  tone(frequency, duration, type = 'square', delay = 0, end = 0) {
    if (!this.enabled) return; this.unlock(); if (!this.context) return;
    const at = this.context.currentTime + delay; const oscillator = this.context.createOscillator(); const gain = this.context.createGain();
    oscillator.type = type; oscillator.frequency.setValueAtTime(frequency, at);
    if (end) oscillator.frequency.exponentialRampToValueAtTime(end, at + duration);
    gain.gain.setValueAtTime(.0001, at); gain.gain.exponentialRampToValueAtTime(.15, at + .012); gain.gain.exponentialRampToValueAtTime(.0001, at + duration);
    oscillator.connect(gain); gain.connect(this.master); oscillator.start(at); oscillator.stop(at + duration + .02);
  }
  event(type) {
    if (type === 'charge') { this.tone(620, .07); this.tone(930, .11, 'triangle', .06); }
    if (type === 'barrier') this.tone(130, .35, 'sawtooth', 0, 38);
    if (type === 'oil') this.tone(250, .3, 'sine', 0, 80);
    if (type === 'lap') [523, 659, 784].forEach((f, i) => this.tone(f, .2, 'triangle', i * .09));
    if (type === 'stageClear') [392, 523, 659, 1047].forEach((f, i) => this.tone(f, .25, 'square', i * .1));
    if (type === 'lifeLost' || type === 'gameOver') this.tone(220, .5, 'sawtooth', 0, 55);
    if (type === 'bossWarning') { this.tone(110, .14); this.tone(110, .14, 'square', .2); }
    if (type === 'laneSwap') this.tone(180, .05, 'square', 0, 240);
  }
  boost(active) {
    if (!active) { if (this.boostGain && this.context) this.boostGain.gain.setTargetAtTime(.0001, this.context.currentTime, .03); return; }
    if (!this.enabled) return; this.unlock(); if (!this.context) return;
    if (!this.boostOsc) {
      this.boostOsc = this.context.createOscillator(); this.boostGain = this.context.createGain();
      this.boostOsc.type = 'sawtooth'; this.boostOsc.frequency.value = 140; this.boostGain.gain.value = .0001;
      this.boostOsc.connect(this.boostGain); this.boostGain.connect(this.master); this.boostOsc.start();
    }
    this.boostGain.gain.setTargetAtTime(.1, this.context.currentTime, .04);
  }
  toggle() {
    this.enabled = !this.enabled; try { localStorage.setItem(SOUND_KEY, this.enabled ? 'on' : 'off'); } catch { /* optional */ }
    if (this.enabled) this.unlock(); else this.boost(false); return this.enabled;
  }
}
const synth = new Synth();

function clearInput() {
  input.boost = false; input.brake = false; swipe = null; synth.boost(false);
  document.querySelectorAll('.touch-controls button').forEach((button) => button.classList.remove('active'));
}
function newRun(fresh = false) {
  let seed = state.seed;
  if (fresh) {
    try { const values = new Uint32Array(1); crypto.getRandomValues(values); seed = `FW-${values[0].toString(36).toUpperCase().slice(0, 7)}`; }
    catch { seed = `FW-${Date.now().toString(36).toUpperCase()}`; }
  }
  clearInput(); state = createGame({ seed }); startGame(state); synth.unlock(); canvas.focus();
}
function primary() {
  synth.unlock(); clearInput();
  if (state.status === 'ready') startGame(state);
  else if (state.status === 'paused') resumeGame(state);
  else if (state.status === 'lifeLost') retryStage(state);
  else if (state.status === 'stageClear' || state.status === 'circuitClear') advanceStage(state);
  else if (state.status === 'gameOver') newRun(false);
  canvas.focus();
}
function doSteer(direction) { synth.unlock(); steer(state, direction); canvas.focus(); }
function setHold(name, active, button) {
  input[name] = active; if (active) synth.unlock();
  if (active && name === 'boost') input.brake = false;
  if (active && name === 'brake') input.boost = false;
  button.classList.toggle('active', active);
}

for (const button of document.querySelectorAll('[data-action]')) {
  const action = button.dataset.action;
  button.addEventListener('pointerdown', (event) => {
    event.preventDefault(); button.setPointerCapture(event.pointerId);
    if (action === 'left') doSteer(-1); else if (action === 'right') doSteer(1); else setHold(action, true, button);
  });
  const release = () => { if (action === 'boost' || action === 'brake') setHold(action, false, button); };
  button.addEventListener('pointerup', release); button.addEventListener('pointercancel', release); button.addEventListener('lostpointercapture', release);
  button.addEventListener('contextmenu', (event) => event.preventDefault());
}
canvas.addEventListener('pointerdown', (event) => { synth.unlock(); canvas.focus(); swipe = { id: event.pointerId, x: event.clientX, y: event.clientY }; canvas.setPointerCapture(event.pointerId); });
canvas.addEventListener('pointerup', (event) => {
  if (swipe?.id === event.pointerId) { const dx = event.clientX - swipe.x; const dy = event.clientY - swipe.y; if (Math.abs(dx) > 28 && Math.abs(dx) > Math.abs(dy) * 1.15) doSteer(dx > 0 ? 1 : -1); }
  swipe = null;
});
canvas.addEventListener('pointercancel', () => { swipe = null; clearInput(); });
canvas.addEventListener('lostpointercapture', () => { swipe = null; });

window.addEventListener('keydown', (event) => {
  if (event.target.matches('textarea,input')) return;
  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'].includes(event.code)) event.preventDefault();
  if ((event.code === 'ArrowLeft' || event.code === 'KeyA') && !event.repeat) doSteer(-1);
  if ((event.code === 'ArrowRight' || event.code === 'KeyD') && !event.repeat) doSteer(1);
  if (event.code === 'ArrowUp' || event.code === 'KeyW' || event.code === 'Space') { input.boost = true; synth.unlock(); }
  if (event.code === 'ArrowDown' || event.code === 'KeyS') input.brake = true;
  if (event.code === 'KeyP' && !event.repeat) { togglePause(state); clearInput(); }
  if (event.code === 'KeyR' && !event.repeat) newRun(false);
  if (event.code === 'Enter' && !event.repeat && state.status !== 'running') primary();
});
window.addEventListener('keyup', (event) => {
  if (event.code === 'ArrowUp' || event.code === 'KeyW' || event.code === 'Space') input.boost = false;
  if (event.code === 'ArrowDown' || event.code === 'KeyS') input.brake = false;
});
window.addEventListener('blur', () => { clearInput(); pauseGame(state, 'blur'); });
window.addEventListener('pointercancel', clearInput);
document.addEventListener('visibilitychange', () => { if (document.hidden) { clearInput(); pauseGame(state, 'background'); } });

$('primaryButton').addEventListener('click', primary);
$('newRouteButton').addEventListener('click', () => newRun(true));
$('pauseButton').addEventListener('click', () => { if (state.status === 'ready') primary(); else { togglePause(state); clearInput(); } });
$('soundButton').addEventListener('click', () => { const enabled = synth.toggle(); $('soundButton').textContent = enabled ? 'SOUND ON' : 'SOUND OFF'; $('soundButton').setAttribute('aria-pressed', String(enabled)); });
$('keyButton').addEventListener('click', async () => {
  try {
    if (!window.nostr?.getPublicKey) { $('keyState').textContent = 'Guest play · no NIP-07 signer found'; return; }
    const key = await window.nostr.getPublicKey();
    if (/^[0-9a-f]{64}$/i.test(key)) { publicKey = key; $('keyState').textContent = `Public key ${key.slice(0, 10)}…${key.slice(-8)}`; $('keyButton').textContent = 'KEY CONNECTED'; }
  } catch { $('keyState').textContent = 'Guest play · signer declined'; }
});
$('copyNote').addEventListener('click', async () => {
  $('scoreNote').value = makeScoreNote(state, publicKey);
  try { await navigator.clipboard.writeText($('scoreNote').value); $('copyNote').textContent = 'COPIED'; }
  catch { $('scoreNote').focus(); $('scoreNote').select(); $('copyNote').textContent = document.execCommand('copy') ? 'COPIED' : 'SELECT + COPY'; }
});

function showMessage(text, duration = 1.8) { $('message').textContent = text; messageUntil = performance.now() + duration * 1000; }
function processEvents(events) {
  for (const event of events) {
    synth.event(event.type);
    if (event.type === 'charge') showMessage('CHARGE +25  /  +10 SATS', .65);
    if (event.type === 'barrier') showMessage('SPAM BARRIER  −2 S  −25 CHARGE');
    if (event.type === 'oil') showMessage('OIL SLICK  /  GRIP LOST 1 S');
    if (event.type === 'boostEmpty') showMessage('CHARGE DEPLETED');
    if (event.type === 'lap') { showMessage(event.clean ? 'CLEAN LAP +150' : 'LAP COMPLETE +100'); if (!records.bestLap || event.time < records.bestLap) records.bestLap = event.time; }
    if (event.type === 'stageClear') { showMessage('STAGE CLEAR +250'); records.bestStage = Math.max(records.bestStage, state.stage); }
    if (event.type === 'lifeLost') showMessage('PACE TIMER EXPIRED');
    if (event.type === 'bossWarning') showMessage(`WARDEN: ${String(event.attack).toUpperCase()} TELEGRAPHED`, 1.2);
    records.highScore = Math.max(records.highScore || 0, state.score);
  }
  if (events.length) saveRecords();
}

function statusCopy() {
  const copy = {
    ready: ['STAGE 01 / IGNITION CAUSEWAY', 'RIDE THE LIGHTNING.', 'Three laps. Three Signal lives. Beat the pace car to every lap line.', 'START ENGINE'],
    paused: ['RACE SUSPENDED', 'SIGNAL HELD.', 'Simulation and pace timer frozen. Inputs cleared.', 'RESUME RACE'],
    lifeLost: ['PACE CAR CROSSED FIRST', 'SIGNAL LOST.', `Stage ${state.stage} resets. ${state.lives} Signal lives remain; earlier clears are safe.`, 'RETRY STAGE'],
    stageClear: ['THREE LAPS COMPLETE', 'STAGE CHARGED.', `Stage ${state.stage + 1} is faster and denser. Stage clear: +250 virtual sats.`, 'NEXT STAGE'],
    circuitClear: ['LIGHTNING CROWN', 'PACE BROKEN.', 'Six circuit stages cleared. Continue into unbounded Overdrive.', 'ENTER OVERDRIVE'],
    gameOver: ['ALL SIGNAL LIVES SPENT', 'RUN ENDED.', `${state.score} virtual sats. Restart this route or generate a fresh seed.`, 'RESTART ROUTE'],
  };
  return copy[state.status] || copy.ready;
}
function updateHud(now) {
  $('stageLabel').textContent = `STAGE ${String(state.stage).padStart(2, '0')} / ${state.config.shortName}`;
  $('lapLabel').textContent = `LAP ${Math.min(state.lap, 3)} / 3`;
  $('paceLabel').textContent = state.paceRemaining.toFixed(2);
  $('scoreLabel').textContent = String(state.score).padStart(6, '0');
  $('livesLabel').textContent = `SIGNAL ${state.lives} / 3`;
  $('speedLabel').textContent = String(Math.round(state.speed));
  $('chargeLabel').textContent = `${Math.ceil(state.charge)}%`;
  $('chargeFill').style.width = `${state.charge}%`;
  $('timeLabel').textContent = formatTime(state.lapTime);
  $('bestLap').textContent = records.bestLap ? formatTime(records.bestLap) : '--:--.---';
  $('bestStage').textContent = records.bestStage || '—';
  $('pauseButton').textContent = state.status === 'paused' ? 'RESUME' : 'PAUSE';
  if (document.activeElement !== $('scoreNote')) $('scoreNote').value = makeScoreNote(state, publicKey);
  const panel = $('statusPanel'); panel.hidden = state.status === 'running';
  if (!panel.hidden) {
    const [eyebrow, title, text, button] = statusCopy();
    $('statusEyebrow').textContent = eyebrow; $('statusTitle').textContent = title; $('statusText').textContent = text; $('primaryButton').textContent = button;
    $('newRouteButton').hidden = state.status !== 'gameOver';
  }
  if (now > messageUntil && state.status === 'running') $('message').textContent = state.boosting ? 'LIGHTNING BOOST' : state.gripTimer > 0 ? 'GRIP LOST' : '';
}

let previous = performance.now(); let lastHud = 0;
function frame(now) {
  const dt = Math.min(.05, Math.max(0, (now - previous) / 1000)); previous = now;
  if (state.status === 'running') updateGame(state, input, dt);
  processEvents(drainEvents(state)); synth.boost(state.status === 'running' && state.boosting);
  const fitted = fitCanvas(canvas); renderGame(fitted.ctx, state, fitted.width, fitted.height, now / 1000);
  if (now - lastHud > 66) { updateHud(now); lastHud = now; }
  requestAnimationFrame(frame);
}
$('soundButton').textContent = synth.enabled ? 'SOUND ON' : 'SOUND OFF';
$('soundButton').setAttribute('aria-pressed', String(synth.enabled));
updateHud(previous); requestAnimationFrame(frame);
