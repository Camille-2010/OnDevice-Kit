import {StyleSheet} from 'react-native';

import {Theme} from '../../utils/types';
import {cardBg, cardRadius} from '../../theme/cards';
import {diskFrostedBase} from './buttonMaterial';

/**
 * 磁盘推理（实验）页样式。
 * 与其它二级页同源：浮空 SectionLabel 胶囊 + SurfaceCard 玻璃卡 + Entrance，
 * 颜色全部走主题，深浅主题都可读。
 */
export const createStyles = (theme: Theme, themeStyle: string) => {
  // 液态玻璃下分段按钮未选中态若透明，叠在 AGSL 玻璃上会看不清 → 垫不透明磨砂底。
  const liquidSegMat =
    themeStyle === 'liquid-glass' ? diskFrostedBase(theme) : null;
  return StyleSheet.create({
    page: {flex: 1, backgroundColor: 'transparent'},
    scroll: {flex: 1},
    // contentContainerStyle：只留底部留白。水平内边距下放到 sectionWrap，
    // 让顶部栏（header）保持全宽 —— 与其他二级页一致，不被左右各内缩 16px。
    content: {paddingBottom: 130},
    // 分区包裹：真正带左右内边距的是内容区，顶栏在它之外全宽渲染。
    sectionWrap: {paddingHorizontal: 16},

    section: {marginTop: 16},
    titlePill: {alignSelf: 'flex-start', marginBottom: 8},
    // 可折叠大卡片：标题整行可点，右侧「展开/收起 + 箭头」明确标记
    sectionHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: 8,
    },
    titlePillInHead: {marginBottom: 0},
    sectionToggle: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
      paddingHorizontal: 6,
      paddingVertical: 2,
    },
    sectionToggleText: {fontSize: 12.5, fontWeight: '700'},
    // 常驻摘要小卡（对齐「多引擎路由」二级页的 introCard）
    summaryCard: {
      backgroundColor: cardBg(theme),
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderRadius: cardRadius(),
    },
    summaryCardSpacer: {marginBottom: 10},
    summaryText: {
      fontSize: 12.5,
      lineHeight: 19,
      color: theme.colors.onSurfaceVariant,
    },
    summaryValue: {
      fontSize: 13,
      fontWeight: '700',
      color: theme.colors.primary,
      marginTop: 8,
    },

    card: {
      paddingHorizontal: 15,
      paddingVertical: 14,
      borderRadius: cardRadius(),
    },
    cardTight: {paddingHorizontal: 14, paddingVertical: 11},
    // 同一 Section 内多张卡片时的上下间距（合并卡片组用）
    cardGap: {marginTop: 10},
    // 卡片内的小标题（用 SectionLabel pill={false}，已在卡内不再套胶囊）
    cardSubTitle: {alignSelf: 'flex-start', marginBottom: 2},

    // 顶部警示
    warnCard: {
      paddingHorizontal: 15,
      paddingVertical: 14,
      borderRadius: cardRadius(),
      borderLeftWidth: 3,
      borderLeftColor: '#E5484D',
    },
    warnHead: {flexDirection: 'row', alignItems: 'center', gap: 8},
    warnBadge: {
      fontSize: 10.5,
      fontWeight: '700',
      color: '#FFFFFF',
      backgroundColor: '#E5484D',
      borderRadius: 6,
      paddingHorizontal: 6,
      paddingVertical: 2,
      overflow: 'hidden',
    },
    warnTitle: {
      fontSize: 14.5,
      fontWeight: '700',
      color: theme.colors.onSurface,
      flex: 1,
    },
    warnText: {
      fontSize: 12.8,
      lineHeight: 20,
      color: theme.colors.onSurfaceVariant,
      marginTop: 9,
    },
    bigNum: {fontSize: 22, fontWeight: '800', color: '#E5484D'},

    // 通用文字
    label: {fontSize: 13, fontWeight: '600', color: theme.colors.onSurface},
    labelSm: {fontSize: 12, color: theme.colors.onSurfaceVariant},
    hint: {
      fontSize: 11.5,
      lineHeight: 17,
      color: theme.colors.onSurfaceVariant,
      marginTop: 5,
    },
    body: {
      fontSize: 12.8,
      lineHeight: 20,
      color: theme.colors.onSurface,
    },
    mono: {
      fontSize: 11.5,
      lineHeight: 17,
      fontFamily: 'monospace',
      color: theme.colors.onSurface,
    },

    row: {flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap'},

    // 历史记录条目：一行标题 + 一行灰字元信息，右侧删除图标
    historyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingVertical: 2,
    },
    historyTitle: {fontSize: 13.5, fontWeight: '600', color: theme.colors.onSurface},
    rowBetween: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.outlineVariant,
      marginVertical: 10,
    },

    // 状态徽标
    badge: {
      borderRadius: 7,
      paddingHorizontal: 7,
      paddingVertical: 2,
      overflow: 'hidden',
    },
    badgeText: {fontSize: 10.5, fontWeight: '700'},

    // 分段选择 / 预设
    segRow: {
      flexDirection: 'row',
      gap: 7,
      flexWrap: 'wrap',
    },
    seg: {
      flex: 1,
      minWidth: 78,
      borderRadius: 10,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: liquidSegMat?.borderColor ?? theme.colors.outlineVariant,
      backgroundColor: liquidSegMat?.backgroundColor,
      paddingVertical: 8,
      paddingHorizontal: 8,
      alignItems: 'center',
    },
    segOn: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    segText: {fontSize: 12, fontWeight: '600', color: theme.colors.onSurface},
    segTextOn: {color: theme.colors.onPrimary},

    // 参数行
    paramRow: {marginTop: 12},
    slider: {width: '100%', marginTop: 2},
    switchRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 7,
      gap: 10,
    },
    switchTextWrap: {flex: 1},

    // 模型列表
    modelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.outlineVariant,
    },
    modelLast: {borderBottomWidth: 0},
    radio: {
      width: 17,
      height: 17,
      borderRadius: 9,
      borderWidth: 2,
      borderColor: theme.colors.outlineVariant,
      alignItems: 'center',
      justifyContent: 'center',
    },
    radioOn: {borderColor: theme.colors.primary},
    radioDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: theme.colors.primary,
    },
    modelText: {flex: 1},
    modelName: {
      fontSize: 12.8,
      fontWeight: '600',
      color: theme.colors.onSurface,
    },
    modelMeta: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      marginTop: 3,
    },
    warnInline: {color: theme.colors.onSurface},

    // 统计格
    statGrid: {flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 4},
    statCell: {
      width: '47%',
      borderRadius: 10,
      backgroundColor: theme.colors.surfaceVariant,
      paddingHorizontal: 10,
      paddingVertical: 9,
    },
    statNum: {fontSize: 16, fontWeight: '700', color: theme.colors.onSurface},
    statLabel: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      marginTop: 2,
    },

    // 进度
    progressTrack: {
      height: 7,
      borderRadius: 4,
      backgroundColor: theme.colors.surfaceVariant,
      overflow: 'hidden',
      marginTop: 10,
    },
    progressFill: {height: '100%', borderRadius: 4},

    // 输入 / 按钮
    input: {marginTop: 10},
    inputLabel: {
      fontSize: 12,
      fontWeight: '600',
      color: theme.colors.onSurface,
    },
    btnRow: {flexDirection: 'row', gap: 10, marginTop: 12},
    runBtn: {flex: 1, borderRadius: 14, paddingVertical: 4},
    smallBtn: {borderRadius: 10},

    // 输出 / 日志
    box: {
      borderRadius: 10,
      backgroundColor: theme.colors.surfaceVariant,
      padding: 11,
      marginTop: 10,
      minHeight: 58,
    },
    logBox: {maxHeight: 190},
    outputText: {
      fontSize: 13.5,
      lineHeight: 21,
      color: theme.colors.onSurface,
    },
    emptyText: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
      fontStyle: 'italic',
    },

    foldHead: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 4,
    },
    foldArrow: {fontSize: 12, color: theme.colors.onSurfaceVariant},

    bullet: {
      fontSize: 12.3,
      lineHeight: 19,
      color: theme.colors.onSurfaceVariant,
      marginTop: 6,
    },
  });
};
