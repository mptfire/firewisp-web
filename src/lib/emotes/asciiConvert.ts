/**
 * Curated raw ASCII emoticon table.
 * Deliberately excludes `B)` and `8)` so lettered/numbered lists never get corrupted.
 */
export const SAFE_ASCII_EMOTICON_MAP: Readonly<Record<string, string>> = {
  ':)': '🙂',
  ':-)': '🙂',
  ':(': '🙁',
  ':-(': '🙁',
  ':D': '😄',
  ':-D': '😄',
  ';)': '😉',
  ';-)': '😉',
  ':P': '😛',
  ':-P': '😛',
  ':p': '😛',
  ':-p': '😛',
  ':O': '😮',
  ':-O': '😮',
  ':o': '😮',
  ':-o': '😮',
  ':/': '😕',
  ':-/': '😕',
  ":'(": '😢',
  ":'-(": '😢',
  'B-)': '😎',
  '8-)': '😎',
  XD: '😆',
  xD: '😆',
  '<3': '❤️',
  '</3': '💔',
  '\\o/': '🙌',
}

// Protected spans that ASCII auto-conversion must NEVER touch
const PROTECTED_SPAN_RE =
  /```[\s\S]*?```|`[^`\n]+`|https?:\/\/\S+|wss?:\/\/\S+|mailto:\S+|nostr:(?:npub1|nprofile1|note1|nevent1|naddr1|nsec1)[a-z0-9]+/gi

export function isInsideCodeContext(text: string, index: number): boolean {
  const before = text.slice(0, index)
  const fenceCount = (before.match(/```/g) ?? []).length
  if (fenceCount % 2 === 1) return true

  const lastFence = before.lastIndexOf('```')
  const afterLastFence = lastFence === -1 ? before : before.slice(lastFence + 3)
  const lastNewline = afterLastFence.lastIndexOf('\n')
  const currentLine = lastNewline === -1 ? afterLastFence : afterLastFence.slice(lastNewline + 1)
  return (currentLine.match(/`/g) ?? []).length % 2 === 1
}

function isIndexProtected(text: string, start: number, end: number): boolean {
  if (isInsideCodeContext(text, start)) return true

  PROTECTED_SPAN_RE.lastIndex = 0
  let m: RegExpExecArray | null
  while ((m = PROTECTED_SPAN_RE.exec(text)) !== null) {
    if (start < m.index + m[0].length && end > m.index) return true
  }
  return false
}

/**
 * Live-typing helper: called when the user presses Space or Enter.
 * Converts ONLY the standalone whitespace-delimited ASCII emoticon immediately
 * before `cursorPos`, returning the updated text, new cursor offset, and undo metadata.
 */
export function convertAsciiBeforeCursor(
  text: string,
  cursorPos: number,
): {
  changed: boolean
  text: string
  cursorPos: number
  replacedAscii?: string
  replacement?: string
  tokenStart?: number
} {
  if (cursorPos <= 0 || cursorPos > text.length) {
    return { changed: false, text, cursorPos }
  }

  let tokenStart = cursorPos
  while (tokenStart > 0 && !/\s/.test(text[tokenStart - 1])) {
    tokenStart--
  }

  const token = text.slice(tokenStart, cursorPos)
  const replacement = SAFE_ASCII_EMOTICON_MAP[token]
  if (!replacement) {
    return { changed: false, text, cursorPos }
  }

  // Must not be followed immediately by non-whitespace (mid-word edit guard)
  if (cursorPos < text.length && !/\s/.test(text[cursorPos])) {
    return { changed: false, text, cursorPos }
  }

  if (isIndexProtected(text, tokenStart, cursorPos)) {
    return { changed: false, text, cursorPos }
  }

  const nextText = text.slice(0, tokenStart) + replacement + text.slice(cursorPos)
  const nextCursor = tokenStart + replacement.length

  return {
    changed: true,
    text: nextText,
    cursorPos: nextCursor,
    replacedAscii: token,
    replacement,
    tokenStart,
  }
}

/**
 * Batch-safe converter utility (never called automatically on publish so Backspace undo stays WYSIWYG).
 */
export function convertSafeAsciiText(input: string): string {
  if (!input) return input

  let out = ''
  let lastIndex = 0
  PROTECTED_SPAN_RE.lastIndex = 0

  const transformSegment = (segment: string): string =>
    segment.replace(/(^|\s)(\S+)(?=\s|$)/g, (full, lead: string, token: string) => {
      const mapped = SAFE_ASCII_EMOTICON_MAP[token]
      return mapped ? `${lead}${mapped}` : full
    })

  let match: RegExpExecArray | null
  while ((match = PROTECTED_SPAN_RE.exec(input)) !== null) {
    if (match.index > lastIndex) {
      out += transformSegment(input.slice(lastIndex, match.index))
    }
    out += match[0]
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < input.length) {
    out += transformSegment(input.slice(lastIndex))
  }

  return out
}
