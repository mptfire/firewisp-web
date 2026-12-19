import {
  day,
  score,
  total,
  generate,
  turn,
  restart,
  label,
  draw,
  movable,
} from "./core.js";
const paths = {
  calendar: "M4 5h16v16H4z M8 3v4m8-4v4M4 10h16M8 14h2m4 0h2m-8 3h2",
  down: "M6 9l6 6 6-6",
  sound: "M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8m3-11q7 7 0 14",
  mute: "M3 9h4l5-4v14l-5-4H3z M16 9l6 6m0-6-6 6",
  help: "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M9 9a3 3 0 1 1 4 2.8q-1 .5-1 2M12 17h.01",
  pause: "M9 5v14m6-14v14",
  restart: "M3 5v6h6M3 11a9 9 0 1 1 2 7",
  moves: "M21 5v6h-6M21 11a9 9 0 1 0-2 7",
  par: "M5 21V4q4-2 7 0t7 0v10q-4 2-7 0t-7 0",
  relay:
    "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  bolt: "M14 2 4 14h7l-1 8 10-12h-7z",
  mouse: "M5 9a7 7 0 0 1 14 0v6a7 7 0 0 1-14 0z M5 10h14M12 2v8",
  key: "M2 5h20v14H2z M6 10h.1m4 0h.1m4 0h.1m4 0h.1M8 14h8",
  close: "M6 6l12 12M18 6 6 18",
  user: "M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a6 6 0 0 1 6-6h4a6 6 0 0 1 6 6v2",
  up: "M6 15l6-6 6 6",
  left: "M15 6l-6 6 6 6",
  right: "M9 6l6 6-6 6",
};
const icon = (k) =>
  `<svg aria-hidden="true" viewBox="0 0 24 24" class="${k}"><path d="${paths[k]}"/></svg>`;
const names = ["Easy", "Normal", "Hard"],
  modes = ["Daily Puzzle", "Practice 1", "Practice 2"];
export function mount(root, host) {
  const $ = (s) => root.querySelector(s),
    button = (id, text, cls = "") =>
      `<button data-id="${id}" class="${cls}">${text}</button>`;
  root.className = host.embedded ? "embedded" : "web";
  const tools = `<button data-id="sound" aria-label="Mute sound">${icon("sound")}</button><button data-id="help" aria-label="How to play">${icon("help")}<span>How to play</span></button>`;
  root.innerHTML = `<div class="shell">${host.embedded ? "" : `<header><div class="brand"><img alt="" src="${host.flame}">Firewisp <span>Arcade</span></div>${tools}</header>`}
 <main><div class="intro"><h1><i></i>Proof of <span>Puzzle</span><i></i></h1><p>Rotate the relays. Patch the circuit. Prove the proof.</p></div>
 <div class="layout"><div class="board"><div class="surface"><canvas aria-hidden="true"></canvas><div class="grid"></div></div></div>
 <aside><button data-id="choose">${icon("calendar")}<span id="mode"></span>${icon("down")}</button>
 <section><div class="level"><strong id="level"></strong><b id="difficulty"></b></div><div id="progress"></div>
 <div class="stats" aria-live="polite">${["Moves", "Par", "Relays", "Virtual sats"].map((text, i) => `<div>${icon(["moves", "par", "relay", "bolt"][i])}${text}<strong id="v${i}"></strong></div>`).join("")}</div></section>
 <div class="actions">${button("pause", icon("pause") + "Pause", "primary")}${button("restart", icon("restart") + "Restart")}</div>
 ${host.embedded ? `<div class="tools">${tools}</div>` : ""}</aside></div>
 <div class="hints"><span>${icon("mouse")}Click to rotate</span><span>${icon("restart")}Right-click to reverse</span><span>${icon("key")}Arrow keys + Space</span></div>
 <div class="pad">${["left", "up", "down", "right", "restart", "moves"].map((k, i) => `<button data-id="pad${i}" aria-label="${i < 4 ? k : i === 4 ? "Reverse" : "Rotate"}">${icon(k)}</button>`).join("")}</div></main>
 <dialog aria-labelledby="heading"></dialog></div><div class="floor">Minimum size: 240 × 240</div>`;
  const canvas = $("canvas"),
    grid = $(".grid"),
    dialog = $("dialog"),
    flame = new Image(),
    events = new AbortController(),
    opts = { signal: events.signal };
  let last = -1;
  let mode = 0,
    date = day(),
    b,
    cursor = -1,
    sound = true,
    audio,
    raf,
    modal = "",
    best = {},
    bonus = 0,
    dead = false;
  const key = () => (mode ? "practice-" + mode : date),
    results = () =>
      Array.from(
        { length: mode ? 1 : 3 },
        (_, i) => best[key() + ":" + i] || null,
      );
  const level = () => (mode ? mode : b.level);
  function tone(freq = 430) {
    if (!sound || !window.AudioContext) return;
    try {
      audio ??= new AudioContext();
      audio.resume().catch(() => {});
      const osc = audio.createOscillator(),
        gain = audio.createGain();
      osc.type = "triangle";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.12, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.2);
      osc.connect(gain).connect(audio.destination);
      osc.start();
      osc.stop(audio.currentTime + 0.21);
    } catch {}
  }
  function paint(index = -1, d = 1) {
    cancelAnimationFrame(raf);
    const start = performance.now();
    function frame() {
      const p =
        index < 0 || matchMedia("(prefers-reduced-motion: reduce)").matches
          ? 1
          : Math.min(1, (performance.now() - start) / 150);
      draw(canvas, b, flame, index, ((-d * Math.PI) / 2) * (1 - p) ** 3);
      if (p < 1) raf = requestAnimationFrame(frame);
    }
    frame();
  }
  function update() {
    $("[data-id=pause]").innerHTML = b.won
      ? "Results"
      : icon("pause") + "Pause";
    $("#mode").innerHTML =
      modes[mode] +
      `<small>${mode ? "Fixed seed · " + b.n + " × " + b.n : new Date(date + "T12:00Z").toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" })}</small>`;
    $("#level").innerHTML = mode
      ? "Practice " + mode
      : `Board ${b.level + 1} <em>/ 3</em>`;
    $("#difficulty").textContent = names[level()];
    $("#difficulty").className = "d" + level();
    $("#progress").innerHTML = results()
      .map(
        (v, i) =>
          `<i class="${v ? "done" : i === b.level ? "current" : ""}"></i>`,
      )
      .join("");
    [
      b.moves,
      b.par,
      `${b.count} <em>/ ${b.targets.length}</em>`,
      total(results(), !mode),
    ].forEach((v, i) => ($("#v" + i).innerHTML = v));
    Array.from(grid.children).forEach((el, i) => {
      el.setAttribute("aria-label", label(b, i));
      el.className =
        (movable(b, i) ? "tile" : "fixed") + (cursor === i ? " selected" : "");
      el.tabIndex = i === (cursor < 0 ? 0 : cursor) ? 0 : -1;
    });
  }
  function start(i = 0) {
    close();
    last = cursor = -1;
    bonus = 0;
    b = generate(key(), mode || i);
    if (mode) b.level = 0;
    grid.className = "grid n" + b.n;
    grid.innerHTML = b.tiles
      .map((_, i) => `<button data-tile="${i}"></button>`)
      .join("");
    update();
    paint();
  }
  function close() {
    modal = "";
    if (dialog.open) dialog.close();
    if (b) b.paused = false;
  }
  function show(type, title, body) {
    modal = type;
    b.paused = true;
    dialog.innerHTML = `${button("close", icon("close"), "x")}<h2 id="heading">${title}</h2>${body}`;
    $(".x").setAttribute("aria-label", "Close");
    if (!dialog.open) dialog.showModal();
  }
  function pause() {
    if (!modal && b.won) return finish();
    if (!modal && !b.won)
      show(
        "pause",
        "Paused",
        `<p>${modes[mode]} · ${names[level()]} · ${b.moves} moves</p>${button("close", "Resume", "primary")}`,
      );
    else if (modal === "pause") close();
  }
  function choose() {
    show(
      "choose",
      "Choose a puzzle",
      `<h3>Daily Puzzle · ${date}</h3>` +
        names
          .map((s, i) =>
            button(
              "daily" + i,
              `Board ${i + 1} · ${s} · ${5 + i * 2} × ${5 + i * 2} ${best[date + ":" + i] ? "✓" : ""}`,
              !mode && b.level === i ? "primary" : "",
            ),
          )
          .join("") +
        "<h3>Practice</h3>" +
        [1, 2]
          .map((i) =>
            button(
              "practice" + i,
              `Practice ${i} · ${names[i]}`,
              mode === i ? "primary" : "",
            ),
          )
          .join(""),
    );
  }
  function help() {
    show(
      "help",
      "How to play",
      `<p>Rotate tiles to connect the orange Firewisp to every cyan relay. Edges must meet on both tiles. The source, rings and walls stay fixed.</p><p>Tap or click to turn clockwise. Shift-tap, right-click or Z reverses. Use arrows to move, Space or Enter to turn, P to pause and R to restart.</p><p>Earn 100 virtual sats per board plus 40 minus 2 per move over par (minimum bonus 0). Clear all three for 200 more. Best scores count. Daily boards reset at midnight UTC.</p><p>Virtual points only. No Bitcoin or payouts.</p>${host.identity ? button("identity", "Show public key") : ""}${button("close", "Got it", "primary")}`,
    );
  }
  function won() {
    const points = score(b.moves, b.par),
      id = key() + ":" + b.level,
      first = !best[id];
    if (first || best[id].moves > b.moves)
      best[id] = { points, moves: b.moves };
    bonus = first && !mode && results().every(Boolean) ? 200 : 0;
    host.save(JSON.stringify(best));
    finish();
  }
  function finish() {
    const next = results().findIndex((v) => !v);
    show(
      "won",
      !mode && next < 0 ? "Daily complete!" : "Board cleared!",
      `<p>${b.moves} moves · Par ${b.par}<br>100 clear + ${score(b.moves, b.par) - 100} efficiency${bonus ? "<br>+ 200 daily bonus" : ""}</p><p>${total(results(), !mode)} virtual sats · best total</p>${button(next < 0 ? "choose" : "next", next < 0 ? "Choose puzzle" : "Next board", "primary")}${button("restart", "Replay")}${button("note", "Share score")}`,
    );
  }
  function note() {
    show(
      "note",
      "Share score",
      `<textarea readonly aria-label="Score note">Firewisp — Proof of Puzzle | ${modes[mode]} ${mode ? "" : date} | ${names[level()]}: ${b.moves} moves (par ${b.par}) | ${results().filter(Boolean).length}/${results().length} cleared · ${total(results(), !mode)} virtual sats #Firewisp</textarea>${button("copy", "Copy Nostr note", "primary")}${host.share ? button("share", "Share via host") : ""}${button("finish", "Back")}`,
    );
  }
  function play(i, d) {
    if (modal) return;
    if (b.won) return finish();
    last = i;
    const old = b.count;
    if (turn(b, i, d)) {
      tone(b.won ? 1046 : old < b.count ? 784 : d === 1 ? 440 : 330);
      if (b.won) won();
      update();
      paint(i, d);
    }
  }
  function initialCursor() {
    return last < 0 ? b.tiles.findIndex((_, i) => movable(b, i)) : last;
  }
  function move(k) {
    if (modal) return;
    const n = b.n;
    if (cursor < 0) cursor = initialCursor();
    else
      cursor = [
        cursor % n ? cursor - 1 : cursor,
        cursor >= n ? cursor - n : cursor,
        cursor < n * n - n ? cursor + n : cursor,
        cursor % n < n - 1 ? cursor + 1 : cursor,
      ][k];
    update();
    grid.children[cursor].focus({ preventScroll: true });
  }
  function reset() {
    close();
    restart(b);
    last = cursor = -1;
    update();
    paint();
  }
  function clear() {
    last = cursor = -1;
    grid.querySelector(".selected")?.classList.remove("selected");
    if (grid.contains(document.activeElement)) document.activeElement.blur();
  }
  async function action(id, el) {
    if (id === "sound") {
      sound = !sound;
      el.innerHTML = icon(sound ? "sound" : "mute");
      el.setAttribute("aria-label", sound ? "Mute sound" : "Enable sound");
      tone();
    }
    if (id === "identity") {
      try {
        const pub = await host.identity();
        el.textContent = /^[0-9a-f]{64}$/i.test(pub)
          ? pub
          : "Guest · no public key";
      } catch {
        el.textContent = "Guest · unavailable";
      }
    }
    if (id === "copy" || id === "share") {
      const field = $("textarea");
      field.select();
      try {
        if (id === "copy")
          await (host.copy
            ? host.copy(field.value)
            : navigator.clipboard.writeText(field.value));
        else await host.share(field.value);
        el.textContent = id === "copy" ? "Copied!" : "Shared";
        el.disabled = true;
      } catch {
        el.textContent =
          id === "copy" ? "Select and copy manually" : "Not shared · retry";
      }
    }
    if (id.startsWith("daily")) {
      mode = 0;
      start(+id.at(-1));
    } else if (id.startsWith("practice")) {
      mode = +id.at(-1);
      start();
    } else if (id.startsWith("pad")) {
      const k = +id.at(-1);
      if (k < 4) move(k);
      else play(cursor < 0 ? initialCursor() : cursor, k === 4 ? -1 : 1);
    } else
      ({
        help,
        choose,
        pause,
        close,
        restart: reset,
        note,
        finish,
        next: () => start(results().findIndex((x) => !x)),
      })[id]?.();
  }
  root.addEventListener(
    "click",
    (e) => {
      const el = e.target.closest("button");
      if (!el) return;
      if (el.dataset.tile !== undefined) {
        const i = +el.dataset.tile;
        if (e.detail) clear();
        play(i, e.shiftKey ? -1 : 1);
      } else action(el.dataset.id, el);
    },
    opts,
  );
  grid.addEventListener(
    "contextmenu",
    (e) => {
      e.preventDefault();
      const i = e.target.dataset.tile;
      if (i !== undefined) {
        clear();
        play(+i, -1);
      }
    },
    opts,
  );
  dialog.addEventListener(
    "cancel",
    (e) => {
      e.preventDefault();
      close();
    },
    opts,
  );
  window.addEventListener("blur", clear, opts);
  window.addEventListener("pointercancel", clear, opts);
  window.addEventListener(
    "keydown",
    (e) => {
      if (e.altKey || e.metaKey || e.ctrlKey) return;
      const k = e.key.toLowerCase();
      if (k === "p" && !e.repeat) return pause();
      if (k === "r" && (!modal || modal === "pause")) return reset();
      if (modal) return;
      const a = ["arrowleft", "arrowup", "arrowdown", "arrowright"].indexOf(k);
      if (a >= 0) {
        e.preventDefault();
        return move(a);
      }
      if ([" ", "enter", "z"].includes(k)) {
        if (
          e.target.closest?.("button:not([data-tile])") &&
          k !== "z" &&
          e.target.matches(":focus-visible")
        )
          return;
        e.preventDefault();
        cursor = +(
          e.target.dataset?.tile ?? (cursor < 0 ? initialCursor() : cursor)
        );
        play(cursor, k === "z" || e.shiftKey ? -1 : 1);
        update();
      }
    },
    opts,
  );
  function rollover() {
    if (date !== day()) {
      date = day();
      if (!mode) start();
    }
  }
  const timer = setInterval(rollover, 500);
  document.addEventListener("visibilitychange", rollover, opts);
  start();
  flame.onload = () => paint();
  flame.src = host.flame;
  const observer = new ResizeObserver(() => paint());
  observer.observe(canvas);
  Promise.resolve(host.load())
    .then((raw) => {
      if (dead) return;
      const saved = JSON.parse(raw || "{}");
      for (const [id, v] of Object.entries(saved))
        if (
          Number.isInteger(v?.moves) &&
          Number.isInteger(v.points) &&
          (!best[id] || best[id].moves > v.moves)
        )
          best[id] = v;
      update();
    })
    .catch(() => {});
  host.bind?.(pause);
  return () => {
    dead = true;
    observer.disconnect();
    events.abort();
    clearInterval(timer);
    cancelAnimationFrame(raf);
    audio?.close();
  };
}
