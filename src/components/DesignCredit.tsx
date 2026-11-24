import React from 'react';
import {Linking, StyleProp, TextStyle} from 'react-native';
import {Text} from 'react-native-paper';

import {useTheme} from '../hooks';
import {
  BAVOICE_URL,
  DESIGN_CREDIT_LINK,
  DESIGN_CREDIT_PREFIX,
  DESIGN_CREDIT_SUFFIX,
} from '../content/credits';

interface Props {
  /** 外层小字样式：由各页面传入，链接文字在此基础上放大、变蓝、加下划线 */
  style?: StyleProp<TextStyle>;
}

/**
 * 「整体页面设计灵感来自 BAVoice，也在此向它的设计者致以谢意。」
 *
 * 设置页「致谢」卡、设置页「版本与开源」二级页、「关于应用」页共用这一句。
 * BAVoice 是常见的文字链接样式（放大 + 主题蓝 + 下划线），点一下用系统
 * 浏览器打开官网；打不开时静默失败，与 AboutScreen 的 openUrl 保持一致，
 * 避免弹错误框或红屏。
 */
export const DesignCredit: React.FC<Props> = ({style}) => {
  const theme = useTheme();
  const openBAVoice = () => {
    Linking.openURL(BAVOICE_URL).catch(() => {});
  };

  return (
    <Text style={style}>
      {DESIGN_CREDIT_PREFIX}
      <Text
        onPress={openBAVoice}
        accessibilityRole="link"
        accessibilityLabel="打开 BAVoice 官网"
        style={{
          // 比外层小字大一号、加粗，配合蓝色和下划线表明「可点」
          fontSize: 15,
          fontWeight: '700',
          color: theme.colors.secondary,
          textDecorationLine: 'underline',
          textDecorationColor: theme.colors.secondary,
        }}>
        {DESIGN_CREDIT_LINK}
      </Text>
      {DESIGN_CREDIT_SUFFIX}
    </Text>
  );
};
