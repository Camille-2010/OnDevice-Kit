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

    // 正文卡：液态玻璃卡（底色/模糊交给 SurfaceCard）
    card: {
      paddingVertical: 16,
      paddingHorizontal: 16,
    },
    headRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    iconTile: {
      width: 40,
      height: 40,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },
    iconTileBlue: {backgroundColor: '#DCE9FB'},
    time: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
    title: {
      marginTop: 14,
      fontSize: 18,
      fontWeight: '700',
      lineHeight: 25,
      color: theme.colors.onSurface,
    },
    body: {
      marginTop: 10,
      fontSize: 14,
      lineHeight: 22,
      color: theme.colors.onSurface,
    },

    // 附加数据（推送 extras）
    extrasWrap: {
      marginTop: 14,
    },
    extrasLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: theme.colors.onSurfaceVariant,
    },
    extras: {
      marginTop: 4,
      fontFamily: 'monospace',
      fontSize: 12,
      lineHeight: 17,
      color: theme.colors.onSurfaceVariant,
    },

    // 条目不存在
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
