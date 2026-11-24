import React, {useEffect, useMemo, useState} from 'react';
import {BackHandler, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {Icon} from 'react-native-paper';
import {GlassButton as Button} from '../../components/GlassButton';
import {observer} from 'mobx-react-lite';
import {WebView} from 'react-native-webview';

import {useTheme} from '../../hooks';
import {Entrance} from '../../components/Entrance';
import {SectionLabel} from '../../components/SectionLabel';
import {BackButton} from '../../components/BackButton';
import {uiStore} from '../../store';
import {gptSovitsStore} from '../../store/GptSovitsStore';
import {GSV_LANGS} from '../../store/GptSovitsStore';
import {cardBg, cardRadius, glassButton} from '../../theme/cards';
import {Theme} from '../../utils/types';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {SurfaceCard, GlassTextField} from '../../components/GlassSurface';
import {SubHeader} from '../../components/SubHeader';

// 玻璃按钮样式助手（模块级，供主组件与各子组件共用；非玻璃风格回落空对象/Papers 默认）
const glassBtn = (t: Theme) => glassButton(t);
/**
 * GPT-SoVITS · 云端服务端页（api_v2 遥控）。
 *
 * 本页只做一件事：把跑在电脑 / 服务器上的 GPT-SoVITS 当作引擎来用。
 *  · 连接检测：GET {api}/ 与 {webui}/，记录延迟
 *  · 推理网页：内置 WebView 加载服务端 9872 的 Gradio 页面
 *  · 角色 / 模型管理：set_gpt_weights / set_sovits_weights 切权重，
 *    角色包（参考音频+文本）保存 / 选用 / 删除（保存在本机）
 *  · 合成：POST /tts 拿 WAV → 剥容器 → 原生播放，附 RTF 实测
 *  · 终端日志：以上每一步都真实记录
 *
 * 手机上离线跑 GPT-SoVITS 走「端侧 ONNX（本机推理）」页（GsvOnnxStore），
 * 与本页互不依赖。内置 TTS（Kokoro 等）的音色试听在「生成语音」页。
 *
 * 【错误处理约定】本文件里的 `.catch(() => {})` 不是「吞错误让用户干等」：
 * 被调用的 store 方法（checkConnection / applyGptWeights / applySovitsWeights /
 * synthesize / stopPlayback）内部都已 runInAction 写 `store.error`，页面会
 * 把 `store.error` 渲染成红色错误框。改这个文件时请保持这个约定：要么让
 * 错误进 store.error，要么真的给用户可见提示，不要留既不看也不显示的静默 catch。
 */

const SMOKE_TEXT = '你好，这是一次 GPT-SoVITS 的冒烟测试。';

export const GptSovitsPyTorchScreen: React.FC<{onBack: () => void}> = observer(
  ({onBack}: {onBack: () => void}) => {
    const theme = useTheme();
    const insets = useSafeAreaInsets();
    const styles = useMemo(() => createStyles(theme), [theme]);
    const store = gptSovitsStore;

    const [smokeText, setSmokeText] = useState(SMOKE_TEXT);
    const [showAdvanced, setShowAdvanced] = useState(false);
    const [roleName, setRoleName] = useState('');
    const [webViewUrl, setWebViewUrl] = useState<string | null>(null);

    const online = store.connected;
    const checking = store.apiStatus === 'checking';

    // WebView 打开时，硬件返回先关网页（而不是退出整个页面）
    useEffect(() => {
      if (!webViewUrl) {
        return;
      }
      const sub = BackHandler.addEventListener('hardwareBackPress', () => {
        setWebViewUrl(null);
        return true;
      });
      return () => sub.remove();
    }, [webViewUrl]);

    const onSmoke = () => {
      store.synthesize(smokeText.trim() || SMOKE_TEXT).catch(() => {});
    };

    return (
      <View style={styles.root}>
        <KeyboardAwareScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled">
          <SubHeader title="云端服务端（api_v2）" onBack={onBack} />
          <View style={styles.content}>
            {/* ── 状态卡 ── */}
            <Entrance index={0} screenKey="gptsovits">
              <View
                style={[
                  styles.statusCard,
                  {backgroundColor: online ? '#2E7D32' : '#C62828'},
                ]}>
                <View style={styles.statusBody}>
                  <Text style={styles.statusTitle}>
                    {online ? '已连接' : checking ? '检测中…' : '未连接'}
                  </Text>
                  <Text style={styles.statusLine}>
                    {`API ${
                      store.apiLatency != null ? `${store.apiLatency}ms` : '—'
                    } · WebUI ${
                      store.webuiStatus === 'online'
                        ? '可达'
                        : store.webuiStatus === 'checking'
                          ? '检测中'
                          : '×'
                    }`}
                  </Text>
                  <Text style={styles.statusLine}>
                    {store.cloudRtf
                      ? `实测 RTF ${store.cloudRtf.rtf.toFixed(2)}`
                      : '尚未实测'}
                  </Text>
                </View>
                <View style={styles.statusBadge}>
                  <Icon
                    source={online ? 'check-circle' : 'alert-circle'}
                    size={34}
                    color="rgba(255,255,255,0.85)"
                  />
                </View>
              </View>
            </Entrance>

            {/* ── 运行（推理服务） ── */}
            <Entrance index={1} screenKey="gptsovits">
              <SectionLabel title="运行" style={styles.sectionLabel} />
              <SurfaceCard style={styles.card}>
                <Text style={styles.cardDesc}>
                  Gradio 推理页 · 9872；Mobile API · 9880。推理跑在你的
                  GPT-SoVITS 服务端上，填好地址点「检测连接」，通过即可合成。
                </Text>
                <Text style={styles.fieldLabel}>
                  API 服务地址（api_v2 · 9880）
                </Text>
                <GlassTextField
                  tintOpacity={0.68}
                  value={store.apiBaseUrl}
                  onChangeText={v => store.setApiBaseUrl(v)}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  style={styles.input}
                  inputStyle={styles.inputText}
                  placeholder="http://192.168.1.10:9880"
                />
                <Text style={styles.fieldLabel}>
                  推理网页地址（留空自动推导 · 9872）
                </Text>
                <GlassTextField
                  tintOpacity={0.68}
                  value={store.webuiBaseUrl}
                  onChangeText={v => store.setWebuiBaseUrl(v)}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  style={styles.input}
                  inputStyle={styles.inputText}
                  placeholder="http://192.168.1.10:9872"
                />
                <View style={styles.btnRow}>
                  <SurfaceCard
                    forceFrosted
                    blur
                    blurAmount={12}
                    blurRounds={2}
                    radius={24}
                    rimWidth={1}
                    style={styles.frostBtnFlex}
                    contentStyle={styles.frostBtnInner}
                    disabled={checking}
                    onPress={() => store.checkConnection().catch(() => {})}>
                    <Text
                      style={[
                        styles.frostBtnText,
                        {color: theme.colors.primary},
                      ]}>
                      {checking ? '检测中…' : '检测连接'}
                    </Text>
                  </SurfaceCard>
                  <SurfaceCard
                    forceFrosted
                    blur
                    blurAmount={12}
                    blurRounds={2}
                    radius={24}
                    rimWidth={1}
                    style={styles.frostBtnFlex}
                    contentStyle={styles.frostBtnInner}
                    disabled={store.webuiStatus !== 'online'}
                    onPress={() =>
                      store.webuiUrl && setWebViewUrl(store.webuiUrl)
                    }>
                    <Text
                      style={[
                        styles.frostBtnText,
                        {color: theme.colors.primary},
                      ]}>
                      打开推理网页
                    </Text>
                  </SurfaceCard>
                </View>
                <Text style={styles.hint}>
                  打开推理网页会用内置浏览器加载服务端的 Gradio
                  页面，选角色、调参数都在那里完成，和电脑上使用一致。
                </Text>
              </SurfaceCard>
            </Entrance>

            {/* ── 角色 / 模型管理 ── */}
            <Entrance index={2} screenKey="gptsovits">
              <SectionLabel
                title="角色 / 模型管理"
                style={styles.sectionLabel}
              />
              <SurfaceCard style={styles.card}>
                <Text style={styles.cardDesc}>
                  切权重、配参考音频都是真实请求，直接作用于服务端。
                </Text>

                <Text style={styles.fieldLabel}>GPT 权重路径</Text>
                <GlassTextField
                  tintOpacity={0.68}
                  value={store.gptWeightPath}
                  onChangeText={v => store.setGptWeightPath(v)}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={styles.input}
                  inputStyle={styles.inputText}
                  placeholder="GPT_weights_v2/xxx-e15.ckpt"
                />
                <SurfaceCard
                  forceFrosted
                  blur
                  blurAmount={12}
                  blurRounds={2}
                  radius={24}
                  rimWidth={1}
                  style={styles.frostBtn}
                  contentStyle={styles.frostBtnInner}
                  onPress={() => store.applyGptWeights().catch(() => {})}>
                  <Text
                    style={[
                      styles.frostBtnText,
                      {color: theme.colors.primary},
                    ]}>
                    应用 GPT 权重
                  </Text>
                </SurfaceCard>

                <Text style={styles.fieldLabel}>SoVITS 权重路径</Text>
                <GlassTextField
                  tintOpacity={0.68}
                  value={store.sovitsWeightPath}
                  onChangeText={v => store.setSovitsWeightPath(v)}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={styles.input}
                  inputStyle={styles.inputText}
                  placeholder="SoVITS_weights_v2/xxx-e8.pth"
                />
                <SurfaceCard
                  forceFrosted
                  blur
                  blurAmount={12}
                  blurRounds={2}
                  radius={24}
                  rimWidth={1}
                  style={styles.frostBtn}
                  contentStyle={styles.frostBtnInner}
                  onPress={() => store.applySovitsWeights().catch(() => {})}>
                  <Text
                    style={[
                      styles.frostBtnText,
                      {color: theme.colors.primary},
                    ]}>
                    应用 SoVITS 权重
                  </Text>
                </SurfaceCard>

                <View style={styles.divider} />

                <Text style={styles.fieldLabel}>
                  参考音频路径
                  {store.activeRole ? `（角色：${store.activeRole.name}）` : ''}
                </Text>
                <GlassTextField
                  tintOpacity={0.68}
                  value={store.refAudioPath}
                  onChangeText={v => store.setRefAudioPath(v)}
                  autoCapitalize="none"
                  autoCorrect={false}
                  style={styles.input}
                  inputStyle={styles.inputText}
                  placeholder="参考音频在服务端上的路径（.wav）"
                />
                <Text style={styles.fieldLabel}>
                  参考文本（音频里说的内容）
                </Text>
                <GlassTextField
                  tintOpacity={0.68}
                  value={store.promptText}
                  onChangeText={v => store.setPromptText(v)}
                  style={styles.input}
                  inputStyle={styles.inputText}
                  placeholder="参考音频对应的文字"
                />
                <Text style={styles.fieldLabel}>参考文本语言</Text>
                <View style={styles.chipWrap}>
                  {GSV_LANGS.map(lang => (
                    <Chip
                      key={`p-${lang}`}
                      label={lang}
                      active={store.promptLanguage === lang}
                      onPress={() => store.setPromptLanguage(lang)}
                      styles={styles}
                    />
                  ))}
                </View>

                <View style={styles.btnRow}>
                  <GlassTextField
                    tintOpacity={0.68}
                    value={roleName}
                    onChangeText={setRoleName}
                    style={styles.flexInput}
                    inputStyle={styles.inputText}
                    placeholder="角色包名称"
                  />
                  <SurfaceCard
                    forceFrosted
                    blur
                    blurAmount={12}
                    blurRounds={2}
                    radius={24}
                    rimWidth={1}
                    style={[
                      styles.frostBtn,
                      {marginBottom: 0, alignSelf: 'stretch'},
                    ]}
                    contentStyle={[
                      styles.frostBtnInner,
                      {paddingHorizontal: 10, paddingVertical: 5, flex: 1},
                    ]}
                    onPress={() => {
                      const role = store.saveCurrentAsRole(roleName);
                      if (role) {
                        setRoleName('');
                      }
                    }}>
                    <Text
                      style={[
                        styles.frostBtnText,
                        {color: theme.colors.primary},
                      ]}>
                      存为角色包
                    </Text>
                  </SurfaceCard>
                </View>
                <Text style={styles.hint}>
                  角色包保存在本机：记录参考音频路径 + 参考文本 +
                  语言，选用后即可直接合成对应音色，不用每次重新填写。
                </Text>

                {store.roles.length > 0 ? (
                  <View style={styles.roleListBox}>
                    <Text style={styles.cardTitle}>
                      已保存的角色包（{store.roles.length}）
                    </Text>
                    {store.roles
                      .slice()
                      .reverse()
                      .map(role => {
                        const active = store.activeRoleId === role.id;
                        return (
                          <View key={role.id} style={styles.roleRow}>
                            <View style={styles.flex1}>
                              <Text
                                style={[
                                  styles.roleName,
                                  active ? styles.roleNameActive : null,
                                ]}
                                numberOfLines={1}>
                                {role.name}
                                {active ? '（当前）' : ''}
                              </Text>
                              <Text style={styles.hint} numberOfLines={1}>
                                {role.refAudioPath}
                              </Text>
                            </View>
                            {!active ? (
                              <Button
                                mode="outlined"
                                compact
                                style={[styles.changeBtn, glassBtn(theme)]}
                                onPress={() => store.selectRole(role.id)}>
                                选用
                              </Button>
                            ) : null}
                            <Button
                              mode="text"
                              compact
                              textColor="#D32F2F"
                              style={[styles.changeBtn, glassBtn(theme)]}
                              onPress={() => store.deleteRole(role.id)}>
                              删除
                            </Button>
                          </View>
                        );
                      })}
                  </View>
                ) : null}
              </SurfaceCard>
            </Entrance>

            {/* ── 合成区 ── */}
            <CloudComposeBox
              styles={styles}
              text={smokeText}
              onChangeText={setSmokeText}
              onSmoke={onSmoke}
            />

            {/* ── 高级选项 ── */}
            <Entrance index={3} screenKey="gptsovits">
              <SurfaceCard
                style={styles.advHeader}
                onPress={() => setShowAdvanced(s => !s)}
                activeOpacity={0.7}
                accessibilityRole="button">
                <Text style={styles.advTitle}>高级选项</Text>
                <Icon
                  source={showAdvanced ? 'chevron-up' : 'chevron-down'}
                  size={22}
                  color={theme.colors.onSurfaceVariant}
                />
              </SurfaceCard>

              {showAdvanced ? (
                <SurfaceCard style={styles.card}>
                  <Text style={styles.cardTitle}>引擎维护与调试</Text>
                  <Text style={styles.cardDesc}>
                    API 文档是服务端 api_v2 的 FastAPI
                    自带页面，可查看全部接口；冒烟测试按当前角色配置真实调一次
                    /tts。
                  </Text>
                  <Button
                    mode="outlined"
                    compact
                    style={[styles.actionBtn, glassBtn(theme)]}
                    disabled={!store.apiBase}
                    onPress={() =>
                      store.apiBase && setWebViewUrl(`${store.apiBase}/docs`)
                    }>
                    打开 API 文档（9880 /docs）
                  </Button>
                  <Button
                    mode="outlined"
                    compact
                    style={[styles.actionBtn, glassBtn(theme)]}
                    loading={store.isSynthesizing}
                    disabled={store.isSynthesizing || !store.apiBase}
                    onPress={onSmoke}>
                    引擎冒烟（set_role + tts）
                  </Button>
                  <SurfaceCard
                    forceFrosted
                    blur
                    blurAmount={12}
                    blurRounds={2}
                    radius={24}
                    rimWidth={1}
                    style={styles.frostBtn}
                    contentStyle={styles.frostBtnInner}
                    onPress={() => store.clearLogs()}>
                    <Text
                      style={[
                        styles.frostBtnText,
                        {color: theme.colors.primary},
                      ]}>
                      清空本地日志
                    </Text>
                  </SurfaceCard>

                  <View style={styles.divider} />
                  <Text style={styles.cardTitle}>操作与终端日志</Text>
                  <View style={styles.logBox}>
                    {store.logs.length === 0 ? (
                      <Text style={styles.logEmpty}>暂无日志</Text>
                    ) : (
                      store.logs
                        .slice()
                        .reverse()
                        .map((line, i) => (
                          <Text key={`${i}-${line}`} style={styles.logLine}>
                            {line}
                          </Text>
                        ))
                    )}
                  </View>
                </SurfaceCard>
              ) : null}
            </Entrance>
          </View>
        </KeyboardAwareScrollView>

        {/* ── 内置推理网页（WebUI / API 文档）── */}
        {webViewUrl ? (
          <View style={[styles.webLayer, {paddingTop: insets.top}]}>
            <View style={styles.webHeader}>
              <BackButton onPress={() => setWebViewUrl(null)} iconSize={20} />
              <Text
                style={[styles.webTitle, {color: theme.colors.onSurface}]}
                numberOfLines={1}>
                {webViewUrl}
              </Text>
            </View>
            <WebView
              source={{uri: webViewUrl}}
              style={styles.webView}
              // 地址来自用户填写的服务端配置，但只放行 http/https：
              // 一旦配置被写成 file:// / intent:// / javascript:，就能跳出
              // 网页沙箱直接摸本机文件或拉起外部 activity。
              originWhitelist={['http://*', 'https://*']}
              onShouldStartLoadWithRequest={req => {
                // 子框架（iframe 等）不拦，避免把正常的 WebUI 布局打散。
                if (req.isTopFrame === false) {
                  return true;
                }
                return /^(https?:|about:blank)/i.test(req.url ?? '');
              }}
              javaScriptEnabled
              domStorageEnabled
              setSupportMultipleWindows={false}
              allowFileAccess={false}
              allowFileAccessFromFileURLs={false}
              allowUniversalAccessFromFileURLs={false}
              mixedContentMode="never"
              startInLoadingState
            />
          </View>
        ) : null}
      </View>
    );
  },
);

/** 云端合成框（api_v2 /tts） */
const CloudComposeBox: React.FC<{
  styles: any;
  text: string;
  onChangeText: (t: string) => void;
  onSmoke: () => void;
}> = observer(({styles, text, onChangeText, onSmoke}) => {
  const theme = useTheme();
  const store = gptSovitsStore;
  // 2026-11-22 全语音功能接入：手动下载本次合成结果到公共 Download 目录
  const [dlBusy, setDlBusy] = useState(false);
  const onDownload = async () => {
    if (dlBusy || !store.apiBase) {
      return;
    }
    setDlBusy(true);
    try {
      await store.downloadTtsResult();
    } catch {
      // 错误已写入 store.error，页面会显示
    } finally {
      setDlBusy(false);
    }
  };
  return (
    <Entrance index={6} screenKey="gptsovits">
      <SectionLabel
        title="冒烟测试（set_role + tts）"
        style={styles.sectionLabel}
      />
      <SurfaceCard style={styles.card}>
        <Text style={styles.fieldLabel}>合成文本</Text>
        <GlassTextField
          tintOpacity={0.68}
          value={text}
          onChangeText={onChangeText}
          multiline
          style={styles.input}
          inputStyle={styles.inputText}
        />
        <Text style={styles.fieldLabel}>合成语言</Text>
        <View style={styles.chipWrap}>
          {GSV_LANGS.map(lang => (
            <Chip
              key={`t-${lang}`}
              label={lang}
              active={store.textLang === lang}
              onPress={() => store.setTextLang(lang)}
              styles={styles}
            />
          ))}
        </View>
        <View style={styles.btnRow}>
          <SurfaceCard
            forceFrosted
            blur
            blurAmount={12}
            blurRounds={2}
            radius={24}
            rimWidth={1}
            style={styles.frostBtnFlex}
            contentStyle={styles.frostBtnInner}
            disabled={store.isSynthesizing || !store.apiBase}
            onPress={onSmoke}>
            <Text style={[styles.frostBtnText, {color: theme.colors.primary}]}>
              {store.isSynthesizing ? '合成中…' : '合成并播放'}
            </Text>
          </SurfaceCard>
          <SurfaceCard
            forceFrosted
            blur
            blurAmount={12}
            blurRounds={2}
            radius={24}
            rimWidth={1}
            style={styles.frostBtnFlex}
            contentStyle={styles.frostBtnInner}
            onPress={() => store.stopPlayback().catch(() => {})}>
            <Text style={[styles.frostBtnText, {color: theme.colors.primary}]}>
              停止
            </Text>
          </SurfaceCard>
        </View>
        {/* 下载本次语音：副本在 Download 目录，永不被缓存自动清理 */}
        <View style={styles.btnRow}>
          <SurfaceCard
            forceFrosted
            blur
            blurAmount={12}
            blurRounds={2}
            radius={24}
            rimWidth={1}
            style={styles.frostBtnFlex}
            contentStyle={styles.frostBtnInner}
            disabled={dlBusy || !store.apiBase}
            onPress={onDownload}>
            <Text style={[styles.frostBtnText, {color: theme.colors.primary}]}>
              {dlBusy ? '下载中…' : '下载本次语音'}
            </Text>
          </SurfaceCard>
        </View>
        {store.error ? (
          <Text style={styles.errorText}>{store.error}</Text>
        ) : null}
      </SurfaceCard>
    </Entrance>
  );
});

/** 状态卡右上角的小圆徽、语言 chip 等页内小组件 */
const Chip: React.FC<{
  label: string;
  active: boolean;
  onPress: () => void;
  styles: any;
}> = ({label, active, onPress, styles}) => {
  const theme = useTheme();
  return (
    <SurfaceCard
      forceFrosted
      blur
      blurAmount={12}
      blurRounds={2}
      radius={14}
      rimWidth={active ? 1.6 : 0.8}
      tint={active ? theme.colors.secondary : undefined}
      tintOpacity={active ? 0.42 : undefined}
      style={styles.chip}
      contentStyle={styles.chipInner}
      onPress={onPress}>
      <Text
        style={[
          styles.chipText,
          active && {color: '#000000', fontWeight: '700'},
        ]}>
        {label}
      </Text>
    </SurfaceCard>
  );
};

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    root: {
      flex: 1,
      backgroundColor: 'transparent',
    },
    scroll: {
      flex: 1,
    },
    scrollContent: {
      paddingBottom: 24,
    },
    content: {
      padding: 16,
      paddingTop: 4,
      paddingBottom: 40,
    },
    sectionLabel: {
      marginBottom: 8,
    },
    // ── 状态卡 ──
    statusCard: {
      flexDirection: 'row',
      alignItems: 'center',
      borderRadius: 20,
      padding: 20,
      marginBottom: 13,
    },
    statusBody: {
      flex: 1,
    },
    statusTitle: {
      fontSize: 22,
      fontWeight: '800',
      color: '#FFFFFF',
      marginBottom: 6,
    },
    statusLine: {
      fontSize: 13,
      lineHeight: 20,
      color: 'rgba(255,255,255,0.88)',
    },
    statusBadge: {
      width: 64,
      height: 64,
      borderRadius: 32,
      alignItems: 'center',
      justifyContent: 'center',
      marginLeft: 12,
    },
    // ── 通用卡片 ──
    card: {
      backgroundColor: cardBg(theme),
      borderRadius: cardRadius(),
      padding: 16,
      marginBottom: 18,
    },
    perfCard: {
      borderWidth: 1,
      borderColor: theme.colors.outlineVariant,
    },
    perfHead: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 4,
    },
    verdictBox: {
      borderWidth: 1,
      borderRadius: 12,
      padding: 12,
      marginTop: 10,
      marginBottom: 10,
    },
    verdictText: {
      fontSize: 14,
      fontWeight: '700',
      lineHeight: 20,
    },
    verdictBasis: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
      marginTop: 4,
    },
    reasonsTitle: {
      fontSize: 13,
      fontWeight: '700',
      color: theme.colors.onSurface,
      marginBottom: 6,
    },
    reasonRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      marginBottom: 4,
    },
    reasonDot: {
      width: 5,
      height: 5,
      borderRadius: 3,
      backgroundColor: theme.colors.onSurfaceVariant,
      marginTop: 7,
      marginRight: 8,
    },
    reasonText: {
      flex: 1,
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
    },
    modeRow: {
      flexDirection: 'row',
      marginBottom: 6,
    },
    modeBtn: {
      borderRadius: 22,
      marginRight: 10,
    },
    modeHint: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
    },
    modeHintPill: {
      padding: 12,
      borderRadius: cardRadius(),
      marginBottom: 10,
    },
    voiceName: {
      fontSize: 15,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    rowBetween: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 6,
    },
    flex1: {
      flex: 1,
    },
    changeBtn: {
      borderRadius: 20,
      marginLeft: 8,
    },
    modelRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginBottom: 6,
    },
    modelName: {
      fontSize: 14,
      fontWeight: '600',
      color: theme.colors.onSurface,
    },
    rtfText: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
      marginTop: 8,
    },
    playingBar: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 10,
    },
    playingDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: '#2E7D32',
      marginRight: 8,
    },
    playingText: {
      fontSize: 13,
      fontWeight: '600',
      color: '#2E7D32',
    },
    warnBox: {
      backgroundColor: 'rgba(249, 168, 37, 0.12)',
      borderRadius: 12,
      padding: 10,
      marginBottom: 8,
    },
    warnText: {
      fontSize: 12,
      lineHeight: 18,
      color: '#B26A00',
    },
    warnBoxInfo: {
      backgroundColor: 'rgba(59, 130, 246, 0.1)',
      borderRadius: 12,
      padding: 10,
      marginBottom: 8,
    },
    warnTextInfo: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
    },
    hintText: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
      marginTop: 4,
    },
    tip: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
      marginTop: 6,
    },
    cardTitle: {
      fontSize: 15,
      fontWeight: '700',
      color: theme.colors.onSurface,
      marginBottom: 6,
    },
    cardDesc: {
      fontSize: 13,
      lineHeight: 20,
      color: theme.colors.onSurfaceVariant,
      marginBottom: 10,
    },
    // ── 设备信息网格 ──
    grid: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      justifyContent: 'space-between',
    },
    gridItem: {
      width: '48%',
      marginBottom: 14,
    },
    gridLabel: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
      marginTop: 4,
    },
    gridValue: {
      fontSize: 15,
      fontWeight: '700',
      color: theme.colors.onSurface,
      marginTop: 2,
    },
    gridFootnote: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
      marginTop: 2,
    },
    // ── 表单 ──
    fieldLabel: {
      fontSize: 13,
      fontWeight: '600',
      color: theme.colors.onSurface,
      marginTop: 6,
      marginBottom: 6,
    },
    input: {
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginBottom: 8,
      backgroundColor: theme.colors.background,
    },
    inputText: {fontSize: 13, color: theme.colors.onSurface},
    flexInput: {
      flex: 1,
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 10,
      marginRight: 10,
      backgroundColor: theme.colors.background,
    },
    btnRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 4,
      marginBottom: 6,
    },
    flexBtn: {
      flex: 1,
      borderRadius: 24,
      marginRight: 10,
    },
    actionBtn: {
      borderRadius: 24,
      marginBottom: 10,
    },
    // 磨砂按钮（真模糊）
    frostBtn: {borderRadius: 24, marginBottom: 10},
    frostBtnFlex: {flex: 1, borderRadius: 24, marginRight: 10},
    frostBtnInner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    frostBtnText: {fontSize: 13, fontWeight: '600'},
    hint: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
      marginTop: 2,
    },
    chipWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      marginBottom: 8,
    },
    chip: {
      borderRadius: 16,
      marginRight: 8,
      marginBottom: 8,
    },
    chipInner: {
      paddingHorizontal: 14,
      paddingVertical: 6,
      alignItems: 'center',
      justifyContent: 'center',
    },
    chipActive: {
      backgroundColor:
        uiStore.themeStyle === 'liquid-glass'
          ? theme.dark
            ? 'rgba(59, 130, 246, 0.55)'
            : 'rgba(59, 130, 246, 0.62)'
          : theme.colors.secondaryContainer,
      borderColor: 'transparent',
    },
    chipText: {
      fontSize: 13,
      color: theme.colors.onSurfaceVariant,
    },
    chipTextActive: {
      color:
        uiStore.themeStyle === 'liquid-glass'
          ? '#FFFFFF'
          : theme.colors.onSurface,
      fontWeight: '700',
    },
    errorText: {
      fontSize: 13,
      lineHeight: 19,
      color: '#D32F2F',
      marginTop: 6,
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: theme.colors.outlineVariant,
      marginVertical: 12,
    },
    // ── 高级选项 ──
    advHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingVertical: 12,
      paddingHorizontal: 14,
      borderRadius: cardRadius(),
      marginBottom: 10,
    },
    advTitle: {
      fontSize: 16,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    // ── 时间轴 ──
    timelineItem: {
      flexDirection: 'row',
      marginBottom: 12,
    },
    timelineDot: {
      width: 18,
      height: 18,
      borderRadius: 9,
      borderWidth: 2,
      borderColor: theme.colors.outlineVariant,
      marginTop: 2,
      marginRight: 10,
    },
    timelineBody: {
      flex: 1,
    },
    timelineTitle: {
      fontSize: 14,
      fontWeight: '700',
      color: theme.colors.onSurface,
    },
    timelineState: {
      fontSize: 12,
      fontWeight: '500',
      color: theme.colors.onSurfaceVariant,
    },
    timelineDesc: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
      marginTop: 2,
    },
    // ── 日志 ──
    logBox: {
      backgroundColor: theme.dark
        ? 'rgba(255,255,255,0.05)'
        : 'rgba(0,0,0,0.04)',
      borderRadius: 12,
      padding: 10,
      maxHeight: 220,
    },
    logEmpty: {
      fontSize: 12,
      color: theme.colors.onSurfaceVariant,
    },
    logLine: {
      fontSize: 11,
      lineHeight: 17,
      color: theme.colors.onSurfaceVariant,
    },
    // ── WebView 层 ──
    webLayer: {
      ...StyleSheet.absoluteFillObject,
      zIndex: 100,
      elevation: 100,
      backgroundColor: theme.colors.background,
    },
    webHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 8,
      height: 48,
    },
    webTitle: {
      flex: 1,
      fontSize: 13,
      marginLeft: 4,
    },
    webView: {
      flex: 1,
    },
    roleListBox: {
      marginTop: 12,
      paddingTop: 12,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: 'rgba(128,128,128,0.3)',
      gap: 8,
    },
    roleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    roleName: {
      fontSize: 14,
      fontWeight: '600',
      color: theme.colors.onSurface,
    },
    roleNameActive: {
      color: theme.colors.primary,
    },
  });
