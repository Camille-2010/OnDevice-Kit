import {StyleSheet} from 'react-native';

import {Theme} from '../../utils/types';

export const createStyles = (theme: Theme) =>
  StyleSheet.create({
    root: {flex: 1, backgroundColor: 'transparent'},
    scroll: {flex: 1, backgroundColor: 'transparent'},
    content: {
      paddingHorizontal: 16,
      paddingTop: 6,
      paddingBottom: 40,
    },

    // 单条通知：液态玻璃卡（底色/模糊交给 SurfaceCard，这里只管间距）
    item: {
      marginBottom: 10,
    },
    /** 卡片外层：给未读红点当绝对定位参照，避免被 SurfaceCard 圆角裁剪 */
    itemWrap: {},
    /**
     * 未读小红点：9×9 + 1.5 白描边。
     * 在 46 高的顶栏按钮和通知卡片左上角都看得清，又不会大得抢视觉。
     */
    unreadDot: {
      position: 'absolute',
      top: 7,
      left: 7,
      width: 9,
      height: 9,
      borderRadius: 4.5,
      backgroundColor: '#FF3B30',
      borderWidth: 1.5,
      borderColor: '#FFFFFF',
      zIndex: 2,
    },
    itemInner: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 14,
    },
    iconTile: {
      width: 48,
      height: 48,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconTileBlue: {backgroundColor: '#DCE9FB'},
    iconTileGreen: {backgroundColor: '#DDF3E4'},
    itemText: {
      flex: 1,
      marginLeft: 12,
    },
    itemTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    itemBody: {
      fontSize: 13,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
      marginTop: 3,
    },
    itemDate: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
      marginTop: 6,
    },

    // 空态：居中的液态玻璃小胶囊
    emptyWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    emptyPill: {
      alignSelf: 'center',
    },
    emptyText: {
      fontSize: 13,
      color: theme.colors.onSurfaceVariant,
    },
  });
