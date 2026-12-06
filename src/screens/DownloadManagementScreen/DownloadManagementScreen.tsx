import React from 'react';
import {ScrollView, Text, View, Alert, Platform} from 'react-native';
import {observer} from 'mobx-react-lite';
import {useNavigation} from '@react-navigation/native';
import * as RNFS from '@dr.pogodin/react-native-fs';

import {useTheme} from '../../hooks';
import {ModelType, type Model} from '../../utils/types';
import {formatBytes} from '../../utils/formatters';
import {dirSize, safeStatSize} from '../../utils/fsSize';
import {
  modelStore,
  ttsStore,
  imageGenStore,
  gptSovitsStore,
  voiceChangeStore,
  uiStore,
  superResStore,
  rvcStore,
  gsvOnnxStore,
} from '../../store';
import {SR_MODELS} from '../../services/superRes/models';
import {SD_DOWNLOAD_CATALOG} from '../../store/ImageGenStore';
import {
  SUPERTONIC_MODEL_SUBDIR,
  KOKORO_MODEL_SUBDIR,
  KITTEN_MODEL_SUBDIR,
  SUPERTONIC_MODEL_ESTIMATED_BYTES,
  KOKORO_MODEL_ESTIMATED_BYTES,
  KITTEN_MODEL_ESTIMATED_BYTES,
} from '../../services/tts/constants';
import {SurfaceCard} from '../../components/GlassSurface';
import {SubHeader} from '../../components/SubHeader';
import {PillLabel} from '../../components/PillLabel';
import {ROUTES} from '../../utils/navigationConstants';
import {downloadManager} from '../../services/downloads';
import {createStyles} from './styles';

/**
 * 下载管理：把散在各处的「已下载模型」收到一个页面里统一管控。
 *
 * 覆盖范围（全部读真实落盘状态，不是注册表快照）：
 *  · 对话 / 视觉 / 推测解码模型 —— modelStore，可「设为当前 / 删除」
 *  · 视觉投影模型（mmproj）—— 可删除
 *  · 语音合成 —— Supertonic / Kokoro / Kitten，可下载 / 删除
 *  · 图像增强 —— 10 个本地 ONNX 超分模型，可下载 / 取消 / 删除
 *  · 音色转换（RVC）—— 共享模型 contentvec/fcpe + 每个音色包，可下载 / 删除
 *  · 语音克隆（GPT-SoVITS ONNX）—— 共享 BERT + 每个角色权重，可下载 / 删除
 *  · 图像生成 —— 在用户自连的 SD WebUI 上，只读展示
 */

/** TTS 引擎的落盘目录（与 engines/* 内的 getModelPath 保持一致）。 */
const TTS_ROOT =
  Platform.OS === 'ios'
    ? `${RNFS.LibraryDirectoryPath}/Application Support`
    : RNFS.DocumentDirectoryPath;

export const DownloadManagementScreen: React.FC = observer(() => {
  const navigation = useNavigation<any>();
  const theme = useTheme();
  const styles = createStyles(theme);
  // 小标题胶囊开关：液态玻璃 / MIUIX 都渲染（与首页小标题统一；MIUIX 下
  // PillLabel 自动走材质路径，磨砂态不再裸标题），标准风格保持裸标题。
  const isGlass = uiStore.themeStyle !== 'standard';

  // ── TTS 引擎真实占用（常量只是下载大小，解压后以磁盘为准）──
  const [ttsBytes, setTtsBytes] = React.useState<Record<string, number>>({});
  /** 端侧图像生成模型的真实磁盘体积（按 localModels.id 索引） */
  const [sdBytes, setSdBytes] = React.useState<Record<string, number>>({});
  const [refreshing, setRefreshing] = React.useState(false);

  const refreshAll = React.useCallback(async () => {
    setRefreshing(true);
    try {
      const entries: [string, string][] = [
        ['supertonic', SUPERTONIC_MODEL_SUBDIR],
        ['kokoro', KOKORO_MODEL_SUBDIR],
        ['kitten', KITTEN_MODEL_SUBDIR],
      ];
      const models = imageGenStore.localModels;
      const [, , , ...rest] = await Promise.all([
        rvcStore.refresh().catch(() => undefined),
        gsvOnnxStore.refreshStatuses().catch(() => undefined),
        Promise.resolve(),
        ...entries.map(([, sub]) => dirSize(`${TTS_ROOT}/${sub}`)),
        ...models.map(m => safeStatSize(m.path)),
      ]);
      const next: Record<string, number> = {};
      entries.forEach(([id], i) => {
        next[id] = Number(rest[i]) || 0;
      });
      setTtsBytes(next);

      // 端侧 SD 权重：优先用磁盘实测，文件被手动删掉时回落注册时的 sizeBytes
      const sdNext: Record<string, number> = {};
      models.forEach((m, i) => {
        const actual = Number(rest[entries.length + i]) || 0;
        sdNext[m.id] = actual || m.sizeBytes || 0;
      });
      setSdBytes(sdNext);
    } finally {
      setRefreshing(false);
    }
  }, []);

  React.useEffect(() => {
    void refreshAll();
  }, [refreshAll]);

  // ── 语音合成引擎 ──
  const ttsEngines: {
    id: 'supertonic' | 'kokoro' | 'kitten';
    name: string;
    desc: string;
    state: 'not_installed' | 'downloading' | 'ready' | 'error';
    progress: number;
    install: () => void;
    remove: () => Promise<void>;
  }[] = [
    {
      id: 'supertonic',
      name: 'Supertonic',
      desc: '多语言，音质最好',
      state: ttsStore.supertonicDownloadState,
      progress: ttsStore.supertonicDownloadProgress,
      install: () => ttsStore.downloadSupertonic(),
      remove: () => ttsStore.deleteSupertonic(),
    },
    {
      id: 'kokoro',
      name: 'Kokoro',
      desc: '中英双语，速度快',
      state: ttsStore.kokoroDownloadState,
      progress: ttsStore.kokoroDownloadProgress,
      install: () => ttsStore.downloadKokoro(),
      remove: () => ttsStore.deleteKokoro(),
    },
    {
      id: 'kitten',
      name: 'Kitten',
      desc: '轻量，低端机可用',
      state: ttsStore.kittenDownloadState,
      progress: ttsStore.kittenDownloadProgress,
      install: () => ttsStore.downloadKitten(),
      remove: () => ttsStore.deleteKitten(),
    },
  ];

  // ── 数据：直接读 store，observer 会自动重渲染 ──
  const downloaded = modelStore.models.filter(m => m.isDownloaded);
  const projections = downloaded.filter(
    m => m.modelType === ModelType.PROJECTION,
  );
  const llms = downloaded.filter(m => m.modelType !== ModelType.PROJECTION);

  const activeJobs = downloadManager.activeJobs;

  const installedTts = ttsEngines.filter(e => e.state === 'ready');
  /** TTS 优先用磁盘实测体积，尚未统计到时退回下载大小常量。 */
  const ttsBytesOf = (id: string, fallback: number) => ttsBytes[id] || fallback;
  const ttsEstimated: Record<string, number> = {
    supertonic: SUPERTONIC_MODEL_ESTIMATED_BYTES,
    kokoro: KOKORO_MODEL_ESTIMATED_BYTES,
    kitten: KITTEN_MODEL_ESTIMATED_BYTES,
  };

  const downloadedSrCount = superResStore.downloadedCount;

  // ── RVC（音色转换）──
  const rvcShared = rvcStore.shared;
  const rvcSharedReady = rvcStore.modelsReady;
  const rvcSharedBytes = rvcSharedReady
    ? (rvcShared?.contentvecFp32.size || 0) + (rvcShared?.fcpe.size || 0)
    : 0;
  const rvcVoices = rvcStore.readyVoices;
  const rvcVoicesBytes = rvcVoices.reduce(
    (sum, v) => sum + (v.netGBytes || 0),
    0,
  );
  const rvcCount = (rvcSharedReady ? 1 : 0) + rvcVoices.length;

  // ── GSV（语音克隆）──
  const gsvBert = gsvOnnxStore.sharedBert;
  const gsvBertReady = !!gsvBert?.exists;
  const gsvReadyRoles = gsvOnnxStore.roleStatuses.filter(
    r => r.modelFiles.length === 3 && r.hasPack,
  );
  const gsvRolesBytes = gsvOnnxStore.roleStatuses.reduce(
    (sum, r) => sum + (r.modelBytes || 0),
    0,
  );
  const gsvCount = (gsvBertReady ? 1 : 0) + gsvReadyRoles.length;

  // ── 端侧图像生成（SD GGUF）──
  const sdModels = imageGenStore.localModels;
  const sdBytesOf = (id: string, fallback?: number) =>
    sdBytes[id] || fallback || 0;
  const sdTotal = sdModels.reduce(
    (sum, m) => sum + sdBytesOf(m.id, m.sizeBytes),
    0,
  );
  const sdFileNameOf = (path: string) => path.split('/').pop() || path;
  const downloadedSdFiles = new Set(sdModels.map(m => sdFileNameOf(m.path)));

  const totalBytes =
    downloaded.reduce((sum, m) => sum + (m.size || 0), 0) +
    installedTts.reduce(
      (sum, e) => sum + ttsBytesOf(e.id, ttsEstimated[e.id] || 0),
      0,
    ) +
    superResStore.downloadedSize +
    rvcSharedBytes +
    rvcVoicesBytes +
    (gsvBertReady ? gsvBert?.size || 0 : 0) +
    gsvRolesBytes +
    sdTotal;
  const totalCount =
    downloaded.length +
    installedTts.length +
    downloadedSrCount +
    rvcCount +
    gsvCount +
    sdModels.length;

  const confirmDeleteModel = (model: Model) => {
    Alert.alert(
      '删除模型',
      `确定删除「${model.name || model.filename}」？文件会从本机移除，且无法恢复。`,
      [
        {text: '取消', style: 'cancel'},
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            modelStore.deleteModel(model).catch(err => {
              Alert.alert(
                '删不掉',
                err instanceof Error ? err.message : String(err),
              );
            });
          },
        },
      ],
    );
  };

  const confirmRemoveTts = (name: string, remove: () => Promise<void>) => {
    Alert.alert('删除语音模型', `确定删除「${name}」的已下载模型文件？`, [
      {text: '取消', style: 'cancel'},
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          remove()
            .then(() => refreshAll())
            .catch(err =>
              Alert.alert(
                '删除失败',
                err instanceof Error ? err.message : String(err),
              ),
            );
        },
      },
    ]);
  };

  const confirmRemoveSR = (label: string, id: string) => {
    Alert.alert(
      '删除增强模型',
      `确定删除「${label}」？文件会从本机移除，再使用需重新下载。`,
      [
        {text: '取消', style: 'cancel'},
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            superResStore
              .remove(id)
              .catch(err =>
                Alert.alert(
                  '删除失败',
                  err instanceof Error ? err.message : String(err),
                ),
              );
          },
        },
      ],
    );
  };

  const confirmCancelDownload = (model: Model) => {
    Alert.alert(
      '取消下载',
      `确定取消「${model.name || model.filename}」的下载？已下载的部分文件会被删除，且无法恢复。`,
      [
        {text: '返回', style: 'cancel'},
        {
          text: '确认取消',
          style: 'destructive',
          onPress: () => {
            modelStore.cancelDownload(model.id).catch(err => {
              Alert.alert(
                '取消失败',
                err instanceof Error ? err.message : String(err),
              );
            });
          },
        },
      ],
    );
  };

  const confirmRemoveRvcShared = () => {
    Alert.alert(
      '删除共享模型',
      '确定删除音色转换的共享模型（contentvec + fcpe，约 425MB）？删除后需重新下载才能本地变声。',
      [
        {text: '取消', style: 'cancel'},
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            rvcStore
              .removeShared()
              .catch(err =>
                Alert.alert(
                  '删除失败',
                  err instanceof Error ? err.message : String(err),
                ),
              );
          },
        },
      ],
    );
  };

  const confirmRemoveRvcVoice = (voiceId: string) => {
    Alert.alert('删除音色', `确定删除音色「${voiceId}」的模型文件？`, [
      {text: '取消', style: 'cancel'},
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          rvcStore
            .removeVoice(voiceId)
            .catch(err =>
              Alert.alert(
                '删除失败',
                err instanceof Error ? err.message : String(err),
              ),
            );
        },
      },
    ]);
  };

  const confirmRemoveGsvBert = () => {
    Alert.alert(
      '删除共享 BERT',
      '确定删除语音克隆的共享 BERT（约 1.2GB）？所有角色都会因此不可用，直到重新下载。',
      [
        {text: '取消', style: 'cancel'},
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            gsvOnnxStore
              .removeSharedBert()
              .catch(err =>
                Alert.alert(
                  '删除失败',
                  err instanceof Error ? err.message : String(err),
                ),
              );
          },
        },
      ],
    );
  };

  const confirmRemoveGsvRole = (roleId: string) => {
    Alert.alert(
      '删除角色权重',
      `确定删除「${gsvOnnxStore.roleLabel(roleId)}」的本地权重？角色包保留，可再次下载。`,
      [
        {text: '取消', style: 'cancel'},
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            gsvOnnxStore
              .removeRoleModels(roleId)
              .catch(err =>
                Alert.alert(
                  '删除失败',
                  err instanceof Error ? err.message : String(err),
                ),
              );
          },
        },
      ],
    );
  };

  const confirmRemoveSdModel = (id: string, name: string) => {
    Alert.alert(
      '删除图像生成模型',
      `确定删除「${name}」？文件会从本机移除，再使用需重新下载。`,
      [
        {text: '取消', style: 'cancel'},
        {
          text: '删除',
          style: 'destructive',
          onPress: () => {
            imageGenStore.removeLocalModel(id);
            setTimeout(() => void refreshAll(), 400);
          },
        },
      ],
    );
  };

  const confirmDownloadSd = (opt: (typeof SD_DOWNLOAD_CATALOG)[number]) => {
    Alert.alert(
      '下载图像生成模型',
      `「${opt.label}」约 ${opt.sizeGB.toFixed(1)}GB，建议在 Wi-Fi 下载。下载期间请保持 App 在前台。`,
      [
        {text: '取消', style: 'cancel'},
        {
          text: '下载',
          onPress: () => {
            imageGenStore.downloadSdCatalogOption(opt).then(model => {
              void refreshAll();
              if (!model && imageGenStore.error) {
                Alert.alert('下载失败', imageGenStore.error);
              }
            });
          },
        },
      ],
    );
  };

  const renderSectionTitle = (title: string, count?: number) =>
    isGlass ? (
      <PillLabel radius={14} style={styles.sectionTitle}>
        <View style={styles.sectionTitleInner}>
          <View style={styles.sectionTitleMarker} />
          <Text style={styles.sectionTitleText}>
            {title}
            {count != null && count > 0 ? ` · ${count}` : ''}
          </Text>
        </View>
      </PillLabel>
    ) : (
      <View style={styles.sectionTitlePlain}>
        <View style={styles.sectionTitleMarkerPlain} />
        <Text style={styles.sectionTitleTextPlain}>
          {title}
          {count != null && count > 0 ? ` · ${count}` : ''}
        </Text>
      </View>
    );

  const ActionBtn: React.FC<{
    label: string;
    onPress: () => void;
    danger?: boolean;
    disabled?: boolean;
  }> = ({label, onPress, danger, disabled}) => (
    <Text
      onPress={disabled ? undefined : onPress}
      style={[
        styles.actionBtn,
        danger && styles.actionBtnDanger,
        disabled && styles.actionBtnDisabled,
      ]}>
      {label}
    </Text>
  );

  /** 一行模型：名称 + 体积 + 右侧操作 */
  const renderModelRow = (model: Model, trailing: React.ReactNode) => {
    const isActive = modelStore.activeModelId === model.id;
    return (
      <View key={model.id} style={styles.row}>
        <View style={styles.rowMain}>
          <Text style={styles.rowTitle} numberOfLines={1}>
            {model.name || model.filename}
          </Text>
          <Text style={styles.rowSub} numberOfLines={1}>
            {formatBytes(model.size || 0, 2, true)}
            {isActive ? ' · 当前使用' : ''}
          </Text>
        </View>
        <View style={styles.rowActions}>{trailing}</View>
      </View>
    );
  };

  /** 通用行：标题 / 副标题 / 进度条 / 右侧操作 */
  return (
    <View style={styles.screen}>
      <SubHeader title="下载管理" onBack={() => navigation.goBack()} pinned />

      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}>
        {/* ── 总览 ── */}
        <SurfaceCard style={styles.overview} backdrop="wallpaper">
          <View style={styles.overviewRow}>
            <View style={styles.overviewItem}>
              <Text style={styles.overviewNum}>{totalCount}</Text>
              <Text style={styles.overviewLabel}>已下载</Text>
            </View>
            <View style={styles.overviewDivider} />
            <View style={styles.overviewItem}>
              <Text style={styles.overviewNum}>
                {formatBytes(totalBytes, 1, true)}
              </Text>
              <Text style={styles.overviewLabel}>占用空间</Text>
            </View>
            <View style={styles.overviewDivider} />
            <View style={styles.overviewItem}>
              <Text style={styles.overviewNum}>{activeJobs.length}</Text>
              <Text style={styles.overviewLabel}>下载中</Text>
            </View>
          </View>
          <View style={styles.overviewRefresh}>
            <ActionBtn
              label={refreshing ? '统计中…' : '刷新占用'}
              disabled={refreshing}
              onPress={() => void refreshAll()}
            />
          </View>
        </SurfaceCard>

        {totalCount === 0 && activeJobs.length === 0 ? (
          <SurfaceCard style={styles.card}>
            <Text style={styles.emptyText}>
              还没有下载任何模型。对话、图像识别、语音合成、图像增强、音色转换、语音克隆与图像生成都需要先下载模型才能本地运行。
            </Text>
            <ActionBtn
              label="去下载模型 →"
              onPress={() => navigation.navigate(ROUTES.MODELS)}
            />
          </SurfaceCard>
        ) : null}

        {/* ── 下载中：以 downloadManager.activeJobs 为唯一实时数据源 ── */}
        {activeJobs.length > 0 ? (
          <View style={styles.section}>
            {renderSectionTitle('下载中', activeJobs.length)}
            <SurfaceCard style={styles.card}>
              {activeJobs.map((job, idx) => {
                const m = job.model;
                const p = job.state.progress;
                const pct = p ? Math.round(p.progress) : 0;
                const paused = job.state.isPaused;
                return (
                  <View
                    key={m.id}
                    style={[
                      styles.progressRow,
                      idx > 0 && styles.progressRowDivider,
                    ]}>
                    <View style={styles.rowMain}>
                      <Text style={styles.rowTitle} numberOfLines={1}>
                        {m.name || m.filename}
                      </Text>
                      <View style={styles.progressTrack}>
                        <View
                          style={[styles.progressFill, {width: `${pct}%`}]}
                        />
                      </View>
                      <Text style={styles.progressMeta}>
                        {p
                          ? `${formatBytes(p.bytesDownloaded, 1, true)} / ${formatBytes(
                              p.bytesTotal,
                              1,
                              true,
                            )} · ${p.speed} · ${p.eta}`
                          : '准备中…'}
                        {paused ? ' · 已暂停' : ''}
                      </Text>
                    </View>
                    <View style={styles.rowActions}>
                      {paused ? (
                        <ActionBtn
                          label="继续"
                          onPress={() => downloadManager.resumeDownload(m.id)}
                        />
                      ) : (
                        <ActionBtn
                          label="暂停"
                          onPress={() => downloadManager.pauseDownload(m.id)}
                        />
                      )}
                      <ActionBtn
                        label="取消"
                        danger
                        onPress={() => confirmCancelDownload(m)}
                      />
                    </View>
                  </View>
                );
              })}
            </SurfaceCard>
          </View>
        ) : null}

        {/* ── 对话模型 ── */}
        <View style={styles.section}>
          {renderSectionTitle('对话模型', llms.length)}
          {llms.length > 0 ? (
            <SurfaceCard style={styles.card}>
              {llms.map(m =>
                renderModelRow(
                  m,
                  <>
                    {modelStore.activeModelId !== m.id && (
                      <ActionBtn
                        label="设为当前"
                        onPress={() => modelStore.setActiveModel(m.id)}
                      />
                    )}
                    <ActionBtn
                      label="删除"
                      danger
                      onPress={() => confirmDeleteModel(m)}
                    />
                  </>,
                ),
              )}
            </SurfaceCard>
          ) : (
            <SurfaceCard style={styles.card}>
              <Text style={styles.emptyText}>没有已下载的对话模型。</Text>
              <ActionBtn
                label="去下载 →"
                onPress={() => navigation.navigate(ROUTES.MODELS)}
              />
            </SurfaceCard>
          )}
        </View>

        {/* ── 视觉投影模型 ── */}
        <View style={styles.section}>
          {renderSectionTitle('视觉模型（投影）', projections.length)}
          {projections.length > 0 ? (
            <SurfaceCard style={styles.card}>
              {projections.map(m =>
                renderModelRow(
                  m,
                  <ActionBtn
                    label="删除"
                    danger
                    onPress={() => confirmDeleteModel(m)}
                  />,
                ),
              )}
            </SurfaceCard>
          ) : (
            <SurfaceCard style={styles.card}>
              <Text style={styles.emptyText}>
                没有投影模型。图像识别用的多模态模型会自带或单独下载一个。
              </Text>
            </SurfaceCard>
          )}
        </View>

        {/* ── 语音合成模型 ── */}
        <View style={styles.section}>
          {renderSectionTitle('语音合成模型', installedTts.length)}
          <SurfaceCard style={styles.card}>
            {ttsEngines.map((e, i) => {
              const bytes = ttsBytesOf(e.id, ttsEstimated[e.id] || 0);
              return (
                <View
                  key={e.id}
                  style={[styles.row, i > 0 && styles.rowDivider]}>
                  <View style={styles.rowMain}>
                    <Text style={styles.rowTitle}>{e.name}</Text>
                    <Text style={styles.rowSub}>
                      {e.desc}
                      {bytes > 0
                        ? ` · ${e.state === 'ready' ? '' : '约 '}${formatBytes(
                            bytes,
                            0,
                            true,
                          )}`
                        : ''}
                      {e.state === 'ready' ? ' · 已安装' : ''}
                    </Text>
                    {e.state === 'downloading' ? (
                      <View style={styles.progressTrack}>
                        <View
                          style={[
                            styles.progressFill,
                            {width: `${Math.round(e.progress * 100)}%`},
                          ]}
                        />
                      </View>
                    ) : null}
                  </View>
                  <View style={styles.rowActions}>
                    {e.state === 'ready' ? (
                      <ActionBtn
                        label="删除"
                        danger
                        onPress={() => confirmRemoveTts(e.name, e.remove)}
                      />
                    ) : e.state === 'downloading' ? (
                      <Text style={styles.rowSub}>
                        {Math.round(e.progress * 100)}%
                      </Text>
                    ) : (
                      <ActionBtn label="下载" onPress={e.install} />
                    )}
                  </View>
                </View>
              );
            })}
          </SurfaceCard>
        </View>

        {/* ── 图像增强（超分）模型 ── */}
        <View style={styles.section}>
          {renderSectionTitle('图像增强模型', downloadedSrCount)}
          <SurfaceCard style={styles.card}>
            {SR_MODELS.map((m, i) => {
              const st = superResStore.stateOf(m.id);
              const pct = Math.round(superResStore.progressOf(m.id) * 100);
              const trailing =
                st === 'ready' ? (
                  <ActionBtn
                    label="删除"
                    danger
                    onPress={() => confirmRemoveSR(m.label, m.id)}
                  />
                ) : st === 'downloading' ? (
                  <>
                    <Text style={styles.rowSub}>{pct}%</Text>
                    <ActionBtn
                      label="取消"
                      danger
                      onPress={() => superResStore.remove(m.id)}
                    />
                  </>
                ) : (
                  <ActionBtn
                    label={st === 'error' ? '重试' : '下载'}
                    onPress={() => superResStore.ensure(m.id)}
                  />
                );
              return (
                <View
                  key={m.id}
                  style={[styles.row, i > 0 && styles.rowDivider]}>
                  <View style={styles.rowMain}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {m.label}
                    </Text>
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {m.family} · {m.scale}× ·{' '}
                      {formatBytes(m.size || 0, 1, true)}
                      {st === 'ready' ? ' · 已下载' : ''}
                      {st === 'error' ? ' · 失败，可重试' : ''}
                    </Text>
                    {st === 'downloading' ? (
                      <View style={styles.progressTrack}>
                        <View
                          style={[styles.progressFill, {width: `${pct}%`}]}
                        />
                      </View>
                    ) : null}
                  </View>
                  <View style={styles.rowActions}>{trailing}</View>
                </View>
              );
            })}
          </SurfaceCard>
        </View>

        {/* ── 音色转换（RVC）── */}
        <View style={styles.section}>
          {renderSectionTitle('音色转换模型', rvcCount)}
          <SurfaceCard style={styles.card}>
            {rvcStore.downloading ? (
              <View style={[styles.row, styles.rowDivider]}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>下载中</Text>
                  <Text style={styles.rowSub}>{rvcStore.downloadLabel}</Text>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {width: `${Math.round(rvcStore.downloadRatio * 100)}%`},
                      ]}
                    />
                  </View>
                </View>
                <View style={styles.rowActions}>
                  <ActionBtn
                    label="取消"
                    danger
                    onPress={() => rvcStore.cancelDownload()}
                  />
                </View>
              </View>
            ) : null}

            {rvcSharedReady ? (
              <View
                style={[
                  styles.row,
                  (rvcStore.downloading || rvcVoices.length > 0) &&
                    styles.rowDivider,
                ]}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>共享模型</Text>
                  <Text style={styles.rowSub}>
                    contentvec + fcpe · {formatBytes(rvcSharedBytes, 1, true)} ·
                    已下载
                  </Text>
                </View>
                <View style={styles.rowActions}>
                  <ActionBtn
                    label="删除"
                    danger
                    onPress={confirmRemoveRvcShared}
                  />
                </View>
              </View>
            ) : (
              <View
                style={[styles.row, rvcStore.downloading && styles.rowDivider]}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>共享模型</Text>
                  <Text style={styles.rowSub}>
                    contentvec + fcpe · 约 425MB · 未下载
                  </Text>
                </View>
                <View style={styles.rowActions}>
                  <ActionBtn
                    label="下载"
                    disabled={rvcStore.downloading}
                    onPress={() => rvcStore.downloadShared()}
                  />
                </View>
              </View>
            )}

            {rvcVoices.map((v, i) => (
              <View
                key={v.voiceId}
                style={[
                  styles.row,
                  (i > 0 || rvcSharedReady || rvcStore.downloading) &&
                    styles.rowDivider,
                ]}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>{v.voiceId}</Text>
                  <Text style={styles.rowSub}>
                    音色包 · {formatBytes(v.netGBytes, 1, true)} · 已下载
                  </Text>
                </View>
                <View style={styles.rowActions}>
                  <ActionBtn
                    label="删除"
                    danger
                    onPress={() => confirmRemoveRvcVoice(v.voiceId)}
                  />
                </View>
              </View>
            ))}

            {!rvcStore.defaultVoiceReady ? (
              <View
                style={[
                  styles.row,
                  (rvcSharedReady ||
                    rvcVoices.length > 0 ||
                    rvcStore.downloading) &&
                    styles.rowDivider,
                ]}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>默认音色 f0g40k</Text>
                  <Text style={styles.rowSub}>音色包 · 约 100MB · 未下载</Text>
                </View>
                <View style={styles.rowActions}>
                  <ActionBtn
                    label="下载"
                    disabled={
                      rvcStore.downloading || !rvcStore.mirrorConfigured
                    }
                    onPress={() => rvcStore.downloadVoice()}
                  />
                </View>
              </View>
            ) : null}
          </SurfaceCard>
        </View>

        {/* ── 语音克隆（GPT-SoVITS ONNX）── */}
        <View style={styles.section}>
          {renderSectionTitle('语音克隆模型', gsvCount)}
          <SurfaceCard style={styles.card}>
            {gsvOnnxStore.downloadActive ? (
              <View style={[styles.row, styles.rowDivider]}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle}>下载中</Text>
                  <Text style={styles.rowSub}>
                    {gsvOnnxStore.downloadLabel}
                  </Text>
                  <View style={styles.progressTrack}>
                    <View
                      style={[
                        styles.progressFill,
                        {
                          width: `${Math.round(
                            gsvOnnxStore.downloadRatio * 100,
                          )}%`,
                        },
                      ]}
                    />
                  </View>
                </View>
                <View style={styles.rowActions}>
                  <ActionBtn
                    label="取消"
                    danger
                    onPress={() => gsvOnnxStore.cancelDownload()}
                  />
                </View>
              </View>
            ) : null}

            <View
              style={[
                styles.row,
                (gsvOnnxStore.downloadActive ||
                  gsvOnnxStore.roleStatuses.length > 0) &&
                  styles.rowDivider,
              ]}>
              <View style={styles.rowMain}>
                <Text style={styles.rowTitle}>共享 BERT</Text>
                <Text style={styles.rowSub}>
                  bert.onnx ·{' '}
                  {gsvBertReady
                    ? `${formatBytes(gsvBert?.size || 0, 1, true)} · 已下载`
                    : '约 1.2GB · 未下载'}
                </Text>
              </View>
              <View style={styles.rowActions}>
                {gsvBertReady ? (
                  <ActionBtn
                    label="删除"
                    danger
                    onPress={confirmRemoveGsvBert}
                  />
                ) : (
                  <ActionBtn
                    label="下载"
                    disabled={
                      gsvOnnxStore.downloadActive ||
                      !gsvOnnxStore.mirrorConfigured
                    }
                    onPress={() => gsvOnnxStore.downloadSharedBertOnly()}
                  />
                )}
              </View>
            </View>

            {gsvOnnxStore.roleStatuses.map((r, i) => {
              const ready = r.modelFiles.length === 3 && r.hasPack;
              return (
                <View
                  key={r.roleId}
                  style={[
                    styles.row,
                    (i > 0 || gsvBertReady || gsvOnnxStore.downloadActive) &&
                      styles.rowDivider,
                  ]}>
                  <View style={styles.rowMain}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {gsvOnnxStore.roleLabel(r.roleId)}
                    </Text>
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {ready
                        ? `角色权重 · ${formatBytes(r.modelBytes, 1, true)} · 可用`
                        : `角色权重 · ${formatBytes(
                            r.modelBytes,
                            1,
                            true,
                          )} · ${r.modelFiles.length}/3 权重${
                            r.hasPack ? '' : ' · 缺角色包'
                          }`}
                    </Text>
                  </View>
                  <View style={styles.rowActions}>
                    {ready ? (
                      <ActionBtn
                        label="删除"
                        danger
                        onPress={() => confirmRemoveGsvRole(r.roleId)}
                      />
                    ) : (
                      <ActionBtn
                        label="下载"
                        disabled={
                          gsvOnnxStore.downloadActive ||
                          !gsvOnnxStore.mirrorConfigured
                        }
                        onPress={() =>
                          gsvOnnxStore.downloadEverythingFor(r.roleId)
                        }
                      />
                    )}
                  </View>
                </View>
              );
            })}
          </SurfaceCard>
        </View>

        {/* ── 图像生成模型（端侧 SD GGUF）── */}
        <View style={styles.section}>
          {renderSectionTitle('图像生成模型', sdModels.length)}
          <SurfaceCard style={styles.card}>
            {imageGenStore.downloadingLocal ? (
              <View style={[styles.row, styles.rowDivider]}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    下载中 · {imageGenStore.downloadName}
                  </Text>
                  {imageGenStore.downloadIndeterminate ? (
                    <Text style={styles.rowSub}>
                      服务器未返回总大小，按已下载字节进行…
                    </Text>
                  ) : (
                    <>
                      <View style={styles.progressTrack}>
                        <View
                          style={[
                            styles.progressFill,
                            {
                              width: `${Math.round(
                                imageGenStore.downloadProgress * 100,
                              )}%`,
                            },
                          ]}
                        />
                      </View>
                      <Text style={styles.progressMeta}>
                        {Math.round(imageGenStore.downloadProgress * 100)}%
                      </Text>
                    </>
                  )}
                </View>
              </View>
            ) : null}

            {sdModels.length === 0 && !imageGenStore.downloadingLocal ? (
              <Text style={styles.emptyText}>
                本机还没有图像生成模型。选一个下面的权重下载到手机，就能离线出图。
              </Text>
            ) : null}

            {sdModels.map((m, i) => {
              const active = imageGenStore.activeLocalModel?.id === m.id;
              const bytes = sdBytesOf(m.id, m.sizeBytes);
              return (
                <View
                  key={m.id}
                  style={[
                    styles.row,
                    (i > 0 || imageGenStore.downloadingLocal) &&
                      styles.rowDivider,
                  ]}>
                  <View style={styles.rowMain}>
                    <Text style={styles.rowTitle} numberOfLines={1}>
                      {m.name}
                    </Text>
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {bytes > 0 ? formatBytes(bytes, 2, true) : '大小未知'}
                      {active ? ' · 当前使用' : ''}
                    </Text>
                  </View>
                  <View style={styles.rowActions}>
                    {!active ? (
                      <ActionBtn
                        label="设为当前"
                        onPress={() => imageGenStore.setLocalModel(m.id)}
                      />
                    ) : null}
                    <ActionBtn
                      label="删除"
                      danger
                      onPress={() => confirmRemoveSdModel(m.id, m.name)}
                    />
                  </View>
                </View>
              );
            })}

            {/* 可下载的权重：已在本机的过滤掉 */}
            {SD_DOWNLOAD_CATALOG.filter(
              opt => !downloadedSdFiles.has(opt.fileName),
            ).map((opt, i) => (
              <View
                key={opt.id}
                style={[
                  styles.row,
                  (i > 0 ||
                    sdModels.length > 0 ||
                    imageGenStore.downloadingLocal) &&
                    styles.rowDivider,
                ]}>
                <View style={styles.rowMain}>
                  <Text style={styles.rowTitle} numberOfLines={1}>
                    {opt.label}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={2}>
                    {opt.desc} · 约 {opt.sizeGB.toFixed(1)}GB
                  </Text>
                </View>
                <View style={styles.rowActions}>
                  <ActionBtn
                    label="下载"
                    disabled={imageGenStore.downloadingLocal}
                    onPress={() => confirmDownloadSd(opt)}
                  />
                </View>
              </View>
            ))}

            {/* 云端服务端：只读展示（模型文件不在这台手机） */}
            <View style={[styles.row, styles.rowDivider]}>
              <View style={styles.rowMain}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {imageGenStore.serverUrl.trim() || '未配置云端服务地址'}
                </Text>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {imageGenStore.serverModels.length > 0
                    ? `云端服务端 ${imageGenStore.serverModels.length} 个模型（不计本机占用）`
                    : '云端服务端 · 未连接'}
                </Text>
              </View>
              <View style={styles.rowActions}>
                {imageGenStore.serverUrl.trim() ? (
                  <ActionBtn
                    label="刷新"
                    onPress={() => {
                      imageGenStore.probe().catch(() => undefined);
                    }}
                  />
                ) : null}
                <ActionBtn
                  label="去配置"
                  onPress={() => navigation.navigate(ROUTES.IMAGE_GEN)}
                />
              </View>
            </View>
          </SurfaceCard>
        </View>

        {/* ── 语音克隆角色管理 / 音色转换配置入口 ── */}
        <View style={styles.section}>
          {renderSectionTitle('引擎与音色')}
          <SurfaceCard style={styles.card}>
            <View style={styles.row}>
              <View style={styles.rowMain}>
                <Text style={styles.rowTitle}>语音克隆（GPT-SoVITS）</Text>
                <Text style={styles.rowSub}>
                  已保存 {gptSovitsStore.roles.length} 个音色 ·
                  可切换角色、导入音色包
                </Text>
              </View>
              <View style={styles.rowActions}>
                <ActionBtn
                  label="去管理"
                  onPress={() => {
                    uiStore.requestMoreSub('gptsovits');
                    navigation.navigate(ROUTES.CHAT);
                  }}
                />
              </View>
            </View>
            <View style={[styles.row, styles.rowDivider]}>
              <View style={styles.rowMain}>
                <Text style={styles.rowTitle}>音色转换</Text>
                <Text style={styles.rowSub}>
                  {voiceChangeStore.modelName.trim()
                    ? `当前模型：${voiceChangeStore.modelName.trim()}`
                    : '未配置模型，走云端推理'}
                </Text>
              </View>
              <View style={styles.rowActions}>
                <ActionBtn
                  label="去配置"
                  onPress={() => {
                    uiStore.requestMoreSub('voiceChange');
                    navigation.navigate(ROUTES.CHAT);
                  }}
                />
              </View>
            </View>
          </SurfaceCard>
        </View>
      </ScrollView>
    </View>
  );
});

export default DownloadManagementScreen;
