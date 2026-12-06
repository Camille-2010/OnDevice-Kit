import React from 'react';
import {
  Alert,
  Dimensions,
  Image,
  Linking,
  Modal,
  Platform,
  StyleSheet,
  ToastAndroid,
  TouchableOpacity,
  View,
} from 'react-native';
import {Text, useTheme} from 'react-native-paper';
import type {MD3Theme} from 'react-native-paper';
import Clipboard from '@react-native-clipboard/clipboard';

import {uiStore} from '../../store';
import {SurfaceCard} from '../GlassSurface';
import {dialogGlassTint} from '../../theme/cards';
import {useTheme as useAppTheme} from '../../hooks';
import {useImageRetry} from '../../hooks/useImageRetry';

const QR_SOURCE = require('../../assets/images/qq-group-qrcode.png');
// 二维码展示边长：屏幕宽的 72%，上限 300，保证大屏不空旷、小屏不溢出
const QR_SIZE = Math.min(
  300,
  Math.round(Dimensions.get('window').width * 0.72),
);
const GROUP_NAME = 'OnDev Kit 测试群';
const GROUP_NUMBER = '1135341430';
// QQ 加群 deep link：打开 QQ 的群资料卡（card_type=group）
const QQ_GROUP_LINK =
  'mqqapi://card/show_pslcard?src_type=internal&version=1&card_type=group&source=qrcode&uin=' +
  GROUP_NUMBER;

interface QQGroupModalProps {
  visible: boolean;
  onClose: () => void;
}

/**
 * QQ 群二维码弹窗：
 * 居中玻璃卡片 + 群二维码大图；短按图片唤起 QQ 打开群资料卡，长按复制群号；
 * 未装 QQ / 唤起失败时提供「复制群号」兜底。
 */
export const QQGroupModal: React.FC<QQGroupModalProps> = ({
  visible,
  onClose,
}) => {
  const theme = useTheme();
  const appTheme = useAppTheme();
  // 液态玻璃：实底让位给垫在下面的磨砂 SurfaceCard（与 RenameModal 同套路）
  const glassOn = uiStore?.themeStyle === 'liquid-glass';
  const styles = React.useMemo(() => createStyles(theme), [theme]);

  /**
   * 2026-12-02：群二维码是裸 `<Image>`，内存压力下 Fresco 静默丢请求会一直
   * 空白 —— 用户就没法扫码加群了。接上通用自愈（见 hooks/useImageRetry）。
   */
  const qrRetry = useImageRetry();

  /** 长按二维码：复制群号并给轻量反馈，不弹二次对话框打断操作 */
  const copyGroupNumber = () => {
    Clipboard.setString(GROUP_NUMBER);
    if (Platform.OS === 'android') {
      ToastAndroid.show(`群号 ${GROUP_NUMBER} 已复制`, ToastAndroid.SHORT);
    } else {
      Alert.alert('已复制', `群号 ${GROUP_NUMBER} 已复制到剪贴板`);
    }
  };

  const openQQGroup = async () => {
    try {
      await Linking.openURL(QQ_GROUP_LINK);
    } catch {
      // 未安装 QQ 或 ROM 拦截了 scheme：给复制群号兜底
      Alert.alert(
        '未能打开 QQ',
        `请确认已安装 QQ；也可以复制群号 ${GROUP_NUMBER} 后到 QQ 中搜索加群。`,
        [
          {text: '取消', style: 'cancel'},
          {text: '复制群号', onPress: copyGroupNumber},
        ],
      );
    }
  };

  return (
    <Modal
      transparent
      visible={visible}
      onRequestClose={onClose}
      animationType="fade">
      <View style={styles.overlay}>
        {/* 背景遮罩：点这里才关闭；卡片是同级兄弟节点，点卡片不会误关 */}
        <TouchableOpacity
          style={StyleSheet.absoluteFill}
          activeOpacity={1}
          onPress={onClose}
        />
        <View style={[styles.card, glassOn && styles.cardGlass]}>
          {glassOn ? (
            <View pointerEvents="none" style={styles.glassFill}>
              <SurfaceCard
                style={StyleSheet.absoluteFill}
                tint={dialogGlassTint(appTheme)}
                tintOpacity={0.34}
                blur
                blurAmount={50}
                blurRounds={6}
                forceFrosted
              />
            </View>
          ) : null}
          <Text style={styles.title}>加入 QQ 交流群</Text>
          {/* 短按直接跳 QQ；长按复制群号。RN 的 Pressability 会吞掉长按后的 onPress，不会两个都触发 */}
          <TouchableOpacity
            activeOpacity={0.9}
            onPress={openQQGroup}
            onLongPress={copyGroupNumber}
            accessibilityRole="button"
            accessibilityLabel="点按跳转 QQ 加群，长按复制群号"
            style={styles.qrWrap}>
            <Image
              // attempt 拼进 key：值变化 = 重新挂载 = 重新发一次请求
              key={`qr-${qrRetry.attempt}`}
              source={QR_SOURCE}
              style={styles.qrImage}
              onLoad={qrRetry.onLoad}
              onError={qrRetry.onError}
            />
          </TouchableOpacity>
          <Text style={styles.groupName}>{GROUP_NAME}</Text>
          <Text style={styles.groupNumber}>群号：{GROUP_NUMBER}</Text>
          <Text style={styles.hint}>点按二维码跳转 QQ 加群 · 长按复制群号</Text>
        </View>
      </View>
    </Modal>
  );
};

const createStyles = (theme: MD3Theme) =>
  StyleSheet.create({
    overlay: {
      flex: 1,
      justifyContent: 'center',
      alignItems: 'center',
      backgroundColor: 'rgba(0, 0, 0, 0.5)',
    },
    card: {
      width: '90%',
      maxWidth: 420,
      backgroundColor: theme.colors.surface,
      borderRadius: 32,
      overflow: 'hidden',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.dark
        ? theme.colors.outline + '50'
        : theme.colors.outline + '30',
    },
    qrWrap: {
      marginTop: 16,
      marginBottom: 4,
      alignSelf: 'center',
      borderRadius: 24,
      overflow: 'hidden',
      backgroundColor: '#FFFFFF',
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.dark ? '#00000020' : '#00000012',
    },
    qrImage: {
      width: QR_SIZE,
      height: QR_SIZE,
      resizeMode: 'cover',
    },
    title: {
      marginTop: 22,
      fontSize: 19,
      fontWeight: '600',
      color: theme.colors.onSurface,
      textAlign: 'center',
    },
    groupName: {
      marginTop: 14,
      fontSize: 17,
      fontWeight: '600',
      color: theme.colors.onSurface,
      textAlign: 'center',
    },
    groupNumber: {
      marginTop: 3,
      fontSize: 14,
      color: theme.colors.onSurfaceVariant,
      textAlign: 'center',
    },
    hint: {
      marginTop: 12,
      marginBottom: 22,
      fontSize: 13,
      color: theme.colors.onSurfaceVariant,
      textAlign: 'center',
    },
    // 液态玻璃模式：实底让给垫在下面的磨砂 SurfaceCard
    cardGlass: {
      backgroundColor: 'transparent',
      borderWidth: 0,
    },
    glassFill: {
      ...StyleSheet.absoluteFillObject,
      borderRadius: 32,
    },
  });
