/**
 * 中文 G2P 回归测试。
 *
 * 基准不是拍脑袋的：期望值全部来自**官方 misaki**（Kokoro v1.0 中文音色
 * 的训练前端，misaki/zh.py + transcription.py，2026-10-30 在 PC 上实跑
 * 所得）。之前 phonemize 自带的 IPA 记法和训练分布系统性不一致
 * （ʈʂ vs ꭧ、tɕ vs ʨ、ts vs ʦ、ʐ 不在词表直接丢声母、e→ə vs ɤ、
 * iɑʊ/aɪ vs jau/ai），所有中文音色一个腔的「怪口音」就是它造成的。
 *
 * 与 misaki 的已知差异（有意为之，别当 bug 修）：
 *   1. 音节间空格：misaki 用 jieba 分词、词内不空格（ni↓xau↓）；JS 侧
 *      没有分词器，按字空格（ni↓ xau↓）—— 音素相同，节奏略碎。
 *   2. 不做变调：训练文本就没有变调标注，模型自己变调。
 */

import {chineseToIPA, containsHan} from '../chineseG2P';

describe('chineseG2P', () => {
  it('detects han characters', () => {
    expect(containsHan('你好 world')).toBe(true);
    expect(containsHan('hello')).toBe(false);
    expect(containsHan('')).toBe(false);
  });

  it('converts hanzi to IPA with tone arrows', () => {
    const ipa = chineseToIPA('你好');
    expect(ipa).not.toContain('你');
    expect(ipa).not.toContain('好');
    // 声调箭头（↗↘↓→）必须出现，否则模型读不出四声
    expect(ipa).toMatch(/[↗↘↓→]/);
    // Chao 调值字母必须全部转掉（不在 Kokoro 词表，会被静默丢弃）
    expect(ipa).not.toMatch(/[˥˧˩]/);
  });

  it('matches misaki golden: 你好，世界。', () => {
    // misaki: 'ni↓xau↓, ʂɨ↘ʨje↘.'（词内不空格版）
    expect(chineseToIPA('你好，世界。')).toBe('ni↓ xau↓, ʂɨ↘ ʨje↘. ');
  });

  it('matches misaki golden: 齿音/卷舌/半元音记法', () => {
    // zh→ꭧ、ch→ꭧʰ、j→ʨ、q→ʨʰ、z/c→ʦ/ʦʰ、r→ɻ、e→ɤ、iao→jau、ian→jɛn
    expect(chineseToIPA('中文语音合成测试，现在效果如何？')).toBe(
      'ꭧʊ→ŋ wə↗n y↓ i→n xɤ↗ ꭧʰə↗ŋ ʦʰɤ↘ ʂɨ↘, ɕjɛ↘n ʦai↘ ɕjau↘ kwo↓ ɻu↗ xɤ↗? ',
    );
  });

  it('matches misaki golden: 三声不变调 + 轻声', () => {
    // 你好两个三声都保留 ↓（训练分布如此，模型自己变调）；么=轻声 mɤ。
    // 唯一与 misaki 有别的字：「是不是」的不 —— pypinyin 词典给 bú（pu↗），
    // pinyin-pro 词典给轻声 bu；轻声才是这句的真实口语，风险可控。
    expect(chineseToIPA('我不知道他是不是来了。')).toBe(
      'wo↓ pu↘ ꭧɨ→ tau↘ tʰa→ ʂɨ↘ pu ʂɨ↘ lai↗ lɤ. ',
    );
  });

  it('matches misaki golden: 一/不 词典变调读音', () => {
    // 一起 yìqǐ、不是 búshì —— pinyin-pro 词典自带，与 pypinyin 一致
    expect(chineseToIPA('我们一起去吃饭吧。')).toBe(
      'wo↓ mən i↘ ʨʰi↓ ʨʰy↘ ꭧʰɨ→ fa↘n pa. ',
    );
  });

  it('converts numbers like cn2an (year digit-wise, quantity positional)', () => {
    // misaki: 'ɚ↘li↗ŋɚ↘ ljou↘njɛ↗n ʂɨ↗ɥe↘ sa→nʂɨ↗ɻɨ↘.'
    // 2026年 → 二〇二六年（按字读）；10月/30日 → 十月/三十日（按位读）
    expect(chineseToIPA('2026年10月30日。')).toBe(
      'ɚ↘ li↗ŋ ɚ↘ ljou↘ njɛ↗n ʂɨ↗ ɥe↘ sa→n ʂɨ↗ ɻɨ↘. ',
    );
  });

  it('converts standalone quantities and percentages', () => {
    // 30 → 三十；100 → 一百；50% → 百分之五十；3.5 → 三点五
    expect(chineseToIPA('30个')).toContain('sa→n');
    expect(chineseToIPA('100块')).toContain('i↘ pai↓');
    expect(chineseToIPA('50%')).toContain('u↓ ʂɨ↗');
    expect(chineseToIPA('3.5元')).toContain('sa→n tjɛ↓n u↓');
  });

  it('keeps pinyin aligned across punctuation (index-misalignment regression)', () => {
    // 「世」的正确读音是 ʂɨ↘。索引错位时它会取到后面字的拼音。
    const ipa = chineseToIPA('你好，世界');
    expect(ipa).toContain('ʂɨ↘');
    // 中文逗号被映射成英文逗号（Kokoro 词表只有英文标点）
    expect(ipa).toContain(',');
  });

  it('maps chinese punctuation to ascii', () => {
    const ipa = chineseToIPA('你好，世界。');
    expect(ipa).toContain(',');
    expect(ipa).toContain('.');
    expect(ipa).not.toMatch(/[，。]/);
  });

  it('keeps latin chars in mixed text', () => {
    const ipa = chineseToIPA('你好，world');
    expect(ipa.replace(/ /g, '')).toContain('world');
  });

  it('returns empty input unchanged', () => {
    expect(chineseToIPA('')).toBe('');
    expect(chineseToIPA('   ')).toBe('   ');
  });

  it('converts common syllables referenced by the store', () => {
    // 的 de → tɤ（e→ɤ，不是 ə）；嗯 → 成节辅音 n
    expect(chineseToIPA('的')).toBe('tɤ');
    expect(chineseToIPA('嗯')).toBe('ŋ↘'); // pinyin-pro 给 ng4 → 成节 ŋ
  });
});
