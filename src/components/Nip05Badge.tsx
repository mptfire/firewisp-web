import { useEffect, useState } from 'react'
import { AlertCircle, BadgeCheck } from 'lucide-react'
import {
  getCachedNip05Result,
  verifyNip05,
  type Nip05CheckResult,
} from '../lib/nostr/nip05'
import { useSettingsStore } from '../lib/store/useSettingsStore'

interface Nip05BadgeProps {
  nip05?: string
  pubkey: string
  compact?: boolean
  className?: string
}

export function Nip05Badge({ nip05, pubkey, compact = false, className = '' }: Nip05BadgeProps) {
  const autoVerifyNip05 = useSettingsStore((s) => s.autoVerifyNip05)
  const cleanHandle = nip05?.trim().replace(/^_@/i, '') ?? ''
  const [result, setResult] = useState<Nip05CheckResult | null>(() =>
    getCachedNip05Result(nip05, pubkey),
  )
  const [checking, setChecking] = useState(false)

  useEffect(() => {
    if (!nip05 || !pubkey) {
      setResult(null)
      setChecking(false)
      return
    }
    const cached = getCachedNip05Result(nip05, pubkey)
    if (cached) {
      setResult(cached)
      setChecking(false)
      return
    }
    setResult(null)
    if (!autoVerifyNip05) {
      setChecking(false)
      return
    }
    let mounted = true
    setChecking(true)
    void verifyNip05(nip05, pubkey)
      .then((res) => {
        if (mounted) setResult(res)
      })
      .finally(() => {
        if (mounted) setChecking(false)
      })
    return () => {
      mounted = false
    }
  }, [nip05, pubkey, autoVerifyNip05])

  if (!cleanHandle) return null

  const label = result?.displayHandle || cleanHandle
  const iconSize = compact ? 'w-3 h-3' : 'w-3.5 h-3.5'
  const textSize = compact ? 'text-[11px] max-w-[180px]' : 'text-xs max-w-[260px]'

  if (result?.status === 'verified') {
    return (
      <span
        title="NIP-05 verified"
        className={`inline-flex items-center gap-1 text-fw-success-text font-medium ${textSize} ${className}`}
      >
        <BadgeCheck className={`${iconSize} shrink-0 text-fw-success-text`} />
        <span className="truncate">{label}</span>
      </span>
    )
  }

  if (result?.status === 'invalid') {
    return (
      <span
        title="NIP-05 handle did not match this pubkey"
        className={`inline-flex items-center gap-1 text-fw-muted line-through ${textSize} ${className}`}
      >
        <AlertCircle className={`${iconSize} shrink-0 text-fw-warning-text/80`} />
        <span className="truncate">{label}</span>
      </span>
    )
  }

  if (!autoVerifyNip05 && result === null) {
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          e.preventDefault()
          if (checking || !nip05 || !pubkey) return
          setChecking(true)
          void verifyNip05(nip05, pubkey)
            .then((res) => setResult(res))
            .finally(() => setChecking(false))
        }}
        title="Click to verify NIP-05 (queries domain .well-known/nostr.json)"
        className={`inline-flex items-center gap-1 text-fw-text-secondary hover:text-fw-accent-text hover:underline cursor-pointer ${textSize} ${className}`}
      >
        <span className="truncate">{checking ? `Checking ${label}…` : label}</span>
      </button>
    )
  }

  return (
    <span
      title="NIP-05 unverified"
      className={`inline-flex items-center gap-1 text-fw-text-secondary ${textSize} ${className}`}
    >
      <span className="truncate">{label}</span>
    </span>
  )
}
