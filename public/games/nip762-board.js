(() => {
  'use strict';

  const root = document.getElementById('nip762-root');
  if (!root) return;

  const SCORE_RELAYS = [
    'wss://relay.firewisp.de',
    'wss://relay.gamestr.io',
  ];
  const PROFILE_RELAYS = [
    'wss://relay.firewisp.de',
    'wss://relay.primal.net',
  ];
  const HEX64_RE = /^[0-9a-f]{64}$/;

  const KNOWN_TITLES = {
    'firewisp-super-dogtoshi-kart': { title: 'Super Dogtoshi Kart', url: 'https://gamestr.firewisp.de/super-dogtoshi-kart/' },
    'firewisp-minefield': { title: 'Minefield', url: 'https://arcade.firewisp.de/minefield/', sort: 'asc', unit: 's' },
    'firewisp-relay-rush': { title: 'Relay Rush', url: 'https://arcade.firewisp.de/relay-rush/', unit: 'sats' },
    'firewisp-mempool-drifter': { title: 'Mempool Drifter', url: 'https://arcade.firewisp.de/mempool-drifter/', unit: 'sats' },
    'firewisp-zap-runner': { title: 'Zap Runner', url: 'https://arcade.firewisp.de/zap-runner/', unit: 'sats' },
    'firewisp-zap-maze': { title: 'Zap Maze', url: 'https://arcade.firewisp.de/zap-maze/' },
    'firewisp-relay-defenders': { title: 'Relay Defenders', url: 'https://arcade.firewisp.de/relay-defenders/' },
    'firewisp-lightning-racer': { title: 'Lightning Racer', url: 'https://arcade.firewisp.de/lightning-racer/' },
    'firewisp-nostr-defense': { title: 'Nostr Defense', url: 'https://arcade.firewisp.de/nostr-defense/' },
    'firewisp-satoshi-miner': { title: 'Satoshi Miner', url: 'https://arcade.firewisp.de/satoshi-miner/' },
    'firewisp-proof-of-puzzle': { title: 'Proof of Puzzle', url: 'https://arcade.firewisp.de/proof-of-puzzle/' },
    'firewisp-relay-architect': { title: 'Relay Architect', url: 'https://arcade.firewisp.de/relay-architect/' },
  };

  let activeTab = 'firewisp'; // 'firewisp' | 'all'
  let searchQuery = '';
  let selectedGameId = null;
  let boards = [];
  const profileCache = new Map();

  function safeHttpsUrl(raw) {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    try {
      const u = new URL(trimmed);
      if (u.protocol === 'https:') return u.href;
    } catch {}
    return null;
  }

  function queryRelay(url, filter, timeoutMs = 5500) {
    return new Promise((resolve) => {
      const events = [];
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { ws.close(); } catch {}
        resolve(events);
      };
      let ws;
      const timer = setTimeout(finish, timeoutMs);
      try {
        ws = new WebSocket(url);
      } catch {
        finish();
        return;
      }
      const subId = 'fw762_' + Math.random().toString(36).slice(2, 8);
      ws.onopen = () => {
        try { ws.send(JSON.stringify(['REQ', subId, filter])); } catch { finish(); }
      };
      ws.onmessage = (e) => {
        try {
          const msg = JSON.parse(String(e.data));
          if (msg[0] === 'EVENT' && msg[1] === subId && msg[2]) events.push(msg[2]);
          if (msg[0] === 'EOSE' && msg[1] === subId) finish();
        } catch {}
      };
      ws.onerror = finish;
      ws.onclose = finish;
    });
  }

  function getTag(ev, name) {
    if (!Array.isArray(ev.tags)) return '';
    const hit = ev.tags.find((t) => Array.isArray(t) && t[0] === name && typeof t[1] === 'string');
    return hit ? hit[1].trim() : '';
  }

  function timeAgo(ts) {
    const diff = Math.max(0, Math.floor(Date.now() / 1000) - ts);
    if (diff < 60) return `${diff}s ago`;
    if (diff < 3600) return `${Math.floor(diff / 60)}m ago`;
    if (diff < 86400) return `${Math.floor(diff / 3600)}h ago`;
    return `${Math.floor(diff / 86400)}d ago`;
  }

  function prettyGameTitle(gameId) {
    if (KNOWN_TITLES[gameId]) return KNOWN_TITLES[gameId].title;
    return gameId
      .replace(/^firewisp-/, '')
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  function formatPlayerName(pk) {
    const prof = profileCache.get(pk);
    if (prof) {
      const name = (prof.display_name || prof.name || '').trim();
      if (name) return name.slice(0, 32);
    }
    return `${pk.slice(0, 8)}…${pk.slice(-4)}`;
  }

  function aggregateBoards(rawEvents) {
    const seenIds = new Set();
    const byGame = new Map();

    for (const ev of rawEvents) {
      if (!ev || ev.kind !== 30762 || typeof ev.id !== 'string' || seenIds.has(ev.id)) continue;
      seenIds.add(ev.id);

      const gameRaw = getTag(ev, 'game');
      const scoreRaw = getTag(ev, 'score');
      if (!gameRaw || !scoreRaw) continue;
      const scoreNum = Number(scoreRaw);
      if (!Number.isFinite(scoreNum) || scoreNum < 0) continue;

      const gameId = gameRaw.toLowerCase();
      const pTag = getTag(ev, 'p').toLowerCase();
      const playerPk = HEX64_RE.test(pTag) ? pTag : String(ev.pubkey || '').toLowerCase();
      if (!HEX64_RE.test(playerPk)) continue;

      const mode = getTag(ev, 'mode') || getTag(ev, 'level') || 'standard';
      const urlHint = safeHttpsUrl(getTag(ev, 'i'));
      const sortTag = getTag(ev, 'sort').toLowerCase();
      const unitTag = getTag(ev, 'unit');
      const known = KNOWN_TITLES[gameId];
      const asc = known?.sort === 'asc' || sortTag === 'asc' || unitTag.toLowerCase() === 'seconds';

      let board = byGame.get(gameId);
      if (!board) {
        board = {
          gameId,
          title: prettyGameTitle(gameId),
          isFireWisp: gameId.startsWith('firewisp-'),
          url: known?.url || urlHint || null,
          asc,
          unit: known?.unit || unitTag || '',
          totalScores: 0,
          latestAt: 0,
          bestByPlayer: new Map(),
        };
        byGame.set(gameId, board);
      }

      board.totalScores += 1;
      if (ev.created_at > board.latestAt) board.latestAt = ev.created_at;
      if (!board.url && urlHint) board.url = urlHint;

      const prev = board.bestByPlayer.get(playerPk);
      const isBetter = !prev || (board.asc ? scoreNum < prev.score : scoreNum > prev.score);
      if (isBetter) {
        board.bestByPlayer.set(playerPk, {
          playerPk,
          score: scoreNum,
          mode,
          createdAt: ev.created_at || 0,
          eventId: ev.id,
        });
      }
    }

    const list = [];
    for (const board of byGame.values()) {
      const entries = [...board.bestByPlayer.values()].sort((a, b) =>
        board.asc ? a.score - b.score : b.score - a.score
      );
      list.push({
        ...board,
        playerCount: entries.length,
        entries,
      });
    }

    list.sort((a, b) => {
      if (a.isFireWisp !== b.isFireWisp) return a.isFireWisp ? -1 : 1;
      if (b.playerCount !== a.playerCount) return b.playerCount - a.playerCount;
      return b.latestAt - a.latestAt;
    });
    return list;
  }

  async function fetchProfilesForPubkeys(pubkeys) {
    const missing = [...new Set(pubkeys)].filter((pk) => HEX64_RE.test(pk) && !profileCache.has(pk)).slice(0, 60);
    if (missing.length === 0) return;
    const batches = await Promise.all(
      PROFILE_RELAYS.map((r) => queryRelay(r, { kinds: [0], authors: missing, limit: missing.length * 2 }, 4000))
    );
    const newest = new Map();
    for (const ev of batches.flat()) {
      if (!ev || ev.kind !== 0 || !HEX64_RE.test(ev.pubkey || '')) continue;
      const pk = ev.pubkey.toLowerCase();
      const prev = newest.get(pk);
      if (!prev || ev.created_at > prev.created_at) newest.set(pk, ev);
    }
    for (const [pk, ev] of newest.entries()) {
      try {
        const meta = JSON.parse(ev.content || '{}');
        if (meta && typeof meta === 'object') profileCache.set(pk, meta);
      } catch {}
    }
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function render() {
    root.replaceChildren();

    const controls = el('div', 'lb-controls');
    const tabGroup = el('div', 'lb-tabs');
    tabGroup.setAttribute('role', 'tablist');

    const fwCount = boards.filter((b) => b.isFireWisp).length;
    const makeTab = (id, label) => {
      const btn = el('button', 'lb-tab' + (activeTab === id ? ' is-active' : ''), label);
      btn.type = 'button';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(activeTab === id));
      btn.addEventListener('click', () => {
        activeTab = id;
        render();
      });
      return btn;
    };

    tabGroup.appendChild(makeTab('firewisp', `Fire Wisp (${fwCount})`));
    tabGroup.appendChild(makeTab('all', `All NIP-762 (${boards.length})`));
    controls.appendChild(tabGroup);

    const rightBox = el('div', 'lb-right');
    const search = document.createElement('input');
    search.type = 'search';
    search.className = 'lb-search';
    search.placeholder = 'Filter games…';
    search.value = searchQuery;
    search.setAttribute('aria-label', 'Filter leaderboard games');
    search.addEventListener('input', (e) => {
      searchQuery = e.target.value;
      renderListOnly();
    });
    rightBox.appendChild(search);

    const refreshBtn = el('button', 'lb-refresh', 'Refresh');
    refreshBtn.type = 'button';
    refreshBtn.addEventListener('click', () => {
      void loadBoards(true);
    });
    rightBox.appendChild(refreshBtn);
    controls.appendChild(rightBox);

    root.appendChild(controls);

    const statusLine = el('p', 'lb-status');
    statusLine.id = 'lb-status-line';
    root.appendChild(statusLine);

    const contentWrap = el('div', 'lb-wrap');
    contentWrap.id = 'lb-content-wrap';
    root.appendChild(contentWrap);

    renderListOnly();
  }

  function renderListOnly() {
    const contentWrap = document.getElementById('lb-content-wrap');
    const statusLine = document.getElementById('lb-status-line');
    if (!contentWrap || !statusLine) return;
    contentWrap.replaceChildren();

    const q = searchQuery.trim().toLowerCase();
    const filtered = boards.filter((b) => {
      if (activeTab === 'firewisp' && !b.isFireWisp) return false;
      if (q && !b.title.toLowerCase().includes(q) && !b.gameId.includes(q)) return false;
      return true;
    });

    if (boards.length === 0) {
      statusLine.textContent = 'No NIP-762 scores loaded yet.';
      return;
    }

    statusLine.textContent =
      filtered.length > 0
        ? `Showing ${filtered.length} board${filtered.length === 1 ? '' : 's'} · unified by game ID (relay.firewisp.de + relay.gamestr.io)`
        : 'No matching boards yet. Play a Fire Wisp game and publish a NIP-762 score to claim #1.';

    if (filtered.length === 0) return;

    const grid = el('div', 'lb-grid');
    for (const board of filtered.slice(0, 36)) {
      const card = el('button', 'lb-card' + (selectedGameId === board.gameId ? ' is-selected' : ''));
      card.type = 'button';

      const head = el('div', 'lb-card-head');
      head.appendChild(el('span', 'lb-card-title', board.title));
      if (board.isFireWisp) head.appendChild(el('span', 'lb-badge', 'Fire Wisp'));
      card.appendChild(head);

      card.appendChild(el('div', 'lb-card-id', board.gameId));
      const leader = board.entries[0];
      const topText = leader
        ? `#1 ${formatPlayerName(leader.playerPk)} · ${leader.score.toLocaleString()}${board.unit ? ' ' + board.unit : ''}`
        : '';
      card.appendChild(
        el(
          'div',
          'lb-card-meta',
          `${board.playerCount} player${board.playerCount === 1 ? '' : 's'} · ${board.totalScores} score${board.totalScores === 1 ? '' : 's'}${topText ? ' · ' + topText : ''}`
        )
      );

      card.addEventListener('click', async () => {
        selectedGameId = selectedGameId === board.gameId ? null : board.gameId;
        if (selectedGameId) {
          const topPks = board.entries.slice(0, 20).map((e) => e.playerPk);
          await fetchProfilesForPubkeys(topPks);
        }
        renderListOnly();
      });

      grid.appendChild(card);
    }
    contentWrap.appendChild(grid);

    const activeBoard = boards.find((b) => b.gameId === selectedGameId);
    if (activeBoard) {
      const panel = el('div', 'lb-detail');
      const panelHead = el('div', 'lb-detail-head');
      const titleWrap = el('div');
      titleWrap.appendChild(el('h3', 'lb-detail-title', activeBoard.title));
      titleWrap.appendChild(
        el(
          'p',
          'lb-detail-sub',
          `${activeBoard.gameId} · ${activeBoard.playerCount} player${activeBoard.playerCount === 1 ? '' : 's'} · sorted ${activeBoard.asc ? 'fastest first' : 'highest first'}`
        )
      );
      panelHead.appendChild(titleWrap);

      const headActions = el('div', 'lb-detail-actions');
      if (activeBoard.url) {
        const playLink = el('a', 'lb-play-link', 'Play ↗');
        playLink.href = activeBoard.url;
        playLink.target = '_blank';
        playLink.rel = 'noopener noreferrer';
        headActions.appendChild(playLink);
      }
      const closeBtn = el('button', 'lb-refresh', 'Close');
      closeBtn.type = 'button';
      closeBtn.addEventListener('click', () => {
        selectedGameId = null;
        renderListOnly();
      });
      headActions.appendChild(closeBtn);
      panelHead.appendChild(headActions);
      panel.appendChild(panelHead);

      const table = el('table', 'lb-table');
      const thead = document.createElement('thead');
      const hr = document.createElement('tr');
      for (const col of ['#', 'Player', 'Score', 'Mode', 'When']) {
        hr.appendChild(el('th', '', col));
      }
      thead.appendChild(hr);
      table.appendChild(thead);

      const tbody = document.createElement('tbody');
      activeBoard.entries.slice(0, 20).forEach((entry, idx) => {
        const tr = document.createElement('tr');
        tr.appendChild(el('td', 'lb-rank', String(idx + 1)));

        const playerTd = el('td', 'lb-player');
        const link = document.createElement('a');
        link.href = `https://firewisp.de/p/${entry.playerPk}`;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        link.textContent = formatPlayerName(entry.playerPk);
        playerTd.appendChild(link);
        tr.appendChild(playerTd);

        tr.appendChild(
          el('td', 'lb-score', `${entry.score.toLocaleString()}${activeBoard.unit ? ' ' + activeBoard.unit : ''}`)
        );
        tr.appendChild(el('td', 'lb-mode', entry.mode));
        tr.appendChild(el('td', 'lb-when', entry.createdAt ? timeAgo(entry.createdAt) : '—'));
        tbody.appendChild(tr);
      });
      table.appendChild(tbody);
      panel.appendChild(table);
      contentWrap.appendChild(panel);
    }
  }

  async function loadBoards(force) {
    if (!force && boards.length > 0) return;
    root.replaceChildren(el('p', 'lb-status', 'Loading NIP-762 leaderboards from relay.firewisp.de + relay.gamestr.io…'));
    try {
      const results = await Promise.all(
        SCORE_RELAYS.map((r) => queryRelay(r, { kinds: [30762], limit: 300 }, 5500))
      );
      boards = aggregateBoards(results.flat());
      // Default to Fire Wisp tab if any firewisp-* board exists, otherwise All
      if (activeTab === 'firewisp' && !boards.some((b) => b.isFireWisp)) {
        activeTab = 'all';
      }
      // Pre-resolve display names for #1 leaders + default-open Super Dogtoshi Kart if present
      const topLeaders = boards.slice(0, 24).map((b) => b.entries[0]?.playerPk).filter(Boolean);
      if (!selectedGameId) {
        const sdk = boards.find((b) => b.gameId === 'firewisp-super-dogtoshi-kart') || boards[0];
        if (sdk) selectedGameId = sdk.gameId;
      }
      const selectedBoard = boards.find((b) => b.gameId === selectedGameId);
      const selectedPks = selectedBoard ? selectedBoard.entries.slice(0, 20).map((e) => e.playerPk) : [];
      await fetchProfilesForPubkeys([...topLeaders, ...selectedPks]);
      render();
    } catch {
      root.replaceChildren(el('p', 'lb-status', 'Could not reach NIP-762 relays right now.'));
    }
  }

  void loadBoards(false);
})();
