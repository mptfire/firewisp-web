/*
 * Firewisp — Satoshi Miner shared rules + canvas renderer.
 * No DOM storage, network, timers, signer, or host APIs live in this module.
 * All amounts are virtual sats. This is not Bitcoin mining software.
 */

export const SUPPLY_CAP = 21_000_000;
export const HALVING_INTERVAL = 210_000;
export const MAX_HALVINGS = 21;
export const BASE_TAP_YIELD = 4;
export const TAP_COOLDOWN_MS = 180;
export const BLOCK_TAP_INTERVAL = 25;
export const BLOCK_CHANCE = 0.2;
export const BLOCK_BASE_REWARD = 50;
export const MAX_RIG_LEVEL = 10;
export const DEFAULT_SEED = 0x51a7051;

export const PALETTE = Object.freeze({
  space: "#070510",
  surface: "#120D20",
  purple: "#A855F7",
  glow: "#C084FC",
  orange: "#FF7029",
  gold: "#FFD43B",
  cyan: "#45F7FF",
  mint: "#42F5A1",
  rose: "#FF3864",
  magenta: "#F45BCE",
  amber: "#FF9138",
  periwinkle: "#708CFF",
  starlight: "#F7F1FF",
  muted: "#A99BBB",
});

export const RIG_DEFS = Object.freeze([
  { id: "dust", name: "Dust Rig", code: "DST-01", baseRate: 0.8, baseCost: 20, costGrowth: 1.16, color: PALETTE.gold, description: "A pocket hash board. Small, stubborn, always warm." },
  { id: "circuit", name: "Circuit Rig", code: "CRC-08", baseRate: 4.5, baseCost: 140, costGrowth: 1.17, color: PALETTE.orange, description: "Tuned silicon with a dedicated cooling channel." },
  { id: "rack", name: "Rack Miner", code: "RCK-24", baseRate: 24, baseCost: 1_100, costGrowth: 1.18, color: PALETTE.magenta, description: "A full rack of synchronized virtual workers." },
  { id: "pool", name: "Pool Miner", code: "POL-80", baseRate: 125, baseCost: 7_500, costGrowth: 1.19, color: PALETTE.cyan, description: "Combines lanes into one steady stratum stream." },
  { id: "farm", name: "Farm Miner", code: "FRM-320", baseRate: 680, baseCost: 48_000, costGrowth: 1.2, color: PALETTE.mint, description: "Rows of rigs humming behind a sealed coolant loop." },
  { id: "datacentre", name: "Datacentre", code: "DTC-900", baseRate: 4_200, baseCost: 320_000, costGrowth: 1.21, color: PALETTE.periwinkle, description: "An entire virtual facility aimed at the final sats." },
]);

export const UPGRADE_DEFS = Object.freeze([
  { id: "fans", name: "Faster Fans", code: "TAP ×1.10", cost: 90, target: "tap", multiplier: 1.1, description: "+10% manual tap yield. Multiplies with Hash Optimiser." },
  { id: "psu", name: "Better PSU", code: "RIG ×1.15", cost: 420, target: "rigs", multiplier: 1.15, description: "+15% production from every owned rig." },
  { id: "hash", name: "Hash Optimiser", code: "TAP ×1.15", cost: 1_250, target: "tap", multiplier: 1.15, description: "+15% manual tap yield. Stacks multiplicatively." },
  { id: "coolant", name: "Coolant Loop", code: "RIG ×1.20", cost: 3_800, target: "rigs", multiplier: 1.2, description: "+20% production from every owned rig." },
  { id: "stratum", name: "Stratum Boost", code: "RIG ×1.25", cost: 14_000, target: "rigs", multiplier: 1.25, description: "+25% production from every owned rig." },
]);

export const MILESTONES = Object.freeze([
  { id: "spark", name: "First Spark", target: 1_000, label: "1,000" },
  { id: "circuit", name: "Full Circuit", target: 100_000, label: "100,000" },
  { id: "cap", name: "The 21M Cap", target: SUPPLY_CAP, label: "21,000,000" },
]);

const rigById = (id) => RIG_DEFS.find((rig) => rig.id === id);
const upgradeById = (id) => UPGRADE_DEFS.find((upgrade) => upgrade.id === id);
const finite = (value, fallback = 0) => Number.isFinite(value) ? value : fallback;

export function createGame(seed = DEFAULT_SEED) {
  const normalizedSeed = (finite(Number(seed), DEFAULT_SEED) >>> 0) || DEFAULT_SEED;
  return {
    version: 1,
    seed: normalizedSeed,
    rngState: normalizedSeed,
    total: 0,
    balance: 0,
    spent: 0,
    taps: 0,
    blocks: 0,
    rigs: Object.fromEntries(RIG_DEFS.map((rig) => [rig.id, { count: 0, level: 1 }])),
    upgrades: Object.fromEntries(UPGRADE_DEFS.map((upgrade) => [upgrade.id, false])),
    elapsed: 0,
    paused: false,
    ended: false,
    endReason: null,
    lastTapAt: -Infinity,
    lastBlock: null,
  };
}

/** Xorshift32: deterministic, serializable, and independent of host randomness. */
export function nextRandom(rngState) {
  let x = (rngState >>> 0) || DEFAULT_SEED;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  const state = x >>> 0;
  return { state, value: state / 4_294_967_296 };
}

export function getHalvings(total) {
  const bounded = Math.max(0, Math.min(SUPPLY_CAP, finite(total)));
  return Math.min(MAX_HALVINGS, Math.floor(bounded / HALVING_INTERVAL));
}

export function getEpochMultiplier(total) {
  return 2 ** -getHalvings(total);
}

export function getTapMultiplier(state) {
  return UPGRADE_DEFS.reduce(
    (multiplier, upgrade) => upgrade.target === "tap" && state.upgrades[upgrade.id]
      ? multiplier * upgrade.multiplier
      : multiplier,
    1,
  );
}

export function getRigMultiplier(state) {
  return UPGRADE_DEFS.reduce(
    (multiplier, upgrade) => upgrade.target === "rigs" && state.upgrades[upgrade.id]
      ? multiplier * upgrade.multiplier
      : multiplier,
    1,
  );
}

export function getRigRate(state, id) {
  const definition = rigById(id);
  const owned = state.rigs[id];
  if (!definition || !owned) return 0;
  return definition.baseRate * owned.count * owned.level * getRigMultiplier(state) * getEpochMultiplier(state.total);
}

export function getStats(state) {
  const halvings = getHalvings(state.total);
  const epochMultiplier = 2 ** -halvings;
  const tapYield = BASE_TAP_YIELD * getTapMultiplier(state) * epochMultiplier;
  const rigsPerSecond = RIG_DEFS.reduce((sum, rig) => sum + getRigRate(state, rig.id), 0);
  const terminal = halvings >= MAX_HALVINGS;
  const epochFloor = halvings * HALVING_INTERVAL;
  const nextHalvingAt = terminal ? SUPPLY_CAP : (halvings + 1) * HALVING_INTERVAL;
  return {
    halvings,
    epoch: halvings + 1,
    terminal,
    epochMultiplier,
    tapYield,
    tapMultiplier: getTapMultiplier(state),
    rigMultiplier: getRigMultiplier(state),
    rigsPerSecond,
    epochProgress: terminal
      ? (state.total - epochFloor) / (SUPPLY_CAP - epochFloor)
      : (state.total - epochFloor) / HALVING_INTERVAL,
    nextHalvingAt,
    remaining: Math.max(0, SUPPLY_CAP - state.total),
    capProgress: state.total / SUPPLY_CAP,
    nextBlockIn: BLOCK_TAP_INTERVAL - (state.taps % BLOCK_TAP_INTERVAL),
  };
}

function credit(state, requested) {
  if (state.ended || requested <= 0 || !Number.isFinite(requested)) return 0;
  const accepted = Math.min(requested, SUPPLY_CAP - state.total);
  state.total = Math.min(SUPPLY_CAP, state.total + accepted);
  state.balance = Math.max(0, state.balance + accepted);
  if (state.total >= SUPPLY_CAP) {
    state.total = SUPPLY_CAP;
    state.ended = true;
    state.endReason = "cap";
  }
  return accepted;
}

export function tap(state, nowMs) {
  if (state.paused) return { ok: false, reason: "paused", amount: 0, block: null };
  if (state.ended) return { ok: false, reason: "ended", amount: 0, block: null };
  const now = finite(nowMs, 0);
  if (now - state.lastTapAt < TAP_COOLDOWN_MS) {
    return { ok: false, reason: "cooldown", amount: 0, block: null };
  }

  state.lastTapAt = now;
  state.taps += 1;
  const amount = credit(state, getStats(state).tapYield);
  let block = null;

  if (!state.ended && state.taps % BLOCK_TAP_INTERVAL === 0) {
    const roll = nextRandom(state.rngState);
    state.rngState = roll.state;
    if (roll.value < BLOCK_CHANCE) {
      const reward = credit(state, BLOCK_BASE_REWARD * getEpochMultiplier(state.total));
      state.blocks += 1;
      block = {
        height: state.blocks,
        atTap: state.taps,
        reward,
        roll: roll.value,
        epoch: getHalvings(state.total) + 1,
      };
      state.lastBlock = block;
    }
  }
  return { ok: true, reason: "mined", amount, block };
}

/** Ticks are deliberately capped at one second; shells must pause hidden runs. */
export function tick(state, deltaSeconds) {
  if (state.paused || state.ended) return 0;
  const delta = Math.min(1, Math.max(0, finite(deltaSeconds)));
  if (delta <= 0) return 0;
  state.elapsed += delta;
  return credit(state, getStats(state).rigsPerSecond * delta);
}

export function getRigCost(state, id, quantity = 1) {
  const definition = rigById(id);
  const owned = state.rigs[id];
  const count = Math.floor(quantity);
  if (!definition || !owned || count < 1) return Infinity;
  let cost = 0;
  for (let index = 0; index < count; index += 1) {
    cost += Math.ceil(definition.baseCost * definition.costGrowth ** (owned.count + index));
  }
  return cost;
}

export function getRigLevelCost(state, id) {
  const definition = rigById(id);
  const owned = state.rigs[id];
  if (!definition || !owned || owned.count < 1 || owned.level >= MAX_RIG_LEVEL) return Infinity;
  return Math.ceil(definition.baseCost * 2.5 * owned.level ** 2 * (1 + owned.count * 0.12));
}

function debit(state, cost) {
  if (!Number.isFinite(cost) || cost < 0 || state.balance + 1e-8 < cost) return false;
  state.balance = Math.max(0, state.balance - cost);
  state.spent += cost;
  return true;
}

export function buyRig(state, id, quantity = 1) {
  if (state.paused) return { ok: false, reason: "paused" };
  if (state.ended) return { ok: false, reason: "ended" };
  if (!rigById(id)) return { ok: false, reason: "unknown" };
  const count = Math.floor(quantity);
  if (count < 1) return { ok: false, reason: "quantity" };
  const cost = getRigCost(state, id, count);
  if (!debit(state, cost)) return { ok: false, reason: "unaffordable", cost };
  state.rigs[id].count += count;
  return { ok: true, reason: "purchased", cost, quantity: count, id };
}

export function upgradeRig(state, id) {
  if (state.paused) return { ok: false, reason: "paused" };
  if (state.ended) return { ok: false, reason: "ended" };
  const owned = state.rigs[id];
  if (!owned) return { ok: false, reason: "unknown" };
  if (owned.count < 1) return { ok: false, reason: "unowned" };
  if (owned.level >= MAX_RIG_LEVEL) return { ok: false, reason: "max-level" };
  const cost = getRigLevelCost(state, id);
  if (!debit(state, cost)) return { ok: false, reason: "unaffordable", cost };
  owned.level += 1;
  return { ok: true, reason: "upgraded", cost, id, level: owned.level };
}

export function buyUpgrade(state, id) {
  if (state.paused) return { ok: false, reason: "paused" };
  if (state.ended) return { ok: false, reason: "ended" };
  const definition = upgradeById(id);
  if (!definition) return { ok: false, reason: "unknown" };
  if (state.upgrades[id]) return { ok: false, reason: "owned" };
  if (!debit(state, definition.cost)) return { ok: false, reason: "unaffordable", cost: definition.cost };
  state.upgrades[id] = true;
  return { ok: true, reason: "purchased", cost: definition.cost, id };
}

export function getPurchaseOptions(state) {
  const options = [];
  for (const rig of RIG_DEFS) {
    const owned = state.rigs[rig.id];
    options.push({ type: "rig", id: rig.id, name: rig.name, cost: getRigCost(state, rig.id, 1) });
    if (owned.count > 0 && owned.level < MAX_RIG_LEVEL) {
      options.push({ type: "level", id: rig.id, name: `${rig.name} L${owned.level + 1}`, cost: getRigLevelCost(state, rig.id) });
    }
  }
  for (const upgrade of UPGRADE_DEFS) {
    if (!state.upgrades[upgrade.id]) {
      options.push({ type: "upgrade", id: upgrade.id, name: upgrade.name, cost: upgrade.cost });
    }
  }
  return options.filter((option) => Number.isFinite(option.cost)).sort((a, b) => a.cost - b.cost);
}

export function buyCheapest(state) {
  if (state.paused || state.ended) return { ok: false, reason: state.paused ? "paused" : "ended" };
  const option = getPurchaseOptions(state).find((candidate) => candidate.cost <= state.balance + 1e-8);
  if (!option) return { ok: false, reason: "unaffordable" };
  if (option.type === "rig") return buyRig(state, option.id, 1);
  if (option.type === "level") return upgradeRig(state, option.id);
  return buyUpgrade(state, option.id);
}

export function setPaused(state, paused) {
  if (!state.ended) state.paused = Boolean(paused);
  state.lastTapAt = -Infinity;
  return state.paused;
}

export function getMilestones(state) {
  return MILESTONES.map((milestone) => ({
    ...milestone,
    value: Math.min(state.total, milestone.target),
    progress: Math.min(1, state.total / milestone.target),
    complete: state.total >= milestone.target,
  }));
}

export function formatSats(value, maximumFractionDigits) {
  const amount = Math.max(0, finite(value));
  const digits = maximumFractionDigits ?? (amount < 10 && amount % 1 !== 0 ? 2 : amount < 1_000 && amount % 1 !== 0 ? 1 : 0);
  return amount.toLocaleString("en-US", { maximumFractionDigits: digits, minimumFractionDigits: 0 });
}

export function formatDuration(seconds) {
  const total = Math.max(0, Math.floor(finite(seconds)));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

/** DPR-aware original canvas art: a faceted mining core, not a currency logo. */
export function renderMiner(canvas, state, timeMs = 0, effects = {}) {
  if (!canvas || typeof canvas.getContext !== "function") return;
  const rect = canvas.getBoundingClientRect();
  const cssSize = Math.max(1, Math.min(rect.width || 360, rect.height || rect.width || 360));
  const dpr = Math.min(3, Math.max(1, finite(globalThis.devicePixelRatio, 1)));
  const width = Math.max(1, Math.round(cssSize * dpr));
  if (canvas.width !== width || canvas.height !== width) {
    canvas.width = width;
    canvas.height = width;
  }
  const context = canvas.getContext("2d");
  if (!context) return;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  context.clearRect(0, 0, cssSize, cssSize);

  const size = cssSize;
  const center = size / 2;
  const unit = size / 360;
  const time = timeMs / 1000;
  const pulse = Math.max(0, Math.min(1, finite(effects.pulse)));
  const blockFlash = Math.max(0, Math.min(1, finite(effects.blockFlash)));
  const stats = getStats(state);
  const active = !state.paused && !state.ended;

  context.save();
  context.translate(center, center);
  context.scale(unit, unit);

  const aura = context.createRadialGradient(0, 0, 8, 0, 0, 168);
  aura.addColorStop(0, `rgba(255,212,59,${0.16 + pulse * 0.16})`);
  aura.addColorStop(0.38, `rgba(168,85,247,${0.11 + blockFlash * 0.16})`);
  aura.addColorStop(1, "rgba(7,5,16,0)");
  context.fillStyle = aura;
  context.fillRect(-180, -180, 360, 360);

  // Deterministic dust field.
  for (let index = 0; index < 42; index += 1) {
    const angle = index * 2.39996 + time * (index % 3 === 0 && active ? 0.025 : 0);
    const radius = 82 + ((index * 37) % 88);
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius * 0.86;
    const shimmer = 0.18 + 0.28 * (0.5 + 0.5 * Math.sin(time * 1.7 + index));
    context.fillStyle = index % 7 === 0 ? `rgba(69,247,255,${shimmer})` : `rgba(192,132,252,${shimmer})`;
    context.fillRect(x, y, index % 5 === 0 ? 1.8 : 1, index % 5 === 0 ? 1.8 : 1);
  }

  // Epoch progress ring and calibrated tick marks.
  context.lineWidth = 1;
  context.strokeStyle = "rgba(169,155,187,.18)";
  context.beginPath();
  context.arc(0, 0, 139, 0, Math.PI * 2);
  context.stroke();
  context.lineWidth = 2.4;
  context.strokeStyle = blockFlash > 0 ? PALETTE.cyan : PALETTE.gold;
  context.shadowColor = context.strokeStyle;
  context.shadowBlur = 9;
  context.beginPath();
  context.arc(0, 0, 139, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.max(0.006, stats.epochProgress));
  context.stroke();
  context.shadowBlur = 0;

  for (let index = 0; index < 48; index += 1) {
    const angle = index * Math.PI / 24 + (active ? time * 0.018 : 0);
    const inner = index % 4 === 0 ? 146 : 149;
    context.strokeStyle = index % 4 === 0 ? "rgba(255,212,59,.45)" : "rgba(169,155,187,.18)";
    context.lineWidth = index % 4 === 0 ? 1.2 : 0.7;
    context.beginPath();
    context.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
    context.lineTo(Math.cos(angle) * 153, Math.sin(angle) * 153);
    context.stroke();
  }

  // One satellite for each rig class; brightness reflects ownership.
  RIG_DEFS.forEach((rig, index) => {
    const owned = state.rigs[rig.id];
    const angle = index * Math.PI / 3 - Math.PI / 2 + (active ? time * (0.055 + index * 0.006) : 0);
    const radius = 113 + (index % 2) * 8;
    const x = Math.cos(angle) * radius;
    const y = Math.sin(angle) * radius;
    const enabled = owned.count > 0;
    context.save();
    context.translate(x, y);
    context.rotate(angle + Math.PI / 4);
    context.fillStyle = enabled ? rig.color : "rgba(169,155,187,.16)";
    context.shadowColor = rig.color;
    context.shadowBlur = enabled ? 7 + Math.min(8, owned.level) : 0;
    const side = enabled ? 6 + Math.min(4, Math.log2(owned.count + 1)) : 4;
    context.fillRect(-side / 2, -side / 2, side, side);
    if (enabled) {
      context.strokeStyle = "rgba(247,241,255,.55)";
      context.lineWidth = 0.7;
      context.strokeRect(-side / 2 - 2, -side / 2 - 2, side + 4, side + 4);
    }
    context.restore();
  });

  // Rotating broken orbit lines.
  context.save();
  context.rotate(active ? time * 0.09 : 0.2);
  context.setLineDash([28, 12, 4, 12]);
  context.lineWidth = 1;
  context.strokeStyle = `rgba(168,85,247,${0.34 + blockFlash * 0.35})`;
  context.beginPath();
  context.arc(0, 0, 91, 0, Math.PI * 2);
  context.stroke();
  context.restore();
  context.setLineDash([]);

  const coreScale = 1 + pulse * 0.075 + Math.sin(time * 2.2) * (active ? 0.008 : 0);
  context.scale(coreScale, coreScale);
  context.shadowColor = blockFlash > 0 ? PALETTE.cyan : PALETTE.gold;
  context.shadowBlur = 18 + pulse * 26 + blockFlash * 22;

  const diamond = (radius) => {
    context.beginPath();
    context.moveTo(0, -radius);
    context.lineTo(radius * 0.78, 0);
    context.lineTo(0, radius);
    context.lineTo(-radius * 0.78, 0);
    context.closePath();
  };
  diamond(63);
  const coreGradient = context.createLinearGradient(-45, -55, 45, 60);
  coreGradient.addColorStop(0, blockFlash > 0 ? PALETTE.cyan : "#FFF2A6");
  coreGradient.addColorStop(0.35, PALETTE.gold);
  coreGradient.addColorStop(0.68, PALETTE.orange);
  coreGradient.addColorStop(1, PALETTE.purple);
  context.fillStyle = coreGradient;
  context.fill();
  context.shadowBlur = 0;

  context.fillStyle = "rgba(255,255,255,.25)";
  context.beginPath();
  context.moveTo(0, -58);
  context.lineTo(0, 0);
  context.lineTo(-45, 0);
  context.closePath();
  context.fill();
  context.fillStyle = "rgba(7,5,16,.24)";
  context.beginPath();
  context.moveTo(0, 0);
  context.lineTo(45, 0);
  context.lineTo(0, 58);
  context.closePath();
  context.fill();
  context.strokeStyle = "rgba(247,241,255,.75)";
  context.lineWidth = 1.1;
  diamond(63);
  context.stroke();

  // Hash aperture: abstract geometric slit, intentionally no currency symbol.
  context.fillStyle = PALETTE.space;
  diamond(20);
  context.fill();
  context.strokeStyle = PALETTE.starlight;
  context.lineWidth = 2;
  context.beginPath();
  context.moveTo(-8, 0);
  context.lineTo(8, 0);
  context.moveTo(0, -8);
  context.lineTo(0, 8);
  context.stroke();

  if (pulse > 0.02) {
    for (let index = 0; index < 10; index += 1) {
      const angle = index * Math.PI * 0.2 + state.taps * 0.41;
      const radius = 70 + (1 - pulse) * 55 + (index % 3) * 5;
      context.fillStyle = index % 2 ? `rgba(255,212,59,${pulse})` : `rgba(192,132,252,${pulse})`;
      context.fillRect(Math.cos(angle) * radius, Math.sin(angle) * radius, 2.2, 2.2);
    }
  }
  context.restore();
}
