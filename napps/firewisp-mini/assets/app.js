/* Fire Wisp Mini — Picard web napp & standalone companion runtime.
   Speaks Picard's native bridge (window.napp / window.nostr / window.nostrdb)
   when hosted inside Picard, and falls back to direct public wss:// relays
   (+ NIP-07 window.nostr if present) when opened in a browser or extension. */
(function () {
  'use strict'

  var NAPP = window.napp || null
  var NOSTR = window.nostr || null

  var RELAY_FIREWISP = 'wss://relay.firewisp.de'
  var FALLBACK_RELAYS = [RELAY_FIREWISP, 'wss://nos.lol', 'wss://relay.nostr.bg']
  var FULL_WEB_BASE = 'https://firewisp.de'
  var FULL_LIVE_BASE = 'https://live.firewisp.de'
  var NSEC_RE = /\bnsec1[023456789acdefghjklmnpqrstuvwxyz]{20,}\b/i
  var HEX64_RE = /^[0-9a-f]{64}$/i
  var IMAGE_URL_RE = /https:\/\/[^\s<>"]+\.(?:png|jpe?g|gif|webp)(?:\?[^\s<>"]*)?/gi

  // ── state ────────────────────────────────────────────────
  var state = {
    tab: 'feed',
    feedSource: 'firewisp',
    theme: loadTheme(),
    myPubkey: null,
    follows: [],
    readRelays: FALLBACK_RELAYS.slice(),
    writeRelays: [RELAY_FIREWISP],
    notes: new Map(),      // id -> event
    alerts: new Map(),     // id -> event
    dms: new Map(),        // id -> { id, pubkey, created_at, preview }
    streams: new Map(),    // aTag -> parsed stream
    profiles: new Map(),   // pubkey -> { name, picture, nip05 }
    likedIds: new Set(),
    activeThread: null,    // event
    threadReplies: new Map(),
    liveSockets: new Map(),
    activeClosers: [],
    profilePending: new Set(),
    profileTimer: null,
    connectedRelays: new Map(), // url -> open socket count
    syncTimer: null,
  }

  function $(id) { return document.getElementById(id) }

  function el(tag, cls, text) {
    var node = document.createElement(tag)
    if (cls) node.className = cls
    if (text != null) node.textContent = text
    return node
  }

  function loadTheme() {
    try {
      var saved = window.localStorage.getItem('fw_mini_theme')
      if (saved === 'stone' || saved === 'obsidian') return saved
    } catch (_e) { /* ignore */ }
    return 'obsidian'
  }

  function applyTheme(next) {
    state.theme = next
    document.documentElement.setAttribute('data-theme', next)
    try { window.localStorage.setItem('fw_mini_theme', next) } catch (_e) { /* ignore */ }
  }

  // ── strict URL & host sanitization ───────────────────────
  function isPrivateHost(host) {
    var h = String(host || '').toLowerCase()
    if (!h || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') ||
        h.endsWith('.internal') || h.endsWith('.lan') || h.endsWith('.home')) return true
    if (h === '0.0.0.0' || h === '::1' || h === '[::1]') return true
    if (/^\[?[0-9a-f:]+\]?$/i.test(h) &&
        (h.indexOf('fe80') === 0 || h.indexOf('fc') === 0 || h.indexOf('fd') === 0)) return true
    var m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(h)
    if (m) {
      var a = +m[1], b = +m[2]
      if (a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) ||
          (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || a >= 224) return true
    }
    return false
  }

  function sanitizeHttpsUrl(raw) {
    if (typeof raw !== 'string') return null
    try {
      var u = new URL(raw.trim())
      if (u.protocol !== 'https:') return null
      if (u.username || u.password) return null
      if (isPrivateHost(u.hostname)) return null
      return u.href
    } catch (_e) { return null }
  }

  function sanitizeRelayUrl(raw) {
    if (typeof raw !== 'string') return null
    var s = raw.trim()
    if (!/^wss:\/\//i.test(s)) return null
    try {
      var u = new URL(s)
      if (u.username || u.password || u.search || u.hash) return null
      if (isPrivateHost(u.hostname)) return null
      if (u.hostname.toLowerCase() === 'purplepag.es') return null
      return 'wss://' + u.host + u.pathname.replace(/\/+$/, '')
    } catch (_e) { return null }
  }

  function shortHex(hex, len) {
    return String(hex || '').slice(0, len || 8) + '\u2026'
  }

  function relTime(sec) {
    var d = Math.max(0, Math.floor(Date.now() / 1000) - Number(sec || 0))
    if (d < 45) return 'now'
    if (d < 3600) return Math.floor(d / 60) + 'm'
    if (d < 86400) return Math.floor(d / 3600) + 'h'
    return Math.floor(d / 86400) + 'd'
  }

  function tagVal(ev, name) {
    if (!ev || !Array.isArray(ev.tags)) return null
    for (var i = 0; i < ev.tags.length; i++) {
      if (ev.tags[i][0] === name && ev.tags[i][1]) return ev.tags[i][1]
    }
    return null
  }

  function pulseSync(ms) {
    var bar = $('sync-progress')
    if (!bar) return
    bar.classList.remove('hidden')
    if (state.syncTimer) clearTimeout(state.syncTimer)
    state.syncTimer = setTimeout(function () {
      bar.classList.add('hidden')
      state.syncTimer = null
    }, ms || 900)
  }

  function updateConnUI() {
    var dot = $('conn-dot')
    var lbl = $('conn-label')
    var pill = $('runtime-pill')
    if (pill) {
      pill.textContent = NAPP ? 'Picard bridge' : (NOSTR ? 'Browser + NIP-07' : 'Relay direct')
    }
    if (NAPP) {
      dot.className = 'conn-sq on'
      lbl.textContent = state.myPubkey
        ? 'Signed in · ' + shortHex(state.myPubkey, 8)
        : 'Picard relay pool'
      return
    }
    var count = 0
    state.connectedRelays.forEach(function (n) { if (n > 0) count++ })
    if (count > 0) {
      dot.className = 'conn-sq on'
      lbl.textContent = count + '/' + state.readRelays.length + ' relays live'
    } else {
      dot.className = 'conn-sq off'
      lbl.textContent = 'Connecting relays…'
    }
  }

  function openExternalUrl(url) {
    var safe = sanitizeHttpsUrl(url)
    if (!safe) return
    if (NAPP && typeof NAPP.link === 'function') {
      NAPP.link(safe)
      return
    }
    window.open(safe, '_blank', 'noopener,noreferrer')
  }

  // ── dual transport: Picard bridge OR direct WebSocket ────
  function subscribeRelays(relays, filter, callbacks) {
    var cleanRelays = []
    var seen = {}
    for (var i = 0; i < relays.length; i++) {
      var r = sanitizeRelayUrl(relays[i])
      if (r && !seen[r]) { seen[r] = 1; cleanRelays.push(r) }
    }
    if (!cleanRelays.length) cleanRelays = [RELAY_FIREWISP]

    if (NAPP && NAPP.utils && typeof NAPP.utils.subscribe === 'function') {
      var closer = NAPP.utils.subscribe(cleanRelays, filter, {
        label: (callbacks && callbacks.label) || 'fw-mini',
        maxEoseTimeout: 8000,
        eoseEventsCallback: function (evts) {
          if (callbacks && callbacks.onEvent) {
            for (var k = 0; k < evts.length; k++) callbacks.onEvent(evts[k])
          }
          if (callbacks && callbacks.onEose) callbacks.onEose()
        },
        liveEventCallback: function (ev) {
          if (callbacks && callbacks.onEvent) callbacks.onEvent(ev)
        },
      })
      return function () { try { closer() } catch (_e) {} }
    }

    // Direct WebSocket fallback for standalone browser preview / extension sidebar
    var subId = 'fwm-' + Math.random().toString(36).slice(2, 9)
    var closed = false
    var sockets = []
    var eoseDone = false

    cleanRelays.forEach(function (url) {
      var ws
      try { ws = new WebSocket(url) } catch (_e) { return }
      sockets.push(ws)

      var countedOpen = false
      function decRelay() {
        if (!countedOpen) return
        countedOpen = false
        var prev = state.connectedRelays.get(url) || 0
        if (prev <= 1) state.connectedRelays.delete(url)
        else state.connectedRelays.set(url, prev - 1)
        updateConnUI()
      }

      ws.onopen = function () {
        if (closed) { try { ws.close() } catch (_e) {} return }
        countedOpen = true
        state.connectedRelays.set(url, (state.connectedRelays.get(url) || 0) + 1)
        updateConnUI()
        try { ws.send(JSON.stringify(['REQ', subId, filter])) } catch (_e) {}
      }
      ws.onmessage = function (msg) {
        if (closed) return
        var data
        try { data = JSON.parse(msg.data) } catch (_e) { return }
        if (!Array.isArray(data)) return
        if (data[0] === 'EVENT' && data[1] === subId && data[2] && callbacks && callbacks.onEvent) {
          callbacks.onEvent(data[2])
        } else if (data[0] === 'EOSE' && data[1] === subId && !eoseDone) {
          eoseDone = true
          if (callbacks && callbacks.onEose) callbacks.onEose()
        }
      }
      ws.onclose = decRelay
      ws.onerror = decRelay
    })

    return function () {
      closed = true
      sockets.forEach(function (ws) {
        try {
          if (ws.readyState === 1) ws.send(JSON.stringify(['CLOSE', subId]))
          ws.close()
        } catch (_e) {}
      })
    }
  }

  async function publishSignedEvent(template) {
    if (!NOSTR || typeof NOSTR.signEvent !== 'function') {
      throw new Error('No signer connected (launch inside Picard or enable NIP-07).')
    }
    var signed = await NOSTR.signEvent(template)
    if (NAPP && NAPP.utils && typeof NAPP.utils.publish === 'function') {
      await NAPP.utils.publish(signed, state.writeRelays)
      return signed
    }
    // Direct WebSocket publish fallback
    var targets = state.writeRelays.length ? state.writeRelays : [RELAY_FIREWISP]
    await Promise.allSettled(targets.map(function (url) {
      return new Promise(function (resolve) {
        var ws = new WebSocket(url)
        var timer = setTimeout(function () { try { ws.close() } catch (_e) {} resolve() }, 4500)
        ws.onopen = function () {
          try { ws.send(JSON.stringify(['EVENT', signed])) } catch (_e) {}
        }
        ws.onmessage = function (m) {
          try {
            var d = JSON.parse(m.data)
            if (Array.isArray(d) && d[0] === 'OK' && d[1] === signed.id) {
              clearTimeout(timer)
              ws.close()
              resolve()
            }
          } catch (_e) {}
        }
        ws.onerror = function () { clearTimeout(timer); resolve() }
      })
    }))
    return signed
  }

  // ── profile resolution ───────────────────────────────────
  function queueProfiles(pubkeys) {
    var added = false
    for (var i = 0; i < pubkeys.length; i++) {
      var pk = String(pubkeys[i] || '').toLowerCase()
      if (!HEX64_RE.test(pk) || state.profiles.has(pk) || state.profilePending.has(pk)) continue
      state.profilePending.add(pk)
      added = true
    }
    if (!added || state.profileTimer) return
    state.profileTimer = setTimeout(function () {
      state.profileTimer = null
      var batch = Array.from(state.profilePending).slice(0, 60)
      batch.forEach(function (pk) { state.profilePending.delete(pk) })
      if (!batch.length) return
      var close = subscribeRelays(state.readRelays, { kinds: [0], authors: batch, limit: batch.length }, {
        label: 'fwm-prof',
        onEvent: function (ev) {
          if (ev.kind !== 0 || !HEX64_RE.test(ev.pubkey)) return
          var pk = ev.pubkey.toLowerCase()
          var prev = state.profiles.get(pk)
          if (prev && prev.createdAt && prev.createdAt > ev.created_at) return
          try {
            var meta = JSON.parse(ev.content || '{}')
            state.profiles.set(pk, {
              name: String(meta.display_name || meta.name || '').trim().slice(0, 48) || null,
              picture: sanitizeHttpsUrl(meta.picture),
              nip05: typeof meta.nip05 === 'string' ? meta.nip05.trim().slice(0, 64) : null,
              createdAt: ev.created_at,
            })
          } catch (_e) {}
        },
        onEose: function () {
          close()
          renderActiveTab()
        },
      })
      setTimeout(close, 5000)
    }, 220)
  }

  function displayName(pk) {
    var p = state.profiles.get(String(pk || '').toLowerCase())
    return (p && p.name) || shortHex(pk, 8)
  }

  function buildAvatar(pk) {
    var box = el('span', 'avatar')
    var p = state.profiles.get(String(pk || '').toLowerCase())
    if (p && p.picture) {
      var img = document.createElement('img')
      img.src = p.picture
      img.alt = ''
      img.loading = 'lazy'
      img.referrerPolicy = 'no-referrer'
      img.onerror = function () { box.textContent = String(pk || '??').slice(0, 2) }
      box.appendChild(img)
    } else {
      box.textContent = String(pk || '??').slice(0, 2)
    }
    return box
  }

  // ── note rendering ───────────────────────────────────────
  function extractImageUrls(text) {
    var matches = String(text || '').match(IMAGE_URL_RE) || []
    var out = []
    var seen = {}
    for (var i = 0; i < matches.length && out.length < 2; i++) {
      var safe = sanitizeHttpsUrl(matches[i])
      if (safe && !seen[safe]) { seen[safe] = 1; out.push(safe) }
    }
    return out
  }

  function buildNoteCard(ev, opts) {
    opts = opts || {}
    var pk = String(ev.pubkey || '').toLowerCase()
    var prof = state.profiles.get(pk)
    var card = el('article', 'note-card')
    card.appendChild(buildAvatar(pk))

    var main = el('div', 'note-main')
    var meta = el('div', 'note-meta')
    meta.appendChild(el('span', 'note-author', displayName(pk)))
    if (prof && prof.nip05) {
      meta.appendChild(el('span', 'note-nip05', prof.nip05))
    }
    meta.appendChild(el('span', 'note-time', relTime(ev.created_at)))
    main.appendChild(meta)

    var imgs = extractImageUrls(ev.content)
    var cleanText = String(ev.content || '').trim()
    if (cleanText.length > 680 && !opts.full) {
      cleanText = cleanText.slice(0, 680) + '…'
    }
    main.appendChild(el('div', 'note-body', cleanText))

    if (imgs.length) {
      var media = el('div', 'note-media')
      imgs.forEach(function (src) {
        var img = document.createElement('img')
        img.className = 'note-img'
        img.src = src
        img.alt = 'Note attachment'
        img.loading = 'lazy'
        img.referrerPolicy = 'no-referrer'
        media.appendChild(img)
      })
      main.appendChild(media)
    }

    var actions = el('div', 'note-actions')
    var replyBtn = el('button', 'note-act', '↩ Reply')
    replyBtn.type = 'button'
    replyBtn.addEventListener('click', function (e) {
      e.stopPropagation()
      openThread(ev)
    })
    actions.appendChild(replyBtn)

    var liked = state.likedIds.has(ev.id)
    var likeBtn = el('button', 'note-act' + (liked ? ' liked' : ''), liked ? '♥ Liked' : '♡ Like')
    likeBtn.type = 'button'
    likeBtn.addEventListener('click', function (e) {
      e.stopPropagation()
      sendReaction(ev, likeBtn)
    })
    actions.appendChild(likeBtn)

    var openBtn = el('button', 'note-act', '↗ Web')
    openBtn.type = 'button'
    openBtn.addEventListener('click', function (e) {
      e.stopPropagation()
      openExternalUrl(FULL_WEB_BASE + '/e/' + ev.id)
    })
    actions.appendChild(openBtn)

    main.appendChild(actions)
    card.appendChild(main)

    if (!opts.noOpen) {
      card.addEventListener('click', function () { openThread(ev) })
    }
    return card
  }

  async function sendReaction(ev, btn) {
    if (!NOSTR) {
      btn.textContent = 'Sign in required'
      return
    }
    try {
      btn.disabled = true
      await publishSignedEvent({
        kind: 7,
        created_at: Math.floor(Date.now() / 1000),
        tags: [['e', ev.id], ['p', ev.pubkey]],
        content: '+',
      })
      state.likedIds.add(ev.id)
      btn.classList.add('liked')
      btn.textContent = '♥ Liked'
    } catch (_err) {
      btn.textContent = '♡ Retry'
    } finally {
      btn.disabled = false
    }
  }

  // ── views & rendering ────────────────────────────────────
  function renderFeed() {
    var list = $('feed-list')
    var items = Array.from(state.notes.values())
      .filter(function (ev) {
        if (state.feedSource === 'follows' && state.follows.length) {
          return state.follows.indexOf(ev.pubkey.toLowerCase()) !== -1
        }
        return true
      })
      .sort(function (a, b) { return b.created_at - a.created_at })
      .slice(0, 50)

    $('feed-count').textContent = items.length + ' notes'
    list.textContent = ''
    if (!items.length) {
      var msg = state.feedSource === 'follows' && !state.myPubkey
        ? 'Launch inside Picard (or connect NIP-07) to load your Follows feed.'
        : 'Fetching fresh notes from relay.firewisp.de…'
      list.appendChild(el('div', 'empty-state', msg))
      return
    }
    items.forEach(function (ev) { list.appendChild(buildNoteCard(ev)) })
  }

  function renderAlerts() {
    var list = $('alerts-list')
    list.textContent = ''
    $('alerts-identity').textContent = state.myPubkey ? shortHex(state.myPubkey, 8) : 'Sign in needed'

    if (!state.myPubkey) {
      var box = el('div', 'empty-state')
      box.appendChild(el('div', '', 'Alerts need your Nostr pubkey (auto-connected inside Picard or via NIP-07).'))
      var webBtn = el('button', 'btn-primary', 'Open Fire Wisp Alerts ↗')
      webBtn.type = 'button'
      webBtn.addEventListener('click', function () { openExternalUrl(FULL_WEB_BASE + '/notifications') })
      box.appendChild(webBtn)
      list.appendChild(box)
      return
    }

    var items = Array.from(state.alerts.values())
      .sort(function (a, b) { return b.created_at - a.created_at })
      .slice(0, 40)

    var badge = $('badge-alerts')
    if (items.length > 0) {
      badge.textContent = items.length > 99 ? '99+' : String(items.length)
      badge.classList.remove('hidden')
    } else {
      badge.classList.add('hidden')
    }

    if (!items.length) {
      list.appendChild(el('div', 'empty-state', 'No recent replies, reactions, or zaps yet.'))
      return
    }

    items.forEach(function (ev) {
      var row = el('div', 'alert-row')
      row.appendChild(buildAvatar(ev.pubkey))
      var main = el('div', 'note-main')
      var meta = el('div', 'note-meta')
      var kindCls = ev.kind === 9735 ? 'zap' : (ev.kind === 7 ? 'react' : 'reply')
      var kindTxt = ev.kind === 9735 ? 'ZAP' : (ev.kind === 7 ? (ev.content || '♥') : (ev.kind === 6 ? 'REPOST' : 'REPLY'))
      meta.appendChild(el('span', 'alert-kind ' + kindCls, kindTxt))
      meta.appendChild(el('span', 'note-author', displayName(ev.pubkey)))
      meta.appendChild(el('span', 'note-time', relTime(ev.created_at)))
      main.appendChild(meta)
      var snippet = ev.kind === 7 ? 'Reacted to your note' : String(ev.content || '').trim().slice(0, 180)
      if (snippet) main.appendChild(el('div', 'note-body', snippet))
      row.appendChild(main)
      row.addEventListener('click', function () {
        var targetId = tagVal(ev, 'e') || ev.id
        var existing = state.notes.get(targetId)
        if (existing) openThread(existing)
        else openExternalUrl(FULL_WEB_BASE + '/e/' + targetId)
      })
      list.appendChild(row)
    })
  }

  function renderChat() {
    var list = $('chat-list')
    list.textContent = ''
    var items = Array.from(state.dms.values()).sort(function (a, b) { return b.created_at - a.created_at })
    var badge = $('badge-chat')
    if (items.length > 0) {
      badge.textContent = String(items.length)
      badge.classList.remove('hidden')
    } else {
      badge.classList.add('hidden')
    }

    if (!state.myPubkey) {
      var box = el('div', 'empty-state')
      box.appendChild(el('div', '', 'Sign in via Picard or NIP-07 to view encrypted NIP-17 DMs, or open Full Fire Wisp for Marmot, Cordn & Firemail.'))
      var btn = el('button', 'btn-primary', 'Open Full Chat ↗')
      btn.type = 'button'
      btn.addEventListener('click', function () { openExternalUrl(FULL_WEB_BASE + '/chat') })
      box.appendChild(btn)
      list.appendChild(box)
      return
    }

    if (!items.length) {
      var empty = el('div', 'empty-state')
      empty.appendChild(el('div', '', 'No recent decrypted DMs in this Mini session.'))
      var openBtn = el('button', 'btn-subtle', 'Open Full Chat, Marmot & Firemail ↗')
      openBtn.type = 'button'
      openBtn.addEventListener('click', function () { openExternalUrl(FULL_WEB_BASE + '/chat') })
      empty.appendChild(openBtn)
      list.appendChild(empty)
      return
    }

    items.forEach(function (dm) {
      var row = el('div', 'alert-row')
      row.appendChild(buildAvatar(dm.pubkey))
      var main = el('div', 'note-main')
      var meta = el('div', 'note-meta')
      meta.appendChild(el('span', 'alert-kind reply', 'DM'))
      meta.appendChild(el('span', 'note-author', displayName(dm.pubkey)))
      meta.appendChild(el('span', 'note-time', relTime(dm.created_at)))
      main.appendChild(meta)
      main.appendChild(el('div', 'note-body', dm.preview))
      row.appendChild(main)
      row.addEventListener('click', function () { openExternalUrl(FULL_WEB_BASE + '/chat') })
      list.appendChild(row)
    })
  }

  function renderLive() {
    var list = $('live-list')
    var nowSec = Math.floor(Date.now() / 1000)
    var items = Array.from(state.streams.values())
      .filter(function (s) {
        return s.status === 'live' && (nowSec - s.createdAt) <= 7200 && s.streamingUrl
      })
      .sort(function (a, b) { return (b.viewers || 0) - (a.viewers || 0) || (b.createdAt - a.createdAt) })

    $('live-count').textContent = items.length + ' live'
    var badge = $('badge-live')
    if (items.length > 0) {
      badge.textContent = String(items.length)
      badge.classList.remove('hidden')
    } else {
      badge.classList.add('hidden')
    }

    list.textContent = ''
    if (!items.length) {
      list.appendChild(el('div', 'empty-state', 'Scanning relays for active NIP-53 live streams…'))
      return
    }

    items.forEach(function (s) {
      var card = el('div', 'live-card')
      var thumb = el('div', 'live-thumb')
      if (s.image) {
        var img = document.createElement('img')
        img.src = s.image
        img.alt = ''
        img.loading = 'lazy'
        img.referrerPolicy = 'no-referrer'
        thumb.appendChild(img)
      } else {
        thumb.textContent = 'LIVE'
      }
      thumb.appendChild(el('span', 'live-pill', 'LIVE'))
      card.appendChild(thumb)

      var info = el('div', 'live-info')
      info.appendChild(el('div', 'live-title', s.title || 'Untitled Live Stream'))
      var sub = el('div', 'live-sub')
      sub.appendChild(el('span', '', displayName(s.hostPubkey)))
      if (s.viewers != null) sub.appendChild(el('span', '', s.viewers + ' watching'))
      info.appendChild(sub)
      card.appendChild(info)

      card.addEventListener('click', function () {
        if (NAPP && typeof NAPP.action === 'function') {
          NAPP.action('view:30311', s.rawEvent).catch(function () {
            openExternalUrl(FULL_LIVE_BASE + '/live')
          })
        } else {
          openExternalUrl(FULL_LIVE_BASE + '/live')
        }
      })
      list.appendChild(card)
    })
  }

  function renderActiveTab() {
    if (state.tab === 'feed') renderFeed()
    else if (state.tab === 'alerts') renderAlerts()
    else if (state.tab === 'chat') renderChat()
    else if (state.tab === 'live') renderLive()
  }

  // ── thread drawer ────────────────────────────────────────
  var threadCloser = null
  function openThread(ev) {
    state.activeThread = ev
    state.threadReplies.clear()
    $('view-thread').classList.remove('hidden')
    var root = $('thread-root')
    root.textContent = ''
    root.appendChild(buildNoteCard(ev, { full: true, noOpen: true }))
    $('reply-input').value = ''
    $('reply-error').classList.add('hidden')
    $('reply-status').textContent = NOSTR ? 'Signs kind:1 reply' : 'Read-only preview'
    renderThreadReplies()

    if (threadCloser) { try { threadCloser() } catch (_e) {} }
    pulseSync(800)
    threadCloser = subscribeRelays(state.readRelays, { kinds: [1], '#e': [ev.id], limit: 40 }, {
      label: 'fwm-thread',
      onEvent: function (reply) {
        if (!reply || !reply.id || reply.id === ev.id) return
        state.threadReplies.set(reply.id, reply)
        queueProfiles([reply.pubkey])
        renderThreadReplies()
      },
    })
  }

  function closeThread() {
    state.activeThread = null
    $('view-thread').classList.add('hidden')
    if (threadCloser) { try { threadCloser() } catch (_e) {} threadCloser = null }
  }

  function renderThreadReplies() {
    var box = $('thread-replies')
    box.textContent = ''
    var list = Array.from(state.threadReplies.values()).sort(function (a, b) { return a.created_at - b.created_at })
    if (!list.length) {
      box.appendChild(el('div', 'empty-state', 'No replies fetched yet.'))
      return
    }
    list.forEach(function (ev) { box.appendChild(buildNoteCard(ev)) })
  }

  // ── subscriptions ────────────────────────────────────────
  function clearSubs() {
    state.activeClosers.forEach(function (fn) { try { fn() } catch (_e) {} })
    state.activeClosers = []
  }

  function startFeedSub() {
    pulseSync(1000)
    var relays = state.feedSource === 'firewisp' ? [RELAY_FIREWISP] : state.readRelays
    var filter = { kinds: [1], limit: 40 }
    if (state.feedSource === 'follows' && state.follows.length) {
      filter.authors = state.follows.slice(0, 120)
    }
    var closer = subscribeRelays(relays, filter, {
      label: 'fwm-feed',
      onEvent: function (ev) {
        if (!ev || ev.kind !== 1 || !ev.id) return
        // Skip noisy pure replies on the main Mini feed slice
        if (state.feedSource !== 'follows' && tagVal(ev, 'e')) return
        state.notes.set(ev.id, ev)
        queueProfiles([ev.pubkey])
        if (state.tab === 'feed') renderFeed()
      },
      onEose: function () {
        if (state.tab === 'feed') renderFeed()
      },
    })
    state.activeClosers.push(closer)
  }

  function startLiveSub() {
    var since = Math.floor(Date.now() / 1000) - 7200
    var closer = subscribeRelays(FALLBACK_RELAYS, { kinds: [30311], since: since, limit: 60 }, {
      label: 'fwm-live',
      onEvent: function (ev) {
        if (!ev || ev.kind !== 30311) return
        var dTag = tagVal(ev, 'd')
        if (!dTag) return
        var aTag = '30311:' + ev.pubkey.toLowerCase() + ':' + dTag
        var prev = state.streams.get(aTag)
        if (prev && prev.createdAt > ev.created_at) return
        var streamingUrl = sanitizeHttpsUrl(tagVal(ev, 'streaming'))
        var status = String(tagVal(ev, 'status') || '').toLowerCase()
        var viewersRaw = tagVal(ev, 'current_participants')
        var viewers = viewersRaw != null && /^\d+$/.test(viewersRaw) ? parseInt(viewersRaw, 10) : null
        var hostPk = ev.pubkey.toLowerCase()
        for (var i = 0; i < (ev.tags || []).length; i++) {
          var t = ev.tags[i]
          if (t[0] === 'p' && HEX64_RE.test(t[1] || '') && String(t[3] || '').toLowerCase() === 'host') {
            hostPk = t[1].toLowerCase()
            break
          }
        }
        state.streams.set(aTag, {
          aTag: aTag,
          title: tagVal(ev, 'title') || 'Live Stream',
          image: sanitizeHttpsUrl(tagVal(ev, 'image') || tagVal(ev, 'thumb')),
          status: status,
          streamingUrl: streamingUrl,
          viewers: viewers,
          hostPubkey: hostPk,
          createdAt: ev.created_at,
          rawEvent: ev,
        })
        queueProfiles([hostPk])
        renderLive()
      },
    })
    state.activeClosers.push(closer)
  }

  function startAlertsAndDms() {
    if (!state.myPubkey) return
    var closer = subscribeRelays(
      state.readRelays,
      { kinds: [1, 6, 7, 9735], '#p': [state.myPubkey], limit: 40 },
      {
        label: 'fwm-alerts',
        onEvent: function (ev) {
          if (!ev || !ev.id || ev.pubkey.toLowerCase() === state.myPubkey) return
          state.alerts.set(ev.id, ev)
          queueProfiles([ev.pubkey])
          renderAlerts()
        },
      },
    )
    state.activeClosers.push(closer)
  }

  function reloadAll() {
    clearSubs()
    state.notes.clear()
    renderFeed()
    startFeedSub()
    startLiveSub()
    startAlertsAndDms()
  }

  // ── UI wiring ────────────────────────────────────────────
  function setTab(next) {
    state.tab = next
    closeThread()
    document.querySelectorAll('.tab').forEach(function (btn) {
      var active = btn.getAttribute('data-tab') === next
      btn.classList.toggle('active', active)
      btn.setAttribute('aria-selected', active ? 'true' : 'false')
    })
    ;['feed', 'alerts', 'chat', 'live'].forEach(function (id) {
      $('view-' + id).classList.toggle('hidden', id !== next)
    })
    pulseSync(450)
    renderActiveTab()
  }

  function toggleCompose(forceOpen) {
    var drawer = $('compose-drawer')
    var open = typeof forceOpen === 'boolean' ? forceOpen : drawer.classList.contains('hidden')
    drawer.classList.toggle('hidden', !open)
    $('compose-error').classList.add('hidden')
    $('compose-identity').textContent = state.myPubkey
      ? 'Signing as ' + shortHex(state.myPubkey, 8)
      : (NOSTR ? 'Signer ready' : 'Read-only preview — open in Picard or enable NIP-07 to post')
    $('btn-compose-send').disabled = !NOSTR
    if (open) $('compose-input').focus()
  }

  async function handlePublishNote() {
    var input = $('compose-input')
    var errEl = $('compose-error')
    var text = input.value.trim()
    if (!text) return
    if (NSEC_RE.test(text)) {
      errEl.textContent = 'Blocked: never paste a private nsec key into a public note.'
      errEl.classList.remove('hidden')
      return
    }
    errEl.classList.add('hidden')
    var btn = $('btn-compose-send')
    btn.disabled = true
    btn.textContent = 'Publishing…'
    try {
      var signed = await publishSignedEvent({
        kind: 1,
        created_at: Math.floor(Date.now() / 1000),
        tags: [],
        content: text,
      })
      state.notes.set(signed.id, signed)
      input.value = ''
      toggleCompose(false)
      renderFeed()
    } catch (err) {
      errEl.textContent = err && err.message ? err.message : 'Failed to publish note.'
      errEl.classList.remove('hidden')
    } finally {
      btn.disabled = !NOSTR
      btn.textContent = 'Publish'
    }
  }

  async function handlePublishReply() {
    if (!state.activeThread) return
    var input = $('reply-input')
    var errEl = $('reply-error')
    var text = input.value.trim()
    if (!text) return
    if (NSEC_RE.test(text)) {
      errEl.textContent = 'Blocked: never paste a private nsec key into a public reply.'
      errEl.classList.remove('hidden')
      return
    }
    errEl.classList.add('hidden')
    var btn = $('btn-reply-send')
    btn.disabled = true
    try {
      var signed = await publishSignedEvent({
        kind: 1,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ['e', state.activeThread.id, RELAY_FIREWISP, 'reply'],
          ['p', state.activeThread.pubkey],
        ],
        content: text,
      })
      state.threadReplies.set(signed.id, signed)
      input.value = ''
      renderThreadReplies()
    } catch (err) {
      errEl.textContent = err && err.message ? err.message : 'Failed to send reply.'
      errEl.classList.remove('hidden')
    } finally {
      btn.disabled = false
    }
  }

  // ── bootstrap ────────────────────────────────────────────
  async function initIdentity() {
    if (NOSTR && typeof NOSTR.getPublicKey === 'function') {
      try {
        var pk = await NOSTR.getPublicKey()
        if (HEX64_RE.test(pk || '')) {
          state.myPubkey = pk.toLowerCase()
          queueProfiles([state.myPubkey])
        }
      } catch (_e) { /* user declined or locked */ }
    }

    if (state.myPubkey && NAPP && NAPP.utils) {
      try {
        var followsRes = await NAPP.utils.loadFollowsList(state.myPubkey)
        if (followsRes && Array.isArray(followsRes.items) && followsRes.items.length) {
          state.follows = followsRes.items.map(function (p) { return String(p).toLowerCase() })
        }
      } catch (_e) {}
      try {
        var relayRes = await NAPP.utils.loadRelayList(state.myPubkey)
        if (relayRes && Array.isArray(relayRes.items) && relayRes.items.length) {
          var reads = [RELAY_FIREWISP]
          var writes = [RELAY_FIREWISP]
          relayRes.items.forEach(function (item) {
            var clean = sanitizeRelayUrl(item.url)
            if (!clean) return
            if (item.read && reads.indexOf(clean) === -1 && reads.length < 6) reads.push(clean)
            if (item.write && writes.indexOf(clean) === -1 && writes.length < 6) writes.push(clean)
          })
          state.readRelays = reads
          state.writeRelays = writes
        }
      } catch (_e) {}
    }

    if (NAPP && typeof NAPP.registerAction === 'function') {
      NAPP.registerAction('compose', async function () {
        setTab('feed')
        toggleCompose(true)
        return { ok: true }
      })
      NAPP.registerAction('view:1', async function (_name, payload) {
        if (payload && payload.id && payload.kind === 1) {
          openThread(payload)
          return { ok: true }
        }
        return { ok: false }
      })
    }

    updateConnUI()
  }

  function wireDom() {
    applyTheme(state.theme)

    $('btn-theme').addEventListener('click', function () {
      applyTheme(state.theme === 'obsidian' ? 'stone' : 'obsidian')
    })
    $('btn-compose').addEventListener('click', function () { toggleCompose() })
    $('btn-compose-close').addEventListener('click', function () { toggleCompose(false) })
    $('btn-compose-send').addEventListener('click', handlePublishNote)
    $('compose-input').addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') handlePublishNote()
    })
    $('btn-full').addEventListener('click', function () { openExternalUrl(FULL_WEB_BASE) })
    $('btn-open-chat-web').addEventListener('click', function () { openExternalUrl(FULL_WEB_BASE + '/chat') })
    $('btn-refresh').addEventListener('click', reloadAll)
    $('btn-thread-back').addEventListener('click', closeThread)
    $('btn-thread-open').addEventListener('click', function () {
      if (state.activeThread) openExternalUrl(FULL_WEB_BASE + '/e/' + state.activeThread.id)
    })
    $('btn-reply-send').addEventListener('click', handlePublishReply)
    $('reply-input').addEventListener('keydown', function (e) {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') handlePublishReply()
    })

    document.querySelectorAll('.tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setTab(btn.getAttribute('data-tab') || 'feed')
      })
    })
    document.querySelectorAll('.subtab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var next = btn.getAttribute('data-feed') || 'firewisp'
        state.feedSource = next
        document.querySelectorAll('.subtab').forEach(function (b) {
          b.classList.toggle('active', b === btn)
        })
        state.notes.clear()
        renderFeed()
        clearSubs()
        startFeedSub()
        startLiveSub()
        startAlertsAndDms()
      })
    })
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (state.activeThread) closeThread()
        else if (!$('compose-drawer').classList.contains('hidden')) toggleCompose(false)
      }
    })
  }

  wireDom()
  updateConnUI()
  initIdentity().then(function () {
    reloadAll()
  })
})()
