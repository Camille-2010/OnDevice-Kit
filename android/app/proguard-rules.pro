# Add project specific ProGuard rules here.
# By default, the flags in this file are appended to flags specified in
# /usr/local/Cellar/android-sdk/24.3.3/tools/proguard/proguard-android.txt
# You can edit the include path and order by can be changed with the
# proguardFiles directive in build.gradle.
#
# For more details, see:
#   http://developer.android.com/guide/developing/tools/proguard.html

# ─────────────────────────────────────────────────────────────
# 安全加固（防反编译）：R8 对 release 做「混淆 + 裁剪 + 优化」。
# keep 规则只保留「运行时靠反射 / JNI 按名字找类」的部分，其余
# 类名/方法名全部混淆。新增原生模块或反射用法时在这里补。
# ─────────────────────────────────────────────────────────────

# React Native 运行时按名字反射访问的部分
-keep class com.facebook.react.** { *; }
-keep class com.facebook.hermes.** { *; }
-keep class com.facebook.jni.** { *; }
-keep class com.facebook.soloader.** { *; }
-keep class com.facebook.systrace.** { *; }
-dontwarn com.facebook.**

# 自研 TurboModule / 原生模块：Package 列表与 @ReactMethod 靠名字桥接
-keep class com.pocketpalai.** { *; }

# llama.rn（JSI + JNI 按符号注册，名字不能动）
-keep class ai.rnllama.** { *; }
-keep class com.rnllama.** { *; }

# WatermelonDB（JSI）
-keep class com.nozbe.watermelondb.** { *; }

# Firebase（官方 AAR 带 consumer rules，这里兜底防裁剪服务声明）
-keep class com.google.firebase.** { *; }
-dontwarn com.google.firebase.**

# 常见 RN 库的 JNI / 反射点
-keep class com.swmansion.reanimated.** { *; }
-keep class com.swmansion.gesturehandler.** { *; }
-keep class com.oblador.performance.** { *; }
-keep class com.reactnativecommunity.** { *; }
-keep class net.openid.appauth.** { *; }
-keep class com.rnfs.** { *; }
-dontwarn com.rnfs.**
-keep class com.blurview.** { *; }
-dontwarn com.blurview.**
-keep class org.conscrypt.** { *; }
-dontwarn org.conscrypt.**
-keep class org.bouncycastle.** { *; }
-dontwarn org.bouncycastle.**

# Google Play Billing（AIDL 反射）
-keep class com.android.vending.billing.** { *; }

# keep 注解与源码名（崩溃栈可读；混淆映射在 release 构建产物 mapping.txt）
-keepattributes SourceFile,LineNumberTable
-renamesourcefileattribute SourceFile
# 保留注解：原生 ViewManager 的 @ReactProp 等靠反射读注解，剥掉会导致
# 玻璃/原生组件的属性不生效（release 上玻璃“变平/消失”）
-keepattributes *Annotation*
-keepattributes RuntimeVisibleAnnotations,RuntimeVisibleParameterAnnotations,AnnotationDefault

# 液态玻璃（@sbaiahmed1/react-native-blur）：R8 会剥掉 ViewManager 的
# 反射 setter 与着色器资源引用，release 上玻璃静默失效（debug 正常，实测实锤）
-keep class com.sbaiahmed1.reactnativeblur.** { *; }
-dontwarn com.sbaiahmed1.reactnativeblur.**

# ⚠️ 液态玻璃「背景采样根」按类名字符串查找 —— 必须保住类名，否则
# release 上玻璃会退化成一块亮透明板（2026-11-11 实测实锤）。
#
# 库的三个原生视图 ReactNativeLiquidGlassView / ReactNativeBlurView /
# ReactNativeProgressiveBlurView 都是这样向上找采样源的：
#   currentParent.javaClass.name == "com.swmansion.rnscreens.Screen"
#   currentParent.javaClass.name == "com.facebook.react.ReactRootView"
# 这是**字符串比较**，不是类型引用，R8 完全看不出依赖关系。开 R8 后
# mapping.txt 里 `com.swmansion.rnscreens.Screen -> com.swmansion.rnscreens.u`，
# 比较恒为 false → 采样根退回 ReactRootView / 直接父容器，抓不到壁纸层，
# AGSL 着色器折射到空白，用户看到的就是「液态玻璃全没了，只剩特别亮的透明板」。
# debug 包不跑 R8，所以只有 release 复现。
#
# 只保 Screen 这一个类名即可让采样路径与 debug 逐字一致；ReactRootView
# 已被上面 `-keep class com.facebook.react.**` 覆盖，这里再点名一次防止
# 以后有人收紧那条规则时静默回归。
-keep class com.swmansion.rnscreens.Screen { *; }
-keepnames class com.facebook.react.ReactRootView

# 自定义原生模块/包（SdGen 端上出图等）在 com.pocketpal 包下，RN 按类名反射
# 注册 —— 必须整包 keep，否则 release 上模块变 undefined。
-keep class com.pocketpal.** { *; }
-dontwarn com.pocketpal.**

# ─────────────────────────────────────────────────────────────
# 2026-11-10 首次真开 R8（面向用户发布）时补的规则。
# 思路：先用「基类 keep」兜住所有 RN 原生模块与 ViewManager，再对走 JNI /
# 按名字反射的三方库逐个点名，最后 -dontwarn 掉可选依赖，避免构建期报错。
# ─────────────────────────────────────────────────────────────

# RN 生态通用兜底：模块与 ViewManager 都是反射实例化的，混淆类名就注册不上
-keep public class * extends com.facebook.react.bridge.ReactContextBaseJavaModule { *; }
-keep public class * extends com.facebook.react.bridge.BaseJavaModule { *; }
-keep public class * extends com.facebook.react.bridge.JSIModule { *; }
-keep public class * extends com.facebook.react.uimanager.ViewManager { *; }
-keep public class * extends com.facebook.react.uimanager.SimpleViewManager { *; }
-keepclassmembers class * { @com.facebook.react.bridge.ReactMethod <methods>; }

# ONNX Runtime：JNI 按符号注册，类名一混淆本地推理直接崩
-keep class ai.onnxruntime.** { *; }
-dontwarn ai.onnxruntime.**

# 极光推送：SDK 内部按类名反射，且对初始化顺序敏感
-keep class cn.jiguang.** { *; }
-dontwarn cn.jiguang.**

# Nitro Modules 基座 + MMKV（v3 走 Nitro，原生侧 JNI 按签名找）
-keep class com.margelo.nitro.** { *; }
-dontwarn com.margelo.nitro.**
-keep class com.reactnativemmkv.** { *; }
-keep class com.tencent.mmkv.** { *; }
-dontwarn com.tencent.mmkv.**

# Keychain：Android Keystore 别名 + Cipher 靠反射取
-keep class com.oblador.keychain.** { *; }
-dontwarn com.oblador.keychain.**

# VisionCamera：JNI + 按名字找 frame processor
-keep class com.mrousavy.camera.** { *; }
-dontwarn com.mrousavy.camera.**

# 图片选择与裁剪（相册/相机/裁剪 Activity 由系统按类名拉起）
-keep class com.imagepicker.** { *; }
-keep class com.reactnativeimagecropicker.** { *; }
-keep class com.yalantis.ucrop.** { *; }
-dontwarn com.imagepicker.**
-dontwarn com.reactnativeimagecropicker.**
-dontwarn com.yalantis.ucrop.**

# react-native-svg：ViewManager 走注解，shader 资源按名引用
-keep class com.horcrux.svg.** { *; }
-dontwarn com.horcrux.svg.**

# Google 登录（Activity 由 Intent 按类名拉起）
-keep class com.reactnativegooglesignin.** { *; }
-dontwarn com.reactnativegooglesignin.**

# 分享（Intent 构造）、键盘控制、线性渐变、触感反馈
-keep class cl.json.** { *; }
-dontwarn cl.json.**
-keep class com.reactnativekeyboardcontroller.** { *; }
-dontwarn com.reactnativekeyboardcontroller.**
-keep class com.BV.LinearGradient.** { *; }
-keep class com.mkuczera.** { *; }
-dontwarn com.mkuczera.**

# Shizuku（dev.rikka.shizuku）：App 与 Shizuku Manager 跨进程取 Binder，
# IShizukuService.Stub / 权限回调全靠反射与系统序列化，被裁掉后
# pingBinder 恒 false、release 上一直显示「Shizuku 未运行」。
-keep class rikka.shizuku.** { *; }
-keep class moe.shizuku.** { *; }
-dontwarn rikka.shizuku.**
-dontwarn moe.shizuku.**

# 可选依赖缺失时的噪音：不 keep 会让 R8 在构建期直接报错
-dontwarn javax.annotation.**
-dontwarn org.jetbrains.annotations.**
-dontwarn kotlinx.**

# commons-compress / commons-io / commons-lang3：用于解压模型与归档。
# 它们对 xz / zstd / brotli / snappy 等可选编解码器有静态引用，
# 工程里没引入这些包，R8 会报 Missing classes 直接失败。
-dontwarn org.apache.commons.**
-dontwarn org.tukaani.xz.**
-dontwarn com.github.luben.zstd.**
-dontwarn org.brotli.**
-dontwarn org.xerial.snappy.**
