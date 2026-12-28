"use strict";

(() => {
  const SIZE = 9;
  const MINES = 10;
  const TOTAL = SIZE * SIZE;
  const SAFE = TOTAL - MINES;
  const BEST_KEY = "firewisp.minefield.best.v1";
  const LONG_PRESS_MS = 450;

  if (new URLSearchParams(location.search).get("view") === "compact") {
    document.body.classList.add("compact");
  }

  const board = document.getElementById("board");
  const mineCount = document.getElementById("mineCount");
  const timer = document.getElementById("timer");
  const restartButton = document.getElementById("restart");
  const progressText = document.getElementById("progressText");
  const progressBar = document.getElementById("progressBar");
  const progressTrack = document.getElementById("progressTrack");
  const status = document.getElementById("status");
  const bestTime = document.getElementById("bestTime");
  const publishScoreBtn = document.getElementById("publishScore");
  const modes = document.querySelectorAll(".mode");

  let cells = [];
  let buttons = [];
  let phase = "ready";
  let mode = "reveal";
  let flagCount = 0;
  let openedCount = 0;
  let startedAt = null;
  let elapsed = 0;
  let interval = null;
  let press = null;
  let suppressedClick = null;
  let statusKey = "";
  let best = readBest();

  function icon(name) {
    return `<svg aria-hidden="true"><use href="#icon-${name}"></use></svg>`;
  }

  function formatTime(seconds) {
    const minutes = Math.floor(seconds / 60);
    const rest = seconds % 60;
    return String(minutes).padStart(2, "0") + ":" + String(rest).padStart(2, "0");
  }

  function readBest() {
    try {
      const value = localStorage.getItem(BEST_KEY);
      if (value === null) return null;
      const parsed = Number(value);
      if (Number.isSafeInteger(parsed) && parsed >= 0) return parsed;
    } catch {
      // Storage may be unavailable; the game still works without a saved best.
    }
    return null;
  }

  function saveBest() {
    if (best !== null && elapsed >= best) return false;
    best = elapsed;
    try {
      localStorage.setItem(BEST_KEY, String(best));
    } catch {
      // Storage may be unavailable; keep the in-session best only.
    }
    bestTime.textContent = formatTime(best);
    return true;
  }

  function updateClock() {
    if (startedAt === null) return;
    elapsed = Math.floor((performance.now() - startedAt) / 1000);
    timer.textContent = formatTime(elapsed);
    timer.style.fontSize = elapsed >= 6000 ? "16px" : "";
  }

  function startClock() {
    clearInterval(interval);
    startedAt = performance.now();
    elapsed = 0;
    updateClock();
    interval = setInterval(updateClock, 200);
  }

  function stopClock() {
    updateClock();
    clearInterval(interval);
    interval = null;
    startedAt = null;
  }

  function finished() {
    return phase === "won" || phase === "lost";
  }

  function setStatus(message, kind = "", symbol = "") {
    const key = kind + "|" + symbol + "|" + message;
    if (key === statusKey) return;
    statusKey = key;
    status.className = "status" + (kind ? " " + kind : "");
    status.replaceChildren();
    if (symbol) status.insertAdjacentHTML("beforeend", icon(symbol));
    const text = document.createElement("span");
    text.textContent = message;
    status.appendChild(text);
  }

  function setMode(nextMode) {
    mode = nextMode;
    modes.forEach(button => {
      const active = button.dataset.mode === mode;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", String(active));
    });
  }

  function neighbors(index) {
    const result = [];
    const row = Math.floor(index / SIZE);
    const col = index % SIZE;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const y = row + dy;
        const x = col + dx;
        if (y >= 0 && y < SIZE && x >= 0 && x < SIZE) {
          result.push(y * SIZE + x);
        }
      }
    }
    return result;
  }

  const adjacency = Array.from({ length: TOTAL }, (_, index) => neighbors(index));

  function placeMines(firstIndex) {
    // The first tile and all of its neighbors are guaranteed mine-free.
    const excluded = new Set([firstIndex, ...adjacency[firstIndex]]);
    const candidates = [];
    for (let index = 0; index < TOTAL; index++) {
      if (!excluded.has(index)) candidates.push(index);
    }
    // Partial Fisher-Yates shuffle: exactly ten distinct mine positions.
    for (let i = 0; i < MINES; i++) {
      const selected = i + Math.floor(Math.random() * (candidates.length - i));
      [candidates[i], candidates[selected]] = [candidates[selected], candidates[i]];
      cells[candidates[i]].mine = true;
    }
    for (let index = 0; index < TOTAL; index++) {
      cells[index].number = adjacency[index].reduce(
        (count, neighbor) => count + Number(cells[neighbor].mine),
        0
      );
    }
  }

  function updateStats() {
    mineCount.textContent = String(MINES - flagCount).padStart(2, "0");
    progressText.textContent = `${openedCount} / ${SAFE}`;
    progressBar.style.width = `${(openedCount / SAFE) * 100}%`;
    progressTrack.setAttribute("aria-valuenow", String(openedCount));
  }

  function renderCell(index, animate = false) {
    const cell = cells[index];
    const button = buttons[index];
    const row = Math.floor(index / SIZE) + 1;
    const col = (index % SIZE) + 1;
    let label = `Row ${row}, Column ${col}: `;

    button.className = "cell";
    button.replaceChildren();
    button.disabled = finished();
    delete button.dataset.number;

    if (phase === "lost" && cell.mine) {
      button.classList.add("open", "mine");
      if (cell.exploded) button.classList.add("exploded");
      if (cell.flagged && !cell.exploded) {
        button.classList.add("safe-flag");
        button.innerHTML = icon("flag");
        label += "Correctly marked core";
      } else {
        button.innerHTML = icon("mine");
        label += cell.exploded ? "Detonated core" : "Core";
      }
    } else if (phase === "lost" && cell.flagged) {
      button.classList.add("wrong");
      button.innerHTML = icon("close");
      label += "Incorrect marker";
    } else if (cell.open) {
      button.classList.add("open");
      if (animate) button.classList.add("revealing");
      if (cell.number > 0) {
        button.dataset.number = String(cell.number);
        button.textContent = String(cell.number);
        label += `${cell.number} adjacent cores`;
      } else {
        label += "Empty";
      }
    } else if (cell.flagged) {
      button.classList.add("flagged");
      if (phase === "won") button.classList.add("safe-flag");
      button.innerHTML = icon("flag");
      label += "Marked";
    } else {
      label += "Hidden";
    }

    button.setAttribute("aria-label", label);
  }

  function toggleFlag(index) {
    if (finished()) return;
    const cell = cells[index];
    if (cell.open) return;

    if (cell.flagged) {
      cell.flagged = false;
      flagCount--;
    } else {
      if (flagCount >= MINES) {
        setStatus("All 10 Lightning markers are in use.", "", "flag");
        return;
      }
      cell.flagged = true;
      flagCount++;
    }

    renderCell(index);
    updateStats();
    setStatus(
      phase === "ready" ? "Reveal a tile to ignite the game." : "Stay sovereign. Stay sharp.",
      phase === "ready" ? "" : "playing",
      phase === "ready" ? "reveal" : "clock"
    );
  }

  function expandArea(startIndex) {
    const queue = [startIndex];
    const visited = new Set([startIndex]);

    for (let cursor = 0; cursor < queue.length; cursor++) {
      const index = queue[cursor];
      const cell = cells[index];
      if (cell.open || cell.flagged || cell.mine) continue;

      cell.open = true;
      openedCount++;
      renderCell(index, true);

      if (cell.number !== 0) continue;

      for (const neighbor of adjacency[index]) {
        if (visited.has(neighbor)) continue;
        const adjacent = cells[neighbor];
        if (!adjacent.open && !adjacent.flagged && !adjacent.mine) {
          visited.add(neighbor);
          queue.push(neighbor);
        }
      }
    }
  }

  function win() {
    phase = "won";
    stopClock();
    cancelPress();
    for (const cell of cells) if (cell.mine) cell.flagged = true;
    flagCount = MINES;
    const record = saveBest();
    for (let index = 0; index < TOTAL; index++) renderCell(index);
    updateStats();
    setStatus(
      record ? `Proof of Skill! New record: ${formatTime(elapsed)}` : `Proof of Skill! Cleared in ${formatTime(elapsed)}`,
      "won",
      "trophy"
    );
    if (publishScoreBtn) {
      publishScoreBtn.disabled = false;
      publishScoreBtn.textContent = "⚡ Publish Score (NIP-762)";
      publishScoreBtn.hidden = false;
    }
  }

  function lose(index) {
    phase = "lost";
    cells[index].exploded = true;
    stopClock();
    cancelPress();
    for (let i = 0; i < TOTAL; i++) renderCell(i);
    updateStats();
    setStatus("Wisp extinguished! Ignite again.", "lost", "mine");
  }

  function reveal(index) {
    if (finished()) return;
    const cell = cells[index];
    if (cell.open || cell.flagged) return;

    if (phase === "ready") {
      placeMines(index);
      phase = "playing";
      startClock();
    }

    if (cell.mine) {
      lose(index);
      return;
    }

    expandArea(index);
    updateStats();

    if (openedCount === SAFE) {
      win();
      return;
    }

    setStatus("Stay sovereign. Stay sharp.", "playing", "clock");
  }

  function activate(index) {
    if (mode === "flag") toggleFlag(index);
    else reveal(index);
  }

  function cancelPress() {
    if (press) clearTimeout(press.timeout);
    press = null;
  }

  function getCellButton(event) {
    const button = event.target.closest && event.target.closest(".cell");
    if (!button || !board.contains(button)) return null;
    return button;
  }

  board.addEventListener("click", event => {
    const button = getCellButton(event);
    if (!button) return;
    const index = Number(button.dataset.index);

    if (event.detail !== 0 && suppressedClick &&
        suppressedClick.index === index &&
        performance.now() < suppressedClick.until) {
      suppressedClick = null;
      event.preventDefault();
      return;
    }

    activate(index);
  });

  board.addEventListener("contextmenu", event => {
    event.preventDefault();
    const button = getCellButton(event);
    if (!button) return;
    const index = Number(button.dataset.index);

    if (event.pointerType === "touch" || event.pointerType === "pen" || press ||
        (suppressedClick && suppressedClick.index === index &&
         performance.now() < suppressedClick.until)) {
      return;
    }

    toggleFlag(index);
  });

  board.addEventListener("pointerdown", event => {
    if (event.pointerType === "mouse" || !event.isPrimary || finished()) return;
    const button = getCellButton(event);
    if (!button) return;

    cancelPress();
    suppressedClick = null;

    const index = Number(button.dataset.index);
    const current = {
      index,
      pointerId: event.pointerId,
      x: event.clientX,
      y: event.clientY,
      timeout: null,
      longPressed: false
    };
    press = current;

    current.timeout = setTimeout(() => {
      if (press !== current || finished()) return;
      current.longPressed = true;
      toggleFlag(index);
      suppressedClick = { index, until: performance.now() + 1000 };
      if (typeof navigator.vibrate === "function") {
        try { navigator.vibrate(20); } catch { /* optional */ }
      }
    }, LONG_PRESS_MS);
  });

  window.addEventListener("pointermove", event => {
    if (!press || event.pointerId !== press.pointerId) return;
    const distance = Math.hypot(event.clientX - press.x, event.clientY - press.y);
    if (distance > 12 && !press.longPressed) cancelPress();
  });

  window.addEventListener("pointerup", event => {
    if (!press || event.pointerId !== press.pointerId) return;
    if (press.longPressed) {
      suppressedClick = { index: press.index, until: performance.now() + 750 };
    }
    cancelPress();
  });

  window.addEventListener("pointercancel", event => {
    if (press && event.pointerId === press.pointerId) cancelPress();
  });

  window.addEventListener("blur", cancelPress);

  board.addEventListener("keydown", event => {
    const button = getCellButton(event);
    if (!button || finished()) return;
    const index = Number(button.dataset.index);
    const col = index % SIZE;
    let target = index;

    switch (event.key) {
      case "ArrowRight": if (col < SIZE - 1) target++; break;
      case "ArrowLeft": if (col > 0) target--; break;
      case "ArrowDown": if (index + SIZE < TOTAL) target += SIZE; break;
      case "ArrowUp": if (index - SIZE >= 0) target -= SIZE; break;
      case "f":
      case "F":
        event.preventDefault();
        if (!event.repeat) toggleFlag(index);
        return;
      default:
        return;
    }

    event.preventDefault();
    buttons[target].focus();
  });

  modes.forEach(button => {
    button.addEventListener("click", () => setMode(button.dataset.mode));
  });

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) cancelPress();
    else if (phase === "playing") updateClock();
  });

  function newGame() {
    stopClock();
    cancelPress();
    suppressedClick = null;
    statusKey = "";
    phase = "ready";
    openedCount = 0;
    flagCount = 0;
    elapsed = 0;
    timer.textContent = "00:00";
    timer.style.fontSize = "";
    setMode("reveal");

    cells = Array.from({ length: TOTAL }, () => ({
      mine: false, open: false, flagged: false, exploded: false, number: 0
    }));
    buttons = [];

    const fragment = document.createDocumentFragment();
    for (let index = 0; index < TOTAL; index++) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "cell";
      button.dataset.index = String(index);
      buttons.push(button);
      fragment.appendChild(button);
      renderCell(index);
    }
    board.replaceChildren(fragment);

    updateStats();
    setStatus("Reveal a tile to ignite the game.", "", "reveal");
    bestTime.textContent = best === null ? "--:--" : formatTime(best);
    if (publishScoreBtn) publishScoreBtn.hidden = true;
  }

  if (publishScoreBtn) {
    publishScoreBtn.addEventListener("click", async () => {
      const api = window.FireWispNip762;
      if (!api?.publishNip762Score) {
        setStatus("NIP-762 publisher unavailable.", "won", "trophy");
        return;
      }
      publishScoreBtn.disabled = true;
      publishScoreBtn.textContent = "Signing…";
      const res = await api.publishNip762Score({
        gameId: "firewisp-minefield",
        gameUrl: "https://arcade.firewisp.de/minefield/",
        score: elapsed,
        summary: `Cleared 9x9 Minefield in ${formatTime(elapsed)} (${elapsed}s)`,
        mode: "9x9",
        genre: "puzzle",
        sort: "asc",
        unit: "s",
      });
      if (res.ok) {
        publishScoreBtn.textContent = "✓ Published";
        setStatus(`Score published to ${res.relaysOk.length} Nostr relay(s) (NIP-762).`, "won", "trophy");
      } else {
        publishScoreBtn.disabled = false;
        publishScoreBtn.textContent = "⚡ Publish Score (NIP-762)";
        setStatus(res.error || "Could not publish NIP-762 score.", "won", "trophy");
      }
    });
  }

  restartButton.addEventListener("click", newGame);
  newGame();
})();
