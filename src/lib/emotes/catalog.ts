import {
  CUSTOM_REACTION_EMOTES,
  STANDARD_PEPE_EMOTES,
  type FireWispEmoteGroup,
} from '../nostr/customEmotes'
import type { UserNip30Pack } from './userEmojiPacks'

export type EmoteCategory =
  | 'firewisp'
  | 'user_pack'
  | 'bitcoin'
  | 'smileys'
  | 'gestures'
  | 'animals'
  | 'food'
  | 'objects'
  | 'symbols'

export interface CustomEmoteDef {
  kind: 'custom'
  id: string
  shortcode: string
  label: string
  fallback: string
  group: FireWispEmoteGroup
  width: number
  height: number
  localSrc: string
  smallSrc: string
  publicUrl: string
  category: 'firewisp' | 'user_pack' | 'animals'
  packId?: string
  packTitle?: string
  keywords: readonly string[]
}

export interface UnicodeEmoteDef {
  kind: 'unicode'
  shortcode: string
  unicode: string
  label: string
  category: Exclude<EmoteCategory, 'firewisp' | 'user_pack'>
  keywords: readonly string[]
}

export type EmoteDef = CustomEmoteDef | UnicodeEmoteDef

type CompactTuple = readonly [
  shortcode: string,
  unicode: string,
  label: string,
  category: Exclude<EmoteCategory, 'firewisp' | 'user_pack'>,
  keywords?: string,
]

const RAW_UNICODE_TUPLES: readonly CompactTuple[] = [
  // Bitcoin & Nostr
  ['fire', '🔥', 'Fire', 'bitcoin', 'lit hot flame wisp'],
  ['zap', '⚡', 'High Voltage', 'bitcoin', 'lightning sats bolt'],
  ['orange_heart', '🧡', 'Orange Heart', 'bitcoin', 'bitcoin btc love'],
  ['purple_heart', '💜', 'Purple Heart', 'bitcoin', 'nostr love'],
  ['ostrich', '🦤', 'Nostr Ostrich', 'bitcoin', 'nostr bird'],
  ['rocket', '🚀', 'Rocket', 'bitcoin', 'moon launch'],
  ['gem', '💎', 'Gem Stone', 'bitcoin', 'diamond hands hodl'],
  ['coin', '🪙', 'Coin', 'bitcoin', 'sats money btc'],
  ['key', '🔑', 'Key', 'bitcoin', 'keys sovereign nsec npub'],
  ['lock', '🔒', 'Locked', 'bitcoin', 'privacy security cipher'],
  ['shield', '🛡️', 'Shield', 'bitcoin', 'protect sovereign wot'],
  ['crown', '👑', 'Crown', 'bitcoin', 'king sovereign'],
  ['chart_up', '📈', 'Chart Increasing', 'bitcoin', 'bull pumpATH'],
  ['satellite', '📡', 'Satellite Antenna', 'bitcoin', 'relay broadcast'],
  ['globe', '🌐', 'Globe', 'bitcoin', 'network web relays'],
  ['link', '🔗', 'Link', 'bitcoin', 'timechain chain'],
  ['pick', '⛏️', 'Pick', 'bitcoin', 'mining miner pow'],
  ['hammer_wrench', '🛠️', 'Hammer and Wrench', 'bitcoin', 'build dev ship'],
  ['bullseye', '🎯', 'Direct Hit', 'bitcoin', 'target goal'],
  ['100', '💯', 'Hundred Points', 'bitcoin', 'perfect facts based'],
  ['shaka', '🤙', 'Call Me Hand', 'bitcoin', 'hang loose gm'],
  ['coffee', '☕', 'Hot Beverage', 'bitcoin', 'gm morning cafe'],
  ['sunrise', '🌅', 'Sunrise', 'bitcoin', 'gm morning'],
  ['crescent_moon', '🌙', 'Crescent Moon', 'bitcoin', 'gn night'],

  // Smileys
  ['smile', '😄', 'Grinning Smiling Eyes', 'smileys', 'happy grin haha'],
  ['grin', '😁', 'Beaming Face', 'smileys', 'happy teeth'],
  ['grinning', '😀', 'Grinning Face', 'smileys', 'happy smile'],
  ['slight_smile', '🙂', 'Slightly Smiling', 'smileys', 'smile ok'],
  ['upside_down', '🙃', 'Upside-Down Face', 'smileys', 'sarcasm silly'],
  ['wink', '😉', 'Winking Face', 'smileys', 'wink flirt'],
  ['blush', '😊', 'Smiling Eyes Blush', 'smileys', 'warm happy'],
  ['innocent', '😇', 'Smiling Halo', 'smileys', 'angel pure'],
  ['heart_eyes', '😍', 'Heart Eyes', 'smileys', 'love crush'],
  ['star_struck', '🤩', 'Star-Struck', 'smileys', 'wow amaze'],
  ['kissing_heart', '😘', 'Blowing a Kiss', 'smileys', 'love kiss'],
  ['yum', '😋', 'Savoring Food', 'smileys', 'tasty yum'],
  ['stuck_out_tongue', '😛', 'Face with Tongue', 'smileys', 'playful silly'],
  ['wink_tongue', '😜', 'Winking Tongue', 'smileys', 'crazy silly'],
  ['zany', '🤪', 'Zany Face', 'smileys', 'wild goofy'],
  ['money_mouth', '🤑', 'Money-Mouth Face', 'smileys', 'rich sats'],
  ['hugging', '🤗', 'Smiling Open Hands', 'smileys', 'hug warm'],
  ['shush', '🤫', 'Shushing Face', 'smileys', 'secret quiet'],
  ['thinking', '🤔', 'Thinking Face', 'smileys', 'hmm ponder think'],
  ['zipper_mouth', '🤐', 'Zipper-Mouth Face', 'smileys', 'mute quiet'],
  ['raised_eyebrow', '🤨', 'Raised Eyebrow', 'smileys', 'sus skeptical'],
  ['neutral', '😐', 'Neutral Face', 'smileys', 'meh'],
  ['smirk', '😏', 'Smirking Face', 'smileys', 'smug'],
  ['unamused', '😒', 'Unamused Face', 'smileys', 'annoyed'],
  ['eyeroll', '🙄', 'Rolling Eyes', 'smileys', 'whatever sigh'],
  ['grimacing', '😬', 'Grimacing Face', 'smileys', 'awkward yikes'],
  ['relieved', '😌', 'Relieved Face', 'smileys', 'calm chill'],
  ['sleeping', '😴', 'Sleeping Face', 'smileys', 'zzz gn tired'],
  ['sunglasses', '😎', 'Smiling with Sunglasses', 'smileys', 'cool shades chad'],
  ['nerd', '🤓', 'Nerd Face', 'smileys', 'geek dev'],
  ['monocle', '🧐', 'Face with Monocle', 'smileys', 'inspect audit'],
  ['confused', '😕', 'Confused Face', 'smileys', 'unsure'],
  ['worried', '😟', 'Worried Face', 'smileys', 'concern'],
  ['frown', '🙁', 'Slightly Frowning', 'smileys', 'sad'],
  ['open_mouth', '😮', 'Face with Open Mouth', 'smileys', 'surprised omg'],
  ['astonished', '😲', 'Astonished Face', 'smileys', 'shocked'],
  ['flushed', '😳', 'Flushed Face', 'smileys', 'embarrassed'],
  ['pleading', '🥺', 'Pleading Face', 'smileys', 'puppy eyes please'],
  ['cry', '😢', 'Crying Face', 'smileys', 'sad tear'],
  ['sob', '😭', 'Loudly Crying', 'smileys', 'bawling sad'],
  ['scream', '😱', 'Screaming in Fear', 'smileys', 'omg shock'],
  ['triumph', '😤', 'Face with Steam', 'smileys', 'huff proud'],
  ['angry', '😠', 'Angry Face', 'smileys', 'mad'],
  ['rage', '😡', 'Enraged Face', 'smileys', 'furious mad'],
  ['cursing', '🤬', 'Face with Symbols', 'smileys', 'swear rant'],
  ['exploding_head', '🤯', 'Exploding Head', 'smileys', 'mind blown wow'],
  ['joy', '😂', 'Tears of Joy', 'smileys', 'laugh lol lmao'],
  ['rofl', '🤣', 'Rolling Laughing', 'smileys', 'laugh rofl lol'],
  ['laughing', '😆', 'Grinning Squinting', 'smileys', 'xd haha'],
  ['sweat_smile', '😅', 'Grinning Sweat', 'smileys', 'whew relief'],
  ['melting', '🫠', 'Melting Face', 'smileys', 'melt awkward'],
  ['salute', '🫡', 'Saluting Face', 'smileys', 'respect aye'],
  ['clown', '🤡', 'Clown Face', 'smileys', 'clown fiat'],
  ['skull', '💀', 'Skull', 'smileys', 'dead rip lmao'],
  ['ghost', '👻', 'Ghost', 'smileys', 'spooky boo'],
  ['alien', '👽', 'Alien', 'smileys', 'ufo'],
  ['robot', '🤖', 'Robot', 'smileys', 'bot ai'],
  ['poop', '💩', 'Pile of Poo', 'smileys', 'crap fiat'],

  // Gestures & People
  ['thumbsup', '👍', 'Thumbs Up', 'gestures', 'yes ok +1 approve'],
  ['thumbsdown', '👎', 'Thumbs Down', 'gestures', 'no -1 reject'],
  ['clap', '👏', 'Clapping Hands', 'gestures', 'bravo applause'],
  ['raised_hands', '🙌', 'Raising Hands', 'gestures', 'hooray celebrate'],
  ['pray', '🙏', 'Folded Hands', 'gestures', 'thanks please'],
  ['handshake', '🤝', 'Handshake', 'gestures', 'deal agree'],
  ['muscle', '💪', 'Flexed Biceps', 'gestures', 'strong gym power'],
  ['wave', '👋', 'Waving Hand', 'gestures', 'hi hello bye'],
  ['ok_hand', '👌', 'OK Hand', 'gestures', 'nice clean'],
  ['pinched_fingers', '🤌', 'Pinched Fingers', 'gestures', 'chef kiss'],
  ['victory', '✌️', 'Victory Hand', 'gestures', 'peace'],
  ['crossed_fingers', '🤞', 'Crossed Fingers', 'gestures', 'luck hope'],
  ['point_up', '☝️', 'Index Pointing Up', 'gestures', 'this fact'],
  ['point_right', '👉', 'Pointing Right', 'gestures', 'look here'],
  ['raised_fist', '✊', 'Raised Fist', 'gestures', 'power solid'],
  ['punch', '👊', 'Oncoming Fist', 'gestures', 'bump bro'],
  ['horns', '🤘', 'Sign of the Horns', 'gestures', 'rock metal'],
  ['eyes', '👀', 'Eyes', 'gestures', 'look watch notice'],
  ['brain', '🧠', 'Brain', 'gestures', 'smart iq think'],
  ['facepalm', '🤦', 'Person Facepalming', 'gestures', 'smh duh'],
  ['shrug', '🤷', 'Person Shrugging', 'gestures', 'idk dunno'],

  // Animals & Nature
  ['dog', '🐶', 'Dog Face', 'animals', 'doge puppy pup'],
  ['wolf', '🐺', 'Wolf', 'animals', 'pack'],
  ['fox', '🦊', 'Fox', 'animals', 'clever'],
  ['cat', '🐱', 'Cat Face', 'animals', 'kitty meow'],
  ['lion', '🦁', 'Lion', 'animals', 'king bold'],
  ['bear', '🐻', 'Bear', 'animals', 'bearish'],
  ['bull', '🐂', 'Ox', 'animals', 'bullish pump'],
  ['eagle', '🦅', 'Eagle', 'animals', 'freedom soar'],
  ['owl', '🦉', 'Owl', 'animals', 'wise night'],
  ['frog', '🐸', 'Frog', 'animals', 'pepe ribbit'],
  ['whale', '🐋', 'Whale', 'animals', 'hodler big'],
  ['shark', '🦈', 'Shark', 'animals', 'bite'],
  ['honeybee', '🐝', 'Honeybee', 'animals', 'busy hive'],
  ['butterfly', '🦋', 'Butterfly', 'animals', 'nature'],
  ['dragon', '🐉', 'Dragon', 'animals', 'myth fire'],
  ['snake', '🐍', 'Snake', 'animals', 'python'],
  ['hedgehog', '🦔', 'Hedgehog', 'animals', 'spiky'],
  ['sun', '☀️', 'Sun', 'animals', 'bright day'],
  ['rainbow', '🌈', 'Rainbow', 'animals', 'color'],
  ['ocean', '🌊', 'Water Wave', 'animals', 'wave surf'],
  ['snowflake', '❄️', 'Snowflake', 'animals', 'cold freeze'],
  ['seedling', '🌱', 'Seedling', 'animals', 'grow start'],
  ['tree', '🌲', 'Evergreen Tree', 'animals', 'forest'],

  // Food & Drink
  ['steak', '🥩', 'Cut of Meat', 'food', 'beef carnivore grill'],
  ['pizza', '🍕', 'Pizza', 'food', 'slice laszlo'],
  ['taco', '🌮', 'Taco', 'food', 'tuesday'],
  ['burger', '🍔', 'Hamburger', 'food', 'food'],
  ['bacon', '🥓', 'Bacon', 'food', 'breakfast'],
  ['egg', '🍳', 'Cooking', 'food', 'breakfast'],
  ['chili', '🌶️', 'Hot Pepper', 'food', 'spicy hot'],
  ['garlic', '🧄', 'Garlic', 'food', 'spice'],
  ['avocado', '🥑', 'Avocado', 'food', 'guac'],
  ['banana', '🍌', 'Banana', 'food', 'ape'],
  ['peach', '🍑', 'Peach', 'food', 'fruit'],
  ['cherries', '🍒', 'Cherries', 'food', 'fruit'],
  ['cookie', '🍪', 'Cookie', 'food', 'sweet'],
  ['cake', '🎂', 'Birthday Cake', 'food', 'party bday'],
  ['beer', '🍺', 'Beer Mug', 'food', 'cheers pub'],
  ['beers', '🍻', 'Clinking Beer Mugs', 'food', 'cheers toast'],
  ['wine', '🍷', 'Wine Glass', 'food', 'drink'],
  ['whiskey', '🥃', 'Tumbler Glass', 'food', 'scotch bourbon'],
  ['mate', '🧉', 'Mate', 'food', 'tea drink'],

  // Objects & Tech
  ['laptop', '💻', 'Laptop', 'objects', 'code dev computer'],
  ['desktop', '🖥️', 'Desktop Computer', 'objects', 'pc workstation'],
  ['keyboard', '⌨️', 'Keyboard', 'objects', 'type code'],
  ['wrench', '🔧', 'Wrench', 'objects', 'fix tool'],
  ['gear', '⚙️', 'Gear', 'objects', 'settings config'],
  ['bug', '🐛', 'Bug', 'objects', 'debug issue'],
  ['microscope', '🔬', 'Microscope', 'objects', 'audit inspect'],
  ['bulb', '💡', 'Light Bulb', 'objects', 'idea bright'],
  ['book', '📖', 'Open Book', 'objects', 'read docs'],
  ['memo', '📝', 'Memo', 'objects', 'note write'],
  ['microphone', '🎙️', 'Studio Microphone', 'objects', 'podcast stream voice'],
  ['headphones', '🎧', 'Headphone', 'objects', 'audio music listen'],
  ['radio', '📻', 'Radio', 'objects', 'live broadcast'],
  ['clapper', '🎬', 'Clapper Board', 'objects', 'video stream film'],
  ['camera', '📷', 'Camera', 'objects', 'photo snap'],
  ['bell', '🔔', 'Bell', 'objects', 'alert notify'],
  ['megaphone', '📣', 'Megaphone', 'objects', 'announce'],
  ['hourglass', '⏳', 'Hourglass Not Done', 'objects', 'wait time'],
  ['stopwatch', '⏱️', 'Stopwatch', 'objects', 'fast speed perf'],
  ['compass', '🧭', 'Compass', 'objects', 'explore guide'],
  ['trophy', '🏆', 'Trophy', 'objects', 'win champion'],
  ['medal', '🥇', '1st Place Medal', 'objects', 'gold win'],
  ['gift', '🎁', 'Wrapped Gift', 'objects', 'present reward'],
  ['tada', '🎉', 'Party Popper', 'objects', 'celebrate congrats ship'],
  ['bomb', '💣', 'Bomb', 'objects', 'boom drop'],
  ['moneybag', '💰', 'Money Bag', 'objects', 'rich bounty'],
  ['money_wings', '💸', 'Money with Wings', 'objects', 'spend pay'],
  ['broom', '🧹', 'Broom', 'objects', 'clean sweep'],

  // Symbols & Alerts
  ['heart', '❤️', 'Red Heart', 'symbols', 'love like'],
  ['broken_heart', '💔', 'Broken Heart', 'symbols', 'sad heartbreak'],
  ['sparkling_heart', '💖', 'Sparkling Heart', 'symbols', 'love'],
  ['sparkles', '✨', 'Sparkles', 'symbols', 'magic clean new'],
  ['star', '⭐', 'Star', 'symbols', 'favorite highlight'],
  ['boom', '💥', 'Collision', 'symbols', 'bam blast'],
  ['check', '✅', 'Check Mark Button', 'symbols', 'done verified yes pass'],
  ['x', '❌', 'Cross Mark', 'symbols', 'no fail blocked error'],
  ['warning', '⚠️', 'Warning', 'symbols', 'caution alert'],
  ['no_entry', '⛔', 'No Entry', 'symbols', 'block ban stop'],
  ['recycle', '♻️', 'Recycling Symbol', 'symbols', 'reuse loop'],
  ['infinity', '♾️', 'Infinity', 'symbols', 'forever'],
  ['question', '❓', 'Question Mark', 'symbols', 'what why'],
  ['exclamation', '❗', 'Exclamation Mark', 'symbols', 'important'],
  ['plus1', '➕', 'Plus', 'symbols', 'add more'],
  ['red_circle', '🔴', 'Red Circle', 'symbols', 'live record'],
  ['orange_circle', '🟠', 'Orange Circle', 'symbols', 'bitcoin btc'],
  ['green_circle', '🟢', 'Green Circle', 'symbols', 'online ok'],
  ['purple_circle', '🟣', 'Purple Circle', 'symbols', 'nostr'],

  // Expanded Everyday Smileys, Hearts, Nature, Media & Utility Icons
  ['party_face', '🥳', 'Partying Face', 'smileys', 'celebrate party birthday'],
  ['cowboy', '🤠', 'Cowboy Hat Face', 'smileys', 'yeehaw western pleb'],
  ['devil', '😈', 'Smiling Face with Horns', 'smileys', 'mischief spicy'],
  ['vulcan', '🖖', 'Vulcan Salute', 'gestures', 'llap spock prosper peace'],
  ['heart_hands', '🫶', 'Heart Hands', 'gestures', 'love appreciate thanks'],
  ['earth_americas', '🌎', 'Globe Showing Americas', 'animals', 'world planet global'],
  ['earth_europe', '🌍', 'Globe Showing Europe-Africa', 'animals', 'world planet global'],
  ['earth_asia', '🌏', 'Globe Showing Asia-Australia', 'animals', 'world planet global'],
  ['mountain', '⛰️', 'Mountain', 'animals', 'climb peak outdoors'],
  ['popcorn', '🍿', 'Popcorn', 'food', 'watch drama movie'],
  ['clinking_glasses', '🥂', 'Clinking Glasses', 'food', 'cheers celebrate toast'],
  ['green_heart', '💚', 'Green Heart', 'symbols', 'heart love'],
  ['blue_heart', '💙', 'Blue Heart', 'symbols', 'heart love'],
  ['black_heart', '🖤', 'Black Heart', 'symbols', 'heart dark'],
  ['white_heart', '🤍', 'White Heart', 'symbols', 'heart pure'],
  ['speech_balloon', '💬', 'Speech Balloon', 'objects', 'chat reply comment talk'],
  ['thought_balloon', '💭', 'Thought Balloon', 'objects', 'think idea mind'],
  ['alarm_clock', '⏰', 'Alarm Clock', 'objects', 'time wake deadline'],
  ['calendar', '📅', 'Calendar', 'objects', 'date schedule event'],
  ['pushpin', '📌', 'Pushpin', 'objects', 'pin bookmark save'],
  ['mag', '🔍', 'Magnifying Glass', 'objects', 'search find inspect'],
  ['chart_down', '📉', 'Chart Decreasing', 'objects', 'bear dip dump'],
  ['bar_chart', '📊', 'Bar Chart', 'objects', 'stats metrics analytics'],
  ['guitar', '🎸', 'Guitar', 'objects', 'music rock riff'],
  ['musical_note', '🎵', 'Musical Note', 'objects', 'music song audio'],
  ['video_game', '🎮', 'Video Game', 'objects', 'gaming controller play'],
  ['chess_pawn', '♟️', 'Chess Pawn', 'objects', 'strategy game chess'],
  ['dice', '🎲', 'Game Die', 'objects', 'random luck roll'],
  ['soccer', '⚽', 'Soccer Ball', 'objects', 'sport football goal'],
  ['bicycle', '🚲', 'Bicycle', 'objects', 'ride bike cycling'],
  ['candle', '🕯️', 'Candle', 'objects', 'light vigil flame'],
  ['unlock', '🔓', 'Unlocked', 'symbols', 'open public decrypt'],
] as const

export const NOTE_REACTION_QUICK_EMOJIS: readonly { emoji: string; label: string }[] = [
  { emoji: '🔥', label: 'Fire' },
  { emoji: '😂', label: 'Tears of Joy' },
  { emoji: '💯', label: 'Hundred Points' },
  { emoji: '🖖', label: 'Vulcan Salute' },
  { emoji: '🚀', label: 'Rocket' },
  { emoji: '👍', label: 'Thumbs Up' },
  { emoji: '🧡', label: 'Orange Heart' },
  { emoji: '💜', label: 'Purple Heart' },
  { emoji: '⚡', label: 'High Voltage' },
  { emoji: '🙏', label: 'Folded Hands' },
  { emoji: '👏', label: 'Clapping Hands' },
  { emoji: '🤗', label: 'Hugging Face' },
  { emoji: '👀', label: 'Eyes' },
  { emoji: '🤔', label: 'Thinking Face' },
  { emoji: '🤯', label: 'Exploding Head' },
  { emoji: '😱', label: 'Shocked' },
  { emoji: '😢', label: 'Crying Face' },
] as const

export const NOTE_REACTION_QUICK_TEXTS: readonly { token: string; label: string }[] = [
  { token: 'OMG', label: 'OMG' },
  { token: 'OMFG', label: 'OMFG' },
  { token: 'LFG', label: 'LFG' },
  { token: 'WAGMI', label: 'WAGMI' },
  { token: 'NGMI', label: 'NGMI' },
] as const

export const FIREWISP_EMOTES: readonly CustomEmoteDef[] = CUSTOM_REACTION_EMOTES.map(
  (em) => ({
    kind: 'custom',
    id: em.id,
    shortcode: em.shortcode,
    label: em.label,
    fallback: em.fallback,
    group: em.group,
    width: em.width,
    height: em.height,
    localSrc: em.localSrc,
    smallSrc: em.smallSrc,
    publicUrl: em.publicUrl,
    category: 'firewisp',
    keywords: em.keywords,
  }),
)

/** Standard pack: animated Pepe emotes (shown under Animals & Nature when the Standard pack is on). */
export const STANDARD_PEPE_EMOTE_DEFS: readonly CustomEmoteDef[] = STANDARD_PEPE_EMOTES.map((em) => ({
  kind: 'custom',
  id: em.id,
  shortcode: em.shortcode,
  label: em.label,
  fallback: em.fallback,
  group: em.group,
  width: em.width,
  height: em.height,
  localSrc: em.localSrc,
  smallSrc: em.smallSrc,
  publicUrl: em.publicUrl,
  category: 'animals',
  keywords: em.keywords,
}))

export const UNICODE_EMOTES: readonly UnicodeEmoteDef[] = RAW_UNICODE_TUPLES.map(
  ([shortcode, unicode, label, category, keywords]) => ({
    kind: 'unicode',
    shortcode,
    unicode,
    label,
    category,
    keywords: keywords ? keywords.split(' ') : [],
  }),
)

export const ALL_EMOTES: readonly EmoteDef[] = [
  ...FIREWISP_EMOTES,
  ...UNICODE_EMOTES,
  ...STANDARD_PEPE_EMOTE_DEFS,
]

export function userPacksToEmoteDefs(packs: readonly UserNip30Pack[]): CustomEmoteDef[] {
  const out: CustomEmoteDef[] = []
  const seen = new Set<string>()
  for (const pack of packs) {
    for (const em of pack.emojis) {
      const lower = em.shortcode.toLowerCase()
      if (seen.has(lower)) continue
      seen.add(lower)
      out.push({
        kind: 'custom',
        id: `${pack.id}:${lower}`,
        shortcode: em.shortcode,
        label: em.shortcode,
        fallback: `:${em.shortcode}:`,
        group: 'Originals',
        width: 128,
        height: 128,
        localSrc: em.url,
        smallSrc: em.url,
        publicUrl: em.url,
        category: 'user_pack',
        packId: pack.id,
        packTitle: pack.title,
        keywords: [lower, pack.title.toLowerCase()],
      })
    }
  }
  return out
}

export function searchAllEmotes(
  query: string,
  pool: readonly EmoteDef[],
  limit = 12,
): EmoteDef[] {
  const q = query.trim().toLowerCase()
  if (!q) return pool.slice(0, limit)

  const scored: Array<{ emote: EmoteDef; score: number }> = []

  for (const emote of pool) {
    const sc = emote.shortcode.toLowerCase()
    const id = emote.kind === 'custom' ? emote.id.toLowerCase() : ''
    let score = 0

    if (sc === q || id === q) score = 100
    else if (sc.startsWith(q) || (id && id.startsWith(q))) score = 70
    else if (sc.includes(q) || (id && id.includes(q))) score = 40
    else if (emote.keywords.some((k) => k.startsWith(q))) score = 30
    else if (emote.label.toLowerCase().includes(q)) score = 20

    if (score > 0) {
      scored.push({ emote, score })
    }
  }

  scored.sort((a, b) => b.score - a.score || a.emote.shortcode.localeCompare(b.emote.shortcode))
  return scored.slice(0, limit).map((s) => s.emote)
}

export function searchEmotes(query: string, limit = 12): EmoteDef[] {
  return searchAllEmotes(query, ALL_EMOTES, limit)
}
