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
      badge={<span className="text-[11px] text-[#8c8a82]">APK · Zapstore · GitHub</span>}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3.5 rounded-2xl bg-[#15161c] border border-[#232530] space-y-3">
        <p className="text-xs text-[#9a9890] leading-relaxed">
          Built-in fail-closed Tor, Amber signer, NIP-49 backups, and a self-custodial Lightning
          wallet.
        </p>
        <div className="flex flex-wrap gap-2">
          <a
            href={ANDROID_APP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-w-[140px] px-3.5 py-2 rounded-xl bg-[#e8590c] hover:bg-[#d9480f] text-xs font-semibold text-center text-white flex items-center justify-center gap-1.5 transition"
          >
            <Smartphone className="w-3.5 h-3.5" />
            Download APK
          </a>
          <a
            href={ZAPSTORE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-w-[140px] px-3.5 py-2 rounded-xl bg-[#1d1f29] hover:bg-[#262936] text-xs font-medium text-center text-[#d4d2cb] flex items-center justify-center gap-1.5 transition"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Also on Zapstore
          </a>
          <a
            href={ANDROID_GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 min-w-[140px] px-3.5 py-2 rounded-xl bg-[#1d1f29] hover:bg-[#262936] text-xs font-medium text-center text-[#d4d2cb] flex items-center justify-center gap-1.5 transition"
          >
            <Code2 className="w-3.5 h-3.5 text-[#f59f00]" />
            Build from GitHub
          </a>
        </div>
      </div>
    </SettingsSection>
  )
}
