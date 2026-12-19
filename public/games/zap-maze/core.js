/*
 * Firewisp — Zap Maze · shared game core
 * Pure maze-chase simulation + canvas renderer. No DOM/storage/network.
 * Logical world 532 × 532 (19 × 19 tiles of 28 px); adapters scale by DPR.
 *
 * Mechanics: original maze-chase — collect Zap Shards, dodge four hunting spam
 * programs (Sniffer, Scraper, Jammer, Sybil), trigger Relay Surge nodes to turn
 * the hunt around, purge hunters back to the central firewall chamber.
 */

export const COLS = 19;
export const ROWS = 19;
export const TILE = 28;
export const WORLD_W = COLS * TILE;
export const WORLD_H = ROWS * TILE;
export const WORLD = WORLD_W;

export const MAX_LIVES = 3;
export const BEST_KEY = 'firewisp.zap-maze.best.v1';
export const SOUND_KEY = 'firewisp.zap-maze.sound.v1';

export const TUNNEL_ROW = 9;
export const CHAMBER_C = 9;
export const CHAMBER_R = 9;
export const CHAMBER_HALF = 1;
export const GATE_C = 9;
export const GATE_R = 11;
export const PLAYER_START = { c: 9, r: 15 };

export const PLAYER_SPEED = 6.2;        // tiles / second
export const HUNTER_SPEED = 5.3;
export const HUNTER_STAGE_STEP = 0.18;
export const HUNTER_SPEED_CAP = 2.0;
export const FRIGHT_SPEED = 3.0;
export const EATEN_SPEED = 9.5;
export const IMMUNITY_TIME = 1.8;

export const SURGE_DURATION = 7;
export const SURGE_RECHARGE = 12;
export const STAGE_CLEAR_DELAY = 2.0;

export const SHARD_POINTS = 1;
export const PURGE_POINTS = [21, 42, 84, 168];
export const NOTE_POINTS = 210;
export const STAGE_BONUS_BASE = 500;
export const STAGE_BONUS_STEP = 50;
export const NOTE_EVERY = 24;
export const NOTE_LIFETIME = 9;

export const SCRAPER_LEAD = 4;
export const SYBIL_MAX_LEAD = 5;
export const JAMMER_SWITCH = 6;
export const HUNTER_RELEASE = [0, 1.6, 3.2, 4.8];
export const HUNTER_IDS = ['sniffer', 'scraper', 'jammer', 'sybil'];
export const LOOPS = 12;

export const DIRS = {
  up: { x: 0, y: -1 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
  right: { x: 1, y: 0 },
};
const DIR_LIST = [DIRS.up, DIRS.left, DIRS.down, DIRS.right];
const HOME_OFFSETS = [[-0.55, -0.3], [0.35, -0.55], [-0.3, 0.5], [0.55, 0.25]];
const SURGE_TARGETS = [
  { c: 3, r: 3 },
  { c: COLS - 4, r: 3 },
  { c: 3, r: ROWS - 4 },
  { c: COLS - 4, r: ROWS - 4 },
];

export const COLORS = {
  bg: '#070510',
  surface: '#120D20',
  purple: '#A855F7',
  purpleSoft: '#C084FC',
  orange: '#FF7029',
  gold: '#FFD43B',
  cyan: '#45F7FF',
  green: '#42F5A1',
  rose: '#FF3864',
  magenta: '#F45BCE',
  periwinkle: '#708CFF',
  amber: '#FF9138',
  text: '#F7F1FF',
  muted: '#A99BBB',
};

/* ------------------------------------------------------------------ utils */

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

export function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v));
}

export function wrapCol(c) {
  return ((c % COLS) + COLS) % COLS;
}

export function formatScore(score) {
  return String(Math.max(0, Math.round(score))).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function hearts(lives) {
  const n = clamp(lives, 0, MAX_LIVES);
  return '♥'.repeat(n) + '♡'.repeat(MAX_LIVES - n);
}

export function inChamber(c, r) {
  return Math.abs(c - CHAMBER_C) <= CHAMBER_HALF && Math.abs(r - CHAMBER_R) <= CHAMBER_HALF;
}

/** Tile passability, with the horizontal wrap tunnel on TUNNEL_ROW. */
export function isOpen(maze, c, r) {
  if (!maze || r < 0 || r >= ROWS) return false;
  let col = c;
  if (r === TUNNEL_ROW) col = wrapCol(c);
  else if (c < 0 || c >= COLS) return false;
  return maze.tiles[r * COLS + col] === 0;
}

export function tileOf(entity) {
  return { c: Math.floor(entity.x), r: Math.floor(entity.y) };
}

function tileDistance(c1, r1, c2, r2) {
  let dc = Math.abs(c1 - c2);
  dc = Math.min(dc, COLS - dc);
  const dr = Math.abs(r1 - r2);
  return dc * dc + dr * dr;
}

/* ------------------------------------------------------------------- maze */

/**
 * Build a left/right mirror-symmetric maze: recursive backtracker on the odd
 * cell lattice of the left half (cols 1..9), every carve mirrored to col 18-c,
 * then always-open spine, wrap tunnel, firewall chamber and a set of loops.
 */
export function generateMaze(seed) {
  const safeSeed = Number.isFinite(seed) ? seed >>> 0 : 1;
  const rng = createRng(safeSeed);
  const tiles = new Array(COLS * ROWS).fill(1);

  const set = (c, r, v = 0) => {
    if (c < 0 || c >= COLS || r < 0 || r >= ROWS) return;
    tiles[r * COLS + c] = v;
    tiles[r * COLS + (COLS - 1 - c)] = v;
  };

  const seen = new Set();
  const stack = [[1, 1]];
  seen.add('1,1');
  set(1, 1);

  while (stack.length > 0) {
    const [c, r] = stack[stack.length - 1];
    const options = [];
    for (const [dc, dr] of [[2, 0], [-2, 0], [0, 2], [0, -2]]) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 1 || nc > CHAMBER_C || nr < 1 || nr > ROWS - 2) continue;
      if (seen.has(`${nc},${nr}`)) continue;
      options.push([nc, nr]);
    }
    if (options.length === 0) { stack.pop(); continue; }
    const [nc, nr] = options[Math.floor(rng() * options.length)];
    set((c + nc) / 2, (r + nr) / 2);
    set(nc, nr);
    seen.add(`${nc},${nr}`);
    stack.push([nc, nr]);
  }

  // Always-open structures: central spine, wrap tunnel, firewall chamber.
  for (let r = 1; r <= ROWS - 2; r += 1) set(CHAMBER_C, r);
  for (let c = 0; c < COLS; c += 1) tiles[TUNNEL_ROW * COLS + c] = 0;
  for (let r = CHAMBER_R - CHAMBER_HALF; r <= CHAMBER_R + CHAMBER_HALF; r += 1) {
    for (let c = CHAMBER_C - CHAMBER_HALF; c <= CHAMBER_C + CHAMBER_HALF; c += 1) set(c, r);
  }

  // Open mirrored loop pairs so the chase has more than one route.
  const candidates = [];
  for (let c = 1; c <= COLS - 2 - 8; c += 1) {
    for (let r = 1; r < ROWS - 1; r += 1) {
      if (tiles[r * COLS + c] !== 1) continue;
      const horiz = tiles[r * COLS + (c - 1)] === 0 && tiles[r * COLS + (c + 1)] === 0;
      const vert = tiles[(r - 1) * COLS + c] === 0 && tiles[(r + 1) * COLS + c] === 0;
      if (horiz || vert) candidates.push([c, r]);
    }
  }
  for (let i = candidates.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = candidates[i];
    candidates[i] = candidates[j];
    candidates[j] = tmp;
  }
  let loops = 0;
  for (const [c, r] of candidates) {
    if (loops >= LOOPS) break;
    set(c, r);
    loops += 1;
  }

  // Keep the outer border solid except for the two tunnel mouths.
  for (let c = 0; c < COLS; c += 1) {
    tiles[c] = 1;
    tiles[(ROWS - 1) * COLS + c] = 1;
  }
  for (let r = 0; r < ROWS; r += 1) {
    if (r === TUNNEL_ROW) continue;
    tiles[r * COLS] = 1;
    tiles[r * COLS + COLS - 1] = 1;
  }

  return { cols: COLS, rows: ROWS, tiles, seed: safeSeed, loops };
}

function nearestOpen(maze, target, used) {
  let best = null;
  let bestD = Infinity;
  for (let r = 1; r < ROWS - 1; r += 1) {
    for (let c = 1; c < COLS - 1; c += 1) {
      if (!isOpen(maze, c, r)) continue;
      if (inChamber(c, r)) continue;
      if (c === PLAYER_START.c && r === PLAYER_START.r) continue;
      if (used.has(`${c},${r}`)) continue;
      const d = Math.abs(c - target.c) + Math.abs(r - target.r);
      if (d < bestD) { bestD = d; best = { c, r }; }
    }
  }
  return best;
}

export function findSurgeTiles(maze) {
  const used = new Set();
  const out = [];
  for (const target of SURGE_TARGETS) {
    const pick = nearestOpen(maze, target, used);
    if (!pick) continue;
    used.add(`${pick.c},${pick.r}`);
    out.push(pick);
  }
  return out;
}

/* ---------------------------------------------------------------- entities */

export function createState(seed = (Date.now() ^ 0x9e3779b9) >>> 0) {
  const safeSeed = Number.isFinite(seed) ? seed >>> 0 : 1;
  const state = {
    seed: safeSeed,
    rng: createRng(safeSeed ^ 0x51ed270b),
    status: 'menu',
    round: 0,
    score: 0,
    lives: MAX_LIVES,
    stage: 1,
    elapsed: 0,
    stageTimer: 0,
    surgeTimer: 0,
    purgeChain: 0,
    collected: 0,
    shards: [],
    shardsTotal: 0,
    shardsLeft: 0,
    surgeTiles: [],
    surgeNodes: [],
    note: null,
    jammerMode: 'chase',
    jammerTimer: JAMMER_SWITCH,
    maze: null,
    player: null,
    hunters: [],
    particles: [],
  };
  layoutStage(state);
  resetPositions(state);
  return state;
}

export function layoutStage(state) {
  const mazeSeed = (state.seed ^ Math.imul(state.stage, 0x9e3779b1)) >>> 0;
  const maze = generateMaze(mazeSeed);
  state.maze = maze;
  state.surgeTiles = findSurgeTiles(maze);

  const surgeKeys = new Set(state.surgeTiles.map((t) => `${t.c},${t.r}`));
  const shards = [];
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      if (!isOpen(maze, c, r)) continue;
      if (inChamber(c, r)) continue;
      if (c === PLAYER_START.c && r === PLAYER_START.r) continue;
      if (surgeKeys.has(`${c},${r}`)) continue;
      if (r === TUNNEL_ROW && (c === 0 || c === COLS - 1)) continue;
      shards.push({ c, r, taken: false });
    }
  }
  state.shards = shards;
  state.shardsTotal = shards.length;
  state.shardsLeft = shards.length;
  state.collected = 0;
  state.note = null;
}

export function makeHunter(state, id, index) {
  const off = HOME_OFFSETS[index % HOME_OFFSETS.length];
  return {
    id,
    state: 'chamber',
    x: CHAMBER_C + 0.5 + off[0],
    y: CHAMBER_R + 0.5 + off[1],
    homeX: CHAMBER_C + 0.5 + off[0],
    homeY: CHAMBER_R + 0.5 + off[1],
    dir: { x: 0, y: 0 },
    want: null,
    releaseTimer: HUNTER_RELEASE[index % HUNTER_RELEASE.length],
    patrolIndex: index % Math.max(1, state.surgeNodes.length),
  };
}

export function resetPositions(state) {
  state.player = {
    x: PLAYER_START.c + 0.5,
    y: PLAYER_START.r + 0.5,
    dir: { x: 0, y: 0 },
    want: null,
    immunity: 0,
  };
  state.hunters = HUNTER_IDS.map((id, i) => makeHunter(state, id, i));
  state.surgeNodes = state.surgeTiles.map((t) => ({ c: t.c, r: t.r, ready: true, recharge: 0 }));
  state.surgeTimer = 0;
  state.purgeChain = 0;
  state.jammerMode = 'chase';
  state.jammerTimer = JAMMER_SWITCH;
  state.stageTimer = 0;
  state.note = null;
  state.particles = [];
}

export function startRound(state) {
  state.status = 'playing';
  state.round += 1;
  state.score = 0;
  state.lives = MAX_LIVES;
  state.stage = 1;
  state.elapsed = 0;
  layoutStage(state);
  resetPositions(state);
  state.player.immunity = 1.2;
  return state;
}

export function advanceStage(state) {
  state.stage += 1;
  layoutStage(state);
  resetPositions(state);
  state.player.immunity = 1.2;
}

/* ---------------------------------------------------------------- movement */

const CENTER_EPS = 1e-4;

function atTileCenter(ent) {
  const cx = Math.round(ent.x - 0.5) + 0.5;
  const cy = Math.round(ent.y - 0.5) + 0.5;
  return Math.abs(ent.x - cx) < CENTER_EPS && Math.abs(ent.y - cy) < CENTER_EPS;
}

function snapToCenter(ent) {
  ent.x = Math.round(ent.x - 0.5) + 0.5;
  ent.y = Math.round(ent.y - 0.5) + 0.5;
}

/** Distance from the current position to the next tile centre ahead. */
function distanceToNextCenter(ent) {
  if (ent.dir.x > 0) return Math.floor(ent.x + 0.5) + 0.5 - ent.x;
  if (ent.dir.x < 0) return ent.x - (Math.ceil(ent.x - 0.5) - 0.5);
  if (ent.dir.y > 0) return Math.floor(ent.y + 0.5) + 0.5 - ent.y;
  if (ent.dir.y < 0) return ent.y - (Math.ceil(ent.y - 0.5) - 0.5);
  return 0;
}

function wrapEntity(ent) {
  if (ent.x < 0) ent.x += COLS;
  else if (ent.x >= COLS) ent.x -= COLS;
  if (ent.y < 0) ent.y += ROWS;
  else if (ent.y >= ROWS) ent.y -= ROWS;
}

/**
 * Move an entity `dist` tiles along its direction. At every tile centre the
 * `onCenter` callback may change `ent.dir`; a zero direction stops the entity.
 * Positions never leave open corridors: a blocked direction is zeroed at the
 * centre, so walls cannot be crossed.
 */
export function advanceEntity(ent, dist, maze, onCenter) {
  // A stopped entity belongs on a tile centre; if it was halted mid-tile, settle it.
  if (ent.dir.x === 0 && ent.dir.y === 0 && !atTileCenter(ent)) snapToCenter(ent);
  let remaining = dist;
  let guard = 0;
  while (remaining > 1e-9 && guard < 64) {
    guard += 1;
    if (atTileCenter(ent)) {
      snapToCenter(ent);
      if (onCenter) onCenter(ent);
      if (ent.dir.x === 0 && ent.dir.y === 0) return;
    }
    if (ent.dir.x === 0 && ent.dir.y === 0) return;
    const ahead = distanceToNextCenter(ent);
    if (ahead < 1e-9) {
      // Numerical edge: force a snap on the next pass.
      ent.x = Math.round(ent.x - 0.5) + 0.5;
      ent.y = Math.round(ent.y - 0.5) + 0.5;
      continue;
    }
    const step = Math.min(remaining, ahead);
    ent.x += ent.dir.x * step;
    ent.y += ent.dir.y * step;
    remaining -= step;
    wrapEntity(ent);
  }
}

function tryStart(ent, maze) {
  if (ent.dir.x !== 0 || ent.dir.y !== 0) return;
  if (!ent.want) return;
  const c = Math.floor(ent.x);
  const r = Math.floor(ent.y);
  if (isOpen(maze, c + ent.want.x, r + ent.want.y)) ent.dir = ent.want;
}

export function steerPlayer(state, dirName) {
  const d = DIRS[dirName];
  if (!d || !state.player) return false;
  const p = state.player;
  p.want = d;
  if (p.dir.x === 0 && p.dir.y === 0) {
    const c = Math.floor(p.x);
    const r = Math.floor(p.y);
    if (isOpen(state.maze, c + d.x, r + d.y)) { p.dir = d; return true; }
  }
  return false;
}

function playerOnCenter(state, ent) {
  const maze = state.maze;
  const c = Math.floor(ent.x);
  const r = Math.floor(ent.y);
  if (ent.want && (ent.want.x !== 0 || ent.want.y !== 0) && isOpen(maze, c + ent.want.x, r + ent.want.y)) {
    ent.dir = ent.want;
  }
  if (!(ent.dir.x === 0 && ent.dir.y === 0) && !isOpen(maze, c + ent.dir.x, r + ent.dir.y)) {
    ent.dir = { x: 0, y: 0 };
  }
}

/* ----------------------------------------------------------------- hunters */

export function sybilLookahead(state) {
  const total = state.shardsTotal || 0;
  if (total <= 0) return SYBIL_MAX_LEAD;
  const remaining = clamp(state.shardsLeft / total, 0, 1);
  return Math.round((1 - remaining) * SYBIL_MAX_LEAD);
}

export function hunterSpeed(state, h) {
  if (h.state === 'eaten') return EATEN_SPEED;
  if (state.surgeTimer > 0) return FRIGHT_SPEED;
  let base = HUNTER_SPEED + Math.min(HUNTER_SPEED_CAP, Math.max(0, state.stage - 1) * HUNTER_STAGE_STEP);
  if (h.id === 'sybil') base += sybilLookahead(state) * 0.12;
  return base;
}

export function hunterTarget(state, h) {
  const p = state.player;
  const pc = Math.floor(p.x);
  const pr = Math.floor(p.y);
  const moving = p.dir.x !== 0 || p.dir.y !== 0;
  switch (h.id) {
    case 'sniffer':
      return { c: pc, r: pr };
    case 'scraper': {
      const lead = moving ? SCRAPER_LEAD : 0;
      return { c: wrapCol(pc + p.dir.x * lead), r: pr + p.dir.y * lead };
    }
    case 'jammer': {
      if (state.jammerMode === 'patrol' && state.surgeNodes.length > 0) {
        const node = state.surgeNodes[h.patrolIndex % state.surgeNodes.length];
        return { c: node.c, r: node.r };
      }
      return { c: pc, r: pr };
    }
    case 'sybil': {
      const k = sybilLookahead(state);
      return { c: wrapCol(pc + p.dir.x * k), r: pr + p.dir.y * k };
    }
    default:
      return { c: pc, r: pr };
  }
}

/** Greedy tile-graph step: no reversing unless forced (dead end). */
export function pickDir(maze, c, r, current, target) {
  const reverse = { x: -current.x, y: -current.y };
  let best = null;
  let bestScore = Infinity;
  for (const d of DIR_LIST) {
    if (d.x === reverse.x && d.y === reverse.y) continue;
    if (!isOpen(maze, c + d.x, r + d.y)) continue;
    const nc = wrapCol(c + d.x);
    const nr = r + d.y;
    const score = tileDistance(nc, nr, target.c, target.r);
    if (score < bestScore) { bestScore = score; best = d; }
  }
  if (best) return best;
  for (const d of DIR_LIST) {
    if (!isOpen(maze, c + d.x, r + d.y)) continue;
    return d;
  }
  return null;
}

/** Shortest-path first step (BFS) — used by purged hunters flying home. */
export function bfsStep(maze, fromC, fromR, targetC, targetR) {
  if (fromC === targetC && fromR === targetR) return null;
  const startKey = `${fromC},${fromR}`;
  const targetKey = `${targetC},${targetR}`;
  const prev = new Map([[startKey, null]]);
  const queue = [[fromC, fromR]];
  let head = 0;
  let found = false;
  while (head < queue.length) {
    const [c, r] = queue[head];
    head += 1;
    if (c === targetC && r === targetR) { found = true; break; }
    for (const d of DIR_LIST) {
      if (!isOpen(maze, c + d.x, r + d.y)) continue;
      const nc = wrapCol(c + d.x);
      const nr = r + d.y;
      const key = `${nc},${nr}`;
      if (prev.has(key)) continue;
      prev.set(key, `${c},${r}`);
      queue.push([nc, nr]);
    }
  }
  if (!found) return null;
  let key = targetKey;
  let parent = prev.get(key);
  while (parent !== null && parent !== undefined && parent !== startKey) {
    key = parent;
    parent = prev.get(key);
  }
  if (parent === null || parent === undefined) return null;
  const [tc, tr] = key.split(',').map(Number);
  let dc = tc - fromC;
  if (dc > 1) dc -= COLS;
  if (dc < -1) dc += COLS;
  const dr = tr - fromR;
  for (const d of DIR_LIST) {
    if (d.x === dc && d.y === dr) return d;
  }
  return null;
}

function hunterOnCenter(state, h) {
  const c = Math.floor(h.x);
  const r = Math.floor(h.y);
  if (h.id === 'jammer' && state.jammerMode === 'patrol' && state.surgeNodes.length > 0) {
    const node = state.surgeNodes[h.patrolIndex % state.surgeNodes.length];
    if (node.c === c && node.r === r) {
      h.patrolIndex = (h.patrolIndex + 1) % state.surgeNodes.length;
    }
  }
  if (h.state === 'eaten') {
    h.dir = bfsStep(state.maze, c, r, CHAMBER_C, CHAMBER_R) ?? { x: 0, y: 0 };
    return;
  }
  const target = hunterTarget(state, h);
  h.dir = pickDir(state.maze, c, r, h.dir, target) ?? { x: 0, y: 0 };
}

function releaseHunter(state, h, events) {
  h.state = 'active';
  h.x = GATE_C + 0.5;
  h.y = GATE_R + 0.5;
  h.dir = { x: 0, y: -1 };
  h.want = null;
  events.push('release');
}

function sendHunterHome(state, h) {
  const idx = HUNTER_IDS.indexOf(h.id);
  const off = HOME_OFFSETS[Math.max(0, idx) % HOME_OFFSETS.length];
  h.state = 'chamber';
  h.dir = { x: 0, y: 0 };
  h.x = CHAMBER_C + 0.5 + off[0];
  h.y = CHAMBER_R + 0.5 + off[1];
  h.releaseTimer = 1.6;
}

function moveHunter(state, h, step, events) {
  if (h.state === 'chamber') {
    if (h.releaseTimer > 0) h.releaseTimer = Math.max(0, h.releaseTimer - step);
    if (h.releaseTimer <= 0) releaseHunter(state, h, events);
    return;
  }
  advanceEntity(h, hunterSpeed(state, h) * step, state.maze, (ent) => hunterOnCenter(state, ent));
  if (h.state === 'eaten') {
    const t = tileOf(h);
    if (inChamber(t.c, t.r)) {
      sendHunterHome(state, h);
      events.push('hunter-home');
    }
  }
}

function sameSpot(a, b) {
  let dx = Math.abs(a.x - b.x);
  if (dx > COLS / 2) dx = COLS - dx;
  let dy = Math.abs(a.y - b.y);
  if (dy > ROWS / 2) dy = ROWS - dy;
  return dx < 0.6 && dy < 0.6;
}

/* ------------------------------------------------------------- collectibles */

function pushParticles(state, list) {
  for (const p of list) {
    if (state.particles.length >= 80) state.particles.shift();
    state.particles.push(p);
  }
}

function burst(state, tile, color, count, speed = 2.4) {
  const cx = tile.c + 0.5;
  const cy = tile.r + 0.5;
  for (let i = 0; i < count; i += 1) {
    const a = (Math.PI * 2 * i) / count + state.rng() * 0.6;
    const v = speed * (0.5 + state.rng() * 0.7);
    pushParticles(state, [{
      x: cx,
      y: cy,
      vx: Math.cos(a) * v,
      vy: Math.sin(a) * v,
      life: 0.45 + state.rng() * 0.3,
      max: 0.75,
      color,
      size: 2 + state.rng() * 1.5,
    }]);
  }
}

function spawnNote(state) {
  const pc = Math.floor(state.player.x);
  const pr = Math.floor(state.player.y);
  const far = [];
  const all = [];
  for (let r = 1; r < ROWS - 1; r += 1) {
    for (let c = 1; c < COLS - 1; c += 1) {
      if (!isOpen(state.maze, c, r)) continue;
      if (inChamber(c, r)) continue;
      const shard = state.shards.find((s) => s.c === c && s.r === r);
      if (shard && shard.taken) continue;
      all.push({ c, r });
      if (tileDistance(c, r, pc, pr) >= 25) far.push({ c, r });
    }
  }
  const pool = far.length > 0 ? far : all;
  if (pool.length === 0) return null;
  const pick = pool[Math.floor(state.rng() * pool.length)];
  state.note = { c: pick.c, r: pick.r, timer: NOTE_LIFETIME };
  return state.note;
}

function finishStage(state, events) {
  state.score += STAGE_BONUS_BASE + Math.max(0, state.stage - 1) * STAGE_BONUS_STEP;
  state.stageTimer = STAGE_CLEAR_DELAY;
  state.note = null;
  events.push('stage-clear');
}

function collectAt(state, tile, events) {
  for (const s of state.shards) {
    if (!s.taken && s.c === tile.c && s.r === tile.r) {
      s.taken = true;
      state.shardsLeft -= 1;
      state.collected += 1;
      state.score += SHARD_POINTS;
      events.push('shard');
      burst(state, tile, COLORS.gold, 3, 1.4);
      if (state.collected % NOTE_EVERY === 0 && !state.note) {
        if (spawnNote(state)) events.push('note-spawn');
      }
      break;
    }
  }
  if (state.note && state.note.c === tile.c && state.note.r === tile.r) {
    state.score += NOTE_POINTS;
    state.note = null;
    events.push('note');
    burst(state, tile, COLORS.magenta, 10, 2.8);
  }
  if (state.surgeTimer <= 0) {
    for (const node of state.surgeNodes) {
      if (node.ready && node.c === tile.c && node.r === tile.r) {
        node.ready = false;
        node.recharge = SURGE_RECHARGE;
        state.surgeTimer = SURGE_DURATION;
        state.purgeChain = 0;
        events.push('surge');
        burst(state, tile, COLORS.cyan, 10, 3.2);
        break;
      }
    }
  }
  if (state.shardsLeft <= 0 && state.stageTimer <= 0) finishStage(state, events);
}

/* ------------------------------------------------------------------ update */

function resetAfterDeath(state, events) {
  resetPositions(state);
  state.player.immunity = IMMUNITY_TIME;
  state.player.want = null;
  events.push('death');
}

/**
 * Advance the simulation. `input.steer` is an optional buffered direction name
 * ('up' | 'down' | 'left' | 'right'); adapters usually call steerPlayer()
 * directly on input events.
 */
export function updateState(state, dt, input = {}) {
  const events = [];
  if (state.status !== 'playing') return events;
  const step = clamp(dt, 0, 0.05);
  if (step <= 0) return events;
  state.elapsed += step;

  if (state.stageTimer > 0) {
    state.stageTimer -= step;
    if (state.stageTimer <= 0) {
      state.stageTimer = 0;
      advanceStage(state);
      events.push('stage');
    }
    return events;
  }

  // Particles decay regardless of events.
  for (const p of state.particles) {
    p.x += p.vx * step;
    p.y += p.vy * step;
    p.life -= step;
  }
  state.particles = state.particles.filter((p) => p.life > 0);

  if (input && typeof input.steer === 'string') steerPlayer(state, input.steer);

  /* clocks */
  if (state.surgeTimer > 0) {
    state.surgeTimer -= step;
    if (state.surgeTimer <= 0) {
      state.surgeTimer = 0;
      state.purgeChain = 0;
      events.push('surge-end');
    }
  }
  for (const node of state.surgeNodes) {
    if (!node.ready) {
      node.recharge -= step;
      if (node.recharge <= 0) { node.recharge = 0; node.ready = true; }
    }
  }
  if (state.note) {
    state.note.timer -= step;
    if (state.note.timer <= 0) state.note = null;
  }
  state.jammerTimer -= step;
  if (state.jammerTimer <= 0) {
    state.jammerTimer = JAMMER_SWITCH;
    state.jammerMode = state.jammerMode === 'patrol' ? 'chase' : 'patrol';
  }

  /* player */
  const p = state.player;
  tryStart(p, state.maze);
  advanceEntity(p, PLAYER_SPEED * step, state.maze, (ent) => playerOnCenter(state, ent));
  if (p.immunity > 0) p.immunity = Math.max(0, p.immunity - step);

  collectAt(state, tileOf(p), events);
  if (state.stageTimer > 0) return events;

  /* hunters */
  for (const h of state.hunters) moveHunter(state, h, step, events);

  /* collisions */
  if (p.immunity <= 0) {
    for (const h of state.hunters) {
      if (h.state !== 'active') continue;
      if (!sameSpot(p, h)) continue;
      if (state.surgeTimer > 0) {
        const idx = Math.min(state.purgeChain, PURGE_POINTS.length - 1);
        state.score += PURGE_POINTS[idx];
        state.purgeChain = Math.min(state.purgeChain + 1, PURGE_POINTS.length);
        h.state = 'eaten';
        events.push('purge');
        burst(state, tileOf(h), COLORS.cyan, 12, 3.6);
      } else {
        events.push('hit');
        state.lives -= 1;
        burst(state, tileOf(p), COLORS.rose, 14, 3.0);
        if (state.lives <= 0) {
          state.lives = 0;
          state.status = 'over';
          events.push('gameover');
          return events;
        }
        resetAfterDeath(state, events);
        break;
      }
    }
  }

  return events;
}

/* ---------------------------------------------------------------- renderer */

function roundRect(ctx, x, y, w, h, r) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.arcTo(x + w, y, x + w, y + rr, rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.arcTo(x + w, y + h, x + w - rr, y + h, rr);
  ctx.lineTo(x + rr, y + h);
  ctx.arcTo(x, y + h, x, y + h - rr, rr);
  ctx.lineTo(x, y + rr);
  ctx.arcTo(x, y, x + rr, y, rr);
  ctx.closePath();
}

function drawMaze(ctx, maze, time, opts) {
  if (!maze) return;
  const glow = opts.reducedMotion ? 0 : 0.5 + 0.5 * Math.sin(time * 1.6);
  ctx.lineWidth = 1.6;
  for (let r = 0; r < ROWS; r += 1) {
    for (let c = 0; c < COLS; c += 1) {
      if (maze.tiles[r * COLS + c] !== 1) continue;
      const touchesOpen =
        isOpen(maze, c - 1, r) || isOpen(maze, c + 1, r) ||
        isOpen(maze, c, r - 1) || isOpen(maze, c, r + 1);
      if (!touchesOpen) continue;
      const x = c * TILE;
      const y = r * TILE;
      roundRect(ctx, x + 2, y + 2, TILE - 4, TILE - 4, 5);
      ctx.fillStyle = '#170e2a';
      ctx.fill();
      ctx.strokeStyle = `rgba(168,85,247,${0.34 + 0.16 * glow})`;
      ctx.stroke();
    }
  }

  // Wrap-tunnel chevrons at both mouths.
  ctx.strokeStyle = 'rgba(69,247,255,0.55)';
  ctx.lineWidth = 1.4;
  const mouthY = TUNNEL_ROW * TILE + TILE / 2;
  for (const side of [0, 1]) {
    const dir = side === 0 ? -1 : 1;
    const baseX = side === 0 ? TILE * 0.6 : WORLD_W - TILE * 0.6;
    for (let k = 0; k < 2; k += 1) {
      const x = baseX + dir * k * 6;
      ctx.beginPath();
      ctx.moveTo(x + dir * 4, mouthY - 4);
      ctx.lineTo(x, mouthY);
      ctx.lineTo(x + dir * 4, mouthY + 4);
      ctx.stroke();
    }
  }
}

function drawChamber(ctx, time, opts) {
  const x = (CHAMBER_C - CHAMBER_HALF) * TILE + 2;
  const y = (CHAMBER_R - CHAMBER_HALF) * TILE + 2;
  const w = (CHAMBER_HALF * 2 + 1) * TILE - 4;
  const h = (CHAMBER_HALF * 2 + 1) * TILE - 4;
  const pulse = opts.reducedMotion ? 0.5 : 0.4 + 0.3 * Math.sin(time * 2.4);
  roundRect(ctx, x, y, w, h, 10);
  ctx.fillStyle = 'rgba(69,247,255,0.06)';
  ctx.fill();
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = `rgba(69,247,255,${pulse})`;
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.fillStyle = 'rgba(69,247,255,0.55)';
  ctx.font = '600 7px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('FIREWALL', CHAMBER_C * TILE + TILE / 2, y + 9);
}

function drawShards(ctx, state, time, opts) {
  const pulse = opts.reducedMotion ? 1 : 1 + 0.18 * Math.sin(time * 5);
  ctx.beginPath();
  for (const s of state.shards) {
    if (s.taken) continue;
    const cx = (s.c + 0.5) * TILE;
    const cy = (s.r + 0.5) * TILE;
    const r = 3.4 * pulse;
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
  }
  ctx.fillStyle = COLORS.gold;
  ctx.fill();
}

function drawNote(ctx, state, time, opts) {
  if (!state.note) return;
  const cx = (state.note.c + 0.5) * TILE;
  const cy = (state.note.r + 0.5) * TILE;
  const spin = opts.reducedMotion ? 0.6 : time * 2.2;
  const r = 8;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(spin);
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.lineTo(r, 0);
  ctx.lineTo(0, r);
  ctx.lineTo(-r, 0);
  ctx.closePath();
  ctx.fillStyle = COLORS.magenta;
  ctx.fill();
  ctx.strokeStyle = '#ffe6fb';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  ctx.rotate(-spin);
  ctx.fillStyle = '#2a0a26';
  ctx.font = '700 8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('N', 0, 0.5);
  ctx.restore();
}

function drawSurgeNodes(ctx, state, time, opts) {
  const pulse = opts.reducedMotion ? 1 : 1 + 0.14 * Math.sin(time * 4.2);
  for (const node of state.surgeNodes) {
    const cx = (node.c + 0.5) * TILE;
    const cy = (node.r + 0.5) * TILE;
    if (node.ready) {
      ctx.beginPath();
      ctx.arc(cx, cy, 8.5 * pulse, 0, Math.PI * 2);
      ctx.strokeStyle = COLORS.cyan;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = COLORS.cyan;
      ctx.fill();
    } else {
      const progress = 1 - clamp(node.recharge / SURGE_RECHARGE, 0, 1);
      ctx.beginPath();
      ctx.arc(cx, cy, 8.5, 0, Math.PI * 2);
      ctx.strokeStyle = 'rgba(69,247,255,0.2)';
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 8.5, -Math.PI / 2, -Math.PI / 2 + progress * Math.PI * 2);
      ctx.strokeStyle = 'rgba(69,247,255,0.65)';
      ctx.stroke();
    }
  }
}

function drawParticles(ctx, state) {
  for (const p of state.particles) {
    const a = clamp(p.life / p.max, 0, 1);
    ctx.globalAlpha = a;
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x * TILE - p.size / 2, p.y * TILE - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;
}

function dirAngle(dir) {
  if (dir.x > 0) return 0;
  if (dir.x < 0) return Math.PI;
  if (dir.y > 0) return Math.PI / 2;
  if (dir.y < 0) return -Math.PI / 2;
  return -Math.PI / 2;
}

function drawPlayer(ctx, state, time, opts) {
  const p = state.player;
  if (!p) return;
  const cx = p.x * TILE; // tile coordinates → world pixels
  const cy = p.y * TILE;
  const surge = state.surgeTimer > 0;
  const blink = p.immunity > 0 && !opts.reducedMotion ? 0.35 + 0.65 * Math.abs(Math.sin(time * 12)) : 1;

  ctx.save();
  ctx.globalAlpha = blink;
  ctx.translate(cx, cy);
  ctx.rotate(dirAngle(p.dir));
  const squash = opts.reducedMotion ? 1 : 1 + 0.06 * Math.sin(time * 14);

  // Flame body
  ctx.beginPath();
  ctx.moveTo(11 * squash, 0);
  ctx.quadraticCurveTo(3, -8, -7, -7);
  ctx.quadraticCurveTo(-3, -3, -5, 0);
  ctx.quadraticCurveTo(-3, 3, -7, 7);
  ctx.quadraticCurveTo(3, 8, 11 * squash, 0);
  ctx.closePath();
  const grad = ctx.createLinearGradient(-7, 0, 11, 0);
  if (surge) {
    grad.addColorStop(0, COLORS.cyan);
    grad.addColorStop(1, '#eaffff');
  } else {
    grad.addColorStop(0, COLORS.purple);
    grad.addColorStop(0.5, COLORS.orange);
    grad.addColorStop(1, COLORS.gold);
  }
  ctx.fillStyle = grad;
  ctx.fill();
  ctx.strokeStyle = surge ? '#ffffff' : 'rgba(255,212,59,0.85)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Inner core
  ctx.beginPath();
  ctx.moveTo(6 * squash, 0);
  ctx.quadraticCurveTo(0, -3.5, -3, -3);
  ctx.quadraticCurveTo(-1, 0, -3, 3);
  ctx.quadraticCurveTo(0, 3.5, 6 * squash, 0);
  ctx.closePath();
  ctx.fillStyle = '#fff6d8';
  ctx.fill();
  ctx.restore();
}

const HUNTER_COLORS = {
  sniffer: COLORS.cyan,
  scraper: COLORS.rose,
  jammer: COLORS.periwinkle,
  sybil: COLORS.amber,
};

function drawHunterShape(ctx, h, time, opts, fill, stroke) {
  const cx = h.x * TILE;
  const cy = h.y * TILE;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.fillStyle = fill;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = 1.25;

  if (h.id === 'sniffer') {
    ctx.rotate(dirAngle(h.dir));
    ctx.beginPath();
    ctx.moveTo(9, 0);
    ctx.lineTo(-6, -7);
    ctx.lineTo(-3, 0);
    ctx.lineTo(-6, 7);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (h.id === 'scraper') {
    ctx.rotate(dirAngle(h.dir) + Math.PI / 4);
    ctx.beginPath();
    ctx.rect(-6, -6, 12, 12);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.rect(-2.5, -2.5, 5, 5);
    ctx.fillStyle = '#2a0713';
    ctx.fill();
  } else if (h.id === 'jammer') {
    ctx.beginPath();
    for (let i = 0; i < 6; i += 1) {
      const a = (Math.PI / 3) * i - Math.PI / 6;
      const px = Math.cos(a) * 7.5;
      const py = Math.sin(a) * 7.5;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(-3.4, 0, 4.6, 0, Math.PI * 2);
    ctx.arc(3.4, 0, 4.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-3.4, 0, 1.5, 0, Math.PI * 2);
    ctx.arc(3.4, 0, 1.5, 0, Math.PI * 2);
    ctx.fillStyle = '#2a1403';
    ctx.fill();
  }
  ctx.restore();
}

function drawHunters(ctx, state, time, opts) {
  const surge = state.surgeTimer > 0;
  const flash = opts.reducedMotion ? 0 : 0.5 + 0.5 * Math.sin(time * 16);
  for (const h of state.hunters) {
    const base = HUNTER_COLORS[h.id] ?? COLORS.rose;
    if (h.state === 'chamber') {
      const wiggle = opts.reducedMotion ? 0 : Math.sin(time * 3 + h.releaseTimer * 2) * 0.12;
      ctx.save();
      ctx.translate((h.homeX + wiggle) * TILE, h.homeY * TILE);
      ctx.beginPath();
      ctx.arc(0, 0, 5.2, 0, Math.PI * 2);
      ctx.fillStyle = base;
      ctx.globalAlpha = 0.75;
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
      continue;
    }
    if (h.state === 'eaten') {
      ctx.beginPath();
      ctx.arc(h.x * TILE, h.y * TILE, 4.4, 0, Math.PI * 2);
      ctx.strokeStyle = COLORS.cyan;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(h.x * TILE, h.y * TILE, 1.6, 0, Math.PI * 2);
      ctx.fillStyle = '#eaffff';
      ctx.fill();
      continue;
    }
    if (surge) {
      const fill = flash > 0.5 ? '#45f7ff' : '#1e6fa8';
      const stroke = '#f3ffff';
      // Soft halo so the turnaround is readable at a glance.
      ctx.beginPath();
      ctx.arc(h.x * TILE, h.y * TILE, 11, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(69,247,255,${0.08 + 0.1 * flash})`;
      ctx.fill();
      drawHunterShape(ctx, h, time, opts, fill, stroke);
    } else {
      drawHunterShape(ctx, h, time, opts, base, 'rgba(255,255,255,0.55)');
    }
  }
}

/**
 * Render one frame of the simulation into a 2D context scaled to the logical
 * 532 × 532 world. `opts.reducedMotion` disables pulses and flashes.
 */
export function drawState(ctx, state, time, opts = {}) {
  ctx.save();
  const grad = ctx.createLinearGradient(0, 0, WORLD_W, WORLD_H);
  grad.addColorStop(0, '#0b0718');
  grad.addColorStop(1, COLORS.bg);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, WORLD_W, WORLD_H);
  drawMaze(ctx, state.maze, time, opts);
  drawChamber(ctx, time, opts);
  drawShards(ctx, state, time, opts);
  drawSurgeNodes(ctx, state, time, opts);
  drawNote(ctx, state, time, opts);
  drawParticles(ctx, state);
  drawHunters(ctx, state, time, opts);
  drawPlayer(ctx, state, time, opts);
  ctx.restore();
}
