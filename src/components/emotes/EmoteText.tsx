import React, { useMemo, useState } from 'react'
import { tokenizeTextWithEmotes } from '../../lib/emotes/nip30'
import { useSettingsStore } from '../../lib/store/useSettingsStore'
import { openEmoteContextMenu } from './EmoteContextMenu'

interface Nip30ImgProps {
  shortcode: string
  url: string
  sizeClass: string
}

const Nip30EmojiImg: React.FC<Nip30ImgProps> = ({ shortcode, url, sizeClass }) => {
  const [failed, setFailed] = useState(false)

  if (failed) {
    return <span>:{shortcode}:</span>
  }

  return (
    <img
      src={url}
      alt={`:${shortcode}:`}
      title={`:${shortcode}: (right-click to save)`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
        openEmoteContextMenu({ x: e.clientX, y: e.clientY, shortcode, url })
      }}
      className={`inline-block align-[-0.2em] object-contain cursor-context-menu ${sizeClass}`}
    />
  )
}

export interface EmoteTextProps {
  text: string
  emojiMap: ReadonlyMap<string, string>
  sizeClass?: string
  allowRemoteImages?: boolean
}

const LOCAL_FIRST_PARTY_EMOTE_RE = /^\/emotes\/[a-zA-Z0-9/_-]+\.(?:webp|png|gif|svg)$/

function isLocalFirstPartyEmoteUrl(url: string): boolean {
  // First-party static assets under /emotes/ never contact third-party hosts or leak viewer IP.
  return !url.includes('..') && LOCAL_FIRST_PARTY_EMOTE_RE.test(url)
}

export const EmoteText: React.FC<EmoteTextProps> = ({
  text,
  emojiMap,
  sizeClass = 'h-[1.35em] w-auto max-w-[3.5em] mx-[1px]',
  allowRemoteImages,
}) => {
  const inlineMediaPlayback = useSettingsStore((s) => s.inlineMediaPlayback)
  const mobileDataSaving = useSettingsStore((s) => s.mobileDataSaving)
  const canRenderRemoteImages = allowRemoteImages ?? (inlineMediaPlayback && !mobileDataSaving)

  const tokens = useMemo(
    () => tokenizeTextWithEmotes(text, emojiMap),
    [text, emojiMap],
  )

  return (
    <>
      {tokens.map((tok, idx) =>
        tok.type === 'text' ? (
          <React.Fragment key={idx}>{tok.value}</React.Fragment>
        ) : !canRenderRemoteImages && !isLocalFirstPartyEmoteUrl(tok.url) ? (
          <React.Fragment key={`${idx}-${tok.shortcode}`}>:{tok.shortcode}:</React.Fragment>
        ) : (
          <Nip30EmojiImg
            key={`${idx}-${tok.shortcode}`}
            shortcode={tok.shortcode}
            url={tok.url}
            sizeClass={sizeClass}
          />
        ),
      )}
    </>
  )
}
