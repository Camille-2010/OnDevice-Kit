/**
 * 中文 G2P：汉字（含数字）→ IPA（带声调箭头）。
 *
 * 【音素必须逐字符对齐 misaki —— Kokoro v1.0 中文音色的训练前端】
 * 2026-10-30 修复「所有中文音色同一种怪口音、不是普通话」：phonemize
 * zh-g2p 的音素记法和训练前端（misaki/zh.py + transcription.py）系统性
 * 不一致 —— zh/ch→ʈʂ/ʈʂʰ（训练是 ꭧ/ꭧʰ）、j/q→tɕ/tɕʰ（训练是 ʨ/ʨʰ）、
 * z/c→ts/tsʰ（训练是 ʦ/ʦʰ）、r→ʐ（**Kokoro 词表里没有 ʐ，整个声母被
 * tokenizer 静默丢弃，「人/让/如」全丢声母**）、e→ə（训练是 ɤ）、复韵母
 * iao/ai/ou→iɑʊ/aɪ/oʊ（训练是半元音写法 jau/ai/ou，词尾 ̯ 由 misaki 删掉）。
 * 大多数音节至少错一个 token，模型读到的全是没学过的序列 —— 这就是与
 * 音色无关、所有声音共享的「洋腔」。phonemize 的 IPA 表不再使用；改为
 * 照抄 transcription.py 的映射（每项取第一候选），拼音仍取自 phonemize
 * 的 textToPinyinResults（pinyin-pro + 它的自定义词典，多音字质量好）。
 *
 * 【不做变调】misaki legacy 管线没有声调变调（三声连读、一/不）—— 训练
 * 文本就是没变调的，模型自己学会了变调，我们别画蛇添足。个别词（不是/
 * 一起）pinyin-pro 词典自带变调读音，与 pypinyin 词典行为一致，保留。
 *
 * 【数字】misaki 先用 cn2an 把数字转成汉字（2026年 → 二〇二六年、30 →
 * 三十），而 pinyin-pro 会把数字直接丢掉 —— 之前「2026年」读出来只剩
 * 「年」。这里实现 cn2an 的常用子集：整数（含万/亿分组）、小数、百分号、
 * 四位年份按字读（二〇二六）。
 *
 * 【词边界】misaki 用 jieba 分词、词内音节不空格（「你好」= ni↓xau↓）。
 * JS 侧没有现成分词器，暂按字空格 —— 音素全对，节奏略碎；后续引入
 * segmentit 后按词拼接即可对齐。
 *
 * 【混合文本】中文片段转成 IPA，其余字符（英文/标点）原样保留交给模型。
 * Kokoro 的中文音色本来也只该喂中文；英文内容请切回英文音色。
 */

interface ZhPinyinResult {
  /** 带声调数字的拼音，如 'ni3' / 'me0'（0 = 轻声） */
  pinyin: string;
  /** 声调 1-5（phonemize 把轻声归一成 5） */
  tone: number;
}

interface ZhG2PModel {
  textToPinyinResults(text: string): ZhPinyinResult[];
}

// 用包名子路径（package.json 的 exports 里有 "./zh-g2p"）：Metro / Node /
// Jest 都能解析。不能写 `phonemize/dist/zh-g2p.cjs` —— exports 会把这种
// 深路径判为非法导入。CJS 入口 RN 直接支持。
const G2PModel = require('phonemize/zh-g2p') as {
  new (): ZhG2PModel;
};

const model = new G2PModel();

/** 这段文本里有没有汉字（没有就没必要走中文 G2P） */
export const containsHan = (text: string): boolean =>
  /[\u4e00-\u9fff]/.test(text);

/**
 * Chao 调值字母 → 声调箭头（对齐 misaki ZHG2P.retone）。
 *
 * ⚠️ 替换顺序：组合长的优先，˥ 是其他组合的子串必须放最后；
 * 轻声的 ˧ 不在词表 → 显式去掉（丢弃不如不给，省一个空 token）。
 */
const retone = (p: string): string =>
  p
    .replace(/˧˩˧/g, '↓') // 三声
    .replace(/˧˥/g, '↗') // 二声
    .replace(/˥˩/g, '↘') // 四声
    .replace(/˥˥/g, '→') // 一声（防御：双 ˥ 写法）
    .replace(/˥/g, '→') // 一声
    .replace(/˧/g, ''); // 轻声：词表无此字符，直接去掉

/** 声母 → IPA（transcription.py INITIAL_MAPPING 的第一候选）。 */
const INITIAL_TO_IPA: Record<string, string> = {
  b: 'p',
  p: 'pʰ',
  m: 'm',
  f: 'f',
  d: 't',
  t: 'tʰ',
  n: 'n',
  l: 'l',
  g: 'k',
  k: 'kʰ',
  h: 'x',
  j: 'ʨ',
  q: 'ʨʰ',
  x: 'ɕ',
  zh: 'ꭧ',
  ch: 'ꭧʰ',
  sh: 'ʂ',
  r: 'ɻ',
  z: 'ʦ',
  c: 'ʦʰ',
  s: 's',
};

/**
 * 韵母 → IPA（FINAL_MAPPING 第一候选）。'0' 是声调占位符：
 * transcription.py 的每个韵母元组里都带 '0'，声调字母替换在**韵腹之后**
 * —— 有鼻音尾的插在中间（天 tʰjɛ→n、饭 fa↘n），没有鼻音尾的就在末尾
 * （好 xau↓、的 tɤ↓）。抄表时一个 0 都不能丢。
 */
const FINAL_TO_IPA: Record<string, string> = {
  a: 'a0',
  ai: 'ai0',
  an: 'a0n',
  ang: 'a0ŋ',
  ao: 'au0',
  e: 'ɤ0',
  ei: 'ei0',
  en: 'ə0n',
  eng: 'ə0ŋ',
  er: 'ɚ0',
  i: 'i0',
  ia: 'ja0',
  ian: 'jɛ0n',
  iang: 'ja0ŋ',
  iao: 'jau0',
  ie: 'je0',
  in: 'i0n',
  ing: 'i0ŋ',
  iou: 'jou0',
  iong: 'jʊ0ŋ',
  o: 'wo0',
  ong: 'ʊ0ŋ',
  ou: 'ou0',
  u: 'u0',
  ua: 'wa0',
  uai: 'wai0',
  uan: 'wa0n',
  uang: 'wa0ŋ',
  uei: 'wei0',
  uen: 'wə0n',
  ueng: 'wə0ŋ',
  uo: 'wo0',
  ü: 'y0',
  üan: 'ɥɛ0n',
  üe: 'ɥe0',
  ün: 'y0n',
  ê: 'ɛ0',
  // 成节辅音（嗯 / 哼 / 呣），transcription.py SYLLABIC_CONSONANT_MAPPINGS
  m: 'm0',
  n: 'n0',
  ng: 'ŋ0',
  hm: 'hm0',
  hng: 'hŋ0',
};

/** 调值字母（transcription.py TONE_MAPPING）；轻声无标记。 */
const TONE_TO_CHAO: Record<number, string> = {
  1: '˥',
  2: '˧˥',
  3: '˧˩˧',
  4: '˥˩',
  5: '',
  0: '',
};

/** 知/蚩/诗/日 后的 i（retone 会把 ɻ̩ 归一成 ɨ）。 */
const RETROFLEX_INITIALS = new Set(['zh', 'ch', 'sh', 'r']);
/** 资/雌/思 后的 i（ɹ̩ → ɨ）。 */
const DENTAL_INITIALS = new Set(['z', 'c', 's']);

/**
 * 拆声母/韵母，对齐 pypinyin 的 to_initials/to_finals 展开规则：
 * y/w 不是声母 —— yi→i、ya→ia、yu→ü、wu→u、wa→ua、weng→ueng…；
 * yo 例外（pypinyin 给 o，不是 io）。
 */
const decomposePinyin = (s: string): {initial: string; final: string} => {
  // 成节辅音（嗯 ng / 呣 m / 哼 hm / hng）：pinyin-pro 会给出这种"音节"，
  // 不能按常规拆成 声母+韵母（ng → n+g 就错了）
  if (s === 'ng' || s === 'm' || s === 'hm' || s === 'hng' || s === 'n') {
    return {initial: '', final: s};
  }
  if (s === 'yo') {
    return {initial: '', final: 'o'};
  }
  if (s.startsWith('yu')) {
    return {initial: '', final: 'ü' + s.slice(2)};
  }
  if (s.startsWith('yi')) {
    return {initial: '', final: 'i' + s.slice(2)};
  }
  if (s.startsWith('y')) {
    return {initial: '', final: 'i' + s.slice(1)};
  }
  if (s.startsWith('wu')) {
    return {initial: '', final: 'u' + s.slice(2)};
  }
  if (s.startsWith('w')) {
    return {initial: '', final: 'u' + s.slice(1)};
  }
  for (const ini of ['zh', 'ch', 'sh']) {
    if (s.startsWith(ini) && s.length > 2) {
      return {initial: ini, final: s.slice(2)};
    }
  }
  const first = s[0];
  if (s.length > 1 && 'bpmfdtnlgkhjqxrzcs'.includes(first)) {
    return {initial: first, final: s.slice(1)};
  }
  return {initial: '', final: s};
};

/** 单个音节 → IPA（含声调箭头）。表外拼音返回 ''（丢弃好过造错音）。 */
const syllableToIPA = (pinyin: string, tone: number): string => {
  const syllable = pinyin
    .replace(/[0-5]$/, '')
    .replace(/v/g, 'ü')
    .toLowerCase();
  const {initial, final: rawFinal} = decomposePinyin(syllable);
  let final = rawFinal;
  // j/q/x 后的 u 实为 ü（菊 jú → ʨy）
  if (
    (initial === 'j' || initial === 'q' || initial === 'x') &&
    final.startsWith('u')
  ) {
    final = 'ü' + final.slice(1);
  }
  // pypinyin 展开：un→uen、iu→iou、ui→uei（j/q/x 后已走 ü 分支）
  if (final === 'un') {
    final = 'uen';
  } else if (final === 'iu') {
    final = 'iou';
  } else if (final === 'ui') {
    final = 'uei';
  }
  // 知/资/思 后的 -i 是否尖元音：retone 后统一是 ɨ（表键是 i，特判覆盖）
  const finalIpa =
    final === 'i' &&
    (RETROFLEX_INITIALS.has(initial) || DENTAL_INITIALS.has(initial))
      ? 'ɨ0'
      : FINAL_TO_IPA[final];
  if (finalIpa === undefined) {
    return '';
  }
  const initialIpa = initial ? (INITIAL_TO_IPA[initial] ?? '') : '';
  const toneStr = TONE_TO_CHAO[tone] ?? '';
  return retone(initialIpa + finalIpa.replace(/0/g, toneStr));
};

// ---------------------------------------------------------------------------
// 数字 → 汉字（对齐 cn2an 'an2cn' 的常用行为）
// ---------------------------------------------------------------------------

/** 按字读（年份 2026 → 二零二六年、小数位）。用「零」而非「〇」：
 * 〇 (U+3007) 不在 \u4e00-\u9fff 汉字区段里，会被分段正则和 phonemize
 * 的 isChinese 双双当成非汉字丢掉；两字同音（líng），听感无差。 */
const DIGITWISE = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
/** 按位读（数量 30 → 三十）：0 读 零 */
const DIGIT_HAN = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
const SMALL_UNITS = ['', '十', '百', '千'];
const BIG_UNITS = ['', '万', '亿'];

/** 0-9999 → 汉字（不含大单位）。110 → 一百一十；10 → 十。 */
const group4ToHan = (n: number): string => {
  if (n === 0) {
    return '';
  }
  const ds = String(n).split('').map(Number);
  let out = '';
  ds.forEach((d, i) => {
    const unit = SMALL_UNITS[ds.length - 1 - i];
    if (d === 0) {
      if (out !== '' && !out.endsWith('零')) {
        out += '零';
      }
    } else if (d === 1 && unit === '十' && out === '') {
      out += '十';
    } else {
      out += DIGIT_HAN[d] + unit;
    }
  });
  return out.replace(/零+$/, '');
};

/** 纯整数（无符号）→ 汉字。1000001 → 一百万零一；100000000 → 一亿。 */
const intToHan = (numStr: string): string => {
  const groups: number[] = [];
  for (let end = numStr.length; end > 0; end -= 4) {
    groups.unshift(Number(numStr.slice(Math.max(0, end - 4), end)));
  }
  let out = '';
  groups.forEach((g, gi) => {
    if (g === 0) {
      return; // 整组为零：跳过（一亿 vs 一亿零一里的零由下一组补）
    }
    const big = BIG_UNITS[groups.length - 1 - gi] ?? '';
    const part = group4ToHan(g);
    if (out !== '' && g < 1000 && !out.endsWith('零')) {
      out += '零';
    }
    out += part + big;
  });
  return out;
};

/**
 * 数字串 → 汉字。规则（cn2an 子集）：
 * 百分号 → 百分之N；小数 → N点按字读；紧跟着「年」的四位/两位数 →
 * 按字读（2026年 → 二〇二六年）；其余按位读（30 → 三十）。
 */
const convertNumberToken = (
  intPart: string,
  decPart: string | undefined,
  pct: string | undefined,
  nextChar: string,
): string => {
  const digits = intPart.replace(/,/g, '');
  let head: string;
  if (decPart) {
    // 小数：整数部分按位，小数位按字（3.5 → 三点五）
    head =
      intToHan(digits) +
      '点' +
      decPart
        .slice(1)
        .split('')
        .map(d => DIGITWISE[Number(d)])
        .join('');
  } else if (
    nextChar === '年' &&
    (digits.length === 4 || digits.length === 2)
  ) {
    // 年份按字读：2026年 → 二〇二六年；98年 → 九八年
    head = digits
      .split('')
      .map(d => DIGITWISE[Number(d)])
      .join('');
  } else {
    head = intToHan(digits);
  }
  return pct ? '百分之' + head : head;
};

const NUMBER_RE = /(\d{1,3}(?:,\d{3})+|\d+)(\.\d+)?(%?)/g;

const convertNumbers = (text: string): string =>
  text.replace(
    NUMBER_RE,
    (match, intPart, decPart, pct, offset, whole: string) =>
      convertNumberToken(
        intPart,
        decPart,
        pct,
        whole[offset + match.length] ?? '',
      ),
  );

// ---------------------------------------------------------------------------
// 中文标点 → 英文标点（对齐 misaki ZHG2P.map_punctuation）。
// Kokoro 词表只有英文标点，中文标点原样喂进去会被静默丢弃 → 全文无停顿。
// ---------------------------------------------------------------------------
const PUNCT_MAP: [RegExp, string][] = [
  [/、/g, ', '],
  [/，/g, ', '],
  [/。/g, '. '],
  [/．/g, '. '],
  [/！/g, '! '],
  [/？/g, '? '],
  [/：/g, ': '],
  [/；/g, '; '],
  [/「/g, ' “'],
  [/」/g, '” '],
  [/【/g, ' “'],
  [/】/g, '” '],
  [/（/g, ' ('],
  [/）/g, ') '],
  [/《/g, ' “'],
  [/》/g, '” '],
];

const mapPunctuation = (text: string): string => {
  let out = text;
  for (const [re, to] of PUNCT_MAP) {
    out = out.replace(re, to);
  }
  return out;
};

/** 纯汉字段 → IPA（逐音节空格分隔）。 */
const hanziSegmentToIPA = (seg: string): string =>
  model
    .textToPinyinResults(seg)
    .map(r => syllableToIPA(r.pinyin, r.tone))
    .join(' ');

/** 汉字 → IPA（带声调箭头）；非汉字字符原样返回 */
export const chineseToIPA = (text: string): string => {
  if (!text || !text.trim()) {
    return text;
  }
  try {
    const normalized = convertNumbers(mapPunctuation(text));
    // ⚠️ 必须按「汉字段 / 非汉字段」切分后逐段转：
    // phonemize 内部用 pinyin-pro 的 `nonZh:'removed'`（非汉字被移除），
    // 再按**全文索引**去拼音数组里取 —— 一旦文本里有标点/空格/英文，
    // 数组比全文短，索引从第一个非汉字起整体错位（实测「你好，世界」
    // 的「世」取到「界」的拼音）。整段纯汉字送进去时数组长度==文本长度，
    // 索引对齐，绕开该 bug；非汉字段原样拼回。数字已先转成汉字，否则
    // 会被 pinyin-pro 直接丢掉。
    return normalized
      .split(/([\u4e00-\u9fff]+)/)
      .map(seg =>
        /^[\u4e00-\u9fff]+$/.test(seg) ? hanziSegmentToIPA(seg) : seg,
      )
      .join('');
  } catch (err) {
    console.warn('[chineseG2P] 音素化失败，退回原文:', err);
    return text;
  }
};
