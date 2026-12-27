/**
 * Zero-dependency Cordn constants so UI components can display the canonical
 * Fire Wisp welcome room without statically pulling in ts-mls / @cordn/core.
 */

export const FIREWISP_CORDN_COORDINATOR_PUBKEY =
  'a70ed40c335ea8fb52c3eb8fb2fcf4848b51a3f3ec699fb401a78fa00b9c71e5'

export const FIREWISP_CORDN_RELAYS = [
  'wss://relay.firewisp.de',
  'wss://relay.contextvm.org',
  'wss://relay2.contextvm.org',
] as const

export const WELCOME_FIREWISP_ROOM_NAME = 'Welcome Fire Wisp'
export const WELCOME_FIREWISP_ROOM_DESC =
  'Official Fire Wisp Cordn MLS welcome room. Request to join — admin approval required.'

export const WELCOME_FIREWISP_GID = '301382a748781f20e50b48ecc9a91a49'

export const WELCOME_FIREWISP_INVITE_CODE =
  'cordn1qgthwumn8ghj7un9d3shjtnxd9ex2amfwdczuer9qgvhwumn8ghj7un9d3shjtnrdah8getcw3mx6tn0wfnsyxnhwden5te0wfjkcctexghxxmmww3jhsarkd5hx7un8qys2wrk5pse4a28m2tp7hrajln6gfz6350e7c6vlksq60raqpww8regqyqenqvfn8qexzde58qmnsvtxxgcx2dfsvg6rsetrvvukzwf3vy6rjera9hy'
