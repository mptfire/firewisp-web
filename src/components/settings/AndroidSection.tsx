import { Code2, ExternalLink, Smartphone } from 'lucide-react'
import { ANDROID_APP_URL, ANDROID_GITHUB_URL, ZAPSTORE_URL } from '../../lib/constants'
import { SettingsSection } from './SettingsSection'

interface AndroidSectionProps {
  isOpen: boolean
  onToggle: (id: string) => void
}

/** Fire Wisp Android APK, Zapstore, and GitHub source build links. */
export function AndroidSection({ isOpen, onToggle }: AndroidSectionProps) {
  return (
    <SettingsSection
      id="android"
      title="Fire Wisp for Android"
      icon={Smartphone}
      accent="apps"
      badge={<span className="text-[11px] text-fw-muted">APK · Zapstore · GitHub</span>}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3.5 rounded-2xl bg-fw-surface-1 border border-fw-outline-variant space-y-3">
        <p className="text-xs text-fw-muted leading-relaxed">
          Built-in fail-closed Tor, Amber signer, NIP-49 backups, and a self-custodial Lightning
          wallet.
        </p>
        <div className="flex flex-wrap gap-2">
          <a
            href={ANDROID_APP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-w-[140px] px-3.5 py-2 rounded-xl bg-fw-primary hover:bg-fw-primary-hover text-xs font-semibold text-center text-fw-on-primary flex items-center justify-center gap-1.5 transition"
          >
            <Smartphone className="w-3.5 h-3.5" />
            Download APK
          </a>
          <a
            href={ZAPSTORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-w-[140px] px-3.5 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-medium text-center text-fw-text-secondary flex items-center justify-center gap-1.5 transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Also on Zapstore
          </a>
          <a
            href={ANDROID_GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-w-[140px] px-3.5 py-2 rounded-xl bg-fw-surface-2 hover:bg-fw-surface-3 text-xs font-medium text-center text-fw-text-secondary flex items-center justify-center gap-1.5 transition"
          >
            <Code2 className="w-3.5 h-3.5 text-fw-accent-text" />
            Build from GitHub
          </a>
        </div>
      </div>
    </SettingsSection>
  )
}
