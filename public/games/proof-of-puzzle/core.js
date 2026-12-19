export const day = (now = new Date()) => now.toISOString().slice(0, 10);
export const score = (moves, par) =>
  100 + Math.max(0, 40 - 2 * Math.max(0, moves - par));
export const total = (results, daily = true) =>
  results.reduce((a, b) => a + (b?.points || 0), 0) +
  (daily && results.filter(Boolean).length === 3 ? 200 : 0);
export const rotate = (m, d = 1) =>
  d === 1 ? ((m << 1) & 15) | (m >> 3) : (m >> 1) | ((m << 3) & 15);
function random(seed) {
  let x = 2166136261;

  for (const c of seed) x = Math.imul(x ^ c.charCodeAt(0), 16777619);
  if (!x) x = 1;
  return () => {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    return (x >>> 0) / 4294967296;
  };
}
const steps = (n) => [-n, 1, n, -1];
function neighbors(i, n, fn) {
  steps(n).forEach((step, d) => {
    const j = i + step;
    if (
      j >= 0 &&
      j < n * n &&
      !(d === 1 && i % n === n - 1) &&
      !(d === 3 && i % n === 0)
    )
      fn(j, 1 << d, 1 << (d + 2) % 4);
  });
}
export function reach(b) {
  const lit = new Set([b.source]);
  for (const i of lit)
    neighbors(i, b.n, (j, a, c) => {
      if (b.tiles[i] & a && b.tiles[j] & c) lit.add(j);
    });
  b.lit = lit;
  b.count = b.targets.filter((i) => lit.has(i)).length;
  b.won = b.count === b.targets.length;
  return b.won;
}
export function generate(seed, level = 1) {
  const n = 5 + 2 * level,
    source = (n * n - 1) / 2,
    r = random(seed + ":" + level),
    pick = (a) => a[Math.floor(r() * a.length)];
  // Grow a rooted tree, then retain paths to distant leaves in all four corners.
  for (;;) {
    const parent = new Map([[source, -1]]),
      front = [],
      leaves = new Set();
    function add(i) {
      neighbors(i, n, (j, a, c) => {
        if (!parent.has(j)) front.push([i, j, a, c]);
      });
    }
    add(source);
    while (front.length) {
      const [i, j, a, c] = front.splice(Math.floor(r() * front.length), 1)[0];
      if (parent.has(j)) continue;
      parent.set(j, [i, a, c]);
      leaves.delete(i);
      leaves.add(j);
      add(j);
    }
    const targets = [];
    for (const corner of [0, n - 1, n * n - 1, n * (n - 1)]) {
      const distance = (i) =>
        Math.abs((i % n) - (corner % n)) +
        Math.abs(Math.floor(i / n) - Math.floor(corner / n));
      const t = pick([...leaves].filter((i) => distance(i) <= 1 + level));
      if (t !== undefined) targets.push(t);
    }
    if (targets.length !== 4) continue;
    for (let k = 0; k < level * 2; k++) {
      const extra = pick(
        [...leaves].filter(
          (i) => !targets.includes(i) && !steps(n).includes(i - source),
        ),
      );
      if (extra !== undefined) targets.push(extra);
    }
    if (targets.length !== 4 + level * 2) continue;
    const solution = Array(n * n).fill(0);
    for (let i of targets)
      while (i !== source) {
        const [p, a, c] = parent.get(i);
        solution[i] |= c;
        solution[p] |= a;
        i = p;
      }
    if (![7, 11, 13, 14, 15].includes(solution[source])) continue;
    const fixed = (i) => i === source || targets.includes(i);
    let par = 0;
    const tiles = solution.map((m, i) => {
      if (fixed(i)) return m;
      if (!m) m = solution[i] = pick([0, 0, 3, 6, 9, 5, 10, 12, 7, 14, 15]);
      if (!m || m === 15 || (steps(n).includes(i - source) && r() < 0.52))
        return m;
      const d = pick(m === 5 || m === 10 ? [0, 1] : [0, 1, -1, 2]);
      par += Math.abs(d);
      return d === 2 ? rotate(rotate(m)) : d ? rotate(m, d) : m;
    });
    const b = {
      seed,
      level,
      n,
      source,
      targets,
      solution,
      initial: tiles.slice(),
      tiles,
      par,
      moves: 0,
      paused: false,
    };
    if (
      !reach(b) &&
      b.count === 0 &&
      b.lit.size >= 3 &&
      b.lit.size <= 6 &&
      par >= n * 2
    )
      return b;
  }
}
export function restart(b) {
  b.tiles = b.initial.slice();
  b.paused = false;
  b.moves = 0;
  reach(b);
}
export function movable(b, i) {
  return !!b.tiles[i] && i !== b.source && !b.targets.includes(i);
}
export function turn(b, i, d = 1) {
  if (!movable(b, i) || b.won || b.paused) return false;
  b.tiles[i] = rotate(b.tiles[i], d);
  b.moves++;
  reach(b);
  return true;
}
export function label(b, i) {
  const m = b.tiles[i],
    shape =
      i === b.source
        ? "source"
        : b.targets.includes(i)
          ? "relay"
          : !m
            ? "wall"
            : m === 15
              ? "cross"
              : m === 10 || m === 5
                ? "straight"
                : [7, 11, 13, 14].includes(m)
                  ? "T junction"
                  : "corner";
  return `Row ${1 + Math.floor(i / b.n)}, column ${1 + (i % b.n)}, ${shape}, ${["north", "east", "south", "west"].filter((_, d) => m & (1 << d)).join(" ")}, ${b.lit.has(i) ? "connected" : "disconnected"}`;
}
export function draw(canvas, b, flame, active = -1, angle = 0) {
  const size = Math.round(canvas.clientWidth * (window.devicePixelRatio || 1));
  if (!size) return;
  if (canvas.width !== size) canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d"),
    unit = size / b.n;
  ctx.clearRect(0, 0, size, size);
  b.tiles.forEach((m, i) => {
    ctx.save();
    ctx.translate(((i % b.n) + 0.5) * unit, (Math.floor(i / b.n) + 0.5) * unit);
    ctx.scale(unit / 100, unit / 100);
    const src = i === b.source,
      relay = b.targets.includes(i),
      hot = b.lit.has(i),
      color = hot ? "#ffae43" : relay ? "#45e6f8" : "#ad94df";
    function rect(y, fill, stroke) {
      ctx.beginPath();
      ctx.roundRect(-47, y, 94, 93, 10);
      ctx.fillStyle = fill;
      ctx.fill();
      if (stroke) {
        ctx.strokeStyle = stroke;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }
    rect(-45, "#090612");
    const g = ctx.createLinearGradient(0, -48, 0, 46);
    g.addColorStop(
      0,
      src ? "#55263a" : hot ? "#392338" : relay ? "#202541" : "#30244b",
    );
    g.addColorStop(
      1,
      src ? "#351929" : hot ? "#281828" : relay ? "#14182f" : "#1e1634",
    );
    rect(
      -48,
      g,
      src ? "#ff8437" : hot ? "#955038" : relay ? "#356280" : "#493769",
    );
    if (i === active) ctx.rotate(angle);
    function circle(radius, fill) {
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
    }
    if (!m) {
      circle(5, "#493b63");
      ctx.restore();
      return;
    }
    ctx.beginPath();
    for (let d = 0; d < 4; d++)
      if (m & (1 << d)) {
        ctx.moveTo(0, 0);
        ctx.lineTo([0, 50, 0, -50][d], [-50, 0, 50, 0][d]);
      }
    ctx.strokeStyle = "#100b20";
    ctx.lineWidth = 17;
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = 11;
    if (hot || relay) {
      ctx.shadowColor = hot ? "#ff6819" : "#00eaff";
      ctx.shadowBlur = unit * 0.12;
    }
    ctx.stroke();
    if (hot) {
      ctx.strokeStyle = "#ffd379";
      ctx.lineWidth = 5;
      ctx.stroke();
    }
    if (src) {
      circle(29, "#431e25");
      if (flame.naturalWidth) ctx.drawImage(flame, -25, -29, 50, 56);
    } else if (relay) {
      circle(23, color);
      ctx.shadowBlur = 0;
      circle(18, "#11152b");
      circle(10, hot ? "#fff79d" : "#308ca7");
      if (!hot) circle(7, "#17263b");
    } else {
      circle(11, color);
      ctx.shadowBlur = 0;
      circle(5, hot ? "#fff7b2" : "#392b56");
    }
    ctx.restore();
  });
}
