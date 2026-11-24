import React from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import {observer} from 'mobx-react';

import {uiStore} from '../../store';
import {motionSpring} from '../../utils/disableMotion';
import {PRESS_SCALE, SPRING_PRESS} from '../../theme/motion';

interface Props {
  onPress?: () => void;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * 可点击元素的「按住放大、松手回弹」包裹层，行为与 GlassButton 的按压反馈一致
 * （仅液态玻璃风格下生效，其余风格零动画）。
 *
 * 为什么需要：分段选择器 / 模型列表项 / 摘要小卡等是裸 Pressable，不走
 * GlassButton，液态玻璃下点了没有放大反馈，和按钮手感不一致。这里补齐。
 *
 * 布局处理照搬 GlassButton：flex / 尺寸 / 外边距等「布局属性」挂外层壳，
 * 视觉样式（底色 / 描边 / 内边距）留在内层 Pressable —— 否则并排的等分按钮
 * 会被外层壳挤小、整行卡片会塌成内容宽度。
 */
export const PressScale: React.FC<Props> = observer(
  ({onPress, disabled, style, children}) => {
    const glassOn = uiStore.themeStyle === 'liquid-glass';
    const press = React.useRef(new Animated.Value(0)).current;
    const animate = (to: number) => {
      if (!glassOn) {
        return;
      }
      motionSpring(press, {
        toValue: to,
        ...SPRING_PRESS,
        useNativeDriver: true,
      }).start();
    };
    const scale = press.interpolate({
      inputRange: [0, 1],
      outputRange: [1, PRESS_SCALE],
    });

    const flat = (StyleSheet.flatten([style]) ?? {}) as ViewStyle;
    const isFlex =
      flat.flex !== undefined ||
      flat.flexGrow !== undefined ||
      flat.flexBasis !== undefined;

    const {
      flex,
      flexGrow,
      flexShrink,
      flexBasis,
      alignSelf,
      width,
      height,
      minWidth,
      minHeight,
      maxWidth,
      maxHeight,
      margin,
      marginTop,
      marginBottom,
      marginLeft,
      marginRight,
      marginHorizontal,
      marginVertical,
      position,
      top,
      bottom,
      left,
      right,
      zIndex,
      ...innerStyle
    } = flat;

    const outerLayout: ViewStyle = isFlex
      ? {
          flex,
          flexGrow,
          flexShrink,
          flexBasis,
          alignSelf,
          width,
          height,
          minWidth,
          minHeight,
          maxWidth,
          maxHeight,
          margin,
          marginTop,
          marginBottom,
          marginLeft,
          marginRight,
          marginHorizontal,
          marginVertical,
          position,
          top,
          bottom,
          left,
          right,
          zIndex,
        }
      : {
          alignSelf,
          width,
          height,
          margin,
          marginTop,
          marginBottom,
          marginLeft,
          marginRight,
          marginHorizontal,
          marginVertical,
        };

    return (
      <Animated.View style={[outerLayout, {transform: [{scale}]}]}>
        <Pressable
          onPress={onPress}
          disabled={disabled}
          onPressIn={() => animate(1)}
          onPressOut={() => animate(0)}
          style={[
            innerStyle,
            isFlex ? localStyles.fillGrow : localStyles.fillStretch,
          ]}>
          {children}
        </Pressable>
      </Animated.View>
    );
  },
);

const localStyles = StyleSheet.create({
  fillGrow: {flexGrow: 1},
  fillStretch: {alignSelf: 'stretch'},
});

export default PressScale;
