import type { Event } from 'nostr-tools/pure'
import { computeHop3Entries, type WotEntry } from './wot'

export interface Hop3WorkerRequest {
  ownerPubkey: string
  follows: readonly string[]
  favorites?: readonly string[]
  hop2Entries: Readonly<Record<string, WotEntry>>
  hop2ContactEvents: readonly Event[]
  maxEntries?: number
}

export interface Hop3WorkerResponse {
  hop3Entries: Record<string, WotEntry>
}

if (typeof self !== 'undefined' && typeof (self as unknown as { document?: unknown }).document === 'undefined') {
  self.onmessage = (ev: MessageEvent<Hop3WorkerRequest>) => {
    try {
      const hop3Entries = computeHop3Entries(ev.data)
      ;(self as unknown as { postMessage: (msg: Hop3WorkerResponse) => void }).postMessage({
        hop3Entries,
      })
    } catch {
      ;(self as unknown as { postMessage: (msg: Hop3WorkerResponse) => void }).postMessage({
        hop3Entries: {},
      })
    }
  }
}

export async function computeHop3InWorker(
  input: Hop3WorkerRequest,
): Promise<Record<string, WotEntry>> {
  if (typeof Worker === 'undefined') {
    return computeHop3Entries(input)
  }

  return new Promise((resolve) => {
    let settled = false
    let worker: Worker | null = null

    const finish = (result: Record<string, WotEntry>) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try {
        worker?.terminate()
      } catch {
        // ignore termination errors
      }
      resolve(result)
    }

    const timer = setTimeout(() => {
      finish(computeHop3Entries(input))
    }, 10_000)

    try {
      worker = new Worker(new URL('./wotWorker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (ev: MessageEvent<Hop3WorkerResponse>) => {
        finish(ev.data?.hop3Entries ?? {})
      }
      worker.onerror = () => {
        finish(computeHop3Entries(input))
      }
      worker.postMessage(input)
    } catch {
      finish(computeHop3Entries(input))
    }
  })
}
