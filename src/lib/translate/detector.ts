import { stripForDetection } from './preprocessor';

/**
 * Lightweight zero-Google offline language detector using Unicode script histograms,
 * unique vs shared diacritics, inverse-frequency stopwords, suffixes, and character
 * n-grams across all supported Mozilla Firefox Translations models.
 *
 * Ported 1:1 from wisp @ v1.3.12 OfflineLanguageDetector.kt.
 */

interface LatinProfile {
  readonly code: string;
  readonly stopwords: ReadonlySet<string>;
  readonly uniqueDiacritics: string;
  readonly sharedDiacritics: string;
  readonly suffixPatterns: readonly string[];
  readonly ngramPatterns: readonly string[];
}

const LATIN_PROFILES: readonly LatinProfile[] = [
  {
    code: 'en',
    stopwords: new Set([
      'the', 'and', 'is', 'are', 'was', 'were', 'to', 'of', 'in', 'for', 'with',
      'that', 'this', 'from', 'have', 'has', 'not', 'but', 'you', 'they', 'what',
      'about', 'today', 'just', 'your', 'our', 'will', 'would', 'can',
      'hello', 'hey', 'thanks', 'thank', 'good', 'morning', 'night', 'great',
      'really', 'very', 'much', 'more', 'most', 'some', 'any', 'all', 'how',
      'why', 'when', 'where', 'who', 'which', 'there', 'here', 'now', 'then',
      'also', 'still', 'even', 'only', 'been', 'being', 'going', 'doing', 'make',
      'know', 'think', 'want', 'need', 'like', 'love', 'people', 'world', 'time',
      'work', 'new', 'right', 'well', "don't", "can't", "won't", "it's", "that's",
      "i'm", "you're", "we're", "they're", 'everyone', 'something', 'nothing',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: '',
    suffixPatterns: ['ing', 'tion', 'ment', 'ness'],
    ngramPatterns: ['the', 'ing', 'tion', 'ight', 'ould', 'ough', 'ness', 'with', 'that'],
  },
  {
    code: 'de',
    stopwords: new Set([
      'der', 'die', 'das', 'und', 'ist', 'sind', 'war', 'nicht', 'ich', 'du', 'wir',
      'ihr', 'ein', 'eine', 'einen', 'einem', 'mit', 'für', 'auf', 'von', 'zu',
      'über', 'aber', 'auch', 'wie', 'noch', 'schon', 'endlich', 'heute', 'sich', 'gut',
      'hallo', 'guten', 'morgen', 'abend', 'schönen', 'tag', 'danke', 'bitte', 'geht',
      "geht's", 'habe', 'haben', 'kann', 'wird', 'muss', 'will', 'mein', 'meine',
      'dein', 'unser', 'alles', 'viel', 'mehr', 'immer', 'jetzt', 'hier', 'dann',
      'wenn', 'weil', 'dass', 'oder', 'sehr', 'gute', 'leute', 'welt', 'zeit',
      'was', 'wer', 'wo', 'wann', 'warum', 'krass', 'allerseits', 'eigen',
    ]),
    uniqueDiacritics: 'ß',
    sharedDiacritics: 'äöü',
    suffixPatterns: ['ung', 'keit', 'heit', 'lich', 'isch'],
    ngramPatterns: ['sch', 'cht', 'ein', 'ung', 'keit', 'heit', 'lich', 'iger', 'isch'],
  },
  {
    code: 'es',
    stopwords: new Set([
      'el', 'la', 'los', 'las', 'un', 'una', 'y', 'es', 'son', 'que', 'de', 'en',
      'para', 'por', 'con', 'sin', 'como', 'pero', 'hoy', 'buenos', 'gracias',
      'desde', 'todo', 'está', 'están', 'muy', 'más', 'también', 'sobre', 'casa',
      'hola', 'buenas', 'tardes', 'noches', 'amigo', 'amigos', 'favor', 'qué', 'cómo',
      'cuándo', 'dónde', 'quién', 'porque', 'sí', 'si', 'todos', 'todas', 'bien',
      'mal', 'ahora', 'aquí', 'así', 'siempre', 'nunca', 'solo', 'sólo', 'hay',
      'tengo', 'tiene', 'hacer', 'puede', 'quiero', 'vida', 'mundo', 'tiempo', 'gente',
      'nuevo', 'nueva', 'feliz', 'día', 'días', 'pasa', 'tal', 'nada', 'algo',
      'mucho', 'mucha', 'esto', 'eso', 'ese', 'esa', 'mío', 'tuyo', 'nuestro',
    ]),
    uniqueDiacritics: 'ñ¿¡',
    sharedDiacritics: 'áéíóúü',
    suffixPatterns: ['ción', 'sión', 'ando', 'iendo', 'idad'],
    ngramPatterns: ['ción', 'sión', 'iento', 'idad', 'ía', 'ñ', 'ado', 'ida', 'uer', 'iez'],
  },
  {
    code: 'fr',
    stopwords: new Set([
      'le', 'la', 'les', 'un', 'une', 'des', 'et', 'est', 'sont', 'que', 'qui',
      'dans', 'pour', 'avec', 'sur', 'pas', 'plus', 'tout', 'mais', 'bonjour',
      'merci', "aujourd'hui", 'nous', 'vous', 'très', 'être', 'avoir', "c'est",
      'bonsoir', 'salut', 'coucou', 'beaucoup', 'oui', 'non', 'sans', 'tous', 'toute',
      'toutes', 'bien', 'mal', 'trop', 'peu', 'aussi', 'encore', 'toujours', 'jamais',
      'maintenant', 'ici', 'pourquoi', 'comment', 'quand', 'quoi', 'quel', 'quelle',
      'fais', 'fait', 'faire', 'suis', 'sommes', 'êtes', 'avons', 'avez', 'peut',
      'veux', 'monde', 'temps', 'gens', 'journée', 'belle', 'beau', 'incroyable',
      'vraiment', 'rien', 'quelque', 'chose', 'ça', "j'ai", "qu'est",
    ]),
    uniqueDiacritics: 'œ',
    sharedDiacritics: 'àâæçéèêëîïôùûüÿ',
    suffixPatterns: ['ment', 'tion', 'eau', 'eux'],
    ngramPatterns: ['eau', 'eux', 'oir', 'ais', 'ait', 'ois', 'oux', 'eur', 'tion', 'ment', 'che', 'que', 'ouj'],
  },
  {
    code: 'pt',
    stopwords: new Set([
      'o', 'a', 'os', 'as', 'um', 'uma', 'e', 'é', 'são', 'que', 'de', 'em', 'no',
      'na', 'para', 'com', 'não', 'mais', 'como', 'mas', 'hoje', 'obrigado',
      'bom', 'dia', 'tudo', 'muito', 'também', 'você', 'sobre',
      'olá', 'oi', 'boa', 'tarde', 'noite', 'pessoal', 'obrigada', 'bem', 'muita',
      'menos', 'agora', 'aqui', 'sempre', 'nunca', 'ainda', 'já', 'só', 'mesmo',
      'porque', 'quando', 'onde', 'quem', 'qual', 'isso', 'isto', 'esse', 'essa',
      'este', 'esta', 'meu', 'minha', 'seu', 'sua', 'nosso', 'nossa', 'fazer',
      'pode', 'quero', 'tenho', 'tem', 'vida', 'mundo', 'tempo', 'gente', 'novo',
      'nova', 'feliz', 'amigo', 'amigos', 'trabalho', 'incrível',
    ]),
    uniqueDiacritics: 'ãõ',
    sharedDiacritics: 'çáâàéêíóôú',
    suffixPatterns: ['ção', 'ções', 'mente', 'nho'],
    ngramPatterns: ['ção', 'ções', 'nho', 'lho', 'nha', 'lha', 'eir', 'ão', 'ões', 'vel', 'mente'],
  },
  {
    code: 'it',
    stopwords: new Set([
      'il', 'lo', 'la', 'gli', 'le', 'un', 'una', 'e', 'è', 'sono', 'che', 'di',
      'in', 'per', 'con', 'non', 'ma', 'come', 'oggi', 'ciao', 'grazie', 'molto',
      'anche', 'questo', 'questa', 'tutto', 'bene', 'casa',
      'buongiorno', 'buonasera', 'mille', 'prego', 'sì', 'si', 'no', 'male', 'tutti',
      'tutte', 'molta', 'più', 'meno', 'ora', 'adesso', 'qui', 'sempre', 'mai',
      'ancora', 'già', 'solo', 'perché', 'quando', 'dove', 'chi', 'cosa', 'quello',
      'quella', 'mio', 'mia', 'tuo', 'tua', 'nostro', 'nostra', 'fare', 'può',
      'voglio', 'mondo', 'tempo', 'gente', 'nuovo', 'nuova', 'bello', 'bella',
      'giornata', 'amico', 'amici',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: 'àèéìíîòóùú',
    suffixPatterns: ['zione', 'mente', 'iamo', 'gli'],
    ngramPatterns: ['gli', 'zione', 'issim', 'ione', 'cch', 'ggi', 'zza', 'che', 'chi', 'iamo', 'mente'],
  },
  {
    code: 'nl',
    stopwords: new Set([
      'de', 'het', 'een', 'en', 'van', 'ik', 'je', 'we', 'is', 'zijn', 'dat',
      'dit', 'niet', 'maar', 'voor', 'met', 'op', 'aan', 'ook', 'wel', 'nog',
      'vandaag', 'bedankt', 'goed', 'heel',
      'hallo', 'goedemorgen', 'goedenavond', 'dank', 'graag', 'natuurlijk', 'erg',
      'veel', 'meer', 'minder', 'altijd', 'nooit', 'nu', 'hier', 'daar', 'waarom',
      'hoe', 'wanneer', 'waar', 'wie', 'wat', 'alles', 'niets', 'iets', 'goede',
      'dag', 'wereld', 'tijd', 'mensen', 'nieuw', 'nieuwe', 'mooi', 'geweldig',
      'werk', 'echt', 'gewoon', 'want', 'omdat', 'al', 'dus', 'toch', 'dan', 'als',
      'bij', 'uit', 'naar', 'over', 'onder', 'tussen', 'zonder', 'allemaal',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: '',
    suffixPatterns: ['heid', 'lijk', 'ings', 'sch'],
    ngramPatterns: ['ijk', 'sch', 'een', 'oor', 'aan', 'oei', 'uij', 'heid', 'ing', 'tje', 'oed'],
  },
  {
    code: 'pl',
    stopwords: new Set([
      'i', 'w', 'na', 'z', 'do', 'nie', 'to', 'jest', 'są', 'że', 'się', 'jak',
      'ale', 'czy', 'już', 'bardzo', 'dziękuję', 'dzisiaj', 'można', 'przez',
      'cześć', 'dzień', 'dobry', 'dobranoc', 'proszę', 'tak', 'wszystko', 'dobrze', 'teraz',
    ]),
    uniqueDiacritics: 'ąćęłńśźż',
    sharedDiacritics: 'ó',
    suffixPatterns: [],
    ngramPatterns: ['prz', 'szcz', 'rze', 'cze', 'nie', 'wia', 'ość', 'dzy', 'cie'],
  },
  {
    code: 'tr',
    stopwords: new Set([
      've', 'bir', 'bu', 'da', 'de', 'ile', 'için', 'ama', 'çok', 'ne', 'var',
      'yok', 'ben', 'sen', 'biz', 'teşekkür', 'bugün', 'nasıl', 'gibi', 'daha',
      'merhaba', 'günaydın', 'arkadaşlar', 'evet', 'hayır', 'güzel', 'şimdi',
    ]),
    uniqueDiacritics: 'ğıİş',
    sharedDiacritics: 'çöü',
    suffixPatterns: [],
    ngramPatterns: ['yor', 'lar', 'ler', 'dak', 'dek', 'mak', 'mek', 'lik', 'lık', 'luk', 'lük', 'ğ'],
  },
  {
    code: 'id',
    stopwords: new Set([
      'yang', 'dan', 'di', 'ke', 'dari', 'ini', 'itu', 'untuk', 'dengan', 'tidak',
      'bisa', 'ada', 'juga', 'saya', 'kamu', 'hari', 'terima', 'kasih', 'sudah',
      'selamat', 'pagi', 'malam', 'halo', 'apa', 'kabar', 'sangat',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: '',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'ms',
    stopwords: new Set([
      'yang', 'dan', 'di', 'ke', 'dari', 'ini', 'itu', 'untuk', 'dengan', 'tidak',
      'boleh', 'ada', 'juga', 'saya', 'awak', 'hari', 'terima', 'kasih', 'sudah',
      'selamat', 'pagi', 'apa', 'khabar', 'kerana', 'tetapi',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: '',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'vi',
    stopwords: new Set([
      'và', 'là', 'của', 'trong', 'cho', 'với', 'không', 'có', 'này', 'đã',
      'được', 'tôi', 'bạn', 'hôm', 'nay', 'cảm', 'ơn', 'rất', 'xin', 'chào',
    ]),
    uniqueDiacritics: 'ăơưđảạằẳẵắặầẩẫấậẻẽẹềểễếệỉĩịỏọồổỗốộờởỡớợủũụừửữứựỳỷỹýỵ',
    sharedDiacritics: 'âêôàáèéìíòóùú',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'sv',
    stopwords: new Set([
      'och', 'att', 'det', 'som', 'är', 'en', 'ett', 'för', 'med', 'inte',
      'jag', 'vi', 'på', 'av', 'till', 'om', 'men', 'idag', 'tack', 'har',
      'hej', 'god', 'morgon', 'mycket', 'bra', 'nu', 'här',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: 'åäö',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'da',
    stopwords: new Set([
      'og', 'at', 'det', 'som', 'er', 'en', 'et', 'for', 'med', 'ikke',
      'jeg', 'vi', 'på', 'af', 'til', 'men', 'tak', 'i', 'dag', 'har',
      'hej', 'godmorgen', 'meget', 'godt', 'nu', 'her',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: 'æøå',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'nb',
    stopwords: new Set([
      'og', 'at', 'det', 'som', 'er', 'en', 'et', 'for', 'med', 'ikke',
      'jeg', 'vi', 'på', 'av', 'til', 'men', 'takk', 'idag', 'har', 'hvordan',
      'hei', 'veldig', 'bra', 'nå', 'her',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: 'æøå',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'nn',
    stopwords: new Set([
      'og', 'at', 'det', 'som', 'er', 'ein', 'ei', 'eit', 'for', 'med', 'ikkje',
      'eg', 'vi', 'på', 'av', 'til', 'men', 'takk', 'har', 'korleis',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: 'æøå',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'fi',
    stopwords: new Set([
      'ja', 'on', 'ei', 'että', 'se', 'kuin', 'oli', 'mutta', 'minä', 'sinä',
      'tänään', 'kiitos', 'hyvä', 'kanssa', 'myös', 'vielä', 'hei', 'huomenta', 'nyt',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: 'äö',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'cs',
    stopwords: new Set([
      'a', 'je', 'se', 'na', 'v', 'z', 'to', 'ne', 'že', 'ale', 'jsem', 'jsou',
      'pro', 'jak', 'dnes', 'děkuji', 'velmi', 'když', 'ahoj', 'dobrý', 'den',
    ]),
    uniqueDiacritics: 'ěřů',
    sharedDiacritics: 'áčďéíňóšťúýž',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'sk',
    stopwords: new Set([
      'a', 'je', 'sa', 'na', 'v', 'z', 'to', 'nie', 'že', 'ale', 'som', 'sú',
      'pre', 'ako', 'dnes', 'ďakujem', 'veľmi', 'keď', 'ahoj', 'dobrý', 'deň',
    ]),
    uniqueDiacritics: 'ľĺŕô',
    sharedDiacritics: 'áčďéíňóšťúýž',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'hu',
    stopwords: new Set([
      'és', 'a', 'az', 'hogy', 'nem', 'van', 'is', 'egy', 'ez', 'már', 'meg',
      'de', 'vagy', 'köszönöm', 'nagyon', 'ma', 'mint', 'szia', 'jó', 'reggelt',
    ]),
    uniqueDiacritics: 'őű',
    sharedDiacritics: 'áéíóöúü',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'ro',
    stopwords: new Set([
      'și', 'în', 'la', 'de', 'cu', 'nu', 'este', 'sunt', 'că', 'pentru',
      'mai', 'dar', 'mulțumesc', 'astăzi', 'foarte', 'pe', 'salut', 'bună', 'ziua',
    ]),
    uniqueDiacritics: 'șț',
    sharedDiacritics: 'ăâî',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'ca',
    stopwords: new Set([
      'i', 'el', 'la', 'els', 'les', 'de', 'en', 'amb', 'per', 'que', 'és',
      'no', 'avui', 'gràcies', 'molt', 'més', 'també', 'com', 'hola', 'bon', 'dia',
    ]),
    uniqueDiacritics: '·',
    sharedDiacritics: 'àèéíïòóúüç',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'hr',
    stopwords: new Set([
      'i', 'u', 'na', 'je', 'se', 'da', 'ne', 'za', 'ali', 'sam', 'su',
      'kao', 'danas', 'hvala', 'vrlo', 'kako', 'bok', 'dobar', 'dan',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: 'čćđšž',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'bs',
    stopwords: new Set([
      'i', 'u', 'na', 'je', 'se', 'da', 'ne', 'za', 'ali', 'sam', 'su',
      'kao', 'danas', 'hvala', 'kako', 'zdravo', 'dobar', 'dan', 'gdje',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: 'čćđšž',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'sl',
    stopwords: new Set([
      'in', 'v', 'na', 'je', 'se', 'da', 'ne', 'za', 'ali', 'sem', 'so',
      'kot', 'danes', 'hvala', 'zelo', 'kako', 'zdravo', 'dober', 'dan', 'ker',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: 'čšž',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'lt',
    stopwords: new Set([
      'ir', 'į', 'su', 'kad', 'tai', 'yra', 'ne', 'aš', 'tu', 'mes',
      'labas', 'rytas', 'ačiū', 'šiandien', 'labai', 'kaip', 'bet', 'taip',
    ]),
    uniqueDiacritics: 'ėįų',
    sharedDiacritics: 'ąčęšūž',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'lv',
    stopwords: new Set([
      'un', 'ir', 'uz', 'ar', 'ka', 'tas', 'nav', 'es', 'tu', 'mēs',
      'sveiki', 'labrīt', 'paldies', 'šodien', 'ļoti', 'kā', 'bet', 'jā',
    ]),
    uniqueDiacritics: 'āēīķļņŗ',
    sharedDiacritics: 'čģšūž',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'et',
    stopwords: new Set([
      'ja', 'on', 'ei', 'et', 'see', 'kui', 'oli', 'aga', 'mina', 'sina',
      'täna', 'aitäh', 'tere', 'hommikust', 'väga', 'ka', 'veel', 'siis',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: 'äöüõ',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'sq',
    stopwords: new Set([
      'dhe', 'e', 'të', 'në', 'me', 'për', 'që', 'nga', 'një', 'është',
      'janë', 'jo', 'po', 'faleminderit', 'përshëndetje', 'sot', 'shumë', 'mirë',
    ]),
    uniqueDiacritics: '',
    sharedDiacritics: 'ëç',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'is',
    stopwords: new Set([
      'og', 'að', 'það', 'sem', 'er', 'ekki', 'ég', 'við', 'fyrir', 'með',
      'á', 'af', 'til', 'en', 'takk', 'í', 'dag', 'hæ', 'góðan', 'daginn',
    ]),
    uniqueDiacritics: 'þð',
    sharedDiacritics: 'áéíóúýöæ',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'mt',
    stopwords: new Set([
      'u', 'il', 'l', 'ta', 'li', 'fil', 'minn', 'għal', 'bħala', 'huma',
      'mhux', 'iva', 'le', 'grazzi', 'bonġu', 'illum', 'ħafna', 'tajjeb',
    ]),
    uniqueDiacritics: 'ċġħ',
    sharedDiacritics: 'ż',
    suffixPatterns: [],
    ngramPatterns: [],
  },
  {
    code: 'az',
    stopwords: new Set([
      'və', 'bir', 'bu', 'da', 'də', 'ilə', 'üçün', 'amma', 'çox', 'nə',
      'var', 'yox', 'mən', 'sən', 'biz', 'təşəkkür', 'bugün', 'necə', 'salam',
    ]),
    uniqueDiacritics: 'ə',
    sharedDiacritics: 'çğıöşü',
    suffixPatterns: [],
    ngramPatterns: [],
  },
];

const WORD_FREQ: Map<string, number> = (() => {
  const map = new Map<string, number>();
  for (const profile of LATIN_PROFILES) {
    for (const word of profile.stopwords) {
      map.set(word, (map.get(word) ?? 0) + 1);
    }
  }
  return map;
})();

const IS_LETTER_REGEX = /^\p{L}$/u;
const NON_WORD_SPLIT_REGEX = /[^\p{L}'-]+/u;
// Unicode-safe Cyrillic word boundary (JS \b only recognizes ASCII word chars)
const BG_WORDS_REGEX = /(?:^|[^\p{L}\p{N}_])(това|съм|който|какво)(?=$|[^\p{L}\p{N}_])/u;

function isLetter(ch: string): boolean {
  return IS_LETTER_REGEX.test(ch);
}

function countCharsIn(text: string, charset: string): number {
  let count = 0;
  for (const ch of text) {
    if (charset.includes(ch)) count++;
  }
  return count;
}

function detectNonLatinScript(text: string): string | null {
  let kana = 0;
  let hangul = 0;
  let han = 0;
  let cyrillic = 0;
  let arabic = 0;
  let hebrew = 0;
  let greek = 0;
  let devanagari = 0;
  let bengali = 0;
  let tamil = 0;
  let telugu = 0;
  let kannada = 0;
  let malayalam = 0;
  let gujarati = 0;
  let totalLetters = 0;

  for (const ch of text) {
    if (!isLetter(ch)) continue;
    totalLetters++;
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x3040 && code <= 0x30ff) kana++;
    else if ((code >= 0xac00 && code <= 0xd7af) || (code >= 0x1100 && code <= 0x11ff)) hangul++;
    else if ((code >= 0x4e00 && code <= 0x9fff) || (code >= 0x3400 && code <= 0x4dbf)) han++;
    else if (code >= 0x0400 && code <= 0x04ff) cyrillic++;
    else if (code >= 0x0600 && code <= 0x06ff) arabic++;
    else if (code >= 0x0590 && code <= 0x05ff) hebrew++;
    else if (code >= 0x0370 && code <= 0x03ff) greek++;
    else if (code >= 0x0900 && code <= 0x097f) devanagari++;
    else if (code >= 0x0980 && code <= 0x09ff) bengali++;
    else if (code >= 0x0b80 && code <= 0x0bff) tamil++;
    else if (code >= 0x0c00 && code <= 0x0c7f) telugu++;
    else if (code >= 0x0c80 && code <= 0x0cff) kannada++;
    else if (code >= 0x0d00 && code <= 0x0d7f) malayalam++;
    else if (code >= 0x0a80 && code <= 0x0aff) gujarati++;
  }

  if (totalLetters === 0) return null;

  if (kana >= 2 || (kana >= 1 && han >= 1) || (kana >= 1 && (kana + han) * 3 >= totalLetters)) {
    return 'ja';
  }
  if (hangul >= 2 && (hangul * 4 >= totalLetters || hangul >= 4)) return 'ko';
  if (han >= 2 && (han * 3 >= totalLetters || han >= 4)) return 'zh';
  if (hebrew >= 2 && (hebrew * 3 >= totalLetters || hebrew >= 4)) return 'he';
  if (greek >= 2 && (greek * 3 >= totalLetters || greek >= 4)) return 'el';
  if (devanagari >= 2 && (devanagari * 3 >= totalLetters || devanagari >= 4)) return 'hi';
  if (bengali >= 2 && (bengali * 3 >= totalLetters || bengali >= 4)) return 'bn';
  if (tamil >= 2 && (tamil * 3 >= totalLetters || tamil >= 4)) return 'ta';
  if (telugu >= 2 && (telugu * 3 >= totalLetters || telugu >= 4)) return 'te';
  if (kannada >= 2 && (kannada * 3 >= totalLetters || kannada >= 4)) return 'kn';
  if (malayalam >= 2 && (malayalam * 3 >= totalLetters || malayalam >= 4)) return 'ml';
  if (gujarati >= 2 && (gujarati * 3 >= totalLetters || gujarati >= 4)) return 'gu';

  if (arabic >= 2 && (arabic * 3 >= totalLetters || arabic >= 4)) {
    const persianHints = countCharsIn(text, 'پچژگکی');
    return persianHints > 0 ? 'fa' : 'ar';
  }

  if (cyrillic >= 2 && (cyrillic * 3 >= totalLetters || cyrillic >= 4)) {
    const lower = text.toLowerCase();
    // 'ў' is exclusive to Belarusian and MUST be tested before the Ukrainian
    // branch: Belarusian also uses 'і', which the Ukrainian set contains, so
    // testing Ukrainian first swallowed every Belarusian sample.
    if (lower.includes('ў')) return 'be';
    // 'ї', 'є', 'ґ' are exclusive to Ukrainian. 'і' is deliberately excluded
    // here because Belarusian shares it — it is disambiguated below.
    if (countCharsIn(lower, 'їєґ') > 0) return 'uk';
    if (countCharsIn(lower, 'ђјљњћџ') > 0) return 'sr';
    const russianSpecific = countCharsIn(lower, 'ыэё');
    const bulgarianHints = countCharsIn(lower, 'ъщ');
    if ((bulgarianHints > 0 || BG_WORDS_REGEX.test(lower)) && russianSpecific === 0) {
      return 'bg';
    }
    // 'і' is shared by Ukrainian and Belarusian. Ukrainian uses 'и' and never
    // 'ы'; Belarusian uses 'ы' and never 'и'. Ambiguous text keeps resolving to
    // Ukrainian, preserving the long-standing behaviour for short samples.
    if (lower.includes('і')) {
      if (lower.includes('ы') && !lower.includes('и')) return 'be';
      return 'uk';
    }
    return 'ru';
  }

  return null;
}

function detectLatinLanguage(text: string): string | null {
  const lower = text.toLowerCase();
  const words = lower.split(NON_WORD_SPLIT_REGEX).filter((w) => w.length > 0);
  if (words.length === 0) return null;

  let bestCode: string | null = null;
  let bestScore = 0;
  let secondScore = 0;

  for (const profile of LATIN_PROFILES) {
    let score = 0;
    for (const w of words) {
      if (profile.stopwords.has(w)) {
        const freq = WORD_FREQ.get(w) ?? 1;
        if (freq === 1) score += w.length >= 3 ? 2.6 : 1.5;
        else if (freq === 2) score += w.length >= 3 ? 1.5 : 0.8;
        else score += w.length >= 3 ? 0.7 : 0.35;
      }
      for (const suf of profile.suffixPatterns) {
        if (w.length >= suf.length + 2 && w.endsWith(suf)) {
          score += 0.8;
          break;
        }
      }
      if (w.length >= 4 && profile.ngramPatterns.length > 0) {
        let ngramHits = 0;
        for (const ng of profile.ngramPatterns) {
          if (w.includes(ng)) {
            score += 0.45;
            ngramHits++;
            if (ngramHits >= 2) break;
          }
        }
      }
    }

    if (profile.uniqueDiacritics.length > 0) {
      const hits = countCharsIn(lower, profile.uniqueDiacritics);
      if (hits > 0) score += Math.min(hits * 2.0, 6.0);
    }
    if (profile.sharedDiacritics.length > 0) {
      const hits = countCharsIn(lower, profile.sharedDiacritics);
      if (hits > 0) score += Math.min(hits * 0.35, 1.75);
    }

    if (score > bestScore) {
      secondScore = bestScore;
      bestScore = score;
      bestCode = profile.code;
    } else if (score > secondScore) {
      secondScore = score;
    }
  }

  if (bestCode === null || bestScore < 1.8) return null;
  if (secondScore > 0 && bestScore < secondScore * 1.2 && bestScore - secondScore < 0.8) {
    return null;
  }
  return bestCode;
}

export function detectLanguage(rawText: string): string | null {
  const cleaned = stripForDetection(rawText);
  if (cleaned.length === 0) return null;

  const nonLatin = detectNonLatinScript(cleaned);
  if (nonLatin !== null) return nonLatin;

  let letterCount = 0;
  for (const ch of cleaned) {
    if (isLetter(ch)) letterCount++;
  }
  if (letterCount < 3) return null;

  return detectLatinLanguage(cleaned);
}
