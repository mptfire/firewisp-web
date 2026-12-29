/**
 * Shared E2EE Messaging Adapter Contract (Web — mirrors Android MessageTransport).
 * Zero crypto dependencies in this module so UI/routing code stays lightweight and tree-shakable.
 */

export type TransportProtocol = 'nip17' | 'firemail' | 'marmot' | 'cordn'

/** Prefixed ConversationId prevents cross-protocol state merging: "nip17:...", "firemail:...", "marmot:...", "cordn:..." */
export type ConversationId = `${TransportProtocol}:${string}`
export type MessageId = string

export type DeliveryState =
  | 'queued'
  | 'sending'
  | 'sent'
  | 'partial'
  | 'failed'
  | 'rejected_by_signer'

export interface MetadataDisclosure {
  relayOrCoordinator: string
  exposesSenderPubkey: boolean
  exposesTimingAndVolume: boolean
  notes: string
}

export interface ProtocolVisualMeta {
  id: TransportProtocol
  shortLabel: string
  fullLabel: string
  securitySummary: string
  barClass: string
  badgeClass: string
  dotClass: string
  status: 'active' | 'experimental'
}

export const PROTOCOL_META: Record<TransportProtocol, ProtocolVisualMeta> = {
  nip17: {
    id: 'nip17',
    shortLabel: 'NIP-17',
    fullLabel: 'NIP-17 · Standard Nostr E2EE',
    securitySummary: 'NIP-59 gift-wrapped NIP-44 encryption (no forward secrecy)',
    barClass: 'bg-amber-600/90 dark:bg-amber-500/85',
    badgeClass: 'bg-amber-500/15 text-amber-800 dark:text-amber-300',
    dotClass: 'bg-amber-600 dark:bg-amber-400',
    status: 'active',
  },
  firemail: {
    id: 'firemail',
    shortLabel: 'Firemail',
    fullLabel: 'Firemail · Encrypted Nostr Email',
    securitySummary: 'NIP-59 wrapped kind:1301 RFC 2822 email (Blossom AES-GCM attachments)',
    barClass: 'bg-sky-600/90 dark:bg-sky-500/85',
    badgeClass: 'bg-sky-500/15 text-sky-800 dark:text-sky-400',
    dotClass: 'bg-sky-600 dark:bg-sky-400',
    status: 'active',
  },
  marmot: {
    id: 'marmot',
    shortLabel: 'Marmot',
    fullLabel: 'Marmot · MLS Forward-Secret E2EE',
    securitySummary: 'RFC 9420 MLS over Nostr (kinds 443/444/445/10051/30443 — experimental)',
    barClass: 'bg-emerald-600/90 dark:bg-emerald-500/85',
    badgeClass: 'bg-emerald-500/15 text-emerald-800 dark:text-emerald-400',
    dotClass: 'bg-emerald-600 dark:bg-emerald-400',
    status: 'experimental',
  },
  cordn: {
    id: 'cordn',
    shortLabel: 'CRDN',
    fullLabel: 'Cordn · Coordinator MLS (CRDN)',
    securitySummary: 'RFC 9420 MLS over ContextVM coordinator (kind:25910 — experimental, unaudited)',
    barClass: 'bg-violet-600/90 dark:bg-violet-500/85',
    badgeClass: 'bg-violet-500/15 text-violet-800 dark:text-violet-300',
    dotClass: 'bg-violet-600 dark:bg-violet-400',
    status: 'experimental',
  },
}

export interface StarterRoomDef {
  id: string
  protocol: 'cordn' | 'marmot' | 'forum'
  name: string
  description: string
  adminPubkey: string
  relayUrl: string
  joinPolicy: 'admin-approval' | 'admission-gate' | 'invite-only'
  inviteHint: string
}

export const FIREWISP_OWNER_PUBKEY =
  '1408bad049bab8a38b976075affe413c3521bbeef62cc4ce3555299f4971f2ca'

export const STARTER_ROOMS: readonly StarterRoomDef[] = [
  {
    id: 'welcome-firewisp-cordn',
    protocol: 'cordn',
    name: 'Welcome Fire Wisp',
    description:
      'Official Fire Wisp Cordn MLS welcome room. Request to join — admin approval required (1-tap approve or instant MLS epoch kick).',
    adminPubkey: FIREWISP_OWNER_PUBKEY,
    relayUrl: 'wss://relay.firewisp.de',
    joinPolicy: 'admin-approval',
    inviteHint: 'Paste a cordn1… invite link or request approval from the room admin',
  },
  {
    id: 'firewisp-talk-forum',
    protocol: 'forum',
    name: 'Fire Wisp Talk',
    description:
      'Protected NIP-42 + NIP-70 Nostr forum (talk.firewisp.de) with 7 community boards and 5,000-grain anti-spam gate.',
    adminPubkey: FIREWISP_OWNER_PUBKEY,
    relayUrl: 'wss://talk.firewisp.de',
    joinPolicy: 'admission-gate',
    inviteHint: 'https://talk.firewisp.de/#pay',
  },
]

export interface AttachmentRef {
  url: string
  mimeType: string
  sizeBytes: number
  sha256Hex?: string
  encryptionNonceHex?: string
  mip04Version?: 'mip04-v2'
}

export interface ConversationSummary {
  id: ConversationId
  protocol: TransportProtocol
  title: string
  memberPubkeys: string[]
  isAdmin: boolean
  unreadCount: number
  lastMessagePreview?: string
  lastTimestampSec: number
  securityWarning?: string
  disclosure?: MetadataDisclosure
}

export interface DecryptedMessage {
  id: MessageId
  conversationId: ConversationId
  senderPubkey: string
  text: string
  safeAttachmentRefs: AttachmentRef[]
  replyToId?: MessageId
  createdAtSec: number
  deliveryState: DeliveryState
}

export type SendResult =
  | { status: 'accepted'; messageId: MessageId; relayCount: number }
  | { status: 'signer_rejected' }
  | { status: 'retryable_error'; reason: string }
  | { status: 'permanent_error'; reason: string }

export interface TransportHealth {
  connectedEndpoints: number
  degradedEndpoints: number
  pendingOutboundCount: number
  lastSyncEpochSec: number | null
  warning?: string
}

export interface MessageTransport {
  readonly protocol: TransportProtocol
  getHealth(): TransportHealth
  subscribeConversations(cb: (items: ConversationSummary[]) => void): () => void
  subscribeMessages(
    conversationId: ConversationId,
    cb: (items: DecryptedMessage[]) => void,
    limit?: number,
  ): () => void
  start(accountPubkeyHex: string): Promise<void>
  stop(): Promise<void>
  catchUp(): Promise<void>
  sendText(
    conversationId: ConversationId,
    text: string,
    replyToId?: MessageId,
  ): Promise<SendResult>
  markRead(conversationId: ConversationId): Promise<void>
}

export interface GroupCapableTransport extends MessageTransport {
  createGroup(
    title: string,
    memberPubkeys: string[],
    coordinatorHint?: string,
  ): Promise<ConversationId>
  addMembersAtomic(conversationId: ConversationId, memberPubkeys: string[]): Promise<void>
  removeMember(conversationId: ConversationId, memberPubkey: string): Promise<void>
  leaveGroup(conversationId: ConversationId): Promise<void>
  exportEncryptedBackup(passphrase: string): Promise<Uint8Array>
}
