import {StyleSheet} from 'react-native';
import {Theme} from '../../utils/types';
import {cardBg, cardRadius} from '../../theme/cards';

/** 个人信息收集清单页：与设置页 / 问题反馈页同源的卡片与行样式 */
export const createStyles = (theme: Theme, themeStyle: string) => {
  const isStandard = themeStyle === 'standard';
  const radius = cardRadius();
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    scroll: {
      flex: 1,
    },
    content: {
      paddingBottom: 28,
    },
    card: {
      marginHorizontal: isStandard ? 12 : 16,
      marginTop: 8,
      backgroundColor: cardBg(theme),
      borderRadius: radius,
      overflow: 'hidden',
    },
    intro: {
      padding: 16,
      lineHeight: 21,
      color: theme.colors.onSurfaceVariant,
    },
    groupLabel: {
      marginTop: 18,
      marginHorizontal: isStandard ? 12 : 16,
    },
    row: {
      paddingHorizontal: 16,
      paddingVertical: 12,
    },
    rowBody: {
      flex: 1,
    },
    rowTitleLine: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    rowTitle: {
      flex: 1,
      color: theme.colors.onSurface,
      fontSize: 15,
      fontWeight: '600',
    },
    rowSummary: {
      marginTop: 4,
      color: theme.colors.onSurfaceVariant,
      fontSize: 12,
      lineHeight: 18,
    },
    details: {
      marginTop: 10,
      paddingTop: 10,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: theme.colors.outlineVariant,
      gap: 6,
    },
    detailLine: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 12,
      lineHeight: 19,
    },
    separator: {
      height: StyleSheet.hairlineWidth,
      marginLeft: 16,
      backgroundColor: theme.colors.outlineVariant,
    },
    footerCard: {
      padding: 16,
    },
    footer: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 12,
      lineHeight: 19,
    },
    linkRow: {
      alignSelf: 'flex-start',
      marginTop: 10,
      paddingVertical: 4,
    },
    linkText: {
      color: theme.colors.primary,
      fontSize: 13,
      fontWeight: '600',
    },
  });
};
