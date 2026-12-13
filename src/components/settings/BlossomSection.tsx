import { useState } from 'react'
import { ArrowUp, Cloud, Loader2, Plus, Send, Trash2, UploadCloud } from 'lucide-react'
import { useAuthStore } from '../../lib/store/useAuthStore'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import { BlossomGalleryModal } from '../BlossomGalleryModal'
import { SettingsSection } from './SettingsSection'

interface BlossomSectionProps {
  isOpen: boolean
  onToggle: (id: string) => void
}

/** BUD-03 Blossom media server configuration and kind: 10063 publishing. */
export function BlossomSection({ isOpen, onToggle }: BlossomSectionProps) {
  const blossomServers = useSettingsStore((s) => s.blossomServers)
  const addBlossomServer = useSettingsStore((s) => s.addBlossomServer)
  const removeBlossomServer = useSettingsStore((s) => s.removeBlossomServer)
  const setPrimaryBlossomServer = useSettingsStore((s) => s.setPrimaryBlossomServer)
  const publishBlossomList = useNostrStore((s) => s.publishBlossomList)
  const signer = useAuthStore((s) => s.signer)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)

  const [newBlossom, setNewBlossom] = useState('')
  const [blossomGalleryOpen, setBlossomGalleryOpen] = useState(false)
  const [publishingBlossom, setPublishingBlossom] = useState(false)
  const [blossomPublishStatus, setBlossomPublishStatus] = useState<{
    ok: boolean
    text: string
  } | null>(null)

  return (
    <SettingsSection
      id="blossom"
      title="Blossom Media Servers"
      icon={UploadCloud}
      accent="network"
      badge={<span className="text-[11px] text-fw-muted">{blossomServers.length} servers</span>}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[11px] text-fw-muted">BUD-03 (kind 10063)</span>
        <button
          type="button"
          onClick={() => setBlossomGalleryOpen(true)}
          className="px-2.5 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 border border-fw-outline-variant text-xs font-medium text-fw-accent-text flex items-center gap-1.5 cursor-pointer"
        >
          <Cloud className="w-3.5 h-3.5" />
          Browse Blossom Cloud
        </button>
      </div>
      <div className="space-y-1.5">
        {blossomServers.map((url, idx) => (
          <div
            key={url}
            className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-xs"
          >
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-mono truncate">{url}</span>
              {idx === 0 && (
                <span className="px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase bg-emerald-500/15 text-fw-success-text shrink-0">
                  Primary
                </span>
              )}
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {idx > 0 && (
                <button
                  type="button"
                  onClick={() => setPrimaryBlossomServer(url)}
                  title="Move to top as primary Blossom server"
                  className="px-2 py-1 rounded-lg bg-fw-surface-2 hover:bg-fw-surface-3 text-[10px] font-medium text-fw-text-secondary hover:text-fw-text flex items-center gap-1 cursor-pointer"
                >
                  <ArrowUp className="w-3 h-3 text-fw-accent-text" />
                  Primary
                </button>
              )}
              <button
                type="button"
                onClick={() => removeBlossomServer(url)}
                title="Remove Blossom server"
                aria-label={`Remove Blossom server ${url}`}
                className="p-1 text-fw-muted hover:text-fw-error-text cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        ))}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (addBlossomServer(newBlossom)) setNewBlossom('')
        }}
        className="flex gap-2"
      >
        <input
          type="text"
          value={newBlossom}
          onChange={(e) => setNewBlossom(e.target.value)}
          placeholder="https://blossom.example.com"
          className="flex-1 px-3 py-2 rounded-xl bg-fw-surface-1 border border-fw-outline-variant text-xs font-mono focus:outline-none focus:border-fw-primary"
        />
        <button
          type="submit"
          className="px-3.5 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-semibold flex items-center gap-1 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" /> Add
        </button>
      </form>

      {/* Publish BUD-03 Blossom Server List (kind 10063) */}
      <div className="pt-1 space-y-1.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11px] text-fw-muted">
            Save this server order to Nostr so Fire Wisp Web, Android, and other clients use it automatically.
          </span>
          <button
            type="button"
            disabled={publishingBlossom || blossomServers.length === 0}
            onClick={async () => {
              if (!signer?.canSign) {
                openAuthModal()
                return
              }
              setBlossomPublishStatus(null)
              setPublishingBlossom(true)
              try {
                const res = await publishBlossomList(blossomServers)
                setBlossomPublishStatus({
                  ok: true,
                  text: `Published ${res.publishedCount} Blossom ${res.publishedCount === 1 ? 'server' : 'servers'} (kind 10063) to ${res.okCount}/${res.totalRelays} relays.`,
                })
              } catch (err) {
                setBlossomPublishStatus({
                  ok: false,
                  text: err instanceof Error ? err.message : 'Failed to publish Blossom list',
                })
              } finally {
                setPublishingBlossom(false)
              }
            }}
            className="px-3.5 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover disabled:opacity-50 text-fw-on-primary text-xs font-semibold flex items-center gap-1.5 shrink-0 transition cursor-pointer"
          >
            {publishingBlossom ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Send className="w-3.5 h-3.5" />
            )}
            {publishingBlossom ? 'Publishing…' : 'Publish to Nostr (kind 10063)'}
          </button>
        </div>
        {blossomPublishStatus && (
          <p className={`text-xs ${blossomPublishStatus.ok ? 'text-fw-success-text' : 'text-fw-error-text'}`}>
            {blossomPublishStatus.text}
          </p>
        )}
      </div>
      <BlossomGalleryModal
        isOpen={blossomGalleryOpen}
        onClose={() => setBlossomGalleryOpen(false)}
      />
    </SettingsSection>
  )
}
