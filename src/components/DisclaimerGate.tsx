import React from 'react';
import {
  Alert,
  BackHandler,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
} from 'react-native';
import {Button, Text} from 'react-native-paper';
import {SafeAreaView} from 'react-native-safe-area-context';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';

import {
  DISCLAIMER_SUMMARY,
  LEGAL_EFFECTIVE_DATE,
  LEGAL_FOOTNOTE,
  LEGAL_INTRO,
  LEGAL_SECTIONS,
  LEGAL_TITLE,
  LEGAL_VERSION,
} from '../content/legal';
import {useTheme} from '../hooks';
import {Theme} from '../utils/types';

interface DisclaimerGateProps {
  /** 用户勾选并点击「同意并继续」时调用（由外层持久化，含协议版本） */
  onAccept: () => void;
}

export const DisclaimerGate: React.FC<DisclaimerGateProps> = ({onAccept}) => {
  const theme = useTheme();
  const styles = createStyles(theme);
  const [agreed, setAgreed] = React.useState(false);
  // 未勾选就点「同意并继续」时，在勾选框下方提示
  const [showHint, setShowHint] = React.useState(false);

  const handleDecline = () => {
    Alert.alert(
      '需要同意才能使用',
      `您需要阅读并同意《${LEGAL_TITLE}》后才能使用本应用。`,
      [
        {text: '返回阅读', style: 'cancel'},
        {
          text: '退出应用',
          style: 'destructive',
          onPress: () => {
            if (Platform.OS === 'android') {
              BackHandler.exitApp();
            }
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <View style={styles.iconWrap}>
          <Icon
            name="shield-check-outline"
            size={26}
            color={theme.colors.primary}
          />
        </View>
        <View style={styles.headerText}>
          <Text style={styles.title}>{LEGAL_TITLE}</Text>
          <Text style={styles.subtitle}>
            请阅读并同意《{LEGAL_TITLE}》后继续使用 OnDevice Kit
          </Text>
          <Text style={styles.version}>
            版本 v{LEGAL_VERSION} · 生效日期 {LEGAL_EFFECTIVE_DATE}
          </Text>
        </View>
      </View>

      <View style={styles.card}>
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator>
          <Text style={styles.intro}>{LEGAL_INTRO}</Text>

          {/* 独立、醒目的免责声明：不与正文混排，避免被当作普通条款略过 */}
          <View style={styles.disclaimerBlock}>
            <View style={styles.disclaimerTitleRow}>
              <Icon
                name="alert-circle-outline"
                size={16}
                color={theme.colors.primary}
              />
              <Text style={styles.disclaimerTitle}>免责声明 · 请重点阅读</Text>
            </View>
            <Text style={styles.disclaimerBody}>{DISCLAIMER_SUMMARY}</Text>
          </View>

          {LEGAL_SECTIONS.map((section, index) => (
            <View
              key={section.title}
              style={[styles.section, section.highlight && styles.sectionHighlight]}>
              <Text
                style={[
                  styles.sectionTitle,
                  section.highlight && styles.sectionTitleHighlight,
                ]}>
                {index + 1}. {section.title}
              </Text>
              <Text
                style={[
                  styles.sectionBody,
                  section.highlight && styles.sectionBodyHighlight,
                ]}>
                {section.body}
              </Text>
            </View>
          ))}
        </ScrollView>
      </View>

      <View style={styles.footer}>
        <Pressable
          onPress={() => {
            const next = !agreed;
            setAgreed(next);
            // 勾上之后提示自动消失
            if (next) {
              setShowHint(false);
            }
          }}
          style={styles.checkRow}
          accessibilityRole="checkbox"
          accessibilityState={{checked: agreed}}
          testID="disclaimer-agree-checkbox">
          <View style={[styles.checkbox, agreed && styles.checkboxOn]}>
            {agreed ? (
              <Icon name="check" size={14} color={theme.colors.onPrimary} />
            ) : null}
          </View>
          <Text style={styles.checkText}>
            我已阅读并同意《{LEGAL_TITLE}》
          </Text>
        </Pressable>

        {showHint ? (
          <Text style={styles.hint} testID="disclaimer-agree-hint">
            请先勾选「我已阅读并同意《用户协议与免责声明》」，再点击「同意并继续」
          </Text>
        ) : null}

        <Button
          testID="disclaimer-accept-button"
          mode="contained"
          accessibilityState={{disabled: !agreed}}
          onPress={() => {
            if (!agreed) {
              setShowHint(true);
              return;
            }
            onAccept();
          }}
          style={[styles.agreeBtn, !agreed && styles.agreeBtnDim]}
          contentStyle={styles.agreeBtnContent}>
          同意并继续
        </Button>
        <Button
          testID="disclaimer-decline-button"
          mode="text"
          onPress={handleDecline}
          textColor={theme.colors.onSurfaceVariant}>
          不同意并退出
        </Button>
        <Text style={styles.footnote}>{LEGAL_FOOTNOTE}</Text>
      </View>
    </SafeAreaView>
  );
};

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: theme.colors.background,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 20,
      paddingTop: 14,
      paddingBottom: 12,
    },
    iconWrap: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.secondaryContainer,
      marginRight: 12,
    },
    headerText: {
      flex: 1,
    },
    title: {
      fontSize: 19,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    subtitle: {
      marginTop: 3,
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
    // 协议版本与生效日期
    version: {
      marginTop: 2,
      fontSize: 11,
      color: theme.colors.onSurfaceVariant,
      opacity: 0.75,
    },
    card: {
      flex: 1,
      marginHorizontal: 16,
      borderRadius: 18,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: theme.colors.outlineVariant,
      backgroundColor: theme.colors.surface,
      overflow: 'hidden',
    },
    scroll: {
      flex: 1,
    },
    scrollContent: {
      padding: 16,
      paddingBottom: 24,
    },
    intro: {
      fontSize: 13,
      lineHeight: 21,
      color: theme.colors.onSurface,
      marginBottom: 14,
    },
    // 免责声明摘要：只用朴素的背景 + 圆角，不加 elevation / zIndex /
    // absolute 叠层，避免 Android 原生合成层把文字刷成色块。
    disclaimerBlock: {
      backgroundColor: theme.colors.secondaryContainer,
      borderRadius: 14,
      padding: 12,
      marginBottom: 18,
    },
    disclaimerTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 6,
    },
    disclaimerTitle: {
      marginLeft: 6,
      fontSize: 13,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    disclaimerBody: {
      fontSize: 12.5,
      lineHeight: 20,
      color: theme.colors.onSurface,
    },
    section: {
      marginBottom: 14,
    },
    // 重点条款：左侧色条 + 左侧内边距，无额外合成层
    sectionHighlight: {
      borderLeftWidth: 2,
      borderLeftColor: theme.colors.primary,
      paddingLeft: 10,
    },
    sectionTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: theme.colors.onSurface,
      marginBottom: 4,
    },
    sectionTitleHighlight: {
      color: theme.colors.primary,
    },
    sectionBody: {
      fontSize: 13,
      lineHeight: 21,
      color: theme.colors.onSurfaceVariant,
    },
    sectionBodyHighlight: {
      color: theme.colors.onSurface,
    },
    footer: {
      paddingHorizontal: 16,
      paddingTop: 12,
      paddingBottom: 8,
    },
    checkRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 8,
      marginBottom: 6,
    },
    checkbox: {
      width: 20,
      height: 20,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: theme.colors.outline,
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: 10,
    },
    checkboxOn: {
      backgroundColor: theme.colors.primary,
      borderColor: theme.colors.primary,
    },
    checkText: {
      flex: 1,
      fontSize: 13,
      color: theme.colors.onSurface,
    },
    footnote: {
      marginTop: 8,
      fontSize: 11,
      lineHeight: 16,
      color: theme.colors.onSurfaceVariant,
      textAlign: 'center',
    },
    agreeBtn: {
      borderRadius: 14,
    },
    // 未勾选时按钮置灰（不再用 disabled，否则点不动也看不到提示）
    agreeBtnDim: {
      opacity: 0.45,
    },
    // 未勾选就点同意：勾选框下方的小红字提示
    hint: {
      color: theme.colors.error,
      fontSize: 12,
      lineHeight: 17,
      marginTop: -2,
      marginBottom: 8,
      paddingHorizontal: 2,
    },
    agreeBtnContent: {
      paddingVertical: 6,
    },
  });
