/**
 * Strips or protects Nostr-specific tokens (URLs, nostr: bech32 mentions/quotes,
 * bare bech32 entities, hashtags, custom NIP-30 / :fw_*: emote shortcodes, and
 * Unicode emoji sequences) around offline language detection and NMT.
 *
 * Ported from wisp @ v1.3.12 NostrTextPreprocessor.kt with web :fw_*: and
 * Unicode emoji protection.
 */

const NOSTR_URI_PATTERN = String.raw`nostr:(?:npub|nprofile|note|nevent|naddr|nsec)1[0-9a-zA-Z]+`;
const BARE_BECH32_PATTERN = String.raw`\b(?:npub|nprofile|note|nevent|naddr)1[0-9a-z]{20,}\b`;
const URL_PATTERN = String.raw`https?://\S+`;
const FW_EMOTE_PATTERN = String.raw`(?<!\w):fw_[a-zA-Z0-9_+-]{1,60}:(?!\w)`;
const CUSTOM_EMOJI_PATTERN = String.raw`(?<!\w):[a-zA-Z0-9_+-]{2,40}:(?!\w)`;
const HASHTAG_PATTERN = String.raw`(?:^|(?<=\s))#[\p{L}\p{N}_-]+`;
const HASHTAG_INLINE_PATTERN = String.raw`#[\p{L}\p{N}_-]+`;
// Protect Unicode emoji sequences (excl. plain ASCII digits/#/*) so SentencePiece does not drop them
const UNICODE_EMOJI_PATTERN = String.raw`(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*(?:\p{Emoji_Modifier})?)`;

const NOSTR_URI_REGEX = new RegExp(NOSTR_URI_PATTERN, 'g');
const BARE_BECH32_REGEX = new RegExp(BARE_BECH32_PATTERN, 'g');
const URL_REGEX = new RegExp(URL_PATTERN, 'g');
const FW_EMOTE_REGEX = new RegExp(FW_EMOTE_PATTERN, 'g');
const CUSTOM_EMOJI_REGEX = new RegExp(CUSTOM_EMOJI_PATTERN, 'g');
const HASHTAG_REGEX = new RegExp(HASHTAG_PATTERN, 'gu');
const UNICODE_EMOJI_REGEX = new RegExp(UNICODE_EMOJI_PATTERN, 'gu');

const TOKEN_UNION = `(?:${NOSTR_URI_PATTERN}|${URL_PATTERN}|${BARE_BECH32_PATTERN}|${FW_EMOTE_PATTERN}|${CUSTOM_EMOJI_PATTERN}|${HASHTAG_INLINE_PATTERN}|${UNICODE_EMOJI_PATTERN})`;

export const MAX_PREPROCESS_LINE_CHARS = 8_000;

const NON_TRANSLATABLE_TOKEN_REGEX = new RegExp(TOKEN_UNION, 'gu');
const HAS_LETTER_REGEX = /\p{L}/u;

function escapeRegexChars(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function chooseSentinelPrefix(core: string): string {
  if (!/w\s*t\s*o\s*k/i.test(core)) return 'WTOK';
  const compactCore = core.replace(/\s+/g, '').toLowerCase();
  for (let n = 1; ; n++) {
    const prefix = `FWTK${n}_`;
    const spaced = new RegExp(prefix.split('').map(escapeRegexChars).join('\\s*'), 'i');
    if (!compactCore.includes(prefix.toLowerCase()) && !spaced.test(core)) {
      return prefix;
    }
  }
}

export interface PreparedLine {
  kind: 'passthrough' | 'translate';
  rawLine: string;
  leadingWhitespace: string;
  leadingPrefix: string;
  maskedCore: string;
  tokens: string[];
  sentinelPrefix?: string;
  trailingSuffix: string;
  trailingWhitespace: string;
}

export function stripForDetection(text: string): string {
  if (!text || text.trim().length === 0) return '';
  return text
    .replace(NOSTR_URI_REGEX, ' ')
    .replace(URL_REGEX, ' ')
    .replace(BARE_BECH32_REGEX, ' ')
    .replace(FW_EMOTE_REGEX, ' ')
    .replace(CUSTOM_EMOJI_REGEX, ' ')
    .replace(HASHTAG_REGEX, ' ')
    .replace(UNICODE_EMOJI_REGEX, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function prepareLineForTranslation(line: string): PreparedLine {
  if (!line || line.trim().length === 0 || line.length > MAX_PREPROCESS_LINE_CHARS) {
    return {
      kind: 'passthrough',
      rawLine: line,
      leadingWhitespace: '',
      leadingPrefix: '',
      maskedCore: '',
      tokens: [],
      trailingSuffix: '',
      trailingWhitespace: '',
    };
  }

  let leadLen = 0;
  while (leadLen < line.length && (line[leadLen] === ' ' || line[leadLen] === '\t')) {
    leadLen++;
  }
  const leadingWhitespace = line.slice(0, leadLen);

  let trailStart = line.length;
  while (trailStart > leadLen && (line[trailStart - 1] === ' ' || line[trailStart - 1] === '\t')) {
    trailStart--;
  }
  const trailingWhitespace = line.slice(trailStart);
  const body = line.slice(leadLen, trailStart);

  if (body.length === 0) {
    return {
      kind: 'passthrough',
      rawLine: line,
      leadingWhitespace,
      leadingPrefix: '',
      maskedCore: '',
      tokens: [],
      trailingSuffix: '',
      trailingWhitespace,
    };
  }

  // Linear single-pass boundary token scanning avoids nested-quantifier backtracking.
  const bodyMatches = Array.from(body.matchAll(NON_TRANSLATABLE_TOKEN_REGEX));
  let leadEnd = 0;
  for (const m of bodyMatches) {
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (body.slice(leadEnd, start).trim().length !== 0) break;
    leadEnd = end;
  }
  if (leadEnd > 0) {
    while (leadEnd < body.length && /\s/.test(body[leadEnd])) {
      leadEnd++;
    }
  }
  const leadingPrefix = body.slice(0, leadEnd);

  let suffixStart = body.length;
  for (let i = bodyMatches.length - 1; i >= 0; i--) {
    const m = bodyMatches[i];
    const start = m.index ?? 0;
    const end = start + m[0].length;
    if (start < leadEnd) break;
    if (body.slice(end, suffixStart).trim().length !== 0) break;
    suffixStart = start;
  }
  if (suffixStart < body.length) {
    while (suffixStart > leadEnd && /\s/.test(body[suffixStart - 1])) {
      suffixStart--;
    }
  }
  const trailingSuffix = body.slice(suffixStart);
  const core = body.slice(leadEnd, suffixStart);

  if (core.trim().length === 0 || !HAS_LETTER_REGEX.test(core)) {
    return {
      kind: 'passthrough',
      rawLine: line,
      leadingWhitespace,
      leadingPrefix,
      maskedCore: '',
      tokens: [],
      trailingSuffix,
      trailingWhitespace,
    };
  }

  const sentinelPrefix = chooseSentinelPrefix(core);
  const tokens: string[] = [];
  const maskedCore = core.replace(NON_TRANSLATABLE_TOKEN_REGEX, (match) => {
    const idx = tokens.length;
    tokens.push(match);
    return `${sentinelPrefix}${idx}X`;
  });

  return {
    kind: 'translate',
    rawLine: line,
    leadingWhitespace,
    leadingPrefix,
    maskedCore,
    tokens,
    sentinelPrefix,
    trailingSuffix,
    trailingWhitespace,
  };
}

export function restoreInlineTokens(
  text: string,
  tokens: string[],
  sentinelPrefix = 'WTOK',
): string {
  if (tokens.length === 0) return text;
  let out = text;
  const missing: string[] = [];
  const spacedPrefix = sentinelPrefix.split('').map(escapeRegexChars).join('\\s*');

  for (let idx = 0; idx < tokens.length; idx++) {
    const tok = tokens[idx];
    // Bounded fix: scan without \b — adjacent placeholders (WTOK0XWTOK1X) occur
    // when NMT collapses the whitespace separating two tokens, and \b fails
    // between the trailing X and the next prefix.
    const regex = new RegExp(`${spacedPrefix}\\s*${idx}\\s*X`, 'gi');
    if (regex.test(out)) {
      // Use function replacer so '$' in URLs/tokens is never interpreted as backreference
      out = out.replace(regex, () => tok);
    } else {
      missing.push(tok);
    }
  }

  if (missing.length > 0) {
    out = `${out} ${missing.join(' ')}`.trim();
  }
  return out;
}

export function reassembleLine(prepared: PreparedLine, translatedCore: string): string {
  if (prepared.kind === 'passthrough') return prepared.rawLine;
  const restored = restoreInlineTokens(
    translatedCore.trim(),
    prepared.tokens,
    prepared.sentinelPrefix,
  );
  return `${prepared.leadingWhitespace}${prepared.leadingPrefix}${restored}${prepared.trailingSuffix}${prepared.trailingWhitespace}`;
}

/**
 * Batch-friendly translation wrapper: prepares all lines, translates all prose
 * chunks in one batch (so pivot translation loads each model once per note),
 * then restores tokens and line breaks.
 */
export async function translateBatchPreservingNostrTokens(
  text: string,
  translateBatch: (chunks: string[]) => Promise<string[]>
): Promise<string> {
  if (!text || text.trim().length === 0) return text;
  const lines = text.split('\n');
  const prepared = lines.map(prepareLineForTranslation);

  const chunks: string[] = [];
  const chunkLineIndices: number[] = [];
  for (let i = 0; i < prepared.length; i++) {
    if (prepared[i].kind === 'translate') {
      chunks.push(prepared[i].maskedCore);
      chunkLineIndices.push(i);
    }
  }

  if (chunks.length === 0) return text;

  const translatedChunks = await translateBatch(chunks);
  if (translatedChunks.length !== chunks.length) {
    throw new Error(
      `Batch translation length mismatch: expected ${chunks.length}, got ${translatedChunks.length}`
    );
  }

  const outLines = prepared.map((p) => p.rawLine);
  for (let j = 0; j < chunkLineIndices.length; j++) {
    const lineIdx = chunkLineIndices[j];
    outLines[lineIdx] = reassembleLine(prepared[lineIdx], translatedChunks[j]);
  }
  return outLines.join('\n');
}

/**
 * Single-chunk convenience helper mirroring Android's translatePreservingNostrTokens.
 */
export async function translatePreservingNostrTokens(
  text: string,
  translateProse: (chunk: string) => Promise<string>
): Promise<string> {
  return translateBatchPreservingNostrTokens(text, async (chunks) => {
    const results: string[] = [];
    for (const chunk of chunks) {
      results.push(await translateProse(chunk));
    }
    return results;
  });
}
