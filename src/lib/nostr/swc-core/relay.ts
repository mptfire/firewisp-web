// Vendored client-side subset of @scruple/swc-core (Steve/scrapper-wallet main @ a97d466, MIT).
// Keep in sync with packages/swc-core/src — see scrapper-wallet Phase 3 handover.
/**
 * Per-relay independent WebSocket pool (swc-spec §2.1: "wallets and clients
 * MUST operate per-relay independently so one dead relay cannot stall
 * requests"). Each relay connects and reconnects on its own; a failure on one
 * relay never blocks publish, subscribe or responses on the others.
 */
import { Relay } from "nostr-tools/relay";
import type { Event, Filter } from "nostr-tools";

export interface RelayPoolHandle {
  /** Publish to every connected relay; resolves with the number of accepts. */
  publish(evt: Event): Promise<number>;
  /** Subscribe on every relay (and future connected relays). Returns an unsubscribe fn. */
  subscribe(filter: Filter, onEvent: (evt: Event, relayUrl: string) => void): () => void;
  close(): void;
}

export interface RelayPoolOptions {
  reconnectDelayMs?: number;
  connectTimeoutMs?: number;
  /** Per-relay publish timeout; one hanging relay never stalls the others (default 5 s). */
  publishTimeoutMs?: number;
}

/** Resolve a promise or reject after timeoutMs (exported for tests). */
export function settleWithTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out after ${timeoutMs} ms`)), timeoutMs);
    promise.then(
      (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(timer);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

interface RelaySubLike {
  close(reason?: string): void;
}

interface ActiveSub {
  filter: Filter;
  onEvent: (evt: Event, relayUrl: string) => void;
  closers: Map<string, RelaySubLike>;
}

export function createIndependentRelayPool(
  urls: string[],
  options: RelayPoolOptions = {},
): RelayPoolHandle {
  const reconnectDelayMs = options.reconnectDelayMs ?? 5_000;
  const connectTimeoutMs = options.connectTimeoutMs ?? 8_000;
  const publishTimeoutMs = options.publishTimeoutMs ?? 5_000;
  const uniqueUrls = [...new Set(urls)];
  let closed = false;
  const relays = new Map<string, Relay>();
  const connecting = new Set<string>();
  const reconnectTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const activeSubs = new Set<ActiveSub>();
  let waiters: Array<() => void> = [];

  function notifyWaiters(): void {
    const pending = waiters;
    waiters = [];
    for (const resolve of pending) resolve();
  }

  function attachSubscription(relay: Relay, url: string, sub: ActiveSub): void {
    try {
      const s = relay.subscribe([sub.filter], {
        onevent: (evt: Event) => sub.onEvent(evt, url),
      });
      sub.closers.set(url, s as unknown as RelaySubLike);
    } catch {
      // A broken subscription on one relay must not affect the others.
    }
  }

  function scheduleReconnect(url: string): void {
    if (closed || reconnectTimers.has(url)) return;
    const timer = setTimeout(() => {
      reconnectTimers.delete(url);
      void connectOne(url);
    }, reconnectDelayMs);
    reconnectTimers.set(url, timer);
  }

  async function connectOne(url: string): Promise<void> {
    if (closed || relays.has(url) || connecting.has(url)) return;
    connecting.add(url);
    try {
      const relay = await Relay.connect(url, {
        enableReconnect: false,
        timeout: connectTimeoutMs,
      });
      if (closed) {
        try {
          relay.close();
        } catch {
          /* ignore */
        }
        return;
      }
      relays.set(url, relay);
      relay.onclose = () => {
        if (relays.get(url) === relay) relays.delete(url);
        if (closed) return;
        for (const sub of activeSubs) sub.closers.delete(url);
        scheduleReconnect(url);
      };
      for (const sub of activeSubs) attachSubscription(relay, url, sub);
    } catch {
      if (!closed) scheduleReconnect(url);
    } finally {
      connecting.delete(url);
      if (relays.size > 0 || connecting.size === 0) notifyWaiters();
    }
  }

  for (const url of uniqueUrls) void connectOne(url);

  return {
    async publish(evt: Event): Promise<number> {
      if (closed) throw new Error("SWC relay pool is closed");
      if (relays.size === 0) {
        if (connecting.size === 0 && reconnectTimers.size === 0) {
          throw new Error("No connected SWC relays");
        }
        await new Promise<void>((resolve) => {
          let settled = false;
          const finish = (): void => {
            if (settled) return;
            settled = true;
            resolve();
          };
          waiters.push(finish);
          setTimeout(finish, connectTimeoutMs + 2_000);
        });
      }
      const targets = [...relays.values()];
      if (targets.length === 0) throw new Error("No connected SWC relays");
      const settled = await Promise.allSettled(
        targets.map((rl) => settleWithTimeout(rl.publish(evt), publishTimeoutMs)),
      );
      const ok = settled.filter((r) => r.status === "fulfilled").length;
      if (ok === 0) throw new Error("Failed to publish SWC event to any relay");
      return ok;
    },

    subscribe(filter: Filter, onEvent: (evt: Event, relayUrl: string) => void): () => void {
      const sub: ActiveSub = { filter, onEvent, closers: new Map() };
      activeSubs.add(sub);
      for (const [url, relay] of relays) attachSubscription(relay, url, sub);
      return () => {
        activeSubs.delete(sub);
        for (const closer of sub.closers.values()) {
          try {
            closer.close("unsubscribed");
          } catch {
            /* ignore */
          }
        }
        sub.closers.clear();
      };
    },

    close(): void {
      closed = true;
      for (const timer of reconnectTimers.values()) clearTimeout(timer);
      reconnectTimers.clear();
      for (const relay of relays.values()) {
        try {
          relay.close();
        } catch {
          /* ignore */
        }
      }
      relays.clear();
      for (const sub of activeSubs) sub.closers.clear();
      activeSubs.clear();
      notifyWaiters();
    },
  };
}
