import React from 'react';
import {View, ScrollView, ToastAndroid, Platform, Alert} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {Text, IconButton} from 'react-native-paper';
import {observer} from 'mobx-react';
// DrawerActions 在 v7 里改由 @react-navigation/native 转发（native -> core ->
// routers），@react-navigation/drawer 已不再导出它。从这里导入否则运行时是
// undefined，点顶栏菜单按钮会抛 "Cannot read property 'openDrawer' of
// undefined"（与 BenchmarkScreen 的写法保持一致）。
import {DrawerActions, useNavigation} from '@react-navigation/native';
import Clipboard from '@react-native-clipboard/clipboard';

import {useTheme} from '../../hooks';
import {uiStore} from '../../store';
import {cardRadius} from '../../theme/cards';
import {createStyles} from './styles';
import {SurfaceCard} from '../../components/GlassSurface';
import {SubHeader} from '../../components/SubHeader';
import {GlassButton as Button} from '../../components/GlassButton';
import {QQGroupModal} from '../../components/QQGroupModal';
import {
  buildDiagnosticReport,
  clearDiagnosticLog,
  getDiagnosticEntries,
  setDiagnosticContext,
} from '../../utils/diagnosticLog';

/**
 * 「问题反馈」页（面向用户）。
 *
 * 安全边界（改动前必读）：
 *   · 这里只提供「生成 / 复制 / 清空」诊断报告的能力；
 *   · 报告内容由 `utils/diagnosticLog` 的白名单与净化规则产出，
 *     本页不读取 store、模型、文件系统或网络配置，也不做任何 dump；
 *   · 原来的数据库查看器 / 补全测试 / 重置迁移属于内部调试能力，
 *     已从本页移除，不对用户暴露。
 */
const FeedbackScreen: React.FC = () => {
  const navigation = useNavigation();
  const theme = useTheme();
  // themeStyle 不进 useTheme 缓存键，显式传，切风格才会重算样式
  const styles = createStyles(theme, uiStore.themeStyle);
  const radius = cardRadius();
  const words = uiStore.l10n.components.feedback;

  const [report, setReport] = React.useState('');
  const [counts, setCounts] = React.useState({total: 0, errors: 0, warnings: 0});
  const [qqVisible, setQqVisible] = React.useState(false);

  const refreshCounts = React.useCallback(() => {
    const entries = getDiagnosticEntries();
    const errors = entries.filter(e => e.level === 'error').length;
    setCounts({total: entries.length, errors, warnings: entries.length - errors});
  }, []);

  React.useEffect(() => {
    refreshCounts();
    // 先记录环境信息，再生成，避免报告里界面风格为未知
    setDiagnosticContext('theme', String(uiStore.themeStyle));
    // 进入页面立即生成一次，避免用户看到空预览以为「没有问题」
    setReport(buildDiagnosticReport());

    // 从其它页返回时刷新，保证抓到最新日志
    const unsubscribe = navigation.addListener('focus', () => {
      refreshCounts();
      setDiagnosticContext('theme', String(uiStore.themeStyle));
      setReport(buildDiagnosticReport());
    });
    return unsubscribe;
  }, [navigation, refreshCounts]);

  const generate = () => {
    setDiagnosticContext('theme', String(uiStore.themeStyle));
    setReport(buildDiagnosticReport());
    refreshCounts();
  };

  const copy = () => {
    const text = report || buildDiagnosticReport();
    if (!report) {
      setReport(text);
    }
    Clipboard.setString(text);
    if (Platform.OS === 'android') {
      ToastAndroid.show(words.copied, ToastAndroid.SHORT);
    } else {
      Alert.alert(words.copied);
    }
  };

  const clear = () => {
    clearDiagnosticLog();
    setReport('');
    refreshCounts();
    if (Platform.OS === 'android') {
      ToastAndroid.show(words.cleared, ToastAndroid.SHORT);
    } else {
      Alert.alert(words.cleared);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <SubHeader
        title={words.title}
        right={
          <IconButton
            icon="menu"
            size={22}
            iconColor={theme.colors.onSurface}
            onPress={() => navigation.dispatch(DrawerActions.openDrawer())}
            accessibilityLabel="打开侧边栏"
          />
        }
      />
      <ScrollView
        style={styles.scrollView}
        contentContainerStyle={styles.content}>
        {/* 说明 */}
        <SurfaceCard elevation={1} radius={radius} style={styles.card}>
          <View style={styles.cardInner}>
            <Text variant="titleMedium" style={styles.cardTitle}>
              {words.introTitle}
            </Text>
            <Text variant="bodyMedium" style={styles.description}>
              {words.intro}
            </Text>
          </View>
        </SurfaceCard>

        {/* 收集范围：明示会收什么、绝不收什么 */}
        <SurfaceCard elevation={1} radius={radius} style={styles.card}>
          <View style={styles.cardInner}>
            <Text variant="titleSmall" style={styles.cardTitle}>
              {words.privacyTitle}
            </Text>
            <Text variant="bodySmall" style={styles.description}>
              {words.privacyCollected}
            </Text>
            <Text variant="bodySmall" style={styles.excludedText}>
              {words.privacyExcluded}
            </Text>
          </View>
        </SurfaceCard>

        {/* 报告预览 */}
        <SurfaceCard elevation={1} radius={radius} style={styles.card}>
          <View style={styles.cardInner}>
            <Text variant="titleSmall" style={styles.cardTitle}>
              {words.previewTitle}
            </Text>
            <Text variant="bodySmall" style={styles.description}>
              {words.count
                .replace('{{total}}', String(counts.total))
                .replace('{{errors}}', String(counts.errors))
                .replace('{{warnings}}', String(counts.warnings))}
            </Text>
            <View style={styles.previewBox}>
              <ScrollView nestedScrollEnabled>
                <Text selectable style={styles.previewText}>
                  {report || words.emptyPreview}
                </Text>
              </ScrollView>
            </View>
            <View style={styles.actionRow}>
              <Button mode="contained" onPress={generate} style={styles.action}>
                {words.generate}
              </Button>
              <Button mode="outlined" onPress={copy} style={styles.action}>
                {words.copy}
              </Button>
              <Button mode="text" onPress={clear} style={styles.action}>
                {words.clear}
              </Button>
            </View>
          </View>
        </SurfaceCard>

        {/* 反馈渠道 */}
        <SurfaceCard elevation={1} radius={radius} style={styles.card}>
          <View style={styles.cardInner}>
            <Text variant="titleSmall" style={styles.cardTitle}>
              {words.channelTitle}
            </Text>
            <Text variant="bodySmall" style={styles.description}>
              {words.channelHint}
            </Text>
            <View style={styles.actionRow}>
              <Button
                mode="contained"
                onPress={() => setQqVisible(true)}
                style={styles.action}>
                {words.joinGroup}
              </Button>
            </View>
          </View>
        </SurfaceCard>
      </ScrollView>

      <QQGroupModal visible={qqVisible} onClose={() => setQqVisible(false)} />
    </SafeAreaView>
  );
};

export const DevToolsScreen = observer(FeedbackScreen);
