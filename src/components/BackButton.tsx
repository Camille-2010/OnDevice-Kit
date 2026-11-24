import React, {useRef} from 'react';
import {StyleSheet, TouchableOpacity, Animated} from 'react-native';
import {AppIcon} from './AppIcon';

import {useTheme} from '../hooks';
import {motionSpring} from '../utils/disableMotion';
import {SPRING_DAMPED_DRAG} from '../theme/motion';
import {
  headerBg,
  HEADER_ICON_SIZE,
  HEADER_MODULE_SIZE,
  headerModuleRadius,
  headerTranslucent,
  solidCardMode,
  solidModuleBg,
  solidOutline,
} from '../theme/cards';

interface Props {
  onPress: () => void;
  /** 图标大小；默认 HEADER_ICON_SIZE+2（历史默认值），新页面应显式传 HEADER_ICON_SIZE 与统一顶栏一致 */
  iconSize?: number;
}

export const BackButton: React.FC<Props> = ({onPress, iconSize}) => {
  const theme = useTheme();
  const scale = useRef(new Animated.Value(1)).current;

  /**
   * ⚠️ 按压回弹必须关掉。之前只用 `{toValue}`，RN 的 Animated.spring
   * 会套默认 friction/tension（欠阻尼），松手时图标**弹过头再收回** ——
   * 用户点「返回」的第一眼看到的就是这一下，和页面转场叠在一起更像
   * 「整页回弹」。改用临界阻尼（dampingRatio 1.0），缩放到位即止。
   */
  const onPressIn = () => {
    motionSpring(scale, {
      toValue: 0.85,
      ...SPRING_DAMPED_DRAG,
      useNativeDriver: true,
    }).start();
  };
  const onPressOut = () => {
    motionSpring(scale, {
      toValue: 1,
      ...SPRING_DAMPED_DRAG,
      useNativeDriver: true,
    }).start();
  };

  return (
    <TouchableOpacity
      style={styles.btn}
      onPress={onPress}
      onPressIn={onPressIn}
      onPressOut={onPressOut}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel="返回">
      <Animated.View
        style={[
          styles.inner,
          {
            // 实底模式：返回按钮和主顶栏的设置/通知按钮用同一档「比顶栏亮」
            // 的实底 + 淡描边。沿用 headerBg 会和顶栏同色、直接融进去。
            backgroundColor: solidCardMode()
              ? solidModuleBg(theme)
              : headerTranslucent(theme, headerBg(theme)),
            borderColor: solidCardMode()
              ? solidOutline(theme)
              : theme.colors.outlineVariant,
            borderRadius: headerModuleRadius(),
            transform: [{scale}],
          },
        ]}>
        <AppIcon
          name="back"
          size={iconSize ?? HEADER_ICON_SIZE + 2}
          color={theme.colors.onSurface}
          strokeWidth={2}
        />
      </Animated.View>
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  btn: {
    width: HEADER_MODULE_SIZE,
    height: HEADER_MODULE_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  inner: {
    width: HEADER_MODULE_SIZE,
    height: HEADER_MODULE_SIZE,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
