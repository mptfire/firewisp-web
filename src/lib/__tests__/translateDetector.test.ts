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
