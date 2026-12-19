/*
 * Firewisp — Mempool Drifter · shared game core
 * Pure Asteroids-style simulation + canvas renderer. No DOM/storage/network.
 * Logical world 540 × 540; adapters scale the canvas by DPR.
 */

export const WORLD = 540;
export const MAX_LIVES = 3;
export const BEST_KEY = 'firewisp.mempool-drifter.best.v1';
export const PLAYER_RADIUS = 12;

const TAU = Math.PI * 2;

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

const rand = (rng, a, b) => a + rng() * (b - a);

export function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

export function wrapPoint(obj, size = WORLD) {
  if (obj.x < 0) obj.x += size;
  if (obj.x >= size) obj.x -= size;
  if (obj.y < 0) obj.y += size;
  if (obj.y >= size) obj.y -= size;
}

function dist(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function createState(seed = (Date.now() ^ 0x9e3779b9) >>> 0) {
  const safeSeed = Number.isFinite(seed) ? seed >>> 0 : 1;
  const starRng = createRng(safeSeed ^ 0x51ed270b);
  const stars = Array.from({ length: 80 }, () => ({
    x: rand(starRng, 0, WORLD),
    y: rand(starRng, 0, WORLD),
    r: rand(starRng, 0.5, 1.8),
    alpha: rand(starRng, 0.2, 0.8),
  }));

  return {
    seed: safeSeed,
    round: 0,
    rng: createRng(safeSeed),
    status: 'menu',
    score: 0,
    wave: 1,
    lives: MAX_LIVES,
    elapsed: 0,
    waveTimer: null,
    alienTimer: 10,
    player: {
      x: WORLD / 2,
      y: WORLD / 2,
      vx: 0,
      vy: 0,
      angle: -Math.PI / 2,
      rotSpeed: 4.8,
      thrustPower: 260,
      radius: PLAYER_RADIUS,
      cooldown: 0,
      shield: 0,
      immunity: 0,
      multiShot: 0,
    },
    thrusting: false,
    asteroids: [],
    bullets: [],
    alienBullets: [],
    particles: [],
    drops: [],
    alien: null,
    stars,
  };
}

export function createAsteroid(state, x, y, size = 3) {
  const { rng, wave } = state;
  const numVerts = Math.floor(rand(rng, 8, 12));
  const offsets = Array.from({ length: numVerts }, () => rand(rng, 0.75, 1.25));
  const radius = size === 3 ? 34 : size === 2 ? 20 : 11;
  const speed = (4 - size) * rand(rng, 25, 45) + wave * 3;
  const moveAngle = rand(rng, 0, TAU);
  return {
    x: x ?? rand(rng, 0, WORLD),
    y: y ?? rand(rng, 0, WORLD),
    vx: Math.cos(moveAngle) * speed,
    vy: Math.sin(moveAngle) * speed,
    size,
    radius,
    angle: rand(rng, 0, TAU),
    rotSpeed: rand(rng, -1.2, 1.2),
    numVerts,
    offsets,
  };
}

function spawnWave(state) {
  const { rng } = state;
  state.asteroids = [];
  state.bullets = [];
  state.alienBullets = [];
  state.drops = [];
  state.alien = null;
  const count = Math.min(8, 3 + state.wave);
  for (let i = 0; i < count; i += 1) {
    let x;
    let y;
    do {
      x = rand(rng, 0, WORLD);
      y = rand(rng, 0, WORLD);
    } while (Math.hypot(x - state.player.x, y - state.player.y) < 130);
    state.asteroids.push(createAsteroid(state, x, y, 3));
  }
  state.alienTimer = rand(rng, 12, 22);
  state.waveTimer = null;
}

export function startRound(state) {
  state.round += 1;
  state.rng = createRng((state.seed + state.round * 0x9e3779b9) >>> 0);
  state.status = 'playing';
  state.score = 0;
  state.wave = 1;
  state.lives = MAX_LIVES;
  state.elapsed = 0;
  state.waveTimer = null;

  const p = state.player;
  p.x = WORLD / 2;
  p.y = WORLD / 2;
  p.vx = 0;
  p.vy = 0;
  p.angle = -Math.PI / 2;
  p.cooldown = 0;
  p.shield = 0;
  p.immunity = 2.5;
  p.multiShot = 0;
  state.thrusting = false;

  state.bullets = [];
  state.alienBullets = [];
  state.particles = [];
  state.drops = [];
  state.alien = null;
  spawnWave(state);
  return state;
}

function spark(state, x, y, color, count = 12) {
  for (let i = 0; i < count; i += 1) {
    const a = rand(state.rng, 0, TAU);
    const s = rand(state.rng, 20, 160);
    state.particles.push({
      x, y,
      vx: Math.cos(a) * s,
      vy: Math.sin(a) * s,
      life: rand(state.rng, 0.25, 0.7),
      color,
    });
  }
}

export function warpPlayer(state) {
  if (state.status !== 'playing') return [];
  const p = state.player;
  spark(state, p.x, p.y, '#a855f7', 25);
  p.x = rand(state.rng, 40, WORLD - 40);
  p.y = rand(state.rng, 40, WORLD - 40);
  p.vx *= 0.2;
  p.vy *= 0.2;
  p.immunity = Math.max(p.immunity, 1.5);
  spark(state, p.x, p.y, '#45f7ff', 25);
  return ['warp'];
}

function fireBullet(state) {
  const p = state.player;
  if (p.cooldown > 0) return false;
  const angles = p.multiShot > 0 ? [p.angle - 0.22, p.angle, p.angle + 0.22] : [p.angle];
  for (const a of angles) {
    state.bullets.push({
      x: p.x + Math.cos(a) * 16,
      y: p.y + Math.sin(a) * 16,
      vx: Math.cos(a) * 440 + p.vx * 0.4,
      vy: Math.sin(a) * 440 + p.vy * 0.4,
      life: 0.95,
    });
  }
  p.cooldown = p.multiShot > 0 ? 0.12 : 0.18;
  return true;
}

function spawnAlien(state) {
  const fromLeft = state.rng() < 0.5;
  state.alien = {
    x: fromLeft ? 0 : WORLD,
    y: rand(state.rng, 60, WORLD - 60),
    vx: (fromLeft ? 1 : -1) * rand(state.rng, 70, 110),
    vy: rand(state.rng, -30, 30),
    radius: 16,
    cooldown: 1.5,
  };
}

function destroyAsteroid(state, index, events) {
  const ast = state.asteroids[index];
  const pts = ast.size === 3 ? 100 : ast.size === 2 ? 200 : 400;
  state.score += pts;
  spark(state, ast.x, ast.y, ast.size === 3 ? '#a855f7' : '#c084fc', ast.size * 8);
  events.push('kill');
  if (state.rng() < 0.12) {
    state.drops.push({
      x: ast.x,
      y: ast.y,
      type: state.rng() < 0.5 ? 'multi' : 'shield',
      life: 12,
    });
  }
  if (ast.size > 1) {
    state.asteroids.push(createAsteroid(state, ast.x, ast.y, ast.size - 1));
    state.asteroids.push(createAsteroid(state, ast.x, ast.y, ast.size - 1));
  }
  state.asteroids.splice(index, 1);
}

function hitPlayer(state, events) {
  const p = state.player;
  if (p.immunity > 0) return;
  if (p.shield > 0) {
    p.shield = 0;
    p.immunity = 1.8;
    spark(state, p.x, p.y, '#45f7ff', 20);
    events.push('shield');
    return;
  }
  state.lives -= 1;
  p.immunity = 2.5;
  p.vx = 0;
  p.vy = 0;
  p.multiShot = 0;
  spark(state, p.x, p.y, '#ff7029', 35);
  events.push('hit');
  if (state.lives <= 0) {
    state.lives = 0;
    state.status = 'over';
    events.push('gameover');
  }
}

export function updateState(state, dt, input = {}) {
  const events = [];
  if (state.status !== 'playing') return events;
  const step = clamp(dt, 0, 0.04);
  state.elapsed += step;

  const p = state.player;
  p.cooldown = Math.max(0, p.cooldown - step);
  p.immunity = Math.max(0, p.immunity - step);
  p.shield = Math.max(0, p.shield - step);
  p.multiShot = Math.max(0, p.multiShot - step);

  const rotate = input.rotate || 0;
  if (rotate < 0) p.angle -= p.rotSpeed * step;
  if (rotate > 0) p.angle += p.rotSpeed * step;

  state.thrusting = Boolean(input.thrust);
  if (state.thrusting) {
    p.vx += Math.cos(p.angle) * p.thrustPower * step;
    p.vy += Math.sin(p.angle) * p.thrustPower * step;
    const ex = p.x - Math.cos(p.angle) * 14;
    const ey = p.y - Math.sin(p.angle) * 14;
    state.particles.push({
      x: ex, y: ey,
      vx: -Math.cos(p.angle) * rand(state.rng, 80, 160) + rand(state.rng, -20, 20),
      vy: -Math.sin(p.angle) * rand(state.rng, 80, 160) + rand(state.rng, -20, 20),
      life: rand(state.rng, 0.15, 0.35),
      color: state.rng() < 0.6 ? '#ff7029' : '#ffd43b',
    });
  }

  const damping = Math.pow(0.985, step * 60);
  p.vx *= damping;
  p.vy *= damping;
  p.x += p.vx * step;
  p.y += p.vy * step;
  wrapPoint(p);

  if (input.fire && fireBullet(state)) events.push('fire');

  // Wave delay (no setTimeout race).
  if (state.waveTimer !== null) {
    state.waveTimer -= step;
    if (state.waveTimer <= 0) {
      state.wave += 1;
      spawnWave(state);
      events.push('wave');
    }
  }

  for (const ast of state.asteroids) {
    ast.x += ast.vx * step;
    ast.y += ast.vy * step;
    ast.angle += ast.rotSpeed * step;
    wrapPoint(ast);
    if (dist(ast, p) < ast.radius + p.radius) hitPlayer(state, events);
    if (state.status === 'over') return events;
  }

  for (let i = state.bullets.length - 1; i >= 0; i -= 1) {
    const b = state.bullets[i];
    b.x += b.vx * step;
    b.y += b.vy * step;
    b.life -= step;
    wrapPoint(b);
    if (b.life <= 0) {
      state.bullets.splice(i, 1);
      continue;
    }
    for (let j = state.asteroids.length - 1; j >= 0; j -= 1) {
      const ast = state.asteroids[j];
      if (dist(b, ast) < ast.radius + 4) {
        state.bullets.splice(i, 1);
        destroyAsteroid(state, j, events);
        break;
      }
    }
    if (state.alien && dist(b, state.alien) < state.alien.radius + 4) {
      state.bullets.splice(i, 1);
      state.score += 1000;
      spark(state, state.alien.x, state.alien.y, '#ff3864', 30);
      state.alien = null;
      state.alienTimer = rand(state.rng, 15, 25);
      events.push('kill');
    }
  }

  if (!state.alien) {
    state.alienTimer -= step;
    if (state.alienTimer <= 0) spawnAlien(state);
  } else {
    const a = state.alien;
    a.x += a.vx * step;
    a.y += a.vy * step;
    a.cooldown -= step;
    if (a.cooldown <= 0) {
      const aim = Math.atan2(p.y - a.y, p.x - a.x);
      state.alienBullets.push({
        x: a.x, y: a.y,
        vx: Math.cos(aim) * 220,
        vy: Math.sin(aim) * 220,
        life: 2.2,
      });
      a.cooldown = rand(state.rng, 1.2, 2.0);
    }
    if (a.x < -30 || a.x > WORLD + 30) {
      state.alien = null;
      state.alienTimer = rand(state.rng, 15, 30);
    } else if (dist(a, p) < a.radius + p.radius) {
      hitPlayer(state, events);
      if (state.status === 'over') return events;
    }
  }

  for (let i = state.alienBullets.length - 1; i >= 0; i -= 1) {
    const ab = state.alienBullets[i];
    ab.x += ab.vx * step;
    ab.y += ab.vy * step;
    ab.life -= step;
    wrapPoint(ab);
    if (ab.life <= 0) {
      state.alienBullets.splice(i, 1);
      continue;
    }
    if (dist(ab, p) < p.radius + 5) {
      state.alienBullets.splice(i, 1);
      hitPlayer(state, events);
      if (state.status === 'over') return events;
    }
  }

  for (let i = state.drops.length - 1; i >= 0; i -= 1) {
    const d = state.drops[i];
    d.life -= step;
    if (dist(d, p) < p.radius + 16) {
      if (d.type === 'multi') p.multiShot = 9;
      else p.shield = 8;
      state.score += 150;
      spark(state, d.x, d.y, '#ffd43b', 18);
      state.drops.splice(i, 1);
      events.push('zap');
      continue;
    }
    if (d.life <= 0) state.drops.splice(i, 1);
  }

  for (let i = state.particles.length - 1; i >= 0; i -= 1) {
    const pt = state.particles[i];
    pt.x += pt.vx * step;
    pt.y += pt.vy * step;
    pt.life -= step;
    if (pt.life <= 0) state.particles.splice(i, 1);
  }

  if (state.asteroids.length === 0 && !state.alien && state.waveTimer === null) {
    state.score += 500;
    state.waveTimer = 1.0;
    events.push('wave-clear');
  }

  return events;
}

/* ── Renderer ──────────────────────────────────────────────────────── */

function poly(ctx, pts, fill, stroke, width = 2, glow = 0) {
  ctx.save();
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i += 1) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  ctx.fillStyle = fill;
  if (glow) { ctx.shadowColor = stroke; ctx.shadowBlur = glow; }
  ctx.fill();
  ctx.lineWidth = width;
  ctx.strokeStyle = stroke;
  ctx.stroke();
  ctx.restore();
}

export function drawState(ctx, state, time, opts = {}) {
  const reduced = Boolean(opts.reducedMotion);
  ctx.fillStyle = '#070510';
  ctx.fillRect(0, 0, WORLD, WORLD);

  for (const s of state.stars) {
    ctx.globalAlpha = s.alpha;
    ctx.fillStyle = '#d6c4ee';
    ctx.fillRect(s.x, s.y, s.r, s.r);
  }
  ctx.globalAlpha = 1;

  // Asteroids
  for (const ast of state.asteroids) {
    const pts = [];
    for (let i = 0; i < ast.numVerts; i += 1) {
      const angle = ast.angle + (i / ast.numVerts) * TAU;
      const r = ast.radius * ast.offsets[i];
      pts.push([ast.x + Math.cos(angle) * r, ast.y + Math.sin(angle) * r]);
    }
    poly(ctx, pts, '#110b1e', ast.size === 3 ? '#a855f7' : '#c084fc', 2, 10);
  }

  // Surveillance drone
  if (state.alien) {
    const a = state.alien;
    ctx.save();
    ctx.translate(a.x, a.y);
    ctx.shadowColor = '#ff3864';
    ctx.shadowBlur = 14;
    ctx.fillStyle = '#330d1e';
    ctx.strokeStyle = '#ff3864';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.ellipse(0, 0, 16, 7, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, -3, 6, Math.PI, 0);
    ctx.stroke();
    ctx.restore();
  }

  // Bullets
  for (const b of state.bullets) {
    ctx.save();
    ctx.fillStyle = state.player.multiShot > 0 ? '#ffd43b' : '#45f7ff';
    ctx.shadowColor = ctx.fillStyle;
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(b.x, b.y, 2.5, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  for (const ab of state.alienBullets) {
    ctx.save();
    ctx.fillStyle = '#ff3864';
    ctx.shadowColor = '#ff3864';
    ctx.shadowBlur = 8;
    ctx.beginPath();
    ctx.arc(ab.x, ab.y, 3, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  // Drops (vector icons, no emoji)
  for (const d of state.drops) {
    ctx.save();
    ctx.translate(d.x, d.y);
    if (d.type === 'multi') {
      const fill = '#ffd43b';
      poly(ctx, [[2, -11], [-7, 2], [-1, 2], [-4, 11], [7, -2], [1, -2]], fill, fill, 1, 12);
    } else {
      ctx.strokeStyle = '#45f7ff';
      ctx.lineWidth = 2.5;
      ctx.shadowColor = '#45f7ff';
      ctx.shadowBlur = 10;
      ctx.beginPath();
      ctx.arc(0, 0, 11, 0, TAU);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -10); ctx.lineTo(0, 10);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Particles
  for (const pt of state.particles) {
    ctx.globalAlpha = Math.min(1, pt.life * 3);
    ctx.fillStyle = pt.color;
    ctx.fillRect(pt.x, pt.y, 3, 3);
  }
  ctx.globalAlpha = 1;

  // Ship
  if (state.status === 'playing' || state.status === 'over') {
    const p = state.player;
    if (state.status === 'playing') {
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.angle);
      if (p.immunity > 0 && !reduced && Math.floor(time * 12) % 2 === 0) ctx.globalAlpha = 0.5;

      if (p.shield > 0) {
        ctx.save();
        ctx.strokeStyle = '#45f7ff';
        ctx.lineWidth = 2.5;
        ctx.shadowColor = '#45f7ff';
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(0, 0, 22, 0, TAU);
        ctx.stroke();
        ctx.restore();
      }

      if (state.thrusting) {
        const f = reduced ? 1 : 0.8 + Math.sin(time * 30) * 0.2;
        poly(ctx, [[-10, -6], [-18 * f, 0], [-10, 6]], '#ffd43b', '#ff7029', 1, 12);
      }

      poly(ctx, [[17, 0], [-12, -11], [-7, 0], [-12, 11]], '#1e112e', '#ff7029', 2.5, 12);
      ctx.save();
      ctx.fillStyle = p.multiShot > 0 ? '#ffd43b' : '#45f7ff';
      ctx.shadowColor = ctx.fillStyle;
      ctx.shadowBlur = 8;
      ctx.beginPath();
      ctx.arc(1, 0, 3.5, 0, TAU);
      ctx.fill();
      ctx.restore();
      ctx.restore();
    }
  }
}

export function hearts(lives) {
  const n = Math.max(0, lives);
  return '♥'.repeat(n) + '♡'.repeat(Math.max(0, MAX_LIVES - n));
}

export function formatScore(score) {
  return Number(score || 0).toLocaleString('en-US');
}
