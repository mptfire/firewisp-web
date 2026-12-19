import {
  game,
  step,
  build,
  change,
  launch,
  price,
  types,
  tower,
  render,
} from "./core.js";
const paths = {
  sound: "M11 4 5 9H2v6h3l6 5z M15 9q3 3 0 6 M18 5q7 7 0 14",
  mute: "M11 4 5 9H2v6h3l6 5z M16 9l6 6 M22 9l-6 6",
  pause: "M6 4h4v16H6z M15 4h4v16h-4z",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 5 2.3Q12 12 12 14 M12 17v.3",
  flag: "M4 21V4c5-5 10 4 16-1v11c-6 5-11-4-16 1",
  wave: "M1 12h5l3-9 5 18 3-9h6",
  heart: "M2 6h3V3h5v3h4V3h5v3h3v8h-3v3h-3v3h-3v2h-2v-2H8v-3H5v-3H2Z",
  bolt: "M14 1 3 14h8l-1 9 11-13h-8z",
  cup: "M6 3h12v6a6 6 0 0 1-12 0z M6 5H2q0 7 5 7 M18 5h4q0 7-5 7 M12 15v5 M7 21h10",
  play: "M5 3v18l15-9z",
  share:
    "M8 11l9-5 M8 13l9 5 M8 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M22 5a3 3 0 1 1-6 0 3 3 0 1 1 6 0 M22 19a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  close: "M5 5l14 14 M5 19 19 5",
  speed: "M3 5l8 7-8 7 M13 5l8 7-8 7",
  pointer: "M3 2l6 18 3-7 7-3z",
};
function icon(name) {
  return `<svg viewBox="0 0 24 24" aria-hidden="true" fill="${["bolt", "heart", "play", "pause"].includes(name) ? "currentColor" : "none"}" stroke="currentColor" stroke-width="${name === "heart" ? 0 : 2}" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
}
const tool = (id, label, art = id) =>
  `<button data-act="${id}" aria-label="${label}" title="${label}">${icon(art)}</button>`;
const num = (n) => String(n).padStart(2, "0");
const descriptions = [
  "Rapid single-target bolts",
  "Long-range heavy strikes",
  "Slows nearby packets",
  "Short-range splash damage",
];
export function mount(root, host = {}) {
  root.innerHTML = `<div class="shell"><main>${host.mini ? "" : `<header><div class="flame"></div><div><strong>FIREWISP <span>ARCADE</span></strong><h1>NOSTR <em>DEFENSE</em></h1></div><nav></nav></header>`}
<section class="console"><div class="hud">${[
    ["flag", "Stage"],
    ["wave", "Wave"],
    ["heart", "Sync"],
    ["bolt", "Sats"],
    ["cup", "Score"],
  ]
    .map(
      ([art, name]) =>
        `<div class="stat ${art}">${icon(art)}<div><small>${name}</small><b id="${name}"></b></div></div>`,
    )
    .join(
      "",
    )}</div><div class="screen"><canvas id="map" aria-label="Defense map. Choose a tower and select a plus pad."></canvas><div id="manage"></div></div></section>
<div class="dock">${types.map(([name, cost], i) => `<button data-act="${i}" class="card t${i}" title="${descriptions[i]}"><kbd>${i + 1}</kbd><canvas width="36" height="36"></canvas><div>${name}<b>${icon("bolt")}${cost}</b></div></button>`).join("")}<button class="start" data-act="start"></button></div>
<div class="bottom"><div id="hint"></div><button data-act="speed">${icon("speed")}<b>1×</b></button><button data-act="share">${icon("share")} Share</button>${host.mini ? "<nav></nav>" : ""}</div><div class="touch">${["←", "↑", "↓", "→", "OK"].map((s, i) => `<button data-act="d${i}">${s}</button>`).join("")}</div></main><div class="floor">Expand to 240 × 240 to play.</div><div class="shade" hidden><article role="dialog" aria-modal="true"></article></div></div>`;
  const $ = (s) => root.querySelector(s),
    btn = (a) => $(`[data-act="${a}"]`),
    map = $("#map"),
    ctx = map.getContext("2d");
  $("nav").innerHTML =
    tool("sound", "Toggle sound") +
    tool("help", "How to play") +
    tool("pause", "Pause (P)");
  types.forEach((_, i) =>
    tower(btn(i).querySelector("canvas").getContext("2d"), i, 18, 18),
  );
  let g = game(),
    speed = 1,
    sound = true,
    best = 0,
    panel = "",
    audio,
    frame,
    last = 0,
    msg = "",
    until = 0,
    press = null;
  const events = new AbortController(),
    on = (el, e, fn) => el.addEventListener(e, fn, { signal: events.signal });
  async function store(key, val) {
    try {
      await host.save?.("defense-" + key, String(val));
    } catch {}
  }
  async function restore() {
    try {
      best = Math.max(best, Number(await host.load?.("defense-best")) || 0);
      sound = (await host.load?.("defense-sound")) !== "false";
      update();
    } catch {}
  }
  function beep(freq = 500, len = 0.07) {
    if (!sound || !audio) return;
    let o = audio.createOscillator(),
      v = audio.createGain();
    o.type = "triangle";
    o.frequency.value = freq;
    v.gain.value = 0.08;
    v.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + len);
    o.connect(v).connect(audio.destination);
    o.start();
    o.stop(audio.currentTime + len);
  }
  function unlock() {
    try {
      audio ??= new AudioContext();
      if (audio.state === "suspended") audio.resume();
    } catch {}
  }
  function notify(text) {
    msg = text;
    until = performance.now() + 2200;
    update();
  }
  function update() {
    let rank = (g.stage - 1) * 20 + g.wave;
    if (rank > best && g.phase === "running") {
      best = rank;
      store("best", best);
    }
    $("#Stage").textContent = num(g.stage);
    $("#Wave").innerHTML = num(g.wave) + "<i> / 20</i>";
    $("#Sync").innerHTML = g.sync + "<i> / 10</i>";
    $("#Sats").textContent = g.sats.toLocaleString();
    $("#Score").textContent = g.score.toLocaleString();
    btn("sound").innerHTML = icon(sound ? "sound" : "mute");
    btn("sound").setAttribute("aria-pressed", String(sound));
    types.forEach((t, i) => {
      btn(i).setAttribute("aria-pressed", String(g.selected === i));
      btn(i).classList.toggle("poor", t[1] > g.sats);
    });
    btn("start").innerHTML =
      g.phase === "running"
        ? icon("pause") + " Pause"
        : icon("play") + " Start Wave";
    btn("speed").innerHTML = icon("speed") + `<b>${speed}×</b>`;
    $("#hint").innerHTML =
      icon("pointer") +
      (msg || "Select a tower, then tap a <strong>+</strong> pad to build.");
    let p = g.pads[g.focus];
    $("#manage").innerHTML = p?.level
      ? `<span>${types[p.k][0]} · Lv ${p.level}</span><button data-act="up">${p.level < 3 ? "Upgrade " + price(p) : "Max level"}</button><button data-act="sell">Sell +${p.spent / 2}</button>${tool("dismiss", "Close", "close")}`
      : "";
  }
  function modal(name) {
    clear();
    panel = name;
    $(".shade").hidden = !name;
    if (!name) {
      update();
      return;
    }
    let note = `I earned ${g.score} virtual sats in Firewisp — Nostr Defense! Stage ${g.stage}, Wave ${g.wave}, Sync ${g.sync}/10. #Nostr #Firewisp`;
    let record = best
      ? `Stage ${Math.ceil(best / 20)} · Wave ${((best - 1) % 20) + 1}`
      : "No runs yet";
    let stats = `<p>Stage ${g.stage} · Wave ${g.wave} · ${g.score} virtual sats</p><p>Personal best: ${record}</p>`;
    $("article").innerHTML =
      (name === "over" ? "" : tool("close", "Close")) +
      {
        help: `<h2>How to play</h2><p>Keep the client synced through 20 waves. Pick a tower and tap a + pad. Tap a built tower to upgrade or sell for half its cost.</p>${types.map((t, i) => `<p class="t${i}"><b>${t[0]}</b> — ${descriptions[i]}</p>`).join("")}<p>White events cost one Sync if they get through. Rose spam splits in two. Amber events are tough. Magenta jammers disable a tower for 2 seconds and get targeted first.</p><p>1–4 select · Arrows move · Enter / Space build · U upgrade · S sell · P pause · R restart</p><p>Score counts virtual sats earned, not spent. No monetary value.</p><button data-act="close">Got it</button>`,
        pause: `<h2>Paused</h2>${stats}<button data-act="close">Resume</button> <button data-act="reset">Restart</button> <button data-act="share">Share</button>`,
        over: `<h2>Sync lost</h2>${stats}<button data-act="reset">Play again</button> <button data-act="share">Share</button>`,
        share: `<h2>Share score</h2><textarea readonly>${note}</textarea><p>Personal best: ${record}</p><button data-act="copy">Copy note</button> ${host.publish ? '<button data-act="publish">Share on Nostr</button>' : ""} ${host.key ? '<button data-act="key">Show public key</button>' : ""}<p id="result"></p>`,
      }[name];
    $("article").scrollTop = 0;
  }
  function choose(i) {
    g.cursor = i;
    let p = g.pads[i];
    if (p.level) {
      g.focus = i;
      update();
      return;
    }
    g.focus = -1;
    if (!build(g, i)) notify("Not enough virtual sats");
    else {
      beep(740);
      msg = "";
      update();
    }
  }
  function move(k) {
    g.hover = -1;
    let p = g.pads[g.cursor];
    g.cursorOn = true;
    g.focus = -1;
    let score = Infinity;
    g.pads.forEach((a, i) => {
      let x = a.x - p.x,
        y = a.y - p.y,
        d = [-x, -y, y, x][k],
        s = Math.hypot(x, y) + 2 * Math.abs(k === 0 || k === 3 ? y : x);
      if (d > 8 && s < score) {
        score = s;
        g.cursor = i;
      }
    });
    update();
  }
  async function act(a) {
    unlock();
    if (a === "reset") {
      g = game();
      msg = "";
      speed = 1;
      modal("");
      return;
    }
    if (a === "pause" || a === "close") {
      modal(g.phase === "over" ? "over" : panel ? "" : "pause");
      return;
    }
    if (["help", "share"].includes(a)) {
      modal(a);
      return;
    }
    if (panel) {
      let out = $("#result");
      if (!out) return;
      try {
        let content = $("textarea").value;
        if (a === "copy") {
          $("textarea").select();
          await navigator.clipboard.writeText(content);
          out.textContent = "Copied";
        }
        if (a === "key") {
          let key = await host.key();
          out.textContent = /^[0-9a-f]{64}$/i.test(key)
            ? key
            : "No public key available";
        }
        if (a === "publish") {
          btn(a).disabled = true;
          let result = await host.publish(content);
          out.textContent = result.ok ? "Shared" : "Host declined";
        }
      } catch {
        out.textContent =
          a === "copy"
            ? "Select and copy the note manually."
            : "Unavailable in this host";
      }
      return;
    }
    if (a === "sound") {
      sound = !sound;
      store("sound", sound);
    } else if (a === "speed") speed = speed === 1 ? 2 : 1;
    else if (a === "start") {
      if (g.phase === "running") return modal("pause");
      g.focus = -1;
      g.cursorOn = false;
      launch(g);
    } else if (a === "dismiss") {
      g.focus = -1;
      g.cursorOn = false;
    } else if (a === "up" || a === "sell") {
      if (!change(g, g.focus < 0 ? g.cursor : g.focus, a === "sell"))
        return notify("Upgrade or sale unavailable");
    } else if (a === "d4") return choose(g.cursor);
    else if (a.startsWith("d")) return move(+a[1]);
    else if (+a >= 0) {
      g.selected = +a;
      g.focus = -1;
      msg = "";
    }
    beep();
    update();
  }
  on(root, "click", (e) => {
    let a = e.target.closest("button")?.dataset.act;
    if (a) act(a);
    else if (e.target === $(".shade")) act("close");
  });
  function hit(e) {
    let b = map.getBoundingClientRect(),
      x = ((e.clientX - b.left) * 560) / b.width,
      y = ((e.clientY - b.top) * 240) / b.height,
      nearest = -1,
      min = 23;
    g.pads.forEach((p, i) => {
      let d = Math.hypot(x - p.x, y - p.y);
      if (d < min) {
        min = d;
        nearest = i;
      }
    });
    return nearest;
  }
  on(map, "pointermove", (e) => {
    if (panel || e.pointerType !== "mouse" || g.focus >= 0) return;
    g.hover = hit(e);
    g.cursorOn = false;
  });
  on(map, "pointerleave", () => {
    g.hover = -1;
  });
  on(map, "pointerdown", (e) => {
    unlock();
    press = e.pointerId;
    map.setPointerCapture(e.pointerId);
  });
  on(map, "pointerup", (e) => {
    if (press !== e.pointerId || panel) return;
    press = null;
    g.hover = -1;
    g.cursorOn = false;
    let i = hit(e);
    if (i >= 0) choose(i);
    else act("dismiss");
  });
  function clear() {
    press = null;
    g.hover = -1;
    g.cursorOn = false;
  }
  on(window, "pointercancel", clear);
  on(window, "blur", () => {
    clear();
    if (!panel && g.phase === "running") modal("pause");
  });
  on(window, "keydown", (e) => {
    if (
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      (e.target.tagName === "TEXTAREA" && e.key !== "Escape")
    )
      return;
    let k = e.key.toLowerCase();
    if (panel && !["escape", "p", "r"].includes(k)) return;
    let a =
      {
        arrowleft: "d0",
        arrowup: "d1",
        arrowdown: "d2",
        arrowright: "d3",
        enter: "d4",
        " ": "d4",
        p: "pause",
        escape: panel ? "close" : "dismiss",
        r: "reset",
        s: "sell",
        u: "up",
      }[k] || (/^[1-4]$/.test(k) ? String(+k - 1) : "");
    if (a) {
      e.preventDefault();
      if (!e.repeat || k.startsWith("arrow")) act(a);
    }
  });
  function loop(t) {
    let dt = Math.min(0.1, (t - last) / 1000) * speed;
    last = t;
    let w = Math.round(map.clientWidth * (window.devicePixelRatio || 1));
    if (map.width !== w) {
      map.width = w;
      map.height = Math.round((w * 240) / 560);
    }
    if (!panel && g.phase === "running") {
      let score = g.score,
        sync = g.sync,
        stage = g.stage,
        fx = g.fx.length;
      while (dt > 0) {
        step(g, Math.min(dt, 1 / 60));
        dt -= 1 / 60;
      }
      if (g.fx.length > fx) beep(260, 0.04);
      if (g.sync !== sync || g.score !== score) {
        beep(sync !== g.sync ? 95 : 810);
        update();
      }
      if (g.phase === "over") modal("over");
      if (g.phase === "ready")
        notify(
          stage !== g.stage
            ? "Stage clear! +500 sync bonus"
            : `Wave ${g.wave - 1} clear! +${50 + 10 * (g.wave - 1)} virtual sats`,
        );
    }
    if (msg && t > until) {
      msg = "";
      update();
    }
    if (w) render(ctx, g, t / 1000);
    frame = requestAnimationFrame(loop);
  }
  update();
  restore();
  frame = requestAnimationFrame(loop);
  return () => {
    events.abort();
    cancelAnimationFrame(frame);
    audio?.close();
    root.innerHTML = "";
  };
}
