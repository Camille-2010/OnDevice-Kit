import {StyleSheet} from 'react-native';

import {Theme} from '../../utils/types';
import {cardRadius} from '../../theme/cards';

export const createStyles = (theme: Theme) =>
  StyleSheet.create({
    root: {flex: 1, backgroundColor: 'transparent'},
    scroll: {flex: 1, backgroundColor: 'transparent'},
    content: {
      paddingHorizontal: 16,
      paddingBottom: 40,
      gap: 14,
    },

    // 头像区
    avatarBlock: {
      alignItems: 'center',
      paddingTop: 18,
      paddingBottom: 6,
    },
    avatarHit: {alignItems: 'center'},
    avatar: {
      width: 96,
      height: 96,
      borderRadius: 48,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
      backgroundColor: '#E8C547',
    },
    avatarImg: {width: 96, height: 96},
    avatarEditPill: {
      marginTop: 10,
      alignSelf: 'center',
      gap: 6,
    },
    avatarEditText: {
      fontSize: 13,
      color: theme.colors.primary,
      fontWeight: '600',
    },
    resetLink: {
      marginTop: 8,
      paddingVertical: 4,
      paddingHorizontal: 8,
    },
    resetLinkText: {
      fontSize: 13,
      color: theme.colors.primary,
    },

    // 分组
    sectionLabel: {
      alignSelf: 'flex-start',
      marginLeft: 2,
      marginTop: 2,
    },
    group: {borderRadius: cardRadius(), paddingHorizontal: 4},
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 12,
      paddingVertical: 14,
      gap: 10,
    },
    rowLabel: {
      width: 84,
      fontSize: 14,
      color: theme.colors.onSurfaceVariant,
    },
    rowValue: {
      flex: 1,
      fontSize: 15,
      color: theme.colors.onSurface,
    },
    rowValuePlaceholder: {
      flex: 1,
      fontSize: 15,
      color: theme.colors.onSurfaceVariant,
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: 'rgba(128,128,128,0.28)',
      marginLeft: 12,
    },

    // 云端账号说明卡：一句小话也用卡片承载，与上面两张分组卡同材质、同圆角
    hintCard: {
      borderRadius: cardRadius(),
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      paddingHorizontal: 14,
      paddingVertical: 13,
    },
    // 彩色模块化小图标：淡蓝底 + 主题色图标，文字从第二列开始
    hintIconWrap: {
      width: 32,
      height: 32,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(41,124,242,0.13)',
      marginTop: 1,
    },
    cloudHint: {
      flex: 1,
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
    },
    // 已登录小胶囊
    statusPill: {
      alignSelf: 'flex-start',
      paddingVertical: 3,
      paddingHorizontal: 8,
    },
    statusText: {
      fontSize: 11,
      fontWeight: '600',
      color: '#0E9F6E',
    },
    // 登录弹窗
    cloudStepHint: {
      fontSize: 13,
      lineHeight: 19,
      color: theme.colors.onSurfaceVariant,
    },
    primaryBtn: {
      alignSelf: 'stretch',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 12,
      borderRadius: 12,
      backgroundColor: theme.colors.primary,
    },
    primaryBtnDisabled: {opacity: 0.55},
    primaryBtnText: {
      fontSize: 15,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    resendBtn: {
      alignSelf: 'center',
      paddingVertical: 6,
      paddingHorizontal: 10,
    },
    resendText: {
      fontSize: 13,
      fontWeight: '600',
      color: theme.colors.primary,
    },
    resendTextDisabled: {
      color: theme.colors.onSurfaceVariant,
      fontWeight: '400',
    },
    cloudError: {
      fontSize: 13,
      lineHeight: 18,
      color: '#DC2626',
    },
    signOutLabel: {
      color: '#DC2626',
    },

    // 编辑弹窗
    modalBackdrop: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.35)',
      justifyContent: 'center',
      paddingHorizontal: 24,
    },
    modalCard: {
      borderRadius: cardRadius(),
      padding: 16,
      gap: 12,
    },
    modalTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    modalActions: {
      flexDirection: 'row',
      justifyContent: 'flex-end',
      gap: 8,
    },
    modalBtn: {
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 12,
    },
    modalBtnText: {
      fontSize: 14,
      fontWeight: '600',
    },
  });
