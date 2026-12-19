import {
  G,
  PAD,
  COST,
  EDGE,
  stage,
  edit,
  start,
  step,
  draw,
  route,
  outage,
  node,
  near,
} from './core.js'
const icons = {
  sound: 'M3 9h4l5-4v14l-5-4H3z M16 8q4 4 0 8 M19 5q7 7 0 14',
  mute: 'M3 9h4l5-4v14l-5-4H3z M16 10l5 5m0-5-5 5',
  pause: 'M7 5h3v14H7z M15 5h3v14h-3z',
  help: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0 M9 9a3 3 0 1 1 4 2.8q-1 .5-1 2M12 17v.1',
  reset: 'M4 10a8 8 0 1 1 1 7M4 4v6h6',
  pulse: 'M2 12h5l3-8 4 16 3-8h5',
  client: 'M3 5h18v13H3z M9 21h6M12 18v3M9 10v2m6-2v2',
  pad: 'M12 2l9 5v10l-9 5-9-5V7zM8 12h8m-4-4v8',
  cube: 'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10',
  link: 'M10 13a5 5 0 0 0 7 .2l4-4a5 5 0 0 0-7-7l-2 2 M14 11a5 5 0 0 0-7-.2l-4 4a5 5 0 0 0 7 7l2-2',
  tools:
    'M14 6a5 5 0 0 0-5 6l-6 6 3 3 6-6a5 5 0 0 0 6-6l-3 3-3-3 3-3z M4 3l4 4m8 9 5 5',
  play: 'M6 4l14 8-14 8z',
  sync: 'M20 10A8 8 0 0 0 6 6L3 9m0-6v6h6m-5 5a8 8 0 0 0 14 4l3-3m0 6v-6h-6',
  bolt: 'M14 2L4 14h7l-1 8 10-13h-7z',
  heart: 'M2 6h2V4h6v2h4V4h6v2h2v8h-2v2h-2v2h-2v2h-2v2h-4v-2H8v-2H6v-2H4v-2H2z',
  close: 'M6 6l12 12m0-12L6 18',
  menu: 'M3 5h18M3 12h18M3 19h18',
  up: 'M5 15l7-7 7 7',
}
const icon = (id) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" class="${id}"><path d="${icons[id]}"/></svg>`
const btn = (id, title, content = icon(id)) =>
  `<button id="${id}" aria-label="${title}" title="${title}">${content}</button>`
const pad = (n) => String(n).padStart(2, '0')
export function mount(root, host = {}) {
  const $ = (id) => root.querySelector('#' + id),
    abort = new AbortController(),
    on = (el, t, fn) => el.addEventListener(t, fn, { signal: abort.signal })
  root.className = host.embedded ? 'embedded' : 'arcade'
  root.innerHTML = `<div class="shell"><header>${host.embedded ? '' : `<div class="brand"><svg viewBox="0 0 32 34" class="flame"><path fill="#fe522b" d="M5 30V27H2V16H5V11H8V17H11V10H14V1H17V4H21V8H24V14H27V10H29V17H31V26H28V30H24V33H9V30Z"/><path fill="#ff902b" d="M6 26V20H10V23H13V17H16V11H19V15H22V21H26V28H23V31H10V28Z"/><path fill="#ffec77" d="M12 32V26H15V23H17V19H19V25H22V30H20V33Z"/></svg>Firewisp <small>ARCADE</small></div>`}<nav>${btn('sound', 'Toggle sound')}${btn('pause', 'Pause')}${btn('help', 'How to play', icon('help') + '<span>How to play</span>')}</nav></header>
 <main><div class="hud"><div class="title"><h1>Relay <em>Architect</em></h1><b id="phase"></b></div><div class="stats"><div>Stage<strong id="stage"></strong></div><div>Signal<strong id="signal"></strong></div><div>Score<strong id="score"></strong></div></div></div>
 <div id="mini"></div><div class="layout"><section class="board"><div class="gridwrap"><canvas id="grid" aria-label="7 by 7 network grid" tabindex="0"></canvas></div><div class="legend"><span>${icon('pad')}Build pad</span><span>${icon('client')}Client</span><span>${icon('cube')}Gateway</span></div></section>
 <aside><section class="status"><h2>${icon('pulse')}Network Status</h2><div class="rows"><div>${icon('bolt')}Budget<strong id="money"></strong></div><div>${icon('client')}Clients served<strong id="served"></strong></div><div>${icon('sync')}Sync<strong id="sync"></strong></div></div><progress max="100" value="100" id="meter"></progress><div class="target">Target: 80% or higher</div></section>
 <section class="tools"><h2>${icon('tools')}<span id="toolTitle">Build Tools</span>${btn('reset', 'Restart stage')}</h2><div id="actions"></div><div id="tip" role="status"></div></section>
 <button id="run"></button><div class="touch"><div>${['left', 'up', 'down', 'right'].map((i) => btn(i, i, icon('up'))).join('')}</div>${btn('ok', 'Confirm', 'OK')}</div></aside></div>
 <div class="extras">${btn('best', 'Personal best and share', 'Personal best & share')}${btn('keyboard', 'Keyboard controls', 'Keyboard controls')}</div></main><dialog id="modal"></dialog></div>`
  const canvas = $('grid'),
    modal = $('modal')
  let s = stage(),
    mode = 'place',
    sel = null,
    cur = null,
    drag = null,
    screen = '',
    frame,
    last = 0,
    audio,
    gesture = false,
    prefs = { sound: true, level: 1, score: 0 }
  const save = () => {
    try {
      Promise.resolve(host.save?.(JSON.stringify(prefs))).catch(() => {})
    } catch {}
  }
  const soundUI = () => {
    $('sound').innerHTML = icon(prefs.sound ? 'sound' : 'mute')
    $('sound').setAttribute('aria-pressed', String(prefs.sound))
  }
  soundUI()
  Promise.resolve()
    .then(() => host.load?.())
    .then((v) => {
      if (v) {
        const data = JSON.parse(v)
        prefs = {
          sound: data.sound !== false,
          level: Number(data.level) || 1,
          score: Number(data.score) || 0,
        }
        soundUI()
      }
    })
    .catch(() => {})
  function beep(hz = 540) {
    if (!gesture || !prefs.sound) return
    try {
      audio ??= new AudioContext()
      if (audio.state === 'suspended') audio.resume().catch(() => {})
      const o = audio.createOscillator(),
        g = audio.createGain()
      o.frequency.value = hz
      o.type = 'triangle'
      g.gain.setValueAtTime(0.14, audio.currentTime)
      g.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.14)
      o.connect(g).connect(audio.destination)
      o.start()
      o.stop(audio.currentTime + 0.15)
    } catch {}
  }
  function paint(t = 0) {
    draw(canvas, s, sel, cur, drag, t)
  }
  function refresh(tip = '') {
    const stress = s.phase === 'stress',
      r = route(s, outage(s)),
      l = s.nodes.get(sel)
    $('phase').textContent = stress ? 'Stress phase' : 'Build phase'
    $('phase').classList.toggle('busy', stress)
    $('stage').innerHTML = pad(s.n) + '<small>/ 10</small>'
    $('signal').innerHTML =
      icon('heart').repeat(s.lives) +
      `<span class="dead">${icon('heart').repeat(3 - s.lives)}</span>`
    $('score').textContent = String(s.score).padStart(6, '0')
    $('mini').textContent =
      `${s.money} sats  ·  ${r.served.size}/${s.clients.size} served  ·  ${Math.floor(s.sync)}% Sync`
    $('money').innerHTML = s.money + ' <small>sats</small>'
    $('served').innerHTML = r.served.size + `<small>/ ${s.clients.size}</small>`
    $('sync').textContent = Math.floor(s.sync) + '%'
    $('meter').value = s.sync
    $('meter').classList.toggle('low', s.sync < 80)
    $('toolTitle').textContent = stress
      ? 'Live Traffic'
      : l
        ? 'Relay · Level ' + l
        : 'Build Tools'
    $('reset').disabled = stress
    const action = (id, ic, name, value) =>
      `<button id="${id}" class="${!l && mode === id ? 'active' : ''}">${icon(ic)}${name}<small>${value}</small></button>`
    $('actions').innerHTML = stress
      ? `<p>${r.sent} / ${r.total} events/s delivered</p><progress max="40" value="${s.tick}"></progress>`
      : l
        ? action(
            'upgrade',
            'up',
            'Upgrade',
            l === 3 ? 'Max level' : COST[l] + ' sats',
          ) + action('sell', 'reset', 'Sell relay', '50% refund')
        : action('place', 'pad', 'Place relay', COST[0] + ' sats') +
          action('link', 'link', 'Link nodes', EDGE + ' sats')
    if (l && $('upgrade')) $('upgrade').disabled = l === 3
    $('tip').textContent =
      tip ||
      (stress
        ? outage(s) != null
          ? 'Relay offline! Rerouting traffic.'
          : 'Keep Sync at 80% or higher.'
        : l
          ? `${r.loads.get(sel) || 0} / ${l * 4} events/s · Tap another node to link or unlink.`
          : sel != null
            ? 'Choose a relay within 2 tiles.'
            : mode === 'place'
              ? 'Tap a build pad to place a relay.'
              : 'Select two nodes within 2 tiles.')
    $('run').innerHTML = stress
      ? icon('pause') + ' Stress · ' + ((40 - s.tick) / 4).toFixed(1) + 's'
      : icon('play') + 'Run Stress Test'
    paint()
  }
  function act(type, i, j) {
    const ok = edit(s, type, i, j)
    beep(ok ? (type === 'link' ? 780 : 550) : 145)
    if (ok && type !== 'upgrade') sel = null
    refresh(
      ok
        ? ''
        : type === 'link' && !near(i, j)
          ? 'Too far. Link within 2 tiles.'
          : type === 'link' && !s.nodes.has(i) && !s.nodes.has(j)
            ? 'A link needs a relay.'
            : 'Check your budget or selection.',
    )
  }
  function choose(i) {
    if (screen || s.phase !== 'build') return
    if (node(s, i)) {
      if (sel != null && i !== sel) return act('link', sel, i)
      sel = i === sel ? null : i
      beep(430)
      refresh()
    } else if (PAD.includes(i) && mode === 'place') act('place', i)
    else {
      sel = null
      refresh(
        mode === 'link'
          ? 'Select a relay, client or gateway.'
          : 'Choose a marked build pad.',
      )
    }
  }
  function close() {
    if (modal.open) modal.close()
    screen = ''
    s.paused = false
    last = performance.now()
    refresh()
  }
  function reset(next) {
    s = next
    sel = cur = drag = null
    mode = 'place'
    close()
  }
  const scoreNote = () =>
    `Firewisp — Relay Architect | Stage ${s.n}/10 | ${s.score} virtual sats | ${Math.floor(s.sync)}% Sync #Firewisp`
  function show(type) {
    screen = type
    s.paused = true
    drag = down = null
    let title = '',
      body = '',
      primary = 'resume',
      text = 'Resume'
    const end = ['clear', 'failed', 'lost', 'won'].includes(type)
    if (type === 'help') {
      title = 'How to play'
      body = `<p>Lay the relays. Link the mesh. Survive the stress.</p><p>Place relays on purple pads. Drag or tap pairs of nodes up to 2 tiles apart to link them. Connect every cyan client to the gold gateway through relays. Green outlines show link targets. Repeat a link (pink outline) to remove it. Tap the same node again to deselect.</p><p>Client numbers show events/s. Relays carry 4, 8 or 12 events/s. Select one to upgrade or sell. Sales refund half of node and removed link costs.</p><p>Traffic takes the shortest path. Deliver at least 80% over 10 seconds or lose a Signal. From stage 3, a relay fails for 3 seconds. Build backup paths for a flawless bonus.</p><p>Clear all 10 stages. Virtual sats only — no real currency.</p>`
      text = 'Got it'
    } else if (type === 'keyboard') {
      title = 'Keyboard controls'
      body =
        '<p>Arrows — move cursor<br>Space — place or select / link<br>U — upgrade relay<br>S — sell relay<br>Enter — run stress test<br>P — pause or resume<br>R — restart build<br>Escape — deselect or close</p>'
    } else if (type === 'best') {
      title = 'Personal best'
      body = `<p>Stage ${prefs.level} / 10 · ${prefs.score} virtual sats</p>`
      text = 'Back'
    } else if (type === 'reset') {
      title = 'Restart stage?'
      body =
        '<p>Reset the current layout and restore your starting budget. Your score and Signal stay the same.</p>'
      primary = 'restart'
      text = 'Restart stage'
    } else if (end) {
      title = {
        clear: 'Stage cleared',
        failed: 'Stress test failed',
        lost: 'Signal lost',
        won: 'Network complete',
      }[type]
      body = `<p>Stage ${pad(s.n)} · ${s.sync.toFixed(1)}% Sync</p><p>${s.bonus ? `+${s.bonus} virtual sats · Score ${s.score}` : `${s.lives} Signal left. Connect more clients or upgrade overloaded relays.`}</p>`
      primary = 'next'
      text =
        type === 'clear'
          ? 'Next stage'
          : type === 'failed'
            ? 'Back to build'
            : 'New run'
    } else {
      title = 'Paused'
      body = `<p>Stage ${pad(s.n)} · ${s.phase === 'build' ? 'Build phase' : 'Stress phase'}</p>`
    }
    if (end || type === 'best')
      body += `<textarea readonly aria-label="Nostr score note">${scoreNote()}</textarea><div>${btn('copy', 'Copy score note', 'Copy note')}${host.publish ? btn('share', 'Share via host', 'Share') : ''}${host.identity ? btn('identity', 'Show public key', 'Public key') : ''}</div><p id="reply"></p>`
    modal.innerHTML = `<h2>${title}${end ? '' : btn('dismiss', 'Close', icon('close'))}</h2>${body}<button id="${primary}" class="primary">${text}</button>`
    if (!modal.open) modal.showModal()
    $(primary).focus()
  }
  function run() {
    if (screen) return
    if (s.phase === 'stress') return show('pause')
    start(s)
    sel = cur = drag = down = null
    last = performance.now()
    beep(850)
    refresh()
  }
  function move(dir) {
    const i = cur ?? sel ?? 24
    cur =
      i +
      {
        left: i % 7 ? -1 : 0,
        right: i % 7 < 6 ? 1 : 0,
        up: i > 6 ? -7 : 0,
        down: i < 42 ? 7 : 0,
      }[dir]
    paint()
  }
  function command(id) {
    if (['up', 'down', 'left', 'right'].includes(id)) return move(id)
    switch (id) {
      case 'ok':
        choose(cur ?? 24)
        break
      case 'place':
      case 'link':
        mode = id
        sel = null
        refresh()
        break
      case 'upgrade':
      case 'sell':
        act(id, sel ?? cur)
        break
      case 'run':
        run()
        break
      case 'sound':
        prefs.sound = !prefs.sound
        save()
        soundUI()
        beep()
        break
      case 'pause':
      case 'reset':
      case 'best':
      case 'keyboard':
      case 'help':
        show(id)
        break
      case 'restart':
        reset(stage(s.n, s.lives, s.score))
        break
      case 'dismiss':
      case 'resume':
        close()
        break
      case 'next':
        if (s.phase === 'failed') {
          s.phase = 'build'
          s.tick = 0
          s.sync = 100
          close()
        } else
          reset(
            s.phase === 'clear' ? stage(s.n + 1, s.lives, s.score) : stage(),
          )
        break
      case 'copy':
      case 'share':
      case 'identity':
        share(id)
        break
    }
  }
  async function share(id) {
    const reply = $('reply')
    try {
      if (id === 'identity') {
        const pub = await host.identity()
        reply.textContent = /^[0-9a-f]{64}$/i.test(pub)
          ? pub
          : 'No public key available.'
      } else if (id === 'copy') {
        modal.querySelector('textarea').select()
        await navigator.clipboard.writeText(scoreNote())
        reply.textContent = 'Copied!'
      } else {
        reply.textContent = 'Waiting for host…'
        const res = await host.publish(scoreNote())
        reply.textContent = res?.ok ? 'Shared.' : 'Not published.'
      }
    } catch {
      reply.textContent =
        id === 'copy'
          ? 'Select the text and copy manually.'
          : 'Host unavailable.'
    }
  }
  on(root, 'click', (e) => {
    const b = e.target.closest('button')
    if (b) {
      if (e.detail) b.blur()
      gesture = true
      command(b.id)
    }
  })
  function cancel() {
    drag = null
    paint()
  }
  on(modal, 'cancel', (e) => {
    e.preventDefault()
    if (s.phase === 'stress' || s.phase === 'build') close()
  })
  const pos = (e) => {
    const b = canvas.getBoundingClientRect(),
      xy = [
        ((e.clientX - b.left) * 700) / b.width,
        ((e.clientY - b.top) * 700) / b.height,
      ]
    return {
      xy,
      id: xy.every((a) => a >= 0 && a < 700)
        ? Math.floor(xy[0] / 100) + 7 * Math.floor(xy[1] / 100)
        : null,
    }
  }
  let down = null
  on(canvas, 'pointerdown', (e) => {
    if (screen || s.phase !== 'build' || !e.isPrimary) return
    gesture = true
    canvas.focus()
    canvas.setPointerCapture(e.pointerId)
    down = pos(e).id
    cur = null
  })
  on(canvas, 'pointermove', (e) => {
    if (screen || s.phase !== 'build' || !e.isPrimary) return
    const { xy, id } = pos(e)
    if (down != null && node(s, down) && id !== down) drag = { id: down, xy }
    else {
      drag = null
      cur = id
    }
    canvas.classList.toggle('hot', node(s, id) || PAD.includes(id))
    paint()
  })
  on(canvas, 'pointerup', (e) => {
    if (!e.isPrimary || down == null) return
    const a = down,
      b = pos(e).id
    down = drag = null
    cur = e.pointerType === 'mouse' ? b : null
    if (b === a) choose(a)
    else if (node(s, a) && node(s, b)) act('link', a, b)
    else paint()
  })
  on(canvas, 'pointerleave', () => {
    cur = null
    paint()
  })
  const clear = () => {
    down = cur = sel = null
    cancel()
    if (!screen) refresh()
  }
  on(canvas, 'pointercancel', clear)
  on(window, 'blur', () => {
    clear()
    if (!screen && s.phase === 'stress') show('pause')
  })
  on(window, 'keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return
    gesture = true
    const k = e.key.toLowerCase()
    if (screen) {
      if (k === 'p' && screen === 'pause') close()
      return
    }
    if (
      (k === 'enter' || k === ' ') &&
      e.target.tagName === 'BUTTON' &&
      e.target.matches(':focus-visible')
    )
      return
    if (
      ![
        'arrowleft',
        'arrowright',
        'arrowup',
        'arrowdown',
        ' ',
        'enter',
        'u',
        's',
        'p',
        'r',
        'escape',
      ].includes(k)
    )
      return
    e.preventDefault()
    if (e.repeat && !k.startsWith('arrow')) return
    if (k === 'p') return show('pause')
    if (s.phase !== 'build') return
    canvas.focus({ preventScroll: true })
    if (k.startsWith('arrow')) move(k.slice(5))
    else if (k === ' ') choose(cur ?? 24)
    else if (k === 'escape') clear()
    else if (k === 'enter') run()
    else if (k === 'r') show('reset')
    else if (s.nodes.has(cur) && sel == null)
      act(k === 's' ? 'sell' : 'upgrade', cur)
    else if (s.nodes.has(sel)) command(k === 's' ? 'sell' : 'upgrade')
  })
  const ro = new ResizeObserver(() => paint())
  ro.observe(canvas)
  refresh()
  function loop(t) {
    if (!s.paused && s.phase === 'stress') {
      while (t - last >= 250 && s.phase === 'stress') {
        step(s)
        last += 250
        refresh()
      }
      if (s.phase !== 'stress') {
        prefs.score = Math.max(s.score, prefs.score)
        prefs.level = Math.max(
          prefs.level,
          Math.min(10, s.n + (s.phase === 'clear' ? 1 : 0)),
        )
        save()
        beep(s.bonus ? 990 : 120)
        show(s.phase)
      } else paint(t)
    }
    frame = requestAnimationFrame(loop)
  }
  frame = requestAnimationFrame(loop)
  return () => {
    abort.abort()
    cancelAnimationFrame(frame)
    ro.disconnect()
    audio?.close()
    root.innerHTML = ''
  }
}

const key = 'firewisp-relay-architect-v1'
export function browserHost(embedded = false) {
  return {
    embedded,
    load() {
      try {
        return localStorage.getItem(key)
      } catch {
        return null
      }
    },
    save(value) {
      try {
        localStorage.setItem(key, value)
      } catch {}
    },
    identity:
      typeof window.nostr?.getPublicKey === 'function'
        ? () => window.nostr.getPublicKey()
        : undefined,
  }
}

mount(document.getElementById('root'),browserHost(false))
