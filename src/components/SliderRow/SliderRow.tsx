import React from 'react';
import {StyleSheet, View} from 'react-native';
import {Text} from 'react-native-paper';

import {useTheme} from '../../hooks';
import {cardRadius, sectionAccent} from '../../theme/cards';
import {SurfaceCard} from '../GlassSurface';
import {PillLabel} from '../PillLabel';

const SLIDER_THUMB_SIZE = 22;
const SLIDER_TRACK_HEIGHT = 8;

export interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onValue: (v: number) => void;
  stepText?: string;
  /** 测试定位用（挂到手势响应层）。 */
  testID?: string;
  /** 不套自身玻璃卡（用于已在卡片内的场景，避免双层卡）。 */
  noCard?: boolean;
  /** 自定义右侧数值显示（如带单位 "512 MiB"）；缺省显示原始数字。 */
  formatValue?: (v: number) => string;
  /** 禁用拖动（如处理中）。禁用时半透明且不响应手势。 */
  disabled?: boolean;
}

/**
 * 自绘滑块行（与图像生成页的设置滑杆同一套视觉）：
 * 玻璃卡片 + 蓝竖杠标题 + 右侧数值 + 自绘轨道/圆点 + 底部小字胶囊。
 * 手势做方向判定：竖着划页面时交给父级 ScrollView，横向才拖滑块。
 */
export const SliderRow: React.FC<SliderRowProps> = ({
  label,
  value,
  min,
  max,
  step,
  onValue,
  stepText,
  testID,
  noCard = false,
  formatValue,
  disabled = false,
}) => {
  const theme = useTheme();
  const styles = React.useMemo(() => createStyles(theme), [theme]);

  const [local, setLocal] = React.useState(value);
  // 最新值放 ref 里给松手时读：写 store 必须发生在事件回调里，
  // 绝不能塞进 setState 的 updater（updater 在渲染阶段执行）。
  const localRef = React.useRef(value);
  localRef.current = local;
  const [trackW, setTrackW] = React.useState(0);
  const trackWRef = React.useRef(0);
  trackWRef.current = trackW;
  // 外部 value 变了（store 被别处改动）要同步回本地
  React.useEffect(() => {
    setLocal(value);
    localRef.current = value;
  }, [value]);

  const pct = max > min ? (local - min) / (max - min) : 0;
  const width = trackW;
  const [dragging, setDragging] = React.useState(false);

  const startXRef = React.useRef(0);
  const startYRef = React.useRef(0);
  const horizontalRef = React.useRef(false);

  const applyFromX = (x: number) => {
    const w = trackWRef.current;
    if (w <= 0) {
      return;
    }
    const ratio = Math.min(1, Math.max(0, (x - SLIDER_THUMB_SIZE / 2) / w));
    const raw = min + ratio * (max - min);
    const snapped = step > 0 ? Math.round(raw / step) * step : raw;
    const next = Math.min(max, Math.max(min, Number(snapped.toFixed(4))));
    localRef.current = next;
    setLocal(next);
  };

  const body = (
    <>
      <View style={styles.sliderHeader}>
        <View style={styles.sliderLabelWrap}>
          <View
            style={[styles.sliderBar, {backgroundColor: sectionAccent()}]}
          />
          <Text style={styles.sliderLabel}>{label}</Text>
        </View>
        <Text style={styles.sliderValue}>
          {formatValue ? formatValue(local) : local}
        </Text>
      </View>
      <View
        testID={testID}
        style={styles.sliderHit}
        onLayout={e => {
          setTrackW(e.nativeEvent.layout.width);
        }}
        onStartShouldSetResponder={() => !disabled}
        onMoveShouldSetResponder={() => !disabled}
        onResponderTerminationRequest={() => true}
        onResponderGrant={e => {
          startXRef.current = e.nativeEvent.locationX;
          startYRef.current = e.nativeEvent.locationY;
          horizontalRef.current = false;
        }}
        onResponderMove={e => {
          if (!horizontalRef.current) {
            const dx = e.nativeEvent.locationX - startXRef.current;
            const dy = e.nativeEvent.locationY - startYRef.current;
            if (Math.abs(dx) <= 6 || Math.abs(dx) <= Math.abs(dy)) {
              return;
            }
            horizontalRef.current = true;
            setDragging(true);
          }
          applyFromX(e.nativeEvent.locationX);
        }}
        onResponderRelease={() => {
          setDragging(false);
          if (!horizontalRef.current) {
            applyFromX(startXRef.current);
          }
          onValue(localRef.current);
        }}
        onResponderTerminate={() => {
          setDragging(false);
          if (horizontalRef.current) {
            onValue(localRef.current);
          }
          horizontalRef.current = false;
        }}>
        <View style={styles.sliderTrackBg} />
        <View
          style={[
            styles.sliderTrackFill,
            {width: `${Math.round(pct * 1000) / 10}%`},
          ]}
        />
        <View
          pointerEvents="none"
          style={[
            styles.sliderThumb,
            dragging ? styles.sliderThumbActive : null,
            {
              left: Math.max(
                0,
                Math.min(
                  width - SLIDER_THUMB_SIZE,
                  pct * width - SLIDER_THUMB_SIZE / 2,
                ),
              ),
            },
          ]}
        />
      </View>
      {stepText ? (
        <PillLabel style={styles.sliderHintPill} radius={11} rimWidth={1.4}>
          <Text style={styles.sliderHint}>{stepText}</Text>
        </PillLabel>
      ) : null}
    </>
  );

  if (noCard) {
    return (
      <View style={[styles.plainRow, disabled ? styles.sliderDisabled : null]}>
        {body}
      </View>
    );
  }
  return (
    <SurfaceCard
      style={[styles.sliderRow, disabled ? styles.sliderDisabled : null]}
      tintOpacity={0.28}
      rimWidth={1.6}>
      {body}
    </SurfaceCard>
  );
};

const createStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    sliderRow: {
      paddingVertical: 7,
      paddingHorizontal: 10,
      marginBottom: 14,
      borderRadius: cardRadius(),
      backgroundColor: theme.colors.background,
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
    },
    sliderDisabled: {opacity: 0.5},
    plainRow: {
      paddingVertical: 4,
      marginBottom: 6,
    },
    sliderHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: -4,
      marginHorizontal: 6,
    },
    sliderLabel: {
      fontSize: 15,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    sliderLabelWrap: {
      flexDirection: 'row',
      alignItems: 'center',
      flexShrink: 1,
    },
    sliderBar: {width: 4, height: 14, borderRadius: 2, marginRight: 7},
    sliderValue: {fontSize: 15, fontWeight: '800', color: theme.colors.primary},
    sliderHit: {
      height: 38,
      justifyContent: 'center',
    },
    sliderTrackBg: {
      height: SLIDER_TRACK_HEIGHT,
      borderRadius: SLIDER_TRACK_HEIGHT / 2,
      backgroundColor: theme.colors.outlineVariant,
    },
    sliderTrackFill: {
      position: 'absolute',
      height: SLIDER_TRACK_HEIGHT,
      borderRadius: SLIDER_TRACK_HEIGHT / 2,
      backgroundColor: theme.colors.primary,
    },
    sliderThumb: {
      position: 'absolute',
      width: SLIDER_THUMB_SIZE,
      height: SLIDER_THUMB_SIZE,
      borderRadius: SLIDER_THUMB_SIZE / 2,
      backgroundColor: theme.dark ? '#E2E8F0' : '#FFFFFF',
      borderWidth: 2.5,
      borderColor: theme.colors.primary,
      shadowColor: '#000',
      shadowOpacity: 0.18,
      shadowRadius: 4,
      shadowOffset: {width: 0, height: 2},
      elevation: 3,
    },
    sliderThumbActive: {
      transform: [{scale: 1.12}],
      shadowOpacity: 0.28,
      elevation: 6,
    },
    sliderHint: {
      fontSize: 11,
      fontWeight: '500',
      color: theme.colors.onSurfaceVariant,
    },
    sliderHintPill: {
      alignSelf: 'flex-start',
      marginTop: 6,
      marginHorizontal: 6,
    },
  });

export default SliderRow;
