export const browser = {
  load: (key) => localStorage.getItem(key),
  save: (key, val) => localStorage.setItem(key, val),
  get key() {
    return window.nostr?.getPublicKey
      ? () => window.nostr.getPublicKey()
      : undefined;
  },
};
