import React, {useEffect, useRef} from 'react';
import {Animated, StyleSheet, Text, View} from 'react-native';
import {Icon} from 'react-native-paper';

import {motionTiming} from '../utils/disableMotion';
import {useTheme} from '../hooks';

import {buttonRing} from '../theme/cards';

/**
 * 「展开 ⌄ / 收起 ⌃」磨砂玻璃小胶囊 —— 可折叠卡片头部的下拉提示。
 *
 * 收起态带轻微常亮呼吸（背景透明度 0.42→0.75 缓慢往复），提示可以点；
 * 展开态呼吸停住、恒定满亮。整颗胶囊是纯视觉件，点击由外层卡片头
 * （Pressable）接管，这里不加 touchable，避免嵌套手势冲突。
 */
interface Props {
  expanded: boolean;
}

export const ExpandPill: React.FC<Props> = ({expanded}) => {
  const theme = useTheme();

  // 呼吸灯已按用户要求移除（2026-11-08）：胶囊恒定磨砂底
  return (
    <View style={[styles.pill, {borderColor: buttonRing(theme)}]}>
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {backgroundColor: '#FFFFFF', borderRadius: 14, opacity: 0.42},
        ]}
      />
      <Text style={[styles.text, {color: theme.colors.onSurfaceVariant}]}>
        {expanded ? '收起' : '展开'}
      </Text>
      <Icon
        source={expanded ? 'chevron-up' : 'chevron-down'}
        size={14}
        color={theme.colors.onSurfaceVariant}
      />
    </View>
  );
};

/**
 * 分段线性呼吸循环：慢起 → 匀速 → 慢收（再镜像收回）。
 * RN 0.82 新架构下 Animated.timing 的 easing 与 useNativeDriver:true
 * 不兼容（见 GlassSheen 注释），用分段线性逼近 inOut(cubic)。
 * 比单段 inOut(quad) 更绵密：两端各多一段减速带，明暗过渡更自然。
 */
export function startBreathLoop(value: Animated.Value): {
  stop: () => void;
} {
  const ramp = (to: number, totalMs: number, fromRatio: number) => {
    const steps = [
      motionTiming(value, {
        toValue: to * 0.35 + fromRatio * 0.65,
        duration: Math.round(totalMs * 0.3),
        useNativeDriver: true,
      }),
      motionTiming(value, {
        toValue: to * 0.75 + fromRatio * 0.25,
        duration: Math.round(totalMs * 0.4),
        useNativeDriver: true,
      }),
      motionTiming(value, {
        toValue: to,
        duration: Math.round(totalMs * 0.3),
        useNativeDriver: true,
      }),
    ];
    return steps;
  };
  const up = ramp(1, 2600, 0);
  const down = ramp(0, 2600, 1);
  const loop = Animated.loop(Animated.sequence([...up, ...down]));
  loop.start();
  return {stop: () => loop.stop()};
}

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderRadius: 14,
    borderWidth: 1,
    overflow: 'hidden',
  },
  text: {
    fontSize: 12,
    fontWeight: '700',
  },
});

/**
 * 整卡呼吸光晕：收起态时整张卡片以主色调低透明度缓慢明灭，
 * 提示「这里面还能展开」。纯覆盖层（pointerEvents none），
 * 点击、布局都不受影响；展开态自动定格到 0。
 * radius 要传宿主卡片的圆角，光晕才不会溢出圆角外。
 */
interface BreathGlowProps {
  /** true = 呼吸；false = 定格熄灭。 */
  active: boolean;
  /** 跟宿主卡片一致的圆角。 */
  radius: number;
}

export const BreathGlow: React.FC<BreathGlowProps> = ({active, radius}) => {
  const theme = useTheme();
  const breath = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!active) {
      breath.stopAnimation();
      Animated.timing(breath, {
        toValue: 0,
        duration: 300,
        useNativeDriver: true,
      }).start();
      return;
    }
    const loop = startBreathLoop(breath);
    return () => loop.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          borderRadius: radius,
          // 白色加亮层：整卡「变亮」，不是主色染色（主色盖在浅色卡上会发暗）
          backgroundColor: '#FFFFFF',
          opacity: breath.interpolate({
            inputRange: [0, 1],
            outputRange: [0, theme.dark ? 0.3 : 0.35],
          }),
        },
      ]}
    />
  );
};

export default ExpandPill;
