import { isInsideCodeContext } from './asciiConvert'
import type { EmoteDef } from './catalog'

export interface ShortcodeTrigger {
  query: string
  startIndex: number
  endIndex: number
}

const VALID_TRIGGER_QUERY_RE = /^[a-zA-Z0-9_-]{1,32}$/

/**
 * Detects an active `:shortcode` autocomplete trigger at `cursorPos`.
 * Requires start-of-string, whitespace, or `(` / `[` immediately before `:`
 * and skips fenced or inline code contexts.
 */
export function detectShortcodeTrigger(
  text: string,
  cursorPos: number,
  minChars = 2,
): ShortcodeTrigger | null {
  if (cursorPos < minChars + 1 || cursorPos > text.length) return null

  let i = cursorPos - 1
  while (i >= 0) {
    const ch = text[i]
    if (ch === ':') break
    if (/\s/.test(ch)) return null
    i--
  }

  if (i < 0 || text[i] !== ':') return null

  if (i > 0 && !/[\s([]/.test(text[i - 1])) {
    return null
  }

  if (isInsideCodeContext(text, i)) {
    return null
  }

  const query = text.slice(i + 1, cursorPos)
  if (query.length < minChars || !VALID_TRIGGER_QUERY_RE.test(query)) {
    return null
  }

  return { query, startIndex: i, endIndex: cursorPos }
}

/**
 * Inserts a custom `:shortcode:` token or Unicode emoji glyph with a clean trailing
 * space when not already followed by whitespace.
 */
export function applyEmoteInsertion(
  text: string,
  startIndex: number,
  endIndex: number,
  emote: EmoteDef,
): { text: string; cursorPos: number } {
  const token = emote.kind === 'custom' ? `:${emote.shortcode}:` : emote.unicode
  const needsTrailingSpace = endIndex >= text.length || !/\s/.test(text[endIndex])
  const insertion = needsTrailingSpace ? `${token} ` : token

  const nextText = text.slice(0, startIndex) + insertion + text.slice(endIndex)
  return {
    text: nextText,
    cursorPos: startIndex + insertion.length,
  }
}
