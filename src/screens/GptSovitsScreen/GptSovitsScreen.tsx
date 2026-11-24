import React, {useEffect, useMemo, useRef, useState} from 'react';
import {BackHandler, ScrollView, StyleSheet, Text, View} from 'react-native';
import {Icon} from 'react-native-paper';
import {observer} from 'mobx-react-lite';
import Reanimated from 'react-native-reanimated';

import {useTheme} from '../../hooks';
import {Entrance} from '../../components/Entrance';
import {usePageFade, PAGE_FADE} from '../../components/PageFade';
import {MOTION_ENABLED} from '../../utils/disableMotion';
import {cardBg, cardRadius} from '../../theme/cards';
import {Theme} from '../../utils/types';
import {GptSovitsPyTorchScreen} from './GptSovitsPyTorchScreen';
import {GsvOnnxLocalScreen} from './GsvOnnxLocalScreen';
import {SurfaceCard} from '../../components/GlassSurface';

type Page = 'menu' | 'cloud' | 'onnxLocal';

/**
 * GPT-SoVITS · 引擎选择页（更多页入口）。
 *
 * 两个入口，按「算力在哪」划分：
 *  · 端侧 ONNX（本机推理）—— 完整 GPT-SoVITS v2 跑在手机上（bert/gpt/sovits
 *    四个 ONNX），离线可用；默认角色「阿罗娜」的角色包随 APK 自带，权重约
 *    1GB 需一次性导入/下载。实现见 GsvOnnxStore。
 *  · 云端服务端（api_v2）—— 推理在电脑 / 服务器上，手机遥控：切权重、
 *    管角色包、合成播放，还能内嵌打开 9872 的 Gradio 推理网页。
 *    实现见 GptSovitsStore。
 *
 * 【返回层级】
 *   App.tsx 的硬件返回只看得到 moreSub（'gptsovits'），看不到本页内部的
 *   子页层级。所以这里自己注册 BackHandler：在子页按返回先退回引擎选择页，
 *   由引擎选择页再交回 App 处理（→ 更多列表）。否则在子页按返回会直接跳出
 *   整个 GPT-SoVITS。
 */
export const GptSovitsScreen: React.FC<{header?: React.ReactNode}> = observer(
  ({header}: {header?: React.ReactNode}) => {
    const theme = useTheme();
    const styles = useMemo(() => createStyles(theme), [theme]);
    const [page, setPage] = useState<Page>('menu');

    // 页内子页切换（menu ↔ onnxLocal/cloud）是组件自己的 state，不走 App 的
    // moreSub 转场，所以以前点「端侧 ONNX」是硬切、没有动画。这里挂一条和
    // 设置页/磁盘推理页同款的 PageFade：淡出 → 换内容 → 淡入浮起。
    const pageFade = usePageFade();
    const subBusy = useRef(false);
    const subTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    const switchPage = (next: Page) => {
      if (next === page || subBusy.current) {
        return;
      }
      subBusy.current = true;
      let swapped = false;
      const doSwap = () => {
        if (swapped) {
          return;
        }
        swapped = true;
        setPage(next);
        requestAnimationFrame(() => {
          pageFade.playIn();
          subBusy.current = false;
        });
      };
      if (MOTION_ENABLED) {
        pageFade.playOut(doSwap);
        // 兜底：完成回调不来时（如 jest mock）也要换页，避免卡在淡出态
        subTimer.current = setTimeout(
          doSwap,
          Math.round(PAGE_FADE.exit * 0.92),
        );
      } else {
        doSwap();
      }
    };

    useEffect(
      () => () => {
        if (subTimer.current) {
          clearTimeout(subTimer.current);
        }
      },
      [],
    );

    // 只在子页拦截；menu 页返回 false，交给 App 的 backFromMoreSub 处理
    useEffect(() => {
      if (page === 'menu') {
        return;
      }
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        switchPage('menu');
        return true;
      });
      return () => sub.remove();
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [page]);

    // 统一的动画壳：三个分支都套它，页内切换时淡出→换内容→淡入浮起。
    // renderToHardwareTextureAndroid 让逐帧只画纹理，不重绘整棵视图树。
    const withFade = (node: React.ReactNode) => (
      <Reanimated.View
        renderToHardwareTextureAndroid={pageFade.hardwareTex}
        style={[styles.fill, pageFade.animatedStyle]}>
        {node}
      </Reanimated.View>
    );

    if (page === 'cloud') {
      return withFade(
        <GptSovitsPyTorchScreen onBack={() => switchPage('menu')} />,
      );
    }
    if (page === 'onnxLocal') {
      return withFade(
        <GsvOnnxLocalScreen onBack={() => switchPage('menu')} />,
      );
    }

    const engines: {
      key: Page;
      icon: string;
      title: string;
      desc: string;
      onPress: () => void;
    }[] = [
      {
        key: 'onnxLocal',
        icon: 'phone',
        title: '端侧 ONNX（本机推理）',
        desc: '完整 GPT-SoVITS 跑在手机上，完全离线。默认角色「阿罗娜」已内置，权重约 1GB 一次性导入后即可随时合成',
        onPress: () => switchPage('onnxLocal'),
      },
      {
        key: 'cloud',
        icon: 'server',
        title: '云端服务端（api_v2）',
        desc: '推理跑在电脑 / 服务器上，手机遥控切权重、管角色、合成播放。不占手机算力，音色与语言最全，但需要服务端在线',
        onPress: () => switchPage('cloud'),
      },
    ];

    return withFade(
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        keyboardShouldPersistTaps="handled">
        {header}
        <View style={styles.content}>
          <SurfaceCard style={styles.descPill}>
            <Text style={styles.desc}>
              同一套 GPT-SoVITS 模型，两种跑法：想随时随地说就走「端侧
              ONNX」，推理在这台手机上；想用服务器的算力、更多角色和多语言就走「云端服务端」。
            </Text>
          </SurfaceCard>
          {engines.map((item, idx) => (
            <Entrance key={item.key} index={idx} screenKey="gptsovits">
              <SurfaceCard
                style={styles.card}
                onPress={item.onPress}
                accessibilityRole="button">
                <View style={styles.titleRow}>
                  <Icon
                    source={item.icon}
                    size={26}
                    color={theme.colors.primary}
                  />
                  <Text style={styles.cardTitle}>{item.title}</Text>
                </View>
                <View style={styles.descRow}>
                  <Text style={styles.cardDesc} numberOfLines={3}>
                    {item.desc}
                  </Text>
                  <Icon
                    source="chevron-right"
                    size={20}
                    color={theme.colors.onSurfaceVariant}
                  />
                </View>
              </SurfaceCard>
            </Entrance>
          ))}
        </View>
      </ScrollView>,
    );
  },
);

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    // 动画壳撑满父容器，三个子页统一从这里做淡入浮起。
    fill: {
      flex: 1,
    },
    scroll: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    scrollContent: {
      paddingBottom: 24,
    },
    content: {
      padding: 16,
      paddingTop: 4,
      paddingBottom: 126,
    },
    desc: {
      fontSize: 14,
      lineHeight: 21,
      color: theme.colors.onSurfaceVariant,
    },
    descPill: {
      padding: 14,
      borderRadius: cardRadius(),
      marginBottom: 16,
    },
    // 一行一张卡：第一行 图标+标题，第二行 小字+右箭头；整体压扁
    card: {
      backgroundColor: cardBg(theme),
      borderRadius: cardRadius(),
      paddingHorizontal: 16,
      paddingVertical: 12,
      marginBottom: 10,
    },
    titleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    cardTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    descRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      marginTop: 4,
      // 与标题左对齐：跳过图标 26 + 间距 10
      paddingLeft: 36,
    },
    cardDesc: {
      flex: 1,
      fontSize: 13,
      color: theme.colors.onSurfaceVariant,
      lineHeight: 18,
    },
  });
