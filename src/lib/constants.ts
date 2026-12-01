export interface RelayEntry {
  url: string
  read: boolean
  write: boolean
}

export const FIREWISP_RELAY = 'wss://relay.firewisp.de'
export const LEGACY_FIREWISP_RELAY = 'wss://firewisp.relay.rtard.de'
export const TRENDING_RELAY = 'wss://trending.relays.land'
export const CURATED_EXPLORE_RELAYS = [
  FIREWISP_RELAY,
  'wss://nostr.wine',
  'wss://relay.primal.net',
  TRENDING_RELAY,
]
export const DEFAULT_BLOSSOM_PRIMARY = 'https://blossom.nostr.build'
export const DEFAULT_BLOSSOM_FALLBACK = 'https://blossom.primal.net'

export const ANDROID_APP_URL = 'https://app.firewisp.de/'
export const ZAPSTORE_URL = 'https://zapstore.dev/apps/de.rtard.wisp'

export const DEVELOPER_NAME = 'Steve'
export const DEVELOPER_NPUB = 'npub1zsyt45zfh2u28zuhvp66lljp8s6jrwlw7ckvfn34255e7jt37t9qx0xwsm'
export const DEVELOPER_PUBKEY = '1408bad049bab8a38b976075affe413c3521bbeef62cc4ce3555299f4971f2ca'
export const DEVELOPER_LUD16 = 'mypathtofire@rizful.com'

export const DEFAULT_RELAYS: RelayEntry[] = [
  { url: FIREWISP_RELAY, read: true, write: true },
  { url: 'wss://relay.damus.io', read: true, write: true },
  { url: 'wss://relay.primal.net', read: true, write: true },
  { url: 'wss://nos.lol', read: true, write: true },
  { url: 'wss://purplepag.es', read: true, write: false },
]

export const DEFAULT_BLOSSOM_SERVERS: string[] = [
  DEFAULT_BLOSSOM_PRIMARY,
  DEFAULT_BLOSSOM_FALLBACK,
]

export const DEFAULT_NOTE_POW_BITS = 16
export const DEFAULT_REACTION_POW_BITS = 12

export const NIP49_MIN_LOG_N = 12
export const NIP49_MAX_LOG_N = 20

export const MAX_BLOSSOM_UPLOAD_BYTES = 10 * 1024 * 1024 // 10 MB
export const CLIENT_TAG_VALUE = 'Fire Wisp'
export const PROFILES_CACHE_KEY = 'firewisp_profiles_cache_v1'

// Speed-pass cache, relay, batching, and quorum constants
export const PROFILE_INDEXER_RELAYS = [
  'wss://purplepag.es',
  'wss://relay.primal.net',
  FIREWISP_RELAY,
] as const

export const MAX_VERIFIED_EVENTS = 10_000
export const MAX_CACHED_PROFILES_IDB = 3_000
export const IDB_PROFILE_PRUNE_TARGET = 2_700

export const MAX_PROFILE_RELAYS = 6
export const MAX_FEED_RELAYS = 6

export const PROFILE_CHUNK_SIZE = 100
export const PROFILE_CHUNK_CONCURRENCY = 2
export const FEED_AUTHOR_DEBOUNCE_MS = 80
export const PROFILE_STREAM_FLUSH_MS = 60

export const FEED_AUTHOR_CHUNK_SIZE = 400
export const FEED_MAX_LIVE_CHUNKS = 3
export const FEED_INITIAL_BATCH_MS = 50
export const FEED_LOADING_FALLBACK_MS = 3_000

export const ENGAGEMENT_MIN_NOTES = 15
export const ENGAGEMENT_DEBOUNCE_MS = 250
export const ENGAGEMENT_CHUNK_SIZE = 50

export const MUTE_DECRYPT_TIMEOUT_MS = 1_500

// Speed Pass Part #3 — NIP-65 Outbox-Model Relay Routing
export const MAX_OUTBOX_SOCKETS = 12
export const MAX_RELAYS_PER_USER = 6
export const MAX_CACHED_RELAY_LISTS_IDB = 3_000
export const IDB_RELAY_LIST_PRUNE_TARGET = 2_700
export const RELAY_LIST_TTL_MS = 24 * 60 * 60 * 1000 // 24h
export const MAX_DELTA_OUTBOX_RELAYS = 4
export const MAX_PUBLISH_RELAYS = 10
export const MAX_ENGAGEMENT_RELAYS = 6
export const MAX_FALLBACK_READ_RELAYS = 4
export const OUTBOX_MAX_CHUNK_LIMIT = 160
export const RELAY_BACKFILL_MAX_MS = 8_000
export const FEED_EXCLUDED_INDEXER_RELAYS = ['wss://purplepag.es'] as const
