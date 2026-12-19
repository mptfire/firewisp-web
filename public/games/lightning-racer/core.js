/*
 * Firewisp — Lightning Racer shared core
 * Pure deterministic simulation + original canvas art. No DOM, storage or network.
 * Distances are track units, times are seconds, scores are virtual sats.
 */

export const GAME = Object.freeze({
  id: 'lightning-racer',
  name: 'Lightning Racer',
  lanes: 3,
  lapsPerStage: 3,
  laneTween: 0.12,
  boostDrain: 35,
  stripCharge: 25,
  cleanLapCharge: 40,
  barrierTimePenalty: 2,
  barrierChargePenalty: 25,
  spinWindow: 0.85,
  oilDuration: 1,
  maxCharge: 100,
  initialCharge: 70,
  initialLives: 3,
  viewDistance: 1180,
  fixedStep: 1 / 120,
});

export const COLORS = Object.freeze({
  space: '#070510', surface: '#120D20', purple: '#A855F7', glow: '#C084FC',
  orange: '#FF7029', gold: '#FFD43B', cyan: '#45F7FF', mint: '#42F5A1',
  rose: '#FF3864', magenta: '#F45BCE', amber: '#FF9138', periwinkle: '#708CFF',
  starlight: '#F7F1FF', muted: '#A99BBB',
});

const STAGE_NAMES = ['IGNITION CAUSEWAY', 'NEON RELAY', 'WARDEN INTERCEPT', 'PLASMA SWITCHYARD', 'VIOLET CASCADE', 'LIGHTNING CROWN'];
const STAGE_COLORS = [COLORS.orange, COLORS.cyan, COLORS.rose, COLORS.mint, COLORS.purple, COLORS.gold];

export function clamp(value, min, max) { return Math.max(min, Math.min(max, value)); }
export function lerp(a, b, t) { return a + (b - a) * t; }
export function smoothstep(t) { const n = clamp(t, 0, 1); return n * n * (3 - 2 * n); }

export function hashSeed(value) {
  const text = String(value ?? 'FIREWISP');
  let hash = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  hash += hash << 13; hash ^= hash >>> 7;
  hash += hash << 3; hash ^= hash >>> 17;
  hash += hash << 5;
  return hash >>> 0;
}

export function createRng(seed) {
  let a = hashSeed(seed) || 0x6d2b79f5;
  return function random() {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function stageConfig(stage = 1) {
  const number = Math.max(1, Math.floor(stage));
  const level = number - 1;
  const boss = number % 3 === 0;
  return Object.freeze({
    stage: number,
    name: number <= 6 ? STAGE_NAMES[level] : `OVERDRIVE ${String(level - 5).padStart(2, '0')}`,
    shortName: number <= 6 ? ['IGNITION', 'NEON RELAY', 'WARDEN', 'SWITCHYARD', 'CASCADE', 'CROWN'][level] : `OVERDRIVE ${level - 5}`,
    lapLength: 3600,
    // Documented ramp: +9 base, +11 pace and +10 boost units/s per stage.
    baseSpeed: 250 + level * 9,
    paceSpeed: 264 + level * 11,
    boostSpeed: 390 + level * 10,
    brakeSpeed: Math.min(190, 135 + level * 3),
    acceleration: 410 + level * 8,
    braking: 610,
    rowGap: Math.max(265, 430 - level * 17),
    doubleBarrierChance: clamp(0.02 + level * 0.045, 0, 0.48),
    sweeperChance: number < 2 ? 0 : clamp(0.12 + level * 0.025, 0, 0.34),
    oilChance: clamp(0.16 + level * 0.012, 0, 0.28),
    boss,
    bossName: boss ? (number === 3 ? 'PACE WARDEN' : `WARDEN MK ${Math.floor(number / 3)}`) : '',
    accent: STAGE_COLORS[level % STAGE_COLORS.length],
  });
}

function trackObject(lap, index, kind, lane, distance, extra = {}) {
  return {
    id: `${lap}:${index}:${kind}:${lane}:${Math.round(distance)}`,
    lap, index, kind, lane, baseLane: lane, targetLane: lane, distance,
    consumed: false, warned: false, dynamic: false, ...extra,
  };
}

/** Same seed + stage always returns the same three-lap object sequence. */
export function generateTrack(seed = 'FIREWISP', stage = 1) {
  const config = stageConfig(stage);
  const rng = createRng(`${seed}|stage:${config.stage}|lightning-track-v2`);
  const objects = [];
  for (let lap = 1; lap <= GAME.lapsPerStage; lap += 1) {
    let index = 0;
    let row = 0;
    for (let distance = 390; distance < config.lapLength - 190; distance += config.rowGap * (0.88 + rng() * 0.25)) {
      const safeLane = Math.floor(rng() * 3);
      const otherLanes = [0, 1, 2].filter((lane) => lane !== safeLane);
      const roll = rng();
      if (roll < 0.48) {
        const lane = otherLanes[Math.floor(rng() * otherLanes.length)];
        const sweeper = config.sweeperChance > 0 && rng() < config.sweeperChance;
        let targetLane = lane;
        if (sweeper) {
          const options = [lane - 1, lane + 1].filter((n) => n >= 0 && n < 3);
          targetLane = options[Math.floor(rng() * options.length)] ?? lane;
        }
        objects.push(trackObject(lap, index++, 'barrier', lane, distance, {
          variant: sweeper && targetLane !== lane ? 'sweeper' : 'static', targetLane,
        }));
        if (rng() < config.doubleBarrierChance) {
          const second = otherLanes.find((n) => n !== lane);
          if (second !== undefined) objects.push(trackObject(lap, index++, 'barrier', second, distance + rng() * 24 - 12, { variant: 'static' }));
        }
        // A reachable charge line rewards reading the safe lane.
        if (rng() < 0.57) objects.push(trackObject(lap, index++, 'charge', safeLane, distance + 82, { variant: 'strip' }));
      } else if (roll < 0.48 + config.oilChance) {
        const lane = otherLanes[Math.floor(rng() * otherLanes.length)];
        objects.push(trackObject(lap, index++, 'oil', lane, distance, { variant: config.stage >= 4 && rng() < 0.22 ? 'wide' : 'slick' }));
        objects.push(trackObject(lap, index++, 'charge', safeLane, distance + 35, { variant: 'strip' }));
      } else {
        const lane = rng() < 0.72 ? safeLane : Math.floor(rng() * 3);
        objects.push(trackObject(lap, index++, 'charge', lane, distance, { variant: row % 4 === 3 ? 'long-strip' : 'strip' }));
        if (row % 5 === 4) {
          const lane2 = (lane + 1 + Math.floor(rng() * 2)) % 3;
          objects.push(trackObject(lap, index++, 'charge', lane2, distance + 76, { variant: 'strip' }));
        }
      }
      row += 1;
    }
    // Starting and finishing breathing room; one final risk/reward line.
    objects.push(trackObject(lap, index++, 'charge', (lap + config.stage) % 3, config.lapLength - 145, { variant: 'strip' }));
  }
  return objects.sort((a, b) => a.lap - b.lap || a.distance - b.distance || a.index - b.index);
}

function resetLap(state) {
  state.distance = 0;
  state.paceDistance = 0;
  state.paceElapsed = 0;
  state.paceRemaining = state.config.lapLength / state.config.paceSpeed;
  state.lapTime = 0;
  state.barrierHitThisLap = false;
  state.spinTimer = 0;
  state.gripTimer = 0;
  state.steerQueue = 0;
  state.queueDelay = 0;
  state.boss.warning = 0;
  state.boss.attack = '';
  state.boss.nextAttack = 4.2;
  state.boss.surgeTimer = 0;
}

function resetStage(state, { preserveStageBaseline = false } = {}) {
  state.config = stageConfig(state.stage);
  state.track = generateTrack(state.seed, state.stage);
  state.lap = 1;
  state.lane = 1;
  state.laneFrom = 1;
  state.laneTarget = 1;
  state.lanePosition = 1;
  state.steerElapsed = GAME.laneTween;
  state.steerCooldown = 0;
  state.speed = state.config.baseSpeed;
  state.boosting = false;
  state.braking = false;
  state.distanceTravel = 0;
  state.distanceScoreFraction = 0;
  state.paceLane = 1;
  state.paceLaneFrom = 1;
  state.paceLaneTarget = 1;
  state.paceLaneElapsed = 1;
  state.penaltySeconds = 0;
  state.boss = { phase: 1, attack: '', targetLane: 1, warning: 0, warningTotal: 0, nextAttack: 4.2, attackIndex: 0, surgeTimer: 0 };
  resetLap(state);
  if (!preserveStageBaseline) {
    state.stageStartScore = state.score;
    state.stageStartCharge = state.charge;
    state.stageStartTotalTime = state.totalTime;
    state.stageStartTravel = state.totalTravel;
  }
}

export function createGame(options = {}) {
  const state = {
    seed: String(options.seed ?? 'FIREWISP'),
    stage: Math.max(1, Math.floor(options.stage ?? 1)),
    lives: options.lives ?? GAME.initialLives,
    score: options.score ?? 0,
    charge: options.charge ?? GAME.initialCharge,
    totalTime: 0,
    totalTravel: 0,
    status: 'ready',
    pauseReason: '',
    bestLapThisRun: null,
    lastLapTime: null,
    lapTimes: [],
    stageClears: 0,
    events: [],
    eventSerial: 0,
  };
  resetStage(state);
  return state;
}

function emit(state, type, detail = {}) {
  state.events.push({ id: ++state.eventSerial, type, at: state.totalTime, ...detail });
  if (state.events.length > 80) state.events.splice(0, state.events.length - 80);
}

export function drainEvents(state) { return state.events.splice(0, state.events.length); }
export function startGame(state) {
  if (state.status === 'ready' || state.status === 'paused') {
    state.status = 'running'; state.pauseReason = ''; emit(state, 'start', { stage: state.stage });
  }
  return state;
}

export function pauseGame(state, reason = 'manual') {
  if (state.status === 'running') {
    state.status = 'paused'; state.pauseReason = reason; state.boosting = false; state.braking = false;
    emit(state, 'pause', { reason });
  }
}
export function resumeGame(state) {
  if (state.status === 'paused') { state.status = 'running'; state.pauseReason = ''; emit(state, 'resume'); }
}
export function togglePause(state) { if (state.status === 'paused') resumeGame(state); else pauseGame(state); }

function beginLaneSwap(state, direction) {
  const target = clamp(state.laneTarget + Math.sign(direction), 0, 2);
  if (target === state.laneTarget) { emit(state, 'laneBound', { lane: target }); return false; }
  state.laneFrom = state.lanePosition;
  state.laneTarget = target;
  state.lane = target;
  state.steerElapsed = 0;
  state.steerCooldown = GAME.laneTween + 0.025;
  emit(state, 'laneSwap', { from: state.laneFrom, to: target, duration: GAME.laneTween });
  return true;
}

/** Queue a bounded lane swap. Oil delays input, never changes the 120 ms tween. */
export function steer(state, direction) {
  if (state.status !== 'running' || state.spinTimer > 0 || !direction) return false;
  const dir = Math.sign(direction);
  if (state.steerElapsed < GAME.laneTween || state.steerCooldown > 0) {
    state.steerQueue = dir;
    state.queueDelay = 0;
    return false;
  }
  if (state.gripTimer > 0) {
    state.steerQueue = dir;
    state.queueDelay = Math.min(0.18, state.gripTimer);
    return false;
  }
  return beginLaneSwap(state, dir);
}

function updateSteering(state, dt) {
  state.steerCooldown = Math.max(0, state.steerCooldown - dt);
  if (state.steerElapsed < GAME.laneTween) {
    state.steerElapsed = Math.min(GAME.laneTween, state.steerElapsed + dt);
    const t = smoothstep(state.steerElapsed / GAME.laneTween);
    state.lanePosition = lerp(state.laneFrom, state.laneTarget, t);
    if (state.steerElapsed >= GAME.laneTween) state.lanePosition = state.laneTarget;
  } else if (state.steerQueue && state.steerCooldown <= 0 && state.spinTimer <= 0) {
    state.queueDelay -= dt;
    if (state.queueDelay <= 0 && state.gripTimer <= 0) {
      const dir = state.steerQueue; state.steerQueue = 0; beginLaneSwap(state, dir);
    }
  }
}

function updateTrackObjects(state) {
  for (const object of state.track) {
    if (object.lap !== state.lap || object.consumed || object.kind !== 'barrier' || object.variant !== 'sweeper') continue;
    const relative = object.distance - state.distance;
    if (relative < 620 && relative > 30 && !object.warned) {
      object.warned = true;
      emit(state, 'telegraph', { objectId: object.id, lane: object.targetLane, kind: 'sweeper' });
    }
    if (relative < 370 && relative > -20) {
      const t = smoothstep((370 - relative) / 230);
      object.lane = lerp(object.baseLane, object.targetLane, t);
    }
  }
}

function updatePaceCar(state, dt) {
  // The pace car reads a deterministic ideal line: nearest lane without a barrier ahead.
  const lookAhead = state.paceDistance + 180;
  const nearby = state.track.filter((o) => o.lap === state.lap && !o.consumed && o.kind === 'barrier' && Math.abs(o.distance - lookAhead) < 130);
  if (nearby.length && state.paceLaneElapsed >= 0.5) {
    const blocked = new Set(nearby.map((o) => Math.round(o.lane)));
    const candidates = [state.paceLaneTarget, 1, 0, 2].filter((lane, index, all) => all.indexOf(lane) === index && !blocked.has(lane));
    const next = candidates[0] ?? ((state.paceLaneTarget + 1) % 3);
    if (next !== state.paceLaneTarget) {
      state.paceLaneFrom = state.paceLane; state.paceLaneTarget = next; state.paceLaneElapsed = 0;
    }
  }
  state.paceLaneElapsed += dt;
  state.paceLane = lerp(state.paceLaneFrom, state.paceLaneTarget, smoothstep(state.paceLaneElapsed / 0.5));
}

function spawnBossAttack(state) {
  const boss = state.boss;
  const room = state.config.lapLength - state.distance;
  if (boss.attack === 'surge' || room < 720) {
    boss.surgeTimer = 2.1 + boss.phase * 0.25;
    emit(state, 'bossSurge', { phase: boss.phase, duration: boss.surgeTimer });
  } else {
    const kind = boss.attack === 'oil' ? 'oil' : 'barrier';
    const distance = state.distance + 510;
    const object = trackObject(state.lap, 1000 + boss.attackIndex, kind, boss.targetLane, distance, {
      variant: kind === 'oil' ? 'slick' : 'static', dynamic: true,
    });
    object.id = `boss:${state.lap}:${boss.attackIndex}:${kind}`;
    state.track.push(object);
    if (boss.phase >= 3 && kind === 'barrier') {
      // Final phase adds a delayed second lane, always leaving one route open.
      const second = trackObject(state.lap, 1100 + boss.attackIndex, 'barrier', (boss.targetLane + 1) % 3, distance + 95, { variant: 'static', dynamic: true });
      second.id = `boss:${state.lap}:${boss.attackIndex}:second`;
      state.track.push(second);
    }
    emit(state, 'bossAttack', { attack: boss.attack, lane: boss.targetLane, phase: boss.phase });
  }
  boss.attack = '';
  boss.nextAttack = Math.max(4.4, 7.1 - boss.phase * 0.65);
}

function updateBoss(state, dt) {
  if (!state.config.boss) return;
  const boss = state.boss;
  boss.phase = state.lap;
  boss.surgeTimer = Math.max(0, boss.surgeTimer - dt);
  if (boss.warning > 0) {
    boss.warning -= dt;
    if (boss.warning <= 0) spawnBossAttack(state);
    return;
  }
  boss.nextAttack -= dt;
  if (boss.nextAttack <= 0) {
    boss.attackIndex += 1;
    const sequence = ['sweep', 'surge', 'oil'];
    boss.attack = sequence[(boss.attackIndex + state.stage) % sequence.length];
    const rng = createRng(`${state.seed}|boss|${state.stage}|${state.lap}|${boss.attackIndex}`);
    boss.targetLane = Math.floor(rng() * 3);
    boss.warningTotal = Math.max(0.8, 1.45 - (boss.phase - 1) * 0.16);
    boss.warning = boss.warningTotal;
    emit(state, 'bossWarning', { attack: boss.attack, lane: boss.targetLane, duration: boss.warning, phase: boss.phase });
  }
}

function addCharge(state, amount) { state.charge = clamp(state.charge + amount, 0, GAME.maxCharge); }

function collide(state, object) {
  if (object.consumed) return;
  object.consumed = true;
  if (object.kind === 'charge') {
    addCharge(state, GAME.stripCharge);
    state.score += 10;
    emit(state, 'charge', { amount: GAME.stripCharge, score: 10, lane: Math.round(object.lane) });
  } else if (object.kind === 'oil') {
    state.gripTimer = GAME.oilDuration;
    state.steerQueue = 0;
    emit(state, 'oil', { duration: GAME.oilDuration, lane: Math.round(object.lane) });
  } else if (object.kind === 'barrier') {
    if (state.spinTimer > 0) {
      emit(state, 'barrierIgnored', { objectId: object.id });
      return;
    }
    state.spinTimer = GAME.spinWindow;
    state.barrierHitThisLap = true;
    state.paceElapsed += GAME.barrierTimePenalty;
    state.penaltySeconds += GAME.barrierTimePenalty;
    addCharge(state, -GAME.barrierChargePenalty);
    state.steerQueue = 0;
    emit(state, 'barrier', {
      objectId: object.id, seconds: GAME.barrierTimePenalty, charge: GAME.barrierChargePenalty,
    });
  }
}

function processCrossings(state, previousDistance) {
  if (state.distance <= previousDistance) return;
  const crossings = state.track
    .filter((o) => o.lap === state.lap && !o.consumed && o.distance > previousDistance && o.distance <= state.distance + 0.0001)
    .sort((a, b) => a.distance - b.distance);
  for (const object of crossings) {
    const width = object.kind === 'oil' && object.variant === 'wide' ? 0.82 : 0.43;
    if (Math.abs(state.lanePosition - object.lane) <= width) collide(state, object);
  }
}

function completeLap(state) {
  const completedLap = state.lap;
  const clean = !state.barrierHitThisLap;
  const time = state.lapTime;
  state.score += 100 + (clean ? 50 : 0);
  if (clean) addCharge(state, GAME.cleanLapCharge);
  state.lastLapTime = time;
  state.lapTimes.push({ stage: state.stage, lap: completedLap, time, clean });
  if (state.bestLapThisRun === null || time < state.bestLapThisRun) state.bestLapThisRun = time;
  emit(state, 'lap', { stage: state.stage, lap: completedLap, time, clean, score: 100 + (clean ? 50 : 0) });
  if (completedLap >= GAME.lapsPerStage) {
    state.score += 250;
    state.stageClears += 1;
    state.status = state.stage === 6 ? 'circuitClear' : 'stageClear';
    state.boosting = false; state.braking = false;
    emit(state, 'stageClear', { stage: state.stage, score: 250, circuit: state.stage === 6 });
    return;
  }
  state.lap += 1;
  resetLap(state);
}

function loseLife(state) {
  if (state.status !== 'running') return;
  state.lives = Math.max(0, state.lives - 1);
  state.boosting = false; state.braking = false;
  state.status = state.lives === 0 ? 'gameOver' : 'lifeLost';
  emit(state, 'lifeLost', { lives: state.lives, stage: state.stage, lap: state.lap });
  if (state.lives === 0) emit(state, 'gameOver', { stage: state.stage, score: state.score });
}

/** Retry resets only this stage attempt. Lives and prior-stage progress remain. */
export function retryStage(state) {
  if (state.status !== 'lifeLost') return false;
  state.score = state.stageStartScore;
  state.charge = Math.max(45, state.stageStartCharge);
  state.totalTime = state.stageStartTotalTime;
  state.totalTravel = state.stageStartTravel;
  resetStage(state, { preserveStageBaseline: true });
  state.status = 'running';
  emit(state, 'retry', { stage: state.stage, lives: state.lives });
  return true;
}

export function advanceStage(state) {
  if (state.status !== 'stageClear' && state.status !== 'circuitClear') return false;
  state.stage += 1;
  state.charge = Math.max(55, state.charge);
  resetStage(state);
  state.status = 'running';
  emit(state, 'stageStart', { stage: state.stage, name: state.config.name, boss: state.config.boss });
  return true;
}

export function updateGame(state, input = {}, dt = GAME.fixedStep) {
  if (state.status !== 'running') return state;
  // Substep large frames so collisions and the 120 ms tween stay exact.
  let remaining = clamp(Number.isFinite(dt) ? dt : 0, 0, 10);
  while (remaining > 0 && state.status === 'running') {
    const step = Math.min(remaining, GAME.fixedStep);
    updateStep(state, input, step);
    remaining -= step;
  }
  return state;
}

function updateStep(state, input, dt) {
  const config = state.config;
  state.totalTime += dt;
  state.lapTime += dt;
  state.spinTimer = Math.max(0, state.spinTimer - dt);
  state.gripTimer = Math.max(0, state.gripTimer - dt);
  updateSteering(state, dt);
  updateTrackObjects(state);
  updateBoss(state, dt);

  const wantsBoost = Boolean(input.boost) && state.charge > 0 && state.spinTimer <= 0 && !input.brake;
  state.boosting = wantsBoost;
  state.braking = Boolean(input.brake) && state.spinTimer <= 0;
  let targetSpeed = config.baseSpeed;
  if (state.boosting) targetSpeed = config.boostSpeed;
  if (state.braking) targetSpeed = config.brakeSpeed;
  if (state.spinTimer > 0) targetSpeed = Math.max(85, config.brakeSpeed * 0.7);
  const rate = targetSpeed < state.speed ? config.braking : config.acceleration;
  state.speed += clamp(targetSpeed - state.speed, -rate * dt, rate * dt);
  state.speed = clamp(state.speed, Math.max(80, config.brakeSpeed * 0.65), config.boostSpeed);

  if (state.boosting) {
    const before = state.charge;
    state.charge = Math.max(0, state.charge - GAME.boostDrain * dt);
    if (before > 0 && state.charge === 0) { state.boosting = false; emit(state, 'boostEmpty'); }
  }

  const previousDistance = state.distance;
  const travel = state.speed * dt;
  state.distance += travel;
  state.totalTravel += travel;
  state.distanceTravel += travel;
  state.distanceScoreFraction += dt;
  while (state.distanceScoreFraction >= 1 - 1e-9) {
    state.score += 1;
    state.distanceScoreFraction -= 1;
    if (state.distanceScoreFraction < 0 && state.distanceScoreFraction > -1e-9) state.distanceScoreFraction = 0;
  }

  const paceRate = state.boss.surgeTimer > 0 ? 1.12 : 1;
  state.paceElapsed += dt * paceRate;
  state.paceDistance = Math.min(config.lapLength, state.paceElapsed * config.paceSpeed);
  state.paceRemaining = Math.max(0, (config.lapLength - state.paceDistance) / config.paceSpeed);
  updatePaceCar(state, dt);
  processCrossings(state, previousDistance);

  // Crossing the line wins a same-frame tie; expiry can never award a phantom lap.
  if (state.distance >= config.lapLength) completeLap(state);
  else if (state.paceRemaining <= 0 || state.paceElapsed * config.paceSpeed >= config.lapLength) loseLife(state);
}

export function formatTime(seconds, fallback = '--:--.---') {
  if (!Number.isFinite(seconds) || seconds < 0) return fallback;
  const minutes = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60);
  const millis = Math.floor((seconds % 1) * 1000);
  return `${String(minutes).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
}

export function makeScoreNote(state, publicKey = '') {
  const best = state.bestLapThisRun === null ? '—' : formatTime(state.bestLapThisRun);
  const keyLine = publicKey ? `\nPublic key: ${publicKey}` : '';
  return `➤ Firewisp — Lightning Racer\nStage ${state.stage} · Lap ${Math.min(state.lap, 3)}/3\n${state.score} virtual sats · Best lap ${best}\nCharge the lanes. Ride the Lightning. Beat the pace car.${keyLine}\n\nVirtual arcade score only — no real Bitcoin, rewards or withdrawals.`;
}

// ------------------------------ Canvas renderer ------------------------------

function roundedRect(ctx, x, y, w, h, r) {
  const radius = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath(); ctx.roundRect(x, y, w, h, radius);
}

export function fitCanvas(canvas, maxDpr = 2) {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(maxDpr, Math.max(1, globalThis.devicePixelRatio || 1));
  const width = Math.max(1, Math.round(rect.width));
  const height = Math.max(1, Math.round(rect.height));
  const pixelWidth = Math.round(width * dpr);
  const pixelHeight = Math.round(height * dpr);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth; canvas.height = pixelHeight;
  }
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.imageSmoothingEnabled = true;
  return { ctx, width, height, dpr };
}

function roadHalf(width, height, y) {
  const horizon = height * 0.075;
  const t = clamp((y - horizon) / (height * 1.04 - horizon), 0, 1);
  return lerp(width * 0.16, width * 0.44, Math.pow(t, 0.88));
}

function objectProjection(state, width, height, trackDistance) {
  const horizon = height * 0.075;
  const playerY = height * 0.79;
  const delta = trackDistance - state.distance;
  const p = 1 - clamp(delta / GAME.viewDistance, 0, 1);
  const y = horizon + (playerY - horizon) * Math.pow(p, 1.32);
  return { y, scale: lerp(0.18, 1.05, Math.pow(p, 1.6)), delta };
}

function laneX(lane, y, width, height) {
  return width / 2 + (lane - 1) * (roadHalf(width, height, y) * 2 / 3);
}

function drawBackground(ctx, state, width, height, time) {
  const gradient = ctx.createLinearGradient(0, 0, 0, height);
  gradient.addColorStop(0, '#090617'); gradient.addColorStop(0.55, COLORS.space); gradient.addColorStop(1, '#030209');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, width, height);
  const rng = createRng(`stars|${state.stage}`);
  for (let i = 0; i < 62; i += 1) {
    const x = rng() * width; const baseY = rng() * height * 0.65;
    const y = (baseY + state.distance * (0.008 + rng() * 0.012)) % (height * 0.72);
    const alpha = 0.14 + rng() * 0.5;
    ctx.fillStyle = `rgba(192,132,252,${alpha})`;
    ctx.fillRect(x, y, rng() < 0.15 ? 2 : 1, rng() < 0.15 ? 2 : 1);
  }
  // Side grid conveys speed without using external art.
  ctx.lineWidth = 1;
  ctx.strokeStyle = 'rgba(168,85,247,0.11)';
  const offset = (state.distance * 0.12) % 42;
  for (let y = height * 0.15 + offset; y < height; y += 42) {
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(width * 0.12, y + 18); ctx.moveTo(width, y); ctx.lineTo(width * 0.88, y + 18); ctx.stroke();
  }
  const glow = ctx.createRadialGradient(width / 2, height * 0.1, 0, width / 2, height * 0.1, width * 0.65);
  glow.addColorStop(0, `${state.config.accent}24`); glow.addColorStop(1, 'transparent');
  ctx.fillStyle = glow; ctx.fillRect(0, 0, width, height * 0.6);
}

function drawRoad(ctx, state, width, height) {
  const horizon = height * 0.075; const bottom = height * 1.04;
  const topHalf = roadHalf(width, height, horizon); const bottomHalf = roadHalf(width, height, bottom);
  ctx.beginPath(); ctx.moveTo(width / 2 - topHalf, horizon); ctx.lineTo(width / 2 + topHalf, horizon);
  ctx.lineTo(width / 2 + bottomHalf, bottom); ctx.lineTo(width / 2 - bottomHalf, bottom); ctx.closePath();
  const road = ctx.createLinearGradient(0, horizon, 0, bottom);
  road.addColorStop(0, '#161027'); road.addColorStop(1, '#0B0815');
  ctx.fillStyle = road; ctx.fill();

  if (state.config.boss && state.boss.warning > 0 && state.boss.attack !== 'surge') {
    const pulse = 0.09 + Math.sin(state.totalTime * 18) * 0.045;
    ctx.fillStyle = `rgba(255,56,100,${pulse})`;
    ctx.beginPath();
    const lane = state.boss.targetLane;
    for (const y of [horizon, bottom]) {
      const laneWidth = roadHalf(width, height, y) * 2 / 3;
      const x = laneX(lane, y, width, height);
      if (y === horizon) { ctx.moveTo(x - laneWidth / 2, y); ctx.lineTo(x + laneWidth / 2, y); }
      else { ctx.lineTo(x + laneWidth / 2, y); ctx.lineTo(x - laneWidth / 2, y); }
    }
    ctx.closePath(); ctx.fill();
  }

  // Lane segments are derived from track distance and therefore move at true speed.
  const spacing = 150;
  const start = Math.floor(state.distance / spacing) * spacing;
  for (let d = start; d < state.distance + GAME.viewDistance; d += spacing) {
    const a = objectProjection(state, width, height, d);
    const b = objectProjection(state, width, height, d + 62);
    if (a.delta < -50 || b.delta > GAME.viewDistance) continue;
    for (let boundary = 0; boundary < 2; boundary += 1) {
      const laneCoord = boundary + 0.5;
      ctx.beginPath();
      ctx.moveTo(laneX(laneCoord, b.y, width, height), b.y);
      ctx.lineTo(laneX(laneCoord, a.y, width, height), a.y);
      ctx.strokeStyle = `rgba(169,155,187,${0.13 + a.scale * 0.22})`;
      ctx.lineWidth = Math.max(1, a.scale * 2.2); ctx.stroke();
    }
  }

  for (const side of [-1, 1]) {
    ctx.beginPath(); ctx.moveTo(width / 2 + side * topHalf, horizon); ctx.lineTo(width / 2 + side * bottomHalf, bottom);
    ctx.strokeStyle = state.config.accent; ctx.lineWidth = 3; ctx.shadowColor = state.config.accent; ctx.shadowBlur = 14; ctx.stroke(); ctx.shadowBlur = 0;
    ctx.beginPath(); ctx.moveTo(width / 2 + side * (topHalf + 8), horizon); ctx.lineTo(width / 2 + side * (bottomHalf + 20), bottom);
    ctx.strokeStyle = 'rgba(168,85,247,.35)'; ctx.lineWidth = 1; ctx.stroke();
  }
  // Energy pulses run down both charged rails.
  for (let d = start; d < state.distance + GAME.viewDistance; d += 300) {
    const p = objectProjection(state, width, height, d + 40);
    if (p.delta < -30) continue;
    const half = roadHalf(width, height, p.y);
    ctx.fillStyle = COLORS.gold; ctx.globalAlpha = clamp(p.scale, 0.15, 0.9);
    ctx.fillRect(width / 2 - half - 2, p.y, 4 + p.scale * 5, 2 + p.scale * 5);
    ctx.fillRect(width / 2 + half - 2 - p.scale * 5, p.y, 4 + p.scale * 5, 2 + p.scale * 5);
  }
  ctx.globalAlpha = 1;
}

function drawCharge(ctx, x, y, scale, variant) {
  const w = 48 * scale; const h = (variant === 'long-strip' ? 32 : 20) * scale;
  ctx.save(); ctx.translate(x, y); ctx.shadowColor = COLORS.cyan; ctx.shadowBlur = 16 * scale;
  ctx.fillStyle = 'rgba(69,247,255,.18)'; roundedRect(ctx, -w / 2, -h / 2, w, h, 3 * scale); ctx.fill();
  ctx.shadowBlur = 0; ctx.strokeStyle = COLORS.cyan; ctx.lineWidth = Math.max(0.6, 1.6 * scale); ctx.stroke();
  ctx.fillStyle = COLORS.gold;
  for (let i = -1; i <= 1; i += 1) {
    ctx.beginPath(); ctx.moveTo((i * 12 - 5) * scale, 3 * scale); ctx.lineTo(i * 12 * scale, -5 * scale); ctx.lineTo((i * 12 + 5) * scale, 3 * scale); ctx.closePath(); ctx.fill();
  }
  ctx.restore();
}

function drawBarrier(ctx, object, x, y, scale, time) {
  const w = 57 * scale; const h = 26 * scale;
  ctx.save(); ctx.translate(x, y); ctx.shadowColor = COLORS.rose; ctx.shadowBlur = 13 * scale;
  ctx.fillStyle = '#2A0B1B'; roundedRect(ctx, -w / 2, -h, w, h, 3 * scale); ctx.fill();
  ctx.shadowBlur = 0; ctx.strokeStyle = COLORS.rose; ctx.lineWidth = Math.max(0.7, 2 * scale); ctx.stroke();
  ctx.save(); roundedRect(ctx, -w / 2, -h, w, h, 3 * scale); ctx.clip();
  ctx.strokeStyle = 'rgba(255,56,100,.7)'; ctx.lineWidth = 5 * scale;
  for (let i = -4; i < 5; i += 1) { ctx.beginPath(); ctx.moveTo(i * 15 * scale, 0); ctx.lineTo((i * 15 + 18) * scale, -h); ctx.stroke(); }
  ctx.restore();
  ctx.fillStyle = COLORS.starlight;
  for (const side of [-1, 1]) { ctx.beginPath(); ctx.arc(side * w * 0.35, -h * 0.62, Math.max(0.8, 2.1 * scale), 0, Math.PI * 2); ctx.fill(); }
  if (object.variant === 'sweeper') {
    ctx.strokeStyle = COLORS.gold; ctx.globalAlpha = 0.5 + Math.sin(time * 12) * 0.35; ctx.lineWidth = Math.max(0.6, scale);
    ctx.beginPath(); ctx.moveTo(-w * 0.68, -h * 1.35); ctx.lineTo(w * 0.68, -h * 1.35); ctx.stroke();
  }
  ctx.restore();
}

function drawOil(ctx, x, y, scale, wide) {
  ctx.save(); ctx.translate(x, y); ctx.scale(wide ? 1.45 : 1, 1);
  ctx.fillStyle = 'rgba(2,2,8,.88)'; ctx.strokeStyle = 'rgba(112,140,255,.65)'; ctx.lineWidth = Math.max(0.5, scale);
  ctx.beginPath(); ctx.ellipse(0, 0, 30 * scale, 10 * scale, -0.1, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.strokeStyle = 'rgba(69,247,255,.3)'; ctx.beginPath(); ctx.ellipse(-5 * scale, -2 * scale, 14 * scale, 3 * scale, 0, Math.PI, Math.PI * 1.8); ctx.stroke();
  ctx.restore();
}

function racerPath(ctx, scale) {
  ctx.beginPath(); ctx.moveTo(0, -30 * scale); ctx.lineTo(13 * scale, -11 * scale); ctx.lineTo(22 * scale, 16 * scale);
  ctx.lineTo(9 * scale, 12 * scale); ctx.lineTo(5 * scale, 23 * scale); ctx.lineTo(-5 * scale, 23 * scale);
  ctx.lineTo(-9 * scale, 12 * scale); ctx.lineTo(-22 * scale, 16 * scale); ctx.lineTo(-13 * scale, -11 * scale); ctx.closePath();
}

function drawRacer(ctx, x, y, scale, color, { spin = 0, boost = false, pace = false, grip = 0, time = 0 } = {}) {
  ctx.save(); ctx.translate(x + (grip > 0 ? Math.sin(time * 35) * 7 * grip : 0), y); ctx.rotate(spin);
  if (boost) {
    const flame = 25 + Math.sin(time * 42) * 7;
    const trail = ctx.createLinearGradient(0, 12 * scale, 0, (35 + flame) * scale);
    trail.addColorStop(0, COLORS.starlight); trail.addColorStop(0.25, COLORS.cyan); trail.addColorStop(1, 'transparent');
    ctx.fillStyle = trail; ctx.beginPath(); ctx.moveTo(-7 * scale, 13 * scale); ctx.lineTo(0, (35 + flame) * scale); ctx.lineTo(7 * scale, 13 * scale); ctx.closePath(); ctx.fill();
  }
  ctx.shadowColor = color; ctx.shadowBlur = (boost ? 25 : 14) * scale;
  racerPath(ctx, scale); ctx.fillStyle = pace ? '#191A38' : '#1B1028'; ctx.fill();
  ctx.shadowBlur = 0; ctx.strokeStyle = color; ctx.lineWidth = 2 * scale; ctx.stroke();
  ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(0, -20 * scale); ctx.lineTo(6 * scale, 5 * scale); ctx.lineTo(0, 12 * scale); ctx.lineTo(-6 * scale, 5 * scale); ctx.closePath(); ctx.fill();
  ctx.fillStyle = pace ? COLORS.periwinkle : COLORS.gold; ctx.fillRect(-15 * scale, 7 * scale, 5 * scale, 3 * scale); ctx.fillRect(10 * scale, 7 * scale, 5 * scale, 3 * scale);
  ctx.restore();
}

function drawProgress(ctx, state, width, height) {
  const x = Math.max(13, width * 0.035); const top = height * 0.22; const len = height * 0.46;
  ctx.strokeStyle = 'rgba(169,155,187,.24)'; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x, top); ctx.lineTo(x, top + len); ctx.stroke();
  const drawMarker = (progress, color, label) => {
    const y = top + len * (1 - clamp(progress, 0, 1));
    ctx.fillStyle = color; ctx.shadowColor = color; ctx.shadowBlur = 8; ctx.beginPath(); ctx.arc(x, y, 4, 0, Math.PI * 2); ctx.fill(); ctx.shadowBlur = 0;
    if (width > 420) { ctx.fillStyle = color; ctx.font = '8px ui-monospace, monospace'; ctx.textAlign = 'left'; ctx.fillText(label, x + 9, y + 3); }
  };
  drawMarker(state.distance / state.config.lapLength, state.config.accent, 'YOU');
  drawMarker(state.paceDistance / state.config.lapLength, COLORS.periwinkle, 'PACE');
}

export function renderGame(ctx, state, width, height, time = state.totalTime) {
  ctx.clearRect(0, 0, width, height);
  drawBackground(ctx, state, width, height, time);
  drawRoad(ctx, state, width, height);

  const visible = state.track
    .filter((object) => object.lap === state.lap && !object.consumed && object.distance >= state.distance - 45 && object.distance <= state.distance + GAME.viewDistance)
    .sort((a, b) => b.distance - a.distance);
  for (const object of visible) {
    const p = objectProjection(state, width, height, object.distance);
    const x = laneX(object.lane, p.y, width, height);
    if (object.kind === 'charge') drawCharge(ctx, x, p.y, p.scale, object.variant);
    else if (object.kind === 'barrier') drawBarrier(ctx, object, x, p.y, p.scale, time);
    else drawOil(ctx, x, p.y, p.scale, object.variant === 'wide');
  }

  const paceDelta = state.paceDistance - state.distance;
  if (paceDelta > -120 && paceDelta < GAME.viewDistance) {
    const p = objectProjection(state, width, height, state.paceDistance);
    drawRacer(ctx, laneX(state.paceLane, p.y, width, height), p.y, p.scale * 0.8, COLORS.periwinkle, { pace: true, time });
  }

  const playerY = height * 0.79;
  const playerX = laneX(state.lanePosition, playerY, width, height);
  if (state.boosting) {
    ctx.strokeStyle = 'rgba(69,247,255,.23)';
    for (let i = 0; i < 12; i += 1) {
      const x = (i * 97 + state.stage * 31) % width;
      const y = (i * 73 + time * 900) % height;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 30 + (i % 4) * 12); ctx.stroke();
    }
  }
  const spin = state.spinTimer > 0 ? (GAME.spinWindow - state.spinTimer) * 15 : 0;
  drawRacer(ctx, playerX, playerY, Math.min(1.2, Math.max(0.82, width / 520)), state.config.accent, {
    spin, boost: state.boosting, grip: state.gripTimer, time,
  });

  // Lap line is a physical object: it appears only near the actual crossing.
  const lineDistance = state.config.lapLength;
  if (lineDistance - state.distance < GAME.viewDistance && lineDistance >= state.distance) {
    const p = objectProjection(state, width, height, lineDistance);
    const half = roadHalf(width, height, p.y);
    ctx.fillStyle = state.lap === 3 ? COLORS.gold : COLORS.starlight;
    const cells = 18; const cellW = half * 2 / cells;
    for (let i = 0; i < cells; i += 1) {
      ctx.globalAlpha = i % 2 ? 0.28 : 0.85;
      ctx.fillRect(width / 2 - half + i * cellW, p.y, cellW + 1, Math.max(1, 5 * p.scale));
    }
    ctx.globalAlpha = 1;
  }

  drawProgress(ctx, state, width, height);
  if (state.config.boss && state.boss.warning > 0) {
    const label = state.boss.attack === 'surge' ? 'PACE SURGE' : state.boss.attack === 'oil' ? 'OIL DISPATCH' : 'LANE SWEEP';
    ctx.textAlign = 'center'; ctx.font = `700 ${Math.max(11, width * 0.025)}px ui-monospace, monospace`;
    ctx.fillStyle = COLORS.rose; ctx.shadowColor = COLORS.rose; ctx.shadowBlur = 12;
    ctx.fillText(`${label} // ${state.boss.warning.toFixed(1)}`, width / 2, height * 0.16); ctx.shadowBlur = 0;
  }
  if (state.gripTimer > 0) {
    ctx.textAlign = 'center'; ctx.font = '700 11px ui-monospace, monospace'; ctx.fillStyle = COLORS.periwinkle;
    ctx.fillText('GRIP LOST', width / 2, height * 0.73);
  }
}
