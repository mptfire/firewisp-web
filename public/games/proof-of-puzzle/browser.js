import { mount } from "./game.js";
export function boot(root, embedded = false) {
  const key = "firewisp:proof-of-puzzle:v1";
  return mount(root, {
    embedded,
    flame: new URL("./icon.svg", import.meta.url).href,
    load() {
      try {
        return localStorage.getItem(key);
      } catch {}
    },
    save(v) {
      try {
        localStorage.setItem(key, v);
      } catch {}
    },
    copy:
      embedded && window.napp?.utils?.copyText
        ? (text) => window.napp.utils.copyText(text)
        : null,
    share:
      embedded && window.napp?.utils?.publish && window.nostr?.signEvent
        ? async (content) => {
            const event = await window.nostr.signEvent({
              kind: 1,
              tags: [],
              content,
              created_at: Math.floor(Date.now() / 1000),
            });
            const result = await window.napp.utils.publish(event);
            if (!result.published) throw Error("Not shared");
          }
        : null,
    identity: window.nostr?.getPublicKey
      ? () => window.nostr.getPublicKey()
      : null,
  });
}
