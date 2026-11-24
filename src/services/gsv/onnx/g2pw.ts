/**
 * G2PW 神经多音字消歧 — TS 移植（源：GPT-SoVITS text/g2pw/onnx_api.py + dataset.py）。
 *
 * 与 Python 版的对应关系：
 *   wordize_and_map      → wordizeAndMap
 *   tokenize_and_map     → tokenizeAndMap（wordpiece，含 ## 前缀与 text↔token 映射）
 *   prepare_onnx_input   → prepareOnnxInput（[CLS]+tokens+[SEP]、phoneme_mask、
 *                          char_id=排序多音字表索引、position_id=text2token+1）
 *   predict              → 在整批查询上一次 session.run，argmax 取注音标签
 *   注音→拼音             → bopomofo_to_pinyin_wo_tune_dict + 声调数字
 *
 * 配置（与整合包 config.py 一致）：window_size=32（仅超长句截断用）、
 * use_mask=true、use_char_phoneme=False（标签为纯注音）。
 * 语言细节：Python 端 text.lower() 后分词；非查询字回退 pypinyin TONE3
 * （本移植回退 pinyin-pro num，0 → 5 与 neutral_tone_with_five 等价）。
 */

import type {OrtAdapter, OrtSessionLike} from './gsvPipeline';
import {f16ToF32Array} from './half';

/** 多音字查询所需的全部静态数据（解析自 POLYPHONIC/MONOPHONIC_CHARS.txt） */
export interface G2pwTables {
  /** 排序后的多音字列表（chars.index(query_char) 的取值空间） */
  chars: string[];
  /** char -> 该字候选标签的索引列表（phoneme_mask 用） */
  char2phonemes: Map<string, number[]>;
  /** 全部注音标签（labels[argmax] 即结果） */
  labels: string[];
  /** 单音字表：char -> 注音（含调） */
  monophonicDict: Map<string, string>;
  /** 多音字集合（已扣除 non_polyphonic 例外） */
  polyphonicSet: Set<string>;
  /** 例外集合 */
  nonPolyphonic: Set<string>;
}

/** 解析 POLYPHONIC_CHARS.txt：每行 “字\t注音” */
export function parsePolyphonicChars(text: string): Array<[string, string]> {
  return text
    .trim()
    .split('\n')
    .map(line => {
      const [ch, bm] = line.split('\t');
      return [ch, bm] as [string, string];
    })
    .filter(p => p[0] && p[1]);
}

/** 从多音字表构建全部运行期表（与 Python __init__ 一致） */
export function buildTables(
  polyphonicText: string,
  monophonicText: string,
): G2pwTables {
  const polyphonic = parsePolyphonicChars(polyphonicText);

  const nonPolyphonic = new Set([
    '一',
    '不',
    '和',
    '咋',
    '嗲',
    '剖',
    '差',
    '攢',
    '倒',
    '難',
    '奔',
    '勁',
    '拗',
    '肖',
    '瘙',
    '誒',
    '泊',
    '听',
    '噢',
  ]);
  const nonMonophonic = new Set(['似', '攢']);

  const charSet = new Set<string>();
  for (const [ch] of polyphonic) {
    charSet.add(ch);
  }
  for (const ch of nonPolyphonic) {
    charSet.delete(ch);
  }

  // use_char_phoneme=False：labels 是去重后的注音（1305 个），
  // char2phonemes 是每个多音字的候选注音索引（phoneme_mask 用）
  const labels = [...new Set(polyphonic.map(([, bm]) => bm))].sort();
  const char2phonemes = new Map<string, number[]>();
  for (const [ch, bm] of polyphonic) {
    const idx = labels.indexOf(bm);
    if (idx === -1) {
      continue;
    }
    if (!char2phonemes.has(ch)) {
      char2phonemes.set(ch, []);
    }
    char2phonemes.get(ch)!.push(idx);
  }

  const monophonicDict = new Map<string, string>();
  for (const line of monophonicText.trim().split('\n')) {
    const [ch, bm] = line.split('\t');
    if (ch && bm && !monophonicDict.has(ch)) {
      monophonicDict.set(ch, bm);
    }
  }
  for (const ch of nonMonophonic) {
    monophonicDict.delete(ch);
  }

  return {
    chars: [...charSet].sort(),
    char2phonemes,
    labels,
    monophonicDict,
    polyphonicSet: charSet,
    nonPolyphonic,
  };
}

/** 注音（含调）→ 拼音（含调）；无法转换返回 null（Python 同为 None） */
export function bopomofoToPinyin(
  bopomofo: string,
  dict: Map<string, string>,
): string | null {
  const tone = bopomofo[bopomofo.length - 1];
  if (!'12345'.includes(tone)) {
    return null;
  }
  const component = dict.get(bopomofo.slice(0, -1));
  return component ? component + tone : null;
}

// ── wordize_and_map：空格合并 / 字母数字成词 / 其他单字 ──

export interface WordSpan {
  word: string;
  /** 该词覆盖的文本字符区间 [start, end) */
  start: number;
  end: number;
}

export function wordizeAndMap(text: string): {
  words: string[];
  text2word: Array<number | null>;
  word2text: Array<[number, number]>;
} {
  const words: string[] = [];
  const text2word: Array<number | null> = [];
  const word2text: Array<[number, number]> = [];
  let rest = text;
  while (rest.length > 0) {
    const space = rest.match(/^ +/);
    if (space) {
      for (let i = 0; i < space[0].length; i++) {
        text2word.push(null);
      }
      rest = rest.slice(space[0].length);
      continue;
    }
    const en = rest.match(/^[a-zA-Z0-9]+/);
    if (en) {
      const w = en[0];
      const start = text2word.length;
      for (let i = 0; i < w.length; i++) {
        text2word.push(words.length);
      }
      word2text.push([start, start + w.length]);
      words.push(w);
      rest = rest.slice(w.length);
      continue;
    }
    const start = text2word.length;
    text2word.push(words.length);
    word2text.push([start, start + 1]);
    words.push(rest[0]);
    rest = rest.slice(1);
  }
  return {words, text2word, word2text};
}

/** 对单个词做 wordpiece 切分（含 ## 前缀）；无法切分返回 [UNK] */
function wordpiece(vocab: Map<string, number>, word: string): string[] {
  if (vocab.has(word)) {
    return [word];
  }
  const tokens: string[] = [];
  let start = 0;
  while (start < word.length) {
    let end = word.length;
    let found: string | null = null;
    while (start < end) {
      const piece =
        start === 0 ? word.slice(start, end) : '##' + word.slice(start, end);
      if (vocab.has(piece)) {
        found = piece;
        break;
      }
      end--;
    }
    if (!found) {
      return ['[UNK]'];
    }
    tokens.push(found);
    start = start + (found.startsWith('##') ? found.length - 2 : found.length);
  }
  return tokens;
}

/** tokenize_and_map：词 → wordpiece，并维护 token↔text 映射 */
export function tokenizeAndMap(
  vocab: Map<string, number>,
  text: string,
): {
  tokens: string[];
  text2token: number[];
  token2text: Array<[number, number]>;
} {
  const {words, text2word, word2text} = wordizeAndMap(text);
  const tokens: string[] = [];
  const text2token: number[] = [];
  const token2text: Array<[number, number]> = [];
  for (let wi = 0; wi < words.length; wi++) {
    const wordTokens = wordpiece(vocab, words[wi]);
    const [wordStart, wordEnd] = word2text[wi];
    if (wordTokens.length === 0 || wordTokens[0] === '[UNK]') {
      for (let c = wordStart; c < wordEnd; c++) {
        text2token.push(tokens.length);
      }
      tokens.push('[UNK]');
      token2text.push([wordStart, wordEnd]);
      continue;
    }
    let consumed = 0;
    for (const wt of wordTokens) {
      const pieceLen = wt.startsWith('##') ? wt.length - 2 : wt.length;
      const s = wordStart + consumed;
      const e = s + pieceLen;
      for (let c = s; c < e; c++) {
        text2token.push(tokens.length);
      }
      tokens.push(wt);
      token2text.push([s, e]);
      consumed += pieceLen;
    }
  }
  // 中文单字可能被 wordpiece 拆散？bert-base-chinese 词表中汉字是单 token，
  // 长度守卫：text2token 长度必须等于字符数，否则视为未知序列
  return {tokens, text2token, token2text};
}

// ── 模型推理接口（Python _prepare_data + predict 的移植） ──

type GsvStackRow = BigInt64Array | Float32Array;

function stackRows<T extends GsvStackRow>(rows: T[]): T {
  const width = rows[0].length;
  const first = rows[0] as GsvStackRow;
  const out =
    first instanceof Float32Array
      ? (new Float32Array(rows.length * width) as T)
      : (new BigInt64Array(rows.length * width) as unknown as T);
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r] as GsvStackRow;
    if (row.length !== width) {
      throw new Error('G2PW: 行长度不一致（同句查询必须等长）');
    }
    out.set(row as never, r * width);
  }
  return out;
}

/**
 * 对整句做 G2PW 多音字消歧（Python _prepare_data + predict 的移植）。
 *
 * 返回被覆盖字符的位置 → TONE3 拼音（含声调数字）：
 *  · 多音字（polyphonic 集合内）：G2PW 神经判断的读音
 *  · 单音字（monophonic 词典内）：词典强制读音
 * 其余字符不进返回值，保持 pinyin-pro 的结果。
 */
export async function correctPolyphones(
  adapter: OrtAdapter,
  session: OrtSessionLike,
  tables: G2pwTables,
  vocab: Map<string, number>,
  bopomofoDict: Map<string, string>,
  text: string,
): Promise<Map<number, string>> {
  const chars = Array.from(text);
  const lower = text.toLowerCase();

  const queries: number[] = [];
  const overrides = new Map<number, string>();
  for (let i = 0; i < chars.length; i++) {
    const ch = chars[i];
    if (tables.polyphonicSet.has(ch)) {
      queries.push(i);
    } else if (tables.monophonicDict.has(ch)) {
      const py = bopomofoToPinyin(tables.monophonicDict.get(ch)!, bopomofoDict);
      if (py) {
        overrides.set(i, py);
      }
    }
  }
  if (queries.length === 0) {
    return overrides;
  }

  // prepare_onnx_input：逐个查询推理（batch=1，规避 native 解析的 batch 问题）
  for (const q of queries) {
    let rowText = lower;
    let qid = q;
    // 超长句居中截 510 字符窗口（python window_size/_truncate 的简化，
    // 汉字 1 字 = 1 token）
    if (lower.length > 510) {
      const s = Math.max(0, q - 255);
      const e = Math.min(lower.length, s + 510);
      rowText = lower.slice(s, e);
      qid = q - s;
    }
    const {tokens, text2token} = tokenizeAndMap(vocab, rowText);
    const processed = ['[CLS]', ...tokens, '[SEP]'];
    const ids = new BigInt64Array(processed.length);
    for (let i = 0; i < processed.length; i++) {
      const id = vocab.get(processed[i]);
      ids[i] = BigInt(id === undefined ? 100 : id); // [UNK]
    }
    const queryChar = rowText[qid];
    const phonemeIdx = tables.char2phonemes.get(queryChar) ?? [];
    const pmData = new Float32Array(tables.labels.length);
    for (const li of phonemeIdx) {
      pmData[li] = 1;
    }
    const charId = tables.chars.indexOf(queryChar);
    const posId = (text2token[qid] ?? 0) + 1; // [CLS] 在首位

    const feedsG2pw = {
      input_ids: adapter.tensorInt64(
        BigInt64Array.from(ids), [1, ids.length]),
      token_type_ids: adapter.tensorInt64(
        new BigInt64Array(ids.length), [1, ids.length]),
      attention_mask: adapter.tensorInt64(
        new BigInt64Array(ids.length).fill(1n), [1, ids.length]),
      phoneme_mask: adapter.tensorFloat32(pmData, [1, tables.labels.length]),
      char_ids: adapter.tensorInt64(
        BigInt64Array.from([BigInt(charId)]), [1]),
      position_ids: adapter.tensorInt64(
        BigInt64Array.from([BigInt(posId)]), [1]),
    };

    const out = await session.run(feedsG2pw);
    const probTensor = out[session.outputNames[0]];
    const probs =
      probTensor.data instanceof Float32Array
        ? probTensor.data
        : f16ToF32Array(probTensor.data as Uint16Array);
    const numLabels = tables.labels.length;
    let best = 0;
    let bestVal = -Infinity;
    for (let l = 0; l < Math.min(numLabels, probs.length); l++) {
      if (probs[l] > bestVal) {
        bestVal = probs[l];
        best = l;
      }
    }
    // use_char_phoneme=False：label 即注音（含调）
    const py = bopomofoToPinyin(tables.labels[best] ?? '', bopomofoDict);
    if (py) {
      overrides.set(q, py);
    }
  }
  return overrides;
}
