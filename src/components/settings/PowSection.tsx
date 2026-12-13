import { Cpu } from 'lucide-react'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import { SettingsSection } from './SettingsSection'

interface PowSectionProps {
  isOpen: boolean
  onToggle: (id: string) => void
}

/** NIP-13 anti-spam proof-of-work settings for notes and reactions. */
export function PowSection({ isOpen, onToggle }: PowSectionProps) {
  const notePowEnabled = useSettingsStore((s) => s.notePowEnabled)
  const setNotePowEnabled = useSettingsStore((s) => s.setNotePowEnabled)
  const notePowBits = useSettingsStore((s) => s.notePowBits)
  const setNotePowBits = useSettingsStore((s) => s.setNotePowBits)
  const reactionPowEnabled = useSettingsStore((s) => s.reactionPowEnabled)
  const setReactionPowEnabled = useSettingsStore((s) => s.setReactionPowEnabled)
  const reactionPowBits = useSettingsStore((s) => s.reactionPowBits)
  const setReactionPowBits = useSettingsStore((s) => s.setReactionPowBits)

  return (
    <SettingsSection
      id="pow"
      title="NIP-13 Anti-Spam Proof-of-Work"
      icon={Cpu}
      accent="network"
      badge={
        <span className="text-[11px] text-fw-muted">
          {notePowEnabled ? `${notePowBits}b` : 'Off'} /{' '}
          {reactionPowEnabled ? `${reactionPowBits}b` : 'Off'}
        </span>
      }
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <p className="text-xs text-fw-muted">
        Fire Wisp Relay requires at least 12 bits of PoW on public posts and reactions. Mining runs
        in a background Web Worker.
      </p>

      <div className="space-y-3 p-3 rounded-xl bg-fw-surface-1 border border-fw-outline-variant">
        <label className="flex items-center justify-between text-xs">
          <span>Note PoW ({notePowBits} bits)</span>
          <input
            type="checkbox"
            checked={notePowEnabled}
            onChange={(e) => setNotePowEnabled(e.target.checked)}
            className="accent-fw-primary"
          />
        </label>
        {notePowEnabled && (
          <input
            type="range"
            min={12}
            max={22}
            value={notePowBits}
            onChange={(e) => setNotePowBits(Number(e.target.value))}
            className="w-full accent-fw-primary"
          />
        )}

        <label className="flex items-center justify-between text-xs pt-2 border-t border-fw-outline-variant">
          <span>Reaction PoW ({reactionPowBits} bits)</span>
          <input
            type="checkbox"
            checked={reactionPowEnabled}
            onChange={(e) => setReactionPowEnabled(e.target.checked)}
            className="accent-fw-primary"
          />
        </label>
        {reactionPowEnabled && (
          <input
            type="range"
            min={8}
            max={20}
            value={reactionPowBits}
            onChange={(e) => setReactionPowBits(Number(e.target.value))}
            className="w-full accent-fw-primary"
          />
        )}
      </div>
    </SettingsSection>
  )
}
