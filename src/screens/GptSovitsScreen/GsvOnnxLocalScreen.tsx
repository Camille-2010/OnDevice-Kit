import React, {useEffect, useMemo, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {Icon} from 'react-native-paper';
import {GlassButton as Button} from '../../components/GlassButton';
import {observer} from 'mobx-react-lite';

import {pick, types} from '@react-native-documents/picker';

import {useTheme} from '../../hooks';
import {Entrance} from '../../components/Entrance';
import {gsvOnnxStore} from '../../store/GsvOnnxStore';
import {cardRadius, glassButton} from '../../theme/cards';
import {Theme} from '../../utils/types';
import {GsvPageTopBar} from './GsvPageTopBar';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {SurfaceCard, GlassTextField} from '../../components/GlassSurface';
import {
  ROLE_PACK_FILES,
  type RolePackFile,
} from '../../services/gsv/onnx/roleLayout';
import {importRolePackFromPicks} from '../../services/gsv/onnx/gsvFiles';

/**
 * GPT-SoVITS · 端侧 ONNX（本机推理）页。
 *
 * 模型分两层，页面也按这个结构组织：
 *  · 「共享模型」：bert.onnx（1.2GB BERT，所有音色共用）——下载 / 导入一次
 *  · 「音色管理」：每个音色 = 角色包（几百 KB 预计算特征）+ 3 个角色权重
 *    （约 400MB）。添加音色三条路：
 *      1) 填好服务地址后一键下载（会自动带上共享 BERT）
 *      2) Download 目录按「<角色>_文件名」约定导入（USB 拷贝路径）
 *      3) 系统文件选择器只选角色包 5 个小文件（权重之后用 1/2 补齐）
 *  · 「合成」：绑定当前音色，整组模型加载后离线推理。
 */

const fmtBytes = (n: number): string =>
  n >= 1e9 ? `${(n / 1e9).toFixed(2)} GB` : `${(n / 1e6).toFixed(0)} MB`;

export const GsvOnnxLocalScreen: React.FC<{onBack: () => void}> = observer(
  ({onBack}: {onBack: () => void}) => {
    const theme = useTheme();
    const styles = useMemo(() => createStyles(theme), [theme]);
    const store = gsvOnnxStore;
    const [url, setUrl] = useState(store.baseUrl);
    const [newRoleId, setNewRoleId] = useState('');
    const [addOpen, setAddOpen] = useState(false);

    useEffect(() => {
      // 补 catch:管线加载异常此前是 unhandled rejection,
      // 页面停在「资产就绪但管线未加载」且无文案(2026-11-11 审计)
      store.initialize().catch(error => {
        store.log('初始化失败：' + String((error as Error)?.message ?? error));
      });
    }, [store]);

    const glassBtn = glassButton(theme);

    // 资源齐了就不给二次下载的入口（BERT 1.2GB + 每音色约 800MB）
    const bertReady = !!store.sharedBert?.exists;
    const activeRoleReady =
      store.activeStatus.hasPack && store.activeStatus.modelFiles.length >= 3;
    const allReady = bertReady && activeRoleReady;
    // 「添加其他音色」里输入的那个代号是否已经下全
    const pendingRoleId = newRoleId.trim();
    const pendingStatus = store.roleStatuses.find(
      r => r.roleId === pendingRoleId,
    );
    const pendingReady =
      !!pendingRoleId &&
      !!pendingStatus?.hasPack &&
      pendingStatus.modelFiles.length >= 3 &&
      bertReady;

    const verdictColor = store.loaded
      ? '#2E7D32'
      : store.loading || store.synthesizing
        ? '#1565C0'
        : theme.colors.onSurfaceVariant;

    /** 系统文件选择器：把选中的文件按名字映射到角色包文件 */
    const onPickPackFiles = async (roleId: string) => {
      try {
        const picks = await pick({
          type: types.allFiles,
          allowMultiSelection: true,
        });
        const mapped: {uri: string; packFile: RolePackFile}[] = [];
        for (const p of picks) {
          const name = (p.name ?? '').toLowerCase();
          const hit = ROLE_PACK_FILES.find(
            f => name === f || name.endsWith(`_${f}`),
          );
          if (hit) {
            mapped.push({uri: p.uri, packFile: hit});
          }
        }
        if (mapped.length === 0) {
          store.error = `没识别出角色包文件：文件名需要是 ${ROLE_PACK_FILES.join(' / ')}（可带「代号_」前缀）`;
          return;
        }
        const imported = await importRolePackFromPicks(roleId, mapped);
        store.log(
          `从文件选择器导入「${roleId}」角色包：${imported.join('、')}`,
        );
        await store.refreshStatuses();
      } catch (e) {
        // 用户取消选择器会抛错，静默即可；其余错误进 store
        const msg = (e as Error).message ?? '';
        if (msg && !msg.toLowerCase().includes('cancel')) {
          store.error = `导入失败：${msg}`;
        }
      }
    };

    return (
      // 2026-12-04：顶栏固定在滚动容器外（与模型/更多一致），不随滚动滚走。
      <View style={styles.root}>
        <GsvPageTopBar title="端侧 ONNX（本机推理）" onBack={onBack} />
        <KeyboardAwareScrollView
          style={styles.scrollFlex}
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag">
          <View style={styles.content}>
            <Entrance index={0} screenKey="gsv-onnx-local">
              <SurfaceCard style={styles.card}>
                <Text style={styles.title}>
                  GPT-SoVITS 端侧推理（experimental）
                </Text>
                <Text style={styles.desc}>
                  在手机上离线运行完整的 GPT-SoVITS v2。模型分两层：共享
                  BERT（1.2GB，所有音色共用，只需一次）+ 每个音色自己的角色包和
                  3 个权重（约 800MB / 音色）。 可添加多个音色随时切换。
                </Text>
                <Text style={styles.small}>
                  当前仅支持中文文本；英文与日文请使用云端引擎。
                </Text>
              </SurfaceCard>
            </Entrance>

            {/* ── 共享模型（bert.onnx）── */}
            <Entrance index={1} screenKey="gsv-onnx-local">
              <SurfaceCard style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>共享模型</Text>
                  <Icon
                    source={
                      store.sharedBert?.exists ? 'check-circle' : 'download'
                    }
                    size={20}
                    color={
                      store.sharedBert?.exists
                        ? '#2E7D32'
                        : theme.colors.primary
                    }
                  />
                </View>
                <View style={styles.fileRow}>
                  <Icon
                    source={
                      store.sharedBert?.exists
                        ? 'check'
                        : 'checkbox-blank-circle-outline'
                    }
                    size={16}
                    color={
                      store.sharedBert?.exists
                        ? '#2E7D32'
                        : theme.colors.onSurfaceVariant
                    }
                  />
                  <Text style={styles.fileName}>bert.onnx（所有音色共用）</Text>
                  <Text style={styles.fileSize}>
                    {store.sharedBert?.exists
                      ? fmtBytes(store.sharedBert.size)
                      : '未就绪 · 1.2 GB'}
                  </Text>
                </View>
                <View style={styles.fileRow}>
                  <Icon
                    source={
                      store.g2pwInfo?.exists
                        ? 'check'
                        : 'checkbox-blank-circle-outline'
                    }
                    size={16}
                    color={
                      store.g2pwInfo?.exists
                        ? '#2E7D32'
                        : theme.colors.onSurfaceVariant
                    }
                  />
                  <Text style={styles.fileName}>
                    g2pw_int8.onnx（多音字消歧）
                  </Text>
                  <Text style={styles.fileSize}>
                    {store.g2pwInfo?.exists
                      ? fmtBytes(store.g2pwInfo.size)
                      : '未就绪 · 152 MB'}
                  </Text>
                </View>
                <Text style={styles.desc}>
                  只需下载或导入一次，之后换任何音色都不用再动它。
                </Text>
                <GlassTextField
                  label={
                    store.mirrorConfigured
                      ? '自定义服务器地址（留空 = 用默认镜像）'
                      : '电脑服务地址（如 http://192.168.1.5:8000）'
                  }
                  value={url}
                  onChangeText={t => {
                    setUrl(t);
                    store.setBaseUrl(t);
                  }}
                  autoCapitalize="none"
                  keyboardType="url"
                />
                <View style={styles.btnRow}>
                  <SurfaceCard
                    forceFrosted
                    blur
                    blurAmount={12}
                    blurRounds={2}
                    radius={16}
                    rimWidth={1}
                    style={styles.frostBtn}
                    contentStyle={styles.frostBtnInner}
                    disabled={
                      store.downloadActive ||
                      store.downloadCandidates.length === 0 ||
                      allReady
                    }
                    onPress={() =>
                      store.downloadEverythingFor(store.activeRoleId)
                    }>
                    <Text
                      style={[
                        styles.frostBtnText,
                        {
                          color: allReady
                            ? theme.colors.onSurfaceVariant
                            : theme.colors.primary,
                        },
                      ]}>
                      {allReady ? '已下载完成' : '一键下载（BERT + 当前音色）'}
                    </Text>
                  </SurfaceCard>
                  <SurfaceCard
                    forceFrosted
                    blur
                    blurAmount={12}
                    blurRounds={2}
                    radius={16}
                    rimWidth={1}
                    style={styles.frostBtn}
                    contentStyle={styles.frostBtnInner}
                    disabled={store.downloadActive}
                    onPress={() => store.importBertFromDownloads()}>
                    <Text
                      style={[
                        styles.frostBtnText,
                        {color: theme.colors.primary},
                      ]}>
                      从下载目录导入 BERT
                    </Text>
                  </SurfaceCard>
                  {!store.g2pwInfo?.exists ? (
                    <SurfaceCard
                      forceFrosted
                      blur
                      blurAmount={12}
                      blurRounds={2}
                      radius={16}
                      rimWidth={1}
                      style={styles.frostBtn}
                      contentStyle={styles.frostBtnInner}
                      disabled={
                        store.downloadActive ||
                        store.downloadCandidates.length === 0
                      }
                      onPress={() => store.downloadG2pwOnly()}>
                      <Text
                        style={[
                          styles.frostBtnText,
                          {color: theme.colors.primary},
                        ]}>
                        下载 G2PW 消歧（152 MB）
                      </Text>
                    </SurfaceCard>
                  ) : null}
                </View>
                {store.downloadActive ? (
                  <View style={styles.progressBox}>
                    <View style={styles.rowBetween}>
                      <Text style={styles.small} numberOfLines={1}>
                        {store.downloadLabel}
                      </Text>
                      <Text style={styles.small}>
                        {(store.downloadRatio * 100).toFixed(0)}%
                      </Text>
                    </View>
                    <View style={styles.progressTrack}>
                      <View
                        style={[
                          styles.progressFill,
                          {width: `${store.downloadRatio * 100}%`},
                        ]}
                      />
                    </View>
                    <View style={styles.rowBetween}>
                      <Text style={styles.small}>
                        下载源：{store.downloadSourceLabel}
                      </Text>
                      <Button
                        mode="text"
                        onPress={() => store.cancelDownload()}
                        labelStyle={styles.smallBtn}
                        compact>
                        取消
                      </Button>
                    </View>
                  </View>
                ) : null}
                {store.mirrorConfigured ? (
                  <Text style={styles.small}>
                    已内置默认镜像，开箱即可一键下载；也可以填自己的服务器，下载时会优先用它。
                  </Text>
                ) : (
                  <Text style={styles.small}>
                    需要一台电脑当下载源：在模型目录里起一个静态文件服务（例如
                    python -m http.server 8000），手机与电脑连同一 Wi-Fi
                    后，填入电脑的局域网地址即可。
                  </Text>
                )}
              </SurfaceCard>
            </Entrance>

            {/* ── 音色管理 ── */}
            <Entrance index={2} screenKey="gsv-onnx-local">
              <SurfaceCard style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>
                    音色管理（{store.roleStatuses.length}）
                  </Text>
                  <Icon
                    source="account-voice"
                    size={20}
                    color={theme.colors.primary}
                  />
                </View>
                {store.roleStatuses.map(status => {
                  const active = status.roleId === store.activeRoleId;
                  const entry = store.catalog.find(
                    c => c.roleId === status.roleId,
                  );
                  return (
                    <View
                      key={status.roleId}
                      style={[
                        styles.roleCard,
                        active ? styles.roleCardActive : null,
                      ]}>
                      <View style={styles.roleRow}>
                        <View style={styles.flex1}>
                          <Text style={styles.roleName} numberOfLines={1}>
                            {entry?.label ?? status.roleId}
                            {active ? '（当前）' : ''}
                          </Text>
                          <Text style={styles.hint} numberOfLines={1}>
                            {status.roleId} ·{' '}
                            {status.hasPack
                              ? status.modelFiles.length === 3
                                ? `就绪 · 权重 ${fmtBytes(status.modelBytes)}`
                                : `角色包✓ · 权重 ${status.modelFiles.length}/3`
                              : '缺角色包'}
                          </Text>
                        </View>
                        <View style={styles.roleActions}>
                          {active ? (
                            <Icon source="star" size={16} color="#F9A825" />
                          ) : null}
                          {!active ? (
                            <Button
                              mode="outlined"
                              compact
                              style={[styles.roleBtn, glassBtn]}
                              labelStyle={styles.roleBtnLabel}
                              onPress={() => store.selectRole(status.roleId)}>
                              选用
                            </Button>
                          ) : null}
                          {!status.hasPack || status.modelFiles.length < 3 ? (
                            <SurfaceCard
                              forceFrosted
                              blur
                              blurAmount={12}
                              blurRounds={2}
                              radius={12}
                              rimWidth={1}
                              style={styles.roleBtnFrost}
                              contentStyle={styles.roleBtnFrostInner}
                              disabled={
                                store.downloadActive ||
                                store.downloadCandidates.length === 0
                              }
                              onPress={() =>
                                store.downloadEverythingFor(status.roleId)
                              }>
                              <Text
                                style={[
                                  styles.roleBtnLabel,
                                  {color: theme.colors.primary},
                                ]}>
                                下载
                              </Text>
                            </SurfaceCard>
                          ) : null}
                          {status.modelFiles.length > 0 ? (
                            <Button
                              mode="text"
                              compact
                              textColor="#D32F2F"
                              style={styles.roleBtn}
                              labelStyle={styles.roleBtnLabel}
                              onPress={() =>
                                store.removeRoleModels(status.roleId)
                              }>
                              删权重
                            </Button>
                          ) : null}
                          {!entry && status.modelFiles.length === 0 ? (
                            <Button
                              mode="text"
                              compact
                              textColor="#D32F2F"
                              style={styles.roleBtn}
                              labelStyle={styles.roleBtnLabel}
                              onPress={() =>
                                store.removeRoleCompletely(status.roleId)
                              }>
                              删除
                            </Button>
                          ) : null}
                        </View>
                      </View>
                    </View>
                  );
                })}

                <View style={styles.divider} />
                <SurfaceCard
                  forceFrosted
                  blur
                  blurAmount={12}
                  blurRounds={2}
                  radius={16}
                  rimWidth={1}
                  style={styles.frostBtn}
                  contentStyle={styles.frostBtnInner}
                  onPress={() => setAddOpen(s => !s)}>
                  <Text
                    style={[
                      styles.frostBtnText,
                      {color: theme.colors.primary},
                    ]}>
                    {addOpen ? '收起添加音色' : '添加其他音色'}
                  </Text>
                </SurfaceCard>
                {addOpen ? (
                  <View style={styles.addBox}>
                    <Text style={styles.desc}>
                      第一步：给新音色起个英文代号（如 shiroko、hoshino），
                      会用作文件夹名和下载路径。
                      {store.mirrorConfigured
                        ? '内置镜像上没有的音色，需要先在电脑上导出并上传到你的服务器。'
                        : '当前没有内置镜像，下载需要你自己的电脑当服务端。'}
                    </Text>
                    <GlassTextField
                      label="音色代号（字母 / 数字 / 短横线）"
                      value={newRoleId}
                      onChangeText={setNewRoleId}
                      autoCapitalize="none"
                      autoCorrect={false}
                    />
                    <Text style={styles.desc}>
                      第二步，三选一：① 服务器一键下载全部文件；② USB
                      把「代号_文件名」拷进 Download 后按名导入；③
                      只导入角色包小文件（权重之后用 ①/② 补齐）。
                    </Text>
                    <View style={styles.btnRow}>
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
                          store.downloadActive ||
                          !newRoleId.trim() ||
                          store.downloadCandidates.length === 0 ||
                          pendingReady
                        }
                        onPress={() => {
                          store.selectRole(newRoleId.trim());
                          store.downloadEverythingFor(newRoleId.trim());
                        }}>
                        <Text
                          style={[
                            styles.frostBtnText,
                            {
                              color: pendingReady
                                ? theme.colors.onSurfaceVariant
                                : theme.colors.primary,
                            },
                          ]}>
                          {pendingReady ? '该音色已就绪' : '① 服务器下载'}
                        </Text>
                      </SurfaceCard>
                      <Button
                        mode="outlined"
                        compact
                        style={[styles.smallBtnBox, glassBtn]}
                        disabled={!newRoleId.trim()}
                        onPress={() => {
                          store.selectRole(newRoleId.trim());
                          store.importRoleFromDownloadsById(newRoleId.trim());
                        }}>
                        ② Download 导入
                      </Button>
                      <Button
                        mode="outlined"
                        compact
                        style={[styles.smallBtnBox, glassBtn]}
                        disabled={!newRoleId.trim()}
                        onPress={() => {
                          void onPickPackFiles(newRoleId.trim());
                        }}>
                        ③ 选角色包文件
                      </Button>
                    </View>
                    <Text style={styles.small}>
                      ③ 的文件名需为 meta.json / ref_bert.bin /
                      prompt_semantic.bin / refer_spec.bin / ref.wav
                      （可带代号前缀）；权重文件之后在该音色行点「下载」或用 ②。
                    </Text>
                  </View>
                ) : null}
              </SurfaceCard>
            </Entrance>

            {/* ── 合成 ── */}
            <Entrance index={3} screenKey="gsv-onnx-local">
              <SurfaceCard style={styles.card}>
                <View style={styles.rowBetween}>
                  <Text style={styles.cardTitle}>
                    合成 · {store.roleLabel(store.activeRoleId)}
                  </Text>
                  <Text style={[styles.small, {color: verdictColor}]}>
                    {store.verdictText}
                  </Text>
                </View>
                <GlassTextField
                  label="要合成的中文文本"
                  value={store.lastText}
                  onChangeText={t => store.setLastText(t)}
                  multiline
                />
                <View style={styles.btnRow}>
                  <SurfaceCard
                    forceFrosted
                    blur
                    blurAmount={12}
                    blurRounds={2}
                    radius={16}
                    rimWidth={1}
                    style={styles.frostBtn}
                    contentStyle={styles.frostBtnInner}
                    disabled={
                      store.synthesizing || store.loading || !store.assetsReady
                    }
                    onPress={() => store.synthesize()}>
                    <Text
                      style={[
                        styles.frostBtnText,
                        {color: theme.colors.primary},
                      ]}>
                      {store.synthesizing
                        ? `合成中 · ${store.progressTokens} tokens`
                        : '合成并播放'}
                    </Text>
                  </SurfaceCard>
                  {store.ttsCache ? (
                    <SurfaceCard
                      forceFrosted
                      blur
                      blurAmount={12}
                      blurRounds={2}
                      radius={16}
                      rimWidth={1}
                      style={styles.frostBtn}
                      contentStyle={styles.frostBtnInner}
                      disabled={store.synthesizing || store.downloadingTts}
                      onPress={() => store.downloadTts()}>
                      <Text
                        style={[
                          styles.frostBtnText,
                          {color: theme.colors.primary},
                        ]}>
                        {store.downloadingTts
                          ? '保存中…'
                          : '下载本次语音（文件管理可见）'}
                      </Text>
                    </SurfaceCard>
                  ) : null}
                  {store.loaded ? (
                    <SurfaceCard
                      forceFrosted
                      blur
                      blurAmount={12}
                      blurRounds={2}
                      radius={16}
                      rimWidth={1}
                      style={styles.frostBtn}
                      contentStyle={styles.frostBtnInner}
                      onPress={() => store.releasePipeline()}
                      disabled={store.synthesizing}>
                      <Text
                        style={[
                          styles.frostBtnText,
                          {color: theme.colors.primary},
                        ]}>
                        释放内存
                      </Text>
                    </SurfaceCard>
                  ) : null}
                </View>
                {store.rtf ? (
                  <Text style={styles.small}>
                    上次实测 RTF {store.rtf.rtf.toFixed(2)}（耗时{' '}
                    {(store.rtf.elapsedMs / 1000).toFixed(1)}s / 音频{' '}
                    {(store.rtf.audioMs / 1000).toFixed(1)}s）
                  </Text>
                ) : null}
                {store.error ? (
                  <Text style={styles.error}>{store.error}</Text>
                ) : null}
              </SurfaceCard>
            </Entrance>

            {store.logs.length > 0 ? (
              <Entrance index={4} screenKey="gsv-onnx-local">
                <SurfaceCard style={styles.card}>
                  <Text style={styles.cardTitle}>日志</Text>
                  {store.logs.slice(0, 8).map((l, i) => (
                    <Text key={i} style={styles.logLine} numberOfLines={2}>
                      {l}
                    </Text>
                  ))}
                </SurfaceCard>
              </Entrance>
            ) : null}
          </View>
        </KeyboardAwareScrollView>
      </View>
    );
  },
);

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    // 根容器必须透明：液态玻璃的壁纸背景层由 App 全局提供，
    // 这里刷不透明底色会把 SurfaceCard 的玻璃采样挡成死色块
    root: {flex: 1, backgroundColor: 'transparent'},
    scrollFlex: {flex: 1},
    scroll: {flex: 1},
    scrollContent: {paddingBottom: 32},
    content: {paddingHorizontal: 16, gap: 12, marginTop: 4},
    card: {
      backgroundColor: theme.colors.surface,
      borderRadius: cardRadius(),
      padding: 16,
      gap: 10,
    },
    title: {color: theme.colors.onSurface, fontSize: 16, fontWeight: '600'},
    cardTitle: {color: theme.colors.onSurface, fontSize: 15, fontWeight: '600'},
    desc: {color: theme.colors.onSurfaceVariant, fontSize: 13, lineHeight: 20},
    small: {color: theme.colors.onSurfaceVariant, fontSize: 12, lineHeight: 17},
    smallBtn: {fontSize: 12},
    smallBtnBox: {},
    rowBetween: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
    },
    fileRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      paddingVertical: 2,
    },
    fileName: {color: theme.colors.onSurface, fontSize: 13, flex: 1},
    fileSize: {color: theme.colors.onSurfaceVariant, fontSize: 12},
    btnRow: {flexDirection: 'row', gap: 10, flexWrap: 'wrap', marginTop: 4},
    // 磨砂按钮（真模糊，替代原 Button 的半透明底）
    frostBtn: {borderRadius: 16},
    frostBtnInner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 6,
      paddingHorizontal: 14,
      paddingVertical: 10,
    },
    frostBtnText: {fontSize: 13, fontWeight: '600'},
    progressBox: {gap: 6, marginTop: 4},
    progressTrack: {
      height: 6,
      borderRadius: 3,
      backgroundColor: theme.colors.surfaceVariant,
      overflow: 'hidden',
    },
    progressFill: {height: 6, backgroundColor: theme.colors.primary},
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: 'rgba(128,128,128,0.3)',
      marginVertical: 6,
    },
    roleCard: {
      borderRadius: 12,
      borderWidth: StyleSheet.hairlineWidth,
      borderColor: 'rgba(128,128,128,0.3)',
      padding: 10,
      gap: 8,
    },
    // 名称/状态与操作按钮同一行：卡片更矮，按钮和文字对齐
    roleRow: {flexDirection: 'row', alignItems: 'center', gap: 10},
    roleActions: {flexDirection: 'row', alignItems: 'center', gap: 6},
    roleBtn: {
      paddingVertical: 2,
      paddingHorizontal: 8,
      minHeight: 26,
      justifyContent: 'center',
    },
    roleBtnLabel: {fontSize: 11, fontWeight: '600'},
    roleBtnFrost: {
      paddingVertical: 5,
      paddingHorizontal: 10,
      minHeight: 26,
      borderRadius: 12,
    },
    roleBtnFrostInner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
    },
    roleCardActive: {
      borderColor: theme.colors.primary,
    },
    roleName: {color: theme.colors.onSurface, fontSize: 14, fontWeight: '600'},
    hint: {color: theme.colors.onSurfaceVariant, fontSize: 12},
    flex1: {flex: 1},
    addBox: {gap: 10, marginTop: 4},
    actionBtn: {marginTop: 2},
    error: {color: '#C62828', fontSize: 12},
    logLine: {
      color: theme.colors.onSurfaceVariant,
      fontSize: 11,
      lineHeight: 16,
    },
    glassFilled: {},
  });
