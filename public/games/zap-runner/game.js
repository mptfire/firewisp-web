import { mount } from "./shell.js";
export function boot(el, site = true) {
  const key = "firewisp-zap-runner";
  return mount(el, {
    site,
    load() {
      try {
        return JSON.parse(localStorage.getItem(key));
      } catch {}
    },
    save(data) {
      try {
        localStorage.setItem(key, JSON.stringify(data));
      } catch {}
    },
    identity: window.nostr?.getPublicKey
      ? () => window.nostr.getPublicKey()
      : null,
  });
}
if (document.querySelector("#root[data-auto]"))
  boot(
    document.querySelector("#root"),
    document.body.hasAttribute("data-site"),
  );
