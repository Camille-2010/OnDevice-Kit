import {Platform, StyleSheet} from 'react-native';

import {Theme} from '../../utils/types';

export const createStyles = (theme: Theme) =>
  StyleSheet.create({
    container: {
      // 左右 16→8：三个引擎卡片更宽（视觉上「拉长」）；顶部 16→8：小字上移
      paddingHorizontal: 8,
      paddingTop: 8,
      paddingBottom: 32,
    },

    // Engine logo (used by EngineLogo)
    engineLogoCenter: {
      ...StyleSheet.absoluteFillObject,
      alignItems: 'center',
      justifyContent: 'center',
    },
    engineLogoHalo: {
      position: 'absolute',
      left: -4,
      top: -4,
      opacity: 0.35,
    },
    engineLogoSurface: {
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    engineLogoSystemBadge: {
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: Platform.OS === 'ios' ? '#F1F2F5' : '#E8F0E8',
    },
    engineLogoSystemBadgeDot: {
      width: 10,
      height: 10,
      borderRadius: 5,
      backgroundColor: Platform.OS === 'ios' ? '#1A1A1A' : '#3DDC84',
    },

    // Engine groups (used by VoicePickerView)
    engineGroup: {
      marginBottom: 16,
      borderRadius: 18,
      // 玻璃模式由 SurfaceCard 画玻璃（品牌色 tint）；非玻璃模式用实底
      backgroundColor: theme.colors.surface,
      overflow: 'hidden',
    },
    // 引擎组顶部的品牌色渐变叠层（绝对填充），圆角与 engineGroup 一致
    engineGroupGradientFill: {
      borderRadius: 18,
    },
    engineGroupHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 16,
      paddingHorizontal: 8,
    },
    engineGroupHeaderText: {
      flex: 1,
      paddingHorizontal: 8,
    },
    engineGroupTitle: {
      color: theme.colors.onSurface,
      fontSize: 16,
      fontWeight: '700',
      letterSpacing: -0.2,
    },
    engineGroupTier: {
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.8,
      textTransform: 'uppercase',
      marginTop: 2,
    },
    engineGroupSpecs: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 11,
      fontWeight: '500',
      fontVariant: ['tabular-nums'],
      letterSpacing: 0.2,
      marginTop: 1,
    },
    engineGroupDeleteBtn: {
      margin: 0,
    },
    engineGroupChevron: {
      width: 22,
      height: 22,
      alignItems: 'center',
      justifyContent: 'center',
      marginLeft: 4,
    },
    engineGroupChevronExpanded: {
      transform: [{rotate: '90deg'}],
    },
    engineGroupBody: {
      paddingHorizontal: 8,
      paddingBottom: 20,
      paddingTop: 10,
    },
    engineGroupCta: {
      borderRadius: 12,
    },
    engineGroupCtaLabel: {
      fontSize: 14,
      fontWeight: '700',
      letterSpacing: 0.1,
    },
    engineGroupProgressText: {
      color: theme.colors.onSurface,
      fontSize: 13,
      fontWeight: '600',
      fontVariant: ['tabular-nums'],
      letterSpacing: 0.2,
      paddingVertical: 8,
    },
    engineGroupErrorText: {
      color: theme.colors.error,
      fontSize: 12.5,
      lineHeight: 17,
      marginBottom: 10,
    },
    engineGroupHintText: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 12,
      lineHeight: 16,
      opacity: 0.7,
    },
    engineGroupEmpty: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 12.5,
      fontStyle: 'italic',
      paddingVertical: 8,
    },
    engineGroupTagline: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 12.5,
      lineHeight: 18,
      marginBottom: 12,
    },

    // Hero row (used by HeroRow)
    heroRow: {
      paddingVertical: 14,
      paddingHorizontal: 10,
      marginBottom: 18,
      borderRadius: 18,
      borderWidth: 1,
      backgroundColor: theme.colors.surfaceContainerLow,
    },
    heroRowBody: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    heroAvatarWrap: {
      marginRight: 14,
    },
    heroRowMain: {
      flex: 1,
      paddingRight: 12,
    },
    heroRowName: {
      color: theme.colors.onSurface,
      fontSize: 26,
      fontWeight: '700',
      letterSpacing: -0.3,
    },
    heroSubtitle: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 12,
      fontWeight: '600',
      marginTop: 4,
      textTransform: 'uppercase',
      letterSpacing: 0.8,
    },
    heroPreviewButton: {
      margin: 0,
    },
    heroQualityBlock: {
      marginTop: 14,
      paddingHorizontal: 2,
    },
    heroQualityLabel: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 11,
      fontWeight: '700',
      letterSpacing: 0.8,
      textTransform: 'uppercase',
      marginBottom: 8,
    },
    heroLanguageWrap: {
      marginTop: 14,
    },
    heroLanguageTrigger: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      minHeight: 44,
      paddingHorizontal: 14,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
      backgroundColor: theme.colors.surface,
    },
    heroLanguageTriggerLabel: {
      flex: 1,
      color: theme.colors.onSurface,
      fontSize: 16,
      paddingRight: 8,
    },

    // Voice rows (used by VoicePickerView)
    voiceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 4,
      paddingLeft: 4,
      paddingRight: 4,
      minHeight: 48,
    },
    voiceRowLabelBlock: {
      flex: 1,
      paddingLeft: 8,
      paddingRight: 8,
    },
    voiceRowPreviewBtn: {
      margin: 0,
    },
    voiceRowName: {
      color: theme.colors.onSurface,
      fontSize: 16,
      fontWeight: '500',
    },
    voiceRowNameSelected: {
      fontWeight: '700',
    },
    voiceRowNameLine: {
      flexDirection: 'row',
      alignItems: 'center',
      flexWrap: 'wrap',
      gap: 6,
    },
    /** 音色语言标签：默认（英文 / 中文声纹）用中性底色 */
    voiceLangChip: {
      paddingHorizontal: 6,
      paddingVertical: 1.5,
      borderRadius: 999,
      backgroundColor: theme.colors.surfaceVariant,
      alignSelf: 'flex-start',
    },
    /** 能读中文的多语言音色：用主题色突出 */
    voiceLangChipMulti: {
      backgroundColor: theme.colors.primaryContainer,
    },
    voiceLangChipText: {
      fontSize: 10.5,
      lineHeight: 14,
      color: theme.colors.onSurfaceVariant,
      fontWeight: '600',
    },
    voiceLangChipTextMulti: {
      color: theme.colors.onPrimaryContainer,
    },

    voicesEmptyHint: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 12.5,
      lineHeight: 18,
      marginBottom: 16,
      // 容器左右缩到 8 后补一点，避免小字贴边
      paddingHorizontal: 10,
    },
    // 玻璃胶囊（浮空小字 / 错误 / 卡内提示 / 语言小标签）
    emptyHintPill: {alignSelf: 'stretch', marginBottom: 16},
    emptyHintText: {
      flex: 1,
      color: theme.colors.onSurfaceVariant,
      fontSize: 12.5,
      lineHeight: 18,
    },
    errorPill: {alignSelf: 'stretch', marginBottom: 12},
    groupHintPill: {alignSelf: 'stretch', marginBottom: 8},
    voiceLangChipPill: {alignSelf: 'flex-start'},

    // Primary settings rows (used by AutoSpeakRow)
    primaryRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 20,
      paddingHorizontal: 8,
      minHeight: 78,
      marginBottom: 18,
      borderRadius: 18,
      // 玻璃模式由 SurfaceCard 画玻璃；非玻璃模式用实底
      backgroundColor: theme.colors.surface,
    },
    primaryRowLabelBlock: {
      flex: 1,
      paddingRight: 12,
    },
    primaryRowLabel: {
      color: theme.colors.onSurface,
      fontSize: 16,
    },
    primaryRowDescription: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 12,
      marginTop: 2,
    },
  });
