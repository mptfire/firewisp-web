export const types = [
  ["Relay", 50, 77, 0.43, 12, "#809cff"],
  ["Strfry Relay", 100, 125, 1.45, 64, "#bf70ff"],
  ["Cache Relay", 75, 83, 0, 0, "#45f7ff"],
  ["Blossom Node", 125, 69, 1.08, 27, "#ffd43b"],
];
export const enemies = [
  [10, 37, 41, "#f7f1ff"],
  [15, 32, 63, "#ff3864"],
  [30, 155, 26, "#ff9138"],
  [25, 64, 44, "#f45bce"],
  [10, 15, 65, "#ff819d"],
];
export function rng(seed) {
  return () =>
    (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296;
}
export function waveTable(seed, w) {
  let rand = rng(seed * 971 + w);
  return Array.from({ length: 5 + w + Math.floor(seed / 2) }, (_, i) =>
    i === 0 && w % 5 === 0
      ? 3
      : Math.floor(rand() * Math.min(4, 1 + Math.floor(w / 2))),
  );
}
export function point(path, d) {
  for (let i = 1; i < path.length; i++) {
    let [x, y] = path[i - 1],
      a = path[i][0] - x,
      b = path[i][1] - y,
      l = Math.abs(a + b);
    if (d <= l) return [x + (a * d) / l, y + (b * d) / l];
    d -= l;
  }
  return null;
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
function stage(g) {
  let r = rng(g.stage * 191),
    j = () => (g.stage === 1 ? 0 : Math.floor(r() * 17) - 8);
  let a = 110 + j(),
    b = 224 + j(),
    c = 336 + j(),
    d = 450 + j();
  g.path = [
    [0, 134],
    [a, 134],
    [a, 76],
    [b, 76],
    [b, 192],
    [c, 192],
    [c, 82],
    [d, 82],
    [d, 146],
    [560, 146],
  ];
  g.pads = [
    [64, 94],
    [65, 177],
    [a + 41, 117],
    [b - 37, 159],
    [b + 41, 92],
    [c - 40, 149],
    [c + 40, 122],
    [c + 45, 185],
    [d - 35, 158],
    [d + 43, 94],
    [495, 188],
    [a + 12, 201],
  ].map(([x, y]) => ({ x, y }));
  g.cursor = 0;
  g.focus = -1;
  g.wave = 1;
}
export function game() {
  let g = {
    stage: 1,
    sync: 10,
    sats: 150,
    score: 0,
    selected: 0,
    phase: "ready",
    time: 0,
    queue: [],
    units: [],
    fx: [],
  };
  stage(g);
  return g;
}
export function build(g, i) {
  let p = g.pads[i],
    k = g.selected,
    cost = types[k][1];
  if (!p || p.level || g.sats < cost || g.phase === "over") return false;
  Object.assign(p, { k, level: 1, spent: cost, cd: 0, off: 0 });
  g.sats -= cost;
  return true;
}
export const price = (p) => types[p.k][1] * p.level;
export function change(g, i, sell) {
  let p = g.pads[i];
  if (!p?.level || g.phase === "over") return false;
  if (sell) {
    g.sats += p.spent / 2;
    g.pads[i] = { x: p.x, y: p.y };
    g.focus = -1;
  } else {
    if (p.level >= 3 || g.sats < price(p)) return false;
    g.sats -= price(p);
    p.spent += price(p);
    p.level++;
  }
  return true;
}
export function launch(g) {
  if (g.phase !== "ready") return;
  g.queue = waveTable(g.stage, g.wave);
  g.next = 0;
  g.phase = "running";
}
export function spawn(g, k, d = 0) {
  let [x, y] = point(g.path, d),
    hp = enemies[k][1] * (1 + (g.wave - 1) * 0.135 + (g.stage - 1) * 1.8);
  let u = { k, d, x, y, hp, max: hp };
  g.units.push(u);
  return u;
}
function pay(g, n) {
  g.score += n;
  g.sats += n;
}
export const radius = (p) => types[p.k][2] + (p.level - 1) * 9;
export function step(g, dt) {
  if (g.phase !== "running") return;
  g.time += dt;
  g.fx = g.fx.filter((f) => (f.life -= dt) > 0);
  if (g.queue.length && (g.next -= dt) <= 0) {
    spawn(g, g.queue.shift());
    g.next = Math.max(0.39, 1.02 - g.wave * 0.03);
  }
  let towers = g.pads.filter((p) => p.level);
  for (let p of towers) p.off = Math.max(0, p.off - dt);
  for (let u of g.units) {
    let near = towers.filter((p) => dist(p, u) <= radius(p));
    if (u.k === 3 && !u.jammed && near.length) {
      let p = near.sort((a, b) => dist(a, u) - dist(b, u))[0];
      p.off = 2;
      u.jammed = true;
      g.fx.push({ p, u, color: "#f45bce", life: 0.25 });
    }
    let slow = Math.max(
      0,
      ...near.map((p) => (p.k === 2 && !p.off ? 0.35 + 0.12 * p.level : 0)),
    );
    u.slow = slow;
    u.d += enemies[u.k][2] * dt * (1 - slow) * (1 + 0.13 * (g.stage - 1));
    let pos = point(g.path, u.d);
    if (!pos) {
      u.gone = true;
      if (!--g.sync) {
        g.phase = "over";
        return;
      }
    } else [u.x, u.y] = pos;
  }
  g.units = g.units
    .filter((u) => !u.gone)
    .sort((a, b) => (b.k === 3) - (a.k === 3) || b.d - a.d);
  for (let p of towers) {
    if (p.off || p.k === 2 || (p.cd -= dt) > 0) continue;
    let u = g.units.find((u) => u.hp > 0 && dist(p, u) <= radius(p));
    if (!u) continue;
    let t = types[p.k];
    p.cd = t[3];
    g.fx.push({ p, u, color: t[5], life: 0.15 });
    for (let v of g.units)
      if (v === u || (p.k === 3 && dist(v, u) < 43))
        v.hp -= t[4] * (1 + 0.85 * (p.level - 1));
  }
  let dead = g.units.filter((u) => u.hp <= 0);
  g.units = g.units.filter((u) => u.hp > 0);
  for (let u of dead) {
    pay(g, enemies[u.k][0]);
    if (u.k === 1) {
      spawn(g, 4, u.d);
      spawn(g, 4, Math.max(0, u.d - 12));
    }
  }
  if (!g.units.length && !g.queue.length) {
    g.phase = "ready";
    g.fx = [];
    pay(g, 50 + 10 * g.wave);
    if (++g.wave > 20) {
      pay(g, 500);
      g.stage++;
      stage(g);
    }
    for (let p of towers) p.off = p.cd = 0;
  }
}
const sprites = [
  [
    "       hh",
    "      hwwh",
    "     hwwhc",
    "    hwwhcb",
    "   hwwhcb",
    "  hhhccb",
    "  hcccb",
    "   ccb",
    "  hcccc",
    " hwwhhcb",
    " hccc cbb",
    " bcccccbb",
  ],
  [
    "     w",
    "    whh",
    "   whhhc",
    "  whhhccc",
    " whhhccccb",
    "  hhccccb",
    "   hcccb",
    " h  ccb  h",
    " hc  b  hc",
    "  hcccccb",
    "   bcccb",
  ],
  [
    "    www",
    "  hhhhhhcc",
    " hhw    hcc",
    " hh  ww  cc",
    " hc whhc cb",
    " hc  cc  cb",
    "  hc    cb",
    "  chhhhhcb",
    "   bcccbb",
    "    cccb",
  ],
  [
    "     w",
    "    whc",
    " h  whc  h",
    "chh  c  hhc",
    " bchwwwhcb",
    "   whhhc",
    " bchhhcccb",
    "chh  c  hhc",
    " c  hhc  c",
    "    hcc",
    "     c",
  ],
];
function rect(c, col, x, y, w, h) {
  c.fillStyle = col;
  c.fillRect(Math.round(x), Math.round(y), w, h);
}
function glow(c, x, y, r, col) {
  let g = c.createRadialGradient(x, y, 0, x, y, r);
  g.addColorStop(0, col);
  g.addColorStop(1, "transparent");
  rect(c, g, x - r, y - r, r * 2, r * 2);
}
export function tower(c, k, x, y) {
  let color = types[k][5],
    b = ["#344ea9", "#7625b9", "#008ca4", "#c16519"][k],
    h = ["#b9d8ff", "#e5abff", "#a5ffff", "#fff59a"][k];
  let box = (col, a, d, w, l) => rect(c, col, x + a, y + d, w, l);
  glow(c, x, y, 22, color + "55");
  box("#08061b", -12, 6, 24, 8);
  box("#090920", -10, 4, 20, 12);
  box("#44466b", -11, 7, 22, 5);
  box("#242138", -9, 10, 18, 5);
  box(color, -8, 12, 16, 2);
  box("#15122b", -7, 4, 14, 8);
  box(b, -6, 5, 12, 5);
  box(h, -5, 8, 10, 1);
  for (let pass of [0, 1])
    sprites[k].forEach((row, i) =>
      [...row].forEach((s, j) => {
        if (s !== " ")
          box(
            pass ? { w: "#fff", h, c: color, b }[s] : "#0c0824",
            j * 2 - 11 + pass,
            i * 2 - 16 + pass,
            4 - pass * 2,
            4 - pass * 2,
          );
      }),
    );
}
function scene(g) {
  let el = document.createElement("canvas");
  el.width = 560;
  el.height = 240;
  let c = el.getContext("2d"),
    r = rng(701 * g.stage),
    n = (m) => Math.floor(r() * m),
    q = (...a) => rect(c, ...a);
  let sky = c.createLinearGradient(0, 0, 0, 57);
  ["#221550", "#573296", "#b259c0", "#ff8eab"].forEach((s, i) =>
    sky.addColorStop(i / 3, s),
  );
  q(sky, 0, 0, 560, 60);
  for (let i = 0; i < 250; i++)
    q(i % 5 ? "#bc8cff" : "#fffbcf", n(560), n(38), 1, 1);
  glow(c, 375, 28, 69, "#ff699d");
  for (let i = -22; i <= 22; i++) {
    let w = Math.round(Math.sqrt(490 - i * i));
    if (i < 0 || i % 4)
      q(i < 0 ? "#ffe0ab" : "#ffa4aa", 375 - w, 29 + i, w * 2, 1);
  }
  for (let i = 0; i < 60; i++) {
    let x = n(560),
      y = n(28) + 7;
    if (Math.abs(x - 375) < 42) continue;
    for (let j = 0; j < 5; j++)
      q("#cf70de55", x + n(34), y + n(5), n(24) + 2, 1);
  }
  for (let layer = 0; layer < 3; layer++)
    for (let x = -5; x < 560;) {
      let w = 5 + n(16),
        y = 37 + layer * 7 - n(24) + (Math.abs(x - 370) < 45 ? 12 : 0),
        col = ["#673687", "#33205f", "#15142f"][layer];
      if (n(4) === 1) {
        q(col, x + 3, y - 7, 1, 10);
        q("#ff69aa", x + 3, y - 7, 1, 1);
      }
      q(col, x + 2, y - 2, w - 5, 4);
      q(col, x, y, w, 65 - y);
      q("#be64e655", x, y, 1, 60 - y);
      let light = ["#fd81e9", "#9a76ee", "#56d5ff", "#f19ac8"][n(4)];
      for (let yy = y + 3; yy < 57; yy += 3)
        for (let xx = x + 2; xx < x + w - 1; xx += 3)
          if (n(4) === 0) q(light, xx, yy, 2, 1);
      x += w + n(4);
    }
  for (let [x, y] of [
    [53, 7],
    [160, 29],
    [480, 19],
    [544, 3],
  ]) {
    q("#100d26", x, y, 3, 56 - y);
    q("#100d26", x - 5, y + 3, 13, 2);
    for (let j = -4; j < 7; j += 5) q("#100d26", x + j, y, 1, 5);
    q("#ee46af", x, y - 1, 2, 1);
  }
  for (let [x, y, w, d] of [
    [-40, -16, 93, 26],
    [53, 10, 107, 22],
    [480, 22, 64, -16],
    [544, 6, 80, -19],
  ])
    for (let i = 0; i < w; i++) {
      let t = i / w;
      for (let a of [0, 3])
        q("#100d26", x + i, y + d * t + (48 + a * 5) * t * (1 - t) + a, 1, 1);
    }
  q("#0d0c20", 0, 55, 560, 190);
  for (let i = 0; i < 560; i += 28)
    for (let j = 56; j < 240; j += 24) {
      q(["#191731", "#1c1938", "#191832", "#1b1935"][n(4)], i, j, 27, 23);
      q("#282345", i + 1, j, 25, 1);
      q("#2c274a", i + 2, j + 2, 1, 1);
      if (!n(4)) {
        for (let l = 0; l < 4; l++) q("#100f25", i + 7, j + 6 + l * 3, 13, 2);
      } else if (!n(3)) {
        q("#302954", i + 4, j + 14, 12, 1);
        q("#302954", i + 16, j + 7, 1, 8);
        q("#57427d", i + 15, j + 6, 3, 2);
      }
    }
  for (let y of [55, 232]) {
    q("#090a1b", 0, y, 560, 9);
    for (let x = 0; x < 560; x += 19) {
      q("#393055", x, y, 18, 5);
      q("#211e3c", x, y + 2, 18, 3);
      q("#514073", x, y, 18, 1);
      if (x % 5 === 0) {
        q("#54e8ff", x + 4, y + 2, 10, 1);
        glow(c, x + 9, y + 3, 11, "#42acff66");
      }
    }
  }
  function rubble(x, y) {
    for (let i = 0; i < 24; i++) {
      let a = x + n(26) - 13,
        b = y + n(17) - 8,
        s = n(6) + 2;
      q("#0d0d22", a - 1, b - 1, s + 2, s + 3);
      q("#2c2251", a, b, s, s);
      q("#533580", a, b, s, 2);
      q("#8553ad", a, b, 2, 1);
      if (!n(5)) {
        q("#b55bfe", a, b - 2, 2, 3);
        q("#f598ff", a, b - 3, 1, 2);
      }
    }
  }
  for (let a of [
    [4, 65],
    [22, 69],
    [10, 85],
    [9, 218],
    [35, 230],
    [190, 227],
    [211, 228],
    [319, 232],
    [420, 222],
    [443, 231],
    [544, 211],
    [555, 192],
    [551, 66],
    [538, 73],
    [282, 61],
  ])
    rubble(...a);
  function crate(x, y) {
    q("#0b0921", x - 1, y - 1, 20, 20);
    q("#423760", x, y, 18, 16);
    q("#635482", x, y, 18, 2);
    q("#231f40", x + 2, y + 3, 14, 12);
    for (let i = 0; i < 4; i++) q("#50436e", x + 4, y + 5 + 2 * i, 10, 1);
    q("#42ddfa", x + 12, y + 13, 3, 1);
  }
  for (let a of [
    [24, 190],
    [7, 200],
    [159, 204],
    [286, 67],
    [305, 72],
    [401, 205],
    [518, 197],
    [524, 89],
    [17, 86],
  ])
    crate(...a);
  function wire(w, color) {
    c.beginPath();
    for (let [x, y] of g.path) c.lineTo(x, y);
    c.strokeStyle = color;
    c.lineWidth = w;
    c.lineJoin = "round";
    c.stroke();
  }
  c.shadowColor = "#9d3bff";
  c.shadowBlur = 10;
  wire(26, "#5825ae");
  c.shadowBlur = 0;
  for (let [w, s] of [
    [26, "#29124a"],
    [24, "#9244ed"],
    [22, "#df9bff"],
    [20, "#6024bb"],
    [16, "#3b1d80"],
    [12, "#45228c"],
  ])
    wire(w, s);
  for (let i = 1; i < g.path.length; i++) {
    let [x, y] = g.path[i - 1],
      [a, b] = g.path[i],
      l = Math.abs(a - x + b - y);
    c.save();
    c.translate(x, y);
    c.rotate(Math.atan2(b - y, a - x));
    for (let j = 12; j < l - 10; j += 8) q("#6932b5", j, -8, 1, 16);
    let count = Math.max(1, Math.floor(l / 45));
    for (let j = 0; j < count; j++) {
      let t = ((j + 0.5) * l) / count;
      if ((i === 1 && t < 40) || (i === g.path.length - 1 && l - t < 40))
        continue;
      for (let m = -4; m <= 4; m++) q("#c28aff", t - Math.abs(m), m, 3, 1);
    }
    c.restore();
  }
  return el;
}
const maps = new WeakMap();
export function render(c, g, time) {
  let w = c.canvas.width;
  c.setTransform(w / 560, 0, 0, c.canvas.height / 240, 0, 0);
  c.imageSmoothingEnabled = false;
  if (!maps.has(g.path)) maps.set(g.path, scene(g));
  c.drawImage(maps.get(g.path), 0, 0);
  let q = (...a) => rect(c, ...a);
  for (let [i, p] of g.pads.entries()) {
    let { x, y } = p,
      active = i === g.hover || i === g.focus || (g.cursorOn && i === g.cursor);
    if (active) {
      c.fillStyle = "#45f7ff13";
      c.strokeStyle = "#45f7ff99";
      c.beginPath();
      c.arc(x, y, p.level ? radius(p) : types[g.selected][2], 0, 7);
      c.fill();
      c.stroke();
    }
    if (p.level) {
      tower(c, p.k, x, y);
      for (let j = 0; j < p.level; j++)
        q(p.off ? "#ff3864" : "#fff", x - 5 + j * 4, y + 16, 3, 2);
      if (p.off) q("#ff3864", x - 12, y, 24, 3);
      continue;
    }
    let col = active ? "#45f7ff" : "#b197fc";
    q("#0a081c", x - 15, y - 13, 30, 30);
    q("#453866", x - 14, y - 14, 28, 28);
    q("#292343", x - 13, y - 13, 26, 26);
    for (let j of [-1, 1])
      for (let k of [-1, 1]) {
        q(col, x + (j < 0 ? -14 : 7), y + (k < 0 ? -14 : 12), 7, 2);
        q(col, x + (j < 0 ? -14 : 12), y + (k < 0 ? -14 : 7), 2, 7);
      }
    q(col, x - 1, y - 6, 2, 12);
    q(col, x - 6, y - 1, 12, 2);
  }
  for (let u of g.units) {
    let { x, y, k } = u,
      s = k === 2 ? 9 : k === 4 ? 4 : 6,
      col = enemies[k][3];
    q("#100b22", x - s - 1, y - s + 1, s * 2 + 2, s * 2);
    q(col, x - s, y - s + 2, s * 2, s * 2 - 4);
    q(col, x - s + 2, y - s, s * 2 - 4, s * 2);
    q("#1a1032", x - 3, y - 2, 2, 3);
    q("#1a1032", x + 1, y - 2, 2, 3);
    q(
      u.slow ? "cyan" : "#42f5a1",
      x - s,
      y - s - 4,
      Math.ceil((s * 2 * u.hp) / u.max),
      2,
    );
  }
  for (let f of g.fx) {
    c.beginPath();
    c.moveTo(f.p.x, f.p.y - 5);
    c.lineTo(f.u.x, f.u.y);
    c.lineWidth = 2;
    c.strokeStyle = f.color;
    c.stroke();
    glow(c, f.u.x, f.u.y, f.p.k === 3 ? 43 : 12, f.color);
  }
  for (let [x, y, col] of [
    [21, 134, "#ff3864"],
    [538, 146, "#45f7ff"],
  ]) {
    glow(c, x, y, 34, col + "80");
    q("#09081c", x - 16, y - 15, 32, 32);
    q("#4c4368", x - 15, y - 14, 30, 28);
    q("#221c3c", x - 14, y - 12, 28, 25);
    q(col, x - 10, y + 14, 20, 2);
    if (x < 50) {
      for (let i = -12; i <= 12; i++) {
        let a = Math.round(Math.sqrt(150 - i * i));
        q("#781644", x - a, y + i, 2 * a, 1);
        q(col, x - a, y + i, 3, 1);
        q("#ff85aa", x + a - 3, y + i, 3, 1);
      }
      for (let j = -5; j <= 5; j++)
        q("#ffd6dc", x - Math.abs(j) + 3, y + j, 4, 1);
      for (let j = 0; j < 9; j++)
        q(
          col,
          x + Math.sin(j * 32) * 17,
          y + 16 - ((j * 9 + time * 14) % 34),
          1,
          2,
        );
    } else {
      q(col, x - 13, y - 11, 26, 19);
      q("#103253", x - 11, y - 9, 22, 14);
      q(col, x - 6, y - 5, 3, 5);
      q(col, x + 3, y - 5, 3, 5);
      q(col, x - 3, y + 1, 6, 2);
      q("#69bbdf", x - 3, y + 8, 6, 2);
      q("#adffff", x - 8, y + 10, 16, 2);
    }
  }
}
