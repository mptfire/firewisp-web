import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Event } from 'nostr-tools/pure'
import { isLiveStreamFresh, isWhepStreamUrl, parseLiveActivity } from '../nostr/nip53'
import { connectWhepStream } from '../nostr/whepClient'
import {
  clearStreamProbeCacheForTests,
  probeHlsManifestLiveness,
  probeLiveStreamsBatch,
} from '../nostr/streamProbe'

function makeLiveEvent(tags: string[][], createdAt = 1_750_000_000): Event {
  return {
    id: 'a'.repeat(64),
    kind: 30311,
    pubkey: 'b'.repeat(64),
    sig: 'c'.repeat(128),
    content: '',
    created_at: createdAt,
    tags,
  }
}

describe('NIP-53 WHEP extraction & helpers', () => {
  it('detects public HTTPS WHEP URLs and rejects private/insecure ones', () => {
    expect(isWhepStreamUrl('https://edge.example.com/whep/stream1')).toBe(true)
    expect(isWhepStreamUrl('https://edge.example.com/live/room/whep')).toBe(true)
    expect(isWhepStreamUrl('https://whep.example.com/channel/abc')).toBe(true)
    expect(isWhepStreamUrl('https://edge.example.com/live/stream1.m3u8')).toBe(false)
    expect(isWhepStreamUrl('http://127.0.0.1:8889/whep/stream1')).toBe(false)
    expect(isWhepStreamUrl('http://192.168.1.50/whep')).toBe(false)
  })

  it('extracts both explicit whep tags and WHEP streaming tags while preserving HLS fallback', () => {
    const ev1 = makeLiveEvent([
      ['d', 'room-1'],
      ['status', 'live'],
      ['streaming', 'https://cdn.example.com/hls/room-1.m3u8'],
      ['whep', 'https://cdn.example.com/whep/room-1'],
    ])
    const parsed1 = parseLiveActivity(ev1)
    expect(parsed1?.streamingUrl).toBe('https://cdn.example.com/hls/room-1.m3u8')
    expect(parsed1?.whepUrl).toBe('https://cdn.example.com/whep/room-1')

    const ev2 = makeLiveEvent([
      ['d', 'room-2'],
      ['status', 'live'],
      ['streaming', 'https://cdn.example.com/room-2/whep'],
      ['streaming', 'https://cdn.example.com/hls/room-2.m3u8'],
    ])
    const parsed2 = parseLiveActivity(ev2)
    expect(parsed2?.whepUrl).toBe('https://cdn.example.com/room-2/whep')
    expect(parsed2?.streamingUrl).toBe('https://cdn.example.com/hls/room-2.m3u8')

    const whepOnlyEv = makeLiveEvent([
      ['d', 'room-3'],
      ['status', 'live'],
      ['whep', 'https://cdn.example.com/whep/room-3'],
    ])
    const parsed3 = parseLiveActivity(whepOnlyEv)
    expect(parsed3?.whepUrl).toBe('https://cdn.example.com/whep/room-3')
    expect(
      isLiveStreamFresh(
        { activity: parsed3!, chatters: [], lastChatAt: 0 },
        1_750_000_010,
      ),
    ).toBe(true)
  })
})

describe('connectWhepStream', () => {
  const originalFetch = globalThis.fetch
  const originalRtc = globalThis.RTCPeerConnection
  const originalMediaStream = globalThis.MediaStream

  beforeEach(() => {
    class MockMediaStream {
      private tracks: Array<{ stop: () => void }> = []
      addTrack(t: { stop: () => void }) {
        this.tracks.push(t)
      }
      getTracks() {
        return this.tracks
      }
    }
    ;(globalThis as unknown as { MediaStream: unknown }).MediaStream = MockMediaStream
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    globalThis.RTCPeerConnection = originalRtc
    globalThis.MediaStream = originalMediaStream
    vi.restoreAllMocks()
  })

  it('rejects private or non-HTTPS URLs before creating WebRTC peer or fetching', async () => {
    const fetchMock = vi.fn()
    globalThis.fetch = fetchMock as unknown as typeof fetch
    const video = { srcObject: null } as unknown as HTMLVideoElement

    await expect(connectWhepStream('http://192.168.1.5/whep', video)).rejects.toThrow(
      /unsafe|non-public/i,
    )
    await expect(connectWhepStream('https://localhost:8443/whep', video)).rejects.toThrow(
      /unsafe|non-public/i,
    )
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('uses iceServers:[], posts SDP offer without credentials, applies answer, and DELETEs sanitized Location on close', async () => {
    const rtcConfigs: RTCConfiguration[] = []
    const transceivers: Array<{ kind: string; init: unknown }> = []
    const trackStopMock = vi.fn()
    let closedPeer = false

    class MockRtc {
      iceGatheringState: RTCIceGatheringState = 'complete'
      connectionState: RTCPeerConnectionState = 'connected'
      localDescription: RTCSessionDescription | null = null
      ontrack: ((evt: { track: { stop: () => void } }) => void) | null = null
      onconnectionstatechange: (() => void) | null = null

      constructor(config: RTCConfiguration) {
        rtcConfigs.push(config)
      }
      addEventListener() {}
      removeEventListener() {}
      addTransceiver(kind: string, init: unknown) {
        transceivers.push({ kind, init })
        return {} as RTCRtpTransceiver
      }
      async createOffer() {
        return { type: 'offer' as const, sdp: 'v=0\r\no=- 1 1 IN IP4 0.0.0.0\r\n' }
      }
      async setLocalDescription(desc: RTCSessionDescriptionInit) {
        this.localDescription = desc as RTCSessionDescription
      }
      async setRemoteDescription() {
        this.ontrack?.({ track: { stop: trackStopMock } })
      }
      close() {
        closedPeer = true
      }
    }

    globalThis.RTCPeerConnection = MockRtc as unknown as typeof RTCPeerConnection
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response('v=0\r\no=- 2 1 IN IP4 1.1.1.1\r\n', {
          status: 201,
          headers: { Location: '/whep/session/xyz' },
        }),
      )
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    globalThis.fetch = fetchMock as unknown as typeof fetch

    const video = { srcObject: null } as unknown as HTMLVideoElement
    const session = await connectWhepStream('https://stream.example.com/whep/live', video)

    expect(rtcConfigs[0]).toEqual({ iceServers: [] })
    expect(transceivers).toEqual([
      { kind: 'video', init: { direction: 'recvonly' } },
      { kind: 'audio', init: { direction: 'recvonly' } },
    ])
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: 'POST',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
    expect(video.srcObject).toBe(session.stream)

    await session.close()
    expect(closedPeer).toBe(true)
    expect(trackStopMock).toHaveBeenCalledTimes(1)
    expect(video.srcObject).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(fetchMock.mock.calls[1][0]).toBe('https://stream.example.com/whep/session/xyz')
    expect(fetchMock.mock.calls[1][1]).toMatchObject({
      method: 'DELETE',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })
  })
})

describe('probeHlsManifestLiveness & probeLiveStreamsBatch', () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    clearStreamProbeCacheForTests()
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
  })

  it('distinguishes live manifests, VOD #EXT-X-ENDLIST, master playlists, 404/410 offline, and CORS unknown', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('#EXTM3U\n#EXTINF:2.0,\nseg1.ts\n', { status: 200 }))
      .mockResolvedValueOnce(
        new Response('#EXTM3U\n#EXTINF:2.0,\nseg1.ts\n#EXT-X-ENDLIST\n', { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response('#EXTM3U\n#EXT-X-STREAM-INF:BANDWIDTH=1200000\n720p.m3u8\n#EXT-X-ENDLIST\n', {
          status: 200,
        }),
      )
      .mockResolvedValueOnce(new Response('Not Found', { status: 404 }))
      .mockRejectedValueOnce(new TypeError('CORS blocked'))
    globalThis.fetch = fetchMock as unknown as typeof fetch

    expect(
      await probeHlsManifestLiveness('https://cdn.example.com/a.m3u8', { bypassCache: true }),
    ).toBe('live')
    expect(fetchMock.mock.calls[0][1]).toMatchObject({
      method: 'GET',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
    })

    expect(
      await probeHlsManifestLiveness('https://cdn.example.com/b.m3u8', { bypassCache: true }),
    ).toBe('ended')
    expect(
      await probeHlsManifestLiveness('https://cdn.example.com/master.m3u8', { bypassCache: true }),
    ).toBe('live')
    expect(
      await probeHlsManifestLiveness('https://cdn.example.com/c.m3u8', { bypassCache: true }),
    ).toBe('offline')
    expect(
      await probeHlsManifestLiveness('https://cdn.example.com/cors.m3u8', { bypassCache: true }),
    ).toBe('unknown')
  })

  it('caches probe outcomes and probes batches with bounded concurrency', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response('#EXTM3U\n#EXTINF:2.0,\n1.ts\n', { status: 200 }))
      .mockResolvedValueOnce(new Response(null, { status: 410 }))
    globalThis.fetch = fetchMock as unknown as typeof fetch

    expect(await probeHlsManifestLiveness('https://cdn.example.com/cached.m3u8')).toBe('live')
    expect(await probeHlsManifestLiveness('https://cdn.example.com/cached.m3u8')).toBe('live')
    expect(fetchMock).toHaveBeenCalledTimes(1)

    const batch = await probeLiveStreamsBatch([
      { aTag: '30311:1:live', url: 'https://cdn.example.com/cached.m3u8' },
      { aTag: '30311:2:gone', url: 'https://cdn.example.com/gone.m3u8' },
    ])
    expect(batch).toEqual({
      '30311:1:live': 'live',
      '30311:2:gone': 'offline',
    })
  })
})
