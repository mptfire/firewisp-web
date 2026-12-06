import { useEffect, useRef, useState } from 'react'
import { Check, ChevronDown, Loader2, Plus, Trash2, Users } from 'lucide-react'
import { encodeNpubCached } from '../lib/nostr/content'
import { useAuthStore, type SavedAccountRecord } from '../lib/store/useAuthStore'
import { useNostrStore } from '../lib/store/useNostrStore'
import { Avatar } from './Avatar'

const METHOD_BADGE: Record<SavedAccountRecord['method'], string> = {
  nip07: 'NIP-07',
  bunker: 'Bunker',
  vault: 'Vault',
  readonly: 'Watch',
}

/** Compact multi-account switcher popover in the sidebar (also available when locked/signed out). */
export function AccountSwitcher() {
  const pubkey = useAuthStore((s) => s.pubkey)
  const accounts = useAuthStore((s) => s.accounts)
  const switchToAccount = useAuthStore((s) => s.switchToAccount)
  const removeSavedAccount = useAuthStore((s) => s.removeSavedAccount)
  const openAuthModal = useAuthStore((s) => s.openAuthModal)
  const profiles = useNostrStore((s) => s.profiles)
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)

  const [open, setOpen] = useState(false)
  const [vaultUnlockPk, setVaultUnlockPk] = useState<string | null>(null)
  const [vaultPass, setVaultPass] = useState('')
  const [busyPk, setBusyPk] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const missing = accounts.map((a) => a.pubkey).filter((pk) => !profiles[pk])
    if (missing.length > 0) void fetchProfiles(missing)

    const onDocDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false)
        setVaultUnlockPk(null)
        setVaultPass('')
        setError(null)
      }
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        setVaultUnlockPk(null)
        setVaultPass('')
        setError(null)
      }
    }
    document.addEventListener('mousedown', onDocDown)
    window.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('mousedown', onDocDown)
      window.removeEventListener('keydown', onKeyDown)
    }
  }, [open, accounts, profiles, fetchProfiles])

  if (accounts.length === 0) return null

  const handleSelect = async (acc: SavedAccountRecord) => {
    if (pubkey?.toLowerCase() === acc.pubkey.toLowerCase()) {
      setOpen(false)
      return
    }
    setError(null)
    if (acc.method === 'vault') {
      setVaultUnlockPk(acc.pubkey)
      setVaultPass('')
      return
    }
    setBusyPk(acc.pubkey)
    try {
      await switchToAccount(acc.pubkey)
      setOpen(false)
      setVaultUnlockPk(null)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyPk(null)
    }
  }

  const handleVaultSubmit = async (targetPk: string) => {
    if (!vaultPass) return
    setError(null)
    setBusyPk(targetPk)
    try {
      await switchToAccount(targetPk, vaultPass)
      setVaultPass('')
      setVaultUnlockPk(null)
      setOpen(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusyPk(null)
    }
  }

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        onClick={() => {
          setOpen((v) => !v)
          setError(null)
        }}
        title="Switch or add Nostr accounts"
        aria-label="Switch account"
        aria-expanded={open}
        className="p-1.5 rounded-lg text-[#9a9890] hover:text-[#ff922b] hover:bg-white/5 transition cursor-pointer flex items-center gap-0.5"
      >
        <Users className="w-3.5 h-3.5" />
        <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="absolute bottom-full left-0 right-0 mb-2 min-w-[232px] rounded-2xl bg-[#15161c] border border-[#2a2d3a] shadow-2xl p-2 z-50 space-y-1.5">
          <div className="px-2 py-1 text-[10px] font-semibold uppercase tracking-wider text-[#8c8a82]">
            Saved Accounts ({accounts.length})
          </div>

          <div className="max-h-60 overflow-y-auto space-y-1">
            {accounts.map((acc) => {
              const prof = profiles[acc.pubkey]
              const npub = encodeNpubCached(acc.pubkey)
              const label = prof?.display_name || prof?.name || acc.label || `${npub.slice(0, 14)}…`
              const isActive = pubkey?.toLowerCase() === acc.pubkey.toLowerCase()
              const isBusy = busyPk === acc.pubkey
              return (
                <div key={acc.pubkey} className="space-y-1">
                  <div
                    className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-xl border text-xs ${
                      isActive
                        ? 'bg-[#e8590c]/15 border-[#e8590c]/45 text-white'
                        : 'bg-[#0e0e11]/70 border-transparent hover:border-[#2a2d3a] text-[#d4d2cb]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleSelect(acc)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                    >
                      <Avatar
                        src={prof?.picture || acc.picture}
                        pubkey={acc.pubkey}
                        name={label}
                        size="sm"
                        disableHoverPreview
                      />
                      <div className="min-w-0 flex-1">
                        <div className="font-medium truncate">{label}</div>
                        <div className="text-[10px] text-[#8c8a82] uppercase">
                          {METHOD_BADGE[acc.method]}
                        </div>
                      </div>
                      {isBusy ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-[#e8590c] shrink-0" />
                      ) : (
                        isActive && <Check className="w-3.5 h-3.5 text-[#ff922b] shrink-0" />
                      )}
                    </button>
                    {!isActive && (
                      <button
                        type="button"
                        onClick={() => removeSavedAccount(acc.pubkey)}
                        title="Remove saved account from this device"
                        aria-label={`Remove ${label}`}
                        className="p-1 text-[#7c7a72] hover:text-red-400 cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </div>

                  {vaultUnlockPk === acc.pubkey && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault()
                        void handleVaultSubmit(acc.pubkey)
                      }}
                      className="flex gap-1.5 px-1"
                    >
                      <input
                        type="password"
                        value={vaultPass}
                        onChange={(e) => setVaultPass(e.target.value)}
                        placeholder="Vault passphrase…"
                        autoFocus
                        autoComplete="off"
                        className="flex-1 min-w-0 px-2.5 py-1 rounded-lg bg-[#0e0e11] border border-[#2a2d3a] text-[11px] focus:outline-none focus:border-[#e8590c]"
                      />
                      <button
                        type="submit"
                        disabled={isBusy || !vaultPass}
                        className="px-2.5 py-1 rounded-lg bg-[#e8590c] hover:bg-[#d9480f] disabled:opacity-45 text-[11px] font-semibold text-white cursor-pointer"
                      >
                        Unlock
                      </button>
                    </form>
                  )}
                </div>
              )
            })}
          </div>

          {error && <p className="px-2 text-[11px] text-red-400">{error}</p>}

          <button
            type="button"
            onClick={() => {
              setOpen(false)
              openAuthModal()
            }}
            className="w-full px-2.5 py-2 rounded-xl bg-[#1d1f29] hover:bg-[#262936] text-xs font-semibold text-[#f4f1ea] flex items-center justify-center gap-1.5 cursor-pointer transition"
          >
            <Plus className="w-3.5 h-3.5 text-[#ff922b]" />
            Add Account
          </button>
        </div>
      )}
    </div>
  )
}
