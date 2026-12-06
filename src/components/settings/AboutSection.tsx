import { Suspense, lazy, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Info, MessageSquare, Zap } from 'lucide-react'
import {
  DEVELOPER_LUD16,
  DEVELOPER_NAME,
  DEVELOPER_NPUB,
  DEVELOPER_PUBKEY,
} from '../../lib/constants'
import { useNostrStore } from '../../lib/store/useNostrStore'
import { Avatar } from '../Avatar'
import { SettingsSection } from './SettingsSection'

const ZapModal = lazy(() => import('../ZapModal').then((m) => ({ default: m.ZapModal })))

interface AboutSectionProps {
  isOpen: boolean
  onToggle: (id: string) => void
}

/** About section with app version, developer links, Zap Steve, and Send Feedback. */
export function AboutSection({ isOpen, onToggle }: AboutSectionProps) {
  const devProfile = useNostrStore((s) => s.profiles[DEVELOPER_PUBKEY])
  const fetchProfiles = useNostrStore((s) => s.fetchProfiles)
  const [devZapOpen, setDevZapOpen] = useState(false)

  const devLud16 = devProfile?.lud16 || DEVELOPER_LUD16
  const appVersion = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : '1.0.0'

  useEffect(() => {
    if (isOpen && !devProfile) {
      void fetchProfiles([DEVELOPER_PUBKEY])
    }
  }, [isOpen, devProfile, fetchProfiles])

  return (
    <SettingsSection
      id="about"
      title="About"
      icon={Info}
      badge={<span className="text-[11px] text-[#f59f00]">v{appVersion}</span>}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      <div className="p-3.5 rounded-2xl bg-[#15161c] border border-[#232530] space-y-3">
        <div className="flex items-center gap-3">
          <Avatar
            src={devProfile?.picture}
            pubkey={DEVELOPER_PUBKEY}
            name={DEVELOPER_NAME}
            size="md"
          />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold text-white">{DEVELOPER_NAME}</div>
            <div className="text-[11px] text-[#f59f00] truncate">{devLud16}</div>
            <div className="text-[10px] font-mono text-[#7c7a72] truncate">{DEVELOPER_NPUB}</div>
          </div>
        </div>

        <p className="text-xs text-[#9a9890] leading-relaxed">
          Sovereign Nostr client built by {DEVELOPER_NAME}. Got a feature request, hit a bug or
          rough error, or want to back the build? Send feedback or drop a zap.
        </p>

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => setDevZapOpen(true)}
            className="flex-1 min-w-[130px] px-3.5 py-2 rounded-xl bg-[#f59f00] hover:bg-[#eab308] text-xs font-bold text-[#14151e] flex items-center justify-center gap-1.5 transition cursor-pointer"
          >
            <Zap className="w-3.5 h-3.5" />
            Zap {DEVELOPER_NAME}
          </button>
          <Link
            to={`/p/${DEVELOPER_PUBKEY}`}
            className="flex-1 min-w-[130px] px-3.5 py-2 rounded-xl bg-[#1d1f29] hover:bg-[#262936] text-xs font-medium text-center text-[#d4d2cb] flex items-center justify-center gap-1.5 transition"
          >
            View Profile
          </Link>
          <Link
            to={`/messages/${DEVELOPER_PUBKEY}`}
            className="flex-1 min-w-[130px] px-3.5 py-2 rounded-xl bg-[#1d1f29] hover:bg-[#262936] text-xs font-medium text-center text-[#d4d2cb] flex items-center justify-center gap-1.5 transition"
          >
            <MessageSquare className="w-3.5 h-3.5 text-[#ff922b]" />
            Send Feedback
          </Link>
        </div>

        <div className="pt-2 border-t border-[#232530] flex items-center justify-between text-[11px] text-[#7c7a72]">
          <span>Fire Wisp Web</span>
          <span className="font-mono text-[#9a9890]">v{appVersion}</span>
        </div>
      </div>

      {devZapOpen && (
        <Suspense fallback={null}>
          <ZapModal
            recipientPubkey={DEVELOPER_PUBKEY}
            recipientName={DEVELOPER_NAME}
            lud16={devLud16}
            onClose={() => setDevZapOpen(false)}
          />
        </Suspense>
      )}
    </SettingsSection>
  )
}
