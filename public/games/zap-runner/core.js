export function rng(seed) {
  let n = seed >>> 0;
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296;
}
export function state(seed = 1, best = {}) {
  return {
    random: rng(seed),
    best: { distance: best.distance || 0, score: best.score || 0 },
    x: 0,
    distance: 0,
    score: 0,
    lives: 3,
    combo: 0,
    shield: false,
    magnet: 0,
    immune: 0,
    boost: 0,
    lane: 0,
    level: 0,
    y: 0,
    v: 0,
    jump: 0,
    slide: 0,
    duck: 0,
    coyote: 0.08,
    mode: "run",
    next: 1250,
    items: [
      { type: "spikes", x: 740, y: 0, l: 0, w: 60 },
      ...Array.from({ length: 5 }, (_, i) => ({
        type: "shard",
        x: 620 + i * 60,
        y: 156 - 28 * (i - 2) ** 2,
        l: 0,
        w: 38,
      })),
    ],
    clock: 0,
    events: [],
    sparks: [],
  };
}
export const speed = (g) => 300 + 25 * Math.floor(g.distance / 250);
export function input(g, key) {
  if (key === "pause") {
    if (g.mode === "run") g.mode = "pause";
    else if (g.mode === "pause") g.mode = "run";
    clear(g);
    return;
  }
  if (g.mode !== "run") return;
  if (key === "jump" || key === "slide") g[key] = 0.14;
  if (key === "lane") g.lane = 1 - g.lane;
}
export function clear(g) {
  g.jump = g.slide = 0;
  g.hold = false;
}
export function chunk(g) {
  const r = g.random,
    x = g.next,
    k = Math.floor(r() * 10),
    lane = r() < 0.5 ? 0 : 1,
    add = (type, x, y = 0, l = lane, w = 38) =>
      g.items.push({ type, x, y, l, w });
  const span = Math.min(220, speed(g) * 0.43);
  if (k < 4) {
    const kind = ["spikes", "packet", "block", "gap"][k];
    add(kind, x, 0, lane, k === 3 ? 100 : 54);
    if (r() < 0.52) add(kind, x, 0, 1 - lane, k === 3 ? 100 : 54);
  }
  if (k === 4 || k === 5)
    for (let i = -2; i <= 2; i++)
      add(k === 4 ? "sat" : "shard", x + i * span * 0.36, 142 - i * i * 21);
  if (k === 6) add(r() < 0.5 ? "shield" : "magnet", x, 37);
  if (k === 7) add("boost", x, 0, lane, 90);
  for (let j = 0; j < 3; j++) add("shard", x + 190 + j * 54, 40, 1 - lane);
  g.next += Math.max(520, speed(g) * 1.55) + r() * 160;
}
function burst(g, color) {
  for (let i = 0; i < 12; i++)
    g.sparks.push({
      x: 0,
      y: 30 + g.y + 150 * g.level,
      v: Math.sin(i * 7) * 150,
      u: Math.cos(i * 7) * 170 - 100,
      t: 0.4,
      color,
    });
}
export function hit(g) {
  if (g.immune > 0 || g.mode !== "run") return;
  g.immune = 1.5;
  g.combo = 0;
  burst(g, "#ff3864");
  g.events.push("hit");
  if (g.shield) {
    g.shield = false;
    return;
  }
  if (--g.lives === 0) {
    g.mode = "over";
    g.best = {
      distance: Math.max(Math.floor(g.distance), g.best.distance),
      score: Math.max(g.score, g.best.score),
    };
  }
}
function tick(g, dt) {
  const old = g.distance;
  g.clock += dt;
  for (const k of ["magnet", "boost", "immune", "duck"])
    g[k] = Math.max(0, g[k] - dt);
  g.x += speed(g) * (g.boost ? 1.3 : 1) * (g.immune > 1.17 ? 0.5 : 1) * dt;
  g.distance = g.x / 20;
  if (Math.floor(old / 100) < Math.floor(g.distance / 100)) g.score += 100;
  while (g.next < g.x + 1500) chunk(g);
  g.level +=
    Math.sign(g.lane - g.level) * Math.min(Math.abs(g.lane - g.level), dt * 9);
  const lane = Math.round(g.level),
    gap = g.items.some(
      (o) => o.l === lane && o.type === "gap" && Math.abs(o.x - g.x) < o.w / 2,
    );
  if (!gap && g.y === 0) g.coyote = 0.08;
  if (g.jump > 0 && g.coyote > 0) {
    g.v = 625;
    g.jump = g.duck = g.coyote = 0;
    g.events.push("jump");
  } else if ((g.slide > 0 || g.hold) && !g.y) {
    g.duck = 0.58;
    g.slide = 0;
  }
  g.y = Math.max(0, g.y + g.v * dt - 700 * dt * dt);
  g.v = g.y ? g.v - 1400 * dt : 0;
  for (const k of ["jump", "slide", "coyote"]) g[k] = Math.max(0, g[k] - dt);
  for (const s of g.sparks) {
    s.x += s.u * dt;
    s.y += s.v * dt;
    s.t -= dt;
  }
  g.sparks = g.sparks.filter((s) => s.t > 0);
  for (const o of g.items) {
    if (o.done) continue;
    const dx = Math.abs(o.x - g.x),
      dy = Math.abs(o.y + 150 * (o.l - g.level) - g.y - (g.duck ? 15 : 32));
    if (o.type === "shard" && g.magnet && Math.hypot(dx, dy) < 190) {
      o.x += (g.x - o.x) * dt * 15;
      o.y += (g.y + 32 + (g.level - o.l) * 150 - o.y) * dt * 15;
      if (dx < 30 && dy < 40) o.l = lane;
    }
    if (lane !== o.l || dx > o.w / 2 + 16) continue;
    if (o.type === "gap") {
      if (dx < o.w / 2 && g.y === 0 && (!g.coyote || g.x > o.x + o.w / 2 - 6))
        hit(g);
      continue;
    }
    if (["spikes", "packet", "block"].includes(o.type)) {
      if (
        o.type === "packet" ? !g.duck : g.y < (o.type === "block" ? 59 : 35)
      ) {
        hit(g);
        o.done = true;
      }
      continue;
    }
    if (o.type === "boost") {
      if (!g.y) {
        g.boost = 1.6;
        o.done = true;
        g.events.push("jump");
      }
      continue;
    }
    if (dy > 44) continue;
    o.done = true;
    g.events.push(o.type === "shield" ? "shield" : "collect");
    burst(g, "#ffd43b");
    if (o.type === "shard") {
      g.score += 10 + 10 * g.combo;
      g.combo = Math.min(5, g.combo + 1);
    } else if (o.type === "sat") g.score += 25;
    else {
      g.score += 15;
      g[o.type] = o.type === "magnet" ? 4 : true;
    }
  }
  g.items = g.items.filter((o) => !o.done && o.x > g.x - 400);
}
export function advance(g, time) {
  while (time > 1e-8 && g.mode === "run") {
    const dt = Math.min(time, 1 / 120, 4 / speed(g));
    tick(g, dt);
    time -= dt;
  }
}
const flame = [
  "      rrr",
  "       roor",
  "        rooor",
  "   rr   royyoor",
  "    rorrroyyyoor",
  "     rooyyyywyor",
  "  r  royyywwwyyor",
  "  rorrooywkkkkkkkr",
  "   rooyyykkbbbbbbk",
  " rrrooyykkbbwwbbwk",
  "  rooyyykkbbwwbbwk",
  "   rooyykkbbwwbbwk",
  "    rooyykkbbbbbk",
  "      rooyykkkkk",
  "     kkkroooooork",
  "    koowkkoyyykook",
  "    kwwokkooyokkwwk",
  "     kkkkroork kkk",
];
const palette = {
  r: "#ff4326",
  o: "#ff8926",
  y: "#ffda39",
  w: "#fffce7",
  k: "#160b29",
  b: "#321435",
};
export function render(c, g, W, H, now) {
  const intro = g.mode === "intro",
    t = intro ? now : g.clock,
    h = 540,
    w = Math.max(525, (W / H) * h),
    sx = W / w,
    sy = H / h,
    base = 445,
    px = Math.min(205, w * 0.19),
    r = (x, y, a, b, color) => {
      c.fillStyle = color;
      c.fillRect(Math.round(x), Math.round(y), a, b);
    },
    glow = (color, n) => {
      c.shadowColor = color;
      c.shadowBlur = n * sx;
    },
    poly = (color, ...v) => {
      c.fillStyle = color;
      c.beginPath();
      for (let i = 0; i < v.length; i += 2) c.lineTo(v[i], v[i + 1]);
      c.closePath();
      c.fill();
    };
  c.setTransform(sx, 0, 0, sy, 0, 0);
  c.clearRect(0, 0, w, h);
  for (let i = 0; i < 40; i++) {
    c.globalAlpha = 0.55 + 0.38 * Math.sin(t * 2 + i);
    r((i * 229.3) % w, 20 + ((i * 47) % 318), i % 3 ? 2 : 3, 2, "#f1c9ff");
  }
  c.globalAlpha = 1;
  const objects = intro
    ? [
        ...Array.from({ length: 5 }, (_, i) => ({
          type: "shard",
          x: w * (0.34 + i * 0.07) - px,
          y: 92 - 14 * (i - 2) ** 2,
          l: 0,
        })),
        { type: "spikes", x: w * 0.795 - px, y: 0, l: 0 },
      ]
    : g.items;
  function road(l) {
    const y = base - l * 150;
    let start = 0;
    const track = (end) => {
      const a = end - start;
      if (a <= 0) return;
      c.save();
      c.beginPath();
      c.rect(start, y - 8, a, l ? 32 : 110);
      c.clip();
      r(start, y, a, 105, "#100b26");
      r(start, y + 8, a, 6, "#482277");
      r(start, y + 19, a, 3, "#301456");
      r(start, y + 62, a, 2, "#2f1854");
      for (let x = -(g.x % 100) - 100; x < w; x += 100) {
        poly(
          "#211340",
          x,
          y + 23,
          x + 94,
          y + 23,
          x + 68,
          y + 57,
          x - 26,
          y + 57,
        );
        r(x + 5, y + 26, 58, 3, "#37215b");
        r(x, y + 10, 48, 3, "#ae4afd");
        r(x + 18, y + 68, 50, 3, "#2d1747");
        r(x + 60, y + 40, 5, 5, "#7840af");
        for (let j = 0; j < 3; j++)
          poly(
            "#8b46d8",
            x + j * 13,
            y + 32,
            x + 7 + j * 13,
            y + 32,
            x + 1 + j * 13,
            y + 44,
            x - 6 + j * 13,
            y + 44,
          );
      }
      glow(l ? "#45f7ff" : "#c13cff", 13);
      r(start, y, a, 7, l ? "#318faa" : "#b340ff");
      r(start, y, a, 3, l ? "#95fbff" : "#ffbeff");
      c.restore();
    };
    for (const o of objects.filter((o) => o.type === "gap" && o.l === l)) {
      const x = px + o.x - g.x;
      track(x - o.w / 2);
      start = x + o.w / 2;
    }
    track(w);
  }
  if (!intro) road(1);
  road(0);
  for (const o of objects) {
    const x = px + o.x - g.x,
      y = base - o.l * 150 - o.y;
    if (x < -100 || x > w + 100) continue;
    c.save();
    c.translate(x, y);
    if (o.type === "shard" || o.type === "sat") {
      c.translate(0, Math.sin(t * 4 + x / 70) * 3);
      if (o.type === "sat") c.scale(0.78, 0.78);
      glow("#ffae00", 17);
      poly("#ff8d00", 0, -17, 13, 0, 0, 17, -13, 0);
      glow("", 0);
      poly("#ffec49", 0, -17, 11, -1, 0, 12, -11, -1);
      poly("#fffdea", 0, -14, 0, -3, -10, 0);
      poly("#ffb718", 0, -9, 6, 0, 0, 8, -5, 0);
      r(-2, -5, 4, 9, "#fffbd2");
    }
    if (o.type === "spikes") {
      glow("#ff124e", 13);
      for (let j = -1; j < 2; j++) {
        let a = j * 23,
          b = j ? -31 : -45;
        poly("#ff1451", a - 14, 0, a, b, a + 14, 0);
        poly("#ffacbd", a - 14, -1, a, b, a - 4, -5);
        poly("#a40b44", a, 0, a, b + 15, a + 10, 0);
      }
      r(-39, -5, 78, 5, "#ff4e83");
    }
    if (["block", "packet"].includes(o.type)) {
      if (o.type === "packet") c.translate(0, -39);
      glow("#f22b60", 12);
      r(-28, -58, 56, 58, "#ff3864");
      r(-24, -54, 48, 50, "#5b123e");
      r(-4, -45, 8, 21, "white");
      r(-4, -19, 8, 8, "white");
    }
    if (o.type === "boost")
      for (let i = -3; i < 3; i++)
        poly(
          "#42f5a1",
          i * 13,
          -16,
          i * 13 + 7,
          -16,
          i * 13 + 14,
          -8,
          i * 13 + 7,
          0,
          i * 13,
          0,
          i * 13 + 7,
          -8,
        );
    if (o.type === "shield" || o.type === "magnet") {
      c.strokeStyle = o.type === "shield" ? "#45f7ff" : "#c084fc";
      glow(c.strokeStyle, 14);
      c.lineWidth = 5;
      c.beginPath();
      c.arc(0, 0, 19, 0, 7);
      c.stroke();
      if (o.type === "magnet") r(-6, -6, 12, 12, "#c084fc");
    }
    c.restore();
  }
  for (const s of g.sparks) r(px + s.x, base - s.y, 5, 5, s.color);
  c.save();
  c.translate(px, base - g.level * 150 - g.y);
  if (g.immune && Math.floor(t * 11) % 2) c.globalAlpha = 0.4;
  if (g.shield || g.magnet) {
    c.strokeStyle = g.shield ? "#45f7ff" : "#b540ff";
    glow(c.strokeStyle, 15);
    c.lineWidth = 4;
    c.beginPath();
    c.arc(0, -34, 49, 0, 7);
    c.stroke();
  }
  if (g.duck) c.scale(1.2, 0.46);
  const size = intro ? 4.45 : 3.35;
  c.scale(size, size);
  glow("#ff5d00", 10);
  for (let i = 0; i < 26; i++) {
    const off = (i * 13 + t * 31) % 38;
    c.globalAlpha = 1 - off / 40;
    r(
      -4 - off,
      -3 - ((i * 7) % 15) + Math.sin(t * 9 + i),
      i % 4 ? 1.4 : 5,
      1,
      i % 2 ? "#ff571a" : "#ffd339",
    );
  }
  c.globalAlpha = g.immune && Math.floor(t * 11) % 2 ? 0.35 : 1;
  glow("", 0);
  const step = Math.floor(t * 9) % 2;
  c.translate(-10, -22 + (step && !g.y ? 1 : 0));
  flame.forEach((line, y) =>
    [...line].forEach((p, x) => {
      if (palette[p]) r(x, y, 1.06, 1.06, palette[p]);
    }),
  );
  for (let i of [-1, 1]) {
    const x = 10 + i * (step ? 3 : 6),
      y = i === -1 && !step ? 16 : 18;
    r(x, y, 3, 3, palette.k);
    r(x - 1, y + 2, 6, 2, palette.k);
    r(x, y + 2, 4, 1, palette.o);
    r(x - 1, y + 3, 6, 1, palette.w);
  }
  c.restore();
}
