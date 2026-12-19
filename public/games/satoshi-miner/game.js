import {
  BLOCK_TAP_INTERVAL, DEFAULT_SEED, MAX_RIG_LEVEL, RIG_DEFS, SUPPLY_CAP, UPGRADE_DEFS,
  buyCheapest, buyRig, buyUpgrade, createGame, formatDuration, formatSats, getMilestones,
  getRigCost, getRigLevelCost, getRigRate, getStats, renderMiner, setPaused, tap, tick, upgradeRig,
} from "./core.js";

const $ = (id) => document.getElementById(id);
const BEST_KEY = "firewisp.satoshi-miner.best.v1";
const SOUND_KEY = "firewisp.satoshi-miner.sound.v1";
const guardedGet = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const guardedSet = (key, value) => { try { localStorage.setItem(key, String(value)); } catch { /* optional storage */ } };
const precise = (value) => value > 0 && value < 0.01 ? value.toExponential(2) : formatSats(value, value < 100 ? 2 : 1);

let game = createGame(DEFAULT_SEED);
let best = Math.max(0, Math.min(SUPPLY_CAP, Number(guardedGet(BEST_KEY)) || 0));
let sound = guardedGet(SOUND_KEY) !== "false";
let tab = "rigs";
let buyMode = 1;
let run = 1;
let pulseAt = -1000;
let blockAt = -1000;
let audioContext = null;
let toastTimer = 0;
let capHandled = false;
const logItems = ["Fresh mine initialized · guest mode"];

function unlockAudio(force = false) {
  if (!sound && !force) return;
  try {
    if (!audioContext) audioContext = new (window.AudioContext || window.webkitAudioContext)();
    if (audioContext.state === "suspended") void audioContext.resume();
  } catch { /* synthesized audio is optional */ }
}

function play(kind) {
  if (!sound || !audioContext || audioContext.state !== "running") return;
  const notes = { tap: [440], buy: [280, 440], block: [220, 440, 880], error: [130], cap: [262, 392, 523, 784], pause: [260] }[kind] || [300];
  const now = audioContext.currentTime;
  notes.forEach((frequency, index) => {
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = kind === "error" ? "sawtooth" : "sine";
    oscillator.frequency.value = frequency;
    const start = now + index * 0.055;
    gain.gain.setValueAtTime(0.0001, start);
    gain.gain.exponentialRampToValueAtTime(kind === "tap" ? 0.025 : 0.05, start + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.15);
    oscillator.connect(gain); gain.connect(audioContext.destination);
    oscillator.start(start); oscillator.stop(start + 0.17);
  });
}

function toast(message) {
  clearTimeout(toastTimer);
  $("toast").textContent = message;
  $("toast").hidden = false;
  toastTimer = setTimeout(() => { $("toast").hidden = true; }, 2500);
}

function addLog(text) {
  logItems.unshift(text);
  logItems.splice(5);
  $("log").replaceChildren(...logItems.map((item) => {
    const line = document.createElement("div"); line.textContent = `◆ ${item}`; return line;
  }));
}

function saveBest() {
  if (game.total > best) {
    best = Math.min(SUPPLY_CAP, game.total);
    guardedSet(BEST_KEY, best);
  }
}

function buildSlots() {
  $("tap-slots").replaceChildren(...Array.from({ length: BLOCK_TAP_INTERVAL }, () => document.createElement("i")));
}

function buildGoals() {
  $("goals").replaceChildren(...getMilestones(game).map((goal) => {
    const row = document.createElement("div");
    row.className = "goal"; row.dataset.goal = goal.id;
    row.innerHTML = `<div><span>${goal.name}</span><strong>${goal.label}</strong></div><div class="goal-track"><i></i></div><small></small>`;
    return row;
  }));
}

function buildShop() {
  const shop = $("shop");
  if (tab === "rigs") {
    shop.replaceChildren(...RIG_DEFS.map((rig, index) => {
      const owned = game.rigs[rig.id];
      const cost = getRigCost(game, rig.id, buyMode);
      const levelCost = getRigLevelCost(game, rig.id);
      const row = document.createElement("article");
      row.className = `shop-row ${owned.count ? "owned" : ""}`;
      row.style.setProperty("--rig", rig.color);
      row.innerHTML = `<button class="buy-row" data-rig="${rig.id}"><span class="row-number">0${index + 1}</span><span class="rig-symbol">◆</span><span class="row-copy"><strong>${rig.name}</strong><small>${owned.count ? `${owned.count} UNITS · LEVEL ${owned.level}` : rig.code}</small><em data-rate="${rig.id}">+${precise(getRigRate(game, rig.id))} /sec</em></span><span class="row-cost"><strong>${formatSats(cost)}</strong><small>SATS</small></span></button><div class="level-line"><span>${"▪".repeat(owned.count ? owned.level : 0)}${"▫".repeat(owned.count ? MAX_RIG_LEVEL - owned.level : MAX_RIG_LEVEL)}</span><button data-level="${rig.id}" ${!owned.count || owned.level >= MAX_RIG_LEVEL ? "disabled" : ""}>${owned.level >= MAX_RIG_LEVEL ? "MAX LEVEL" : `LV + · ${formatSats(levelCost)}`}</button></div>`;
      return row;
    }));
  } else {
    shop.replaceChildren(...UPGRADE_DEFS.map((upgrade, index) => {
      const row = document.createElement("article");
      row.className = `shop-row upgrade ${game.upgrades[upgrade.id] ? "installed" : ""}`;
      row.innerHTML = `<button class="buy-row" data-upgrade="${upgrade.id}" ${game.upgrades[upgrade.id] ? "disabled" : ""}><span class="row-number">U${index + 1}</span><span class="row-copy"><strong>${upgrade.name}</strong><small>${upgrade.description}</small><em>${upgrade.code}</em></span><span class="row-cost"><strong>${game.upgrades[upgrade.id] ? "INSTALLED" : formatSats(upgrade.cost)}</strong><small>${game.upgrades[upgrade.id] ? "ACTIVE" : "SATS"}</small></span></button>`;
      return row;
    }));
  }
  $("buy-modes").hidden = tab !== "rigs";
  $("rigs-tab").classList.toggle("active", tab === "rigs");
  $("upgrades-tab").classList.toggle("active", tab === "upgrades");
  updateHud();
}

function updateHud() {
  const stats = getStats(game);
  $("total").textContent = formatSats(game.total);
  $("balance").textContent = formatSats(game.balance);
  $("wallet").textContent = formatSats(game.balance);
  $("rate").textContent = `${precise(stats.rigsPerSecond)} /sec`;
  $("tap-yield").textContent = `+${precise(stats.tapYield)}`;
  $("miner-yield").textContent = `+${precise(stats.tapYield)} VIRTUAL SATS`;
  $("best").textContent = formatSats(best);
  $("time").textContent = formatDuration(game.elapsed);
  $("seed").textContent = `SEED ${game.seed.toString(16).toUpperCase().padStart(8, "0")} · RUN ${String(run).padStart(2, "0")}`;
  $("blocks").textContent = String(game.blocks).padStart(3, "0");
  $("next-roll").textContent = stats.nextBlockIn;
  $("rig-count").textContent = `${RIG_DEFS.reduce((sum, rig) => sum + game.rigs[rig.id].count, 0)} RIGS DEPLOYED`;
  $("epoch").textContent = `EPOCH ${String(stats.epoch).padStart(2, "0")}`;
  $("next-halving").textContent = stats.terminal ? "TERMINAL CHAIN" : `NEXT HALVING ${formatSats(stats.nextHalvingAt)}`;
  $("epoch-mult").textContent = `×${stats.epochMultiplier < 0.001 ? stats.epochMultiplier.toExponential(2) : stats.epochMultiplier.toFixed(4)}`;
  $("cap-percent").textContent = `${(stats.capProgress * 100).toFixed(stats.capProgress < 0.001 ? 4 : 2)}% MINED`;
  $("cap-bar").style.width = `${Math.max(game.total ? 0.4 : 0, stats.capProgress * 100)}%`;
  $("halvings").textContent = `${stats.halvings}/21 HALVINGS`;
  $("status").textContent = game.ended ? "SEALED" : game.paused ? "PAUSED" : "LIVE";
  $("status").classList.toggle("live", !game.paused && !game.ended);
  $("pause").textContent = game.paused ? "RESUME" : "PAUSE";
  $("sound").textContent = sound ? "SOUND ON" : "SOUND OFF";
  $("pause-veil").hidden = !game.paused || game.ended;
  $("miner").disabled = game.paused || game.ended;
  $("last-block").textContent = game.lastBlock ? `Block ${game.lastBlock.height} paid ${precise(game.lastBlock.reward)} virtual sats.` : "Every 25 manual taps rolls for a block.";
  [...$("tap-slots").children].forEach((slot, index) => slot.classList.toggle("filled", index < game.taps % BLOCK_TAP_INTERVAL));
  getMilestones(game).forEach((goal) => {
    const row = document.querySelector(`[data-goal="${goal.id}"]`);
    if (!row) return;
    row.classList.toggle("complete", goal.complete);
    row.querySelector(".goal-track i").style.width = `${goal.progress * 100}%`;
    row.querySelector("small").textContent = goal.complete ? "MILESTONE CLEARED" : `${formatSats(goal.target - game.total)} REMAIN`;
  });
  document.querySelectorAll("[data-rate]").forEach((node) => { node.textContent = `+${precise(getRigRate(game, node.dataset.rate))} /sec`; });
}

function completeRun() {
  if (capHandled || !game.ended) return;
  capHandled = true;
  saveBest();
  play("cap");
  addLog("21M cap sealed · run complete");
  const owned = RIG_DEFS.reduce((sum, rig) => sum + game.rigs[rig.id].count, 0);
  $("summary").innerHTML = `<div><span>TIME</span><strong>${formatDuration(game.elapsed)}</strong></div><div><span>TAPS</span><strong>${formatSats(game.taps)}</strong></div><div><span>BLOCKS</span><strong>${game.blocks}</strong></div><div><span>RIGS</span><strong>${owned}</strong></div>`;
  $("cap-modal").hidden = false;
  updateHud();
}

function mine() {
  const result = tap(game, performance.now());
  if (!result.ok) {
    if (result.reason === "paused") toast("Mine paused · press P to resume");
    return;
  }
  pulseAt = performance.now();
  if (result.block) {
    blockAt = performance.now();
    $("block-card").classList.remove("flash");
    void $("block-card").offsetWidth;
    $("block-card").classList.add("flash");
    addLog(`Block ${result.block.height} found · +${precise(result.block.reward)} sats`);
    play("block");
  } else play("tap");
  updateHud();
  if (game.ended) completeRun();
}

function purchaseResult(result, level = false) {
  if (!result.ok) {
    const messages = { unaffordable: "Not enough available sats", "max-level": "Rig already at level 10", owned: "Upgrade already installed", unowned: "Deploy the rig first", paused: "Resume before buying", ended: "Start a fresh mine" };
    toast(messages[result.reason] || "Purchase unavailable"); play("error"); return;
  }
  const name = [...RIG_DEFS, ...UPGRADE_DEFS].find((item) => item.id === result.id)?.name || "Hardware";
  addLog(level ? `${name} raised to level ${result.level}` : `${name} installed · −${formatSats(result.cost)} sats`);
  play("buy"); buildShop();
}

function togglePause() {
  if (game.ended) return;
  setPaused(game, !game.paused);
  play("pause"); updateHud();
}

function restart() {
  saveBest();
  game = createGame((game.seed + 0x9e3779b9) >>> 0);
  run += 1; capHandled = false;
  $("cap-modal").hidden = true; $("restart-modal").hidden = true;
  logItems.length = 0; logItems.push("Fresh mine initialized · clean ledger");
  addLog("No run state carried over");
  buildGoals(); buildShop(); updateHud();
}

function focusRow(direction) {
  const rows = [...document.querySelectorAll(".buy-row")];
  if (!rows.length) return;
  const current = rows.indexOf(document.activeElement);
  rows[(current < 0 ? direction > 0 ? 0 : rows.length - 1 : (current + direction + rows.length) % rows.length)].focus();
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const area = document.createElement("textarea"); area.value = text; document.body.appendChild(area); area.select();
    let copied = false; try { copied = document.execCommand("copy"); } catch { /* no clipboard */ }
    area.remove(); return copied;
  }
}

async function share() {
  const note = `Firewisp — Satoshi Miner ◆\nI mined ${formatSats(game.total)} virtual sats in run ${run}.\n${game.blocks} blocks · ${formatSats(game.taps)} taps · ${formatDuration(game.elapsed)}.\nPersonal best: ${formatSats(Math.max(best, game.ended ? game.total : 0))} virtual sats.\nVirtual sats only — no real Bitcoin, revenue, or withdrawals.\n#FirewispArcade #SatoshiMiner`;
  toast(await copyText(note) ? "Score note copied · nothing published" : "Copy unavailable");
}

$("miner").addEventListener("click", mine);
$("touch-mine").addEventListener("click", mine);
$("pause").addEventListener("click", togglePause);
$("resume").addEventListener("click", togglePause);
$("restart").addEventListener("click", () => { if (game.ended) restart(); else $("restart-modal").hidden = false; });
$("fresh").addEventListener("click", restart);
$("confirm-restart").addEventListener("click", restart);
$("cancel-restart").addEventListener("click", () => { $("restart-modal").hidden = true; });
$("share").addEventListener("click", share);
$("cap-share").addEventListener("click", share);
$("sound").addEventListener("click", () => { sound = !sound; guardedSet(SOUND_KEY, sound); if (sound) unlockAudio(true); updateHud(); });
$("rigs-tab").addEventListener("click", () => { tab = "rigs"; buildShop(); });
$("upgrades-tab").addEventListener("click", () => { tab = "upgrades"; buildShop(); });
$("buy-1").addEventListener("click", () => { buyMode = 1; $("buy-1").classList.add("active"); $("buy-10").classList.remove("active"); buildShop(); });
$("buy-10").addEventListener("click", () => { buyMode = 10; $("buy-10").classList.add("active"); $("buy-1").classList.remove("active"); buildShop(); });
$("cheapest").addEventListener("click", () => purchaseResult(buyCheapest(game)));
$("identity").addEventListener("click", async () => {
  try {
    if (!window.nostr?.getPublicKey) { toast("No NIP-07 signer · guest play is ready"); return; }
    const key = await window.nostr.getPublicKey();
    if (!/^[0-9a-f]{64}$/i.test(key)) throw new Error("Invalid public key");
    $("pubkey").textContent = `${key.slice(0, 8)}…${key.slice(-8)}`; $("pubkey").title = key;
    toast("Public key connected · read-only display");
  } catch { toast("Key request declined · guest mode active"); }
});

$("shop").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  if (button.dataset.rig) purchaseResult(buyRig(game, button.dataset.rig, buyMode));
  if (button.dataset.level) purchaseResult(upgradeRig(game, button.dataset.level), true);
  if (button.dataset.upgrade) purchaseResult(buyUpgrade(game, button.dataset.upgrade));
});

document.querySelectorAll("[data-focus]").forEach((button) => button.addEventListener("click", () => focusRow(Number(button.dataset.focus))));
document.querySelectorAll("[data-mode]").forEach((button) => button.addEventListener("click", () => {
  buyMode = Number(button.dataset.mode); tab = "rigs";
  $("buy-1").classList.toggle("active", buyMode === 1); $("buy-10").classList.toggle("active", buyMode === 10); buildShop();
}));

window.addEventListener("pointerdown", () => unlockAudio(), { passive: true });
window.addEventListener("keydown", (event) => {
  unlockAudio();
  if (event.target.matches("input, textarea, select")) return;
  if (event.key === "Escape") { $("restart-modal").hidden = true; return; }
  if (!$("cap-modal").hidden || !$("restart-modal").hidden) return;
  if (event.key.toLowerCase() === "p") { event.preventDefault(); if (!event.repeat) togglePause(); }
  if (event.key.toLowerCase() === "r") { event.preventDefault(); if (!event.repeat) $("restart-modal").hidden = false; }
  if (event.key.toLowerCase() === "a") { event.preventDefault(); if (!event.repeat) purchaseResult(buyCheapest(game)); }
  if (["ArrowDown", "ArrowRight"].includes(event.key)) { event.preventDefault(); focusRow(1); }
  if (["ArrowUp", "ArrowLeft"].includes(event.key)) { event.preventDefault(); focusRow(-1); }
});

const clearAndPause = () => { if (!game.ended && !game.paused) { setPaused(game, true); updateHud(); } };
window.addEventListener("blur", clearAndPause);
window.addEventListener("pointercancel", clearAndPause);
document.addEventListener("visibilitychange", () => { if (document.hidden) clearAndPause(); });

let previous = performance.now();
setInterval(() => {
  const now = performance.now();
  const delta = Math.min(0.25, Math.max(0, (now - previous) / 1000)); previous = now;
  if (!game.paused && !game.ended) {
    tick(game, delta); updateHud();
    if (game.ended) completeRun();
  }
}, 100);

function animate(time) {
  renderMiner($("miner-canvas"), game, time, { pulse: Math.max(0, 1 - (time - pulseAt) / 260), blockFlash: Math.max(0, 1 - (time - blockAt) / 1100) });
  requestAnimationFrame(animate);
}

buildSlots(); buildGoals(); buildShop(); addLog("Mine ready · tap the core"); updateHud(); requestAnimationFrame(animate);
