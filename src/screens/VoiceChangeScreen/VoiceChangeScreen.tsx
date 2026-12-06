import React, {useEffect, useMemo, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {Card, Icon, Text} from 'react-native-paper';
import {GlassButton as Button} from '../../components/GlassButton';
import {observer} from 'mobx-react';

import {useTheme} from '../../hooks';
import {usePersistentMode} from '../../hooks/usePersistentMode';
import {ModeToggle} from '../../components/ModeToggle';
import {SubHeader} from '../../components/SubHeader';
import {Entrance} from '../../components/Entrance';
import {SectionLabel} from '../../components/SectionLabel';
import {cardRadius, glassButton} from '../../theme/cards';
import {ttsStore} from '../../store/TTSStore';
import {gptSovitsStore} from '../../store/GptSovitsStore';
import {voiceChangeStore} from '../../store/VoiceChangeStore';
import {rvcStore} from '../../store/RvcStore';
import {
  checkLangMismatch,
  detectTextLang,
  SYSTEM_ROUTABLE_LANGS,
  type LangMismatch,
} from '../../services/tts/textLang';
import {Theme} from '../../utils/types';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {SurfaceCard, GlassTextField} from '../../components/GlassSurface';

const CONVERT_MESSAGE_ID = 'voice-convert';

type CloudKind = 'rvc' | 'reread';

/**
 * 音色转换（二级页）。
 *
 * 云端两种形态：
 *  - RVC 变声（真变声）：录/选一段源音频，连 RVC 变声服务端换成目标音色。
 *  - 跨音色重读：把文字用 GPT-SoVITS 目标音色重新念一遍。
 * 本地：固定音色朗读（本机无变声引擎，如实标注）。
 */
export const VoiceChangeScreen: React.FC<{onBack?: () => void}> = observer(
  ({onBack}: {onBack?: () => void}) => {
    const theme = useTheme();
    const styles = useMemo(() => createStyles(theme), [theme]);

    // 液态玻璃风格下按钮 = 半透明玻璃底 + 高光描边（非玻璃风格展开空对象）
    const glassBtnOutlined = glassButton(theme);
    const glassBtnFilled = glassButton(theme, 'filled');
    // 玻璃底上的主操作用主色文字（Paper contained 的实底被玻璃底覆盖）
    const glassBtnText = theme.colors.primary;
    const [text, setText] = useState('');
    // 2026-12-04：默认本机，切换后持久化
    const [mode, setMode] = usePersistentMode('voiceChange');
    const [cloudKind, setCloudKind] = useState<CloudKind>('rvc');

    const gsv = gptSovitsStore;
    const vc = voiceChangeStore;
    const rvc = rvcStore;

    // 本地音色转换（PoC）：进页面就把模型目录/文件状态扫出来
    useEffect(() => {
      rvcStore.init().catch(() => {});
    }, []);

    // ── 跨音色重读（GPT-SoVITS）状态 ──
    const cloudBusy = gsv.isSynthesizing;
    const canReread =
      gsv.apiBase.length > 0 &&
      gsv.refAudioPath.trim().length > 0 &&
      text.trim().length > 0 &&
      !cloudBusy;

    // ── 本地状态 ──
    const voice = ttsStore.currentVoice;
    const playingLocal =
      ttsStore.playbackState.mode === 'playing' &&
      ttsStore.playbackState.messageId === CONVERT_MESSAGE_ID;
    const previewing = voice ? ttsStore.isPreviewingVoice(voice) : false;
    const previewPreparing = voice ? ttsStore.isPreparingVoice(voice) : false;
    const playPreparing = ttsStore.isPreparing(CONVERT_MESSAGE_ID);
    const localAvailable = ttsStore.isTTSAvailable;
    const canLocal =
      localAvailable && !!voice && text.trim().length > 0 && !playingLocal;

    const langMismatch: LangMismatch =
      mode === 'local'
        ? checkLangMismatch(text, voice)
        : {mismatched: false, textLang: 'en', voiceLang: '', hint: ''};
    const isRoutable =
      mode === 'local' &&
      langMismatch.mismatched &&
      SYSTEM_ROUTABLE_LANGS.includes(detectTextLang(text));

    const onStop = () => {
      if (mode === 'local') {
        ttsStore.stop().catch(() => {});
      } else if (cloudKind === 'rvc') {
        vc.stopPlayback();
      } else {
        gsv.stopPlayback();
      }
    };

    const playing =
      mode === 'local'
        ? playingLocal || playPreparing
        : cloudKind === 'rvc'
          ? vc.isPlaying || vc.isConverting
          : cloudBusy;

    return (
      // 2026-12-04：顶栏固定在滚动容器外（与模型/更多一致），不随滚动滚走。
      <View style={styles.root}>
        <SubHeader
          title="音色转换"
          onBack={onBack}
          pinned
          right={
            <ModeToggle
              mode={mode}
              onChange={next => {
                onStop();
                setMode(next);
              }}
            />
          }
        />
        <KeyboardAwareScrollView
          style={styles.scrollFlex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag">
          <View style={styles.content}>
            <Entrance index={0} screenKey="voiceChange">
              <SurfaceCard paper elevation={0} style={styles.tipCard}>
                <Card.Content>
                  <Text style={styles.tipTitle}>音色转换</Text>
                  <Text style={styles.tipText}>
                    把一段声音换成目标音色。云端支持 RVC 真变声和跨音色重读；
                    本地模式用固定音色朗读。
                  </Text>
                </Card.Content>
              </SurfaceCard>
            </Entrance>

            {mode === 'cloud' ? (
              <>
                <Entrance index={2} screenKey="voiceChange">
                  <SectionLabel title="变声方式" style={styles.sectionLabel} />
                  <View style={styles.chipWrap}>
                    {(
                      [
                        ['rvc', 'RVC 变声（真变声）'],
                        ['reread', '跨音色重读'],
                      ] as [CloudKind, string][]
                    ).map(([key, label]) => {
                      const active = cloudKind === key;
                      return (
                        <SurfaceCard
                          key={key}
                          forceFrosted
                          blur
                          blurAmount={12}
                          blurRounds={2}
                          radius={18}
                          rimWidth={active ? 1.6 : 0.8}
                          tint={active ? theme.colors.secondary : undefined}
                          tintOpacity={active ? 0.42 : undefined}
                          style={styles.modeBtn}
                          contentStyle={styles.modeBtnInner}
                          onPress={() => {
                            onStop();
                            setCloudKind(key);
                          }}>
                          <Text
                            style={[
                              styles.modeBtnLabel,
                              active && {
                                color: '#000000',
                                fontWeight: '700',
                              },
                            ]}>
                            {label}
                          </Text>
                        </SurfaceCard>
                      );
                    })}
                  </View>
                </Entrance>

                {cloudKind === 'rvc' ? (
                  <>
                    <Entrance index={3} screenKey="voiceChange">
                      <SectionLabel
                        title="源音频（要转换的声音）"
                        style={styles.sectionLabel}
                      />
                      <SurfaceCard paper elevation={0} style={styles.card}>
                        <Card.Content>
                          <View style={styles.rowGap}>
                            {vc.isRecording ? (
                              <Button
                                mode="contained"
                                icon="stop"
                                style={[styles.smallBtn, glassBtnFilled]}
                                labelStyle={styles.smallBtnLabel}
                                textColor={glassBtnText}
                                onPress={() => vc.endRecording()}>
                                停止录音
                              </Button>
                            ) : (
                              <Button
                                mode="outlined"
                                icon="microphone"
                                style={[styles.smallBtn, glassBtnOutlined]}
                                labelStyle={styles.smallBtnLabel}
                                onPress={() => vc.beginRecording()}>
                                录一段
                              </Button>
                            )}
                            <Button
                              mode="outlined"
                              icon="folder-open"
                              style={[styles.smallBtn, glassBtnOutlined]}
                              labelStyle={styles.smallBtnLabel}
                              onPress={() => vc.chooseSourceFile()}>
                              选文件
                            </Button>
                            {vc.hasSource ? (
                              <Button
                                mode="text"
                                compact
                                icon={vc.isPlaying ? 'stop' : 'play'}
                                style={[styles.smallBtn, glassBtnOutlined]}
                                labelStyle={styles.smallBtnLabel}
                                onPress={() => vc.previewSource()}>
                                {vc.isPlaying ? '停止' : '试听'}
                              </Button>
                            ) : null}
                          </View>
                          <Text style={styles.valueMeta} numberOfLines={1}>
                            {vc.isRecording
                              ? '正在录音…点「停止录音」结束'
                              : vc.sourceName
                                ? `当前：${vc.sourceName}`
                                : '还没有源音频，录一段或选一个文件（建议 WAV）'}
                          </Text>
                        </Card.Content>
                      </SurfaceCard>
                    </Entrance>

                    <Entrance index={4} screenKey="voiceChange">
                      <SectionLabel
                        title="RVC 变声服务"
                        style={styles.sectionLabel}
                      />
                      <SurfaceCard paper elevation={0} style={styles.card}>
                        <Card.Content>
                          <Text style={styles.fieldLabel}>服务地址</Text>
                          <GlassTextField
                            tintOpacity={0.68}
                            value={vc.rvcBaseUrl}
                            onChangeText={v => vc.setRvcBaseUrl(v)}
                            autoCapitalize="none"
                            autoCorrect={false}
                            style={styles.input}
                            inputStyle={styles.inputText}
                            placeholder="http://192.168.x.x:9870"
                          />
                          <View style={styles.verifyBtnRow}>
                            <Button
                              mode="outlined"
                              compact
                              loading={vc.serviceChecking}
                              style={[styles.smallBtn, glassBtnOutlined]}
                              labelStyle={styles.smallBtnLabel}
                              onPress={() => vc.checkService()}>
                              检测服务
                            </Button>
                          </View>
                          {vc.serviceOk !== null ? (
                            <Text
                              style={[
                                styles.verifyHint,
                                {
                                  color: vc.serviceOk
                                    ? theme.colors.primary
                                    : theme.colors.error,
                                },
                              ]}>
                              {vc.serviceOk
                                ? `✓ 服务已连通（${vc.serviceLatency}ms，${vc.serviceDetail}）`
                                : `✗ 连不上：${vc.serviceDetail}`}
                            </Text>
                          ) : null}
                          <Text style={styles.fieldLabel}>
                            目标音色模型（.pth 文件名）
                          </Text>
                          <GlassTextField
                            tintOpacity={0.68}
                            value={vc.modelName}
                            onChangeText={v => vc.setModelName(v)}
                            autoCapitalize="none"
                            autoCorrect={false}
                            style={styles.input}
                            inputStyle={styles.inputText}
                            placeholder="my_voice.pth"
                          />
                          <View style={styles.twoCol}>
                            <View style={styles.flex1}>
                              <Text style={styles.fieldLabel}>
                                变调（半音）
                              </Text>
                              <GlassTextField
                                tintOpacity={0.68}
                                keyboardType="numbers-and-punctuation"
                                value={String(vc.f0UpKey)}
                                onChangeText={v =>
                                  vc.setF0UpKey(Number(v) || 0)
                                }
                                style={styles.input}
                                inputStyle={styles.inputText}
                                placeholder="0"
                              />
                            </View>
                            <View style={styles.flex1}>
                              <Text style={styles.fieldLabel}>检索比例</Text>
                              <GlassTextField
                                tintOpacity={0.68}
                                keyboardType="decimal-pad"
                                value={String(vc.indexRate)}
                                onChangeText={v => vc.setIndexRate(Number(v))}
                                style={styles.input}
                                inputStyle={styles.inputText}
                                placeholder="0.75"
                              />
                            </View>
                          </View>
                          <SurfaceCard style={styles.hintPill}>
                            <Text style={styles.hintText}>
                              需要你在电脑上跑一个 RVC 变声服务（脚本见交接目录
                              rvc_server.py）。音频以 base64
                              上传，换好音色后返回，本机不落模型。
                            </Text>
                          </SurfaceCard>
                        </Card.Content>
                      </SurfaceCard>
                    </Entrance>

                    <Entrance index={5} screenKey="voiceChange">
                      {vc.error ? (
                        <SurfaceCard
                          tint="#EF4444"
                          tintOpacity={0.14}
                          style={styles.errorBox}>
                          <Text style={styles.errorText}>{vc.error}</Text>
                        </SurfaceCard>
                      ) : vc.hint ? (
                        <SurfaceCard style={styles.hintPill}>
                          <Text style={styles.hintText}>{vc.hint}</Text>
                        </SurfaceCard>
                      ) : (
                        <SurfaceCard style={styles.hintPill}>
                          <Text style={styles.hintText}>
                            源音频 + 服务地址 +
                            模型名三项齐了就能变声。首次变声服务端要加载模型，可能等几秒。
                          </Text>
                        </SurfaceCard>
                      )}

                      {vc.isConverting ? (
                        <Button
                          mode="contained"
                          style={[styles.genBtn, glassBtnFilled]}
                          loading
                          icon="cog"
                          textColor={glassBtnText}>
                          {vc.uploadPct != null && vc.uploadPct < 1
                            ? `上传音频 ${Math.round(vc.uploadPct * 100)}%`
                            : '正在变声…'}
                        </Button>
                      ) : vc.resultPath ? (
                        <View style={styles.rowGap}>
                          <Button
                            mode="contained"
                            style={[
                              styles.genBtn,
                              styles.flex1,
                              glassBtnFilled,
                            ]}
                            icon={vc.isPlaying ? 'stop' : 'play'}
                            textColor={glassBtnText}
                            onPress={() => vc.playResult()}>
                            {vc.isPlaying ? '停止播放' : '播放结果'}
                          </Button>
                          <Button
                            mode="outlined"
                            style={[
                              styles.genBtn,
                              styles.flex1,
                              glassBtnOutlined,
                            ]}
                            onPress={() => vc.convert()}>
                            再变一次
                          </Button>
                          {/* 2026-11-22 全语音功能接入：手动下载本次结果到
                            Download 目录（文件管理刷新可见，永不被自动清理） */}
                          <Button
                            mode="outlined"
                            style={[styles.genBtn, glassBtnOutlined]}
                            icon="download"
                            loading={vc.downloadingResult}
                            disabled={vc.downloadingResult}
                            onPress={() => vc.downloadResult()}>
                            {vc.downloadingResult ? '下载中…' : '下载本次语音'}
                          </Button>
                        </View>
                      ) : (
                        <SurfaceCard
                          forceFrosted
                          blur
                          blurAmount={12}
                          blurRounds={2}
                          radius={20}
                          rimWidth={1}
                          style={styles.genBtn}
                          contentStyle={styles.genBtnInner}
                          disabled={
                            !vc.hasSource || !vc.modelName || !vc.rvcBaseUrl
                          }
                          onPress={() => vc.convert()}>
                          <Icon
                            source="cog"
                            size={20}
                            color={theme.colors.primary}
                          />
                          <Text
                            style={[
                              styles.genBtnText,
                              {color: theme.colors.primary},
                            ]}>
                            开始变声
                          </Text>
                        </SurfaceCard>
                      )}
                    </Entrance>
                  </>
                ) : (
                  <>
                    <Entrance index={3} screenKey="voiceChange">
                      <SectionLabel
                        title="GPT-SoVITS 服务"
                        style={styles.sectionLabel}
                      />
                      <SurfaceCard paper elevation={0} style={styles.card}>
                        <Card.Content>
                          <Text style={styles.fieldLabel}>服务地址</Text>
                          <GlassTextField
                            tintOpacity={0.68}
                            value={gsv.apiBaseUrl}
                            onChangeText={v => gsv.setApiBaseUrl(v)}
                            autoCapitalize="none"
                            autoCorrect={false}
                            style={styles.input}
                            inputStyle={styles.inputText}
                            placeholder="http://192.168.x.x:9880"
                          />
                          <View style={styles.rowBetween}>
                            <Text style={styles.statusText}>
                              {gsv.apiStatus === 'online'
                                ? `● 已连接${gsv.apiLatency != null ? ` · ${gsv.apiLatency}ms` : ''}`
                                : gsv.apiStatus === 'checking'
                                  ? '检测中…'
                                  : gsv.apiStatus === 'offline'
                                    ? '未连接'
                                    : '尚未检测'}
                            </Text>
                            <Button
                              mode="outlined"
                              compact
                              style={[styles.smallBtn, glassBtnOutlined]}
                              labelStyle={styles.smallBtnLabel}
                              loading={gsv.apiStatus === 'checking'}
                              onPress={() => gsv.checkConnection()}>
                              检测连接
                            </Button>
                          </View>
                        </Card.Content>
                      </SurfaceCard>
                    </Entrance>

                    <Entrance index={4} screenKey="voiceChange">
                      <SectionLabel
                        title="目标音色（要换成的声音）"
                        style={styles.sectionLabel}
                      />
                      <SurfaceCard paper elevation={0} style={styles.card}>
                        <Card.Content>
                          <Text style={styles.fieldLabel}>
                            目标音色参考音频（服务端路径）
                          </Text>
                          <GlassTextField
                            tintOpacity={0.68}
                            value={gsv.refAudioPath}
                            onChangeText={v => gsv.setRefAudioPath(v)}
                            autoCapitalize="none"
                            autoCorrect={false}
                            style={styles.input}
                            inputStyle={styles.inputText}
                            placeholder="D:/GPT-SoVITS/refs/target.wav"
                          />
                          <Text style={styles.fieldLabel}>
                            参考音频里说的文本
                          </Text>
                          <GlassTextField
                            tintOpacity={0.68}
                            value={gsv.promptText}
                            onChangeText={v => gsv.setPromptText(v)}
                            style={styles.input}
                            inputStyle={styles.inputText}
                            placeholder="参考音频对应的文字（尽量一致）"
                          />
                          {gsv.roles.length > 0 ? (
                            <SurfaceCard rimWidth={1.6} style={styles.rolesBox}>
                              <Text style={styles.rolesTitle}>
                                已保存的角色包
                              </Text>
                              {gsv.roles.map(r => (
                                <View key={r.id} style={styles.roleRow}>
                                  <Text
                                    style={styles.roleName}
                                    numberOfLines={1}>
                                    {r.name}
                                    {gsv.activeRoleId === r.id
                                      ? '（当前）'
                                      : ''}
                                  </Text>
                                  <Button
                                    mode="text"
                                    compact
                                    style={[styles.smallBtn, glassBtnOutlined]}
                                    labelStyle={styles.smallBtnLabel}
                                    onPress={() => gsv.selectRole(r.id)}>
                                    选用
                                  </Button>
                                </View>
                              ))}
                            </SurfaceCard>
                          ) : null}
                        </Card.Content>
                      </SurfaceCard>
                    </Entrance>

                    <Entrance index={5} screenKey="voiceChange">
                      <SectionLabel
                        title="要重读的文字（原音频说的内容）"
                        style={styles.sectionLabel}
                      />
                      <SurfaceCard paper elevation={0} style={styles.card}>
                        <Card.Content>
                          <GlassTextField
                            tintOpacity={0.68}
                            multiline
                            numberOfLines={4}
                            value={text}
                            onChangeText={setText}
                            style={styles.textArea}
                            inputStyle={styles.textAreaText}
                            placeholder="输入原音频说的文字，将用目标音色重读"
                          />
                        </Card.Content>
                      </SurfaceCard>
                    </Entrance>

                    <Entrance index={6} screenKey="voiceChange">
                      {gsv.error ? (
                        <SurfaceCard
                          tint="#EF4444"
                          tintOpacity={0.14}
                          style={styles.errorBox}>
                          <Text style={styles.errorText}>{gsv.error}</Text>
                        </SurfaceCard>
                      ) : (
                        <SurfaceCard style={styles.hintPill}>
                          <Text style={styles.hintText}>
                            这是「跨音色重读」，不是逐帧换声。要真正保留原音频、只换音色，请用上面的
                            RVC 变声。
                          </Text>
                        </SurfaceCard>
                      )}
                      {playing ? (
                        <Button
                          mode="contained"
                          style={[styles.genBtn, glassBtnFilled]}
                          icon="stop"
                          textColor={glassBtnText}
                          onPress={onStop}>
                          停止
                        </Button>
                      ) : (
                        <Button
                          mode="contained"
                          style={[styles.genBtn, glassBtnFilled]}
                          icon="play"
                          textColor={glassBtnText}
                          disabled={!canReread}
                          onPress={() => gsv.synthesize(text)}>
                          开始重读
                        </Button>
                      )}
                    </Entrance>
                  </>
                )}
              </>
            ) : (
              <>
                {!localAvailable ? (
                  <Entrance index={2} screenKey="voiceChange">
                    <SurfaceCard style={styles.warnBox}>
                      <Icon
                        source="alert-circle-outline"
                        size={16}
                        color={theme.colors.onSurfaceVariant}
                      />
                      <View style={styles.warnBody}>
                        <Text style={styles.warnText}>
                          {ttsStore.ttsBlockMessage}
                        </Text>
                        <Button
                          mode="text"
                          compact
                          style={[styles.warnBtn, glassBtnOutlined]}
                          onPress={() => ttsStore.setUserTTSOverride(true)}
                          labelStyle={styles.warnBtnLabel}>
                          打开语音功能
                        </Button>
                      </View>
                    </SurfaceCard>
                  </Entrance>
                ) : null}

                <Entrance index={3} screenKey="voiceChange">
                  <SectionLabel title="音色" style={styles.sectionLabel} />
                  <SurfaceCard paper elevation={0} style={styles.card}>
                    <Card.Content>
                      <View style={styles.voiceHeader}>
                        <View style={styles.voiceInfo}>
                          <Text style={styles.valueName} numberOfLines={1}>
                            {voice ? voice.name : '还没有选择音色'}
                          </Text>
                          <Text style={styles.valueMeta} numberOfLines={1}>
                            {voice
                              ? `来源：${
                                  voice.engine === 'system'
                                    ? '系统引擎'
                                    : voice.engine.charAt(0).toUpperCase() +
                                      voice.engine.slice(1)
                                }${voice.language ? ` · ${voice.language}` : ''}`
                              : '点右侧「更换」挑一个，系统音色开箱即用'}
                          </Text>
                        </View>
                        <View style={styles.voiceActions}>
                          <Button
                            mode="outlined"
                            compact
                            style={[styles.smallBtn, glassBtnOutlined]}
                            labelStyle={styles.smallBtnLabel}
                            onPress={() => ttsStore.openSetupSheet()}>
                            更换
                          </Button>
                          {voice ? (
                            <Button
                              mode="text"
                              compact
                              loading={previewing && previewPreparing}
                              icon={previewing ? 'stop' : 'play'}
                              style={[styles.smallBtn, glassBtnOutlined]}
                              labelStyle={styles.smallBtnLabel}
                              onPress={() => {
                                if (previewing) {
                                  onStop();
                                } else {
                                  ttsStore.preview(voice).catch(() => {});
                                }
                              }}>
                              {previewing
                                ? previewPreparing
                                  ? '加载中…'
                                  : '停止'
                                : '试听'}
                            </Button>
                          ) : null}
                        </View>
                      </View>
                    </Card.Content>
                  </SurfaceCard>
                </Entrance>

                <Entrance index={4} screenKey="voiceChange">
                  <SurfaceCard style={styles.warnBox}>
                    <Icon
                      source="information-outline"
                      size={16}
                      color={theme.colors.onSurfaceVariant}
                    />
                    <Text style={styles.warnText}>
                      本机现在也能做端侧真变声（实验性）：先在下方「机型验证」导入模型，再用「本地变声」。
                      没导入模型时，本地只能用固定音色朗读文字。
                    </Text>
                  </SurfaceCard>
                </Entrance>

                <Entrance index={5} screenKey="voiceChange">
                  <SectionLabel
                    title="机型验证（本地音色转换 · 实验性）"
                    style={styles.sectionLabel}
                  />
                  <SurfaceCard paper elevation={0} style={styles.card}>
                    <Card.Content>
                      <Text style={styles.verifyMeta}>
                        {`内存 ${(rvc.deviceRamBytes / 1073741824).toFixed(1)} GB · 可用存储 ${(
                          rvc.freeDiskBytes / 1073741824
                        ).toFixed(1)} GB`}
                      </Text>
                      <Text style={styles.verifyMeta}>
                        {rvc.shared
                          ? `contentvec ${
                              rvc.shared.contentvecFp16.exists
                                ? '✓'
                                : rvc.shared.contentvecFp32.exists
                                  ? '✓ (fp32)'
                                  : '✗'
                            } · fcpe ${rvc.shared.fcpe.exists ? '✓' : '✗'} · 音色 ${
                              rvc.voices.filter(v => v.netGExists).length
                            } 个`
                          : '扫描模型目录…'}
                      </Text>
                      <Text style={styles.verifyHint}>{rvc.importHint}</Text>
                      <View style={styles.verifyBtnRow}>
                        <SurfaceCard
                          forceFrosted
                          blur
                          blurAmount={12}
                          blurRounds={2}
                          radius={14}
                          rimWidth={1}
                          style={styles.frostBtn}
                          contentStyle={styles.frostBtnInner}
                          disabled={rvc.downloading || rvc.modelsReady}
                          onPress={() => rvcStore.downloadShared()}>
                          <Text
                            style={[
                              styles.frostBtnText,
                              {
                                color: rvc.modelsReady
                                  ? theme.colors.onSurfaceVariant
                                  : theme.colors.primary,
                              },
                            ]}>
                            {rvc.modelsReady
                              ? '共享模型已就绪'
                              : rvc.downloading
                                ? '下载中…'
                                : '下载共享模型（约 425MB）'}
                          </Text>
                        </SurfaceCard>
                        {rvc.mirrorConfigured ? (
                          <SurfaceCard
                            forceFrosted
                            blur
                            blurAmount={12}
                            blurRounds={2}
                            radius={14}
                            rimWidth={1}
                            style={styles.frostBtn}
                            contentStyle={styles.frostBtnInner}
                            disabled={rvc.downloading || rvc.defaultVoiceReady}
                            onPress={() => rvcStore.downloadVoice('f0g40k')}>
                            <Text
                              style={[
                                styles.frostBtnText,
                                {
                                  color: rvc.defaultVoiceReady
                                    ? theme.colors.onSurfaceVariant
                                    : theme.colors.primary,
                                },
                              ]}>
                              {rvc.defaultVoiceReady
                                ? '默认音色已就绪'
                                : '下载默认音色'}
                            </Text>
                          </SurfaceCard>
                        ) : null}
                      </View>
                      {rvc.downloading ? (
                        <Text style={styles.verifyHint}>
                          {`${rvc.downloadLabel} · ${Math.round(
                            rvc.downloadRatio * 100,
                          )}%`}
                        </Text>
                      ) : null}
                      <View style={styles.verifyBtnRow}>
                        <SurfaceCard
                          forceFrosted
                          blur
                          blurAmount={12}
                          blurRounds={2}
                          radius={14}
                          rimWidth={1}
                          style={styles.frostBtn}
                          contentStyle={styles.frostBtnInner}
                          disabled={rvc.importing || rvc.benchmarkRunning}
                          onPress={() => rvcStore.importFromDownloads()}>
                          <Text
                            style={[
                              styles.frostBtnText,
                              {color: theme.colors.primary},
                            ]}>
                            {rvc.importing ? '导入中…' : '从 Download 导入'}
                          </Text>
                        </SurfaceCard>
                        {rvc.downloading ? (
                          <Button
                            mode="outlined"
                            compact
                            style={[styles.smallBtn, glassBtnOutlined]}
                            labelStyle={styles.smallBtnLabel}
                            onPress={() => rvcStore.cancelDownload()}>
                            取消
                          </Button>
                        ) : null}
                        <SurfaceCard
                          forceFrosted
                          blur
                          blurAmount={12}
                          blurRounds={2}
                          radius={14}
                          rimWidth={1}
                          style={styles.frostBtn}
                          contentStyle={styles.frostBtnInner}
                          disabled={
                            !rvc.benchmarkReady && !rvc.benchmarkRunning
                          }
                          onPress={() => rvcStore.runBenchmark()}>
                          <Text
                            style={[
                              styles.frostBtnText,
                              {color: theme.colors.primary},
                            ]}>
                            {rvc.benchmarkRunning ? '验证中…' : '开始机型验证'}
                          </Text>
                        </SurfaceCard>
                      </View>
                      {rvc.importMsg ? (
                        <Text style={styles.verifyHint}>{rvc.importMsg}</Text>
                      ) : null}
                      {rvc.importError ? (
                        <Text style={styles.verifyError}>
                          {rvc.importError}
                        </Text>
                      ) : null}
                      {rvc.benchmarkResult ? (
                        <View style={styles.verifyResult}>
                          <Text style={styles.verifyVerdict}>
                            {rvc.benchmarkResult.ok
                              ? `✅ ${rvc.benchmarkResult.verdictText}`
                              : `❌ ${rvc.benchmarkResult.verdictText}`}
                          </Text>
                          {rvc.benchmarkResult.ok ? (
                            <>
                              <Text style={styles.verifyMeta}>
                                {`加载 ${rvc.benchmarkResult.sessionsLoadedMs}ms · 特征 ${rvc.benchmarkResult.stages.contentvecMs}ms · F0 ${rvc.benchmarkResult.stages.f0Ms}ms · 生成 ${rvc.benchmarkResult.stages.netGMs}ms · 总 ${rvc.benchmarkResult.stages.totalMs}ms`}
                              </Text>
                              <SurfaceCard
                                forceFrosted
                                blur
                                blurAmount={12}
                                blurRounds={2}
                                radius={14}
                                rimWidth={1}
                                style={styles.frostBtn}
                                contentStyle={styles.frostBtnInner}
                                onPress={() => rvcStore.togglePreviewResult()}>
                                <Icon
                                  source={rvc.playingResult ? 'stop' : 'play'}
                                  size={16}
                                  color={theme.colors.primary}
                                />
                                <Text
                                  style={[
                                    styles.frostBtnText,
                                    {color: theme.colors.primary},
                                  ]}>
                                  {rvc.playingResult
                                    ? '停止试听'
                                    : '试听转换结果'}
                                </Text>
                              </SurfaceCard>
                            </>
                          ) : null}
                        </View>
                      ) : null}
                    </Card.Content>
                  </SurfaceCard>
                </Entrance>

                <Entrance index={6} screenKey="voiceChange">
                  <SectionLabel
                    title="本地变声（端侧 RVC · 实验性）"
                    style={styles.sectionLabel}
                  />
                  {/* 卡片 A：输入设置 —— 目标音色 + 源音频 */}
                  <SurfaceCard paper elevation={0} style={styles.card}>
                    <Card.Content>
                      <Text style={styles.rvcGroupTitle}>① 选择输入</Text>
                      <View style={styles.rvcCols}>
                        <View style={styles.rvcCol}>
                          <Text style={styles.fieldLabelSmall}>目标音色</Text>
                          {rvc.readyVoices.length > 0 ? (
                            <View style={[styles.verifyBtnRow, styles.wrapRow]}>
                              {rvc.readyVoices.map(v => {
                                const active =
                                  (rvc.selectedVoiceId ??
                                    rvc.readyVoices[0]?.voiceId) === v.voiceId;
                                return (
                                  <SurfaceCard
                                    key={v.voiceId}
                                    forceFrosted
                                    blur
                                    blurAmount={12}
                                    blurRounds={2}
                                    radius={14}
                                    rimWidth={active ? 1.6 : 0.8}
                                    tint={
                                      active
                                        ? theme.colors.secondary
                                        : undefined
                                    }
                                    tintOpacity={active ? 0.42 : undefined}
                                    style={styles.frostBtn}
                                    contentStyle={styles.frostBtnInner}
                                    onPress={() =>
                                      rvcStore.setSelectedVoiceId(v.voiceId)
                                    }>
                                    <Text
                                      style={[
                                        styles.frostBtnText,
                                        {color: theme.colors.primary},
                                        active && {
                                          color: '#000000',
                                          fontWeight: '700',
                                        },
                                      ]}>
                                      {v.voiceId}
                                    </Text>
                                  </SurfaceCard>
                                );
                              })}
                            </View>
                          ) : (
                            <Text style={styles.verifyHint}>
                              还没有可用音色，先去「机型验证」导入
                            </Text>
                          )}
                        </View>

                        <View style={styles.rvcCol}>
                          <Text style={styles.fieldLabelSmall}>源音频</Text>
                          <View style={[styles.verifyBtnRow, styles.wrapRow]}>
                            <SurfaceCard
                              forceFrosted
                              blur
                              blurAmount={12}
                              blurRounds={2}
                              radius={14}
                              rimWidth={1}
                              style={styles.frostBtn}
                              contentStyle={styles.frostBtnInner}
                              onPress={() =>
                                rvc.localRecording
                                  ? rvcStore.endRecord()
                                  : rvcStore.beginRecord()
                              }>
                              <Text
                                style={[
                                  styles.frostBtnText,
                                  {color: theme.colors.primary},
                                ]}>
                                {rvc.localRecording ? '停止' : '录一段'}
                              </Text>
                            </SurfaceCard>
                            <SurfaceCard
                              forceFrosted
                              blur
                              blurAmount={12}
                              blurRounds={2}
                              radius={14}
                              rimWidth={1}
                              style={styles.frostBtn}
                              contentStyle={styles.frostBtnInner}
                              disabled={rvc.localRecording}
                              onPress={() => rvcStore.pickLocalSource()}>
                              <Text
                                style={[
                                  styles.frostBtnText,
                                  {color: theme.colors.primary},
                                ]}>
                                选文件
                              </Text>
                            </SurfaceCard>
                          </View>
                        </View>
                      </View>
                    </Card.Content>
                  </SurfaceCard>

                  {/* 卡片 B：执行变声 + 结果操作。与输入分开，按钮不再挤在一起 */}
                  <SurfaceCard
                    paper
                    elevation={0}
                    style={[styles.card, styles.rvcActionCard]}>
                    <Card.Content>
                      <Text style={styles.rvcGroupTitle}>② 开始变声</Text>
                      <View style={styles.verifyBtnRow}>
                        <SurfaceCard
                          forceFrosted
                          blur
                          blurAmount={12}
                          blurRounds={2}
                          radius={14}
                          rimWidth={1}
                          style={styles.frostBtn}
                          contentStyle={styles.frostBtnInner}
                          disabled={
                            !rvc.localCanConvert && !rvc.convertingLocal
                          }
                          onPress={() => rvcStore.convertLocal()}>
                          <Text
                            style={[
                              styles.frostBtnText,
                              {color: theme.colors.primary},
                            ]}>
                            {rvc.convertingLocal ? '变声中…' : '本地变声'}
                          </Text>
                        </SurfaceCard>
                        {rvc.localResult ? (
                          <Button
                            mode="outlined"
                            compact
                            icon={rvc.playingLocal ? 'stop' : 'play'}
                            style={[styles.smallBtn, glassBtnOutlined]}
                            labelStyle={styles.smallBtnLabel}
                            onPress={() => rvcStore.togglePlayLocal()}>
                            {rvc.playingLocal ? '停止' : '播放结果'}
                          </Button>
                        ) : null}
                        {rvc.localResult ? (
                          <Button
                            mode="outlined"
                            compact
                            icon="download"
                            style={[styles.smallBtn, glassBtnOutlined]}
                            labelStyle={styles.smallBtnLabel}
                            loading={rvc.downloadingLocalResult}
                            disabled={rvc.downloadingLocalResult}
                            onPress={() => rvcStore.downloadLocalResult()}>
                            {rvc.downloadingLocalResult ? '下载中…' : '下载'}
                          </Button>
                        ) : null}
                      </View>
                      {rvc.localError ? (
                        <Text style={styles.verifyError}>{rvc.localError}</Text>
                      ) : null}
                      {rvc.localHint ? (
                        <Text style={styles.verifyHint}>{rvc.localHint}</Text>
                      ) : null}
                    </Card.Content>
                  </SurfaceCard>
                </Entrance>

                <Entrance index={7} screenKey="voiceChange">
                  <SectionLabel
                    title="要朗读的文字"
                    style={styles.sectionLabel}
                  />
                  <SurfaceCard paper elevation={0} style={styles.card}>
                    <Card.Content>
                      <GlassTextField
                        tintOpacity={0.68}
                        multiline
                        numberOfLines={4}
                        value={text}
                        onChangeText={setText}
                        style={styles.textArea}
                        inputStyle={styles.textAreaText}
                        placeholder="输入要朗读的文字"
                      />
                      {mode === 'local' && langMismatch.mismatched ? (
                        isRoutable ? (
                          <SurfaceCard
                            tint="#3B82F6"
                            tintOpacity={0.12}
                            style={[styles.warnBox, styles.warnBoxInCard]}>
                            <Text style={[styles.warnText, {color: '#475569'}]}>
                              检测到
                              {langMismatch.textLang === 'zh'
                                ? '中文'
                                : langMismatch.textLang === 'ja'
                                  ? '日语'
                                  : '韩语'}
                              ，播放时会自动改用 Supertonic（或系统语音）朗读。
                            </Text>
                          </SurfaceCard>
                        ) : (
                          <SurfaceCard
                            style={[styles.warnBox, styles.warnBoxInCard]}>
                            <Text style={styles.warnText}>
                              {langMismatch.hint}
                            </Text>
                            <Button
                              mode="text"
                              compact
                              style={[styles.warnBtn, glassBtnOutlined]}
                              onPress={() => ttsStore.openSetupSheet()}
                              labelStyle={styles.warnBtnLabel}>
                              更换音色
                            </Button>
                          </SurfaceCard>
                        )
                      ) : null}
                    </Card.Content>
                  </SurfaceCard>
                </Entrance>

                <Entrance index={7} screenKey="voiceChange">
                  {mode === 'local' ? (
                    playPreparing ? (
                      <SurfaceCard style={styles.hintPill}>
                        <Text style={styles.hintText}>
                          正在加载音色…首次使用这个音色要先把它读进内存，可能要几秒。
                        </Text>
                      </SurfaceCard>
                    ) : ttsStore.speechError ? (
                      <SurfaceCard
                        tint="#EF4444"
                        tintOpacity={0.14}
                        style={styles.errorBox}>
                        <Text style={styles.errorText}>
                          {ttsStore.speechError}
                        </Text>
                      </SurfaceCard>
                    ) : ttsStore.speechHint ? (
                      <SurfaceCard style={styles.hintPill}>
                        <Text style={styles.hintText}>
                          {ttsStore.speechHint}
                        </Text>
                      </SurfaceCard>
                    ) : null
                  ) : null}

                  {playing ? (
                    <Button
                      mode="contained"
                      style={[styles.genBtn, glassBtnFilled]}
                      loading={mode === 'local' && playPreparing}
                      icon="stop"
                      textColor={glassBtnText}
                      onPress={onStop}>
                      {mode === 'local' && playPreparing
                        ? '正在加载音色…'
                        : '停止'}
                    </Button>
                  ) : (
                    <Button
                      mode="contained"
                      style={[styles.genBtn, glassBtnFilled]}
                      icon="play"
                      textColor={glassBtnText}
                      disabled={!canLocal}
                      onPress={() =>
                        ttsStore.play(CONVERT_MESSAGE_ID, text).catch(() => {})
                      }>
                      生成语音
                    </Button>
                  )}
                </Entrance>
              </>
            )}

            <View style={styles.bottomSpace} />
          </View>
        </KeyboardAwareScrollView>
      </View>
    );
  },
);

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    // 顶栏固定在容器外层，滚动区占满剩余高度
    root: {flex: 1},
    scrollFlex: {flex: 1, backgroundColor: 'transparent'},
    scroll: {flex: 1, backgroundColor: 'transparent'},
    scrollContent: {paddingBottom: 0},
    content: {paddingHorizontal: 16, paddingTop: 4, paddingBottom: 126},
    bottomSpace: {height: 40},
    sectionLabel: {marginTop: 22, marginBottom: 10},
    tipCard: {
      borderRadius: cardRadius(),
      backgroundColor: theme.colors.surface,
      marginTop: 4,
    },
    tipTitle: {
      fontSize: 18,
      fontWeight: '800',
      color: theme.colors.onSurface,
      marginBottom: 6,
    },
    tipText: {
      fontSize: 13,
      lineHeight: 20,
      color: theme.colors.onSurfaceVariant,
    },
    chipWrap: {flexDirection: 'row', gap: 10, flexWrap: 'wrap'},
    modeBtn: {borderRadius: 17},
    modeBtnInner: {
      paddingHorizontal: 16,
      paddingVertical: 8,
      alignItems: 'center',
      justifyContent: 'center',
    },
    modeBtnLabel: {fontSize: 13},
    card: {borderRadius: cardRadius(), backgroundColor: theme.colors.surface},
    rowBetween: {flexDirection: 'row', alignItems: 'center', gap: 10},
    rowGap: {
      flexDirection: 'row',
      gap: 10,
      flexWrap: 'wrap',
      alignItems: 'center',
    },
    flex1: {flex: 1, flexShrink: 1},
    // 音色卡片：左侧名称/来源，右侧「更换 + 试听」同一行（原来按钮竖排，卡片很高）
    voiceHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginBottom: 4,
    },
    voiceInfo: {flex: 1, flexShrink: 1},
    voiceActions: {flexDirection: 'row', alignItems: 'center', gap: 8},
    twoCol: {flexDirection: 'row', gap: 10},
    valueName: {fontSize: 15, fontWeight: '700', color: theme.colors.onSurface},
    valueMeta: {
      fontSize: 12,
      lineHeight: 17,
      color: theme.colors.onSurfaceVariant,
      marginTop: 4,
    },
    fieldLabel: {
      fontSize: 13,
      fontWeight: '600',
      color: theme.colors.onSurface,
      marginBottom: 6,
      marginTop: 4,
    },
    // 字段标题 + 右侧状态（「已选：xxx」「当前：xxx」）同一行，省掉一整行
    fieldLabelRow: {
      flexDirection: 'row',
      alignItems: 'baseline',
      justifyContent: 'space-between',
      gap: 8,
      marginTop: 4,
      marginBottom: 6,
    },
    input: {
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 8,
      marginBottom: 10,
      backgroundColor: theme.colors.background,
    },
    inputText: {fontSize: 13, color: theme.colors.onSurface},
    textArea: {
      borderRadius: 12,
      paddingHorizontal: 12,
      paddingVertical: 12,
      minHeight: 96,
      marginBottom: 10,
      backgroundColor: theme.colors.background,
    },
    textAreaText: {fontSize: 13, color: theme.colors.onSurface},
    smallBtn: {borderRadius: 999},
    // 磨砂按钮（真模糊）
    frostBtn: {borderRadius: 14},
    frostBtnInner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 12,
      paddingVertical: 9,
    },
    frostBtnText: {fontSize: 12.5, fontWeight: '600'},
    smallBtnLabel: {fontSize: 13},
    previewBtn: {alignSelf: 'flex-start', marginTop: 6, marginBottom: 2},
    previewBtnLabel: {fontSize: 13},
    statusText: {
      fontSize: 13,
      fontWeight: '600',
      color: theme.colors.onSurface,
    },
    rolesBox: {marginTop: 10, padding: 10, borderRadius: 14},
    rolesTitle: {
      fontSize: 12,
      fontWeight: '700',
      color: theme.colors.onSurfaceVariant,
      marginBottom: 4,
    },
    roleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 10,
    },
    roleName: {flex: 1, fontSize: 13, color: theme.colors.onSurface},
    warnBox: {
      flexDirection: 'row',
      alignItems: 'flex-start',
      gap: 6,
      marginTop: 16,
      padding: 12,
      borderRadius: cardRadius(),
      backgroundColor: theme.colors.surfaceVariant,
    },
    warnBoxInCard: {marginTop: 12},
    warnBody: {flex: 1},
    warnText: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
    },
    warnBtn: {borderRadius: 999, alignSelf: 'flex-start', marginTop: 2},
    warnBtnLabel: {fontSize: 12, marginHorizontal: 0},
    verifyMeta: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
    },
    verifyHint: {
      fontSize: 11,
      lineHeight: 16,
      color: theme.colors.onSurfaceVariant,
      marginTop: 8,
    },
    verifyError: {
      fontSize: 12,
      color: theme.colors.error,
      marginTop: 8,
    },
    // 本地变声：目标音色 / 源音频 两个等高块（各含标题 + 选项 + 一行小字），
    // 块间距 12，避免两块挨得太近。
    rvcField: {
      marginTop: 4,
      marginBottom: 12,
    },
    // 本地变声第一行：目标音色 / 源音频 左右两列，标题与控件都对齐
    rvcCols: {
      flexDirection: 'row',
      gap: 12,
      marginTop: 4,
      marginBottom: 8,
    },
    rvcCol: {flex: 1, minWidth: 0},
    // 分组小标题（① 选择输入 / ② 开始变声）：让两张卡片各自职责一眼可见
    rvcGroupTitle: {
      fontSize: 12,
      fontWeight: '700',
      color: theme.colors.primary,
      marginBottom: 8,
    },
    // 执行卡片与输入卡片之间的间距
    rvcActionCard: {
      marginTop: 12,
    },
    fieldLabelSmall: {
      fontSize: 12,
      fontWeight: '600',
      color: theme.colors.onSurface,
      marginBottom: 2,
    },
    wrapRow: {flexWrap: 'wrap', marginTop: 6, gap: 8},
    verifyBtnRow: {
      flexDirection: 'row',
      gap: 10,
      marginTop: 10,
    },
    verifyResult: {marginTop: 10},
    verifyVerdict: {
      fontSize: 13,
      fontWeight: '600',
      color: theme.colors.onSurface,
    },
    hintPill: {
      marginTop: 22,
      padding: 12,
      borderRadius: cardRadius(),
    },
    hintText: {
      fontSize: 12,
      lineHeight: 18,
      color: theme.colors.onSurfaceVariant,
    },
    errorBox: {
      borderRadius: cardRadius(),
      padding: 12,
      marginTop: 22,
      backgroundColor: 'rgba(239,68,68,0.12)',
    },
    errorText: {fontSize: 12, lineHeight: 18, color: '#B91C1C'},
    genBtn: {marginTop: 12, borderRadius: 20},
    genBtnInner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
      paddingVertical: 14,
    },
    genBtnText: {fontSize: 15, fontWeight: '700'},
  });
