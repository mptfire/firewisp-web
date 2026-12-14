import { sanitizePublicHttpsUrl } from '../sanitize'

export interface WhepSession {
  stream: MediaStream
  close: () => Promise<void>
}

export interface ConnectWhepOptions {
  timeoutMs?: number
  onDisconnected?: () => void
}

const DEFAULT_WHEP_TIMEOUT_MS = 8000
const ICE_GATHER_WAIT_MS = 1200

function waitForIceGathering(pc: RTCPeerConnection, maxWaitMs: number): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise<void>((resolve) => {
    let settled = false
    const finish = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      pc.removeEventListener('icegatheringstatechange', onStateChange)
      resolve()
    }
    const onStateChange = () => {
      if (pc.iceGatheringState === 'complete') finish()
    }
    const timer = setTimeout(finish, maxWaitMs)
    pc.addEventListener('icegatheringstatechange', onStateChange)
  })
}

function resolveSafeWhepResourceUrl(locationHeader: string | null, baseUrl: string): string | null {
  if (!locationHeader) return null
  try {
    const resolved = new URL(locationHeader, baseUrl).toString()
    return sanitizePublicHttpsUrl(resolved)
  } catch {
    return null
  }
}

/**
 * Connects a recvonly WebRTC peer to a WHEP endpoint with zero STUN/TURN IP-leak configuration
 * and strict public-HTTPS SSRF / no-credentials / no-referrer guards.
 */
export async function connectWhepStream(
  rawUrl: string,
  video: HTMLVideoElement,
  options: ConnectWhepOptions = {},
): Promise<WhepSession> {
  const safeUrl = sanitizePublicHttpsUrl(rawUrl)
  if (!safeUrl) {
    throw new Error('Blocked unsafe or non-public WHEP stream URL.')
  }
  if (typeof RTCPeerConnection === 'undefined') {
    throw new Error('WebRTC is not supported in this browser.')
  }

  const pc = new RTCPeerConnection({ iceServers: [] })
  const remoteStream = new MediaStream()
  let closed = false
  let resourceUrl: string | null = null
  let disconnectedNotified = false
  let disconnectTimer: ReturnType<typeof setTimeout> | null = null

  const clearDisconnectTimer = () => {
    if (disconnectTimer) {
      clearTimeout(disconnectTimer)
      disconnectTimer = null
    }
  }

  const notifyDisconnected = () => {
    if (closed || disconnectedNotified) return
    disconnectedNotified = true
    clearDisconnectTimer()
    options.onDisconnected?.()
  }

  pc.addTransceiver('video', { direction: 'recvonly' })
  pc.addTransceiver('audio', { direction: 'recvonly' })

  pc.ontrack = (evt) => {
    if (closed) return
    if (evt.track && !remoteStream.getTracks().includes(evt.track)) {
      remoteStream.addTrack(evt.track)
    }
    if (video.srcObject !== remoteStream) {
      video.srcObject = remoteStream
    }
  }

  pc.onconnectionstatechange = () => {
    if (closed) return
    const state = pc.connectionState
    if (state === 'connected') {
      clearDisconnectTimer()
      return
    }
    if (state === 'failed' || state === 'closed') {
      notifyDisconnected()
      return
    }
    if (state === 'disconnected' && !disconnectTimer) {
      disconnectTimer = setTimeout(() => {
        if (!closed && pc.connectionState === 'disconnected') {
          notifyDisconnected()
        }
      }, 4000)
    }
  }

  const close = async () => {
    if (closed) return
    closed = true
    clearDisconnectTimer()
    pc.ontrack = null
    pc.onconnectionstatechange = null
    for (const track of remoteStream.getTracks()) {
      try {
        track.stop()
      } catch {
        // ignore stopped track cleanup errors
      }
    }
    if (video.srcObject === remoteStream) {
      video.srcObject = null
    }
    try {
      pc.close()
    } catch {
      // ignore close errors
    }
    if (resourceUrl) {
      const target = resourceUrl
      resourceUrl = null
      try {
        await fetch(target, {
          method: 'DELETE',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          redirect: 'error',
        })
      } catch {
        // Best-effort teardown; server sessions also expire naturally
      }
    }
  }

  const controller = new AbortController()
  const timeoutMs = options.timeoutMs ?? DEFAULT_WHEP_TIMEOUT_MS
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs)

  try {
    const offer = await pc.createOffer()
    await pc.setLocalDescription(offer)
    await waitForIceGathering(pc, ICE_GATHER_WAIT_MS)
    const offerSdp = pc.localDescription?.sdp || offer.sdp
    if (!offerSdp) {
      throw new Error('Failed to build WebRTC SDP offer.')
    }

    const res = await fetch(safeUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/sdp',
        Accept: 'application/sdp',
      },
      body: offerSdp,
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: controller.signal,
    })

    if (!res.ok) {
      throw new Error(`WHEP endpoint returned HTTP ${res.status}`)
    }

    resourceUrl = resolveSafeWhepResourceUrl(res.headers.get('location'), safeUrl)
    const answerSdp = await res.text()
    if (!answerSdp || !answerSdp.trimStart().startsWith('v=')) {
      throw new Error('WHEP endpoint returned an invalid SDP answer.')
    }

    if (closed) {
      await close()
      throw new Error('WHEP connection closed before handshake completed.')
    }

    await pc.setRemoteDescription({ type: 'answer', sdp: answerSdp })
    if (video.srcObject !== remoteStream) {
      video.srcObject = remoteStream
    }

    return { stream: remoteStream, close }
  } catch (err) {
    await close()
    throw err
  } finally {
    clearTimeout(timeoutId)
  }
}
