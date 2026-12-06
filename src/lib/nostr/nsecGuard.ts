/**
 * Prevents accidentally pasting or posting raw Nostr secret keys (nsec1...) in public
 * note composers, live stream chats, or direct messages.
 */
export const NSEC_PATTERN = /\bnsec1[02-9ac-hj-np-z]{20,}\b/i

export const NSEC_BLOCK_MESSAGE =
  'Blocked pasting a private key (nsec1…). Never post or send your private key.'

/** Returns true if `text` contains a Bech32 `nsec1...` secret key token. */
export function containsNsecSecret(text: string): boolean {
  return typeof text === 'string' && NSEC_PATTERN.test(text)
}
