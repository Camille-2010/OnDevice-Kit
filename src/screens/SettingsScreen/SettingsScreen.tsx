import React, {useState, useEffect, useRef, useContext} from 'react';
import {AppIcon, AppIconName} from '../../components/AppIcon';
import {BackButton} from '../../components/BackButton';
import {Dialog} from '../../components/Dialog';
import {Entrance} from '../../components/Entrance';
import {
  usePageFade,
  usePinnedTopBarStyle,
  PageFadeApiContext,
  PAGE_FADE,
} from '../../components/PageFade';
import {
  HEADER_EXTRA,
  HEADER_HEIGHT,
  HEADER_ICON_SIZE,
  buttonRing,
  cardRadius,
  dialogGlassTint,
  glassButton,
} from '../../theme/cards';
import {PAGE_BACKGROUNDS, getPageBackground} from '../../theme/pageBackgrounds';
import {miuixMaterialMode} from '../../theme/frosted';
import * as RNFS from '@dr.pogodin/react-native-fs';
import Share from 'react-native-share';
// 页面级转场（usePageFade）的动画样式必须挂在 Reanimated 的 View 上，
// 详情见下面 contentTransition 处的注释。RN 自带的 Animated 仍用于
// 语言/配色选择器里的滚动与弹性动画。
import Reanimated from 'react-native-reanimated';
import NativeContentUri from '../../specs/NativeContentUri';
import NativeKeepAlive from '../../specs/NativeKeepAlive';
import {
  Animated,
  Easing,
  View,
  Image,
  Platform,
  FlatList,
  TouchableWithoutFeedback,
  Keyboard,
  Pressable,
  Modal,
  TextInput as RNTextInput,
  Alert,
  Linking,
  TouchableOpacity,
  BackHandler,
  useWindowDimensions,
} from 'react-native';

import {debounce} from 'lodash';
import Clipboard from '@react-native-clipboard/clipboard';
import {observer} from 'mobx-react-lite';
import {toJS} from 'mobx';
import {SafeAreaView, useSafeAreaInsets} from 'react-native-safe-area-context';
import {useIsFocused, useNavigation, useRoute} from '@react-navigation/native';
import {
  Switch,
  Text,
  Card,
  Icon,
  List,
  SegmentedButtons,
} from 'react-native-paper';
import {GlassButton as Button} from '../../components/GlassButton';

import {CpuChipIcon, ShareIcon, LinkExternalIcon} from '../../assets/icons';
import DeviceInfo from 'react-native-device-info';
import {APP_REPO_URL} from '../../services/appUpdate';
import {
  ApkDownloadError,
  OFFICIAL_SITE_URL,
  cancelActiveApkDownload,
  checkOfficialSiteUpdate,
  downloadOfficialApk,
  type DownloadProgress,
  type SiteDownloadInfo,
} from '../../services/officialSiteUpdate';
import {
  formatVersionDate,
  listVersionHistory,
  type VersionHistoryEntry,
} from '../../services/versionHistory';
import {
  TextInput,
  Menu,
  HFTokenSheet,
  SearchProviderKeySheet,
  InputSlider,
  RemoteModelSheet,
  Sheet,
} from '../../components';
import {AuthSheet} from '../../components/PalsHub';
import {PurchasesCard} from './PurchasesCard';

import {useTheme} from '../../hooks';

import {createStyles} from './styles';
import {THANKS_LEAD, THANKS_PARAGRAPHS} from '../../content/credits';
import {DesignCredit} from '../../components/DesignCredit';
import {CacheTypeMenuRow, useMenuAnchor} from './CacheTypeMenuRow';
import {Popover} from '../../components/Popover';

import {
  apiStore,
  modelStore,
  uiStore,
  hfStore,
  ttsStore,
  cloudTTSStore,
  imageGenStore,
  searchProviderStore,
  serverStore,
  purchaseStore,
  userStore,
  chatSessionStore,
  memoryTuningStore,
  modelDockStore,
} from '../../store';
import {releaseAllSlotsNow} from '../../services/modelMemory/idleRelease';
import {resumeKpiLocalSave} from '../../services/modelDock/kpi';
import {authService} from '../../services';
import {chatSessionRepository} from '../../repositories/ChatSessionRepository';
import type {SearchProviderId} from '../../services/search/types';

import {CacheType, ModelType} from '../../utils/types';
import {
  L10nContext,
  formatBytes,
  clearAllSessionCaches,
  getSessionCacheInfo,
} from '../../utils';
import {AvailableLanguage, languageDisplayNames, t} from '../../locales';
import {checkGpuSupport} from '../../utils/deviceCapabilities';
import {
  exportLegacyChatSessions,
  exportChatSessionsByFormat,
  type ChatExportFormat,
} from '../../utils/exportUtils';
import {getDeviceOptions, DeviceOption} from '../../utils/deviceSelection';
import {
  inferBackendType,
  getAllowedCacheTypeKOptions,
  getAllowedCacheTypeVOptions,
} from '../../utils/flashAttnCompatibility';
import {KeyboardAwareScrollView} from 'react-native-keyboard-controller';
import {
  motionTiming,
  motionSpring,
  MOTION_ENABLED,
} from '../../utils/disableMotion';
import {BEZIER} from '../../theme/motion';
import {SurfaceCard, GlassTextField} from '../../components/GlassSurface';
import {SectionLabel} from '../../components/SectionLabel';
import {SliderRow} from '../../components/SliderRow/SliderRow';
import {PillLabel} from '../../components/PillLabel';
import {verifyHfToken} from '../../api/hf';
import {openExternalUrl} from '../../utils/externalUrl';
import {ROUTES} from '../../utils/navigationConstants';

type SettingsSubPage =
  | 'list'
  | 'appearance'
  | 'home-bg'
  | 'speech'
  | 'model'
  | 'memory'
  | 'loading'
  | 'search'
  | 'api'
  | 'account'
  | 'data'
  | 'layout'
  // 「关于」下的两个二级页：版本与开源 / 关于我们
  | 'about-app'
  | 'about-us';

// OpenCL documentation URL (not localized)
const OPENCL_DOCS_URL =
  'https://github.com/ggml-org/llama.cpp/blob/master/docs/backend/OPENCL.md#model-preparation';

/**
 * 轻量探测一个 OpenAI 兼容服务是否可达、鉴权是否通过。
 * 打 `GET /v1/models`（地址已带 /v1 时不再重复拼），只用来做「测试连接」，
 * 不会发送任何对话内容或密钥以外的数据。
 */
async function probeOpenAiService(
  baseUrl: string,
  apiKey: string,
): Promise<{ok: boolean; message: string}> {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!base) {
    return {ok: false, message: '请先填写服务地址'};
  }
  const key = apiKey.trim();
  const url = /\/v1$/i.test(base) ? `${base}/models` : `${base}/v1/models`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(url, {
      headers: key ? {Authorization: `Bearer ${key}`} : {},
      signal: controller.signal,
    });
    if (res.ok) {
      return {ok: true, message: '连接成功，服务可用'};
    }
    if (res.status === 401 || res.status === 403) {
      return {ok: false, message: `鉴权失败（${res.status}），请检查 API Key`};
    }
    return {ok: false, message: `服务端返回 ${res.status}（地址可能不对）`};
  } catch {
    return {ok: false, message: '连不上服务，请检查地址与网络'};
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 「AI 服务」页专用输入框：比默认输入框更磨砂。
 * 0.7 底色 + 真实模糊 + forceFrosted（嵌在玻璃卡片里，原生玻璃路径会
 * 采样不到背景而渲染成透明，必须强制走磨砂路径，blur 才会真正生效）。
 */
const FrostedInput: React.FC<
  React.ComponentProps<typeof GlassTextField>
> = props => <GlassTextField tintOpacity={0.7} blur forceFrosted {...props} />;

// 关键色（应用强调色）可选值；null = 用主题默认那套蓝
const KEY_COLORS: {value: string | null; label: string}[] = [
  {value: null, label: '默认'},
  {value: '#297CF2', label: '蓝'},
  {value: '#10B981', label: '绿'},
  {value: '#8B5CF6', label: '紫'},
  {value: '#F59E0B', label: '橙'},
  {value: '#EC4899', label: '粉'},
  {value: '#EF4444', label: '红'},
];

// 界面风格可选值（点击后弹出选择器）
const STYLE_OPTIONS: {
  value: 'standard' | 'rounded' | 'liquid-glass';
  label: string;
  desc: string;
}[] = [
  {
    value: 'standard',
    label: '标准',
    desc: 'Material Design 观感',
  },
  {
    value: 'rounded',
    label: 'MIUIX',
    desc: 'MiUIX（HyperOS风格）',
  },
  {
    // 之前 UIStore 支持但这里没列出来，用户在设置里选不到液态玻璃
    value: 'liquid-glass',
    label: '液态玻璃',
    desc: '真·原生模糊与折射',
  },
];

/**
 * 各选择器面板共用的动效：入场 spring + 退场 timing。
 * 所有界面风格下都生效（之前只在 MIUIX 下播放，标准风格下完全没动画）。
 */
const usePickerAnim = (visible: boolean) => {
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!visible) {
      return;
    }
    anim.setValue(0);
    // iOS 27 风格：用物理弹簧参数（damping / stiffness / mass），
    // 冲得快、收得稳，不会像 speed/bounciness 那样在结尾抖一下
    motionSpring(anim, {
      toValue: 1,
      damping: 17,
      stiffness: 240,
      mass: 0.9,
      useNativeDriver: true,
    }).start();
  }, [visible, anim]);

  const close = React.useCallback(
    (done: () => void) => {
      motionTiming(anim, {
        toValue: 0,
        duration: 170,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }).start(done);
    },
    [anim],
  );

  return {anim, close};
};

/**
 * 「内存」页里各功能的闲置释放时间选项（分钟，0 = 不释放）。
 * 只给 4 档：1 分钟太短容易在连续操作中途被收走，30 分钟以上等于没开。
 */
const IDLE_MINUTE_CHOICES = [0, 1, 5, 30];

/** 「关于我们」→ 开发者简介。较长，抽成常量避免 JSX 里换行带出多余空格 */
const DEVELOPER_BIO =
  'OnDevKit的主要开发者，前后端运营者，一位成分复杂的高中生';

export const SettingsScreen: React.FC = observer(() => {
  const l10n = useContext(L10nContext);
  const theme = useTheme();
  // ⚠️ 判断的是「是不是 standard」而不是「是不是 rounded」——
  // 液态玻璃风格的几何必须与 MIUIX 完全一致（玻璃只改表面质感，不改尺寸），
  // 写成 `=== 'rounded'` 的话，选液态玻璃时设置页自己的内边距/字号会退回 Material，与 MIUIX 不符。
  const styles = createStyles(theme, uiStore.themeStyle !== 'standard');
  const isRounded = uiStore.themeStyle !== 'standard';
  // 小标题是否在「液态玻璃」下渲染成玻璃胶囊：与 SurfaceCard 的判定一致
  // （只有真正的液态玻璃才会出真玻璃；标准 / MIUIX 下保持原来的「蓝杠 + 文字」）。
  const isLiquidGlass = uiStore.themeStyle === 'liquid-glass';

  // 分组小标题：液态玻璃 / MIUIX（含磨砂开关两种材质态）都渲染成玻璃胶囊
  // —— 与首页小标题统一。浮在壁纸上的小标题没有胶囊底的话，磨砂状态下
  // 就是「裸竖杠 + 文字」（用户反馈「小标题没有对应的背景」）。
  // MIUIX 下 PillLabel 自带材质路径：开磨砂=磨砂材质胶囊、关磨砂=实底板，
  // 无需这里区分；标准风格保持「蓝杠 + 加粗文字」。
  // 玻璃胶囊和上下的大玻璃卡片之间留足间距（marginTop/marginBottom），
  // 否则两块玻璃会糊成一片、分不清层级。
  // ⚠️ 卡片内部的小标题（renderSectionLabel）不套胶囊——卡本体就是背景，
  // 与首页「SectionLabel 在卡内 pill=false」的惯例一致。
  const renderGroupTitle = (title: string) =>
    isRounded ? (
      <PillLabel radius={14} style={styles.glassSectionTitle}>
        <View style={styles.glassSectionTitleInner}>
          <View style={styles.glassSectionTitleMarker} />
          <Text style={styles.glassSectionTitleText}>{title}</Text>
        </View>
      </PillLabel>
    ) : (
      <View style={styles.groupHeading}>
        <View style={styles.groupMarker} />
        <Text style={styles.groupTitle}>{title}</Text>
      </View>
    );

  // 卡片内的小标题（如「搜索服务供应商」「API 密钥」「结果数」）：在液态玻璃下
  // 也渲染成玻璃胶囊，但间距比卡片之间的大标题更紧凑，避免把控件挤散。
  const renderSectionLabel = (title: string) =>
    isLiquidGlass ? (
      <PillLabel radius={12} style={styles.glassSectionLabel}>
        <View style={styles.glassSectionTitleInner}>
          <View style={styles.glassSectionTitleMarker} />
          <Text style={styles.glassSectionTitleText}>{title}</Text>
        </View>
      </PillLabel>
    ) : (
      <Text variant="titleMedium" style={styles.textLabel}>
        {title}
      </Text>
    );
  /**
   * 「关于」两个二级页的分组小标题：直接复用全局 SectionLabel，
   * 与「内存」页、语音页、个人信息清单页等其它页面保持完全一致
   * （蓝色竖杠 + 主题色文字，液态玻璃下自带玻璃胶囊底）。
   */
  const renderAboutSectionLabel = (title: string) => (
    <SectionLabel title={title} style={styles.aboutSectionLabel} />
  );

  /**
   * 「内存」页专用：本地模型闲置多久后自动释放。
   *
   * 0 = 不释放。这几个值是分钟数，直接对应调度器里的毫秒计时，
   * 不做「开关 + 时间」两级控件——二级页里再套一层开关，用户要读两行
   * 才知道现在到底会不会释放，不如一行选项直白。
   */
  const renderIdleReleaseRow = (
    key: string,
    title: string,
    description: string,
    value: number,
    onChange: (minutes: number) => void,
  ) => (
    <View style={styles.modelInitItemContainer}>
      <Text variant="titleMedium" style={styles.textLabel}>
        {title}
      </Text>
      <Text variant="labelSmall" style={styles.modelInitDescription}>
        {description}
      </Text>
      {/* 真磨砂玻璃选项：每档是一块独立的磨砂玻璃（forceFrosted + 真实模糊），
          选中态靠关键色淡色调 + 一圈关键色描边 + 加粗文字表达。刻意不用 paper
          的 SegmentedButtons —— 它是一整条 Material 实底分段条，放在全玻璃材质
          的设置页里像贴上去的塑料片，也和白卡内的磨砂卡片不同源。 */}
      <View style={styles.idleReleaseRow}>
        {IDLE_MINUTE_CHOICES.map(minutes => {
          const active = minutes === value;
          return (
            <SurfaceCard
              key={minutes}
              forceFrosted
              blur
              blurAmount={18}
              blurRounds={3}
              // MIUIX 实底：这类一格格小按键归入 thin 档，跟胶囊一起走
              // 加深的模糊（此前 resolveFrostedLevel(18)=regular → 用的还是
              // 大卡片的 28，所以看着「不够糊」）。其它风格 materialLevel 被
              // 忽略，零影响；大卡片/顶栏均不传此值，保持原样。
              materialLevel="thin"
              radius={13}
              rimWidth={1.6}
              tint={
                active ? theme.colors.secondary : theme.colors.surfaceVariant
              }
              tintOpacity={active ? 0.42 : 0.72}
              style={[
                styles.idleReleaseChip,
                active && styles.idleReleaseChipActive,
              ]}
              contentStyle={styles.idleReleaseChipInner}
              onPress={() => onChange(minutes)}
              testID={`idle-release-${key}-${minutes}`}
              accessibilityRole="button"
              accessibilityState={{selected: active}}>
              <Text
                numberOfLines={1}
                style={[
                  styles.idleReleaseText,
                  active &&
                    (miuixMaterialMode()
                      ? styles.idleReleaseTextActiveSolid
                      : styles.idleReleaseTextActive),
                ]}>
                {minutes === 0
                  ? l10n.settings.idleReleaseNever
                  : t(l10n.settings.idleReleaseMinutes, {count: minutes})}
              </Text>
            </SurfaceCard>
          );
        })}
      </View>
    </View>
  );

  const isFocused = useIsFocused();
  const navigation = useNavigation<any>();
  const route = useRoute();
  const insets = useSafeAreaInsets();
  // 只有作为 Drawer 的「设置」路由时才需要管它自带的标题栏
  const isDrawerRoute = route.name === 'Settings';
  const [showStylePicker, setShowStylePicker] = useState(false);
  // 磨砂材质二选一（半透明 / 实底）：接 UIStore，真正影响磨砂渲染。
  // 半透明 = 静态磨砂贴纸（糊壁纸 + 半透明 tint，纯净只留磨砂、最省）；
  // 实底 = 不透明磨砂板（壁纸不透进来）。两者都零逐帧 GPU、不卡。
  // 默认半透明（store 出厂值 true），选择会持久化。
  const frostedMaterial: 'translucent' | 'solid' = uiStore.frostedTranslucent
    ? 'translucent'
    : 'solid';
  const setFrostedMaterial = (v: 'translucent' | 'solid') =>
    uiStore.setFrostedTranslucent(v === 'translucent');
  // 手动切到「液态玻璃」前的风险提醒（2026-11-15）：液态玻璃对性能要求更高，
  // 部分机型会卡顿 / 显示不稳定，先确认再切换。默认主题应用、持久化恢复、
  // 重复点选当前风格都不会弹。
  const [showLiquidGlassWarning, setShowLiquidGlassWarning] = useState(false);
  const liquidGlassWarningTimer = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  useEffect(
    () => () => {
      if (liquidGlassWarningTimer.current) {
        clearTimeout(liquidGlassWarningTimer.current);
      }
    },
    [],
  );
  const [showLanguagePicker, setShowLanguagePicker] = useState(false);
  const [showKeyColorPicker, setShowKeyColorPicker] = useState(false);

  /* ---------------- 数据管理：导出主对话（2026-11-10） ----------------
     范围刻意锁死在「主对话」这一条：
       · 优先当前 activeSessionId；
       · 没有 active 时退回最近一条会话（sessions 已按时间倒序）；
       · 绝不提供「全部会话」入口，避免把别的会话混进同一个文件。
     格式三选一：Markdown / JSON / 纯文本。 */
  const [exportFormat, setExportFormat] =
    useState<ChatExportFormat>('markdown');
  const [exporting, setExporting] = useState(false);
  /**
   * 导出范围：
   *   current —— 当前主对话（默认）
   *   single  —— 指定某一条历史对话（弹 Sheet 选）
   *   recent  —— 最近 N 条（N 可自定义，或全部）
   */
  const [exportScope, setExportScope] = useState<
    'current' | 'single' | 'recent'
  >('current');
  const [pickedSessionId, setPickedSessionId] = useState<string | null>(null);
  const [recentCount, setRecentCount] = useState<number | 'all'>(5);
  const [showSessionPicker, setShowSessionPicker] = useState(false);

  const mainSession =
    chatSessionStore.sessions.find(
      s => s.id === chatSessionStore.activeSessionId,
    ) ?? chatSessionStore.sessions[0];

  /** 最终要导出的会话 id 列表（顺序 = 文件内顺序，最近在前） */
  const exportSessionIds = React.useMemo(() => {
    const all = chatSessionStore.sessions;
    if (exportScope === 'current') {
      return mainSession ? [mainSession.id] : [];
    }
    if (exportScope === 'single') {
      return pickedSessionId ? [pickedSessionId] : [];
    }
    const n =
      recentCount === 'all' ? all.length : Math.min(recentCount, all.length);
    return all.slice(0, n).map(s => s.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    exportScope,
    pickedSessionId,
    recentCount,
    mainSession?.id,
    chatSessionStore.sessions.length,
  ]);

  const pickedSession = chatSessionStore.sessions.find(
    s => s.id === pickedSessionId,
  );

  /* ---------------- 关于：版本 / 开源 / 致谢（2026-11-10） ---------------- */
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  /** 非 null = 正在下载 APK（同时驱动进度弹窗） */
  const [updateDownloading, setUpdateDownloading] = useState<{
    version?: string;
  } | null>(null);
  const [updateProgress, setUpdateProgress] = useState<DownloadProgress>({
    bytesWritten: 0,
    contentLength: 0,
    ratio: 0,
  });
  const appVersion = DeviceInfo.getVersion();
  const appBuild = DeviceInfo.getBuildNumber();
  // 版本历史（App 启动时已由 versionHistory.recordCurrentVersion 记录，
  // 这里只读）：每张小卡 = 一个用过的版本 + 下载更新日期。
  const [versionHistory, setVersionHistory] = useState<VersionHistoryEntry[]>(
    () => listVersionHistory(),
  );

  const openLink = (url: string) => {
    Linking.openURL(url).catch(() => {});
  };

  /** 下载完成后交给系统打开安装包；部分 ROM 不给 ACTION_SEND 安装，catch 里给手动路径 */
  const openDownloadedApk = (path: string) => {
    Share.open({
      url: `file://${path}`,
      type: 'application/vnd.android.package-archive',
      failOnCancel: false,
      // 除了「分享」，把能 VIEW 该 MIME 的应用（系统包安装器）也列进选择器
      showAppsToView: true,
    }).catch(() => {
      Alert.alert(
        '请手动安装',
        `安装包已存到：\n${path}\n\n到「文件管理 → 下载」里点开它即可安装。`,
      );
    });
  };

  /** 真正下载 APK 到手机（进度弹窗可取消） */
  const startUpdateDownload = async (info: SiteDownloadInfo) => {
    setUpdateDownloading({version: info.version});
    setUpdateProgress({bytesWritten: 0, contentLength: 0, ratio: 0});
    try {
      const path = await downloadOfficialApk(info, setUpdateProgress);
      setUpdateDownloading(null);
      Alert.alert(
        '下载完成',
        `安装包已保存到：\n${path}\n\n点「打开安装包」按系统提示安装；若没弹出，到「文件管理 → 下载」里点这个 APK。`,
        [
          {text: '稍后', style: 'cancel'},
          {text: '打开安装包', onPress: () => openDownloadedApk(path)},
        ],
      );
    } catch (err) {
      setUpdateDownloading(null);
      if (err instanceof ApkDownloadError && err.code === 'cancelled') {
        return;
      }
      const msg = err instanceof Error ? err.message : String(err);
      Alert.alert('下载失败', `${msg}\n\n也可以直接到官网下载。`, [
        {text: '取消', style: 'cancel'},
        {text: '打开官网', onPress: () => openLink(OFFICIAL_SITE_URL)},
      ]);
    }
  };

  /**
   * 「检测更新」：访问官网（download.json 或首页下载链接）→ 比对版本 →
   * 询问后把 APK 直接下到手机。官网还没配好直链时明确告知原因，不再空转。
   */
  const handleCheckUpdate = async () => {
    if (checkingUpdate) {
      return;
    }
    setCheckingUpdate(true);
    try {
      const result = await checkOfficialSiteUpdate();
      if (result.status === 'ready') {
        const {info} = result;
        Alert.alert(
          info.version ? `发现新版本 v${info.version}` : '官网有安装包',
          `当前 v${result.currentVersion}。${info.notes ? `\n${info.notes}` : ''}\n\n下载到手机「下载 / Download」目录。`,
          [
            {text: '稍后', style: 'cancel'},
            {text: '打开官网', onPress: () => openLink(OFFICIAL_SITE_URL)},
            {text: '下载', onPress: () => startUpdateDownload(info)},
          ],
        );
      } else if (result.status === 'latest') {
        // 2026-11-13 用户定稿：确认是最新版就只提示，不再给「仍然下载」入口
        // （以前担心官网版本号没跟着 APK 改而留的通道，按需求移除）。
        Alert.alert(
          '当前已是最新版本',
          `当前 v${result.currentVersion} 已是官网最新版。`,
        );
      } else if (result.status === 'no-apk-link') {
        Alert.alert(
          '官网尚未配置安装包直链',
          `${result.reason ?? ''}\n\n把官网「Android 安装包」改成 123 云盘直链后，这里就能直接下载到手机。`,
          [
            {text: '取消', style: 'cancel'},
            {
              text: '打开官网',
              onPress: () => openLink(result.candidateUrl ?? OFFICIAL_SITE_URL),
            },
          ],
        );
      } else {
        Alert.alert('检测失败', `${result.error}，请检查网络后重试。`, [
          {text: '取消', style: 'cancel'},
          {text: '打开官网', onPress: () => openLink(OFFICIAL_SITE_URL)},
        ]);
      }
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleExportMainSession = async () => {
    if (!exportSessionIds.length) {
      Alert.alert(
        '没有可导出的对话',
        exportScope === 'single'
          ? '请先选择一条要导出的历史对话。'
          : '请先回到对话页开始一段对话，再来导出。',
      );
      return;
    }
    setExporting(true);
    try {
      await exportChatSessionsByFormat(exportSessionIds, exportFormat);
    } catch (error) {
      console.error('导出聊天记录失败:', error);
      Alert.alert(
        '导出失败',
        error instanceof Error ? error.message : '无法生成导出文件，请重试。',
      );
    } finally {
      setExporting(false);
    }
  };

  // 语言选项：中文永远排第一位
  const languageOptions = React.useMemo(() => {
    const langs = [...uiStore.supportedLanguages].sort((a, b) =>
      a === 'zh' ? -1 : b === 'zh' ? 1 : 0,
    );
    return langs.map(lang => ({
      value: lang,
      label: languageDisplayNames[lang],
    }));
  }, []);

  // 语言面板要贴在「界面语言」那一行的下拉箭头正下方，
  // 所以先把那一行的位置量出来，再按 measured 的 top/right 绝对定位。
  const {width: winWidth} = useWindowDimensions();
  // 「当前效果」预览：contain 完整显示整图（不裁切），框高按图片真实比例自适应
  const [bgLoadedAspect, setBgLoadedAspect] = useState<number | undefined>(
    undefined,
  );
  const langRowRef = useRef<View>(null);
  const [langAnchor, setLangAnchor] = useState<{
    top: number;
    right: number;
  } | null>(null);

  const openLanguagePicker = () => {
    const node = langRowRef.current;
    if (!node) {
      setShowLanguagePicker(true);
      return;
    }
    node.measureInWindow((x, y, w, h) => {
      setLangAnchor({
        // 弹窗顶部在整行正下方
        top: y + h,
        right: Math.max(8, winWidth - (x + w)),
      });
      setShowLanguagePicker(true);
    });
  };

  // 两个选择器共用同一套动效（见文件上方 usePickerAnim）
  const langPicker = usePickerAnim(showLanguagePicker);
  const closeLanguagePicker = React.useCallback(() => {
    langPicker.close(() => setShowLanguagePicker(false));
  }, [langPicker]);

  // 「界面风格」的锚点与动效：和语言选择器完全一致
  const styleRowRef = useRef<View>(null);
  // 用 undefined 而不是 null：Popover 的 anchorPosition 只接受 {top,right} | undefined
  const [styleAnchor, setStyleAnchor] = useState<
    | {
        top: number;
        right: number;
      }
    | undefined
  >(undefined);
  const stylePicker = usePickerAnim(showStylePicker);

  const openStylePicker = () => {
    const node = styleRowRef.current;
    if (!node) {
      setShowStylePicker(true);
      return;
    }
    node.measureInWindow((x, y, w, h) => {
      setStyleAnchor({
        top: y + h,
        right: Math.max(8, winWidth - (x + w)),
      });
      setShowStylePicker(true);
    });
  };

  const closeStylePicker = React.useCallback(() => {
    stylePicker.close(() => setShowStylePicker(false));
  }, [stylePicker]);

  // 「关键色」的锚点与动效：和语言/风格选择器完全一致
  const keyColorRowRef = useRef<View>(null);
  const [keyColorAnchor, setKeyColorAnchor] = useState<{
    top: number;
    right: number;
  } | null>(null);
  const keyColorPicker = usePickerAnim(showKeyColorPicker);

  const openKeyColorPicker = () => {
    const node = keyColorRowRef.current;
    if (!node) {
      setShowKeyColorPicker(true);
      return;
    }
    node.measureInWindow((x, y, w, h) => {
      setKeyColorAnchor({
        top: y + h - 30,
        right: Math.max(8, winWidth - (x + w)),
      });
      setShowKeyColorPicker(true);
    });
  };

  const closeKeyColorPicker = React.useCallback(() => {
    keyColorPicker.close(() => setShowKeyColorPicker(false));
  }, [keyColorPicker]);

  // 语言列表右侧的划动指示标：滚动时淡入、松手 0.5s 后淡出
  const langScrollY = useRef(new Animated.Value(0)).current;
  const langIndicatorOpacity = useRef(new Animated.Value(0)).current;
  const [langScroll, setLangScroll] = useState({view: 0, content: 0});

  const langIndicatorHeight =
    langScroll.content > langScroll.view && langScroll.view > 0
      ? Math.max(26, (langScroll.view / langScroll.content) * langScroll.view)
      : 0;

  const showLangIndicator = () => {
    motionTiming(langIndicatorOpacity, {
      toValue: 1,
      duration: 120,
      useNativeDriver: true,
    }).start();
  };
  const hideLangIndicator = () => {
    motionTiming(langIndicatorOpacity, {
      toValue: 0,
      duration: 300,
      delay: 500,
      useNativeDriver: true,
    }).start();
  };

  const [contextSize, setContextSize] = useState(
    modelStore.contextInitParams.n_ctx.toString(),
  );
  const [isValidInput, setIsValidInput] = useState(true);
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false);
  // 设置页二级导航：list = 一级列表，其余为各分组详情页
  const [subPage, setSubPage] = useState<SettingsSubPage>('list');
  // 进入「版本与开源」子页时刷新版本历史：兜住「设置页比 App 启动 effect
  // 先挂载、首装当次会话读不到刚记录的第一条」的时序。
  useEffect(() => {
    if (subPage === 'about-app') {
      setVersionHistory(listVersionHistory());
    }
  }, [subPage]);

  /**
   * 数据管理页：主对话的真实消息条数。
   *
   * 不能直接用 `mainSession.messages.length` —— 会话列表是懒加载的，
   * 非当前会话的 messages 往往是空数组，会把「共 N 条消息」显示成 0，
   * 用户会以为导出坏了。这里进页面时按 id 查一次仓库拿准数。
   */
  const [mainSessionMessageCount, setMainSessionMessageCount] = useState(0);
  const mainSessionId = mainSession?.id;
  React.useEffect(() => {
    let cancelled = false;
    if (subPage !== 'data' || !mainSessionId) {
      setMainSessionMessageCount(0);
      return;
    }
    chatSessionRepository
      .getSessionById(mainSessionId)
      .then(data => {
        if (!cancelled) {
          setMainSessionMessageCount(data?.messages?.length ?? 0);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setMainSessionMessageCount(0);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [subPage, mainSessionId]);
  // 云端 TTS 语速输入的草稿态:null = 跟随 store(失焦清理见 onBlur)
  const [speedDraft, setSpeedDraft] = useState<string | null>(null);
  // 「AI 服务 → 远程模型服务器」的添加弹窗
  const [showRemoteModelSheet, setShowRemoteModelSheet] = useState(false);
  /**
   * 页面级转场（Reanimated，UI 线程插值）。
   *
   * ⚠️ 2026-12-05：改为**优先复用外层 SceneEnterShell 的轨道**。
   *
   * 设置页作为 Drawer 路由挂载时，外面已经有一层 SceneEnterShell 转场壳
   * （它负责进/出设置页）。此前这里又自建一个 usePageFade，于是：
   *   · 进设置时外层 setImmediate(0)+playIn、内层却是 p=1 → 两层不同步，
   *     用户看到「中间多一层」；
   *   · 顶栏钉顶读的是内层 progress，外层那一份 translateY 没人抵消 →
   *     顶栏在转场中单独沉一下再抬回来；
   *   · 两块 renderToHardwareTextureAndroid 嵌套，HWUI 要合成两层离屏纹理。
   *
   * 现在：有外层壳时直接拿它的 PageFadeApi（同一条 progress、同一块
   * 硬件纹理），二级页切换仍走 playOut → 换内容 → playIn，时长/曲线/
   * floor/rise 全部不变。非 Drawer 嵌入路径（如「我的 → 设置」）外层
   * Context 为 null，回退到自管 usePageFade，行为与从前完全一致。
   *
   * 注意：hooks 必须无条件调用（规则），所以自管 hook 仍执行，只是
   * 有外层时不使用它的返回值。
   */
  const ownFade = usePageFade();
  const outerFade = useContext(PageFadeApiContext);
  const pageFade = outerFade ?? ownFade;
  // 复用外层时，animatedStyle 与硬件纹理都由外层壳承载，本层不再叠加。
  const usingOuter = outerFade != null;
  // 转场钉顶：读 Context（外层壳那条），不再显式传内层 progress ——
  // 外层 translateY 才是需要被抵消的那一份。壳外场景返回 undefined。
  const topBarPin = usePinnedTopBarStyle(
    usingOuter ? undefined : pageFade.progress,
  );

  const subPageTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const subTransitionBusy = useRef(false);

  const goSubPage = (p: typeof subPage) => {
    if (p === subPage || subTransitionBusy.current) {
      return;
    }
    subTransitionBusy.current = true;
    /**
     * 两阶段转场：淡出（整页渐隐下沉）→ 交接（换内容 + 复位滚动）→
     * 淡入浮起。交接点在淡出播到八成处（playOut 的完成回调在 UI 线程
     * 精确触发，另有同时长的定时器兜底），旧页此时已几乎看不见，
     * 新内容从最淡处接上 —— 两段读起来是一次连贯动作。
     */
    // 双保险交接：playOut 的完成回调（运行时精确到帧）+ 定时器兜底
    // （jest 的 Reanimated mock 不触发完成回调，回调不来时兜底换页）。
    // swapped 标志保证只换一次。
    let swapped = false;
    const doSwap = () => {
      if (swapped) {
        return;
      }
      swapped = true;
      setSubPage(p);
      // 先排好「淡入浮起」，再做滚动复位：scrollTo 万一因布局/ref 异常
      // 抛错，也不会把页面留在淡出态（淡出到 floor 就停住）。
      requestAnimationFrame(() => {
        pageFade.playIn();
        subTransitionBusy.current = false;
      });
      scrollRef.current?.scrollTo({y: 0, animated: false});
    };
    if (MOTION_ENABLED) {
      pageFade.playOut(doSwap);
      subPageTimer.current = setTimeout(
        doSwap,
        Math.round(PAGE_FADE.exit * 0.92),
      );
    } else {
      doSwap();
    }
  };

  // ── 深链进入二级页 ──
  // 别的页面可以用 navigation.navigate(ROUTES.SETTINGS, {subPage: 'api'})
  // 直接落到某个二级页（如「对话」顶栏的云端按钮 → AI 服务）。
  // 用完立刻把参数清掉：否则从二级页返回设置列表时 params 还在，
  // 每次渲染都会再触发一次，把用户强行拽回那个二级页。
  const deepLinkSubPage = (
    route.params as {subPage?: SettingsSubPage} | undefined
  )?.subPage;
  React.useEffect(() => {
    if (!deepLinkSubPage || deepLinkSubPage === 'list') {
      return;
    }
    goSubPage(deepLinkSubPage);
    navigation.setParams({subPage: undefined});
    // goSubPage 是渲染期新建的普通函数，不能进依赖；只需要在
    // 「目标子页」变化时触发一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deepLinkSubPage]);

  // KeyboardAwareScrollView 的 ref 就是 ScrollView 实例
  const scrollRef =
    useRef<React.ElementRef<typeof KeyboardAwareScrollView>>(null);
  const detailTitles: Record<string, string> = {
    appearance: '外观',
    'home-bg': '页面背景',
    speech: '语音',
    model: '模型',
    memory: '内存',
    loading: '模型加载',
    search: '联网搜索',
    api: 'AI 服务',
    account: '账户与安全',
    data: '数据',
    layout: '布局',
    'about-app': '版本与开源',
    'about-us': '关于我们',
  };
  const inputRef = useRef<RNTextInput>(null);
  const keyCacheMenu = useMenuAnchor();
  const valueCacheMenu = useMenuAnchor();
  const draftKeyCacheMenu = useMenuAnchor();
  const draftValueCacheMenu = useMenuAnchor();
  const [showDraftModelMenu, setShowDraftModelMenu] = useState(false);
  /** 一键获取云端备份的进行中状态（仅本页按钮用）。 */
  const [vaultBusy, setVaultBusy] = useState(false);
  const [showHfTokenDialog, setShowHfTokenDialog] = useState(false);
  const [showAuthSheet, setShowAuthSheet] = useState(false);
  const [showSearchProviderMenu, setShowSearchProviderMenu] = useState(false);

  // 测试 HuggingFace 令牌有效性（whoami-v2）
  const [testingToken, setTestingToken] = useState(false);
  const [tokenTest, setTokenTest] = useState<{
    ok: boolean;
    username?: string;
    reason?: string;
  } | null>(null);

  const [tokenCopied, setTokenCopied] = useState(false);
  const copyTokenTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  /* ---------------- 内存页：立即释放常驻模型 ---------------- */
  const [releasingMemory, setReleasingMemory] = useState(false);
  const [releaseResult, setReleaseResult] = useState<string | null>(null);

  const handleReleaseMemoryNow = async () => {
    setReleasingMemory(true);
    setReleaseResult(null);
    try {
      const released = await releaseAllSlotsNow();
      if (released.length === 0) {
        setReleaseResult(l10n.settings.memoryFreeNothing);
      } else {
        setReleaseResult(
          t(l10n.settings.memoryFreeDone, {count: released.length}),
        );
      }
    } catch (err) {
      setReleaseResult(
        t(l10n.settings.memoryFreeFailed, {
          reason: err instanceof Error ? err.message : String(err),
        }),
      );
    } finally {
      setReleasingMemory(false);
    }
  };

  const handleTestToken = async () => {
    if (!hfStore.isTokenPresent) {
      return;
    }
    setTestingToken(true);
    setTokenTest(null);
    try {
      const res = await verifyHfToken(hfStore.hfToken!);
      if (res.valid) {
        setTokenTest({ok: true, username: res.username});
      } else {
        const reason =
          res.error === 'invalid'
            ? l10n.settings.tokenTestInvalid
            : res.error === 'network' || res.error === 'timeout'
              ? l10n.settings.tokenTestNetwork
              : res.error || l10n.settings.tokenTestFailedMessage;
        setTokenTest({ok: false, reason});
      }
    } catch (e: any) {
      setTokenTest({
        ok: false,
        reason: e?.message || l10n.settings.tokenTestFailedMessage,
      });
    } finally {
      setTestingToken(false);
    }
  };

  /**
   * 复制令牌到剪贴板。
   * 令牌是明文 Secret：只应「用一次」，所以复制后 2 秒把按钮状态回退，
   * 并在文案里提醒清空剪贴板。定时器在卸载时清理，避免 setState-after-unmount。
   */
  const handleCopyToken = () => {
    const token = hfStore.hfToken;
    if (!token) {
      return;
    }
    Clipboard.setString(token);
    setTokenCopied(true);
    if (copyTokenTimerRef.current) {
      clearTimeout(copyTokenTimerRef.current);
    }
    copyTokenTimerRef.current = setTimeout(() => {
      setTokenCopied(false);
      copyTokenTimerRef.current = null;
    }, 2000);
  };

  useEffect(
    () => () => {
      if (copyTokenTimerRef.current) {
        clearTimeout(copyTokenTimerRef.current);
        copyTokenTimerRef.current = null;
      }
    },
    [],
  );

  /** 打开 huggingface.co 的令牌管理页（固定官方地址，仍走统一的外链白名单）。 */
  const openHfTokenPage = () => {
    openExternalUrl('https://huggingface.co/settings/tokens');
  };

  // 云端对话 / 云端语音 / 云端图像 的「测试连接」状态
  const [testingChat, setTestingChat] = useState(false);
  const [chatTest, setChatTest] = useState<{ok: boolean; msg: string} | null>(
    null,
  );
  const [testingTts, setTestingTts] = useState(false);
  const [ttsTest, setTtsTest] = useState<{ok: boolean; msg: string} | null>(
    null,
  );
  const [testingImg, setTestingImg] = useState(false);
  const [imgTest, setImgTest] = useState<{ok: boolean; msg: string} | null>(
    null,
  );

  const handleTestChat = async () => {
    setTestingChat(true);
    setChatTest(null);
    const r = await probeOpenAiService(apiStore.baseUrl, apiStore.apiKey);
    setChatTest({ok: r.ok, msg: r.message});
    setTestingChat(false);
  };

  const handleTestTts = async () => {
    setTestingTts(true);
    setTtsTest(null);
    const r = await probeOpenAiService(
      cloudTTSStore.baseUrl,
      cloudTTSStore.apiKey,
    );
    setTtsTest({ok: r.ok, msg: r.message});
    setTestingTts(false);
  };

  // 2026-11-22 全语音功能接入：下载上一次云端 TTS 合成结果到公共 Download 目录
  const [downloadingTts, setDownloadingTts] = useState(false);
  const [ttsDlMsg, setTtsDlMsg] = useState<string | null>(null);
  const handleDownloadTts = async () => {
    if (downloadingTts) {
      return;
    }
    setDownloadingTts(true);
    try {
      const dest = await cloudTTSStore.downloadResult();
      setTtsDlMsg(
        dest
          ? `已保存到 Download：${dest.split('/').pop()}`
          : (cloudTTSStore.error ?? '还没有可下载的合成结果'),
      );
    } catch (e: any) {
      setTtsDlMsg(e?.message ?? '下载失败');
    } finally {
      setDownloadingTts(false);
    }
  };

  const handleTestImage = async () => {
    setTestingImg(true);
    setImgTest(null);
    const r = await imageGenStore.probe();
    setImgTest(
      r.ok
        ? {ok: true, msg: `连接成功，服务端有 ${r.models?.length ?? 0} 个模型`}
        : {ok: false, msg: r.message || '连接失败'},
    );
    setTestingImg(false);
  };

  const [searchProviderAnchor, setSearchProviderAnchor] = useState<{
    x: number;
    y: number;
  }>({x: 0, y: 0});
  const [showSearchKeySheet, setShowSearchKeySheet] = useState(false);
  const searchProviderButtonRef = useRef<View>(null);
  const [gpuSupported, setGpuSupported] = useState(false);
  const [draftModelAnchor, setDraftModelAnchor] = useState<{
    x: number;
    y: number;
  }>({x: 0, y: 0});
  const [deviceOptions, setDeviceOptions] = useState<DeviceOption[]>([]);
  const [currentBackend, setCurrentBackend] = useState<
    'metal' | 'opencl' | 'hexagon' | 'cpu' | 'blas'
  >(Platform.OS === 'ios' ? 'metal' : 'cpu');
  const draftModelButtonRef = useRef<View>(null);
  const debouncedUpdateStore = useRef(
    debounce((value: number) => {
      modelStore.setNContext(value);
    }, 500),
  ).current;

  useEffect(() => {
    setContextSize(modelStore.contextInitParams.n_ctx.toString());

    // Check for GPU support (Metal on iOS 18+, OpenCL on Android with Adreno + CPU features)
    const checkGpuCapabilities = async () => {
      const gpuCapabilities = await checkGpuSupport();
      setGpuSupported(gpuCapabilities.isSupported);
    };

    checkGpuCapabilities().catch(error => {
      console.warn('Failed to check GPU capabilities:', error);
      setGpuSupported(false);
    });

    const loadDeviceOptions = async () => {
      try {
        const options = await getDeviceOptions();
        setDeviceOptions(options);
      } catch (error) {
        console.warn('Failed to load device options:', error);
      }
    };

    loadDeviceOptions();
  }, []);

  // Skipped while the input is focused so the re-sync never fights typing.
  const configuredNCtx = modelStore.contextInitParams.n_ctx;
  useEffect(() => {
    if (isFocused && !inputRef.current?.isFocused()) {
      setContextSize(configuredNCtx.toString());
      setIsValidInput(true);
    }
  }, [isFocused, configuredNCtx]);

  // Convert MobX observable to plain JS for dependency tracking
  const devicesKey = JSON.stringify(toJS(modelStore.contextInitParams.devices));

  useEffect(() => {
    const updateBackend = async () => {
      const backend = await inferBackendType(
        modelStore.contextInitParams.devices,
      );
      setCurrentBackend(backend);
    };

    updateBackend();
  }, [devicesKey]);

  useEffect(() => {
    return () => {
      debouncedUpdateStore.cancel();
      if (subPageTimer.current) {
        clearTimeout(subPageTimer.current);
      }
    };
  }, [debouncedUpdateStore]);

  // Android 返回键：二级详情页先回一级列表，不直接退出设置
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isFocused && subPage !== 'list') {
        goSubPage('list');
        return true;
      }
      return false;
    });
    return () => sub.remove();
    // goSubPage 每次渲染重建，加进依赖会让 BackHandler 订阅每帧重挂；
    // isFocused/subPage 变化时 effect 本就会重订阅并拿到新闭包。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isFocused, subPage]);

  // Android 返回键：弹窗开着时先关最上面那个弹窗，不要直接退回主页。
  // RN 的 Modal / BottomSheet 默认不拦返回键，事件会冒泡到 App 的
  // BackHandler —— 用户实测「弹窗开着按返回，直接回主页了」。
  // 注意注册顺序：本 effect 后注册，所以它先拿到事件，弹窗关完才轮到上面
  // 那个（关二级页）。React 的 effect 清理是反序的，行为符合预期。
  useEffect(() => {
    if (Platform.OS !== 'android') {
      return;
    }
    // 顺序 = 打开先后，后面的盖在上面
    const layers: [boolean, () => void][] = [
      [showKeyColorPicker, () => setShowKeyColorPicker(false)],
      [showLanguagePicker, () => setShowLanguagePicker(false)],
      [showStylePicker, () => setShowStylePicker(false)],
      [showAuthSheet, () => setShowAuthSheet(false)],
      [showSearchKeySheet, () => setShowSearchKeySheet(false)],
      [showHfTokenDialog, () => setShowHfTokenDialog(false)],
    ];
    if (!layers.some(([open]) => open)) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      for (let i = layers.length - 1; i >= 0; i--) {
        if (layers[i][0]) {
          layers[i][1]();
          return true;
        }
      }
      return false;
    });
    return () => sub.remove();
  }, [
    showKeyColorPicker,
    showLanguagePicker,
    showStylePicker,
    showAuthSheet,
    showSearchKeySheet,
    showHfTokenDialog,
  ]);

  // 顶栏统一由页面内的玻璃 SurfaceCard 渲染（主列表 + 子页都是真液态玻璃）；
  // 导航器自带的「实底」顶栏一律隐藏，否则主列表顶部是一条不透明灰条。
  useEffect(() => {
    if (!isDrawerRoute) {
      return;
    }
    navigation.setOptions({headerShown: false});
    return () => navigation.setOptions({headerShown: true});
  }, [isDrawerRoute, navigation]);

  const handleOutsidePress = () => {
    Keyboard.dismiss();
    inputRef.current?.blur();
    setContextSize(modelStore.contextInitParams.n_ctx.toString());
    setIsValidInput(true);
    keyCacheMenu.close();
    valueCacheMenu.close();
    draftKeyCacheMenu.close();
    draftValueCacheMenu.close();
    setShowDraftModelMenu(false);
  };

  const handleContextSizeChange = (text: string) => {
    setContextSize(text);
    const value = parseInt(text, 10);
    if (!isNaN(value) && value >= modelStore.MIN_CONTEXT_SIZE) {
      setIsValidInput(true);
      debouncedUpdateStore(value);
    } else {
      setIsValidInput(false);
    }
  };

  const currentFlashAttnType =
    modelStore.contextInitParams.flash_attn_type ??
    (Platform.OS === 'ios' ? 'auto' : 'off');
  const flashAttnOff =
    !modelStore.contextInitParams.flash_attn_type ||
    modelStore.contextInitParams.flash_attn_type === 'off';

  const cacheTypeKOptions = getAllowedCacheTypeKOptions(
    currentFlashAttnType as 'auto' | 'on' | 'off',
    currentBackend,
  );

  const cacheTypeVOptions = getAllowedCacheTypeVOptions(
    currentFlashAttnType as 'auto' | 'on' | 'off',
    currentBackend,
  );

  const getCacheTypeLabel = (
    value: CacheType | string,
    isValueCache = false,
  ) => {
    const options = isValueCache ? cacheTypeVOptions : cacheTypeKOptions;
    return options.find(option => option.value === value)?.label || value;
  };

  const speculativeEnabled =
    modelStore.contextInitParams.speculativeEnabled ?? false;
  const selectedDraftModelId =
    modelStore.contextInitParams.selectedDraftModelId;

  const activeModelId = modelStore.activeModel?.id;
  const eligibleDraftModels = modelStore.availableModels.filter(
    m =>
      m.isDownloaded &&
      m.modelType !== ModelType.PROJECTION &&
      m.id !== activeModelId,
  );
  const selectedDraftModel = eligibleDraftModels.find(
    m => m.id === selectedDraftModelId,
  );

  const draftMode = modelStore.effectiveDraftMode;
  const showSpeculativeNoEffectNote =
    speculativeEnabled && !!modelStore.activeModel && draftMode === 'off';

  const draftPickIgnoredNote = (() => {
    if (!selectedDraftModel) {
      return undefined;
    }
    const activeDefaultDraft = modelStore.activeModel?.defaultDraftModel;
    if (activeDefaultDraft && activeDefaultDraft !== selectedDraftModel.id) {
      return l10n.settings.speculativeDraftModelIgnoredOverridden;
    }
    if (draftMode === 'paired' || showSpeculativeNoEffectNote) {
      return undefined;
    }
    return modelStore.activeModel
      ? l10n.settings.speculativeDraftModelIgnoredIncompatible
      : l10n.settings.speculativeDraftModelIgnoredNotCapable;
  })();

  // Draft cache compatibility is the draft's own, not the target's flash-attn.
  const draftCacheTypeKOptions = getAllowedCacheTypeKOptions(
    'on',
    currentBackend,
  );
  const draftCacheTypeVOptions = getAllowedCacheTypeVOptions(
    'on',
    currentBackend,
  );
  const getDraftCacheTypeLabel = (
    value: CacheType | string | undefined,
    isValueCache = false,
  ) => {
    const defaults = modelStore.effectiveDraftCacheDefaults;
    const effectiveValue = value ?? (isValueCache ? defaults.v : defaults.k);
    const options = isValueCache
      ? draftCacheTypeVOptions
      : draftCacheTypeKOptions;
    return (
      options.find(option => option.value === effectiveValue)?.label ||
      effectiveValue
    );
  };

  const getCurrentDeviceId = (): string => {
    const devices = modelStore.contextInitParams.devices;
    const nGpuLayers = modelStore.contextInitParams.n_gpu_layers ?? 0;

    // iOS
    if (Platform.OS === 'ios') {
      if (!devices || devices.length === 0) {
        return nGpuLayers === 0 ? 'cpu' : 'auto';
      }
      if (devices[0] === 'Metal') {
        return 'gpu';
      }
      if (devices[0] === 'CPU') {
        return 'cpu';
      }
      return 'auto';
    }

    // Android
    // No auto mode on Android - always explicit device selection
    if (!devices || devices.length === 0 || devices[0] === 'CPU') {
      return 'cpu';
    }

    if (devices[0].startsWith('HTP')) {
      return 'hexagon';
    }

    // GPU device (Adreno, etc.)
    return 'gpu';
  };

  const handleDeviceSelect = (option: DeviceOption) => {
    modelStore.setDevices(option.devices);

    // Only update flash attention if current value is not valid for the selected device
    const currentFlashAttn =
      modelStore.contextInitParams.flash_attn_type ??
      (Platform.OS === 'ios' ? 'auto' : 'off');

    if (!option.valid_flash_attn_types.includes(currentFlashAttn)) {
      // Current setting is invalid for this device, use the default
      modelStore.setFlashAttnType(option.default_flash_attn_type);
    }
    // Otherwise, keep the user's current flash attention preference
  };

  const handleDraftModelPress = () => {
    draftModelButtonRef.current?.measure(
      (x, y, width, height, pageX, pageY) => {
        setDraftModelAnchor({x: pageX, y: pageY + height});
        setShowDraftModelMenu(true);
      },
    );
  };

  const handleSearchProviderPress = () => {
    searchProviderButtonRef.current?.measure(
      (x, y, width, height, pageX, pageY) => {
        setSearchProviderAnchor({x: pageX, y: pageY + height});
        setShowSearchProviderMenu(true);
      },
    );
  };

  const activeSearchProvider = searchProviderStore.providers.find(
    p => p.id === searchProviderStore.activeProviderId,
  );
  const activeSearchProviderId = searchProviderStore.activeProviderId;
  const activeRequiresKey = searchProviderStore.activeProviderRequiresKey;
  const searchHasConsent = searchProviderStore.hasConsentedToSearch;
  const settingsSections: {
    title: string;
    rows: {
      id: string;
      title: string;
      description: string;
      icon: AppIconName;
      color: string;
      route: SettingsSubPage;
      value?: string;
    }[];
  }[] = [
    {
      title: '外观',
      rows: [
        {
          id: 'language',
          title: '界面语言',
          description: '不跟随系统语言，仅在此切换',
          icon: 'translate',
          color: '#8B5CF6',
          route: 'appearance',
          value: languageDisplayNames[uiStore.language],
        },
        {
          id: 'theme',
          title: '主题',
          description: '选择应用主题模式与配色',
          icon: 'palette',
          color: '#1E6FEB',
          route: 'appearance',
          value:
            uiStore.colorScheme === 'system'
              ? '跟随系统'
              : uiStore.colorScheme === 'dark'
                ? '深色'
                : '浅色',
        },
        {
          id: 'style',
          title: '界面风格',
          description: '',
          icon: 'shape',
          color: '#F59E0B',
          route: 'appearance',
          value:
            uiStore.themeStyle === 'standard'
              ? '标准（Material）'
              : uiStore.themeStyle === 'liquid-glass'
                ? '液态玻璃'
                : 'MIUIX（HyperOS 风格）',
        },
        {
          id: 'home-background',
          title: '页面背景',
          description: '预览、切换页面背景',
          icon: 'image',
          color: '#EC4899',
          route: 'home-bg',
        },
      ],
    },
    {
      // 从「外观」里单独分出来的一组
      title: '语音',
      rows: [
        {
          id: 'tts',
          title: '文本转语音',
          description: '朗读助手回复',
          icon: 'tts',
          color: '#8B5CF6',
          route: 'speech',
        },
      ],
    },
    {
      title: '模型',
      rows: [
        {
          id: 'model',
          title: '模型初始化设置',
          description: '设备选择、上下文长度与高级参数',
          icon: 'models',
          color: '#1E6FEB',
          route: 'model',
        },
        {
          id: 'memory',
          title: '内存',
          description: '各功能的模型驻留与闲置释放',
          icon: 'memory',
          color: '#10B981',
          route: 'memory',
        },
        {
          id: 'loading',
          title: '模型加载',
          description: '自动卸载与加载后的页面跳转',
          icon: 'download',
          color: '#F59E0B',
          route: 'loading',
        },
      ],
    },
    {
      title: '服务与账户',
      rows: [
        {
          id: 'api',
          title: 'AI 服务',
          description: '云端对话、语音、图像、搜索与令牌',
          icon: 'cloud',
          color: '#3B82F6',
          route: 'api',
        },
        {
          id: 'account',
          title: '账户与安全',
          description: 'Hugging Face 访问令牌',
          icon: 'key',
          color: '#64748B',
          route: 'account',
        },
      ],
    },
    {
      title: '数据与布局',
      rows: [
        {
          id: 'data',
          title: '数据管理',
          description: '导出主对话聊天记录（Markdown / JSON / 文本）',
          icon: 'database',
          color: '#EC4899',
          route: 'data',
        },
        {
          id: 'layout',
          title: '首页快捷卡片',
          description: '主页「快捷入口」两张卡片的显示开关',
          icon: 'box',
          color: '#14B8A6',
          route: 'layout',
          value: uiStore.showDownloadEntry ? '开启' : '关闭',
        },
      ],
    },
  ];

  // 下载当前背景图：dev 下资源走 http（Metro 服务），release 下是本地文件。
  // 优先复制/下载到系统下载目录；失败时退回系统分享（可存到相册）。
  // 「当前效果」预览按图片自身比例展示（整图完整、不裁成大头）。
  // 「当前效果」预览要和首页**同一张」：随机开启时用启动种子算同一张，否则用选中的那张。
  const currentBgIndex = uiStore.randomHomeBg
    ? Math.floor(uiStore.sessionBgSeed * PAGE_BACKGROUNDS.length)
    : uiStore.homeBgIndex;
  const currentPageBg = getPageBackground(currentBgIndex);
  // 预览框严格跟随图片自身比例：aspectRatio = 宽/高，
  // 这样 contain 时整图恰好满框、零灰边；竖图自然更高（预览更大）。
  // 先用 resolve 的元数据（dev/release 均可），图片 onLoad 后再用真实尺寸校正。
  const currentPageBgResolved = Image.resolveAssetSource(currentPageBg.source);
  const currentPageBgAspect =
    bgLoadedAspect ??
    (currentPageBgResolved?.width && currentPageBgResolved?.height
      ? currentPageBgResolved.width / currentPageBgResolved.height
      : 9 / 16);

  const downloadCurrentBg = async () => {
    // 「当前图片」= 首页正在显示的那张（开了随机也用同一张），而不是上次手选下标
    const opt = currentPageBg;
    const src = Image.resolveAssetSource(opt.source);
    const fname = `page_bg_${Date.now()}.jpg`;
    // 先落到 App 私有缓存（任何权限都不用），再交给原生 MediaStore 写相册
    const cachePath = `${RNFS.CachesDirectoryPath}/${fname}`;
    try {
      if (src.uri.startsWith('http')) {
        const res = await RNFS.downloadFile({
          fromUrl: src.uri,
          toFile: cachePath,
        }).promise;
        if (res.statusCode && res.statusCode >= 400) {
          throw new Error(`HTTP ${res.statusCode}`);
        }
      } else if (
        Platform.OS === 'android' &&
        /^[A-Za-z0-9_]+$/.test(src.uri) &&
        NativeContentUri?.copyContentUriToFile
      ) {
        /**
         * 🔴 2026-12-02 真机实测修复：内置背景图是 require() 打包资源，
         * `resolveAssetSource().uri` 拿到的是 **Android 资源名**
         * （如 `src_assets_homebg_portrait_portrait024`），不是文件路径。
         * 直接 `RNFS.copyFile()` 会 ENOENT（logcat 已证实），随后落到 catch
         * 的 `Share.open(坏 uri)`，于是「下载当前图片」永远只弹分享面板、
         * 从来没存进相册。
         *
         * 这里用 Android 的 android.resource:// URI 让原生 ContentResolver
         * 打开同一个 drawable 并复制成真实文件，再走原有 MediaStore 存相册。
         * 证据：从装机 APK 用 aapt dump resources 查到
         *   com.pocketpalai:drawable/src_assets_homebg_portrait_portrait024
         * 存在，且 APK 里图片是 Stored（未压缩），openRawResourceFd 可直接读。
         *
         * 仍保留最外层 catch → Share 兜底：老包/特殊 ROM 复制失败时行为
         * 与改动前一致，不会更糟。
         */
        await NativeContentUri.copyContentUriToFile(
          `android.resource://com.pocketpalai/drawable/${src.uri}`,
          cachePath,
        );
      } else {
        await RNFS.copyFile(src.uri.replace(/^file:\/\//, ''), cachePath);
      }

      // 原生 MediaStore 直存相册：免存储权限，写完立即出现在相册
      if (NativeContentUri) {
        await NativeContentUri.saveImageToGallery(cachePath);
        Alert.alert('已保存到相册', '相册 / Pictures/OnDeviceKit', [
          {
            text: '分享',
            onPress: () =>
              Share.open({
                url: `file://${cachePath}`,
                type: 'image/jpeg',
                failOnCancel: false,
              }),
          },
          {text: '好'},
        ]);
        return;
      }

      // 老 APK（无原生模块）：退回 Pictures 目录 + 媒体扫描
      const albumDir = `${
        RNFS.PicturesDirectoryPath ?? RNFS.DownloadDirectoryPath
      }/OnDeviceKit`;
      const dest = `${albumDir}/${fname}`;
      await RNFS.mkdir(albumDir).catch(() => {});
      await RNFS.copyFile(cachePath, dest);
      await RNFS.scanFile(dest).catch(() => {});
      Alert.alert('已保存到相册', `Pictures/OnDeviceKit/${fname}`, [
        {
          text: '分享',
          onPress: () =>
            Share.open({
              url: `file://${dest}`,
              type: 'image/jpeg',
              failOnCancel: false,
            }),
        },
        {text: '好'},
      ]);
    } catch (e) {
      // 兜底：写相册失败时直接走系统分享（仍可保存到相册）
      try {
        await Share.open({
          url: src.uri,
          type: 'image/jpeg',
          failOnCancel: false,
        });
      } catch {
        Alert.alert('保存失败', String(e));
      }
    }
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['bottom']}>
      {/*
        ⚠️ 必须用 Reanimated 的 Animated.View，不能用 react-native 的。
        PageFade 返回的是 useAnimatedStyle 的 handle；一旦把它塞进 RN 原生
        host 的 style，RN dev 的 deepFreezeAndThrowOnMutationInDev 会把整个
        handle 深冻结（连 styleUpdaterContainer 一起），Reanimated 随后执行
        `styleUpdaterContainer.current = fun` 就抛
        「set the key `current` ... frozen」→ 打开设置页红屏。
        与 SceneEnterShell / DiskChatView 保持同一写法。
      */}
      {/*
        转场壳：有外层 SceneEnterShell 时（usingOuter），这一层只做布局
        （contentTransition flex:1），动画样式与硬件纹理都由外层承载，
        避免双层 opacity / translateY / 双层离屏纹理。
        非 Drawer 路径（无外层）保持原样：自管 animatedStyle + hardwareTex。
      */}
      <Reanimated.View
        renderToHardwareTextureAndroid={
          usingOuter ? false : pageFade.hardwareTex
        }
        style={
          usingOuter
            ? styles.contentTransition
            : [styles.contentTransition, pageFade.animatedStyle]
        }>
        {/* 顶栏：主列表与子页统一用玻璃 SurfaceCard（液态玻璃模式下是真玻璃）。
          主列表无返回键、标题左对齐；子页带返回键。
          Reanimated.View 包一层做「转场钉顶」（topBarPin 反向抵消整壳
          的浮起位移，转场中顶部不露壁纸缝）。 */}
        <Reanimated.View style={topBarPin}>
          <SurfaceCard
            scaleOnAnyTouch
            style={[
              styles.subHeader,
              // 与主屏幕顶部栏同一套尺寸：
              // 高度 = 状态栏高度(仅 Drawer 路由) + 基准高度 + 向下加长
              {
                height:
                  HEADER_HEIGHT +
                  (isDrawerRoute ? insets.top : 0) +
                  HEADER_EXTRA,
                paddingTop: isDrawerRoute ? insets.top : 0,
                paddingBottom: HEADER_EXTRA,
              },
            ]}>
            {subPage !== 'list' && (
              <BackButton
                onPress={() => goSubPage('list')}
                iconSize={HEADER_ICON_SIZE}
              />
            )}
            <Text style={styles.subHeaderTitle}>
              {subPage === 'list'
                ? l10n.screenTitles.settings
                : detailTitles[subPage]}
            </Text>
            <View style={styles.subHeaderSpacer} />
          </SurfaceCard>
        </Reanimated.View>
        <TouchableWithoutFeedback
          onPress={handleOutsidePress}
          accessible={false}>
          <KeyboardAwareScrollView
            ref={scrollRef}
            contentContainerStyle={styles.container}
            keyboardShouldPersistTaps="handled">
            {subPage === 'list' && (
              <>
                <Entrance index={0} screenKey="settings">
                  <SurfaceCard
                    scaleOnAnyTouch
                    style={styles.accountCard}
                    onPress={() => navigation.navigate('AccountProfile')}>
                    <TouchableOpacity
                      style={styles.accountAvatar}
                      onPress={() => navigation.navigate('AccountProfile')}
                      activeOpacity={0.8}
                      accessibilityRole="imagebutton"
                      accessibilityLabel="查看个人资料">
                      {userStore.avatarUri ? (
                        <Image
                          source={{uri: userStore.avatarUri}}
                          style={styles.accountAvatarImg}
                        />
                      ) : (
                        <AppIcon name="spark" size={24} color="#7A5B00" />
                      )}
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.accountTextWrap}
                      onPress={() => navigation.navigate('AccountProfile')}
                      activeOpacity={0.7}
                      accessibilityRole="button">
                      <Text style={styles.accountName}>
                        {userStore.displayName}
                      </Text>
                      <Text style={styles.accountMeta}>
                        本地离线 · 云端可选
                      </Text>
                    </TouchableOpacity>
                    <Icon
                      source="chevron-right"
                      size={22}
                      color={theme.colors.onSurfaceVariant}
                    />
                  </SurfaceCard>
                </Entrance>

                {settingsSections.map((section, sIdx) => (
                  <Entrance
                    key={section.title}
                    index={sIdx + 1}
                    screenKey="settings">
                    <View>
                      {renderGroupTitle(section.title)}
                      <SurfaceCard scaleOnAnyTouch style={styles.settingsGroup}>
                        {section.rows.map((row, index) => (
                          <React.Fragment key={row.id}>
                            <TouchableOpacity
                              ref={
                                row.id === 'language'
                                  ? langRowRef
                                  : row.id === 'style'
                                    ? styleRowRef
                                    : undefined
                              }
                              style={styles.entryRow}
                              testID={`settings-entry-${row.id}`}
                              onPress={() => {
                                // 这两个都不跳二级页，直接在原地弹出选择器
                                if (row.id === 'style') {
                                  openStylePicker();
                                  return;
                                }
                                if (row.id === 'language') {
                                  openLanguagePicker();
                                  return;
                                }
                                goSubPage(row.route);
                              }}
                              accessibilityRole="button">
                              <View style={styles.entryIconPlain}>
                                <AppIcon
                                  name={row.icon}
                                  size={25}
                                  color={theme.colors.onSurface}
                                  strokeWidth={1.6}
                                />
                              </View>
                              <View style={styles.entryTextWrap}>
                                <Text style={styles.entryTitle}>
                                  {row.title}
                                </Text>
                                {row.description ? (
                                  <Text
                                    style={styles.entryDesc}
                                    numberOfLines={2}>
                                    {row.description}
                                  </Text>
                                ) : null}
                              </View>
                              {row.value ? (
                                <Text style={styles.entryValue}>
                                  {row.value}
                                </Text>
                              ) : null}
                              <Icon
                                source={
                                  row.id === 'style' || row.id === 'language'
                                    ? 'chevron-down'
                                    : 'chevron-right'
                                }
                                size={22}
                                color={theme.colors.onSurfaceVariant}
                              />
                            </TouchableOpacity>
                            {!isRounded && index < section.rows.length - 1 ? (
                              <View style={styles.groupDivider} />
                            ) : null}
                          </React.Fragment>
                        ))}
                      </SurfaceCard>
                    </View>
                  </Entrance>
                ))}

                {/*
                  协议与清单（2026-11-10 新增）：从「关于应用」搬过来的那两张卡，
                  外观（title + hint + 右箭头）与 AboutScreen 完全一致，点击行为
                  也一样 —— 分别进「服务条款」和「个人信息清单」两个二级页。
                  放在一级列表最末尾：属于低频但需要随手能翻到的合规信息。
                */}
                <Entrance
                  index={settingsSections.length + 1}
                  screenKey="settings">
                  <View>
                    {renderGroupTitle(l10n.about.legalSectionLabel)}

                    <SurfaceCard
                      scaleOnAnyTouch
                      style={[styles.card, styles.legalCard]}>
                      <TouchableOpacity
                        activeOpacity={0.6}
                        style={styles.legalCardRow}
                        accessibilityRole="button"
                        onPress={() => navigation.navigate(ROUTES.TERMS)}>
                        <View style={styles.legalCardText}>
                          <Text style={styles.legalCardTitle}>
                            {l10n.about.termsOfService}
                          </Text>
                          <Text style={styles.legalCardHint}>
                            {l10n.about.termsCardHint}
                          </Text>
                        </View>
                        <Icon
                          source="chevron-right"
                          size={22}
                          color={theme.colors.onSurfaceVariant}
                        />
                      </TouchableOpacity>
                    </SurfaceCard>

                    <SurfaceCard
                      scaleOnAnyTouch
                      style={[styles.card, styles.legalCard]}>
                      <TouchableOpacity
                        activeOpacity={0.6}
                        style={styles.legalCardRow}
                        accessibilityRole="button"
                        onPress={() =>
                          navigation.navigate(ROUTES.PERSONAL_INFO)
                        }>
                        <View style={styles.legalCardText}>
                          <Text style={styles.legalCardTitle}>
                            {l10n.about.personalInfoTitle}
                          </Text>
                          <Text style={styles.legalCardHint}>
                            {l10n.about.personalInfoHint}
                          </Text>
                        </View>
                        <Icon
                          source="chevron-right"
                          size={22}
                          color={theme.colors.onSurfaceVariant}
                        />
                      </TouchableOpacity>
                    </SurfaceCard>
                  </View>
                </Entrance>

                {/* 关于（2026-11-10 新增）：一级列表只放两个入口，内容各自进二级页 */}
                <Entrance
                  index={settingsSections.length + 2}
                  screenKey="settings">
                  <View>
                    {renderGroupTitle('关于')}
                    <SurfaceCard scaleOnAnyTouch style={styles.settingsGroup}>
                      <TouchableOpacity
                        style={styles.entryRow}
                        accessibilityRole="button"
                        testID="settings-entry-about-app"
                        onPress={() => goSubPage('about-app')}>
                        <View style={styles.entryIconPlain}>
                          <AppIcon
                            name="info"
                            size={25}
                            color={theme.colors.onSurface}
                            strokeWidth={1.6}
                          />
                        </View>
                        <View style={styles.entryTextWrap}>
                          <Text style={styles.entryTitle}>版本与开源</Text>
                          <Text style={styles.entryDesc} numberOfLines={2}>
                            当前版本 · 检测更新 · 仓库地址
                          </Text>
                        </View>
                        <Icon
                          source="chevron-right"
                          size={22}
                          color={theme.colors.onSurfaceVariant}
                        />
                      </TouchableOpacity>

                      <View style={styles.groupDivider} />

                      <TouchableOpacity
                        style={styles.entryRow}
                        accessibilityRole="button"
                        testID="settings-entry-about-us"
                        onPress={() => goSubPage('about-us')}>
                        <View style={styles.entryIconPlain}>
                          <AppIcon
                            name="spark"
                            size={25}
                            color={theme.colors.onSurface}
                            strokeWidth={1.6}
                          />
                        </View>
                        <View style={styles.entryTextWrap}>
                          <Text style={styles.entryTitle}>关于我们</Text>
                          <Text style={styles.entryDesc} numberOfLines={2}>
                            开发者与致谢
                          </Text>
                        </View>
                        <Icon
                          source="chevron-right"
                          size={22}
                          color={theme.colors.onSurfaceVariant}
                        />
                      </TouchableOpacity>
                    </SurfaceCard>
                  </View>
                </Entrance>
              </>
            )}

            {/* 关于 → 二级页：版本与开源 */}
            {subPage === 'about-app' && (
              <>
                {renderAboutSectionLabel('版本与开源')}
                <SurfaceCard
                  scaleOnAnyTouch
                  style={[styles.settingsGroup, styles.aboutGroupGap]}>
                  <View style={styles.aboutCardInner}>
                    <View style={styles.aboutVersionRow}>
                      <View style={styles.aboutVersionText}>
                        <Text style={styles.entryTitle}>当前版本</Text>
                        <Text style={styles.entryDesc}>
                          v{appVersion}（{appBuild}）
                        </Text>
                      </View>
                      <Button
                        mode="text"
                        textColor={theme.colors.primary}
                        loading={checkingUpdate}
                        disabled={checkingUpdate}
                        onPress={handleCheckUpdate}
                        style={glassButton(theme, 'outlined')}>
                        检测更新
                      </Button>
                    </View>

                    <View style={styles.groupDivider} />

                    <TouchableOpacity
                      style={[styles.entryRow, styles.aboutEntryRow]}
                      accessibilityRole="button"
                      accessibilityLabel="打开 OnDevice Kit 开源仓库"
                      onPress={() => openLink(APP_REPO_URL)}>
                      <View style={styles.entryIconPlain}>
                        <AppIcon
                          name="github"
                          size={24}
                          color={theme.colors.onSurface}
                          strokeWidth={1.6}
                        />
                      </View>
                      <View style={styles.entryTextWrap}>
                        <Text style={styles.entryTitle}>
                          OnDevice Kit 开源仓库
                        </Text>
                        <Text style={styles.entryDesc} numberOfLines={1}>
                          {APP_REPO_URL}
                        </Text>
                      </View>
                      <Icon
                        source="chevron-right"
                        size={22}
                        color={theme.colors.onSurfaceVariant}
                      />
                    </TouchableOpacity>

                    <View style={styles.groupDivider} />

                    <TouchableOpacity
                      style={[styles.entryRow, styles.aboutEntryRow]}
                      accessibilityRole="button"
                      accessibilityLabel="打开上游项目 PocketPal AI 仓库"
                      onPress={() =>
                        openLink('https://github.com/a-ghorbani/pocketpal-ai')
                      }>
                      <View style={styles.entryIconPlain}>
                        <AppIcon
                          name="openNew"
                          size={24}
                          color={theme.colors.onSurface}
                          strokeWidth={1.6}
                        />
                      </View>
                      <View style={styles.entryTextWrap}>
                        <Text style={styles.entryTitle}>
                          上游项目 PocketPal AI
                        </Text>
                        <Text style={styles.entryDesc} numberOfLines={1}>
                          github.com/a-ghorbani/pocketpal-ai
                        </Text>
                      </View>
                      <Icon
                        source="chevron-right"
                        size={22}
                        color={theme.colors.onSurfaceVariant}
                      />
                    </TouchableOpacity>

                    <View style={styles.groupDivider} />
                    <DesignCredit style={styles.aboutCreditNote} />
                  </View>
                </SurfaceCard>

                {/* 历史版本：每个用过的版本一张独立小卡，小字=下载更新日期。
                    空列表（极端异常时 versionHistory 记录失败）就整块不渲染。 */}
                {versionHistory.length > 0 && (
                  <>
                    {renderAboutSectionLabel('历史版本')}
                    {versionHistory.map(item => (
                      <SurfaceCard
                        key={`${item.version}-${item.timestamp}`}
                        scaleOnAnyTouch
                        style={[styles.settingsGroup, styles.aboutGroupGap]}>
                        <View style={styles.aboutCardInner}>
                          <View
                            style={[styles.entryRow, styles.aboutEntryRow]}>
                            <View style={styles.entryTextWrap}>
                              <Text style={styles.entryTitle}>
                                v{item.version}
                                {item.version === appVersion ? ' · 当前' : ''}
                              </Text>
                              <Text style={styles.entryDesc}>
                                {formatVersionDate(item.timestamp)}
                                下载更新
                              </Text>
                            </View>
                          </View>
                        </View>
                      </SurfaceCard>
                    ))}
                  </>
                )}
              </>
            )}

            {/* 关于 → 二级页：关于我们（开发者资料 + 致谢） */}
            {subPage === 'about-us' && (
              <>
                {renderAboutSectionLabel('开发者')}
                <SurfaceCard
                  scaleOnAnyTouch
                  style={[styles.settingsGroup, styles.aboutGroupGap]}>
                  <View
                    style={[
                      styles.aboutCardInner,
                      styles.aboutDeveloperCardInner,
                    ]}>
                    {/* 结构同「我的」页 identityRow，但整体收紧一档：
                        64dp 圆形头像 + 加粗名字 + 两行灰色简介。 */}
                    <View style={styles.aboutDeveloperRow}>
                      <View style={styles.aboutDeveloperAvatar}>
                        <Image
                          source={require('../../assets/images/developer-luminfade.jpg')}
                          style={styles.aboutDeveloperAvatarImg}
                          resizeMode="cover"
                          accessibilityLabel="LuminFade 的头像"
                        />
                      </View>
                      <View style={styles.aboutDeveloperText}>
                        <Text style={styles.aboutDeveloperName}>LuminFade</Text>
                        <Text
                          style={styles.aboutDeveloperBio}
                          numberOfLines={2}>
                          {DEVELOPER_BIO}
                        </Text>
                      </View>
                    </View>
                  </View>
                </SurfaceCard>

                {renderAboutSectionLabel('致谢')}
                <SurfaceCard
                  scaleOnAnyTouch
                  style={[styles.settingsGroup, styles.aboutGroupGap]}>
                  <View style={styles.aboutCardInner}>
                    <Text style={styles.aboutThanksLead}>{THANKS_LEAD}</Text>
                    {THANKS_PARAGRAPHS.map((paragraph, index) => (
                      <Text key={index} style={styles.aboutThanksBody}>
                        {paragraph}
                      </Text>
                    ))}
                    <DesignCredit style={styles.aboutThanksBody} />
                  </View>
                </SurfaceCard>
              </>
            )}
            {/* 分组：外观 */}
            {subPage === 'home-bg' && (
              <>
                {/* 外观 */}
                {renderGroupTitle('外观')}

                <SurfaceCard scaleOnAnyTouch style={styles.settingsGroup}>
                  <View style={styles.entryRow}>
                    <View style={styles.entryIconPlain}>
                      <AppIcon
                        name="spark"
                        size={24}
                        color={theme.colors.onSurface}
                        strokeWidth={1.6}
                      />
                    </View>
                    <View style={styles.entryTextWrap}>
                      <Text style={styles.entryTitle}>随机背景</Text>
                      <Text style={styles.entryDesc} numberOfLines={2}>
                        每次进入首页随机显示一张背景图
                      </Text>
                    </View>
                    <Switch
                      value={uiStore.randomHomeBg}
                      onValueChange={v => uiStore.setRandomHomeBg(v)}
                    />
                  </View>

                  <View style={styles.groupDivider} />

                  <TouchableOpacity
                    style={styles.entryRow}
                    accessibilityRole="button"
                    onPress={() => {
                      uiStore.setRandomHomeBg(false);
                      uiStore.setHomeBgIndex(0);
                    }}>
                    <View style={styles.entryIconPlain}>
                      <AppIcon
                        name="back"
                        size={24}
                        color={theme.colors.onSurface}
                        strokeWidth={1.6}
                      />
                    </View>
                    <View style={styles.entryTextWrap}>
                      <Text style={styles.entryTitle}>恢复默认背景</Text>
                      <Text style={styles.entryDesc} numberOfLines={2}>
                        清除选择，回到默认背景图
                      </Text>
                    </View>
                    <Icon
                      source="chevron-right"
                      size={22}
                      color={theme.colors.onSurfaceVariant}
                    />
                  </TouchableOpacity>

                  <View style={styles.groupDivider} />

                  <TouchableOpacity
                    style={styles.entryRow}
                    accessibilityRole="button"
                    onPress={downloadCurrentBg}>
                    <View style={styles.entryIconPlain}>
                      <AppIcon
                        name="download"
                        size={24}
                        color={theme.colors.onSurface}
                        strokeWidth={1.6}
                      />
                    </View>
                    <View style={styles.entryTextWrap}>
                      <Text style={styles.entryTitle}>下载当前图片</Text>
                      <Text style={styles.entryDesc} numberOfLines={2}>
                        保存当前背景图到相册（Pictures/OnDeviceKit）
                      </Text>
                    </View>
                    <Icon
                      source="chevron-right"
                      size={22}
                      color={theme.colors.onSurfaceVariant}
                    />
                  </TouchableOpacity>
                </SurfaceCard>

                {/* 可选背景 */}
                {renderGroupTitle('可选背景')}

                <FlatList
                  horizontal
                  data={PAGE_BACKGROUNDS}
                  keyExtractor={opt => opt.key}
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.bgThumbRow}
                  initialNumToRender={8}
                  windowSize={5}
                  removeClippedSubviews
                  renderItem={({item: opt, index: i}) => {
                    const active =
                      !uiStore.randomHomeBg && uiStore.homeBgIndex === i;
                    return (
                      <SurfaceCard
                        scaleOnAnyTouch
                        activeOpacity={0.85}
                        onPress={() => {
                          uiStore.setRandomHomeBg(false);
                          uiStore.setHomeBgIndex(i);
                        }}
                        accessibilityRole="button"
                        accessibilityState={{selected: active}}
                        style={[
                          styles.bgThumbCard,
                          active
                            ? {
                                borderColor: theme.colors.secondary,
                                borderWidth: 2,
                              }
                            : null,
                        ]}>
                        <Image
                          source={opt.source}
                          style={styles.bgThumb}
                          resizeMode="cover"
                        />
                        {active ? (
                          <View
                            style={[
                              styles.bgThumbCheck,
                              {backgroundColor: theme.colors.secondary},
                            ]}>
                            <AppIcon
                              name="check"
                              size={12}
                              color="#FFFFFF"
                              strokeWidth={2.6}
                            />
                          </View>
                        ) : null}
                      </SurfaceCard>
                    );
                  }}
                />

                {/* 当前效果 */}
                {renderGroupTitle('当前效果')}

                <View
                  style={[
                    styles.bgEffectWrap,
                    {aspectRatio: currentPageBgAspect},
                  ]}>
                  <Image
                    source={currentPageBg.source}
                    style={styles.bgEffectImg}
                    resizeMode="contain"
                    onLoad={e => {
                      const {width, height} = e.nativeEvent.source;
                      if (width && height) setBgLoadedAspect(width / height);
                    }}
                  />
                </View>
              </>
            )}

            {subPage === 'appearance' && (
              <>
                <PillLabel radius={16} style={styles.glassPageTitle}>
                  <Text style={styles.glassPageTitleText}>主题</Text>
                </PillLabel>

                <SurfaceCard
                  noPressScale
                  style={[
                    styles.themePreview,
                    {
                      backgroundColor: theme.dark ? '#0F172A' : '#F7F8FC',
                      borderColor: theme.colors.outlineVariant,
                      borderWidth: isLiquidGlass ? 0 : 1,
                    },
                  ]}>
                  <View style={styles.themePreviewHeader}>
                    <View style={styles.themePreviewBrand}>
                      <Image
                        source={require('../../assets/ondevice-kit-logo.png')}
                        style={styles.themePreviewBrandMark}
                        resizeMode="contain"
                      />
                      <Text
                        style={[
                          styles.themePreviewBrandText,
                          {color: theme.colors.onSurface},
                        ]}>
                        OnDevice Kit
                      </Text>
                    </View>
                    <Icon
                      source="cog-outline"
                      size={17}
                      color={theme.colors.onSurfaceVariant}
                    />
                  </View>
                  <View style={styles.themePreviewMain}>
                    <View
                      style={[
                        styles.themePreviewCard,
                        {backgroundColor: theme.colors.surface},
                      ]}>
                      <View style={styles.themePreviewCardTop}>
                        <View
                          style={[
                            styles.themePreviewAvatar,
                            {backgroundColor: theme.colors.secondaryContainer},
                          ]}
                        />
                        <View style={styles.themePreviewLines}>
                          <View
                            style={[
                              styles.themePreviewLine,
                              {backgroundColor: theme.colors.onSurface},
                            ]}
                          />
                          <View
                            style={[
                              styles.themePreviewLineShort,
                              {backgroundColor: theme.colors.onSurfaceVariant},
                            ]}
                          />
                        </View>
                      </View>
                      <View
                        style={[
                          styles.themePreviewWideLine,
                          {backgroundColor: theme.colors.surfaceVariant},
                        ]}
                      />
                      <View
                        style={[
                          styles.themePreviewButton,
                          {backgroundColor: theme.colors.primary},
                        ]}
                      />
                    </View>
                    <View
                      style={[
                        styles.themePreviewSideCard,
                        {backgroundColor: theme.colors.surface},
                      ]}>
                      <View
                        style={[
                          styles.themePreviewSideLine,
                          {backgroundColor: theme.colors.secondary},
                        ]}
                      />
                      <View
                        style={[
                          styles.themePreviewSideLine,
                          {backgroundColor: theme.colors.surfaceVariant},
                        ]}
                      />
                      <View
                        style={[
                          styles.themePreviewSideLine,
                          {backgroundColor: theme.colors.surfaceVariant},
                        ]}
                      />
                    </View>
                  </View>
                </SurfaceCard>

                {/* 主题模式：独立卡片（去掉灰底，只保留方格 + 选中效果） */}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={[styles.card, styles.cardTransparent]}>
                  <Card.Content style={styles.themeModeCardContent}>
                    <View style={styles.segOuterBox}>
                      {(
                        [
                          {value: 'system', label: '跟随系统'},
                          {value: 'light', label: '浅色'},
                          {value: 'dark', label: '深色'},
                        ] as const
                      ).map(opt => {
                        const active = uiStore.colorScheme === opt.value;
                        return (
                          <TouchableOpacity
                            key={opt.value}
                            style={[
                              styles.segBtn,
                              active && styles.segBtnActive,
                            ]}
                            onPress={() => uiStore.setColorScheme(opt.value)}
                            activeOpacity={0.6}>
                            <Text
                              style={[
                                styles.segBtnText,
                                active && styles.segBtnTextActive,
                              ]}>
                              {opt.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </Card.Content>
                </SurfaceCard>

                {/* 关键色 / 光效（行距收紧，卡片更扁） */}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContentCompact}>
                    <View style={styles.settingItemContainer}>
                      {/* 关键色：点击弹出取色面板 */}
                      <TouchableOpacity
                        ref={keyColorRowRef}
                        style={[
                          styles.switchContainer,
                          styles.switchContainerCompact,
                        ]}
                        onPress={openKeyColorPicker}
                        accessibilityRole="button">
                        <View style={styles.labelWithIconContainer}>
                          <View style={styles.settingIcon}>
                            <Icon
                              source="palette-outline"
                              size={17}
                              color={theme.colors.onSurface}
                            />
                          </View>
                          <Text variant="titleMedium" style={styles.textLabel}>
                            关键色
                          </Text>
                        </View>
                        <View style={styles.keyColorValueWrap}>
                          <View
                            style={[
                              styles.keyColorDot,
                              {
                                backgroundColor:
                                  uiStore.keyColor ?? theme.colors.secondary,
                              },
                            ]}
                          />
                          <Text
                            variant="labelLarge"
                            style={styles.styleValueText}>
                            {uiStore.keyColor
                              ? (KEY_COLORS.find(
                                  c => c.value === uiStore.keyColor,
                                )?.label ?? '自定义')
                              : '默认'}
                          </Text>
                          <Icon
                            source="chevron-down"
                            size={17}
                            color={theme.colors.onSurfaceVariant}
                          />
                        </View>
                      </TouchableOpacity>

                      {/* 光效 */}
                      <View
                        style={[
                          styles.switchContainer,
                          styles.switchContainerCompact,
                        ]}>
                        <View style={styles.textContainer}>
                          <View style={styles.labelWithIconContainer}>
                            <View style={styles.settingIcon}>
                              <Icon
                                source="creation"
                                size={17}
                                color={theme.colors.onSurface}
                              />
                            </View>
                            <Text
                              variant="titleMedium"
                              style={styles.textLabel}>
                              光效
                            </Text>
                          </View>
                          <Text
                            variant="labelSmall"
                            style={styles.textDescription}>
                            点击光效会应用在整个软件上；顶栏和底栏都会叠加
                            缓慢流动的高光带
                          </Text>
                        </View>
                        <Switch
                          testID="sheen-effect-switch"
                          value={uiStore.sheenEffect}
                          onValueChange={v => uiStore.setSheenEffect(v)}
                        />
                      </View>

                      {/* 磨砂（毛玻璃）背景 */}
                      <View
                        style={[
                          styles.switchContainer,
                          styles.switchContainerCompact,
                        ]}>
                        <View style={styles.textContainer}>
                          <View style={styles.labelWithIconContainer}>
                            <View style={styles.settingIcon}>
                              <Icon
                                source="image-outline"
                                size={17}
                                color={theme.colors.onSurface}
                              />
                            </View>
                            <Text
                              variant="titleMedium"
                              style={styles.textLabel}>
                              磨砂
                            </Text>
                          </View>
                          <Text
                            variant="labelSmall"
                            style={styles.textDescription}>
                            {uiStore.themeStyle === 'rounded'
                              ? '开启后叠加半透明顶栏与卡片（毛玻璃）；关闭则恢复不透明实底，浅色为纯白、深色为深实色'
                              : '仅在「界面风格 → MIUIX」下生效，切换为 MIUIX 后即可开启'}
                          </Text>
                        </View>
                        <Switch
                          testID="frosted-switch"
                          value={uiStore.frosted}
                          disabled={uiStore.themeStyle !== 'rounded'}
                          onValueChange={v => uiStore.setFrosted(v)}
                        />
                      </View>

                      {/* 磨砂材质：开启磨砂后才出现的一行二选一按键。
                          半透明 = 静态磨砂贴纸（糊壁纸 + 半透明 tint，纯净只留磨砂）；
                          实底 = 不透明磨砂板。两者都零逐帧 GPU、流畅省电。
                          写入 UIStore 并持久化，复用主题模式那组分段的圆角样式。 */}
                      {uiStore.frosted && (
                        <View style={styles.frostedMaterialRow}>
                          <View style={styles.segOuterBox}>
                            <TouchableOpacity
                              testID="frosted-material-translucent"
                              style={[
                                styles.segBtn,
                                frostedMaterial === 'translucent' &&
                                  styles.segBtnActive,
                              ]}
                              onPress={() => setFrostedMaterial('translucent')}
                              activeOpacity={0.6}>
                              <Text
                                style={[
                                  styles.segBtnText,
                                  frostedMaterial === 'translucent' &&
                                    styles.segBtnTextActive,
                                ]}>
                                半透明
                              </Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              testID="frosted-material-solid"
                              style={[
                                styles.segBtn,
                                frostedMaterial === 'solid' &&
                                  styles.segBtnActive,
                              ]}
                              onPress={() => setFrostedMaterial('solid')}
                              activeOpacity={0.6}>
                              <Text
                                style={[
                                  styles.segBtnText,
                                  frostedMaterial === 'solid' &&
                                    styles.segBtnTextActive,
                                ]}>
                                实底
                              </Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      )}

                      {/* Display Memory Usage (iOS only) */}
                      {Platform.OS === 'ios' && (
                        <>
                          <View style={styles.switchContainer}>
                            <View style={styles.textContainer}>
                              <View style={styles.labelWithIconContainer}>
                                <CpuChipIcon
                                  width={20}
                                  height={20}
                                  style={styles.settingIcon}
                                  stroke={theme.colors.onSurface}
                                />
                                <Text
                                  variant="titleMedium"
                                  style={styles.textLabel}>
                                  {l10n.settings.displayMemoryUsage}
                                </Text>
                              </View>
                              <Text
                                variant="labelSmall"
                                style={styles.textDescription}>
                                {l10n.settings.displayMemoryUsageDescription}
                              </Text>
                            </View>
                            <Switch
                              testID="display-memory-usage-switch"
                              value={uiStore.displayMemUsage}
                              onValueChange={value =>
                                uiStore.setDisplayMemUsage(value)
                              }
                            />
                          </View>
                        </>
                      )}
                    </View>
                  </Card.Content>
                </SurfaceCard>
              </>
            )}

            {/* 分组：语音（从「外观」里分出来的独立二级页） */}
            {subPage === 'speech' && (
              <>
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.speechCardContent}>
                    <View style={styles.speechItemContainer}>
                      {/* Text-to-speech availability toggle */}
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <View style={styles.labelWithIconContainer}>
                            <View style={styles.settingIcon}>
                              <Icon
                                source="volume-high"
                                size={17}
                                color={theme.colors.onSurface}
                              />
                            </View>
                            <Text
                              variant="titleMedium"
                              style={styles.textLabel}>
                              {l10n.settings.ttsAvailability}
                            </Text>
                          </View>
                          <Text
                            variant="labelSmall"
                            style={styles.textDescription}>
                            {l10n.settings.ttsAvailabilityDescription}
                          </Text>
                          {!ttsStore.deviceMeetsMemory && (
                            <Text
                              variant="labelSmall"
                              style={styles.textDescription}>
                              {l10n.settings.ttsAvailabilityLowMemoryWarning}
                            </Text>
                          )}
                        </View>
                        <Switch
                          testID="tts-availability-switch"
                          value={
                            ttsStore.userTTSOverride ??
                            ttsStore.deviceMeetsMemory
                          }
                          onValueChange={value =>
                            ttsStore.setUserTTSOverride(value)
                          }
                        />
                      </View>
                    </View>
                  </Card.Content>
                </SurfaceCard>
              </>
            )}

            {/* 分组：模型 */}
            {subPage === 'model' && (
              <>
                {/* 页面内的「模型」分组标题和卡片标题「模型初始化设置」都去掉了：
              顶部栏本来就有「模型」，同一屏里重复两遍只是白占三行；
              去掉之后整页内容自然往上顶了一截。 */}
                <SectionLabel
                  title="以下设置仅对对话模型生效"
                  style={styles.modelInitScopeLabel}
                />
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={[styles.card, styles.modelInitCard]}>
                  <Card.Content style={styles.modelInitCardContent}>
                    {/* Device Selection */}

                    <View style={styles.modelInitItemContainer}>
                      {/* Show full UI when multiple device options available */}
                      {deviceOptions.length > 1 ? (
                        <>
                          <Text variant="titleMedium" style={styles.textLabel}>
                            {Platform.OS === 'ios'
                              ? l10n.settings.deviceSelectionIOS
                              : l10n.settings.deviceSelection}
                          </Text>
                          <Text
                            variant="labelSmall"
                            style={styles.modelInitDescription}>
                            {Platform.OS === 'ios'
                              ? l10n.settings.deviceSelectionIOSDescription
                              : l10n.settings.deviceSelectionAndroidDescription}
                          </Text>
                          <SegmentedButtons
                            value={getCurrentDeviceId()}
                            onValueChange={deviceId => {
                              const option = deviceOptions.find(
                                opt => opt.id === deviceId,
                              );
                              if (option) {
                                handleDeviceSelect(option);
                              }
                            }}
                            density="medium"
                            buttons={deviceOptions.map(option => ({
                              value: option.id,
                              label: option.label,
                              labelStyle: {
                                fontSize: 10,
                              },
                              testID: `device-option-${option.id}`,
                            }))}
                            style={styles.segmentedButtons}
                          />

                          {/* GPU Layers Slider */}
                          <InputSlider
                            testID="gpu-layers-slider"
                            value={modelStore.contextInitParams.n_gpu_layers}
                            onValueChange={value =>
                              modelStore.setNGPULayers(Math.round(value))
                            }
                            min={0}
                            max={99}
                            step={1}
                          />
                          <Text
                            variant="labelSmall"
                            style={styles.modelInitDescription}>
                            {t(l10n.settings.layersOnGPU, {
                              gpuLayers:
                                modelStore.contextInitParams.n_gpu_layers.toString(),
                            })}
                          </Text>
                        </>
                      ) : (
                        /* Simplified UI when only CPU available */
                        <>
                          <Text variant="titleMedium" style={styles.textLabel}>
                            {l10n.settings.deviceSelection}
                          </Text>
                          <Text
                            variant="labelSmall"
                            style={styles.modelInitDescription}>
                            {l10n.settings.cpuOnlyNoAccelerators}
                          </Text>
                        </>
                      )}

                      {/* OpenCL quantization note for Android */}
                      {Platform.OS === 'android' &&
                        gpuSupported &&
                        (modelStore.contextInitParams.n_gpu_layers ?? 0) >
                          0 && (
                          <View>
                            <Text
                              variant="labelSmall"
                              style={styles.modelInitDescription}>
                              {l10n.settings.openCLQuantizationNote}
                            </Text>
                            <TouchableOpacity
                              onPress={() =>
                                Linking.openURL(OPENCL_DOCS_URL).catch(
                                  () => undefined,
                                )
                              }
                              style={styles.linkContainer}>
                              <Text
                                variant="labelSmall"
                                style={[
                                  styles.modelInitDescription,
                                  {color: theme.colors.primary},
                                ]}>
                                {l10n.settings.openCLDocsLink}
                              </Text>
                              <LinkExternalIcon
                                width={12}
                                height={12}
                                stroke={theme.colors.primary}
                                style={styles.linkIcon}
                              />
                            </TouchableOpacity>
                          </View>
                        )}
                    </View>

                    {/* Context Size */}
                    <View style={styles.modelInitItemContainer}>
                      <Text variant="titleMedium" style={styles.textLabel}>
                        {l10n.settings.contextSize}
                      </Text>
                      <TextInput
                        ref={inputRef}
                        testID="context-size-input"
                        style={[
                          styles.textInput,
                          !isValidInput && styles.invalidInput,
                        ]}
                        keyboardType="numeric"
                        value={contextSize}
                        onChangeText={handleContextSizeChange}
                        placeholder={t(l10n.settings.contextSizePlaceholder, {
                          minContextSize:
                            modelStore.MIN_CONTEXT_SIZE.toString(),
                        })}
                      />
                      {!isValidInput && (
                        <Text style={styles.errorText}>
                          {t(l10n.settings.invalidContextSizeError, {
                            minContextSize:
                              modelStore.MIN_CONTEXT_SIZE.toString(),
                          })}
                        </Text>
                      )}
                      <Text
                        variant="labelSmall"
                        style={styles.modelInitDescription}>
                        {l10n.settings.modelReloadNotice}
                      </Text>
                    </View>

                    {/* Advanced Settings */}
                    <List.Accordion
                      testID="advanced-settings-accordion"
                      title={l10n.settings.advancedSettings}
                      titleStyle={styles.accordionTitle}
                      theme={{
                        ...theme,
                        colors: {...theme.colors, background: 'transparent'},
                      }}
                      style={styles.advancedAccordion}
                      expanded={showAdvancedSettings}
                      onPress={() =>
                        setShowAdvancedSettings(!showAdvancedSettings)
                      }>
                      <View style={styles.advancedSettingsContent}>
                        {/* Batch Size Slider */}
                        <View style={styles.modelInitItemContainer}>
                          <SliderRow
                            label={l10n.settings.batchSize}
                            value={modelStore.contextInitParams.n_batch}
                            min={1}
                            max={4096}
                            step={1}
                            onValue={value =>
                              modelStore.setNBatch(Math.round(value))
                            }
                          />
                          <Text
                            variant="labelSmall"
                            style={styles.modelInitDescription}>
                            {t(l10n.settings.batchSizeDescription, {
                              batchSize:
                                modelStore.contextInitParams.n_batch.toString(),
                              effectiveBatch:
                                modelStore.contextInitParams.n_batch >
                                modelStore.contextInitParams.n_ctx
                                  ? ` (${l10n.settings.effectiveLabel}: ${modelStore.contextInitParams.n_ctx})`
                                  : '',
                            })}
                          </Text>
                        </View>

                        {/* Physical Batch Size Slider */}
                        <View style={styles.modelInitItemContainer}>
                          <SliderRow
                            label={l10n.settings.physicalBatchSize}
                            value={modelStore.contextInitParams.n_ubatch}
                            min={1}
                            max={4096}
                            step={1}
                            onValue={value =>
                              modelStore.setNUBatch(Math.round(value))
                            }
                          />
                          <Text
                            variant="labelSmall"
                            style={styles.modelInitDescription}>
                            {t(l10n.settings.physicalBatchSizeDescription, {
                              physicalBatchSize:
                                modelStore.contextInitParams.n_ubatch.toString(),
                              effectivePhysicalBatch:
                                modelStore.contextInitParams.n_ubatch >
                                Math.min(
                                  modelStore.contextInitParams.n_batch,
                                  modelStore.contextInitParams.n_ctx,
                                )
                                  ? ` (${l10n.settings.effectiveLabel}: ${Math.min(
                                      modelStore.contextInitParams.n_batch,
                                      modelStore.contextInitParams.n_ctx,
                                    )})`
                                  : '',
                            })}
                          </Text>
                        </View>

                        {/* Thread Count Slider */}
                        <View style={styles.modelInitItemContainer}>
                          <SliderRow
                            label={l10n.settings.cpuThreads}
                            value={modelStore.contextInitParams.n_threads}
                            min={1}
                            max={modelStore.max_threads}
                            step={1}
                            onValue={value =>
                              modelStore.setNThreads(Math.round(value))
                            }
                          />
                          <Text
                            variant="labelSmall"
                            style={styles.modelInitDescription}>
                            {t(l10n.settings.cpuThreadsDescription, {
                              threads:
                                modelStore.contextInitParams.n_threads.toString(),
                              maxThreads: modelStore.max_threads.toString(),
                            })}
                          </Text>
                        </View>

                        {/* Image Max Tokens Slider */}
                        <View style={styles.modelInitItemContainer}>
                          <SliderRow
                            testID="image-max-tokens-slider"
                            label={l10n.settings.imageMaxTokens}
                            value={
                              modelStore.contextInitParams.image_max_tokens ??
                              512
                            }
                            min={256}
                            max={4096}
                            step={1}
                            onValue={value =>
                              modelStore.setImageMaxTokens(Math.round(value))
                            }
                          />
                          <Text
                            variant="labelSmall"
                            style={styles.modelInitDescription}>
                            {t(l10n.settings.imageMaxTokensDescription, {
                              tokens: (
                                modelStore.contextInitParams.image_max_tokens ??
                                512
                              ).toString(),
                              effectiveTokens:
                                (modelStore.contextInitParams
                                  .image_max_tokens ?? 512) >
                                modelStore.contextInitParams.n_ctx
                                  ? ` (${l10n.settings.effectiveLabel}: ${modelStore.contextInitParams.n_ctx})`
                                  : '',
                            })}
                          </Text>
                        </View>

                        {/* Flash Attention Type */}
                        <View style={styles.modelInitItemContainer}>
                          <Text variant="titleMedium" style={styles.textLabel}>
                            {l10n.settings.flashAttention}
                          </Text>
                          <Text
                            variant="labelSmall"
                            style={styles.modelInitDescription}>
                            {Platform.OS === 'ios'
                              ? l10n.settings.flashAttentionIOSDescription
                              : l10n.settings.flashAttentionAndroidDescription}
                          </Text>
                          <View style={styles.flashAttnRow}>
                            {(() => {
                              const current =
                                modelStore.contextInitParams.flash_attn_type ??
                                (Platform.OS === 'ios' ? 'auto' : 'off');
                              const currentDeviceId = getCurrentDeviceId();
                              const currentDevice = deviceOptions.find(
                                opt => opt.id === currentDeviceId,
                              );
                              const validTypes =
                                currentDevice?.valid_flash_attn_types || [
                                  'auto',
                                  'on',
                                  'off',
                                ];
                              return [
                                {
                                  value: 'auto' as const,
                                  label: l10n.settings.flashAttentionAuto,
                                },
                                {
                                  value: 'on' as const,
                                  label: l10n.settings.flashAttentionOn,
                                },
                                {
                                  value: 'off' as const,
                                  label: l10n.settings.flashAttentionOff,
                                },
                              ].map(opt => {
                                const active = current === opt.value;
                                const disabled = !validTypes.includes(
                                  opt.value,
                                );
                                return (
                                  <SurfaceCard
                                    key={opt.value}
                                    forceFrosted
                                    blur
                                    blurAmount={18}
                                    blurRounds={3}
                                    // MIUIX 实底：这类一格格小按键归入 thin 档，
                                    // 跟胶囊一起走加深模糊（否则 regular=大卡片28）。
                                    materialLevel="thin"
                                    radius={14}
                                    rimWidth={1.6}
                                    tint={
                                      active
                                        ? theme.colors.secondary
                                        : undefined
                                    }
                                    tintOpacity={active ? 0.26 : undefined}
                                    style={[
                                      styles.flashAttnCard,
                                      disabled && styles.flashAttnCardDisabled,
                                    ]}
                                    contentStyle={styles.flashAttnCardInner}
                                    disabled={disabled}
                                    onPress={() =>
                                      modelStore.setFlashAttnType(opt.value)
                                    }>
                                    <Text
                                      style={[
                                        styles.flashAttnText,
                                        active && styles.flashAttnTextActive,
                                      ]}>
                                      {opt.label}
                                    </Text>
                                  </SurfaceCard>
                                );
                              });
                            })()}
                          </View>
                        </View>

                        <CacheTypeMenuRow
                          menu={keyCacheMenu}
                          styles={styles}
                          testID="key-cache-type-button"
                          label={l10n.settings.keyCacheType}
                          description={
                            flashAttnOff
                              ? l10n.settings.keyCacheTypeDisabledDescription
                              : l10n.settings.keyCacheTypeDescription
                          }
                          value={modelStore.contextInitParams.cache_type_k}
                          valueLabel={getCacheTypeLabel(
                            modelStore.contextInitParams.cache_type_k,
                            false,
                          )}
                          options={cacheTypeKOptions}
                          disabled={flashAttnOff}
                          onSelect={value => modelStore.setCacheTypeK(value)}
                        />

                        <CacheTypeMenuRow
                          menu={valueCacheMenu}
                          styles={styles}
                          testID="value-cache-type-button"
                          label={l10n.settings.valueCacheType}
                          description={
                            flashAttnOff
                              ? l10n.settings.valueCacheTypeDisabledDescription
                              : l10n.settings.valueCacheTypeDescription
                          }
                          value={modelStore.contextInitParams.cache_type_v}
                          valueLabel={getCacheTypeLabel(
                            modelStore.contextInitParams.cache_type_v,
                            true,
                          )}
                          options={cacheTypeVOptions}
                          disabled={flashAttnOff}
                          onSelect={value => modelStore.setCacheTypeV(value)}
                        />

                        {/* Speculative Decoding (draft model) */}
                        {/* 这一项内部套了开关行（和其它页一样是两层），
                      所以用通用的容器样式，间距才和别处一致 */}
                        <View style={styles.settingItemContainer}>
                          <View style={styles.switchContainer}>
                            <View style={styles.textContainer}>
                              <Text
                                variant="titleMedium"
                                style={styles.textLabel}>
                                {l10n.settings.speculativeDecoding}
                              </Text>
                              <Text
                                variant="labelSmall"
                                style={styles.modelInitDescription}>
                                {l10n.settings.speculativeDecodingDescription}
                              </Text>
                            </View>
                            <Switch
                              testID="speculative-decoding-switch"
                              value={speculativeEnabled}
                              accessibilityLabel={
                                l10n.settings.speculativeDecoding
                              }
                              accessibilityHint={
                                l10n.settings.speculativeDecodingDescription
                              }
                              onValueChange={value =>
                                modelStore.setSpeculativeEnabled(value)
                              }
                            />
                          </View>
                          {showSpeculativeNoEffectNote && (
                            <Text
                              variant="labelSmall"
                              style={styles.modelInitDescription}
                              testID="speculative-no-effect-note">
                              {l10n.settings.speculativeNotMTPCapable}
                            </Text>
                          )}
                        </View>

                        {speculativeEnabled && (
                          <>
                            {/* Draft Model Picker: full-row control — model names
                          are too long to share a row with the title. */}
                            <View style={styles.modelInitItemContainer}>
                              <Text
                                variant="titleMedium"
                                style={styles.textLabel}>
                                {l10n.settings.speculativeDraftModel}
                              </Text>
                              <Text
                                variant="labelSmall"
                                style={styles.modelInitDescription}>
                                {l10n.settings.speculativeDraftModelDescription}
                              </Text>
                              <View style={styles.fullRowControl}>
                                <View>
                                  <Button
                                    ref={draftModelButtonRef}
                                    mode="outlined"
                                    onPress={handleDraftModelPress}
                                    style={[
                                      {
                                        borderWidth: 1,
                                        borderColor: buttonRing(theme),
                                      },
                                      styles.menuButton,
                                    ]}
                                    contentStyle={styles.buttonContent}
                                    testID="speculative-draft-model-picker"
                                    accessibilityLabel={`${
                                      l10n.settings.speculativeDraftModel
                                    }, ${
                                      selectedDraftModel?.name ??
                                      l10n.settings.speculativeDraftModelNone
                                    }`}
                                    accessibilityHint={
                                      l10n.settings
                                        .speculativeDraftModelDescription
                                    }
                                    icon={({size, color}) => (
                                      <Icon
                                        source="chevron-down"
                                        size={size}
                                        color={color}
                                      />
                                    )}>
                                    {selectedDraftModel?.name ??
                                      l10n.settings.speculativeDraftModelNone}
                                  </Button>
                                  <Menu
                                    visible={showDraftModelMenu}
                                    onDismiss={() =>
                                      setShowDraftModelMenu(false)
                                    }
                                    anchor={draftModelAnchor}
                                    selectable>
                                    <Menu.Item
                                      style={styles.menu}
                                      label={
                                        l10n.settings.speculativeDraftModelNone
                                      }
                                      selected={!selectedDraftModel}
                                      onPress={() => {
                                        modelStore.setSelectedDraftModel(
                                          undefined,
                                        );
                                        setShowDraftModelMenu(false);
                                      }}
                                    />
                                    {eligibleDraftModels.map(model => (
                                      <Menu.Item
                                        key={model.id}
                                        style={styles.menu}
                                        label={model.name}
                                        selected={
                                          model.id === selectedDraftModel?.id
                                        }
                                        onPress={() => {
                                          modelStore.setSelectedDraftModel(
                                            model.id,
                                          );
                                          setShowDraftModelMenu(false);
                                        }}
                                      />
                                    ))}
                                  </Menu>
                                </View>
                              </View>
                              {draftPickIgnoredNote !== undefined && (
                                <Text
                                  variant="labelSmall"
                                  style={styles.modelInitDescription}
                                  testID="speculative-draft-model-ignored-note">
                                  {draftPickIgnoredNote}
                                </Text>
                              )}
                            </View>

                            {/* Draft GPU Layers Slider */}
                            <View style={styles.modelInitItemContainer}>
                              <Text
                                variant="titleMedium"
                                style={styles.textLabel}>
                                {l10n.settings.speculativeDraftNGpuLayers}
                              </Text>
                              <Text
                                variant="labelSmall"
                                style={styles.modelInitDescription}>
                                {
                                  l10n.settings
                                    .speculativeDraftNGpuLayersDescription
                                }
                              </Text>
                              <InputSlider
                                testID="speculative-draft-gpu-layers-slider"
                                accessibilityLabel={
                                  l10n.settings.speculativeDraftNGpuLayers
                                }
                                value={
                                  modelStore.contextInitParams
                                    .spec_draft_n_gpu_layers ?? 99
                                }
                                onValueChange={value =>
                                  modelStore.setSpecDraftNGpuLayers(
                                    Math.round(value),
                                  )
                                }
                                min={0}
                                max={99}
                                step={1}
                              />
                            </View>

                            <CacheTypeMenuRow
                              menu={draftKeyCacheMenu}
                              styles={styles}
                              testID="speculative-draft-key-cache-button"
                              label={l10n.settings.speculativeDraftKeyCacheType}
                              description={
                                draftMode === 'off'
                                  ? l10n.settings
                                      .speculativeDraftCacheTypeInactiveDescription
                                  : undefined
                              }
                              value={
                                modelStore.contextInitParams
                                  .spec_draft_cache_type_k
                              }
                              valueLabel={getDraftCacheTypeLabel(
                                modelStore.contextInitParams
                                  .spec_draft_cache_type_k,
                                false,
                              )}
                              options={draftCacheTypeKOptions}
                              disabled={draftMode === 'off'}
                              onSelect={value =>
                                modelStore.setSpecDraftCacheTypeK(value)
                              }
                            />

                            <CacheTypeMenuRow
                              menu={draftValueCacheMenu}
                              styles={styles}
                              testID="speculative-draft-value-cache-button"
                              label={
                                l10n.settings.speculativeDraftValueCacheType
                              }
                              description={
                                draftMode === 'off'
                                  ? l10n.settings
                                      .speculativeDraftCacheTypeInactiveDescription
                                  : undefined
                              }
                              value={
                                modelStore.contextInitParams
                                  .spec_draft_cache_type_v
                              }
                              valueLabel={getDraftCacheTypeLabel(
                                modelStore.contextInitParams
                                  .spec_draft_cache_type_v,
                                true,
                              )}
                              options={draftCacheTypeVOptions}
                              disabled={draftMode === 'off'}
                              onSelect={value =>
                                modelStore.setSpecDraftCacheTypeV(value)
                              }
                            />
                          </>
                        )}
                      </View>
                    </List.Accordion>
                  </Card.Content>
                </SurfaceCard>
              </>
            )}
            {/* 分组：内存 */}
            {subPage === 'memory' && (
              <>
                {/* ① 对话模型：llama.cpp 的装载策略 */}
                <SectionLabel
                  title={l10n.settings.memoryScopeChat}
                  style={styles.memorySectionLabel}
                />
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContent}>
                    {/* Use Memory Lock */}
                    <View style={styles.modelInitItemContainer}>
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <Text variant="titleMedium" style={styles.textLabel}>
                            {l10n.settings.useMlock}
                          </Text>
                          <Text
                            variant="labelSmall"
                            style={styles.modelInitDescription}>
                            {l10n.settings.useMlockDescription}
                          </Text>
                        </View>
                        <Switch
                          testID="use-mlock-switch"
                          value={modelStore.contextInitParams.use_mlock}
                          onValueChange={value => modelStore.setUseMlock(value)}
                        />
                      </View>
                    </View>

                    {/* Memory Mapping */}
                    <View style={styles.modelInitItemContainer}>
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <Text variant="titleMedium" style={styles.textLabel}>
                            {l10n.settings.useMmap}
                          </Text>
                          <Text
                            variant="labelSmall"
                            style={styles.modelInitDescription}>
                            {l10n.settings.useMmapDescription}
                          </Text>
                        </View>
                        <Switch
                          testID="use-mmap-switch"
                          value={
                            modelStore.contextInitParams.use_mmap !== 'false' &&
                            modelStore.contextInitParams.use_mmap !== 'smart'
                          }
                          onValueChange={value =>
                            modelStore.setUseMmap(value ? 'true' : 'false')
                          }
                        />
                      </View>
                    </View>

                    {/* Enable Weight Repacking (Android only) */}
                    {Platform.OS === 'android' && (
                      <View style={styles.modelInitItemContainer}>
                        <View style={styles.switchContainer}>
                          <View style={styles.textContainer}>
                            <Text
                              variant="titleMedium"
                              style={styles.textLabel}>
                              {l10n.settings.weightRepacking}
                            </Text>
                            <Text
                              variant="labelSmall"
                              style={styles.modelInitDescription}>
                              {l10n.settings.weightRepackingDescription}
                            </Text>
                          </View>
                          <Switch
                            testID="weight-repacking-switch"
                            value={
                              !(
                                modelStore.contextInitParams.no_extra_bufts ??
                                false
                              )
                            }
                            onValueChange={value =>
                              modelStore.setNoExtraBufts(!value)
                            }
                          />
                        </View>
                      </View>
                    )}

                    <Text
                      variant="labelSmall"
                      style={styles.modelInitDescription}>
                      {l10n.settings.memoryChatReloadNotice}
                    </Text>
                  </Card.Content>
                </SurfaceCard>

                {/* ② 语音合成 */}
                <SectionLabel
                  title={l10n.settings.memoryScopeSpeech}
                  style={styles.memorySectionLabel}
                />
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContent}>
                    {renderIdleReleaseRow(
                      'tts',
                      l10n.settings.ttsIdleTitle,
                      l10n.settings.ttsIdleDescription,
                      memoryTuningStore.ttsIdleMinutes,
                      memoryTuningStore.setTtsIdleMinutes,
                    )}
                  </Card.Content>
                </SurfaceCard>

                {/* ③ 立即释放（不必等闲置计时） */}
                <SectionLabel
                  title={l10n.settings.memoryFreeSection}
                  style={styles.memorySectionLabel}
                />
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContent}>
                    <Text
                      variant="labelSmall"
                      style={styles.modelInitDescription}>
                      {l10n.settings.memoryFreeDescription}
                    </Text>
                    <Button
                      testID="memory-release-now-button"
                      mode="contained"
                      onPress={handleReleaseMemoryNow}
                      loading={releasingMemory}
                      disabled={releasingMemory}
                      style={styles.memoryFreeButton}>
                      {l10n.settings.memoryFreeButton}
                    </Button>
                    {releaseResult ? (
                      <Text
                        variant="labelSmall"
                        style={styles.memoryFreeResult}>
                        {releaseResult}
                      </Text>
                    ) : null}
                  </Card.Content>
                </SurfaceCard>
              </>
            )}
            {/* 分组：模型加载 */}
            {subPage === 'loading' && (
              <>
                {/* Model Loading Settings */}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Title title={l10n.settings.modelLoadingSettings} />
                  <Card.Content style={styles.cardContent}>
                    <View style={styles.settingItemContainer}>
                      {/* Auto Offload/Load */}
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <Text variant="titleMedium" style={styles.textLabel}>
                            {l10n.settings.autoOffloadLoad}
                          </Text>
                          <Text
                            variant="labelSmall"
                            style={styles.textDescription}>
                            {l10n.settings.autoOffloadLoadDescription}
                          </Text>
                        </View>
                        <Switch
                          testID="auto-offload-load-switch"
                          value={modelStore.useAutoRelease}
                          onValueChange={value =>
                            modelStore.updateUseAutoRelease(value)
                          }
                        />
                      </View>

                      {/* Auto Navigate to Chat */}
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <Text variant="titleMedium" style={styles.textLabel}>
                            {l10n.settings.autoNavigateToChat}
                          </Text>
                          <Text
                            variant="labelSmall"
                            style={styles.textDescription}>
                            {l10n.settings.autoNavigateToChatDescription}
                          </Text>
                        </View>
                        <Switch
                          testID="auto-navigate-to-chat-switch"
                          value={uiStore.autoNavigatetoChat}
                          onValueChange={value =>
                            uiStore.setAutoNavigateToChat(value)
                          }
                        />
                      </View>
                    </View>
                  </Card.Content>
                </SurfaceCard>

                {/*
                  后台留存：独立一张小卡片。
                  开启时用一条 IMPORTANCE_MIN 的静默常驻通知把进程钉在后台，
                  系统内存吃紧时优先杀「没有前台服务」的进程 → 明显更难被杀。
                  ⚠️ 开关的副作用必须在这里立即下发：ModelStore 只在 AppState
                  变化时读这个值，用户在设置里关掉后如果不再切后台，服务会
                  一直挂着 —— 所以关闭时立刻 setWanted(false) + stop()。
                */}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}
                  testID="background-keep-alive-card">
                  <Card.Title title={l10n.settings.backgroundKeepAlive} />
                  <Card.Content style={styles.cardContent}>
                    <View style={styles.settingItemContainer}>
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <Text
                            variant="labelSmall"
                            style={styles.textDescription}>
                            {l10n.settings.backgroundKeepAliveDescription}
                          </Text>
                        </View>
                        <Switch
                          testID="background-keep-alive-switch"
                          value={uiStore.backgroundKeepAlive}
                          onValueChange={value => {
                            uiStore.setBackgroundKeepAlive(value);
                            if (Platform.OS === 'android') {
                              NativeKeepAlive?.setWanted?.(value);
                              if (!value) {
                                NativeKeepAlive?.stop();
                              }
                            }
                          }}
                        />
                      </View>
                    </View>
                  </Card.Content>
                </SurfaceCard>
              </>
            )}
            {/* 分组：联网 */}
            {subPage === 'search' && (
              <>
                {/* Internet Search */}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}
                  testID="internet-search-card">
                  {isLiquidGlass ? (
                    <PillLabel radius={16} style={styles.glassPageTitle}>
                      <Text style={styles.glassPageTitleText}>
                        {l10n.settings.internetSearch.title}
                      </Text>
                    </PillLabel>
                  ) : (
                    <Card.Title title={l10n.settings.internetSearch.title} />
                  )}
                  <Card.Content style={styles.cardContent}>
                    <View style={styles.settingItemContainer}>
                      <Text variant="labelSmall" style={styles.textDescription}>
                        {l10n.settings.internetSearch.description}
                      </Text>

                      {/* First-enable consent gate / revoke affordance */}
                      {!searchHasConsent ? (
                        <View
                          testID="internet-search-consent"
                          style={styles.consentContainer}>
                          {renderSectionLabel(
                            l10n.settings.internetSearch.consentTitle,
                          )}
                          <Text
                            variant="labelSmall"
                            style={styles.textDescription}>
                            {l10n.settings.internetSearch.consentDescription}
                          </Text>
                          <Button
                            testID="internet-search-consent-accept"
                            mode="contained"
                            onPress={() => searchProviderStore.setConsent(true)}
                            style={[
                              {borderWidth: 1, borderColor: buttonRing(theme)},
                              styles.consentButton,
                            ]}>
                            {l10n.settings.internetSearch.consentAccept}
                          </Button>
                        </View>
                      ) : (
                        <View
                          testID="internet-search-consent-given"
                          style={styles.consentContainer}>
                          {renderSectionLabel(
                            l10n.settings.internetSearch.consentGivenTitle,
                          )}
                          <Text
                            variant="labelSmall"
                            style={styles.textDescription}>
                            {
                              l10n.settings.internetSearch
                                .consentGivenDescription
                            }
                          </Text>
                          <Button
                            testID="internet-search-consent-revoke"
                            mode="outlined"
                            onPress={() =>
                              searchProviderStore.setConsent(false)
                            }
                            style={[
                              {borderWidth: 1, borderColor: buttonRing(theme)},
                              styles.consentButton,
                            ]}>
                            {l10n.settings.internetSearch.consentRevoke}
                          </Button>
                        </View>
                      )}

                      {/* Provider picker */}
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          {renderSectionLabel(
                            l10n.settings.internetSearch.providerLabel,
                          )}
                        </View>
                        <View style={styles.menuContainer}>
                          <Button
                            ref={searchProviderButtonRef}
                            testID="search-provider-selector-button"
                            mode="outlined"
                            onPress={handleSearchProviderPress}
                            style={[
                              {borderWidth: 1, borderColor: buttonRing(theme)},
                              styles.menuButton,
                            ]}
                            contentStyle={styles.buttonContent}
                            icon={({size, color}) => (
                              <Icon
                                source="chevron-down"
                                size={size}
                                color={color}
                              />
                            )}>
                            {activeSearchProvider?.label ??
                              activeSearchProviderId}
                          </Button>
                          <Menu
                            visible={showSearchProviderMenu}
                            onDismiss={() => setShowSearchProviderMenu(false)}
                            anchor={searchProviderAnchor}
                            selectable>
                            {searchProviderStore.providers.map(provider => (
                              <Menu.Item
                                key={provider.id}
                                testID={`search-provider-option-${provider.id}`}
                                disabled={!provider.selectable}
                                style={styles.menu}
                                label={
                                  provider.selectable
                                    ? provider.label
                                    : `${provider.label} (${l10n.settings.internetSearch.providerGated})`
                                }
                                selected={
                                  provider.id === activeSearchProviderId
                                }
                                onPress={() => {
                                  searchProviderStore.setActiveProvider(
                                    provider.id as SearchProviderId,
                                  );
                                  setShowSearchProviderMenu(false);
                                }}
                              />
                            ))}
                          </Menu>
                        </View>
                      </View>

                      {/* Per-provider BYOK key entry — only for providers that need a key */}
                      {activeRequiresKey && (
                        <View style={styles.switchContainer}>
                          <View style={styles.textContainer}>
                            {renderSectionLabel(
                              l10n.settings.internetSearch.keyLabel,
                            )}
                            <Text
                              variant="labelSmall"
                              style={styles.textDescription}>
                              {searchProviderStore.hasKey(
                                activeSearchProviderId,
                              )
                                ? t(l10n.settings.internetSearch.keyIsSet, {
                                    provider:
                                      activeSearchProvider?.label ??
                                      activeSearchProviderId,
                                  })
                                : t(l10n.settings.internetSearch.keyNotSet, {
                                    provider:
                                      activeSearchProvider?.label ??
                                      activeSearchProviderId,
                                  })}
                            </Text>
                            {!searchHasConsent && (
                              <Text
                                variant="labelSmall"
                                style={styles.textDescription}>
                                {l10n.settings.internetSearch.consentRequired}
                              </Text>
                            )}
                          </View>
                          <Button
                            testID="search-provider-key-button"
                            mode="outlined"
                            disabled={!searchHasConsent}
                            onPress={() => setShowSearchKeySheet(true)}
                            style={[
                              {borderWidth: 1, borderColor: buttonRing(theme)},
                              styles.menuButton,
                            ]}>
                            {searchProviderStore.hasKey(activeSearchProviderId)
                              ? l10n.settings.internetSearch.updateKeyButton
                              : l10n.settings.internetSearch.setKeyButton}
                          </Button>
                        </View>
                      )}

                      {/* Result-count control */}
                      <View style={styles.textContainer}>
                        {renderSectionLabel(
                          l10n.settings.internetSearch.resultCountLabel,
                        )}
                        <InputSlider
                          testID="search-result-count-slider"
                          accessibilityLabel={
                            l10n.settings.internetSearch.resultCountLabel
                          }
                          value={searchProviderStore.resultCount}
                          onValueChange={value =>
                            searchProviderStore.setResultCount(
                              Math.round(value),
                            )
                          }
                          min={1}
                          max={8}
                          step={1}
                        />
                        <Text
                          variant="labelSmall"
                          style={styles.textDescription}>
                          {l10n.settings.internetSearch.resultCountDescription}
                        </Text>
                      </View>
                    </View>
                  </Card.Content>
                </SurfaceCard>
              </>
            )}
            {/* 分组：AI 服务（所有云端能力集中在此） */}
            {subPage === 'api' && (
              <>
                {/* 总说明 */}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContent}>
                    <Text style={styles.textDescription}>
                      这里集中管理 OnDevice Kit
                      的所有云端能力。每项都可单独开启；不开启时，对应功能仍使用本地离线能力。开启后，相关请求会把必要数据发送到你填写的服务地址。
                    </Text>
                  </Card.Content>
                </SurfaceCard>

                {/* 密钥保存方式（2026-11-11 新增）：说明在左，开关竖向居中在右 */}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContent}>
                    <View style={styles.cloudSaveRow}>
                      <View style={styles.cloudSaveText}>
                        <Text style={styles.textLabel}>自动云端保存</Text>
                        <Text style={styles.textDescription}>
                          登录后自动保存 API Key 与使用统计（KPI）。API Key
                          先在本机加密再上传，云端只留最新一份；KPI
                          多设备取最大值合并，不重复计数。关闭后两者都只存本机。
                        </Text>
                      </View>
                      <Switch
                        testID="cloud-key-save-switch"
                        value={modelDockStore.cloudKeySaveEnabled}
                        onValueChange={v => {
                          modelDockStore.setCloudKeySaveEnabled(v);
                          // 关掉云端保存 → 恢复本机落盘，避免之后记的 KPI 只留在内存
                          if (!v) {
                            resumeKpiLocalSave();
                          }
                        }}
                        disabled={!userStore.isCloudLoggedIn}
                        style={styles.cloudSaveSwitch}
                        accessibilityLabel="自动云端保存"
                      />
                    </View>
                    {!userStore.isCloudLoggedIn ? (
                      <Text
                        style={[styles.vaultStatusText, {color: '#D97706'}]}>
                        未登录云端账号 · 保存 API Key
                        与云端备份都不可用，请先到「我的 → 个人资料」登录
                      </Text>
                    ) : null}
                    {/* 两处开关独立：这里开着、多引擎页关着时，同步其实是暂停的 */}
                    {userStore.isCloudLoggedIn &&
                    modelDockStore.cloudKeySaveEnabled &&
                    !modelDockStore.cloudKeySaveEnabledEngines ? (
                      <Text
                        style={[styles.vaultStatusText, {color: '#D97706'}]}>
                        「多引擎路由」页的开关已关闭 · 云端同步暂停中
                      </Text>
                    ) : null}
                    <Pressable
                      onPress={async () => {
                        if (!userStore.isCloudLoggedIn) {
                          Alert.alert(
                            '请先登录',
                            '请先在「我的 → 个人资料」登录云端账号，再用同一账号取回备份。',
                          );
                          return;
                        }
                        setVaultBusy(true);
                        try {
                          const r =
                            await modelDockStore.restoreVaultFromCloud();
                          Alert.alert(
                            r.ok ? '恢复成功' : '未能恢复',
                            r.message,
                          );
                        } finally {
                          setVaultBusy(false);
                        }
                      }}
                      disabled={vaultBusy}
                      hitSlop={6}
                      accessibilityRole="button"
                      accessibilityState={{
                        disabled: vaultBusy || !userStore.isCloudLoggedIn,
                      }}
                      accessibilityLabel="一键获取云端备份"
                      style={{
                        opacity:
                          vaultBusy || !userStore.isCloudLoggedIn ? 0.45 : 1,
                      }}>
                      <Text
                        style={[
                          styles.vaultRestoreText,
                          {
                            color: userStore.isCloudLoggedIn
                              ? theme.colors.primary
                              : theme.colors.onSurfaceVariant,
                          },
                        ]}>
                        {vaultBusy ? '正在获取…' : '一键获取云端备份'}
                      </Text>
                    </Pressable>
                    {modelDockStore.vaultMessage ? (
                      <Text
                        style={[
                          styles.vaultStatusText,
                          modelDockStore.vaultStatus === 'error' && {
                            color: theme.colors.error,
                          },
                        ]}>
                        {modelDockStore.vaultMessage}
                      </Text>
                    ) : null}
                  </Card.Content>
                </SurfaceCard>

                {/* 云端 AI 对话 */}
                {renderGroupTitle('云端 AI 对话')}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContent}>
                    <Text style={styles.textDescription}>
                      兼容 OpenAI 格式的对话接口（DeepSeek / OpenAI /
                      通义千问等）。开启后对话走云端；关闭则用本地模型。
                    </Text>
                    {apiStore.secretBlocked && (
                      <Text
                        style={[
                          styles.textDescription,
                          {color: theme.colors.error},
                        ]}>
                        检测到运行环境风险（Frida / Xposed
                        等注入框架），为保护密钥，云端对话已停用。本地离线推理不受影响。
                      </Text>
                    )}
                    <View style={styles.settingItemContainer}>
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <Text style={styles.textLabel}>启用云端对话</Text>
                          <Text style={styles.textDescription}>
                            关闭时使用本地离线模型
                          </Text>
                        </View>
                        <Switch
                          testID="api-service-switch"
                          value={apiStore.enabled}
                          onValueChange={value => apiStore.setEnabled(value)}
                        />
                      </View>
                      <FrostedInput
                        label="服务地址 (Base URL)"
                        value={apiStore.baseUrl}
                        onChangeText={text => apiStore.setBaseUrl(text)}
                        style={styles.textInput}
                        autoCapitalize="none"
                        keyboardType="url"
                        placeholder="https://api.deepseek.com"
                      />
                      <FrostedInput
                        label="API Key"
                        value={apiStore.apiKey}
                        onChangeText={text => apiStore.setApiKey(text)}
                        style={styles.textInput}
                        autoCapitalize="none"
                        secureTextEntry
                        placeholder="sk-..."
                      />
                      <FrostedInput
                        label="模型名"
                        value={apiStore.model}
                        onChangeText={text => apiStore.setModel(text)}
                        style={styles.textInput}
                        autoCapitalize="none"
                        placeholder="deepseek-chat"
                      />
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <Text style={styles.textLabel}>测试连接</Text>
                          <Text
                            style={[
                              styles.textDescription,
                              chatTest
                                ? {
                                    color: chatTest.ok
                                      ? theme.colors.primary
                                      : theme.colors.error,
                                  }
                                : null,
                            ]}>
                            {chatTest ? chatTest.msg : '验证地址与密钥是否可用'}
                          </Text>
                        </View>
                        <Button
                          mode="outlined"
                          onPress={handleTestChat}
                          loading={testingChat}
                          disabled={testingChat}
                          style={[
                            {borderWidth: 1, borderColor: buttonRing(theme)},
                            styles.menuButton,
                          ]}>
                          测试连接
                        </Button>
                      </View>
                    </View>
                  </Card.Content>
                </SurfaceCard>

                {/* 云端语音合成 */}
                {renderGroupTitle('云端语音合成')}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContent}>
                    <Text style={styles.textDescription}>
                      兼容 OpenAI
                      的语音接口（/v1/audio/speech）。云端音色更自然，需要联网与
                      API Key；关闭时用本机引擎。设置后在「生成语音」页生效。
                    </Text>
                    <View style={styles.settingItemContainer}>
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <Text style={styles.textLabel}>启用云端语音</Text>
                          <Text style={styles.textDescription}>
                            关闭时使用本机语音引擎
                          </Text>
                        </View>
                        <Switch
                          value={cloudTTSStore.enabled}
                          onValueChange={value =>
                            cloudTTSStore.setEnabled(value)
                          }
                        />
                      </View>
                      <FrostedInput
                        label="服务地址 (Base URL)"
                        value={cloudTTSStore.baseUrl}
                        onChangeText={text => cloudTTSStore.setBaseUrl(text)}
                        style={styles.textInput}
                        autoCapitalize="none"
                        keyboardType="url"
                        placeholder="https://api.openai.com"
                      />
                      <FrostedInput
                        label="API Key"
                        value={cloudTTSStore.apiKey}
                        onChangeText={text => cloudTTSStore.setApiKey(text)}
                        style={styles.textInput}
                        autoCapitalize="none"
                        secureTextEntry
                        placeholder="sk-..."
                      />
                      <FrostedInput
                        label="模型名"
                        value={cloudTTSStore.model}
                        onChangeText={text => cloudTTSStore.setModel(text)}
                        style={styles.textInput}
                        autoCapitalize="none"
                        placeholder="tts-1"
                      />
                      <FrostedInput
                        label="音色"
                        value={cloudTTSStore.voice}
                        onChangeText={text => cloudTTSStore.setVoice(text)}
                        style={styles.textInput}
                        autoCapitalize="none"
                        placeholder="alloy"
                      />
                      <FrostedInput
                        label="语速（0.25 ~ 4）"
                        value={speedDraft ?? String(cloudTTSStore.speed)}
                        onFocus={() =>
                          setSpeedDraft(String(cloudTTSStore.speed))
                        }
                        onBlur={() => {
                          if (speedDraft !== null) {
                            const n = parseFloat(speedDraft);
                            if (!isNaN(n)) {
                              cloudTTSStore.setSpeed(n);
                            }
                            setSpeedDraft(null);
                          }
                        }}
                        onChangeText={text => {
                          // 草稿态:允许输 "1." 与清空(否则小数点立刻被吞)
                          setSpeedDraft(text);
                          const n = parseFloat(text);
                          if (!isNaN(n)) {
                            cloudTTSStore.setSpeed(n);
                          }
                        }}
                        style={styles.textInput}
                        keyboardType="numeric"
                        placeholder="1"
                      />
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <Text style={styles.textLabel}>测试连接</Text>
                          <Text
                            style={[
                              styles.textDescription,
                              ttsTest
                                ? {
                                    color: ttsTest.ok
                                      ? theme.colors.primary
                                      : theme.colors.error,
                                  }
                                : null,
                            ]}>
                            {ttsTest ? ttsTest.msg : '验证地址与密钥是否可用'}
                          </Text>
                        </View>
                        <Button
                          mode="outlined"
                          onPress={handleTestTts}
                          loading={testingTts}
                          disabled={testingTts}
                          style={[
                            {borderWidth: 1, borderColor: buttonRing(theme)},
                            styles.menuButton,
                          ]}>
                          测试连接
                        </Button>
                      </View>
                      {/* 下载上次云端合成的语音（副本在 Download，永不被自动清理） */}
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <Text style={styles.textLabel}>下载上次语音</Text>
                          <Text
                            style={[
                              styles.textDescription,
                              {color: theme.colors.primary},
                            ]}>
                            {ttsDlMsg ?? '把上一次云端合成的语音存到文件管理'}
                          </Text>
                        </View>
                        <Button
                          mode="outlined"
                          onPress={handleDownloadTts}
                          loading={downloadingTts}
                          disabled={downloadingTts}
                          style={[
                            {borderWidth: 1, borderColor: buttonRing(theme)},
                            styles.menuButton,
                          ]}>
                          下载
                        </Button>
                      </View>
                    </View>
                  </Card.Content>
                </SurfaceCard>

                {/* 云端图像生成与增强 */}
                {renderGroupTitle('云端图像生成与增强')}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContent}>
                    <Text style={styles.textDescription}>
                      连接 Stable Diffusion WebUI（Automatic1111 / Forge 等）的
                      HTTP
                      接口。可指向局域网电脑或云端服务；出图在「生成图片」页，增强在「图像增强」页。
                    </Text>
                    <View style={styles.settingItemContainer}>
                      <FrostedInput
                        label="生成服务地址"
                        value={imageGenStore.serverUrl}
                        onChangeText={text => imageGenStore.setServerUrl(text)}
                        style={styles.textInput}
                        autoCapitalize="none"
                        keyboardType="url"
                        placeholder="http://192.168.1.56:7860"
                      />
                      <FrostedInput
                        label="增强服务地址"
                        value={imageGenStore.enhanceCloudUrl}
                        onChangeText={text =>
                          imageGenStore.setEnhanceCloudUrl(text)
                        }
                        style={styles.textInput}
                        autoCapitalize="none"
                        keyboardType="url"
                        placeholder="https://xxx/sdapi/v1/img2img"
                      />
                      <FrostedInput
                        label="增强服务密钥（可选）"
                        value={imageGenStore.enhanceCloudKey}
                        onChangeText={text =>
                          imageGenStore.setEnhanceCloudKey(text)
                        }
                        style={styles.textInput}
                        autoCapitalize="none"
                        secureTextEntry
                        placeholder="留空表示不需要鉴权"
                      />
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <Text style={styles.textLabel}>测试连接</Text>
                          <Text
                            style={[
                              styles.textDescription,
                              imgTest
                                ? {
                                    color: imgTest.ok
                                      ? theme.colors.primary
                                      : theme.colors.error,
                                  }
                                : null,
                            ]}>
                            {imgTest ? imgTest.msg : '验证生成服务是否可达'}
                          </Text>
                        </View>
                        <Button
                          mode="outlined"
                          onPress={handleTestImage}
                          loading={testingImg}
                          disabled={testingImg}
                          style={[
                            {borderWidth: 1, borderColor: buttonRing(theme)},
                            styles.menuButton,
                          ]}>
                          测试连接
                        </Button>
                      </View>
                    </View>
                  </Card.Content>
                </SurfaceCard>

                {/* 联网搜索 */}
                {renderGroupTitle('联网搜索')}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContent}>
                    <Text style={styles.textDescription}>
                      让助手联网查询最新信息。内置 DuckDuckGo
                      免费源，无需密钥即可使用；也可配置 Tavily / Brave / Exa
                      获得更精准的结果。
                      {'\n'}云端对话：当前 Pal
                      启用「联网搜索」能力后，云端回复会先自动联网查询，再基于结果作答（不需要加载本地模型）。
                    </Text>
                    {searchProviderStore.secretBlocked && (
                      <Text
                        style={[
                          styles.textDescription,
                          {color: theme.colors.error},
                        ]}>
                        检测到运行环境风险，付费搜索源的密钥已停用；内置免费搜索不受影响。
                      </Text>
                    )}
                    <View style={styles.switchContainer}>
                      <View style={styles.textContainer}>
                        <Text style={styles.textLabel}>当前供应商</Text>
                        <Text style={styles.textDescription}>
                          {activeSearchProvider?.label ??
                            activeSearchProviderId}{' '}
                          · 每次 {searchProviderStore.resultCount} 条结果
                        </Text>
                      </View>
                      <Button
                        mode="outlined"
                        onPress={() => goSubPage('search')}
                        style={[
                          {borderWidth: 1, borderColor: buttonRing(theme)},
                          styles.menuButton,
                        ]}>
                        配置
                      </Button>
                    </View>
                  </Card.Content>
                </SurfaceCard>

                {/* 远程模型服务器（说明） */}
                {renderGroupTitle('远程模型服务器')}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContent}>
                    <Text style={styles.textDescription}>
                      连接自建的 llama.cpp / OpenAI 兼容服务器（可带 API
                      Key）。当前已配置 {serverStore.servers.length} 台。
                    </Text>
                    <View style={styles.switchContainer}>
                      <View style={styles.textContainer}>
                        <Text style={styles.textLabel}>添加远端模型</Text>
                        <Text style={styles.textDescription}>
                          填一个服务地址即可拉取它的模型列表
                        </Text>
                      </View>
                      <Button
                        testID="ai-service-add-remote-model"
                        mode="outlined"
                        onPress={() => setShowRemoteModelSheet(true)}
                        style={[
                          {
                            borderWidth: 1,
                            borderColor: buttonRing(theme),
                          },
                          styles.menuButton,
                        ]}>
                        添加
                      </Button>
                    </View>
                  </Card.Content>
                </SurfaceCard>
              </>
            )}
            {/* 分组：账户 */}
            {subPage === 'account' && (
              <>
                {/* 总说明：为什么需要令牌、存在哪 */}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContent}>
                    <Text style={styles.textDescription}>
                      此页只管理 Hugging Face
                      访问令牌。令牌用于访问受限（Gated）模型与私有仓库，仅加密保存在本机系统密钥库（iOS
                      Keychain / Android Keystore），只在与 huggingface.co
                      通信时发送，不会上传给 OnDevice Kit 或任何第三方。
                    </Text>
                  </Card.Content>
                </SurfaceCard>

                {renderGroupTitle(l10n.settings.apiSettingsTitle)}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContent}>
                    <View style={styles.settingItemContainer}>
                      {/* 令牌状态 + 设置/更新 */}
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <Text style={styles.textLabel}>令牌状态</Text>
                          <Text style={styles.textDescription}>
                            {hfStore.isLoadingToken
                              ? '正在读取本机密钥库…'
                              : hfStore.isTokenPresent
                                ? `${hfStore.maskedToken} · 已加密保存在本机密钥库`
                                : '尚未设置。设置后才能下载受限（Gated）模型与私有仓库。'}
                          </Text>
                        </View>
                        <Button
                          testID="hf-set-token-button"
                          mode="outlined"
                          onPress={() => setShowHfTokenDialog(true)}
                          style={[
                            {borderWidth: 1, borderColor: buttonRing(theme)},
                            styles.menuButton,
                          ]}>
                          {hfStore.isTokenPresent
                            ? l10n.common.update
                            : l10n.settings.setTokenButton}
                        </Button>
                      </View>

                      {/* 启用令牌 */}
                      {hfStore.isTokenPresent && (
                        <View style={styles.switchContainer}>
                          <View style={styles.textContainer}>
                            <Text style={styles.textLabel}>
                              {l10n.settings.useHfTokenLabel}
                            </Text>
                            <Text style={styles.textDescription}>
                              {l10n.settings.useHfTokenDescription}
                            </Text>
                          </View>
                          <Switch
                            testID="use-hf-token-switch"
                            value={hfStore.useHfToken}
                            onValueChange={value =>
                              hfStore.setUseHfToken(value)
                            }
                          />
                        </View>
                      )}

                      {/* 测试连接：验证令牌有效性，避免下载时反复报错 */}
                      {hfStore.isTokenPresent && (
                        <View style={styles.switchContainer}>
                          <View style={styles.textContainer}>
                            <Text style={styles.textLabel}>
                              {l10n.settings.testConnection}
                            </Text>
                            <Text
                              style={[
                                styles.textDescription,
                                tokenTest
                                  ? {
                                      color: tokenTest.ok
                                        ? theme.colors.primary
                                        : theme.colors.error,
                                    }
                                  : null,
                              ]}>
                              {tokenTest
                                ? tokenTest.ok
                                  ? t(l10n.settings.tokenTestSuccess, {
                                      username: tokenTest.username || '',
                                    })
                                  : t(l10n.settings.tokenTestFailedMessage, {
                                      reason: tokenTest.reason || '',
                                    })
                                : l10n.settings.testConnectionDescription}
                            </Text>
                          </View>
                          <Button
                            testID="hf-test-token-button"
                            mode="outlined"
                            onPress={handleTestToken}
                            loading={testingToken}
                            disabled={testingToken}
                            style={[
                              {borderWidth: 1, borderColor: buttonRing(theme)},
                              styles.menuButton,
                            ]}>
                            {testingToken
                              ? l10n.settings.testingConnection
                              : l10n.settings.testConnectionButton}
                          </Button>
                        </View>
                      )}

                      {/* 复制令牌：需要粘到网页 / 另一台设备时用 */}
                      {hfStore.isTokenPresent && (
                        <View style={styles.switchContainer}>
                          <View style={styles.textContainer}>
                            <Text style={styles.textLabel}>复制令牌</Text>
                            <Text style={styles.textDescription}>
                              {tokenCopied
                                ? '已复制到剪贴板，用完请及时清空剪贴板'
                                : '把令牌复制到剪贴板（仅在需要粘贴到别处时使用）'}
                            </Text>
                          </View>
                          <Button
                            testID="hf-copy-token-button"
                            mode="outlined"
                            onPress={handleCopyToken}
                            style={[
                              {borderWidth: 1, borderColor: buttonRing(theme)},
                              styles.menuButton,
                            ]}>
                            {tokenCopied ? '已复制' : '复制'}
                          </Button>
                        </View>
                      )}

                      {/* 清除令牌：从本机安全存储移除，之后下载私有模型不再带凭证 */}
                      {hfStore.isTokenPresent && (
                        <View style={styles.switchContainer}>
                          <View style={styles.textContainer}>
                            <Text style={styles.textLabel}>清除令牌</Text>
                            <Text style={styles.textDescription}>
                              从本机密钥库移除令牌，之后下载受限模型将不再携带凭证
                            </Text>
                          </View>
                          <Button
                            testID="hf-clear-token-button"
                            mode="outlined"
                            textColor={theme.colors.error}
                            onPress={() =>
                              Alert.alert(
                                '清除令牌',
                                '确定要从本机移除 Hugging Face 令牌吗？',
                                [
                                  {text: '取消', style: 'cancel'},
                                  {
                                    text: '清除',
                                    style: 'destructive',
                                    onPress: async () => {
                                      await hfStore.clearToken();
                                      setTokenTest(null);
                                      setTokenCopied(false);
                                    },
                                  },
                                ],
                              )
                            }
                            style={[
                              {
                                borderWidth: 1,
                                borderColor: theme.colors.error,
                              },
                              styles.menuButton,
                            ]}>
                            清除
                          </Button>
                        </View>
                      )}
                    </View>
                  </Card.Content>
                </SurfaceCard>

                {/* 令牌安全与合规须知 */}
                {renderGroupTitle(l10n.settings.hfComplianceTitle)}
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Content style={styles.cardContent}>
                    <Text style={styles.complianceText}>
                      {l10n.settings.hfComplianceSecurity}
                    </Text>
                    <Text style={styles.complianceText}>
                      {l10n.settings.hfComplianceLicense}
                    </Text>
                    <Text style={styles.complianceText}>
                      {l10n.settings.hfComplianceGated}
                    </Text>
                    <Button
                      mode="outlined"
                      onPress={openHfTokenPage}
                      style={[
                        {borderWidth: 1, borderColor: buttonRing(theme)},
                        styles.menuButton,
                        styles.complianceAction,
                      ]}>
                      前往 Hugging Face 令牌管理页
                    </Button>
                  </Card.Content>
                </SurfaceCard>

                <PurchasesCard onSignInPress={() => setShowAuthSheet(true)} />
              </>
            )}
            {/* 分组：数据 */}
            {subPage === 'data' && (
              <>
                {/* 导出聊天记录（2026-11-10 第三版：可选范围 / 条数 / 指定会话，全玻璃） */}
                <SurfaceCard
                  forceFrosted
                  blur
                  blurAmount={50}
                  blurRounds={6}
                  tintOpacity={0.8}
                  elevation={0}
                  radius={cardRadius()}
                  style={styles.glassPanel}>
                  <View style={styles.glassPanelInner}>
                    <View style={styles.exportHeaderRow}>
                      <ShareIcon
                        width={20}
                        height={20}
                        stroke={theme.colors.onSurface}
                      />
                      <Text style={styles.exportHeaderTitle}>导出聊天记录</Text>
                    </View>

                    {/* 范围 */}
                    <Text style={styles.exportSectionLabel}>导出范围</Text>
                    <View style={styles.glassOptionRow}>
                      {(
                        [
                          {key: 'current', label: '当前对话'},
                          {key: 'single', label: '指定对话'},
                          {key: 'recent', label: '最近多条'},
                        ] as const
                      ).map(opt => {
                        const selected = exportScope === opt.key;
                        return (
                          <TouchableOpacity
                            key={opt.key}
                            activeOpacity={0.75}
                            accessibilityRole="button"
                            accessibilityState={{selected}}
                            onPress={() => setExportScope(opt.key)}>
                            <PillLabel
                              radius={14}
                              opacity={selected ? 'strong' : 'soft'}
                              tint={selected ? theme.colors.primary : undefined}
                              tintOpacity={selected ? 0.34 : 0.2}
                              style={styles.glassOption}>
                              <Text
                                style={[
                                  styles.glassOptionText,
                                  selected && styles.glassOptionTextActive,
                                ]}>
                                {opt.label}
                              </Text>
                            </PillLabel>
                          </TouchableOpacity>
                        );
                      })}
                    </View>

                    {/* 范围的具体选择 */}
                    {exportScope === 'current' ? (
                      <Text style={styles.exportSummary}>
                        {mainSession
                          ? `「${mainSession.title}」· 共 ${mainSessionMessageCount} 条消息`
                          : '当前没有可导出的对话'}
                      </Text>
                    ) : null}

                    {exportScope === 'single' ? (
                      <TouchableOpacity
                        activeOpacity={0.7}
                        accessibilityRole="button"
                        onPress={() => setShowSessionPicker(true)}
                        style={styles.sessionPickRow}>
                        <Text
                          numberOfLines={1}
                          style={[
                            styles.exportSummary,
                            styles.sessionPickText,
                            !pickedSession && styles.sessionPickPlaceholder,
                          ]}>
                          {pickedSession
                            ? `「${pickedSession.title}」`
                            : '点击选择一条历史对话'}
                        </Text>
                        <Icon
                          source="chevron-down"
                          size={20}
                          color={theme.colors.onSurfaceVariant}
                        />
                      </TouchableOpacity>
                    ) : null}

                    {exportScope === 'recent' ? (
                      <>
                        <View style={styles.glassOptionRow}>
                          {([3, 5, 10, 'all'] as const).map(n => {
                            const selected = recentCount === n;
                            return (
                              <TouchableOpacity
                                key={String(n)}
                                activeOpacity={0.75}
                                accessibilityRole="button"
                                accessibilityState={{selected}}
                                onPress={() => setRecentCount(n)}>
                                <PillLabel
                                  radius={14}
                                  opacity={selected ? 'strong' : 'soft'}
                                  tint={
                                    selected ? theme.colors.primary : undefined
                                  }
                                  tintOpacity={selected ? 0.34 : 0.2}
                                  style={styles.glassOption}>
                                  <Text
                                    style={[
                                      styles.glassOptionText,
                                      selected && styles.glassOptionTextActive,
                                    ]}>
                                    {n === 'all' ? '全部' : `最近 ${n} 条`}
                                  </Text>
                                </PillLabel>
                              </TouchableOpacity>
                            );
                          })}
                        </View>
                        <Text style={styles.exportSummary}>
                          将导出 {exportSessionIds.length} 条会话（最近在前）
                        </Text>
                      </>
                    ) : null}

                    {/* 格式 */}
                    <Text style={styles.exportSectionLabel}>导出格式</Text>
                    <View style={styles.glassOptionRow}>
                      {(
                        [
                          {key: 'markdown', label: 'Markdown'},
                          {key: 'json', label: 'JSON'},
                          {key: 'text', label: '纯文本'},
                        ] as const
                      ).map(opt => {
                        const selected = exportFormat === opt.key;
                        return (
                          <TouchableOpacity
                            key={opt.key}
                            activeOpacity={0.75}
                            accessibilityRole="button"
                            accessibilityState={{selected}}
                            onPress={() => setExportFormat(opt.key)}>
                            <PillLabel
                              radius={14}
                              opacity={selected ? 'strong' : 'soft'}
                              tint={selected ? theme.colors.primary : undefined}
                              tintOpacity={selected ? 0.34 : 0.2}
                              style={styles.glassOption}>
                              <Text
                                style={[
                                  styles.glassOptionText,
                                  selected && styles.glassOptionTextActive,
                                ]}>
                                {opt.label}
                              </Text>
                            </PillLabel>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                    <Text style={styles.exportHint}>
                      {exportFormat === 'markdown'
                        ? 'Markdown：带标题与分隔线，适合贴进笔记或直接发给别人阅读。'
                        : exportFormat === 'json'
                          ? 'JSON：完整结构化数据（含生成参数），适合备份或程序处理。'
                          : '纯文本：.txt 文件，任何设备都能直接打开。'}
                    </Text>

                    <Button
                      mode="text"
                      onPress={handleExportMainSession}
                      loading={exporting}
                      disabled={exporting || !exportSessionIds.length}
                      textColor={theme.colors.primary}
                      style={[
                        styles.exportButton,
                        glassButton(theme, 'filled'),
                      ]}>
                      {exportSessionIds.length > 1
                        ? `导出 ${exportSessionIds.length} 条会话`
                        : '导出到文件'}
                    </Button>
                    <Text style={styles.exportHint}>
                      导出后会打开系统分享面板，可保存到「文件」或发送给他人。
                    </Text>
                  </View>
                </SurfaceCard>

                {/* 选择历史对话 */}
                <Sheet
                  title="选择要导出的对话"
                  isVisible={showSessionPicker}
                  onClose={() => setShowSessionPicker(false)}
                  glass>
                  <Sheet.ScrollView contentContainerStyle={styles.pickerList}>
                    {chatSessionStore.sessions.length === 0 ? (
                      <Text style={styles.exportSummary}>还没有历史对话</Text>
                    ) : (
                      chatSessionStore.sessions.map(s => (
                        <TouchableOpacity
                          key={s.id}
                          activeOpacity={0.7}
                          accessibilityRole="button"
                          style={styles.pickerRow}
                          onPress={() => {
                            setPickedSessionId(s.id);
                            setShowSessionPicker(false);
                          }}>
                          <Text numberOfLines={1} style={styles.pickerRowTitle}>
                            {s.title}
                          </Text>
                          {pickedSessionId === s.id ? (
                            <Icon
                              source="check"
                              size={18}
                              color={theme.colors.primary}
                            />
                          ) : null}
                        </TouchableOpacity>
                      ))
                    )}
                  </Sheet.ScrollView>
                </Sheet>

                {/* 旧版会话文件导出（保留；同样改真磨砂玻璃） */}
                <SurfaceCard
                  forceFrosted
                  blur
                  blurAmount={50}
                  blurRounds={6}
                  tintOpacity={0.8}
                  elevation={0}
                  radius={cardRadius()}
                  style={styles.glassPanel}>
                  <View style={styles.glassPanelInner}>
                    <Text style={styles.exportHeaderTitle}>
                      {l10n.settings.exportOptions}
                    </Text>
                    <View style={styles.settingItemContainer}>
                      {/* Legacy Export */}
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <View style={styles.labelWithIconContainer}>
                            <ShareIcon
                              width={20}
                              height={20}
                              style={styles.settingIcon}
                              stroke={theme.colors.onSurface}
                            />
                            <Text
                              variant="titleMedium"
                              style={styles.textLabel}>
                              {l10n.settings.exportLegacyChats}
                            </Text>
                          </View>
                          <Text
                            variant="labelSmall"
                            style={styles.textDescription}>
                            {l10n.settings.exportLegacyChatsDescription}
                          </Text>
                        </View>
                        <Button
                          mode="text"
                          textColor={theme.colors.primary}
                          onPress={async () => {
                            try {
                              await exportLegacyChatSessions();
                            } catch {
                              Alert.alert(
                                'Export Error',
                                'Failed to export legacy chat sessions. The file may not exist.',
                              );
                            }
                          }}
                          style={[
                            glassButton(theme, 'outlined'),
                            styles.menuButton,
                          ]}>
                          {l10n.settings.exportButton}
                        </Button>
                      </View>
                    </View>
                  </View>
                </SurfaceCard>

                {/* Cache & Storage Settings - iOS only (for Shortcuts) */}
                {Platform.OS === 'ios' &&
                  renderGroupTitle(l10n.settings.cacheStorageTitle)}
                {Platform.OS === 'ios' && (
                  <SurfaceCard
                    scaleOnAnyTouch
                    paper
                    elevation={0}
                    style={styles.card}>
                    <Card.Content style={styles.cardContent}>
                      <View style={styles.settingItemContainer}>
                        {/* Clear Shortcuts Caches */}
                        <View style={styles.switchContainer}>
                          <View style={styles.textContainer}>
                            <Text
                              variant="titleMedium"
                              style={styles.textLabel}>
                              {l10n.settings.clearPalCaches}
                            </Text>
                            <Text
                              variant="labelSmall"
                              style={styles.textDescription}>
                              {l10n.settings.clearPalCachesDescription}
                            </Text>
                          </View>
                          <Button
                            mode="outlined"
                            onPress={async () => {
                              try {
                                const cacheInfo = await getSessionCacheInfo();

                                if (cacheInfo.fileCount === 0) {
                                  Alert.alert(
                                    l10n.settings.clearPalCaches,
                                    l10n.settings.noCachesToClear,
                                  );
                                  return;
                                }

                                const formattedSize = formatBytes(
                                  cacheInfo.totalSizeBytes,
                                );
                                const confirmMessage = t(
                                  l10n.settings.clearCachesConfirmMessage,
                                  {
                                    fileCount: cacheInfo.fileCount.toString(),
                                    size: formattedSize,
                                  },
                                );

                                Alert.alert(
                                  l10n.settings.clearCachesConfirmTitle,
                                  confirmMessage,
                                  [
                                    {
                                      text: l10n.common.cancel,
                                      style: 'cancel',
                                    },
                                    {
                                      text: l10n.settings.clearCachesButton,
                                      style: 'destructive',
                                      onPress: async () => {
                                        try {
                                          const deletedCount =
                                            await clearAllSessionCaches();
                                          const successMessage = t(
                                            l10n.settings.clearCachesSuccess,
                                            {count: deletedCount.toString()},
                                          );
                                          Alert.alert(
                                            l10n.settings.clearPalCaches,
                                            successMessage,
                                          );
                                        } catch (error) {
                                          console.error(
                                            'Failed to clear caches:',
                                            error,
                                          );
                                          Alert.alert(
                                            l10n.settings.clearPalCaches,
                                            l10n.settings.clearCachesError,
                                          );
                                        }
                                      },
                                    },
                                  ],
                                );
                              } catch (error) {
                                console.error(
                                  'Failed to get cache info:',
                                  error,
                                );
                                Alert.alert(
                                  l10n.settings.clearPalCaches,
                                  l10n.settings.clearCachesError,
                                );
                              }
                            }}
                            style={[
                              {borderWidth: 1, borderColor: buttonRing(theme)},
                              styles.menuButton,
                            ]}>
                            {l10n.settings.clearCachesButton}
                          </Button>
                        </View>
                      </View>
                    </Card.Content>
                  </SurfaceCard>
                )}
              </>
            )}
            {/* 布局 */}
            {subPage === 'layout' && (
              <>
                <SurfaceCard
                  scaleOnAnyTouch
                  paper
                  elevation={0}
                  style={styles.card}>
                  <Card.Title title="首页快捷卡片" />
                  <Card.Content style={styles.cardContent}>
                    <View style={styles.settingItemContainer}>
                      <View style={styles.switchContainer}>
                        <View style={styles.textContainer}>
                          <View style={styles.labelWithIconContainer}>
                            <ShareIcon
                              width={20}
                              height={20}
                              style={styles.settingIcon}
                              stroke={theme.colors.onSurface}
                            />
                            <Text
                              variant="titleMedium"
                              style={styles.textLabel}>
                              主页显示「模型扩展坞」
                            </Text>
                          </View>
                          <Text
                            variant="labelSmall"
                            style={styles.textDescription}>
                            开启后，主页「快捷入口」下的两张卡片（含小标题）都会显示；关闭则整块隐藏
                          </Text>
                        </View>
                        <Switch
                          value={uiStore.showDownloadEntry}
                          onValueChange={v => uiStore.setShowDownloadEntry(v)}
                        />
                      </View>
                    </View>
                  </Card.Content>
                </SurfaceCard>
              </>
            )}
          </KeyboardAwareScrollView>
        </TouchableWithoutFeedback>
      </Reanimated.View>
      <HFTokenSheet
        isVisible={showHfTokenDialog}
        onDismiss={() => setShowHfTokenDialog(false)}
        onSave={() => setShowHfTokenDialog(false)}
      />
      <RemoteModelSheet
        isVisible={showRemoteModelSheet}
        onDismiss={() => setShowRemoteModelSheet(false)}
      />
      <SearchProviderKeySheet
        isVisible={showSearchKeySheet}
        providerId={activeSearchProviderId}
        providerLabel={activeSearchProvider?.label ?? activeSearchProviderId}
        onDismiss={() => setShowSearchKeySheet(false)}
      />
      {showAuthSheet && (
        <AuthSheet
          isVisible={showAuthSheet}
          onClose={() => {
            setShowAuthSheet(false);
            if (!authService.isAuthenticated) {
              purchaseStore.cancelLinkRequest();
            }
          }}
        />
      )}

      {/* 界面风格选择器：通用 Popover 组件 */}
      <Popover
        visible={showStylePicker}
        onClose={closeStylePicker}
        anchorPosition={styleAnchor}
        popoverWidth={200}>
        {STYLE_OPTIONS.map(opt => {
          const active = uiStore.themeStyle === opt.value;
          return (
            <TouchableOpacity
              key={opt.value}
              testID={`style-option-${opt.value}`}
              style={[styles.langItem, active && styles.sheetItemActive]}
              onPress={() => {
                // 只在「用户手动、且当前不是液态玻璃」时弹风险提醒。
                if (
                  opt.value === 'liquid-glass' &&
                  uiStore.themeStyle !== 'liquid-glass'
                ) {
                  // Popover 是 RN 原生 Modal，会盖在 Portal 弹窗之上：
                  // 先收起选择器，等它卸载完再弹确认框。
                  closeStylePicker();
                  liquidGlassWarningTimer.current = setTimeout(() => {
                    setShowLiquidGlassWarning(true);
                  }, 350);
                  return;
                }
                uiStore.setThemeStyle(opt.value);
                closeStylePicker();
              }}
              accessibilityRole="button">
              <Text style={styles.langItemLabel}>{opt.label}</Text>
              {active && (
                <Icon source="check" size={18} color={theme.colors.secondary} />
              )}
            </TouchableOpacity>
          );
        })}
      </Popover>

      {/* 手动切换「液态玻璃」前的性能风险提醒（2026-11-15）。
          默认主题是 MIUIX 磨砂，只有用户主动选液态玻璃才会走到这里。 */}
      <Dialog
        testID="liquid-glass-warning-dialog"
        visible={showLiquidGlassWarning}
        onDismiss={() => setShowLiquidGlassWarning(false)}
        title="切换到液态玻璃？"
        style={{width: '74%', maxWidth: 380}}
        titleStyle={{marginTop: 50}}
        contentStyle={{paddingHorizontal: 22, paddingVertical: 8}}
        actionButtonStyle={{minWidth: 104, minHeight: 42}}
        actions={[
          {
            label: '取消',
            mode: 'text',
            onPress: () => setShowLiquidGlassWarning(false),
          },
          {
            label: '仍然切换',
            mode: 'contained',
            onPress: () => {
              uiStore.setThemeStyle('liquid-glass');
              setShowLiquidGlassWarning(false);
            },
          },
        ]}>
        <Text
          style={[styles.textDescription, {lineHeight: 20, marginTop: 0}]}>
          液态玻璃实时渲染、更耗性能，低配机型可能卡顿。随时可改回。
        </Text>
      </Dialog>

      {/* 界面语言选择器：贴在「界面语言」那行下拉箭头正下方的小面板，列表可翻页 */}
      <Modal
        visible={showLanguagePicker}
        transparent
        statusBarTranslucent
        animationType="none"
        onRequestClose={closeLanguagePicker}>
        <TouchableWithoutFeedback onPress={closeLanguagePicker}>
          <View style={styles.langSheetOverlay}>
            <TouchableWithoutFeedback>
              <Animated.View
                style={[
                  styles.langSheet,
                  // 量出来的锚点：右上角对齐那一行的右沿、顶在它正下方
                  langAnchor
                    ? {top: langAnchor.top, right: langAnchor.right}
                    : null,
                  {
                    opacity: langPicker.anim,
                    // 只有 MIUIX 风格才带这个「弹出来」的缩放；标准风格时
                    // anim 直接是 1，视觉上等于没有动画。
                    transform: [
                      {
                        scale: langPicker.anim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.9, 1],
                        }),
                      },
                    ],
                  },
                ]}>
                <SurfaceCard
                  scaleOnAnyTouch
                  style={styles.langSheetSurface}
                  glassType="regular"
                  tint={dialogGlassTint(theme)}
                  tintOpacity={0.34}
                  blur
                  blurAmount={40}
                  blurRounds={4}
                  forceFrosted>
                  <Animated.ScrollView
                    style={styles.langSheetScroll}
                    showsVerticalScrollIndicator={false}
                    bounces={false}
                    scrollEventThrottle={16}
                    onScroll={Animated.event(
                      [{nativeEvent: {contentOffset: {y: langScrollY}}}],
                      {useNativeDriver: true},
                    )}
                    onScrollBeginDrag={showLangIndicator}
                    onScrollEndDrag={hideLangIndicator}
                    onMomentumScrollEnd={hideLangIndicator}
                    onContentSizeChange={(_w, h) =>
                      setLangScroll(prev => ({...prev, content: h}))
                    }
                    onLayout={e => {
                      const h = e.nativeEvent?.layout?.height;
                      if (h != null) {
                        setLangScroll(prev => ({...prev, view: h}));
                      }
                    }}>
                    {languageOptions.map(opt => {
                      const active = uiStore.language === opt.value;
                      return (
                        <TouchableOpacity
                          key={opt.value}
                          testID={`language-option-${opt.value}`}
                          style={[
                            styles.langItem,
                            active && styles.sheetItemActive,
                          ]}
                          onPress={() => {
                            uiStore.setLanguage(opt.value as AvailableLanguage);
                            closeLanguagePicker();
                          }}
                          accessibilityRole="button">
                          <Text style={styles.langItemLabel}>{opt.label}</Text>
                          {active && (
                            <Icon
                              source="check"
                              size={18}
                              color={theme.colors.secondary}
                            />
                          )}
                        </TouchableOpacity>
                      );
                    })}
                  </Animated.ScrollView>

                  {/* 划动时出现在右侧的指示标：淡入 → 跟随滚动 → 松手后淡出 */}
                  {langIndicatorHeight > 0 ? (
                    <Animated.View
                      pointerEvents="none"
                      style={[
                        styles.langIndicator,
                        {
                          height: langIndicatorHeight,
                          opacity: langIndicatorOpacity,
                          transform: [
                            {
                              translateY: Animated.multiply(
                                langScrollY,
                                (langScroll.view - langIndicatorHeight) /
                                  Math.max(
                                    1,
                                    langScroll.content - langScroll.view,
                                  ),
                              ),
                            },
                          ],
                        },
                      ]}
                    />
                  ) : null}
                </SurfaceCard>
              </Animated.View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>

      {/* 关键色选择器：右上角小面板（与语言/风格同款） */}
      <Modal
        visible={showKeyColorPicker}
        transparent
        statusBarTranslucent
        animationType="none"
        onRequestClose={closeKeyColorPicker}>
        <TouchableWithoutFeedback onPress={closeKeyColorPicker}>
          <View style={styles.langSheetOverlay}>
            <TouchableWithoutFeedback>
              <Animated.View
                style={[
                  styles.langSheet,
                  keyColorAnchor
                    ? {top: keyColorAnchor.top, right: keyColorAnchor.right}
                    : null,
                  {
                    opacity: keyColorPicker.anim,
                    transform: [
                      {
                        scale: keyColorPicker.anim.interpolate({
                          inputRange: [0, 1],
                          outputRange: [0.9, 1],
                        }),
                      },
                    ],
                  },
                ]}>
                <SurfaceCard
                  scaleOnAnyTouch
                  style={styles.langSheetSurface}
                  glassType="regular"
                  tint={dialogGlassTint(theme)}
                  tintOpacity={0.34}
                  blur
                  blurAmount={40}
                  blurRounds={4}
                  forceFrosted>
                  <KeyboardAwareScrollView
                    style={styles.langSheetScroll}
                    showsVerticalScrollIndicator={false}
                    bounces={false}>
                    {KEY_COLORS.map(opt => {
                      const active = uiStore.keyColor === opt.value;
                      return (
                        <TouchableOpacity
                          key={opt.label}
                          testID={`key-color-${opt.label}`}
                          style={[
                            styles.langItem,
                            active && styles.sheetItemActive,
                          ]}
                          onPress={() => {
                            uiStore.setKeyColor(opt.value);
                            closeKeyColorPicker();
                          }}
                          accessibilityRole="button">
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                            }}>
                            <View
                              style={{
                                width: 14,
                                height: 14,
                                borderRadius: 7,
                                marginRight: 8,
                                backgroundColor:
                                  opt.value ?? theme.colors.secondary,
                              }}
                            />
                            <Text style={styles.langItemLabel}>
                              {opt.label}
                            </Text>
                          </View>
                          {active && (
                            <Icon
                              source="check"
                              size={18}
                              color={theme.colors.secondary}
                            />
                          )}
                        </TouchableOpacity>
                      );
                    })}
                  </KeyboardAwareScrollView>
                </SurfaceCard>
              </Animated.View>
            </TouchableWithoutFeedback>
          </View>
        </TouchableWithoutFeedback>
      </Modal>

      {/* 官网更新：APK 下载进度（可取消）。放在最后，盖住所有选择器面板 */}
      <Modal
        visible={updateDownloading !== null}
        transparent
        animationType="fade"
        statusBarTranslucent
        onRequestClose={cancelActiveApkDownload}>
        <View style={styles.updateOverlay}>
          <SurfaceCard
            scaleOnAnyTouch
            radius={22}
            blur
            style={styles.updateDialog}
            contentStyle={styles.updateDialogInner}>
            <Text style={styles.updateDialogTitle}>正在下载安装包</Text>
            <Text style={styles.updateDialogPercent}>
              {Math.round(updateProgress.ratio * 100)}%
            </Text>
            <View style={styles.updateProgressTrack}>
              <View
                style={[
                  styles.updateProgressFill,
                  {
                    width: `${Math.max(
                      updateProgress.ratio > 0 ? 2 : 0,
                      updateProgress.ratio * 100,
                    )}%`,
                  },
                ]}
              />
            </View>
            <Text style={styles.updateDialogMeta}>
              {(updateProgress.bytesWritten / 1024 / 1024).toFixed(1)} MB
              {updateProgress.contentLength > 0
                ? ` / ${(updateProgress.contentLength / 1024 / 1024).toFixed(1)} MB`
                : ''}
              {updateDownloading?.version
                ? ` · v${updateDownloading.version}`
                : ''}
            </Text>
            <Button
              mode="text"
              textColor={theme.colors.primary}
              onPress={cancelActiveApkDownload}
              style={styles.updateCancelButton}>
              取消下载
            </Button>
          </SurfaceCard>
        </View>
      </Modal>
    </SafeAreaView>
  );
});
