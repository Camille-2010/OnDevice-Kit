import React from 'react';
import {StyleSheet, Text, TextStyle, StyleProp} from 'react-native';

/**
 * 说明正文的轻量富文本。
 *
 * 约定：界面按钮名用「」包住（渲染成主色加粗），<b>…</b> 是加粗强调。
 * 不引第三方 markdown 解析器，避免为一段说明拉进一堆依赖。
 * 返回 <Text> 内嵌 <Text>，RN 支持，长按选择也照常工作。
 */
const parse = (
  text: string,
  tone: string,
  keyRef: {i: number},
): React.ReactNode[] => {
  const parts: React.ReactNode[] = [];
  // 每次用局部正则：递归解析 <b> 内容时不会打乱外层 lastIndex
  const re = /「([^」]+)」|<b>([^<]*)<\/b>/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      parts.push(text.slice(last, m.index));
    }
    if (m[1] !== undefined) {
      parts.push(
        <Text key={keyRef.i++} style={[inline.btn, {color: tone}]}>
          {m[0]}
        </Text>,
      );
    } else {
      // <b> 里也可能有「按钮名」，递归解析，保持与预览页一致
      parts.push(
        <Text key={keyRef.i++} style={inline.bold}>
          {parse(m[2], tone, keyRef)}
        </Text>,
      );
    }
    last = re.lastIndex;
  }
  if (last < text.length) {
    parts.push(text.slice(last));
  }
  return parts;
};

export const GuideText: React.FC<{
  children: string;
  tone?: string;
  style?: StyleProp<TextStyle>;
}> = ({children, tone = '#7297CB', style}) => (
  <Text style={style}>{parse(children, tone, {i: 0})}</Text>
);

const inline = StyleSheet.create({
  btn: {fontWeight: '700'},
  bold: {fontWeight: '700'},
});
