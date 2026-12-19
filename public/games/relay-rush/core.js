/*
 * Firewisp — Relay Rush · shared game core
 *
 * Pure simulation + canvas renderer. No DOM lookups, no storage, no network:
 * the three editions (Firewisp Edition / Napplet Edition / NAPP Edition) wrap
 * this module with their own adapters.
 *
 * Logical world: 600 × 600 (square). The adapter scales the canvas by DPR and
 * maps pointer coordinates into this world.
 */

export const WORLD = 600;
export const MAX_HEALTH = 3;
export const ZAPS_ON_START = 9;
export const ZAP_BASE = 21;
export const ZAP_SHIELD = 42;
export const SHIELD_TIME = 5;
export const RELAY_LIFE = 10;
export const IMMUNITY_TIME = 1.6;
export const ENEMY_MAX = 30;
export const PLAYER_RADIUS = 13;
export const BEST_KEY = 'firewisp.relay-rush.best.v1';

const TAU = Math.PI * 2;

/** Deterministic 32-bit PRNG (mulberry32). */
export function createRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function rand(rng, a, b) {
  return a + rng() * (b - a);
}

export function clamp(n, a, b) {
  return Math.max(a, Math.min(b, n));
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function createState(seed = (Date.now() ^ 0x9e3779b9) >>> 0) {
  const safeSeed = Number.isFinite(seed) ? seed >>> 0 : 1;
  const nodeRng = createRng(safeSeed ^ 0xa5a5a5a5);
  const nodes = Array.from({ length: 32 }, () => ({
    x: rand(nodeRng, 0, WORLD),
    y: rand(nodeRng, 0, WORLD),
    phase: rand(nodeRng, 0, TAU),
  }));

  return {
    seed: safeSeed,
    round: 0,
    rng: createRng(safeSeed),
    status: 'menu', // menu | playing | over
    score: 0,
    health: MAX_HEALTH,
    elapsed: 0,
    spawnTimer: 0,
    relayTimer: 0,
    shield: 0,
    immunity: 0,
    player: { x: WORLD / 2, y: WORLD / 2, r: PLAYER_RADIUS },
    enemies: [],
    zaps: [],
    relays: [],
    particles: [],
    nodes,
  };
}

export function startRound(state) {
  state.round += 1;
  state.rng = createRng((state.seed + state.round * 0x9e3779b9) >>> 0);
  state.status = 'playing';
  state.score = 0;
  state.health = MAX_HEALTH;
  state.elapsed = 0;
  state.shield = 0;
  state.immunity = 1.5;
  state.spawnTimer = 1;
  state.relayTimer = 5;

  state.player.x = WORLD / 2;
  state.player.y = WORLD / 2;

  state.enemies = [];
  state.relays = [];
  state.zaps = [];
  state.particles = [];

  for (let i = 0; i < ZAPS_ON_START; i += 1) addZap(state);
  return state;
}

export function addZap(state) {
  state.zaps.push({
    x: rand(state.rng, 25, WORLD - 25),
    y: rand(state.rng, 25, WORLD - 25),
    phase: rand(state.rng, 0, TAU),
  });
}

export function addEnemy(state) {
  const side = Math.floor(state.rng() * 4);
  const pos =
    side === 0
      ? { x: -20, y: rand(state.rng, 0, WORLD) }
      : side === 1
        ? { x: WORLD + 20, y: rand(state.rng, 0, WORLD) }
        : side === 2
          ? { x: rand(state.rng, 0, WORLD), y: -20 }
          : { x: rand(state.rng, 0, WORLD), y: WORLD + 20 };

  state.enemies.push({
    ...pos,
    speed: rand(state.rng, 48, 78) + Math.min(state.elapsed * 1.1, 90),
    r: 11,
  });
}

function burst(state, x, y, color, count = 15) {
  for (let i = 0; i < count; i += 1) {
    state.particles.push({
      x,
      y,
      vx: rand(state.rng, -110, 110),
      vy: rand(state.rng, -110, 110),
      life: rand(state.rng, 0.2, 0.7),
      color,
    });
  }
}

/**
 * Advance the simulation by dt seconds.
 * input: { moveX, moveY, target: {x,y}|null }
 * Returns an event list: 'zap' | 'shield' | 'kill' | 'hit' | 'gameover'.
 */
export function updateState(state, dt, input = {}) {
  const events = [];
  if (state.status !== 'playing') return events;
  const stepDt = clamp(dt, 0, 0.05);

  state.elapsed += stepDt;
  state.spawnTimer -= stepDt;
  state.relayTimer -= stepDt;
  state.immunity = Math.max(0, state.immunity - stepDt);
  state.shield = Math.max(0, state.shield - stepDt);

  let dx = input.moveX || 0;
  let dy = input.moveY || 0;

  if (dx || dy) {
    input.target = null;
  } else if (input.target) {
    dx = input.target.x - state.player.x;
    dy = input.target.y - state.player.y;
  }

  const length = Math.hypot(dx, dy);
  const speed = state.shield > 0 ? 310 : 255;

  if (length > 0) {
    const movingToTarget = !input.moveX && !input.moveY && input.target;
    const step = movingToTarget ? Math.min(length, speed * stepDt) : speed * stepDt;
    state.player.x += (dx / length) * step;
    state.player.y += (dy / length) * step;

    // Snap when we have reached a pointer target.
    if (movingToTarget && length <= step + 0.01) {
      state.player.x = input.target.x;
      state.player.y = input.target.y;
    }
  }

  state.player.x = clamp(state.player.x, 16, WORLD - 16);
  state.player.y = clamp(state.player.y, 16, WORLD - 16);

  // Spawn enemies faster over time.
  if (state.spawnTimer <= 0) {
    if (state.enemies.length < ENEMY_MAX) addEnemy(state);
    state.spawnTimer = Math.max(0.65, 2.5 - state.elapsed * 0.035);
  }

  // Relays (shield checkpoints) appear periodically.
  if (state.relayTimer <= 0) {
    if (state.relays.length < 2) {
      state.relays.push({
        x: rand(state.rng, 40, WORLD - 40),
        y: rand(state.rng, 40, WORLD - 40),
        life: RELAY_LIFE,
      });
    }
    state.relayTimer = 12;
  }

  // Collect zaps.
  for (let i = state.zaps.length - 1; i >= 0; i -= 1) {
    const zap = state.zaps[i];
    if (distance(state.player, zap) < 25) {
      state.score += state.shield > 0 ? ZAP_SHIELD : ZAP_BASE;
      burst(state, zap.x, zap.y, '#ffda48');
      state.zaps.splice(i, 1);
      addZap(state);
      events.push('zap');
    }
  }

  // Relays grant a 5s shield.
  for (let i = state.relays.length - 1; i >= 0; i -= 1) {
    const relay = state.relays[i];
    relay.life -= stepDt;
    if (distance(state.player, relay) < 30) {
      state.shield = SHIELD_TIME;
      burst(state, relay.x, relay.y, '#bf65ff', 30);
      state.relays.splice(i, 1);
      events.push('shield');
    } else if (relay.life <= 0) {
      state.relays.splice(i, 1);
    }
  }

  // Enemies home in on the player.
  for (let i = state.enemies.length - 1; i >= 0; i -= 1) {
    const enemy = state.enemies[i];
    const angle = Math.atan2(state.player.y - enemy.y, state.player.x - enemy.x);
    enemy.x += Math.cos(angle) * enemy.speed * stepDt;
    enemy.y += Math.sin(angle) * enemy.speed * stepDt;

    if (distance(state.player, enemy) < state.player.r + enemy.r) {
      if (state.shield > 0) {
        burst(state, enemy.x, enemy.y, '#b95cff');
        state.score += 10;
        state.enemies.splice(i, 1);
        events.push('kill');
      } else if (state.immunity <= 0) {
        state.health -= 1;
        state.immunity = IMMUNITY_TIME;
        burst(state, state.player.x, state.player.y, '#ff435c', 25);
        state.enemies.splice(i, 1);
        events.push('hit');

        if (state.health <= 0) {
          state.status = 'over';
          events.push('gameover');
          return events;
        }
      }
    }
  }

  // Particles.
  for (let i = state.particles.length - 1; i >= 0; i -= 1) {
    const p = state.particles[i];
    p.x += p.vx * stepDt;
    p.y += p.vy * stepDt;
    p.life -= stepDt;
    if (p.life <= 0) state.particles.splice(i, 1);
  }

  return events;
}

/* ── Rendering ─────────────────────────────────────────────────────── */

function circle(ctx, x, y, r, color, glow = 0) {
  ctx.save();
  ctx.fillStyle = color;
  if (glow) {
    ctx.shadowBlur = glow;
    ctx.shadowColor = color;
  }
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
  ctx.restore();
}

function ring(ctx, x, y, r, color, width = 2) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.stroke();
  ctx.restore();
}

function drawBackground(ctx, state, time, reducedMotion) {
  const gradient = ctx.createRadialGradient(
    WORLD / 2,
    WORLD / 2,
    10,
    WORLD / 2,
    WORLD / 2,
    430,
  );
  gradient.addColorStop(0, '#1b0d30');
  gradient.addColorStop(1, '#080611');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, WORLD, WORLD);

  ctx.strokeStyle = '#a45cff0b';
  ctx.lineWidth = 1;
  for (let i = 0; i <= WORLD; i += 40) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i, WORLD);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, i);
    ctx.lineTo(WORLD, i);
    ctx.stroke();
  }

  const pulse = reducedMotion ? 0 : 1;
  for (let i = 0; i < state.nodes.length; i += 1) {
    const n = state.nodes[i];
    for (let j = i + 1; j < state.nodes.length; j += 1) {
      const m = state.nodes[j];
      if (distance(n, m) < 130) {
        ctx.strokeStyle = '#ab60ff1c';
        ctx.beginPath();
        ctx.moveTo(n.x, n.y);
        ctx.lineTo(m.x, m.y);
        ctx.stroke();
      }
    }
    circle(ctx, n.x, n.y, 2 + pulse * Math.sin(time + n.phase), '#8040ae');
  }
}

function drawWisp(ctx, state, time, reducedMotion) {
  const { player } = state;
  const flicker = reducedMotion ? 0 : Math.sin(time * 12) * 4;

  ctx.save();
  ctx.translate(player.x, player.y);

  if (state.immunity > 0 && Math.floor(time * 12) % 2 === 0) {
    ctx.globalAlpha = 0.5;
  }

  if (state.shield > 0) {
    circle(ctx, 0, 0, 28, '#ae49ff22');
    ring(ctx, 0, 0, 26 + (reducedMotion ? 0 : Math.sin(time * 7) * 2), '#d298ff', 3);
  }

  ctx.shadowColor = '#ff5a20';
  ctx.shadowBlur = 24;

  ctx.beginPath();
  ctx.moveTo(0, -26 - flicker);
  ctx.bezierCurveTo(5, -13, 18, -7, 15, 5);
  ctx.bezierCurveTo(13, 21, -14, 21, -16, 4);
  ctx.bezierCurveTo(-18, -8, -4, -11, 0, -26 - flicker);
  ctx.fillStyle = '#ff672d';
  ctx.fill();

  ctx.shadowBlur = 0;
  circle(ctx, 0, 4, 11, '#ffb432');
  circle(ctx, 0, 6, 8, '#fff1aa');
  circle(ctx, -4, 3, 2.2, '#341329');
  circle(ctx, 4, 3, 2.2, '#341329');
  ctx.restore();
}

function drawZap(ctx, zap, time, reducedMotion) {
  ctx.save();
  ctx.translate(zap.x, zap.y + (reducedMotion ? 0 : Math.sin(time * 4 + zap.phase) * 3));
  ctx.fillStyle = '#ffdf59';
  ctx.shadowColor = '#ffc400';
  ctx.shadowBlur = 16;

  ctx.beginPath();
  ctx.moveTo(3, -13);
  ctx.lineTo(-9, 2);
  ctx.lineTo(-2, 2);
  ctx.lineTo(-5, 13);
  ctx.lineTo(10, -3);
  ctx.lineTo(2, -3);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawEnemy(ctx, enemy, time, reducedMotion) {
  ctx.save();
  ctx.translate(enemy.x, enemy.y);

  circle(ctx, 0, 0, 13, '#ff3159', 16);
  circle(ctx, 0, 0, 9, '#451024');

  ctx.strokeStyle = '#ff7b91';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-6, -4);
  ctx.lineTo(-2, 0);
  ctx.moveTo(6, -4);
  ctx.lineTo(2, 0);
  ctx.stroke();

  ring(ctx, 0, 0, 15 + (reducedMotion ? 0 : Math.sin(time * 5) * 1.5), '#ff315957', 1);
  ctx.restore();
}

function drawRelay(ctx, relay, time, reducedMotion) {
  ctx.save();
  ctx.translate(relay.x, relay.y);

  circle(ctx, 0, 0, 18, '#8f35e8', 24);
  ring(ctx, 0, 0, 23 + (reducedMotion ? 0 : Math.sin(time * 5) * 3), '#c783ff');
  ctx.rotate(time * 1.5);
  for (let i = 0; i < 3; i += 1) {
    const angle = (i * TAU) / 3;
    circle(ctx, Math.cos(angle) * 10, Math.sin(angle) * 10, 3.5, '#ffffff');
  }
  circle(ctx, 0, 0, 3, '#ffffff');
  ctx.restore();
}

/**
 * Draw one frame. The caller sets up the world transform (600×600) and clears
 * nothing else; the background fills the whole world.
 */
export function drawState(ctx, state, time, opts = {}) {
  const reducedMotion = Boolean(opts.reducedMotion);

  drawBackground(ctx, state, time, reducedMotion);

  for (const zap of state.zaps) drawZap(ctx, zap, time, reducedMotion);
  for (const relay of state.relays) drawRelay(ctx, relay, time, reducedMotion);
  for (const enemy of state.enemies) drawEnemy(ctx, enemy, time, reducedMotion);

  for (const p of state.particles) {
    ctx.save();
    ctx.globalAlpha = Math.min(1, p.life * 2);
    circle(ctx, p.x, p.y, 3, p.color);
    ctx.restore();
  }

  drawWisp(ctx, state, time, reducedMotion);

  if (state.status === 'playing') {
    ctx.fillStyle = '#b696d6';
    ctx.font = 'bold 15px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillText(`ONLINE · ${Math.floor(state.elapsed)}s`, 16, 26);
    if (state.shield > 0) {
      ctx.fillStyle = '#dda4ff';
      ctx.fillText(`RELAY SHIELD ${state.shield.toFixed(1)}s`, 16, 48);
    }
  }
}

export function hearts(health) {
  const full = Math.max(0, health);
  return '♥'.repeat(full) + '♡'.repeat(Math.max(0, MAX_HEALTH - full));
}

export function formatScore(score) {
  return Number(score || 0).toLocaleString('en-US');
}
