import { state, input, advance, render, clear } from "./core.js";
import { publishNip762Score } from "../nip762.js";
const paths = {
  sound: "M11 4 5 9H2v6h3l6 5z M15 8q4 4 0 8 M18 5q7 7 0 14",
  mute: "M11 4 5 9H2v6h3l6 5z M16 9l6 6m0-6-6 6",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 3q-1 .4-1 2m0 3v.1",
  trophy:
    "M6 3h12v6a6 6 0 0 1-12 0zM6 5H2q0 8 6 7m10-7h4q0 8-6 7m-4 3v5m-5 1h10",
  pause: "M8 5v14M16 5v14",
  play: "M6 4v16l13-8z",
  close: "M6 6l12 12M6 18 18 6",
  bolt: "M14 2 4 14h7l-1 8 10-13h-7z",
};
const icon = (k) =>
  `<svg viewBox="0 0 24 24" fill="${["play", "bolt"].includes(k) ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${paths[k]}"/></svg>`;
const letters = {
  Z: [127, 127, 7, 14, 28, 56, 112, 127, 127],
  A: [62, 127, 99, 99, 127, 127, 99, 99, 99],
  P: [126, 127, 99, 99, 127, 126, 96, 96, 96],
  R: [126, 127, 99, 99, 127, 124, 110, 103, 99],
  U: [99, 99, 99, 99, 99, 99, 99, 127, 62],
  N: [99, 115, 123, 127, 127, 111, 103, 99, 99],
  E: [127, 127, 96, 126, 126, 96, 96, 127, 127],
};
function title() {
  let path = "",
    x = 0;
  for (const a of "ZAP RUNNER") {
    letters[a]?.forEach((row, y) => {
      for (let i = 0; i < 7; i++)
        if (row & (64 >> i)) path += `M${x + i} ${y}h1v1h-1Z`;
    });
    x += a === " " ? 3 : 8;
  }
  return `<svg class="title" viewBox="-3 -1 80 13" role="img" aria-label="Zap Runner"><defs><linearGradient id="ink"><stop stop-color="#fff" offset="32%"/><stop stop-color="#42ffa9" offset="32%"/></linearGradient><path id="word" d="${path}"/></defs><g transform="translate(1) skewX(-12)" shape-rendering="crispEdges"><use href="#word" y="1.6" stroke="#130827" stroke-width="1.7"/><use href="#word" stroke="#130827" stroke-width="1.7"/><use href="#word" y="1.4" fill="#5125ae"/><use href="#word" y=".75" fill="#9167ef"/><use href="#word" fill="url(#ink)"/></g></svg>`;
}
const key = (label, k, action) =>
  `<button data-act="${action}">${k
    .split(" ")
    .map((a) => `<kbd>${a}</kbd>`)
    .join("")}<span>${label}</span></button>`;
export function mount(root, host = {}) {
  const site = host.site,
    tools = `<button class="audio" aria-label="Toggle sound"></button><button class="help" aria-label="How to play">${icon("help")}<span>How to play</span></button>`;
  root.innerHTML = `<main>${site ? `<header><strong><i></i>Firewisp <small>ARCADE</small></strong><nav>${tools}</nav></header>` : ""}
 <section><canvas aria-label="Zap Runner circuit"></canvas><div class="hud"><div class="life"></div><div class="stats"></div><div class="right"><div class="best"></div>${site ? "" : tools}<button class="pause" aria-label="Pause">${icon("pause")}</button></div></div><div class="power"></div>
 <div class="intro">${title()}<p>Run the lanes. Collect the sats. Outrun the noise.</p><button class="start">${icon("play")} START RUN</button></div>
 <div class="overlay" hidden><article></article></div></section>
 <div class="controls">${key("Jump", "Space ↑", "jump")}${key("Slide", "↓", "slide")}${key("Swap lane", "← →", "lane")}${key("Pause", "P", "pause")}${key("Restart", "R", "restart")}</div>
 ${site ? `<aside>${icon("bolt")} Virtual sats only</aside>` : ""}<div class="floor">Expand to at least 240 × 240 to play</div></main>`;
  const $ = (s) => root.querySelector(s),
    canvas = $("canvas"),
    ctx = canvas.getContext("2d"),
    panel = $("article"),
    overlay = $(".overlay");
  let g = state(),
    sound = true,
    help = false,
    ac,
    raf,
    gesture,
    alive = true,
    last = 0,
    prev = "",
    touched = false;
  g.mode = "intro";
  const controller = new AbortController(),
    listen = (target, event, f) =>
      target.addEventListener(event, f, { signal: controller.signal });
  const save = () => host.save?.({ ...g.best, sound });
  function audio() {
    if (!sound) return;
    try {
      ac ??= new AudioContext();
      if (ac.state === "suspended") ac.resume();
    } catch {}
  }
  function tone(k) {
    if (!ac || !sound) return;
    const o = ac.createOscillator(),
      a = ac.createGain(),
      t = ac.currentTime;
    o.type = k === "hit" ? "sawtooth" : "square";
    o.frequency.setValueAtTime(
      { hit: 140, collect: 890, jump: 270, shield: 550 }[k],
      t,
    );
    o.frequency.exponentialRampToValueAtTime(
      k === "hit" ? 38 : k === "jump" ? 620 : 1350,
      t + 0.12,
    );
    a.gain.setValueAtTime(0.035, t);
    a.gain.exponentialRampToValueAtTime(0.0001, t + 0.19);
    o.connect(a).connect(ac.destination);
    o.start();
    o.stop(t + 0.2);
  }
  function hud() {
    let id = [
      g.mode,
      g.lives,
      Math.floor(g.distance),
      g.score,
      g.combo,
      g.shield,
      Math.ceil(g.magnet),
      !!g.boost,
      g.best.distance,
      sound,
    ].join();
    if (prev === id) return;
    prev = id;
    $(".audio").innerHTML = icon(sound ? "sound" : "mute");
    $(".audio").setAttribute("aria-pressed", String(sound));
    $(".life").innerHTML = Array.from(
      { length: 3 },
      (_, i) => `<b class="${i < g.lives ? "" : "lost"}"></b>`,
    ).join("");
    $(".best").innerHTML =
      `${icon("trophy")} BEST <em>${g.best.distance} m</em>`;
    $(".stats").innerHTML =
      g.mode === "intro"
        ? ""
        : `${Math.floor(g.distance)} m <span>${icon("bolt")}${g.score}</span>`;
    $(".power").textContent = [
      g.combo ? `×${g.combo}` : "",
      g.shield ? "SHIELD" : "",
      g.magnet ? `MAGNET ${Math.ceil(g.magnet)}s` : "",
      g.boost ? "BOOST" : "",
    ]
      .filter(Boolean)
      .join("  ");
    $(".pause").hidden = g.mode !== "run";
    $(".intro").hidden = g.mode !== "intro";
    $("main").dataset.mode = g.mode;
  }
  function view() {
    hud();
    overlay.hidden = !help && !["pause", "over"].includes(g.mode);
    if (overlay.hidden) {
      panel.innerHTML = "";
      return;
    }
    if (help) {
      panel.innerHTML = `<h2>How to play</h2><p>Jump over spikes, gaps and barricades. Slide under floating packets. Swap between two lanes to dodge noise. Speed increases every 250 m.</p><p>Space / ↑ / W to jump · ↓ / S to slide · ← / → or A / D to swap. On touch, swipe in the same directions.</p><p>Gold shards +10, bundles +25, every 100 m +100. Chain shards for up to +50 per shard. Cyan shields absorb one hit. Purple magnets attract shards for 4 seconds. Both give +15.</p><p>Three signals. A hit breaks your chain. Virtual sats only.</p><button class="start">Got it</button>`;
      panel.querySelector("button").onclick = () => {
        help = false;
        view();
      };
      return;
    }
    const over = g.mode === "over",
      note = `I ran ${Math.floor(g.distance)} m and scored ${g.score} virtual sats in Firewisp — Zap Runner! #Firewisp #ZapRunner`;
    panel.innerHTML = `<h2>${over ? "Run over" : "Paused"}</h2><p>${Math.floor(g.distance)} m · ${g.score} virtual sats</p><p>Best: ${g.best.distance} m · ${g.best.score} sats</p><button class="start">${icon("play")} ${over ? "RUN AGAIN" : "RESUME"}</button><div class="actions">${over ? `<button class="publish762">Publish Score (NIP-762)</button><button class="copy">Copy Nostr note</button>${host.share ? '<button class="share">Share</button>' : ""}` : '<button class="restart">Restart</button>'}${host.identity ? '<button class="identity">Public key</button>' : ""}<button class="home">Home</button></div><output></output>`;
    panel.querySelector(".start").onclick = () =>
      act(over ? "restart" : "pause");
    $(".home").onclick = () => {
      g = state(1, g.best);
      g.mode = "intro";
      view();
    };
    if ($(".restart")) $(".restart").onclick = () => act("restart");
    const out = $("output");
    if ($(".identity"))
      $(".identity").onclick = async () => {
        try {
          const p = await host.identity();
          out.textContent = /^[a-f0-9]{64}$/i.test(p) ? p : "Guest";
        } catch {
          out.textContent = "Guest";
        }
      };
    if ($(".publish762"))
      $(".publish762").onclick = async () => {
        const btn = $(".publish762");
        btn.disabled = true;
        btn.textContent = "Signing…";
        const res = await publishNip762Score({
          gameId: "firewisp-zap-runner",
          gameUrl: "https://arcade.firewisp.de/zap-runner/",
          score: g.score,
          summary: `${g.score} virtual sats (${Math.floor(g.distance)} m)`,
          mode: "standard",
          genre: "runner",
          unit: "sats",
        });
        if (res.ok) {
          btn.textContent = "✓ Published";
          out.textContent = `Published to ${res.relaysOk.length} relay(s) (NIP-762)`;
        } else {
          btn.disabled = false;
          btn.textContent = "Publish Score (NIP-762)";
          out.textContent = res.error || "Publish failed";
        }
      };
    if ($(".copy"))
      $(".copy").onclick = async () => {
        try {
          await navigator.clipboard.writeText(note);
          out.textContent = "Copied";
        } catch {
          out.textContent = note;
        }
      };
    if ($(".share"))
      $(".share").onclick = async () => {
        try {
          await host.share(note);
          out.textContent = "Sent to host";
        } catch {
          out.textContent = "Share unavailable";
        }
      };
  }
  function act(k) {
    if (help) return;
    audio();
    if (k === "restart" || (g.mode === "intro" && k !== "pause")) {
      g = state(Date.now(), g.best);
      tone("jump");
      view();
      return;
    }
    input(g, k);
    if (k === "pause") view();
  }
  $(".help").onclick = () => {
    if (g.mode === "run") input(g, "pause");
    help = true;
    view();
  };
  $(".audio").onclick = () => {
    sound = !sound;
    touched = true;
    audio();
    tone("collect");
    save();
    hud();
  };
  $(".intro .start").onclick = () => act("restart");
  $(".pause").onclick = () => act("pause");
  root
    .querySelectorAll("[data-act]")
    .forEach((b) => (b.onclick = () => act(b.dataset.act)));
  const keys = {
    Space: "jump",
    ArrowUp: "jump",
    KeyW: "jump",
    ArrowDown: "slide",
    KeyS: "slide",
    ArrowRight: "lane",
    ArrowLeft: "lane",
    KeyA: "lane",
    KeyD: "lane",
    KeyP: "pause",
    KeyR: "restart",
  };
  listen(window, "keydown", (e) => {
    if (e.code === "Escape" && help) {
      help = false;
      view();
      return;
    }
    const k = keys[e.code];
    if (!k || e.metaKey || e.ctrlKey || e.altKey || help) return;
    e.preventDefault();
    if (!e.repeat) {
      act(k);
      if (k === "slide") g.hold = true;
    }
  });
  listen(window, "keyup", (e) => {
    if (keys[e.code] === "slide") g.hold = false;
  });
  function cancel() {
    clear(g);
    gesture = null;
  }
  function blur() {
    cancel();
    if (g.mode === "run") {
      input(g, "pause");
      view();
    }
  }
  listen(window, "blur", blur);
  listen(document, "visibilitychange", () => {
    if (document.hidden) blur();
  });
  listen(window, "pointercancel", cancel);
  listen(canvas, "pointerdown", (e) => {
    if (g.mode !== "run") return;
    gesture = e;
    canvas.setPointerCapture(e.pointerId);
  });
  function swipe(e) {
    if (!gesture || gesture.pointerId !== e.pointerId) return;
    const x = e.clientX - gesture.clientX,
      y = e.clientY - gesture.clientY;
    if (Math.max(Math.abs(x), Math.abs(y)) > 18) {
      act(Math.abs(x) > Math.abs(y) ? "lane" : y < 0 ? "jump" : "slide");
      gesture = null;
    }
  }
  listen(canvas, "pointermove", swipe);
  listen(canvas, "pointerup", (e) => {
    swipe(e);
    gesture = null;
  });
  host.bind?.(act);
  Promise.resolve(host.load?.())
    .then((v) => {
      if (!alive || !v) return;
      for (const k of ["distance", "score"])
        if (Number.isFinite(v[k])) g.best[k] = Math.max(v[k], g.best[k]);
      if (!touched) sound = v.sound !== false;
      hud();
    })
    .catch(() => {});
  function frame(ms) {
    const dt = Math.min(0.1, (ms - last) / 1000);
    last = ms;
    const d = Math.min(3, window.devicePixelRatio || 1),
      w = Math.round(canvas.clientWidth * d),
      h = Math.round(canvas.clientHeight * d);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    if (g.mode === "run") {
      advance(g, dt);
      g.events.splice(0).forEach(tone);
      hud();
      if (g.mode === "over") {
        save();
        view();
      }
    }
    if (w && h) render(ctx, g, w, h, ms / 1000);
    raf = requestAnimationFrame(frame);
  }
  view();
  raf = requestAnimationFrame(frame);
  return () => {
    alive = false;
    controller.abort();
    cancelAnimationFrame(raf);
    ac?.close();
  };
}
