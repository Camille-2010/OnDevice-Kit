import {StyleSheet} from 'react-native';

import type {Theme} from '../../utils/types';
import {
  cardBg,
  cardRadius,
  sectionAccent,
  HEADER_EXTRA,
  HEADER_TITLE_SIZE,
  HEADER_TITLE_WEIGHT,
  headerBg,
  headerBottomRadius,
  headerTranslucent,
} from '../../theme/cards';

/**
 * 侧边抽屉样式 —— 2026-11-10：与设置页 / 通知页 / 使用说明页**同构**。
 *
 * 对齐来源：
 *   · 顶栏：SubHeader / SettingsScreen 内联顶栏（HEADER_* 常量 + 底部圆角）；
 *   · 分组卡：SettingsScreen `settingsGroup`（cardBg + cardRadius + overflow）；
 *   · 小节标题：SettingsScreen `renderGroupTitle`（液态玻璃下 radius=14 胶囊，
 *     其余蓝杠 + 加粗文字）；
 *   · 行分隔线：groupDivider（outlineVariant + marginLeft 54）；
 *   · 会话行：不再各自是一张圆角小卡，改成无底色行 + 发丝分隔线。
 *
 * 「是什么主题就变成什么」沿用 createStyles(theme, themeStyle)：SurfaceCard
 * 内部按 uiStore.themeStyle 切换 真玻璃 / MIUIX 材质面 / 标准纸卡，
 * 这里只负责几何与文字，不自己另造一套配色。
 *
 * ⚠️ 会话行高频重渲染，只渲染朴素 View（无 elevation / overflow 裁剪 /
 * absolute 叠层 / 原生 Image / 动画层），避免 HyperOS 上刷成白块。
 */
/**
 * 抽屉右边缘圆角（2026-11-10 第五版）。
 * 抽屉贴左屏幕边，只有右侧两个角可见 —— 只圆这两个角，做成"浮起的纸面"。
 */
const DRAWER_EDGE_RADIUS = 24;

export const createStyles = (theme: Theme, themeStyle: string) => {
  const isRounded = themeStyle !== 'standard';
  const radius = cardRadius();
  /**
   * 抽屉底色：纯色，不再铺壁纸（2026-11-10 第五版）。
   * 浅色主题给纯白 #FFFFFF；深色主题沿用背景色 —— 深色下强制白底会让
   * onBackground 的浅色文字直接消失，所以只跟随主题、不硬写死白。
   */
  const drawerSurface = theme.dark ? theme.colors.background : '#FFFFFF';
  const textPrimary = theme.colors.onBackground;
  const textSecondary = theme.colors.onSurfaceVariant;
  /** 与设置页 groupDivider 同一个色，玻璃卡内不再另用白高光 */
  const hairline = theme.colors.outlineVariant;

  return StyleSheet.create({
    // ------- 背景层 -------
    /**
     * 抽屉面板本体：纯色底 + 只有右边缘两角圆角 + 裁剪。
     * 左侧贴屏幕边缘，所以左上/左下保持直角；右侧两个角是用户唯一能看到的
     * 边界，圆角后抽屉看起来像一张浮在页面上的纸。
     * overflow:'hidden' 负责把顶栏玻璃、会话列表一起裁进圆角里。
     */
    sidebarContainer: {
      flex: 1,
      backgroundColor: drawerSurface,
      borderTopRightRadius: DRAWER_EDGE_RADIUS,
      borderBottomRightRadius: DRAWER_EDGE_RADIUS,
      overflow: 'hidden',
    },
    contentWrapper: {
      flex: 1,
      display: 'flex',
      flexDirection: 'column',
    },

    // ------- 统一顶栏：与 SubHeader / SettingsScreen 顶栏同构 -------
    drawerHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      marginBottom: 10,
      paddingBottom: HEADER_EXTRA,
      borderTopRightRadius: DRAWER_EDGE_RADIUS,
      borderBottomLeftRadius: headerBottomRadius(),
      borderBottomRightRadius: headerBottomRadius(),
      backgroundColor: headerTranslucent(theme, headerBg(theme)),
      overflow: 'hidden',
    },
    drawerHeaderTextCol: {
      flex: 1,
      minWidth: 0,
    },
    drawerHeaderTitle: {
      color: theme.colors.onSurface,
      fontSize: HEADER_TITLE_SIZE,
      fontWeight: HEADER_TITLE_WEIGHT,
      letterSpacing: 0.2,
      includeFontPadding: false,
    },
    drawerHeaderSubtitle: {
      fontSize: 12,
      marginTop: 1,
      color: theme.colors.onSurfaceVariant,
    },

    // ------- 小节标题（照抄 SettingsScreen renderGroupTitle 的数值） -------
    sectionLabel: {
      marginTop: 18,
      marginBottom: 14,
      marginLeft: 2,
      alignSelf: 'flex-start',
    },
    recentLabel: {
      marginTop: 18,
      marginBottom: 14,
      marginLeft: 2,
      alignSelf: 'flex-start',
    },
    groupHeading: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: isRounded ? 10 : 22,
      marginBottom: isRounded ? 4 : 10,
      marginHorizontal: 16,
      paddingLeft: 1,
    },
    groupMarker: {
      width: 4,
      height: isRounded ? 18 : 15,
      borderRadius: 2,
      backgroundColor: sectionAccent(),
      marginRight: 8,
    },
    groupTitle: {
      fontSize: isRounded ? 16 : 17,
      color: theme.colors.onSurface,
      fontWeight: '700',
      lineHeight: isRounded ? 22 : 23,
      includeFontPadding: false,
    },
    groupTitleInner: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    groupTitleMarker: {
      width: 4,
      height: isRounded ? 13 : 14,
      borderRadius: 2,
      backgroundColor: sectionAccent(),
      marginRight: 7,
    },
    groupTitleText: {
      fontSize: isRounded ? 14 : 15,
      fontWeight: '700',
      color: theme.colors.onSurface,
      includeFontPadding: false,
      lineHeight: isRounded ? 20 : 21,
    },

    // ------- 功能面板：与 settingsGroup 同参数 -------
    menuPanel: {
      marginHorizontal: 14,
      marginBottom: 2,
      paddingHorizontal: 14,
      paddingVertical: 4,
      backgroundColor: cardBg(theme),
      borderRadius: radius,
      overflow: 'hidden',
    },
    /** 只放一个子节点，避开原生 LiquidGlassView(FrameLayout) 多直接子节点不排布的坑 */
    menuPanelInner: {},
    menuRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: isRounded ? 56 : 52,
      paddingHorizontal: 2,
      paddingVertical: 8,
      gap: 12,
    },
    menuRowSeparator: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: hairline,
      marginLeft: 54,
    },
    menuIconWrap: {
      width: 36,
      height: 36,
      alignItems: 'center',
      justifyContent: 'center',
    },
    menuTextCol: {
      flex: 1,
      minWidth: 0,
    },
    menuTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: textPrimary,
    },
    menuDesc: {
      fontSize: 10.5,
      lineHeight: 14,
      color: textSecondary,
      marginTop: 2,
    },
    /** 兼容保留：分组之间靠间距分层，不再画横线 */
    divider: {
      marginHorizontal: 20,
      marginTop: 6,
      marginBottom: 2,
      height: 0,
    },

    // ------- 会话列表：无底色行 + 发丝分隔线 -------
    scrollViewContent: {
      flexGrow: 1,
      paddingBottom: 16,
    },
    drawerSection: {
      marginTop: 8,
      marginBottom: 2,
    },
    dateLabel: {
      paddingLeft: 22,
      paddingVertical: 6,
      fontSize: 11,
      fontWeight: '600',
      color: textSecondary,
      opacity: 0.85,
    },
    sessionItemContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      marginHorizontal: 12,
      marginVertical: 1,
    },
    sessionTouchable: {
      flex: 1,
    },
    sessionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 44,
      paddingHorizontal: 14,
      paddingVertical: 10,
      gap: 8,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: hairline,
    },
    sessionRowActive: {
      backgroundColor: theme.colors.secondaryContainer,
    },
    sessionTitle: {
      flex: 1,
      fontSize: 13,
      fontWeight: '500',
      color: textPrimary,
    },
    sessionCheckbox: {
      marginLeft: 8,
      marginRight: 4,
    },

    // ------- 空态 -------
    emptyWrap: {
      alignItems: 'center',
      paddingHorizontal: 28,
      paddingVertical: 34,
      gap: 8,
    },
    emptyTitle: {
      fontSize: 14,
      fontWeight: '600',
      color: textPrimary,
      marginTop: 6,
    },
    emptyHint: {
      fontSize: 11,
      lineHeight: 16,
      color: textSecondary,
      textAlign: 'center',
    },

    // ------- 会话长按菜单 -------
    menu: {
      width: 170,
    },
    menuDivider: {
      marginVertical: 4,
    },

    // ------- 多选模式 -------
    selectionModeHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginHorizontal: 12,
      marginTop: 12,
      marginBottom: 2,
      paddingHorizontal: 16,
      paddingVertical: 12,
      backgroundColor: cardBg(theme),
      borderRadius: radius,
      overflow: 'hidden',
    },
    selectedCountText: {
      fontSize: 15,
      fontWeight: '600',
      color: textPrimary,
      flex: 1,
      textAlign: 'center',
    },
    headerActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 16,
    },
    headerActionButton: {
      padding: 4,
    },
    headerActionButtonDisabled: {
      opacity: 0.4,
    },
    selectAllRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 12,
      paddingHorizontal: 16,
      marginHorizontal: 12,
      marginTop: 8,
    },
    selectAllCheckbox: {
      marginRight: 12,
    },
    selectAllText: {
      fontSize: 14,
      color: textPrimary,
    },
    selectAllDivider: {
      backgroundColor: hairline,
      opacity: 0.6,
      marginHorizontal: 20,
    },

    // ------- 兼容保留（旧版渲染用到的键，当前已不再渲染） -------
    brandRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingTop: 12,
      paddingBottom: 16,
      gap: 12,
    },
    brandBar: {width: 4, height: 34, borderRadius: 2},
    brandTitle: {fontSize: 18, fontWeight: '700', color: textPrimary},
    brandSubtitle: {fontSize: 11, color: textSecondary, marginTop: 2},
    sessionDrawerItem: {height: 40},
    menuDrawerItem: {height: 44},
    versionText: {
      color: textSecondary,
      opacity: 0.7,
      fontSize: 12,
      fontWeight: '500',
    },
    mainContent: {flex: 1},
    sessionItem: {position: 'relative'},
  });
};
