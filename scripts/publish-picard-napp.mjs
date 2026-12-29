#!/usr/bin/env node
/**
 * Publishes a Picard web napp directory (metadata.json + assets) to Blossom
 * servers and Nostr relays as a signed kind:35130 manifest event.
 *
 * Secret key is read from NAPP_SIGNER_KEY env var (hex or nsec) — never logged.
 */
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { finalizeEvent, getPublicKey } from 'nostr-tools/pure'
import * as nip19 from 'nostr-tools/nip19'

const MIME_BY_EXT = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
}

const DEFAULT_SERVERS = [
  'https://relay.nostrapps.com',
  'https://nostr.download',
  'https://blossom.mypathtofire.de',
]
const DEFAULT_RELAYS = [
  'wss://relay.nostrapps.com',
  'wss://relay.firewisp.de',
  'wss://relay.primal.net',
  'wss://nos.lol',
]

function parseKeyBytes(raw) {
  const clean = String(raw || '').trim()
  if (!clean) throw new Error('Missing NAPP_SIGNER_KEY')
  if (/^[0-9a-f]{64}$/i.test(clean)) return Buffer.from(clean, 'hex')
  if (clean.startsWith('nsec1')) {
    const dec = nip19.decode(clean)
    if (dec.type !== 'nsec') throw new Error('Invalid nsec')
    return Buffer.from(dec.data)
  }
  throw new Error('NAPP_SIGNER_KEY must be 64-hex or nsec1...')
}

function collectFiles(rootDir, rel = '') {
  const out = []
  const dir = path.join(rootDir, rel)
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const childRel = rel ? `${rel}/${entry.name}` : entry.name
    if (entry.isDirectory()) {
      out.push(...collectFiles(rootDir, childRel))
    } else if (entry.isFile()) {
      const full = path.join(rootDir, childRel)
      const buf = fs.readFileSync(full)
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
      const ext = path.extname(entry.name).toLowerCase()
      out.push({
        webPath: `/${childRel.replaceAll(path.sep, '/')}`,
        buf,
        sha256,
        mime: MIME_BY_EXT[ext] || 'application/octet-stream',
      })
    }
  }
  return out
}

function makeBlossomAuthHeader(skBytes, sha256) {
  const now = Math.floor(Date.now() / 1000)
  const ev = finalizeEvent(
    {
      kind: 24242,
      created_at: now,
      tags: [
        ['t', 'upload'],
        ['x', sha256],
        ['expiration', String(now + 300)],
      ],
      content: 'Upload Picard napp asset',
    },
    skBytes,
  )
  return 'Nostr ' + Buffer.from(JSON.stringify(ev)).toString('base64')
}

async function uploadBlob(server, file, skBytes) {
  const url = server.replace(/\/+$/, '') + '/upload'
  const res = await fetch(url, {
    method: 'PUT',
    headers: {
      'Content-Type': file.mime,
      Authorization: makeBlossomAuthHeader(skBytes, file.sha256),
    },
    body: file.buf,
  })
  if (!res.ok) {
    const body = await res.text().catch(() => '')
    throw new Error(`${server} HTTP ${res.status}: ${body.slice(0, 120)}`)
  }
  const desc = await res.json()
  if (!desc?.sha256 || desc.sha256.toLowerCase() !== file.sha256.toLowerCase()) {
    throw new Error(`${server} sha256 mismatch`)
  }
  return desc
}

function publishToRelay(relayUrl, event) {
  return new Promise((resolve) => {
    const ws = new WebSocket(relayUrl)
    let settled = false
    const finish = (ok, detail) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      try { ws.close() } catch {}
      resolve({ relayUrl, ok, detail })
    }
    const timer = setTimeout(() => finish(false, 'timeout'), 8000)
    ws.addEventListener('open', () => {
      ws.send(JSON.stringify(['EVENT', event]))
    })
    ws.addEventListener('message', (msg) => {
      try {
        const data = JSON.parse(String(msg.data))
        if (Array.isArray(data) && data[0] === 'OK' && data[1] === event.id) {
          finish(Boolean(data[2]), String(data[3] || ''))
        }
      } catch {}
    })
    ws.addEventListener('error', () => finish(false, 'socket error'))
  })
}

async function main() {
  const nappDir = path.resolve(process.argv[2] || 'napps/firewisp-mini')
  const metaPath = path.join(nappDir, 'metadata.json')
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'))
  if (!meta.id) throw new Error('metadata.json missing id')

  const skBytes = parseKeyBytes(process.env.NAPP_SIGNER_KEY)
  const pubkey = getPublicKey(skBytes)
  const files = collectFiles(nappDir)

  console.log(`Publishing napp "${meta.title || meta.id}" (d=${meta.id}, ${files.length} files) as ${pubkey.slice(0, 16)}…`)

  const okServers = new Set()
  for (const file of files) {
    let stored = false
    for (const server of DEFAULT_SERVERS) {
      try {
        await uploadBlob(server, file, skBytes)
        okServers.add(server)
        stored = true
        console.log(`  [BLOSSOM OK] ${file.webPath} (${file.buf.length}B) -> ${server}`)
      } catch (err) {
        console.warn(`  [BLOSSOM WARN] ${file.webPath} -> ${err.message}`)
      }
    }
    if (!stored) {
      throw new Error(`Failed to upload ${file.webPath} to every Blossom server`)
    }
  }

  const tags = []
  for (const file of files) {
    tags.push(['path', file.webPath, file.sha256, file.mime])
  }
  for (const server of okServers) {
    tags.push(['server', server])
  }
  if (meta.title) tags.push(['title', String(meta.title)])
  if (meta.description) tags.push(['description', String(meta.description)])
  if (meta.icon) tags.push(['icon', meta.icon.startsWith('/') ? meta.icon : `/${meta.icon}`])
  for (const act of meta.actions || []) tags.push(['action', String(act)])
  for (const req of meta.requires || []) tags.push(['requires', String(req)])
  if (meta.initial_size?.width && meta.initial_size?.height) {
    tags.push(['initial_size', String(meta.initial_size.width), String(meta.initial_size.height)])
  }
  tags.push(['d', String(meta.id)])

  const event = finalizeEvent(
    {
      kind: 35130,
      created_at: Math.floor(Date.now() / 1000),
      tags,
      content: '',
    },
    skBytes,
  )

  const results = await Promise.all(DEFAULT_RELAYS.map((r) => publishToRelay(r, event)))
  for (const r of results) {
    console.log(`  [RELAY ${r.ok ? 'OK' : 'FAIL'}] ${r.relayUrl}${r.detail ? ` (${r.detail})` : ''}`)
  }
  const okRelays = results.filter((r) => r.ok).map((r) => r.relayUrl)
  if (!okRelays.length) throw new Error('Event rejected by all relays')

  const naddr = nip19.naddrEncode({
    identifier: String(meta.id),
    pubkey,
    kind: 35130,
    relays: okRelays,
  })
  console.log(`EVENT_ID=${event.id}`)
  console.log(`PUBKEY=${pubkey}`)
  console.log(`NAPP_ID=${pubkey.slice(0, 16)}~${meta.id}`)
  console.log(`NADDR=${naddr}`)
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err))
  process.exit(1)
})
