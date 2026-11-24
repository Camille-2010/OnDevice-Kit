import {StyleSheet} from 'react-native';
import {EdgeInsets} from 'react-native-safe-area-context';
import {Theme} from '../../utils/types';

export const createStyles = (theme: Theme, insets: EdgeInsets) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    container: {
      flexGrow: 1,
      padding: theme.spacing.default,
      paddingBottom: theme.spacing.default + insets.bottom,
    },
    card: {
      backgroundColor: theme.colors.surface,
      borderRadius: theme.borders.default,
      overflow: 'hidden',
      shadowColor: theme.colors.shadow,
      shadowOffset: {
        width: 0,
        height: 2,
      },
      shadowOpacity: 0.1,
      shadowRadius: 8,
      elevation: 4,
    },
    header: {
      padding: theme.spacing.default * 2,
      backgroundColor: theme.colors.surfaceContainerHighest,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.surfaceVariant,
    },
    headerContent: {
      gap: theme.spacing.default,
    },
    title: {
      ...theme.fonts.headlineLarge,
      color: theme.colors.onSurface,
      marginBottom: theme.spacing.default / 2,
      letterSpacing: -0.5,
    },
    description: {
      color: theme.colors.onSurfaceVariant,
      marginBottom: theme.spacing.default,
      lineHeight: 24,
    },
    versionContainer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: theme.spacing.default / 2,
    },
    versionButton: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: theme.colors.surfaceContainerHigh,
      paddingHorizontal: theme.spacing.default,
      paddingVertical: theme.spacing.default / 2,
      borderRadius: theme.borders.default,
      gap: theme.spacing.default / 2,
      borderWidth: 1,
      borderColor: theme.colors.surfaceVariant,
    },
    versionText: {
      ...theme.fonts.bodyMedium,
      color: theme.colors.onSurface,
    },
    llamaBuildText: {
      ...theme.fonts.bodySmall,
      color: theme.colors.onSurfaceVariant,
      marginTop: theme.spacing.default / 2,
      opacity: 0.7,
    },
    section: {
      padding: theme.spacing.default * 2,
      borderBottomWidth: 1,
      borderBottomColor: theme.colors.surfaceVariant,
    },
    sectionTitle: {
      ...theme.fonts.titleMedium,
      color: theme.colors.onSurface,
      marginBottom: theme.spacing.default,
    },
    actionButton: {
      borderWidth: 1,
      borderColor: theme.colors.surfaceVariant,
    },
    // GitHub Star 主操作：填充玻璃更醒目，略加高
    starButton: {
      paddingVertical: 6,
    },
    glassInput: {
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      backgroundColor: theme.colors.background,
    },
    glassInputText: {
      ...theme.fonts.bodyMedium,
      color: theme.colors.onSurface,
    },
    orText: {
      ...theme.fonts.bodyMedium,
      color: theme.colors.onSurfaceVariant,
      textAlign: 'center',
      marginVertical: theme.spacing.default,
      opacity: 0.7,
    },
    feedbackButtonContent: {
      flexDirection: 'row-reverse',
    },
    feedbackForm: {
      padding: theme.spacing.default,
    },
    field: {
      marginBottom: theme.spacing.default,
    },
    label: {
      ...theme.fonts.labelMedium,
      color: theme.colors.onSurface,
      marginBottom: theme.spacing.default / 2,
    },
    segmentedButtons: {
      marginTop: theme.spacing.default / 2,
    },
    submitButton: {
      marginTop: theme.spacing.default,
    },
    secondaryButtons: {
      flexDirection: 'row',
    },
    legalRow: {
      flexDirection: 'row',
      justifyContent: 'center',
      alignItems: 'center',
      paddingVertical: 8,
      gap: theme.spacing.default / 2,
    },
    legalLink: {
      ...theme.fonts.bodySmall,
      color: theme.colors.onSurfaceVariant,
    },
    legalSeparator: {
      ...theme.fonts.bodySmall,
      color: theme.colors.onSurfaceVariant,
      opacity: 0.5,
    },
    /* ---- 文字套液态玻璃胶囊（PillLabel）---- */
    // 整段说明：铺满宽度、上下留白
    textPill: {
      alignSelf: 'stretch',
      paddingVertical: 8,
      paddingHorizontal: 12,
    },
    pillGap: {
      marginBottom: 10,
    },
    // 独立小节标题（本应用 / 上游项目）：和上方内容拉开距离，
    // 避免和卡片贴在一起；蓝色竖杠由 SectionLabel 自带
    groupTitle: {
      alignSelf: 'flex-start',
      marginTop: 22,
      marginBottom: 10,
    },
    // 每个模块独立成一张卡：标题在卡外（带蓝杠），卡内留内边距
    moduleTitle: {
      alignSelf: 'flex-start',
      marginTop: 16,
      marginBottom: 8,
    },
    // 仓库模块：整块只有一层玻璃（卡片本身），内部按钮透明不叠加
    moduleCard: {
      padding: theme.spacing.default,
    },
    // 开发者资料卡：与「设置 → 关于我们」页的开发者卡完全一致
    // （64dp 圆形头像 + 18 加粗名字 + 12 两行灰色简介）。
    developerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      minHeight: 74,
      paddingHorizontal: 6,
      paddingVertical: 4,
    },
    developerAvatar: {
      width: 64,
      height: 64,
      borderRadius: 32,
      backgroundColor: '#E8C547',
      alignItems: 'center',
      justifyContent: 'center',
      borderWidth: 3,
      borderColor: theme.colors.background,
      overflow: 'hidden',
    },
    developerAvatarImg: {
      width: 58,
      height: 58,
      borderRadius: 29,
    },
    developerText: {
      flex: 1,
      minWidth: 0,
      marginLeft: 12,
    },
    developerName: {
      fontSize: 18,
      fontWeight: '800',
      color: theme.colors.onSurface,
    },
    developerBio: {
      marginTop: 3,
      fontSize: 12,
      lineHeight: 17,
      color: theme.colors.onSurfaceVariant,
    },
    // 纯文字链接按钮：无玻璃底、无边框，只有图标 + 文字。
    // 占满卡片宽度 + 44 高，整行可点（原来只有图标+文字那一小块，不好点）。
    linkButton: {
      alignSelf: 'stretch',
      borderRadius: 12,
      backgroundColor: 'transparent',
      minHeight: 44,
      paddingVertical: 8,
      paddingHorizontal: 6,
      justifyContent: 'center',
    },
    // 按钮内容（图标 + 文字）靠左，与下方网址左对齐
    linkButtonContent: {justifyContent: 'flex-start'},
    // 仓库地址小胶囊：紧跟按钮，间距收一点
    repoUrlPill: {
      alignSelf: 'stretch',
      justifyContent: 'center',
      marginTop: 2,
      marginBottom: 6,
      paddingVertical: 4,
    },
    // 反馈按钮与上方分组拉开
    feedbackBlock: {
      marginTop: 22,
    },
    // 胶囊内的说明正文（flex:1 才会在胶囊宽度内换行）
    pillText: {
      flex: 1,
      color: theme.colors.onSurfaceVariant,
      lineHeight: 22,
    },
    // 胶囊内的小字（版本号等）
    pillSmallText: {
      flex: 1,
      color: theme.colors.onSurfaceVariant,
      fontSize: 12,
      // 浅色不透明磨砂板上小字别再降透明度，否则发白读不清
      opacity: 0.9,
    },
    // 小节标题做成小 chip
    chipPill: {
      alignSelf: 'flex-start',
      paddingVertical: 4,
      paddingHorizontal: 10,
    },
    pillTitle: {
      color: theme.colors.onSurface,
      fontSize: 16,
      fontWeight: '700',
    },
    // 居中的「或通过」胶囊
    centerPill: {
      alignSelf: 'stretch',
      justifyContent: 'center',
      paddingVertical: 8,
    },
    pillOrText: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 14,
      opacity: 0.7,
    },
    // 仓库地址 / 官网地址（小号灰字，左对齐），让用户一眼看清链到哪
    repoUrlText: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 11,
      opacity: 0.8,
      textAlign: 'left',
      alignSelf: 'stretch',
      marginTop: 6,
      paddingHorizontal: 6,
    },
    // 「上游原始项目」模块底部：设计灵感致谢（与设置页致谢卡同一句文案）
    creditNote: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 12.5,
      lineHeight: 19,
      opacity: 0.9,
      alignSelf: 'stretch',
      paddingHorizontal: 6,
      marginTop: 10,
    },
    // 「联系我们」卡片顶部的说明文字
    contactHint: {
      ...theme.fonts.bodySmall,
      color: theme.colors.onSurfaceVariant,
      lineHeight: 20,
      opacity: 0.9,
      alignSelf: 'stretch',
      paddingHorizontal: 6,
      marginTop: 2,
      marginBottom: 6,
    },
    // 两个入口之间的极细分隔线（纯 View，不加 elevation / overflow，避免 Android 合成层白块）
    contactDivider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.surfaceVariant,
      opacity: 0.8,
      marginHorizontal: 6,
      marginVertical: 2,
    },
    // 底部隐私/条款：一整条磨砂玻璃胶囊
    legalPill: {
      alignSelf: 'stretch',
      justifyContent: 'center',
      marginTop: 18,
      borderRadius: 999,
      paddingVertical: 4,
    },
    // 协议与清单：两张独立卡片，整行可点
    legalCard: {
      marginTop: 8,
    },
    legalCardRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: theme.spacing.default,
      paddingVertical: 14,
      gap: 12,
    },
    legalCardText: {
      flex: 1,
    },
    legalCardTitle: {
      color: theme.colors.onSurface,
      fontSize: 15,
      fontWeight: '600',
    },
    legalCardHint: {
      marginTop: 4,
      color: theme.colors.onSurfaceVariant,
      fontSize: 12,
      lineHeight: 18,
    },
  });
