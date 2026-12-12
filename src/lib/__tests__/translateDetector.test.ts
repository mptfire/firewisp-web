import { describe, expect, it } from 'vitest';
import { detectLanguage } from '../translate/detector';

describe('OfflineLanguageDetector', () => {
  it('detects Latin languages accurately', () => {
    expect(detectLanguage('The quick test is working really well today')).toBe('en');
    expect(detectLanguage('Guten Morgen, ich habe heute viel Zeit für dieses Projekt')).toBe('de');
    expect(detectLanguage('Hola amigos, hoy hace mucho calor en la casa')).toBe('es');
    expect(detectLanguage("Bonjour tout le monde, aujourd'hui c'est vraiment incroyable")).toBe('fr');
    expect(detectLanguage('Olá pessoal, hoje o trabalho está muito bom também')).toBe('pt');
    expect(detectLanguage('Buongiorno a tutti, oggi è una bella giornata')).toBe('it');
    expect(detectLanguage('Goedemorgen iedereen, vandaag is het echt geweldig weer')).toBe('nl');
    expect(detectLanguage('Cześć wszystkim, dzisiaj jest bardzo dobrze dziękuję')).toBe('pl');
    expect(detectLanguage('Merhaba arkadaşlar, bugün hava çok güzel teşekkür')).toBe('tr');
    expect(detectLanguage('Xin chào bạn, hôm nay tôi rất vui cảm ơn')).toBe('vi');
  });

  it('detects non-Latin scripts accurately including Cyrillic variants', () => {
    expect(detectLanguage('おはようございます、今日はいい天気ですね')).toBe('ja');
    expect(detectLanguage('안녕하세요 오늘 날씨가 정말 좋네요')).toBe('ko');
    expect(detectLanguage('今天天气真好我们去散步吧')).toBe('zh');
    expect(detectLanguage('Привет всем, сегодня отличная погода')).toBe('ru');
    expect(detectLanguage('Привіт друзі, сьогодні дуже гарний день їжак')).toBe('uk');
    expect(detectLanguage('Здравей, това е много добър ден')).toBe('bg');
    expect(detectLanguage('مرحبا بالجميع اليوم جميل جدا')).toBe('ar');
    expect(detectLanguage('नमस्ते दोस्तों आज का दिन बहुत अच्छा है')).toBe('hi');
  });

  // Added with the 19 European translation languages (2026-12-12).
  it('detects the European languages added to the model catalog', () => {
    expect(detectLanguage('Bună ziua, cum ești astăzi? Acesta este un test în limba română.')).toBe('ro');
    expect(detectLanguage('Hyvää päivää, miten voit tänään? Tämä on testi suomen kielellä.')).toBe('fi');
    expect(detectLanguage('Jó napot, hogy vagy ma? Ez egy teszt a magyar nyelven.')).toBe('hu');
    expect(detectLanguage('Góðan dag, hvernig hefurðu það? Þetta er prófun á íslensku.')).toBe('is');
    expect(detectLanguage('Tere päevast, kuidas sul läheb? See on test eesti keeles.')).toBe('et');
    expect(detectLanguage('Labas dienas, kaip tu laikais? Tai yra testas lietuvių kalba.')).toBe('lt');
    expect(detectLanguage('Καλημέρα, πώς είσαι σήμερα; Αυτό είναι ένα τεστ στα ελληνικά.')).toBe('el');
    expect(detectLanguage('Здравей, как си днес? Това е тест на български език.')).toBe('bg');
    expect(detectLanguage('Здраво, како си данас? Ово је тест на српском језику.')).toBe('sr');
  });

  // Belarusian was previously swallowed by the Ukrainian branch: 'і' is shared
  // by both, and the Ukrainian test ran first, so 'ў' was never reached.
  it('distinguishes Belarusian from Ukrainian and Russian', () => {
    // 'ў' is exclusive to Belarusian.
    expect(detectLanguage('Вітаю, як твае справы? Гэта тэст на беларускай мове.')).toBe('be');
    // No 'ў', but 'і' + 'ы' and no 'и' is still Belarusian.
    expect(detectLanguage('Прывітанне, як справы? Гэта тэст на беларускай мові.')).toBe('be');
    // Ukrainian regression guards: 'ї/є/ґ' and the 'и'-bearing common case.
    expect(detectLanguage('Привіт друзі, сьогодні дуже гарний день їжак')).toBe('uk');
    expect(detectLanguage('Доброго дня, як ваші справи сьогодні?')).toBe('uk');
    // Russian regression guard: 'и' without 'і'.
    expect(detectLanguage('Привет всем, сегодня отличная погода')).toBe('ru');
    // Bulgarian regression guard.
    expect(detectLanguage('Здравей, това е много добър ден')).toBe('bg');
  });

  it('ignores Nostr tokens and :fw_*: emotes during detection', () => {
    expect(detectLanguage('nostr:npub1abcdef1234567890 :fw_fire: Guten Abend allerseits #nostr')).toBe('de');
  });

  it('returns null when text is too short, empty, or ambiguous', () => {
    expect(detectLanguage('')).toBeNull();
    expect(detectLanguage('https://firewisp.de :fw_wisp: #gm')).toBeNull();
    expect(detectLanguage('ok')).toBeNull();
    expect(detectLanguage('gm')).toBeNull();
  });
});
