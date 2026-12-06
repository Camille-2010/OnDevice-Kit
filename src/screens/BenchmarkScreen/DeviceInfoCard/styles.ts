import {StyleSheet} from 'react-native';

import type {Theme} from '../../../utils/types';

export const createStyles = (theme: Theme) =>
  StyleSheet.create({
    // 2026-12-04：不再是一张独立的磨砂卡（此前双层 SurfaceCard 叠在一起）。
    // 作为外层大卡里的普通内容分区，只留间距；背景/边框交给外层卡片。
    deviceInfoCard: {
      marginBottom: 16,
    },
    deviceInfoRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'flex-start',
      marginBottom: 4,
    },
    deviceInfoLabel: {
      color: theme.colors.onSurfaceVariant,
      flexShrink: 0,
      marginRight: 8,
    },
    deviceInfoValue: {
      color: theme.colors.onSurface,
      flex: 1,
      textAlign: 'right',
      flexWrap: 'wrap',
    },
    headerRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      padding: 16,
    },
    headerContent: {
      flex: 1,
    },
    headerSummary: {
      color: theme.colors.onSurfaceVariant,
      marginTop: 4,
    },
    section: {
      marginVertical: 8,
    },
    sectionTitle: {
      color: theme.colors.primary,
      marginBottom: 8,
      textTransform: 'uppercase',
    },
  });
