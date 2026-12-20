import type { Event } from 'nostr-tools/pure'
import { liveNaddrFromATag } from './nip53'
import type { NotificationClassification } from './notificationClassifier'

/**
 * Resolves where a notification row should navigate.
 * - kind:1 / kind:1111 events open their own thread `/e/<id>`.
 * - Reposts / reactions / replies / zaps open the target note `/e/<targetId>`.
 * - A target that is a **live-stream chat message (kind:1311)** with a `30311:` `a` tag opens the
 *   live stream chat `/live/<naddr>` — a chat message has no note thread history to show.
 * - Scrap receipts with a stream coordinate open the stream; otherwise the actor's profile.
 */
export function notificationLinkTarget(
  ev: Pick<Event, 'id' | 'kind'>,
  cls: Pick<NotificationClassification, 'targetEventId' | 'streamCoordinate'>,
  events: Record<string, Event | undefined> | undefined,
  actorPubkey: string,
): string {
  if (ev.kind === 1 || ev.kind === 1111) return `/e/${ev.id}`
  if (cls.targetEventId) {
    const target = events?.[cls.targetEventId]
    if (target && target.kind === 1311) {
      const aTag = target.tags.find((t) => t[0] === 'a')?.[1]
      const naddr = liveNaddrFromATag(aTag)
      if (naddr) return `/live/${naddr}`
    }
    return `/e/${cls.targetEventId}`
  }
  if (cls.streamCoordinate) return `/live/${cls.streamCoordinate}`
  return `/p/${actorPubkey}`
}
