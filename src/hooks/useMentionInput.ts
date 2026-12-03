import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  applyMentionInsertion,
  detectMentionTrigger,
  rankMentionCandidates,
  type MentionCandidate,
  type MentionTrigger,
} from '../lib/nostr/mentions'
import { searchProfiles, type ProfileSearchHit } from '../lib/nostr/profileSearch'
import { useNostrStore } from '../lib/store/useNostrStore'
import { useSettingsStore } from '../lib/store/useSettingsStore'

export interface UseMentionInputOptions<
  T extends HTMLTextAreaElement | HTMLInputElement = HTMLTextAreaElement,
> {
  value: string
  onChange: (nextValue: string) => void
  inputRef: React.RefObject<T | null>
  hostPubkey?: string
  chatterPubkeys?: readonly string[]
  followPubkeys?: readonly string[]
  excludePubkey?: string | null
  relayHints?: readonly string[]
  maxSuggestions?: number
}

export interface UseMentionInputResult<
  T extends HTMLTextAreaElement | HTMLInputElement = HTMLTextAreaElement,
> {
  isOpen: boolean
  query: string
  results: MentionCandidate[]
  activeIndex: number
  setActiveIndex: (index: number) => void
  selectCandidate: (candidate: MentionCandidate) => void
  syncFromText: (nextText: string, cursorPos: number) => void
  syncFromElement: (el: T | null, currentText: string) => void
  handleKeyDown: (e: React.KeyboardEvent<T>) => boolean
}

export function useMentionInput<
  T extends HTMLTextAreaElement | HTMLInputElement = HTMLTextAreaElement,
>(options: UseMentionInputOptions<T>): UseMentionInputResult<T> {
  const {
    value,
    onChange,
    inputRef,
    hostPubkey,
    chatterPubkeys,
    followPubkeys,
    excludePubkey,
    relayHints,
    maxSuggestions = 8,
  } = options

  const [trigger, setTrigger] = useState<MentionTrigger | null>(null)
  const [activeIndex, setActiveIndex] = useState(0)
  const [remoteHits, setRemoteHits] = useState<ProfileSearchHit[]>([])
  const dismissedStartRef = useRef<number | null>(null)

  const triggerQuery = trigger?.query ?? ''

  // Debounced NIP-50 lookup only when an active @query has >= 2 characters
  useEffect(() => {
    const clean = triggerQuery.trim()
    if (!trigger || clean.length < 2) {
      setRemoteHits([])
      return
    }
    let cancelled = false
    const timer = setTimeout(() => {
      const readRelays = useSettingsStore.getState().getReadRelays().slice(0, 6)
      void searchProfiles(clean, readRelays)
        .then((hits) => {
          if (!cancelled) setRemoteHits(hits)
        })
        .catch(() => {
          if (!cancelled) setRemoteHits([])
        })
    }, 250)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [trigger !== null, triggerQuery])

  const results = useMemo(() => {
    if (!trigger) return []
    const profiles = useNostrStore.getState().profiles
    return rankMentionCandidates({
      query: trigger.query,
      profiles,
      hostPubkey,
      chatterPubkeys,
      followPubkeys,
      excludePubkey,
      extraHits: remoteHits,
      limit: maxSuggestions,
    })
  }, [
    trigger,
    hostPubkey,
    chatterPubkeys,
    followPubkeys,
    excludePubkey,
    remoteHits,
    maxSuggestions,
  ])

  const isOpen = Boolean(trigger && results.length > 0)

  useEffect(() => {
    setActiveIndex(0)
  }, [trigger?.query])

  useEffect(() => {
    if (value.length === 0) {
      dismissedStartRef.current = null
      setTrigger(null)
      setRemoteHits([])
    }
  }, [value])

  const restoreCaret = useCallback(
    (pos: number) => {
      requestAnimationFrame(() => {
        const el = inputRef.current
        if (!el) return
        el.focus()
        try {
          el.setSelectionRange(pos, pos)
        } catch {
          // ignore inputs without selection support
        }
      })
    },
    [inputRef],
  )

  const syncFromText = useCallback((nextText: string, cursorPos: number) => {
    const detected = detectMentionTrigger(nextText, cursorPos)
    if (!detected) {
      dismissedStartRef.current = null
      setTrigger(null)
      return
    }
    if (dismissedStartRef.current === detected.startIndex) {
      setTrigger(null)
      return
    }
    dismissedStartRef.current = null
    setTrigger(detected)
  }, [])

  const syncFromElement = useCallback(
    (el: T | null, currentText: string) => {
      if (!el) return
      const start = el.selectionStart ?? currentText.length
      const end = el.selectionEnd ?? start
      if (start === end) {
        syncFromText(currentText, start)
      } else {
        setTrigger(null)
      }
    },
    [syncFromText],
  )

  const selectCandidate = useCallback(
    (candidate: MentionCandidate) => {
      if (!trigger) return
      const { text: nextText, cursorPos } = applyMentionInsertion(
        value,
        trigger.startIndex,
        trigger.endIndex,
        candidate.pubkey,
        relayHints,
      )
      dismissedStartRef.current = null
      setTrigger(null)
      setRemoteHits([])
      onChange(nextText)
      restoreCaret(cursorPos)
    },
    [onChange, relayHints, restoreCaret, trigger, value],
  )

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<T>): boolean => {
      if (!isOpen) return false
      if (e.key === 'ArrowDown') {
        e.preventDefault()
        setActiveIndex((prev) => (prev + 1) % results.length)
        return true
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault()
        setActiveIndex((prev) => (prev - 1 + results.length) % results.length)
        return true
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        const chosen = results[activeIndex]
        if (chosen) {
          e.preventDefault()
          selectCandidate(chosen)
          return true
        }
      }
      if (e.key === 'Escape') {
        e.preventDefault()
        dismissedStartRef.current = trigger?.startIndex ?? null
        setTrigger(null)
        return true
      }
      return false
    },
    [activeIndex, isOpen, results, selectCandidate, trigger?.startIndex],
  )

  return {
    isOpen,
    query: triggerQuery,
    results,
    activeIndex,
    setActiveIndex,
    selectCandidate,
    syncFromText,
    syncFromElement,
    handleKeyDown,
  }
}
