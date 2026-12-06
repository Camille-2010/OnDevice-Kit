import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Animated,
  Image,
  ImageBackground,
  Platform,
  Pressable,
  StyleProp,
  StyleSheet,
  TouchableOpacity,
  View,
  ViewStyle,
  ImageStyle,
} from 'react-native';
import Svg, {Defs, LinearGradient, Path, Rect, Stop} from 'react-native-svg';
import SheenGradient from 'react-native-linear-gradient';
import {Card as PaperCard} from 'react-native-paper';
import {observer} from 'mobx-react';

import {useTheme} from '../../hooks';
import {useImageRetry} from '../../hooks/useImageRetry';
import {
  cardBg,
  cardRadius,
  solidCardMode,
  solidOutline,
} from '../../theme/cards';
import {isWallpaperDark} from '../../theme/wallpaperLuminance';
import {getCurrentPageBackground} from '../../theme/pageBackgrounds';
import {motionSpring} from '../../utils/disableMotion';
import {PRESS_SCALE, SPRING_PRESS} from '../../theme/motion';
import {uiStore} from '../../store';
import {FROSTED_NOISE_URI} from '../../assets/frostedNoise';
import {
  FROSTED,
  FrostedLevel,
  FrostedMaterial,
  frostedMaterial,
  frostedMode,
  frostedQuality,
  miuixMaterialMode,
  resolveFrostedLevel,
  solidFrostedMode,
  translucentFrostedMode,
  withAlpha,
} from '../../theme/frosted';
import {
  useWallpaperBlurCachePath,
  useWallpaperBlurChipPath,
} from '../../services/wallpaperBlur';

/**
 * 卡片按压缩放总开关。false = 关闭（排查布局问题用）；
 * 打开后 SurfaceCard 会在液态玻璃下按住放大。之前它导致主页宫格/图像增强
 * 等页面布局异常，先关掉确保全局布局正确，稳定后再逐页开启。
 */
const GLASS_PRESS_SCALE = true;

/**
 * ── MIUIX 半透明档「零白色」定稿（2026-12-02 三次）──
 *
 * 曾在此叠过一层近白色罩（顶栏 0.52 / 卡片 0.68）试图压住「透彩色」，
 * 但那层用的就是近白 tintColor（浅色主题 #F1F2F7），正是「发白」的来源。
 * 用户明确要求「纯粹的磨砂、没有一点自带的白色」，故**整层移除**。
 *
 * 为什么移除后仍是磨砂：原生效果链在 flatFrost 档**根本不挂玻璃 shader**
 * （物理摘除，折射/色散/提亮连链路都不进），只剩 Kotlin 的 18px 高斯模糊
 * + SharedBackdropCapture 逐帧抓屏 —— 两者都不叠白色、也没有镜片可折射。
 * 液态玻璃 / 标准 / 实底 / 关磨砂 / 深色风格从不读这里，观感零变化。
 * 若日后要回「带色磨砂」，应在原生层用去饱和（chromaMultiplier）糊平彩色，
 * 不要再往 JS 叠白色罩（那必然发白）。
 */
/**
 * 全 App 统一的「玻璃表面」容器。
 *
 * 两种形态，按系统版本**自动识别**，不需要用户设置：
 *   · Android 13+（API 33）→ 原生 AGSL 液态玻璃
 *     （RuntimeShader 做折射 + 色散 + 模糊，GPU 实时，iOS 26 那套观感）
 *   · Android 13 以下 → **磨砂**：半透明色调 + 边缘高光描边
 *     （不跑任何原生模糊 —— API 29 的原生模糊走 RenderScript（CPU），
 *      一屏多个玻璃视图必然掉帧；磨砂在纯色/壁纸背景下的观感差异很小，代价接近 0）
 *
 * 玻璃**只改表面质感，不改任何几何尺寸**（圆角仍用调用方自己的 borderRadius）。
 */

let uid = 0;

/**
 * 玻璃边缘高光的描边宽度。
 *
 * ⚠️ 这里只控制**卡片**（玻璃面）的边缘高光，按钮的高光走 `buttonRing`
 * （`src/theme/cards.ts`），两者互相独立。
 *
 * 卡片的高光要克制：1.7 太抢眼（用户反馈卡片高光该降下来），
 * 1.1 是「能看出有一圈边、但不抢内容」的值。
 */
const RIM_STROKE = 1.3;

/**
 * 液态玻璃卡片外圈高光描边总开关。
 *
 * 2026-11-01 用户反馈：所有卡片最外圈那道白边在浅色壁纸/浅色卡片上太突兀，
 * 要求全部去掉、基本看不见。这里直接停掉整条描边（连同 rimOnly 的图片描边），
 * 几何尺寸与玻璃质感不变。需要恢复时改回 true 即可。
 */
const RIM_ENABLED = false;

/** '#RRGGBB' + alpha → 'rgba(r, g, b, a)'（磨砂路径需要带透明度的颜色） */
const hexToRgba = (hex: string, a: number): string => {
  const h = hex.replace('#', '');
  const full =
    h.length === 3
      ? h
          .split('')
          .map(c => c + c)
          .join('')
      : h;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${a})`;
};

/** 当前设备是否支持原生 AGSL 液态玻璃 */
export const hasNativeGlass = (): boolean =>
  Platform.OS === 'android' &&
  Number.parseInt(String(Platform.Version), 10) >= 33;

export type GlassSurfaceProps = {
  /** 圆角；不传则沿用调用方 style 里的 borderRadius */
  radius?: number;
  /**
   * 自定义玻璃色调（十六进制）。不传则用默认中性灰。
   * 典型用途：用户气泡要保持深青色底 + 白字，不能套浅色玻璃。
   */
  tint?: string;
  /** 自定义色调的不透明度（0~1） */
  tintOpacity?: number;
  /**
   * 只画玻璃边（不模糊、不染色）。
   *
   * 用在「里面本来就是一张清晰照片」的场景（比如首页轮播卡）：
   * 真玻璃会把照片糊掉，而这里要的是**照片一点不糊 + 一圈玻璃边**。
   */
  rimOnly?: boolean;
  /**
   * 分角圆角（顶栏这类只有一个/两个角是圆的场景）。
   * 传了就以它为准，忽略 radius。
   */
  radii?: {tl?: number; tr?: number; br?: number; bl?: number};
  /**
   * 边缘高光描边宽度，默认 RIM_STROKE(1.1)。
   * 玻璃叠玻璃的场景（弹窗面板上的卡片/胶囊）调大到 ~1.6，
   * 让相邻玻璃层之间有清晰可辨的边界。
   */
  rimWidth?: number;
  /**
   * 玻璃背后是什么：
   *  - 'wallpaper' 背后是彩色壁纸（主页）→ 通透 75%
   *  - 'solid'     背后是纯色底（其余页面）→ 通透 55%
   */
  backdrop?: 'wallpaper' | 'solid';
  /**
   * 原生玻璃类型：
   *  - 'clear'   清透（默认，以折射为主）
   *  - 'regular' 更磨砂（模糊更重，适合文字直接压在花哨壁纸上的场景）
   */
  glassType?: 'clear' | 'regular';
  /**
   * 磨砂路径（Android 13 以下）是否叠加一层**真实模糊**。
   *
   * 默认 false：磨砂原本只靠半透明色调，一屏几十个玻璃视图时
   * 任何真模糊都不划算。但**弹窗面板**是个例外——它面积大、
   * 文字直接压在背后的壁纸/页面内容上，没有模糊背景会明显干扰阅读
   * （用户反馈「弹窗被背景干扰看不清」）。所以只给面板开这个开关。
   *
   * 模糊由 BlurView（QmBlurView：原生 box blur + 8× 降采样）实现，
   * 不是 RenderScript，API 29 上也够快；一屏只有一两个时才建议开。
   */
  blur?: boolean;
  /** 模糊强度 0~100（默认 40）。越大越糊、背景干扰越少 */
  blurAmount?: number;
  /** 模糊迭代次数 1~15（默认 6），越多越平滑、CPU 成本线性上升 */
  blurRounds?: number;
  /**
   * 强制走磨砂路径（即使设备支持原生 AGSL 玻璃）。
   *
   * 为什么需要：弹窗用的是 `AnimatedSheet inPage`（页面内绝对定位覆盖层）。
   * 在部分 ROM（实测小米 HyperOS / API 34）上，原生 LiquidGlassView 在
   * 这种覆盖层里**采样不到背景**，整块面板渲染成透明 —— 弹窗内容与背后的
   * 页面文字叠在一起，完全看不清（用户反馈「只有小米手机上这样」）。
   * 磨砂路径不依赖原生抓屏，只做半透明色 + 模糊，任何 ROM 都稳定。
   */
  forceFrosted?: boolean;
  /**
   * 实底模式（MIUIX 关磨砂）下改成不透明实底卡片，绕开整条玻璃路径。
   *
   * ⚠️ 必须显式 opt-in：GlassSurface 还被复用为顶栏玻璃叠层
   * （ChatScreen / ImageGenScreen 的 absoluteFill，盖在标题之上）、
   * 预览图描边、弹窗面板。那些一旦刷成不透明会整片盖住内容。
   * 只有真正的「卡片 / 输入容器」才传这个标记。
   */
  solidAsCard?: boolean;
  style?: StyleProp<ViewStyle>;
  /**
   * MIUIX 材质层级（开磨砂 / 关磨砂都生效）。由 `SurfaceCard` 传入，同时也是一个
   * **显式标记**：只有卡片 / 小胶囊 / 输入容器才走统一材质路径。
   *
   * ⚠️ `GlassSurface` 的直接调用（顶栏 absoluteFill 玻璃叠层、Sheet 面板）
   * 不传这个值，保持原磨砂实现 —— 否则那些铺满整屏的叠层会被刷成
   * 带底色的板，把整页内容盖住。
   */
  materialLevel?: FrostedLevel;
  /**
   * 小 chip / 分段按钮：MIUIX 下**完全脱离材质体系**，只渲染一层朴素 View。
   *
   * 给小尺寸、会频繁切换选中态的控件用。这类控件若走 FrostedMaterialSurface，
   * 会被套上 `overflow:'hidden'` + `elevation` + 多个 absolute 装饰叠层 +
   * 噪声 Image，外层还有 Animated.View 原生 scale 层；Android/HyperOS 在
   * 选中态重渲染时会把这堆原生合成层刷成容器背景色，子内容（文字）整块
   * 消失 → 「按键变成白的一团」（2026-11-09 二次修复，实测）。
   * 走纯 View 后：无裁剪、无阴影、无叠层、无原生 Image、无动画层，
   * 文字是唯一子节点，任何重渲染都不可能被盖掉。
   * 其它风格（标准 / 液态玻璃）完全不读这个 prop。
   */
  flatMaterial?: boolean;
  /**
   * 静态磨砂（2026-11-20 分层混合）：顶栏 / 小标题这类**固定不动**的元素，
   * 不走逐帧抓屏（那是卡顿根源），改铺一张「整页壁纸的高斯模糊」静态图 +
   * 半透明色罩 —— 零抓屏、零逐帧计算，但观感仍是磨砂玻璃。
   * 仅「磨砂透明 / 液态玻璃」两种主题生效，其余主题完全不读这个 prop。
   * 大卡片不要传（要保持逐帧抓屏的流动效果）。
   */
  staticFrost?: boolean;
  children?: React.ReactNode;
};

/* ------------------------------------------------------------------
 * MIUIX 材质面（2026-11-06 定稿）：按磨砂开关走两套渲染
 * ------------------------------------------------------------------
 * 旧实现给**每张卡片**建一个原生 BlurView（各自抓屏 → 8× 降采样 →
 * 多轮 CPU box blur），一屏几十张就是几十次全屏软件光栅化。现在两套
 * 材质都只用普通 View / 一次性静态图片，零原生抓屏、零逐帧计算。
 *
 *   · kind='board'（关磨砂）：不透明均匀底色，从结构上遮断壁纸明暗，
 *     稳态和切页动画期间都不会出现「两种颜色」；顶/底沿发丝线 + 颗粒
 *     + 阴影承担磨砂板质感。
 *   · kind='glass'（开磨砂）：卡片内部铺一张 blurRadius 40 的**静态
 *     模糊壁纸**（按卡片尺寸降采样解码），再叠半透明 tint + 顶沿亮线
 *     + 颗粒 + 阴影。卡片内糊平、卡片外壁纸清晰，是上一版磨砂玻璃。
 *
 * ⚠️ 两者都**不能**叠覆盖整卡的 LinearGradient —— 第一版这么做，
 * 卡片直接变成上浅下深两块色。
 * ------------------------------------------------------------------ */

/** 模块级常量：避免每次渲染都新建 source 对象触发 Image 重载 */
const FROSTED_NOISE_SOURCE = {uri: FROSTED_NOISE_URI};

/**
 * 顶/底沿发丝线 + 静态颗粒 + 内容（两套材质共用）。
 *
 * `minimal`：2026-11-18「只要磨砂、不要别的」—— 半透明磨砂贴纸只保留
 * 模糊壁纸 + tint 本体，去掉噪声颗粒 PNG 与发丝线（用户觉得多余、想减负）。
 * 每张卡少一个原生 Image 合成层，滚动更省；磨砂雾面观感由模糊壁纸保证。
 */
const MaterialDecoration: React.FC<{
  material: FrostedMaterial;
  minimal?: boolean;
  /**
   * 2026-12-06：卡片本身不再 overflow:hidden（elevation 阴影与 overflow
   * 同层时，Android/HyperOS 会把阴影裁到卡片内侧，呈现一圈深灰边）。圆角
   * 裁剪下放到装饰层：传了 cornerStyle 时，发丝线 + 颗粒单独裁成圆角，
   * 内容（children）保持不裁。
   */
  cornerStyle?: ViewStyle;
  children?: React.ReactNode;
}> = ({material, minimal = false, cornerStyle, children}) => (
  <>
    {!minimal ? (
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, cornerStyle, {overflow: 'hidden'}]}>
        <View
          style={{
            position: 'absolute',
            top: 0,
            left: 0,
            right: 0,
            height: material.topEdgeHeight,
            backgroundColor: material.topEdgeColor,
          }}
        />
        {material.bottomEdgeColor ? (
          <View
            style={{
              position: 'absolute',
              bottom: 0,
              left: 0,
              right: 0,
              height: material.bottomEdgeHeight,
              backgroundColor: material.bottomEdgeColor,
            }}
          />
        ) : null}
        {/* 静态颗粒：一次性内嵌 128×128 PNG。
            ⚠️ 用 stretch 而非 repeat（Android 的 repeat 会给每个实例重建 bitmap）。
            Image 不接受 pointerEvents，外面包一层 View 让触摸穿透到卡片 */}
        <View style={StyleSheet.absoluteFill}>
          <Image
            source={FROSTED_NOISE_SOURCE}
            resizeMode="stretch"
            style={[StyleSheet.absoluteFill, {opacity: material.noiseOpacity}]}
          />
        </View>
      </View>
    ) : null}
    {children}
  </>
);

const FrostedMaterialSurface: React.FC<{
  style?: StyleProp<ViewStyle>;
  cornerStyle: ViewStyle;
  material: FrostedMaterial;
  /** 只留磨砂本体：去掉噪声颗粒/发丝线装饰（2026-11-18「不要别的、减负」） */
  minimal?: boolean;
  /**
   * 2026-11-26：材质层级，用于区分「小胶囊(thin)」和「大卡片(regular/thick)」。
   * 仅 dev 下给 thin 档额外加深实时模糊 —— 用户要求「小卡片/胶囊的模糊格外
   * 加深，但不要动大卡片」。大卡片层级不传此值，模糊保持原样。
   */
  level?: FrostedLevel;
  onLayout: (e: {
    nativeEvent: {layout: {width: number; height: number}};
  }) => void;
  children?: React.ReactNode;
}> = ({style, cornerStyle, material, minimal = false, level, onLayout, children}) => {
  // cornerStyle 只含 borderRadius（单一或分角），对 ImageStyle 同样合法；
  // ViewStyle 的 overflow 联合类型比 ImageStyle 宽（多 'scroll'），需显式收窄。
  const imageCornerStyle = cornerStyle as ImageStyle;
  // 2026-11-15 磨砂挂载卡顿根治：预模糊缓存就绪时，所有卡片共享同一张
  // 预模糊壁纸文件（原生 WallpaperBlurModule 按相同参数生成一次），
  // 替代逐卡的 Fresco CPU 模糊 —— 挂载期零模糊计算；未就绪/生成失败
  // 时回落原路径（运行时模糊），观感一致。
  const blurCachePath = useWallpaperBlurCachePath();
  /**
   * 贴纸自愈（2026-12-05）：卡片底图是一个普通 `<Image>`，失败时不会重试。
   * 用户实测「MIUIX 实底切后台再回来，卡片重新加载，有的磨砂质感丢了」——
   * 回前台时整批卡片重新请求贴纸，个别请求失败后这张卡就永久只剩色罩。
   * 这里复用图标的重试机制（onError / 看门狗 / 用尽后慢速续试）；
   * 加载成功的卡 onLoad 立刻到，不会重建、观感零变化。
   */
  const stickerRetry = useImageRetry();
  const fallbackRetry = useImageRetry();
  const baseStyle: StyleProp<ViewStyle> = [
    style,
    cornerStyle,
    {
      // ⚠️ 不再 overflow:hidden：elevation 阴影与 overflow 同层时，Android/
      // HyperOS 会把阴影裁到卡片内侧（一圈深灰边，实底档尤其明显）。圆角
      // 背景靠 cornerStyle 的 borderRadius 自己裁，色罩单独加 cornerStyle
      // 裁圆角，阴影渲染回卡片之外。
      backgroundColor: material.backgroundColor,
      ...material.shadowStyle,
    },
  ];

  // 2026-11-26：dev 实时模糊叠加强度。用户要求「每一个卡片都再糊一点，
  // 大卡片小卡片都提、但别太厉害」——统一小步 +8：thin 档（胶囊/小控件）
  // 76 → 84，大卡片 28 → 36。release 一律 0（叠加关闭），正式包零变化。
  // tierBlur 为同层级共用一个值 → Fresco 按 (URI,半径) 缓存，同档只糊一次共享。
  const tierDevBlur = level === 'thin' ? 84 : 36;
  if (material.kind === 'glass' && material.cardBlurRadius > 0) {
    if (blurCachePath) {
      return (
        <ImageBackground
          key={`sticker-${stickerRetry.attempt}`}
          onLoad={stickerRetry.onLoad}
          onError={stickerRetry.onError}
          source={{uri: `file://${blurCachePath}`}}
          resizeMode="cover"
          // 2026-12-04：关掉 Fresco 的 300ms 淡入。RN 对非 resource 的图源
          // （file:// 预糊贴纸就属于这类）默认 fadeDuration=300，
          // 卡片底色早已铺好，这张纹理再淡入 300ms，观感就是「进入新页面
          // 要等一下磨砂纹理才浮现」。贴纸是静态背景，淡入没有任何意义。
          fadeDuration={0}
          // 2026-11-26：热重载（dev）只更新 JS，手机里的原生预糊图仍是装机时的
          // 旧参数，改 JS 半径看不到。故 dev 下在这张共享糊图上再叠一层 JS
          // 实时模糊，保证热重载能立即看见「模糊加深」；同层级共用同一 URI +
          // 同一半径，Fresco 只糊一次、结果共享，不会逐卡重复计算。release 下
          // 传 0（叠加关闭），保持原生共享图零二次模糊的性能底线不变。
          blurRadius={__DEV__ ? tierDevBlur : 0}
          // 外层不再 overflow:hidden（阴影要渲染到卡外），改由 imageStyle 把
          // 图片本身裁成圆角 —— ImageBackground 的 borderRadius 挂在 View 上、
          // 不会裁内部 Image，必须显式给 Image 加圆角。
          imageStyle={imageCornerStyle}
          style={baseStyle}
          onLayout={onLayout}>
          {/* 均匀 tint 压在模糊壁纸之上，把整卡收成**一个颜色** */}
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              cornerStyle,
              {backgroundColor: material.backgroundColor},
            ]}
          />
          <MaterialDecoration material={material} minimal={minimal}>
            {children}
          </MaterialDecoration>
        </ImageBackground>
      );
    }
    // 缓存不可用时的回落（dev Metro 包 / 首次生成窗口 / 生成失败）。
    //
    // ⚠️ 半径必须压住：RN 的 `blurRadius` 走 Fresco
    // IterativeBoxBlurPostProcessor，半径越大，解码 + 模糊的中间位图越大、
    // 耗时非线性上升。一屏十几张磨砂卡同时挂载时，40px 会把 Fresco 的
    // bitmap 池/解码线程占满，后续本地图片（首页轮播 banner 的背景图）
    // 直接加载失败 —— 用户看到「MIUIX 开磨砂后首页轮播壁纸不显示」。
    //
    // 2026-11-26：缓存未就绪时的 JS 实时模糊，统一小步 +8：大卡片 24 → 32、
    // thin 档 88 → 96，让「每张卡再糊一点」在未就绪时也成立。
    // release 缓存就绪后不走这条，观感与性能零变化。
    const fallbackBlurRadius = Math.min(
      material.cardBlurRadius,
      level === 'thin' ? 96 : 32,
    );
    return (
      <ImageBackground
        key={`fallback-${fallbackRetry.attempt}`}
        onLoad={fallbackRetry.onLoad}
        onError={fallbackRetry.onError}
        source={getCurrentPageBackground().source}
        resizeMode="cover"
        fadeDuration={0}
        blurRadius={fallbackBlurRadius}
        imageStyle={imageCornerStyle}
        style={baseStyle}
        onLayout={onLayout}>
        {/* 均匀 tint 压在模糊壁纸之上，把整卡收成**一个颜色** */}
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            cornerStyle,
            {backgroundColor: material.backgroundColor},
          ]}
        />
        <MaterialDecoration material={material} minimal={minimal}>
          {children}
        </MaterialDecoration>
      </ImageBackground>
    );
  }

  // 关磨砂：不透明磨砂板（底色 alpha=1，壁纸明暗不可能透进来）
  //
  // ⚠️ 阴影与 overflow:hidden 分层（2026-12-06 修复「卡片外圈深灰、中间全白」）：
  // elevation 阴影 + overflow:hidden 同层时，Android/HyperOS 会把阴影裁到
  // 卡片内侧，呈现一圈深灰边。这里卡片本身不再 overflow:hidden —— 圆角背景
  // 靠 cornerStyle 的 borderRadius 自己裁（borderRadius 本来就会裁背景/边框），
  // 发丝线 + 颗粒的圆角裁剪下放到 MaterialDecoration，阴影渲染回卡片之外，
  // 恢复「浮在壁纸上」的观感。
  return (
    <View
      style={[
        style,
        cornerStyle,
        {backgroundColor: material.backgroundColor, ...material.shadowStyle},
      ]}
      onLayout={onLayout}>
      <MaterialDecoration
        material={material}
        minimal={minimal}
        cornerStyle={cornerStyle}>
        {children}
      </MaterialDecoration>
    </View>
  );
};

/**
 * 小按键的「特别模糊」铺底（2026-11-25，仅 MIUIX 磨砂实底档未选中态使用）。
 *
 * 需求：小按键的卡片背景也要像大卡片一样「特别模糊」。它们此前是纯色 View
 * （见 GlassSurface 的 flatMaterial 分支），因为当年为修「切换选中态后白块、
 * 文字被吞」才刻意去掉了所有原生层。为避免把那个 bug 带回来，这里：
 *   · 不新增任何实时模糊 —— 直接复用全 App 共享的预模糊壁纸图（blurRadius=0，
 *     Fresco 按 URI 只解码一次），零逐帧计算、不抢 bitmap 池；
 *   · 结构保持极简 —— 无 elevation / 无 shadow / 无 overflow:hidden 裁剪 /
 *     无 Animated 合成层 / 无噪声装饰层，圆角靠自身的 borderRadius；
 *   · 色罩铺在模糊图之上、文字是最后挂载的子节点，确保任何重渲染都盖不住字。
 *
 * 缓存未就绪（首次/换壁纸的生成窗口）时回退纯 View，观感与改动前一致。
 */
const FrostedChipSurface: React.FC<{
  style: StyleProp<ViewStyle>;
  cornerStyle: ViewStyle;
  tintColor: string;
  onLayout: (e: {
    nativeEvent: {layout: {width: number; height: number}};
  }) => void;
  children?: React.ReactNode;
}> = ({style, cornerStyle, tintColor, onLayout, children}) => {
  // 2026-11-26：小按键改用「格外更糊更亮」的专用 chip 贴纸（原生多生成一张，
  // 250dp 3 轮 + 提亮 14%），与大卡片那张（170dp + 提亮 8%）拉开可见差距。
  // 缓存未就绪时回退纯 View（下方分支），观观与改动前一致。
  const blurCachePath = useWallpaperBlurChipPath();
  const chipStyle: StyleProp<ViewStyle> = [
    style,
    cornerStyle,
    {
      backgroundColor: tintColor,
      elevation: 0,
      shadowOpacity: 0,
    },
  ];
  if (!blurCachePath) {
    return (
      <View style={chipStyle} onLayout={onLayout}>
        {children}
      </View>
    );
  }
  return (
    <ImageBackground
      source={{uri: `file://${blurCachePath}`}}
      resizeMode="cover"
      // 2026-12-04：同大卡片，关掉 file:// 图源默认的 300ms 淡入。
      fadeDuration={0}
      // 2026-11-26：小按键 dev 实时模糊叠加 28→56→76→84，统一小步再 +8。
      // 明显强于大卡片的 36（原生 chip 图是装机时的旧参数、JS 改不到）。
      // 所有小按键共用同一 chip URI + 同一 radius → Fresco 只糊一次共享；
      // release 下传 0（叠加关闭），完全不影响正式包。
      blurRadius={__DEV__ ? 84 : 0}
      style={chipStyle}
      onLayout={onLayout}>
      {/* 均匀色罩压在模糊壁纸之上，保证文字对比度、把整块收成一个颜色 */}
      <View
        pointerEvents="none"
        style={[StyleSheet.absoluteFill, cornerStyle, {backgroundColor: tintColor}]}
      />
      {children}
    </ImageBackground>
  );
};

export const GlassSurface: React.FC<GlassSurfaceProps> = ({
  radius,
  radii,
  tint,
  tintOpacity,
  rimOnly = false,
  backdrop = 'solid',
  glassType = 'clear',
  rimWidth = RIM_STROKE,
  blur = false,
  blurAmount = 40,
  blurRounds = 6,
  forceFrosted = false,
  solidAsCard = false,
  materialLevel,
  flatMaterial = false,
  staticFrost = false,
  style,
  children,
}) => {
  const theme = useTheme();
  // 2026-11-25 顶栏恢复磨砂纹理：预模糊壁纸路径必须在组件顶层无条件取
  // （React Hooks 规则），只在下面的实底档顶栏分支里消费。其它分支忽略。
  const sharedBlurPath = useWallpaperBlurCachePath();
  // 2026-11-18 真磨砂改「逐帧实时抓屏」：半透明卡片直接走原生 LiquidGlassView，
  // 引擎每帧抓屏、玻璃映出滑过的真实内容（哗哗流动）。不再依赖预糊背板图，
  // 故 debug/热重载同样生效（实时抓屏抓的是屏幕内容，不需要壁纸图片解码）。
  const flat = (StyleSheet.flatten([style]) ?? {}) as ViewStyle;
  // borderRadius 可能是百分比/动画值，SVG 的 rx 只吃数字
  const r =
    typeof radius === 'number'
      ? radius
      : typeof flat.borderRadius === 'number'
        ? flat.borderRadius
        : cardRadius();
  /**
   * 玻璃色调的不透明度（越低越透）。
   *
   * 原本分两档：背后有壁纸 0.25（通透 75%）、背后纯色 0.45（通透 55%）。
   * 现在壁纸铺到了**每一个页面**（见 App.tsx 的 screenLayout），
   * 「背后纯色」这种场景已经不存在；0.45 的白会让设置页这类浅底页
   * 显得一片惨白（用户反馈「特别亮」），所以统一到 0.25。
   */
  const baseAlpha = backdrop === 'wallpaper' ? 0.28 : 0.38;
  /**
   * 全局透明度微调系数。只在这里乘一次，不动任何调用方传的 tintOpacity 含义。
   *   · 2026-11-01 「都再透一点点」：0.9
   *   · 2026-11-03 「有的时候还是白蒙蒙一片，加透明」：0.85 → 0.65
   *   · 2026-11-03 「再透明一点」：0.65 → 0.5
   *   · 2026-11-03 「特定壁纸下还是很白」：0.5 → 0.35（白度较初版降约六成）
   *   · 2026-11-03 「整体白蒙蒙，要更像 iOS」：0.35 → 0.55 + 深色提到板岩灰 #2E3440
   *     —— 方向错了：亮灰面板在近黑壁纸上整片发白蒙，比之前更白。
   *   · 2026-11-03 回调：0.55 → 0.45，深色 tint 回到 #1C2027（暗）。
   *     玻璃体回到「暗磨砂」而非「亮面板」；辨识度交给顶部窄高光（topSheen），
   *     这样在暗壁纸上读得出是玻璃、又不会整片灰白。
   */
  const ALPHA_SCALE = 0.45;
  /**
   * 暗壁纸（纯色暗图 / 深色调图）上亮玻璃会「白蒙蒙一片」看不出玻璃感——
   * 模仿 iOS adaptive material：背景暗 → 玻璃 tint 转暗。
   * 2026-11-04 「暗色下白蒙蒙/发雾，要更清透」：原来暗壁纸上额外 ×1.35
   * 加实，现在取消——暗色 tint 本来就近黑，加实只会显得闷；透明度
   * 暗色与浅色一致（ALPHA_SCALE 同档），清透感交给 tint 变暗本身。
   * 亮度表见 theme/wallpaperLuminance.ts（构建期离线算好）。
   */
  const darkBackdrop = isWallpaperDark();
  const alpha = Math.min(1, (tintOpacity ?? baseAlpha) * ALPHA_SCALE);
  // 深色玻璃体回到近黑 #1C2027（iOS 深色玻璃本就是暗的，不是亮面板），
  // 避免提亮成灰白面板后整卡发白蒙蒙。
  const tintColor =
    tint ?? (theme.dark || darkBackdrop ? '#1C2027' : '#F1F2F7');

  // 分角圆角：优先用 radii，其次 radius，最后取 style 里的 borderRadius
  const hasCorners = !!radii;
  const tl = radii?.tl ?? r;
  const tr = radii?.tr ?? r;
  const br = radii?.br ?? r;
  const bl = radii?.bl ?? r;
  const cornerStyle = hasCorners
    ? {
        borderTopLeftRadius: tl,
        borderTopRightRadius: tr,
        borderBottomRightRadius: br,
        borderBottomLeftRadius: bl,
      }
    : {borderRadius: r};
  // 每个实例用独立渐变 id，避免同屏多个玻璃卡片的 SVG 渐变互相覆盖
  const gradId = useRef(`glassRim${uid++}`).current;
  const [size, setSize] = useState({w: 0, h: 0});
  const onLayout = useCallback(
    (e: {nativeEvent: {layout: {width: number; height: number}}}) => {
      const {width, height} = e.nativeEvent.layout;
      setSize(prev =>
        prev.w === width && prev.h === height ? prev : {w: width, h: height},
      );
    },
    [],
  );

  /**
   * 边缘高光描边：上亮下暗的渐变描边。
   * 这是「液态玻璃」辨识度最高的一层（iOS 26 / HyperOS 都有），
   * 真玻璃和磨砂两种形态都能加，成本极低。
   */
  /** 分角圆角的描边路径（按描边宽度的一半内缩，保证描边完整可见） */
  const cornerPath = (() => {
    const inset = rimWidth / 2;
    const w = size.w - rimWidth;
    const h = size.h - rimWidth;
    const x0 = inset;
    const y0 = inset;
    const x1 = x0 + w;
    const y1 = y0 + h;
    const a = (rx: number, sweep: number, ex: number, ey: number) =>
      `A ${rx} ${rx} 0 0 ${sweep} ${ex} ${ey}`;
    return [
      `M ${x0 + tl} ${y0}`,
      `L ${x1 - tr} ${y0}`,
      a(tr, 1, x1, y0 + tr),
      `L ${x1} ${y1 - br}`,
      a(br, 1, x1 - br, y1),
      `L ${x0 + bl} ${y1}`,
      a(bl, 1, x0, y1 - bl),
      `L ${x0} ${y0 + tl}`,
      a(tl, 1, x0 + tl, y0),
      'Z',
    ].join(' ');
  })();

  const rim =
    RIM_ENABLED && size.w > 0 && size.h > 0 ? (
      <Svg
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
        width={size.w}
        height={size.h}>
        <Defs>
          {/*
            高光渐变：用 **6 个档位** 而不是 3 个。

            只有 3 个档位时，SVG 在档位之间是线性插值，亮→暗会出现两道
            「折线」，肉眼能看出高光在中途突然变淡（过渡生硬）。
            密度更高的档位让衰减接近指数曲线，从上到下是连续变暗的，
            同时整体亮度抬高一档 —— 每张卡片/按键的最外一圈高光更明显。
          */}
          <LinearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <Stop
              offset="0"
              stopColor={
                theme.dark ? 'rgba(255,255,255,0.46)' : 'rgba(255,255,255,0.88)'
              }
            />
            <Stop
              offset="0.12"
              stopColor={
                theme.dark ? 'rgba(255,255,255,0.34)' : 'rgba(255,255,255,0.72)'
              }
            />
            <Stop
              offset="0.30"
              stopColor={
                theme.dark ? 'rgba(255,255,255,0.20)' : 'rgba(255,255,255,0.44)'
              }
            />
            <Stop
              offset="0.50"
              stopColor={
                theme.dark ? 'rgba(255,255,255,0.11)' : 'rgba(255,255,255,0.24)'
              }
            />
            <Stop
              offset="0.72"
              stopColor={
                theme.dark ? 'rgba(255,255,255,0.06)' : 'rgba(255,255,255,0.14)'
              }
            />
            <Stop
              offset="1"
              stopColor={
                theme.dark ? 'rgba(255,255,255,0.04)' : 'rgba(255,255,255,0.10)'
              }
            />
          </LinearGradient>
        </Defs>
        {hasCorners ? (
          <Path
            d={cornerPath}
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth={rimWidth}
          />
        ) : (
          <Rect
            x={rimWidth / 2}
            y={rimWidth / 2}
            width={Math.max(size.w - rimWidth, 0)}
            height={Math.max(size.h - rimWidth, 0)}
            rx={r}
            ry={r}
            fill="none"
            stroke={`url(#${gradId})`}
            strokeWidth={rimWidth}
          />
        )}
      </Svg>
    ) : null;

  /**
   * 顶部镜面高光（specular）：液态玻璃辨识度来源，模仿 iOS 的上沿反光。
   *
   * 玻璃体是暗磨砂（ALPHA_SCALE 0.45 + 深色 #1C2027）；这道窄高光只压在最上沿，
   * 浓度刻意压得很低（深色 0.05 / 浅色 0.13），只勾一条极淡的顶缘反光，
   * 避免任何「白蒙蒙」的观感 —— 之前整片发白，根因就是这道白光在暗玻璃上被反透出来。
   */
  const topSheen = (
    <SheenGradient
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, cornerStyle]}
      start={{x: 0, y: 0}}
      end={{x: 0, y: 1}}
      // 亮部只压在最上沿 ~10%，收成一条极窄镜面亮边，不铺开
      locations={[0, 0.03, 0.1]}
      colors={
        theme.dark
          ? [
              // 深色：极淡一道上沿反光（0.05），只在顶缘隐约勾边，不糊整卡
              'rgba(255,255,255,0.05)',
              'rgba(255,255,255,0.01)',
              'rgba(255,255,255,0)',
            ]
          : [
              // 浅色：0.13，仍比内容亮、顶沿有镜面感，但明显比之前收淡
              'rgba(255,255,255,0.13)',
              'rgba(255,255,255,0.03)',
              'rgba(255,255,255,0)',
            ]
      }
    />
  );

  // 只要玻璃边：照片保持原样清晰，只在最上层描一圈高光
  if (rimOnly) {
    return (
      // overflow:'hidden'：Android 上父 View 的 borderRadius 不裁剪子 View，
      // 没有它 tint 绝对定位层会从圆角处溢出来（用户反馈「颜色溢出玻璃栏」）
      <View
        style={[style, cornerStyle, {overflow: 'hidden'}]}
        onLayout={onLayout}>
        {children}
        {rim}
      </View>
    );
  }

  /**
   * 实底模式短路：调用方显式声明「这是一张卡片」时，直接渲染不透明实底
   * （浅色纯白 / 深色深实色）+ 一圈极淡轮廓，完全绕开玻璃 / 模糊 / 高光。
   * 零 GPU 开销，也不会和近白页面底糊成一片。
   *
   * ⚠️ 只有**没标记材质层级**的调用方才走这里（如 DockChatScreen 的
   * 输入底座，它是整页叠层不是卡片）。MIUIX 材质态下带 materialLevel
   * 的卡片必须继续往下走统一材质分支。
   */
  if (solidAsCard && solidCardMode() && materialLevel === undefined) {
    return (
      <View
        style={[
          style,
          cornerStyle,
          {
            backgroundColor: cardBg(theme),
            borderWidth: StyleSheet.hairlineWidth,
            borderColor: solidOutline(theme),
          },
        ]}>
        {children}
      </View>
    );
  }

  /**
   * ⚠️ 2026-11-09 二次修复：小 chip / 分段按钮在 MIUIX 下**完全脱离材质容器**。
   *
   * 现象：MIUIX + 开磨砂，首次进入显示正常；切换过选项、再点一次后，
   * 未选中的按钮变成「白的一团」，文字整个消失。
   *
   * 根因不是模糊壁纸（第一次修复只把 cardBlurRadius 置 0 关掉
   * ImageBackground，容器结构没动，所以问题依旧），而是这一层容器本身：
   *   · `overflow: 'hidden'`
   *   · `elevation`（原生 OutlineProvider / 阴影合成层）
   *   · 多个 `position:'absolute'` 装饰叠层 + 噪声 `<Image>`
   *   · 外层 `SurfaceCard` 还套了一个 `Animated.View` 做原生驱动 scale
   * Android / HyperOS 上 `elevation` + `overflow:hidden` + 原生合成层叠加，
   * 在选中态切换触发重渲染时会把子内容整块刷成容器背景色；而
   * `frostedMaterial` 对带 customTint 的控件强制 `alpha ≥ 0.82`，
   * 未选中色 `#E9EAEE` 于是几乎不透明 → 用户看到的「白的一团」。
   *
   * 这里直接渲染最朴素的一层 View：无 elevation / 无 overflow 裁剪 /
   * 无 absolute 叠层 / 无原生 Image / 无动画层，文字是唯一子节点，
   * 任何重渲染都不可能被盖掉。其它风格（标准 / 液态玻璃）不进此分支，
   * 观感零影响。
   */
  // 2026-11-20 扩展：液态玻璃下小 chip 也走这条纯 View 实色分支。
  // 原因：液态玻璃下原生 LiquidGlassView 的 tint 只是叠在折射背景上的一层
  // 色调（glassOpacity×0.45），选中态的蓝被背景冲淡 → 用户看到「选中还是白字、
  // 看不出蓝底」。改走纯 View 后选中=实蓝底+白字，与 MIUIX 表现一致、一眼可辨。
  // flatMaterial 目前只在图像生成页参数 chip 使用，零波及别处。
  if (flatMaterial && (miuixMaterialMode() || uiStore.themeStyle === 'liquid-glass')) {
    // 选中态传的是 theme.colors.secondary（实色蓝 + 白字），需要足够不透明；
    // 未选中态用半透明，让开磨砂时透出壁纸、关磨砂时近似实底。
    const solidTint = tint === theme.colors.secondary;
    // 2026-11-26：实底档未选中态色罩调透（0.55→0.46），让底下那张
    // 250dp 3 轮的「格外更糊 + 提亮 14%」chip 图透出更多，糊感肉眼可见。
    // 半透明档 / 选中蓝底 / 关磨砂一律不动。
    const chipAlpha = solidTint
      ? 0.92
      : solidFrostedMode()
        ? 0.46
        : frostedMode()
          ? 0.55
          : 0.88;
    // 2026-11-21：开磨砂 + 实底档的小按键底色也跟着卡片一起「柔和 + 亮一点」，
    // 只在未选中、无自定义 tint 时生效；选中蓝底 / 半透明档 / 液态玻璃不读它。
    const chipBase = tint
      ? tint
      : solidFrostedMode()
        ? theme.dark
          ? FROSTED.solidFrostTint.dark
          : FROSTED.solidFrostTint.light
        : theme.dark
          ? '#262A32'
          : '#FFFFFF';
    const chipTintColor = withAlpha(chipBase, chipAlpha);
    /**
     * 2026-11-25「小按键背景也特别模糊」：仅 MIUIX 磨砂实底档、未选中态、
     * 无自定义实色（tint）时用共享预模糊壁纸铺底。选中蓝底（保白字对比度）、
     * 半透明档 / 液态玻璃 / 关磨砂一律走原纯 View，观感零变化。
     */
    if (solidFrostedMode() && !solidTint && !tint) {
      return (
        <FrostedChipSurface
          style={[
            style,
            {
              // 关键：去掉裁剪与阴影，避免原生层重绘时把文字吞掉
              overflow: 'visible',
            },
          ]}
          cornerStyle={cornerStyle}
          tintColor={chipTintColor}
          onLayout={onLayout}>
          {children}
        </FrostedChipSurface>
      );
    }
    return (
      <View
        style={[
          style,
          cornerStyle,
          {
            backgroundColor: chipTintColor,
            // 关键：去掉裁剪与阴影，避免原生层重绘时把文字吞掉
            overflow: 'visible',
            elevation: 0,
            shadowOpacity: 0,
          },
        ]}
        onLayout={onLayout}>
        {children}
      </View>
    );
  }

  /**
   * ── 静态磨砂（2026-11-20 分层混合，顶栏 / 小标题专用）───────────
   *
   * 背景：逐帧抓屏（SharedBackdropCapture.source.draw 整屏软件栅格化）是
   * 卡顿根源 —— 顶栏、小标题这类**固定不动**的元素每帧跟着重抓一次纯属浪费。
   * 这里让它们短路到「整页壁纸的高斯模糊」静态图：零抓屏、零逐帧计算，
   * 但观感仍是磨砂玻璃。大卡片不传 staticFrost，继续逐帧抓屏（流动）。
   *
   * 命中条件：显式 staticFrost + 磨砂透明(translucentFrostedMode) 或液态玻璃。
   * 实底 / 标准 / MIUIX 关磨砂主题不读这个 prop，观感零变化。
   *
   * 2026-11-20 二次修正 —— 真高斯：第一版这里走 FrostedMaterialSurface，
   * 但它铺的是 Fresco `blurRadius`（盒式模糊 box blur，半径还被压到 ≤14，
   * 又叠暗色 tint），观感又硬又暗，用户明确反馈「我要的是高斯模糊，
   * 更模糊也更亮，不是之前那种」。改为走原生 LiquidGlassView 的真高斯链
   * （RenderEffect.createBlurEffect，Skia 高斯），glassType="regular"（合法枚举）
   * + 独立 boolean prop freezeBackdrop=true 让原生抓一帧背景后冻结、用更大
   * 半径(34px) + 更亮 tint —— 静止、真高斯、更糊更亮，且零逐帧抓屏（不卡）。
   * ⚠️ 勿把 freezeBackdrop 塞回 glassType 字符串：那是 codegen string-union，
   * 非法枚举值会让 C++ props 解析 abort()（release 启动即崩，已踩坑）。
   * 命中条件不变：仅「磨砂透明 / 液态玻璃」+ 无自定义实色；其余主题零变化。
   * 原生模块缺失（老包 / 不支持 ROM）时静默回落到原静态贴纸路径。
   *
   * 2026-11-24 —— MIUIX 半透明档减负：顶栏 / 小标题这类 staticFrost 小卡片，
   * 不要原生冻结高斯层（仍是一次抓屏 + 原生合成层），直接走纯 View 静态实底，
   * 颜色与「实底档」同款 solidFrostTint。零抓屏 / 零模糊 / 零原生层，最省。
   *
   * 2026-11-25 —— 合并实底档（solidFrostedMode）：
   * 「开磨砂 + 实底」的顶栏底色 frostedMaterial() 走 kind:'glass' 半透明色罩，
   * 本身并**不**不透明，靠底层那张静态模糊壁纸贴纸糊住壁纸。快速上下滑动时，
   * 贴纸合成层与滚动内容错位 / 被冲掉，半透明色罩就直接透出清晰壁纸 ——
   * 就是「顶部状态栏露出壁纸缝、时有时无」。顶栏 / 小标题这类必须稳定遮挡的
   * 小卡片，改为与半透明档同款纯 View 实底（solidFrostTint，颜色同源），
   * 彻底不依赖底层贴纸：任何滑动都不透壁纸，观感仍是实底色。
   * 命中范围仍是 MIUIX + staticFrost + 无自定义实色；大内容卡片
   *（materialLevel 路径）、关磨砂 / 液态玻璃 / 标准一律不读，观感零变化。
   */
  if (
    staticFrost &&
    tint === undefined &&
    miuixMaterialMode() &&
    (translucentFrostedMode() || solidFrostedMode()) &&
    // 2026-12-02：半透明档的顶栏重新走原生玻璃（与卡片同源：逐帧跟手 +
    // flatFrost 不挂 shader + 零 tint 纯磨砂），否则顶栏会是一块不动的贴纸，
    // 和下面会流动的卡片质感对不上。实底档 / thin 小胶囊仍走静态贴纸。
    !(translucentFrostedMode() && materialLevel !== 'thin')
  ) {
    // 剥掉顶栏传入的半透明 backgroundColor（headerTranslucent），否则会盖掉实底色
    const flat = (StyleSheet.flatten([style]) ?? {}) as ViewStyle;
    const {backgroundColor: _bg, ...viewStyle} = flat;
    void _bg;
    const solidBase = theme.dark
      ? FROSTED.solidFrostTint.dark
      : FROSTED.solidFrostTint.light;
    // 2026-11-26 二次：顶栏直接用卡片 regular 档的**同一个 material 对象**，
    // 色罩和模糊半径都取自它（此前只取了色罩，fallback 仍自己写死纯白）。
    // 今后调卡片材质，顶栏两条路径都自动跟随，不会再跑偏。
    const headerMaterial = frostedMaterial(theme, 'regular');
    const headerTint = headerMaterial.backgroundColor;
    // 2026-11-25「顶栏恢复成和卡片背景一样」：
    // 用户反馈实底档顶栏是一块纯色、和下面磨砂卡片的质感不一致。这里让顶栏
    // 也铺上与卡片同源的那张预模糊壁纸（共享 PNG，零逐帧计算），上面压一层
    // 实底色罩 —— 既有卡片的模糊纹理观感，又保留「不透明」这个防露缝的底线
    // （贴纸即便在快速滑动中被冲掉，底下仍有 solidBase 兜底，不会透出壁纸）。
    // 仅「开磨砂 + 实底」档走纹理层；半透明档保持原纯色（它有自己的实时玻璃）。
    // 2026-11-26：staticFrost 分支同时服务「顶栏」和「无 tint 的小胶囊」
    //（PillLabel）。两者都要求 tint===undefined，无法靠 tint 区分，但胶囊
    // 额外传了 materialLevel='thin'、顶栏没有 —— 用它能精确区分：
    // 胶囊 76 → 84（统一小步再 +8，小卡片更糊）；顶栏保持 28（不动，前几轮刚统一过）。
    // release 一律 0，正式包零变化。
    const staticFrostDevBlur = materialLevel === 'thin' ? 84 : 28;
    // 🔴 2026-11-28：MIUIX 半透明档的「小标题胶囊」(thin)改成与实底档一致的
    // 静态磨砂贴纸 —— 用户要「小卡片背景跟实底风格一样、滑动时不跟着背景走」。
    // 小胶囊本来就是 staticFrost 静态不流动，差别只在观感：实底档是模糊壁纸贴纸
    // + 色罩，半透明档此前是纯色 #FCFDFF 块（看着白/死板）。这里让 thin 小胶囊
    // 也用同一张预模糊贴纸 + 同一色罩(headerTint)，观感与实底档统一。
    // ⚠️ 仅限 thin 小胶囊：顶栏(regular/undefined)在半透明档被 908 行排除、
    // 根本到不了这里；大内容卡片非 staticFrost、也到不了。液态玻璃/标准/
    // 关磨砂/深色档全部不进这条分支，零行为变化。
    // 2026-12-02：半透明档的顶栏走原生玻璃（见上），这里只服务实底档与
    // thin 小胶囊 —— 它们仍是静态贴纸，观感不变。
    const blurCachePath =
      solidFrostedMode() ||
      (translucentFrostedMode() && materialLevel === 'thin')
        ? sharedBlurPath
        : null;
    if (blurCachePath) {
      return (
        <ImageBackground
          source={{uri: `file://${blurCachePath}`}}
          resizeMode="cover"
          // 2026-12-04：顶栏/小标题同理，关掉默认 300ms 淡入（切页时最先被
          // 看到的就是这一层，淡入延迟最扎眼）。
          fadeDuration={0}
          // children 是后挂载的子节点，叠加只作用于背景图，不影响文字清晰。
          blurRadius={__DEV__ ? staticFrostDevBlur : 0}
          style={[
            viewStyle,
            cornerStyle,
            {
              overflow: 'hidden',
              backgroundColor: solidBase,
              elevation: 0,
              shadowOpacity: 0,
            },
          ]}
          onLayout={onLayout}>
          {/* 实底色罩压在模糊壁纸之上：卡片同款观感 + 不露缝 */}
          <View
            pointerEvents="none"
            style={[
              StyleSheet.absoluteFill,
              // 与卡片同款色罩（headerTint 来自 frostedMaterial regular，
              // 颜色 + alpha 与卡片完全一致），顶栏不再是更白的一块纯色。
              // 不透明兜底仍在 ImageBackground 的 backgroundColor(solidBase)
              // 上，滑动时贴纸即便被冲掉也不会透出壁纸，防露缝不变。
              {backgroundColor: headerTint},
            ]}
          />
          {children}
        </ImageBackground>
      );
    }
    // 2026-11-26 二次：缓存未就绪时不再回落成纯 #FCFDFF 白块——那正是
    // 「顶栏一条纯白、卡片却有纹理」的根因。这里与卡片 FrostedMaterialSurface
    // 的 fallback 完全同构：铺当前壁纸 + 有界盒式模糊 + 同源色罩；solidBase
    // 只作图片加载前的兜底，仍是任意时刻都不透壁纸的实底（防露缝底线不变）。
    // 半透明档保持原纯色回落（它有自己的实时玻璃，观感不变）。
    if (
      solidFrostedMode() ||
      (translucentFrostedMode() && materialLevel === 'thin')
    ) {
      // 2026-11-26：顶栏 fallback 保持 24（不动）；走到这里的小胶囊(thin)
      // 88 → 96（统一小步再 +8），和材质面 fallback 同源。
      // 2026-11-28：半透明档 thin 小胶囊也走这条 fallback，避免贴纸未就绪时
      // 闪成纯白块（与上面 blurCachePath 的改动配套）。
      const fallbackBlurRadius = Math.min(
        headerMaterial.cardBlurRadius,
        materialLevel === 'thin' ? 96 : 24,
      );
      return (
        <ImageBackground
          source={getCurrentPageBackground().source}
          resizeMode="cover"
          fadeDuration={0}
          blurRadius={fallbackBlurRadius}
          style={[
            viewStyle,
            cornerStyle,
            {
              overflow: 'hidden',
              backgroundColor: solidBase,
              elevation: 0,
              shadowOpacity: 0,
            },
          ]}
          onLayout={onLayout}>
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, {backgroundColor: headerTint}]}
          />
          {children}
        </ImageBackground>
      );
    }
    // 半透明档 / 其它：回落到原来的纯色实底（行为与改动前一致）
    return (
      <View
        style={[
          viewStyle,
          cornerStyle,
          {
            backgroundColor: solidBase,
            overflow: 'hidden',
            // 防御：顶栏若有 elevation/shadow，配 overflow:hidden 会在 MIUI
            // 重渲染时把子内容刷成背景色（项目老坑），静态实底不需要它们
            elevation: 0,
            shadowOpacity: 0,
          },
        ]}
        onLayout={onLayout}>
        {children}
      </View>
    );
  }

  if (
    staticFrost &&
    // 自定义实色胶囊（彩色分类标签 / 白字气泡）保持原有对比度，不走静态壁纸
    tint === undefined &&
    (translucentFrostedMode() || uiStore.themeStyle === 'liquid-glass') &&
    hasNativeGlass()
  ) {
    try {
      const Native = require('@sbaiahmed1/react-native-blur').LiquidGlassView;
      if (Native) {
        // 液态玻璃风格沿用原来「更亮」的静态高斯 tint（浅色近白、深色中灰）
        // + 更高不透明度 + 冻结（34px）；保持原样不受影响。
        const staticTint = theme.dark ? '#4A5361' : '#F7F8FC';
        // 2026-11-27：顶栏质感/透明度跟卡片统一。此分支同时被液态玻璃风格复用，
        // 两者互斥——只有 MIUIX 半透明档走卡片那套参数，液态玻璃保持原样。
        const topBarIsTranslucent = translucentFrostedMode();
        // 🔴 2026-11-27 二次修复「比之前更白」：顶栏调用方（SubHeader /
        // ImageGenScreen 等）在 style 里带了 headerTranslucent() 的近白底色
        //（MIUIX 磨砂下 = rgba(241,242,247,0.38)）。原先第 893 纯色分支会
        // 剥掉它，上一版把顶栏挪到这条原生玻璃分支时漏剥 —— 那层白直接盖在
        // 玻璃 tint 上，于是「比纯白顶栏还白」。卡片分支没这层底色，所以卡片
        // 一直正常。这里与第 893 分支同一处理：剥掉 backgroundColor，只保留
        // 几何/圆角/分隔线，让顶栏与卡片真正同源。液态玻璃风格同样剥（它的
        // 底色也来自 headerTranslucent，剥掉只消除叠加白，观感更干净）。
        const {backgroundColor: _headerBg, ...headerViewStyle} = flat;
        void _headerBg;
        return (
          <Native
            // glassType 只能用 codegen 枚举合法值 'clear'|'regular'，
            // 传别的值会让 C++ convertRawProp<GlassType> abort()（启动即崩）。
            // 「静态冻结」改由独立 boolean prop freezeBackdrop 控制。
            glassType="regular"
            // 🔴 顶栏发白的真正根因就是 freezeBackdrop：原生一旦冻结，就强制
            // 走 STATIC_GAUSSIAN_BLUR_RADIUS=34px 高斯，且抓一帧亮壁纸就定住，
            // 白茫茫。MIUIX 半透明档关掉冻结 → 与卡片同源的实时 18px 路径，
            // 配合下面的 flatFrost/同 tint/同 opacity，顶栏与卡片彻底统一。
            // 液态玻璃风格仍为 true，保持原来的静态冻结观感。
            freezeBackdrop={!topBarIsTranslucent}
            // 2026-11-27 无折射磨砂：MIUIX 半透明档的顶栏也去掉折射，
            // 与卡片统一质感；液态玻璃风格下为 false，保持原样不受影响。
            flatFrost={topBarIsTranslucent}
            // MIUIX 半透明档：顶栏与卡片同 tint、同透明度（0.32/暗 0.38）；
            // 液态玻璃沿用 staticTint/0.62。
            // 2026-12-02 三次：MIUIX 半透明档连原生 tint 也清零（传透明），
            // 彻底「没有一点自带的白色」；液态玻璃风格仍用 staticTint/0.62。
            glassTintColor={topBarIsTranslucent ? 'transparent' : staticTint}
            glassOpacity={
              topBarIsTranslucent
                ? 0
                : 0.62
            }
            isInteractive={false}
            // 只有 MIUIX 半透明档剥掉近白底色（避免叠加发白）；
            // 液态玻璃风格沿用原 style，观感零变化。
            style={[
              topBarIsTranslucent ? headerViewStyle : style,
              cornerStyle,
              {overflow: 'hidden'},
            ]}
            onLayout={onLayout}>
            {/* 2026-12-02 三次：不再叠任何 JS 色罩 —— 原生 plainFrost 早退已
                零 tint，这层近白罩是「发白」唯一来源，移除后只剩纯模糊磨砂。 */}
            {children}
          </Native>
        );
      }
    } catch {
      // 原生模块缺失 → 落到下面的静态贴纸路径
    }
  }

  /**
   * ⚠️ MIUIX 材质面 —— 整支重做（2026-11-06，方案 A）。
   *
   * 必须放在原生 AGSL 分支**之前**：MIUIX 下 `SurfaceCard` 会传
   * `forceFrosted=true`，本意就是绕开部分 ROM 采样不到背景的 AGSL，
   * 这里直接走纯 RN 材质面板，任何 ROM 表现一致。
   *
   * 关磨砂 → 不透明磨砂板；开磨砂 → 上一版半透明磨砂玻璃。
   * `materialLevel` 是显式标记：只有卡片/胶囊/输入容器才传，
   * GlassSurface 的直接调用（顶栏 absoluteFill 叠层等）保持原实现。
   * 液态玻璃 / 标准下 `miuixMaterialMode()` 为 false，整段不执行。
   */
  if (miuixMaterialMode() && materialLevel !== undefined) {
    /**
     * ── 真磨砂（逐帧实时抓屏：滑动时玻璃里的内容跟着流动）──
     *
     * 2026-12-02 定稿（用户：「滑动时玻璃里内容哗哗流动一定要保留，但要去掉
     * 液态玻璃才有的折射等效果」）：
     *
     *   · 流动 —— 保留。仍走 LiquidGlassView + SharedBackdropCapture 逐帧抓屏，
     *     背景跟着手指实时走。
     *   · 折射/色散/厚度/自发光 —— **物理移除**（2026-12-02 定稿二次）。原先
     *     靠 flatFrost=true 把各 uniform 拧到 0 + shader plainFrost 早退，但真机
     *     实测圆角边缘仍漏「液态玻璃折射」。现在原生效果链在 flatFrost 档**根本
     *     不挂 RuntimeShader**，只剩「抓屏 bitmap → 18px 高斯模糊」——没有镜片、
     *     没有采样位移，物理上不可能有折射或高光。
     *   · 纯磨砂的观感由「18px 高斯模糊 + 逐帧抓屏」直接提供 —— 背景被糊成
     *     均匀雾面、跟着手指流动，但**不加任何白/tint 色罩**。
     *
     * 2026-12-02 三次：用户要求「纯粹的磨砂、没有一点自带的白色」。此前为压
     * 「透彩色」叠过近白色罩（顶栏 0.52 / 卡片 0.68），那正是发白来源，已整层
     * 移除；玻璃 tinted 也传 transparent。液态玻璃/标准/实底/关磨砂零变化。
     */
    if (
      translucentFrostedMode() &&
      tint === undefined &&
      hasNativeGlass()
    ) {
      try {
        const Native = require('@sbaiahmed1/react-native-blur').LiquidGlassView;
        if (Native) {
          return (
            <Native
              glassType="regular"
              // flatFrost：原生效果链物理摘除玻璃 shader（连 RuntimeShader 都不挂）。
              // 只留「共享抓屏 + 后置高斯 + 逐帧跟手」，没有任何镜片效果。
              flatFrost={true}
              // 2026-12-02 三次：tint 清零，纯模糊磨砂零白色。
              glassTintColor="transparent"
              glassOpacity={0}
              isInteractive={false}
              style={[style, cornerStyle, {overflow: 'hidden'}]}
              onLayout={onLayout}>
              {/* 2026-12-02 三次：移除近白色罩（原 0.68/0.74）——
                  它是「发白」唯一来源；原生 plainFrost 已是零 tint 的纯模糊。 */}
              {children}
              {/* 2026-12-06：补一圈中性发丝描边（同实底的 solidOutline）。
                  半透明磨砂 tint 清零后，卡片与壁纸只剩「模糊」一种差异，
                  平滑壁纸上 18px 模糊几乎不可见 → 边缘分不清（用户反馈）。
                  描边必须是 Native 的 React 子节点：原生玻璃的 RenderNode 在
                  dispatchDraw 里先于子节点绘制，直接给 Native 加 borderWidth
                  会被玻璃层盖住；作为子节点则画在玻璃之上，才真正可见。 */}
              <View
                pointerEvents="none"
                style={[
                  StyleSheet.absoluteFill,
                  cornerStyle,
                  {
                    borderWidth: StyleSheet.hairlineWidth,
                    borderColor: solidOutline(theme),
                  },
                ]}
              />
            </Native>
          );
        }
      } catch {
        // 原生模块缺失 → 落到下面的静态贴纸路径
      }
    }

    /**
     * ── 静态磨砂贴纸（原生玻璃未命中时的回落：零 GPU、最稳）──
     *
     * · 半透明（frostedTranslucent=true）= 糊壁纸 + 半透明 tint 的磨砂玻璃；
     * · 实底  (frostedTranslucent=false)= 不透明磨砂板。
     * 「不要别的」：半透明磨砂只留模糊壁纸 + tint 本体，噪声颗粒 / 发丝线
     * 装饰全部去掉（minimal），每张卡少一个原生 Image 合成层，滚动更省。
     * 注：flatMaterial 的小 chip 已在上面短路成纯 View，不会走到这里。
     */
    const baseMaterial = frostedMaterial(theme, materialLevel, {
      // 自定义实色控件（用户气泡的深青 + 白字）保留自己的色相
      customTint: tint,
      darkBackdrop,
      // 保留旧玻璃路径的 tintOpacity 下限，自定义实色控件不会变透
      tintOpacity,
    });
    // 2026-11-26：实底档也走「纯净」贴纸，只保留模糊壁纸 + tint。
    // 原因：实底档此前仍叠一张 128×128 静态噪点 PNG，被 stretch 拉满整卡后
    // 颗粒放大数倍（用户反馈「卡片上有大颗粒的感觉」）；且这层颗粒让卡片
    // 与没有颗粒的顶栏质感不一致。半透明档早已 minimal，这里统一——两档
    // 都只剩「预模糊壁纸 + 色罩」，颗粒/发丝线全去，观感更干净、也更一致。
    // 关磨砂（board）不受影响，仍保留原装饰。
    const minimalFrosted = frostedMode();

    return (
      <FrostedMaterialSurface
        style={style}
        cornerStyle={cornerStyle}
        material={baseMaterial}
        minimal={minimalFrosted}
        level={materialLevel}
        onLayout={onLayout}>
        {children}
      </FrostedMaterialSurface>
    );
  }

  if (!forceFrosted && hasNativeGlass()) {
    // 原生 AGSL 玻璃：色调由着色器处理（glassOpacity 越低越透）
    // 容错：原生模块没打进当前 APK（或该 ROM 不支持）时 LiquidGlassView
    // 会是 undefined，直接渲染会抛「Element type is invalid」红屏。
    // 取不到就回到下面的磨砂路径——同样有玻璃观感、且任何 ROM 都稳定。
    try {
      const Native = require('@sbaiahmed1/react-native-blur').LiquidGlassView;
      if (Native) {
        return (
          <Native
            glassType={glassType}
            // 默认用中性灰（MIUIX 卡片面）。纯白 tint 会在浅色壁纸下泛白刺眼。
            glassTintColor={tintColor}
            glassOpacity={alpha}
            // 必须关：isInteractive 默认 true，Android 上它会注册自己的触摸监听
            // （做 iOS 风格的 press-scale），把 touch 吞掉，导致父级手势收不到。
            isInteractive={false}
            style={[style, cornerStyle]}
            onLayout={onLayout}>
            {children}
            {rim}
            {topSheen}
          </Native>
        );
      }
    } catch {
      // 落到磨砂路径
    }
  }

  // 磨砂：半透明色调 + 高光描边（默认不跑真模糊）
  //
  // blur=true 时在色调层**下面**再叠一层 BlurView：先把背后的壁纸/页面
  // 内容糊掉，再盖色调 → 弹窗读起来是一块磨砂玻璃板而不是「半透明塑料片」。
  // 顺序很关键：模糊必须在色调**之下**，否则模糊会被色调一起压掉。
  //
  // 按需 require + 容错：原生模块没打进当前 APK 时 BlurView 为 undefined，
  // 直接渲染会抛「Element type is invalid」红屏。这里取不到就退化为不模糊，
  // 保证弹窗照常可用（只是没有模糊层）。
  let BlurView: any = null;
  /**
   * ⚠️ MIUIX 两种材质态：卡片已由上面的短路分支渲染（关磨砂=不透明板，
   * 开磨砂=卡片内静态模糊壁纸），这里**不再为任何单个视图**创建 BlurView
   * —— 否则直接调用 GlassSurface 的顶栏叠层 / 弹窗面板仍会各自抓屏，
   * N→1 的目标就落空了。液态玻璃 / 标准保持原逻辑，零变化。
   */
  if (blur && !miuixMaterialMode()) {
    try {
      const mod = require('@sbaiahmed1/react-native-blur');
      BlurView = mod?.BlurView ?? null;
    } catch {
      BlurView = null;
    }
  }
  const frosted = (
    <View
      style={[style, cornerStyle, {overflow: 'hidden'}]}
      onLayout={onLayout}>
      {BlurView ? (
        // 模糊层外面再包一层「圆角 + overflow hidden」的普通 View：
        // 直接把 borderRadius 给原生 BlurView 在部分 ROM 上不生效，
        // 圆角处会露出方形模糊块（用户反馈「仔细看能看到小正方形」）。
        <View
          pointerEvents="none"
          style={[StyleSheet.absoluteFill, cornerStyle, {overflow: 'hidden'}]}>
          <BlurView
            pointerEvents="none"
            style={StyleSheet.absoluteFill}
            // ⚠️ blurType 分主题：'regular' 是一层 14% 白膜（argb 35,255,255,255），
            // 暗色主题下就是「白蒙蒙/发雾」的元凶之一（用户反馈）。暗色改用
            // 'dark'（暗膜 argb 120,26,22,22），浅色保持 regular 不变。
            blurType={theme.dark ? 'dark' : 'regular'}
            blurAmount={blurAmount}
            blurRounds={blurRounds}
          />
        </View>
      ) : null}
      <View
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            ...cornerStyle,
            // 与上方原生 AGSL 路径保持一致：都用提亮后的 tintColor + 统一 alpha，
            // 避免低版本 Android（走磨砂）看到更闷的旧深色玻璃。
            //
            // ⚠️ MIUIX 磨砂下 BlurView 被跳过（N→1 性能设计），forceFrosted
            // 的弹窗/面板此时只剩一层 ~0.4 色调 → 壁纸整片透出来
            // （实测「切换模型」弹窗文字全看不清）。这类面板提到近实底：
            // 仍是磨砂板观感（颗粒/描边都在），只是不再透壁纸。
            backgroundColor: hexToRgba(
              tint ?? tintColor,
              miuixMaterialMode() && forceFrosted && !BlurView
                ? Math.min(1, alpha + 0.55)
                : alpha,
            ),
          },
        ]}
      />
      {children}
      {rim}
      {topSheen}
    </View>
  );

  return frosted;
};

/**
 * 卡片包装器：**界面风格 = 液态玻璃** 时渲染成玻璃，否则保持原样。
 *
 * 这样每个页面只要把 `<View style={styles.card}>` / `<TouchableOpacity style={styles.card}>`
 * 换成 `<SurfaceCard style={styles.card}>`，就能在两种风格间自动切换，
 * 而「标准 / MIUIX」两个选项的观感**一点不变**。
 *
 * ⚠️ 内容必须放在玻璃**里面**：原生玻璃在抓取背景快照时会排除自己的子树，
 * 如果内容是玻璃的兄弟节点，文字会被拍进背景、再被着色器折射一次，
 * 就会出现「文字后面有一层鬼影」。
 */
export const SurfaceCard: React.FC<{
  style?: StyleProp<ViewStyle>;
  backdrop?: 'wallpaper' | 'solid';
  radius?: number;
  /** 原元素是 react-native-paper 的 <Card>（非玻璃模式要还原成纸卡外观） */
  paper?: boolean;
  elevation?: number;
  /** 自定义玻璃色调（见 GlassSurface） */
  tint?: string;
  tintOpacity?: number;
  /** 原生玻璃类型：'regular' = 更磨砂（模糊更重），默认 'clear' */
  glassType?: 'clear' | 'regular';
  /** 边缘高光描边宽度（玻璃叠玻璃时加大以区分层级） */
  rimWidth?: number;
  /** 磨砂路径叠加真实模糊（见 GlassSurface 的 blur） */
  blur?: boolean;
  blurAmount?: number;
  blurRounds?: number;
  /**
   * 强制走磨砂路径（即使设备支持原生 AGSL 玻璃）。
   *
   * 弹窗面板默认走这一档：原生 LiquidGlassView 在部分 ROM（实测小米
   * HyperOS / API 34）的覆盖层里采样不到背景 → 面板渲染成透明、内容看不清。
   * 磨砂路径不依赖抓屏，只用半透明色调 + 真实模糊，任何 ROM 都稳定，
   * 而且 blur 才会真正生效（原生路径下 blur 是被忽略的）。
   */
  forceFrosted?: boolean;
  /** TouchableOpacity 的按压透明度（透传给内层触摸层） */
  activeOpacity?: number;
  /** paper <Card> 的内层容器样式（玻璃模式下套在内容外层） */
  contentStyle?: StyleProp<ViewStyle>;
  /** 实底模式关掉自动描边（顶栏贴屏幕边缘，画一圈细线反而难看） */
  noSolidOutline?: boolean;
  /** 单独关掉这张卡的按压缩放（某些页布局会被撑坏时用） */
  noPressScale?: boolean;
  /**
   * MIUIX 材质层级（开磨砂 / 关磨砂都生效）。不传则按 blurAmount 自动推断
   * （≥40 → 弹窗 thick，其余 regular）；输入框等轻量控件显式传 thin。
   * 其它风格下这个 prop 完全不生效。
   */
  materialLevel?: FrostedLevel;
  /** 小 chip / 分段按钮：MIUIX 磨砂下走纯 View 材质，避免切换选中态变白块。见 GlassSurfaceProps.flatMaterial */
  flatMaterial?: boolean;
  /**
   * 静态磨砂（顶栏 / 小标题专用）：不逐帧抓屏，改铺整页壁纸高斯模糊静态图。
   * 仅磨砂透明 / 液态玻璃主题生效；大卡片不要传。见 GlassSurfaceProps.staticFrost。
   */
  staticFrost?: boolean;
  /** 卡内任意触摸（含子级可点行）都让整张卡缩放（设置页那种“行在卡里”的场景） */
  scaleOnAnyTouch?: boolean;
  accessibilityState?: {
    disabled?: boolean;
    selected?: boolean;
    checked?: boolean;
  };
  onPress?: () => void;
  disabled?: boolean;
  accessibilityRole?: 'button' | 'none';
  accessibilityLabel?: string;
  testID?: string;
  children?: React.ReactNode;
}> = observer(
  ({
    style,
    backdrop = 'solid',
    radius,
    paper = false,
    elevation,
    tint,
    tintOpacity,
    glassType,
    rimWidth,
    blur,
    blurAmount,
    blurRounds,
    forceFrosted,
    activeOpacity,
    contentStyle,
    noSolidOutline,
    noPressScale,
    materialLevel,
    flatMaterial,
    staticFrost,
    scaleOnAnyTouch,
    accessibilityState,
    onPress,
    disabled,
    accessibilityRole,
    accessibilityLabel,
    testID,
    children,
  }) => {
    const theme = useTheme();
    /**
     * 显式玻璃标记：调用方主动声明了「这块要玻璃质感」。
     * 弹窗面板(forceFrosted/blur)、AI 回答框与用户气泡(blur/tint/tintOpacity)、
     * 输入框、小胶囊都属于这一类，关磨砂时仍保留原有磨砂玻璃，
     * 否则会把上一轮做的 AI 回答框磨砂效果一起刷没。
     */
    const explicitGlass =
      forceFrosted === true ||
      blur === true ||
      tint !== undefined ||
      tintOpacity !== undefined;
    /**
     * ⚠️ 2026-11-06：MIUIX **关磨砂**也改走统一材质面（不透明磨砂板），
     * 不再有「关磨砂 → 纯白实底 View」这条老分支。因此 solidCard 在
     * MIUIX 下恒为 false；标准 / 液态玻璃下 solidCardMode() 本就是 false，
     * 所以下面 `if (!glassOn)` 只对标准风格生效，语义与改动前一致。
     *
     * 显式玻璃标记（弹窗 / AI 回答框 / 用户气泡 / 输入框 / 小胶囊）在
     * MIUIX 下同样带 materialLevel 走材质面，不会把磨砂效果刷没。
     */
    const solidCard = solidCardMode() && !explicitGlass && !miuixMaterialMode();
    // 界面风格 = 液态玻璃 / MIUIX 时渲染成玻璃（MIUIX 由材质短路接管），
    // 标准风格保持原样实底。
    const glassOn = uiStore.themeStyle !== 'standard' && !solidCard;

    // 按压放大（仅液态玻璃）：可点/不可点玻璃都放大，松手回弹。
    // 用原生驱动只跑 transform，且绝不带 easing（RN 0.82 原生驱动带 easing 会报错）。
    const press = useRef(new Animated.Value(0)).current;
    // 小 chip（MIUIX + 液态玻璃）不做原生驱动的 scale：Animated.View 的
    // transform 会新建一个原生合成层，叠加材质容器后在 HyperOS 重绘时会把
    // 文字吞掉。液态玻璃下 flat chip 现也走纯 View 实色分支，同样关掉。
    const plainChip =
      flatMaterial &&
      (miuixMaterialMode() || uiStore.themeStyle === 'liquid-glass');
    const runPress = (to: number) => {
      if (!glassOn || plainChip) {
        return;
      }
      motionSpring(press, {
        toValue: to,
        ...SPRING_PRESS,
        useNativeDriver: true,
      }).start();
    };
    const pressScale = press.interpolate({
      inputRange: [0, 1],
      outputRange: [1, PRESS_SCALE],
    });

    const flat = (StyleSheet.flatten([style]) ?? {}) as ViewStyle;

    // 玻璃模式下要剥掉样式里的 backgroundColor（玻璃自带色调），圆角沿用原样
    const {backgroundColor: _bg, ...rest} = flat;
    void _bg; // 仅用于从 rest 中剥掉 backgroundColor

    /**
     * 按压缩放需要在玻璃外面套一层 Pressable + Animated.View（放大的必须是整块
     * 玻璃）。但外层一旦成为新的 flex item，卡片自带的 `width:'48%'` /
     * `flex:1`（主页宫格、并排卡）就会相对这层重新计算 → 布局塌掉。
     * 所以把「布局类」样式（flex / 宽高 / 外边距 / 对齐 / 定位）拆出来挂到外层
     * Pressable 上，玻璃只保留视觉 + 内边距并 flex:1 填满外层。
     */
    const {
      flex,
      flexGrow,
      flexShrink,
      flexBasis,
      alignSelf,
      width,
      height,
      minWidth,
      minHeight,
      maxWidth,
      maxHeight,
      margin,
      marginTop,
      marginBottom,
      marginLeft,
      marginRight,
      marginHorizontal,
      marginVertical,
      position,
      top,
      bottom,
      left,
      right,
      zIndex,
      ...innerStyle
    } = rest;
    const layoutStyle: ViewStyle = {
      flex,
      flexGrow,
      flexShrink,
      flexBasis,
      alignSelf,
      width,
      height,
      minWidth,
      minHeight,
      maxWidth,
      maxHeight,
      margin,
      marginTop,
      marginBottom,
      marginLeft,
      marginRight,
      marginHorizontal,
      marginVertical,
      position,
      top,
      bottom,
      left,
      right,
      zIndex,
    };

    /**
     * paper 的 <Card> 会给子元素注入 index/total/siblings/borderRadiusStyles，
     * <Card.Content> 靠这些算「首/末/独占」的内边距。
     * 换成 SurfaceCard 后没有纸卡做这件事，这里补上同样的注入，
     * 否则卡片的上下内边距会和原来不一样（布局就变了）。
     */
    // 只有 paper 的 <Card.Content> / <Card.Title> 依赖 index/total/siblings
    // 来算「首/末/独占」的内边距，普通 View 卡片不需要 —— 而且**不能**给它们注入
    // 这些额外 props（会一路传到原生视图上）。
    let content = children;
    if (paper) {
      const total = React.Children.count(children);
      const siblings = React.Children.map(children, child =>
        React.isValidElement(child) && child.type
          ? ((child.type as {displayName?: string}).displayName ?? null)
          : null,
      );
      const borderRadiusStyles = {
        borderRadius:
          typeof flat.borderRadius === 'number' ? flat.borderRadius : undefined,
      };
      content = React.Children.map(children, (child, index) =>
        React.isValidElement(child)
          ? React.cloneElement(child as React.ReactElement<any>, {
              index,
              total,
              siblings,
              borderRadiusStyles,
            })
          : child,
      );
    }

    if (!glassOn) {
      /**
       * 实底模式（MIUIX 关磨砂，浅色深色通用）：把「本来靠玻璃上色」的面
       * 统一补成不透明实底。
       *
       * 需要补的三种底色：
       *  · undefined —— 卡片根本不写底色，全靠玻璃 tint（首页宫格等）；
       *  · 'transparent' —— 显式透明；
       *  · 'rgba(...)' —— 圆形图标按钮之类的「半透明回退底」，玻璃撤掉后
       *    仍会透出壁纸，正是用户反馈「有的背景还是透明的」那一类。
       *
       * 不覆盖自带**不透明**底色的容器（十六进制）：顶栏是浅灰/深灰实底，
       * 卡片样式里的 cardBg(theme) 在该模式本就是实色，各自保留形成层次。
       */
      const bg = flat.backgroundColor;
      const needsSolid =
        bg === undefined ||
        bg === 'transparent' ||
        (typeof bg === 'string' && bg.startsWith('rgba('));

      /**
       * 极淡描边：液态玻璃靠 rim 高光区分层级，实底模式没有高光，
       * 而页面底是近白 #FAF9FF、纯白卡片几乎无对比，输入框再压上去就
       * 彻底糊成一片（用户反馈「背景和输入框糊在一起」）。
       * 补一圈发丝轮廓层级立刻可读。
       *
       * 三类容器不补：
       *  · 自带描边的（保留自己的 borderWidth，别覆盖）；
       *  · 顶栏：特征是单独设了下两角圆角，且贴屏幕左右边缘，
       *    画一圈完整细线会很难看。自动识别比逐个调用点传 prop 稳；
       *  · 显式传 noSolidOutline 的。
       */
      const isHeaderLike =
        flat.borderBottomLeftRadius !== undefined ||
        flat.borderBottomRightRadius !== undefined;
      const outlineStyle =
        solidCard &&
        !noSolidOutline &&
        !isHeaderLike &&
        flat.borderWidth === undefined
          ? {
              borderWidth: StyleSheet.hairlineWidth,
              borderColor: solidOutline(theme),
            }
          : null;
      /**
       * ⚠️ 修「白色小方格」：玻璃分支会把 radius 交给 GlassSurface 的
       * cornerStyle，但实底分支原来完全没用 radius —— 顶栏按钮传的
       * `radius={headerModuleRadius()}` 被丢掉，于是 46×46 的实底
       * 渲染成一块**直角白方块**。这里把圆角补回来。
       * 只在实底模式补，标准风格几何保持原样（不动其他风格）。
       * 不加 overflow:'hidden'：部分顶栏把下拉面板伸出容器外，
       * 裁剪会把面板切掉（玻璃分支的注释里也记过这个坑）。
       */
      const radiusStyle =
        solidCard &&
        typeof radius === 'number' &&
        flat.borderRadius === undefined
          ? {borderRadius: radius}
          : null;
      const solidStyle = [
        style,
        radiusStyle,
        solidCard && needsSolid ? {backgroundColor: cardBg(theme)} : null,
        outlineStyle,
      ];

      /**
       * ⚠️ 修「图标不在正中间」：玻璃分支有
       * body = <View style={contentStyle}>{content}</View>，
       * 但原来实底分支的 TouchableOpacity / View 两条路径直接渲染
       * {children}，contentStyle 被整个丢掉 —— 顶栏设置/通知按钮的
       * 图标因此贴左上，正是用户看到的问题。
       * 只在实底模式修，标准风格保持原样（不动其他风格）。
       */
      const solidBody = solidCard ? (
        contentStyle ? (
          <View style={contentStyle}>{content}</View>
        ) : (
          content
        )
      ) : (
        children
      );

      if (paper) {
        return (
          <PaperCard
            elevation={(elevation ?? 0) as 0 | 1 | 2 | 3 | 4 | 5}
            style={solidStyle}
            contentStyle={contentStyle}
            onPress={onPress}
            disabled={disabled}
            accessibilityRole={accessibilityRole}
            accessibilityLabel={accessibilityLabel}
            accessibilityState={accessibilityState}
            testID={testID}>
            {content}
          </PaperCard>
        );
      }
      if (onPress) {
        return (
          <TouchableOpacity
            style={solidStyle}
            onPress={onPress}
            disabled={disabled}
            accessibilityRole={accessibilityRole ?? 'button'}
            accessibilityLabel={accessibilityLabel}
            accessibilityState={accessibilityState}
            testID={testID}>
            {solidBody}
          </TouchableOpacity>
        );
      }
      return (
        <View style={solidStyle} testID={testID}>
          {solidBody}
        </View>
      );
    }

    // 按压放大由外层 Pressable 驱动 → 放大分支用不带触摸层的 body。
    const body = contentStyle ? (
      <View style={contentStyle}>{content}</View>
    ) : (
      content
    );

    // 纯玻璃（无按压缩放）分支：onPress 必须由内层 TouchableOpacity 处理，
    // 否则卡片点了没反应（之前把内层去掉、又关掉外层 Pressable 就点了没反应）。
    const pressInner = onPress ? (
      <TouchableOpacity
        style={styles.pressFill}
        onPress={onPress}
        activeOpacity={activeOpacity}
        disabled={disabled}
        accessibilityRole={accessibilityRole ?? 'button'}
        accessibilityLabel={accessibilityLabel}
        accessibilityState={accessibilityState}
        testID={testID}>
        {content}
      </TouchableOpacity>
    ) : (
      content
    );
    const plainBody = contentStyle ? (
      <View style={contentStyle}>{pressInner}</View>
    ) : (
      pressInner
    );

    // 顶栏这类「只有下两角是圆的」需要通过 radii 传分角圆角，
    // 否则 GlassSurface 会按统一的 cardRadius 把四个角都磨圆。
    const hasCornerRadii =
      flat.borderTopLeftRadius !== undefined ||
      flat.borderTopRightRadius !== undefined ||
      flat.borderBottomLeftRadius !== undefined ||
      flat.borderBottomRightRadius !== undefined;
    const radiiProp = hasCornerRadii
      ? {
          tl: (flat.borderTopLeftRadius as number) ?? 0,
          tr: (flat.borderTopRightRadius as number) ?? 0,
          br: (flat.borderBottomRightRadius as number) ?? 0,
          bl: (flat.borderBottomLeftRadius as number) ?? 0,
        }
      : undefined;

    // ── 低版本系统的玻璃质感 ──
    // API<33（鸿蒙 5.0 以下、多数华为平板）没有 AGSL 原生玻璃，磨砂路径
    // 只能给「弹窗等单个大面板」开实时模糊；普通卡片一屏几十张同时 blur
    // 在低端机实测 100% 掉帧（中位 97ms/帧 vs 不开 7ms），因此卡片维持
    // 「半透明 tint + 高光描边」的轻磨砂，模糊仅弹窗/大面板使用。
    // 磨砂（真实模糊）仅在「MIUIX 风格 + 磨砂选项开启」时生效；
    // 液态玻璃风格走原生 AGSL（不强制磨砂路径），标准风格不渲染玻璃。
    // MIUIX 强制走磨砂路径（原生 AGSL 在部分 ROM 隐形，磨砂路径稳定可见）。
    // MIUIX 磨砂：恢复真实模糊（只留半透明色会看着像液态玻璃），
    // 但把强度从默认 40/6 轮降到 18/3 轮 —— 一屏多张也明显更省，
    // 兼顾磨砂雾面观感与流畅度。
    const frostedOn = uiStore.themeStyle === 'rounded' && uiStore.frosted;
    const cardBlur = blur ?? frostedOn;
    const cardBlurAmount = blurAmount ?? (frostedOn ? 18 : undefined);
    const cardBlurRounds = blurRounds ?? (frostedOn ? 3 : undefined);
    const cardForceFrosted = forceFrosted ?? uiStore.themeStyle === 'rounded';
    /**
     * MIUIX 两种材质态：上面这些 blur 参数传下去会被 `GlassSurface` 的
     * miuixMaterialMode 短路分支**整个忽略**（不再创建任何 BlurView）。
     * `cardBlurAmount` 在这里只保留一个用途：作为材质层级的语义线索
     * （≥40 = 弹窗大面板 thick，其余 regular）。旧调用点因此不用逐个改，
     * 也不会再有分散的观感数值真正参与渲染。
     *
     * 液态玻璃 / 标准传 undefined → 短路分支不触发，渲染路径逐字不变。
     */
    const cardMaterialLevel = miuixMaterialMode()
      ? (materialLevel ?? resolveFrostedLevel(cardBlurAmount))
      : undefined;

    // 诊断开关：false = 关掉卡片按压缩放（排查图像增强等页布局被撑坏时用）。
    // plainChip 强制走最简分支：标准风格下的 chip 一直走这里且从未出问题，
    // 让 MIUIX 的 chip 与它结构一致（无 Pressable / 无 Animated.View 合成层）。
    if (!glassOn || !GLASS_PRESS_SCALE || noPressScale || plainChip) {
      return (
        <GlassSurface
          style={rest}
          backdrop={backdrop}
          radius={radius}
          radii={radiiProp}
          tint={tint}
          tintOpacity={tintOpacity}
          glassType={glassType}
          rimWidth={rimWidth}
          blur={cardBlur}
          blurAmount={cardBlurAmount}
          blurRounds={cardBlurRounds}
          forceFrosted={cardForceFrosted}
          materialLevel={cardMaterialLevel}
          flatMaterial={flatMaterial}
          staticFrost={staticFrost}>
          {plainBody}
        </GlassSurface>
      );
    }

    // 液态玻璃：布局样式挂外层 Pressable（真正的 flex item），玻璃 flex:1 填满它；
    // 整块玻璃套一层 Animated.View 驱动放大；onPress 提到 Pressable 这一层。
    return (
      <Pressable
        style={layoutStyle}
        onPressIn={() => runPress(1)}
        onPressOut={() => runPress(0)}
        onPress={onPress}
        disabled={disabled}
        accessibilityRole={
          onPress ? (accessibilityRole ?? 'button') : accessibilityRole
        }
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{...accessibilityState, disabled}}
        testID={testID}>
        <Animated.View
          {...(scaleOnAnyTouch
            ? {
                onTouchStart: () => runPress(1),
                onTouchEnd: () => runPress(0),
                onTouchCancel: () => runPress(0),
              }
            : {})}
          // plainChip 不挂 transform：不创建原生动画合成层
          style={
            plainChip
              ? {flexGrow: 1}
              : {flexGrow: 1, transform: [{scale: pressScale}]}
          }>
          <GlassSurface
            style={[innerStyle, {flexGrow: 1}]}
            backdrop={backdrop}
            radius={radius}
            radii={radiiProp}
            tint={tint}
            tintOpacity={tintOpacity}
            glassType={glassType}
            rimWidth={rimWidth}
            blur={cardBlur}
            blurAmount={cardBlurAmount}
            blurRounds={cardBlurRounds}
            forceFrosted={cardForceFrosted}
            materialLevel={cardMaterialLevel}
            flatMaterial={flatMaterial}
            staticFrost={staticFrost}>
            {body}
          </GlassSurface>
        </Animated.View>
      </Pressable>
    );
  },
);

const styles = StyleSheet.create({
  // 玻璃模式下，触摸层铺满整张卡片（内容在它里面 → 会被背景快照排除）
  pressFill: {
    flex: 1,
  },
});

/**
 * AGSL 玻璃引擎预热（研究确认的标准方案，2026-11-10）：
 *
 * 冷启动时，首页第一张玻璃卡的首帧要付三笔一次性成本——RuntimeShader
 * 创建、AGSL→GPU 管线编译、RenderEffect 链建立（含 blur 编译）。13 张
 * 玻璃卡同帧挂载，这些成本全落在用户开始看首页的头几帧上。
 *
 * 本组件在首页最前面挂一个**隐藏的 1×1 玻璃视图**：它的首帧绘制会触发
 * 一次完整的着色器编译与效果链建立（Skia 按 shader 源码全局缓存，
 * 后续所有玻璃实例直接复用），把一次性成本挪到首帧绘制批次的最前面——
 * 同帧内其余玻璃卡零等待。卸载后不占任何资源。
 *
 * ⚠️ 观感零变化：1×1、透明度 0.012、pointerEvents none，且放在首页
 * 内容最前面（绘制顺序最先），永远不会被用户看到。
 * ⚠️ 挂载点必须在首页 Screen 内部（与玻璃卡同源），共享截图才能复用。
 */
export const GlassEngineWarmup: React.FC = () => {
  const [warmDone, setWarmDone] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setWarmDone(true), 2600);
    return () => clearTimeout(t);
  }, []);
  if (warmDone || !hasNativeGlass() || uiStore.themeStyle !== 'liquid-glass') {
    return null;
  }
  return (
    <View
      pointerEvents="none"
      style={{
        position: 'absolute',
        left: -2,
        top: -2,
        width: 1,
        height: 1,
        opacity: 0.012,
        overflow: 'hidden',
      }}>
      <GlassSurface radius={0} backdrop="wallpaper" glassType="clear">
        <View />
      </GlassSurface>
    </View>
  );
};
