/**
 * QQ 机器人日志全屏查看器（bottom sheet）。
 *
 * 为什么用独立 Modal 而不是嵌在页面里的 ScrollView：
 * 页面本身是一个大 ScrollView，内层再套日志 ScrollView 时，真机上嵌套滚动
 * 手势冲突、scrollToEnd 落空，导致「翻不动 / 不显示最新」。这里用一层独立的
 * 全屏 ScrollView，滚动和自动定位到最新都稳定。
 *
 * 动画：打开时 sheet 从底部滑上来、背景淡入；关闭时反向滑下去、背景淡出，
 * 动画结束才真正卸载。Modal 自身用 animationType="none"，位移交给 Animated。
 *
 * 行为：打开即停在最新一条；用户上翻看旧日志时，新日志进来不会把视线拉回底部。
 */

import * as React from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type {NativeScrollEvent, NativeSyntheticEvent} from 'react-native';

import {useTheme} from '../../hooks';
import {AppIcon} from '../AppIcon';
import type {BridgeLog} from '../../services/qqbot/bridge';

interface QqLogViewerProps {
  visible: boolean;
  onClose: () => void;
  logs: BridgeLog[];
  title: string;
  onExport: () => void;
  onClear: () => void;
}

const SCREEN_HEIGHT = Dimensions.get('window').height;
const SLIDE_DURATION = 280;
const FADE_DURATION = 220;

const QqLogViewer: React.FC<QqLogViewerProps> = ({
  visible,
  onClose,
  logs,
  title,
  onExport,
  onClear,
}) => {
  const theme = useTheme();
  const styles = React.useMemo(() => createStyles(theme), [theme]);
  const scrollRef = React.useRef<ScrollView>(null);
  /** 用户是否停在底部：贴底时新日志自动跟进，翻旧日志时不打扰。 */
  const atBottom = React.useRef(true);
  /** 位移：SCREEN_HEIGHT=完全在屏幕下方，0=就位。 */
  const slide = React.useRef(new Animated.Value(SCREEN_HEIGHT)).current;
  /** 背景透明度。 */
  const fade = React.useRef(new Animated.Value(0)).current;
  /** 关闭动画是否在播，防重复触发。 */
  const closing = React.useRef(false);

  const toLatest = React.useCallback(() => {
    atBottom.current = true;
    const go = () => scrollRef.current?.scrollToEnd({animated: false});
    go();
    setTimeout(go, 80);
  }, []);

  // 打开：先复位到屏幕下方，再滑上来 + 背景淡入；动画结束定位到最新。
  React.useEffect(() => {
    if (!visible) {
      return;
    }
    closing.current = false;
    slide.setValue(SCREEN_HEIGHT);
    fade.setValue(0);
    Animated.parallel([
      Animated.timing(slide, {
        toValue: 0,
        duration: SLIDE_DURATION,
        useNativeDriver: true,
        easing: Easing.out(Easing.cubic),
      }),
      Animated.timing(fade, {
        toValue: 1,
        duration: FADE_DURATION,
        useNativeDriver: true,
      }),
    ]).start(toLatest);
  }, [visible, slide, fade, toLatest]);

  // 关闭：往下滑 + 背景淡出，动画结束才通知外部卸载。
  const animateClose = React.useCallback(() => {
    if (closing.current) {
      return;
    }
    closing.current = true;
    Animated.parallel([
      Animated.timing(slide, {
        toValue: SCREEN_HEIGHT,
        duration: SLIDE_DURATION,
        useNativeDriver: true,
        easing: Easing.in(Easing.cubic),
      }),
      Animated.timing(fade, {
        toValue: 0,
        duration: FADE_DURATION,
        useNativeDriver: true,
      }),
    ]).start(onClose);
  }, [onClose, slide, fade]);

  // 内容尺寸变化（含首次从空→有日志）：贴底时立即跟到最新。
  const onContentSizeChange = React.useCallback(() => {
    if (atBottom.current) {
      scrollRef.current?.scrollToEnd({animated: false});
    }
  }, []);

  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    const {contentOffset, contentSize, layoutMeasurement} = e.nativeEvent;
    atBottom.current =
      contentSize.height - layoutMeasurement.height - contentOffset.y < 40;
  };

  const tone = (level: BridgeLog['level']) =>
    level === 'error'
      ? styles.logError
      : level === 'warn'
        ? styles.logWarn
        : level === 'ok'
          ? styles.logOk
          : styles.logLine;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="none"
      onRequestClose={animateClose}
      statusBarTranslucent>
      <View style={styles.root} pointerEvents="box-none">
        <Animated.View
          style={[styles.backdrop, {opacity: fade}]}>
          <Pressable style={styles.backdropBtn} onPress={animateClose} />
        </Animated.View>
        <Animated.View
          style={[styles.sheet, {transform: [{translateY: slide}]}]}>
          <View style={styles.header}>
            <Pressable onPress={animateClose} style={styles.closeBtn}>
              <AppIcon name="back" size={20} color={theme.colors.onSurface} />
            </Pressable>
            <View style={styles.headerTitle}>
              <Text style={styles.title}>{title}</Text>
              <Text style={styles.count}>共 {logs.length} 条</Text>
            </View>
            <Pressable onPress={onExport} style={styles.headAction}>
              <Text style={styles.headActionText}>导出</Text>
            </Pressable>
            <Pressable onPress={onClear} style={styles.headAction}>
              <Text style={styles.headActionText}>清空</Text>
            </Pressable>
          </View>

          <ScrollView
            ref={scrollRef}
            style={styles.logScroll}
            contentContainerStyle={styles.logContent}
            onScroll={onScroll}
            onContentSizeChange={onContentSizeChange}
            scrollEventThrottle={100}>
            {logs.length === 0 ? (
              <Text style={styles.empty}>暂无日志</Text>
            ) : (
              <>
                {logs.map((log, i) => (
                  <Text key={`${log.at}-${i}`} style={[styles.logLine, tone(log.level)]}>
                    {new Date(log.at).toLocaleTimeString('zh-CN', {hour12: false})}{' '}
                    {log.text}
                  </Text>
                ))}
                <Text style={styles.tail}>— 以上为全部日志 —</Text>
              </>
            )}
          </ScrollView>
        </Animated.View>
      </View>
    </Modal>
  );
};

const createStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    root: {flex: 1},
    backdrop: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: 'rgba(0,0,0,0.6)',
    },
    backdropBtn: {flex: 1},
    sheet: {
      position: 'absolute',
      top: 48,
      left: 0,
      right: 0,
      bottom: 0,
      backgroundColor: theme.colors.surface,
      borderTopLeftRadius: 18,
      borderTopRightRadius: 18,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingHorizontal: 14,
      paddingVertical: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.outlineVariant,
    },
    closeBtn: {padding: 4},
    headerTitle: {flex: 1},
    title: {fontSize: 15, fontWeight: '700', color: theme.colors.onSurface},
    count: {fontSize: 11, color: theme.colors.onSurfaceVariant, marginTop: 2},
    headAction: {paddingHorizontal: 8, paddingVertical: 4},
    headActionText: {fontSize: 12.5, color: theme.colors.primary},
    logScroll: {flex: 1},
    logContent: {padding: 14},
    logLine: {
      fontSize: 12,
      color: theme.colors.onSurface,
      lineHeight: 20,
      marginBottom: 4,
    },
    logError: {color: theme.colors.error},
    logWarn: {color: '#E8A33D'},
    logOk: {color: theme.colors.primary},
    empty: {
      fontSize: 13,
      color: theme.colors.onSurfaceVariant,
      textAlign: 'center',
      marginTop: 40,
    },
    tail: {
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      textAlign: 'center',
      marginTop: 14,
      opacity: 0.7,
    },
  });

export default QqLogViewer;
