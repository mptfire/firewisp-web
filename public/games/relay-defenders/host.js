import { mount } from "./game.js";
export function web(el) {
  return mount(el, {
    /* WEB_ONLY */
    masthead: (tools) =>
      `<header><div><div class="logo"><i></i>Firewisp <b>ARCADE</b></div>${tools}</div></header>`,
    /* END_WEB_ONLY */
    get: (key) => localStorage.getItem("relay:" + key),
    set: (key, value) => localStorage.setItem("relay:" + key, value),
    identity: window.nostr?.getPublicKey
      ? () => window.nostr.getPublicKey()
      : null,
  });
}
