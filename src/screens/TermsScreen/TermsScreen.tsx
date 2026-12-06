import React from 'react';
import {ScrollView, StyleSheet, Text, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {useNavigation, useRoute} from '@react-navigation/native';

import {GlassButton as Button} from '../../components/GlassButton';

import {SubHeader} from '../../components/SubHeader';
import {SurfaceCard} from '../../components/GlassSurface';
import {useTheme} from '../../hooks';
import {uiStore} from '../../store';
import {cardRadius} from '../../theme/cards';
import {
  DISCLAIMER_SUMMARY,
  LEGAL_EFFECTIVE_DATE,
  LEGAL_INTRO,
  LEGAL_SECTIONS,
  LEGAL_TITLE,
  LEGAL_VERSION,
} from '../../content/legal';

/**
 * 常驻的协议查阅页。
 *
 * 正文与首次启动的 DisclaimerGate 共用 src/content/legal.ts，
 * 保证「用户当初同意的内容」和「事后可查阅的内容」完全一致。
 * 从关于页「隐私政策」进入时带 focusPrivacy，会定位到个人信息章节。
 *
 * 视觉（2026-11-10 第三版）：条款从「一张大卡 + 发丝分隔线」拆成
 * **一条一张卡**，卡头是「序号圆标 + 标题」，滚动时一屏能看清当前在第几条。
 * 质感统一走**真磨砂**（forceFrosted + blur + tintOpacity 0.8）：早先只留
 * 磨砂色调不带模糊，正文太透、压在壁纸上读不清，用户要求改回真磨砂。
 */
export const TermsScreen: React.FC = () => {
  const theme = useTheme();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const styles = createStyles(theme, uiStore.themeStyle);
  const radius = cardRadius();

  const focusPrivacy = route?.params?.focusPrivacy === true;
  const privacyIndex = LEGAL_SECTIONS.findIndex(s =>
    s.title.includes('个人信息处理'),
  );
  const scrollRef = React.useRef<ScrollView>(null);
  // 「个人信息处理」那张卡相对滚动内容的位置（拆卡后直接按卡量，不再算偏移）
  const [privacyY, setPrivacyY] = React.useState(0);

  React.useEffect(() => {
    if (focusPrivacy && privacyY > 0) {
      scrollRef.current?.scrollTo({
        y: Math.max(privacyY - 12, 0),
        animated: false,
      });
    }
  }, [focusPrivacy, privacyY]);

  const glassCard = {
    forceFrosted: true,
    blur: true,
    blurAmount: 50,
    blurRounds: 6,
    elevation: 0,
    radius,
    // 真磨砂 + 提高不透明度：默认 alpha 只有 0.28×0.45≈0.13，正文压不住壁纸，
    // 用户反馈「太透明看不见」。0.8 提到 ≈0.36，文字清晰但仍有磨砂质感。
    tintOpacity: 0.8,
  };

  /**
   * 条款卡：与上面三张卡**同一套真磨砂参数**（forceFrosted + blur + 同款
   * tintOpacity），保证整页观感一致、正文不糊在壁纸上。
   */
  const sectionCard = {
    forceFrosted: true,
    blur: true,
    blurAmount: 50,
    blurRounds: 6,
    elevation: 0,
    radius,
    tintOpacity: 0.8,
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      <SubHeader title={LEGAL_TITLE} onBack={() => navigation.goBack()} pinned />
      <ScrollView
        ref={scrollRef}
        style={styles.scroll}
        contentContainerStyle={styles.container}
        showsVerticalScrollIndicator>
        {/* 版本 + 引言 */}
        <SurfaceCard {...glassCard} style={styles.card}>
          <View style={styles.cardInner}>
            <Text style={styles.updated}>
              版本 v{LEGAL_VERSION} · 生效日期 {LEGAL_EFFECTIVE_DATE}
            </Text>
            <Text style={styles.p}>{LEGAL_INTRO}</Text>
          </View>
        </SurfaceCard>

        {/* 免责声明 */}
        <SurfaceCard {...glassCard} style={[styles.card, styles.disclaimerCard]}>
          <View style={styles.cardInner}>
            <Text style={styles.disclaimerTitle}>免责声明 · 请重点阅读</Text>
            <Text style={styles.disclaimerBody}>{DISCLAIMER_SUMMARY}</Text>
          </View>
        </SurfaceCard>

        {/*
          全部条款：一条一张卡（2026-11-10 拆分）。
          卡头 = 序号圆标 + 标题，用户说的「第一点 / 第二点 / 第3点」就是这个序号。
          highlight 的那条（个人信息处理）保留关键色左边条 + 主色标题，方便一眼定位。
        */}
        {LEGAL_SECTIONS.map((section, index) => (
          <View
            key={section.title}
            onLayout={
              index === privacyIndex
                ? e => setPrivacyY(e.nativeEvent.layout.y)
                : undefined
            }>
            <SurfaceCard
              {...sectionCard}
              style={[
                styles.card,
                section.highlight && styles.sectionHighlight,
              ]}>
              <View style={styles.cardInner}>
                <View style={styles.sectionTitleRow}>
                  <View
                    style={[
                      styles.sectionNo,
                      section.highlight && styles.sectionNoHighlight,
                    ]}>
                    <Text
                      style={[
                        styles.sectionNoText,
                        section.highlight && styles.sectionNoTextHighlight,
                      ]}>
                      {index + 1}
                    </Text>
                  </View>
                  <Text
                    style={[
                      styles.h2,
                      section.highlight && styles.h2Highlight,
                    ]}>
                    {section.title}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.p,
                    section.highlight && styles.pHighlight,
                  ]}>
                  {section.body}
                </Text>
              </View>
            </SurfaceCard>
          </View>
        ))}

        {/* 页脚说明 */}
        <SurfaceCard {...glassCard} style={styles.card}>
          <View style={styles.cardInner}>
            <Text style={styles.footerNote}>
              本页为协议全文，与首次启动时展示并经您同意的版本一致。
            </Text>
          </View>
        </SurfaceCard>
      </ScrollView>
      <View style={styles.footer}>
        <Button
          mode="contained"
          onPress={() => navigation.goBack()}
          style={styles.confirmBtn}>
          确定
        </Button>
      </View>
    </SafeAreaView>
  );
};

const createStyles = (
  theme: ReturnType<typeof useTheme>,
  themeStyle: string,
) => {
  const isStandard = themeStyle === 'standard';
  return StyleSheet.create({
    safeArea: {flex: 1, backgroundColor: 'transparent'},
    scroll: {flex: 1},
    container: {
      paddingHorizontal: isStandard ? 12 : 16,
      paddingTop: 12,
      paddingBottom: 24,
    },
    footer: {
      paddingHorizontal: isStandard ? 12 : 16,
      paddingTop: 10,
      paddingBottom: 12,
    },
    confirmBtn: {borderRadius: 14},
    card: {marginBottom: 12},
    cardInner: {padding: 16},
    disclaimerCard: {
      borderLeftWidth: 2,
      borderLeftColor: theme.colors.primary,
    },
    updated: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
      opacity: 0.8,
      marginBottom: 10,
    },
    disclaimerTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: theme.colors.onSurface,
      marginBottom: 6,
    },
    disclaimerBody: {
      fontSize: 12.5,
      lineHeight: 20,
      color: theme.colors.onSurface,
    },
    /* ------- 条款卡：序号圆标 + 标题（2026-11-10 一条一张卡） ------- */
    sectionTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginBottom: 8,
    },
    sectionNo: {
      width: 22,
      height: 22,
      borderRadius: 11,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.colors.secondaryContainer,
    },
    sectionNoHighlight: {
      backgroundColor: theme.colors.primary,
    },
    sectionNoText: {
      fontSize: 12,
      fontWeight: '700',
      color: theme.colors.onSurface,
      includeFontPadding: false,
    },
    sectionNoTextHighlight: {
      color: theme.colors.onPrimary,
    },
    sectionHighlight: {
      borderLeftWidth: 2,
      borderLeftColor: theme.colors.primary,
    },
    h2: {
      flexShrink: 1,
      fontSize: 15,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    h2Highlight: {color: theme.colors.primary},
    p: {
      fontSize: 13.5,
      lineHeight: 21,
      color: theme.colors.onSurfaceVariant,
    },
    pHighlight: {color: theme.colors.onSurface},
    footerNote: {
      fontSize: 11.5,
      lineHeight: 17,
      color: theme.colors.onSurfaceVariant,
      opacity: 0.8,
      textAlign: 'center',
    },
  });
};
