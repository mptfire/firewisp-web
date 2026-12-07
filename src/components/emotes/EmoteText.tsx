import React, { useMemo, useState } from 'react'
import { tokenizeTextWithEmotes } from '../../lib/emotes/nip30'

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
      title={`:${shortcode}:`}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={`inline-block align-[-0.2em] object-contain ${sizeClass}`}
    />
  )
}

export interface EmoteTextProps {
  text: string
  emojiMap: ReadonlyMap<string, string>
  sizeClass?: string
}

export const EmoteText: React.FC<EmoteTextProps> = ({
  text,
  emojiMap,
  sizeClass = 'h-[1.35em] w-auto max-w-[3.5em] mx-[1px]',
}) => {
  const tokens = useMemo(
    () => tokenizeTextWithEmotes(text, emojiMap),
    [text, emojiMap],
  )

  return (
    <>
      {tokens.map((tok, idx) =>
        tok.type === 'text' ? (
          <React.Fragment key={idx}>{tok.value}</React.Fragment>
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
