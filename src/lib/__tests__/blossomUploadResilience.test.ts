import { generateSecretKey } from 'nostr-tools/pure'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  blossomUploadAttemptTimeoutMs,
  clearBlossomServerCapabilitiesForTests,
  sha256Hex,
  uploadToBlossom,
} from '../nostr/blossom'
import { LocalKeySigner } from '../nostr/signer'

function makeSigner() {
  return new LocalKeySigner(generateSecretKey())
}

async function hashOf(blob: Blob): Promise<string> {
  return sha256Hex(await blob.arrayBuffer())
}

describe('uploadToBlossom resilience (timeout, retry, /media capability memory)', () => {
  afterEach(() => {
    vi.useRealTimers()
    clearBlossomServerCapabilitiesForTests()
  })

  it('remembers a /media 404 "not offered" server and skips /media on the next upload', async () => {
    const signer = makeSigner()
    const payload = new Blob(['gif-bytes'], { type: 'image/gif' })
    const calls: string[] = []
    const goodHash = await hashOf(payload)
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input)
      calls.push(url)
      if (url.endsWith('/media')) {
        return new Response("Media optimization (BUD-05) isn't offered here", { status: 404 })
      }
      return new Response(
        JSON.stringify({
          url: `https://ditto.example/${goodHash}.gif`,
          sha256: goodHash,
          size: payload.size,
          type: 'image/gif',
        }),
        { status: 200 },
      )
    }
    try {
      const first = await uploadToBlossom(payload, 'image/gif', signer, ['https://ditto.example'], fakeFetch)
      expect(first.server).toBe('https://ditto.example')
      expect(calls).toEqual(['https://ditto.example/media', 'https://ditto.example/upload'])

      calls.length = 0
      const second = await uploadToBlossom(payload, 'image/gif', signer, ['https://ditto.example'], fakeFetch)
      expect(second.server).toBe('https://ditto.example')
      expect(calls).toEqual(['https://ditto.example/upload'])
    } finally {
      signer.destroy()
    }
  })

  it('remembers a /media 401 "invalid action" server (no BUD-05 auth kind) and skips /media next time', async () => {
    const signer = makeSigner()
    const payload = new Blob(['gif-bytes'], { type: 'image/gif' })
    const calls: string[] = []
    const goodHash = await hashOf(payload)
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input)
      calls.push(url)
      if (url.endsWith('/media')) {
        return new Response('invalid action in auth event', { status: 401 })
      }
      return new Response(
        JSON.stringify({
          url: `https://primal.example/${goodHash}.gif`,
          sha256: goodHash,
          size: payload.size,
          type: 'image/gif',
        }),
        { status: 200 },
      )
    }
    try {
      await uploadToBlossom(payload, 'image/gif', signer, ['https://primal.example'], fakeFetch)
      expect(calls).toEqual(['https://primal.example/media', 'https://primal.example/upload'])
      calls.length = 0
      await uploadToBlossom(payload, 'image/gif', signer, ['https://primal.example'], fakeFetch)
      expect(calls).toEqual(['https://primal.example/upload'])
    } finally {
      signer.destroy()
    }
  })

  it('aborts a hanging /media request after the timeout and falls back to /upload', async () => {
    vi.useFakeTimers()
    const signer = makeSigner()
    const payload = new Blob(['gif-bytes'], { type: 'image/gif' })
    const calls: string[] = []
    const goodHash = await hashOf(payload)
    let signalMediaCalled: () => void = () => {}
    const mediaCalled = new Promise<void>((resolve) => {
      signalMediaCalled = resolve
    })
    const fakeFetch: typeof fetch = (input, init) => {
      const url = String(input)
      calls.push(url)
      if (url.endsWith('/media')) {
        signalMediaCalled()
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('The operation was aborted')
            err.name = 'AbortError'
            reject(err)
          })
        })
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            url: `https://slow.example/${goodHash}.gif`,
            sha256: goodHash,
            size: payload.size,
            type: 'image/gif',
          }),
          { status: 200 },
        ),
      )
    }
    try {
      const p = uploadToBlossom(payload, 'image/gif', signer, ['https://slow.example'], fakeFetch)
      await mediaCalled
      await vi.advanceTimersByTimeAsync(blossomUploadAttemptTimeoutMs(payload.size) + 50)
      const res = await p
      expect(res.server).toBe('https://slow.example')
      expect(res.url).toBe(`https://slow.example/${goodHash}.gif`)
      expect(calls).toEqual(['https://slow.example/media', 'https://slow.example/upload'])
      // Timeout is bounded and scales with file size (no unbounded multi-minute spin)
      expect(blossomUploadAttemptTimeoutMs(0)).toBe(15_000)
      expect(blossomUploadAttemptTimeoutMs(5 * 1024 * 1024)).toBe(15_000 + 27_000)
      expect(blossomUploadAttemptTimeoutMs(10 * 1024 * 1024)).toBeLessThanOrEqual(70_000)
    } finally {
      signer.destroy()
    }
  })

  it('retries a transient 503 once and succeeds without moving to the next server', async () => {
    const signer = makeSigner()
    const payload = new Blob(['bin'], { type: 'application/octet-stream' })
    let attempt = 0
    const calls: string[] = []
    const goodHash = await hashOf(payload)
    const fakeFetch: typeof fetch = async (input) => {
      calls.push(String(input))
      attempt += 1
      if (attempt === 1) return new Response('bad gateway', { status: 503 })
      return new Response(
        JSON.stringify({
          url: `https://transient.example/${goodHash}.bin`,
          sha256: goodHash,
          size: payload.size,
          type: 'application/octet-stream',
        }),
        { status: 200 },
      )
    }
    try {
      const res = await uploadToBlossom(
        payload,
        'application/octet-stream',
        signer,
        ['https://transient.example', 'https://other.example'],
        fakeFetch,
      )
      expect(res.server).toBe('https://transient.example')
      expect(calls).toEqual(['https://transient.example/upload', 'https://transient.example/upload'])
    } finally {
      signer.destroy()
    }
  })

  it('does not retry a non-transient 4xx and moves on to the next server', async () => {
    const signer = makeSigner()
    const payload = new Blob(['bin'], { type: 'application/octet-stream' })
    const calls: string[] = []
    const goodHash = await hashOf(payload)
    const fakeFetch: typeof fetch = async (input) => {
      const url = String(input)
      calls.push(url)
      if (url.startsWith('https://denied.example')) {
        return new Response('nope', { status: 403, headers: { 'X-Reason': 'Forbidden' } })
      }
      return new Response(
        JSON.stringify({
          url: `https://fallback.example/${goodHash}.bin`,
          sha256: goodHash,
          size: payload.size,
          type: 'application/octet-stream',
        }),
        { status: 200 },
      )
    }
    try {
      const res = await uploadToBlossom(
        payload,
        'application/octet-stream',
        signer,
        ['https://denied.example', 'https://fallback.example'],
        fakeFetch,
      )
      expect(res.server).toBe('https://fallback.example')
      expect(res.fallbackFrom?.reason).toBe('/upload: Forbidden')
      expect(calls).toEqual(['https://denied.example/upload', 'https://fallback.example/upload'])
    } finally {
      signer.destroy()
    }
  })
})
