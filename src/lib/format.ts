import { getIntlLocale } from './i18n/store'

export interface FormatRelativeTimeOptions {
  nowSec?: number
  underMinuteLabel?: string
  includeWeeks?: boolean
  dateFormatOptions?: Intl.DateTimeFormatOptions
  locale?: string
}

export function formatRelativeTime(
  unixSec: number,
  options: FormatRelativeTimeOptions = {},
): string {
  const {
    nowSec = Math.floor(Date.now() / 1000),
    underMinuteLabel,
    includeWeeks = true,
    dateFormatOptions,
    locale,
  } = options
  const diff = Math.max(0, nowSec - unixSec)
  if (diff < 60) return underMinuteLabel ?? `${diff}s`
  if (diff < 3600) return `${Math.floor(diff / 60)}m`
  if (diff < 86400) return `${Math.floor(diff / 3600)}h`
  if (!includeWeeks || diff < 604800) return `${Math.floor(diff / 86400)}d`
  const resolvedLocale = locale ?? getIntlLocale()
  return dateFormatOptions
    ? new Date(unixSec * 1000).toLocaleDateString(resolvedLocale, dateFormatOptions)
    : new Date(unixSec * 1000).toLocaleDateString(resolvedLocale)
}

export interface FormatCompactCountOptions {
  kThreshold?: number
  lowercaseK?: boolean
  stripTrailingZero?: boolean
  formatPlain?: boolean
  locale?: string
}

export function formatCompactCount(
  n: number,
  options: FormatCompactCountOptions = {},
): string {
  const {
    kThreshold = 1000,
    lowercaseK = false,
    stripTrailingZero = true,
    formatPlain = false,
    locale,
  } = options
  const formatScaled = (val: number, suffix: string) => {
    const fixed = val.toFixed(1)
    return `${stripTrailingZero ? fixed.replace(/\.0$/, '') : fixed}${suffix}`
  }
  if (n >= 1_000_000) return formatScaled(n / 1_000_000, 'M')
  if (n >= kThreshold) return formatScaled(n / 1_000, lowercaseK ? 'k' : 'K')
  return formatPlain ? n.toLocaleString(locale ?? getIntlLocale()) : String(n)
}

export function formatChatTime(unixSec: number, locale?: string): string {
  return new Date(unixSec * 1000).toLocaleTimeString(locale ?? getIntlLocale(), {
    hour: '2-digit',
    minute: '2-digit',
  })
}

export function formatDate(
  unixSec: number,
  options?: Intl.DateTimeFormatOptions,
  locale?: string,
): string {
  return new Date(unixSec * 1000).toLocaleDateString(locale ?? getIntlLocale(), options)
}

export function formatNumber(
  n: number,
  options?: Intl.NumberFormatOptions,
  locale?: string,
): string {
  return new Intl.NumberFormat(locale ?? getIntlLocale(), options).format(n)
}

export function formatClock(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00'
  const whole = Math.floor(sec)
  const h = Math.floor(whole / 3600)
  const m = Math.floor((whole % 3600) / 60)
  const s = whole % 60
  const ss = s < 10 ? `0${s}` : String(s)
  if (h > 0) {
    const mm = m < 10 ? `0${m}` : String(m)
    return `${h}:${mm}:${ss}`
  }
  return `${m}:${ss}`
}

export function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return ''
  if (bytes < 1024) return `${Math.round(bytes)} B`
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024
    return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1).replace(/\.0$/, '')} KB`
  }
  const mb = bytes / (1024 * 1024)
  if (mb < 1024) return `${mb.toFixed(1).replace(/\.0$/, '')} MB`
  const gb = mb / 1024
  return `${gb.toFixed(2).replace(/\.00$/, '')} GB`
}
