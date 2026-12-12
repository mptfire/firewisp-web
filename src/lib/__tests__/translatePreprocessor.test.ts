import { describe, expect, it } from 'vitest';
import {
  stripForDetection,
  translateBatchPreservingNostrTokens,
  translatePreservingNostrTokens,
} from '../translate/preprocessor';

describe('NostrTextPreprocessor', () => {
  it('strips nostr URIs, URLs, bare bech32, hashtags, :fw_*: emotes, custom emojis, and Unicode emojis for detection', () => {
    const raw =
      'nostr:npub1qqqqqqqqqqqqqqqqqqqqqqqqqqq https://firewisp.de/test :fw_fire_gg: :custom_emoji: 🔥 #nostr Hallo Welt';
    expect(stripForDetection(raw)).toBe('Hallo Welt');
  });

  it('returns blank string when only tokens exist', () => {
    expect(stripForDetection('https://firewisp.de :fw_wisp: #bitcoin 🚀')).toBe('');
  });

  it('preserves leading/trailing tokens and masks inline :fw_*: and URLs verbatim', async () => {
    const input = 'nostr:npub1abc123 Check :fw_fire: and https://firewisp.de/?a=$1 today #nostr';
    const seen: string[] = [];
    const result = await translatePreservingNostrTokens(input, async (chunk) => {
      seen.push(chunk);
      return chunk.replace('Check', 'Prüfe').replace('and', 'und').replace('today', 'heute');
    });

    expect(seen).toEqual(['Check WTOK0X and WTOK1X today']);
    expect(result).toBe('nostr:npub1abc123 Prüfe :fw_fire: und https://firewisp.de/?a=$1 heute #nostr');
  });

  it('restores tokens even if NMT inserts whitespace or changes casing in placeholder', async () => {
    const input = 'Hello :fw_wisp_cool: friend';
    const result = await translatePreservingNostrTokens(input, async () => 'Hallo w t o k 0 x Freund');
    expect(result).toBe('Hallo :fw_wisp_cool: Freund');
  });

  it('appends dropped tokens at the end instead of losing them', async () => {
    const input = 'Look at :fw_ember: right now';
    const result = await translatePreservingNostrTokens(input, async () => 'Schau jetzt');
    expect(result).toBe('Schau jetzt :fw_ember:');
  });

  it('passes through lines with only tokens/punctuation without invoking translator', async () => {
    const input = '  :fw_gg: 🔥\nHola mundo\nhttps://firewisp.de';
    let calls = 0;
    const result = await translateBatchPreservingNostrTokens(input, async (chunks) => {
      calls++;
      expect(chunks).toEqual(['Hola mundo']);
      return ['Hello world'];
    });
    expect(calls).toBe(1);
    expect(result).toBe('  :fw_gg: 🔥\nHello world\nhttps://firewisp.de');
  });

  it('preserves multi-codepoint Unicode emoji inline', async () => {
    const input = 'Great work 🔥👍 everyone';
    const result = await translatePreservingNostrTokens(input, async (c) =>
      c.replace('Great work', 'Tolle Arbeit').replace('everyone', 'alle')
    );
    expect(result).toBe('Tolle Arbeit 🔥👍 alle');
  });
});
