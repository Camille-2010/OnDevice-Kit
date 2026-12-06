import React from 'react';
import {StyleSheet, TouchableOpacity, View} from 'react-native';
import {Icon, Text} from 'react-native-paper';

import {useTheme} from '../hooks';

/**
 * 本地 / 云端 分段切换胶囊。
 *
 * 与图像生成页顶栏的运行位置切换完全同款：灰底胶囊槽 + 两个 chip，
 * 选中项主色（theme.colors.primary）实心填充 + onPrimary 文字/图标。
 * 顺序固定为「本机在前、云端在后」—— 语音三页默认本地模式。
 *
 * 2026-12-04：供 生成语音 / 语音克隆 / 音色转换 三页使用，
 * 替换原先的 SurfaceCard 磨砂按钮（观感与图像生成统一）。
 */
export type RunMode = 'local' | 'cloud';

export const ModeToggle: React.FC<{
  mode: RunMode;
  onChange: (mode: RunMode) => void;
}> = ({mode, onChange}) => {
  const theme = useTheme();
  const styles = React.useMemo(() => createStyles(theme), [theme]);
  const local = mode === 'local';

  return (
    <View style={styles.switch}>
      <TouchableOpacity
        activeOpacity={0.8}
        style={[styles.chip, local && styles.chipActive]}
        onPress={() => onChange('local')}
        accessibilityRole="button"
        accessibilityState={{selected: local}}>
        <Icon
          source="cellphone"
          size={18}
          color={local ? theme.colors.onPrimary : theme.colors.onSurfaceVariant}
        />
        <Text
          style={[styles.text, local && styles.textActive]}
          numberOfLines={1}>
          本机
        </Text>
      </TouchableOpacity>
      <TouchableOpacity
        activeOpacity={0.8}
        style={[styles.chip, !local && styles.chipActive]}
        onPress={() => onChange('cloud')}
        accessibilityRole="button"
        accessibilityState={{selected: !local}}>
        <Icon
          source="cloud-outline"
          size={18}
          color={
            !local ? theme.colors.onPrimary : theme.colors.onSurfaceVariant
          }
        />
        <Text
          style={[styles.text, !local && styles.textActive]}
          numberOfLines={1}>
          云端
        </Text>
      </TouchableOpacity>
    </View>
  );
};

const createStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    switch: {
      flexDirection: 'row',
      alignItems: 'center',
      alignSelf: 'flex-start',
      gap: 2,
      padding: 3,
      borderRadius: 999,
      backgroundColor: theme.dark
        ? 'rgba(255,255,255,0.10)'
        : 'rgba(11,12,17,0.06)',
    },
    chip: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 8,
      borderRadius: 999,
    },
    chipActive: {backgroundColor: theme.colors.primary},
    text: {
      fontSize: 13.5,
      fontWeight: '700',
      color: theme.colors.onSurfaceVariant,
    },
    textActive: {color: theme.colors.onPrimary},
  });

export default ModeToggle;
