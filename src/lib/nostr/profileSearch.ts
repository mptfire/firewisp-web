import * as nip19 from 'nostr-tools/nip19'
import type { Event } from 'nostr-tools/pure'
import { isValidHex64, sanitizePublicHttpsUrl } from '../sanitize'
import { useNostrStore } from '../store/useNostrStore'
import { nostrPool } from './pool'

export interface ProfileSearchHit {
  pubkey: string
  name?: string
  display_name?: string
  picture?: string
  nip05?: string
}

export function normalizeSearchText(raw: string): string {
  return raw.normalize('NFKC').toLowerCase().trim()
}

export function findMatchingProfiles(
  rawInput: string,
  profiles: Readonly<
    Record<string, { name?: string; display_name?: string; picture?: string; nip05?: string }>
  >,
  options?: { myPubkey?: string | null; follows?: readonly string[]; limit?: number },
): ProfileSearchHit[] {
  const needle = normalizeSearchText(rawInput.replace(/^@+/, ''))
  if (!needle) return []

  const myPk = options?.myPubkey ? options.myPubkey.toLowerCase() : null
  const followSet = new Set((options?.follows ?? []).map((p) => p.toLowerCase()))
  const scored: Array<{ score: number; label: string; hit: ProfileSearchHit }> = []

  for (const [rawPk, prof] of Object.entries(profiles)) {
    const pk = rawPk.toLowerCase()
    const nameNorm = normalizeSearchText(prof?.name || '')
    const displayNorm = normalizeSearchText(prof?.display_name || '')
    const nip05Norm = normalizeSearchText(prof?.nip05 || '')
    const nip05Local = nip05Norm.includes('@') ? nip05Norm.split('@')[0] : ''
    const fields = [nameNorm, displayNorm, nip05Norm, nip05Local].filter(Boolean)

    let score = 0
    if (fields.some((f) => f === needle)) {
      score = 100
    } else if (fields.some((f) => f.startsWith(needle))) {
      score = 60
    } else {
      const haystack = `${displayNorm} ${nameNorm} ${nip05Norm}`.trim()
      if (!haystack.includes(needle)) continue
      score = 25
    }

    if (myPk && pk === myPk) score += 30
    else if (followSet.has(pk)) score += 15

    const label = prof?.display_name || prof?.name || prof?.nip05 || pk.slice(0, 12)
    scored.push({
      score,
      label: normalizeSearchText(label),
      hit: {
        pubkey: pk,
        name: prof?.name,
        display_name: prof?.display_name,
        picture: prof?.picture,
        nip05: prof?.nip05,
      },
    })
  }

  scored.sort((a, b) => b.score - a.score || a.label.localeCompare(b.label))
  return scored.slice(0, options?.limit ?? 8).map((item) => item.hit)
}

export function resolveAuthorFromProfiles(
  rawInput: string,
  profiles: Readonly<
    Record<string, { name?: string; display_name?: string; picture?: string; nip05?: string }>
  >,
  options?: { myPubkey?: string | null; follows?: readonly string[] },
): string | null {
  return findMatchingProfiles(rawInput, profiles, { ...options, limit: 1 })[0]?.pubkey ?? null
}

export function resolveDirectPubkey(raw: string): string | null {
  const clean = raw.trim()
  if (!clean) return null
  if (isValidHex64(clean)) return clean.toLowerCase()
  const lower = clean.toLowerCase()
  if (lower.startsWith('npub1') || lower.startsWith('nprofile1')) {
    try {
      const dec = nip19.decode(clean)
      if (dec.type === 'npub' && isValidHex64(dec.data)) return dec.data.toLowerCase()
      if (dec.type === 'nprofile' && isValidHex64(dec.data.pubkey)) {
        return dec.data.pubkey.toLowerCase()
      }
    } catch {
      return null
    }
  }
  return null
}

export async function resolveNip05Pubkey(
  handle: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | null> {
  const parts = handle.trim().split('@')
  if (parts.length !== 2) return null
  const [rawName, rawDomain] = parts
  const name = rawName || '_'
  if (!/^[a-z0-9._-]+$/i.test(name) || !rawDomain) return null
  const url = sanitizePublicHttpsUrl(
    `https://${rawDomain}/.well-known/nostr.json?name=${encodeURIComponent(name)}`,
  )
  if (!url) return null

  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 4000) : null
  try {
    const resp = await fetchImpl(url, {
      headers: { Accept: 'application/json' },
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: ctrl?.signal,
    })
    if (!resp.ok) return null
    const data = (await resp.json()) as { names?: Record<string, unknown> }
    const pk = data.names?.[name] ?? data.names?.[name.toLowerCase()]
    return typeof pk === 'string' && isValidHex64(pk) ? pk.toLowerCase() : null
  } catch {
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function searchProfiles(
  rawQuery: string,
  readRelays: string[],
): Promise<ProfileSearchHit[]> {
  const q = rawQuery.trim()
  if (!q) return []

  const nostr = useNostrStore.getState()
  const hits = new Map<string, ProfileSearchHit>()

  const addHit = (pk: string) => {
    const clean = pk.toLowerCase()
    const prof = useNostrStore.getState().profiles[clean]
    hits.set(clean, {
      pubkey: clean,
      name: prof?.name,
      display_name: prof?.display_name,
      picture: prof?.picture,
      nip05: prof?.nip05,
    })
  }

  const direct = resolveDirectPubkey(q)
  if (direct) {
    if (!nostr.profiles[direct]) await nostr.fetchProfiles([direct])
    addHit(direct)
    return [...hits.values()]
  }

  if (q.includes('@') && !q.includes(' ')) {
    const nip05Pk = await resolveNip05Pubkey(q)
    if (nip05Pk) {
      if (!nostr.profiles[nip05Pk]) await nostr.fetchProfiles([nip05Pk])
      addHit(nip05Pk)
    }
  }

  const normQuery = normalizeSearchText(q)
  for (const [pk, prof] of Object.entries(nostr.profiles)) {
    const haystack = normalizeSearchText(
      `${prof.display_name || ''} ${prof.name || ''} ${prof.nip05 || ''}`,
    )
    if (haystack.includes(normQuery)) {
      addHit(pk)
      if (hits.size >= 15) break
    }
  }

  if (q.length >= 2 && readRelays.length > 0) {
    try {
      const evs = await nostrPool.query(readRelays, { kinds: [0], search: q, limit: 20 }, 3500)
      for (const ev of evs) {
        useNostrStore.getState().ingestEvent(ev)
      }
      for (const ev of evs) {
        addHit(ev.pubkey)
        if (hits.size >= 25) break
      }
    } catch {
      // ignore search relay timeouts
    }
  }

  return [...hits.values()].slice(0, 20)
}

export function matchProfilesLocally(
  rawQuery: string,
  profiles: Record<
    string,
    { name?: string; display_name?: string; picture?: string; nip05?: string }
  >,
  allowedPubkeys?: ReadonlySet<string>,
): ProfileSearchHit[] {
  const lower = rawQuery.trim().toLowerCase()
  if (!lower || lower.startsWith('#')) return []

  const hits: ProfileSearchHit[] = []
  const candidates = allowedPubkeys ? [...allowedPubkeys] : Object.keys(profiles)

  for (const rawPk of candidates) {
    const pk = rawPk.toLowerCase()
    const prof = profiles[pk]
    const haystack = `${prof?.display_name || ''} ${prof?.name || ''} ${prof?.nip05 || ''} ${pk}`.toLowerCase()
    if (!haystack.includes(lower)) continue
    hits.push({
      pubkey: pk,
      name: prof?.name,
      display_name: prof?.display_name,
      picture: prof?.picture,
      nip05: prof?.nip05,
    })
    if (hits.length >= 25) break
  }

  return hits
}

export function filterEventsForSearch(
  events: readonly Event[],
  rawQuery: string,
  allowedAuthors?: ReadonlySet<string>,
): Event[] {
  const q = rawQuery.trim()
  const lower = q.toLowerCase()
  const cleanTag = lower.startsWith('#') ? lower.slice(1).trim() : null
  const seen = new Set<string>()
  const out: Event[] = []

  for (const ev of events) {
    if (!ev || seen.has(ev.id)) continue
    if (allowedAuthors && !allowedAuthors.has(ev.pubkey.toLowerCase())) continue

    if (cleanTag) {
      const hasTTag = ev.tags.some(
        (t) => t[0] === 't' && t[1]?.trim().toLowerCase().replace(/^#/, '') === cleanTag,
      )
      const contentWithoutUrls = (ev.content || '').replace(/https?:\/\/\S+/gi, ' ')
      const escapedTag = cleanTag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const hasInlineTag = new RegExp(
        `(^|[^\\p{L}\\p{N}_])#${escapedTag}(?![\\p{L}\\p{N}_])`,
        'iu',
      ).test(contentWithoutUrls)
      if (!hasTTag && !hasInlineTag) continue
    } else if (lower) {
      if (!(ev.content || '').toLowerCase().includes(lower)) continue
    }

    seen.add(ev.id)
    out.push(ev)
  }

  out.sort((a, b) => b.created_at - a.created_at)
  return out
}
