import { describe, expect, it } from 'vitest'
import {
  decodeCordnGroupMetadata,
  encodeCordnGroupMetadata,
  encodeGroupRef,
  isGroupAdmin,
} from '@cordn/core'
import {
  FIREWISP_CORDN_COORDINATOR_PUBKEY,
  FIREWISP_CORDN_RELAYS,
  WELCOME_FIREWISP_GID,
  WELCOME_FIREWISP_INVITE_CODE,
  parseCordnInviteOrGid,
} from '../../messaging/cordn/cordnRuntime'

const OWNER_PK = '1408bad049bab8a38b976075affe413c3521bbeef62cc4ce3555299f4971f2ca'
const OTHER_PK = 'a'.repeat(64)

describe('Cordn invite & admin policy', () => {
  it('decodes the pinned canonical Welcome Fire Wisp invite link', () => {
    const parsed = parseCordnInviteOrGid(WELCOME_FIREWISP_INVITE_CODE)
    expect(parsed.gid).toBe(WELCOME_FIREWISP_GID)
    expect(parsed.coordinatorPubkey).toBe(FIREWISP_CORDN_COORDINATOR_PUBKEY)
    expect(parsed.relays).toContain('wss://relay.firewisp.de')
  })

  it('round-trips a cordn1 invite link with Fire Wisp coordinator and relays', () => {
    const invite = encodeGroupRef({
      gid: 'welcome-firewisp-test-01',
      coordinatorPubkey: FIREWISP_CORDN_COORDINATOR_PUBKEY,
      relays: [...FIREWISP_CORDN_RELAYS],
    })
    expect(invite.startsWith('cordn1')).toBe(true)

    const parsed = parseCordnInviteOrGid(`Join here: ${invite}`)
    expect(parsed.gid).toBe('welcome-firewisp-test-01')
    expect(parsed.coordinatorPubkey).toBe(FIREWISP_CORDN_COORDINATOR_PUBKEY)
    expect(parsed.relays).toContain('wss://relay.firewisp.de')
  })

  it('defaults a bare room ID to the Fire Wisp Cordn coordinator', () => {
    const parsed = parseCordnInviteOrGid('deadbeef12345678')
    expect(parsed.gid).toBe('deadbeef12345678')
    expect(parsed.coordinatorPubkey).toBe(FIREWISP_CORDN_COORDINATOR_PUBKEY)
    expect(parsed.relays.length).toBeGreaterThanOrEqual(1)
  })

  it('rejects empty or whitespace-bearing invalid room IDs', () => {
    expect(() => parseCordnInviteOrGid('   ')).toThrow()
    expect(() => parseCordnInviteOrGid('not a valid cordn invite link')).toThrow()
  })

  it('enforces explicit admin pubkeys in Cordn group metadata', () => {
    const encoded = encodeCordnGroupMetadata({
      name: 'Welcome Fire Wisp',
      description: 'Official Fire Wisp Cordn MLS welcome room',
      adminPubkeys: [OWNER_PK],
    })
    const decoded = decodeCordnGroupMetadata(encoded)
    expect(decoded.name).toBe('Welcome Fire Wisp')
    expect(isGroupAdmin({ metadata: decoded, stablePubkey: OWNER_PK })).toBe(true)
    expect(isGroupAdmin({ metadata: decoded, stablePubkey: OTHER_PK })).toBe(false)
  })
})
