(() => {
  'use strict';

  const filters = document.getElementById('filters');
  const grid = document.getElementById('games-grid');
  const emptyState = document.getElementById('empty-state');

  if (!filters || !grid) return;

  let categories = [];
  let games = [];

  function renderCards() {
    const cards = [...grid.querySelectorAll('[data-game]')];
    const known = new Set(cards.map((card) => card.dataset.game));

    // Drop cards from games.json that are not in the static fallback markup.
    for (const game of games) {
      if (!known.has(game.id)) continue;
    }

    for (const card of cards) {
      const id = card.dataset.game;
      const game = games.find((entry) => entry.id === id);
      if (!game) continue;

      const link = card.querySelector('.game-media');
      if (link && game.url) link.setAttribute('href', game.url);

      const actions = card.querySelectorAll('.game-actions a');
      for (const action of actions) {
        if (/napplet/i.test(action.textContent || '') && game.nappletUrl) {
          action.setAttribute('href', game.nappletUrl);
        }
        if (/in browser|play/i.test(action.textContent || '') && game.url) {
          action.setAttribute('href', game.url);
        }
      }

      const image = card.querySelector('img');
      if (image && game.image) image.setAttribute('src', game.image);

      const copyButton = card.querySelector('[data-copy]');
      if (copyButton && game.nappAddress) copyButton.setAttribute('data-copy', game.nappAddress);

      if (game.nappUrl) {
        for (const action of actions) {
          if (/verdana/i.test(action.textContent || '')) action.setAttribute('href', game.nappUrl);
        }
      }
    }

    applyFilter('all');
  }

  function setupCopyButtons() {
    for (const button of document.querySelectorAll('[data-copy]')) {
      button.addEventListener('click', async () => {
        const status =
          button.closest('.napp-install')?.querySelector('.copy-status') ??
          button.closest('.game-body')?.querySelector('.copy-status') ??
          null;
        const text = button.getAttribute('data-copy') || '';
        try {
          await navigator.clipboard.writeText(text);
          if (status) status.textContent = 'Copied — paste into Fire Wisp Android or Verdana, then Install.';
        } catch {
          if (status) status.textContent = 'Copy failed — open the NAPP details below and copy the address manually.';
        }
      });
    }
  }

  function applyFilter(category) {
    const cards = [...grid.querySelectorAll('[data-game]')];
    let visible = 0;

    for (const card of cards) {
      const show = category === 'all' || card.dataset.category === category;
      card.hidden = !show;
      if (show) visible += 1;
    }

    if (emptyState) emptyState.hidden = visible > 0;

    for (const button of filters.querySelectorAll('.filter')) {
      button.setAttribute('aria-pressed', String(button.dataset.filter === category));
    }
  }

  function buildFilters() {
    const cards = [...grid.querySelectorAll('[data-game]')];
    const present = new Set(cards.map((card) => card.dataset.category));
    const active = categories.filter((category) => present.has(category.id));

    filters.replaceChildren();

    const all = document.createElement('button');
    all.type = 'button';
    all.className = 'filter';
    all.dataset.filter = 'all';
    all.setAttribute('aria-pressed', 'true');
    all.textContent = 'All';
    all.addEventListener('click', () => applyFilter('all'));
    filters.appendChild(all);

    for (const category of active) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'filter';
      button.dataset.filter = category.id;
      button.setAttribute('aria-pressed', 'false');
      button.textContent = category.label;
      button.addEventListener('click', () => applyFilter(category.id));
      filters.appendChild(button);
    }
  }

  async function init() {
    setupCopyButtons();

    try {
      const response = await fetch('games.json', { cache: 'no-cache' });
      if (!response.ok) throw new Error(`games.json ${response.status}`);
      const data = await response.json();
      categories = Array.isArray(data.categories) ? data.categories : [];
      games = Array.isArray(data.games) ? data.games : [];
    } catch {
      // Static HTML fallback stays usable; no filters are added.
      return;
    }

    buildFilters();
    renderCards();
  }

  init();
})();
