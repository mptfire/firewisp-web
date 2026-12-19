export const W = 800,
  H = 600,
  Y = 548,
  points = [21, 42, 63, 2100],
  colors = ["#ff3864", "#ff9138", "#f45bce", "#ff3864", "#45f7ff"];
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)),
  dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
export function rng(seed) {
  return () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
export function enemy(type, x, y, wave = 1) {
  const hp = type === 3 ? 36 + wave * 2 : 1;
  return {
    x,
    y,
    type,
    hp,
    max: hp,
    r: type === 3 ? 54 : 21,
    age: 0,
    base: x,
    fire: 2,
    vy: 0,
  };
}
export function create(seed = 1) {
  return {
    mode: "ready",
    rand: rng(seed),
    wave: 1,
    score: 0,
    lives: 3,
    x: 400,
    y: Y,
    shield: false,
    triple: 0,
    immune: 0,
    jam: 0,
    cool: 0,
    fire: 0,
    time: 0,
    delay: 0,
    bots: [],
    shots: [],
    bolts: [],
    rings: [],
    drops: [],
    fx: [],
    sounds: [],
  };
}
export function spawn(g) {
  g.delay = 0;
  g.beam = null;
  g.rings = [];
  g.shots = [];
  g.bots = [];
  g.bolts = [];
  g.banner = 1.25;
  if (g.wave % 5 === 0) {
    g.bots.push(enemy(3, 400, 95, g.wave));
    return;
  }
  const cols = Math.min(10, 6 + Math.floor(g.wave / 2)),
    rows = Math.min(5, 3 + Math.floor(g.wave / 4));
  for (let j = 0; j < rows; j++)
    for (let i = 0; i < cols; i++) {
      const b = enemy(
        j === 0 ? (i % 3 === 1 ? 2 : 1) : j === 1 && i % 2 ? 1 : 0,
        95 + (i * 610) / (cols - 1),
        60 + j * 59,
      );
      b.fire = 1 + g.rand() * 9;
      g.bots.push(b);
    }
}
export function start(g, seed = 1) {
  Object.assign(g, create(seed));
  spawn(g);
  g.mode = "play";
  g.sounds.push("start");
}
export function pause(g) {
  if (g.mode === "play") g.mode = "pause";
  else if (g.mode === "pause") g.mode = "play";
}
export function hit(g) {
  if (g.mode !== "play" || g.immune > 0) return;
  g.immune = 1.7;
  g.sounds.push("hit");
  if (g.shield) g.shield = false;
  else if (!--g.lives) g.mode = "over";
}
export function collect(g, type) {
  g.score += 100;
  if (type === 0) g.triple = 9;
  if (type === 1) g.shield = true;
  g.sounds.push("pickup");
}
function clear(g) {
  g.score += 210;
  g.delay = 2.7;
  g.beam = null;
  g.bots = [];
  g.shots = [];
  g.rings = [];
  g.sounds.push("start");
}
function damage(g, b, n = 1) {
  if (b.hp <= 0 || g.delay) return;
  b.hp -= n;
  b.flash = 0.09;
  if (b.hp > 0) return;
  g.score += points[b.type];
  g.bots = g.bots.filter((e) => e !== b);
  g.sounds.push("kill");
  g.fx.push({ x: b.x, y: b.y, t: 0.35, color: colors[b.type] });
  if (b.type === 3 || g.rand() < 0.18)
    g.drops.push({
      x: b.x,
      y: b.y,
      type: b.type === 3 ? 0 : Math.floor(g.rand() * 3),
    });
  if (!g.bots.length || b.type === 3) clear(g);
}
export function pulse(g) {
  if (g.cool > 0 || g.mode !== "play") return;
  g.cool = 12;
  g.burst = { x: g.x, y: Y, t: 0.55 };
  g.sounds.push("pulse");
  g.shots = g.shots.filter((s) => dist(s, g) > 660);
  g.rings = g.rings.filter((s) => dist(s, g) > 660);
  for (const b of g.bots) if (dist(g, b) <= 660) damage(g, b, 7);
}
function moveEnemy(g, b, dt) {
  const speed = Math.min(2.6, 1 + g.wave * 0.065);
  b.age += dt;
  b.flash = Math.max(0, (b.flash || 0) - dt);
  b.fire -= dt;
  if (b.type === 3) {
    const phase = b.hp < b.max * 0.35 ? 3 : b.hp < b.max * 0.68 ? 2 : 1;
    b.x = 400 + 270 * Math.sin(b.age * (0.5 + phase * 0.2));
    b.y = 95 + 12 * Math.sin(b.age * 2);
    if (b.fire <= 0) {
      b.fire = 5 - phase * 0.65;
      g.beam = { x: b.x, t: 2, dir: b.x > 400 ? -1 : 1 };
      for (let i = 0; i < phase && g.bots.length < 10; i++)
        g.bots.push(enemy(i % 2, clamp(b.x + (i - 1) * 68, 32, 768), 155));
    }
  } else {
    b.x = b.base + 55 * Math.sin(g.time * speed + Math.floor(b.base / 800));
    b.y += dt * speed * 9;
    if (b.fire <= 0) {
      b.fire = 5 + g.rand() * 7;
      if (b.type === 2) g.rings.push({ x: g.x, y: Y, t: 1.3 });
      else {
        g.shots.push({
          x: b.x,
          y: b.y + 15,
          vx: b.type ? (g.x - b.x) * 0.32 : 0,
          vy: 115 * speed,
          type: b.type,
        });
        if (b.type === 1) {
          b.aim = g.x;
          b.dive = 2.2;
        }
      }
    }
    if (b.dive > 0) {
      b.dive -= dt;
      const k = Math.sin((Math.PI * b.dive) / 2.2);
      b.x += (b.aim - b.x) * k;
      b.y += dt * 105;
    }
  }
  b.x = clamp(b.x, b.r, W - b.r);
  b.y = clamp(b.y, b.r, H - b.r);
  if (dist(g, b) < b.r + 17 || b.y > Y + 19) {
    hit(g);
    b.y = 36;
    b.dive = 0;
  }
}
export function tick(g, dt, k = {}) {
  if (g.mode !== "play") return;
  g.time += dt;
  for (const p of ["immune", "jam", "cool", "fire", "triple", "banner"])
    g[p] = Math.max(0, g[p] - dt);
  if (g.burst) g.burst.t -= dt;
  g.fx = g.fx.filter((f) => (f.t -= dt) > 0);
  g.x = clamp(
    g.x + ((k.right ? 1 : 0) - (k.left ? 1 : 0)) * dt * 375,
    27,
    W - 27,
  );
  if (g.delay) {
    g.delay = Math.max(0, g.delay - dt);
    if (!g.delay) {
      g.wave++;
      spawn(g);
    }
  }
  if (k.fire && !g.fire && !g.jam && !g.delay) {
    for (const vx of g.triple ? [-145, 0, 145] : [0])
      g.bolts.push({ x: g.x, y: Y - 24, vx });
    g.fire = 0.16;
    g.sounds.push("fire");
  }
  if (k.pulse && !g.delay) pulse(g);
  for (const b of [...g.bots]) moveEnemy(g, b, dt);
  const beam = g.beam;
  if (beam) {
    beam.t -= dt;
    if (beam.t < 1) {
      beam.x = clamp(beam.x + beam.dir * dt * 390, 12, 788);
      if (Math.abs(beam.x - g.x) < 30) hit(g);
    }
    if (beam.t <= 0) g.beam = null;
  }
  g.rings = g.rings.filter((r) => {
    r.t -= dt;
    if (r.t <= 0 && dist(g, r) < 90) g.jam = 1.5;
    return r.t > 0;
  });
  g.shots = g.shots.filter((s) => {
    s.x += s.vx * dt;
    s.y += s.vy * dt;
    if (s.type) s.vy += dt * 100;
    if (dist(g, s) < 23) {
      hit(g);
      return false;
    }
    return s.y < H;
  });
  g.bolts = g.bolts.filter((s) => {
    s.x += s.vx * dt;
    s.y -= dt * 610;
    const b = g.bots.find((e) => dist(e, s) < e.r + 5);
    if (b) {
      damage(g, b);
      return false;
    }
    return s.y > 0;
  });
  g.drops = g.drops.filter((d) => {
    d.y += dt * 185;
    if (dist(g, d) < 35) {
      collect(g, d.type);
      return false;
    }
    return d.y < H + 15;
  });
}
// Each digit selects a material: hull, shadow, highlight, glass or exhaust.
const art = [
  [
    "..1.....1..",
    "...1...1...",
    "..3111111..",
    ".311111111.",
    "111..1..111",
    "12144144121",
    "1.2111112.1",
    "..22...22..",
    ".11.....11.",
  ],
  [
    ".....3.....",
    "....313....",
    "..3311133..",
    ".112222211.",
    "31.14441.13",
    "11.24442.11",
    "21..212..12",
    "..1..2..1..",
    "..2.....2..",
  ],
  [
    "1.........1",
    "11...3...11",
    "121.313.121",
    ".111111111.",
    "..2441442..",
    ".121111121.",
    "11.22122.11",
    "2..1...1..2",
    "...2...2...",
  ],
  [
    "..11...333...11..",
    ".121..31113..121.",
    "11111311111311111",
    "12122112221122121",
    "21111224442211112",
    ".212124444421212.",
    "11211224442211211",
    "2..22112221122..2",
    "....221111122....",
    "...12..222..21...",
  ],
  [
    "......3......",
    ".....333.....",
    ".....343.....",
    "....34443....",
    "..1.34443.1..",
    "..133444331..",
    ".11332223311.",
    ".13332323331.",
    "1333222223331",
    "1122555552211",
    "12..15551..21",
    "....15551....",
    ".....151.....",
    "......5......",
  ],
];
export function sprite(c, type, x, y, s) {
  const a = art[type],
    pal =
      type === 4
        ? ["", "#ff4275", "#6854bc", "#fff9ff", "#38e7ff", "#ffb533"]
        : [
            "",
            colors[type],
            ["#ad245c", "#bf4930", "#903eb4", "#9b2165"][type],
            "#ffdac6",
            "#fff6fa",
          ];
  a.forEach((line, j) =>
    [...line].forEach((v, i) => {
      if (v !== ".") {
        c.fillStyle = pal[v];
        c.fillRect(
          Math.round(x + (i - line.length / 2) * s),
          Math.round(y + (j - a.length / 2) * s),
          s,
          s,
        );
      }
    }),
  );
}
export function render(c, g, t) {
  c.clearRect(0, 0, W, H);
  const ready = g.mode === "ready";
  function ring(x, y, r, col, w = 3) {
    c.beginPath();
    c.arc(x, y, r, 0, Math.PI * 2);
    c.strokeStyle = col;
    c.lineWidth = w;
    c.stroke();
  }
  function label(str, x, y, col = "#fff", size = 14) {
    c.font = size + "px Pixel,monospace";
    c.textAlign = "center";
    c.fillStyle = col;
    c.fillText(str, x, y);
  }
  for (let i = 1; i < 70; i++) {
    c.fillStyle = i % 3 ? "#ffffff88" : "#b787ff";
    c.fillRect((i * 233) % W, (i * 103 + t * ((i % 4) + 1) * 7) % H, 2, 2);
  }
  if (ready) {
    [1, 0, 2].forEach((v, i) =>
      sprite(
        c,
        v,
        400 + (i - 1) * 93,
        86 + Math.sin(t * 2 + i) * 4 + (i === 1 ? -8 : 3),
        i === 1 ? 5 : 4,
      ),
    );
    sprite(c, 4, 400, 523 + 5 * Math.sin(t * 3), 6);
    return;
  }
  c.fillStyle = "#09042066";
  c.fillRect(0, 0, W, H);
  for (const b of g.bots) {
    sprite(c, b.type, b.x, b.y, b.type === 3 ? 7 : 4);
    if (b.flash) ring(b.x, b.y, b.r, "white");
    if (b.type === 3) {
      label("CENTRALIZATION ENGINE", 400, 20, "#ffb3ca", 11);
      c.fillStyle = "#52254b";
      c.fillRect(200, 27, 400, 7);
      c.fillStyle = colors[0];
      c.fillRect(200, 27, (400 * b.hp) / b.max, 7);
    }
  }
  if (g.beam) {
    let { x, t } = g.beam;
    c.fillStyle = t > 1 ? "#ff558888" : "#ff3864";
    c.fillRect(x - (t > 1 ? 2 : 12), 90, t > 1 ? 4 : 24, 510);
    if (t <= 1) {
      c.fillStyle = "white";
      c.fillRect(x - 4, 90, 8, 510);
    }
  }
  for (const r of g.rings) {
    ring(r.x, r.y, 90, colors[2]);
    ring(r.x, r.y, (90 * r.t) / 1.3, colors[2]);
    label("DODGE", r.x, r.y - 42, colors[2], 12);
  }
  for (const s of g.bolts) {
    c.fillStyle = "#45f7ff";
    c.fillRect(s.x - 3, s.y - 10, 6, 20);
  }
  for (const s of g.shots) {
    c.fillStyle = colors[s.type];
    c.fillRect(s.x - 5, s.y - 6, 10, s.type ? 10 : 18);
  }
  for (const d of g.drops) {
    const col = ["#ffd43b", "#45f7ff", "#42f5a1"][d.type];
    ring(d.x, d.y, 15, col);
    label(["ϟ", "S", "◆"][d.type], d.x, d.y + 6, col, 17);
  }
  if (!g.immune || Math.floor(g.time * 12) % 2) sprite(c, 4, g.x, Y, 4);
  if (g.shield) ring(g.x, Y, 32, "#45f7ff");
  if (g.burst?.t > 0)
    ring(g.burst.x, Y, 660 * (1 - g.burst.t / 0.55), "#45f7ff", 8);
  for (const f of g.fx) {
    c.fillStyle = f.color;
    for (let i = 0; i < 12; i++)
      c.fillRect(
        f.x + Math.cos(i * 2) * 130 * (0.35 - f.t),
        f.y + Math.sin(i * 2) * 130 * (0.35 - f.t),
        6,
        6,
      );
  }
  if (g.jam || g.triple)
    label(
      g.jam ? "JAMMED" : "TRIPLE " + Math.ceil(g.triple),
      400,
      590,
      "#ffd43b",
      12,
    );
  if (g.delay || g.banner)
    label(g.delay ? "WAVE CLEAR +210" : "WAVE " + g.wave, 400, 360, "#fff", 23);
}
