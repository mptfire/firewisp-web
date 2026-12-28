// Shared NIP-762 (kind:30762) player-signed score publisher for Fire Wisp Arcade.
// Zero dependencies, NIP-07 opt-in only (never touches private keys), raw WebSocket publish.

const PUBLISH_RELAYS = [
  'wss://relay.firewisp.de',
  'wss://relay.gamestr.io',
  'wss://relay.damus.io',
];

function sendEventToRelay(url, event, timeoutMs = 5500) {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { ws.close(); } catch {}
      resolve({ url, ok });
    };
    let ws;
    const timer = setTimeout(() => finish(false), timeoutMs);
    try {
      ws = new WebSocket(url);
    } catch {
      finish(false);
      return;
    }
    ws.onopen = () => {
      try { ws.send(JSON.stringify(['EVENT', event])); } catch { finish(false); }
    };
    ws.onmessage = (msg) => {
      try {
        const data = JSON.parse(String(msg.data));
        if (Array.isArray(data) && data[0] === 'OK' && data[1] === event.id) {
          finish(Boolean(data[2]));
        }
      } catch {}
    };
    ws.onerror = () => finish(false);
    ws.onclose = () => finish(false);
  });
}

export function hasNip07Signer() {
  return Boolean(
    typeof window !== 'undefined' &&
    window.nostr &&
    typeof window.nostr.getPublicKey === 'function' &&
    typeof window.nostr.signEvent === 'function'
  );
}

export async function publishNip762Score({
  gameId,
  gameUrl,
  score,
  summary,
  mode = 'standard',
  genre = 'arcade',
  sort = 'desc',
  unit = '',
}) {
  if (!hasNip07Signer()) {
    return {
      ok: false,
      relaysOk: [],
      relaysFailed: [...PUBLISH_RELAYS],
      error: 'No NIP-07 browser extension found.',
    };
  }
  const numScore = Number(score);
  if (!Number.isFinite(numScore) || numScore < 0) {
    return {
      ok: false,
      relaysOk: [],
      relaysFailed: [...PUBLISH_RELAYS],
      error: 'Invalid score value.',
    };
  }
  try {
    const pubkey = String(await window.nostr.getPublicKey()).trim().toLowerCase();
    if (!/^[a-f0-9]{64}$/.test(pubkey)) {
      throw new Error('Invalid public key returned by signer.');
    }
    const cleanMode = String(mode || 'standard').trim().toLowerCase().slice(0, 32) || 'standard';
    const dTag = `${gameId}:${pubkey}:${cleanMode}`;
    const tags = [
      ['d', dTag],
      ['game', gameId],
      ['i', gameUrl],
      ['k', 'web'],
      ['score', String(Math.round(numScore))],
      ['p', pubkey],
      ['mode', cleanMode],
      ['state', 'active'],
      ['t', genre],
      ['alt', `${gameId} (${cleanMode}): ${summary}`],
    ];
    if (sort === 'asc') tags.push(['sort', 'asc']);
    if (unit) tags.push(['unit', unit]);

    const draft = {
      kind: 30762,
      created_at: Math.floor(Date.now() / 1000),
      content: `${summary} — player-signed via arcade.firewisp.de`,
      tags,
    };
    const signed = await window.nostr.signEvent(draft);
    const settled = await Promise.all(PUBLISH_RELAYS.map((u) => sendEventToRelay(u, signed)));
    const relaysOk = settled.filter((r) => r.ok).map((r) => r.url);
    const relaysFailed = settled.filter((r) => !r.ok).map((r) => r.url);
    return {
      ok: relaysOk.length > 0,
      eventId: signed.id,
      relaysOk,
      relaysFailed,
      error: relaysOk.length === 0 ? 'No relay accepted the score.' : undefined,
    };
  } catch (err) {
    return {
      ok: false,
      relaysOk: [],
      relaysFailed: [...PUBLISH_RELAYS],
      error: err instanceof Error ? err.message : 'Score publish cancelled.',
    };
  }
}

if (typeof window !== 'undefined') {
  window.FireWispNip762 = { hasNip07Signer, publishNip762Score };
}
