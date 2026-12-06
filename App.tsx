// 全局动画总开关（各组件自己判断并跳过动画）

import * as React from 'react';
import {useEffect} from 'react';
import {
  Appearance,
  AppState,
  Dimensions,
  BackHandler,
  Animated,
  Easing as RNEasing,
  PanResponder,
  Platform,
  StyleSheet,
  StatusBar,
  Text,
  TouchableOpacity,
  UIManager,
  View,
  LogBox,
  Image,
  StyleProp,
  ViewStyle,
} from 'react-native';

// 底部胶囊「整栏」按压缩放：模块级共享值，任一 tab 按下时整条胶囊一起放大。
const BAR_PRESS_SCALE = new Animated.Value(1);

import {observer} from 'mobx-react';
import {isHydrated} from 'mobx-persist-store';
import {
  DarkTheme,
  DefaultTheme,
  NavigationContainer,
  useNavigation,
} from '@react-navigation/native';
import {Provider as PaperProvider} from 'react-native-paper';
import LinearGradient from 'react-native-linear-gradient';
import {BottomSheetModalProvider} from '@gorhom/bottom-sheet';
import {createDrawerNavigator} from '@react-navigation/drawer';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import {KeyboardProvider} from 'react-native-keyboard-controller';
import Icon from 'react-native-vector-icons/MaterialCommunityIcons';
import {BackButton} from './src/components/BackButton';
import {SceneEnterShell} from './src/components/SceneEnterShell';
import {GestureHandlerRootView} from 'react-native-gesture-handler';
import Reanimated, {
  cancelAnimation,
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';

import {
  purchaseStore,
  ttsStore,
  uiStore,
  superResStore,
  modelStore,
  userStore,
} from './src/store';
import {useTheme} from './src/hooks';
// SplashMark（黄色气泡占位图）已弃用：开屏改用真 launcher 图标，见 HydrationHold。
import {useDeepLinking} from './src/hooks/useDeepLinking';
import {
  clearJPushNotifications,
  consumeOpenedNotification,
  drainArrivedNotifications,
  initializeJPush,
} from './src/services/push/jpush';
import {notificationsStore} from './src/store/NotificationsStore';
import {syncProfileSilently} from './src/services/cloudbase/profileSync';
import {recordCurrentVersion} from './src/services/versionHistory';
import {ICON3D} from './src/assets/icons3d';
import type {ImageSourcePropType} from 'react-native';
import {refreshWallpaperBlurCache} from './src/services/wallpaperBlur';
import {getBootScheme, writeBootScheme} from './src/services/bootTheme';
import {installDiagnosticCapture} from './src/utils/diagnosticLog';
import {requestNotificationPermissionOnce} from './src/utils/androidPermission';
// MIUIX 半透明「纯磨砂」独立开关：走已验证可用的原生桥下发，
// 绕开从未生效的 codegen prop flatFrost。见 utils/pureFrost.ts。
import {startPureFrostSync} from './src/utils/pureFrost';
import {Theme} from './src/utils/types';
import {
  ADD_BUTTON_GAP,
  ADD_BUTTON_SIDE,
  HEADER_EXTRA,
  HEADER_HEIGHT,
  HEADER_ICON_SIZE,
  HEADER_MODULE_SIZE,
  HEADER_TITLE_SIZE,
  HEADER_TITLE_WEIGHT,
  headerBg,
  frostedSurface,
  pillSolidBg,
  solidCardMode,
  solidModuleBg,
  solidOutline,
  headerBottomRadius,
  headerModuleRadius,
  PILL_BAR_BOTTOM,
  PILL_BAR_HEIGHT,
  PILL_BAR_SIDE,
  pillRadius,
} from './src/theme/cards';
// 动画参数（时长/缓动/弹簧/位移比例）—— 数值取自 BAVoice，只影响动画
import {
  BEZIER,
  OFFSET,
  PAGER,
  SCENE_TRACK,
  SPRING_DAMPED_DRAG,
  SPRING_LIQUID_INDICATOR,
  SPRING_TAB_INDICATOR_BOUNCE,
  SPRING_PAGER_SNAP,
  SPRING_TAB_ICON,
  SPRING_PRESS,
  LIQUID,
  TAB_STATE,
  TRANSITION,
} from './src/theme/motion';

import {l10n, initLocale} from './src/locales';
import {L10nContext} from './src/utils';
import {ROUTES} from './src/utils/navigationConstants';
import {getCurrentPageBackground} from './src/theme/pageBackgrounds';
import {headerTranslucent} from './src/theme/cards';
import {FrostedWallpaper} from './src/components/FrostedWallpaper';
import {GlassSurface, SurfaceCard} from './src/components/GlassSurface';
import {miuixMaterialMode} from './src/theme/frosted';
import {
  PAGE_FADE,
  PageFadeProgressContext,
  usePageFade,
  usePinnedTopBarStyle,
} from './src/components/PageFade';
import {GlassSheen} from './src/components/GlassSheen';
import {DisclaimerGate} from './src/components/DisclaimerGate';
import {LEGAL_TITLE, LEGAL_VERSION} from './src/content/legal';
import {
  fabMenuOpen,
  setFabMenuOpen,
} from './src/screens/ModelsScreen/FABGroup/FABGroup';
import {
  ScreenActiveProvider,
  ScreenActiveProviderDeferred,
  SuppressInitialProvider,
} from './src/utils/ScreenActive';

import {
  SidebarContent,
  ModelsHeaderRight,
  PalHeaderRight,
  HeaderLeft,
  AppWithMigration,
  TTSSetupSheet,
  TTSErrorDialog,
  DownloadOverlay,
  HubRunSheetHost,
  QQGroupModal,
} from './src/components';
import {QQIcon} from './src/assets/icons';
import {MarkdownProvider} from './src/components/MarkdownView';
import {
  AutomationBridge,
  BenchmarkRunnerScreen,
  fakeStore,
} from './src/__automation__';
import {
  ChatScreen,
  HomeScreen,
  ModelsScreen,
  SettingsScreen,
  DownloadManagementScreen,
  BenchmarkScreen,
  AboutScreen,
  AccountProfileScreen,
  NotificationsScreen,
  NotificationDetailScreen,
  UserGuideScreen,
  UserGuideDetailScreen,
  TermsScreen,
  PersonalInfoScreen,
  VisionScreen,
  VisionModelsScreen,
  ImageGenScreen,
  ImageEnhanceScreen,
  VoiceScreen,
  VoiceChangeScreen,
  VoiceCloneScreen,
  GptSovitsScreen,

  // Dev tools screen. Only available in debug mode.
  DevToolsScreen,
} from './src/screens';
import PalsScreen from './src/screens/PalsScreen';
import MoreScreen, {MoreKey} from './src/screens/MoreScreen';
import ModelDockScreen from './src/screens/ModelDockScreen';
import DiskInferScreen from './src/screens/DiskInferScreen';
import QqBotScreen from './src/screens/QqBotScreen';
import QqBotLiteScreen from './src/screens/QqBotLiteScreen';
import DockChatScreen from './src/screens/DockChatScreen';
import {ModelDockKeysScreen, ModelDockEnginesScreen} from './src/screens';
import ProfileScreen from './src/screens/ProfileScreen';
import {tabIconSmall} from './src/assets/tabicons/tabIconsSmall';
import {tabIconDark} from './src/assets/tabicons/tabIconsDark';
import {
  MOTION_ENABLED,
  motionTiming,
  motionSpring,
} from './src/utils/disableMotion';

// Check if app is in debug mode
// （抽屉里的调试入口已改为面向用户的「问题反馈」，不再需要 __DEV__ 门控）

/**
 * 双槽位「滑动翻页」总开关。
 *
 * false = 关闭整条翻页路径：
 *   · 内容区 / 底栏胶囊都不接管滑动切换手势
 *   · 切 Tab 变成直接换页（一次状态提交），不跑两页位移
 *   · 换页后仍会重播目标页的入场动画（Entrance 淡入 + 上移）
 *
 * 关闭原因：双槽位翻页的状态机边界情况太多 —— 切后台、手势被系统打断、
 * 动画收尾期并发写入、二级页与翻页同时发生……任何一个没处理干净，
 * 表现都是「两页并排 / 内容重叠 / 露白」。几何不变量
 * `back - cur === 屏宽` 本身成立，问题全在状态耦合上。
 *
 * 整套实现（startFlip / animateFlip / settleFlip / 手势 / 闸门）都保留着，
 * 想恢复时把它改成 true 即可，不需要重写。
 */
const FLIP_ENABLED = false;

// react-native-iap 在没有 Play Store / 未登录的设备上会 console.error
// （getAvailablePurchases 抛 service-disconnected）。这是预期情况，
// 不需要在开发时弹 LogBox；release 版本本来也不显示。
LogBox.ignoreLogs(['[RN-IAP]']);

// 开启 Android 布局动画（页面切换轻量动画，120ms 极短不卡手）
if (
  Platform.OS === 'android' &&
  UIManager.setLayoutAnimationEnabledExperimental
) {
  UIManager.setLayoutAnimationEnabledExperimental(true);
}

if (__E2E__) {
  fakeStore.restore();
}

const Drawer = createDrawerNavigator();

const screenWidth = Dimensions.get('window').width;

// 液态玻璃：按需加载原生玻璃库（@sbaiahmed1/react-native-blur）。
// 放在 lazy require 里，这样默认的「MIUIX/标准」风格完全不受影响；
// 万一原生模块加载失败，返回 null，自动回退到磨砂半透明。
//
// 用 LiquidGlassView 而不是手搓 BlurView：
//   · Android 13+ → 库自带的原生「液态玻璃」
//     （Android 端是 AGSL 着色器：折射 + 色散 + 模糊，就是 iOS 26/27 那套）
//   · Android 13 以下 → **不跑原生模糊**，统一走磨砂（见下面说明）
/**
 * 取「原生液态玻璃」组件；**取不到就返回 null**（调用方回退到磨砂实底）。
 *
 * 只有 Android 13+（API 33）才有原生 AGSL 液态玻璃（RuntimeShader 做折射+色散+模糊）。
 * 更低版本**一律不跑任何原生模糊**，统一走磨砂（半透明 tint + 高光描边）：
 *   · API 29 的原生模糊走 RenderScript（CPU），一屏多个玻璃视图必然掉帧；
 *   · 磨砂在纯色/壁纸背景下的观感差异很小，代价却接近 0。
 */
let _glassComponent: any = null;
const getGlassComponent = (): any => {
  if (_glassComponent === null) {
    try {
      const ver = Number.parseInt(String(Platform.Version), 10);
      if (ver < 33) {
        _glassComponent = false;
      } else {
        const lib = require('@sbaiahmed1/react-native-blur');
        _glassComponent = lib.LiquidGlassView;
      }
    } catch {
      _glassComponent = false;
    }
  }
  return _glassComponent || null;
};

/**
 * 低版本 Android 走 BlurView 时的性能参数。
 *
 * 背景（读 qmdeve BlurViewGroup 的原生实现得出的）：
 *   · blurAmount  → 映射成模糊半径 radius = amount（0~100）
 *   · blurRounds  → 原生 box-blur 的「遍数」，每遍都是一次完整位图遍历，
 *                   所以它是 CPU 成本的直接乘数。库默认 5 遍。
 *   · downsample  → 库内部写死 8 倍降采样（这块已经很省了）
 *
 * 延迟的真正大头是 blurRounds=5 —— 5 遍全图遍历在低端机上算不完，
 * 帧就掉了，表现为「玻璃里的内容慢一拍」。降到 2 遍：
 *   · CPU 成本直接降到 2/5
 *   · 视觉上仍然足够柔和（叠 5 遍只是为了更接近高斯，2 遍肉眼差别很小）
 *
 * blurAmount 也从库默认的 70 降到 26：半径越大，每遍要摸的邻域越大。
 */
// ⚠️ 这两个常量已随「Android 13 以下不跑原生模糊」的策略一起废弃：
// 低版本统一走磨砂（半透明 tint + 高光描边），不再需要调模糊半径和遍数。

/**
 * 悬浮胶囊栏的外壳。
 *
 * 2026-11-06：MIUIX 的**两种磨砂状态**都要和页面卡片同源同观感 ——
 *   关磨砂 → 不透明磨砂板；开磨砂 → 半透明磨砂玻璃。
 * 之前底栏走原生 AGSL LiquidGlass / 普通 View，材质改动完全没覆盖到它
 * （用户反馈「你没有更改底部的胶囊栏」）。
 *
 * ⚠️ 液态玻璃 / 标准仍渲染原来的普通 View，逐字零变化；只有 MIUIX
 * 才换 GlassSurface，避免把其它两支的观感和手势带偏。
 */
const PillBarShell: React.FC<{
  style: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}> = observer(({style, children}) =>
  miuixMaterialMode() ? (
    <GlassSurface style={style} radius={pillRadius()} materialLevel="thin">
      {children}
    </GlassSurface>
  ) : (
    <View style={style}>{children}</View>
  ),
);

// 底部 Tab 样式（liquidGlass = 液态玻璃底栏）
// ⚠️ 形参保留但当前无使用点（玻璃分支的判断都在组件层做），
// 加下划线前缀满足 no-unused-vars；调用方仍传第二参，勿删签名。
const createTabStyles = (theme: Theme, _liquidGlass: boolean) => {
  return StyleSheet.create({
    tabContainer: {
      flex: 1,
      // 透明：壁纸由 App 根层的 ImageBackground 提供，四个 Tab 共用同一张
      backgroundColor: 'transparent',
    },
    // 顶部栏：整条填满左右，底色铺到屏幕最上沿（含系统状态栏那一段）
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      height: HEADER_HEIGHT,
      // 玻璃风格下半透明（透出壁纸），其他风格回落成原来的 surface 实底
      backgroundColor: headerTranslucent(theme, headerBg(theme)),
      marginBottom: 10,
      borderBottomLeftRadius: headerBottomRadius(),
      borderBottomRightRadius: headerBottomRadius(),
      // 「光效」开启时流动光带要在顶栏里被裁住
      overflow: 'hidden',
    },
    headerTitle: {
      fontSize: HEADER_TITLE_SIZE,
      fontWeight: HEADER_TITLE_WEIGHT,
      color: theme.colors.onSurface,
      letterSpacing: 0.2,
    },
    headerSpacer: {
      flex: 1,
    },
    // 侧边栏入口（只在「我的」页出现），跟右边的设置按钮同款模块
    headerMenu: {
      marginRight: 10,
    },
    /**
     * 顶栏的「侧边栏 / 通知 / 设置」三个按钮：交给 SurfaceCard 渲染成液态玻璃。
     *
     * 尺寸/圆角与原来的实底模块按钮完全一致（46×46、圆角 13），
     * 只是不再画实底 + 描边 —— 那层底色交给玻璃（非玻璃风格下
     * SurfaceCard 会回退成实底卡片，视觉不塌）。
     */
    headerActionGlass: {
      width: HEADER_MODULE_SIZE,
      height: HEADER_MODULE_SIZE,
    },
    /**
     * 实底模式（MIUIX 关磨砂，浅色深色通用）下的顶栏圆角按钮：
     * 比顶栏亮一档的实底 + 一圈极淡描边。
     *
     * 之前这里没有 backgroundColor，全靠 SurfaceCard 的兜底补纯白，
     * 于是变成一块没有轮廓的「白色小方格」贴在灰顶栏上（用户反馈）。
     * 显式给底色后兜底不再触发，描边负责把边界画清楚。
     */
    headerActionSolid: solidCardMode()
      ? {
          backgroundColor: solidModuleBg(theme),
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: solidOutline(theme),
        }
      : {},
    /** 玻璃按钮的内容层：撑满后居中，否则图标会贴左上 */
    headerActionContent: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
    },
    /**
     * 铃铛按钮的未读小红点：贴在按钮左上角内侧。
     * SurfaceCard 带 overflow hidden，按钮是 46×46 / 圆角 13，
     * 偏移取 5（而非 3）才能让 9×9 的红点完整落在圆角内不被削角；
     * 白描边保证浅/深两种底色下都看得见。
     */
    headerUnreadDot: {
      position: 'absolute',
      top: 5,
      left: 5,
      width: 9,
      height: 9,
      borderRadius: 4.5,
      backgroundColor: '#FF3B30',
      borderWidth: 1.5,
      borderColor: '#FFFFFF',
      zIndex: 3,
    },
    headerRight: {
      paddingHorizontal: 10,
      paddingVertical: 6,
    },
    tabContent: {
      flex: 1,
    },
    // 翻页槽位：铺满整个内容区。必须绝对定位 —— 否则两个页面会纵向排下来。
    // 备用槽不用 display:none，就停在屏幕外（translateX = ±屏宽）：
    // 布局已经算好，翻页时只改 transform，成本几乎为零。
    pageSlot: {
      ...StyleSheet.absoluteFillObject,
    },
    // 悬浮胶囊栏：定位交给外层的 float / dock 两层壳，本体只负责外观
    // 与页面卡片同档玻璃：色调 #F1F2F7 / #1C2027，alpha 0.24，无描边
    // 实底模式(MIUIX 关磨砂，浅色深色通用)：改不透明实底，见 pillSolidBg。
    pillBar: {
      flexDirection: 'row',
      height: PILL_BAR_HEIGHT,
      backgroundColor:
        pillSolidBg(theme) ??
        (theme.dark ? 'rgba(28, 32, 39, 0.24)' : 'rgba(241, 242, 247, 0.24)'),
      borderRadius: pillRadius(),
      // 实底模式：纯白/深色胶囊压在近白页面上也要有轮廓，别和背景糊在一起
      borderWidth: pillSolidBg(theme) ? StyleSheet.hairlineWidth : 0,
      borderColor: pillSolidBg(theme) ? solidOutline(theme) : 'transparent',
      paddingVertical: 3,
      paddingHorizontal: 6,
      elevation: 0,
      shadowOpacity: 0,
      overflow: 'hidden',
    },
    // 悬浮胶囊栏：绝对定位浮在内容之上，四周内容照常滚动显示
    pillBarLayer: {
      position: 'absolute',
      left: PILL_BAR_SIDE,
      right: PILL_BAR_SIDE,
      bottom: PILL_BAR_BOTTOM,
    },
    // 模型页专用：右侧让位给「添加模型」按钮，左侧再往左收 16。
    // 按钮宽度现在 = PILL_BAR_HEIGHT（和按钮自身高度、胶囊栏高度同一个值），
    // 所以这里也必须用 PILL_BAR_HEIGHT 算，否则右边界会少算 8dp、和按钮叠在一起。
    pillBarShifted: {
      left: PILL_BAR_SIDE - 16,
      right: ADD_BUTTON_SIDE + PILL_BAR_HEIGHT + ADD_BUTTON_GAP,
    },
    // 顶部高光：不要用实线。
    // 胶囊两端是圆角，直线不跟着弯，在高分屏上会看成一条突兀的白线。
    // 这里只留一个空容器，真正的柔光由里面两端渐隐的 LinearGradient 画。
    pillBarHighlight: {
      position: 'absolute',
      top: 1,
      left: 22,
      right: 22,
      height: StyleSheet.hairlineWidth,
      // 真透明底栏不再画白色高光条（否则透明底上会浮一条白线）
      opacity: 0,
    },
    // 底部反光：同样改成柔光，不再用实线
    pillBarHighlightBottom: {
      position: 'absolute',
      bottom: 1,
      left: 34,
      right: 34,
      height: StyleSheet.hairlineWidth,
      opacity: 0,
    },
    // 流动光效的光带样式在 GlassSheen 组件旁的 sheenStyles 里
    // 真·液态玻璃底栏：不设 backgroundColor，让原生模糊透出来，只用 overlayColor 轻微染色
    pillBarGlass: {
      flexDirection: 'row',
      height: PILL_BAR_HEIGHT,
      borderRadius: pillRadius(),
      borderWidth: 0,
      // 卡片已去掉外圈白边，底栏同步不要描边
      borderColor: 'transparent',
      paddingVertical: 3,
      paddingHorizontal: 6,
      overflow: 'hidden',
      // ⚠️ 玻璃底是全透明的，不能开 elevation —— 阴影会画进视图内部，
      // 图标和文字上会出现一层灰影（深色主题下最明显）。
      // 层次感交给 borderColor + 上下高光条，不靠投影。
      elevation: 0,
      shadowOpacity: 0,
    },
    // 4 个 Tab 的容器：撑满胶囊内容区，给滑动指示器提供定位上下文。
    // 指示器和 Tab 同级，指示器 absolute 在本容器内，Tab onLayout 的
    // x/width 也是相对本容器，两边坐标系一致，换算不需要再补偿 padding。
    pillItemsWrap: {
      flex: 1,
      flexDirection: 'row',
    },
    // 选中态胶囊背景（滑动指示器）：绝对定位、宽度由外部按 Tab 测量设定。
    // 圆角用 999 自动收成高度一半，不写死数字，以后调栏高它自己跟着变。
    // 背景色（浅蓝胶囊）由 CustomTabBar 按主题传入，这里只定形状/定位。
    pillIndicator: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      borderRadius: 999,
    },
    pillItem: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 3,
      // 选中态的高亮块由滑动指示器（pillIndicator）画，这里不再铺底色，
      // 否则会和新指示器叠成两层。圆角保留只是兜底，正常看不到。
      borderRadius: (PILL_BAR_HEIGHT - 6) / 2,
    },
    // 选中态不再改背景（交给指示器），只作为「当前项」的标记保留。
    // 图标放大/变色、文字变色都在 PillItem 内部按 isActive 做。
    pillActive: {},
    pillIcon: {
      // 图标容器上限 30px（低端机不放大位图，避免发虚）；放大只走 transform
      width: 30,
      height: 30,
      resizeMode: 'contain',
    },
    pillLabel: {
      fontSize: 9,
      marginTop: 1,
      color: theme.colors.onSurfaceVariant,
    },
    // 二级页顶部栏：磨砂质感（半透明白 + 极细描边，不再用实色圆角块）
    subHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      height: 48,
      paddingHorizontal: 12,
      backgroundColor: theme.dark
        ? 'rgba(28,32,39,0.72)'
        : 'rgba(255,255,255,0.72)',
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: theme.dark
        ? 'rgba(255,255,255,0.10)'
        : 'rgba(11,12,17,0.08)',
      borderBottomLeftRadius: headerBottomRadius(),
      borderBottomRightRadius: headerBottomRadius(),
      overflow: 'hidden',
    },
    subBack: {
      fontSize: 14,
      color: theme.colors.secondary,
      paddingVertical: 4,
      paddingRight: 10,
    },
    subTitle: {
      fontSize: 16,
      fontWeight: '600',
      color: theme.colors.onSurface,
    },
  });
};

// 底部 4 个 Tab 的图标（用户 2026-11-03 提供的黑色实心新图标，base64 内嵌小图）
type TabIcon = string;
// 底部 Tab 图标：浅色用中灰字形；深色用同形反白版
const tabIconsFor = (dark: boolean): Record<TabKey, TabIcon> => {
  const src = dark ? tabIconDark : tabIconSmall;
  return {
    home: src.home,
    models: src.models,
    more: src.more,
    profile: src.profile,
  };
};

// 单个胶囊 Tab：iOS 27 风格的物理弹簧（damping/stiffness 而不是旧式 speed/bounciness）
const PillItem: React.FC<{
  label: string;
  icon: TabIcon;
  isActive: boolean;
  theme: Theme;
  styles: ReturnType<typeof createTabStyles>;
  onPress: () => void;
  /** 按下去时把触点回传出去，用来在胶囊上散开光效 */
  onTouchLight?: (e: any, fallbackLocalX: number) => void;
  /** 布局测量：把自身在胶囊内容区里的 x/width 上报父级，驱动滑动指示器 */
  onMeasure?: (x: number, width: number) => void;
}> = ({
  label,
  icon,
  isActive,
  theme,
  styles,
  onPress,
  onTouchLight,
  onMeasure,
}) => {
  // 记下自己在胶囊里的位置：万一事件里拿不到 pageX，就用它当退路
  const itemBox = React.useRef({x: 0, w: 0});
  // 选中放大 —— 严格用 BAVoice 的 TAB_STATE.selectedScale（1.08）。
  // 初值也必须用同一个数，否则首帧会从 1.1 弹到 1.08，有一跳。
  const activeScale = React.useRef(
    new Animated.Value(isActive ? TAB_STATE.selectedScale : 1),
  ).current;
  // 按下缩放：与全站统一 —— 按住放大、松手回弹。
  const pressScale = React.useRef(new Animated.Value(1)).current;
  // 选中态：文字变深蓝；图标跟着染色（浅色底染成「深蓝偏黑」，深色底染成浅蓝），
  // 未选中时不染色，用图标本身的中灰/白色，保持那套黑色图标原样。
  const activeBlue = theme.dark ? '#6E8BFF' : '#1B3A8B';
  const color = isActive ? activeBlue : theme.colors.onSurfaceVariant;
  // 图标染色只在选中时挂：tintColor 会拿 alpha 当遮罩，实心字形直接被替换成这个颜色。
  // 数值沿用用户确认过的那一版：浅色「深蓝偏黑」、深色中蓝。
  const activeIconTint = theme.dark ? '#3550A0' : '#0E1740';

  React.useEffect(() => {
    // 对齐 BAVoice：TAB_STATE.selectedScale = 1.08（原来是 1.1）。
    // SPRING_TAB_ICON 现为临界阻尼 1.0（DampingRatioNoBouncy）——
    // 之前 0.7 会让 Tab 图标每次选中都弹过头再收回。
    motionSpring(activeScale, {
      toValue: isActive ? TAB_STATE.selectedScale : 1,
      ...SPRING_TAB_ICON,
      useNativeDriver: true,
    }).start();
  }, [activeScale, isActive]);

  const pressIn = () => {
    motionSpring(pressScale, {
      toValue: 1.15,
      // tab 内容放大一圈
      ...SPRING_PRESS,
      useNativeDriver: true,
    }).start();
    // 整条胶囊一起轻微放大
    motionSpring(BAR_PRESS_SCALE, {
      toValue: 1.08,
      ...SPRING_PRESS,
      useNativeDriver: true,
    }).start();
  };
  const pressOut = () => {
    motionSpring(pressScale, {
      toValue: 1,
      ...SPRING_PRESS,
      useNativeDriver: true,
    }).start();
    motionSpring(BAR_PRESS_SCALE, {
      toValue: 1,
      ...SPRING_PRESS,
      useNativeDriver: true,
    }).start();
  };

  return (
    <TouchableOpacity
      style={[styles.pillItem, isActive ? styles.pillActive : null]}
      onPress={onPress}
      onLayout={e => {
        const {x, width} = e.nativeEvent.layout;
        itemBox.current = {x, w: width};
        onMeasure?.(x, width);
      }}
      onPressIn={e => {
        pressIn();
        // 只用来触发散光，不参与图标的任何表现
        onTouchLight?.(e, itemBox.current.x + itemBox.current.w / 2);
      }}
      onPressOut={pressOut}
      accessibilityRole="button"
      accessibilityState={isActive ? {selected: true} : {}}>
      <Animated.View
        style={{alignItems: 'center', transform: [{scale: pressScale}]}}>
        {/* 这一套是用户另外给的「黑色实心」图标，字形已经烤进位图里（浅色中灰、
            深色反白），所以未选中时**不做任何 tint**，原图直出即可；
            只有选中态才用 tintColor 把字形换成深蓝偏黑（深色模式换浅蓝）。 */}
        <Animated.Image
          source={{uri: icon}}
          style={[
            styles.pillIcon,
            isActive ? {tintColor: activeIconTint} : null,
            {transform: [{scale: activeScale}]},
          ]}
        />
        <Text style={[styles.pillLabel, {color}]}>{label}</Text>
      </Animated.View>
    </TouchableOpacity>
  );
};

/**
 * CustomTabBar —— 完全自定义的底部胶囊 Tab 栏（不用 React Navigation 默认 TabBar）。
 *
 * 【为什么不用默认 TabBar】
 *   默认 TabBar 的选中态是「整块变色 + 图标位移」，做不出「一颗胶囊滑过去」的
 *   效果；而且它的 tabBarButton 会拦手势、样式穿透麻烦。这里自己画：
 *   Tab 仍按 flex:1 等宽平分，选中背景是一颗绝对定位的「指示器胶囊」，
 *   垫在图标下面滑。切换时只动 translateX，零布局重排，原生驱动，不卡。
 *
 * 【Android 10 低端机的取舍】
 *   · 不用 @react-native-screens/blur 之类的重型模糊库 —— 它们在新架构 +
 *     低端 GPU 上掉帧明显。玻璃感靠「半透明底 + 高光渐变 + 光带」画出来，
 *     这部分在 MainTabs（LiquidGlass / GlassSheen / TouchLight）。
 *   · 动画只用 transform / opacity，native driver；不动 width/height
 *     （新架构下 Animated 不支持，见 moveIndicator 注释）。
 *
 * 【交互】
 *   · 选中：浅蓝胶囊背景滑过去（LiquidIndicator 弹簧，带轻微过冲），
 *          图标 spring 放大 1.08 倍（BAVoice 的 TAB_STATE.selectedScale）、颜色变深
 *   · 未选中：背景透明、图标原样
 *   · 按下：图标轻微压缩到 0.88，松手弹簧回弹（见 PillItem）
 */

const CustomTabBar: React.FC<{
  tabs: {key: TabKey; label: string; icon: TabIcon}[];
  activeKey: TabKey;
  onSelect: (key: TabKey) => void;
  styles: ReturnType<typeof createTabStyles>;
  /** 选中胶囊的浅蓝背景色（按主题/液态玻璃开关由外部算好传入） */
  indicatorColor: string;
  onTouchLight?: (e: any, fallbackLocalX: number) => void;
  /**
   * 外层的手势水平位移（PanResponder 实时驱动，松手后弹回 0）。
   * 指示器位置 = 基准位置 + panX × (tab间距/屏宽)，实现「跟着手指走」。
   */
  panX?: Animated.Value;
  screenWidth: number;
}> = ({
  tabs,
  activeKey,
  onSelect,
  styles,
  indicatorColor,
  onTouchLight,
  panX,
  screenWidth,
}) => {
  const theme = useTheme();
  // 当前主题是否液态玻璃：决定选中指示器走「真玻璃」还是纯色，动画一律不动
  const liquidGlass = uiStore.themeStyle === 'liquid-glass';
  const tabBoxes = React.useRef<
    Partial<Record<TabKey, {x: number; w: number}>>
  >({});
  // 基准位置：切 Tab 时 200ms ease-in-out 滑到目标 Tab
  const baseX = React.useRef(new Animated.Value(0)).current;
  const indReady = React.useRef(false);
  // 指示器宽度用「百分比 + content-box padding」而不是测量值：「模型」页
  // 底栏右侧要让位给添加按钮（pillBarShifted），bar 变窄、tab 也跟着窄。
  // 用测量值校正不可靠（useEffect 比 onLayout 先跑），实测出现过指示器
  // 留着旧宽度、宽得盖住两三个 tab。百分比相对 wrap，bar 宽窄自动跟随，
  // 从根上不会错；padding 用 content-box 向左右各撑 4dp，视觉上更「托住」
  // 当前项（content-box 下 padding 不计入 width，border-box = 25% + 8）。
  const [tabSpacing, setTabSpacing] = React.useState(0);
  const activeRef = React.useRef(activeKey);
  activeRef.current = activeKey;
  const IND_WIDEN = 8;
  const itemPercent = `${100 / tabs.length}%` as `${number}%`;

  // 手势偏移比例：内容滑一屏（screenWidth）对应指示器滑一个 Tab 间距。
  // 注意是**减**：手指左滑时内容左移（右侧的下一个 Tab 露出来），指示器
  // 应该朝右（下一个 Tab 的方向）走 —— 两者方向相反才是正确的跟手。
  // 之前写成加号，蓝胶囊会和内容同向移动，看起来完全不对。
  const ratio =
    tabSpacing > 0 && screenWidth > 0 ? tabSpacing / screenWidth : 0;
  const indicatorX = React.useMemo(() => {
    if (panX && ratio > 0) {
      return Animated.subtract(baseX, Animated.multiply(panX, ratio));
    }
    return baseX;
  }, [baseX, panX, ratio]);

  const moveIndicator = React.useCallback(
    (key: TabKey, animate: boolean) => {
      let box = tabBoxes.current[key];
      // 兜底：这个 Tab 还没 onLayout（或被原生玻璃视图吞了布局回调）时，
      // 用已测量 Tab 的宽度按等宽估算位置。没有这个兜底，一旦测量不到，
      // 指示器会停在 width=0 / x=0，表现为「只有透明、没有滑动」。
      if (!box) {
        const measured = (Object.keys(tabBoxes.current) as TabKey[])
          .map(k => tabBoxes.current[k])
          .filter(Boolean) as {x: number; w: number}[];
        if (measured.length > 0) {
          const w = measured[0].w;
          const idx = tabs.findIndex(t => t.key === key);
          box = {x: idx * w, w};
        } else {
          return;
        }
      }
      if (box.w > 0) {
        setTabSpacing(box.w);
      }
      if (!animate || !indReady.current) {
        // 首次定位不走动画：避免冷启动时指示器从左边滑进来。
        // 减 IND_WIDEN/2：content-box 下 padding 向右撑，border-box 左缘贴着
        // 布局左缘；不减这 4dp，胶囊整体右偏 4dp，中心对不上图标中心。
        baseX.setValue(box.x - IND_WIDEN / 2);
        indReady.current = true;
        return;
      }
      // 底部胶囊栏选中指示器：保留过冲回弹（用户 2026-11-06 要求加回）。
      // SPRING_TAB_INDICATOR_BOUNCE 是 dampingRatio 0.62 的欠阻尼弹簧，
      // 滑到目标 Tab 时会「冲过头再收回」，就是胶囊指示器的液态回弹。
      // 翻页 / 退出动画照旧不回弹，只有这一处指示器滑动保留 bounce。
      motionSpring(baseX, {
        toValue: box.x - IND_WIDEN / 2,
        ...SPRING_TAB_INDICATOR_BOUNCE,
        useNativeDriver: false,
      }).start();
    },
    [baseX, tabs],
  );

  const onTabMeasure = React.useCallback(
    (key: TabKey, x: number, width: number) => {
      const prev = tabBoxes.current[key];
      tabBoxes.current[key] = {x, w: width};
      if (width > 0) {
        setTabSpacing(width);
      }
      if (key !== activeRef.current) {
        return;
      }
      // 当前 Tab 的位置/宽度变了就重算一次。最典型的场景：切到「模型」页时
      // 底栏右侧要让位给「添加模型」按钮（pillBarShifted），bar 变窄、tab
      // 变窄 —— 而 React 的 useEffect 比 onLayout 先跑，moveIndicator 用的
      // 是旧宽度，指示器就停在错的位置上。这里补一次无动画校正。
      // 只在手势已归位（panX 回到 0）时校正，避免拖拽中途被瞬移打断。
      const boxChanged = !prev || prev.x !== x || prev.w !== width;
      const settled = !panX || (panX as any).__getValue?.() === 0;
      if (!indReady.current || (boxChanged && settled)) {
        moveIndicator(key, false);
      }
    },
    [moveIndicator, panX],
  );

  // 切 Tab → 指示器平滑滑过去。延一帧再算：bar 的宽窄变化
  // （pillBarShifted）要先反映到各 Tab 的 onLayout / tabBoxes，
  // 否则用的是切换前的旧测量值，位置会偏。
  React.useEffect(() => {
    const raf = requestAnimationFrame(() => {
      moveIndicator(activeKey, indReady.current);
    });
    return () => cancelAnimationFrame(raf);
  }, [activeKey, moveIndicator]);

  // 液态拉伸：严格对齐 BAVoice 的 Motion.kt ——
  //     stretch = (1 + distance * 0.18).coerceAtMost(1.18)
  // 其中 distance = |panX| / tabSpacing，即「拖过了几个 Tab 的宽度」。
  //
  // ⚠️ 两个关键点，之前都写错了：
  //   1) 必须是**线性**的：1 + d*0.18。原来写成 travel²*0.18，
  //      拖动前半程几乎不拉伸、后半程突然暴起，液体的连续性断了。
  //   2) 必须**钳到 1.18**。原来没有上限，快速甩动时 travel 可以到 3~4，
  //      胶囊会被拉成一条横贯整栏的细线，完全不是液体的样子。
  //
  // 用 interpolate 的 clamp 实现：在 ±1 个 Tab 距离内线性增长，
  // 超过就锁死在 stretchMax。
  const indicatorScaleX = React.useMemo(() => {
    if (!panX || tabSpacing <= 0) {
      return undefined;
    }
    const travel = Animated.divide(panX, tabSpacing);
    return travel.interpolate({
      inputRange: [-2, -1, 0, 1, 2],
      outputRange: [
        LIQUID.stretchMax,
        1 + LIQUID.stretchPerTab,
        1,
        1 + LIQUID.stretchPerTab,
        LIQUID.stretchMax,
      ],
      extrapolate: 'clamp',
    });
  }, [panX, tabSpacing]);

  return (
    <View style={styles.pillItemsWrap}>
      {/* 指示器垫在图标下面；pointerEvents 关掉，不拦点击 */}
      <Animated.View
        pointerEvents="none"
        style={[
          styles.pillIndicator,
          {
            // 外层只负责尺寸 / 定位 / 滑动；视觉玻璃面交给内层 SurfaceCard
            width: itemPercent,
            paddingHorizontal: IND_WIDEN / 2,
            // content-box：padding 向左右各撑 4dp，不计入 width，
            // 所以 border-box = 一个 tab 宽 + 8，且随 bar 宽窄自适应
            boxSizing: 'content-box',
            overflow: 'hidden' as const,
            transform: [
              {translateX: indicatorX},
              ...(indicatorScaleX ? [{scaleX: indicatorScaleX}] : []),
            ],
          },
        ]}>
        {liquidGlass ? (
          // 真·液态玻璃：Android13+ 走原生 AGSL 折射+模糊，低版本走磨砂 + BlurView 兜底；
          // 背后是壁纸通透，再叠一道顶部高光与一圈玻璃亮边，选中态明显且有镜面反光。
          <SurfaceCard
            backdrop="wallpaper"
            blur
            blurAmount={26}
            blurRounds={5}
            style={[StyleSheet.absoluteFill, {borderRadius: 999}]}>
            <LinearGradient
              colors={
                theme.dark
                  ? [
                      'rgba(255,255,255,0.22)',
                      'rgba(255,255,255,0.06)',
                      'rgba(255,255,255,0)',
                    ]
                  : [
                      'rgba(255,255,255,0.65)',
                      'rgba(255,255,255,0.12)',
                      'rgba(255,255,255,0)',
                    ]
              }
              style={StyleSheet.absoluteFill}
            />
            {/* 玻璃边缘亮边（镜面反射感），独立于全局已关闭的卡片 rim */}
            <View
              style={[
                StyleSheet.absoluteFill,
                {
                  borderRadius: 999,
                  borderWidth: 1,
                  borderColor: theme.dark
                    ? 'rgba(255,255,255,0.18)'
                    : 'rgba(255,255,255,0.45)',
                },
              ]}
            />
          </SurfaceCard>
        ) : (
          <View
            style={[
              StyleSheet.absoluteFill,
              {backgroundColor: indicatorColor, borderRadius: 999},
            ]}
          />
        )}
      </Animated.View>
      {tabs.map(tab => (
        <PillItem
          key={tab.key}
          label={tab.label}
          icon={tab.icon}
          isActive={tab.key === activeKey}
          theme={theme}
          styles={styles}
          onPress={() => onSelect(tab.key)}
          onTouchLight={onTouchLight}
          onMeasure={(x, w) => onTabMeasure(tab.key, x, w)}
        />
      ))}
    </View>
  );
};

/**
 * 触碰光效：手指按到胶囊栏时，从触点向外散开一大片纯白光，逐渐消失。
 *
 * 用 3 个同心圆叠出「径向渐变」的柔和衰减（react-native-linear-gradient
 * 只支持线性，做不出径向），整组只动 scale + opacity，走原生驱动。
 * 父级 overflow:hidden 会把它裁在胶囊里，所以看起来是光在玻璃里扩散。
 */
const TOUCH_LIGHT_R = 240; // 最大扩散半径（dp）—— 放得很大，扫过整个胶囊

const TouchLight: React.FC<{
  x: number;
  dark: boolean;
  onDone: () => void;
}> = ({x, dark, onDone}) => {
  const t = React.useRef(new Animated.Value(0)).current;
  // onDone 放进 ref，避免它变化导致动画重跑
  const doneRef = React.useRef(onDone);
  doneRef.current = onDone;

  React.useEffect(() => {
    // ⚠️ 这里必须去掉 easing。
    //
    // RN 0.82 新架构下：Animated.timing 同时带 easing + useNativeDriver:true
    // 时，驱动层会报
    //   "Interpolation property 'easing' is not supported by native animated module"
    // （E 级警告，出现在 Metro 黄色浮层里）。
    //
    // 替代方案：把「慢起快停」的曲线换成**分段线性**——
    // 前 55% 的时间走完 88% 的进度（快），后 45% 走完剩下 12%（慢收）。
    // 肉眼与原来的 Easing.out(cubic) 几乎无差别，但完全落在原生驱动
    // 支持的能力范围内。总时长仍是 1200ms，观感不变。
    Animated.sequence([
      motionTiming(t, {
        toValue: 0.88,
        duration: 660,
        useNativeDriver: true,
      }),
      motionTiming(t, {
        toValue: 1,
        duration: 540,
        useNativeDriver: true,
      }),
    ]).start(() => doneRef.current());
  }, [t]);

  // 光斑用一张「径向渐变贴图」来画，而不是叠同心圆。
  // 原因：每个圆都是实心硬边，层与层之间必然留台阶，叠多少层都消不掉；
  // 贴图是真正连续的渐变，缩放到 480dp 也不会有分层。
  // 贴图本身是满 alpha 的白，峰值亮度由下面 glow 的 opacity 控制。
  // 注意：胶囊底色已接近纯白（#FAFCFF），白光铺在空白处几乎看不出，
  // 真正显形的是它扫过深色图标和文字、把内容冲淡的那一刻。

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        touchLightStyles.wrap,
        {
          left: x - TOUCH_LIGHT_R,
          opacity: t.interpolate({
            // 前 10% 淡入，后面一路淡出到底，尾巴拉长、消失得自然
            inputRange: [0, 0.1, 0.55, 1],
            outputRange: [0, 1, 0.45, 0],
          }),
          transform: [
            {
              scale: t.interpolate({
                inputRange: [0, 1],
                outputRange: [0.12, 1],
              }),
            },
          ],
        },
      ]}>
      <Animated.Image
        source={require('./src/assets/effects/touchGlow.png')}
        style={[touchLightStyles.glow, {opacity: dark ? 0.34 : 0.72}]}
        resizeMode="cover"
      />
    </Animated.View>
  );
};

const touchLightStyles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    top: '50%',
    marginTop: -TOUCH_LIGHT_R,
    width: TOUCH_LIGHT_R * 2,
    height: TOUCH_LIGHT_R * 2,
  },
  glow: {
    width: '100%',
    height: '100%',
  },
});

/**
 * 底栏触碰光效的宿主：持有光斑列表 state，经 ref 暴露 spawn。
 *
 * 为什么独立成组件：光效每次按压都要增删 state —— 放在 MainTabs 里时
 * 会让整个 Tab 树（四个页面）跟着重渲染一遍；收进来之后按压只重渲染
 * 这一个子组件。渲染位置与原来的 {touchLights} 完全相同，观感不变。
 */
const BarTouchLights = React.forwardRef<
  {spawn: (e: any, fallbackLocalX: number) => void},
  {
    dark: boolean;
    /** 胶囊栏在窗口中的左端 x（由 MainTabs 的 measureInWindow 维护） */
    barOriginX: {current: number};
  }
>(({dark, barOriginX}, ref) => {
  const rippleSeq = React.useRef(0);
  const [ripples, setRipples] = React.useState<{id: number; x: number}[]>([]);

  const spawn = React.useCallback(
    (e: any, fallbackLocalX: number) => {
      const ne = e?.nativeEvent;
      // 新老架构下 nativeEvent 的形状不完全一致，这里把可能的字段都试一遍
      const pageX =
        ne?.pageX ?? ne?.touches?.[0]?.pageX ?? ne?.changedTouches?.[0]?.pageX;
      // 拿得到绝对坐标就按手指位置，拿不到就退回到该项的中心
      const x =
        typeof pageX === 'number' ? pageX - barOriginX.current : fallbackLocalX;
      rippleSeq.current += 1;
      const id = rippleSeq.current;
      // 最多同时留 3 个，连点时不会越堆越多
      setRipples(prev => [...prev.slice(-2), {id, x}]);
    },
    [barOriginX],
  );

  React.useImperativeHandle(ref, () => ({spawn}), [spawn]);

  return (
    <>
      {ripples.map(r => (
        <TouchLight
          key={r.id}
          x={r.x}
          dark={dark}
          onDone={() =>
            setRipples(prev => prev.filter(item => item.id !== r.id))
          }
        />
      ))}
    </>
  );
});

/**
 * 液态玻璃上的「流动光效」。
 *
 * 做法：一条斜向的白色渐变光带，在胶囊内从左到右缓慢扫过，
 * 扫完停一会儿再重来。整段动画只动 translateX，走原生驱动，
 * 不产生任何 JS 帧开销。
 *
 * 父容器必须 overflow: hidden（pillBarGlass 已经有），光带才会被裁在胶囊里。
 */
// 底部 Tab 类型
type TabKey = 'home' | 'models' | 'more' | 'profile';

/** 底部 4 个 Tab 的顺序：手势左右滑、切换方向判定都用这一份 */
const TAB_KEYS: TabKey[] = ['home', 'models', 'more', 'profile'];

/**
 * 转场说明（2026-11-17 更正）：早期曾有过「转场地板透明度」PAGE_FADE_FLOOR，
 * 后因半透明整页触发 HWUI 离屏合成卡顿而移除。现行淡化/浮起由
 * PageFade.tsx 统一收口（floor 0.18 / 磨砂 0.55，全程 UI 线程 + 硬件纹理
 * 缓解离屏合成），这里不再重复描述，也不再声明与实现不符的「全程不透明」。
 * 曾经的 TRANSITION_FALLBACK_MS 常量全项目无引用，已删除。
 */

/**
 * 二级页顶部栏 —— 形式与主页完全一致：
 * 同样的底色规则（液态玻璃/磨砂/普通）、同样的高度与内边距、
 * 同样的底部圆角与下间距、同样的标题字号字重。
 *
 * 左侧是「返回」，右侧可以塞一个模块按钮。它**不作为导航头**，
 * 而是由页面自己当作内容的第一个子元素渲染，所以向上翻页时会跟着滚走。
 */
const SubPageHeader: React.FC<{
  title: string;
  onBack?: () => void;
  right?: React.ReactNode;
  /** 顶栏固定在滚动容器外时归零 marginBottom，避免下方露出壁纸缝 */
  pinned?: boolean;
}> = observer(({title, onBack, right, pinned = false}) => {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const liquidGlass = uiStore.themeStyle === 'liquid-glass';
  const subStyles = createTabStyles(theme, liquidGlass);
  // 转场钉顶：翻页壳浮起/下沉时顶栏钉在屏幕顶部，只有内容位移。
  const topBarPin = usePinnedTopBarStyle();

  // 与主屏幕顶部栏（headerFor）**完全同构**：同一个 SurfaceCard、同一套
  // 几何（高度/内边距/下圆角/下间距）、同一段光效 —— 保证液态玻璃风格下
  // 二级页顶栏和主页顶栏看起来是同一块玻璃，不会一个高一个低、一个透一个实。
  return (
    <Reanimated.View style={topBarPin}>
      <SurfaceCard
        // 顶栏固定不动：静态磨砂（整页壁纸高斯模糊），不逐帧抓屏（分层混合）
        staticFrost
        style={[
          subStyles.header,
          {
            height: HEADER_HEIGHT + insets.top + HEADER_EXTRA,
            paddingTop: insets.top,
            paddingBottom: HEADER_EXTRA,
            // 顶栏固定在滚动容器外时，subStyles.header 的 marginBottom:10
            // 会变成永久缝隙露出壁纸；固定页归零。展开写法避免 undefined
            // 覆盖掉非固定页的 10。
            ...(pinned ? {marginBottom: 0} : {}),
          },
        ]}>
        {uiStore.sheenEffect ? (
          <>
            <View pointerEvents="none" style={subStyles.pillBarHighlight}>
              <LinearGradient
                colors={
                  theme.dark
                    ? [
                        'rgba(248,250,252,0.15)',
                        'rgba(248,250,252,0.04)',
                        'rgba(248,250,252,0)',
                      ]
                    : [
                        'rgba(255,255,255,0.30)',
                        'rgba(255,255,255,0.07)',
                        'rgba(255,255,255,0)',
                      ]
                }
                start={{x: 0, y: 0}}
                end={{x: 0, y: 1}}
                style={StyleSheet.absoluteFill}
              />
            </View>
            <GlassSheen dark={theme.dark} />
          </>
        ) : null}
        {onBack ? (
          <BackButton onPress={onBack} iconSize={HEADER_ICON_SIZE} />
        ) : null}
        <Text style={subStyles.headerTitle}>{title}</Text>
        <View style={subStyles.headerSpacer} />
        {right}
      </SurfaceCard>
    </Reanimated.View>
  );
});

/**
 * 「模型管理」二级页入口：把 SubPageHeader 作为页面内容的第一个子元素
 * 传给 ModelsScreen（它会把 header 放进 FlatList 的 ListHeaderComponent，
 * 随内容一起滚走），不再走导航器级 header —— 后者会在状态栏区域额外
 * 垫高，和 SubPageHeader 自带的 insets.top 叠加造成顶部错位。
 */
const ModelsScreenWithSubHeader: React.FC = () => {
  const navigation = useNavigation<any>();
  return (
    <ModelsScreen
      header={
        <SubPageHeader
          title="模型管理"
          onBack={() => navigation.goBack()}
          right={<ModelsHeaderRight />}
          /* 2026-12-06：ModelsScreen 已把 header 提到 FlatList 外固定，
             归零 marginBottom 避免露出壁纸缝 */
          pinned
        />
      }
    />
  );
};

// 自定义底部 4 Tab 导航（首页/模型/更多/我的），悬浮胶囊样式，零额外依赖
const MainTabs: React.FC = observer(() => {
  const [activeTab, setActiveTab] = React.useState<TabKey>('home');
  // 胶囊栏「让位给添加模型按钮」的过渡动画：0 = 不偏移（其它页），1 = 模型页收缩。
  // 切到模型页 / 离开时平滑插值 left/right，整条栏、内部 tab、指示器一起顺滑过渡，
  // 不再像之前那样瞬间跳变。布局属性不能用原生驱动，useNativeDriver:false。
  const barShiftAnim = React.useRef(
    new Animated.Value(activeTab === 'models' ? 1 : 0),
  ).current;
  React.useEffect(() => {
    Animated.timing(barShiftAnim, {
      toValue: activeTab === 'models' ? 1 : 0,
      duration: 320,
      easing: Easing.inOut(Easing.ease),
      useNativeDriver: false,
    }).start();
  }, [activeTab, barShiftAnim]);
  const [moreSub, setMoreSub] = React.useState<MoreKey>('list');
  const [homeSub, setHomeSub] = React.useState<'main' | 'chat'>('main');
  // QQ 群二维码弹窗（顶栏 QQ 图标点击弹出）
  const [qqModalVisible, setQQModalVisible] = React.useState(false);
  const navigation = useNavigation<any>();
  const theme = useTheme();
  // 与根层 / Drawer screenLayout 完全同一张壁纸（见 pageBackgrounds.ts）。
  // 成对转场时上层页面要自带不透明底，否则两层透明内容会互相透出来。
  const currentPageBg = getCurrentPageBackground();
  // 液态玻璃：由「界面风格 → 液态玻璃」统一控制
  const liquidGlass = uiStore.themeStyle === 'liquid-glass';
  const tabStyles = createTabStyles(theme, liquidGlass);
  /**
   * Drawer 焦点只写在 ref，不进 state。
   *
   * 旧代码用 useIsFocused()：设置页 / 通知页等 Drawer 路由打开、返回时，
   * MainTabs 会因为焦点变化重渲染一次。此时 runWithFade 的转场缓存保护
   * 根本没开启（transitionBusy=false、hardwareTex=false），首页 14+ 张卡
   * + 轮播 + 宫格整棵树被重建 —— 这是「尤其从设置页返回首页卡两三秒」
   * 的直接原因。焦点对渲染结果没有任何影响，只用于 BackHandler 判断，
   * 所以改成 ref + 事件订阅，焦点切换不再触发任何 React 渲染。
   */
  const focusedRef = React.useRef(navigation.isFocused());
  React.useEffect(() => {
    const onFocus = () => {
      focusedRef.current = true;
    };
    const onBlur = () => {
      focusedRef.current = false;
    };
    focusedRef.current = navigation.isFocused();
    const unsubFocus = navigation.addListener('focus', onFocus);
    const unsubBlur = navigation.addListener('blur', onBlur);
    return () => {
      unsubFocus();
      unsubBlur();
    };
  }, [navigation]);
  // 状态栏已设为 translucent（见文件顶部 <StatusBar>），App 会画到状态栏底下，
  // 所以这里的 insets.top 就是系统状态栏的真实高度，用它给顶部栏让位，
  // 文字和图标的位置保持不变。
  const insets = useSafeAreaInsets();
  // 内容层转场的两个动画量：透明度 + 横向位移。reanimated sharedValue，
  // 全部插值跑在 UI 线程。
  //
  // 为什么从 RN Animated（JS 驱动）换成 reanimated：
  //   · 旧实现被迫 useNativeDriver:false —— 自定义贝塞尔（Emphasized
  //     Decelerate）原生动画模块不支持，只能 JS 逐帧算；而二级页切换
  //     总是伴随新页面 mount 的长帧，JS 一忙转场就掉帧，就是
  //     「打开二级页/返回时卡一下」的根源。
  //   · reanimated 支持任意贝塞尔，曲线/时长/起点/地板透明度与旧实现
  //     逐项相同 —— 观感零变化，不同的只有执行线程。
  //   · 历史坑说明：以前跟手拖动的值被逐帧 setValue 后再跑原生驱动会抛
  //     "AnimatedValue has been moved to native"（panDX 的旧坑），
  //     reanimated 有自己独立的 UI 运行时，不经过那条路径，不受此限制。
  //   · panX / exitOpacity 保持 RN Animated 不动（见各自注释）。
  /**
   * 成对转场的两条轨道（反推 BAVoice NavHost，见 motion.ts 的 SCENE_TRACK）。
   *
   *  subDX = 新页层（incoming）：前进 100%→0，返回 -25%→0
   *  outDX = 旧页层（outgoing）：前进 0→-25%，返回 0→100%
   *
   * 旧实现只有一条 subDX 驱动整个内容壳，update() 又同步换掉了内容，
   * 于是旧页**一帧都不在场** —— 视觉上只有「新页从 ±25% 滑一下」，
   * 缺了滑出的那一半，就是用户说的「不完整 / 退出不衔接」。
   * 现在把旧页冻结成一层快照，两条轨道同起同收，父子页始终同时在场。
   */
  const subDX = useSharedValue(0);
  const outDX = useSharedValue(0);
  // 指示器的手势偏移：只喂给 CustomTabBar 内部的插值，不直接上屏，
  // 所以它可以继续走原生驱动（不进布局树、不引发重渲染）。
  const panX = React.useRef(new Animated.Value(0)).current;
  const exitOpacity = React.useRef(new Animated.Value(1)).current;
  const transitionBusy = React.useRef(false);
  // transitionBusy 的兜底定时器：防止它因为卡顿/被打断而永久停在 true，
  // 那会让所有二级页打不开、返回键失效。
  const busyTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  /**
   * 页面级「淡入浮起 / 淡出消失」。
   *
   * Tab 切换与二级页切换共用这一层：整页只有一个 sharedValue，进度跑在
   * UI 线程，卡片一起上浮、一起从淡化到完全显示 —— 不再有几十个 Entrance
   * 错峰节点造成的「一卡一卡」。见 src/components/PageFade.tsx。
   */
  const pageFade = usePageFade();
  const fadeTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  /**
   * 预热定时器：从首页切到某个 Tab 时，趁淡出已播到最淡处先把目标页挂进
   * 屏外的 slot1，让 258ms 交接帧不再现场卸载/挂载整棵新页树（那是"新页
   * 出现前那一帧"卡顿的主因）。见 switchTab 里的 canPreheat。
   */
  const preheatTimer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (fadeTimer.current) {
        clearTimeout(fadeTimer.current);
      }
      if (preheatTimer.current) {
        clearTimeout(preheatTimer.current);
      }
    },
    [],
  );

  /**
   * 切换：**旧页淡出下沉 → 交接换内容 → 新页淡入浮起**。
   *
   * 两段动画都在 PageFade 里，这里只负责「什么时候换内容」：交接点取
   * `exit * handoffRatio`（约八成处），刻意早于淡出播完 —— 旧页此时已
   * 几乎看不见，新页从最淡处接上，中间没有「停在最淡处」的空等。
   * `PAGE_FADE.exit` 为 0 时（关动效）交接延时自然是 0。
   *
   * 仍然只等一帧 rAF（不是两帧）：Entrance 静态化后新页挂载已无几十个动画
   * 节点，一帧足够避开布局长帧，两帧会重新引入「空了一下」。
   *
   * 防连点闸门 transitionBusy 由调用方置位，这里用 finally 统一解除：
   * 任何异常/打断都不会让闸门永久停在 true（那样二级页会全打不开）。
   */
  const runWithFade = (update: () => void) => {
    // 转场冻结已下沉到 PageFade（playOut / playIn 各自持有，动画结束自动
    // 解冻，见 utils/glassFreeze.ts）。这里不再单独 hold —— 两处各持一份
    // 会让释放时机互相错开，反而更难排查。
    pageFade.playOut();
    if (fadeTimer.current) {
      clearTimeout(fadeTimer.current);
    }
    fadeTimer.current = setTimeout(
      () => {
        fadeTimer.current = null;
        try {
          update();
          // 交接帧不再清空 sceneCacheRef。
          //
          // 旧实现在这里把缓存整个清掉，强制下一帧按新 state 重建首页
          // （14+ 玻璃卡 + 轮播 + 宫格），虽然放在最淡的一帧，低端机上
          // 仍是一段秒级长任务，表现为「返回首页定住几秒」。
          // 现在缓存长期复用：cacheKey 已包含 homeSub / moreSub / tab key，
          // 目标页内容变了自然会用新 key 重新生成；回首页这种目标内容
          // 没变的场景直接复用同一棵 element，零重建。回调已改为 ref
          // 转发（见 navActionsRef），不会拿到旧闭包；主题/语言/未读数等
          // 视觉状态变化由下方的 visualKey effect 统一清缓存。
        } finally {
          // ⚠️ 交接后的淡入浮起必须放在 finally：update()（换页/换内容）
          // 一旦抛错，若 playIn 不执行，整页会永久停在「淡出到 floor +
          // 下沉 rise」的状态 —— 那是比「没有动画」严重得多的画面故障。
          // 放这里保证任何路径都把页面收回来（异常照常向上抛，只是多做
          // 一次复位）。
          requestAnimationFrame(() => pageFade.playIn());
          transitionBusy.current = false;
        }
      },
      MOTION_ENABLED ? Math.round(PAGE_FADE.exit * PAGE_FADE.handoffRatio) : 0,
    );
  };
  /**
   * 切 Tab 翻页结束后延迟解除「入场抑制」的定时器。
   *
   * 翻页期间 suppressEnter=true（内容静止，BAV 实测表现）。
   * 翻完那一帧新槽位变为 active，Entrance 的 effect 会在同一轮 commit
   * 里跑 —— 它必须读到 suppress=true 才会把 progress 停在 1（不跳、不
   * 补播）。所以解除动作必须晚一帧，见 switchTab 里的说明。
   */
  const suppressReleaseTimer = React.useRef<ReturnType<
    typeof setTimeout
  > | null>(null);
  /**
   * 新页层的位移样式（UI 线程插值）。
   * （2026-11-04 起壳上不再挂 opacity：整屏半透明壳每帧离屏合成的代价
   * 见 transitionContent 处注释；纯位移转场更顺滑、也更 iOS。）
   *
   * ⚠️ 这里**只有 subDX 一条轨道**。旧版本还把切 Tab 的 tabDX 加在同
   * 一条 transform 里（`subDX + tabDX`），两条缓动同时写同一个位移，
   * 观感是「页面一边推进一边被拽回」。切 Tab 现在走双槽 pager
   * （slotX[]，见 PAGER），位移由槽位自己承担，内容壳不再参与。
   */
  const contentShellStyle = useAnimatedStyle(() => ({
    transform: [{translateX: subDX.value}],
  }));
  /** 旧页快照层的位移样式，与 contentShellStyle 同时起收 */
  const outgoingStyle = useAnimatedStyle(() => ({
    transform: [{translateX: outDX.value}],
  }));

  /** 转场期间冻结的旧页 element（null = 没有成对转场在跑） */
  const [outgoingScene, setOutgoingScene] =
    React.useState<React.ReactNode>(null);
  /** 本次转场方向 —— 决定两层谁盖在上面 */
  const [sceneDir, setSceneDir] = React.useState<-1 | 1>(1);
  /**
   * 返回方向：抑制新挂载父页的首次入场。
   * 父页是按 state 二选一渲染的，返回时它会被重新挂载，Entrance 首次
   * 激活必播一遍上浮 —— 这是「返回弹一下」的另一个根因（上一轮只挡住了
   * replayScreenEnter，挡不住首次挂载）。见 ScreenActive.tsx。
   */
  const [suppressEnter, setSuppressEnter] = React.useState(false);
  /** 当前前台页的 element，转场开始前冻结成 outgoingScene */
  const liveSceneRef = React.useRef<React.ReactNode>(null);

  // ── 左右翻页（pager）──────────────────────────────────────────
  // 同一时刻渲染两页，两个**固定槽位**（slot0 / slot1）各自铺满整屏、
  // 位移互补，任何拖动进度下都拼满 —— 白屏从结构上不可能再发生。
  //
  // 为什么是「固定槽位 + 前后互换」而不是「当前页/目标页」两个变量：
  // 后者在翻页收尾时必须把目标页从槽位 B 搬到槽位 A，React 做不到，
  // 只能卸载重挂 —— 那一下既跳位又会把两页短暂叠在一起（实测可见）。
  // 固定槽位下，目标页一直待在原槽位不动，翻完只把 frontSlot 指针一翻，
  // **组件实例原地复用**：不卸载、不重挂、不跳位、不叠加。
  const [slots, setSlots] = React.useState<[TabKey | null, TabKey | null]>([
    'home',
    null,
  ]);
  // 哪个槽位是当前页。另一个槽位就是翻页时的目标页位置。
  const [frontSlot, setFrontSlot] = React.useState<0 | 1>(0);
  // 正在翻页吗？翻页时两个槽位都要可见；翻完/取消后，备用槽位
  // display:none（不参与布局、不渲染，但**组件实例仍在**，所以来回滑
  // 零挂载）。参考图里被挤走的那页就是留在屏外不卸载的。
  const [flipping, setFlipping] = React.useState(false);
  // 两个槽位的 X 位移。注意 slotX1 的初值必须是 **+屏宽**，不能是 0：
  // 两个槽位都铺满整屏，如果初始都在 0，两块页面会完全重叠，
  // 表现为首页白屏（实测就是这个）。备用槽停在屏幕外，翻页时只改
  // transform，布局早已算好，成本几乎为零。
  const slotX0 = React.useRef(new Animated.Value(0)).current;
  const slotX1 = React.useRef(new Animated.Value(screenWidth)).current;
  const slotX = React.useMemo<[Animated.Value, Animated.Value]>(
    () => [slotX0, slotX1],
    [slotX0, slotX1],
  );
  // 翻页方向与进度（0=没在翻）。用 ref 存：手势回调里要同步读，
  // 放 state 会慢一帧，跟手立刻就不跟了。
  const dragDir = React.useRef<-1 | 0 | 1>(0);
  const dragProgress = React.useRef(0);
  const pageWidth = screenWidth;

  // ⚠️ 以下是早期「方向感翻页」方案留下的历史约束（成对转场已删除）。
  // 现在页面切换只走 runWithFade 的「淡出 → 换内容 → 淡入浮起」，
  // 不做任何整页横向位移。保留这三条是因为槽位/panX 仍在用：
  //
  // 1) 槽位位移一律 useNativeDriver: false。跟手拖动要 setValue，
  //    与原生驱动混用会抛 "has been moved to native"。
  // 2) 换页时透出的是根层壁纸（screenLayout 已铺），不是白底 ——
  //    旧版「opacity 归零 = 闪白屏」是因为当时底下没有统一壁纸。
  //    位移跑在 UI 线程，JS 主线程不参与。
  // 3) 换页 commit 保持**同步**。2026-11-15 曾包进 React.startTransition，
  //    实测回归：React 19 会把 transition 提交推迟到动画之后 —— 用户看到
  //    「动画都走完了内容才突然切换」（首页↔模型↔更多 实测）。已回滚；
  //    除非能保证提交时机不晚于浮起首帧，否则不要再包 startTransition。
  /**
   * 二级页切换（打开 / 退出「功能卡片」）。
   *
   * 两段式（见 runWithFade）：旧页淡出下沉 → 交接换内容 → 新页从下方
   * rise 处浮起、同时由淡到实。位移/明暗共用一条进度轨道，幅度/时长
   * 统一由 `PAGE_FADE` 收口（见 PageFade.tsx），别在注释里写死数字。
   * 依旧**不做整页横推 / 翻页 / 缩放**。
   *
   * 历史：这里一度是「成对转场」（新页 +100% 推入、旧页退让 -25%），
   * 与 SceneEnterShell 的整页滑动叠加成两层，就是用户说的
   * 「退出不衔接 / 反弹冲突」。这一段已彻底移除，subDX / outDX /
   * outgoingScene 现在恒为 0 / null，仅保留结构不再参与渲染。
   *
   * 刻意**保留**：底部胶囊栏显隐过渡（barHidden）、transitionBusy 闸门
   * （防连点）、首页常驻 slot0 的槽位复用（消除返回首页的卡顿/闪烁）。
   */
  const transitionContent = (
    update: () => void,
    direction: -1 | 1 = 1,
    enterKey: string = 'home',
  ) => {
    if (transitionBusy.current) {
      return;
    }
    transitionBusy.current = true;

    // 取消一切在途的翻页位移，保证槽位是干净的单一页面。
    closeFlipGate();
    dragDir.current = 0;
    dragProgress.current = 0;
    slotX[0].stopAnimation();
    slotX[1].stopAnimation();
    slotX[frontSlot].setValue(0);
    slotX[frontSlot === 0 ? 1 : 0].setValue(pageWidth);
    panX.stopAnimation();
    panX.setValue(0);
    subDX.value = 0;
    outDX.value = 0;
    setFlipping(false);
    // 成对转场已移除 → 不再有旧页快照层。
    setOutgoingScene(null);

    /**
     * 切换期间抑制内容入场：新页在这一帧挂载，若放任 Entrance 播，
     * 几十个区块会集体上浮 —— 视觉上就是「页面换了还在动」。
     * 抑制值在本次提交之后再解除（见下方定时器），保证 Entrance 的
     * effect 读到的是 true（直接停在完成态，不会「先跳一下再浮上来」）。
     */
    setSuppressEnter(true);

    // 两阶段：淡出 → 收尾处交接换内容 → 淡入浮起。
    // 换内容被延后，所以「退出时逐渐消失」和「打开时淡化浮起」都看得见；
    // 但不等淡出 100% 播完（见 runWithFade 的 handoffRatio），两段无死区。
    runWithFade(update);

    // 解除抑制：晚于提交再解除（Entrance 已静态化，这里保留给
    // SuppressInitialProvider / 后续可能恢复的区块动画，行为无副作用）。
    if (suppressReleaseTimer.current) {
      clearTimeout(suppressReleaseTimer.current);
    }
    suppressReleaseTimer.current = setTimeout(() => {
      suppressReleaseTimer.current = null;
      setSuppressEnter(false);
    }, 60);

    if (busyTimer.current) {
      clearTimeout(busyTimer.current);
      busyTimer.current = null;
    }
  };

  const switchHomeSub = (k: 'main' | 'chat') => {
    transitionContent(() => setHomeSub(k), k === 'main' ? -1 : 1, 'home');
  };

  const switchMoreSub = (k: MoreKey) => {
    // 「云端AI服务」= 云端管理页（设置内的 AI 服务子页）
    if (k === 'cloudApi') {
      navigation.navigate(ROUTES.SETTINGS, {subPage: 'api'});
      return;
    }
    transitionContent(() => setMoreSub(k), k === 'list' ? -1 : 1, 'more');
  };

  const [moreSubFromHome, setMoreSubFromHome] = React.useState(false);
  const openMoreSub = (k: MoreKey, fromHome = false) => {
    // 从首页「更多」网格进来也要落到云端管理页
    if (k === 'cloudApi') {
      navigation.navigate(ROUTES.SETTINGS, {subPage: 'api'});
      return;
    }
    transitionContent(
      () => {
        // 底栏选中态只跟着 activeTab 走。从首页宫格进来的功能页，用户是从
        // 首页点进去的、返回也回首页（moreSubFromHome），因此这里保持
        // activeTab='home'，底栏就不会先跳到「更多」再随二级页淡出。
        // 只有从「更多」tab 或侧边抽屉进来（fromHome=false）才落到 'more'。
        if (!fromHome) {
          setActiveTab('more');
        }
        setHomeSub('main');
        setMoreSub(k);
        setMoreSubFromHome(fromHome);
        // 首页常驻 slot0，more 进 slot1（另一个槽位留作返回缓存，
        // 不再用 null 卸载首页 —— 否则返回首页会整页重挂、卡顿/闪烁）。
        // 只有 slot1 内容变化时才重写槽位，避免重复重挂 more。
        if (slots[1] !== 'more') {
          setSlots(['home', 'more']);
        }
        setFrontSlot(1);
        setFlipping(false);
        slotX[1].setValue(0);
        slotX[0].setValue(pageWidth);
      },
      1,
      // 用二级页名当 key，只有这一页的 Entrance 会重播
      k,
    );
  };
  // 从二级页返回：如果是从首页进来的，回首页；否则回更多 tab 的 list
  const backFromMoreSub = () => {
    const goHome = moreSubFromHome;
    transitionContent(
      () => {
        setMoreSub('list');
        if (goHome) {
          setActiveTab('home');
          setMoreSubFromHome(false);
          // 回首页：首页一直在 slot0 挂载着，只把 frontSlot 翻回 0，
          // 不重写 slots（否则首页会被卸载再重挂 → 卡顿/闪烁）。
          setFrontSlot(0);
          slotX[0].setValue(0);
          slotX[1].setValue(pageWidth);
        } else {
          // 留在 more：more 本来就是前台（slot1），保持即可。
          setFrontSlot(1);
          slotX[1].setValue(0);
          slotX[0].setValue(pageWidth);
        }
        setFlipping(false);
      },
      -1,
      goHome ? 'home' : 'more',
    );
  };

  /** 切到某个 Tab 时的状态落地（点击和手势共用） */
  const applyTab = (key: TabKey) => {
    setActiveTab(key);
    setHomeSub('main');
    if (key !== 'more') {
      setMoreSub('list');
    }
  };

  /**
   * 翻页动画是否正在跑。
   *
   * ⚠️ 这个闸门是必需的，不是可选优化。
   *
   * 背景：翻页补完动画用的是 **spring**，它的尾巴比 tween 长得多
   * （tween 固定 320ms，spring 常常要 500–800ms 才算收敛）。尾巴期间
   * `flipping` 仍是 true、两页都参与渲染、slotX 还在被逐帧写入。
   *
   * 如果这段时间里用户又拖了一下：
   *   · onPanResponderMove 会看到 dragDir !== 0 → 跳过 startFlip
   *     → startFlip 里的 `stopAnimation()` 不会执行
   *   · 但 move 回调里的 `slotX[...].setValue(...)` 照样在写
   *   → 旧的 spring 和新的 setValue 同时操作同一个 Animated.Value，
   *     值互相覆盖，位置错乱。
   *
   * 换 tween 时这个窗口短到几乎踩不到，所以是「偶尔」出现；
   * 换 spring 后窗口变长，问题才暴露出来。
   *
   * 有了 flipRunning 这道闸门：动画没落定之前不允许发起新翻页，
   * 新手势直接被忽略，等价于「动画期间底栏不可点」——这也符合翻页动画
   * 期间本就不该接受新交互的直觉。
   */
  const flipRunning = React.useRef(false);
  /**
   * 「补完动画正在收尾」的同步标记。
   *
   * 和 flipRunning 的区别：
   *   flipRunning 由 animateFlip 置位、动画回调复位；
   *   settling 专门用来挡住**新手势**，在 applyDrag 里同步判断。
   *
   * 为什么还要单独一个：flipGateTimer 的 900ms 兜底会在弹簧可能还没收敛时
   * 就把 flipRunning 清掉。那个瞬间如果用户又开始拖，applyDrag 会看到
   * dragDir === 0，误以为「空闲」→ 直接 startFlip → 而旧弹簧仍在写 slotX
   * → 两页位置互相覆盖，就是用户看到的「页面错乱」。
   * 这里在收尾期间同步拒绝新手势，从源头断掉并发写入。
   */
  const settling = React.useRef(false);
  // 闸门兜底定时器：spring 回调在极端情况下（动画被系统挂起、App 切后台、
  // Native 崩溃重启 JS）可能永远不来。没有兜底的话 flipRunning 会卡在
  // true 永不翻转，表现为「翻页功能彻底失灵，比错乱更难接受」。
  const flipGateTimer = React.useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  const closeFlipGate = React.useCallback(() => {
    if (flipGateTimer.current) {
      clearTimeout(flipGateTimer.current);
      flipGateTimer.current = null;
    }
    flipRunning.current = false;
    // ⚠️ 兜底路径也要清 settling，否则一旦定时器先于回调触发，
    // settling 会永远停在 true，翻页再也起不来。
    settling.current = false;
  }, []);

  React.useEffect(
    () => () => {
      if (flipGateTimer.current) {
        clearTimeout(flipGateTimer.current);
      }
    },
    [],
  );

  /** 翻页动画结束：把 frontSlot 指针翻到目标页所在的槽位。
   *
   * ⚠️ 三条铁律：
   * 1) 绝对不能顺手复位 slotX —— setValue 是同步的、setState 是异步的，
   *    在 React 提交前那一帧两页会被一起拉回原位 visibly 重叠（旧 bug）。
   * 2) 旧槽位**不清空**。它留着当「返回缓存」，于是 home↔models 来回滑
   *    第二次开始零挂载 —— 这正是参考图里那种随手滑的感觉。
   * 3) 目标页原地不动、位移本来就是 0，所以只是指针一翻，组件实例复用。
   */
  const finishFlip = React.useCallback(
    (key: TabKey) => {
      setFrontSlot(frontSlot === 0 ? 1 : 0);
      setFlipping(false);
      applyTab(key);
      dragDir.current = 0;
      dragProgress.current = 0;
      // ⚠️ 这里**不要**调 uiStore.replayScreenEnter()。
      // 翻页过程里两页都是 active=false（Entrance 不播动画），翻完也不该
      // 再补播一次 —— 那正是用户看到的「翻完后又来一遍旧加载动画」。
    },
    [frontSlot],
  );

  /** 开始一次翻页：把目标页放进「备用槽位」，并摆好两页的起始位移。
   *  当前页此刻仍然满屏在位，只是另一边开始露出目标页 —— 白屏无从出现。 */
  const startFlip = React.useCallback(
    (dir: -1 | 1, target: TabKey) => {
      const back = frontSlot === 0 ? 1 : 0;
      setSlots(prev =>
        prev[back] === target
          ? prev // 备用槽里已经是这一页 → 直接复用，连渲染都不用重
          : (() => {
              const next: [TabKey | null, TabKey | null] = [prev[0], prev[1]];
              next[back] = target;
              return next;
            })(),
      );
      setFlipping(true);
      dragDir.current = dir;
      dragProgress.current = 0;
      slotX[frontSlot].stopAnimation();
      slotX[back].stopAnimation();
      slotX[frontSlot].setValue(0);
      slotX[back].setValue(dir * pageWidth);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [frontSlot],
  );

  /** 取消翻页：当前页弹回原位。备用槽里那一页**留着不卸载**，
   *  下次想翻过去时直接复用，等于预热。 */
  const cancelFlip = React.useCallback(() => {
    setFlipping(false);
    dragDir.current = 0;
    dragProgress.current = 0;
    // 闸门复位：补完动画已结束，允许下一次翻页
    closeFlipGate();
  }, [closeFlipGate]);

  /** 统一的全屏左右翻页动画：dir=+1 前进（左滑），-1 后退（右滑）。
   *  两页各自从各自的起点滑到终点，全程严丝合缝铺满屏幕。
   *
   *  @param opts.duration / opts.easing —— 传入时用**定时曲线**而不是弹簧。
   *    程序化的切 Tab 走这条路径：BAV 实测的翻页曲线近线性、末端轻微
   *    减速（p(25%)=0.21 / p(50%)=0.38 / p(75%)=0.68），弹簧的「先慢
   *    后快再拖尾」跟它对不上，而且弹簧尾巴长会显得「到位后还在飘」。
   *    不传 opts 时保留原来的弹簧（拖拽松手补完用）。 */
  const animateFlip = React.useCallback(
    (
      dir: -1 | 1,
      fromProgress: number,
      toProgress: number,
      onDone: () => void,
      opts?: {duration: number; easing: readonly number[]},
    ) => {
      const w = pageWidth;
      const cur = slotX[frontSlot];
      const back = slotX[frontSlot === 0 ? 1 : 0];
      // 顺序很重要：先停掉可能还在跑的动画，再把起点摆到当前进度
      // （拖动松手时从手指离开的位置接续，不跳），最后才启动补完动画。
      cur.stopAnimation();
      back.stopAnimation();
      cur.setValue(-dir * w * fromProgress);
      back.setValue(dir * w * (1 - fromProgress));
      // 补完期间上闸：防止用户在这个窗口里再次拖动，
      // 造成「旧弹簧 + 新 setValue」同时写同一个值 → 页面错乱。
      closeFlipGate();
      flipRunning.current = true;
      // 同步挡新手势（applyDrag 里判断）。closeFlipGate 会一起清掉。
      settling.current = true;
      // 兜底：spring 收敛时间上限约 900ms（临界阻尼后尾巴更短，仍留余量）。
      // 超时无条件放闸，宁可让极端情况下的并发重演，也不能把功能卡死。
      // ⚠️ 这里必须**两个标记一起清**。只清 flipRunning 的话，一旦回调丢失，
      // settling 会永远停在 true —— applyDrag 每次都提前 return，
      // 表现为「翻页彻底失灵」，比错乱更难接受。
      flipGateTimer.current = setTimeout(() => {
        flipRunning.current = false;
        settling.current = false;
        flipGateTimer.current = null;
      }, 900);
      // ⚠️ 两条动画必须用**完全相同**的曲线参数。
      //
      // 不变量：back - cur === w（两页始终紧贴，屏幕被铺满）。
      //   cur  = 0 + (-dir*w)*p(t)
      //   back = dir*w + (-dir*w)*p(t)
      //   back - cur = dir*w  →  恒等于 w，**与 p(t) 的形状无关**。
      // 所以两条只要用同一组参数，任何时刻的进度 p 都相同，
      // 接缝永远严丝合缝。
      //
      // opts 传入时（程序化切 Tab）走 BAV 实测的定时曲线；
      // 不传（拖拽松手补完）沿用 PagerSnap 弹簧。
      const anim = (v: Animated.Value, toValue: number) =>
        opts
          ? Animated.timing(v, {
              toValue,
              duration: opts.duration,
              easing: RNEasing.bezier(
                opts.easing[0],
                opts.easing[1],
                opts.easing[2],
                opts.easing[3],
              ),
              useNativeDriver: false,
            })
          : motionSpring(v, {
              toValue,
              ...SPRING_PAGER_SNAP,
              useNativeDriver: false,
            });
      Animated.parallel([
        anim(cur, -dir * w * toProgress),
        anim(back, dir * w * (1 - toProgress)),
      ]).start(({finished}) => {
        // ⚠️ 无论 finished 真假都要放闸。
        // finished=false 通常是被 stopAnimation 打断（比如翻页途中切后台），
        // 此时如果不复位，flipRunning 会永远卡在 true —— 之后所有翻页
        // 都被闸门挡掉，表现为「再也翻不动了」。
        closeFlipGate();
        if (finished) {
          onDone();
        }
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [frontSlot, closeFlipGate],
  );

  /**
   * 切 Tab 的页面级转场 —— **BAVoice 式 1:1 邻页滑动**。
   *
   * ## 旧实现为什么「更差」
   *
   * 旧实现是 `playTabNudge`：新页只从 ±30dp（8% 屏宽）微微一推到位，
   * **旧页一帧都不在场**。视觉上就是「内容闪一下换了页」，既没有 BAV
   * 那种整页横推的连贯感，也没有「新旧页并排」的空间关系。
   *
   * ## BAV 的真实结构（真机录屏逐帧实测，见 motion.ts 的 PAGER）
   *
   *   · 新旧两页**同时在场**，各自走满 100% 屏宽，严格锁步（1:1）；
   *   · 新页压在旧页上推入，旧页被顶着一起走；
   *   · 页面**内容全程静止**（不淡入、不上浮）；
   *   · 底部胶囊栏不参与位移；
   *   · 方向由 Tab 序号决定：序号+1 新页从右进，序号-1 新页从左进。
   *
   * 这套结构项目里本来就有（双槽位 slotX[]），只是被 `FLIP_ENABLED=false`
   * 关掉、改用了那条 8% 的微推。现在把**程序化**的翻页路径重新接上，
   * 手势路径仍然关闭 —— 手势那套的状态机太脆（后台切换 / 打断 / 收尾
   * 期并发写入），而用户要的从来是「点一下 Tab 像 BAV 那样滑过去」。
   */
  /**
   * 切 Tab。
   *
   * ⚠️ 2026-11-06：**翻页动画已全部移除**（用户要求「删除所有翻页和
   * 退出的动画效果」）。
   *
   * 此前这条路径先后试过三种方案，全部被否：
   *   1. `replayScreenEnter()` —— 几十个 Entrance 区块集体上浮，
   *      即用户说的「所有页面都有回弹」；
   *   2. `playTabNudge()` —— 新页只从 ±30dp 微推 8%，旧页一帧不在场，
   *      观感像「闪一下换了页」；
   *   3. BAV 式 1:1 邻页滑动（双槽 pager）—— 整页横推、双页同场，
   *      用户反馈「改得比没改还更糟糕」。
   *
   * 2026-11-06 晚：改回**有转场**，但只做「淡化 + 浮起 / 渐隐」，
   * 不做任何整页横推（翻页仍是删掉的）。走统一的 runWithFade：
   * 旧页逐渐消失 → 换内容 → 新页淡化浮起到完全显示。
   *
   * 刻意**保留**的东西（不属于页面转场，一律不动）：
   *   · 底部胶囊栏的选中指示器滑动（baseX 弹簧）—— 保留；
   *   · 切到「模型」页时整条栏让位（barShiftAnim）—— 保留；
   *   · Tab 图标的选中缩放 / 按压回弹（spring）—— 保留；
   *   · 胶囊栏常驻、二级页显隐过渡 —— 保留。
   */
  const switchTab = (key: TabKey) => {
    if (key === activeTab) {
      if (key === 'home' && homeSub === 'chat') {
        switchHomeSub('main');
      }
      return;
    }
    // 有翻页/退出动画在途时忽略新的切换（保险）。
    if (flipRunning.current || transitionBusy.current) {
      return;
    }
    transitionBusy.current = true;

    // 取消一切在途的位移，保证槽位是干净的单一页面。
    // ⚠️ 这里只清位移，**不改 slots / frontSlot** —— 换内容必须等淡出结束，
    // 否则旧页还没消失屏幕上就已经是新页，「逐渐消失」就看不到了。
    closeFlipGate();
    dragDir.current = 0;
    dragProgress.current = 0;
    slotX[0].stopAnimation();
    slotX[1].stopAnimation();
    panX.stopAnimation();
    panX.setValue(0);
    subDX.value = 0;
    outDX.value = 0;
    setOutgoingScene(null);

    // 底栏反馈要**即时**：指示器弹簧、Tab 图标缩放、模型页让位全部由
    // activeTab 驱动（CustomTabBar activeKey / barShiftAnim）。只提前这一项，
    // 不改 homeSub/moreSub/slots —— 那些会改变页面内容，必须等淡出结束。
    setActiveTab(key);

    /**
     * 【最小改动·新页预热】把「挂载新 Tab 整棵原生树」从 258ms 交接帧挪到
     * 淡出尾段，消除「新页出现前那一帧」的卡顿。
     *
     * 原理：换 Tab 时 slot1 的 children 从旧页 element 变成新页 element，
     * 组件 type 不同 → React 必然卸载旧树、挂载新树（首页 13 卡 + 5 banner
     * + 9 图标），且此时整页套着硬件纹理层，挂载会触发一次全屏重栅格化。
     * 这笔开销原先全压在交接帧，与新页淡入同帧 → 用户看到「最后一帧顿住」。
     *
     * 只在「当前前台是首页」(frontSlot===0) 时预热：此时 slot1 一定停在屏外
     * (translateX=屏宽)，用户看不见，提前换内容不破坏「逐渐消失」的观感。
     * 若前台本就是 slot1，屏外的是首页、换它会动到可见内容，故跳过。
     *
     * 时机：交接点前 PREHEAT_LEAD ms，淡出已接近最淡、几乎看不见；给挂载
     * 留出缓冲，交接帧就只剩「切 frontSlot + applyTab」的轻状态更新。
     * 交接帧的 setSlots 保留作兜底（函数式写法，预热已做则原地返回），
     * 即使定时器抖动/未触发也不会切错页。
     */
    // 2026-11-25：50ms 太短——模型页在 MIUIX 实底下是几十张「壁纸图+色罩+
    // 装饰」三层卡，整棵原生树在交接帧前根本挂不完，挂载被拖进交接/淡入期，
    // 就是用户看到的「切到模型卡一下」。把预热触发提前到交接前 200ms：趁
    // 淡出还在播、slot1 仍停在屏外（用户看不见）时就把新页挂好，交接帧只剩
    // 切 frontSlot 的轻更新。挂载在 UI 线程建原生 view，与淡出动画略有竞争，
    // 但淡出是纯 opacity worklet、新页又在屏外跳过绘制，观感不受影响；
    // 用户最敏感的「新页出现那一卡」被移走。MOTION 关闭时 handoffMs=0，
    // 下面 Math.max 会让它退化成立即挂载，行为不变。
    const PREHEAT_LEAD = 200;
    const handoffMs = MOTION_ENABLED
      ? Math.round(PAGE_FADE.exit * PAGE_FADE.handoffRatio)
      : 0;
    const canPreheat = key !== 'home' && frontSlot === 0 && slots[1] !== key;
    if (canPreheat) {
      if (preheatTimer.current) {
        clearTimeout(preheatTimer.current);
      }
      preheatTimer.current = setTimeout(() => {
        preheatTimer.current = null;
        setSlots(prev => (prev[1] === key ? prev : ['home', key]));
      }, Math.max(0, handoffMs - PREHEAT_LEAD));
    }

    runWithFade(() => {
      /**
       * 首页常驻 slot0、不卸载（对齐「固定槽位 + 前后互换」的设计）：
       * 其余 Tab 共用 slot1。切到某 Tab 把它放进 slot1 并翻到前台；
       * 回首页只把 frontSlot 翻回 0 —— 首页早就在 slot0 挂载着，零重挂。
       * 这样「从其它页面返回首页」不会整页卸载/重挂，消除了返回卡顿与闪烁。
       */
      if (key === 'home') {
        setFrontSlot(0);
      } else {
        // 预热已挂好则 prev[1]===key → 原地返回，交接帧零挂载；未预热则兜底挂载。
        setSlots(prev => (prev[1] === key ? prev : ['home', key]));
        setFrontSlot(1);
      }
      // 前台槽归 0、备用槽推到屏外（都归 0 会两页重叠露白）。
      const front = key === 'home' ? 0 : 1;
      slotX[front].setValue(0);
      slotX[front === 0 ? 1 : 0].setValue(pageWidth);
      setFlipping(false);
      applyTab(key);
    });

    // 抑制标记保留给 SuppressInitialProvider（Entrance 已静态化，无副作用）。
    setSuppressEnter(true);
    if (suppressReleaseTimer.current) {
      clearTimeout(suppressReleaseTimer.current);
    }
    suppressReleaseTimer.current = setTimeout(() => {
      suppressReleaseTimer.current = null;
      setSuppressEnter(false);
    }, 60);
  };

  // 物理返回键：对话子页/更多子页先回各自一级页，避免误退出 App
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!focusedRef.current) {
        return false;
      }
      // 模型页的「添加模型」FAB 菜单开着时，先收菜单，不切 Tab。
      // 这个标志由 FABGroup 维护 —— 在那里注册监听抢不过祖先组件，
      // 只能在 App 这一层查。
      if (activeTab === 'models' && fabMenuOpen) {
        setFabMenuOpen(false);
        return true;
      }
      if (activeTab === 'home' && homeSub === 'chat') {
        switchHomeSub('main');
        return true;
      }
      // 二级功能页返回：从首页宫格进来时 activeTab 保持 'home'（底栏不跳
      // 「更多」，见 openMoreSub），从「更多」tab 进来时 activeTab==='more'
      // ——两种来源 moreSub 都非 'list'，都必须拦截，否则会一路落到下面的
      // exitApp() 直接退出应用（用户实测：从首页进的功能页按返回就退出）。
      // backFromMoreSub 内部用 moreSubFromHome 分流：首页进来的回首页，
      // 更多 tab 进来的回更多列表，故这里不再按 activeTab 限定来源。
      if (moreSub !== 'list') {
        backFromMoreSub();
        return true;
      }
      if (activeTab !== 'home') {
        switchTab('home');
        return true;
      }
      if (transitionBusy.current) {
        return true;
      }
      transitionBusy.current = true;
      // ⚠️ 去掉 easing：RN 0.82 新架构下 timing 带 easing +
      // useNativeDriver:true 会报 "Interpolation property 'easing' is not
      // supported by native animated module"。这里只是退出前 150ms 的
      // 淡出，线性与 in(quad) 的差别在这点时长内看不出来。
      motionTiming(exitOpacity, {
        toValue: 0,
        duration: 150,
        useNativeDriver: true,
      }).start(({finished}) => {
        if (finished) {
          // ⚠️ 先还原再退出：部分 ROM（实测 MIUI/HyperOS）把 LAUNCHER 的
          // 返回键处理成「退到后台」而不是 finish Activity，进程又被前台
          // 保活服务留着 —— 下次点图标只是切回前台，JS 不重挂，退出动画
          // 留在 opacity=0 的终态，屏上就只剩根层壁纸、一个按键都看不到。
          // 此时画面已经淡到全透明（用户看不见），还原不会产生闪烁。
          exitOpacity.setValue(1);
          transitionBusy.current = false;
          BackHandler.exitApp();
        } else {
          transitionBusy.current = false;
        }
      });
      return true;
    });
    return () => sub.remove();
    // 依赖不含 backFromMoreSub/switchHomeSub/switchTab 是刻意的：它们是
    // 每次渲染重建的普通函数，加进依赖会让 BackHandler 订阅每帧重挂；
    // activeTab/moreSub 等真实状态变化时 effect 本就会重订阅、拿到新闭包。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, exitOpacity, homeSub, moreSub]);

  // 消费「待打开的更多子页」请求。
  // 下载管理等页面（与 MainTabs 同级的 Drawer 页面）想跳进「更多」tab 里的
  // 某个子功能（gptsovits / voiceChange …）时，自己无法直接 navigate 到这些
  // 二级页（它们不是独立路由，只是 MainTabs 的内部 state），只能先
  // uiStore.requestMoreSub(key)，由这里切到更多 tab + 开子页，然后立刻清掉，
  // 避免重复触发。
  const [moreSubRequestTick, setMoreSubRequestTick] = React.useState(0);
  const moreSubRequestRetry = React.useRef(0);
  React.useEffect(() => {
    const key = uiStore.pendingMoreSub;
    if (!key) {
      moreSubRequestRetry.current = 0;
      return;
    }
    // 转场在途时 transitionContent 会直接 return；此时若先清请求，
    // 这次跳转就被静默吞掉（用户看到「点了没反应」）。等转场结束再试。
    if (transitionBusy.current) {
      if (moreSubRequestRetry.current >= 12) {
        return;
      }
      moreSubRequestRetry.current += 1;
      const timer = setTimeout(
        () => setMoreSubRequestTick(value => value + 1),
        160,
      );
      return () => clearTimeout(timer);
    }
    moreSubRequestRetry.current = 0;
    const needsBase = uiStore.pendingMoreSubNeedsBase;
    // 先清后开：即使 openMoreSub 内部抛错也不会死循环重触发
    uiStore.clearPendingMoreSub();
    // 请求方若身处 Drawer 独立页（如模型页），先切回承载 MainTabs 的容器，
    // 否则 openMoreSub 改的内部 state 会被当前 Drawer 页盖住、看不到子页。
    if (needsBase) {
      navigation.navigate(ROUTES.CHAT);
    }
    openMoreSub(key as MoreKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uiStore.pendingMoreSub, moreSubRequestTick]);

  // 消费「待打开的对话」请求（侧边栏选会话 / 助手激活 / 深链 / 模型加载
  // 自动跳转）。这些入口只能 navigate 到 CHAT 路由（= MainTabs 本身），
  // 而 homeSub 是 MainTabs 内部 state —— 不在这里切，用户会停在原 Tab。
  const [chatRequestTick, setChatRequestTick] = React.useState(0);
  const chatRequestRetry = React.useRef(0);
  React.useEffect(() => {
    const req = uiStore.pendingChatRequest;
    if (!req) {
      chatRequestRetry.current = 0;
      return;
    }
    if (activeTab === 'home' && homeSub === 'chat') {
      // 已在对话子页：会话切换 / 进入聊天视图由 ChatScreen 自己消费
      return;
    }
    if (transitionBusy.current) {
      if (chatRequestRetry.current >= 12) {
        return;
      }
      chatRequestRetry.current += 1;
      const timer = setTimeout(
        () => setChatRequestTick(value => value + 1),
        160,
      );
      return () => clearTimeout(timer);
    }
    chatRequestRetry.current = 0;
    if (activeTab === 'home') {
      switchHomeSub('chat');
      return;
    }
    // 其它 Tab：用一次转场同时切 Tab + 进对话子页。
    // 拆成两次淡入淡出会拖近两秒，而且中间会闪一下首页。
    transitionContent(
      () => {
        setActiveTab('home');
        setHomeSub('chat');
        setMoreSub('list');
        setMoreSubFromHome(false);
        setFrontSlot(0);
        slotX[0].setValue(0);
        slotX[1].setValue(pageWidth);
        setFlipping(false);
      },
      1,
      'home',
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [uiStore.pendingChatRequest, chatRequestTick, activeTab, homeSub]);

  /**
   * 转场缓存长期复用所需的「稳定回调」。
   *
   * scene element 现在会跨返回操作复用（不再在交接帧重建首页）。如果回调
   * 直接闭包当次 render 的 state，缓存里的旧函数会带着旧的 activeTab /
   * moreSubFromHome / slots，用户之后点卡片时就会跳错页。这里统一用 ref
   * 转发到「最新一次 render」的函数：函数引用永久不变，行为永远是最新的。
   */
  const navActionsRef = React.useRef({
    switchHomeSub,
    switchMoreSub,
    backFromMoreSub,
    openMoreSub,
    switchTab,
  });
  navActionsRef.current = {
    switchHomeSub,
    switchMoreSub,
    backFromMoreSub,
    openMoreSub,
    switchTab,
  };
  const stableSwitchHomeSub = React.useCallback(
    (k: 'main' | 'chat') => navActionsRef.current.switchHomeSub(k),
    [],
  );
  const stableSwitchMoreSub = React.useCallback(
    (k: MoreKey) => navActionsRef.current.switchMoreSub(k),
    [],
  );
  const stableBackFromMoreSub = React.useCallback(
    () => navActionsRef.current.backFromMoreSub(),
    [],
  );
  const stableOpenMore = React.useCallback(
    (k: MoreKey) => navActionsRef.current.openMoreSub(k, true),
    [],
  );
  const stableSwitchTab = React.useCallback(
    (k: TabKey) => navActionsRef.current.switchTab(k),
    [],
  );

  // 更多页的二级页统一壳。
  // 「生成图片」「生成语音」「语音克隆」「音色转换」现在把顶部栏交给页面自己
  // 渲染（放在内容最前面，所以会跟着滚走，和主页一致）；
  // 只有「图像识别」还用这里的固定头部。
  const moreSubShell = (title: string, children: React.ReactNode) => (
    <View style={tabStyles.tabContent}>
      {/* 2026-12-06：顶栏在滚动容器外固定（children 是图像识别 / 图像增强
          的 ScrollView），subStyles.header 的 marginBottom:10 会成永久
          透明缝露出壁纸。pinned 归零；两条调用路径都适用。 */}
      <SubPageHeader
        title={title}
        onBack={stableBackFromMoreSub}
        pinned
      />
      {children}
    </View>
  );

  // 二级页自带顶部栏的壳（页面负责把 header 放进自己的 ScrollView）
  const subPageShell = (children: React.ReactNode) => (
    <View style={tabStyles.tabContent}>{children}</View>
  );

  /**
   * @param pinned 顶栏固定在滚动容器外时传 true —— 归零 marginBottom，
   *   避免顶栏下方出现露出壁纸的永久缝隙。默认 false（顶栏在滚动容器内）。
   */
  const subHeader = (title: string, pinned = false) => (
    <SubPageHeader title={title} onBack={stableBackFromMoreSub} pinned={pinned} />
  );

  const renderMore = () => {
    // 二级页统一套一层「延迟激活」：首帧让 Entrance 全部停在完成态，
    // 先把整棵组件树 + FlatList 首屏布局画出来，下一帧再统一播入场动画。
    // 低端机上这一步是「进二级页卡一下」和「顺畅浮上来」的分界线。
    const shell = (children: React.ReactNode) => (
      <ScreenActiveProviderDeferred active={moreSub !== 'list'}>
        {children}
      </ScreenActiveProviderDeferred>
    );

    switch (moreSub) {
      case 'vision':
        return shell(moreSubShell('图像识别', <VisionScreen />));
      case 'tts':
        return shell(
          // 2026-12-04：运行位置切换放顶栏右侧（同图像生成），
          // 页面自己渲染 SubHeader + ModeToggle，这里只传返回回调。
          subPageShell(<VoiceScreen onBack={stableBackFromMoreSub} />),
        );
      case 'voiceClone':
        return shell(
          subPageShell(<VoiceCloneScreen onBack={stableBackFromMoreSub} />),
        );
      case 'voiceChange':
        return shell(
          subPageShell(<VoiceChangeScreen onBack={stableBackFromMoreSub} />),
        );
      case 'gptsovits':
        return shell(
          subPageShell(<GptSovitsScreen header={subHeader('GPT-SoVITS')} />),
        );
      case 'imagegen':
        // 生成图片自己有顶部栏（同样在 ScrollView 内），不需要外壳再包一层。
        // 这条路径只是切 moreSub 状态、无路由跳转，必须注入 backFromMoreSub，
        // 否则顶栏返回键的 navigation.goBack() 回不到「更多」列表。
        return shell(
          subPageShell(<ImageGenScreen onBack={stableBackFromMoreSub} />),
        );
      case 'imageEnhance':
        return shell(moreSubShell('图像增强', <ImageEnhanceScreen />));
      case 'modelDock':
        // 模型扩展坞：多引擎路由 / BYOK 密钥 / 上下文记忆 + 对话入口
        return shell(
          subPageShell(<ModelDockScreen header={subHeader('模型扩展坞')} />),
        );
      case 'diskInfer':
        // 磁盘推理（实验）：权重留在磁盘流式读，专供极限场景/把玩
        return shell(
          subPageShell(<DiskInferScreen header={subHeader('磁盘推理')} />),
        );
      case 'qqbot':
        // QQ 机器人完整版（UI 预览）：NapCat 环境 / 麦麦数字生命
        return shell(
          subPageShell(<QqBotScreen header={subHeader('QQ 机器人·完整版')} />),
        );
      case 'qqbotLite':
        // QQ 机器人一体机：OneBot WS 客户端 + App 自己的模型回答
        return shell(
          subPageShell(<QqBotLiteScreen header={subHeader('QQ 机器人')} />),
        );
      case 'cloudApi':
        // 云端管理 = 设置里的「AI 服务」子页，由 switchMoreSub 直接带参跳转
        return null;
      default:
        return (
          <MoreScreen
            header={headerFor('more')}
            onOpen={stableSwitchMoreSub}
          />
        );
    }
  };

  const renderHome = () => {
    if (homeSub === 'chat') {
      return (
        <View style={tabStyles.tabContent}>
          <ChatScreen onBackToHome={() => stableSwitchHomeSub('main')} />
        </View>
      );
    }
    return (
      <HomeScreen
        header={headerFor('home')}
        onStartChat={() => stableSwitchHomeSub('chat')}
        onOpenTts={() => stableOpenMore('tts')}
        onOpenVoiceChange={() => stableOpenMore('voiceChange')}
        onOpenVoiceClone={() => stableOpenMore('voiceClone')}
        onOpenVision={() => stableOpenMore('vision')}
        onOpenGptSovits={() => stableOpenMore('gptsovits')}
        onOpenModelDock={() => stableOpenMore('modelDock')}
        onOpenImageEnhance={() => stableOpenMore('imageEnhance')}
        onOpenMore={() => stableSwitchTab('more')}
      />
    );
  };

  // 深色模式换压暗版图标，保证两种主题下观感一致
  const tabIcons = tabIconsFor(theme.dark);
  const tabs: {
    key: TabKey;
    label: string;
    icon: TabIcon;
    render: () => React.ReactNode;
  }[] = [
    {
      key: 'home',
      label: '首页',
      icon: tabIcons.home,
      render: renderHome,
    },
    {
      key: 'models',
      label: '模型',
      icon: tabIcons.models,
      render: () => <ModelsScreen header={headerFor('models')} />,
    },
    {
      key: 'more',
      label: '更多',
      icon: tabIcons.more,
      render: renderMore,
    },
    {
      key: 'profile',
      label: '我的',
      icon: tabIcons.profile,
      render: () => <ProfileScreen header={headerFor('profile')} />,
    },
  ];

  const tabByKey = (k: TabKey) => tabs.find(t => t.key === k) ?? tabs[0];
  /**
   * scene element 长期缓存（2026-11-24：返回首页卡顿根治）。
   *
   * 旧实现只在转场窗口（transitionBusy / hardwareTex / 纹理释放帧）内复用，
   * 交接帧还主动清空缓存、强制重建一次首页；Drawer 路由（设置页等）的
   * 焦点切换又完全绕过这个窗口。于是返回首页时首页 14+ 玻璃卡 + 轮播
   * + 宫格整棵树会被重建一到两次，低端机上就是「定住两三秒」。
   *
   * 现在改为长期复用：
   *   · cacheKey 已含 homeSub / moreSub / tab key，目标页内容变了自然换 key
   *     并重新生成，不会被旧页面顶掉；
   *   · 回首页这类目标内容没变的场景直接复用同一 element，零整树重建；
   *   · 回调用 navActionsRef 转发到最新函数，不会拿到旧闭包（见上文）；
   *   · 主题 / 语言 / 壁纸 / 未读数等真正影响画面的状态进 sceneVisualKey，
   *     变化时才清缓存，保证观感和以前逐帧重建时完全一致；
   *   · 各页仍是 observer，自己订阅 store，数据变化照常更新。
   */
  const sceneCacheRef = React.useRef<Record<string, React.ReactNode>>({});
  const sceneVisualKey = JSON.stringify({
    dark: theme.dark,
    colorScheme: uiStore.colorScheme,
    style: uiStore.themeStyle,
    frosted: uiStore.frosted,
    translucent: uiStore.frostedTranslucent,
    sheen: uiStore.sheenEffect,
    language: uiStore.language,
    bg: uiStore.randomHomeBg ? uiStore.sessionBgSeed : uiStore.homeBgIndex,
    topInset: insets.top,
    unread: notificationsStore.unreadCount,
  });
  const sceneVisualKeyRef = React.useRef(sceneVisualKey);
  const [, forceSceneCacheRefresh] = React.useState(0);
  useEffect(() => {
    if (sceneVisualKeyRef.current !== sceneVisualKey) {
      sceneVisualKeyRef.current = sceneVisualKey;
      sceneCacheRef.current = {};
      // ref 变化不会触发渲染：必须 bump 一次 state，
      // 否则当前这帧仍显示旧 element，缓存清了却没人重新生成。
      forceSceneCacheRefresh(v => v + 1);
    }
  }, [sceneVisualKey]);

  // 槽位里的页面（可能为空槽）
  const slotPage = (i: 0 | 1) => {
    const k = slots[i];
    if (!k) {
      return null;
    }
    const cacheKey =
      k === 'home' ? `home:${homeSub}` : k === 'more' ? `more:${moreSub}` : k;
    const cached = sceneCacheRef.current[cacheKey];
    if (cached !== undefined) {
      return cached;
    }
    const el = tabByKey(k).render();
    sceneCacheRef.current[cacheKey] = el;
    return el;
  };
  const isSubPage = homeSub === 'chat' || moreSub !== 'list';

  /**
   * 底部胶囊栏的显隐过渡（0 = 在场，1 = 隐藏）。
   *
   * ⚠️ 2026-11-05：「打开 / 退出一个功能卡片」时最明显的冲突就出在这里。
   *
   * 之前胶囊栏是 `{!isSubPage && (...)}` **条件渲染**：
   *   · 打开卡片 → `moreSub` 变成二级页 → 胶囊栏**瞬间卸载**；同一时刻
   *     页面正在 400ms 滑入 —— 底部「啪」地消失，视觉上像被抽走一块。
   *   · 退出卡片 → 又瞬间重新挂载，而且重挂会把选中指示器的位置、
   *     按压缩放全部重置回初始值 —— 又是一次跳变。
   *
   * 现在胶囊栏**常驻渲染**，用「下移 + 淡出」做层级过渡：
   * 退场 200ms（M3 Exit）、入场 400ms（M3 Enter），与页面转场同档，
   * 隐藏期间 `pointerEvents=none` 不接收触摸，挂载状态不丢。
   */
  const barHidden = React.useRef(new Animated.Value(isSubPage ? 1 : 0)).current;
  useEffect(() => {
    // 三元表达式会让 TS 把结果推断成 union，无法 spread 进
    // RNEasing.bezier(x1,y1,x2,y2) 的定长参数，先取出再按分量传。
    const c = isSubPage
      ? BEZIER.emphasizedAccelerate
      : BEZIER.emphasizedDecelerate;
    Animated.timing(barHidden, {
      toValue: isSubPage ? 1 : 0,
      duration: MOTION_ENABLED
        ? isSubPage
          ? TRANSITION.exit
          : TRANSITION.subPage
        : 1,
      easing: RNEasing.bezier(c[0], c[1], c[2], c[3]),
      // ⚠️ 必须 false：这条动画和 barShiftAnim 挂在**同一个** Animated.View 上，
      // 而 barShiftAnim 驱动的是 left/right（布局属性，只能 JS 驱动）。
      // 只要该节点上有一个值走原生驱动，RN 就会把这个节点的整套 style 推给
      // NativeAnimatedModule，于是 left/right 报
      // 「Style property 'left'/'right' is not supported by native animated module」
      // 并在开发包里弹 Console Error 框（用户看到的那条「小错误」）。
      // 整条栏一起走 JS 驱动，行为一致、也不再报错。
      useNativeDriver: false,
    }).start();
  }, [isSubPage, barHidden]);

  // ── 左右滑动手势切换 Tab（跟手）──────────────────────────────
  // 手指拖着两页一起平移（当前页退场、目标页进场），指示器按比例跟着走；
  // 松手时位移过三成（或甩得快）就翻过去，否则弹回原位。
  // 只在主 Tab 页启用手势；子页（对话 / 更多二级页）不启用，避免和内部
  // 滚动、侧滑返回打架。垂直滚动不抢：|dx| > |dy|×1.2 才接管。

  /**
   * 兜底：翻页过程中 App 切到后台，动画会被系统挂起且不一定恢复。
   * 回来时如果 dragDir 还停在非 0，两页就会并排卡死。统一强制落定。
   */
  React.useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active') {
        // ── 回前台兜底：整层内容可能停在「不可见」状态 ─────────────────
        // 退出用的 exitOpacity 包着整个 Tab 壳（页面 + 底栏胶囊）。若退出
        // 动画播完时 Activity 只是被系统退到后台（MIUI/HyperOS 常见，进程
        // 又被前台保活服务留着），再点图标回来 JS 不会重挂，这一层就永久
        // 停在 opacity=0 —— 用户看到的只有根层壁纸，没有任何按键。
        // 正常回前台时它本来就是 1；stopAnimation 之后再置 1 没有副作用。
        exitOpacity.stopAnimation();
        exitOpacity.setValue(1);
        transitionBusy.current = false;
        return;
      }
      // ⚠️ 这里同时看两个标志位。
      //
      // 只看 dragDir 是不够的：切后台发生在「松手之后、补完动画跑一半」
      // 这段窗口时，dragDir 已经被 settleFlip 归零，但 slotX 上仍然挂着
      // 一个 spring —— 那个 spring 的 JS 回调在后台不会执行，
      // finishFlip 也就永远不会调用，frontSlot 停在旧值、flipping 卡在 true。
      // 回前台就是两页并排 / 位置错乱。
      //
      // flipRunning 覆盖的正是这段「已归零但动画未落定」的窗口。
      if (dragDir.current !== 0 || flipRunning.current) {
        dragDir.current = 0;
        dragProgress.current = 0;
        setFlipping(false);
        closeFlipGate();
        // 掐掉所有还在跑的位移/阻尼动画，否则它们会在回前台后继续写值。
        slotX[0].stopAnimation();
        slotX[1].stopAnimation();
        // ⚠️ 必须按 frontSlot 归位，**不能**硬编码 0 / 1。
        //
        // 原来写死 `slotX[0]=0; slotX[1]=屏宽`，等于假设「前台永远是 slot0」。
        // 但翻过一次页后 frontSlot 就变成 1 了 —— 这时切后台再回来，
        // 前台页（在 slot1）被推到 +屏宽 之外，slot0 里那个旧页却停在 0，
        // 就是用户看到的「两页并排 / 露白 / 内容错位」。
        //
        // 按 frontSlot 归位则不改变当前页：前台归 0，备用槽推到屏外。
        slotX[frontSlot].setValue(0);
        slotX[frontSlot === 0 ? 1 : 0].setValue(pageWidth);
        panX.stopAnimation();
        panX.setValue(0);
      }
    });
    return () => sub.remove();
    // frontSlot 必须进依赖：否则回调里拿到的是首帧那个 0，
    // 又退化成「硬编码前台槽」。pageWidth 同理（横竖屏切换后要重新归位）。
    // exitOpacity 也进依赖：回前台的可见性兜底要用同一个实例。
  }, [panX, closeFlipGate, frontSlot, slotX, pageWidth, exitOpacity]);

  /**
   * 收尾：不管是正常松手还是被系统中断，都走这里落定。
   * 分支：没在翻（边界阻尼）→ 弹回；翻了 → 过半翻过去 / 不到弹回来。
   *
   * `fromBar` 标记这次手势来自底栏胶囊。
   *
   * ⚠️ 为什么底栏必须单独处理速度阈值：
   *   `g.vx` 是**手势坐标系**里的速度。内容区是屏像素/秒，底栏是胶囊
   *   像素/秒，两者量级差 `barDragScale` 倍（约 4~8 倍）。
   *   原来统一用 `|vx| > 0.5` 判「甩了一下」—— 对底栏来说，手指轻点时
   *   那 6px 抖动产生的速度就已经远大于 0.5，于是**点一下 Tab 就翻一页**，
   *   页面乱跳。所以底栏只认进度，不认速度。
   */
  const settleFlip = (g: {dx: number; vx: number}, fromBar = false) => {
    const idx = TAB_KEYS.indexOf(activeTab);
    const dir = dragDir.current;

    if (dir === 0) {
      // 只是边界阻尼，弹回去。
      //
      // ⚠️ 边界是「已经拉到头的硬墙」，回弹会让人以为还能再拉一点。
      // 现在所有弹簧都是临界阻尼，这里取 DAMPED_DRAG 的 Medium 刚度
      // 只是让「一下收住」更干脆（Low 档偏软）。
      Animated.parallel([
        motionSpring(slotX[frontSlot], {
          toValue: 0,
          ...SPRING_DAMPED_DRAG,
          useNativeDriver: false,
        }),
        motionSpring(panX, {
          toValue: 0,
          ...SPRING_LIQUID_INDICATOR,
          useNativeDriver: false,
        }),
      ]).start();
      return;
    }

    // 过半就翻过去，否则弹回原页。
    //
    // 内容区：速度大时给个更低的门槛，轻轻一甩也算数 —— 这是滑动手势该有的手感。
    // 底栏：**只认进度**。胶囊上的速度量级小得多，任何一次轻点抖动都会
    //       被当成「甩」→ 点 Tab 却翻页，页面乱跳。
    const passed = fromBar
      ? dragProgress.current > 0.3
      : dragProgress.current > 0.3 || Math.abs(g.vx) > 0.5;
    const target = TAB_KEYS[idx + dir];
    const from = dragProgress.current;

    if (passed && target) {
      // 接着手指离开的位置补完剩下的行程，不会跳
      animateFlip(dir, from, 1, () => finishFlip(target));
    } else {
      animateFlip(dir, from, 0, () => cancelFlip());
    }
    // 指示器的偏移始终弹回 0（和内容归位同步）。
    // ⚠️ 必须用和 slotX 同一套物理弹簧参数（SPRING_LIQUID_INDICATOR），
    // 不能用 speed/bounciness —— 两套参数收敛时间不同，指示器和内容
    // 就会一先一后落定，中途看着像「指示器掉队」。
    motionSpring(panX, {
      toValue: 0,
      ...SPRING_LIQUID_INDICATOR,
      useNativeDriver: false,
    }).start();
  };

  // 底栏实测宽度。用来把「在胶囊上拖了多远」换算成「翻了多远」：
  // 胶囊一个 Tab 的宽度 ≈ 一页，所以拖动一个 Tab 宽就翻一整页。
  const barWidth = React.useRef(0);

  /**
   * 跟手拖拽的唯一入口。
   *
   * `dx` 是**换算到内容坐标系**的位移（内容区直接就是手指位移；
   * 底栏要按「一个 Tab 宽 = 一页」放大后再传进来）。
   *
   * 之所以两处共用一份：
   *   · 位移 / 进度 / 指示器偏移 / 边界阻尼必须完全同步，各写一份必然跑偏；
   *   · panX.setValue(dx) 里 panX 的单位就是内容像素 —— 指示器通过
   *     `baseX - panX * (tabSpacing/pageWidth)` 折算，所以只要 dx 是内容
   *     坐标系的值，底栏拖动时指示器也正好跟着手指走。
   */
  const applyDrag = React.useCallback(
    (dx: number, rawDx: number = dx) => {
      // 上一次翻页的弹簧还在收尾 → 直接拒绝。
      //
      // ⚠️ 这里必须用 settling 这个 ref，不能用 flipping 状态：
      // flipping 是 React state，在手势回调里读到的是**上一帧**的值，挡不住。
      // 收尾期间任何 setValue 都会和还在跑的 spring 抢同一个 Animated.Value，
      // 值互相覆盖 —— 就是「两页位置错乱」的直接原因。
      if (dragDir.current === 0 && settling.current) {
        return;
      }

      const idx = TAB_KEYS.indexOf(activeTab);
      const w = pageWidth;

      // 方向还没定：先判断有没有相邻页可翻。
      //
      // ⚠️ 这里用 rawDx 判门槛和阻尼，不用放大后的 dx。
      // 底栏的 dx 被 barDragScale 放大了约 7 倍，如果拿它当门槛，
      // 手指动 1px 就会起翻页；拿它算边界阻尼，页面会窜出 1/4 屏。
      // 内容区两者相同（rawDx 缺省等于 dx），行为不变。
      if (dragDir.current === 0) {
        if (Math.abs(rawDx) < 8) {
          return;
        }
        const dir: -1 | 1 = rawDx < 0 ? 1 : -1;
        const target = TAB_KEYS[idx + dir];
        if (!target) {
          // 到头了：当前页跟着手指走一小段，给「拉不动」的物理反馈
          slotX[frontSlot].setValue(rawDx * 0.35);
          panX.setValue(rawDx * 0.35);
          return;
        }
        // 立刻把目标页挂到另一个槽位。当前页仍然满屏在位，只是
        // 右/左边开始露出目标页 —— 看到的是「第二页跟着一起来」，不是白屏。
        startFlip(dir, target);
      }

      const dir = dragDir.current;
      const p = Math.max(0, Math.min(1, (-dx / w) * dir));
      dragProgress.current = p;
      // 100% 跟手：位移直接由 dx 决定，中间不经过任何状态
      slotX[frontSlot].setValue(-dir * w * p);
      slotX[frontSlot === 0 ? 1 : 0].setValue(dir * w * (1 - p));
      panX.setValue(dx);
    },

    [activeTab, panX, slotX, pageWidth, frontSlot, startFlip],
  );

  /**
   * 底栏拖动 → 内容位移的放大系数。
   *
   * 胶囊总宽约等于 4 个 Tab，直接拿手指位移当内容位移的话，
   * 在胶囊上根本拖不满一屏（最多拖出 1/5 页），松手永远弹回 ——
   * 表现就是「滑栏没反应」。
   *
   * BAVoice 的 LiquidBottomTabs 是**按 Tab 计距**的：
   * 指示器移动一个 Tab 宽 = 翻一页。这里照这个语义换算。
   */
  const barDragScale = React.useCallback(() => {
    const tabs = Math.max(1, TAB_KEYS.length);
    // 兜底：还没量到宽度时按屏宽估一个（不会比真实值小太多）
    const total = barWidth.current > 0 ? barWidth.current : pageWidth;
    const perTab = Math.max(48, total / tabs);
    return pageWidth / perTab;
  }, [pageWidth]);

  const panResponder = React.useMemo(
    () =>
      PanResponder.create({
        // ⚠️ flipRunning 是第一道闸门（animateFlip 里设的）。
        // 上一次翻页的 spring 还在跑时，这里直接不接管手势 —— 它的尾巴
        // 期间 slotX 仍在被逐帧写入，此时再叠一层 setValue 就是错乱。
        onMoveShouldSetPanResponder: (_e, g) =>
          // ⚠️ 翻页关闭时这里必须为 false，否则手势照旧接管、
          // 逐帧 setValue 仍然在写 slotX，只是没有动画收尾 —— 更乱。
          FLIP_ENABLED &&
          MOTION_ENABLED &&
          !flipRunning.current &&
          !isSubPage &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.2 &&
          Math.abs(g.dx) > 8,
        onPanResponderMove: (_e, g) => applyDrag(g.dx),
        onPanResponderRelease: (_e, g) => {
          settleFlip(g);
        },
        /**
         * ⚠️ 这个回调千万别漏。
         * 手势被系统中断时（父/子 ScrollView 夺权、来电、通知栏下拉、
         * Android 返回键打断……）走的是 onPanResponderTerminate，
         * **不会**触发 onPanResponderRelease。
         * 漏掉它 = dragDir 永远停在非 0、翻页动画永远不播，
         * 两页就永久并排卡在中间（用户实测就是这个现象）。
         */
        onPanResponderTerminate: (_e, g) => {
          settleFlip(g);
        },
        onPanResponderTerminationRequest: () => false,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applyDrag, isSubPage, panX, slotX, frontSlot],
  );

  /**
   * 底栏专用手势：在胶囊上左右拖 = 切页（BAVoice 的 LiquidBottomTabs）。
   *
   * 和内容区手势的区别只有两点：
   *   1) 位移先乘 barDragScale，让「拖一个 Tab 宽」等于「翻一整页」；
   *   2) 接管阈值低一点（6px）—— 胶囊本身窄，用 8px 会觉得「滑不动」。
   *
   * 轻点不受影响：只在真正移动后才接管，手指没动时事件仍然落到里面的
   * PillItem，onPress / 触点散光照常。
   */
  const barPanResponder = React.useMemo(
    () =>
      PanResponder.create({
        /**
         * ⚠️ 必须用 capture 阶段申请，不能只靠冒泡。
         *
         * 胶囊里每个 Tab 都是可点的（Pressable / Touchable）。手指按下时
         * **子节点先成为 responder**；之后父级想在冒泡阶段接管，得等子节点
         * 通过 onResponderTerminationRequest 主动让出。Pressable 默认会放行，
         * 但一旦它进入按压/长按态就可能不放 —— 表现就是「滑胶囊时灵时不灵」。
         *
         * capture 是自上而下先问父级，因此横向拖动一定先被这里拿到。
         *
         * ⚠️ 阈值必须是 12px，不能是 6px。
         * 6px 太小：正常轻点 Tab 时手指抖动轻松超过 6px，于是「点一下」
         * 被当成拖动接管 —— 轻点事件被吞掉（PillItem 收不到 onPress），
         * 同时还会起一次翻页再弹回，看起来就是「点 Tab 页面乱跳」。
         * 12px 高于日常抖动，轻点能稳稳落到 Tab 上。
         */
        onMoveShouldSetPanResponderCapture: (_e, g) =>
          FLIP_ENABLED &&
          MOTION_ENABLED &&
          !flipRunning.current &&
          !isSubPage &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.5 &&
          Math.abs(g.dx) > 12,
        onMoveShouldSetPanResponder: (_e, g) =>
          FLIP_ENABLED &&
          MOTION_ENABLED &&
          !flipRunning.current &&
          !isSubPage &&
          Math.abs(g.dx) > Math.abs(g.dy) * 1.5 &&
          Math.abs(g.dx) > 12,
        onPanResponderMove: (_e, g) => applyDrag(g.dx * barDragScale(), g.dx),
        onPanResponderRelease: (_e, g) => {
          settleFlip(g, true);
        },
        onPanResponderTerminate: (_e, g) => {
          settleFlip(g, true);
        },
        onPanResponderTerminationRequest: () => false,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [applyDrag, barDragScale, isSubPage],
  );
  // 原生液态玻璃组件（Android 13+ 才有；更低版本为 null → 走磨砂的 pillBar 分支）
  const LiquidGlass = liquidGlass ? getGlassComponent() : null;
  /**
   * 底栏玻璃参数：色调与页面卡片一致（#F1F2F7 / #1C2027），无描边。
   * 2026-11-04 「暗色下白蒙蒙要更清透」：暗色 alpha 单独降到 0.17
   * （浅色保持 0.24 不变）——暗玻璃靠 tint 变暗而不是加实来显形。
   */
  const USE_NATIVE_BAR_GLASS = true;
  const BAR_TINT = theme.dark ? '#1C2027' : '#F1F2F7';
  const BAR_TINT_ALPHA = theme.dark ? 0.17 : 0.24;

  // ── 触碰光效：手指按到胶囊栏，从触点散开一圈光 ──────────────
  // 事件挂在最外层壳上（touch 事件会从里面的按钮冒泡上来，
  // 所以既拿得到触点，又不会抢走按钮的点击）。
  //
  // ⚠️ 光效的 state 收在 BarTouchLights 子组件里、经 ref 触发：
  // 以前直接放在这里时，每次按底栏 setRipples 都会让 MainTabs 整体重渲染，
  // 四个页面的元素全部重建 + diff 一遍 —— 低端机上就是「切换卡」。
  // 现在按压只重渲染光效本身，页面树完全不动（观感无任何变化）。
  const barRef = React.useRef<View>(null);
  const barOriginX = React.useRef(0);
  const barTouchLightsRef = React.useRef<{
    spawn: (e: any, fallbackLocalX: number) => void;
  } | null>(null);
  const onTouchLight = React.useCallback((e: any, fallbackLocalX: number) => {
    barTouchLightsRef.current?.spawn(e, fallbackLocalX);
  }, []);

  // 选中胶囊的背景色：液态玻璃时与胶囊栏同档中性磨砂玻璃（去掉原来的蓝色），
  // 普通模式用主题容器色。仅改颜色，指示器滑动/缩放动画与 PillItem 一律不动。
  const indicatorColor = liquidGlass
    ? theme.dark
      ? 'rgba(28, 32, 39, 0.36)'
      : 'rgba(241, 242, 247, 0.36)'
    : theme.colors.secondaryContainer;

  // 底部 Tab 栏整体交给 CustomTabBar（滑动指示器 + 按压反馈都在里面）
  const pillItems = (
    <CustomTabBar
      tabs={tabs}
      activeKey={activeTab}
      onSelect={switchTab}
      styles={tabStyles}
      indicatorColor={indicatorColor}
      onTouchLight={onTouchLight}
      panX={panX}
      screenWidth={screenWidth}
    />
  );

  // 顶部栏：标题靠最左，右侧是「模块」样式的设置按钮；
  // 作为页面内容的第一个子元素渲染，所以向下滚动时会跟着内容一起往上消失。
  //
  // ⚠️ 必须是「按 Tab 生成」的函数，不能是共享的单一 element。
  // 翻页时两个槽位同时在场、共用同一个 element 的话，两页顶栏会长得
  // 一模一样（都是当前页的标题），拖到一半就露馅了。
  // 顶栏也走玻璃：SurfaceCard 在非玻璃风格下还原成原来的实底 View，
  // 液态玻璃风格下换成真·玻璃（下两角按 MIUIX 的 20 磨圆，上两角留直角）。
  // 转场钉顶：翻页壳浮起/下沉时顶栏钉在屏幕顶部，只有内容位移
  //（转场中顶部不再露出壁纸缝）。见 usePinnedTopBarStyle。
  const topBarPin = usePinnedTopBarStyle();

  const headerFor = (key: TabKey) => (
    <Reanimated.View style={topBarPin}>
      <SurfaceCard
        // 顶栏贴屏幕左右边缘，实底模式的自动发丝描边会在这里画出一圈多余的线
        noSolidOutline
        // 顶栏固定不动：静态磨砂（整页壁纸高斯模糊），不逐帧抓屏（分层混合）
        staticFrost
        style={[
          tabStyles.header,
          {
            height: HEADER_HEIGHT + insets.top + HEADER_EXTRA,
            paddingTop: insets.top,
            paddingBottom: HEADER_EXTRA,
            // 2026-12-04：模型/更多两页的顶栏已提到滚动容器外固定（见
            // ModelsScreen / MoreScreen）。tabStyles.header 自带的 marginBottom:10
            // 原本是「顶栏与内容」的间距、跟着内容一起滚走；顶栏固定后它变成
            // 顶栏与滚动区之间的永久缝隙，向下翻时露出一条清晰壁纸。
            // 这两页归零；首页/我的顶栏仍在滚动容器内，保持 10 不变。
            marginBottom: key === 'models' || key === 'more' ? 0 : 10,
            // 磨砂开启时，四个 Tab 顶栏统一与磨砂卡片同透明（frostedSurface，
            // 2026-11-15：原来只有首页特殊处理，模型/更多/我的顶栏在 MIUIX
            // 磨砂下是不透明白）；关闭时恢复实底
            backgroundColor: uiStore.frosted
              ? frostedSurface(theme)
              : headerBg(theme),
          },
        ]}>
        {/* 光效：顶栏同样叠加流动高光带，和底栏保持一致。
          由「设置 → 光效」开关控制（与玻璃无关，两种模式都能开）。 */}
        {uiStore.sheenEffect ? (
          <>
            <View pointerEvents="none" style={tabStyles.pillBarHighlight}>
              <LinearGradient
                colors={
                  theme.dark
                    ? [
                        'rgba(248,250,252,0.15)',
                        'rgba(248,250,252,0.04)',
                        'rgba(248,250,252,0)',
                      ]
                    : [
                        'rgba(255,255,255,0.30)',
                        'rgba(255,255,255,0.07)',
                        'rgba(255,255,255,0)',
                      ]
                }
                start={{x: 0, y: 0}}
                end={{x: 0, y: 1}}
                style={StyleSheet.absoluteFill}
              />
            </View>
            <GlassSheen dark={theme.dark} />
          </>
        ) : null}
        {key === 'profile' && (
          <SurfaceCard
            onPress={() => (navigation as any).openDrawer?.()}
            radius={headerModuleRadius()}
            rimWidth={1.4}
            style={[
              tabStyles.headerActionGlass,
              tabStyles.headerActionSolid,
              tabStyles.headerMenu,
            ]}
            contentStyle={tabStyles.headerActionContent}
            accessibilityRole="button"
            accessibilityLabel="打开侧边栏">
            <Icon
              name="menu"
              size={HEADER_ICON_SIZE}
              color={theme.colors.onSurface}
            />
          </SurfaceCard>
        )}
        <Text style={tabStyles.headerTitle}>
          {key === 'home'
            ? 'OnDevice Kit'
            : tabs.find(t => t.key === key)?.label}
        </Text>
        <View style={tabStyles.headerSpacer} />
        {(key === 'home' || key === 'profile') && (
          <SurfaceCard
            onPress={() => navigation.navigate(ROUTES.NOTIFICATIONS)}
            radius={headerModuleRadius()}
            rimWidth={1.4}
            style={[
              tabStyles.headerActionGlass,
              tabStyles.headerActionSolid,
              {marginRight: 10},
            ]}
            contentStyle={tabStyles.headerActionContent}
            accessibilityRole="button"
            accessibilityLabel="通知">
            <Icon
              name="bell-outline"
              size={HEADER_ICON_SIZE}
              color={theme.colors.onSurface}
            />
            {notificationsStore.unreadCount > 0 && (
              <View
                pointerEvents="none"
                style={tabStyles.headerUnreadDot}
                testID="header-notification-dot"
              />
            )}
          </SurfaceCard>
        )}
        {(key === 'home' || key === 'profile') && (
          <SurfaceCard
            onPress={() => setQQModalVisible(true)}
            radius={headerModuleRadius()}
            rimWidth={1.4}
            style={[
              tabStyles.headerActionGlass,
              tabStyles.headerActionSolid,
              {marginRight: 10},
            ]}
            contentStyle={tabStyles.headerActionContent}
            accessibilityRole="button"
            accessibilityLabel="QQ 交流群">
            <QQIcon
              width={HEADER_ICON_SIZE}
              height={HEADER_ICON_SIZE}
              color={theme.colors.onSurface}
            />
          </SurfaceCard>
        )}
        <SurfaceCard
          onPress={() => navigation.navigate('Settings')}
          radius={headerModuleRadius()}
          rimWidth={1.4}
          style={[tabStyles.headerActionGlass, tabStyles.headerActionSolid]}
          contentStyle={tabStyles.headerActionContent}
          accessibilityRole="button"
          accessibilityLabel="设置">
          <Icon
            name="cog-outline"
            size={HEADER_ICON_SIZE}
            color={theme.colors.onSurface}
          />
        </SurfaceCard>
      </SurfaceCard>
    </Reanimated.View>
  );

  /**
   * 成对转场时给「上层那一页」垫的底。
   *
   * 页面容器本身是透明的（壁纸由根层 / Drawer screenLayout 统一提供，
   * 上一轮刚让对话页也能透出壁纸）。两层页面一旦同时在场，上层空白处
   * 就会把下层内容透出来 —— 反而比原来更糊。BAVoice 里每个 screen 自带
   * 不透明 Surface，这里用**同一张壁纸 + 同一层蒙版**复刻：两层各自是
   * 完整画面，谁在上面就只看得到谁。
   *
   * 只在转场的 220ms 内渲染，常态页面仍透明、共用全局壁纸，零视觉变化。
   */
  const renderSceneBackdrop = () => (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* 与根层 / screenLayout 完全同一层共享壁纸，转场 220ms 内才渲染 */}
      <FrostedWallpaper source={currentPageBg.source} />
    </View>
  );

  return (
    <Animated.View style={[tabStyles.tabContainer, {opacity: exitOpacity}]}>
      {/*
        翻页容器：手势挂在这一层。
        内层是**两个固定槽位**（key 固定为 slot0/slot1，所以组件实例
        原地复用，翻页收尾只是把 frontSlot 指针一翻 —— 不卸载、不重挂、
        不会跳位，也不会出现两页并排重叠）。
        两个槽位各自 absoluteFill 铺满整屏、位移互补，任何进度下都拼满，
        底色永远露不出来。
        内层再分「新页层 / 旧页快照层」两条轨道，供成对转场使用：
        前进时父子页同时向右推，返回时子页滑走、父页视差回位。
      */}
      <Reanimated.View
        {...panResponder.panHandlers}
        // zIndex:0 建立 stacking context：下面两条转场轨道的 zIndex 只在
        // 这一层内部比较，不会盖到同级的底部胶囊栏上。
        style={[tabStyles.tabContent, {zIndex: 0}]}>
        {/*
          两个固定槽位（key 固定 → 组件实例原地复用）。

          ⚠️ 备用槽**不要 display:none**，就让它停在屏幕外（translateX = ±屏宽）。
          display:none 的话每次翻页都要重做一遍全量布局 + FlatList 重新渲染
          item，这才是「翻页不流畅」的真正大头；停在屏幕外则布局早已算好，
          翻页只改一个 transform，几乎零成本 —— 也就等于「预渲染好了」。

          两个槽位各自 absoluteFill 铺满、位移互补，任何进度下都拼满 ——
          底色永远露不出来，白屏在结构上不可能发生。

          ScreenActiveProvider / SuppressInitialProvider 保留给历史结构兼容：
          2026-11-06 起 Entrance 已静态化，页面动效统一由外层
          pageFade 单层承担（见 PageFade.tsx），这两个 Provider 不再
          驱动任何动画，但保留可避免改动 111 处调用点。
        */}
        <SuppressInitialProvider suppress={suppressEnter}>
          {/*
            页面级「淡出淡入 + 浮起落位」：整页只有这一层壳，位移与透明度
            同源（见 PageFade.tsx）。静止时进度恒为 1 → 透明度恒为 1，
            所以这一层只在转场窗口里有观感，不参与日常画面的合成。
            ⚠️ 必须单独一层 —— RN 的 style 数组合并时 transform 是「后者
            覆盖前者」，不能和下面 contentShellStyle 的 translateX 放同一个
            style 数组里，否则两条 transform 会互相顶掉。
          */}
          <Reanimated.View
            renderToHardwareTextureAndroid={pageFade.hardwareTex}
            style={[StyleSheet.absoluteFillObject, pageFade.animatedStyle]}>
            <Reanimated.View
              style={[
                StyleSheet.absoluteFillObject,
                contentShellStyle,
                // 前进：新页压在旧页上（推入）；返回：父页在下，子页盖着滑走
                {zIndex: sceneDir > 0 ? 2 : 1},
              ]}>
              {/* 前进时新页在上：给它垫底，别把退让中的旧页透出来 */}
              {outgoingScene != null && sceneDir > 0 && renderSceneBackdrop()}
              {/* 把翻页壳的浮起进度下发给页内顶栏（headerFor /
                SubPageHeader），转场期间顶栏钉在屏幕顶部。 */}
              <PageFadeProgressContext.Provider value={pageFade.progress}>
                {[0, 1].map(i => {
                  const scene = slotPage(i as 0 | 1);
                  // 冻结当前前台页 element，供下一次转场做 outgoing 快照。
                  // render 期间写 ref 是幂等的，不会触发额外渲染。
                  if (i === frontSlot) {
                    liveSceneRef.current = scene;
                  }
                  return (
                    <ScreenActiveProvider
                      key={`slot${i}`}
                      active={i === frontSlot && !flipping}>
                      <Animated.View
                        style={[
                          tabStyles.pageSlot,
                          {transform: [{translateX: slotX[i]}]},
                        ]}>
                        {scene}
                      </Animated.View>
                    </ScreenActiveProvider>
                  );
                })}
              </PageFadeProgressContext.Provider>
            </Reanimated.View>
          </Reanimated.View>
        </SuppressInitialProvider>
        {/*
          旧页快照层：转场期间与新页同时在场，走 SCENE_TRACK 的
          exit / popExit 轨道。它只是一层 220ms 的视觉残影 ——
          pointerEvents=none 不抢交互，ScreenActiveProvider(false)
          不播入场动画，落定即卸载。
        */}
        {outgoingScene != null && (
          <Reanimated.View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFillObject,
              outgoingStyle,
              {zIndex: sceneDir > 0 ? 1 : 2},
            ]}>
            {/* 返回时子页在上：垫底，滑走过程中不把底下父页透出来 */}
            {sceneDir < 0 && renderSceneBackdrop()}
            {/*
              双保险：外层 active=false 管住普通页面；有些二级页内部自己
              套了 ScreenActiveProviderDeferred（内层 Provider 会覆盖外层），
              所以用 SuppressInitial 再挡一次「重新挂载后的首次入场」。
            */}
            <SuppressInitialProvider suppress>
              <ScreenActiveProvider active={false}>
                {outgoingScene}
              </ScreenActiveProvider>
            </SuppressInitialProvider>
          </Reanimated.View>
        )}
      </Reanimated.View>
      {/* QQ 群二维码弹窗：顶栏 QQ 图标点击弹出，Modal 自带独立窗口不受翻页影响 */}
      <QQGroupModal
        visible={qqModalVisible}
        onClose={() => setQQModalVisible(false)}
      />
      {/* 胶囊栏常驻：用过渡隐藏代替条件卸载（原因见 barHidden 注释） */}
      {
        // 外层壳负责定位（浮在内容之上），内层只负责外观
        <Animated.View
          ref={barRef}
          pointerEvents={isSubPage ? 'none' : 'auto'}
          // measureInWindow 拿到胶囊的绝对左端 + 宽度：
          // 左端用来把 pageX 换算成局部坐标（触点散光），
          // 宽度用来把「在胶囊上拖了多远」换算成「翻了多远」（barDragScale）。
          onLayout={() =>
            barRef.current?.measureInWindow((x, _y, w) => {
              barOriginX.current = x;
              if (w > 0) {
                barWidth.current = w;
              }
            })
          }
          // 手势也挂到胶囊栏上：直接在底部栏左右拖同样能翻页。
          // BAVoice 的 LiquidBottomTabs 就是这个交互 —— 指示器跟着手指走，
          // 松手吸附到最近的 Tab。
          // 轻点不受影响：要水平移动超过 6px 才接管，轻点仍由里面的
          // PillItem 收到并触发 onPress/散光。
          {...barPanResponder.panHandlers}
          // 切到模型页时，整条栏右侧要给「添加模型」按钮让位（pillBarShifted）。
          // 用 barShiftAnim 平滑插值 left/right（320ms ease-in-out），而不是瞬间换样式，
          // 于是栏体、内部 tab、选中指示器一起顺滑收缩/展开，过渡自然。
          style={[
            tabStyles.pillBarLayer,
            {
              left: barShiftAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [PILL_BAR_SIDE, PILL_BAR_SIDE - 16],
              }),
              right: barShiftAnim.interpolate({
                inputRange: [0, 1],
                outputRange: [
                  PILL_BAR_SIDE,
                  ADD_BUTTON_SIDE + PILL_BAR_HEIGHT + ADD_BUTTON_GAP,
                ],
              }),
              // 二级页：整条栏下移出屏 + 淡出（常驻挂载，状态不重置）
              opacity: barHidden.interpolate({
                inputRange: [0, 1],
                outputRange: [1, 0],
              }),
              transform: [
                {
                  translateY: barHidden.interpolate({
                    inputRange: [0, 1],
                    outputRange: [0, PILL_BAR_HEIGHT + PILL_BAR_BOTTOM + 12],
                  }),
                },
              ],
            },
          ]}>
          {/* 整条胶囊一起放大：只包可见内容，外层带测量 ref 的 View 不动 */}
          <Animated.View style={{transform: [{scale: BAR_PRESS_SCALE}]}}>
            {LiquidGlass && USE_NATIVE_BAR_GLASS && !miuixMaterialMode() ? (
              // ⚠️ 图标/文字必须作为 LiquidGlass 的 **React 子视图**渲染：
              // 原生玻璃抓背景快照时只排除「自己的子树」，内容一旦是玻璃的
              // 兄弟节点，就会被拍进背景、再被着色器模糊折射一次 —— 真图标
              // 底下垫一层自己的模糊鬼影，看起来就是「图标发糊」。
              <LiquidGlass
                // 原生 AGSL 玻璃（GPU 实时折射，Android 13+ 才有）
                // regular = 磨砂档（背景先糊 18px 再折射）。Tab 图标是半透明
                // 的玻璃质感位图，若用 clear 档（背景只糊 4px），图标像素里
                // 透出来的是几乎没糊、还被折射扭过的锐利壁纸 —— 图标显糊。
                glassType="clear"
                glassTintColor={BAR_TINT}
                glassOpacity={BAR_TINT_ALPHA}
                // 必须关：isInteractive 默认 true，Android 上它会注册自己的
                // 触摸监听（做 iOS 风格的 press-scale），把 touch 吞掉，
                // 导致挂在外壳上的滑动手势完全收不到 —— 表现为「滑栏没反应」。
                isInteractive={false}
                style={tabStyles.pillBarGlass}>
                <View pointerEvents="none" style={tabStyles.pillBarHighlight}>
                  <LinearGradient
                    colors={
                      theme.dark
                        ? [
                            'rgba(248,250,252,0.15)',
                            'rgba(248,250,252,0.04)',
                            'rgba(248,250,252,0)',
                          ]
                        : [
                            'rgba(255,255,255,0.30)',
                            'rgba(255,255,255,0.07)',
                            'rgba(255,255,255,0)',
                          ]
                    }
                    start={{x: 0, y: 0}}
                    end={{x: 0, y: 1}}
                    style={StyleSheet.absoluteFill}
                  />
                </View>
                <View
                  pointerEvents="none"
                  style={tabStyles.pillBarHighlightBottom}>
                  <LinearGradient
                    colors={
                      theme.dark
                        ? [
                            'rgba(226,232,240,0)',
                            'rgba(226,232,240,0.03)',
                            'rgba(226,232,240,0.08)',
                          ]
                        : [
                            'rgba(255,255,255,0)',
                            'rgba(255,255,255,0.04)',
                            'rgba(255,255,255,0.14)',
                          ]
                    }
                    start={{x: 0, y: 0}}
                    end={{x: 0, y: 1}}
                    style={StyleSheet.absoluteFill}
                  />
                </View>
                {/* 流动光效：光带在胶囊内缓缓扫过（放在图标下面，不挡点击） */}
                {uiStore.sheenEffect ? <GlassSheen dark={theme.dark} /> : null}
                {pillItems}
                {/* 触碰光效：必须放在图标「上面」——
                  胶囊底色接近纯白，白光铺在空白处看不出；
                  它真正显形的地方是扫过深色图标和文字时把内容冲淡，
                  所以一定要盖在 pillItems 之上，不能垫在下面。 */}
                <BarTouchLights
                  ref={barTouchLightsRef}
                  dark={theme.dark}
                  barOriginX={barOriginX}
                />
              </LiquidGlass>
            ) : (
              <PillBarShell style={tabStyles.pillBar}>
                <View pointerEvents="none" style={tabStyles.pillBarHighlight}>
                  <LinearGradient
                    colors={
                      theme.dark
                        ? [
                            'rgba(248,250,252,0.15)',
                            'rgba(248,250,252,0.04)',
                            'rgba(248,250,252,0)',
                          ]
                        : [
                            'rgba(255,255,255,0.30)',
                            'rgba(255,255,255,0.07)',
                            'rgba(255,255,255,0)',
                          ]
                    }
                    start={{x: 0, y: 0}}
                    end={{x: 0, y: 1}}
                    style={StyleSheet.absoluteFill}
                  />
                </View>
                <View
                  pointerEvents="none"
                  style={tabStyles.pillBarHighlightBottom}>
                  <LinearGradient
                    colors={
                      theme.dark
                        ? [
                            'rgba(226,232,240,0)',
                            'rgba(226,232,240,0.03)',
                            'rgba(226,232,240,0.08)',
                          ]
                        : [
                            'rgba(255,255,255,0)',
                            'rgba(255,255,255,0.04)',
                            'rgba(255,255,255,0.14)',
                          ]
                    }
                    start={{x: 0, y: 0}}
                    end={{x: 0, y: 1}}
                    style={StyleSheet.absoluteFill}
                  />
                </View>
                {uiStore.sheenEffect ? <GlassSheen dark={theme.dark} /> : null}
                {pillItems}
                <BarTouchLights
                  ref={barTouchLightsRef}
                  dark={theme.dark}
                  barOriginX={barOriginX}
                />
              </PillBarShell>
            )}
          </Animated.View>
        </Animated.View>
      }
    </Animated.View>
  );
});

// Component that handles deep linking - must be inside NavigationContainer
const DeepLinkHandler = () => {
  useDeepLinking();
  return null;
};

// Branches between the OnboardingStack (first-launch flow) and the main
// Drawer.Navigator. Both children mount under the same provider tree —
// switching does NOT remount providers above this point.
//
// The hydration check is belt-and-suspenders. AppWithMigrationWrapper
// already gates render on `isHydrated(uiStore)`, but reading the same
// observable here keeps the contract local and survives refactors of the
// outer gate.
type SwitchPointProps = {drawer: React.ReactNode};
const SwitchPoint: React.FC<SwitchPointProps> = observer(({drawer}) => {
  if (!isHydrated(uiStore)) {
    return null;
  }
  // 引导页已下线：无论首次安装还是重装，直接进主界面
  return <>{drawer}</>;
});

const App = observer(() => {
  const theme = useTheme();

  // 导航容器自己的背景色：跟随我们的主题，避免抽屉页切换那一帧
  // 露出导航库自带的灰白底（DefaultTheme 的 background = rgb(242,242,242)）。
  const navTheme = React.useMemo(() => {
    const base: any = theme.dark ? DarkTheme : DefaultTheme;
    return {
      ...base,
      dark: !!theme.dark,
      colors: {
        ...base.colors,
        // 液态玻璃风格下导航容器必须透明，否则它会把根层壁纸整块盖掉
        // （顶栏是半透明的，后面就只能看到这层近白色 → 顶栏发白没玻璃感）。
        background:
          uiStore.themeStyle === 'liquid-glass'
            ? 'transparent'
            : theme.colors.background,
        card:
          uiStore.themeStyle === 'liquid-glass'
            ? 'transparent'
            : theme.colors.background,
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [theme, uiStore.themeStyle]);
  const styles = createStyles(theme);
  // 全局壁纸：所有页面共用这一张（首页和二级页背后都是它）
  const currentPageBg = getCurrentPageBackground();
  const currentL10n = l10n[uiStore.language];

  // Initialize locale with the current language
  React.useEffect(() => {
    initLocale(uiStore.language);
  }, []);

  // 联网启动即静默同步云端资料（双向合并：本机改过就推云端，本机没改过就把云端拉回来，
  // 顺带刷新头像的临时 URL）。未登录 / 离线 / 未配置时内部直接跳过，全程无弹窗，
  // 失败下次启动再试。
  //
  // ⚠️ 必须等 userStore 的持久化恢复完成（mobx-persist-store 走 AsyncStorage 是异步的）：
  // 原来无条件在挂载时执行，冷启动时 cloudUid 还没读回来 → isCloudLoggedIn=false →
  // 直接跳过，导致「换设备后打开 App 资料不同步，必须进一次个人资料页」。
  const userHydrated = isHydrated(userStore);
  React.useEffect(() => {
    if (userHydrated) {
      void syncProfileSilently();
    }
  }, [userHydrated]);

  // 版本历史：把当前版本记进「用户用过的版本」列表（没见过才追加），
  // 供「设置 → 版本与开源 → 历史版本」展示。MMKV 同步读写，无需 await。
  React.useEffect(() => {
    recordCurrentVersion();
  }, []);

  // Initialize TTS store (memory gate + AppState/session listeners).
  // Fire-and-forget: `init()` is idempotent and swallows its own errors.
  React.useEffect(() => {
    ttsStore.init().catch(() => {
      // init() swallows its own errors; catch to satisfy no-floating-promises.
    });
  }, []);

  // 扫描本机已下载的图像增强（超分）模型，供首页数量与下载管理页实时反映。
  React.useEffect(() => {
    superResStore.init().catch(() => {
      // 扫描失败不影响其它功能；下次启动再试。
    });
  }, []);

  React.useEffect(() => {
    purchaseStore
      .start(__E2E__ ? {store: fakeStore, beforeInit: fakeStore.restore} : {})
      .catch(error => console.warn('Purchase recovery failed:', error));
  }, []);

  // 应用回到前台（active）时，清空极光推送在通知栏残留的通知。
  // 说明：JPush 默认通知带 FLAG_AUTO_CANCEL，但 auto-cancel 仅在「点击该条通知」
  // 时生效；用户从桌面图标进入、或点的是另一条通知时，其余通知仍会残留，
  // 因此统一在前台态主动清一次。
  React.useEffect(() => {
    let lastState = AppState.currentState;
    if (lastState === 'active') {
      clearJPushNotifications();
    }
    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'active' && lastState !== 'active') {
        clearJPushNotifications();
      }
      lastState = nextState;
    });
    return () => subscription.remove();
  }, []);

  // 极光推送接线：启动时初始化 + 申请权限，并把「到达缓冲」和「被点击的
  // 通知」消费进应用内消息页（notificationsStore，msgId 去重）。回前台时再
  // drain 一次，保证后台送达的通知进列表。失败静默，不影响启动。
  React.useEffect(() => {
    const ingestPushNotifications = async () => {
      try {
        const arrived = await drainArrivedNotifications();
        arrived.forEach(n => notificationsStore.addFromPush(n));
        const opened = await consumeOpenedNotification();
        if (opened) {
          notificationsStore.addFromPush({
            title: opened.title,
            content: opened.content,
            extras: opened.extras,
            notificationId: opened.notificationId,
            msgId: opened.msgId,
            receivedAt: Date.now(),
          });
        }
      } catch (error) {
        if (__DEV__) {
          console.warn('[JPush] ingest notifications failed', error);
        }
      }
    };

    // 安装诊断日志捕获（仅 console.error/warn + 未捕获异常，内存环形缓冲，
    // 供「问题反馈」页生成脱敏报告；不含聊天内容与任何密钥）
    installDiagnosticCapture();

    void initializeJPush().then(() => ingestPushNotifications());

    let lastState = AppState.currentState;
    const subscription = AppState.addEventListener('change', nextState => {
      if (nextState === 'active' && lastState !== 'active') {
        void ingestPushNotifications();
      }
      lastState = nextState;
    });
    return () => subscription.remove();
  }, []);

  return (
    <GestureHandlerRootView style={styles.root}>
      <StatusBar
        // 让 App 画到系统状态栏「底下」。不加 translucent 时，Android 会把
        // 窗口整体压在状态栏下方（insets.top 读到 0），顶部栏底色就顶不到屏幕最上沿。
        translucent
        barStyle={theme.dark ? 'light-content' : 'dark-content'}
        // 必须用 transparent，不能填「顶部栏同色」：
        // 这个属性在各家 ROM 上行为不一致 —— 有的照单全收（于是灰底状态栏
        // 和半透明磨砂顶栏之间就裂出一条灰边），有的直接忽略。
        // 填 transparent 后两种 ROM 都统一成「露出 App 自己的顶栏」，不会再有缝。
        backgroundColor="transparent"
      />
      {__E2E__ ? <AutomationBridge /> : null}
      <SafeAreaProvider>
        <KeyboardProvider statusBarTranslucent navigationBarTranslucent>
          <PaperProvider theme={theme}>
            <L10nContext.Provider value={currentL10n}>
              <MarkdownProvider>
                {/*
                  首次安装 / 协议版本更新：未同意当前版本《用户协议与免责声明》
                  前**不挂载主应用**（不是盖一层浮层），只渲染声明页；
                  同意后把版本号一起持久化。老用户升级到新协议会重新征求
                  明确同意，符合重大条款变更的告知要求。
                  E2E 自动化构建直接跳过，避免测试被拦。
                */}
                {!__E2E__ &&
                (!uiStore.disclaimerAccepted ||
                  uiStore.disclaimerAcceptedVersion !== LEGAL_VERSION) ? (
                  <DisclaimerGate onAccept={() => uiStore.acceptDisclaimer()} />
                ) : (
                  /*
                  给导航容器一份和我们主题一致的 theme。
                  不传的话它会用自带的 DefaultTheme（背景 rgb(242,242,242)），
                  抽屉页挂载/切换的那一帧露出的是这个灰白底 —— 又一处白闪来源。
                */
                  <NavigationContainer theme={navTheme}>
                    <DeepLinkHandler />
                    <BottomSheetModalProvider>
                      {/*
                      ⚠️ 壁纸**不能**放在这一层（导航容器外面）。
                      原生液态玻璃抓背景时，抓的是「最近的 rnscreens Screen 子树」，
                      放在 Screen 外面的图层抓不到 → 玻璃里一片空白，
                      折射/色散效果就完全看不出来了。
                      壁纸统一由下面 Drawer.Navigator 的 screenLayout 注入到每个 Screen 内部。
                    */}
                      {/*
                      根层壁纸：铺在导航容器**外面**，给「顶栏」「透明缝隙」做视觉底。
                      ⚠️ 它抓不到玻璃（玻璃只采样 Screen 子树），所以玻璃的效果靠
                      Drawer 的 screenLayout（把壁纸再注入到每个 Screen 内部）。
                      两层壁纸是同一张图，视觉上完全重合。
                    */}
                      <View
                        pointerEvents="none"
                        style={StyleSheet.absoluteFill}>
                        {/* 根层共享壁纸：MIUIX 开磨砂时只在这一层做一次模糊 */}
                        <FrostedWallpaper source={currentPageBg.source} />
                      </View>
                      <SwitchPoint
                        drawer={
                          <Drawer.Navigator
                            /*
                              ⚠️ 必须是 'history'，不要改回 'initialRoute'。

                              Drawer 内部是 SwitchRouter（不是 Stack）：navigate()
                              只切 index、不 push 返回栈，goBack() 的目标完全由
                              backBehavior 决定。'initialRoute' 会把历史强制压成
                              [初始路由, 当前路由]，中间访问过的页面被丢掉 ——
                              于是「通知页 → 使用说明 / 通知详情 → 返回」会
                              直接跳回主页（用户实测 bug，2026-11-06）。

                              'history' 下每次导航把当前 route 追加进历史、
                              GO_BACK 回到上一个真实访问过的 route：
                                主页 → 通知 → 使用说明 → 返回 → 通知 ✓
                                通知 → 详情 → 返回 → 通知 ✓
                              栈里只剩主页时 GO_BACK 返回 null，交系统退出 App。
                            */
                            backBehavior="history"
                            /*
                            每个 Screen 内层都垫一张全局壁纸：
                            所有页面（首页 / 抽屉各二级页 / 覆盖层子页）背后的图一致，
                            且玻璃能抓到它做折射。
                          */
                            screenLayout={({children}) => (
                              <View style={styles.wallpaperLayer}>
                                {/* 每个 Screen 内层垫同一张共享壁纸（玻璃能抓到它），
                                    MIUIX 开磨砂时这一层就是全场唯一被模糊的底 */}
                                <FrostedWallpaper
                                  source={currentPageBg.source}
                                />
                                <View style={styles.wallpaperContent}>
                                  {/* Drawer 路由之间没有自带转场，由
                                      SceneEnterShell 统一补齐：
                                      · 打开 → 整页从下方浮起到标准位置
                                        （2026-12-02 起**没有淡化**，只保留
                                        位移）；
                                      · 退出 → 无退场动画，直接交接返回。
                                      位移幅度/时长统一由 PAGE_FADE 收口。
                                      不做整页横推；Entrance 已静态化，
                                      不再叠加区块级动画。
                                      详见 PageFade.tsx / SceneEnterShell.tsx。 */}
                                  <SceneEnterShell>{children}</SceneEnterShell>
                                </View>
                              </View>
                            )}
                            screenOptions={{
                              headerLeft: () => <HeaderLeft />,
                              drawerStyle: {
                                width:
                                  screenWidth > 400 ? 320 : screenWidth * 0.8,
                                /*
                                  透明：圆角 / 纯色底由 SidebarContent 自己的
                                  面板负责（styles.sidebarContainer）。这里若
                                  留着不透明底色，会在圆角外露出一个方角。
                                */
                                backgroundColor: 'transparent',
                              },
                              headerStyle: {
                                // 玻璃风格：半透明顶栏，透出根层壁纸（近似磨砂玻璃）。
                                // ⚠️ 这里不能用真玻璃视图 —— 顶栏在 scene 之上，
                                // 而壁纸在 scene 内，玻璃抓不到背景就是一片空白亮白。
                                backgroundColor: headerTranslucent(theme),
                              },
                              headerTintColor: theme.colors.onBackground,
                              headerTitleStyle: styles.headerTitle,
                              drawerType: 'slide',
                              swipeEnabled: false,
                              // 以下四项是 @react-navigation/drawer v6 的写法，
                              // 本项目用的是 v7，这些字段在 v7 里已被移除（TS 报错）。
                              //   animationEnabled  -> v7 没有等价开关
                              //   transitionSpec    -> 同上
                              //   overlayEnabled    -> 改用 overlayColor
                              //   cardStyle         -> 改名 sceneStyle
                              overlayColor: 'transparent',
                              sceneStyle: {
                                // 透明：让全局壁纸层透上来
                                backgroundColor: 'transparent',
                              },
                            }}
                            drawerContent={props => (
                              <SidebarContent {...props} />
                            )}>
                            <Drawer.Screen
                              name={ROUTES.CHAT}
                              component={MainTabs}
                              options={{
                                headerShown: false,
                              }}
                            />
                            <Drawer.Screen
                              name={ROUTES.PALS}
                              component={PalsScreen}
                              options={{
                                headerRight: () => <PalHeaderRight />,
                                headerStyle: styles.headerWithoutDivider,
                                title: currentL10n.screenTitles.pals,
                              }}
                            />
                            <Drawer.Screen
                              name={ROUTES.MODELS}
                              component={ModelsScreenWithSubHeader}
                              options={{
                                // 顶栏由页面自己当第一个子元素渲染（与其它二级页
                                // 一致，见 SubPageHeader 注释）。此前用导航器级
                                // header: 状态栏区域被导航器额外垫高、SubPageHeader
                                // 又自带 insets.top，双重让位后顶栏错位、看起来
                                // 像被截了一块（2026-10-23 真机截图确认）。
                                headerShown: false,
                                headerStyle: styles.headerWithoutDivider,
                                title: currentL10n.screenTitles.models,
                              }}
                            />
                            <Drawer.Screen
                              name={ROUTES.BENCHMARK}
                              component={BenchmarkScreen}
                              options={{
                                // 顶栏改由页面内 SubHeader 渲染：与设置页 /
                                // 通知页同构的玻璃顶栏，随「界面风格」变化。
                                headerShown: false,
                                title: currentL10n.screenTitles.benchmark,
                              }}
                            />
                            <Drawer.Screen
                              name={ROUTES.SETTINGS}
                              component={SettingsScreen}
                              options={{
                                // 与主屏幕顶部栏保持一致：浅灰底、左对齐大标题、底部圆角
                                headerStyle: {
                                  backgroundColor: headerBg(theme),
                                  borderBottomLeftRadius: headerBottomRadius(),
                                  borderBottomRightRadius: headerBottomRadius(),
                                },
                                headerTitleAlign: 'left',
                                headerTitleStyle: {
                                  fontSize: HEADER_TITLE_SIZE,
                                  fontWeight: HEADER_TITLE_WEIGHT,
                                  color: theme.colors.onSurface,
                                },
                                title: currentL10n.screenTitles.settings,
                                // 隐藏左侧 Drawer 汉堡按钮，设置页内用自绘返回导航
                                headerLeft: () => null,
                              }}
                            />
                            <Drawer.Screen
                              name={ROUTES.APP_INFO}
                              component={AboutScreen}
                              options={{
                                // 顶栏改由页面内玻璃 SubHeader 渲染（与主页一致）
                                headerShown: false,
                                headerStyle: styles.headerWithoutDivider,
                                title: currentL10n.screenTitles.appInfo,
                              }}
                            />
                            <Drawer.Screen
                              name={ROUTES.ACCOUNT_PROFILE}
                              component={AccountProfileScreen}
                              options={{
                                // 顶栏由页面内 SubHeader 渲染
                                headerShown: false,
                                title: '个人资料',
                              }}
                            />
                            <Drawer.Screen
                              name={ROUTES.NOTIFICATIONS}
                              component={NotificationsScreen}
                              options={{
                                // 顶栏由页面内 SubHeader 渲染
                                headerShown: false,
                                title: '系统通知',
                              }}
                            />
                            <Drawer.Screen
                              name={ROUTES.NOTIFICATION_DETAIL}
                              component={NotificationDetailScreen}
                              options={{
                                // 顶栏由页面内 SubHeader 渲染
                                headerShown: false,
                                title: '通知详情',
                              }}
                            />
                            {/* 使用说明：通知页置顶卡 -> 21 张卡片列表 -> 单卡详情 */}
                            <Drawer.Screen
                              name={ROUTES.USER_GUIDE}
                              component={UserGuideScreen}
                              options={{
                                headerShown: false,
                                title: '使用说明',
                              }}
                            />
                            <Drawer.Screen
                              name={ROUTES.USER_GUIDE_DETAIL}
                              component={UserGuideDetailScreen}
                              options={{
                                headerShown: false,
                                title: '使用说明详情',
                              }}
                            />
                            <Drawer.Screen
                              name={ROUTES.TERMS}
                              component={TermsScreen}
                              options={{
                                headerShown: false,
                                headerStyle: styles.headerWithoutDivider,
                                title: LEGAL_TITLE,
                              }}
                            />
                            <Drawer.Screen
                              name={ROUTES.PERSONAL_INFO}
                              component={PersonalInfoScreen}
                              options={{
                                headerShown: false,
                                title: '个人信息收集清单',
                              }}
                            />

                            {/* 问题反馈（面向用户）：只提供诊断日志，
                                内部调试能力已从该页移除，故不再受 __DEV__ 限制 */}
                            <Drawer.Screen
                              name={ROUTES.DEV_TOOLS}
                              component={DevToolsScreen}
                              options={{
                                headerShown: false,
                                title: currentL10n.components.feedback.title,
                              }}
                            />

                            {/* 视觉模型选择页：从图像识别页「去加载模型」进入 */}
                            <Drawer.Screen
                              name={ROUTES.VISION_MODELS}
                              component={VisionModelsScreen}
                              options={{
                                headerStyle: styles.headerWithoutDivider,
                                headerShown: false,
                                drawerItemStyle: {display: 'none'},
                              }}
                            />

                            {/*
                              下载管理：统一管控所有已下载的本地模型
                              （对话 / 视觉投影 / 语音合成引擎等）。
                              从「我的 → 下载管理」进入，不进侧边栏。
                            */}
                            <Drawer.Screen
                              name={ROUTES.DOWNLOADS}
                              component={DownloadManagementScreen}
                              options={{
                                headerStyle: styles.headerWithoutDivider,
                                headerShown: false,
                                drawerItemStyle: {display: 'none'},
                              }}
                            />

                            {/* 图像生成页：从首页「生成图片」进入 */}
                            <Drawer.Screen
                              name={ROUTES.IMAGE_GEN}
                              component={ImageGenScreen}
                              options={{
                                headerStyle: styles.headerWithoutDivider,
                                headerShown: false,
                                drawerItemStyle: {display: 'none'},
                              }}
                            />

                            {/* 模型扩展坞的独立对话页：
                                不与主聊天系统共用任何状态（隐藏于侧边栏） */}
                            <Drawer.Screen
                              name={ROUTES.DOCK_CHAT}
                              component={DockChatScreen}
                              options={{
                                headerStyle: styles.headerWithoutDivider,
                                headerShown: false,
                                drawerItemStyle: {display: 'none'},
                              }}
                            />

                            {/* 模型扩展坞 · 密钥管理：按模型逐项配置（隐藏于侧边栏） */}
                            <Drawer.Screen
                              name={ROUTES.MODEL_DOCK_KEYS}
                              component={ModelDockKeysScreen}
                              options={{
                                headerStyle: styles.headerWithoutDivider,
                                headerShown: false,
                                drawerItemStyle: {display: 'none'},
                              }}
                            />

                            {/* 模型扩展坞 · 多引擎路由：集中展示各厂家卡片（隐藏于侧边栏） */}
                            <Drawer.Screen
                              name={ROUTES.MODEL_DOCK_ENGINES}
                              component={ModelDockEnginesScreen}
                              options={{
                                headerStyle: styles.headerWithoutDivider,
                                headerShown: false,
                                drawerItemStyle: {display: 'none'},
                              }}
                            />

                            {/*
                          E2E-only deep-link-driven benchmark matrix runner.
                          Hidden from the drawer sidebar via
                          drawerItemStyle:{display:'none'}; reachable only by
                          the deep link pocketpal://e2e/benchmark in the e2e
                          flavor build (see useDeepLinking cold-launch effect
                          and android/app/src/e2e/AndroidManifest.xml).
                        */}
                            {__E2E__ && (
                              <Drawer.Screen
                                name={ROUTES.BENCHMARK_RUNNER}
                                component={BenchmarkRunnerScreen}
                                options={{
                                  headerStyle: styles.headerWithoutDivider,
                                  title: 'Benchmark Runner',
                                  drawerItemStyle: {display: 'none'},
                                }}
                              />
                            )}
                          </Drawer.Navigator>
                        }
                      />
                      <TTSSetupSheet />
                      <TTSErrorDialog />
                      <DownloadOverlay />
                      <HubRunSheetHost />
                    </BottomSheetModalProvider>
                  </NavigationContainer>
                )}
              </MarkdownProvider>
            </L10nContext.Provider>
          </PaperProvider>
        </KeyboardProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
});

const createStyles = (theme: Theme) =>
  StyleSheet.create({
    root: {
      flex: 1,
      // 根视图必须自己铺底色：安卓主题是 DayNight，系统处于深色时
      // windowBackground 是黑的，一旦有哪条像素没被内容覆盖就会露出黑边。
      backgroundColor: theme.colors.background,
    },
    /**
     * 全局壁纸层：铺在整个 App 底下。
     * 所有页面的根容器底色都改成了 transparent，壁纸从这一层透上来。
     */
    wallpaperLayer: {
      flex: 1,
    },
    /** 壁纸之上的内容层（导航容器） */
    wallpaperContent: {
      flex: 1,
    },
    headerWithoutDivider: {
      elevation: 0,
      shadowOpacity: 0,
      // 玻璃风格下加一条很淡的高光边，顶栏才有「玻璃边缘」的辨识度
      borderBottomWidth: uiStore.themeStyle === 'liquid-glass' ? 0.5 : 0,
      borderBottomColor: 'rgba(255,255,255,0.65)',
      backgroundColor: headerTranslucent(theme, headerBg(theme)),
    },
    headerWithDivider: {
      backgroundColor: headerTranslucent(theme, headerBg(theme)),
    },
    headerTitle: {
      ...theme.fonts.titleSmall,
    },
  });

// Hydration 期间的启动画面：真·App 图标(与桌面 launcher 同一资产)+ 名称居中。
// 水合完成后自然被主界面替换。背景色跟随系统深浅色模式。
// 2026-11-14：SplashMark 是 Figma 期的黄色气泡占位图，换成本尊 launcher 图标
// （mipmap-xxxhdpi/ic_launcher.png 原样拷贝，RGBA 带透明角，96dp 渲染足够清晰）。
const splashStyles = StyleSheet.create({
  light: {flex: 1, backgroundColor: '#FFFFFF'},
  dark: {flex: 1, backgroundColor: '#0F172A'},
  center: {flex: 1, justifyContent: 'center', alignItems: 'center'},
  appName: {
    fontSize: 22,
    fontWeight: '800',
    marginTop: 16,
    letterSpacing: 0.5,
  },
});

const HydrationHold = () => {
  // 2026-11-14：不能跟系统走（Appearance）—— 系统深色 + App 浅色时，
  // 原生启动窗口已按 App 主题渲染浅色「图标+名称」，这里若渲染深色会
  // 二次跳变。MMKV 同步读上次会话的 App 主题，与原生读同一份镜像。
  const isDark = getBootScheme() === 'dark';
  // 2026-11-25 开屏「闪两次」根治第二步：这一层改为直接显示**原生启动底图
  // 用过的同一张合成图**（splash_logo_light/dark.png，立方体+应用名），
  // 与 windowBackground 那一层逐像素同源 → JS 接管时零跳变。
  // 显示尺寸刻意对齐原生：原生 layer-list 用 android:width/height 指定
  // 显示尺寸（180×190dp），这里给同样的 dp；resizeMode="stretch" 与原生
  // bitmap 定宽高后的拉伸行为一致 → 两层图标大小/宽高比完全相同，不会闪。
  // 2026-11-27：应「再大一点点、往长拉、额外往宽拉」从 170×182 提到 180×190
  //（宽 +10、高 +8，宽度放得更多 → 比例 0.934→0.947，略宽一点点）。
  return (
    <View
      testID="hydration-splash"
      style={[
        isDark ? splashStyles.dark : splashStyles.light,
        splashStyles.center,
      ]}>
      <Image
        source={
          isDark
            ? require('./src/assets/onboarding/splash_logo_dark.png')
            : require('./src/assets/onboarding/splash_logo_light.png')
        }
        resizeMode="stretch"
        style={{width: 180, height: 190}}
      />
    </View>
  );
};

// Wrap the App component with AppWithMigration to show migration UI when
// needed. Gates the first render of any theme-consuming subtree on
// mobx-persist-store hydration so persisted `language` and `colorScheme`
// are observed on first paint.
//
// The gate must wrap App itself (App calls useTheme() BEFORE <PaperProvider>
// mounts), so AppWithMigrationWrapper — which sits above App and has no
// theme dependency — is the chosen host. While unhydrated it renders the
// neutral background-only hold above.
const AppWithMigrationWrapper = observer(() => {
  const hydrated = isHydrated(uiStore);

  // hydration 完成后再跑：出厂默认「浅色 + MIUIX」要落到已安装的实例上。
  // 带持久化标记，只执行一次，之后用户自己的选择不会再被覆盖。
  React.useEffect(() => {
    if (hydrated) {
      uiStore.applyUiDefaultsOnce();
      // 随机壁纸默认开启（一次性，不覆盖用户后续选择）
      uiStore.applyRandomBgDefaultOnce();
      // 第一次安装按系统版本选默认界面风格（Android 15+ → 液态玻璃，
      // 14 及以下 → MIUIX + 磨砂）。必须排在上面之后，见 UIStore 注释。
      uiStore.applyDeviceThemeDefaultOnce();
      // MIUIX 半透明纯磨砂开关：主题默认全部落定后下发一次，
      // 之后由 reaction 订阅三要素自动同步（见 utils/pureFrost.ts）。
      startPureFrostSync();
      // 冷启动主题镜像首写（boot-theme.json + MMKV，见 bootTheme.ts）
      void writeBootScheme(uiStore.effectiveColorScheme);
      // 后台留存（设置 → 模型加载，默认开启）：把用户偏好同步给原生。
      // 必须在第一次按 Home 之前置好 wanted —— 原生的 onHostPause 早于
      // JS 的 AppState 'background' 回调，晚了就错过唯一合法启动窗口。
      modelStore.syncKeepAliveWanted();
    }
  }, [hydrated]);

  // 主题镜像增量写：本组件是 observer，用户改深浅色（colorScheme）会重渲染；
  // 跟随系统时系统深浅色切换由 addChangeListener 兜住 —— 保证下次冷启动的
  // 原生启动窗口与 JS 开屏和 App 主题一致（MainActivity.applyBootTheme）。
  const currentColorScheme = uiStore.colorScheme;
  React.useEffect(() => {
    if (hydrated) {
      void writeBootScheme(uiStore.effectiveColorScheme);
    }
  }, [hydrated, currentColorScheme]);
  React.useEffect(() => {
    const listener = Appearance.addChangeListener(() => {
      void writeBootScheme(uiStore.effectiveColorScheme);
    });
    return () => listener.remove();
  }, []);

  // ── 图标/壁纸解码预热（2026-11-18 图标消失 bug 的缓解）──
  // 更多/我的页的 Icon3D 功能图标与磨砂背板壁纸都是异步解码的 Image；
  // 冷启动首进这些页面时若解码尚未完成，图标区域会短暂空白。
  // 在开屏预热窗口里用 Image.prefetch 把解码缓存提前捂热（纯预热，
  // 零观感变化；资源本就在 APK 内，prefetch 只是把解码提前）。
  React.useEffect(() => {
    if (!hydrated) {
      return;
    }
    const uris = Object.values(ICON3D).map(
      v => Image.resolveAssetSource(v as ImageSourcePropType).uri,
    );
    uris
      .concat(
        [getCurrentPageBackground().source as ImageSourcePropType].map(
          v => Image.resolveAssetSource(v).uri,
        ),
      )
      .forEach(uri => {
        if (uri) {
          Image.prefetch(uri).catch(() => {});
        }
      });
    // 依赖改读 store 属性：壁纸变化（homeBgIndex/randomHomeBg/sessionBgSeed）
    // 时重跑预热，且不与下方局部变量声明顺序冲突。
  }, [hydrated, uiStore.homeBgIndex, uiStore.randomHomeBg, uiStore.sessionBgSeed]);

  // ── 磨砂壁纸预模糊缓存（2026-11-15）──
  // 水合后 + 壁纸变化时后台预模糊一次（原生 WallpaperBlurModule），
  // MIUIX 磨砂卡片共享这张图，挂载期不再逐卡 CPU 模糊。本组件是
  // observer：homeBgIndex/randomHomeBg/sessionBgSeed 任一变化都会重渲染
  // 并触发刷新（getCurrentPageBackground 的全部输入）。
  const homeBgIndex = uiStore.homeBgIndex;
  const randomHomeBg = uiStore.randomHomeBg;
  const sessionBgSeed = uiStore.sessionBgSeed;
  // 风格 / 磨砂开关也决定这张缓存要不要生成：切到「MIUIX + 开磨砂」的
  // 那一刻必须补一次预模糊，否则卡片会一直回落到逐卡 40px 模糊
  // （首页十几张卡各持一份全图模糊位图 → 轮播图等本地图片解码失败）。
  const blurThemeStyle = uiStore.themeStyle;
  const blurFrosted = uiStore.frosted;
  // 半透明/实底切换也要同步真磨砂静态背板（装填/清除）。
  const blurTranslucent = uiStore.frostedTranslucent;
  // 冷启动首刷延后 2s（避开首屏渲染/图标解码的 CPU 竞争窗口，2026-11-18
  // 用户实测「更多/我的页图标有时消失」的缓解）。
  // 2026-11-25：非首次路径原来用 delay=0「壁纸变化立即执行」，但本 effect
  // 的依赖还包括 blurTranslucent / blurThemeStyle / blurFrosted —— 切换主题
  // 或「实底↔半透明」时会在页面刚重渲染、图标/头像/轮播图正解码的同一帧
  // 同步跑全屏预模糊，抢光 Fresco bitmap 池 → 这批原生 Image 偶发加载失败
  // （图标变淡/缺失、头像空白、轮播图不显示，都是用户实测现象）。
  // 统一改成非首次也留 600ms：让当前帧的解码先完成再去生成缓存。
  // 600ms 内卡片走运行时模糊的 fallback（同为磨砂观感），用户无感；
  // 壁纸变化也只是晚 0.6s 换成预糊图，不影响交互。
  const firstBlurRefreshRef = React.useRef(true);
  React.useEffect(() => {
    if (!hydrated) {
      return;
    }
    // 首次生成延后 2000ms：避开首屏渲染与图标解码的 CPU 竞争窗口
    // （2026-11-18 用户实测：预处理恰好占用时，更多/我的页图标解码被饿出空白）。
    // 壁纸变化路径 600ms：晚 0.6s 换成预糊图，不影响交互。
    const delay = firstBlurRefreshRef.current ? 2000 : 600;
    firstBlurRefreshRef.current = false;
    refreshWallpaperBlurCache(delay);
  }, [
    hydrated,
    homeBgIndex,
    randomHomeBg,
    sessionBgSeed,
    blurThemeStyle,
    blurFrosted,
    blurTranslucent,
  ]);

  // ── 开屏预热窗口（2026-11-14 用户定稿 1.7s）──
  // 水合完成 → App 已在遮罩下挂载并开始渲染（shader 编译/首页加载都发生在
  // 开屏期间）→ 从 JS 启动累计凑满 1.7s 后遮罩淡出，直接露出预热好的首页。
  // 水合本身超过 1.7s 时不额外等待（遮罩保持到水合完，立即淡出）。
  const [splashUp, setSplashUp] = React.useState(true);
  const splashFade = React.useRef(new Animated.Value(1)).current;
  React.useEffect(() => {
    if (!hydrated || !splashUp) {
      return;
    }
    const remain = Math.max(0, SPLASH_MIN_MS - (Date.now() - bootTs));
    const t = setTimeout(() => {
      Animated.timing(splashFade, {
        toValue: 0,
        duration: SPLASH_FADE_MS,
        useNativeDriver: true,
      }).start(({finished}) => {
        if (finished) {
          setSplashUp(false);
        }
      });
    }, remain);
    return () => clearTimeout(t);
  }, [hydrated, splashUp, splashFade]);

  /**
   * 首次进入 App：请求一次系统通知权限（Android 13 / API 33+）。
   *
   * 「只在第一次进入」由持久化标记 `notificationPermissionPrompted` 保证：
   * 先落标记、再弹系统框 —— 即使这次请求被系统打断或抛错，下次冷启动
   * 也不会再弹（用户明确要求只出现一次）。
   *
   * 时机放在开屏遮罩淡出之后（splashUp → false）：开机那 1.7s 里要跑
   * shader 编译和首页首帧，系统权限框在此时弹出会抢焦点、把开屏切碎。
   */
  React.useEffect(() => {
    if (!hydrated || splashUp) {
      return;
    }
    if (uiStore.notificationPermissionPrompted) {
      return;
    }
    uiStore.markNotificationPermissionPrompted();
    void requestNotificationPermissionOnce();
  }, [hydrated, splashUp]);

  if (!hydrated) {
    return <HydrationHold />;
  }
  return (
    <View style={{flex: 1}}>
      {/* 关键：水合完成后 App 立即在遮罩下面挂载 —— 液态玻璃的 AGSL shader
          编译、首页首帧布局、store 初始化都在开屏期间完成（这正是低端机上
          「进首页卡一下才出玻璃」的根因）。遮罩凑满 SPLASH_MIN_MS 后淡出，
          用户看到的是已经预热好的首页。 */}
      <AppWithMigration>
        <App />
      </AppWithMigration>
      {splashUp && (
        <Animated.View
          pointerEvents="auto"
          style={[StyleSheet.absoluteFill, {opacity: splashFade}]}>
          <HydrationHold />
        </Animated.View>
      )}
    </View>
  );
});

// 开屏最短停留：从 JS 启动算起 1.7s（2026-11-14 用户定稿）。这段时间
// 用来在遮罩下面预热首页与液态玻璃，而不是白等。E2E 自动化跳过等待。
const SPLASH_MIN_MS = __E2E__ ? 0 : 1700;
const SPLASH_FADE_MS = 200;
const bootTs = Date.now();

export default AppWithMigrationWrapper;
