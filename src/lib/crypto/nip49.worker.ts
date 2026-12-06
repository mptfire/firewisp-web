import { decryptNcryptsec, encryptNcryptsec } from './nip49'

type WorkerReq =
  | { id: number; op: 'decrypt'; ncryptsec: string; password: string }
  | {
      id: number
      op: 'encrypt'
      privkey: Uint8Array
      password: string
      logN?: number
      keySecurityByte?: 0x00 | 0x01 | 0x02
    }

self.onmessage = (e: MessageEvent<WorkerReq>) => {
  const msg = e.data
  if (!msg) return
  try {
    if (msg.op === 'decrypt') {
      const priv = decryptNcryptsec(msg.ncryptsec, msg.password)
      const copy = new Uint8Array(priv)
      priv.fill(0)
      self.postMessage({ id: msg.id, ok: true, result: copy }, { transfer: [copy.buffer] })
      return
    }
    const priv = msg.privkey
    try {
      const ncryptsec = encryptNcryptsec(priv, msg.password, msg.logN, msg.keySecurityByte)
      self.postMessage({ id: msg.id, ok: true, result: ncryptsec })
    } finally {
      priv.fill(0)
    }
  } catch (err) {
    self.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    })
  }
}
