import {StyleSheet} from 'react-native';

import {Theme} from '../../utils/types';

/**
 * 使用说明（列表页 + 详情页）共用样式。
 *
 * 视觉与通知页同源：SubHeader 顶栏 + SurfaceCard 液态玻璃卡 +
 * PillLabel 浮空小标题 + Entrance 错峰入场，颜色全部走主题。
 * 分类色只用在编号块/小标题上，正文一律 onSurface，保证深浅主题可读。
 */
export const createGuideStyles = (theme: Theme) =>
  StyleSheet.create({
    root: {flex: 1, backgroundColor: 'transparent'},
    scroll: {flex: 1, backgroundColor: 'transparent'},
    content: {paddingHorizontal: 16, paddingTop: 6, paddingBottom: 44},

    // ---------- 列表页 ----------
    introPill: {alignSelf: 'flex-start', marginBottom: 12},
    introText: {fontSize: 12.5, color: theme.colors.onSurfaceVariant},
    groupWrap: {marginTop: 10, marginBottom: 6, alignSelf: 'flex-start'},
    groupText: {
      fontSize: 12,
      fontWeight: '700',
      color: theme.colors.onSurfaceVariant,
      letterSpacing: 0.6,
    },
    // 一行一张卡：编号块 + 文字列 + 右箭头
    item: {marginBottom: 10},
    itemInner: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 13,
    },
    numTile: {
      width: 38,
      height: 38,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },
    numText: {fontSize: 13, fontWeight: '700', color: '#1C2027'},
    itemText: {flex: 1, marginLeft: 12},
    itemTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    itemLead: {
      fontSize: 12.5,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
      marginTop: 3,
    },
    badgeRow: {flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginTop: 7},
    badge: {
      fontSize: 10.5,
      color: theme.colors.onSurfaceVariant,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.outlineVariant,
      borderRadius: 8,
      paddingHorizontal: 6,
      paddingVertical: 1,
      overflow: 'hidden',
    },

    // ---------- 详情页 ----------
    hero: {paddingHorizontal: 16, paddingVertical: 16, marginBottom: 12},
    heroRow: {flexDirection: 'row', alignItems: 'center', gap: 10},
    heroNum: {
      fontSize: 12,
      fontWeight: '700',
      color: '#FFFFFF',
      borderRadius: 7,
      paddingHorizontal: 7,
      paddingVertical: 2,
      overflow: 'hidden',
    },
    heroIndex: {fontSize: 12, color: theme.colors.onSurfaceVariant},
    heroTitle: {
      fontSize: 19,
      fontWeight: '700',
      lineHeight: 26,
      color: theme.colors.onSurface,
      marginTop: 10,
    },
    heroLead: {
      fontSize: 13,
      lineHeight: 19,
      color: theme.colors.onSurfaceVariant,
      marginTop: 5,
    },

    section: {marginTop: 14},
    sectionLabelWrap: {alignSelf: 'flex-start', marginBottom: 7},
    sectionLabel: {fontSize: 11.5, fontWeight: '700', letterSpacing: 0.8},
    block: {paddingHorizontal: 15, paddingVertical: 14},
    body: {fontSize: 13.5, lineHeight: 21, color: theme.colors.onSurface},

    // 功能地图 / 速查表：左键右值
    kvRow: {
      flexDirection: 'row',
      gap: 10,
      paddingVertical: 7,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.outlineVariant,
    },
    kvRowLast: {borderBottomWidth: 0},
    kvKey: {width: 88, flexShrink: 0, fontSize: 12.5, fontWeight: '700'},
    kvVal: {
      flex: 1,
      fontSize: 12.5,
      lineHeight: 19,
      color: theme.colors.onSurface,
    },
    // 速查表：左「界面原文」右「怎么办」，各占一半
    stuckKey: {
      width: '46%',
      fontSize: 12.5,
      lineHeight: 19,
      color: theme.colors.onSurfaceVariant,
    },
    stuckVal: {
      flex: 1,
      fontSize: 12.5,
      lineHeight: 19,
      color: theme.colors.onSurface,
    },
    pagerTextWrap: {flex: 1},

    // 步骤
    stepRow: {flexDirection: 'row', gap: 9, marginBottom: 9},
    stepNum: {
      width: 20,
      height: 20,
      borderRadius: 10,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 1,
    },
    stepNumText: {fontSize: 11, fontWeight: '700', color: '#1C2027'},
    stepText: {
      flex: 1,
      fontSize: 13.5,
      lineHeight: 21,
      color: theme.colors.onSurface,
    },

    // 多路线
    route: {
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.outlineVariant,
      borderRadius: 11,
      padding: 12,
      marginBottom: 9,
    },
    routeName: {fontSize: 13, fontWeight: '700', marginBottom: 9},

    doneBox: {
      borderLeftWidth: 3,
      borderLeftColor: '#72CB88',
      paddingLeft: 10,
    },
    doneText: {fontSize: 13.5, lineHeight: 21, color: theme.colors.onSurface},

    tipRow: {flexDirection: 'row', gap: 8, marginBottom: 7},
    tipDot: {
      fontSize: 13.5,
      lineHeight: 21,
      color: theme.colors.onSurfaceVariant,
    },
    tipText: {
      flex: 1,
      fontSize: 12.8,
      lineHeight: 20,
      color: theme.colors.onSurfaceVariant,
    },

    // 截图占位（等用户提供真机图后替换成 Image）
    shot: {
      marginTop: 14,
      borderWidth: 1,
      borderStyle: 'dashed',
      borderColor: theme.colors.outlineVariant,
      borderRadius: 12,
      padding: 12,
    },
    shotHead: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 7,
      marginBottom: 5,
    },
    shotTitle: {fontSize: 12.5, fontWeight: '700', color: theme.colors.primary},
    shotBody: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
    },

    // 真机截图：一张一张竖排，圆角描边。
    // 高度由 GuideShot 按「容器实测宽度 × 图片真实比例」显式算出，
    // 不用 aspectRatio（嵌套 flex 里会把长图算成半截、裁掉下半张）。
    shotGallery: {marginTop: 14, gap: 12},
    shotImgWrap: {
      borderRadius: 14,
      overflow: 'hidden',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.outlineVariant,
      backgroundColor: theme.colors.surfaceVariant,
    },

    // 上一张 / 下一张
    pager: {flexDirection: 'row', gap: 10, marginTop: 20},
    pagerBtn: {flex: 1, paddingHorizontal: 13, paddingVertical: 12},
    pagerBtnInner: {flexDirection: 'row', alignItems: 'center', gap: 8},
    pagerLabel: {fontSize: 11, color: theme.colors.onSurfaceVariant},
    pagerTitle: {
      flex: 1,
      fontSize: 12.5,
      fontWeight: '600',
      color: theme.colors.onSurface,
    },

    footer: {
      fontSize: 11.5,
      textAlign: 'center',
      color: theme.colors.onSurfaceVariant,
      marginTop: 18,
    },
  });
