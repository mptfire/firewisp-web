import { create, start, tick, pause, render, sprite } from "./core.js";
const icons = {
  sound: "M3 9h4l5-5v16l-5-5H3z M16 8q4 4 0 8 M19 5q7 7 0 14",
  mute: "M3 9h4l5-5v16l-5-5H3z M16 9l6 6m0-6-6 6",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 4 3q-1 .5-1 2m0 3v.1",
  close: "M5 5l14 14M19 5 5 19",
  pause: "M8 5v14M16 5v14",
  restart: "M3 11a9 9 0 1 1 2 7 M3 5v6h6",
  trophy:
    "M6 3h12v6a6 6 0 0 1-12 0z M6 5H2q0 6 4 6m12-6h4q0 6-4 6m-6 4v5m-5 1h10",
  wave: "M2 13h4l3-9 5 16 3-10 2 3h3",
  heart: "M12 21 3 12C-3 4 8 0 12 7 16 0 27 4 21 12Z",
  pulse: "M13 2 4 14h7l-1 8 10-13h-8z",
  gamepad:
    "M7 5h10q3 0 4 5l1 7q-1 5-6-1H8q-5 6-6 1l1-7q1-5 4-5Z M6 11h4m-2-2v4m7-1h.1m2-2h.1",
  score: "M4 20v-8h3v8z M11 20V4h3v16z M18 20V8h3v12z",
  left: "M20 12H4m7-7-7 7 7 7",
  right: "M4 12h16m-7-7 7 7-7 7",
};
function icon(id) {
  return `<svg aria-hidden="true" class="${id}" viewBox="0 0 24 24"><path d="${icons[id]}"/></svg>`;
}
const heart =
  '<svg viewBox="0 0 13 12" aria-hidden="true"><path fill="#251931" stroke="none" d="M2 0h3v1h1v1h1V1h1V0h3v1h1v1h1v5h-1v1h-1v1h-1v1H9v1H8v1H5v-1H4v-1H3V9H2V8H1V7H0V2h1V1h1z"/><path fill="#ff3864" stroke="none" d="M2 1h3v1h1v1h1V2h1V1h3v1h1v4h-1v1h-1v1H9v1H8v1H7v1H6v-1H5V9H4V8H3V7H2V6H1V2h1z"/><path fill="white" stroke="none" d="M2 2h2v1H3v1H2z"/></svg>';
export function mount(el, host = {}) {
  el.className = "app " + (host.embedded ? "embedded" : "");
  const tools = `<nav><button id="sound" aria-label="Sound" title="Toggle sound">${icon("sound")}</button><button id="help">${icon("help")}How to play</button></nav>`;
  const controls = `<div class="bindings">${[
    ["Move", "left", "right"],
    ["Fire", "Space"],
    ["Relay Pulse", "X"],
    ["Pause", "P"],
    ["Restart", "R"],
  ]
    .map(
      ([a, ...keys]) =>
        `<div>${a}<span>${keys.map((k) => `<kbd>${icons[k] ? icon(k) : k}</kbd>`).join("")}</span></div>`,
    )
    .join("")}</div>`;
  el.innerHTML = `${host.masthead?.(tools) || ""}
 <main><div class="machine"><div class="case"><i></i><i></i><i></i><i></i><section><canvas id="arena" aria-label="Relay Defenders game arena"></canvas>
 <div id="intro"><h1><span>RELAY</span><strong>DEFENDERS</strong></h1><p>Defend the network. Destroy the spam.</p><button id="start"><em></em>Start Game</button><small>or press <b>SPACE</b></small></div>
 <div id="overlay" hidden><h2></h2><p></p><button id="resume"></button><div id="note" hidden><button id="copy">Copy score note</button><button id="share" ${host.publish ? "" : "hidden"}>Share</button><textarea readonly hidden></textarea></div></div>
 <button id="pause" aria-label="Pause" hidden>${icon("pause")}</button></section></div>
 <div class="pad">${["left", "right", "pulse", "fire"].map((k) => `<button data-key="${k}" aria-label="${k}">${icons[k] ? icon(k) : "Fire"}</button>`).join("")}</div></div>
 <aside><article><h3>${icon("score")}Game Stats</h3><div class="stats"><div class="total"><label>Score</label><div><strong id="score">000000</strong> <small>sats</small></div></div>
 <div class="best"><label>${icon("trophy")}Best</label><b id="best">000000</b></div><hr><div><label>${icon("wave")}Wave</label><b id="wave">01</b></div><div><label>${icon("heart")}Signal</label><span id="lives"></span></div><div class="charge"><div><label>${icon("pulse")}Relay Pulse</label><b id="status">Ready</b></div><div class="meter">${"<i></i>".repeat(12)}</div></div></div></article>
 <article class="controls"><h3>${icon("gamepad")}Controls</h3>${controls}</article>${host.embedded ? tools : ""}</aside></main>
 <dialog><button id="close" aria-label="Close">${icon("close")}</button><h2>How to play</h2><p>Protect the relay with three Signal lives. Move with A / D or the arrow keys. Hold Space to fire. On touch screens, hold the buttons below the arena.</p>${controls}<p>Press X to clear nearby shots and damage enemies. Relay Pulse recharges in 12 seconds. Escape the pink ring to avoid a firing jam.</p><div id="guide"></div><p>Catch lightning for 9 seconds of triple fire, a shield for one hit, or crystals for points. Every drop adds 100 sats. Clear a wave for 210. Face the Centralization Engine every fifth wave.</p><small>Virtual sats only. No real Bitcoin, mining revenue or withdrawals.</small>${host.identity ? '<button id="identity">Show public key</button>' : ""}</dialog><div class="floor">Needs at least 240 × 240 px</div>`;
  const $ = (s) => el.querySelector(s),
    canvas = $("#arena"),
    c = canvas.getContext("2d"),
    g = create(),
    abort = new AbortController(),
    on = (target, event, fn) =>
      target.addEventListener(event, fn, { signal: abort.signal });
  [
    "Spam bot",
    "Scraper drone",
    "Signal jammer",
    "Centralization Engine",
  ].forEach((name, i) => {
    const row = document.createElement("div");
    row.innerHTML = `<canvas width="44" height="32"></canvas>${name}<b>+${[21, 42, 63, 2100][i]}</b>`;
    sprite(row.firstChild.getContext("2d"), i, 22, 16, i === 3 ? 2 : 3);
    $("#guide").append(row);
  });
  let audio,
    sound = true,
    best = 0,
    frame,
    last = 0,
    previous = "",
    mode = "",
    dirty = false;
  const save = async (k, v) => {
    try {
      await host.set?.(k, String(v));
    } catch {}
  };
  function soundUI() {
    const b = $("#sound");
    b.innerHTML = icon(sound ? "sound" : "mute");
    b.setAttribute("aria-pressed", String(sound));
    b.title = sound ? "Mute sound" : "Enable sound";
  }
  (async () => {
    try {
      best = Math.max(best, Number(await host.get?.("best")) || 0);
      const pref = await host.get?.("sound");
      if (!dirty) sound = pref !== "false";
      soundUI();
    } catch {}
  })();
  function unlock() {
    if (!sound) return;
    try {
      audio ??= new AudioContext();
      if (audio.state === "suspended") audio.resume().catch(() => {});
    } catch {}
  }
  function play(type) {
    if (!audio || !sound) return;
    const o = audio.createOscillator(),
      gain = audio.createGain(),
      now = audio.currentTime,
      dur = type === "fire" ? 0.075 : 0.22;
    o.type = type === "hit" ? "sawtooth" : "square";
    o.frequency.value = {
      fire: 840,
      kill: 240,
      pulse: 110,
      hit: 150,
      pickup: 480,
      start: 330,
    }[type];
    o.frequency.exponentialRampToValueAtTime(
      ["pickup", "pulse", "start"].includes(type) ? 990 : 65,
      now + dur,
    );
    gain.gain.value = 0.035;
    gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(gain).connect(audio.destination);
    o.start();
    o.stop(now + dur);
  }
  on(window, "pointerdown", unlock);
  $("#sound").onclick = () => {
    dirty = true;
    sound = !sound;
    soundUI();
    unlock();
    play("pickup");
    save("sound", sound);
  };
  const taps = new Set(),
    keys = new Set(),
    pointers = new Map(),
    actions = {
      ArrowLeft: "left",
      KeyA: "left",
      ArrowRight: "right",
      KeyD: "right",
      Space: "fire",
      KeyX: "pulse",
    };
  function reset() {
    taps.clear();
    keys.clear();
    pointers.clear();
    el.querySelectorAll(".held").forEach((b) => b.classList.remove("held"));
  }
  function halt() {
    reset();
    if (g.mode === "play") pause(g);
  }
  function begin() {
    reset();
    start(g, Date.now());
    document.activeElement?.blur?.();
  }
  function toggle() {
    reset();
    pause(g);
  }
  $("#start").onclick = begin;
  $("#resume").onclick = () => (g.mode === "pause" ? toggle() : begin());
  $("#pause").onclick = toggle;
  $("#help").onclick = () => {
    halt();
    $("dialog").showModal();
  };
  $("#close").onclick = () => $("dialog").close();
  if ($("#identity"))
    $("#identity").onclick = async (e) => {
      const b = e.currentTarget;
      try {
        const pk = await host.identity();
        b.textContent = /^[0-9a-f]{64}$/i.test(pk)
          ? pk.slice(0, 12) + "…" + pk.slice(-10)
          : "Guest";
      } catch {
        b.textContent = "Guest";
      }
    };
  function note() {
    return `I scored ${g.score} virtual sats on wave ${g.wave} of Firewisp — Relay Defenders! #Firewisp #Nostr`;
  }
  $("#copy").onclick = async () => {
    try {
      await navigator.clipboard.writeText(note());
      $("#copy").textContent = "Copied!";
    } catch {
      const a = $("textarea");
      a.hidden = false;
      a.value = note();
      a.select();
    }
  };
  $("#share").onclick = async () => {
    const b = $("#share");
    b.disabled = true;
    try {
      const result = await host.publish(note());
      b.textContent = result.ok ? "Shared" : "Not shared";
    } catch {
      b.textContent = "Not shared";
    } finally {
      b.disabled = false;
    }
  };
  on(window, "keydown", (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || $("dialog").open) return;
    unlock();
    if (!actions[e.code] && !["KeyP", "KeyR"].includes(e.code)) return;
    e.preventDefault();
    if (e.repeat) return;
    if (e.code === "KeyR") begin();
    else if (e.code === "KeyP") toggle();
    else {
      if (e.code === "Space" && ["ready", "over"].includes(g.mode)) begin();
      keys.add(e.code);
      taps.add(actions[e.code]);
    }
  });
  on(window, "keyup", (e) => keys.delete(e.code));
  on(window, "blur", halt);
  on(document, "visibilitychange", () => {
    if (document.hidden) halt();
  });
  for (const b of el.querySelectorAll("[data-key]")) {
    on(b, "pointerdown", (e) => {
      e.preventDefault();
      b.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, b.dataset.key);
      taps.add(b.dataset.key);
      b.classList.add("held");
    });
    for (const name of ["pointerup", "pointercancel", "lostpointercapture"])
      on(b, name, (e) => {
        pointers.delete(e.pointerId);
        if (name === "pointercancel") taps.delete(b.dataset.key);
        b.classList.remove("held");
      });
  }
  host.bindPause?.(toggle);
  const num = (n) => String(n).padStart(6, "0");
  function sync() {
    if (g.score > best) {
      best = g.score;
      save("best", best);
    }
    const sec = Math.ceil(g.cool),
      state = [best, g.score, g.wave, g.lives, sec, g.mode].join();
    if (previous === state) return;
    previous = state;
    $("#best").textContent = num(best);
    $("#score").textContent = num(g.score);
    $("#wave").textContent = String(g.wave).padStart(2, "0");
    $("#lives").innerHTML = heart.repeat(g.lives);
    $("#lives").ariaLabel = g.lives + " lives";
    $("#status").textContent = sec ? sec + "s" : "Ready";
    el.querySelectorAll(".meter i").forEach((v, i) =>
      v.classList.toggle("empty", i >= 12 - sec),
    );
    if (mode === g.mode) return;
    mode = g.mode;
    const over = mode === "over";
    $("#intro").hidden = mode !== "ready";
    $("#overlay").hidden = !over && mode !== "pause";
    $("#pause").hidden = mode !== "play";
    $("#overlay h2").textContent = over ? "Game Over" : "Paused";
    $("#overlay p").textContent = `Wave ${g.wave} · ${g.score} virtual sats`;
    $("#resume").textContent = over ? "Play Again" : "Resume";
    $("#note").hidden = !over;
    $("#copy").textContent = "Copy score note";
    $("#share").textContent = "Share";
    $("textarea").hidden = true;
  }
  const resize = () => {
    const w = Math.round(canvas.clientWidth * (window.devicePixelRatio || 1));
    canvas.width = w;
    canvas.height = Math.round(w * 0.75);
    c.setTransform(w / 800, 0, 0, w / 800, 0, 0);
  };
  const obs = new ResizeObserver(resize);
  obs.observe(canvas);
  resize();
  function loop(now) {
    let dt = Math.min(0.08, (now - last) / 1000);
    last = now;
    const k = {};
    keys.forEach((key) => (k[actions[key]] = true));
    pointers.forEach((v) => (k[v] = true));
    taps.forEach((v) => (k[v] = true));
    if (dt > 0) taps.clear();
    while (dt > 0) {
      tick(g, Math.min(dt, 1 / 120), k);
      dt -= 1 / 120;
    }
    g.sounds.splice(0).forEach(play);
    sync();
    render(c, g, g.mode === "ready" ? now / 1000 : g.time);
    frame = requestAnimationFrame(loop);
  }
  loop(0);
  return () => {
    abort.abort();
    obs.disconnect();
    cancelAnimationFrame(frame);
    audio?.close();
    el.replaceChildren();
  };
}
