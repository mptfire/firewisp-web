import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ALL_EMOTES,
  FIREWISP_EMOTES,
  searchAllEmotes,
  UNICODE_EMOTES,
  userPacksToEmoteDefs,
  type EmoteDef,
} from '../lib/emotes/catalog'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'
import { convertAsciiBeforeCursor } from '../lib/emotes/asciiConvert'
import {
  applyEmoteInsertion,
  detectShortcodeTrigger,
  type ShortcodeTrigger,
} from '../lib/emotes/autocomplete'

export const RECENT_EMOTES_STORAGE_KEY = 'firewisp_recent_emotes_v1'
export const MAX_RECENT_EMOTES = 16

const EMOTE_BY_KEY = new Map<string, EmoteDef>(
  ALL_EMOTES.map((e) => [e.shortcode.toLowerCase(), e]),
)

export function loadRecentEmotes(): EmoteDef[] {
  if (typeof localStorage === 'undefined') return []
  try {
    const raw = localStorage.getItem(RECENT_EMOTES_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    const resolved: EmoteDef[] = []
    for (const key of parsed) {
      if (typeof key !== 'string') continue
      const normalized = key.startsWith('unicode:') ? key.slice('unicode:'.length) : key
      const emote = EMOTE_BY_KEY.get(normalized.toLowerCase())
      if (emote) resolved.push(emote)
      if (resolved.length >= MAX_RECENT_EMOTES) break
    }
    return resolved
  } catch {
    return []
  }
}

export function recordRecentEmote(emote: EmoteDef): EmoteDef[] {
  const key = emote.shortcode.toLowerCase()
  const existing = loadRecentEmotes().filter((e) => e.shortcode.toLowerCase() !== key)
  const next = [emote, ...existing].slice(0, MAX_RECENT_EMOTES)
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(
        RECENT_EMOTES_STORAGE_KEY,
        JSON.stringify(next.map((e) => e.shortcode.toLowerCase())),
      )
    } catch {
      // Ignore private-browsing / quota errors
    }
  }
  return next
}

/** Call inside useNostrStore.resetUserState() for strict account-switch isolation */
export function clearRecentEmotes(): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(RECENT_EMOTES_STORAGE_KEY)
  } catch {
    // Ignore storage errors
  }
}

interface AsciiUndoSnapshot {
  tokenStart: number
  expectedCursor: number
  replacementWithDelim: string
  originalWithDelim: string
}

export interface UseEmoteInputOptions<
  T extends HTMLTextAreaElement | HTMLInputElement = HTMLTextAreaElement,
> {
  value: string
  onChange: (nextValue: string) => void
  inputRef: React.RefObject<T | null>
  asciiConvertEnabled?: boolean
  submitOnEnter?: boolean
  maxSuggestions?: number
  onExtraKeyDown?: (e: React.KeyboardEvent<T>) => void
}

export interface UseEmoteInputResult<
  T extends HTMLTextAreaElement | HTMLInputElement = HTMLTextAreaElement,
> {
  pickerOpen: boolean
  openPicker: () => void
  closePicker: () => void
  togglePicker: () => void
  recentEmotes: EmoteDef[]
  autocompleteOpen: boolean
  autocompleteQuery: string
  autocompleteResults: EmoteDef[]
  autocompleteActiveIndex: number
  setAutocompleteActiveIndex: (index: number) => void
  selectAutocompleteEmote: (emote: EmoteDef) => void
  insertEmote: (emote: EmoteDef) => void
  inputProps: {
    onChange: (e: React.ChangeEvent<T>) => void
    onKeyDown: (e: React.KeyboardEvent<T>) => void
    onSelect: (e: React.SyntheticEvent<T>) => void
    onClick: (e: React.MouseEvent<T>) => void
  }
}

export function useEmoteInput<
  T extends HTMLTextAreaElement | HTMLInputElement = HTMLTextAreaElement,
>(options: UseEmoteInputOptions<T>): UseEmoteInputResult<T> {
  const {
    value,
    onChange,
    inputRef,
    asciiConvertEnabled = true,
    submitOnEnter = false,
    maxSuggestions = 8,
    onExtraKeyDown,
  } = options

  const [pickerOpen, setPickerOpen] = useState(false)
  const [recentEmotes, setRecentEmotes] = useState<EmoteDef[]>(() => loadRecentEmotes())
  const [trigger, setTrigger] = useState<ShortcodeTrigger | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)

  const emotePackStandardEnabled = useSettingsStore((s) => s.emotePackStandardEnabled)
  const emotePackFireWispEnabled = useSettingsStore((s) => s.emotePackFireWispEnabled)
  const emotePackUserNip30Enabled = useSettingsStore((s) => s.emotePackUserNip30Enabled)
  const userEmojiPacks = useNostrStore((s) => s.userEmojiPacks)

  const dismissedTriggerStartRef = useRef<number | null>(null)
  const lastSelectionRef = useRef<{ start: number; end: number }>({
    start: value.length,
    end: value.length,
  })
  const lastAsciiUndoRef = useRef<AsciiUndoSnapshot | null>(null)

  const autocompletePool = useMemo<readonly EmoteDef[]>(() => {
    const userDefs = emotePackUserNip30Enabled ? userPacksToEmoteDefs(userEmojiPacks) : []
    return [
      ...(emotePackFireWispEnabled ? FIREWISP_EMOTES : []),
      ...userDefs,
      ...(emotePackStandardEnabled ? UNICODE_EMOTES : []),
    ]
  }, [
    emotePackFireWispEnabled,
    emotePackStandardEnabled,
    emotePackUserNip30Enabled,
    userEmojiPacks,
  ])

  const autocompleteResults = useMemo(
    () => (trigger ? searchAllEmotes(trigger.query, autocompletePool, maxSuggestions) : []),
    [trigger, autocompletePool, maxSuggestions],
  )

  const autocompleteOpen = Boolean(trigger && autocompleteResults.length > 0)

  useEffect(() => {
    setActiveIndex(0)
  }, [trigger?.query])

  useEffect(() => {
    if (value.length === 0) {
      lastSelectionRef.current = { start: 0, end: 0 }
      lastAsciiUndoRef.current = null
      dismissedTriggerStartRef.current = null
      setTrigger(null)
    }
  }, [value])

  const restoreCaret = useCallback(
    (pos: number) => {
      lastSelectionRef.current = { start: pos, end: pos }
      requestAnimationFrame(() => {
        const el = inputRef.current
        if (!el) return
        el.focus()
        try {
          el.setSelectionRange(pos, pos)
        } catch {
          // Ignore inputs without selection support
        }
      })
    },
    [inputRef],
  )

  const syncTrigger = useCallback((nextText: string, cursorPos: number) => {
    const detected = detectShortcodeTrigger(nextText, cursorPos)
    if (!detected) {
      dismissedTriggerStartRef.current = null
      setTrigger(null)
      return
    }
    if (dismissedTriggerStartRef.current === detected.startIndex) {
      setTrigger(null)
      return
    }
    dismissedTriggerStartRef.current = null
    setTrigger(detected)
  }, [])

  const syncSelectionFromEl = useCallback(
    (el: T | null, currentText: string) => {
      if (!el) return
      const start = el.selectionStart ?? currentText.length
      const end = el.selectionEnd ?? start
      lastSelectionRef.current = { start, end }
      if (start === end) {
        syncTrigger(currentText, start)
      } else {
        setTrigger(null)
      }
    },
    [syncTrigger],
  )

  const selectAutocompleteEmote = useCallback(
    (emote: EmoteDef) => {
      if (!trigger) return
      const { text: nextText, cursorPos } = applyEmoteInsertion(
        value,
        trigger.startIndex,
        trigger.endIndex,
        emote,
      )
      lastAsciiUndoRef.current = null
      dismissedTriggerStartRef.current = null
      setTrigger(null)
      setRecentEmotes(recordRecentEmote(emote))
      onChange(nextText)
      restoreCaret(cursorPos)
    },
    [onChange, restoreCaret, trigger, value],
  )

  const insertEmote = useCallback(
    (emote: EmoteDef) => {
      const el = inputRef.current
      const rawStart = el?.selectionStart ?? lastSelectionRef.current.start
      const rawEnd = el?.selectionEnd ?? lastSelectionRef.current.end
      const start = Math.max(0, Math.min(rawStart, value.length))
      const end = Math.max(start, Math.min(rawEnd, value.length))

      const { text: nextText, cursorPos } = applyEmoteInsertion(value, start, end, emote)
      lastAsciiUndoRef.current = null
      dismissedTriggerStartRef.current = null
      setTrigger(null)
      setPickerOpen(false)
      setRecentEmotes(recordRecentEmote(emote))
      onChange(nextText)
      restoreCaret(cursorPos)
    },
    [inputRef, onChange, restoreCaret, value],
  )

  const handleChange = useCallback(
    (e: React.ChangeEvent<T>) => {
      const nextVal = e.target.value
      const cursor = e.target.selectionStart ?? nextVal.length
      lastSelectionRef.current = { start: cursor, end: cursor }
      lastAsciiUndoRef.current = null
      onChange(nextVal)
      syncTrigger(nextVal, cursor)
    },
    [onChange, syncTrigger],
  )

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<T>) => {
      if (autocompleteOpen) {
        if (e.key === 'ArrowDown') {
          e.preventDefault()
          setActiveIndex((prev) => (prev + 1) % autocompleteResults.length)
          return
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault()
          setActiveIndex(
            (prev) => (prev - 1 + autocompleteResults.length) % autocompleteResults.length,
          )
          return
        }
        if (e.key === 'Enter' || e.key === 'Tab') {
          const chosen = autocompleteResults[activeIndex]
          if (chosen) {
            e.preventDefault()
            selectAutocompleteEmote(chosen)
          }
          return
        }
        if (e.key === 'Escape') {
          e.preventDefault()
          dismissedTriggerStartRef.current = trigger?.startIndex ?? null
          setTrigger(null)
          return
        }
      }

      const el = e.currentTarget
      const selStart = el.selectionStart ?? value.length
      const selEnd = el.selectionEnd ?? selStart
      const isCollapsed = selStart === selEnd

      if (e.key === 'Backspace' && isCollapsed && lastAsciiUndoRef.current) {
        const snap = lastAsciiUndoRef.current
        if (
          selStart === snap.expectedCursor &&
          value.slice(snap.tokenStart, snap.expectedCursor) === snap.replacementWithDelim
        ) {
          e.preventDefault()
          const reverted =
            value.slice(0, snap.tokenStart) +
            snap.originalWithDelim +
            value.slice(snap.expectedCursor)
          const nextCursor = snap.tokenStart + snap.originalWithDelim.length
          lastAsciiUndoRef.current = null
          onChange(reverted)
          restoreCaret(nextCursor)
          return
        }
      }

      const isPlainSpace = e.key === ' ' && !e.ctrlKey && !e.metaKey && !e.altKey
      const isMultilineEnter =
        e.key === 'Enter' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        el.tagName === 'TEXTAREA' &&
        (!submitOnEnter || e.shiftKey)

      if (asciiConvertEnabled && isCollapsed && (isPlainSpace || isMultilineEnter)) {
        const res = convertAsciiBeforeCursor(value, selStart)
        if (res.changed && res.replacedAscii && res.replacement && res.tokenStart !== undefined) {
          e.preventDefault()
          const delim = isPlainSpace ? ' ' : '\n'
          const nextText =
            res.text.slice(0, res.cursorPos) + delim + res.text.slice(res.cursorPos)
          const nextCursor = res.cursorPos + delim.length

          lastAsciiUndoRef.current = {
            tokenStart: res.tokenStart,
            expectedCursor: nextCursor,
            replacementWithDelim: res.replacement + delim,
            originalWithDelim: res.replacedAscii + delim,
          }

          setTrigger(null)
          onChange(nextText)
          restoreCaret(nextCursor)
          return
        }
      }

      if (e.key !== 'Shift' && e.key !== 'Control' && e.key !== 'Meta' && e.key !== 'Alt') {
        lastAsciiUndoRef.current = null
      }

      onExtraKeyDown?.(e)
    },
    [
      activeIndex,
      asciiConvertEnabled,
      autocompleteOpen,
      autocompleteResults,
      onChange,
      onExtraKeyDown,
      restoreCaret,
      selectAutocompleteEmote,
      submitOnEnter,
      trigger?.startIndex,
      value,
    ],
  )

  const handleSelect = useCallback(
    (e: React.SyntheticEvent<T>) => {
      syncSelectionFromEl(e.currentTarget, e.currentTarget.value)
    },
    [syncSelectionFromEl],
  )

  const handleClick = useCallback(
    (e: React.MouseEvent<T>) => {
      lastAsciiUndoRef.current = null
      syncSelectionFromEl(e.currentTarget, e.currentTarget.value)
    },
    [syncSelectionFromEl],
  )

  const openPicker = useCallback(() => {
    setRecentEmotes(loadRecentEmotes())
    setPickerOpen(true)
  }, [])

  const closePicker = useCallback(() => setPickerOpen(false), [])

  const togglePicker = useCallback(() => {
    setPickerOpen((prev) => {
      if (!prev) setRecentEmotes(loadRecentEmotes())
      return !prev
    })
  }, [])

  return {
    pickerOpen,
    openPicker,
    closePicker,
    togglePicker,
    recentEmotes,
    autocompleteOpen,
    autocompleteQuery: trigger?.query ?? '',
    autocompleteResults,
    autocompleteActiveIndex: activeIndex,
    setAutocompleteActiveIndex: setActiveIndex,
    selectAutocompleteEmote,
    insertEmote,
    inputProps: {
      onChange: handleChange,
      onKeyDown: handleKeyDown,
      onSelect: handleSelect,
      onClick: handleClick,
    },
  }
}
