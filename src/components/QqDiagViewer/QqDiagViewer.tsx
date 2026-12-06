/**
 * QQ 机器人「一键自检」结果弹窗。
 *
 * 用独立 Modal 而非嵌在页面 ScrollView 里：页面本身是大 ScrollView，
 * 内层再套滚动会手势冲突。自检结果最多 7 步，一屏基本能放下。
 */
import * as React from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import {useTheme} from '../../hooks';
import {AppIcon} from '../AppIcon';
import {cardBg, cardRadius} from '../../theme/cards';
import type {QqDiagStep} from '../../store/QqBotStore';

interface Props {
  visible: boolean;
  onClose: () => void;
  steps: QqDiagStep[];
  running: boolean;
}

const QqDiagViewer: React.FC<Props> = ({visible, onClose, steps, running}) => {
  const theme = useTheme();
  const styles = React.useMemo(() => createStyles(theme), [theme]);
  const passed = steps.filter(s => s.ok).length;
  const allOk = steps.length > 0 && passed === steps.length;

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent
      onRequestClose={onClose}>
      <View style={styles.mask}>
        <View style={styles.sheet}>
          <View style={styles.head}>
            <AppIcon name="check" size={18} color={theme.colors.primary} />
            <Text style={styles.title}>一键自检</Text>
            <Pressable style={styles.close} onPress={onClose}>
              <Text style={styles.closeText}>关闭</Text>
            </Pressable>
          </View>

          <Text style={styles.summary}>
            {running
              ? '正在检查…'
              : steps.length === 0
                ? '还没检查过'
                : allOk
                  ? `全过了（${passed}/${steps.length}），可以用`
                  : `${passed}/${steps.length} 项通过，标红的就是卡住的地方`}
          </Text>

          <ScrollView style={styles.list}>
            {steps.map((s, i) => (
              <View key={s.key} style={styles.row}>
                <View
                  style={[styles.dot, s.ok ? styles.dotOk : styles.dotBad]}>
                  <Text style={styles.dotText}>{s.ok ? '✓' : '✕'}</Text>
                </View>
                <View style={styles.rowBody}>
                  <Text style={styles.rowStep}>
                    {i + 1}. {s.step}
                  </Text>
                  <Text style={[styles.rowDetail, !s.ok && styles.detailBad]}>
                    {s.detail}
                  </Text>
                </View>
              </View>
            ))}
            {running && steps.length === 0 ? (
              <Text style={styles.hint}>检查安装包 → 环境 → 会话 → 登录 → 连接 → 大脑…</Text>
            ) : null}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

const createStyles = (theme: ReturnType<typeof useTheme>) =>
  StyleSheet.create({
    mask: {
      flex: 1,
      backgroundColor: 'rgba(0,0,0,0.55)',
      alignItems: 'center',
      justifyContent: 'center',
      padding: 20,
    },
    sheet: {
      width: '100%',
      maxHeight: '85%',
      borderRadius: cardRadius(),
      backgroundColor: cardBg(theme),
      padding: 16,
    },
    head: {flexDirection: 'row', alignItems: 'center', gap: 8},
    title: {
      flex: 1,
      fontSize: 16,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    close: {paddingHorizontal: 6, paddingVertical: 4},
    closeText: {fontSize: 13, color: theme.colors.primary},
    summary: {
      fontSize: 12.5,
      color: theme.colors.onSurfaceVariant,
      marginTop: 10,
      marginBottom: 12,
      lineHeight: 18,
    },
    list: {maxHeight: 460},
    row: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 10,
      paddingVertical: 10,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.colors.outlineVariant,
    },
    dot: {
      width: 22,
      height: 22,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
      marginTop: 1,
    },
    dotOk: {backgroundColor: theme.colors.primary},
    dotBad: {backgroundColor: theme.colors.error},
    dotText: {fontSize: 13, fontWeight: '700', color: '#FFFFFF'},
    rowBody: {flex: 1},
    rowStep: {
      fontSize: 13.5,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    rowDetail: {
      fontSize: 11.5,
      color: theme.colors.onSurfaceVariant,
      lineHeight: 17,
      marginTop: 3,
    },
    detailBad: {color: theme.colors.error},
    hint: {
      fontSize: 11.5,
      color: theme.colors.onSurfaceVariant,
      marginTop: 12,
    },
  });

export default QqDiagViewer;
