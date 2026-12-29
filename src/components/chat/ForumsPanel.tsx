import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  Check,
  ExternalLink,
  Heart,
  Landmark,
  Loader2,
  Lock,
  MessageSquare,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Smile,
  Trash2,
  X,
} from 'lucide-react'
import type { Event } from 'nostr-tools/pure'
import { useEmoteInput } from '../../hooks/useEmoteInput'
import { extractNip30EmojiMap, mergeEmojiMaps } from '../../lib/emotes/nip30'
import { appendNip30EmojiTags, buildEmojiMapFromText } from '../../lib/nostr/customEmotes'
import { formatRelativeTime } from '../../lib/format'
import { nostrPool } from '../../lib/nostr/pool'
import { createScopedRelayAuthHandler } from '../../lib/nostr/nip42'
import { containsNsecSecret, NSEC_BLOCK_MESSAGE } from '../../lib/nostr/nsecGuard'
import { sanitizePublicHttpsUrl, sanitizeRelayUrl } from '../../lib/sanitize'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import { Avatar } from '../Avatar'
import { EmoteAutocomplete } from '../emotes/EmoteAutocomplete'
import { EmotePicker } from '../emotes/EmotePicker'
import { EmoteText } from '../emotes/EmoteText'

export interface ForumRelayBookmark {
  url: string
  name: string
  webUrl?: string
  paymentsUrl?: string
  protectedOnly?: boolean
}

const DEFAULT_FORUMS: ForumRelayBookmark[] = [
  {
    url: 'wss://talk.firewisp.de',
    name: 'Fire Wisp Talk',
    webUrl: 'https://talk.firewisp.de',
    paymentsUrl: 'https://talk.firewisp.de/#pay',
    protectedOnly: true,
  },
  {
    url: 'wss://talk.scruple.money',
    name: 'Scruple Talk',
    webUrl: 'https://talk.scruple.money',
    paymentsUrl: 'https://talk.scruple.money/#pay',
    protectedOnly: true,
  },
]

const FORUMS_STORAGE_KEY = 'firewisp_forum_relays_v1'

function loadForumBookmarks(): ForumRelayBookmark[] {
  if (typeof localStorage === 'undefined') return [...DEFAULT_FORUMS]
  try {
    const raw = localStorage.getItem(FORUMS_STORAGE_KEY)
    if (!raw) return [...DEFAULT_FORUMS]
    const parsed = JSON.parse(raw) as unknown
    if (!Array.isArray(parsed)) return [...DEFAULT_FORUMS]
    const out: ForumRelayBookmark[] = []
    const seen = new Set<string>()
    for (const item of [...DEFAULT_FORUMS, ...(parsed as ForumRelayBookmark[])]) {
      const clean = sanitizeRelayUrl(item?.url)
      if (!clean || seen.has(clean)) continue
      seen.add(clean)
      out.push({
        url: clean,
        name: (item.name || new URL(clean).hostname).slice(0, 60),
        webUrl: item.webUrl ? sanitizePublicHttpsUrl(item.webUrl) ?? undefined : undefined,
        paymentsUrl: item.paymentsUrl ? sanitizePublicHttpsUrl(item.paymentsUrl) ?? undefined : undefined,
        protectedOnly: Boolean(item.protectedOnly),
      })
    }
    return out
  } catch {
    return [...DEFAULT_FORUMS]
  }
}

function saveForumBookmarks(list: ForumRelayBookmark[]): void {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(FORUMS_STORAGE_KEY, JSON.stringify(list))
  } catch {
    // ignore
  }
}

function getTag(ev: Event, name: string): string | undefined {
  for (const t of ev.tags) {
    if (t[0] === name && t[1]?.trim()) return t[1].trim()
  }
  return undefined
}

/**
 * T48 — Nostr Forums inside /chat (NIP-7D kind:11 + NIP-22 kind:1111 + NIP-42 AUTH + NIP-70 ["-"]).
 * Connects strictly while the Forums tab is active (zero background socket overhead).
 */
export function ForumsPanel() {
  const pubkey = useAuthStore((s) => s.pubkey)
  const signer = useAuthStore((s) => s.signer)
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)

  const [forums, setForums] = useState<ForumRelayBookmark[]>(() => loadForumBookmarks())
  const [activeUrl, setActiveUrl] = useState<string>(() => loadForumBookmarks()[0]?.url ?? 'wss://talk.firewisp.de')
  const [addInput, setAddInput] = useState('')
  const [showAddForm, setShowAddForm] = useState(false)

  const [topics, setTopics] = useState<Event[]>([])
  const [repliesByTopic, setRepliesByTopic] = useState<Record<string, Event[]>>({})
  const [reactionsByTarget, setReactionsByTarget] = useState<
    Record<string, { count: number; mine: boolean; busy?: boolean }>
  >({})
  const [selectedBoard, setSelectedBoard] = useState<string>('all')
  const [selectedTopic, setSelectedTopic] = useState<Event | null>(null)
  const [loading, setLoading] = useState(false)
  const [restrictedMsg, setRestrictedMsg] = useState<string | null>(null)
  const [nip11Meta, setNip11Meta] = useState<{
    name?: string
    description?: string
    paymentsUrl?: string
    authRequired?: boolean
    pubkey?: string
  } | null>(null)
  const [admissionState, setAdmissionState] = useState<
    'checking' | 'admin' | 'whitelisted' | 'verified' | 'required'
  >('checking')

  const [creatingTopic, setCreatingTopic] = useState(false)
  const [newTitle, setNewTitle] = useState('')
  const [newBoard, setNewBoard] = useState('general-discussion')
  const [newBody, setNewBody] = useState('')
  const [replyText, setReplyText] = useState('')
  const [busyAction, setBusyAction] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const asciiEmoticonsEnabled = useSettingsStore((s) => s.asciiEmoticonsEnabled)
  const topicBodyRef = useRef<HTMLTextAreaElement | null>(null)
  const topicEmoteBtnRef = useRef<HTMLButtonElement | null>(null)
  const replyInputRef = useRef<HTMLInputElement | null>(null)
  const replyEmoteBtnRef = useRef<HTMLButtonElement | null>(null)

  const topicEmotes = useEmoteInput({
    value: newBody,
    onChange: setNewBody,
    inputRef: topicBodyRef,
    asciiConvertEnabled: asciiEmoticonsEnabled,
  })
  const replyEmotes = useEmoteInput({
    value: replyText,
    onChange: setReplyText,
    inputRef: replyInputRef,
    asciiConvertEnabled: asciiEmoticonsEnabled,
    submitOnEnter: true,
  })

  const activeForum = useMemo(
    () => forums.find((f) => f.url === activeUrl) ?? forums[0],
    [forums, activeUrl],
  )

  const loadForumTopics = useCallback(async (relayUrl: string) => {
    setLoading(true)
    setError(null)
    setRestrictedMsg(null)
    setAdmissionState('checking')
    setTopics([])
    setSelectedTopic(null)

    const myPk = useAuthStore.getState().pubkey?.toLowerCase() ?? ''

    try {
      // 1. Fetch NIP-11 relay metadata (best-effort)
      const httpUrl = relayUrl.replace(/^wss:\/\//i, 'https://').replace(/^ws:\/\//i, 'http://').replace(/\/+$/, '')
      let authRequired = true
      let relayAdminPubkey: string | undefined
      try {
        const res = await fetch(`${httpUrl}/`, { headers: { Accept: 'application/nostr+json' } })
        if (res.ok) {
          const doc = (await res.json()) as {
            name?: string
            description?: string
            payments_url?: string
            pubkey?: string
            limitation?: { auth_required?: boolean; restricted_writes?: boolean }
          }
          authRequired = Boolean(doc.limitation?.auth_required || doc.limitation?.restricted_writes)
          relayAdminPubkey = typeof doc.pubkey === 'string' ? doc.pubkey.toLowerCase() : undefined
          setNip11Meta({
            name: doc.name,
            description: doc.description,
            paymentsUrl: doc.payments_url ? sanitizePublicHttpsUrl(doc.payments_url) ?? undefined : undefined,
            authRequired,
            pubkey: relayAdminPubkey,
          })
        }
      } catch {
        setNip11Meta(null)
      }

      // 1b. Best-effort admission check via /api/status/<pubkey> (works when forum allows CORS, e.g. talk.firewisp.de)
      let apiWhitelisted: boolean | null = null
      if (myPk) {
        try {
          const stRes = await fetch(`${httpUrl}/api/status/${myPk}`, {
            headers: { Accept: 'application/json' },
          })
          if (stRes.ok) {
            const st = (await stRes.json()) as { whitelisted?: boolean }
            if (typeof st.whitelisted === 'boolean') {
              apiWhitelisted = st.whitelisted
            }
          }
        } catch {
          // External forum may not expose CORS on /api/status; WebSocket NIP-42 AUTH confirms access below
        }
      }

      // 2. Query NIP-7D kind:11 topics with scoped NIP-42 AUTH handler (allowPaidRelays: true for user-chosen forum)
      const onauth =
        signer?.canSign
          ? createScopedRelayAuthHandler({
              allowedRelays: [relayUrl],
              signer,
              getActivePubkey: () => useAuthStore.getState().pubkey,
              allowPaidRelays: true,
            })
          : undefined

      const collected: Event[] = []
      const seen = new Set<string>()
      let closedReason: string | null = null
      let eoseReceived = false

      await new Promise<void>((resolve) => {
        let done = false
        const finish = () => {
          if (done) return
          done = true
          clearTimeout(timer)
          sub.close()
          resolve()
        }
        const timer = setTimeout(finish, 7000)
        const sub = nostrPool.subscribeVerified([relayUrl], [{ kinds: [11], limit: 80 }], {
          onevent: (ev) => {
            if (!seen.has(ev.id)) {
              seen.add(ev.id)
              collected.push(ev as Event)
            }
          },
          oneose: () => {
            eoseReceived = true
            finish()
          },
          onclose: (_url, reasons) => {
            const list = Array.isArray(reasons) ? reasons : [String(reasons ?? '')]
            const hit = list.find((r) => /restricted|auth-required|payment/i.test(r))
            if (hit) closedReason = hit
          },
          ...(onauth ? { onauth } : {}),
        })
      })

      collected.sort((a, b) => b.created_at - a.created_at)
      setTopics(collected)

      const isAdmin = Boolean(myPk && relayAdminPubkey && myPk === relayAdminPubkey)
      if (isAdmin) {
        setAdmissionState('admin')
      } else if (apiWhitelisted === true) {
        setAdmissionState('whitelisted')
      } else if (eoseReceived && !closedReason) {
        setAdmissionState('verified')
      } else if (apiWhitelisted === false || closedReason) {
        setAdmissionState('required')
        if (closedReason) setRestrictedMsg(closedReason)
      } else {
        setAdmissionState(collected.length > 0 ? 'verified' : 'required')
      }

      const authors = [...new Set(collected.map((e) => e.pubkey))]
      if (authors.length > 0) void fetchProfiles(authors)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load forum topics.')
      setAdmissionState('required')
    } finally {
      setLoading(false)
    }
  }, [signer, fetchProfiles])

  const loadTopicReplies = useCallback(
    async (relayUrl: string, topic: Event) => {
      const onauth =
        signer?.canSign
          ? createScopedRelayAuthHandler({
              allowedRelays: [relayUrl],
              signer,
              getActivePubkey: () => useAuthStore.getState().pubkey,
              allowPaidRelays: true,
            })
          : undefined

      const collected: Event[] = []
      const seen = new Set<string>()
      const reactionEvents: Event[] = []
      const seenReactions = new Set<string>()
      await new Promise<void>((resolve) => {
        let done = false
        const finish = () => {
          if (done) return
          done = true
          clearTimeout(timer)
          sub.close()
          resolve()
        }
        const timer = setTimeout(finish, 5000)
        const sub = nostrPool.subscribeVerified(
          [relayUrl],
          [
            { kinds: [1111], '#E': [topic.id], limit: 150 },
            { kinds: [1111], '#e': [topic.id], limit: 150 },
            { kinds: [7], '#e': [topic.id], limit: 200 },
          ],
          {
            onevent: (ev) => {
              if (ev.kind === 7) {
                if (!seenReactions.has(ev.id)) {
                  seenReactions.add(ev.id)
                  reactionEvents.push(ev as Event)
                }
              } else if (!seen.has(ev.id)) {
                seen.add(ev.id)
                collected.push(ev as Event)
              }
            },
            oneose: finish,
            ...(onauth ? { onauth } : {}),
          },
        )
      })
      collected.sort((a, b) => a.created_at - b.created_at)
      setRepliesByTopic((prev) => ({ ...prev, [topic.id]: collected }))

      // Fetch kind:7 reactions on replies too so heart counters populate across the thread
      if (collected.length > 0) {
        const replyIds = collected.map((r) => r.id).slice(0, 120)
        await new Promise<void>((resolve) => {
          let done = false
          const finish = () => {
            if (done) return
            done = true
            clearTimeout(timer)
            sub.close()
            resolve()
          }
          const timer = setTimeout(finish, 3000)
          const sub = nostrPool.subscribeVerified(
            [relayUrl],
            [{ kinds: [7], '#e': replyIds, limit: 250 }],
            {
              onevent: (ev) => {
                if (!seenReactions.has(ev.id)) {
                  seenReactions.add(ev.id)
                  reactionEvents.push(ev as Event)
                }
              },
              oneose: finish,
              ...(onauth ? { onauth } : {}),
            },
          )
        })
      }

      const myPkLower = useAuthStore.getState().pubkey?.toLowerCase() ?? ''
      const tally: Record<string, { actors: Set<string>; mine: boolean }> = {}
      for (const r of reactionEvents) {
        const targetId = [...r.tags].reverse().find((t) => t[0] === 'e' && t[1])?.[1]
        if (!targetId) continue
        if ((r.content || '').trim() === '-') continue
        if (!tally[targetId]) tally[targetId] = { actors: new Set(), mine: false }
        const actor = r.pubkey.toLowerCase()
        tally[targetId].actors.add(actor)
        if (myPkLower && actor === myPkLower) tally[targetId].mine = true
      }
      setReactionsByTarget((prev) => {
        const next = { ...prev }
        for (const [tid, info] of Object.entries(tally)) {
          next[tid] = { count: info.actors.size, mine: info.mine }
        }
        return next
      })

      const authors = [...new Set(collected.map((e) => e.pubkey))]
      if (authors.length > 0) void fetchProfiles(authors)
    },
    [signer, fetchProfiles],
  )

  useEffect(() => {
    if (!activeUrl) return
    void loadForumTopics(activeUrl)
  }, [activeUrl, loadForumTopics])

  const boards = useMemo(() => {
    const counts = new Map<string, number>()
    for (const ev of topics) {
      const slug = (getTag(ev, 't') || 'general-discussion').toLowerCase()
      counts.set(slug, (counts.get(slug) ?? 0) + 1)
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1])
  }, [topics])

  const visibleTopics = useMemo(() => {
    if (selectedBoard === 'all') return topics
    return topics.filter((ev) => (getTag(ev, 't') || 'general-discussion').toLowerCase() === selectedBoard)
  }, [topics, selectedBoard])

  const handleAddForum = (e: React.FormEvent) => {
    e.preventDefault()
    const clean = sanitizeRelayUrl(addInput)
    if (!clean) {
      setError('Enter a valid wss:// forum relay URL.')
      return
    }
    const host = new URL(clean).hostname
    const next: ForumRelayBookmark[] = forums.some((f) => f.url === clean)
      ? forums
      : [
          ...forums,
          {
            url: clean,
            name: host,
            webUrl: `https://${host}`,
            protectedOnly: true,
          },
        ]
    setForums(next)
    saveForumBookmarks(next)
    setActiveUrl(clean)
    setAddInput('')
    setShowAddForm(false)
  }

  const handleCreateTopic = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!signer?.canSign || !activeUrl) return
    if (!newTitle.trim() || !newBody.trim()) return
    if (containsNsecSecret(newTitle) || containsNsecSecret(newBody)) {
      setError(NSEC_BLOCK_MESSAGE)
      return
    }
    setBusyAction(true)
    setError(null)
    try {
      const tags: string[][] = [
        ...(activeForum?.protectedOnly || nip11Meta?.authRequired ? [['-']] : []),
        ['title', newTitle.trim()],
        ['t', newBoard.trim().toLowerCase() || 'general-discussion'],
      ]
      appendNip30EmojiTags(newBody.trim(), tags, useNostrStore.getState().userEmojiLookup)
      const signed = await signer.signEvent({
        kind: 11,
        created_at: Math.floor(Date.now() / 1000),
        tags,
        content: newBody.trim(),
      })
      const onauth = createScopedRelayAuthHandler({
        allowedRelays: [activeUrl],
        signer,
        getActivePubkey: () => useAuthStore.getState().pubkey,
        allowPaidRelays: true,
      })
      const results = await nostrPool.publish([activeUrl], signed, { onauth })
      if (!results.some((r) => r.ok)) {
        const reason = results.find((r) => r.reason)?.reason
        throw new Error(reason || 'Forum relay rejected topic (check admission/whitelist).')
      }
      setTopics((prev) => [signed, ...prev])
      setNewTitle('')
      setNewBody('')
      setCreatingTopic(false)
      setSelectedTopic(signed)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish topic.')
    } finally {
      setBusyAction(false)
    }
  }

  const handleSendReply = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!signer?.canSign || !selectedTopic || !replyText.trim()) return
    if (containsNsecSecret(replyText)) {
      setError(NSEC_BLOCK_MESSAGE)
      return
    }
    setBusyAction(true)
    setError(null)
    try {
      const board = (getTag(selectedTopic, 't') || 'general-discussion').toLowerCase()
      const tags: string[][] = [
        ...(activeForum?.protectedOnly || nip11Meta?.authRequired ? [['-']] : []),
        ['E', selectedTopic.id, activeUrl, selectedTopic.pubkey],
        ['K', '11'],
        ['P', selectedTopic.pubkey],
        ['e', selectedTopic.id, activeUrl, selectedTopic.pubkey],
        ['k', '11'],
        ['p', selectedTopic.pubkey],
        ['t', board],
      ]
      appendNip30EmojiTags(replyText.trim(), tags, useNostrStore.getState().userEmojiLookup)
      const signed = await signer.signEvent({
        kind: 1111,
        created_at: Math.floor(Date.now() / 1000),
        tags,
        content: replyText.trim(),
      })
      const onauth = createScopedRelayAuthHandler({
        allowedRelays: [activeUrl],
        signer,
        getActivePubkey: () => useAuthStore.getState().pubkey,
        allowPaidRelays: true,
      })
      const results = await nostrPool.publish([activeUrl], signed, { onauth })
      if (!results.some((r) => r.ok)) {
        const reason = results.find((r) => r.reason)?.reason
        throw new Error(reason || 'Forum relay rejected reply.')
      }
      setRepliesByTopic((prev) => ({
        ...prev,
        [selectedTopic.id]: [...(prev[selectedTopic.id] ?? []), signed],
      }))
      setReplyText('')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to publish reply.')
    } finally {
      setBusyAction(false)
    }
  }

  const handleReact = async (target: Event) => {
    if (!signer?.canSign) {
      setError('Sign in with a signing key to react to forum posts.')
      return
    }
    const prevState = reactionsByTarget[target.id] ?? { count: 0, mine: false }
    if (prevState.busy) return
    setError(null)
    setReactionsByTarget((prev) => ({
      ...prev,
      [target.id]: {
        count: prevState.mine ? Math.max(1, prevState.count) : prevState.count + 1,
        mine: true,
        busy: true,
      },
    }))
    try {
      const signed = await signer.signEvent({
        kind: 7,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ...(activeForum?.protectedOnly || nip11Meta?.authRequired ? [['-']] : []),
          ['e', target.id, activeUrl],
          ['p', target.pubkey],
          ['k', String(target.kind)],
        ],
        content: '+',
      })
      const onauth = createScopedRelayAuthHandler({
        allowedRelays: [activeUrl],
        signer,
        getActivePubkey: () => useAuthStore.getState().pubkey,
        allowPaidRelays: true,
      })
      const results = await nostrPool.publish([activeUrl], signed, { onauth })
      if (!results.some((r) => r.ok)) {
        const reason = results.find((r) => r.reason)?.reason
        throw new Error(reason || 'Forum relay rejected reaction.')
      }
      setReactionsByTarget((prev) => ({
        ...prev,
        [target.id]: {
          count: prev[target.id]?.count ?? prevState.count + 1,
          mine: true,
          busy: false,
        },
      }))
      useNostrStore.getState().setToast('Liked forum post')
    } catch (err) {
      setReactionsByTarget((prev) => ({
        ...prev,
        [target.id]: { count: prevState.count, mine: prevState.mine, busy: false },
      }))
      setError(err instanceof Error ? err.message : 'Failed to react to forum post.')
    }
  }

  const handleDeleteOwn = async (target: Event) => {
    if (!signer?.canSign || !pubkey || target.pubkey.toLowerCase() !== pubkey.toLowerCase()) return
    try {
      const signed = await signer.signEvent({
        kind: 5,
        created_at: Math.floor(Date.now() / 1000),
        tags: [
          ...(activeForum?.protectedOnly || nip11Meta?.authRequired ? [['-']] : []),
          ['e', target.id],
        ],
        content: '',
      })
      const onauth = createScopedRelayAuthHandler({
        allowedRelays: [activeUrl],
        signer,
        getActivePubkey: () => useAuthStore.getState().pubkey,
        allowPaidRelays: true,
      })
      await nostrPool.publish([activeUrl], signed, { onauth })
      if (target.kind === 11) {
        setTopics((prev) => prev.filter((t) => t.id !== target.id))
        if (selectedTopic?.id === target.id) setSelectedTopic(null)
      } else if (selectedTopic) {
        setRepliesByTopic((prev) => ({
          ...prev,
          [selectedTopic.id]: (prev[selectedTopic.id] ?? []).filter((r) => r.id !== target.id),
        }))
      }
    } catch {
      // ignore
    }
  }

  return (
    <div className="flex-1 flex flex-col min-h-0">
      {/* Orange/ember Forums indicator bar */}
      <div className="h-1 w-full bg-orange-500/85 shrink-0" />
      <div className="px-4 py-2 bg-fw-surface-1/60 border-b border-fw-outline-variant flex items-center justify-between gap-2 flex-wrap shrink-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          <Landmark className="w-4 h-4 text-fw-accent-text shrink-0" />
          {forums.map((f) => (
            <button
              key={f.url}
              type="button"
              onClick={() => {
                setActiveUrl(f.url)
                setSelectedBoard('all')
              }}
              className={`px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                activeUrl === f.url
                  ? 'bg-fw-primary/15 text-fw-accent-text'
                  : 'bg-fw-surface-2 text-fw-muted hover:text-fw-text'
              }`}
            >
              {f.name}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setShowAddForm((v) => !v)}
            className="px-2 py-1 bg-fw-surface-2 hover:bg-fw-surface-3 text-xs text-fw-muted hover:text-fw-text inline-flex items-center gap-1 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Add
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          {admissionState === 'admin' && (
            <span className="px-2 py-0.5 bg-amber-500/15 text-amber-800 dark:text-amber-300 text-[10px] font-semibold inline-flex items-center gap-1">
              <ShieldCheck className="w-3 h-3" /> Admin
            </span>
          )}
          {admissionState === 'whitelisted' && (
            <span className="px-2 py-0.5 bg-emerald-500/15 text-emerald-800 dark:text-emerald-400 text-[10px] font-semibold inline-flex items-center gap-1">
              <Check className="w-3 h-3" /> Whitelisted
            </span>
          )}
          {admissionState === 'verified' && (
            <span className="px-2 py-0.5 bg-emerald-500/15 text-emerald-800 dark:text-emerald-400 text-[10px] font-semibold inline-flex items-center gap-1">
              <Check className="w-3 h-3" /> NIP-42 Verified
            </span>
          )}
          {(activeForum?.webUrl || nip11Meta?.paymentsUrl) && (
            <a
              href={activeForum?.webUrl || nip11Meta?.paymentsUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2.5 py-1 bg-fw-surface-2 hover:bg-fw-surface-3 text-[11px] font-medium text-fw-text-secondary hover:text-fw-text inline-flex items-center gap-1"
            >
              Open full forum <ExternalLink className="w-3 h-3" />
            </a>
          )}
          <button
            type="button"
            disabled={loading}
            onClick={() => void loadForumTopics(activeUrl)}
            className="p-1.5 bg-fw-surface-2 hover:bg-fw-surface-3 text-fw-muted hover:text-fw-text cursor-pointer"
            title="Refresh forum"
          >
            {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
          </button>
          {signer?.canSign && (
            <button
              type="button"
              onClick={() => setCreatingTopic((v) => !v)}
              className="px-2.5 py-1 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> New Topic
            </button>
          )}
        </div>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleAddForum}
          className="px-4 py-2 bg-fw-surface-1 border-b border-fw-outline-variant flex items-center gap-2"
        >
          <input
            type="text"
            value={addInput}
            onChange={(e) => setAddInput(e.target.value)}
            placeholder="wss://talk.example.com (NIP-7D / NIP-42 forum relay)"
            className="flex-1 px-3 py-1.5 bg-fw-surface-0 text-xs font-mono text-fw-text placeholder:text-fw-muted focus:outline-none"
          />
          <button
            type="submit"
            className="px-3 py-1.5 bg-fw-primary text-fw-on-primary text-xs font-semibold cursor-pointer"
          >
            Join Relay
          </button>
          <button
            type="button"
            onClick={() => setShowAddForm(false)}
            className="p-1 text-fw-muted hover:text-fw-text cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </form>
      )}

      {creatingTopic && (
        <form
          onSubmit={(e) => void handleCreateTopic(e)}
          className="px-4 py-3 bg-fw-surface-1 border-b border-fw-outline-variant space-y-2"
        >
          <div className="flex gap-2 flex-wrap">
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Topic title"
              className="flex-1 min-w-[200px] px-3 py-1.5 bg-fw-surface-0 text-xs text-fw-text placeholder:text-fw-muted focus:outline-none"
              required
            />
            <input
              type="text"
              value={newBoard}
              onChange={(e) => setNewBoard(e.target.value)}
              placeholder="Board slug (e.g. general-discussion)"
              className="w-48 px-3 py-1.5 bg-fw-surface-0 text-xs font-mono text-fw-text placeholder:text-fw-muted focus:outline-none"
            />
          </div>
          <div className="relative">
            <EmoteAutocomplete
              isOpen={topicEmotes.autocompleteOpen}
              query={topicEmotes.autocompleteQuery}
              results={topicEmotes.autocompleteResults}
              activeIndex={topicEmotes.autocompleteActiveIndex}
              onSelect={topicEmotes.selectAutocompleteEmote}
              onHoverIndex={topicEmotes.setAutocompleteActiveIndex}
              position="bottom"
            />
            <EmotePicker
              isOpen={topicEmotes.pickerOpen}
              onClose={topicEmotes.closePicker}
              onSelect={topicEmotes.insertEmote}
              recentEmotes={topicEmotes.recentEmotes}
              anchorRef={topicEmoteBtnRef}
              position="bottom"
              align="left"
            />
            <textarea
              ref={topicBodyRef}
              rows={3}
              value={newBody}
              onChange={topicEmotes.inputProps.onChange}
              onKeyDown={topicEmotes.inputProps.onKeyDown}
              onSelect={topicEmotes.inputProps.onSelect}
              onClick={topicEmotes.inputProps.onClick}
              placeholder="Write topic body (NIP-7D kind:11, supports :emotes:)…"
              className="w-full px-3 py-2 bg-fw-surface-0 text-xs text-fw-text placeholder:text-fw-muted focus:outline-none resize-none"
              required
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <button
              ref={topicEmoteBtnRef}
              type="button"
              onClick={topicEmotes.togglePicker}
              title="Insert emoji or custom emote (or type :shortcode)"
              aria-label="Insert emoji"
              className={`px-2 py-1 text-xs inline-flex items-center gap-1 cursor-pointer ${
                topicEmotes.pickerOpen
                  ? 'bg-fw-primary/20 text-fw-accent-text'
                  : 'bg-fw-surface-2 text-fw-muted hover:text-fw-text'
              }`}
            >
              <Smile className="w-3.5 h-3.5" />
              <span>Emoji</span>
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCreatingTopic(false)}
                className="px-3 py-1.5 bg-fw-surface-2 text-xs text-fw-muted hover:text-fw-text cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busyAction}
                className="px-4 py-1.5 bg-fw-primary text-fw-on-primary text-xs font-semibold cursor-pointer disabled:opacity-50"
              >
                {busyAction ? 'Publishing…' : 'Publish Topic'}
              </button>
            </div>
          </div>
        </form>
      )}

      {error && (
        <div className="mx-4 mt-2 bg-red-500/15 px-3 py-2 text-xs text-fw-error-text">
          {error}
        </div>
      )}

      {selectedTopic ? (
        <div className="flex-1 flex flex-col min-h-0">
          <div className="px-4 py-2 border-b border-fw-outline-variant/60 flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setSelectedTopic(null)}
              className="px-2.5 py-1 bg-fw-surface-1 hover:bg-fw-surface-2 text-xs font-medium text-fw-text inline-flex items-center gap-1 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" /> Back to topics
            </button>
            <span className="text-[11px] font-mono text-fw-muted">
              #{getTag(selectedTopic, 't') || 'general-discussion'}
            </span>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Topic OP */}
            <article className="bg-fw-surface-1 p-4 space-y-2.5">
              <h2 className="text-base font-bold text-fw-text">
                {getTag(selectedTopic, 'title') || 'Untitled Topic'}
              </h2>
              <div className="flex items-center justify-between gap-2 text-xs text-fw-muted">
                <div className="flex items-center gap-2">
                  <Avatar
                    src={profiles[selectedTopic.pubkey]?.picture}
                    pubkey={selectedTopic.pubkey}
                    name={profiles[selectedTopic.pubkey]?.display_name || selectedTopic.pubkey}
                    size="xs"
                  />
                  <span className="font-semibold text-fw-text-secondary">
                    {profiles[selectedTopic.pubkey]?.display_name ||
                      profiles[selectedTopic.pubkey]?.name ||
                      `${selectedTopic.pubkey.slice(0, 12)}…`}
                  </span>
                  <span>· {formatRelativeTime(selectedTopic.created_at)}</span>
                </div>
                <div className="flex items-center gap-1">
                  {(() => {
                    const rx = reactionsByTarget[selectedTopic.id]
                    return (
                      <button
                        type="button"
                        disabled={rx?.busy}
                        onClick={() => void handleReact(selectedTopic)}
                        className={`px-1.5 py-1 inline-flex items-center gap-1 transition cursor-pointer ${
                          rx?.mine
                            ? 'bg-rose-500/20 text-rose-700 dark:text-rose-400'
                            : 'hover:bg-fw-surface-2 text-fw-muted hover:text-rose-700 dark:hover:text-rose-400'
                        }`}
                        title={rx?.mine ? 'Liked' : 'Like topic'}
                        aria-label="Like topic"
                      >
                        <Heart className={`w-3.5 h-3.5 ${rx?.mine ? 'fill-current' : ''}`} />
                        {rx && rx.count > 0 && (
                          <span className="text-[11px] font-semibold tabular-nums">{rx.count}</span>
                        )}
                      </button>
                    )
                  })()}
                  {pubkey && selectedTopic.pubkey.toLowerCase() === pubkey.toLowerCase() && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteOwn(selectedTopic)}
                      className="p-1 hover:bg-red-500/15 text-fw-muted hover:text-fw-error-text cursor-pointer"
                      title="Delete topic (NIP-09)"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
              <div className="text-xs text-fw-text whitespace-pre-wrap break-words leading-relaxed">
                <EmoteText
                  text={selectedTopic.content}
                  emojiMap={mergeEmojiMaps(
                    buildEmojiMapFromText(selectedTopic.content),
                    extractNip30EmojiMap(selectedTopic.tags),
                  )}
                />
              </div>
            </article>

            {/* Replies (NIP-22 kind:1111) */}
            <div className="space-y-2">
              {(repliesByTopic[selectedTopic.id] ?? []).map((rep) => {
                const rp = profiles[rep.pubkey]
                const rName = rp?.display_name || rp?.name || `${rep.pubkey.slice(0, 10)}…`
                const rx = reactionsByTarget[rep.id]
                return (
                  <div key={rep.id} className="bg-fw-surface-1/60 px-3.5 py-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-[11px] text-fw-muted">
                      <div className="flex items-center gap-1.5">
                        <Avatar src={rp?.picture} pubkey={rep.pubkey} name={rName} size="xs" />
                        <span className="font-semibold text-fw-text">{rName}</span>
                        <span>· {formatRelativeTime(rep.created_at)}</span>
                      </div>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          disabled={rx?.busy}
                          onClick={() => void handleReact(rep)}
                          className={`px-1.5 py-0.5 inline-flex items-center gap-1 transition cursor-pointer ${
                            rx?.mine
                              ? 'bg-rose-500/20 text-rose-700 dark:text-rose-400'
                              : 'hover:bg-fw-surface-2 text-fw-muted hover:text-rose-700 dark:hover:text-rose-400'
                          }`}
                          title={rx?.mine ? 'Liked' : 'Like reply'}
                          aria-label="Like reply"
                        >
                          <Heart className={`w-3 h-3 ${rx?.mine ? 'fill-current' : ''}`} />
                          {rx && rx.count > 0 && (
                            <span className="text-[10px] font-semibold tabular-nums">{rx.count}</span>
                          )}
                        </button>
                        {pubkey && rep.pubkey.toLowerCase() === pubkey.toLowerCase() && (
                          <button
                            type="button"
                            onClick={() => void handleDeleteOwn(rep)}
                            className="p-1 hover:bg-red-500/15 text-fw-muted hover:text-fw-error-text cursor-pointer"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                      </div>
                    </div>
                    <p className="text-xs text-fw-text whitespace-pre-wrap break-words leading-relaxed">
                      <EmoteText
                        text={rep.content}
                        emojiMap={mergeEmojiMaps(
                          buildEmojiMapFromText(rep.content),
                          extractNip30EmojiMap(rep.tags),
                        )}
                      />
                    </p>
                  </div>
                )
              })}
            </div>
          </div>

          {signer?.canSign && (
            <form
              onSubmit={(e) => void handleSendReply(e)}
              className="relative px-4 py-2.5 border-t border-fw-outline-variant bg-fw-surface-1/60 flex items-center gap-2 shrink-0"
            >
              <EmoteAutocomplete
                isOpen={replyEmotes.autocompleteOpen}
                query={replyEmotes.autocompleteQuery}
                results={replyEmotes.autocompleteResults}
                activeIndex={replyEmotes.autocompleteActiveIndex}
                onSelect={replyEmotes.selectAutocompleteEmote}
                onHoverIndex={replyEmotes.setAutocompleteActiveIndex}
                position="top"
              />
              <EmotePicker
                isOpen={replyEmotes.pickerOpen}
                onClose={replyEmotes.closePicker}
                onSelect={replyEmotes.insertEmote}
                recentEmotes={replyEmotes.recentEmotes}
                anchorRef={replyEmoteBtnRef}
                position="top"
                align="left"
              />
              <button
                ref={replyEmoteBtnRef}
                type="button"
                onClick={replyEmotes.togglePicker}
                title="Insert emoji or custom emote (or type :shortcode)"
                aria-label="Insert emoji"
                className={`p-2 cursor-pointer shrink-0 ${
                  replyEmotes.pickerOpen
                    ? 'bg-fw-primary/20 text-fw-accent-text'
                    : 'bg-fw-surface-0 text-fw-muted hover:text-fw-text'
                }`}
              >
                <Smile className="w-4 h-4" />
              </button>
              <input
                ref={replyInputRef}
                type="text"
                value={replyText}
                onChange={replyEmotes.inputProps.onChange}
                onKeyDown={replyEmotes.inputProps.onKeyDown}
                onSelect={replyEmotes.inputProps.onSelect}
                onClick={replyEmotes.inputProps.onClick}
                placeholder="Write a NIP-22 reply (type : for emotes)…"
                className="flex-1 px-3 py-2 bg-fw-surface-0 text-xs text-fw-text placeholder:text-fw-muted focus:outline-none"
              />
              <button
                type="submit"
                disabled={busyAction || !replyText.trim()}
                className="px-3.5 py-2 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <Send className="w-3.5 h-3.5" /> Reply
              </button>
            </form>
          )}
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto">
          {/* Board filter tabs (square, borderless) */}
          {boards.length > 0 && (
            <div className="px-4 py-2 border-b border-fw-outline-variant/60 flex items-center gap-1 flex-wrap">
              <button
                type="button"
                onClick={() => setSelectedBoard('all')}
                className={`px-2 py-1 text-[11px] font-medium cursor-pointer ${
                  selectedBoard === 'all'
                    ? 'bg-fw-primary/15 text-fw-accent-text'
                    : 'bg-fw-surface-1 text-fw-muted hover:text-fw-text'
                }`}
              >
                All ({topics.length})
              </button>
              {boards.map(([slug, count]) => (
                <button
                  key={slug}
                  type="button"
                  onClick={() => setSelectedBoard(slug)}
                  className={`px-2 py-1 text-[11px] font-medium cursor-pointer ${
                    selectedBoard === slug
                      ? 'bg-fw-primary/15 text-fw-accent-text'
                      : 'bg-fw-surface-1 text-fw-muted hover:text-fw-text'
                  }`}
                >
                  #{slug} ({count})
                </button>
              ))}
            </div>
          )}

          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-xs text-fw-muted">
              <Loader2 className="w-4 h-4 animate-spin text-fw-accent-text" />
              Connecting to {activeForum?.name || activeUrl} (NIP-42)…
            </div>
          ) : admissionState === 'required' && topics.length === 0 ? (
            <div className="p-8 text-center space-y-3 max-w-md mx-auto">
              <Lock className="w-7 h-7 text-fw-accent-text mx-auto" />
              <h3 className="text-sm font-bold text-fw-text">
                {activeForum?.name || nip11Meta?.name || 'Protected Forum Relay'}
              </h3>
              <p className="text-xs text-fw-muted leading-relaxed">
                {restrictedMsg
                  ? `Relay notice: ${restrictedMsg}`
                  : 'Your pubkey is not whitelisted on this forum yet.'}
              </p>
              {(nip11Meta?.paymentsUrl || activeForum?.paymentsUrl) && (
                <a
                  href={nip11Meta?.paymentsUrl || activeForum?.paymentsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold"
                >
                  Open Admission Gate <ExternalLink className="w-3.5 h-3.5" />
                </a>
              )}
            </div>
          ) : visibleTopics.length === 0 ? (
            <div className="p-10 text-center space-y-3 text-xs text-fw-muted">
              <MessageSquare className="w-6 h-6 mx-auto opacity-60" />
              <p>
                Connected to {activeForum?.name || activeUrl}
                {admissionState === 'admin'
                  ? ' (Admin)'
                  : admissionState === 'whitelisted'
                    ? ' (Whitelisted)'
                    : ''}
                . No topics posted yet.
              </p>
              {signer?.canSign && (
                <button
                  type="button"
                  onClick={() => setCreatingTopic(true)}
                  className="px-3.5 py-1.5 bg-fw-primary hover:bg-fw-primary-hover text-fw-on-primary text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Create First Topic
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-fw-outline-variant/60">
              {visibleTopics.map((topic) => {
                const p = profiles[topic.pubkey]
                const name = p?.display_name || p?.name || `${topic.pubkey.slice(0, 10)}…`
                const board = getTag(topic, 't') || 'general-discussion'
                return (
                  <button
                    key={topic.id}
                    type="button"
                    onClick={() => {
                      setSelectedTopic(topic)
                      void loadTopicReplies(activeUrl, topic)
                    }}
                    className="w-full px-4 py-3 text-left hover:bg-fw-surface-1/80 transition flex items-start gap-3 cursor-pointer"
                  >
                    <Avatar src={p?.picture} pubkey={topic.pubkey} name={name} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-bold text-fw-text truncate">
                          {getTag(topic, 'title') || 'Untitled Topic'}
                        </span>
                        <span className="text-[11px] text-fw-muted tabular-nums shrink-0">
                          {formatRelativeTime(topic.created_at)}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 text-[11px] text-fw-muted">
                        <span>{name}</span>
                        <span className="px-1.5 py-0.5 bg-fw-surface-2 text-[10px] font-mono">
                          #{board}
                        </span>
                      </div>
                      <p className="text-xs text-fw-text-secondary line-clamp-2 mt-1 leading-snug">
                        {topic.content}
                      </p>
                    </div>
                  </button>
                )
              })}
            </div>
          )}
        </div>
      )}
    </div>
  )
}
