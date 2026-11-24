import {StyleSheet} from 'react-native';
import {Theme} from '../../utils/types';
import {cardBg, cardRadius} from '../../theme/cards';

/**
 * 「问题反馈」页样式：卡片底色 / 圆角 / 边距与设置页、通知页同源
 * （cardBg / cardRadius），跟随「界面风格」与深浅主题。
 */
export const createStyles = (theme: Theme, themeStyle: string) => {
  const isStandard = themeStyle === 'standard';
  const radius = cardRadius();
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    scrollView: {
      flex: 1,
    },
    content: {
      paddingBottom: 24,
    },
    card: {
      marginHorizontal: isStandard ? 12 : 16,
      marginVertical: 8,
      // 玻璃模式下 SurfaceCard 会剥掉底色，其余风格与全应用卡片同色
      backgroundColor: cardBg(theme),
      borderRadius: radius,
    },
    cardInner: {
      padding: 16,
    },
    cardTitle: {
      color: theme.colors.onSurface,
      fontWeight: '700',
      marginBottom: 8,
    },
    description: {
      color: theme.colors.onSurfaceVariant,
      marginBottom: 6,
      lineHeight: 20,
    },
    excludedText: {
      color: theme.colors.onSurfaceVariant,
      lineHeight: 20,
    },
    previewBox: {
      maxHeight: 260,
      marginTop: 8,
      padding: 12,
      borderRadius: Math.max(radius - 10, 8),
      backgroundColor: theme.colors.surfaceVariant,
    },
    previewText: {
      fontFamily: 'monospace',
      fontSize: 11,
      lineHeight: 16,
      color: theme.colors.onSurface,
    },
    actionRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      marginTop: 12,
      gap: 8,
    },
    action: {
      borderRadius: Math.max(radius - 8, 8),
    },
  });
};
