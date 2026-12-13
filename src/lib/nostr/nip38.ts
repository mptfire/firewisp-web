import type { Event, EventTemplate } from 'nostr-tools/pure'
import { isValidHex64, sanitizePublicHttpsUrl } from '../sanitize'

export const KIND_USER_STATUS = 30315

export type UserStatusType = 'general' | 'music'

export interface UserStatusEntry {
  pubkey: string
  type: UserStatusType
  content: string
  url?: string
  expiration?: number
  createdAt: number
  eventId: string
}

export interface UserStatusRecord {
  general?: UserStatusEntry
  music?: UserStatusEntry
}

export function parseUserStatusEvent(ev: Event | null | undefined): UserStatusEntry | null {
  if (!ev || ev.kind !== KIND_USER_STATUS) return null
  const pubkey = ev.pubkey?.trim().toLowerCase() || ''
  if (!isValidHex64(pubkey)) return null

  const rawD = ev.tags?.find((t) => t[0] === 'd' && typeof t[1] === 'string')?.[1]?.trim()
  if (rawD !== 'general' && rawD !== 'music') return null

  const rawUrl = ev.tags?.find((t) => t[0] === 'r' && typeof t[1] === 'string')?.[1]
  const cleanUrl = rawUrl ? sanitizePublicHttpsUrl(rawUrl) ?? undefined : undefined

  let expiration: number | undefined
  const rawExp = ev.tags?.find((t) => t[0] === 'expiration' && typeof t[1] === 'string')?.[1]?.trim()
  if (rawExp && /^\d+$/.test(rawExp)) {
    const parsedExp = Number(rawExp)
    if (Number.isSafeInteger(parsedExp) && parsedExp > 0) {
      expiration = parsedExp
    }
  }

  const content = (ev.content || '').trim().slice(0, 180)
  return {
    pubkey,
    type: rawD,
    content,
    ...(cleanUrl ? { url: cleanUrl } : {}),
    ...(expiration ? { expiration } : {}),
    createdAt: ev.created_at,
    eventId: ev.id,
  }
}

export function isUserStatusActive(
  entry: UserStatusEntry | null | undefined,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  if (!entry || entry.content.length === 0) return false
  if (entry.expiration !== undefined && entry.expiration <= nowSec) return false
  return true
}

export function buildUserStatusEventTemplate(params: {
  type: UserStatusType
  content: string
  url?: string
  expirationSec?: number
  createdAt?: number
}): EventTemplate {
  const tags: string[][] = [['d', params.type]]
  if (params.url) {
    const cleanUrl = sanitizePublicHttpsUrl(params.url)
    if (cleanUrl) tags.push(['r', cleanUrl])
  }
  if (
    typeof params.expirationSec === 'number' &&
    Number.isFinite(params.expirationSec) &&
    params.expirationSec > 0
  ) {
    tags.push(['expiration', String(Math.floor(params.expirationSec))])
  }
  return {
    kind: KIND_USER_STATUS,
    created_at: params.createdAt ?? Math.floor(Date.now() / 1000),
    tags,
    content: params.content.trim().slice(0, 180),
  }
}
