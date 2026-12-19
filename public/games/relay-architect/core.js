export const G = 24,
  PAD = [8, 10, 12, 16, 18, 22, 26, 30, 32, 36, 38, 40],
  COST = [50, 70, 90],
  EDGE = 10
const sites = [7, 20, 45, 1, 34, 42, 5, 27, 21, 47]
export const x = (i) => i % 7,
  y = (i) => Math.floor(i / 7),
  near = (a, b) => a !== b && Math.hypot(x(a) - x(b), y(a) - y(b)) <= 2
export const key = (a, b) => [Math.min(a, b), Math.max(a, b)].join(':')
export function rng(seed) {
  let n = seed
  return () => (n = (Math.imul(n, 1664525) + 1013904223) >>> 0) / 4294967296
}
export function stage(n = 1, lives = 3, score = 0) {
  const clients = new Map(
    sites
      .slice(0, 3 + Math.floor((n - 1) * 0.8))
      .map((id, i) => [id, 2 + Math.floor((n - 1 + (i % 3)) / 3)]),
  )
  return {
    n,
    lives,
    score,
    clients,
    money: 400 + (n - 1) * 150,
    nodes: new Map(),
    edges: new Set(),
    phase: 'build',
    paused: false,
    tick: 0,
    fault: null,
    sent: 0,
    total: 0,
    sync: 100,
  }
}
export const node = (s, i) => i === G || s.nodes.has(i) || s.clients.has(i)
export function edit(s, action, i, j) {
  if (s.phase !== 'build' || s.paused) return false
  const l = s.nodes.get(i),
    e = key(i, j)
  if (
    action === 'place' &&
    PAD.includes(i) &&
    !node(s, i) &&
    s.money >= COST[0]
  ) {
    s.nodes.set(i, 1)
    s.money -= COST[0]
  } else if (action === 'upgrade' && l && l < 3 && s.money >= COST[l]) {
    s.money -= COST[l]
    s.nodes.set(i, l + 1)
  } else if (
    action === 'link' &&
    node(s, i) &&
    node(s, j) &&
    near(i, j) &&
    (s.nodes.has(i) || s.nodes.has(j))
  ) {
    if (s.edges.delete(e)) s.money += EDGE / 2
    else if (s.money >= EDGE) {
      s.edges.add(e)
      s.money -= EDGE
    } else return false
  } else if (action === 'sell' && l) {
    for (const k of s.edges) {
      const pair = k.split(':').map(Number)
      if (pair.includes(i)) edit(s, 'link', ...pair)
    }
    s.nodes.delete(i)
    s.money += COST.slice(0, l).reduce((a, b) => a + b, 0) / 2
  } else return false
  return true
}
// Reverse BFS: clients are leaves, never transit nodes. Sorted IDs resolve ties.
export function route(s, offline = null) {
  const parent = new Map([[G, null]]),
    queue = [G],
    paths = new Map(),
    loads = new Map(),
    served = new Set()
  for (const a of queue)
    for (let b = 0; b < 49; b++)
      if (b !== offline && !parent.has(b) && s.edges.has(key(a, b))) {
        parent.set(b, a)
        if (s.nodes.has(b)) queue.push(b)
      }
  let sent = 0,
    total = 0
  for (const [i, d] of s.clients) {
    total += d
    if (!parent.has(i)) continue
    const path = []
    let amount = d
    for (let a = parent.get(i); a !== G; a = parent.get(a)) {
      path.push(a)
      amount = Math.min(amount, 4 * s.nodes.get(a) - (loads.get(a) || 0))
    }
    for (const a of path) loads.set(a, (loads.get(a) || 0) + amount)
    paths.set(i, path)
    sent += amount
    if (amount === d) served.add(i)
  }
  return { paths, served, loads, sent, total }
}
export function start(s) {
  if (s.phase !== 'build' || s.paused) return
  const ids = [...s.nodes.keys()].sort((a, b) => a - b)
  Object.assign(s, {
    phase: 'stress',
    tick: 0,
    sent: 0,
    total: 0,
    sync: 100,
    fault:
      s.n >= 3
        ? (ids[Math.floor(rng(s.n * 9517)() * ids.length)] ?? null)
        : null,
  })
}
export const outage = (s) =>
  s.phase === 'stress' && s.tick >= 16 && s.tick < 28 ? s.fault : null
export function points(n, sync) {
  return sync < 80
    ? 0
    : 200 +
        n * 20 +
        Math.floor((sync - 80) * 10 + 1e-8) +
        (n >= 3 && sync === 100 ? 100 : 0)
}
export function step(s) {
  if (s.paused || s.phase !== 'stress') return
  const r = route(s, outage(s))
  s.sent += r.sent
  s.total += r.total
  s.sync = (100 * s.sent) / s.total
  s.tick++
  if (s.tick === 40) {
    s.bonus = points(s.n, s.sync)
    s.score += s.bonus
    s.phase = s.bonus
      ? s.n === 10
        ? 'won'
        : 'clear'
      : --s.lives
        ? 'failed'
        : 'lost'
  }
}
export function draw(canvas, s, selected, cursor, drag, time) {
  const size = Math.round(
    canvas.clientWidth * (globalThis.devicePixelRatio || 1),
  )
  if (!size) return
  if (canvas.width !== size) canvas.width = canvas.height = size
  const c = canvas.getContext('2d'),
    p = (i) => x(i) * 100 + 50,
    q = (i) => y(i) * 100 + 50
  c.setTransform(size / 700, 0, 0, size / 700, 0, 0)
  c.clearRect(0, 0, 700, 700)
  const line = (pts, color, w = 2, fill = false) => {
    c.beginPath()
    for (const [a, b] of pts) c.lineTo(a, b)
    if (fill) {
      c.closePath()
      c.fillStyle = color
      c.fill()
    } else {
      c.strokeStyle = color
      c.lineWidth = w
      c.stroke()
    }
  }
  const box = (a, b, w, h, col, r = 0) => {
    c.beginPath()
    c.roundRect(a, b, w, h, r)
    c.fillStyle = col
    c.fill()
  }
  const label = (t, a, b, col, size = 15) => {
    c.fillStyle = col
    c.font = `bold ${size}px monospace`
    c.textAlign = 'center'
    c.fillText(t, a, b)
  }
  const hex = (r) =>
    Array.from({ length: 7 }, (_, i) => [
      Math.sin((i * Math.PI) / 3) * r,
      Math.cos((i * Math.PI) / 3) * r,
    ])
  const glow = (col, r = 16) => {
    c.shadowColor = col
    c.shadowBlur = (r * size) / 700
  }
  const off = outage(s),
    r = route(s, off),
    cyan = '#45f7ff',
    purple = '#ae8bff',
    gold = '#ffd43b',
    mint = '#42f5a1',
    red = '#ff3864'
  const random = rng(78)
  for (let i = 0; i < 330; i++)
    box(random() * 700, random() * 700, 1.6, 1.6, '#a097ff33')
  for (let i = 0; i <= 700; i += 100) {
    line(
      [
        [i, 0],
        [i, 700],
      ],
      '#393964',
      1.3,
    )
    line(
      [
        [0, i],
        [700, i],
      ],
      '#393964',
      1.3,
    )
    for (let j = 0; j <= 700; j += 100) box(i - 2, j - 2, 4, 4, '#7374b0', 1)
  }
  const flow = new Map()
  for (const [client, path] of r.paths) {
    let from = client
    for (const to of [...path, G]) {
      flow.set(key(from, to), from)
      from = to
    }
  }
  for (const e of s.edges) {
    const [a, b] = e.split(':').map(Number),
      col = [a, b].includes(off) ? red : flow.has(e) ? '#809bff' : '#8376bb'
    glow(col, 9)
    line(
      [
        [p(a), q(a)],
        [p(b), q(b)],
      ],
      col,
      5,
    )
    glow(col, 0)
    if (s.phase === 'stress' && flow.has(e)) {
      const u = (time / 780) % 1,
        t = flow.get(e) === a ? u : 1 - u
      box(
        p(a) + (p(b) - p(a)) * t - 4,
        q(a) + (q(b) - q(a)) * t - 4,
        8,
        8,
        'white',
        4,
      )
    }
  }
  const source = drag?.id ?? selected
  if (drag) {
    c.setLineDash([7, 6])
    line([[p(drag.id), q(drag.id)], drag.xy], cyan, 3)
    c.setLineDash([])
  }
  for (let i = 0; i < 49; i++) {
    c.save()
    c.translate(p(i), q(i))
    if (
      source != null &&
      node(s, i) &&
      near(i, source) &&
      (s.nodes.has(i) || s.nodes.has(source))
    ) {
      const linked = s.edges.has(key(i, source))
      box(-44, -44, 88, 88, linked ? '#ff386412' : '#42f5a110', 10)
      c.strokeStyle = linked ? '#ff709abb' : '#42f5a18a'
      c.lineWidth = 1.8
      c.stroke()
    }
    if (i === cursor || i === selected) {
      box(-48, -48, 96, 96, '#7973ff30', 9)
      c.strokeStyle = i === selected ? cyan : purple
      c.lineWidth = 2
      c.stroke()
    }
    if (i === G) {
      glow('#ff9c00', 29)
      line(
        [
          [-33, 2],
          [0, -17],
          [33, 2],
          [33, 17],
          [0, 36],
          [-33, 17],
        ],
        '#ff9d1740',
        0,
        true,
      )
      for (const a of [12, 5])
        line(
          [
            [-32, a],
            [0, a + 18],
            [32, a],
          ],
          gold,
          3,
        )
      glow('#ffac00', 13)
      line(
        [
          [-24, -15],
          [0, -29],
          [24, -15],
          [24, 12],
          [0, 26],
          [-24, 12],
        ],
        '#ffab13',
        0,
        true,
      )
      glow(gold, 0)
      line(
        [
          [0, 0],
          [24, -15],
          [24, 12],
          [0, 26],
        ],
        '#e77a0a',
        0,
        true,
      )
      line(
        [
          [-24, -15],
          [0, -29],
          [24, -15],
          [0, 0],
        ],
        '#ffed79',
        0,
        true,
      )
      line(
        [
          [-24, -15],
          [0, 0],
          [24, -15],
          [0, -29],
          [-24, -15],
          [-24, 12],
          [0, 26],
          [24, 12],
          [24, -15],
        ],
        '#fff6a7',
        2,
      )
      line(
        [
          [0, 0],
          [0, 26],
        ],
        '#fff195',
        2,
      )
      for (const [a, b] of [
        [-28, -27],
        [13, -37],
        [29, -22],
      ])
        box(a, b, 3, 5, gold)
    } else if (s.clients.has(i)) {
      const col = r.served.has(i) ? mint : cyan
      glow(col, 20)
      box(-24, -21, 48, 35, col, 6)
      box(-12, 20, 24, 4, col, 2)
      glow(col, 0)
      box(-20, -17, 40, 27, '#07334c', 3)
      box(-3, 13, 6, 8, col)
      box(-9, -8, 5, 10, col, 2)
      box(4, -8, 5, 10, col, 2)
      box(12, 6, 24, 23, col, 7)
      label(s.clients.get(i), 24, 23, '#061427', 17)
    } else if (PAD.includes(i)) {
      const l = s.nodes.get(i),
        col = i === off ? red : purple
      if (l) {
        glow(col)
        line(hex(32), col, 0, true)
        glow(col, 0)
        line(hex(27), '#402986', 0, true)
        label(i === off ? '×' : 'L' + l, 0, 5, 'white', 20)
        label(`${r.loads.get(i) || 0}/${l * 4}`, 0, 43, col)
      } else {
        line(hex(30), '#7862e622', 0, true)
        c.setLineDash([7, 4])
        line(hex(30), '#9980ed', 2.3)
        c.setLineDash([])
        line(
          [
            [-10, 0],
            [10, 0],
          ],
          '#b29aff',
          3,
        )
        line(
          [
            [0, -10],
            [0, 10],
          ],
          '#b29aff',
          3,
        )
      }
    }
    c.restore()
  }
}
